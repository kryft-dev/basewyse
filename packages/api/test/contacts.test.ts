import { sql } from "drizzle-orm";
import { afterAll, describe, expect, it } from "vite-plus/test";

import {
  agency,
  clientFor,
  closeAll,
  database,
  errorCode,
  invites,
  newSession,
  presetIds,
} from "./harness.ts";

afterAll(closeAll);

describe("company contacts", () => {
  it("gates the directory and both rails by permission, workspace and company", async () => {
    const { owner, join, ws } = await agency("Contacts");
    const abroad = await agency("Another workspace");
    const company = await owner.company.create({ name: "Oro" });
    const different = await owner.company.create({ name: "Acme" });
    const foreign = await abroad.owner.company.create({ name: "Foreign" });
    const manager = await join("manager", ["account_manager"]);
    const observer = await join("observer", ["observer"]);
    const client = await join("client", ["client_admin"], company.id);
    const contact = await manager.api.contact.create({
      companyId: company.id,
      name: " Ada Lovelace ",
      email: " ADA@Example.com ",
      title: "Director",
      phone: "+1 555 0100",
    });
    const other = await owner.contact.create({ companyId: different.id, name: "Grace Hopper" });
    const outsider = await abroad.owner.contact.create({
      companyId: foreign.id,
      name: "Katherine Johnson",
    });
    const deal = await owner.deal.create({ title: "New site", companyId: company.id });

    expect(contact).toMatchObject({
      companyId: company.id,
      name: "Ada Lovelace",
      email: "ada@example.com",
      title: "Director",
      phone: "+1 555 0100",
      active: true,
    });
    expect(await observer.api.contact.get({ id: contact.id })).toEqual(contact);
    expect(await observer.api.contact.list({ companyId: company.id })).toEqual([contact]);
    expect(await observer.api.contact.list()).toEqual(expect.arrayContaining([contact, other]));
    expect(await observer.api.contact.list()).toHaveLength(2);
    expect((await observer.api.company.get({ id: company.id })).contacts).toEqual([contact]);
    expect((await observer.api.deal.get({ id: deal.id })).contacts).toEqual([contact]);
    expect(await errorCode(observer.api.contact.update({ id: contact.id, name: "New" }))).toBe(
      "FORBIDDEN",
    );
    expect(
      await errorCode(observer.api.contact.create({ companyId: company.id, name: "New" })),
    ).toBe("FORBIDDEN");

    const [observerRole] = await presetIds(owner, ["observer"]);
    const preset = (await owner.role.list()).find((one) => one.id === observerRole)!;
    await owner.role.update({
      id: observerRole,
      permissions: preset.permissions.filter((permission) => permission !== "contact.view.all"),
    });
    expect(await errorCode(observer.api.contact.get({ id: contact.id }))).toBe("FORBIDDEN");
    expect((await observer.api.company.get({ id: company.id })).contacts).toEqual([]);
    expect((await observer.api.deal.get({ id: deal.id })).contacts).toEqual([]);

    expect(await errorCode(owner.contact.get({ id: outsider.id }))).toBe("NOT_FOUND");
    expect(await errorCode(owner.contact.update({ id: outsider.id, name: "New" }))).toBe(
      "NOT_FOUND",
    );
    expect(await errorCode(owner.contact.create({ companyId: foreign.id, name: "New" }))).toBe(
      "BAD_REQUEST",
    );
    expect(await errorCode(client.api.contact.list({ companyId: company.id }))).toBe("FORBIDDEN");
    expect(await errorCode(client.api.company.get({ id: company.id }))).toBe("FORBIDDEN");
    expect(await errorCode(client.api.deal.get({ id: deal.id }))).toBe("FORBIDDEN");
    expect(JSON.stringify(await client.api.portal.home())).not.toContain("ada@example.com");

    const hiddenByRls = await database.db.transaction(async (tx) => {
      await tx.execute(sql`
        select set_config('app.workspace_id', ${ws.id}, true),
          set_config('app.client_company_id', ${company.id}, true),
          set_config('app.membership_id', ${client.id}, true),
          set_config('app.scope.contacts', 'manage', true)
      `);
      await tx.execute(sql`set local role basewyse_app`);
      return tx.execute(sql`select id from contact`);
    });
    expect(hiddenByRls).toHaveLength(0);
  });

  it("reserves a normalized email per company, including under concurrent writes and after archive", async () => {
    const { owner } = await agency();
    const company = await owner.company.create({ name: "Oro" });
    const other = await owner.company.create({ name: "Acme" });
    const create = (companyId: string, name: string, email?: string) =>
      owner.contact.create({ companyId, name, email });
    const first = await create(company.id, "Ada", "ada@example.com");
    const second = await create(company.id, "Grace");
    expect(second.email).toBeNull();
    expect((await create(company.id, "Another Grace")).email).toBeNull();
    expect((await create(other.id, "Ada", "ADA@EXAMPLE.COM")).email).toBe(first.email);
    expect(await errorCode(create(company.id, "Duplicate", " ADA@EXAMPLE.COM "))).toBe("CONFLICT");
    expect(await errorCode(owner.contact.update({ id: second.id, email: first.email }))).toBe(
      "CONFLICT",
    );

    const duplicateCodes = await Promise.all([
      errorCode(create(company.id, "Concurrent A", "racing@example.com")),
      errorCode(create(company.id, "Concurrent B", " RACING@example.com ")),
    ]);
    expect(duplicateCodes.toSorted()).toEqual(["CONFLICT", "no error"]);

    expect(await owner.contact.update({ id: first.id, active: false })).toMatchObject({
      active: false,
    });
    expect(await owner.contact.get({ id: first.id })).toMatchObject({ active: false });
    expect(
      (await owner.contact.list({ companyId: company.id })).map((one) => one.id),
    ).not.toContain(first.id);
    expect(
      await owner.contact.list({ companyId: company.id, includeInactive: true }),
    ).toContainEqual(expect.objectContaining({ id: first.id, active: false }));
    expect(await errorCode(create(company.id, "Another Ada", "ada@example.com"))).toBe("CONFLICT");
    await owner.contact.update({ id: first.id, active: true });
    expect(await owner.contact.list({ companyId: company.id })).toContainEqual(
      expect.objectContaining({ id: first.id, active: true }),
    );
  });

  it("keeps a party's restricted values behind their existing permissions", async () => {
    const { owner, join } = await agency();
    const manager = await join("manager", ["account_manager"]);
    const company = await owner.company.create({ name: "Oro" });
    await owner.party.restricted.add({
      companyId: company.id,
      kind: "identity",
      label: "Passport",
      value: "SAMPLE-IDENTITY-401",
      reason: "Identity verified for the contract",
    });
    const contact = await manager.api.contact.create({
      companyId: company.id,
      name: "Ada",
      email: "ada@example.com",
    });
    expect(await manager.api.contact.get({ id: contact.id })).toEqual(contact);
    expect(JSON.stringify(await manager.api.company.get({ id: company.id }))).not.toContain(
      "SAMPLE-IDENTITY-401",
    );
    expect(await errorCode(manager.api.party.restricted.list({ companyId: company.id }))).toBe(
      "FORBIDDEN",
    );
  });
});

