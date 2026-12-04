// Production (docs/adr/0018-production.md): productions, deliverables and stages; brand kits;
// assets and the NDA flag; render runs and their costs; approvals; tasks shown to clients.
import { afterAll, describe, expect, it } from "vite-plus/test";

import { AGENT_HEADER } from "../src/index.ts";
import { agency, clientFor, closeAll, errorCode } from "./harness.ts";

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
