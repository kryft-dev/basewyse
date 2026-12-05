import { afterAll, describe, expect, it } from "vite-plus/test";

import { openApiHandler } from "../src/index.ts";
import { auth, closeAll, database, limiter } from "./harness.ts";

afterAll(closeAll);

const get = async (path: string) => {
  const { response } = await openApiHandler.handle(new Request(`http://localhost:3000${path}`), {
    prefix: "/api/v1",
    context: {
      headers: new Headers(),
      auth,
      database,
      realtime: { publish: async () => {} },
      mail: { sendInvitation: async () => {}, sendInvoiceReminder: async () => {} },
      limiter,
    },
  });
  return response;
};

describe("the API reference page", () => {
  it("runs its CDN script sandboxed, away from the instance's origin and cookies", async () => {
    const response = await get("/api/v1/docs");
    expect(response?.status).toBe(200);
    expect(response?.headers.get("content-security-policy")).toMatch(
      /(^|;\s*)sandbox allow-scripts/,
    );
  });

  it("still serves the OpenAPI document as plain JSON", async () => {
    const response = await get("/api/v1/spec.json");
    expect(response?.status).toBe(200);
    expect(response?.headers.get("content-type")).toContain("application/json");
  });
});
