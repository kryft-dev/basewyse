// Print links (docs/api.md, Print links): a browser with no session opens one invoice, for a few
// minutes, as the member who asked would see it, and nothing else.
import { afterAll, describe, expect, it, vi } from "vite-plus/test";
import { z } from "zod";

import { PRINT_LINK_SECONDS } from "../src/print.ts";
import { agency, clientFor, closeAll, errorCode } from "./harness.ts";

afterAll(closeAll);

const lines = [{ description: "Design", quantity: 2, unitPriceMinor: 10_000 }];
/** Calls made with no session at all, as the system browser makes them. */
const nobody = clientFor(new Headers());
const tokenOf = (path: string) => path.split("/").at(-1)!;

async function studio() {
  const team = await agency("Studio");
  const oro = await team.owner.company.create({ name: "Oro" });
  const acme = await team.owner.company.create({ name: "Acme" });
  const sent = await team.owner.invoice.create({ companyId: oro.id, lines, notes: "Thanks" });
  await team.owner.invoice.send({ id: sent.id });
  const draft = await team.owner.invoice.create({ companyId: oro.id, lines });
  const theirs = await team.owner.invoice.create({ companyId: acme.id, lines });
  await team.owner.invoice.send({ id: theirs.id });
  const client = await team.join("client", "client", oro.id);
  const staff = await team.join("staff", "staff");
  return { ...team, oro, sent, draft, theirs, client, staff };
}

describe("print links", () => {
  it("open one invoice without a session, for a few minutes", async () => {
    const { owner, sent } = await studio();
    const link = await owner.invoice.printLink({ id: sent.id });
    expect(link.path).toMatch(/^\/print\/link\/[\w-]+\.[\w-]+$/);
    const inFive = Date.now() + PRINT_LINK_SECONDS * 1000;
    expect(Math.abs(link.expiresAt.getTime() - inFive)).toBeLessThan(5000);

    const printed = await nobody.print.invoice({ token: tokenOf(link.path) });
    expect(printed).toMatchObject({ id: sent.id, number: 1, notes: "Thanks", totalMinor: 20_000 });
    // Only what the sheet shows: not the ledger's entries, nor who made it.
    expect(printed).not.toHaveProperty("entries");
    expect(printed).not.toHaveProperty("createdBy");

    // Later, it no longer works.
    const now = Date.now();
    const later = vi.spyOn(Date, "now").mockReturnValue(now + (PRINT_LINK_SECONDS + 1) * 1000);
    try {
      expect(await errorCode(nobody.print.invoice({ token: tokenOf(link.path) }))).toBe(
        "NOT_FOUND",
      );
    } finally {
      later.mockRestore();
    }
  });

  it("refuse a token that was changed, or made up", async () => {
    const { owner, sent, theirs } = await studio();
    const token = tokenOf((await owner.invoice.printLink({ id: sent.id })).path);
    const [body, signature] = token.split(".");
    const claims = z
      .object({ i: z.string() })
      .loose()
      .parse(JSON.parse(Buffer.from(body, "base64url").toString("utf8")));
    const swapped = Buffer.from(JSON.stringify({ ...claims, i: theirs.id })).toString("base64url");
    for (const forged of [`${swapped}.${signature}`, `${body}.AAAA`, body, "x.y.z", ""]) {
      expect(await errorCode(nobody.print.invoice({ token: forged }))).toBe("NOT_FOUND");
    }
  });

  it("give a client their own company's sent invoices only, as the portal shows them", async () => {
    const { client, sent, draft, theirs } = await studio();
    for (const id of [draft.id, theirs.id]) {
      expect(await errorCode(client.api.portal.printLink({ id }))).toBe("NOT_FOUND");
    }
    const link = await client.api.portal.printLink({ id: sent.id });
    const printed = await nobody.print.invoice({ token: tokenOf(link.path) });
    expect(printed.id).toBe(sent.id);
    expect(printed.from).toBe("Studio");
  });

  it("are for owners, admins and clients; a removed member's links stop working", async () => {
    const { owner, staff, sent, join } = await studio();
    expect(await errorCode(staff.api.invoice.printLink({ id: sent.id }))).toBe("FORBIDDEN");
    expect(await errorCode(staff.api.portal.printLink({ id: sent.id }))).toBe("FORBIDDEN");
    const admin = await join("admin", "admin");
    const token = tokenOf((await admin.api.invoice.printLink({ id: sent.id })).path);
    expect(await errorCode(nobody.print.invoice({ token }))).toBe("no error");
    await owner.member.remove({ id: admin.id });
    expect(await errorCode(nobody.print.invoice({ token }))).toBe("NOT_FOUND");
  });
});
