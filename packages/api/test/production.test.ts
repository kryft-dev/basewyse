// Production (docs/adr/0018-production.md): productions, deliverables and stages; brand kits;
// assets and the NDA flag; render runs and their costs; approvals; tasks shown to clients.
import { SEES_EVERYTHING } from "@basewyse/db/permissions";
import { asset, renderRun, task } from "@basewyse/db/schema";
import { eq } from "drizzle-orm";
import { afterAll, describe, expect, it } from "vite-plus/test";

import { AGENT_HEADER } from "../src/index.ts";
import { agency, clientFor, closeAll, database, errorCode } from "./harness.ts";

afterAll(closeAll);

/** An agency with a project manager, an editor, a designer and a developer, and a client company. */
export async function studio() {
  const team = await agency("Studio");
  const pm = await team.join("pia", ["project_manager"]);
  const editor = await team.join("eddie", ["editor"]);
  const designer = await team.join("dana", ["designer"]);
  const developer = await team.join("dev", ["developer"]);
  const acme = await team.owner.company.create({ name: "Acme Coffee" });
  const client = await team.join("clara", ["client_contributor"], acme.id);
  return { ...team, pm, editor, designer, developer, acme, client };
}

describe("productions", () => {
  it("starts a production with deliverables, seen only by the people on it", async () => {
    const { pm, editor, developer, acme } = await studio();
    const { projectId } = await pm.api.production.create({
      name: "Spring launch reel",
      companyId: acme.id,
      format: "reel",
      brief: "Thirty seconds, new seasonal blend.",
      endClient: "",
    });
    const page = await pm.api.production.get({ projectId });
    expect(page).toMatchObject({
      name: "Spring launch reel",
      company: { name: "Acme Coffee" },
      stage: "brief",
      format: "reel",
      nda: false,
      canManage: true,
    });
    expect(
      page.deliverables.map((one) => [one.name, one.aspectRatio, one.width, one.height]),
    ).toEqual([
      ["Reel", "9:16", 1080, 1920],
      ["Feed", "4:5", 1080, 1350],
    ]);
    expect(page.deliverables[0].fileName).toBe("spring-launch-reel-reel.mp4");
    // The editor is not on it yet, and a developer sees no productions at all.
    expect(await errorCode(editor.api.production.get({ projectId }))).toBe("NOT_FOUND");
    expect(await editor.api.production.list()).toEqual([]);
    expect(await errorCode(developer.api.production.list())).toBe("FORBIDDEN");
    await pm.api.project.addMember({ projectId, membershipId: editor.id, role: "contributor" });
    expect((await editor.api.production.list()).map((one) => one.name)).toEqual([
      "Spring launch reel",
    ]);
    // An editor works on it but does not set it up.
    expect(await errorCode(editor.api.production.setStage({ projectId, stage: "script" }))).toBe(
      "FORBIDDEN",
    );
  });

  it("changes deliverables and moves through the stages", async () => {
    const { pm } = await studio();
    const { projectId } = await pm.api.production.create({
      name: "Product spin",
      format: "product",
      deliverables: [],
    });
    const { id } = await pm.api.production.addDeliverable({
      projectId,
      name: "Square",
      aspectRatio: "1:1",
      width: 1080,
      height: 1080,
      fileNamePattern: "{project}-{variant}-{version}.mp4",
    });
    expect(
      await errorCode(
        pm.api.production.addDeliverable({
          projectId,
          name: "Bad",
          aspectRatio: "wide",
          width: 1,
          height: 1,
        }),
      ),
    ).toBe("BAD_REQUEST");
    await pm.api.production.updateDeliverable({ id, name: "Square post" });
    const page = await pm.api.production.get({ projectId });
    expect(page.deliverables.map((one) => one.fileName)).toEqual([
      "product-spin-square-post-v1.mp4",
    ]);
    await pm.api.production.setStage({ projectId, stage: "storyboard" });
    await pm.api.production.update({ projectId, nda: true, dueOn: "2027-01-15" });
    expect(await pm.api.production.get({ projectId })).toMatchObject({
      stage: "storyboard",
      nda: true,
      dueOn: "2027-01-15",
    });
    await pm.api.production.removeDeliverable({ id });
    expect((await pm.api.production.get({ projectId })).deliverables).toEqual([]);
    expect(await errorCode(pm.api.production.create({ projectId }))).toBe("CONFLICT");
  });
});

