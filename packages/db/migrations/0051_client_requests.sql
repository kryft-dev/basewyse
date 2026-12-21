-- Check the current assignment without exposing contacts or their email to the portal role.
CREATE FUNCTION public.client_request_recipient_allows(
  member_id uuid, for_company_id uuid, for_project_id uuid, for_contact_id uuid
) RETURNS boolean
  LANGUAGE sql STABLE SECURITY DEFINER SET search_path = pg_catalog, public AS $$
    SELECT EXISTS (
      SELECT 1
        FROM public.membership m
        JOIN public."user" u ON u.id = m.user_id
        JOIN public.contact c ON c.workspace_id = m.workspace_id AND c.company_id = m.company_id
        WHERE m.workspace_id = nullif(current_setting('app.workspace_id', true), '')::uuid
          AND m.id = member_id AND m.client AND m.removed_at IS NULL
          AND c.id = for_contact_id AND c.company_id = for_company_id AND c.active
          AND c.email = lower(u.email)
          AND public.member_holds(m.id, ARRAY['portal.projects']::text[])
          AND public.member_holds(m.id, ARRAY['portal.requests']::text[])
          AND CASE WHEN for_project_id IS NULL
            THEN public.client_programme_allows(m.id, c.company_id, NULL)
            ELSE public.client_project_allows(m.id, c.company_id, for_project_id)
          END
    )
  $$;
