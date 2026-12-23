// Documents and signing (docs/adr/0015-documents-and-signing.md): statuses and their moves, the
// hash lock on executed documents, who may sign, AI agents refused, and what clients see.
import { DOCUMENT_MOVES, DOCUMENT_STATUSES } from "@basewyse/db/documents";
import { document, documentSignature, documentSigner, documentVersion } from "@basewyse/db/schema";
import { eq, sql } from "drizzle-orm";
import { createHash } from "node:crypto";
import { setTimeout as delay } from "node:timers/promises";
import { afterAll, describe, expect, it } from "vite-plus/test";

import { claimDocumentReminder, deliverDocumentReminder } from "../src/document-reminders.ts";
import type { DocumentReminderMail } from "../src/document-reminders.ts";
import { expireDueDocument } from "../src/document-worker.ts";
import { utcDay } from "../src/documents.ts";
import { AGENT_HEADER } from "../src/index.ts";
import {
  agency,
  clientFor,
  closeAll,
  database,
  errorCode,
  events,
  givePresets,
} from "./harness.ts";

afterAll(closeAll);

const sha = (bytes: ArrayBuffer | Uint8Array) =>
  createHash("sha256").update(new Uint8Array(bytes)).digest("hex");

/** The database's own message behind a failed query. */
const failure = (promise: Promise<unknown>) =>
  promise.then(
    () => "no error",
    (error: unknown) => {
      const cause = error instanceof Error && error.cause instanceof Error ? error.cause : error;
      return cause instanceof Error ? cause.message : String(cause);
    },
  );

/** An agency with the starters, a client company with a client admin, and an NDA drafted. */
async function setUp() {
  const team = await agency("Docs");
  const starters = await team.owner.template.addStarters({});
  const nda = starters.find((one) => one.key === "nda")!;
  const oro = await team.owner.company.create({ name: "Oro Ltd" });
  await team.owner.party.update({ id: oro.id, country: "GB", signatoryName: "Olive Oro" });
  const acme = await team.owner.company.create({ name: "Acme" });
  const client = await team.join("client", ["client_admin"], oro.id);
  const viewer = await team.join("viewer", ["client_viewer"], oro.id);
  const other = await team.join("other", ["client_admin"], acme.id);
  const draft = await team.owner.document.create({
    templateVersionId: nda.latestVersionId,
    companyId: oro.id,
    title: "NDA with Oro",
    fields: {
      "effective-date": "2026-12-04",
      purpose: "discuss a new website",
      "governing-law": "England and Wales",
    },
  });
  return { ...team, starters, nda, oro, acme, client, viewer, other, draft };
}