describe("brand kits", () => {
  it("are kept by designers, shown on the company's productions and read by agents", async () => {
    const { pm, designer, developer, acme } = await studio();
    expect(
      await errorCode(pm.api.brandKit.save({ companyId: acme.id, donts: ["No prices anywhere"] })),
    ).toBe("FORBIDDEN");
    await designer.api.brandKit.save({
      companyId: acme.id,
      colours: [
        { name: "Navy", hex: "#0B1F3A" },
        { name: "Cyan", hex: "#22d3ee" },
      ],
      fonts: [{ name: "Inter", use: "Body" }],
      dos: ["Navy and cyan only"],
      donts: ["No prices anywhere"],
    });
    expect(
      await errorCode(
        designer.api.brandKit.save({ companyId: acme.id, colours: [{ name: "x", hex: "blue" }] }),
      ),
    ).toBe("BAD_REQUEST");
    const png = new File([new Uint8Array([0x89, 0x50, 0x4e, 0x47, 1, 2, 3])], "acme.png", {
      type: "image/png",
    });
    await designer.api.brandKit.uploadLogo({ companyId: acme.id, file: png });
    const logo = await developer.api.brandKit.logo({ companyId: acme.id });
    expect(logo.size).toBe(7);
    const { projectId } = await pm.api.production.create({ name: "Reel", companyId: acme.id });
    const agentHeaders = new Headers(pm.headers);
    agentHeaders.set(AGENT_HEADER, "storyboarder");
    const page = await clientFor(agentHeaders).production.get({ projectId });
    expect(page.brandKit).toMatchObject({
      companyName: "Acme Coffee",
      colours: [
        { name: "Navy", hex: "#0b1f3a" },
        { name: "Cyan", hex: "#22d3ee" },
      ],
      donts: ["No prices anywhere"],
      logo: { name: "acme.png", type: "image/png" },
    });
  });
});

const file = (name: string, type = "video/mp4") =>
  new File([new TextEncoder().encode(`bytes of ${name}`)], name, { type });

describe("assets", () => {
  it("keeps an NDA production's assets to the people on it, in the API and the database", async () => {
    const { owner, pm, editor, designer, ws } = await studio();
    const { projectId } = await pm.api.production.create({ name: "Secret launch", nda: true });
    await pm.api.project.addMember({ projectId, membershipId: editor.id, role: "contributor" });
    const uploaded = await editor.api.asset.upload({
      projectId,
      file: file("teaser.mp4"),
      licence: "Client footage under NDA",
    });
    expect(uploaded).toMatchObject({ kind: "video", name: "teaser.mp4", sharedWithClient: false });
    expect((await pm.api.asset.list({ projectId })).map((one) => one.name)).toEqual(["teaser.mp4"]);
    const bytes = await editor.api.asset.file({ id: uploaded.id });
    expect(await bytes.text()).toBe("bytes of teaser.mp4");
    // The owner sees every project, but an NDA project's files only once on it.
    expect(await owner.asset.list({ projectId })).toEqual([]);
    expect(await errorCode(owner.asset.file({ id: uploaded.id }))).toBe("NOT_FOUND");
    // A designer not on it does not even see the production.
    expect(await errorCode(designer.api.asset.list({ projectId }))).toBe("NOT_FOUND");
    // Row-level security holds it apart from the API: the owner's own transaction finds no row.
    const ownerId = (await owner.inbox.list()).membershipId;
    const seen = await database.withWorkspace(
      ws.id,
      (tx) => tx.select().from(asset).where(eq(asset.id, uploaded.id)),
      { membershipId: ownerId, visibility: SEES_EVERYTHING },
    );
    expect(seen).toEqual([]);
    // Lifting the NDA lets them see it.
    await pm.api.production.update({ projectId, nda: false });
    expect((await owner.asset.list({ projectId })).map((one) => one.name)).toEqual(["teaser.mp4"]);
  });

  it("keeps a shared library with licences, changed only by its keepers", async () => {
    const { designer, editor } = await studio();
    expect(await errorCode(editor.api.asset.upload({ file: file("song.mp3", "audio/mpeg") }))).toBe(
      "FORBIDDEN",
    );
    const song = await designer.api.asset.upload({
      file: file("song.mp3", "audio/mpeg"),
      kind: "music",
      source: "A royalty-free library",
      licence: "Royalty-free, commercial use",
      expiresOn: "2020-01-01",
      attribution: "Music by Someone",
    });
    expect(song).toMatchObject({ kind: "music", expired: true, projectId: null });
    expect((await editor.api.asset.list({})).map((one) => one.name)).toEqual(["song.mp3"]);
    expect(await errorCode(editor.api.asset.update({ id: song.id, licence: "mine" }))).toBe(
      "FORBIDDEN",
    );
    expect(
      await errorCode(designer.api.asset.update({ id: song.id, sharedWithClient: true })),
    ).toBe("BAD_REQUEST");
    await designer.api.asset.update({ id: song.id, expiresOn: null });
    expect((await editor.api.asset.list({}))[0].expired).toBe(false);
    await designer.api.asset.archive({ id: song.id });
    expect(await editor.api.asset.list({})).toEqual([]);
  });
});

