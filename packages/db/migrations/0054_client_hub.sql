ALTER TABLE "company" ADD COLUMN "owner_id" uuid;--> statement-breakpoint
ALTER TABLE "company" ADD CONSTRAINT "company_owner_fk" FOREIGN KEY ("workspace_id","owner_id") REFERENCES "public"."membership"("workspace_id","id") ON DELETE no action ON UPDATE no action;
--> statement-breakpoint
-- An account lead is visible only where the contact already reaches an opted-in team.
CREATE FUNCTION public.client_account_lead() RETURNS text
  LANGUAGE sql STABLE SECURITY DEFINER SET search_path = pg_catalog, public AS $$
  SELECT nullif(btrim(u.name), '')
    FROM public.company c
    JOIN public.membership m ON m.workspace_id = c.workspace_id AND m.id = c.owner_id
    JOIN public."user" u ON u.id = m.user_id
    WHERE c.workspace_id = nullif(current_setting('app.workspace_id', true), '')::uuid
      AND c.id = nullif(current_setting('app.client_company_id', true), '')::uuid
      AND NOT m.client AND m.removed_at IS NULL
      AND public.member_holds(
        nullif(current_setting('app.membership_id', true), '')::uuid, ARRAY['portal.projects']::text[]
      )
      AND EXISTS (
        SELECT 1 FROM public.project p
          JOIN public.project_member pm ON pm.workspace_id = p.workspace_id AND pm.project_id = p.id
          WHERE p.workspace_id = c.workspace_id AND p.company_id = c.id
            AND pm.membership_id = m.id AND p.client_team_visible AND NOT p.nda
            AND public.client_project_allows(
              nullif(current_setting('app.membership_id', true), '')::uuid, c.id, p.id
            )
      );
$$;
--> statement-breakpoint
REVOKE ALL ON FUNCTION public.client_account_lead() FROM PUBLIC;
--> statement-breakpoint
GRANT EXECUTE ON FUNCTION public.client_account_lead() TO basewyse_app;