describe("document statuses", () => {
  it("moves only as DOCUMENT_MOVES says, in the API and in the database", async () => {
    // The database's function agrees with the table in code, pair by pair.
    for (const from of DOCUMENT_STATUSES) {
      for (const to of DOCUMENT_STATUSES) {
        const [row] = await database.db.execute<{ ok: boolean }>(
          sql`select document_status_moves(${from}, ${to}) as ok`,
        );
        expect(row?.ok, `${from} → ${to}`).toBe(DOCUMENT_MOVES[from].includes(to));
      }
    }
  });

  it("validates the ordered signer list while editable and freezes it when sent", async () => {
    const { owner, draft, oro, acme, client } = await setUp();
    const contact = await owner.contact.create({
      companyId: oro.id,
      name: "Selected signer",
      email: (await client.api.me()).user.email,
      title: "Director",
    });
    const agency = { side: "agency", name: "Agency signer" } as const;
    const party = { side: "party", companyId: oro.id, contactId: contact.id } as const;
    const set = (signers: Parameters<typeof owner.document.setSigners>[0]["signers"]) =>
      owner.document.setSigners({ id: draft.id, signers });

    for (const signers of [
      [party, party],
      [{ ...agency, companyId: oro.id }],
      [{ side: "party" as const, companyId: acme.id }],
      [
        { ...party, membershipId: client.id },
        { ...party, contactId: null, membershipId: client.id },
      ],
    ]) {
      expect(await errorCode(set(signers))).toBe("BAD_REQUEST");
    }
    const edited = await set([party, agency, { side: "agency", name: "Extra line" }]);
    expect(edited.signersList.map((one) => one.name)).toEqual([
      "Selected signer",
      "Agency signer",
      "Extra line",
    ]);
    const { id: _id, signature: _signature, ...snapshot } = edited.signersList[0];
    await owner.contact.update({ id: contact.id, active: false });
    await owner.document.requestReview({ id: draft.id });
    const reviewed = await set([agency, snapshot]);
    expect(reviewed.signersList.map((one) => one.name)).toEqual([
      "Agency signer",
      "Selected signer",
    ]);
    expect(reviewed.signersList[1]).toMatchObject(snapshot);

    const sent = await owner.document.send({ id: draft.id });
    expect(await errorCode(set([snapshot, agency]))).toBe("CONFLICT");
    expect(
      await failure(
        database.db
          .update(documentSigner)
          .set({ position: 0 })
          .where(eq(documentSigner.id, sent.signersList[1].id)),
      ),
    ).toMatch(/signers change only while the document is a draft or in review/);
    expect((await owner.document.get({ id: draft.id })).signersList).toEqual(sent.signersList);
  }, 60_000);

  it("requires paper signing for secondary parties without expanding portal access", async () => {
    const { owner, oro, acme, other } = await setUp();
    const template = await owner.template.create({
      key: "multi_party",
      name: "Multiple parties",
      source: '#let render(secondary: (name: "")) = [Agreement with #secondary.name]',
      fields: [{ key: "secondary", label: "Secondary company", kind: "party", required: true }],
    });
    const draft = await owner.document.create({
      templateVersionId: template.latestVersionId,
      companyId: oro.id,
      fields: { secondary: acme.id },
    });
    const contact = await owner.contact.create({
      companyId: acme.id,
      name: "Secondary signatory",
      email: other.email,
    });
    const edited = await owner.document.setSigners({
      id: draft.id,
      signers: [
        { side: "agency", name: "Agency signatory" },
        { side: "party", companyId: acme.id, contactId: contact.id },
      ],
    });
    expect(edited.paperOnly).toBe(true);
    expect(edited.signersList[1]).toMatchObject({ companyId: acme.id, name: contact.name });
    await expect(owner.document.send({ id: draft.id })).rejects.toThrow(
      "Secondary parties sign on paper.",
    );
    expect((await owner.document.get({ id: draft.id })).status).toBe("draft");
    const file = new File(["%PDF-1.4\n% signed on paper\n"], "signed.pdf", {
      type: "application/pdf",
    });
    const executed = await owner.document.uploadSigned({ id: draft.id, file });
    expect(executed).toMatchObject({ status: "executed", signers: { onPaper: true } });
    expect(await errorCode(other.api.portal.documents.get({ id: draft.id }))).toBe("NOT_FOUND");
  }, 60_000);

  it("goes draft → in review → sent → partly signed → executed", async () => {
    const { owner, client, draft } = await setUp();
    expect(draft.status).toBe("draft");
    expect(draft.signersList.map((one) => one.side)).toEqual(["agency", "party"]);
    expect(draft.values.counterparty).toBe(draft.company?.id);

    const inReview = await owner.document.requestReview({ id: draft.id });
    expect(inReview.status).toBe("in_review");
    // A red review stops it going out.
    await owner.document.review({ id: draft.id, flag: "red", comment: "Purpose is too broad" });
    expect(await errorCode(owner.document.send({ id: draft.id }))).toBe("CONFLICT");
    await owner.document.review({ id: draft.id, flag: "green" });

    const sent = await owner.document.send({ id: draft.id });
    expect(sent.status).toBe("sent");
    expect(sent.versions).toHaveLength(1);
    expect(sent.versions[0].kind).toBe("rendered");
    // Out for signing, it keeps its terms.
    expect(await errorCode(owner.document.update({ id: draft.id, title: "Changed" }))).toBe(
      "CONFLICT",
    );

    await client.api.portal.documents.sign({
      id: draft.id,
      expectedVersionId: sent.versions[0].id,
      typedName: "Olive Oro",
      consent: true,
    });
    const partly = await owner.document.get({ id: draft.id });
    expect(partly.status).toBe("partly_signed");
    expect(partly.signers).toEqual({ signed: 1, total: 2, onPaper: false });

    const executed = await owner.document.sign({
      id: draft.id,
      expectedVersionId: sent.versions[0].id,
      typedName: "Agency Owner",
      consent: true,
    });
    expect(executed.status).toBe("executed");
    expect(executed.executedSha256).toMatch(/^[0-9a-f]{64}$/);
    expect(executed.versions[0].kind).toBe("executed");
    expect(
      (await owner.document.list({})).find((one) => one.id === executed.id)?.signers,
    ).toMatchObject({
      onPaper: false,
    });
    expect(executed.events.map((one) => one.type)).toEqual(
      expect.arrayContaining(["created", "reviewed", "sent", "signed", "executed"]),
    );
    // Finished: it cannot be voided, only superseded or expired.
    expect(await errorCode(owner.document.void({ id: draft.id, reason: "No" }))).toBe("CONFLICT");
  }, 60_000);

  it("withdraws to draft, voids, and refuses moves the table does not allow", async () => {
    const { owner, draft } = await setUp();
    await owner.document.send({ id: draft.id });
    const back = await owner.document.withdraw({ id: draft.id });
    expect(back.status).toBe("draft");
    const voided = await owner.document.void({ id: draft.id, reason: "Not needed" });
    expect(voided.status).toBe("void");
    expect(await errorCode(owner.document.send({ id: draft.id }))).toBe("CONFLICT");
    // The database refuses a move even to the owner of the tables.
    expect(
      await failure(
        database.db.update(document).set({ status: "draft" }).where(eq(document.id, draft.id)),
      ),
    ).toMatch(/never changed|never moves/);
  }, 60_000);

  it("needs every required field before it is sent", async () => {
    const { owner, nda, oro } = await setUp();
    const empty = await owner.document.create({
      templateVersionId: nda.latestVersionId,
      companyId: oro.id,
    });
    expect(await errorCode(owner.document.send({ id: empty.id }))).toBe("BAD_REQUEST");
    // A draft renders anyway, with DRAFT across it and the empty fields named.
    const pdf = await owner.document.pdf({ id: empty.id });
    expect(pdf.type).toBe("application/pdf");
  }, 60_000);
});

