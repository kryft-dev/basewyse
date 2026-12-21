// Roles and permissions (docs/adr/0014-roles-and-permissions.md): the scope maths, what each
// preset allows, row-level security per area, editing roles, the owner flag, the paid-edition
// seam, and moving the old fixed roles onto the presets (migration 0014).
import { cpSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join as joinPath } from "node:path";
import { fileURLToPath } from "node:url";

import { createDatabase } from "@basewyse/db";
import {
  can,
  CLIENT_PERMISSIONS,
  effective,
  grantersOf,
  implies,
  isPermission,
  PRESET_ROLES,
  preset,
  TEAM_PERMISSIONS,
  visibilityOf,
} from "@basewyse/db/permissions";
import type { Access, Permission } from "@basewyse/db/permissions";
import {
  deal,
  invoice,
  journalLine,
  ledgerAccount,
  membership,
  membershipRole,
  project,
  role,
  task,
  workspace,
} from "@basewyse/db/schema";
import { ORPCError } from "@orpc/server";
import { and, eq, sql } from "drizzle-orm";
import { drizzle } from "drizzle-orm/postgres-js";
import { migrate } from "drizzle-orm/postgres-js/migrator";
import { afterAll, describe, expect, it } from "vite-plus/test";
import { z } from "zod";

import { rolePermissions } from "../src/access.ts";
import { createHub } from "../src/hub.ts";
import { extendAccess } from "../src/index.ts";
import { refuseOwnClaim } from "../src/procedures.ts";
import {
  accessCache,
  agency,
  closeAll,
  database,
  errorCode,
  events,
  givePresets,
  presetIds,
  redis,
  roleNames,
} from "./harness.ts";

afterAll(closeAll);

/** Drizzle's list of migrations, enough to leave the newest out. */
const Journal = z.object({ entries: z.array(z.object({ idx: z.number() }).loose()) }).loose();

const titles = (rows: Array<{ title: string }>) => rows.map((one) => one.title).toSorted();

const holding = (...keys: Array<string>): Access => ({
  owner: false,
  client: false,
  permissions: keys.flatMap((key) => preset(key)?.permissions ?? []),
});

describe("the permission catalogue", () => {
  it("lets a wider scope imply the narrower ones, never the other way", () => {
    expect(implies("deal.view.all", "deal.view.own")).toBe(true);
    expect(implies("task.view.project", "task.view.own")).toBe(true);
    expect(implies("task.view.own", "task.view.project")).toBe(false);
    expect(implies("deal.view.all", "deal.manage.own")).toBe(false);
    expect(implies("invoice.send", "invoice.void")).toBe(false);
    expect(implies("contact.manage", "contact.view.all")).toBe(true);
    expect(implies("contact.view.all", "contact.manage")).toBe(false);
    expect(grantersOf("task.view.own").toSorted()).toEqual(
      ["task.view.all", "task.view.own", "task.view.project"].toSorted(),
    );
    expect(grantersOf("invoice.send")).toEqual(["invoice.send"]);
  });

  it("adds roles up, with no deny rules", () => {
    const rep = holding("sales_rep");
    const dev = holding("developer");
    const both = holding("sales_rep", "developer");
    for (const permission of [...effective(rep), ...effective(dev)]) {
      expect(can(both, permission)).toBe(true);
    }
    expect(effective(both).length).toBeGreaterThan(
      Math.max(effective(rep).length, effective(dev).length),
    );
    expect(can(both, "invoice.view.project")).toBe(false);
  });

  it("gives owners every team permission and clients only portal ones", () => {
    const owner: Access = { owner: true, client: false, permissions: [] };
    expect(TEAM_PERMISSIONS.every((permission) => can(owner, permission))).toBe(true);
    expect(can(owner, "workspace.delete")).toBe(true);
    expect(can(owner, "portal.channel")).toBe(false);
    // A client holding team permissions somehow still gets none of them (ADR 0003).
    const client: Access = {
      owner: false,
      client: true,
      permissions: ["deal.view.all", "portal.projects"],
    };
    expect(can(client, "deal.view.all")).toBe(false);
    expect(can(client, "portal.projects")).toBe(true);
    expect(visibilityOf(client)).toEqual(
      visibilityOf({ owner: false, client: false, permissions: [] }),
    );
    // No role holds an owner-only permission, even if one were stored.
    expect(
      can({ owner: false, client: false, permissions: ["workspace.delete"] }, "workspace.delete"),
    ).toBe(false);
  });

  it("works out each area's visibility from the permissions", () => {
    expect(visibilityOf(holding("developer"))).toEqual({
      projects: "member",
      tasks: "project",
      deals: "none",
      money: "none",
      ledger: "none",
      equity: "none",
      documents: "none",
      records: "none",
      partyTax: "none",
      partyIdentity: "none",
      audit: "none",
      // A developer claims expenses, so sees their own.
      expenses: "own",
      leads: "none",
      outreach: "none",
      // Everyone who does the work sees their own commission.
      commission: "own",
      contacts: "none",
    });
    expect(visibilityOf(holding("sales_rep"))).toMatchObject({
      deals: "own",
      tasks: "own",
      leads: "own",
      outreach: "own",
      commission: "own",
      contacts: "all",
    });
    expect(visibilityOf(holding("sales_lead"))).toMatchObject({
      leads: "all",
      outreach: "all",
      commission: "all",
      contacts: "manage",
    });
    expect(visibilityOf(holding("bookkeeper"))).toMatchObject({
      money: "all",
      ledger: "all",
      equity: "none",
    });
    expect(visibilityOf(holding("cfo"))).toMatchObject({ ledger: "all", equity: "all" });
    expect(visibilityOf(holding("account_manager"))).toMatchObject({
      money: "project",
      deals: "own",
    });
    expect(visibilityOf(holding("observer"))).toMatchObject({
      projects: "all",
      tasks: "all",
      deals: "all",
      money: "none",
    });
  });

  it("keeps presets to permissions of their kind", () => {
    const team = new Set<string>(TEAM_PERMISSIONS);
    const client = new Set<string>(CLIENT_PERMISSIONS);
    expect(PRESET_ROLES.filter((one) => one.client).map((one) => one.name)).toEqual([
      "Client viewer",
      "Client contributor",
      "Client admin",
      "Agency partner",
    ]);
    for (const one of PRESET_ROLES) {
      for (const permission of one.permissions) {
        expect(isPermission(permission)).toBe(true);
        expect((one.client ? client : team).has(permission)).toBe(true);
      }
    }
  });
});

