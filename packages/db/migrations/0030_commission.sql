CREATE TABLE "pay_rule" (
	"id" uuid PRIMARY KEY DEFAULT pg_catalog.gen_random_uuid() NOT NULL,
	"workspace_id" uuid NOT NULL,
	"member_id" uuid NOT NULL,
	"starts_on" date NOT NULL,
	"ends_on" date,
	"tiers" jsonb NOT NULL,
	"attribution_days" integer,
	"referrer_basis_points" integer DEFAULT 0 NOT NULL,
	"note" text DEFAULT '' NOT NULL,
	"created_by_id" uuid NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "pay_rule_workspace_id_key" UNIQUE("workspace_id","id"),
	CONSTRAINT "pay_rule_dates_check" CHECK ("pay_rule"."ends_on" is null or "pay_rule"."ends_on" >= "pay_rule"."starts_on"),
	CONSTRAINT "pay_rule_attribution_check" CHECK ("pay_rule"."attribution_days" is null or "pay_rule"."attribution_days" between 1 and 3650),
	CONSTRAINT "pay_rule_referrer_check" CHECK ("pay_rule"."referrer_basis_points" between 0 and 10000)
);
--> statement-breakpoint
ALTER TABLE "pay_rule" ENABLE ROW LEVEL SECURITY;--> statement-breakpoint
ALTER TABLE "deal" ADD COLUMN "referrer_id" uuid;--> statement-breakpoint
ALTER TABLE "invoice" ADD COLUMN "deal_id" uuid;--> statement-breakpoint
ALTER TABLE "pay_rule" ADD CONSTRAINT "pay_rule_workspace_id_workspace_id_fk" FOREIGN KEY ("workspace_id") REFERENCES "public"."workspace"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "pay_rule" ADD CONSTRAINT "pay_rule_member_fk" FOREIGN KEY ("workspace_id","member_id") REFERENCES "public"."membership"("workspace_id","id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "pay_rule" ADD CONSTRAINT "pay_rule_created_by_fk" FOREIGN KEY ("workspace_id","created_by_id") REFERENCES "public"."membership"("workspace_id","id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
CREATE INDEX "pay_rule_member_idx" ON "pay_rule" USING btree ("workspace_id","member_id","starts_on");--> statement-breakpoint
ALTER TABLE "deal" ADD CONSTRAINT "deal_referrer_fk" FOREIGN KEY ("workspace_id","referrer_id") REFERENCES "public"."membership"("workspace_id","id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "invoice" ADD CONSTRAINT "invoice_deal_fk" FOREIGN KEY ("workspace_id","deal_id") REFERENCES "public"."deal"("workspace_id","id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
CREATE POLICY "pay_rule_in_workspace" ON "pay_rule" AS PERMISSIVE FOR ALL TO "basewyse_app" USING ("pay_rule"."workspace_id" = nullif(current_setting('app.workspace_id', true), '')::uuid) WITH CHECK ("pay_rule"."workspace_id" = nullif(current_setting('app.workspace_id', true), '')::uuid);--> statement-breakpoint
CREATE POLICY "pay_rule_client" ON "pay_rule" AS RESTRICTIVE FOR ALL TO "basewyse_app" USING ((nullif(current_setting('app.client_company_id', true), '')::uuid is null or (false))) WITH CHECK ((nullif(current_setting('app.client_company_id', true), '')::uuid is null or (false)));--> statement-breakpoint
CREATE POLICY "pay_rule_staff" ON "pay_rule" AS RESTRICTIVE FOR ALL TO "basewyse_app" USING ((nullif(current_setting('app.client_company_id', true), '')::uuid is not null or (coalesce(current_setting('app.scope.commission', true), '') = 'all' or (coalesce(current_setting('app.scope.commission', true), '') = 'own' and "pay_rule"."member_id" = nullif(current_setting('app.membership_id', true), '')::uuid)))) WITH CHECK ((nullif(current_setting('app.client_company_id', true), '')::uuid is not null or (coalesce(current_setting('app.scope.commission', true), '') = 'all' or (coalesce(current_setting('app.scope.commission', true), '') = 'own' and "pay_rule"."member_id" = nullif(current_setting('app.membership_id', true), '')::uuid))));
--> statement-breakpoint
-- Written by hand.
GRANT SELECT, INSERT, UPDATE ON "pay_rule" TO basewyse_app;
