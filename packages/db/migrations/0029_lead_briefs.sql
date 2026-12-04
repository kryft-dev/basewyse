CREATE TABLE "lead_brief" (
	"id" uuid PRIMARY KEY DEFAULT pg_catalog.gen_random_uuid() NOT NULL,
	"workspace_id" uuid NOT NULL,
	"lead_id" uuid NOT NULL,
	"for_member_id" uuid NOT NULL,
	"summary" text NOT NULL,
	"body" text NOT NULL,
	"written_by_id" uuid NOT NULL,
	"by_agent" text,
	"done_at" timestamp with time zone,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "lead_brief_workspace_id_key" UNIQUE("workspace_id","id"),
	CONSTRAINT "lead_brief_summary_check" CHECK (length("lead_brief"."summary") between 1 and 300),
	CONSTRAINT "lead_brief_body_check" CHECK (length("lead_brief"."body") between 1 and 50000)
);
--> statement-breakpoint
ALTER TABLE "lead_brief" ENABLE ROW LEVEL SECURITY;--> statement-breakpoint
ALTER TABLE "lead_brief" ADD CONSTRAINT "lead_brief_workspace_id_workspace_id_fk" FOREIGN KEY ("workspace_id") REFERENCES "public"."workspace"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "lead_brief" ADD CONSTRAINT "lead_brief_lead_fk" FOREIGN KEY ("workspace_id","lead_id") REFERENCES "public"."lead"("workspace_id","id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "lead_brief" ADD CONSTRAINT "lead_brief_for_member_fk" FOREIGN KEY ("workspace_id","for_member_id") REFERENCES "public"."membership"("workspace_id","id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "lead_brief" ADD CONSTRAINT "lead_brief_written_by_fk" FOREIGN KEY ("workspace_id","written_by_id") REFERENCES "public"."membership"("workspace_id","id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
CREATE INDEX "lead_brief_member_idx" ON "lead_brief" USING btree ("workspace_id","for_member_id","done_at");--> statement-breakpoint
CREATE INDEX "lead_brief_created_idx" ON "lead_brief" USING btree ("workspace_id","created_at");--> statement-breakpoint
CREATE POLICY "lead_brief_in_workspace" ON "lead_brief" AS PERMISSIVE FOR ALL TO "basewyse_app" USING ("lead_brief"."workspace_id" = nullif(current_setting('app.workspace_id', true), '')::uuid) WITH CHECK ("lead_brief"."workspace_id" = nullif(current_setting('app.workspace_id', true), '')::uuid);--> statement-breakpoint
CREATE POLICY "lead_brief_client" ON "lead_brief" AS RESTRICTIVE FOR ALL TO "basewyse_app" USING ((nullif(current_setting('app.client_company_id', true), '')::uuid is null or (false))) WITH CHECK ((nullif(current_setting('app.client_company_id', true), '')::uuid is null or (false)));--> statement-breakpoint
CREATE POLICY "lead_brief_staff" ON "lead_brief" AS RESTRICTIVE FOR ALL TO "basewyse_app" USING ((nullif(current_setting('app.client_company_id', true), '')::uuid is not null or (exists (select 1 from "lead" l where l."id" = "lead_brief"."lead_id")))) WITH CHECK ((nullif(current_setting('app.client_company_id', true), '')::uuid is not null or (exists (select 1 from "lead" l where l."id" = "lead_brief"."lead_id"))));--> statement-breakpoint
-- Written by hand.
GRANT SELECT, INSERT, UPDATE ON "lead_brief" TO basewyse_app;
