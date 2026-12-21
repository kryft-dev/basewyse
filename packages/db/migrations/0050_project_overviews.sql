CREATE TYPE "public"."project_health" AS ENUM('on_track', 'at_risk', 'off_track');--> statement-breakpoint
CREATE TYPE "public"."project_type" AS ENUM('general', 'website', 'mobile', 'video');--> statement-breakpoint
CREATE TABLE "project_update" (
	"id" uuid PRIMARY KEY DEFAULT pg_catalog.gen_random_uuid() NOT NULL,
	"workspace_id" uuid NOT NULL,
	"project_id" uuid NOT NULL,
	"author_id" uuid NOT NULL,
	"health" "project_health" NOT NULL,
	"body" text NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL
);
--> statement-breakpoint
ALTER TABLE "project_update" ENABLE ROW LEVEL SECURITY;--> statement-breakpoint
ALTER TABLE "project" ADD COLUMN "type" "project_type" DEFAULT 'general' NOT NULL;--> statement-breakpoint
ALTER TABLE "project" ADD COLUMN "lead_id" uuid;--> statement-breakpoint
ALTER TABLE "project" ADD COLUMN "started_on" date;--> statement-breakpoint
ALTER TABLE "project" ADD COLUMN "due_on" date;--> statement-breakpoint
ALTER TABLE "project" ADD COLUMN "website_staging_url" text;--> statement-breakpoint
ALTER TABLE "project" ADD COLUMN "website_production_url" text;--> statement-breakpoint
ALTER TABLE "project" ADD COLUMN "mobile_beta_url" text;--> statement-breakpoint
ALTER TABLE "project" ADD COLUMN "mobile_store_url" text;--> statement-breakpoint
ALTER TABLE "project" ADD COLUMN "client_team_visible" boolean DEFAULT false NOT NULL;--> statement-breakpoint
ALTER TABLE "project_update" ADD CONSTRAINT "project_update_workspace_id_workspace_id_fk" FOREIGN KEY ("workspace_id") REFERENCES "public"."workspace"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "project_update" ADD CONSTRAINT "project_update_project_fk" FOREIGN KEY ("workspace_id","project_id") REFERENCES "public"."project"("workspace_id","id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "project_update" ADD CONSTRAINT "project_update_author_fk" FOREIGN KEY ("workspace_id","author_id") REFERENCES "public"."membership"("workspace_id","id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
CREATE INDEX "project_update_project_idx" ON "project_update" USING btree ("workspace_id","project_id","created_at" DESC NULLS LAST);--> statement-breakpoint
ALTER TABLE "project" ADD CONSTRAINT "project_lead_fk" FOREIGN KEY ("workspace_id","lead_id") REFERENCES "public"."membership"("workspace_id","id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "project" ADD CONSTRAINT "project_dates_check" CHECK ("project"."started_on" <= "project"."due_on");--> statement-breakpoint
CREATE POLICY "project_update_in_workspace" ON "project_update" AS PERMISSIVE FOR ALL TO "basewyse_app" USING ("project_update"."workspace_id" = nullif(current_setting('app.workspace_id', true), '')::uuid) WITH CHECK ("project_update"."workspace_id" = nullif(current_setting('app.workspace_id', true), '')::uuid);--> statement-breakpoint
CREATE POLICY "project_update_client" ON "project_update" AS RESTRICTIVE FOR ALL TO "basewyse_app" USING ((nullif(current_setting('app.client_company_id', true), '')::uuid is null or (false))) WITH CHECK ((nullif(current_setting('app.client_company_id', true), '')::uuid is null or (false)));--> statement-breakpoint
CREATE POLICY "project_update_staff" ON "project_update" AS RESTRICTIVE FOR ALL TO "basewyse_app" USING ((nullif(current_setting('app.client_company_id', true), '')::uuid is not null or (coalesce(current_setting('app.scope.projects', true), '') = 'all' or (coalesce(current_setting('app.scope.projects', true), '') = 'member' and staff_on_project("project_update"."project_id"))))) WITH CHECK ((nullif(current_setting('app.client_company_id', true), '')::uuid is not null or (coalesce(current_setting('app.scope.projects', true), '') = 'all' or (coalesce(current_setting('app.scope.projects', true), '') = 'member' and staff_on_project("project_update"."project_id")))));--> statement-breakpoint
ALTER POLICY "project_member_client" ON "project_member" TO basewyse_app
  USING ((nullif(current_setting('app.client_company_id', true), '')::uuid is null or (false)))
  WITH CHECK ((nullif(current_setting('app.client_company_id', true), '')::uuid is null or (false)));
--> statement-breakpoint
-- Release names only. The underlying roster is private even for projects that opt in.
CREATE FUNCTION public.client_project_team(for_project_id uuid) RETURNS TABLE (name text)
  LANGUAGE sql STABLE SECURITY DEFINER SET search_path = pg_catalog, public AS $$
  SELECT u.name
    FROM public.project p
    JOIN public.project_member pm ON pm.workspace_id = p.workspace_id AND pm.project_id = p.id
    JOIN public.membership m ON m.workspace_id = pm.workspace_id AND m.id = pm.membership_id
    JOIN public."user" u ON u.id = m.user_id
    WHERE p.workspace_id = nullif(current_setting('app.workspace_id', true), '')::uuid
      AND p.company_id = nullif(current_setting('app.client_company_id', true), '')::uuid
      AND p.id = for_project_id
      AND p.client_team_visible
      AND NOT m.client AND m.removed_at IS NULL
      AND public.client_project_allows(
        nullif(current_setting('app.membership_id', true), '')::uuid, p.company_id, p.id
      )
      AND public.member_holds(
        nullif(current_setting('app.membership_id', true), '')::uuid, ARRAY['portal.projects']::text[]
      );
$$;
--> statement-breakpoint
REVOKE ALL ON FUNCTION public.client_project_team(uuid) FROM PUBLIC;
--> statement-breakpoint
GRANT EXECUTE ON FUNCTION public.client_project_team(uuid) TO basewyse_app;
--> statement-breakpoint
GRANT SELECT, INSERT ON "project_update" TO basewyse_app;
--> statement-breakpoint
-- Existing productions use the video overview, and existing managers keep the lead where possible.
UPDATE "project" p SET "type" = 'video' WHERE EXISTS (
  SELECT 1 FROM "production" v WHERE v."workspace_id" = p."workspace_id" AND v."project_id" = p."id"
);
--> statement-breakpoint
UPDATE "project" p SET "lead_id" = candidate."membership_id"
FROM (
  SELECT DISTINCT ON (pm."project_id") pm."project_id", pm."workspace_id", pm."membership_id"
  FROM "project_member" pm
  JOIN "membership" m ON m."workspace_id" = pm."workspace_id" AND m."id" = pm."membership_id"
  WHERE pm."role" = 'manager' AND m."removed_at" IS NULL AND NOT m."client"
  ORDER BY pm."project_id", pm."created_at", pm."membership_id"
) candidate
WHERE p."workspace_id" = candidate."workspace_id" AND p."id" = candidate."project_id";

--> statement-breakpoint
-- Client channels still use their regular staff participants for messages and mentions.
CREATE FUNCTION public.client_project_channel_staff(for_channel_id uuid, staff_id uuid) RETURNS boolean
  LANGUAGE sql STABLE SECURITY DEFINER SET search_path = pg_catalog, public AS $$
  SELECT EXISTS (
    SELECT 1 FROM public.channel c
    JOIN public.project p ON p.workspace_id = c.workspace_id AND p.id = c.project_id
    JOIN public.project_member pm ON pm.workspace_id = p.workspace_id AND pm.project_id = p.id
    WHERE c.workspace_id = nullif(current_setting('app.workspace_id', true), '')::uuid
      AND p.company_id = nullif(current_setting('app.client_company_id', true), '')::uuid
      AND c.id = for_channel_id AND c.kind = 'client' AND pm.membership_id = staff_id
      AND public.client_project_allows(
        nullif(current_setting('app.membership_id', true), '')::uuid, p.company_id, p.id
      )
      AND public.member_holds(
        nullif(current_setting('app.membership_id', true), '')::uuid, ARRAY['portal.channel']::text[]
      )
  );
$$;
--> statement-breakpoint
REVOKE ALL ON FUNCTION public.client_project_channel_staff(uuid, uuid) FROM PUBLIC;
--> statement-breakpoint
GRANT EXECUTE ON FUNCTION public.client_project_channel_staff(uuid, uuid) TO basewyse_app;
