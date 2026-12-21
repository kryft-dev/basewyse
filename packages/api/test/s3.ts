import type { S3Options } from "../src/storage.ts";

/** The local Versity gateway from the dev Compose file. */
export const testS3Options: S3Options | undefined =
  process.env.BASEWYSE_TEST_S3 === "1"
    ? {
        bucket: "basewyse",
        region: "us-east-1",
        endpoint: "http://127.0.0.1:59000",
        accessKeyId: "basewyse",
        secretAccessKey: "basewyse-dev-only",
        prefix: "api-tests/",
      }
    : undefined;