describe("the hash lock", () => {
  it("locks an executed document: its PDF, its hash and its row", async () => {
    const { owner, client, draft } = await setUp();
    const sent = await owner.document.send({ id: draft.id });
    await client.api.portal.documents.sign({
      id: draft.id,
      expectedVersionId: sent.versions[0].id,
      typedName: "Olive Oro",
      consent: true,
    });
    const done = await owner.document.sign({
      id: draft.id,
      expectedVersionId: sent.versions[0].id,
      typedName: "Owner",
      consent: true,
    });

    // What is handed out is what was hashed.
    const pdf = await owner.document.pdf({ id: draft.id });
    expect(sha(await pdf.arrayBuffer())).toBe(done.executedSha256);
    const portalPdf = await client.api.portal.documents.pdf({ id: draft.id });
    expect(sha(await portalPdf.arrayBuffer())).toBe(done.executedSha256);

    // Nobody changes it: not the PDF, not the row, not by deleting it.
    expect(
      await failure(
        database.db
          .update(documentVersion)
          .set({ fileName: "other.pdf" })
          .where(eq(documentVersion.documentId, draft.id)),
      ),
    ).toMatch(/never changed or deleted/);
    expect(
      await failure(
        database.db.update(document).set({ title: "Rewritten" }).where(eq(document.id, draft.id)),
      ),
    ).toMatch(/locked/);
    expect(await failure(database.db.delete(document).where(eq(document.id, draft.id)))).toMatch(
      /only a draft/,
    );
    // A version whose bytes do not match its hash is refused at the door.
    expect(
      await failure(
        database.db.insert(documentVersion).values({
          workspaceId: (await owner.me()).activeWorkspaceId!,
          documentId: draft.id,
          number: 99,
          kind: "uploaded",
          fileName: "x.pdf",
          pdf: new TextEncoder().encode("%PDF-1.7 fake"),
          sha256: "0".repeat(64),
        }),
      ),
    ).toMatch(/document_version_hash_check/);
  }, 60_000);

  it("files a signed scan as the executed copy, superseding and winning the deal", async () => {
    const { owner, starters, oro, client } = await setUp();
    const deal = await owner.deal.create({
      companyId: oro.id,
      title: "Website",
      valueMinor: 500_000,
      currency: "USD",
    });
    const sow = starters.find((one) => one.key === "sow")!;
    const first = await owner.document.create({
      templateVersionId: sow.latestVersionId,
      companyId: oro.id,
      dealId: deal.id,
    });
    expect(first.winsDeal).toBe(true);
    const scan = new File([Buffer.from("%PDF-1.4\n% a signed scan\n")], "sow-signed.pdf", {
      type: "application/pdf",
    });
    const executed = await owner.document.uploadSigned({ id: first.id, file: scan });
    expect(executed.status).toBe("executed");
    expect(executed.executedSha256).toBe(sha(await scan.arrayBuffer()));
    expect(executed.versions[0]).toMatchObject({ kind: "signed_scan", fileName: "sow-signed.pdf" });
    // Its signatures are on the paper: the list says so rather than "0 of 2 signed".
    const listed = (await owner.document.list({})).find((one) => one.id === first.id);
    expect(listed?.signers.onPaper).toBe(true);
    expect((await owner.deal.get({ id: deal.id })).outcome).toBe("won");

    // A later document that supersedes it makes it superseded once executed.
    const second = await owner.document.create({
      templateVersionId: sow.latestVersionId,
      companyId: oro.id,
      supersedesId: first.id,
    });
    await owner.document.uploadSigned({ id: second.id, file: scan });
    expect((await owner.document.get({ id: first.id })).status).toBe("superseded");
    expect((await owner.document.get({ id: first.id })).supersededBy?.id).toBe(second.id);
    // Clients see executed documents of their company.
    expect((await client.api.portal.documents.list()).map((one) => one.id)).toEqual(
      expect.arrayContaining([first.id, second.id]),
    );
  }, 60_000);
});

