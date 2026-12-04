CREATE TYPE "public"."approval_kind" AS ENUM('preview', 'step', 'other');--> statement-breakpoint
CREATE TYPE "public"."approval_status" AS ENUM('pending', 'approved', 'rejected', 'withdrawn');--> statement-breakpoint
CREATE TABLE "approval" (
	"id" uuid PRIMARY KEY DEFAULT pg_catalog.gen_random_uuid() NOT NULL,
	"workspace_id" uuid NOT NULL,
	"project_id" uuid,
	"kind" "approval_kind" DEFAULT 'step' NOT NULL,
	"title" text NOT NULL,
	"details" text DEFAULT '' NOT NULL,
	"asset_id" uuid,
	"render_run_id" uuid,
	"link_url" text DEFAULT '' NOT NULL,
	"approver_id" uuid NOT NULL,
	"requested_by_id" uuid NOT NULL,
	"status" "approval_status" DEFAULT 'pending' NOT NULL,
	"note" text DEFAULT '' NOT NULL,
	"decided_at" timestamp with time zone,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "approval_workspace_id_key" UNIQUE("workspace_id","id"),
	CONSTRAINT "approval_decided_check" CHECK (("approval"."status" in ('approved', 'rejected')) = ("approval"."decided_at" is not null)),
	CONSTRAINT "approval_not_own_check" CHECK ("approval"."approver_id" <> "approval"."requested_by_id")
);
--> statement-breakpoint
ALTER TABLE "approval" ENABLE ROW LEVEL SECURITY;--> statement-breakpoint
ALTER TABLE "approval" ADD CONSTRAINT "approval_workspace_id_workspace_id_fk" FOREIGN KEY ("workspace_id") REFERENCES "public"."workspace"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "approval" ADD CONSTRAINT "approval_project_fk" FOREIGN KEY ("workspace_id","project_id") REFERENCES "public"."project"("workspace_id","id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "approval" ADD CONSTRAINT "approval_asset_fk" FOREIGN KEY ("workspace_id","asset_id") REFERENCES "public"."asset"("workspace_id","id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "approval" ADD CONSTRAINT "approval_render_run_fk" FOREIGN KEY ("workspace_id","render_run_id") REFERENCES "public"."render_run"("workspace_id","id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "approval" ADD CONSTRAINT "approval_approver_fk" FOREIGN KEY ("workspace_id","approver_id") REFERENCES "public"."membership"("workspace_id","id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "approval" ADD CONSTRAINT "approval_requested_by_fk" FOREIGN KEY ("workspace_id","requested_by_id") REFERENCES "public"."membership"("workspace_id","id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
CREATE INDEX "approval_project_idx" ON "approval" USING btree ("workspace_id","project_id","status");--> statement-breakpoint
CREATE INDEX "approval_approver_idx" ON "approval" USING btree ("workspace_id","approver_id","status");--> statement-breakpoint
CREATE POLICY "approval_in_workspace" ON "approval" AS PERMISSIVE FOR ALL TO "basewyse_app" USING ("approval"."workspace_id" = nullif(current_setting('app.workspace_id', true), '')::uuid) WITH CHECK ("approval"."workspace_id" = nullif(current_setting('app.workspace_id', true), '')::uuid);--> statement-breakpoint
CREATE POLICY "approval_client" ON "approval" AS RESTRICTIVE FOR ALL TO "basewyse_app" USING ((nullif(current_setting('app.client_company_id', true), '')::uuid is null or ("approval"."approver_id" = nullif(current_setting('app.membership_id', true), '')::uuid))) WITH CHECK ((nullif(current_setting('app.client_company_id', true), '')::uuid is null or ("approval"."approver_id" = nullif(current_setting('app.membership_id', true), '')::uuid)));--> statement-breakpoint
CREATE POLICY "approval_staff" ON "approval" AS RESTRICTIVE FOR ALL TO "basewyse_app" USING ((nullif(current_setting('app.client_company_id', true), '')::uuid is not null or ("approval"."approver_id" = nullif(current_setting('app.membership_id', true), '')::uuid or "approval"."requested_by_id" = nullif(current_setting('app.membership_id', true), '')::uuid or ("approval"."project_id" is not null and exists (select 1 from "project" p where p."id" = "approval"."project_id"))))) WITH CHECK ((nullif(current_setting('app.client_company_id', true), '')::uuid is not null or ("approval"."approver_id" = nullif(current_setting('app.membership_id', true), '')::uuid or "approval"."requested_by_id" = nullif(current_setting('app.membership_id', true), '')::uuid or ("approval"."project_id" is not null and exists (select 1 from "project" p where p."id" = "approval"."project_id")))));--> statement-breakpoint
-- Written by hand from here. An approval is decided once: pending becomes approved, rejected or
-- withdrawn, and then it stays as it is, whoever writes.
CREATE FUNCTION approval_decided_once() RETURNS trigger LANGUAGE plpgsql AS $$
BEGIN
  IF OLD.status <> 'pending' THEN
    RAISE EXCEPTION 'an approval is decided once' USING ERRCODE = 'check_violation';
  END IF;
  IF NEW.approver_id <> OLD.approver_id OR NEW.requested_by_id <> OLD.requested_by_id
    OR NEW.kind <> OLD.kind OR NEW.project_id IS DISTINCT FROM OLD.project_id THEN
    RAISE EXCEPTION 'an approval keeps who asked, who decides and what for'
      USING ERRCODE = 'check_violation';
  END IF;
  RETURN NEW;
END $$;--> statement-breakpoint
CREATE TRIGGER approval_decided_once BEFORE UPDATE ON "approval"
  FOR EACH ROW EXECUTE FUNCTION approval_decided_once();--> statement-breakpoint
-- A final render goes ahead only on an approved preview of its own production. The API checks
-- first; this holds whoever writes. It reads past row-level security, for this one question.
CREATE FUNCTION render_run_final_needs_approval() RETURNS trigger
  LANGUAGE plpgsql SECURITY DEFINER SET search_path = pg_catalog, public AS $$
BEGIN
  IF NEW.kind = 'final' AND NOT EXISTS (
    SELECT 1 FROM approval a
    WHERE a.id = NEW.approval_id AND a.project_id = NEW.project_id
      AND a.kind = 'preview' AND a.status = 'approved'
  ) THEN
    RAISE EXCEPTION 'a final render needs an approved preview' USING ERRCODE = 'check_violation';
  END IF;
  RETURN NEW;
END $$;--> statement-breakpoint
CREATE TRIGGER render_run_final_needs_approval BEFORE INSERT OR UPDATE OF kind, approval_id
  ON "render_run" FOR EACH ROW EXECUTE FUNCTION render_run_final_needs_approval();--> statement-breakpoint
-- Not declared in the schema, so the two tables' types do not depend on each other.
ALTER TABLE "render_run" ADD CONSTRAINT "render_run_approval_fk" FOREIGN KEY ("workspace_id","approval_id") REFERENCES "public"."approval"("workspace_id","id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
GRANT SELECT, INSERT, UPDATE ON "approval" TO basewyse_app;--> statement-breakpoint
-- The presets as they are now in permissions.ts: production's permissions, now built. A workspace
-- that changed a preset keeps its own changes; these are only added.
UPDATE "role" SET "permissions" = (
  SELECT array_agg(DISTINCT p ORDER BY p) FROM unnest("permissions" || CASE "preset"
    WHEN 'ceo' THEN ARRAY['brandkit.manage', 'asset.upload', 'asset.library.manage', 'render.run',
      'approval.request', 'approval.decide', 'task.client_visible']
    WHEN 'coo' THEN ARRAY['brandkit.manage', 'asset.upload', 'asset.library.manage',
      'approval.request', 'approval.decide', 'task.client_visible']
    WHEN 'cto' THEN ARRAY['render.run', 'approval.decide']
    WHEN 'account_manager' THEN ARRAY['task.client_visible']
    WHEN 'project_manager' THEN ARRAY['production.manage', 'asset.upload', 'approval.request',
      'approval.decide', 'task.client_visible']
    WHEN 'designer' THEN ARRAY['asset.upload', 'asset.library.manage']
    WHEN 'editor' THEN ARRAY['asset.upload']
    WHEN 'client_viewer' THEN ARRAY['portal.tasks']
    WHEN 'client_contributor' THEN ARRAY['portal.tasks', 'portal.approvals']
    WHEN 'client_admin' THEN ARRAY['portal.approvals']
    WHEN 'agency_partner' THEN ARRAY['portal.approvals']
  END) AS p
) WHERE "preset" IN ('ceo', 'coo', 'cto', 'account_manager', 'project_manager', 'designer',
  'editor', 'client_viewer', 'client_contributor', 'client_admin', 'agency_partner');
