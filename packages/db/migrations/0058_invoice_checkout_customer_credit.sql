ALTER TABLE "invoice_checkout" ADD COLUMN "customer_credit_minor" bigint DEFAULT 0 NOT NULL;
--> statement-breakpoint
ALTER TABLE "invoice_checkout" ADD COLUMN "customer_credit_base_minor" bigint DEFAULT 0 NOT NULL;
--> statement-breakpoint
ALTER TABLE "invoice_checkout" ADD CONSTRAINT "invoice_checkout_credit_check"
  CHECK ("customer_credit_minor" BETWEEN 0 AND "amount_minor" - "refunded_minor"
    AND "customer_credit_base_minor" >= 0
    AND ("customer_credit_minor" > 0 OR "customer_credit_base_minor" = 0));