describe("who signs", () => {
  it("lets the non-owner CEO and owner sign their own lines alongside the client", async () => {
    const { owner, ownerId, client, oro, join, draft } = await setUp();
    const ceo = await join("ceo", ["ceo"]);
    const coo = await join("coo", ["coo"]);
    await owner.member.setRoles({ id: ownerId, roleIds: [] });
    expect((await owner.me()).membership).toMatchObject({ owner: true, roles: [] });
    expect((await ceo.api.me()).membership?.owner).toBe(false);
    const signers = await owner.document.setSigners({
      id: draft.id,
      signers: [
        { side: "agency", membershipId: ceo.id, name: "Agency CEO" },
        { side: "agency", membershipId: ownerId, name: "Agency Owner" },
        { side: "party", companyId: oro.id, membershipId: client.id, name: "Olive Oro" },
      ],
    });
    const [ceoLine, ownerLine, clientLine] = signers.signersList;
    const sent = await owner.document.send({ id: draft.id });
    const [rendered] = sent.versions;
    const ownerSign = {
      id: draft.id,
      expectedVersionId: rendered.id,
      typedName: "Agency Owner",
      consent: true as const,
    };
    const ceoSign = {
      id: draft.id,
      expectedVersionId: rendered.id,
      typedName: "Agency CEO",
      consent: true as const,
    };
    expect((await coo.api.document.get({ id: draft.id })).id).toBe(draft.id);
    expect(await errorCode(coo.api.document.sign({ ...ceoSign, typedName: "COO" }))).toBe(
      "FORBIDDEN",
    );
    const asAgent = new Headers(ceo.headers);
    asAgent.set(AGENT_HEADER, "contract-reviewer");
    const agent = clientFor(asAgent);
    expect(await errorCode(agent.document.sign(ceoSign))).toBe("FORBIDDEN");
    expect(
      await errorCode(
        agent.document.uploadSigned({ id: draft.id, file: new File(["%PDF-1.4"], "s.pdf") }),
      ),
    ).toBe("FORBIDDEN");
    const partly = await owner.document.sign(ownerSign);
    expect(partly.status).toBe("partly_signed");
    expect(partly.signersList[0].signature).toBeNull();
    expect(await errorCode(owner.document.sign(ownerSign))).toBe("FORBIDDEN");
    await client.api.portal.documents.sign({
      id: draft.id,
      expectedVersionId: sent.versions[0].id,
      typedName: "Olive Oro",
      consent: true,
    });
    const executed = await ceo.api.document.sign(ceoSign);
    expect(executed.status).toBe("executed");
    const signatures = await database.db
      .select()
      .from(documentSignature)
      .where(eq(documentSignature.documentId, draft.id));
    expect(signatures).toHaveLength(3);
    expect(signatures).toEqual(
      expect.arrayContaining([
        expect.objectContaining({
          signerId: ceoLine.id,
          membershipId: ceo.id,
          typedName: ceoSign.typedName,
          method: "agency",
          consent: true,
          versionId: rendered.id,
          sha256: rendered.sha256,
        }),
        expect.objectContaining({
          signerId: ownerLine.id,
          membershipId: ownerId,
          method: "agency",
        }),
        expect.objectContaining({
          signerId: clientLine.id,
          membershipId: client.id,
          method: "portal",
        }),
      ]),
    );
    const pdf = await ceo.api.document.pdf({ id: draft.id });
    expect(sha(await pdf.arrayBuffer())).toBe(executed.executedSha256);
    expect(
      await failure(
        database.db
          .update(documentVersion)
          .set({ fileName: "changed.pdf" })
          .where(eq(documentVersion.id, executed.versions[0].id)),
      ),
    ).toMatch(/never changed or deleted/);
  }, 60_000);

  it("puts a sent document in the Inbox of those who sign it for the agency, until they do", async () => {
    const { owner, join, draft } = await setUp();
    const coo = await join("coo", ["coo"]);
    expect((await owner.inbox.list()).signatures).toEqual([]);
    const sent = await owner.document.send({ id: draft.id });
    const waiting = await owner.inbox.list();
    expect(waiting.signatures.map((one) => one.id)).toEqual([draft.id]);
    // The COO cannot sign for the agency, so nothing waits on them.
    expect((await coo.api.inbox.list()).signatures).toEqual([]);
    await owner.document.sign({
      id: draft.id,
      expectedVersionId: sent.versions[0].id,
      typedName: "Owner",
      consent: true,
    });
    expect((await owner.inbox.list()).signatures).toEqual([]);
  }, 60_000);

  it("lets an AI agent draft review comments, marked, but not send or flag", async () => {
    const { ownerHeaders, draft } = await setUp();
    const asAgent = new Headers(ownerHeaders);
    asAgent.set(AGENT_HEADER, "contract-reviewer");
    const agent = clientFor(asAgent);
    const comment = await agent.document.comment({
      id: draft.id,
      body: "Term looks short",
      flag: "yellow",
    });
    expect(comment.byAgent).toBe(true);
    expect(await errorCode(agent.document.review({ id: draft.id, flag: "green" }))).toBe(
      "FORBIDDEN",
    );
    expect(await errorCode(agent.document.send({ id: draft.id }))).toBe("FORBIDDEN");
  });

  it("lets a client sign only for their company, with portal.documents.sign", async () => {
    const { owner, client, viewer, other, draft } = await setUp();
    // A draft is not in the portal at all.
    expect(await client.api.portal.documents.list()).toEqual([]);
    expect((await client.api.portal.home()).signatures).toEqual([]);
    expect(await errorCode(client.api.portal.documents.get({ id: draft.id }))).toBe("NOT_FOUND");
    const sent = await owner.document.send({ id: draft.id });
    expect((await client.api.portal.documents.list()).map((one) => one.id)).toEqual([draft.id]);
    // A client viewer sees it but may not sign.
    expect((await client.api.portal.home()).signatures).toMatchObject([{ id: draft.id }]);
    expect((await viewer.api.portal.home()).signatures).toEqual([]);
    expect((await viewer.api.portal.documents.get({ id: draft.id })).mySignerId).toBeNull();
    expect(
      await errorCode(
        viewer.api.portal.documents.sign({
          id: draft.id,
          expectedVersionId: sent.versions[0].id,
          typedName: "Viewer",
          consent: true,
        }),
      ),
    ).toBe("FORBIDDEN");
    // Another company's client sees nothing of it.
    expect(await other.api.portal.documents.list()).toEqual([]);
    expect(
      await errorCode(
        other.api.portal.documents.sign({
          id: draft.id,
          expectedVersionId: sent.versions[0].id,
          typedName: "Other",
          consent: true,
        }),
      ),
    ).toBe("NOT_FOUND");
    // Team members do not sign on a party's line, nor clients on the agency's.
    const page = await client.api.portal.documents.get({ id: draft.id });
    expect(page.mySignerId).not.toBeNull();
    expect(page.signersList.find((one) => one.side === "party")?.signature).toBeNull();
    const signed = await client.api.portal.documents.sign({
      id: draft.id,
      expectedVersionId: sent.versions[0].id,
      typedName: "Olive Oro",
      consent: true,
    });
    expect(signed.status).toBe("partly_signed");
    expect((await client.api.portal.home()).signatures).toEqual([]);
    const signedPage = await client.api.portal.documents.get({ id: draft.id });
    expect(signedPage).not.toHaveProperty("deal");
    expect(
      signedPage.signersList.find((one) => one.side === "party")?.signature,
    ).not.toHaveProperty("ip");
    // What they signed is recorded with their address and the hash of the version.
    const trail = await owner.document.get({ id: draft.id });
    const signature = trail.events.find((one) => one.type === "signed");
    expect(signature?.detail.sha256).toBe(trail.versions.at(-1)?.sha256);
  }, 60_000);
});

