CREATE TABLE "invoice_checkout" (
  "id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
  "workspace_id" uuid NOT NULL REFERENCES "workspace" ("id") ON DELETE cascade,
  "invoice_id" uuid NOT NULL,
  "started_by_id" uuid NOT NULL,
  "clearing_account_id" uuid NOT NULL,
  "amount_minor" bigint NOT NULL,
  "currency" text NOT NULL,
  "status" text DEFAULT 'pending' NOT NULL,
  "expires_at" timestamp with time zone NOT NULL,
  "created_at" timestamp with time zone DEFAULT now() NOT NULL,
  "return_url" text NOT NULL,
  "session_id" text,
  "session_url" text,
  "charge_id" text,
  "payment_id" uuid,
  "receivable_base_minor" bigint,
  "refunded_minor" bigint DEFAULT 0 NOT NULL,
  "receipt_url" text,
  CONSTRAINT "invoice_checkout_workspace_id_key" UNIQUE ("workspace_id", "id"),
  CONSTRAINT "invoice_checkout_session_key" UNIQUE ("session_id"),
  CONSTRAINT "invoice_checkout_charge_key" UNIQUE ("charge_id"),
  CONSTRAINT "invoice_checkout_payment_key" UNIQUE ("workspace_id", "payment_id"),
  CONSTRAINT "invoice_checkout_invoice_fk" FOREIGN KEY ("workspace_id", "invoice_id", "currency") REFERENCES "invoice" ("workspace_id", "id", "currency"),
  CONSTRAINT "invoice_checkout_member_fk" FOREIGN KEY ("workspace_id", "started_by_id") REFERENCES "membership" ("workspace_id", "id"),
  CONSTRAINT "invoice_checkout_clearing_fk" FOREIGN KEY ("workspace_id", "clearing_account_id") REFERENCES "ledger_account" ("workspace_id", "id"),
  CONSTRAINT "invoice_checkout_payment_fk" FOREIGN KEY ("workspace_id", "payment_id") REFERENCES "payment" ("workspace_id", "id"),
  CONSTRAINT "invoice_checkout_amount_check" CHECK ("amount_minor" > 0),
  CONSTRAINT "invoice_checkout_status_check" CHECK ("status" IN ('pending', 'failed', 'paid')),
  CONSTRAINT "invoice_checkout_settlement_check" CHECK (
    ("status" = 'paid') = ("payment_id" IS NOT NULL AND "charge_id" IS NOT NULL AND "receivable_base_minor" IS NOT NULL)
    AND "refunded_minor" BETWEEN 0 AND "amount_minor"
    AND ("status" = 'paid' OR "refunded_minor" = 0)
  )
);
--> statement-breakpoint
ALTER TABLE "invoice_checkout" ENABLE ROW LEVEL SECURITY;
--> statement-breakpoint
CREATE UNIQUE INDEX "invoice_checkout_pending_idx" ON "invoice_checkout" ("workspace_id", "invoice_id") WHERE "status" = 'pending';
--> statement-breakpoint
CREATE POLICY "invoice_checkout_in_workspace" ON "invoice_checkout" TO basewyse_app
  USING ("workspace_id" = nullif(current_setting('app.workspace_id', true), '')::uuid)
  WITH CHECK ("workspace_id" = nullif(current_setting('app.workspace_id', true), '')::uuid);
--> statement-breakpoint
CREATE POLICY "invoice_checkout_visible" ON "invoice_checkout" AS RESTRICTIVE FOR SELECT TO basewyse_app
  USING (EXISTS (SELECT 1 FROM "invoice" i WHERE i."id" = "invoice_checkout"."invoice_id"));
--> statement-breakpoint
CREATE POLICY "invoice_checkout_start" ON "invoice_checkout" AS RESTRICTIVE FOR INSERT TO basewyse_app
  WITH CHECK (nullif(current_setting('app.client_company_id', true), '')::uuid IS NOT NULL
    AND "started_by_id" = nullif(current_setting('app.membership_id', true), '')::uuid
    AND "status" = 'pending' AND "session_id" IS NULL
    AND EXISTS (SELECT 1 FROM "invoice" i WHERE i."id" = "invoice_checkout"."invoice_id" AND i."status" = 'sent'));
--> statement-breakpoint
CREATE POLICY "invoice_checkout_reconcile" ON "invoice_checkout" AS RESTRICTIVE FOR UPDATE TO basewyse_app
  USING (nullif(current_setting('app.client_company_id', true), '')::uuid IS NULL);
--> statement-breakpoint
GRANT SELECT, INSERT, UPDATE ON "invoice_checkout" TO basewyse_app;
--> statement-breakpoint
CREATE TABLE "invoice_checkout_refund" (
  "id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
  "workspace_id" uuid NOT NULL REFERENCES "workspace" ("id") ON DELETE cascade,
  "checkout_id" uuid NOT NULL,
  "refund_id" text NOT NULL,
  "amount_minor" bigint NOT NULL,
  "entry_id" uuid NOT NULL,
  CONSTRAINT "invoice_checkout_refund_key" UNIQUE ("workspace_id", "refund_id"),
  CONSTRAINT "invoice_checkout_refund_checkout_fk" FOREIGN KEY ("workspace_id", "checkout_id") REFERENCES "invoice_checkout" ("workspace_id", "id"),
  CONSTRAINT "invoice_checkout_refund_entry_fk" FOREIGN KEY ("workspace_id", "entry_id") REFERENCES "journal_entry" ("workspace_id", "id"),
  CONSTRAINT "invoice_checkout_refund_amount_check" CHECK ("amount_minor" > 0)
);
--> statement-breakpoint
ALTER TABLE "invoice_checkout_refund" ENABLE ROW LEVEL SECURITY;
--> statement-breakpoint
CREATE POLICY "invoice_checkout_refund_in_workspace" ON "invoice_checkout_refund" TO basewyse_app
  USING ("workspace_id" = nullif(current_setting('app.workspace_id', true), '')::uuid)
  WITH CHECK ("workspace_id" = nullif(current_setting('app.workspace_id', true), '')::uuid);
--> statement-breakpoint
CREATE POLICY "invoice_checkout_refund_client" ON "invoice_checkout_refund" AS RESTRICTIVE TO basewyse_app
  USING (nullif(current_setting('app.client_company_id', true), '')::uuid IS NULL);
--> statement-breakpoint
GRANT SELECT, INSERT ON "invoice_checkout_refund" TO basewyse_app;
