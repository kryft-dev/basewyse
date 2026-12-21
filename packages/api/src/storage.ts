// Where uploaded files' bytes live (ADR 0005: any S3-compatible store). Statutory records,
// receipts, outreach proof, production assets and render outputs go here; documents' PDFs do not,
// since the database keeps those itself so it can lock them.
//
// Two stores, one interface, chosen by environment (README, "Files"):
// - a folder on this machine, FILES_DIR (a Docker volume in docker-compose.yml): the default;
// - any S3-compatible bucket (AWS S3, Cloudflare R2, MinIO, Backblaze B2…) with FILES_STORE=s3
//   and the S3_* settings, through the AWS SDK for JavaScript.
// The code that stores files never knows which it has.
import { mkdir, readFile, rename, writeFile } from "node:fs/promises";
import { dirname, join, resolve } from "node:path";

import {
  GetObjectCommand,
  PutObjectCommand,
  S3Client,
  S3ServiceException,
} from "@aws-sdk/client-s3";
import type { S3ClientConfig } from "@aws-sdk/client-s3";

export interface FileStore {
  /** Stores bytes under a key; the key is the store's, made by `newKey`. */
  put: (key: string, bytes: Uint8Array, contentType?: string) => Promise<void>;
  /** The bytes under a key, or null if there are none. */
  get: (key: string) => Promise<Uint8Array | null>;
}

/** A fresh key for a workspace's file: `<workspace>/<area>/<uuid>`, never reused. */
export const newKey = (workspaceId: string, area: string) =>
  `${workspaceId}/${area}/${crypto.randomUUID()}`;

const SAFE_KEY = /^[0-9a-f-]{36}\/[a-z_]+\/[0-9a-f-]{36}$/;

/** Refuses anything that is not a key `newKey` made, so no caller can reach outside its files. */
function checkKey(key: string) {
  if (!SAFE_KEY.test(key)) {
    throw new Error(`Not a file key: ${key}`);
  }
  return key;
}

/** Files in a folder on this machine: one file per key, written atomically. */
export function localFileStore(root: string): FileStore {
  const base = resolve(root);
  const pathOf = (key: string) => join(base, checkKey(key));
  return {
    put: async (key, bytes) => {
      const path = pathOf(key);
      await mkdir(dirname(path), { recursive: true });
      const temporary = `${path}.${process.pid}.part`;
      await writeFile(temporary, bytes, { flag: "wx" });
      await rename(temporary, path);
    },
    get: async (key) => {
      try {
        return new Uint8Array(await readFile(pathOf(key)));
      } catch (error) {
        if (error instanceof Error && "code" in error && error.code === "ENOENT") {
          return null;
        }
        throw error;
      }
    },
  };
}

// ---------------------------------------------------------------------------------------------
// S3-compatible

export interface S3Options {
  /** The bucket the files go in. */
  bucket: string;
  /** Its region; R2 and MinIO take `auto` or `us-east-1`. */
  region: string;
  accessKeyId: string;
  secretAccessKey: string;
  /**
   * The service's address, such as `https://<account>.r2.cloudflarestorage.com` or
   * `http://localhost:59000`. Without it, AWS S3 in `region`.
   */
  endpoint?: string;
  /** Bucket in the path (`<endpoint>/<bucket>/<key>`) rather than the host name. MinIO and R2 want it. */
  pathStyle?: boolean;
  /** A folder inside the bucket every key goes under, such as `basewyse/`. */
  prefix?: string;
}

/** Files in an S3-compatible bucket. The SDK signs every request. */
export function s3FileStore(
  options: S3Options,
  requestHandler?: S3ClientConfig["requestHandler"],
): FileStore {
  const endpoint = options.endpoint ? new URL(options.endpoint) : undefined;
  const basePath = endpoint?.pathname.replace(/\/+$/, "") ?? "";
  // The SDK infers path style for dotted HTTPS bucket names. Use the complete bucket endpoint
  // when a custom S3 endpoint explicitly configures virtual-host style.
  const virtualBucketUrl =
    endpoint && options.pathStyle === false
      ? `${endpoint.protocol}//${options.bucket}.${endpoint.host}${basePath}`
      : undefined;
  const bucket = virtualBucketUrl ?? options.bucket;
  const client = new S3Client({
    credentials: { accessKeyId: options.accessKeyId, secretAccessKey: options.secretAccessKey },
    region: options.region,
    endpoint: endpoint ? `${endpoint.origin}${basePath}` : undefined,
    bucketEndpoint: virtualBucketUrl !== undefined,
    ignoreConfiguredEndpointUrls: true,
    forcePathStyle: options.pathStyle ?? Boolean(endpoint),
    // Some S3-compatible stores do not support the SDK's optional automatic checksums.
    requestChecksumCalculation: "WHEN_REQUIRED",
    responseChecksumValidation: "WHEN_REQUIRED",
    requestHandler,
  });
  const prefix = (options.prefix ?? "").replace(/^\/+/, "");
  const objectKey = (key: string) => `${prefix}${checkKey(key)}`;

  return {
    put: async (key, bytes, contentType) => {
      const input = {
        Bucket: bucket,
        Key: objectKey(key),
        Body: bytes,
        ContentType: contentType,
      };
      try {
        await client.send(new PutObjectCommand(input));
      } catch (error) {
        throw storeError("upload", error);
      }
    },
    get: async (key) => {
      const input = { Bucket: bucket, Key: objectKey(key) };
      try {
        const { Body } = await client.send(new GetObjectCommand(input));
        return Body ? await Body.transformToByteArray() : new Uint8Array();
      } catch (error) {
        if (error instanceof S3ServiceException && error.$metadata.httpStatusCode === 404) {
          return null;
        }
        throw storeError("download", error);
      }
    },
  };
}

function storeError(operation: "upload" | "download", cause: unknown) {
  const status = cause instanceof S3ServiceException ? cause.$metadata.httpStatusCode : undefined;
  const message = status
    ? `The file store refused the ${operation} (${status}).`
    : `The file store could not complete the ${operation}.`;
  return new Error(message, { cause });
}

/**
 * The store the environment asks for: S3 with `FILES_STORE=s3`, else the folder in FILES_DIR
 * (default `.data/files` beside the process). Missing S3 settings stop the start-up with a
 * message that names them, rather than losing uploads later.
 */
export function fileStoreFromEnv(env: Record<string, string | undefined> = process.env): FileStore {
  if ((env.FILES_STORE ?? "local").toLowerCase() !== "s3") {
    return localFileStore(env.FILES_DIR || ".data/files");
  }
  const missing = ["S3_BUCKET", "S3_ACCESS_KEY_ID", "S3_SECRET_ACCESS_KEY"].filter(
    (name) => !env[name],
  );
  if (missing.length > 0) {
    throw new Error(`FILES_STORE=s3 needs ${missing.join(", ")} (README, "Files").`);
  }
  return s3FileStore({
    bucket: env.S3_BUCKET ?? "",
    region: env.S3_REGION || "auto",
    accessKeyId: env.S3_ACCESS_KEY_ID ?? "",
    secretAccessKey: env.S3_SECRET_ACCESS_KEY ?? "",
    endpoint: env.S3_ENDPOINT || undefined,
    pathStyle: env.S3_PATH_STYLE ? env.S3_PATH_STYLE !== "false" : undefined,
    prefix: env.S3_PREFIX || undefined,
  });
}

let shared: FileStore | undefined;

/** The instance's file store, from the environment (`fileStoreFromEnv`). */
export function defaultFileStore(): FileStore {
  shared ??= fileStoreFromEnv();
  return shared;
}