describe("what each preset allows", () => {
  const cases: Array<[string, Array<Permission>, Array<Permission>]> = [
    [
      "ceo",
      ["roles.manage", "invoice.void", "ledger.view.equity", "deal.win"],
      ["ledger.post", "period.close"],
    ],
    [
      "coo",
      ["people.remove", "project.manage.all", "deal.view.all"],
      ["roles.manage", "invoice.send", "deal.win"],
    ],
    [
      "cto",
      ["task.manage.all", "people.invite.staff"],
      ["people.invite.client", "invoice.view.project"],
    ],
    [
      "cfo",
      ["invoice.void", "payment.record", "ledger.view.equity", "period.close", "expense.approve"],
      ["roles.manage", "deal.manage.own"],
    ],
    [
      "bookkeeper",
      ["invoice.send", "payment.record", "ledger.view", "ledger.post"],
      ["invoice.void", "ledger.view.equity", "expense.approve", "period.close"],
    ],
    [
      "accountant",
      ["ledger.view", "ledger.view.equity", "invoice.view.all"],
      ["invoice.create", "payment.record", "task.view.own", "channel.create"],
    ],
    [
      "sales_lead",
      ["deal.manage.all", "deal.win", "deal.reassign"],
      ["project.create", "invoice.create"],
    ],
    [
      "sales_rep",
      ["deal.view.own", "deal.manage.own"],
      ["deal.view.all", "deal.win", "deal.lose", "project.view.project"],
    ],
    [
      "account_manager",
      ["people.invite.client", "invoice.create", "deal.lose"],
      ["invoice.send", "deal.win", "people.invite.staff"],
    ],
    [
      "project_manager",
      ["project.create", "task.assign", "invoice.view.project"],
      ["project.view.all", "invoice.create"],
    ],
    [
      "developer",
      ["project.view.project", "task.manage.project", "channel.create"],
      ["project.view.all", "deal.view.own", "invoice.view.project", "people.view"],
    ],
    ["designer", ["brandkit.manage", "task.manage.project"], ["production.manage"]],
    ["editor", ["asset.upload", "production.view.project"], ["brandkit.manage"]],
    [
      "contractor",
      ["task.manage.project", "time.log.own"],
      ["company.view.all", "channel.create", "people.view"],
    ],
    [
      "observer",
      ["project.view.all", "deal.view.all", "task.view.all"],
      ["task.manage.own", "deal.manage.own", "invoice.view.project"],
    ],
    [
      "client_viewer",
      ["portal.projects", "portal.invoices.view"],
      ["portal.channel", "task.view.own"],
    ],
    ["client_contributor", ["portal.channel", "portal.files.upload"], ["portal.invoices.pay"]],
    [
      "client_admin",
      ["portal.invoices.pay", "portal.documents.sign", "portal.people.invite"],
      ["portal.quotes.view"],
    ],
    ["agency_partner", ["portal.quotes.view", "portal.people.invite"], ["deal.view.own"]],
  ];
  for (const [key, allows, denies] of cases) {
    it(`${preset(key)?.name ?? key}`, () => {
      const found = preset(key);
      expect(found).toBeDefined();
      const access: Access = {
        owner: false,
        client: found?.client ?? false,
        permissions: found?.permissions ?? [],
      };
      for (const one of allows) {
        expect([one, can(access, one)]).toEqual([one, true]);
      }
      for (const one of denies) {
        expect([one, can(access, one)]).toEqual([one, false]);
      }
    });
  }
});