/** The member's API as the external render runner: an agent, by its header. */
function asRunner(headers: Headers) {
  const runner = new Headers(headers);
  runner.set(AGENT_HEADER, "render-runner");
  return clientFor(runner);
}

describe("render runs", () => {
  it("are reported by the runner, and their cost posts to the project and the ledger", async () => {
    const { owner, pm, editor, acme } = await studio();
    const { projectId } = await pm.api.production.create({ name: "Launch", companyId: acme.id });
    await pm.api.project.addMember({ projectId, membershipId: editor.id, role: "contributor" });
    const runner = asRunner(editor.headers);
    const { deliverables } = await pm.api.production.get({ projectId });
    // The runner starts a preview, then reports how it ended.
    const started = await runner.renderRun.report({
      projectId,
      kind: "preview",
      deliverableId: deliverables[0].id,
      provider: "hetzner",
      machineType: "cpx51",
      startedAt: new Date(Date.now() - 7 * 60_000),
    });
    expect(started).toMatchObject({ status: "running", agent: "render-runner", costPosted: false });
    const done = await runner.renderRun.update({
      id: started.id,
      status: "succeeded",
      minutes: 60,
      currency: "USD",
      costMinor: 120,
      outputs: [{ name: "launch-reel-preview.mp4", url: "https://files.example.com/p.mp4" }],
    });
    expect(done).toMatchObject({
      status: "succeeded",
      minutes: 60,
      costMinor: 120,
      costPosted: true,
    });
    expect(done.finishedAt).not.toBeNull();
    // Posted once: the cost no longer changes, and a second update posts nothing more.
    expect(
      await errorCode(runner.renderRun.update({ id: started.id, costMinor: 999, currency: "USD" })),
    ).toBe("CONFLICT");
    await runner.renderRun.update({ id: started.id, notes: "Looks right" });
    // A pass-through GPU run, reported once at the end.
    await runner.renderRun.report({
      projectId,
      kind: "preview",
      status: "succeeded",
      provider: "vast.ai",
      machineType: "RTX 4090",
      gpu: true,
      minutes: 12,
      currency: "USD",
      costMinor: 45,
      passThrough: true,
    });
    // An output uploaded into Basewyse becomes an asset of the production.
    const output = await runner.renderRun.uploadOutput({
      id: started.id,
      file: new File([new Uint8Array([1, 2, 3])], "frame.png", { type: "image/png" }),
    });
    expect(output.renderRunId).toBe(started.id);
    const runs = await pm.api.renderRun.list({ projectId });
    expect(runs.map((one) => [one.provider, one.costMinor, one.passThrough])).toEqual([
      ["vast.ai", 45, true],
      ["hetzner", 120, false],
    ]);
    expect(runs[1].outputAssets.map((one) => one.name)).toEqual(["frame.png"]);
    // The ledger has both, against the render providers.
    const entries = await owner.ledger.entries.list({ source: "render" });
    expect(entries.length).toBe(2);
    // An invoice for the project gives it revenue; the margin takes the runs off.
    const draft = await owner.invoice.create({
      companyId: acme.id,
      projectId,
      currency: "USD",
      lines: [{ description: "Launch reel", quantity: 1, unitPriceMinor: 10_000 }],
    });
    await owner.invoice.send({ id: draft.id });
    const margin = await owner.production.margin({ projectId });
    expect(margin).toMatchObject({
      currency: "USD",
      revenueMinor: 10_000,
      renderMinor: 120,
      passThroughMinor: 45,
      expensesMinor: 0,
      marginMinor: 10_000 - 165,
    });
    expect(margin.costs.every((one) => one.entryCode?.startsWith("JE-"))).toBe(true);
    // The editor runs renders but does not see budgets.
    expect(await errorCode(editor.api.production.margin({ projectId }))).toBe("FORBIDDEN");
    // Someone without render.run cannot report one.
    expect(await errorCode(pm.api.renderRun.report({ projectId, kind: "preview" }))).toBe(
      "FORBIDDEN",
    );
  });
});

