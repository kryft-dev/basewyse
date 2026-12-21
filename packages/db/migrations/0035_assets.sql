CREATE TYPE "public"."asset_kind" AS ENUM('video', 'audio', 'music', 'sfx', 'image', 'font', 'document', 'other');--> statement-breakpoint
CREATE TABLE "asset" (
	"id" uuid PRIMARY KEY DEFAULT pg_catalog.gen_random_uuid() NOT NULL,
	"workspace_id" uuid NOT NULL,
	"project_id" uuid,
	"kind" "asset_kind" DEFAULT 'other' NOT NULL,
	"name" text NOT NULL,
	"file_key" text NOT NULL,
	"file_name" text NOT NULL,
	"content_type" text NOT NULL,
	"size_bytes" bigint NOT NULL,
	"sha256" text NOT NULL,
	"shared_with_client" boolean DEFAULT false NOT NULL,
	"source" text DEFAULT '' NOT NULL,
	"licence" text DEFAULT '' NOT NULL,
	"licence_url" text DEFAULT '' NOT NULL,
	"expires_on" date,
	"attribution" text DEFAULT '' NOT NULL,
	"created_by_id" uuid NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"archived_at" timestamp with time zone,
	CONSTRAINT "asset_workspace_id_key" UNIQUE("workspace_id","id"),
	CONSTRAINT "asset_library_not_shared" CHECK ("asset"."project_id" is not null or not "asset"."shared_with_client")
);
--> statement-breakpoint
ALTER TABLE "asset" ENABLE ROW LEVEL SECURITY;--> statement-breakpoint
ALTER TABLE "asset" ADD CONSTRAINT "asset_workspace_id_workspace_id_fk" FOREIGN KEY ("workspace_id") REFERENCES "public"."workspace"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "asset" ADD CONSTRAINT "asset_project_fk" FOREIGN KEY ("workspace_id","project_id") REFERENCES "public"."project"("workspace_id","id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "asset" ADD CONSTRAINT "asset_created_by_fk" FOREIGN KEY ("workspace_id","created_by_id") REFERENCES "public"."membership"("workspace_id","id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
CREATE INDEX "asset_project_idx" ON "asset" USING btree ("workspace_id","project_id");--> statement-breakpoint
CREATE POLICY "asset_in_workspace" ON "asset" AS PERMISSIVE FOR ALL TO "basewyse_app" USING ("asset"."workspace_id" = nullif(current_setting('app.workspace_id', true), '')::uuid) WITH CHECK ("asset"."workspace_id" = nullif(current_setting('app.workspace_id', true), '')::uuid);--> statement-breakpoint
CREATE POLICY "asset_client" ON "asset" AS RESTRICTIVE FOR ALL TO "basewyse_app" USING ((nullif(current_setting('app.client_company_id', true), '')::uuid is null or ("asset"."project_id" is not null and "asset"."shared_with_client" and exists (select 1 from "project" p where p."id" = "asset"."project_id")))) WITH CHECK ((nullif(current_setting('app.client_company_id', true), '')::uuid is null or ("asset"."project_id" is not null and "asset"."shared_with_client" and exists (select 1 from "project" p where p."id" = "asset"."project_id"))));--> statement-breakpoint
CREATE POLICY "asset_staff" ON "asset" AS RESTRICTIVE FOR ALL TO "basewyse_app" USING ((nullif(current_setting('app.client_company_id', true), '')::uuid is not null or ("asset"."project_id" is null or exists (select 1 from "project" p where p."id" = "asset"."project_id" and (not p."nda" or staff_on_project(p."id")))))) WITH CHECK ((nullif(current_setting('app.client_company_id', true), '')::uuid is not null or ("asset"."project_id" is null or exists (select 1 from "project" p where p."id" = "asset"."project_id" and (not p."nda" or staff_on_project(p."id"))))));--> statement-breakpoint
GRANT SELECT, INSERT, UPDATE ON "asset" TO basewyse_app;