describe("roles in a workspace", () => {
  it("seeds the presets into a new workspace, and makes its creator an owner holding CEO", async () => {
    const { owner, ws } = await agency();
    const roles = await owner.role.list();
    expect(roles.map((one) => one.preset)).toEqual(PRESET_ROLES.map((one) => one.key));
    expect(roles.every((one) => !one.changed)).toBe(true);
    const me = await owner.me();
    expect(me.membership).toMatchObject({ owner: true, client: false, roles: [{ name: "CEO" }] });
    expect(me.membership?.permissions).toContain("workspace.delete");
    expect((await owner.workspace.list()).find((one) => one.id === ws.id)).toMatchObject({
      owner: true,
    });
  });

  it("answers FORBIDDEN, naming the permission, when one is missing", async () => {
    const { owner, join } = await agency();
    const dev = await join("dev", ["developer"]);
    const observer = await join("obs", ["observer"]);
    const oro = await owner.company.create({ name: "Oro" });
    for (const [call, permission] of [
      [() => dev.api.invoice.list({}), "invoice.view.project"],
      [() => dev.api.deal.list(), "deal.view.own"],
      [() => dev.api.member.people(), "people.view"],
      [() => dev.api.project.create({ name: "Mine" }), "project.create"],
      [() => observer.api.deal.create({ title: "Mine", companyId: oro.id }), "deal.manage.own"],
      [() => observer.api.task.create({ title: "Mine" }), "task.manage.own"],
      [() => dev.api.role.update({ id: crypto.randomUUID(), name: "x" }), "roles.manage"],
    ] as const) {
      const error = await call().then(
        () => null,
        (error_: unknown) => error_,
      );
      expect(error).toBeInstanceOf(ORPCError);
      expect(error).toMatchObject({ code: "FORBIDDEN", status: 403, data: { permission } });
    }
  });

  it("keeps the money steps apart: a bookkeeper sends and records but cannot void", async () => {
    const { owner, join } = await agency();
    const books = await join("books", ["bookkeeper"]);
    const oro = await owner.company.create({ name: "Oro" });
    const lines = [{ description: "Work", quantity: 1, unitPriceMinor: 10_000 }];
    const draft = await books.api.invoice.create({ companyId: oro.id, lines });
    const sent = await books.api.invoice.send({ id: draft.id });
    await books.api.payment.record({ invoiceId: sent.id, amountMinor: 1000 });
    expect(await errorCode(books.api.invoice.void({ id: sent.id, reason: "No" }))).toBe(
      "FORBIDDEN",
    );
    expect((await books.api.money.summary()).invoicedThisMonth).toEqual([
      { currency: "USD", minor: 10_000 },
    ]);
  });

  it("refuses anyone approving their own claim", () => {
    const caller = { membership: { id: "a" } };
    expect(() => refuseOwnClaim(caller, "a")).toThrow(ORPCError);
    expect(() => refuseOwnClaim(caller, "b")).not.toThrow();
  });

  it("lets roles.manage change a preset, which takes effect on the next call", async () => {
    const { owner, join, ws } = await agency();
    const dev = await join("dev", ["developer"]);
    const [developer] = await presetIds(owner, ["developer"]);
    expect(await errorCode(dev.api.deal.list())).toBe("FORBIDDEN");
    // Cached after a call.
    expect(await accessCache.get(ws.id, dev.id)).toBeDefined();
    const from = events.length;
    const before = (await owner.role.list()).find((one) => one.id === developer)!;
    const changed = await owner.role.update({
      id: developer,
      permissions: [...before.permissions, "deal.view.own", "deal.manage.own"],
    });
    expect(changed).toMatchObject({ changed: true, memberCount: 1 });
    expect(events.slice(from)).toContainEqual(
      expect.objectContaining({ type: "access.changed", membershipIds: [dev.id] }),
    );
    expect(await errorCode(dev.api.deal.list())).toBe("no error");
    expect((await dev.api.me()).membership?.permissions).toContain("deal.manage.own");

    const reset = await owner.role.reset({ id: developer });
    expect(reset.changed).toBe(false);
    expect(await errorCode(dev.api.deal.list())).toBe("FORBIDDEN");
  });

  it("never lets someone hand out what they do not have", async () => {
    const { owner, join } = await agency();
    const ceo = await join("ceo", ["ceo"]);
    const coo = await join("coo", ["coo"]);
    const dev = await join("dev", ["developer"]);
    const [developer, bookkeeper] = await presetIds(owner, ["developer", "bookkeeper"]);
    const devRole = (await owner.role.list()).find((one) => one.id === developer)!;
    // The CEO preset does not post to the ledger, so a CEO cannot give that to anyone.
    expect(
      await errorCode(
        ceo.api.role.update({
          id: developer,
          permissions: [...devRole.permissions, "ledger.post"],
        }),
      ),
    ).toBe("FORBIDDEN");
    expect(await errorCode(ceo.api.member.setRoles({ id: dev.id, roleIds: [bookkeeper] }))).toBe(
      "FORBIDDEN",
    );
    // Something they have, they can.
    expect(
      await errorCode(
        ceo.api.role.update({
          id: developer,
          permissions: [...devRole.permissions, "deal.view.all"],
        }),
      ),
    ).toBe("no error");
    // An owner can do anything.
    await owner.member.setRoles({ id: dev.id, roleIds: [developer, bookkeeper] });
    expect(await roleNames(dev.api)).toEqual(["Bookkeeper", "Developer"]);
    // Without roles.manage, nothing at all; an invite gives only roles within the inviter's own.
    expect(await errorCode(coo.api.member.setRoles({ id: dev.id, roleIds: [developer] }))).toBe(
      "FORBIDDEN",
    );
    expect(
      await errorCode(coo.api.invitation.create({ email: "x@example.com", roleIds: [bookkeeper] })),
    ).toBe("FORBIDDEN");
    expect(
      await errorCode(coo.api.invitation.create({ email: "y@example.com", roleIds: [developer] })),
    ).toBe("no error");
  });

  it("keeps client roles to portal permissions and client members, in the API and the database", async () => {
    const { owner, join, ws } = await agency();
    const oro = await owner.company.create({ name: "Oro" });
    const client = await join("client", "client", oro.id);
    const dev = await join("dev", ["developer"]);
    const [viewer, developer] = await presetIds(owner, ["client_viewer", "developer"]);
    expect(await errorCode(owner.role.update({ id: viewer, permissions: ["task.view.all"] }))).toBe(
      "BAD_REQUEST",
    );
    expect(
      await errorCode(owner.role.update({ id: developer, permissions: ["portal.projects"] })),
    ).toBe("BAD_REQUEST");
    expect(await errorCode(owner.member.setRoles({ id: client.id, roleIds: [developer] }))).toBe(
      "BAD_REQUEST",
    );
    expect(await errorCode(owner.member.setRoles({ id: dev.id, roleIds: [viewer] }))).toBe(
      "BAD_REQUEST",
    );
    // Underneath, the database refuses both too.
    expect(
      await errorCode(
        database.db
          .update(role)
          .set({ permissions: ["deal.view.all"] })
          .where(eq(role.id, viewer)),
      ),
    ).not.toBe("no error");
    expect(
      await errorCode(
        database.db
          .insert(membershipRole)
          .values({ workspaceId: ws.id, membershipId: client.id, roleId: developer, client: true }),
      ),
    ).not.toBe("no error");
    // A client viewer sees projects and invoices but no channel.
    await owner.member.setRoles({ id: client.id, roleIds: [viewer] });
    expect((await client.api.portal.home()).company?.id).toBe(oro.id);
    expect((await client.api.channel.list()).channels).toEqual([]);
  });

  it("puts creating new roles behind the paid edition's seam", async () => {
    const { owner } = await agency();
    const error = await owner.role.create({ name: "Auditor" }).then(
      () => null,
      (error_: unknown) => error_,
    );
    expect(error).toMatchObject({ code: "PAYMENT_REQUIRED", status: 402 });
    extendAccess({
      createRole: async (tx, made) => {
        const [row] = await tx
          .insert(role)
          .values({ ...made })
          .returning({ id: role.id });
        return row.id;
      },
    });
    try {
      const made = await owner.role.create({ name: "Auditor", permissions: ["ledger.view"] });
      expect(made).toMatchObject({ name: "Auditor", preset: null, permissions: ["ledger.view"] });
    } finally {
      extendAccess({ createRole: undefined });
    }
  });
});

