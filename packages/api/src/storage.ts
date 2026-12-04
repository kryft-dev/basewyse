// Where uploaded files' bytes live (ADR 0005: any S3-compatible store). Statutory records,
// receipts, outreach proof, production assets and render outputs go here; documents' PDFs do not,
// since the database keeps those itself so it can lock them.
//
// Two stores, one interface, chosen by environment (README, "Files"):
// - a folder on this machine, FILES_DIR (a Docker volume in docker-compose.yml): the default;
// - any S3-compatible bucket (AWS S3, Cloudflare R2, MinIO, Backblaze B2…) with FILES_STORE=s3
//   and the S3_* settings. Requests are signed here with AWS Signature Version 4 over `fetch`, so
//   the core needs no cloud SDK.
// The code that stores files never knows which it has.
import { createHash, createHmac } from "node:crypto";
import { mkdir, readFile, rename, writeFile } from "node:fs/promises";
import { dirname, join, resolve } from "node:path";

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

const hex = (bytes: Uint8Array | string) => createHash("sha256").update(bytes).digest("hex");
const hmac = (key: Uint8Array | string, text: string) =>
  new Uint8Array(createHmac("sha256", key).update(text).digest());

/** RFC 3986 encoding of one path segment, as Signature Version 4 wants it. */
const encodeSegment = (segment: string) =>
  encodeURIComponent(segment).replaceAll(
    /[!'()*]/g,
    (c) => `%${c.charCodeAt(0).toString(16).toUpperCase()}`,
  );

/**
 * Files in an S3-compatible bucket. `fetcher` is the HTTP client, `fetch` unless a test hands in
 * its own; `now` the clock the signature is dated by.
 */
export function s3FileStore(
  options: S3Options,
  fetcher: typeof fetch = fetch,
  now: () => Date = () => new Date(),
): FileStore {
  const endpoint = new URL(options.endpoint ?? `https://s3.${options.region}.amazonaws.com`);
  const pathStyle = options.pathStyle ?? Boolean(options.endpoint);
  const prefix = (options.prefix ?? "").replace(/^\/+/, "");

  /** A signed request for one object (Signature Version 4, no query, payload hash signed). */
  function request(method: "GET" | "PUT", key: string, body?: Uint8Array, contentType?: string) {
    const objectPath = `${prefix}${checkKey(key)}`.split("/").map(encodeSegment).join("/");
    const basePath = endpoint.pathname.replace(/\/+$/, "");
    const host = pathStyle ? endpoint.host : `${options.bucket}.${endpoint.host}`;
    const path = pathStyle
      ? `${basePath}/${encodeSegment(options.bucket)}/${objectPath}`
      : `${basePath}/${objectPath}`;
    const stamp = now()
      .toISOString()
      .replaceAll(/[-:]/g, "")
      .replace(/\.\d{3}/, "");
    const day = stamp.slice(0, 8);
    const payloadHash = hex(body ?? "");
    const signed: Array<[string, string]> = [
      ["host", host],
      ["x-amz-content-sha256", payloadHash],
      ["x-amz-date", stamp],
    ];
    if (contentType) {
      signed.push(["content-type", contentType]);
    }
    signed.sort(([a], [b]) => a.localeCompare(b));
    const names = signed.map(([name]) => name);
    const canonical = [
      method,
      path,
      "",
      ...signed.map(([name, value]) => `${name}:${value.trim()}`),
      "",
      names.join(";"),
      payloadHash,
    ].join("\n");
    const scope = `${day}/${options.region}/s3/aws4_request`;
    const toSign = ["AWS4-HMAC-SHA256", stamp, scope, hex(canonical)].join("\n");
    const signingKey = hmac(
      hmac(hmac(hmac(`AWS4${options.secretAccessKey}`, day), options.region), "s3"),
      "aws4_request",
    );
    const signature = Buffer.from(hmac(signingKey, toSign)).toString("hex");
    return fetcher(`${endpoint.protocol}//${host}${path}`, {
      method,
      headers: [
        ...signed.filter(([name]) => name !== "host"),
        [
          "authorization",
          `AWS4-HMAC-SHA256 Credential=${options.accessKeyId}/${scope}, SignedHeaders=${names.join(";")}, Signature=${signature}`,
        ],
      ],
      body: body ? new Uint8Array(body) : undefined,
    });
  }

  return {
    put: async (key, bytes, contentType) => {
      const response = await request("PUT", key, bytes, contentType);
      if (!response.ok) {
        throw new Error(`The file store refused the upload (${response.status}).`);
      }
    },
    get: async (key) => {
      const response = await request("GET", key);
      if (response.status === 404) {
        return null;
      }
      if (!response.ok) {
        throw new Error(`The file store refused the download (${response.status}).`);
      }
      return new Uint8Array(await response.arrayBuffer());
    },
  };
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