describe("approvals", () => {
  it("hold the final render until the client approves a preview in the portal", async () => {
    const { pm, editor, acme, client, join, ws } = await studio();
    const { projectId } = await pm.api.production.create({ name: "Launch", companyId: acme.id });
    await pm.api.project.addMember({ projectId, membershipId: editor.id, role: "contributor" });
    const runner = asRunner(editor.headers);
    // Refused before any approval: by the API, the stage move, and the database itself.
    expect(await errorCode(runner.renderRun.report({ projectId, kind: "final" }))).toBe("CONFLICT");
    expect(await errorCode(pm.api.production.setStage({ projectId, stage: "final_render" }))).toBe(
      "CONFLICT",
    );
    const refused = await database
      .withWorkspace(ws.id, (tx) =>
        tx.insert(renderRun).values({
          workspaceId: ws.id,
          projectId,
          kind: "final",
          reportedById: editor.id,
        }),
      )
      .then(
        () => "no error",
        (error: unknown) => String(error instanceof Error && error.cause ? error.cause : error),
      );
    expect(refused).toContain("a final render needs an approved preview");
    // The editor uploads the preview; the PM asks the client to approve it.
    const preview = await editor.api.asset.upload({ projectId, file: file("preview.mp4") });
    const asked = await pm.api.approval.request({
      projectId,
      kind: "preview",
      title: "Approve the preview",
      assetId: preview.id,
      approverId: client.id,
    });
    expect(asked).toMatchObject({ status: "pending", approver: { id: client.id, client: true } });
    // Another client of the same company sees nothing of it.
    const colleague = await join("cole", ["client_contributor"], acme.id);
    expect(await colleague.api.portal.approvals.list()).toEqual([]);
    expect(
      await errorCode(
        colleague.api.portal.approvals.decide({ id: asked.id, decision: "approved" }),
      ),
    ).toBe("NOT_FOUND");
    // The client sees it, with its file, and approves it. An agent acting for them may not.
    const mine = await client.api.portal.approvals.list();
    expect(mine.map((one) => one.title)).toEqual(["Approve the preview"]);
    expect(await (await client.api.portal.approvals.file({ id: asked.id })).text()).toBe(
      "bytes of preview.mp4",
    );
    const clientAgent = new Headers(client.headers);
    clientAgent.set(AGENT_HEADER, "inbox-helper");
    expect(
      await errorCode(
        clientFor(clientAgent).portal.approvals.decide({ id: asked.id, decision: "approved" }),
      ),
    ).toBe("FORBIDDEN");
    const approved = await client.api.portal.approvals.decide({
      id: asked.id,
      decision: "approved",
      note: "Looks great",
    });
    expect(approved).toMatchObject({ status: "approved", note: "Looks great" });
    // Decided once.
    expect(
      await errorCode(client.api.portal.approvals.decide({ id: asked.id, decision: "rejected" })),
    ).toBe("CONFLICT");
    // Now the final render goes ahead, on that approval.
    const final = await runner.renderRun.report({ projectId, kind: "final" });
    expect(final.approvalId).toBe(asked.id);
    await pm.api.production.setStage({ projectId, stage: "delivered" });
  });

  it("are decided only by the member named, never by an agent, and never one's own", async () => {
    const { owner, ownerId, pm, editor, developer, acme, client, join } = await studio();
    const { projectId } = await pm.api.production.create({ name: "Edit", companyId: acme.id });
    expect(
      await errorCode(pm.api.approval.request({ projectId, title: "Self", approverId: pm.id })),
    ).toBe("BAD_REQUEST");
    // A developer cannot approve, so cannot be asked; nor can the editor ask anyone.
    expect(
      await errorCode(
        pm.api.approval.request({ projectId, title: "Dev", approverId: developer.id }),
      ),
    ).toBe("BAD_REQUEST");
    expect(
      await errorCode(editor.api.approval.request({ projectId, title: "x", approverId: ownerId })),
    ).toBe("FORBIDDEN");
    // A client of another company cannot be asked about this one.
    const other = await owner.company.create({ name: "Other Co" });
    const stranger = await join("stan", ["client_admin"], other.id);
    expect(
      await errorCode(
        pm.api.approval.request({
          projectId,
          kind: "preview",
          title: "x",
          approverId: stranger.id,
        }),
      ),
    ).toBe("BAD_REQUEST");
    const asked = await pm.api.approval.request({
      projectId,
      kind: "step",
      title: "Storyboard signed off",
      approverId: ownerId,
    });
    expect((await owner.inbox.list()).approvals.map((one) => one.title)).toEqual([
      "Storyboard signed off",
    ]);
    // The runner's agent token reports runs but cannot approve.
    const runnerAgent = asRunner(editor.headers);
    expect(
      await errorCode(runnerAgent.approval.decide({ id: asked.id, decision: "approved" })),
    ).toBe("FORBIDDEN");
    // Someone else, even the PM who asked, cannot decide it.
    expect(await errorCode(pm.api.approval.decide({ id: asked.id, decision: "approved" }))).toBe(
      "FORBIDDEN",
    );
    // An internal step approval is not a client's preview: the final render still waits.
    await owner.approval.decide({ id: asked.id, decision: "approved" });
    expect(await errorCode(pm.api.production.setStage({ projectId, stage: "final_render" }))).toBe(
      "CONFLICT",
    );
    // The client is not shown approvals asked of others.
    expect(await client.api.portal.approvals.list()).toEqual([]);
  });
});