--> statement-breakpoint
REVOKE ALL ON FUNCTION public.client_request_recipient_allows(uuid, uuid, uuid, uuid) FROM PUBLIC;
--> statement-breakpoint
GRANT EXECUTE ON FUNCTION public.client_request_recipient_allows(uuid, uuid, uuid, uuid) TO basewyse_app;
--> statement-breakpoint
CREATE TABLE "client_request" (
	"id" uuid PRIMARY KEY DEFAULT pg_catalog.gen_random_uuid() NOT NULL,
	"workspace_id" uuid NOT NULL,
	"company_id" uuid NOT NULL,
	"project_id" uuid,
	"contact_id" uuid NOT NULL,
	"contact_name" text NOT NULL,
	"owner_id" uuid NOT NULL,
	"title" text NOT NULL,
	"description" text DEFAULT '' NOT NULL,
	"due_on" date,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"resolved_at" timestamp with time zone,
	CONSTRAINT "client_request_workspace_id_key" UNIQUE("workspace_id","id"),
	CONSTRAINT "client_request_title_check" CHECK (length(trim("client_request"."title")) between 1 and 200),
	CONSTRAINT "client_request_description_check" CHECK (length("client_request"."description") <= 5000)
);
--> statement-breakpoint
ALTER TABLE "client_request" ENABLE ROW LEVEL SECURITY;--> statement-breakpoint
CREATE TABLE "client_request_private" (
	"request_id" uuid PRIMARY KEY NOT NULL,
	"workspace_id" uuid NOT NULL,
	"notes" text NOT NULL,
	CONSTRAINT "client_request_private_notes_check" CHECK (length("client_request_private"."notes") <= 5000)
);
--> statement-breakpoint
ALTER TABLE "client_request_private" ENABLE ROW LEVEL SECURITY;--> statement-breakpoint
CREATE TABLE "client_request_reminder" (
	"id" uuid PRIMARY KEY DEFAULT pg_catalog.gen_random_uuid() NOT NULL,
	"workspace_id" uuid NOT NULL,
	"request_id" uuid NOT NULL,
	"day" date DEFAULT (now() at time zone 'UTC')::date NOT NULL,
	"status" text DEFAULT 'queued' NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"next_attempt_at" timestamp with time zone DEFAULT now() NOT NULL,
	"sent_at" timestamp with time zone,
	CONSTRAINT "client_request_reminder_day_key" UNIQUE("workspace_id","request_id","day"),
	CONSTRAINT "client_request_reminder_status_check" CHECK ("client_request_reminder"."status" in ('queued', 'sending', 'sent', 'failed', 'unconfirmed', 'skipped')),
	CONSTRAINT "client_request_reminder_sent_check" CHECK (("client_request_reminder"."sent_at" is not null) = ("client_request_reminder"."status" = 'sent'))
);
--> statement-breakpoint
ALTER TABLE "client_request_reminder" ENABLE ROW LEVEL SECURITY;--> statement-breakpoint
ALTER TABLE "client_request" ADD CONSTRAINT "client_request_workspace_id_workspace_id_fk" FOREIGN KEY ("workspace_id") REFERENCES "public"."workspace"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "client_request" ADD CONSTRAINT "client_request_company_fk" FOREIGN KEY ("workspace_id","company_id") REFERENCES "public"."company"("workspace_id","id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "client_request" ADD CONSTRAINT "client_request_project_fk" FOREIGN KEY ("workspace_id","company_id","project_id") REFERENCES "public"."project"("workspace_id","company_id","id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "client_request" ADD CONSTRAINT "client_request_contact_fk" FOREIGN KEY ("workspace_id","company_id","contact_id") REFERENCES "public"."contact"("workspace_id","company_id","id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "client_request" ADD CONSTRAINT "client_request_owner_fk" FOREIGN KEY ("workspace_id","owner_id") REFERENCES "public"."membership"("workspace_id","id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "client_request_private" ADD CONSTRAINT "client_request_private_workspace_id_workspace_id_fk" FOREIGN KEY ("workspace_id") REFERENCES "public"."workspace"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "client_request_private" ADD CONSTRAINT "client_request_private_request_fk" FOREIGN KEY ("workspace_id","request_id") REFERENCES "public"."client_request"("workspace_id","id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "client_request_reminder" ADD CONSTRAINT "client_request_reminder_workspace_id_workspace_id_fk" FOREIGN KEY ("workspace_id") REFERENCES "public"."workspace"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "client_request_reminder" ADD CONSTRAINT "client_request_reminder_request_fk" FOREIGN KEY ("workspace_id","request_id") REFERENCES "public"."client_request"("workspace_id","id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
CREATE INDEX "client_request_open_idx" ON "client_request" USING btree ("workspace_id","company_id","project_id","created_at") WHERE "client_request"."resolved_at" is null;--> statement-breakpoint
CREATE INDEX "client_request_reminder_pending_idx" ON "client_request_reminder" USING btree ("next_attempt_at","workspace_id") WHERE "client_request_reminder"."status" in ('queued', 'sending');--> statement-breakpoint
CREATE POLICY "client_request_in_workspace" ON "client_request" AS PERMISSIVE FOR ALL TO "basewyse_app" USING ("client_request"."workspace_id" = nullif(current_setting('app.workspace_id', true), '')::uuid) WITH CHECK ("client_request"."workspace_id" = nullif(current_setting('app.workspace_id', true), '')::uuid);--> statement-breakpoint
CREATE POLICY "client_request_client" ON "client_request" AS RESTRICTIVE FOR ALL TO "basewyse_app" USING ((nullif(current_setting('app.client_company_id', true), '')::uuid is null or ("client_request"."company_id" = nullif(current_setting('app.client_company_id', true), '')::uuid and "client_request"."owner_id" = nullif(current_setting('app.membership_id', true), '')::uuid
        and client_request_recipient_allows("client_request"."owner_id", "client_request"."company_id", "client_request"."project_id", "client_request"."contact_id")))) WITH CHECK ((nullif(current_setting('app.client_company_id', true), '')::uuid is null or ("client_request"."company_id" = nullif(current_setting('app.client_company_id', true), '')::uuid and "client_request"."owner_id" = nullif(current_setting('app.membership_id', true), '')::uuid
        and client_request_recipient_allows("client_request"."owner_id", "client_request"."company_id", "client_request"."project_id", "client_request"."contact_id"))));--> statement-breakpoint
CREATE POLICY "client_request_staff" ON "client_request" AS RESTRICTIVE FOR ALL TO "basewyse_app" USING ((nullif(current_setting('app.client_company_id', true), '')::uuid is not null or (case when "client_request"."project_id" is null then
        (member_holds(nullif(current_setting('app.membership_id', true), '')::uuid, array['company.view.all']::text[])
          or (nullif(current_setting('app.membership_id', true), '')::uuid is null and coalesce(current_setting('app.scope.projects', true), '') = 'all'))
      else coalesce(current_setting('app.scope.projects', true), '') = 'all'
        or (coalesce(current_setting('app.scope.projects', true), '') = 'member' and staff_on_project("client_request"."project_id"))
      end))) WITH CHECK ((nullif(current_setting('app.client_company_id', true), '')::uuid is not null or (case when "client_request"."project_id" is null then
        (member_holds(nullif(current_setting('app.membership_id', true), '')::uuid, array['company.view.all']::text[])
          or (nullif(current_setting('app.membership_id', true), '')::uuid is null and coalesce(current_setting('app.scope.projects', true), '') = 'all'))
      else coalesce(current_setting('app.scope.projects', true), '') = 'all'
        or (coalesce(current_setting('app.scope.projects', true), '') = 'member' and staff_on_project("client_request"."project_id"))
      end)));--> statement-breakpoint
CREATE POLICY "client_request_private_in_workspace" ON "client_request_private" AS PERMISSIVE FOR ALL TO "basewyse_app" USING ("client_request_private"."workspace_id" = nullif(current_setting('app.workspace_id', true), '')::uuid) WITH CHECK ("client_request_private"."workspace_id" = nullif(current_setting('app.workspace_id', true), '')::uuid);--> statement-breakpoint
CREATE POLICY "client_request_private_client" ON "client_request_private" AS RESTRICTIVE FOR ALL TO "basewyse_app" USING ((nullif(current_setting('app.client_company_id', true), '')::uuid is null or (false))) WITH CHECK ((nullif(current_setting('app.client_company_id', true), '')::uuid is null or (false)));--> statement-breakpoint
CREATE POLICY "client_request_private_staff" ON "client_request_private" AS RESTRICTIVE FOR ALL TO "basewyse_app" USING ((nullif(current_setting('app.client_company_id', true), '')::uuid is not null or (exists (select 1 from "client_request" r where r.id = "client_request_private"."request_id")))) WITH CHECK ((nullif(current_setting('app.client_company_id', true), '')::uuid is not null or (exists (select 1 from "client_request" r where r.id = "client_request_private"."request_id"))));--> statement-breakpoint
CREATE POLICY "client_request_reminder_in_workspace" ON "client_request_reminder" AS PERMISSIVE FOR ALL TO "basewyse_app" USING ("client_request_reminder"."workspace_id" = nullif(current_setting('app.workspace_id', true), '')::uuid) WITH CHECK ("client_request_reminder"."workspace_id" = nullif(current_setting('app.workspace_id', true), '')::uuid);--> statement-breakpoint
CREATE POLICY "client_request_reminder_client" ON "client_request_reminder" AS RESTRICTIVE FOR ALL TO "basewyse_app" USING ((nullif(current_setting('app.client_company_id', true), '')::uuid is null or (false))) WITH CHECK ((nullif(current_setting('app.client_company_id', true), '')::uuid is null or (false)));--> statement-breakpoint
CREATE POLICY "client_request_reminder_staff" ON "client_request_reminder" AS RESTRICTIVE FOR ALL TO "basewyse_app" USING ((nullif(current_setting('app.client_company_id', true), '')::uuid is not null or (exists (select 1 from "client_request" r where r.id = "client_request_reminder"."request_id")))) WITH CHECK ((nullif(current_setting('app.client_company_id', true), '')::uuid is not null or (exists (select 1 from "client_request" r where r.id = "client_request_reminder"."request_id"))));
--> statement-breakpoint
GRANT SELECT, INSERT ON "client_request", "client_request_private", "client_request_reminder" TO basewyse_app;
--> statement-breakpoint
GRANT UPDATE ("resolved_at") ON "client_request" TO basewyse_app;
--> statement-breakpoint
GRANT UPDATE ("status", "next_attempt_at", "sent_at") ON "client_request_reminder" TO basewyse_app;
--> statement-breakpoint
-- Client members can resolve their own request through its policy. Only staff can create it.
CREATE FUNCTION public.client_request_transition() RETURNS trigger
  LANGUAGE plpgsql SET search_path = pg_catalog, public AS $$
BEGIN
  IF TG_OP = 'INSERT' THEN
    IF nullif(current_setting('app.client_company_id', true), '') IS NOT NULL THEN
      RAISE EXCEPTION 'Only the team can create client requests' USING ERRCODE = '42501';
    END IF;
    IF NEW.resolved_at IS NOT NULL THEN
      RAISE EXCEPTION 'New client requests are open' USING ERRCODE = '23514';
    END IF;
  ELSIF OLD.resolved_at IS NOT NULL OR NEW.resolved_at IS NULL THEN
    RAISE EXCEPTION 'A client request may only be resolved once' USING ERRCODE = '23514';
  ELSE
    NEW.resolved_at := now();
  END IF;
  RETURN NEW;
END
  $$;
--> statement-breakpoint
CREATE TRIGGER "client_request_transition" BEFORE INSERT OR UPDATE ON "client_request"
  FOR EACH ROW EXECUTE FUNCTION public.client_request_transition();
--> statement-breakpoint
-- The worker discovers runnable workspaces without reading requests or recipients outside RLS.
CREATE FUNCTION public.client_request_reminder_workspaces() RETURNS TABLE (workspace_id uuid)
  LANGUAGE sql STABLE SECURITY DEFINER SET search_path = pg_catalog, public AS $$
    SELECT r.workspace_id
      FROM public.client_request_reminder r
      WHERE r.status IN ('queued', 'sending') AND r.next_attempt_at <= now()
      GROUP BY r.workspace_id
      ORDER BY min(r.next_attempt_at), r.workspace_id
      LIMIT 50
  $$;
--> statement-breakpoint
REVOKE ALL ON FUNCTION public.client_request_reminder_workspaces() FROM PUBLIC;
--> statement-breakpoint
GRANT EXECUTE ON FUNCTION public.client_request_reminder_workspaces() TO basewyse_server;
--> statement-breakpoint
-- Extend only unchanged action-capable client presets. Workspace-customized roles stay as set.
WITH contributor(permissions) AS (
  VALUES (ARRAY['portal.projects', 'portal.invoices.view', 'portal.files.view', 'portal.channel',
    'portal.files.upload', 'portal.tasks', 'portal.approvals', 'portal.documents.view']::text[])
), administrator(permissions) AS (
  SELECT permissions || ARRAY['portal.invoices.pay', 'portal.documents.sign', 'portal.people.invite']
    FROM contributor
), presets(preset, name, description, permissions) AS (
  SELECT 'client_contributor', 'Client contributor', 'Also talks in the client channel and uploads files.', permissions
    FROM contributor
  UNION ALL
  SELECT 'client_admin', 'Client admin', 'Also signs documents, pays invoices and invites colleagues.', permissions
    FROM administrator
  UNION ALL
  SELECT 'agency_partner', 'Agency partner', 'Another agency sending work: a client admin who also sees quotes and work orders.',
    permissions || ARRAY['portal.quotes.view'] FROM administrator
)
UPDATE public.role r
  SET permissions = array_append(r.permissions, 'portal.requests'), updated_at = now()
  FROM presets p
  WHERE r.client AND r.preset = p.preset AND r.name = p.name AND r.description = p.description
    AND cardinality(r.permissions) = cardinality(p.permissions) AND r.permissions @> p.permissions;
