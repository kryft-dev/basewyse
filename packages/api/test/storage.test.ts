// The file store's contract (src/storage.ts): the local folder and an S3-compatible bucket behave
// the same. The bucket is a mock that checks each request is signed with Signature Version 4.
import { createHash } from "node:crypto";
import { mkdtemp } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { describe, expect, it } from "vite-plus/test";

import { fileStoreFromEnv, localFileStore, newKey, s3FileStore } from "../src/storage.ts";
import type { FileStore } from "../src/storage.ts";

const WORKSPACE = "6f1c1e8e-3f53-4a52-9a43-2a0f6c1b9d10";

/** An in-memory S3 bucket behind `fetch`, refusing requests that are not signed. */
function mockBucket() {
  const objects = new Map<string, { bytes: Uint8Array; type: string | null }>();
  const requests: Array<{ method: string; url: string; headers: Headers }> = [];
  const fetcher = (async (input: string | URL | Request, init?: RequestInit) => {
    const url = String(input);
    const headers = new Headers(init?.headers);
    const method = init?.method ?? "GET";
    requests.push({ method, url, headers });
    const auth = headers.get("authorization") ?? "";
    if (
      !/^AWS4-HMAC-SHA256 Credential=key-id\/\d{8}\/auto\/s3\/aws4_request, SignedHeaders=[a-z0-9;-]+, Signature=[0-9a-f]{64}$/.test(
        auth,
      )
    ) {
      return new Response("unsigned", { status: 403 });
    }
    const path = new URL(url).pathname;
    if (method === "PUT") {
      const bytes = new Uint8Array(await new Response(init?.body).arrayBuffer());
      const hash = createHash("sha256").update(bytes).digest("hex");
      if (headers.get("x-amz-content-sha256") !== hash) {
        return new Response("bad hash", { status: 400 });
      }
      objects.set(path, { bytes, type: headers.get("content-type") });
      return new Response(null, { status: 200 });
    }
    const found = objects.get(path);
    return found ? new Response(found.bytes) : new Response("NoSuchKey", { status: 404 });
  }) as typeof fetch;
  return { objects, requests, fetcher };
}

const clock = () => new Date("2026-12-04T10:00:00Z");

async function contract(store: FileStore) {
  const key = newKey(WORKSPACE, "assets");
  const bytes = new TextEncoder().encode("a frame of video");
  await store.put(key, bytes, "video/mp4");
  expect(new TextDecoder().decode((await store.get(key)) ?? new Uint8Array())).toBe(
    "a frame of video",
  );
  expect(await store.get(newKey(WORKSPACE, "assets"))).toBeNull();
  // A key the store did not make is refused before anything is read or written.
  await expect(store.put("../../etc/passwd", bytes)).rejects.toThrow("Not a file key");
  await expect(store.get(`${WORKSPACE}/assets/../../x`)).rejects.toThrow("Not a file key");
}

describe("file stores", () => {
  it("keeps and returns bytes in a local folder", async () => {
    await contract(localFileStore(await mkdtemp(join(tmpdir(), "basewyse-store-"))));
  });

  it("keeps and returns bytes in an S3-compatible bucket, signing every request", async () => {
    const bucket = mockBucket();
    const store = s3FileStore(
      {
        bucket: "media",
        region: "auto",
        accessKeyId: "key-id",
        secretAccessKey: "secret",
        endpoint: "http://localhost:59000",
        prefix: "basewyse/",
      },
      bucket.fetcher,
    );
    await contract(store);
    const [put] = bucket.requests;
    // Path style, under the prefix, with the content type and date signed.
    expect(put.url).toMatch(/^http:\/\/localhost:59000\/media\/basewyse\/[0-9a-f-]{36}\/assets\//);
    expect(put.headers.get("authorization")).toContain(
      "SignedHeaders=content-type;host;x-amz-content-sha256;x-amz-date",
    );
    expect([...bucket.objects.values()][0].type).toBe("video/mp4");
  });

  it("signs the same request the same way, and differently for another secret", async () => {
    const signatureWith = async (secret: string) => {
      const bucket = mockBucket();
      const store = s3FileStore(
        { bucket: "media", region: "auto", accessKeyId: "key-id", secretAccessKey: secret },
        bucket.fetcher,
        clock,
      );
      await store.get(`${WORKSPACE}/assets/${WORKSPACE}`);
      return bucket.requests[0];
    };
    const first = await signatureWith("one");
    const again = await signatureWith("one");
    const other = await signatureWith("two");
    // Virtual-host style on AWS when no endpoint is given.
    expect(first.url).toBe(`https://media.s3.auto.amazonaws.com/${WORKSPACE}/assets/${WORKSPACE}`);
    expect(first.headers.get("x-amz-date")).toBe("20261204T100000Z");
    expect(first.headers.get("authorization")).toBe(again.headers.get("authorization"));
    expect(first.headers.get("authorization")).not.toBe(other.headers.get("authorization"));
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
});
