import { formatAmount } from "./money";
import type { InvoicePage } from "./money";

export interface InvoiceReview {
  companyId: string;
  companyName: string;
  currency: string;
  totalMinor: number;
}

type ReviewedDelivery = InvoiceReview & { recipients: ReadonlyArray<string> };

export function invoiceReview(invoice: InvoicePage): InvoiceReview {
  return {
    companyId: invoice.company.id,
    companyName: invoice.company.name,
    currency: invoice.currency,
    totalMinor: invoice.totalMinor,
  };
}

export function invoiceRecipientAndAmount({ companyName, currency, totalMinor }: InvoiceReview) {
  return `${companyName}\n${formatAmount(totalMinor, currency)} (${currency})`;
}

export function invoiceSendPrompt(review: ReviewedDelivery) {
  const delivery = review.recipients.length
    ? `The portal link will be emailed to these recipients.\n${review.recipients.join("\n")}`
    : "There are no eligible email recipients. Share the portal link from the invoice once it’s published.";
  return `${invoiceRecipientAndAmount(review)}\n\nThis assigns the next invoice number and publishes it in the client portal.\n\n${delivery}`;
}

/** Covers the native prompt and request, even before a disabled button has finished rendering. */
export function createInvoiceAction() {
  let pending = false;
  let completed = false;
  return async (perform: () => Promise<void>, confirm?: () => Promise<boolean>) => {
    if (pending || completed) {
      return;
    }
    pending = true;
    try {
      if (!confirm || (await confirm())) {
        await perform();
        completed = true;
      }
    } finally {
      pending = false;
    }
  };
}

type Delivery = Pick<InvoicePage, "number" | "currency" | "totalMinor" | "company">;

/** A delayed or lost response can arrive after the invoice has already been issued. */
export async function sendReviewedInvoice(
  invoice: {
    send: (input: {
      id: string;
      reviewed: Omit<InvoiceReview, "companyName"> & { recipients: Array<string> };
    }) => Promise<Delivery>;
    get: (input: { id: string }) => Promise<Delivery>;
  },
  id: string,
  { companyId, currency, totalMinor, recipients }: ReviewedDelivery,
) {
  try {
    await invoice.send({
      id,
      reviewed: { companyId, currency, totalMinor, recipients: [...recipients] },
    });
  } catch (error) {
    const current = await invoice.get({ id }).catch(() => null);
    if (
      !current ||
      current.number === null ||
      current.company.id !== companyId ||
      current.currency !== currency ||
      current.totalMinor !== totalMinor
    ) {
      throw error;
    }
  }
}