describe("owners", () => {
  it("are made and unmade by owners, and a workspace always keeps one", async () => {
    const { owner, ownerId, join } = await agency();
    const ceo = await join("ceo", ["ceo"]);
    expect(await errorCode(owner.member.setOwner({ id: ownerId, owner: false }))).toBe("CONFLICT");
    expect(await errorCode(ceo.api.member.setOwner({ id: ceo.id, owner: true }))).toBe("FORBIDDEN");
    await owner.member.setOwner({ id: ceo.id, owner: true });
    expect((await ceo.api.me()).membership?.owner).toBe(true);
    await ceo.api.member.setOwner({ id: ownerId, owner: false });
    expect((await owner.me()).membership).toMatchObject({ owner: false, roles: [{ name: "CEO" }] });
    expect(await errorCode(ceo.api.member.setOwner({ id: ceo.id, owner: false }))).toBe("CONFLICT");
  });
});

/** An agency with one of everything, and a way to query as a member under their roles. */
async function studio() {
  const { owner, ownerId, join, ws } = await agency();
  const rep = await join("rep", ["sales_rep"]);
  const other = await join("other", ["sales_rep"]);
  const dev = await join("dev", ["developer"]);
  const books = await join("books", ["bookkeeper"]);
  const cfo = await join("cfo", ["cfo"]);
  const am = await join("am", ["account_manager"]);
  const oro = await owner.company.create({ name: "Oro" });
  const client = await join("client", "client", oro.id);
  const repsDeal = await rep.api.deal.create({ title: "Rep's", companyId: oro.id });
  await other.api.deal.create({ title: "Other's", companyId: oro.id });
  const mine = await owner.project.create({ name: "Mine", companyId: oro.id });
  const theirs = await owner.project.create({ name: "Theirs", companyId: oro.id });
  await owner.project.addMember({ projectId: mine.id, membershipId: dev.id });
  await owner.project.addMember({ projectId: mine.id, membershipId: am.id });
  await owner.task.create({ title: "On mine", projectId: mine.id, assigneeIds: [] });
  await owner.task.create({ title: "On theirs", projectId: theirs.id, assigneeIds: [] });
  const lines = [{ description: "Work", quantity: 1, unitPriceMinor: 10_000 }];
  const onMine = await owner.invoice.create({ companyId: oro.id, projectId: mine.id, lines });
  await owner.invoice.send({ id: onMine.id });
  const onTheirs = await owner.invoice.create({ companyId: oro.id, projectId: theirs.id, lines });
  await owner.invoice.send({ id: onTheirs.id });
  // A partner's capital account, which only ledger.view.equity reads.
  const [capital] = await database.db
    .insert(ledgerAccount)
    .values({
      workspaceId: ws.id,
      code: "capital",
      path: "Equity:Partner capital",
      name: "Partner capital",
      kind: "equity",
      sensitive: true,
    })
    .returning({ id: ledgerAccount.id });
  const as = async <T>(
    who: { id: string },
    keys: Array<string>,
    fn: Parameters<typeof database.withWorkspace<T>>[1],
  ) =>
    database.withWorkspace(ws.id, fn, {
      membershipId: who.id,
      visibility: visibilityOf(holding(...keys)),
    });
  return {
    owner,
    ownerId,
    ws,
    rep,
    other,
    dev,
    books,
    cfo,
    am,
    client,
    oro,
    repsDeal,
    mine,
    theirs,
    capital,
    as,
  };
}

