import { mkdtemp, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { Readable } from "node:stream";

import {
  DeleteObjectCommand,
  GetObjectCommand,
  PutObjectCommand,
  S3Client,
} from "@aws-sdk/client-s3";
import { describe, expect, it } from "vite-plus/test";

import { fileStoreFromEnv, localFileStore, newKey, s3FileStore } from "../src/storage.ts";
import type { FileStore } from "../src/storage.ts";
import { testS3Options } from "./s3.ts";

const WORKSPACE = "6f1c1e8e-3f53-4a52-9a43-2a0f6c1b9d10";
const bytes = new Uint8Array([0, 42, 255]);
const contentType = "application/octet-stream";
const options = {
  bucket: "media",
  region: "auto",
  accessKeyId: "key-id",
  secretAccessKey: "test-secret",
};

interface Request {
  method: string;
  path: string;
  hostname: string;
  port?: number;
  headers: Record<string, string>;
  body?: Uint8Array;
}

function mockTransport(getStatus = 404, putStatus = 200) {
  const objects = new Map<string, Uint8Array>();
  const requests: Array<Request> = [];
  return {
    requests,
    handler: {
      async handle(request: Request) {
        requests.push(request);
        let statusCode: number;
        let bytes: Uint8Array | undefined;
        if (request.method === "PUT") {
          statusCode = putStatus;
          if (statusCode === 200 && request.body) {
            objects.set(request.path, request.body);
          }
        } else {
          bytes = objects.get(request.path);
          statusCode = bytes ? 200 : getStatus;
        }
        const error = statusCode === 404 ? "NoSuchKey" : "AccessDenied";
        const body =
          bytes ?? Buffer.from(statusCode === 200 ? "" : `<Error><Code>${error}</Code></Error>`);
        return { response: { statusCode, headers: {}, body: Readable.from([body]) } };
      },
    },
  };
}

async function contract(store: FileStore) {
  const key = newKey(WORKSPACE, "assets");
  await store.put(key, bytes, contentType);
  expect(await store.get(key)).toEqual(bytes);
  expect(await store.get(newKey(WORKSPACE, "assets"))).toBeNull();
  // A key the store did not make is refused before anything is read or written.
  await expect(store.put("../../etc/passwd", bytes)).rejects.toThrow("Not a file key");
  await expect(store.get(`${WORKSPACE}/assets/../../x`)).rejects.toThrow("Not a file key");
}

describe("file stores", () => {
  it("keeps and returns bytes in a local folder", async () => {
    const folder = await mkdtemp(join(tmpdir(), "basewyse-store-"));
    try {
      await contract(localFileStore(folder));
    } finally {
      await rm(folder, { recursive: true, force: true });
    }
  });

  it("sends bytes and content type using the configured endpoint path and object prefix", async () => {
    const { handler, requests } = mockTransport();
    const store = s3FileStore(
      { ...options, endpoint: "http://localhost:59000/s3///", prefix: "/basewyse + files/" },
      handler,
    );
    await contract(store);
    const [put] = requests;
    expect(put.hostname).toBe("localhost");
    expect(put.path).toMatch(/^\/s3\/media\/basewyse%20%2B%20files\/[0-9a-f-]{36}\/assets\//);
    expect(put.headers["content-type"]).toBe(contentType);
    expect(put.headers.authorization).toContain(`/auto/s3/aws4_request`);
    expect(put.headers["x-amz-checksum-crc32"]).toBeUndefined();
    expect(requests).toHaveLength(3);
  });

  it("uses virtual-host style on AWS by default and on a custom endpoint when requested", async () => {
    const key = newKey(WORKSPACE, "assets");
    const { handler, requests } = mockTransport();
    await s3FileStore({ ...options, region: "eu-west-1" }, handler).get(key);
    await s3FileStore(
      { ...options, endpoint: "https://s3.example.com", pathStyle: false },
      handler,
    ).get(key);
    expect(requests[0]).toMatchObject({
      hostname: "media.s3.eu-west-1.amazonaws.com",
      path: `/${key}`,
    });
    expect(requests[1]).toMatchObject({ hostname: "media.s3.example.com", path: `/${key}` });
  });

  it("keeps an explicitly virtual-hosted dotted bucket on its custom HTTPS host", async () => {
    const key = newKey(WORKSPACE, "assets");
    const { handler, requests } = mockTransport();
    const store = s3FileStore(
      {
        ...options,
        bucket: "archive.media",
        endpoint: "https://s3.example.com:9443/storage/",
        pathStyle: false,
        prefix: "files/",
      },
      handler,
    );
    await store.put(key, bytes);
    expect(await store.get(key)).toEqual(bytes);
    const destination = {
      hostname: "archive.media.s3.example.com",
      port: 9443,
      path: `/storage/files/${key}`,
    };
    expect(requests).toMatchObject([destination, destination]);
  });

  it("surfaces rejected operations instead of treating denied access as a missing object", async () => {
    const { handler } = mockTransport(403, 403);
    const store = s3FileStore(options, handler);
    const key = newKey(WORKSPACE, "assets");
    await expect(store.put(key, bytes)).rejects.toThrow("The file store refused the upload (403)");
    await expect(store.get(key)).rejects.toThrow("The file store refused the download (403)");
  });

  it("is chosen by the environment, and names missing S3 settings", () => {
    expect(() => fileStoreFromEnv({ FILES_STORE: "s3", S3_BUCKET: "media" })).toThrow(
      "S3_ACCESS_KEY_ID, S3_SECRET_ACCESS_KEY",
    );
    expect(
      fileStoreFromEnv({
        FILES_STORE: "s3",
        S3_BUCKET: "media",
        S3_ACCESS_KEY_ID: "a",
        S3_SECRET_ACCESS_KEY: "b",
      }),
    ).toBeTruthy();
    expect(fileStoreFromEnv({})).toBeTruthy();
  });

  it.skipIf(!testS3Options)(
    "reads existing keys and round-trips and deletes objects on Versity",
    async () => {
      if (!testS3Options) {
        throw new Error("The Versity fixture is disabled.");
      }
      const { endpoint, region, accessKeyId, secretAccessKey, bucket, prefix } = testS3Options;
      const store = s3FileStore(testS3Options);
      const sdk = new S3Client({
        endpoint,
        region,
        credentials: { accessKeyId, secretAccessKey },
        forcePathStyle: true,
        requestChecksumCalculation: "WHEN_REQUIRED",
        responseChecksumValidation: "WHEN_REQUIRED",
      });
      const existingKey = newKey(WORKSPACE, "assets");
      const uploadedKey = newKey(WORKSPACE, "assets");
      const existing = { Bucket: bucket, Key: `${prefix}${existingKey}` };
      const uploaded = { Bucket: bucket, Key: `${prefix}${uploadedKey}` };
      try {
        await sdk.send(new PutObjectCommand({ ...existing, Body: bytes }));
        expect(await store.get(existingKey)).toEqual(bytes);
        await store.put(uploadedKey, bytes, contentType);
        const read = await sdk.send(new GetObjectCommand(uploaded));
        expect(await read.Body?.transformToByteArray()).toEqual(bytes);
        expect(await store.get(newKey(WORKSPACE, "assets"))).toBeNull();
        await sdk.send(new DeleteObjectCommand(uploaded));
        expect(await store.get(uploadedKey)).toBeNull();
      } finally {
        await Promise.allSettled([
          sdk.send(new DeleteObjectCommand(existing)),
          sdk.send(new DeleteObjectCommand(uploaded)),
        ]);
        sdk.destroy();
      }
    },
  );
});