describe("what clients see", () => {
  it("holds clients to their company's sent documents, even by raw query", async () => {
    const { owner, client, draft, nda, acme } = await setUp();
    const theirs = await owner.document.create({
      templateVersionId: nda.latestVersionId,
      companyId: acme.id,
    });
    await owner.document.uploadSigned({ id: theirs.id, file: new File(["%PDF-1.4 x"], "x.pdf") });
    const workspaceId = (await owner.me()).activeWorkspaceId!;
    const seen = await database.withWorkspace(
      workspaceId,
      (tx) => tx.select({ id: document.id }).from(document),
      {
        membershipId: client.id,
        client: true,
        clientCompanyId: (await client.api.me()).membership!.companyId,
      },
    );
    // Neither the draft for their own company nor anyone else's executed document.
    expect(seen.map((one) => one.id)).not.toContain(draft.id);
    expect(seen.map((one) => one.id)).not.toContain(theirs.id);
    const versions = await database.withWorkspace(
      workspaceId,
      (tx) => tx.select({ id: documentVersion.id }).from(documentVersion),
      {
        membershipId: client.id,
        client: true,
        clientCompanyId: (await client.api.me()).membership!.companyId,
      },
    );
    expect(versions).toEqual([]);
  }, 60_000);

  it("shows team members only the documents their roles reach", async () => {
    const { owner, join, draft, nda, oro } = await setUp();
    const rep = await join("rep", ["sales_rep"]);
    const dev = await join("dev", ["developer"]);
    expect(await errorCode(dev.api.document.list({}))).toBe("FORBIDDEN");
    // A sales rep sees the documents they made, not the owner's.
    expect(await errorCode(rep.api.document.get({ id: draft.id }))).toBe("NOT_FOUND");
    const repDeal = await rep.api.deal.create({
      companyId: oro.id,
      title: "Rep's deal",
      valueMinor: 0,
      currency: "USD",
    });
    const forDeal = await owner.document.create({
      templateVersionId: nda.latestVersionId,
      companyId: oro.id,
      dealId: repDeal.id,
    });
    // ...and those of the deals they own, even if someone else made them.
    expect((await rep.api.document.list({})).map((one) => one.id)).toEqual([forDeal.id]);
  }, 60_000);
});