describe("contacts in sales", () => {
  it("connects a lead to its contact and keeps its touches on the lead and converted deal", async () => {
    const { owner, join } = await agency();
    const rep = await join("rep", ["sales_rep"]);
    const manager = await join("manager", ["sales_rep", "account_manager"]);
    const company = await owner.company.create({ name: "Oro" });
    const otherCompany = await owner.company.create({ name: "Acme" });
    const otherContact = await owner.contact.create({ companyId: otherCompany.id, name: "Grace" });
    const contact = await owner.contact.create({ companyId: company.id, name: "Ada" });
    const lead = await manager.api.lead.create({ name: "Oro website", companyId: company.id });
    const theirLead = await rep.api.lead.create({ name: "Oro store", companyId: company.id });
    const touch = await manager.api.outreach.log({
      leadId: lead.id,
      channel: "email",
      direction: "out",
      proofUrl: "https://example.com/messages/1",
    });

    expect(
      await errorCode(rep.api.lead.promoteContact({ id: theirLead.id, contactId: contact.id })),
    ).toBe("FORBIDDEN");
    expect(
      await errorCode(manager.api.lead.promoteContact({ id: theirLead.id, contactId: contact.id })),
    ).toBe("NOT_FOUND");
    await owner.lead.promoteContact({ id: theirLead.id, contactId: contact.id });
    expect(await rep.api.lead.get({ id: theirLead.id })).toMatchObject({ contactId: contact.id });
    const [repRole] = await presetIds(owner, ["sales_rep"]);
    const preset = (await owner.role.list()).find((one) => one.id === repRole)!;
    await owner.role.update({
      id: repRole,
      permissions: preset.permissions.filter((permission) => permission !== "contact.view.all"),
    });
    expect(await rep.api.lead.get({ id: theirLead.id })).toMatchObject({ contactId: null });
    expect(
      await errorCode(manager.api.lead.promoteContact({ id: lead.id, contactId: otherContact.id })),
    ).toBe("BAD_REQUEST");
    await owner.contact.update({ id: contact.id, active: false });
    expect(
      await errorCode(manager.api.lead.promoteContact({ id: lead.id, contactId: contact.id })),
    ).toBe("BAD_REQUEST");
    await owner.contact.update({ id: contact.id, active: true });

    expect(
      await manager.api.lead.promoteContact({ id: lead.id, contactId: contact.id }),
    ).toMatchObject({
      contact: { id: contact.id },
      lead: { id: lead.id, contactId: contact.id },
    });
    expect((await manager.api.lead.get({ id: lead.id })).touches.map((one) => one.id)).toEqual([
      touch.id,
    ]);
    await manager.api.lead.check({
      id: lead.id,
      checks: { reachable: true, need: true, fit: true, rules: true },
    });
    const converted = await manager.api.lead.convert({ id: lead.id, valueMinor: 500_000 });
    expect(converted.lead).toMatchObject({
      id: lead.id,
      contactId: contact.id,
      status: "converted",
    });
    expect((await manager.api.deal.get({ id: converted.deal.id })).contacts).toEqual([
      expect.objectContaining({ id: contact.id }),
    ]);
    expect(
      (await manager.api.outreach.list({ dealId: converted.deal.id })).map((one) => one.id),
    ).toEqual([touch.id]);
    await owner.contact.update({ id: contact.id, active: false });
    expect(await manager.api.lead.get({ id: lead.id })).toMatchObject({ contactId: contact.id });
    expect((await manager.api.deal.get({ id: converted.deal.id })).contacts).toEqual([]);
  });

  it("makes a contact and company from a lead with no company", async () => {
    const { owner, join } = await agency();
    const manager = await join("manager", ["sales_rep", "account_manager"]);
    const lead = await manager.api.lead.create({
      name: "Oro Coffee",
      contactName: "Ada",
      contact: "ADA@EXAMPLE.COM",
    });
    expect(await errorCode(manager.api.lead.promoteContact({ id: lead.id }))).toBe("FORBIDDEN");
    const promoted = await owner.lead.promoteContact({ id: lead.id });
    expect(promoted.contact).toMatchObject({ name: "Ada", email: "ada@example.com" });
    expect(promoted.lead).toMatchObject({ id: lead.id, contactId: promoted.contact.id });
    const company = await owner.company.get({ id: promoted.contact.companyId });
    expect(company).toMatchObject({ name: "Oro Coffee", contacts: [promoted.contact] });
    const followUp = await manager.api.lead.create({ name: "Oro follow-up" });
    expect(
      await manager.api.lead.promoteContact({ id: followUp.id, contactId: promoted.contact.id }),
    ).toMatchObject({ lead: { company: { id: company.id }, contactId: promoted.contact.id } });
  });
});

