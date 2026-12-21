import { invoiceFirstView, project } from "@basewyse/db/schema";
import { eq, sql } from "drizzle-orm";
import { afterAll, describe, expect, it } from "vite-plus/test";

import { invoiceRecipients } from "../src/invoice-delivery.ts";
import {
  processInvoiceDeliveries,
  startInvoiceDeliveryWorker,
} from "../src/invoice-delivery-worker.ts";
import {
  agency,
  clientFor,
  closeAll,
  database,
  errorCode,
  events,
  presetIds,
  reminders,
} from "./harness.ts";

afterAll(closeAll);

const lines = [{ description: "Design", quantity: 1, unitPriceMinor: 10_000 }];

describe("initial invoice delivery", () => {
  it("previews permitted, deduplicated recipients and rejects changes after review", async () => {
    const { owner, ws, join } = await agency();
    const company = await owner.company.create({ name: "Oro Coffee" });
    const other = await owner.company.create({ name: "Another company" });
    const buyer = await join("buyer", "client", company.id);
    const removed = await join("former-buyer", "client", company.id);
    await owner.member.remove({ id: removed.id });
    const [viewerRole] = await presetIds(owner, ["client_viewer"]);
    await owner.role.update({ id: viewerRole, permissions: ["portal.projects"] });
    await join("project-only", ["client_viewer"], company.id);
    await join("other-buyer", "client", other.id);
    await owner.contact.create({ companyId: company.id, name: "Lead", email: "lead@example.com" });
    await owner.party.update({ id: company.id, email: buyer.email.toUpperCase() });

    const draft = await owner.invoice.create({ companyId: company.id, lines });
    const preview = await owner.invoice.deliveryPreview({ id: draft.id });
    expect(preview).toEqual({
      recipients: [buyer.email],
      portalPath: `/portal/invoices/${draft.id}?workspaceId=${ws.id}`,
    });
    expect(await owner.invoice.deliveryPreview({ companyId: company.id })).toEqual({
      recipients: preview.recipients,
      portalPath: null,
    });

    await owner.party.update({ id: company.id, email: "accounts@example.com" });
    const result = await errorCode(
      owner.invoice.send({
        id: draft.id,
        reviewed: {
          companyId: company.id,
          currency: draft.currency,
          totalMinor: draft.totalMinor,
          recipients: preview.recipients,
        },
      }),
    );
    expect(result).toBe("CONFLICT");
    expect(await owner.invoice.get({ id: draft.id })).toMatchObject({
      state: "draft",
      number: null,
      delivery: null,
      entries: [],
      firstViewedAt: null,
    });
  });

  it("publishes without an address and keeps initial delivery separate from reminders", async () => {
    const { owner } = await agency();
    const company = await owner.company.create({ name: "Oro Coffee" });
    const draft = await owner.invoice.create({ companyId: company.id, lines });
    expect((await owner.invoice.deliveryPreview({ id: draft.id })).recipients).toEqual([]);

    await expect(owner.invoice.send({ id: draft.id })).resolves.toMatchObject({
      state: "sent",
      number: 1,
      delivery: { status: "no_recipients", recipients: [], sentAt: null, canRetry: false },
      reminders: [],
    });
    expect(await errorCode(owner.invoice.retryDelivery({ id: draft.id }))).toBe("CONFLICT");

    await owner.party.update({ id: company.id, email: "accounts@example.com" });
    await owner.invoice.remind({ id: draft.id });
    expect(reminders.at(-1)).toMatchObject({ to: ["accounts@example.com"], invoiceId: draft.id });
    expect(await owner.invoice.get({ id: draft.id })).toMatchObject({
      delivery: { status: "no_recipients" },
      reminders: [{ sentTo: ["accounts@example.com"] }],
    });
  });

  it("queues after publication and retries only the failed recipient", async () => {
    const { owner, join } = await agency();
    const company = await owner.company.create({ name: "Oro Coffee" });
    const buyer = await join("buyer", "client", company.id);
    const billing = "billing@example.com";
    await owner.party.update({ id: company.id, email: billing });
    const draft = await owner.invoice.create({ companyId: company.id, lines });
    const invoiceDeliveries: Array<string> = [];
    const send = async ({ invoiceId, to }: { invoiceId: string; to: string }) => {
      if (invoiceId === draft.id) {
        expect(await owner.invoice.get({ id: invoiceId })).toMatchObject({
          state: "sent",
          number: 1,
        });
        invoiceDeliveries.push(to);
        if (
          to === billing &&
          invoiceDeliveries.filter((address) => address === billing).length === 1
        ) {
          throw new Error("SMTP rejected the recipient");
        }
      }
    };
    await processInvoiceDeliveries(database.db, send);
    expect(invoiceDeliveries).toEqual([]);

    const attempts = await Promise.all([
      errorCode(owner.invoice.send({ id: draft.id })),
      errorCode(owner.invoice.send({ id: draft.id })),
    ]);
    expect(attempts.toSorted()).toEqual(["CONFLICT", "no error"]);
    const published = await owner.invoice.get({ id: draft.id });
    expect(published).toMatchObject({
      state: "sent",
      number: 1,
      delivery: { status: "queued", recipients: [billing, buyer.email], sentAt: null },
      reminders: [],
      firstViewedAt: null,
    });
    expect(published.entries).toHaveLength(1);

    await Promise.all([
      processInvoiceDeliveries(database.db, send),
      processInvoiceDeliveries(database.db, send),
    ]);
    expect(invoiceDeliveries.toSorted()).toEqual([billing, buyer.email]);
    expect((await owner.invoice.get({ id: draft.id })).delivery).toMatchObject({
      status: "failed",
      canRetry: true,
    });
    await processInvoiceDeliveries(database.db, send);
    expect(invoiceDeliveries).toHaveLength(2);

    const retries = await Promise.all([
      errorCode(owner.invoice.retryDelivery({ id: draft.id })),
      errorCode(owner.invoice.retryDelivery({ id: draft.id })),
    ]);
    expect(retries.toSorted()).toEqual(["CONFLICT", "no error"]);
    await processInvoiceDeliveries(database.db, send);
    await processInvoiceDeliveries(database.db, send);
    expect(invoiceDeliveries.toSorted()).toEqual([billing, billing, buyer.email]);
    expect(await owner.invoice.get({ id: draft.id })).toMatchObject({
      number: published.number,
      sentAt: published.sentAt,
      entries: published.entries,
      delivery: { status: "sent", sentAt: expect.any(Date), canRetry: false },
      reminders: [],
      firstViewedAt: null,
    });
    expect(await errorCode(owner.invoice.retryDelivery({ id: draft.id }))).toBe("CONFLICT");
  });

  it("excludes a newly restricted client even when their email is the company billing address", async () => {
    const { owner, join } = await agency();
    const company = await owner.company.create({ name: "Scoped billing" });
    const broad = await join("broad-billing", "client", company.id);
    const narrowed = await join("narrowed-billing", "client", company.id);
    await owner.party.update({ id: company.id, email: narrowed.email.toUpperCase() });

    const draft = await owner.invoice.create({ companyId: company.id, lines });
    expect((await owner.invoice.deliveryPreview({ id: draft.id })).recipients).toEqual(
      [broad.email, narrowed.email].toSorted(),
    );
    await owner.invoice.send({ id: draft.id });
    await owner.programme.setMemberAccess({ membershipId: narrowed.id, programmeIds: [] });

    const delivered: Array<string> = [];
    for (let attempt = 0; attempt < 2; attempt++) {
      await processInvoiceDeliveries(database.db, async (mail) => {
        if (mail.invoiceId === draft.id) {
          delivered.push(mail.to);
        }
      });
    }
    expect(delivered).toEqual([broad.email]);
    expect((await owner.invoice.remind({ id: draft.id })).sentTo).toEqual([broad.email]);
  });

  it("holds the linked project's scope until a recipient lookup transaction finishes", async () => {
    const { owner, ws } = await agency();
    const company = await owner.company.create({ name: "Direct billing" });
    const programme = await owner.programme.create({ companyId: company.id, name: "Retainer" });
    const work = await owner.project.create({ companyId: company.id, name: "Landing page" });
    const billingAddress = "direct-billing@example.com";
    await owner.party.update({ id: company.id, email: billingAddress });
    const draft = await owner.invoice.create({ companyId: company.id, projectId: work.id, lines });

    const selected = Promise.withResolvers<Array<string>>();
    const release = Promise.withResolvers<void>();
    const lookup = database
      .withWorkspace(ws.id, async (tx) => {
        selected.resolve(
          await invoiceRecipients(tx, {
            companyId: company.id,
            projectId: work.id,
            programmeId: null,
          }),
        );
        await release.promise;
      })
      .catch((error: unknown) => selected.reject(error));
    try {
      expect(await selected.promise).toEqual([billingAddress]);
      const blocked = await database
        .withWorkspace(ws.id, async (tx) => {
          await tx.execute(sql`set local lock_timeout = '100ms'`);
          await tx
            .update(project)
            .set({ programmeId: programme.id })
            .where(eq(project.id, work.id));
        })
        .then(
          () => null,
          (error: unknown) => (error instanceof Error ? error.cause : error),
        );
      expect(blocked).toMatchObject({ code: "55P03" });
    } finally {
      release.resolve();
      await lookup;
    }
    await owner.project.update({ id: work.id, programmeId: programme.id });
    expect((await owner.invoice.deliveryPreview({ id: draft.id })).recipients).toEqual([]);
  });

  it("does not resend an email whose SMTP acceptance could not be confirmed", async () => {
    const { owner } = await agency();
    const company = await owner.company.create({ name: "Oro Coffee" });
    await owner.party.update({ id: company.id, email: "accounts@example.com" });
    const draft = await owner.invoice.create({ companyId: company.id, lines });
    await owner.invoice.send({ id: draft.id });
    let attempts = 0;
    const send = async ({ invoiceId }: { invoiceId: string }): Promise<void | "unconfirmed"> => {
      if (invoiceId === draft.id) {
        attempts++;
        return "unconfirmed";
      }
    };
    await processInvoiceDeliveries(database.db, send);
    expect((await owner.invoice.get({ id: draft.id })).delivery).toMatchObject({
      status: "failed",
      canRetry: false,
    });
    expect(await errorCode(owner.invoice.retryDelivery({ id: draft.id }))).toBe("CONFLICT");
    await processInvoiceDeliveries(database.db, send);
    expect(attempts).toBe(1);
  });

  it("finishes an active delivery on shutdown and leaves other workspaces queued", async () => {
    const published = await Promise.all(
      ["one", "two"].map(async (name) => {
        const { owner } = await agency();
        const company = await owner.company.create({ name });
        await owner.party.update({ id: company.id, email: `${name}@example.com` });
        const draft = await owner.invoice.create({ companyId: company.id, lines });
        await owner.invoice.send({ id: draft.id });
        return { owner, id: draft.id };
      }),
    );
    const started = Promise.withResolvers<string>();
    const finish = Promise.withResolvers<void>();
    const attempted: Array<string> = [];
    const worker = startInvoiceDeliveryWorker(
      database.db,
      async ({ invoiceId }) => {
        if (published.some((one) => one.id === invoiceId)) {
          attempted.push(invoiceId);
          started.resolve(invoiceId);
          await finish.promise;
        }
      },
      { publish: async () => {} },
    );
    try {
      const active = await started.promise;
      const closing = worker.close();
      finish.resolve();
      await closing;
      expect(attempted).toEqual([active]);
      for (const { owner, id } of published) {
        expect((await owner.invoice.get({ id })).delivery?.status).toBe(
          id === active ? "sent" : "queued",
        );
      }
    } finally {
      finish.resolve();
      await worker.close();
      await processInvoiceDeliveries(database.db, async () => {});
    }
  });

  it("records one authorized client detail view, alongside issue, reminder and payment", async () => {
    const { owner, ownerId, ws, join } = await agency();
    const company = await owner.company.create({ name: "Oro Coffee" });
    const other = await owner.company.create({ name: "Another company" });
    const project = await owner.project.create({ name: "Oro site", companyId: company.id });
    const draft = await owner.invoice.create({
      companyId: company.id,
      projectId: project.id,
      lines,
    });
    const buyer = await join("buyer", "client", company.id);
    const outsider = await join("other-buyer", "client", other.id);
    const read = { id: draft.id };

    expect(await errorCode(buyer.api.portal.invoice(read))).toBe("NOT_FOUND");
    await owner.invoice.send(read);
    await owner.invoice.remind(read);
    await owner.payment.record({ invoiceId: draft.id, amountMinor: 500 });
    expect(await errorCode(clientFor(new Headers()).portal.invoice(read))).toBe("UNAUTHORIZED");
    expect(await errorCode(outsider.api.portal.invoice(read))).toBe("NOT_FOUND");
    await buyer.api.portal.home();
    await buyer.api.portal.project({ id: project.id });
    await buyer.api.portal.printLink(read);
    expect(await owner.invoice.get(read)).toMatchObject({
      sentAt: expect.any(Date),
      firstViewedAt: null,
      reminders: [{ sentTo: [buyer.email] }],
      payments: [{ amountMinor: 500 }],
    });

    const from = events.length;
    const [page] = await Promise.all([
      buyer.api.portal.invoice(read),
      buyer.api.portal.invoice(read),
    ]);
    expect(page).not.toHaveProperty("delivery");
    await buyer.api.portal.invoice(read);
    const views = await database.withWorkspace(ws.id, (tx) =>
      tx.select().from(invoiceFirstView).where(eq(invoiceFirstView.invoiceId, draft.id)),
    );
    expect(views).toEqual([
      { workspaceId: ws.id, invoiceId: draft.id, viewedById: buyer.id, viewedAt: expect.any(Date) },
    ]);
    expect((await owner.invoice.get(read)).firstViewedAt).toEqual(views[0].viewedAt);
    const updates = events.slice(from).filter((one) => one.type === "invoice.changed");
    expect(updates).toMatchObject([
      { type: "invoice.changed", invoiceId: draft.id, to: [ownerId] },
    ]);
  });
});
