import { membership } from "@basewyse/db/schema";
import { eq } from "drizzle-orm";
import { afterAll, describe, expect, it } from "vite-plus/test";

import { authorizeSocket } from "../src/socket.ts";
import { auth, clientFor, closeAll, database, newSession } from "./harness.ts";

afterAll(closeAll);

const trustedOrigins = ["http://localhost:3000"];

const check = (headers: Headers, workspaceId?: string) =>
  authorizeSocket({ headers, auth, database, trustedOrigins, workspaceId });

async function memberWithWorkspace(label: string) {
  const session = await newSession(label);
  const workspace = await clientFor(session.headers).workspace.create({ name: label });
  return { ...session, workspaceId: workspace.id };
}

describe("authorizeSocket", () => {
  it("needs a session", async () => {
    expect(await check(new Headers())).toMatchObject({ ok: false, status: 401 });
  });

  it("needs an active workspace", async () => {
    const { headers } = await newSession("drifter");
    expect(await check(headers)).toMatchObject({ ok: false, status: 409 });
  });

  it("lets a member in to their active workspace", async () => {
    const { headers, workspaceId } = await memberWithWorkspace("member");
    expect(await check(headers)).toMatchObject({ ok: true, workspaceId });
  });

  it("refuses a handshake another site started with the person's cookie", async () => {
    const { headers, workspaceId } = await memberWithWorkspace("victim");
    const forged = new Headers(headers);
    forged.set("origin", "https://evil.example");
    forged.set("host", "localhost:3000");
    expect(await check(forged)).toMatchObject({ ok: false, status: 403 });
    // The same request from the instance's own page is fine.
    forged.set("origin", "http://localhost:3000");
    expect(await check(forged)).toMatchObject({ ok: true, workspaceId });
  });

  it("stops passing once the session is signed out", async () => {
    const { headers, token, workspaceId } = await memberWithWorkspace("leaver");
    expect(await check(headers, workspaceId)).toMatchObject({ ok: true });
    await (await auth.$context).internalAdapter.deleteSession(token);
    expect(await check(headers, workspaceId)).toMatchObject({ ok: false, status: 401 });
  });

  it("stops passing once the membership is removed", async () => {
    const { headers, user, workspaceId } = await memberWithWorkspace("removed");
    await database.db.delete(membership).where(eq(membership.userId, user.id));
    expect(await check(headers, workspaceId)).toMatchObject({ ok: false, status: 403 });
  });
});
