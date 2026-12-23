import { createHmac, timingSafeEqual } from "node:crypto";

import { minorDigitsOf } from "@basewyse/db/currencies";
import { z } from "zod";

const ProviderId = z.string().min(1).max(200);
const Currency = z.string().regex(/^[a-z]{3}$/);
const Timestamp = z.number().int().positive();
const Metadata = z
  .record(z.string(), z.string())
  .nullish()
  .transform((value) => value ?? {});
export const CHECKOUT_METADATA = "basewyse_invoice_checkout";

const Settings = z.object({
  workspaceId: z.uuid(),
  clearingAccountId: z.uuid(),
  secretKey: z.string().regex(/^(sk|rk)_(test|live)_\w+$/),
  webhookSecret: z.string().regex(/^whsec_\w+$/),
  baseUrl: z.url({ protocol: /^https?$/ }),
});
export type StripeCheckoutSettings = z.infer<typeof Settings>;

export function stripeCheckoutSettings() {
  const parsed = Settings.safeParse({
    workspaceId: process.env.STRIPE_CHECKOUT_WORKSPACE_ID,
    clearingAccountId: process.env.STRIPE_CLEARING_ACCOUNT_ID,
    secretKey: process.env.STRIPE_SECRET_KEY,
    webhookSecret: process.env.STRIPE_WEBHOOK_SECRET,
    baseUrl: process.env.BETTER_AUTH_URL ?? "http://localhost:3000",
  });
  return parsed.success ? parsed.data : null;
}

const Session = z.object({
  id: ProviderId,
  status: z.enum(["open", "complete", "expired"]).nullable(),
  payment_status: z.enum(["paid", "unpaid", "no_payment_required"]),
  currency: Currency.nullable(),
  amount_total: z.number().int().nullable(),
  payment_intent: ProviderId.nullable(),
  url: z.string().nullable(),
  metadata: Metadata,
});

const Balance = z.object({
  amount: z.number().int(),
  fee: z.number().int(),
  net: z.number().int(),
  currency: Currency,
  created: Timestamp,
});

const Charge = z.object({
  id: ProviderId,
  amount_captured: z.number().int(),
  currency: Currency,
  paid: z.boolean(),
  captured: z.boolean(),
  created: Timestamp,
  receipt_url: z.string().nullable(),
  balance_transaction: Balance.nullable(),
  payment_intent: ProviderId.nullable(),
});

const PaymentIntent = z.object({
  id: ProviderId,
  status: z.string(),
  latest_charge: Charge.nullable(),
  metadata: Metadata,
});

const Refund = z.object({
  id: ProviderId,
  charge: ProviderId.nullable(),
  amount: z.number().int().positive(),
  currency: Currency,
  status: z.string(),
  balance_transaction: Balance.nullable(),
  failure_balance_transaction: Balance.nullish(),
});

export type StripeCharge = z.infer<typeof Charge>;
export type StripeRefund = z.infer<typeof Refund>;

export class StripeRequestError extends Error {
  constructor(
    readonly status: number,
    readonly code: string | undefined,
    readonly kind: string | undefined,
  ) {
    super("Stripe could not complete the request.");
  }
}

async function stripe<T>(
  config: StripeCheckoutSettings,
  path: string,
  schema: z.ZodType<T>,
  data?: { form: URLSearchParams; key: string },
): Promise<T> {
  const headers = new Headers({
    Authorization: `Bearer ${config.secretKey}`,
    "Stripe-Version": "2025-03-31.basil",
  });
  if (data) {
    headers.set("Content-Type", "application/x-www-form-urlencoded");
    headers.set("Idempotency-Key", data.key);
  }
  const response = await fetch(`https://api.stripe.com/v1/${path}`, {
    method: data ? "POST" : "GET",
    headers,
    body: data?.form,
    signal: AbortSignal.timeout(8000),
  });
  const body: unknown = await response.json();
  if (!response.ok) {
    const error = z
      .object({ error: z.object({ code: z.string().optional(), type: z.string().optional() }) })
      .safeParse(body);
    throw new StripeRequestError(response.status, error.data?.error.code, error.data?.error.type);
  }
  return schema.parse(body);
}

const zeroDecimal = new Set(
  "BIF CLP DJF GNF JPY KMF KRW MGA PYG RWF VND VUV XAF XOF XPF".split(" "),
);

// Stripe represents these currencies with three decimals and requires the final digit to be zero.
const threeDecimal = new Set(["BHD", "JOD", "KWD", "OMR", "TND"]);

function stripeDigits(currency: string) {
  return threeDecimal.has(currency) ? 3 : zeroDecimal.has(currency) ? 0 : 2;
}

/** The smallest amount, in ledger minor units, representable on Stripe's amount grid. */
export function stripeCheckoutIncrement(currency: string) {
  const digits = minorDigitsOf(currency);
  if (digits > 2 && !threeDecimal.has(currency)) {
    return null;
  }
  if (threeDecimal.has(currency)) {
    return 10;
  }
  if (["ISK", "UGX"].includes(currency)) {
    return 10 ** digits;
  }
  return Math.max(1, 10 ** (digits - stripeDigits(currency)));
}

/** Stripe's ISK and UGX use two digits on the wire but cannot charge fractional major units. */
export function stripeAmount(minor: number, currency: string) {
  const increment = stripeCheckoutIncrement(currency);
  if (!increment || minor % increment !== 0) {
    return null;
  }
  const raw = (minor * 10 ** stripeDigits(currency)) / 10 ** minorDigitsOf(currency);
  if (!Number.isSafeInteger(raw) || raw <= 0 || raw > 99_999_999) {
    return null;
  }
  return raw;
}