describe("contacts in portal invites", () => {
  it("uses the contact's company and email while granting access only through invitation acceptance", async () => {
    const { owner, join, ws } = await agency("Portal contacts");
    const company = await owner.company.create({ name: "Oro" });
    const other = await owner.company.create({ name: "Acme" });
    const manager = await join("manager", ["account_manager"]);
    const rep = await join("rep", ["sales_rep"]);
    const invited = await newSession("contact");
    const recipient = clientFor(invited.headers);
    const contact = await manager.api.contact.create({
      companyId: company.id,
      name: "Ada",
      email: invited.user.email,
    });
    const roleIds = await presetIds(owner, "client");

    expect(await recipient.invitation.pending()).toEqual([]);
    expect(await recipient.workspace.list()).toEqual([]);
    expect(await errorCode(recipient.portal.home())).toBe("PRECONDITION_FAILED");
    expect(await errorCode(rep.api.invitation.create({ contactId: contact.id, roleIds }))).toBe(
      "FORBIDDEN",
    );
    expect(
      await errorCode(
        manager.api.invitation.create({ contactId: contact.id, roleIds, companyId: other.id }),
      ),
    ).toBe("BAD_REQUEST");
    expect(
      await errorCode(
        owner.invitation.create({
          contactId: contact.id,
          roleIds: await presetIds(owner, ["developer"]),
        }),
      ),
    ).toBe("BAD_REQUEST");
    const noEmail = await manager.api.contact.create({ companyId: company.id, name: "Grace" });
    expect(await errorCode(manager.api.invitation.create({ contactId: noEmail.id, roleIds }))).toBe(
      "BAD_REQUEST",
    );
    await manager.api.contact.update({ id: contact.id, active: false });
    expect(await errorCode(manager.api.invitation.create({ contactId: contact.id, roleIds }))).toBe(
      "BAD_REQUEST",
    );
    await manager.api.contact.update({ id: contact.id, active: true });

    const sent = await manager.api.invitation.create({
      contactId: contact.id,
      email: "different@example.com",
      roleIds,
    });
    expect(sent).toMatchObject({
      email: invited.user.email,
      company: { id: company.id },
      client: true,
      state: "pending",
    });
    expect(invites.findLast((one) => one.email === invited.user.email)).toMatchObject({
      companyName: company.name,
    });
    expect(await recipient.invitation.pending()).toEqual([
      expect.objectContaining({ id: sent.id }),
    ]);
    expect(await recipient.workspace.list()).toEqual([]);

    expect(await recipient.invitation.accept({ id: sent.id })).toEqual({
      workspaceId: ws.id,
      client: true,
    });
    expect((await recipient.portal.home()).company).toEqual({ id: company.id, name: company.name });
    expect(await errorCode(recipient.contact.get({ id: contact.id }))).toBe("FORBIDDEN");
  });
});

