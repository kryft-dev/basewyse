CREATE TYPE "public"."render_kind" AS ENUM('preview', 'final');--> statement-breakpoint
CREATE TYPE "public"."render_status" AS ENUM('queued', 'running', 'succeeded', 'failed', 'cancelled');--> statement-breakpoint
CREATE TABLE "project_cost" (
	"id" uuid PRIMARY KEY DEFAULT pg_catalog.gen_random_uuid() NOT NULL,
	"workspace_id" uuid NOT NULL,
	"project_id" uuid NOT NULL,
	"description" text NOT NULL,
	"incurred_on" date NOT NULL,
	"currency" text NOT NULL,
	"amount_minor" bigint NOT NULL,
	"base_minor" bigint NOT NULL,
	"pass_through" boolean DEFAULT false NOT NULL,
	"render_run_id" uuid,
	"entry_id" uuid NOT NULL,
	"created_by_id" uuid NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "project_cost_render_run_key" UNIQUE("render_run_id"),
	CONSTRAINT "project_cost_amount_check" CHECK ("project_cost"."amount_minor" > 0),
	CONSTRAINT "project_cost_currency_check" CHECK ("project_cost"."currency" ~ '^[A-Z]{3}$')
);
--> statement-breakpoint
ALTER TABLE "project_cost" ENABLE ROW LEVEL SECURITY;--> statement-breakpoint
CREATE TABLE "render_run" (
	"id" uuid PRIMARY KEY DEFAULT pg_catalog.gen_random_uuid() NOT NULL,
	"workspace_id" uuid NOT NULL,
	"project_id" uuid NOT NULL,
	"deliverable_id" uuid,
	"kind" "render_kind" DEFAULT 'preview' NOT NULL,
	"status" "render_status" DEFAULT 'running' NOT NULL,
	"provider" text DEFAULT '' NOT NULL,
	"machine_type" text DEFAULT '' NOT NULL,
	"gpu" boolean DEFAULT false NOT NULL,
	"started_at" timestamp with time zone DEFAULT now() NOT NULL,
	"finished_at" timestamp with time zone,
	"minutes" integer,
	"currency" text,
	"cost_minor" bigint,
	"pass_through" boolean DEFAULT false NOT NULL,
	"log_url" text DEFAULT '' NOT NULL,
	"outputs" jsonb DEFAULT '[]'::jsonb NOT NULL,
	"notes" text DEFAULT '' NOT NULL,
	"approval_id" uuid,
	"agent" text DEFAULT '' NOT NULL,
	"reported_by_id" uuid NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "render_run_workspace_id_key" UNIQUE("workspace_id","id"),
	CONSTRAINT "render_run_currency_check" CHECK ("render_run"."currency" ~ '^[A-Z]{3}$'),
	CONSTRAINT "render_run_minutes_check" CHECK ("render_run"."minutes" is null or "render_run"."minutes" >= 0),
	CONSTRAINT "render_run_cost_check" CHECK (("render_run"."cost_minor" is null) = ("render_run"."currency" is null) and ("render_run"."cost_minor" is null or "render_run"."cost_minor" >= 0))
);
--> statement-breakpoint
ALTER TABLE "render_run" ENABLE ROW LEVEL SECURITY;--> statement-breakpoint
ALTER TABLE "asset" ADD COLUMN "render_run_id" uuid;--> statement-breakpoint
ALTER TABLE "project_cost" ADD CONSTRAINT "project_cost_workspace_id_workspace_id_fk" FOREIGN KEY ("workspace_id") REFERENCES "public"."workspace"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "project_cost" ADD CONSTRAINT "project_cost_project_fk" FOREIGN KEY ("workspace_id","project_id") REFERENCES "public"."project"("workspace_id","id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "project_cost" ADD CONSTRAINT "project_cost_render_run_fk" FOREIGN KEY ("workspace_id","render_run_id") REFERENCES "public"."render_run"("workspace_id","id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "project_cost" ADD CONSTRAINT "project_cost_entry_fk" FOREIGN KEY ("workspace_id","entry_id") REFERENCES "public"."journal_entry"("workspace_id","id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "project_cost" ADD CONSTRAINT "project_cost_created_by_fk" FOREIGN KEY ("workspace_id","created_by_id") REFERENCES "public"."membership"("workspace_id","id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "render_run" ADD CONSTRAINT "render_run_workspace_id_workspace_id_fk" FOREIGN KEY ("workspace_id") REFERENCES "public"."workspace"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "render_run" ADD CONSTRAINT "render_run_production_fk" FOREIGN KEY ("workspace_id","project_id") REFERENCES "public"."production"("workspace_id","project_id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "render_run" ADD CONSTRAINT "render_run_deliverable_fk" FOREIGN KEY ("workspace_id","deliverable_id") REFERENCES "public"."deliverable"("workspace_id","id") ON DELETE set null ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "render_run" ADD CONSTRAINT "render_run_reported_by_fk" FOREIGN KEY ("workspace_id","reported_by_id") REFERENCES "public"."membership"("workspace_id","id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
CREATE INDEX "project_cost_project_idx" ON "project_cost" USING btree ("workspace_id","project_id");--> statement-breakpoint
CREATE INDEX "render_run_project_idx" ON "render_run" USING btree ("workspace_id","project_id","created_at");--> statement-breakpoint
ALTER TABLE "asset" ADD CONSTRAINT "asset_render_run_fk" FOREIGN KEY ("workspace_id","render_run_id") REFERENCES "public"."render_run"("workspace_id","id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
CREATE POLICY "project_cost_in_workspace" ON "project_cost" AS PERMISSIVE FOR ALL TO "basewyse_app" USING ("project_cost"."workspace_id" = nullif(current_setting('app.workspace_id', true), '')::uuid) WITH CHECK ("project_cost"."workspace_id" = nullif(current_setting('app.workspace_id', true), '')::uuid);--> statement-breakpoint
CREATE POLICY "project_cost_client" ON "project_cost" AS RESTRICTIVE FOR ALL TO "basewyse_app" USING ((nullif(current_setting('app.client_company_id', true), '')::uuid is null or (false))) WITH CHECK ((nullif(current_setting('app.client_company_id', true), '')::uuid is null or (false)));--> statement-breakpoint
CREATE POLICY "project_cost_staff" ON "project_cost" AS RESTRICTIVE FOR ALL TO "basewyse_app" USING ((nullif(current_setting('app.client_company_id', true), '')::uuid is not null or (exists (select 1 from "project" p where p."id" = "project_cost"."project_id")))) WITH CHECK ((nullif(current_setting('app.client_company_id', true), '')::uuid is not null or (exists (select 1 from "project" p where p."id" = "project_cost"."project_id"))));--> statement-breakpoint
CREATE POLICY "render_run_in_workspace" ON "render_run" AS PERMISSIVE FOR ALL TO "basewyse_app" USING ("render_run"."workspace_id" = nullif(current_setting('app.workspace_id', true), '')::uuid) WITH CHECK ("render_run"."workspace_id" = nullif(current_setting('app.workspace_id', true), '')::uuid);--> statement-breakpoint
CREATE POLICY "render_run_client" ON "render_run" AS RESTRICTIVE FOR ALL TO "basewyse_app" USING ((nullif(current_setting('app.client_company_id', true), '')::uuid is null or (false))) WITH CHECK ((nullif(current_setting('app.client_company_id', true), '')::uuid is null or (false)));--> statement-breakpoint
CREATE POLICY "render_run_staff" ON "render_run" AS RESTRICTIVE FOR ALL TO "basewyse_app" USING ((nullif(current_setting('app.client_company_id', true), '')::uuid is not null or (exists (select 1 from "project" p where p."id" = "render_run"."project_id")))) WITH CHECK ((nullif(current_setting('app.client_company_id', true), '')::uuid is not null or (exists (select 1 from "project" p where p."id" = "render_run"."project_id"))));--> statement-breakpoint
GRANT SELECT, INSERT, UPDATE ON "render_run" TO basewyse_app;--> statement-breakpoint
GRANT SELECT, INSERT ON "project_cost" TO basewyse_app;
