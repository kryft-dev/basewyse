CREATE TABLE "lead" (
	"id" uuid PRIMARY KEY DEFAULT pg_catalog.gen_random_uuid() NOT NULL,
	"workspace_id" uuid NOT NULL,
	"name" text NOT NULL,
	"contact_name" text DEFAULT '' NOT NULL,
	"website" text DEFAULT '' NOT NULL,
	"country" text,
	"contact" text DEFAULT '' NOT NULL,
	"description" text DEFAULT '' NOT NULL,
	"source_id" uuid,
	"owner_id" uuid,
	"status" text DEFAULT 'open' NOT NULL,
	"checks" jsonb DEFAULT '{}'::jsonb NOT NULL,
	"disqualified_reason" text,
	"company_id" uuid,
	"deal_id" uuid,
	"converted_at" timestamp with time zone,
	"created_by_id" uuid NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "lead_workspace_id_key" UNIQUE("workspace_id","id"),
	CONSTRAINT "lead_status_check" CHECK ("lead"."status" in ('open', 'disqualified', 'converted')),
	CONSTRAINT "lead_name_check" CHECK (length("lead"."name") between 1 and 200),
	CONSTRAINT "lead_country_check" CHECK ("lead"."country" is null or "lead"."country" ~ '^[A-Z]{2}$'),
	CONSTRAINT "lead_converted_check" CHECK (("lead"."status" = 'converted') = ("lead"."deal_id" is not null))
);
--> statement-breakpoint
ALTER TABLE "lead" ENABLE ROW LEVEL SECURITY;--> statement-breakpoint
CREATE TABLE "outreach_touch" (
	"id" uuid PRIMARY KEY DEFAULT pg_catalog.gen_random_uuid() NOT NULL,
	"workspace_id" uuid NOT NULL,
	"lead_id" uuid,
	"deal_id" uuid,
	"member_id" uuid NOT NULL,
	"channel" text NOT NULL,
	"direction" text NOT NULL,
	"happened_at" timestamp with time zone NOT NULL,
	"proof_url" text DEFAULT '' NOT NULL,
	"proof_key" text,
	"proof_name" text,
	"proof_type" text,
	"proof_sha256" text,
	"note" text DEFAULT '' NOT NULL,
	"corrects_id" uuid,
	"by_agent" text,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "outreach_touch_workspace_id_key" UNIQUE("workspace_id","id"),
	CONSTRAINT "outreach_touch_subject_check" CHECK ("outreach_touch"."lead_id" is not null or "outreach_touch"."deal_id" is not null),
	CONSTRAINT "outreach_touch_channel_check" CHECK ("outreach_touch"."channel" in ('email', 'linkedin', 'platform', 'social', 'call', 'meeting', 'other')),
	CONSTRAINT "outreach_touch_direction_check" CHECK ("outreach_touch"."direction" in ('out', 'in')),
	CONSTRAINT "outreach_touch_agent_check" CHECK ("outreach_touch"."by_agent" is null or "outreach_touch"."direction" = 'in')
);
--> statement-breakpoint
ALTER TABLE "outreach_touch" ENABLE ROW LEVEL SECURITY;--> statement-breakpoint
CREATE TABLE "sales_settings" (
	"workspace_id" uuid PRIMARY KEY NOT NULL,
	"qualification_checks" jsonb DEFAULT '[]'::jsonb NOT NULL,
	"brief_daily_cap" integer DEFAULT 10 NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "sales_settings_cap_check" CHECK ("sales_settings"."brief_daily_cap" between 0 and 500)
);
--> statement-breakpoint
ALTER TABLE "sales_settings" ENABLE ROW LEVEL SECURITY;--> statement-breakpoint
ALTER TABLE "lead" ADD CONSTRAINT "lead_workspace_id_workspace_id_fk" FOREIGN KEY ("workspace_id") REFERENCES "public"."workspace"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "lead" ADD CONSTRAINT "lead_source_fk" FOREIGN KEY ("workspace_id","source_id") REFERENCES "public"."sales_source"("workspace_id","id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "lead" ADD CONSTRAINT "lead_owner_fk" FOREIGN KEY ("workspace_id","owner_id") REFERENCES "public"."membership"("workspace_id","id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "lead" ADD CONSTRAINT "lead_company_fk" FOREIGN KEY ("workspace_id","company_id") REFERENCES "public"."company"("workspace_id","id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "lead" ADD CONSTRAINT "lead_deal_fk" FOREIGN KEY ("workspace_id","deal_id") REFERENCES "public"."deal"("workspace_id","id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "lead" ADD CONSTRAINT "lead_created_by_fk" FOREIGN KEY ("workspace_id","created_by_id") REFERENCES "public"."membership"("workspace_id","id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "outreach_touch" ADD CONSTRAINT "outreach_touch_workspace_id_workspace_id_fk" FOREIGN KEY ("workspace_id") REFERENCES "public"."workspace"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "outreach_touch" ADD CONSTRAINT "outreach_touch_lead_fk" FOREIGN KEY ("workspace_id","lead_id") REFERENCES "public"."lead"("workspace_id","id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "outreach_touch" ADD CONSTRAINT "outreach_touch_deal_fk" FOREIGN KEY ("workspace_id","deal_id") REFERENCES "public"."deal"("workspace_id","id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "outreach_touch" ADD CONSTRAINT "outreach_touch_member_fk" FOREIGN KEY ("workspace_id","member_id") REFERENCES "public"."membership"("workspace_id","id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "outreach_touch" ADD CONSTRAINT "outreach_touch_corrects_fk" FOREIGN KEY ("workspace_id","corrects_id") REFERENCES "public"."outreach_touch"("workspace_id","id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "sales_settings" ADD CONSTRAINT "sales_settings_workspace_id_workspace_id_fk" FOREIGN KEY ("workspace_id") REFERENCES "public"."workspace"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
CREATE UNIQUE INDEX "lead_deal_idx" ON "lead" USING btree ("deal_id");--> statement-breakpoint
CREATE INDEX "lead_workspace_owner_idx" ON "lead" USING btree ("workspace_id","owner_id","status");--> statement-breakpoint
CREATE INDEX "outreach_touch_lead_idx" ON "outreach_touch" USING btree ("workspace_id","lead_id","happened_at");--> statement-breakpoint
CREATE INDEX "outreach_touch_deal_idx" ON "outreach_touch" USING btree ("workspace_id","deal_id","happened_at");--> statement-breakpoint
CREATE INDEX "outreach_touch_member_idx" ON "outreach_touch" USING btree ("workspace_id","member_id","happened_at");--> statement-breakpoint
CREATE POLICY "lead_in_workspace" ON "lead" AS PERMISSIVE FOR ALL TO "basewyse_app" USING ("lead"."workspace_id" = nullif(current_setting('app.workspace_id', true), '')::uuid) WITH CHECK ("lead"."workspace_id" = nullif(current_setting('app.workspace_id', true), '')::uuid);--> statement-breakpoint
CREATE POLICY "lead_client" ON "lead" AS RESTRICTIVE FOR ALL TO "basewyse_app" USING ((nullif(current_setting('app.client_company_id', true), '')::uuid is null or (false))) WITH CHECK ((nullif(current_setting('app.client_company_id', true), '')::uuid is null or (false)));--> statement-breakpoint
CREATE POLICY "lead_staff" ON "lead" AS RESTRICTIVE FOR ALL TO "basewyse_app" USING ((nullif(current_setting('app.client_company_id', true), '')::uuid is not null or (coalesce(current_setting('app.scope.leads', true), '') = 'all' or (coalesce(current_setting('app.scope.leads', true), '') = 'own' and "lead"."owner_id" = nullif(current_setting('app.membership_id', true), '')::uuid)))) WITH CHECK ((nullif(current_setting('app.client_company_id', true), '')::uuid is not null or (coalesce(current_setting('app.scope.leads', true), '') = 'all' or (coalesce(current_setting('app.scope.leads', true), '') = 'own' and "lead"."owner_id" = nullif(current_setting('app.membership_id', true), '')::uuid))));--> statement-breakpoint
CREATE POLICY "outreach_touch_in_workspace" ON "outreach_touch" AS PERMISSIVE FOR ALL TO "basewyse_app" USING ("outreach_touch"."workspace_id" = nullif(current_setting('app.workspace_id', true), '')::uuid) WITH CHECK ("outreach_touch"."workspace_id" = nullif(current_setting('app.workspace_id', true), '')::uuid);--> statement-breakpoint
CREATE POLICY "outreach_touch_client" ON "outreach_touch" AS RESTRICTIVE FOR ALL TO "basewyse_app" USING ((nullif(current_setting('app.client_company_id', true), '')::uuid is null or (false))) WITH CHECK ((nullif(current_setting('app.client_company_id', true), '')::uuid is null or (false)));--> statement-breakpoint
CREATE POLICY "outreach_touch_staff" ON "outreach_touch" AS RESTRICTIVE FOR ALL TO "basewyse_app" USING ((nullif(current_setting('app.client_company_id', true), '')::uuid is not null or (coalesce(current_setting('app.scope.outreach', true), '') = 'all' or (coalesce(current_setting('app.scope.outreach', true), '') = 'own' and ("outreach_touch"."member_id" = nullif(current_setting('app.membership_id', true), '')::uuid or exists (select 1 from "lead" l where l."id" = "outreach_touch"."lead_id" and l."owner_id" = nullif(current_setting('app.membership_id', true), '')::uuid) or exists (select 1 from "deal" d where d."id" = "outreach_touch"."deal_id" and d."owner_id" = nullif(current_setting('app.membership_id', true), '')::uuid)))))) WITH CHECK ((nullif(current_setting('app.client_company_id', true), '')::uuid is not null or ("outreach_touch"."member_id" = nullif(current_setting('app.membership_id', true), '')::uuid)));--> statement-breakpoint
CREATE POLICY "sales_settings_in_workspace" ON "sales_settings" AS PERMISSIVE FOR ALL TO "basewyse_app" USING ("sales_settings"."workspace_id" = nullif(current_setting('app.workspace_id', true), '')::uuid) WITH CHECK ("sales_settings"."workspace_id" = nullif(current_setting('app.workspace_id', true), '')::uuid);--> statement-breakpoint
CREATE POLICY "sales_settings_client" ON "sales_settings" AS RESTRICTIVE FOR ALL TO "basewyse_app" USING ((nullif(current_setting('app.client_company_id', true), '')::uuid is null or (false))) WITH CHECK ((nullif(current_setting('app.client_company_id', true), '')::uuid is null or (false)));--> statement-breakpoint
-- Written by hand from here. The outreach log is append-only, as the ledger is, because commission
-- is attributed from it: a mistake is put right by a new touch that corrects the old one. Only
-- deleting a whole workspace, which cascades one trigger level down, takes it away.
CREATE FUNCTION outreach_is_append_only() RETURNS trigger LANGUAGE plpgsql AS $$
BEGIN
  IF TG_OP = 'DELETE' AND pg_trigger_depth() > 1 THEN
    RETURN OLD;
  END IF;
  RAISE EXCEPTION 'outreach touches are never changed or deleted; log a correcting touch instead'
    USING ERRCODE = 'insufficient_privilege';
END $$;--> statement-breakpoint
CREATE TRIGGER outreach_touch_append_only BEFORE UPDATE OR DELETE ON "outreach_touch"
  FOR EACH ROW EXECUTE FUNCTION outreach_is_append_only();--> statement-breakpoint
CREATE TRIGGER outreach_touch_no_truncate BEFORE TRUNCATE ON "outreach_touch"
  FOR EACH STATEMENT EXECUTE FUNCTION outreach_is_append_only();--> statement-breakpoint
GRANT SELECT, INSERT ON "outreach_touch" TO basewyse_app;--> statement-breakpoint
GRANT SELECT, INSERT, UPDATE ON "lead", "sales_settings" TO basewyse_app;