describe("row-level security per area", () => {
  it("shows a sales rep their own deals only, and a developer none", async () => {
    const f = await studio();
    expect(
      titles(await f.as(f.rep, ["sales_rep"], (tx) => tx.select({ title: deal.title }).from(deal))),
    ).toEqual(["Rep's"]);
    expect(
      await f.as(f.dev, ["developer"], (tx) => tx.select({ title: deal.title }).from(deal)),
    ).toEqual([]);
    // Nor can the rep write a deal for someone else.
    expect(
      await errorCode(
        f.as(f.rep, ["sales_rep"], (tx) =>
          tx.update(deal).set({ ownerId: f.other.id }).where(eq(deal.id, f.repsDeal.id)),
        ),
      ),
    ).not.toBe("no error");
  });

  it("shows a developer the projects and tasks they are on, and no money", async () => {
    const f = await studio();
    const seen = await f.as(f.dev, ["developer"], async (tx) => ({
      projects: (await tx.select({ name: project.name }).from(project)).map((one) => one.name),
      tasks: (await tx.select({ title: task.title }).from(task)).map((one) => one.title),
      invoices: await tx.select({ id: invoice.id }).from(invoice),
      accounts: await tx.select({ id: ledgerAccount.id }).from(ledgerAccount),
    }));
    expect(seen).toEqual({ projects: ["Mine"], tasks: ["On mine"], invoices: [], accounts: [] });
  });

  it("shows an account manager the invoices of their own projects only", async () => {
    const f = await studio();
    const projects = await f.as(f.am, ["account_manager"], (tx) =>
      tx.select({ projectId: invoice.projectId }).from(invoice),
    );
    expect(projects).toEqual([{ projectId: f.mine.id }]);
    expect((await f.am.api.invoice.list({})).invoices.map((one) => one.project?.id)).toEqual([
      f.mine.id,
    ]);
  });

  it("shows a bookkeeper the ledger but not equity, and a CFO both", async () => {
    const f = await studio();
    const accounts = (who: { id: string }, key: string) =>
      f.as(who, [key], async (tx) =>
        (await tx.select({ code: ledgerAccount.code }).from(ledgerAccount)).map((one) => one.code),
      );
    expect(await accounts(f.books, "bookkeeper")).not.toContain("capital");
    expect(await accounts(f.books, "bookkeeper")).toContain("receivable");
    expect(await accounts(f.cfo, "cfo")).toContain("capital");
    expect(
      await f.as(f.books, ["bookkeeper"], (tx) =>
        tx
          .select({ id: journalLine.id })
          .from(journalLine)
          .where(eq(journalLine.accountId, f.capital.id)),
      ),
    ).toEqual([]);
  });

  it("holds a client to their company even with every team scope set (ADR 0003)", async () => {
    const f = await studio();
    const { ws } = f;
    const other = await f.owner.company.create({ name: "Other" });
    await f.owner.project.create({ name: "Other's", companyId: other.id });
    const seen = await database.db.transaction(async (tx) => {
      // As withWorkspace sets a client's transaction, then with the team's widest scopes on top.
      await tx.execute(
        sql`select set_config('app.workspace_id', ${ws.id}, true), set_config('app.client_company_id', ${f.oro.id}, true), set_config('app.membership_id', ${f.client.id}, true)`,
      );
      for (const area of ["projects", "tasks", "deals", "money", "ledger", "equity"]) {
        await tx.execute(sql`select set_config(${`app.scope.${area}`}, 'all', true)`);
      }
      await tx.execute(sql`set local role basewyse_app`);
      return {
        projects: (await tx.select({ companyId: project.companyId }).from(project)).map(
          (one) => one.companyId,
        ),
        tasks: await tx.select({ id: task.id }).from(task),
        deals: await tx.select({ id: deal.id }).from(deal),
        sensitive: await tx
          .select({ id: ledgerAccount.id })
          .from(ledgerAccount)
          .where(eq(ledgerAccount.sensitive, true)),
      };
    });
    expect(new Set(seen.projects)).toEqual(new Set([f.oro.id]));
    expect(seen).toMatchObject({ tasks: [], deals: [], sensitive: [] });
  });

  it("sees nothing of an area whose scope a transaction forgot to set", async () => {
    const f = await studio();
    const seen = await database.db.transaction(async (tx) => {
      await tx.execute(sql`select set_config('app.workspace_id', ${f.ws.id}, true)`);
      await tx.execute(sql`set local role basewyse_app`);
      return {
        deals: await tx.select({ id: deal.id }).from(deal),
        projects: await tx.select({ id: project.id }).from(project),
        invoices: await tx.select({ id: invoice.id }).from(invoice),
      };
    });
    expect(seen).toEqual({ deals: [], projects: [], invoices: [] });
  });
});