describe("documents and identity numbers", () => {
  it("puts a party's identity number in only for those who may see it", async () => {
    const { owner, join, oro } = await setUp();
    await owner.party.restricted.add({
      companyId: oro.id,
      kind: "identity",
      label: "Passport",
      value: "P1234567",
      reason: "Named in the agreement",
    });
    const made = await owner.template.create({
      key: "id_letter",
      name: "ID letter",
      source:
        '#let render(who: (name: "")) = [#who.name holds #who.at("id_number", default: "none")]',
      fields: [{ key: "who", label: "Who", kind: "party", required: true }],
    });
    const lead = await join("lead", ["sales_lead"]);
    const doc = await lead.api.document.create({
      templateVersionId: made.latestVersionId,
      companyId: oro.id,
    });
    const masked = await lead.api.document.send({ id: doc.id });
    expect(masked.status).toBe("sent");
    const raw = await database.db
      .select({ pdf: documentVersion.pdf })
      .from(documentVersion)
      .where(eq(documentVersion.documentId, doc.id));
    expect(Buffer.from(raw[0].pdf).includes("P1234567")).toBe(false);
    const audit = await owner.audit.list({ subjectType: "company", subjectId: oro.id });
    expect(audit.some((one) => one.action === "party.restricted.used")).toBe(false);

    const own = await owner.document.create({
      templateVersionId: made.latestVersionId,
      companyId: oro.id,
    });
    await owner.document.send({ id: own.id });
    expect(
      (await owner.audit.list({ subjectType: "company", subjectId: oro.id })).some(
        (one) => one.action === "party.restricted.used",
      ),
    ).toBe(true);
  }, 60_000);

  it("renders a party with no identity number on record, leaving a gap to fill", async () => {
    const { owner, acme } = await setUp();
    const made = await owner.template.create({
      key: "id_strict",
      name: "ID strict",
      source: "#let render(who: (:)) = [#who.name holds #who.id_type No. #who.id_number]",
      fields: [{ key: "who", label: "Who", kind: "party", required: true }],
    });
    const doc = await owner.document.create({
      templateVersionId: made.latestVersionId,
      companyId: acme.id,
    });
    expect((await owner.document.pdf({ id: doc.id })).type).toBe("application/pdf");
  }, 60_000);

  it("sees a party's identity number used in a template file the template imports", async () => {
    const { owner, oro, acme } = await setUp();
    await owner.party.restricted.add({
      companyId: oro.id,
      kind: "identity",
      label: "Passport",
      value: "P7654321",
      reason: "Named in the agreement",
    });
    await owner.template.files.put({
      path: "lib/who.typ",
      file: new Blob(["#let who-line(p) = [#p.name, #p.id_type No. #p.id_number]"]),
    });
    const made = await owner.template.create({
      key: "via_lib",
      name: "Via lib",
      source: '#import "/lib/who.typ": who-line\n#let render(who: (:)) = who-line(who)',
      fields: [{ key: "who", label: "Who", kind: "party", required: true }],
    });
    // No number on record: a gap to fill, not a failure.
    const blank = await owner.document.create({
      templateVersionId: made.latestVersionId,
      companyId: acme.id,
    });
    expect((await owner.document.pdf({ id: blank.id })).type).toBe("application/pdf");
    // A number on record goes in for those who may see it, and the use is audited.
    const doc = await owner.document.create({
      templateVersionId: made.latestVersionId,
      companyId: oro.id,
    });
    await owner.document.send({ id: doc.id });
    expect(
      (await owner.audit.list({ subjectType: "company", subjectId: oro.id })).some(
        (one) => one.action === "party.restricted.used",
      ),
    ).toBe(true);
  }, 60_000);

  it("renders a template that imports another template's version, as an amendment does", async () => {
    const { owner, oro } = await setUp();
    await owner.template.create({
      key: "base_terms",
      name: "Base terms",
      source: '#let TERMS = "the base terms"\n#let render(who: (:)) = [#who.name agrees to #TERMS]',
      fields: [{ key: "who", label: "Who", kind: "party", required: true }],
    });
    const amendment = await owner.template.create({
      key: "base_terms_amendment",
      name: "Amendment",
      kind: "amendment",
      source:
        '#import "/templates/base_terms/v1.typ" as base\n#let render(who: (:)) = [#who.name amends #base.TERMS]',
      fields: [{ key: "who", label: "Who", kind: "party", required: true }],
    });
    const doc = await owner.document.create({
      templateVersionId: amendment.latestVersionId,
      companyId: oro.id,
    });
    expect((await owner.document.pdf({ id: doc.id })).type).toBe("application/pdf");
    expect((await owner.template.preview({ versionId: amendment.latestVersionId })).type).toBe(
      "application/pdf",
    );
  }, 60_000);
});