export function fromStripeAmount(minor: number, currency: string) {
  const amount = (minor * 10 ** minorDigitsOf(currency)) / 10 ** stripeDigits(currency);
  if (!Number.isSafeInteger(amount)) {
    throw new Error("Stripe's amount cannot be represented in the ledger's currency.");
  }
  return amount;
}

/** Only return links to Stripe's hosted pages. */
export function stripeHostedUrl(value: string | null, host: string) {
  if (value === null) {
    return null;
  }
  const url = URL.parse(value);
  return url?.origin === `https://${host}` && !url.username && !url.password ? url.href : null;
}

export function createStripeSession(
  config: StripeCheckoutSettings,
  checkout: { id: string; amount: number; currency: string; expiresAt: Date; returnUrl: string },
) {
  const success = new URL(checkout.returnUrl);
  success.searchParams.set("checkout", "return");
  const cancel = new URL(checkout.returnUrl);
  cancel.searchParams.set("checkout", "cancel");
  const form = new URLSearchParams({
    mode: "payment",
    "payment_method_types[0]": "card",
    "line_items[0][quantity]": "1",
    "line_items[0][price_data][currency]": checkout.currency.toLowerCase(),
    "line_items[0][price_data][unit_amount]": String(checkout.amount),
    "line_items[0][price_data][product_data][name]": "Invoice payment",
    "adaptive_pricing[enabled]": "false",
    [`metadata[${CHECKOUT_METADATA}]`]: checkout.id,
    [`payment_intent_data[metadata][${CHECKOUT_METADATA}]`]: checkout.id,
    expires_at: String(Math.floor(checkout.expiresAt.getTime() / 1000)),
    success_url: success.href,
    cancel_url: cancel.href,
  });
  return stripe(config, "checkout/sessions", Session, {
    form,
    key: `basewyse-checkout:${checkout.id}`,
  });
}

export function fetchStripeSession(config: StripeCheckoutSettings, id: string) {
  return stripe(config, `checkout/sessions/${encodeURIComponent(id)}`, Session);
}

/** Recover the session ID if Stripe created a session before the request lost its response. */
export async function findStripeSession(
  config: StripeCheckoutSettings,
  checkout: { id: string; createdAt: Date; expiresAt: Date },
) {
  const query = new URLSearchParams({
    "created[gte]": String(Math.floor(checkout.createdAt.getTime() / 1000) - 60),
    "created[lte]": String(Math.ceil(checkout.expiresAt.getTime() / 1000)),
    limit: "100",
  });
  const Page = z.object({
    data: z.array(Session.pick({ id: true, metadata: true })),
    has_more: z.boolean(),
  });
  for (;;) {
    const page = await stripe(config, `checkout/sessions?${query}`, Page);
    const match = page.data.find((each) => each.metadata[CHECKOUT_METADATA] === checkout.id);
    if (match) {
      return fetchStripeSession(config, match.id);
    }
    if (!page.has_more) {
      return null;
    }
    const lastId = page.data.at(-1)?.id;
    if (!lastId || lastId === query.get("starting_after")) {
      throw new Error("Stripe Checkout pages stopped advancing.");
    }
    query.set("starting_after", lastId);
  }
}

export function fetchStripePayment(config: StripeCheckoutSettings, id: string) {
  return stripe(
    config,
    `payment_intents/${encodeURIComponent(id)}?expand[]=latest_charge.balance_transaction`,
    PaymentIntent,
  );
}

export function fetchStripeCharge(config: StripeCheckoutSettings, id: string) {
  return stripe(config, `charges/${encodeURIComponent(id)}?expand[]=balance_transaction`, Charge);
}

export function fetchStripeRefund(config: StripeCheckoutSettings, id: string) {
  return stripe(
    config,
    `refunds/${encodeURIComponent(id)}?expand[]=balance_transaction&expand[]=failure_balance_transaction`,
    Refund,
  );
}

const Event = z.object({
  type: z.string(),
  livemode: z.boolean(),
  account: z.string().optional(),
  data: z.object({ object: z.object({ id: ProviderId }) }),
});

/** Verify Stripe's v1 signature over the untouched body, within Stripe's five-minute tolerance. */
export function verifyStripeEvent(
  config: StripeCheckoutSettings,
  body: Uint8Array,
  signatureHeader: string | null,
) {
  const signatures = signatureHeader?.split(",").map((part) => part.split("=", 2)) ?? [];
  const timestamp = signatures.find(([key]) => key === "t")?.[1];
  if (
    !timestamp ||
    !/^\d{1,12}$/.test(timestamp) ||
    Math.abs(Date.now() / 1000 - Number(timestamp)) > 300
  ) {
    return null;
  }
  const expected = createHmac("sha256", config.webhookSecret)
    .update(`${timestamp}.`)
    .update(body)
    .digest();
  if (
    !signatures.some(
      ([key, signature]) =>
        key === "v1" &&
        /^[a-f0-9]{64}$/.test(signature ?? "") &&
        timingSafeEqual(expected, Buffer.from(signature, "hex")),
    )
  ) {
    return null;
  }
  try {
    const event = Event.parse(JSON.parse(new TextDecoder().decode(body)));
    return !event.account && event.livemode === config.secretKey.includes("_live_") ? event : null;
  } catch {
    return null;
  }
}
