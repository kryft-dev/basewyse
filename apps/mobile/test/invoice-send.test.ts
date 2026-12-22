import { describe, expect, it, vi } from "vite-plus/test";

import {
  createInvoiceAction,
  invoiceRecipientAndAmount,
  invoiceSendPrompt,
  sendReviewedInvoice,
} from "../src/lib/invoice-send";

const review = {
  companyId: "company",
  companyName: "Oro Coffee",
  currency: "USD",
  totalMinor: 12_500,
  dealRevision: "reviewed-deal",
  dealLabel: "D-1 · Shop",
  recipients: ["billing@oro.example", "client@oro.example"],
};
const draft = {
  company: { id: review.companyId, name: review.companyName },
  currency: review.currency,
  totalMinor: review.totalMinor,
  dealRevision: review.dealRevision,
  number: null,
};
const issued = { ...draft, number: 1 };
const cancel = async () => false;

describe("mobile invoice sending", () => {
  it("shows the client, amount and currency for the review", () => {
    expect(invoiceRecipientAndAmount(review)).toMatch(/Oro Coffee\n.*125.*\(USD\)/);
  });

  it("lists the email addresses in the confirmation and offers a shareable link if none qualify", () => {
    expect(invoiceSendPrompt(review)).toContain(
      "The portal link will be emailed to these recipients.\nbilling@oro.example\nclient@oro.example",
    );
    expect(invoiceSendPrompt(review)).toContain("Billed deal D-1 · Shop");
    expect(invoiceSendPrompt({ ...review, recipients: [] })).toContain(
      "There are no eligible email recipients. Share the portal link",
    );
  });

  it("cancels new and existing invoice sends before touching either draft", async () => {
    const create = vi.fn(async () => {});
    const send = vi.fn(async () => {});
    await createInvoiceAction()(async () => {
      await create();
      await send();
    }, cancel);
    await createInvoiceAction()(send, cancel);
    expect(create).not.toHaveBeenCalled();
    expect(send).not.toHaveBeenCalled();
  });

  it("admits one prompt and one request through repeated taps", async () => {
    const run = createInvoiceAction();
    const confirmed = Promise.withResolvers<boolean>();
    const responded = Promise.withResolvers<void>();
    const confirm = vi.fn(() => confirmed.promise);
    const perform = vi.fn(() => responded.promise);
    const result = run(perform, confirm);
    await run(perform, confirm);
    await run(perform);
    expect(confirm).toHaveBeenCalledTimes(1);
    expect(perform).not.toHaveBeenCalled();
    confirmed.resolve(true);
    await confirmed.promise;
    await run(perform, confirm);
    expect(perform).toHaveBeenCalledTimes(1);
    responded.resolve();
    await result;
    await run(perform, confirm);
    expect(perform).toHaveBeenCalledTimes(1);
  });

  it("allows a retry on the same draft after a failed send", async () => {
    const error = new Error("Failed to send");
    const invoice = {
      send: vi.fn().mockRejectedValueOnce(error).mockResolvedValueOnce(issued),
      get: vi.fn().mockResolvedValue(draft),
    };
    const run = createInvoiceAction();
    const perform = () => sendReviewedInvoice(invoice, "the-draft", review);
    const confirm = vi.fn().mockResolvedValue(true);
    await expect(run(perform, confirm)).rejects.toBe(error);
    await run(perform, confirm);
    expect(confirm).toHaveBeenCalledTimes(2);
    const confirmed = {
      companyId: "company",
      currency: "USD",
      totalMinor: 12_500,
      dealRevision: review.dealRevision,
      recipients: review.recipients,
    };
    expect(invoice.send.mock.calls).toEqual([
      [{ id: "the-draft", reviewed: confirmed }],
      [{ id: "the-draft", reviewed: confirmed }],
    ]);
  });

  it("recovers a numbered invoice after a lost response", async () => {
    const invoice = {
      send: vi.fn().mockRejectedValue(new TypeError("Connection lost")),
      get: vi.fn().mockResolvedValue(issued),
    };
    const run = createInvoiceAction();
    const perform = () => sendReviewedInvoice(invoice, "the-draft", review);
    await run(perform);
    await run(perform);
    expect(invoice.send).toHaveBeenCalledTimes(1);
    expect(invoice.get).toHaveBeenCalledWith({ id: "the-draft" });
  });

  it("surfaces the failure if issuance cannot be verified or the details differ", async () => {
    const error = new Error("Send could not be confirmed");
    const invoice = {
      send: vi.fn().mockRejectedValue(error),
      get: vi
        .fn()
        .mockResolvedValueOnce({ ...issued, totalMinor: 12_501 })
        .mockResolvedValueOnce({ ...issued, dealRevision: "different-deal" })
        .mockRejectedValueOnce(error),
    };
    await expect(sendReviewedInvoice(invoice, "the-draft", review)).rejects.toBe(error);
    await expect(sendReviewedInvoice(invoice, "the-draft", review)).rejects.toBe(error);
    await expect(sendReviewedInvoice(invoice, "the-draft", review)).rejects.toBe(error);
  });
});