describe("sockets when roles change", () => {
  it("closes the sockets of the members whose roles changed, as on removal", async () => {
    const hub = createHub({ database, publish: async () => {} });
    const closed: Array<string> = [];
    const peer = (id: string, membershipId: string) => ({
      id,
      workspaceId: "w",
      membershipId,
      send: () => {},
      close: () => closed.push(id),
    });
    hub.add(peer("s1", "m1"));
    hub.add(peer("s2", "m2"));
    await hub.deliver(
      JSON.stringify({ type: "access.changed", workspaceId: "w", membershipIds: ["m1"] }),
    );
    expect(closed).toEqual(["s1"]);
  });

  it("forgets cached permissions when a member is removed", async () => {
    const { owner, join, ws } = await agency();
    const dev = await join("dev", ["developer"]);
    await dev.api.myWork.list();
    expect(await accessCache.get(ws.id, dev.id)).toBeDefined();
    await owner.member.remove({ id: dev.id });
    expect(await accessCache.get(ws.id, dev.id)).toBeUndefined();
  });
});

describe("role migrations", () => {
  it("moves old roles to presets and adds CEO signing only to the previous default", async () => {
    const base = process.env.DATABASE_URL!;
    const name = `basewyse_migration_${crypto.randomUUID().slice(0, 8)}`;
    await database.db.execute(sql.raw(`create database ${name}`));
    const url = new URL(base);
    url.pathname = `/${name}`;
    const scratch = createDatabase(url.toString());
    const folder = fileURLToPath(new URL("../../db/migrations", import.meta.url));
    const before = mkdtempSync(joinPath(tmpdir(), "basewyse-migrations-"));
    const [ws, ownerU, adminU, staffU, sellerU, clientU] = Array.from({ length: 6 }, () =>
      crypto.randomUUID(),
    );
    const legacyCacheKey = `access:${ws}`;
    const preRetirementCacheKey = `access:v2:${ws}`;
    try {
      // Every migration before 0014, then the data the old roles made.
      cpSync(folder, before, { recursive: true });
      const journalPath = joinPath(before, "meta", "_journal.json");
      const journal = Journal.parse(JSON.parse(readFileSync(journalPath, "utf8")));
      const stopBefore = (idx: number) =>
        writeFileSync(
          journalPath,
          JSON.stringify({ ...journal, entries: journal.entries.filter((one) => one.idx < idx) }),
        );
      stopBefore(14);
      const migrator = drizzle({ client: scratch.client });
      await migrate(migrator, { migrationsFolder: before });

      const m = Object.fromEntries(
        ["owner", "admin", "staff", "seller", "client"].map((k) => [k, crypto.randomUUID()]),
      );
      const companyId = crypto.randomUUID();
      const run = (text: string) => scratch.client.unsafe(text);
      await run(
        `insert into workspace (id, name, slug) values ('${ws}', 'Old', 'old-${ws.slice(0, 6)}')`,
      );
      for (const [user, label] of [
        [ownerU, "o"],
        [adminU, "a"],
        [staffU, "s"],
        [sellerU, "d"],
        [clientU, "c"],
      ]) {
        await run(
          `insert into "user" (id, name, email) values ('${user}', '${label}', '${label}-${user.slice(0, 6)}@example.com')`,
        );
      }
      await run(`insert into membership (id, workspace_id, user_id, role) values
        ('${m.owner}', '${ws}', '${ownerU}', 'owner'), ('${m.admin}', '${ws}', '${adminU}', 'admin'),
        ('${m.staff}', '${ws}', '${staffU}', 'staff'), ('${m.seller}', '${ws}', '${sellerU}', 'staff')`);
      await run(
        `insert into company (id, workspace_id, name, created_by_id) values ('${companyId}', '${ws}', 'Oro', '${m.owner}')`,
      );
      await run(
        `insert into membership (id, workspace_id, user_id, role, company_id) values ('${m.client}', '${ws}', '${clientU}', 'client', '${companyId}')`,
      );
      await run(
        `insert into deal (workspace_id, company_id, title, owner_id, created_by_id) values ('${ws}', '${companyId}', 'Theirs', '${m.seller}', '${m.owner}')`,
      );
      await run(`insert into invitation (workspace_id, email, role, status, expires_at, inviter_id, invited_by_id) values
        ('${ws}', 'new-admin@example.com', 'admin', 'pending', now() + interval '1 day', '${ownerU}', '${m.owner}'),
        ('${ws}', 'new-client@example.com', 'client', 'pending', now() + interval '1 day', '${ownerU}', '${m.owner}')`);

      stopBefore(44);
      await migrate(migrator, { migrationsFolder: before });

      const [oldCeo] = await scratch.db
        .select()
        .from(role)
        .where(and(eq(role.workspaceId, ws), eq(role.preset, "ceo")));
      expect(oldCeo.permissions).not.toContain("document.sign_on_behalf");
      await redis.hset(legacyCacheKey, m.owner, JSON.stringify(oldCeo.permissions));
      await redis.hset(
        preRetirementCacheKey,
        m.owner,
        JSON.stringify([...oldCeo.permissions, "document.sign_on_behalf"]),
      );
      const variants = [
        {
          slug: "limited-ceo",
          name: oldCeo.name,
          permissions: oldCeo.permissions.filter((permission) => permission !== "document.send"),
        },
        {
          slug: "expanded-ceo",
          name: oldCeo.name,
          permissions: [...oldCeo.permissions, "ledger.post"],
        },
        { slug: "renamed-ceo", name: "Managing director", permissions: oldCeo.permissions },
        {
          slug: "explicit-signer",
          name: oldCeo.name,
          permissions: ["document.view.all", "document.sign_on_behalf"],
        },
      ];
      const customized = await Promise.all(
        variants.map(async ({ slug, name, permissions }) => {
          const [existing] = await scratch.db
            .insert(workspace)
            .values({ name: slug, slug })
            .returning({ id: workspace.id });
          const [before] = await scratch.db
            .insert(role)
            .values({
              workspaceId: existing.id,
              preset: "ceo",
              name,
              description: oldCeo.description,
              permissions,
            })
            .returning();
          return before;
        }),
      );
      await migrate(migrator, { migrationsFolder: folder });

      const [upgraded] = await scratch.db.select().from(role).where(eq(role.id, oldCeo.id));
      expect(upgraded.permissions.toSorted()).toEqual(preset("ceo")!.permissions.toSorted());
      expect(await redis.hexists(legacyCacheKey, m.owner)).toBe(1);
      const permissions = await rolePermissions({ database: scratch, accessCache }, ws, m.owner);
      expect(permissions).toContain("document.sign_on_behalf");
      expect(permissions).not.toContain("render.run");
      expect(await accessCache.get(ws, m.owner)).toEqual(permissions);
      for (const original of customized) {
        const [current] = await scratch.db.select().from(role).where(eq(role.id, original.id));
        expect(current).toEqual({
          ...original,
          permissions: original.permissions.filter((permission) => permission !== "render.run"),
        });
      }

      const flags = await scratch.db
        .select({
          id: membership.id,
          owner: membership.owner,
          client: membership.client,
          role: membership.role,
        })
        .from(membership);
      const flagOf = new Map(flags.map((one) => [one.id, one]));
      expect(flagOf.get(m.owner)).toMatchObject({ owner: true, client: false, role: "owner" });
      expect(flagOf.get(m.admin)).toMatchObject({ owner: false, client: false, role: "member" });
      expect(flagOf.get(m.client)).toMatchObject({ owner: false, client: true, role: "client" });
      const held = await scratch.db
        .select({ membershipId: membershipRole.membershipId, preset: role.preset })
        .from(membershipRole)
        .innerJoin(role, eq(role.id, membershipRole.roleId));
      const presetsOf = (id: string) =>
        held
          .filter((one) => one.membershipId === id)
          .flatMap((one) => (one.preset ? [one.preset] : []))
          .toSorted();
      expect(presetsOf(m.owner)).toEqual(["ceo"]);
      expect(presetsOf(m.admin)).toEqual(["cfo", "coo"]);
      expect(presetsOf(m.staff)).toEqual(["developer"]);
      expect(presetsOf(m.seller)).toEqual(["developer", "sales_rep"]);
      expect(presetsOf(m.client)).toEqual(["client_contributor"]);
      const seeded = await scratch.db
        .select({ preset: role.preset, permissions: role.permissions })
        .from(role)
        .where(eq(role.workspaceId, ws));
      expect(seeded.flatMap((one) => (one.preset ? [one.preset] : [])).toSorted()).toEqual(
        PRESET_ROLES.map((one) => one.key).toSorted(),
      );
      const invites = await scratch.client.unsafe<
        Array<{ email: string; client: boolean; presets: Array<string> }>
      >(
        `select i.email, i.client, array(select r.preset from role r where r.id = any(i.role_ids) order by 1) as presets from invitation i order by 1`,
      );
      expect([...invites]).toEqual([
        { email: "new-admin@example.com", client: false, presets: ["cfo", "coo"] },
        { email: "new-client@example.com", client: true, presets: ["client_contributor"] },
      ]);
    } finally {
      await scratch.close();
      rmSync(before, { recursive: true, force: true });
      await database.db.execute(sql.raw(`drop database if exists ${name}`));
      await accessCache.forget(ws);
      await redis.del(legacyCacheKey, preRetirementCacheKey);
    }
  });
});

describe("member list", () => {
  it("shows each member's roles and the owner flag to people.view", async () => {
    const { owner, join } = await agency();
    const both = await join("both", ["developer", "designer"]);
    const people = await owner.member.people();
    expect(people.find((one) => one.id === both.id)).toMatchObject({
      owner: false,
      client: false,
      roles: expect.arrayContaining([
        expect.objectContaining({ name: "Developer" }),
        expect.objectContaining({ name: "Designer" }),
      ]),
    });
    expect(people.find((one) => one.owner)?.roles.map((one) => one.name)).toEqual(["CEO"]);
    await givePresets((await owner.workspace.list())[0].id, both.id, ["observer"]);
    expect(await roleNames(both.api)).toEqual(["Observer"]);
    const rows = await database.db
      .select()
      .from(membershipRole)
      .where(and(eq(membershipRole.membershipId, both.id)));
    expect(rows).toHaveLength(1);
  });
});
