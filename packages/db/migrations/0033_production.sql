CREATE TYPE "public"."production_format" AS ENUM('reel', 'edit', 'promo', 'product', 'episode', 'clip', 'other');--> statement-breakpoint
CREATE TYPE "public"."production_stage" AS ENUM('brief', 'script', 'storyboard', 'assets', 'preview', 'approval', 'final_render', 'delivered');--> statement-breakpoint
CREATE TABLE "deliverable" (
	"id" uuid PRIMARY KEY DEFAULT pg_catalog.gen_random_uuid() NOT NULL,
	"workspace_id" uuid NOT NULL,
	"project_id" uuid NOT NULL,
	"name" text NOT NULL,
	"aspect_ratio" text NOT NULL,
	"width" integer NOT NULL,
	"height" integer NOT NULL,
	"file_name_pattern" text DEFAULT '{project}-{variant}.mp4' NOT NULL,
	"position" integer DEFAULT 0 NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "deliverable_workspace_id_key" UNIQUE("workspace_id","id"),
	CONSTRAINT "deliverable_aspect_check" CHECK ("deliverable"."aspect_ratio" ~ '^[1-9][0-9]{0,2}:[1-9][0-9]{0,2}$'),
	CONSTRAINT "deliverable_size_check" CHECK ("deliverable"."width" between 16 and 16384 and "deliverable"."height" between 16 and 16384)
);
--> statement-breakpoint
ALTER TABLE "deliverable" ENABLE ROW LEVEL SECURITY;--> statement-breakpoint
CREATE TABLE "production" (
	"project_id" uuid PRIMARY KEY NOT NULL,
	"workspace_id" uuid NOT NULL,
	"format" "production_format" DEFAULT 'reel' NOT NULL,
	"stage" "production_stage" DEFAULT 'brief' NOT NULL,
	"brief" text DEFAULT '' NOT NULL,
	"end_client" text DEFAULT '' NOT NULL,
	"due_on" date,
	"created_by_id" uuid NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "production_workspace_project_key" UNIQUE("workspace_id","project_id")
);
--> statement-breakpoint
ALTER TABLE "production" ENABLE ROW LEVEL SECURITY;--> statement-breakpoint
ALTER TABLE "project" ADD COLUMN "nda" boolean DEFAULT false NOT NULL;--> statement-breakpoint
ALTER TABLE "deliverable" ADD CONSTRAINT "deliverable_workspace_id_workspace_id_fk" FOREIGN KEY ("workspace_id") REFERENCES "public"."workspace"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "deliverable" ADD CONSTRAINT "deliverable_production_fk" FOREIGN KEY ("workspace_id","project_id") REFERENCES "public"."production"("workspace_id","project_id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "production" ADD CONSTRAINT "production_workspace_id_workspace_id_fk" FOREIGN KEY ("workspace_id") REFERENCES "public"."workspace"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "production" ADD CONSTRAINT "production_project_fk" FOREIGN KEY ("workspace_id","project_id") REFERENCES "public"."project"("workspace_id","id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "production" ADD CONSTRAINT "production_created_by_fk" FOREIGN KEY ("workspace_id","created_by_id") REFERENCES "public"."membership"("workspace_id","id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
CREATE INDEX "deliverable_project_idx" ON "deliverable" USING btree ("workspace_id","project_id");--> statement-breakpoint
CREATE POLICY "deliverable_in_workspace" ON "deliverable" AS PERMISSIVE FOR ALL TO "basewyse_app" USING ("deliverable"."workspace_id" = nullif(current_setting('app.workspace_id', true), '')::uuid) WITH CHECK ("deliverable"."workspace_id" = nullif(current_setting('app.workspace_id', true), '')::uuid);--> statement-breakpoint
CREATE POLICY "deliverable_client" ON "deliverable" AS RESTRICTIVE FOR ALL TO "basewyse_app" USING ((nullif(current_setting('app.client_company_id', true), '')::uuid is null or (exists (select 1 from "project" p where p."id" = "deliverable"."project_id")))) WITH CHECK ((nullif(current_setting('app.client_company_id', true), '')::uuid is null or (exists (select 1 from "project" p where p."id" = "deliverable"."project_id"))));--> statement-breakpoint
CREATE POLICY "deliverable_staff" ON "deliverable" AS RESTRICTIVE FOR ALL TO "basewyse_app" USING ((nullif(current_setting('app.client_company_id', true), '')::uuid is not null or (exists (select 1 from "project" p where p."id" = "deliverable"."project_id")))) WITH CHECK ((nullif(current_setting('app.client_company_id', true), '')::uuid is not null or (exists (select 1 from "project" p where p."id" = "deliverable"."project_id"))));--> statement-breakpoint
CREATE POLICY "production_in_workspace" ON "production" AS PERMISSIVE FOR ALL TO "basewyse_app" USING ("production"."workspace_id" = nullif(current_setting('app.workspace_id', true), '')::uuid) WITH CHECK ("production"."workspace_id" = nullif(current_setting('app.workspace_id', true), '')::uuid);--> statement-breakpoint
CREATE POLICY "production_client" ON "production" AS RESTRICTIVE FOR ALL TO "basewyse_app" USING ((nullif(current_setting('app.client_company_id', true), '')::uuid is null or (exists (select 1 from "project" p where p."id" = "production"."project_id")))) WITH CHECK ((nullif(current_setting('app.client_company_id', true), '')::uuid is null or (exists (select 1 from "project" p where p."id" = "production"."project_id"))));--> statement-breakpoint
CREATE POLICY "production_staff" ON "production" AS RESTRICTIVE FOR ALL TO "basewyse_app" USING ((nullif(current_setting('app.client_company_id', true), '')::uuid is not null or (exists (select 1 from "project" p where p."id" = "production"."project_id")))) WITH CHECK ((nullif(current_setting('app.client_company_id', true), '')::uuid is not null or (exists (select 1 from "project" p where p."id" = "production"."project_id"))));--> statement-breakpoint
GRANT SELECT, INSERT, UPDATE, DELETE ON "production", "deliverable" TO basewyse_app;
