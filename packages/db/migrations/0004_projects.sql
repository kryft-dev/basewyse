CREATE TYPE "public"."project_role" AS ENUM('manager', 'contributor', 'viewer');--> statement-breakpoint
CREATE TYPE "public"."project_status" AS ENUM('active', 'on_hold', 'done');--> statement-breakpoint
CREATE TABLE "company" (
	"id" uuid PRIMARY KEY DEFAULT pg_catalog.gen_random_uuid() NOT NULL,
	"workspace_id" uuid NOT NULL,
	"name" text NOT NULL,
	"created_by_id" uuid NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "company_workspace_id_key" UNIQUE("workspace_id","id")
);
--> statement-breakpoint
ALTER TABLE "company" ENABLE ROW LEVEL SECURITY;--> statement-breakpoint
CREATE TABLE "project" (
	"id" uuid PRIMARY KEY DEFAULT pg_catalog.gen_random_uuid() NOT NULL,
	"workspace_id" uuid NOT NULL,
	"company_id" uuid,
	"name" text NOT NULL,
	"status" "project_status" DEFAULT 'active' NOT NULL,
	"created_by_id" uuid NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "project_workspace_id_key" UNIQUE("workspace_id","id")
);
--> statement-breakpoint
ALTER TABLE "project" ENABLE ROW LEVEL SECURITY;--> statement-breakpoint
CREATE TABLE "project_member" (
	"workspace_id" uuid NOT NULL,
	"project_id" uuid NOT NULL,
	"membership_id" uuid NOT NULL,
	"role" "project_role" DEFAULT 'contributor' NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "project_member_pkey" PRIMARY KEY("project_id","membership_id")
);
--> statement-breakpoint
ALTER TABLE "project_member" ENABLE ROW LEVEL SECURITY;--> statement-breakpoint
CREATE TABLE "task_assignee" (
	"workspace_id" uuid NOT NULL,
	"task_id" uuid NOT NULL,
	"membership_id" uuid NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "task_assignee_pkey" PRIMARY KEY("task_id","membership_id")
);
--> statement-breakpoint
ALTER TABLE "task_assignee" ENABLE ROW LEVEL SECURITY;--> statement-breakpoint
ALTER TABLE "task" ADD COLUMN "project_id" uuid;--> statement-breakpoint
-- Moved up by hand: task_assignee_task_fk below needs this key to exist first.
ALTER TABLE "task" ADD CONSTRAINT "task_workspace_id_key" UNIQUE("workspace_id","id");--> statement-breakpoint
ALTER TABLE "company" ADD CONSTRAINT "company_workspace_id_workspace_id_fk" FOREIGN KEY ("workspace_id") REFERENCES "public"."workspace"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "company" ADD CONSTRAINT "company_created_by_fk" FOREIGN KEY ("workspace_id","created_by_id") REFERENCES "public"."membership"("workspace_id","id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "project" ADD CONSTRAINT "project_workspace_id_workspace_id_fk" FOREIGN KEY ("workspace_id") REFERENCES "public"."workspace"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "project" ADD CONSTRAINT "project_company_fk" FOREIGN KEY ("workspace_id","company_id") REFERENCES "public"."company"("workspace_id","id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "project" ADD CONSTRAINT "project_created_by_fk" FOREIGN KEY ("workspace_id","created_by_id") REFERENCES "public"."membership"("workspace_id","id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "project_member" ADD CONSTRAINT "project_member_workspace_id_workspace_id_fk" FOREIGN KEY ("workspace_id") REFERENCES "public"."workspace"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "project_member" ADD CONSTRAINT "project_member_project_fk" FOREIGN KEY ("workspace_id","project_id") REFERENCES "public"."project"("workspace_id","id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "project_member" ADD CONSTRAINT "project_member_membership_fk" FOREIGN KEY ("workspace_id","membership_id") REFERENCES "public"."membership"("workspace_id","id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "task_assignee" ADD CONSTRAINT "task_assignee_workspace_id_workspace_id_fk" FOREIGN KEY ("workspace_id") REFERENCES "public"."workspace"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "task_assignee" ADD CONSTRAINT "task_assignee_task_fk" FOREIGN KEY ("workspace_id","task_id") REFERENCES "public"."task"("workspace_id","id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "task_assignee" ADD CONSTRAINT "task_assignee_membership_fk" FOREIGN KEY ("workspace_id","membership_id") REFERENCES "public"."membership"("workspace_id","id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
CREATE INDEX "project_workspace_company_idx" ON "project" USING btree ("workspace_id","company_id");--> statement-breakpoint
CREATE INDEX "project_member_membership_idx" ON "project_member" USING btree ("workspace_id","membership_id");--> statement-breakpoint
CREATE INDEX "task_assignee_membership_idx" ON "task_assignee" USING btree ("workspace_id","membership_id");--> statement-breakpoint
ALTER TABLE "task" ADD CONSTRAINT "task_project_fk" FOREIGN KEY ("workspace_id","project_id") REFERENCES "public"."project"("workspace_id","id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
CREATE INDEX "task_workspace_project_idx" ON "task" USING btree ("workspace_id","project_id","status");--> statement-breakpoint
CREATE INDEX "task_workspace_created_by_idx" ON "task" USING btree ("workspace_id","created_by_id","status");--> statement-breakpoint
CREATE POLICY "invitation_server" ON "invitation" AS PERMISSIVE FOR ALL TO "basewyse_server" USING (true) WITH CHECK (true);--> statement-breakpoint
CREATE POLICY "membership_server" ON "membership" AS PERMISSIVE FOR ALL TO "basewyse_server" USING (true) WITH CHECK (true);--> statement-breakpoint
CREATE POLICY "user_server" ON "user" AS PERMISSIVE FOR ALL TO "basewyse_server" USING (true) WITH CHECK (true);--> statement-breakpoint
CREATE POLICY "workspace_server" ON "workspace" AS PERMISSIVE FOR ALL TO "basewyse_server" USING (true) WITH CHECK (true);--> statement-breakpoint
CREATE POLICY "company_in_workspace" ON "company" AS PERMISSIVE FOR ALL TO "basewyse_app" USING ("company"."workspace_id" = nullif(current_setting('app.workspace_id', true), '')::uuid) WITH CHECK ("company"."workspace_id" = nullif(current_setting('app.workspace_id', true), '')::uuid);--> statement-breakpoint
CREATE POLICY "project_in_workspace" ON "project" AS PERMISSIVE FOR ALL TO "basewyse_app" USING ("project"."workspace_id" = nullif(current_setting('app.workspace_id', true), '')::uuid) WITH CHECK ("project"."workspace_id" = nullif(current_setting('app.workspace_id', true), '')::uuid);--> statement-breakpoint
CREATE POLICY "project_member_in_workspace" ON "project_member" AS PERMISSIVE FOR ALL TO "basewyse_app" USING ("project_member"."workspace_id" = nullif(current_setting('app.workspace_id', true), '')::uuid) WITH CHECK ("project_member"."workspace_id" = nullif(current_setting('app.workspace_id', true), '')::uuid);--> statement-breakpoint
CREATE POLICY "task_assignee_in_workspace" ON "task_assignee" AS PERMISSIVE FOR ALL TO "basewyse_app" USING ("task_assignee"."workspace_id" = nullif(current_setting('app.workspace_id', true), '')::uuid) WITH CHECK ("task_assignee"."workspace_id" = nullif(current_setting('app.workspace_id', true), '')::uuid);--> statement-breakpoint
-- What basewyse_app may touch in the new tables (AGENTS.md: every workspace table needs a grant).
GRANT SELECT, INSERT, UPDATE, DELETE ON "company", "project", "project_member", "task_assignee" TO basewyse_app;
