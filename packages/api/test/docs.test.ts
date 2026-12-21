import { afterAll, describe, expect, it } from "vite-plus/test";
import { z } from "zod";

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

  it("omits runner routes while keeping project margin and approvals", async () => {
    const response = await get("/api/v1/spec.json");
    const spec = z
      .object({ paths: z.record(z.string(), z.looseObject({})) })
      .parse(await response?.json());
    expect(spec.paths["/productions/{projectId}/margin"]).toBeDefined();
    expect(spec.paths["/approvals"]).toBeDefined();
    expect(Object.keys(spec.paths).filter((path) => path.split("/").includes("renders"))).toEqual(
      [],
    );
  });
});
