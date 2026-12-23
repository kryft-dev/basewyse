import { describe, expect, it } from "vite-plus/test";

import { resourceDestination } from "../src/lib/resource-sign-in-path.ts";

const invoiceId = "f45e104d-1fd0-4fda-aa51-92dce2e8aa34";
const workspaceId = "9c32ef7e-109f-443d-af13-e54a15f70bcc";

describe("invoice checkout return destinations", () => {
  it.each(["return", "cancel"])("keeps the %s marker through client sign-in", (checkout) => {
    const href = `/portal/invoices/${invoiceId}?workspaceId=${workspaceId}&checkout=${checkout}`;
    expect(resourceDestination(href)).toEqual({ href, workspaceId, client: true });
  });

  it("restricts checkout markers to valid client invoice links", () => {
    for (const href of [
      `/finance/invoices/${invoiceId}?workspaceId=${workspaceId}&checkout=return`,
      `/portal/projects/${invoiceId}?workspaceId=${workspaceId}&checkout=return`,
      `/portal/invoices/${invoiceId}?workspaceId=invalid&checkout=return`,
      `/portal/invoices/${invoiceId}?workspaceId=${workspaceId}&checkout=paid`,
      `/portal/invoices/${invoiceId}?workspaceId=${workspaceId}&checkout=return&next=https://example.com`,
      `https://example.com/portal/invoices/${invoiceId}?workspaceId=${workspaceId}&checkout=return`,
    ]) {
      expect(resourceDestination(href)).toBeUndefined();
    }
  });
});
