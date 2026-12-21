CREATE TABLE "programme" (
	"id" uuid PRIMARY KEY DEFAULT pg_catalog.gen_random_uuid() NOT NULL,
	"workspace_id" uuid NOT NULL,
	"company_id" uuid NOT NULL,
	"name" text NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "programme_workspace_id_key" UNIQUE("workspace_id","id"),
	CONSTRAINT "programme_workspace_company_id_key" UNIQUE("workspace_id","company_id","id")
);
--> statement-breakpoint
ALTER TABLE "programme" ENABLE ROW LEVEL SECURITY;--> statement-breakpoint
ALTER TABLE "channel" DROP CONSTRAINT "channel_project_check";--> statement-breakpoint
ALTER TABLE "invitation" ADD COLUMN "programme_ids" uuid[];--> statement-breakpoint
ALTER TABLE "membership" ADD COLUMN "programme_ids" uuid[];--> statement-breakpoint
ALTER TABLE "channel" ADD COLUMN "programme_id" uuid;--> statement-breakpoint
ALTER TABLE "document" ADD COLUMN "programme_id" uuid;--> statement-breakpoint
ALTER TABLE "invoice" ADD COLUMN "programme_id" uuid;--> statement-breakpoint
ALTER TABLE "project" ADD COLUMN "programme_id" uuid;--> statement-breakpoint
ALTER TABLE "programme" ADD CONSTRAINT "programme_workspace_id_workspace_id_fk" FOREIGN KEY ("workspace_id") REFERENCES "public"."workspace"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "programme" ADD CONSTRAINT "programme_company_fk" FOREIGN KEY ("workspace_id","company_id") REFERENCES "public"."company"("workspace_id","id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
CREATE INDEX "programme_company_idx" ON "programme" USING btree ("workspace_id","company_id");--> statement-breakpoint
ALTER TABLE "channel" ADD CONSTRAINT "channel_programme_fk" FOREIGN KEY ("workspace_id","programme_id") REFERENCES "public"."programme"("workspace_id","id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "document" ADD CONSTRAINT "document_programme_fk" FOREIGN KEY ("workspace_id","company_id","programme_id") REFERENCES "public"."programme"("workspace_id","company_id","id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "invoice" ADD CONSTRAINT "invoice_programme_fk" FOREIGN KEY ("workspace_id","company_id","programme_id") REFERENCES "public"."programme"("workspace_id","company_id","id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "project" ADD CONSTRAINT "project_programme_fk" FOREIGN KEY ("workspace_id","company_id","programme_id") REFERENCES "public"."programme"("workspace_id","company_id","id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "channel" ADD CONSTRAINT "channel_programme_kind_key" UNIQUE("programme_id","kind");--> statement-breakpoint
ALTER TABLE "invitation" ADD CONSTRAINT "invitation_programme_scope_check" CHECK ("invitation"."programme_ids" is null or ("invitation"."client" and "invitation"."company_id" is not null));--> statement-breakpoint
ALTER TABLE "membership" ADD CONSTRAINT "membership_programme_scope_check" CHECK ("membership"."programme_ids" is null or ("membership"."client" and "membership"."company_id" is not null));--> statement-breakpoint
ALTER TABLE "channel" ADD CONSTRAINT "channel_project_check" CHECK (("channel"."kind" = 'general') = ("channel"."project_id" is null and "channel"."programme_id" is null)
        and ("channel"."kind" = 'general' or not "channel"."is_private")
        and ("channel"."programme_id" is null or ("channel"."kind" = 'client' and "channel"."project_id" is null)));--> statement-breakpoint
ALTER TABLE "document" ADD CONSTRAINT "document_programme_owner_check" CHECK ("document"."programme_id" is null or ("document"."company_id" is not null and "document"."project_id" is null));--> statement-breakpoint
ALTER TABLE "invoice" ADD CONSTRAINT "invoice_programme_owner_check" CHECK ("invoice"."programme_id" is null or ("invoice"."company_id" is not null and "invoice"."project_id" is null));--> statement-breakpoint
ALTER TABLE "project" ADD CONSTRAINT "project_programme_company_check" CHECK ("project"."programme_id" is null or "project"."company_id" is not null);--> statement-breakpoint
-- Grant lookups follow live membership rows so revocation holds for an existing session.
CREATE FUNCTION public.client_programme_allows(member_id uuid, company_id uuid, programme_id uuid)
  RETURNS boolean LANGUAGE sql STABLE SECURITY DEFINER SET search_path = pg_catalog, public AS $$
    SELECT EXISTS (
      SELECT 1 FROM public.membership m
      WHERE m.id = $1 AND m.workspace_id = nullif(current_setting('app.workspace_id', true), '')::uuid
        AND m.client AND m.removed_at IS NULL AND m.company_id = $2
        AND (m.programme_ids IS NULL OR $3 = ANY(m.programme_ids))
        AND ($3 IS NULL OR EXISTS (
          SELECT 1 FROM public.programme p
          WHERE p.workspace_id = m.workspace_id AND p.company_id = $2 AND p.id = $3
        ))
        AND (nullif(current_setting('app.client_company_id', true), '')::uuid IS NULL OR EXISTS (
          SELECT 1 FROM public.membership caller
          WHERE caller.id = nullif(current_setting('app.membership_id', true), '')::uuid
            AND caller.workspace_id = m.workspace_id AND caller.client AND caller.removed_at IS NULL
            AND caller.company_id = $2
            AND caller.company_id = nullif(current_setting('app.client_company_id', true), '')::uuid
            AND (caller.programme_ids IS NULL OR $3 = ANY(caller.programme_ids))
        ))
    )
  $$;
--> statement-breakpoint
CREATE FUNCTION public.client_project_allows(member_id uuid, company_id uuid, project_id uuid)
  RETURNS boolean LANGUAGE sql STABLE SECURITY DEFINER SET search_path = pg_catalog, public AS $$
    SELECT EXISTS (
      SELECT 1 FROM public.project p
      WHERE p.id = $3 AND p.workspace_id = nullif(current_setting('app.workspace_id', true), '')::uuid
        AND p.company_id = $2 AND public.client_programme_allows($1, $2, p.programme_id)
    )
  $$;
--> statement-breakpoint
REVOKE ALL ON FUNCTION public.client_programme_allows(uuid, uuid, uuid), public.client_project_allows(uuid, uuid, uuid) FROM PUBLIC;
--> statement-breakpoint
GRANT EXECUTE ON FUNCTION public.client_programme_allows(uuid, uuid, uuid), public.client_project_allows(uuid, uuid, uuid) TO basewyse_app;
--> statement-breakpoint
GRANT SELECT, INSERT ON "programme" TO basewyse_app;
--> statement-breakpoint
GRANT UPDATE ("name") ON "programme" TO basewyse_app;
--> statement-breakpoint
-- Auth manages memberships and invitations as basewyse_server. Validate their grants even when
-- auth writes outside the current workspace transaction, including when a removed member returns.
CREATE FUNCTION public.check_programme_grants() RETURNS trigger
  LANGUAGE plpgsql SECURITY DEFINER SET search_path = pg_catalog, public AS $$
  BEGIN
    IF NEW.programme_ids IS NOT NULL AND EXISTS (
      SELECT 1 FROM unnest(NEW.programme_ids) AS wanted(id)
      WHERE NOT EXISTS (
        SELECT 1 FROM public.programme p
        WHERE p.workspace_id = NEW.workspace_id AND p.company_id = NEW.company_id AND p.id = wanted.id
      )
    ) THEN
      RAISE EXCEPTION USING ERRCODE = '23514', MESSAGE = 'Programme grants must belong to the member or invitation company';
    END IF;
    RETURN NEW;
  END;
  $$;
--> statement-breakpoint
REVOKE ALL ON FUNCTION public.check_programme_grants() FROM PUBLIC;
--> statement-breakpoint
CREATE TRIGGER membership_programme_grants BEFORE INSERT OR UPDATE OF workspace_id, company_id, programme_ids ON "membership"
  FOR EACH ROW EXECUTE FUNCTION public.check_programme_grants();
--> statement-breakpoint
CREATE TRIGGER invitation_programme_grants BEFORE INSERT OR UPDATE OF workspace_id, company_id, programme_ids ON "invitation"
  FOR EACH ROW EXECUTE FUNCTION public.check_programme_grants();
--> statement-breakpoint
CREATE POLICY "programme_in_workspace" ON "programme" AS PERMISSIVE FOR ALL TO "basewyse_app" USING ("programme"."workspace_id" = nullif(current_setting('app.workspace_id', true), '')::uuid) WITH CHECK ("programme"."workspace_id" = nullif(current_setting('app.workspace_id', true), '')::uuid);--> statement-breakpoint
CREATE POLICY "programme_client" ON "programme" AS RESTRICTIVE FOR ALL TO "basewyse_app" USING ((nullif(current_setting('app.client_company_id', true), '')::uuid is null or ("programme"."company_id" = nullif(current_setting('app.client_company_id', true), '')::uuid and client_programme_allows(nullif(current_setting('app.membership_id', true), '')::uuid, "programme"."company_id", "programme"."id")))) WITH CHECK ((nullif(current_setting('app.client_company_id', true), '')::uuid is null or (false)));--> statement-breakpoint
ALTER POLICY "channel_client" ON "channel" TO basewyse_app USING ((nullif(current_setting('app.client_company_id', true), '')::uuid is null or ("channel"."kind" = 'client' and (exists (select 1 from "project" p where p."id" = "channel"."project_id") or exists (select 1 from "programme" g where g."id" = "channel"."programme_id"))))) WITH CHECK ((nullif(current_setting('app.client_company_id', true), '')::uuid is null or ("channel"."kind" = 'client' and (exists (select 1 from "project" p where p."id" = "channel"."project_id") or exists (select 1 from "programme" g where g."id" = "channel"."programme_id")))));--> statement-breakpoint
ALTER POLICY "document_client" ON "document" TO basewyse_app USING ((nullif(current_setting('app.client_company_id', true), '')::uuid is null or ("document"."company_id" = nullif(current_setting('app.client_company_id', true), '')::uuid and case when "document"."project_id" is null
  then client_programme_allows(nullif(current_setting('app.membership_id', true), '')::uuid, "document"."company_id", "document"."programme_id")
  else client_project_allows(nullif(current_setting('app.membership_id', true), '')::uuid, "document"."company_id", "document"."project_id")
end and "document"."status" not in ('draft', 'in_review')))) WITH CHECK ((nullif(current_setting('app.client_company_id', true), '')::uuid is null or ("document"."company_id" = nullif(current_setting('app.client_company_id', true), '')::uuid and case when "document"."project_id" is null
  then client_programme_allows(nullif(current_setting('app.membership_id', true), '')::uuid, "document"."company_id", "document"."programme_id")
  else client_project_allows(nullif(current_setting('app.membership_id', true), '')::uuid, "document"."company_id", "document"."project_id")
end and "document"."status" not in ('draft', 'in_review'))));--> statement-breakpoint
ALTER POLICY "invoice_client" ON "invoice" TO basewyse_app USING ((nullif(current_setting('app.client_company_id', true), '')::uuid is null or ("invoice"."company_id" = nullif(current_setting('app.client_company_id', true), '')::uuid and case when "invoice"."project_id" is null
  then client_programme_allows(nullif(current_setting('app.membership_id', true), '')::uuid, "invoice"."company_id", "invoice"."programme_id")
  else client_project_allows(nullif(current_setting('app.membership_id', true), '')::uuid, "invoice"."company_id", "invoice"."project_id")
end and "invoice"."number" is not null))) WITH CHECK ((nullif(current_setting('app.client_company_id', true), '')::uuid is null or ("invoice"."company_id" = nullif(current_setting('app.client_company_id', true), '')::uuid and case when "invoice"."project_id" is null
  then client_programme_allows(nullif(current_setting('app.membership_id', true), '')::uuid, "invoice"."company_id", "invoice"."programme_id")
  else client_project_allows(nullif(current_setting('app.membership_id', true), '')::uuid, "invoice"."company_id", "invoice"."project_id")
end and "invoice"."number" is not null)));--> statement-breakpoint
ALTER POLICY "project_client" ON "project" TO basewyse_app USING ((nullif(current_setting('app.client_company_id', true), '')::uuid is null or ("project"."company_id" = nullif(current_setting('app.client_company_id', true), '')::uuid and client_programme_allows(nullif(current_setting('app.membership_id', true), '')::uuid, "project"."company_id", "project"."programme_id")))) WITH CHECK ((nullif(current_setting('app.client_company_id', true), '')::uuid is null or ("project"."company_id" = nullif(current_setting('app.client_company_id', true), '')::uuid and client_programme_allows(nullif(current_setting('app.membership_id', true), '')::uuid, "project"."company_id", "project"."programme_id"))));
--> statement-breakpoint
ALTER POLICY "approval_client" ON "approval" TO basewyse_app USING ((nullif(current_setting('app.client_company_id', true), '')::uuid is null or ("approval"."approver_id" = nullif(current_setting('app.membership_id', true), '')::uuid and exists (select 1 from "project" p where p."id" = "approval"."project_id")))) WITH CHECK ((nullif(current_setting('app.client_company_id', true), '')::uuid is null or ("approval"."approver_id" = nullif(current_setting('app.membership_id', true), '')::uuid and exists (select 1 from "project" p where p."id" = "approval"."project_id"))));
--> statement-breakpoint
ALTER TABLE "project" ADD CONSTRAINT "project_workspace_company_id_key" UNIQUE("workspace_id","company_id","id");
--> statement-breakpoint
-- Keep historical inconsistencies hidden instead of failing upgrade or reassigning records.
ALTER TABLE "document" ADD CONSTRAINT "document_project_company_fk" FOREIGN KEY ("workspace_id","company_id","project_id") REFERENCES "public"."project"("workspace_id","company_id","id") ON DELETE no action ON UPDATE no action NOT VALID;
--> statement-breakpoint
ALTER TABLE "invoice" ADD CONSTRAINT "invoice_project_company_fk" FOREIGN KEY ("workspace_id","company_id","project_id") REFERENCES "public"."project"("workspace_id","company_id","id") ON DELETE no action ON UPDATE no action NOT VALID;
--> statement-breakpoint
CREATE OR REPLACE FUNCTION invoice_frozen_once_sent() RETURNS trigger LANGUAGE plpgsql AS $$
BEGIN
  IF OLD.status = 'void' THEN
    RAISE EXCEPTION 'invoice % is void and never changes', OLD.id USING ERRCODE = 'check_violation';
  END IF;
  IF OLD.status = 'sent' AND (
    NEW.status = 'draft'
    OR NEW.number IS DISTINCT FROM OLD.number
    OR NEW.company_id IS DISTINCT FROM OLD.company_id
    OR NEW.project_id IS DISTINCT FROM OLD.project_id
    OR NEW.programme_id IS DISTINCT FROM OLD.programme_id
    OR NEW.currency IS DISTINCT FROM OLD.currency
    OR NEW.issued_on IS DISTINCT FROM OLD.issued_on
    OR NEW.due_on IS DISTINCT FROM OLD.due_on
    OR NEW.total_minor IS DISTINCT FROM OLD.total_minor
    OR NEW.notes IS DISTINCT FROM OLD.notes
  ) THEN
    RAISE EXCEPTION 'invoice % was sent, so it is voided and cloned, never edited', OLD.id
      USING ERRCODE = 'check_violation';
  END IF;
  RETURN NEW;
END $$;
