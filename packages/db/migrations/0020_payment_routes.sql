CREATE TYPE "public"."payment_leg_kind" AS ENUM('platform_fee', 'withdrawal_fee', 'conversion', 'transfer_fee', 'withholding', 'other_fee');--> statement-breakpoint
CREATE TABLE "payment_leg" (
	"id" uuid PRIMARY KEY DEFAULT pg_catalog.gen_random_uuid() NOT NULL,
	"workspace_id" uuid NOT NULL,
	"payment_id" uuid NOT NULL,
	"position" integer NOT NULL,
	"kind" "payment_leg_kind" NOT NULL,
	"currency" text NOT NULL,
	"amount_minor" bigint NOT NULL,
	"to_currency" text,
	"to_minor" bigint,
	"rate" text,
	"account_id" uuid,
	"base_minor" bigint NOT NULL,
	"note" text DEFAULT '' NOT NULL,
	CONSTRAINT "payment_leg_position_key" UNIQUE("payment_id","position"),
	CONSTRAINT "payment_leg_currency_check" CHECK ("payment_leg"."currency" ~ '^[A-Z]{3}$'),
	CONSTRAINT "payment_leg_amount_check" CHECK ("payment_leg"."amount_minor" > 0),
	CONSTRAINT "payment_leg_conversion_check" CHECK (("payment_leg"."kind" = 'conversion') = ("payment_leg"."to_currency" is not null and "payment_leg"."to_minor" is not null and "payment_leg"."to_minor" > 0)),
	CONSTRAINT "payment_leg_account_check" CHECK (("payment_leg"."kind" = 'conversion') = ("payment_leg"."account_id" is null))
);
--> statement-breakpoint
ALTER TABLE "payment_leg" ENABLE ROW LEVEL SECURITY;--> statement-breakpoint
ALTER TABLE "payment" ADD COLUMN "route" text DEFAULT '' NOT NULL;--> statement-breakpoint
ALTER TABLE "payment" ADD COLUMN "account_id" uuid;--> statement-breakpoint
ALTER TABLE "payment" ADD COLUMN "net_currency" text;--> statement-breakpoint
ALTER TABLE "payment" ADD COLUMN "net_minor" bigint;--> statement-breakpoint
ALTER TABLE "payment" ADD COLUMN "gross_base_minor" bigint;--> statement-breakpoint
ALTER TABLE "payment" ADD COLUMN "net_base_minor" bigint;--> statement-breakpoint
ALTER TABLE "payment" ADD COLUMN "fx_base_minor" bigint;--> statement-breakpoint
ALTER TABLE "payment_leg" ADD CONSTRAINT "payment_leg_workspace_id_workspace_id_fk" FOREIGN KEY ("workspace_id") REFERENCES "public"."workspace"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "payment_leg" ADD CONSTRAINT "payment_leg_payment_fk" FOREIGN KEY ("workspace_id","payment_id") REFERENCES "public"."payment"("workspace_id","id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "payment_leg" ADD CONSTRAINT "payment_leg_account_fk" FOREIGN KEY ("workspace_id","account_id") REFERENCES "public"."ledger_account"("workspace_id","id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "payment" ADD CONSTRAINT "payment_account_fk" FOREIGN KEY ("workspace_id","account_id") REFERENCES "public"."ledger_account"("workspace_id","id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
CREATE POLICY "payment_leg_in_workspace" ON "payment_leg" AS PERMISSIVE FOR ALL TO "basewyse_app" USING ("payment_leg"."workspace_id" = nullif(current_setting('app.workspace_id', true), '')::uuid) WITH CHECK ("payment_leg"."workspace_id" = nullif(current_setting('app.workspace_id', true), '')::uuid);--> statement-breakpoint
CREATE POLICY "payment_leg_client" ON "payment_leg" AS RESTRICTIVE FOR ALL TO "basewyse_app" USING ((nullif(current_setting('app.client_company_id', true), '')::uuid is null or (false))) WITH CHECK ((nullif(current_setting('app.client_company_id', true), '')::uuid is null or (false)));--> statement-breakpoint
CREATE POLICY "payment_leg_staff" ON "payment_leg" AS RESTRICTIVE FOR ALL TO "basewyse_app" USING ((nullif(current_setting('app.client_company_id', true), '')::uuid is not null or (exists (select 1 from "payment" p where p."id" = "payment_leg"."payment_id")))) WITH CHECK ((nullif(current_setting('app.client_company_id', true), '')::uuid is not null or (exists (select 1 from "payment" p where p."id" = "payment_leg"."payment_id"))));
-- Written by hand. Legs are part of their payment, which is never changed: append-only too.
GRANT SELECT, INSERT ON "payment_leg" TO basewyse_app;--> statement-breakpoint
CREATE TRIGGER payment_leg_append_only BEFORE UPDATE OR DELETE ON "payment_leg"
  FOR EACH ROW EXECUTE FUNCTION ledger_is_append_only();
