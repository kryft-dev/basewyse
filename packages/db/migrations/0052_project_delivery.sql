CREATE TYPE "public"."project_milestone_kind" AS ENUM('completion', 'billing');--> statement-breakpoint
CREATE TABLE "project_file" (
	"id" uuid PRIMARY KEY DEFAULT pg_catalog.gen_random_uuid() NOT NULL,
	"workspace_id" uuid NOT NULL,
	"project_id" uuid NOT NULL,
	"milestone_id" uuid,
	"file_key" text NOT NULL,
	"file_name" text NOT NULL,
	"content_type" text NOT NULL,
	"size_bytes" integer NOT NULL,
	"shared" boolean DEFAULT false NOT NULL,
	"created_by_id" uuid NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL
);
--> statement-breakpoint
ALTER TABLE "project_file" ENABLE ROW LEVEL SECURITY;--> statement-breakpoint
CREATE TABLE "project_milestone" (
	"id" uuid PRIMARY KEY DEFAULT pg_catalog.gen_random_uuid() NOT NULL,
	"workspace_id" uuid NOT NULL,
	"project_id" uuid NOT NULL,
	"kind" "project_milestone_kind" NOT NULL,
	"title" text NOT NULL,
	"description" text DEFAULT '' NOT NULL,
	"due_on" date,
	"completed_at" timestamp with time zone,
	"published" boolean DEFAULT false NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "project_milestone_workspace_project_id_key" UNIQUE("workspace_id","project_id","id")
);
--> statement-breakpoint
ALTER TABLE "project_milestone" ENABLE ROW LEVEL SECURITY;--> statement-breakpoint
ALTER TABLE "project_file" ADD CONSTRAINT "project_file_workspace_id_workspace_id_fk" FOREIGN KEY ("workspace_id") REFERENCES "public"."workspace"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "project_file" ADD CONSTRAINT "project_file_project_fk" FOREIGN KEY ("workspace_id","project_id") REFERENCES "public"."project"("workspace_id","id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "project_file" ADD CONSTRAINT "project_file_milestone_fk" FOREIGN KEY ("workspace_id","project_id","milestone_id") REFERENCES "public"."project_milestone"("workspace_id","project_id","id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "project_file" ADD CONSTRAINT "project_file_created_by_fk" FOREIGN KEY ("workspace_id","created_by_id") REFERENCES "public"."membership"("workspace_id","id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "project_milestone" ADD CONSTRAINT "project_milestone_workspace_id_workspace_id_fk" FOREIGN KEY ("workspace_id") REFERENCES "public"."workspace"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "project_milestone" ADD CONSTRAINT "project_milestone_project_fk" FOREIGN KEY ("workspace_id","project_id") REFERENCES "public"."project"("workspace_id","id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
CREATE INDEX "project_file_project_idx" ON "project_file" USING btree ("workspace_id","project_id","created_at");--> statement-breakpoint
CREATE POLICY "project_file_in_workspace" ON "project_file" AS PERMISSIVE FOR ALL TO "basewyse_app" USING ("project_file"."workspace_id" = nullif(current_setting('app.workspace_id', true), '')::uuid) WITH CHECK ("project_file"."workspace_id" = nullif(current_setting('app.workspace_id', true), '')::uuid);--> statement-breakpoint
CREATE POLICY "project_file_client" ON "project_file" AS RESTRICTIVE FOR ALL TO "basewyse_app" USING ((nullif(current_setting('app.client_company_id', true), '')::uuid is null or ("project_file"."shared" and exists (select 1 from "project" p where p."id" = "project_file"."project_id" and (not p."nda"))
        and member_holds(nullif(current_setting('app.membership_id', true), '')::uuid, array['portal.projects']::text[]) and member_holds(nullif(current_setting('app.membership_id', true), '')::uuid, array['portal.files.view']::text[])
        and ("project_file"."milestone_id" is null or exists (
          select 1 from "project_milestone" m where m."id" = "project_file"."milestone_id" and m."published"
        ))))) WITH CHECK ((nullif(current_setting('app.client_company_id', true), '')::uuid is null or (false)));--> statement-breakpoint
CREATE POLICY "project_file_staff" ON "project_file" AS RESTRICTIVE FOR ALL TO "basewyse_app" USING ((nullif(current_setting('app.client_company_id', true), '')::uuid is not null or (exists (select 1 from "project" p where p."id" = "project_file"."project_id" and ((coalesce(current_setting('app.scope.projects', true), '') = 'all' and not p."nda") or staff_on_project(p."id"))) and (
        nullif(current_setting('app.membership_id', true), '')::uuid is null or member_holds(nullif(current_setting('app.membership_id', true), '')::uuid, array['file.view.all']::text[])
        or (staff_on_project("project_file"."project_id") and member_holds(nullif(current_setting('app.membership_id', true), '')::uuid, array['file.view.project']::text[]))
      )))) WITH CHECK ((nullif(current_setting('app.client_company_id', true), '')::uuid is not null or (exists (select 1 from "project" p where p."id" = "project_file"."project_id" and ((coalesce(current_setting('app.scope.projects', true), '') = 'all' and not p."nda") or staff_on_project(p."id"))) and (
        nullif(current_setting('app.membership_id', true), '')::uuid is null or member_holds(nullif(current_setting('app.membership_id', true), '')::uuid, array['file.view.all']::text[])
        or (staff_on_project("project_file"."project_id") and member_holds(nullif(current_setting('app.membership_id', true), '')::uuid, array['file.view.project']::text[]))
      ))));--> statement-breakpoint
CREATE POLICY "project_milestone_in_workspace" ON "project_milestone" AS PERMISSIVE FOR ALL TO "basewyse_app" USING ("project_milestone"."workspace_id" = nullif(current_setting('app.workspace_id', true), '')::uuid) WITH CHECK ("project_milestone"."workspace_id" = nullif(current_setting('app.workspace_id', true), '')::uuid);--> statement-breakpoint
CREATE POLICY "project_milestone_client" ON "project_milestone" AS RESTRICTIVE FOR ALL TO "basewyse_app" USING ((nullif(current_setting('app.client_company_id', true), '')::uuid is null or ("project_milestone"."published" and exists (select 1 from "project" p where p."id" = "project_milestone"."project_id" and (not p."nda")) and member_holds(nullif(current_setting('app.membership_id', true), '')::uuid, array['portal.projects']::text[])))) WITH CHECK ((nullif(current_setting('app.client_company_id', true), '')::uuid is null or (false)));--> statement-breakpoint
CREATE POLICY "project_milestone_staff" ON "project_milestone" AS RESTRICTIVE FOR ALL TO "basewyse_app" USING ((nullif(current_setting('app.client_company_id', true), '')::uuid is not null or (exists (select 1 from "project" p where p."id" = "project_milestone"."project_id" and ((coalesce(current_setting('app.scope.projects', true), '') = 'all' and not p."nda") or staff_on_project(p."id")))))) WITH CHECK ((nullif(current_setting('app.client_company_id', true), '')::uuid is not null or (exists (select 1 from "project" p where p."id" = "project_milestone"."project_id" and ((coalesce(current_setting('app.scope.projects', true), '') = 'all' and not p."nda") or staff_on_project(p."id"))))));
--> statement-breakpoint
GRANT SELECT, INSERT, UPDATE ON "project_file", "project_milestone" TO basewyse_app;
