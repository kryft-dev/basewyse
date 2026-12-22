import { billedDealLabel, formatAmount } from "./money";
import type { InvoicePage } from "./money";

export interface InvoiceReview {
  companyId: string;
  companyName: string;
  currency: string;
  totalMinor: number;
  dealLabel?: string;
}

type ReviewedDelivery = InvoiceReview & { recipients: ReadonlyArray<string> };
type SendReview = ReviewedDelivery & { dealRevision: string };

export function invoiceReview(invoice: InvoicePage): InvoiceReview & { dealRevision: string } {
  return {
    companyId: invoice.company.id,
    companyName: invoice.company.name,
    currency: invoice.currency,
    totalMinor: invoice.totalMinor,
    dealLabel: invoice.deal ? billedDealLabel(invoice.deal) : undefined,
    dealRevision: invoice.dealRevision,
  };
}

export function invoiceRecipientAndAmount({ companyName, currency, totalMinor }: InvoiceReview) {
  return `${companyName}\n${formatAmount(totalMinor, currency)} (${currency})`;
}

export function invoiceSendPrompt(review: ReviewedDelivery) {
  const delivery = review.recipients.length
    ? `The portal link will be emailed to these recipients.\n${review.recipients.join("\n")}`
    : "There are no eligible email recipients. Share the portal link from the invoice once it’s published.";
  const billedDeal = review.dealLabel ? `\nBilled deal ${review.dealLabel}` : "";
  return `${invoiceRecipientAndAmount(review)}${billedDeal}\n\nThis assigns the next invoice number and publishes it in the client portal.\n\n${delivery}`;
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

type Delivery = Pick<
  InvoicePage,
  "number" | "currency" | "totalMinor" | "company" | "dealRevision"
>;

/** A delayed or lost response can arrive after the invoice has already been issued. */
export async function sendReviewedInvoice(
  invoice: {
    send: (input: {
      id: string;
      reviewed: Pick<SendReview, "companyId" | "currency" | "totalMinor" | "dealRevision"> & {
        recipients: Array<string>;
      };
    }) => Promise<Delivery>;
    get: (input: { id: string }) => Promise<Delivery>;
  },
  id: string,
  { companyId, currency, totalMinor, dealRevision, recipients }: SendReview,
) {
  try {
    await invoice.send({
      id,
      reviewed: { companyId, currency, totalMinor, dealRevision, recipients: [...recipients] },
    });
  } catch (error) {
    const current = await invoice.get({ id }).catch(() => null);
    if (
      !current ||
      current.number === null ||
      current.company.id !== companyId ||
      current.currency !== currency ||
      current.totalMinor !== totalMinor ||
      current.dealRevision !== dealRevision
    ) {
      throw error;
    }
  }
}
