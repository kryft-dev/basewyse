import { createHash } from "node:crypto";
import { cpSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { fileURLToPath } from "node:url";

import { createDatabase } from "@basewyse/db";
import { asset, project, production, role } from "@basewyse/db/schema";
import { eq, sql } from "drizzle-orm";
import { drizzle } from "drizzle-orm/postgres-js";
import { migrate } from "drizzle-orm/postgres-js/migrator";
import { afterAll, expect, it } from "vite-plus/test";
import { z } from "zod";

import { loadApprovals } from "../src/approvals.ts";
import { accountFor, post } from "../src/ledger.ts";
import { marginOf } from "../src/project-costs.ts";
import { localFileStore, newKey } from "../src/storage.ts";
import { closeAll, database } from "./harness.ts";

afterAll(closeAll);

const Journal = z.object({ entries: z.array(z.object({ idx: z.number() }).loose()) }).loose();

it("preserves the ledger, costs, files and named preview evidence from before runner retirement", async () => {
  const databaseName = `basewyse_retirement_${crypto.randomUUID().slice(0, 8)}`;
  const url = new URL(process.env.DATABASE_URL!);
  url.pathname = `/${databaseName}`;
  const temp = mkdtempSync(join(tmpdir(), "basewyse-retirement-"));
  const folder = join(temp, "migrations");
  await database.db.execute(sql.raw(`create database ${databaseName}`));
  const scratch = createDatabase(url.toString());
  try {
    cpSync(fileURLToPath(new URL("../../db/migrations", import.meta.url)), folder, {
      recursive: true,
    });
    const journalPath = join(folder, "meta", "_journal.json");
    const journal = Journal.parse(JSON.parse(readFileSync(journalPath, "utf8")));
    const migrateThrough = async (idx?: number) => {
      writeFileSync(
        journalPath,
        JSON.stringify(
          idx === undefined
            ? journal
            : { ...journal, entries: journal.entries.filter((one) => one.idx <= idx) },
        ),
      );
      await migrate(drizzle({ client: scratch.client }), { migrationsFolder: folder });
    };
    await migrateThrough(46);

    const old = scratch.db;
    // The fixture is seeded against the schema from before migration 0047.
    const [{ id: workspaceId }] = await old.execute<{ id: string }>(sql`
      insert into workspace (name, slug) values ('Studio', 'studio') returning id
    `);
    const [requester, approver] = await old.execute<{ id: string }>(sql`
      insert into "user" (name, email)
      values ('Producer', 'producer@example.com'), ('Client', 'client@example.com')
      returning id
    `);
    const [staff] = await old.execute<{ id: string }>(sql`
      insert into membership (workspace_id, user_id, owner, role)
      values (${workspaceId}, ${requester.id}, true, 'owner') returning id
    `);
    const [customer] = await old.execute<{ id: string }>(sql`
      insert into company (workspace_id, name, created_by_id)
      values (${workspaceId}, 'Oro', ${staff.id}) returning id
    `);
    const [client] = await old.execute<{ id: string }>(sql`
      insert into membership (workspace_id, user_id, client, company_id, role)
      values (${workspaceId}, ${approver.id}, true, ${customer.id}, 'client') returning id
    `);
    const [video] = await old.execute<{ id: string }>(sql`
      insert into project (workspace_id, company_id, name, created_by_id)
      values (${workspaceId}, ${customer.id}, 'Launch reel', ${staff.id}) returning id
    `);
    await old.execute(sql`
      insert into role (workspace_id, name, permissions)
      values (${workspaceId}, 'Studio editor', array['render.run', 'asset.upload'])
    `);
    await old.execute(sql`
      insert into production (workspace_id, project_id, stage, created_by_id)
      values (${workspaceId}, ${video.id}, 'final_render', ${staff.id})
    `);

    const previewRunId = crypto.randomUUID();
    const finalRunId = crypto.randomUUID();
    const approvalId = crypto.randomUUID();
    const outputId = crypto.randomUUID();
    const assetOnlyRunId = crypto.randomUUID();
    const assetOnlyApprovalId = crypto.randomUUID();
    const archivedOutputId = crypto.randomUUID();
    const evidenceUrl = "https://example.com/output-preview.mp4";
    const previewPath = newKey(workspaceId, "assets");
    const archivedOutputPath = newKey(workspaceId, "assets");
    const files = localFileStore(join(temp, "files"));
    const bytes = new TextEncoder().encode("legacy preview");
    await files.put(previewPath, bytes);
    await files.put(archivedOutputPath, bytes);
    const sha256 = createHash("sha256").update(bytes).digest("hex");
    await old.execute(sql`
      insert into render_run (id, workspace_id, project_id, reported_by_id, status, currency, cost_minor, outputs)
      values (
        ${previewRunId}, ${workspaceId}, ${video.id}, ${staff.id}, 'succeeded', 'USD', 120,
        ${JSON.stringify([{ name: "Preview export", url: evidenceUrl }])}::jsonb
      ), (
        ${assetOnlyRunId}, ${workspaceId}, ${video.id}, ${staff.id}, 'succeeded', null, null, '[]'::jsonb
      );
    `);
    await old.execute(sql`
      insert into asset (id, workspace_id, project_id, kind, name, file_key, file_name, content_type,
        size_bytes, sha256, render_run_id, shared_with_client, created_by_id)
      values (${outputId}, ${workspaceId}, ${video.id}, 'video', 'Preview', ${previewPath}, 'preview.mp4',
        'video/mp4', ${bytes.length}, ${sha256}, ${previewRunId}, true, ${staff.id}),
        (${archivedOutputId}, ${workspaceId}, ${video.id}, 'video', 'Earlier preview',
          ${archivedOutputPath}, 'earlier-preview.mp4', 'video/mp4', ${bytes.length}, ${sha256},
          ${assetOnlyRunId}, false, ${staff.id});
    `);
    await old.execute(sql`
      insert into approval (id, workspace_id, project_id, kind, title, asset_id, render_run_id,
        approver_id, requested_by_id, status, decided_at, note)
      values (${approvalId}, ${workspaceId}, ${video.id}, 'preview', 'Approve this preview',
        ${outputId}, ${previewRunId}, ${client.id}, ${staff.id}, 'approved',
        '2026-01-12T12:00:00Z', 'Ready to ship'),
        (${assetOnlyApprovalId}, ${workspaceId}, ${video.id}, 'preview', 'Approve the earlier preview',
          null, ${assetOnlyRunId}, ${client.id}, ${staff.id}, 'approved',
          '2026-01-11T12:00:00Z', 'Earlier decision');
    `);
    await old.execute(sql`
      insert into render_run (id, workspace_id, project_id, reported_by_id, kind, status,
        currency, cost_minor, pass_through, approval_id)
      values (${finalRunId}, ${workspaceId}, ${video.id}, ${staff.id}, 'final', 'succeeded',
        'USD', 45, true, ${approvalId});
    `);

    const caller = {
      workspaceId,
      membership: { id: staff.id, client: false },
      access: { owner: true, client: false, permissions: [] },
    };
    const costs = [
      {
        runId: previewRunId,
        amount: 120,
        passThrough: false,
        memo: "Preview compute",
        code: "rendering",
      },
      {
        runId: finalRunId,
        amount: 45,
        passThrough: true,
        memo: "Final compute",
        code: "rendering_pass_through",
      },
    ] as const;
    await scratch.withWorkspace(
      workspaceId,
      async (tx) => {
        const payableId = await accountFor(tx, caller, "render_payable");
        for (const { runId, amount, passThrough, memo, code } of costs) {
          const accountId = await accountFor(tx, caller, code);
          const entryId = await post(tx, caller, {
            postedOn: "2026-01-12",
            source: "render",
            memo,
            lines: [
              { accountId, currency: "USD", amountMinor: amount },
              { accountId: payableId, currency: "USD", amountMinor: -amount },
            ],
          });
          await tx.execute(sql`
          insert into project_cost (workspace_id, project_id, description, incurred_on, currency,
            amount_minor, base_minor, pass_through, render_run_id, entry_id, created_by_id)
          values (${workspaceId}, ${video.id}, ${memo}, '2026-01-12', 'USD',
            ${amount}, ${amount}, ${passThrough}, ${runId}, ${entryId}, ${staff.id});
        `);
        }
      },
      { membershipId: staff.id },
    );
    const ledgerTotals = () =>
      old.execute<{ code: string; total: number }>(sql`
      select a.code, sum(l.base_minor)::integer as total
      from journal_line l
      join journal_entry e on e.id = l.entry_id
      join ledger_account a on a.id = l.account_id
      where e.workspace_id = ${workspaceId} and e.source = 'render'
      group by a.code
      order by a.code collate "C"
    `);
    const before = await ledgerTotals();
    expect(before).toEqual([
      { code: "render_payable", total: -165 },
      { code: "rendering", total: 120 },
      { code: "rendering_pass_through", total: 45 },
    ]);

    await migrateThrough(47);
    expect(await ledgerTotals()).toEqual(before);
    const [updated] = await old.select({ stage: production.stage }).from(production);
    expect(updated.stage).toBe("ready_for_delivery");
    const [preset] = await old.select({ permissions: role.permissions }).from(role);
    expect(preset.permissions).toEqual(["asset.upload"]);

    // Application reads use the current schema after verifying the retirement migration itself.
    await migrateThrough();
    const margin = await scratch.withWorkspace(workspaceId, (tx) => marginOf(tx, caller, video.id));
    expect(margin).toMatchObject({ renderMinor: 120, passThroughMinor: 45, marginMinor: -165 });
    expect(margin.costs).toHaveLength(2);
    expect(margin.costs.map((cost) => cost.renderRunId)).toEqual(
      expect.arrayContaining([previewRunId, finalRunId]),
    );
    expect(margin.costs.every((cost) => cost.entryCode?.startsWith("JE-"))).toBe(true);
    const staffApprovals = await scratch.withWorkspace(workspaceId, (tx) => loadApprovals(tx));
    expect(staffApprovals.find((one) => one.id === approvalId)).toMatchObject({
      id: approvalId,
      status: "approved",
      note: "Ready to ship",
      approver: { id: client.id, name: "Client" },
      asset: { id: outputId, renderRunId: previewRunId },
      archivedOutputLinks: [{ name: "Preview export", url: evidenceUrl }],
    });
    expect(staffApprovals.find((one) => one.id === assetOnlyApprovalId)).toMatchObject({
      asset: null,
      archivedOutputLinks: [],
      archivedOutputAssets: [{ id: archivedOutputId, renderRunId: assetOnlyRunId }],
    });
    const clientApprovals = await scratch.withWorkspace(workspaceId, (tx) => loadApprovals(tx), {
      membershipId: client.id,
      client: true,
      clientCompanyId: customer.id,
    });
    expect(clientApprovals.find((one) => one.id === approvalId)).toMatchObject({
      id: approvalId,
      asset: { id: outputId },
      archivedOutputLinks: [],
    });
    expect(clientApprovals.find((one) => one.id === assetOnlyApprovalId)).toMatchObject({
      asset: null,
      archivedOutputAssets: [],
    });
    const [stored] = await old
      .select({ fileKey: asset.fileKey })
      .from(asset)
      .where(eq(asset.id, outputId));
    expect(await files.get(stored.fileKey)).toEqual(bytes);
    const [archive] = await old.execute<{ approval_id: string; writable: boolean }>(sql`
      select approval_id, has_table_privilege('basewyse_app', 'render_run_archive', 'INSERT, UPDATE, DELETE') as writable
      from render_run_archive where id = ${finalRunId}
    `);
    expect(archive).toEqual({ approval_id: approvalId, writable: false });
    await old.update(project).set({ nda: true }).where(eq(project.id, video.id));
    const restrictedApprovals = await scratch.withWorkspace(
      workspaceId,
      (tx) => loadApprovals(tx),
      { membershipId: staff.id },
    );
    expect(restrictedApprovals).toHaveLength(2);
    for (const approval of restrictedApprovals) {
      expect(approval).toMatchObject({
        asset: null,
        archivedOutputLinks: [],
        archivedOutputAssets: [],
      });
    }
  } finally {
    await scratch.close();
    rmSync(temp, { recursive: true, force: true });
    await database.db.execute(sql.raw(`drop database if exists ${databaseName}`));
  }
}, 30_000);