describe("contacts in draft signers", () => {
  it("copies signer details from an eligible contact and keeps the sent and executed snapshots", async () => {
    const { owner, join } = await agency("Document contacts");
    const company = await owner.company.create({ name: "Oro" });
    const other = await owner.company.create({ name: "Acme" });
    const signer = await newSession("ada");
    const client = clientFor(signer.headers);
    const colleague = await join("colleague", ["client_admin"], company.id);
    const stranger = await join("stranger", ["client_admin"], other.id);
    const contactName = `Ada Lovelace ${"A".repeat(120)}`;
    const contact = await owner.contact.create({
      companyId: company.id,
      name: contactName,
      email: signer.user.email,
      title: "Director",
    });
    const otherContact = await owner.contact.create({ companyId: other.id, name: "Grace" });
    const noEmail = await owner.contact.create({ companyId: company.id, name: "No email" });
    const nda = (await owner.template.addStarters({})).find((one) => one.key === "nda")!;
    const draft = await owner.document.create({
      templateVersionId: nda.latestVersionId,
      companyId: company.id,
      title: "Oro NDA",
      fields: {
        "effective-date": "2026-12-04",
        purpose: "discuss a new website",
        "governing-law": "England and Wales",
      },
    });
    const party = {
      side: "party" as const,
      companyId: company.id,
      contactId: contact.id,
    };
    const setSigners = (one: typeof party & { membershipId?: string }) =>
      owner.document.setSigners({ id: draft.id, signers: [{ side: "agency" }, one] });

    expect(await errorCode(setSigners({ ...party, contactId: otherContact.id }))).toBe(
      "BAD_REQUEST",
    );
    expect(
      await errorCode(
        setSigners({
          ...party,
          companyId: other.id,
          contactId: otherContact.id,
          membershipId: stranger.id,
        }),
      ),
    ).toBe("BAD_REQUEST");
    expect(await errorCode(setSigners({ ...party, membershipId: colleague.id }))).toBe(
      "BAD_REQUEST",
    );
    expect(await errorCode(setSigners({ ...party, contactId: noEmail.id }))).toBe("BAD_REQUEST");
    await owner.contact.update({ id: contact.id, active: false });
    expect(await errorCode(setSigners(party))).toBe("BAD_REQUEST");
    await owner.contact.update({ id: contact.id, active: true });

    const named = await owner.document.setSigners({
      id: draft.id,
      signers: [
        { side: "agency" },
        { ...party, name: "Caller value", title: "Caller title", email: "caller@example.com" },
      ],
    });
    const snapshot = {
      companyId: company.id,
      contactId: contact.id,
      membershipId: null,
      name: contactName,
      email: signer.user.email,
      title: "Director",
    };
    expect(named.signersList[1]).toMatchObject(snapshot);

    const invite = await owner.invitation.create({
      contactId: contact.id,
      roleIds: await presetIds(owner, ["client_admin"]),
    });
    await owner.contact.update({ id: contact.id, active: false });
    const saved = await owner.document.setSigners({
      id: draft.id,
      signers: [{ side: "agency" }, { side: "party", ...snapshot }],
    });
    expect(saved.signersList[1]).toMatchObject(snapshot);

    const sent = await owner.document.send({ id: draft.id });
    await owner.contact.update({
      id: contact.id,
      name: "Ada Byron",
      email: "updated@example.com",
      title: "Chair",
      active: false,
    });
    expect(await errorCode(setSigners(party))).toBe("CONFLICT");
    expect((await owner.document.get({ id: draft.id })).signersList[1]).toMatchObject(snapshot);
    expect(await errorCode(client.portal.documents.get({ id: draft.id }))).toBe(
      "PRECONDITION_FAILED",
    );
    expect((await colleague.api.portal.documents.get({ id: draft.id })).mySignerId).toBeNull();
    expect(
      await errorCode(
        colleague.api.portal.documents.sign({
          id: draft.id,
          expectedVersionId: sent.versions[0].id,
          typedName: "Colleague",
          consent: true,
        }),
      ),
    ).toBe("FORBIDDEN");
    await client.invitation.accept({ id: invite.id });
    const visible = await client.portal.documents.get({ id: draft.id });
    expect(visible.mySignerId).toBe(sent.signersList[1].id);
    expect(visible.signersList[1]).toMatchObject({ name: contactName, title: "Director" });
    expect(visible.signersList[1]).not.toHaveProperty("contactId");
    expect(visible.signersList[1]).not.toHaveProperty("email");
    expect(await errorCode(stranger.api.portal.documents.get({ id: draft.id }))).toBe("NOT_FOUND");

    await client.portal.documents.sign({
      id: draft.id,
      expectedVersionId: sent.versions[0].id,
      typedName: "Ada Lovelace",
      consent: true,
    });
    const executed = await owner.document.sign({
      id: draft.id,
      expectedVersionId: sent.versions[0].id,
      typedName: "Agency Owner",
      consent: true,
    });
    expect(executed.status).toBe("executed");
    expect(executed.signersList[1]).toMatchObject({
      ...snapshot,
      signature: { typedName: "Ada Lovelace" },
    });
    expect(executed.versions).toContainEqual(
      expect.objectContaining({ kind: "rendered", sha256: sent.versions[0].sha256 }),
    );
    await owner.contact.update({ id: contact.id, name: "Later name" });
    expect(await owner.document.get({ id: draft.id })).toMatchObject({
      executedSha256: executed.executedSha256,
      signersList: executed.signersList,
    });
  }, 60_000);
});