describe("document follow-up", () => {
  const worker = {
    database,
    realtime: {
      publish: async (event: (typeof events)[number]) => {
        events.push(event);
      },
    },
  };

  it("rechecks review eligibility after a concurrent send commits", async () => {
    const { owner, ws, draft } = await setUp();
    const id = draft.id;
    const sent = await owner.document.send({ id });
    await owner.document.withdraw({ id });

    // Hold the last write transaction open so a concurrent review has to observe its committed
    // status when it eventually locks the row. Wait for Postgres to report the blocked request.
    const pending = await database.withWorkspace(ws.id, async (tx) => {
      await tx.select({ id: document.id }).from(document).where(eq(document.id, id)).for("update");
      const [{ pid }] = await tx.execute<{ pid: number }>(sql`select pg_backend_pid() as pid`);
      const review = errorCode(owner.document.review({ id, flag: "red" }));
      let blocked = false;
      for (let attempt = 0; attempt < 100 && !blocked; attempt += 1) {
        const [lock] = await database.db.execute<{ blocked: boolean }>(sql`
          select exists (
            select 1 from pg_stat_activity where ${pid} = any(pg_blocking_pids(pid))
          ) as blocked
        `);
        blocked = lock.blocked;
        if (!blocked) {
          await delay(25);
        }
      }
      expect(blocked).toBe(true);
      await tx
        .update(document)
        .set({
          status: "sent",
          sentAt: new Date(),
          currentVersionId: sent.currentVersionId,
        })
        .where(eq(document.id, id));
      return { review };
    });

    expect(await pending.review).toBe("CONFLICT");
    expect(await owner.document.get({ id })).toMatchObject({ status: "sent", review: null });
  }, 60_000);

  it("keeps field and page anchors and records views once per version and client", async () => {
    const { owner, client, draft, nda } = await setUp();
    const id = draft.id;
    const field = await owner.document.comment({
      id,
      body: "Use the agreed purpose",
      anchor: { kind: "field", fieldKey: "purpose" },
    });
    expect(field.anchor).toEqual({
      kind: "field",
      fieldKey: "purpose",
      templateVersionId: nda.latestVersionId,
    });
    const first = await owner.document.send({ id });
    const firstId = first.currentVersionId!;
    const page = (number: number) =>
      owner.document.comment({
        id,
        body: "Review this clause",
        anchor: { kind: "page", versionId: firstId, page: number, quote: "Agreed purpose" },
      });
    const anchored = await page(1);
    expect(await errorCode(page(10_000))).toBe("BAD_REQUEST");
    await Promise.all([
      client.api.portal.documents.get({ id }),
      client.api.portal.documents.pdf({ id, versionId: firstId }),
    ]);
    await owner.document.withdraw({ id });
    const second = await owner.document.send({ id });
    const staleConsent = {
      id,
      expectedVersionId: firstId,
      typedName: "Signed name",
      consent: true as const,
    };
    expect(await errorCode(owner.document.sign(staleConsent))).toBe("CONFLICT");
    expect(await errorCode(client.api.portal.documents.sign(staleConsent))).toBe("CONFLICT");
    await client.api.portal.documents.get({ id });
    await client.api.portal.documents.pdf({ id, versionId: firstId });
    const updated = await owner.document.get({ id });
    expect(updated.signers.signed).toBe(0);
    expect(updated.comments.find((one) => one.id === anchored.id)?.anchor).toEqual({
      kind: "page",
      versionId: firstId,
      page: 1,
      quote: "Agreed purpose",
    });
    expect(
      updated.events
        .filter((one) => one.type === "viewed")
        .map((one) => [one.memberId, one.detail.version]),
    ).toEqual([
      [client.id, firstId],
      [client.id, second.currentVersionId],
    ]);
  }, 60_000);

  it("reminds authorized pending signers and skips recipients whose permission was revoked", async () => {
    const { owner, ws, client, viewer, other, draft, ownerHeaders } = await setUp();
    const id = draft.id;
    await owner.document.review({ id, flag: "red" });
    expect(await errorCode(owner.document.remind({ id }))).toBe("CONFLICT");
    expect(await errorCode(owner.document.send({ id }))).toBe("CONFLICT");
    await owner.document.review({ id, flag: "green" });
    await owner.document.send({ id });
    const asAgent = new Headers(ownerHeaders);
    asAgent.set(AGENT_HEADER, "reviewer");
    expect(await errorCode(clientFor(asAgent).document.remind({ id }))).toBe("FORBIDDEN");
    expect(await errorCode(viewer.api.document.remind({ id }))).toBe("FORBIDDEN");

    const responses = await Promise.all([
      owner.document.remind({ id }),
      owner.document.remind({ id }),
    ]);
    expect(responses.map((one) => one.queued).toSorted((a, b) => a - b)).toEqual([0, 2]);
    await givePresets(ws.id, client.id, ["client_viewer"]);
    const deliveries: Array<DocumentReminderMail> = [];
    for (let attempt = 0; attempt < 2; attempt += 1) {
      const reminder = await database.withWorkspace(ws.id, claimDocumentReminder);
      expect(reminder).toBeDefined();
      await database.withWorkspace(ws.id, (tx) =>
        deliverDocumentReminder(tx, reminder, async (mail) => {
          deliveries.push(mail);
        }),
      );
    }
    expect(deliveries.map((one) => one.to)).toEqual([(await owner.me()).user.email]);
    expect(
      deliveries.some((one) => [client.email, viewer.email, other.email].includes(one.to)),
    ).toBe(false);
    const history = (await owner.document.get({ id })).events.map((one) => one.type);
    expect(history).toEqual(
      expect.arrayContaining(["reminder_queued", "reminder_skipped", "reminder_sent"]),
    );
  }, 60_000);

  it("recovers the committed last signature before expiring and keeps the locked evidence", async () => {
    const { ws, owner, ownerId, draft } = await setUp();
    const id = draft.id;
    const expiresOn = utcDay();
    const after = "9999-01-01";
    await owner.document.update({ id, expiresOn });
    await owner.document.setSigners({ id, signers: [{ side: "agency" }] });
    const sent = await owner.document.send({ id });
    const signedVersion = sent.versions[0];
    // Simulate the signer process stopping after its signature committed, before sealing.
    await database.withWorkspace(ws.id, (tx) =>
      tx.insert(documentSignature).values({
        workspaceId: ws.id,
        documentId: id,
        versionId: signedVersion.id,
        signerId: sent.signersList[0].id,
        sha256: signedVersion.sha256,
        method: "agency",
        membershipId: ownerId,
        typedName: "Owner",
        consent: true,
      }),
    );
    expect(await errorCode(owner.document.expire({ id }))).toBe("CONFLICT");
    await expireDueDocument(worker, ws.id, id, expiresOn);
    expect((await owner.document.get({ id })).status).toBe("sent");
    await Promise.all([
      expireDueDocument(worker, ws.id, id, after),
      expireDueDocument(worker, ws.id, id, after),
    ]);
    const sealed = await owner.document.get({ id });
    expect(sealed.status).toBe("executed");
    expect(sealed.versions.map((one) => one.kind)).toEqual(["executed", "rendered"]);
    await expireDueDocument(worker, ws.id, id, after);
    const expired = await owner.document.get({ id });
    expect(expired.status).toBe("expired");
    expect(expired.executedSha256).toBe(sealed.executedSha256);
    expect(expired.signersList[0].signature?.typedName).toBe("Owner");
    expect(expired.events.filter((one) => one.type === "expired")).toMatchObject([
      { detail: { automatic: true, expiresOn } },
    ]);
    expect(sha(await (await owner.document.pdf({ id })).arrayBuffer())).toBe(sealed.executedSha256);
  }, 60_000);

  it("expires unsigned documents and signed scans without altering either PDF", async () => {
    const { ws, owner, client, draft, nda, oro } = await setUp();
    const id = draft.id;
    const expiresOn = utcDay();
    const after = "9999-01-01";
    await owner.document.update({ id, expiresOn });
    const sent = await owner.document.send({ id });
    await expireDueDocument(worker, ws.id, id, after);
    const unsigned = await owner.document.get({ id });
    expect(unsigned.status).toBe("expired");
    expect(unsigned.versions).toEqual(sent.versions);
    expect(unsigned.versions[0].sha256).toBe(
      sha(await (await client.api.portal.documents.pdf({ id })).arrayBuffer()),
    );
    expect(
      await errorCode(
        client.api.portal.documents.sign({
          id,
          expectedVersionId: sent.versions[0].id,
          consent: true,
          typedName: "Client",
        }),
      ),
    ).toBe("FORBIDDEN");

    const scan = await owner.document.create({
      templateVersionId: nda.latestVersionId,
      companyId: oro.id,
    });
    await owner.document.update({ id: scan.id, expiresOn });
    const executed = await owner.document.uploadSigned({
      id: scan.id,
      file: await owner.document.pdf({ id }),
    });
    await expireDueDocument(worker, ws.id, scan.id, after);
    const expired = await owner.document.get({ id: scan.id });
    expect(expired).toMatchObject({ status: "expired", signers: { onPaper: true } });
    expect(expired.executedSha256).toBe(executed.executedSha256);
    expect(sha(await (await client.api.portal.documents.pdf({ id: scan.id })).arrayBuffer())).toBe(
      executed.executedSha256,
    );
    expect(await errorCode(owner.document.remind({ id: scan.id }))).toBe("CONFLICT");
  }, 60_000);
});