describe("tasks shown to clients", () => {
  it("shows a client only the tasks marked for them, in the API and the database", async () => {
    const { pm, developer, acme, client, ws } = await studio();
    const { projectId } = await pm.api.production.create({ name: "Launch", companyId: acme.id });
    await pm.api.project.addMember({ projectId, membershipId: developer.id, role: "contributor" });
    const shown = await pm.api.task.create({ title: "Record the voice-over", projectId });
    await pm.api.task.create({ title: "Fix the internal render script", projectId });
    expect(shown.clientVisible).toBe(false);
    // Someone without task.client_visible cannot show it.
    expect(await errorCode(developer.api.task.update({ id: shown.id, clientVisible: true }))).toBe(
      "FORBIDDEN",
    );
    await pm.api.task.update({ id: shown.id, clientVisible: true, dueOn: "2027-01-10" });
    const page = await client.api.portal.project({ id: projectId });
    expect(page.tasks.map((one) => [one.title, one.status, one.dueOn])).toEqual([
      ["Record the voice-over", "to_do", "2027-01-10"],
    ]);
    // A raw query as the client finds only that task, whatever it asks for.
    const rows = await database.withWorkspace(ws.id, (tx) => tx.select().from(task), {
      membershipId: client.id,
      client: true,
      clientCompanyId: acme.id,
    });
    expect(rows.map((one) => one.title)).toEqual(["Record the voice-over"]);
    // An internal project's task cannot be shown to anyone.
    const internal = await pm.api.task.create({ title: "Internal" });
    expect(await errorCode(pm.api.task.update({ id: internal.id, clientVisible: true }))).toBe(
      "BAD_REQUEST",
    );
  });
});

describe("chat attachments", () => {
  it("keep files with messages for whoever reads the channel, and none in an NDA project", async () => {
    const { pm, developer, acme, client } = await studio();
    const { projectId } = await pm.api.production.create({ name: "Launch", companyId: acme.id });
    const page = await pm.api.project.get({ id: projectId });
    const clientChannel = page.channels.find((one) => one.kind === "client")!;
    const internal = page.channels.find((one) => one.kind === "project")!;
    const sent = await pm.api.message.sendFile({
      channelId: clientChannel.id,
      file: new File([new TextEncoder().encode("storyboard")], "storyboard.pdf", {
        type: "application/pdf",
      }),
      body: "The storyboard",
    });
    expect(sent.attachments).toMatchObject([{ name: "storyboard.pdf", sizeBytes: 10 }]);
    // The client reads the client channel, so gets the file.
    expect(await (await client.api.message.attachment({ id: sent.attachments[0].id })).text()).toBe(
      "storyboard",
    );
    // A file in the internal channel is not theirs to fetch.
    const inside = await pm.api.message.sendFile({
      channelId: internal.id,
      file: new File([new Uint8Array([1])], "notes.txt", { type: "text/plain" }),
    });
    expect(await errorCode(client.api.message.attachment({ id: inside.attachments[0].id }))).toBe(
      "NOT_FOUND",
    );
    expect(
      await errorCode(developer.api.message.attachment({ id: inside.attachments[0].id })),
    ).toBe("NOT_FOUND");
    // Under an NDA, chat takes no files.
    await pm.api.production.update({ projectId, nda: true });
    expect(
      await errorCode(
        pm.api.message.sendFile({
          channelId: internal.id,
          file: new File([new Uint8Array([1])], "secret.mov", { type: "video/quicktime" }),
        }),
      ),
    ).toBe("FORBIDDEN");
  });
});
