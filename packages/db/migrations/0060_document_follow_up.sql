CREATE TABLE "document_reminder" (
	"id" uuid PRIMARY KEY DEFAULT pg_catalog.gen_random_uuid() NOT NULL,
	"workspace_id" uuid NOT NULL,
	"document_id" uuid NOT NULL,
	"version_id" uuid NOT NULL,
	"recipient_id" uuid NOT NULL,
	"signing_started_at" timestamp with time zone NOT NULL,
	"sent_day" date NOT NULL,
	"status" text DEFAULT 'queued' NOT NULL,
	"next_attempt_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "document_reminder_daily_key" UNIQUE("version_id","recipient_id","sent_day"),
	CONSTRAINT "document_reminder_status_check" CHECK ("document_reminder"."status" in ('queued', 'sending', 'sent', 'skipped', 'failed', 'unconfirmed'))
);
--> statement-breakpoint
ALTER TABLE "document_reminder" ENABLE ROW LEVEL SECURITY;--> statement-breakpoint
ALTER TABLE "document_comment" ADD COLUMN "anchor" jsonb;--> statement-breakpoint
ALTER TABLE "document_reminder" ADD CONSTRAINT "document_reminder_workspace_id_workspace_id_fk" FOREIGN KEY ("workspace_id") REFERENCES "public"."workspace"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "document_reminder" ADD CONSTRAINT "document_reminder_document_fk" FOREIGN KEY ("workspace_id","document_id") REFERENCES "public"."document"("workspace_id","id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "document_reminder" ADD CONSTRAINT "document_reminder_version_fk" FOREIGN KEY ("workspace_id","version_id") REFERENCES "public"."document_version"("workspace_id","id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "document_reminder" ADD CONSTRAINT "document_reminder_recipient_fk" FOREIGN KEY ("workspace_id","recipient_id") REFERENCES "public"."membership"("workspace_id","id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
CREATE INDEX "document_reminder_pending_idx" ON "document_reminder" USING btree ("workspace_id","next_attempt_at","id") WHERE "document_reminder"."status" in ('queued', 'sending');--> statement-breakpoint
CREATE INDEX "document_due_expiry_idx" ON "document" USING btree ("expires_on","workspace_id") WHERE "document"."expires_on" is not null and "document"."status" in ('sent', 'partly_signed', 'executed');--> statement-breakpoint
CREATE POLICY "document_reminder_in_workspace" ON "document_reminder" AS PERMISSIVE FOR ALL TO "basewyse_app" USING ("document_reminder"."workspace_id" = nullif(current_setting('app.workspace_id', true), '')::uuid) WITH CHECK ("document_reminder"."workspace_id" = nullif(current_setting('app.workspace_id', true), '')::uuid);--> statement-breakpoint
CREATE POLICY "document_reminder_client" ON "document_reminder" AS RESTRICTIVE FOR ALL TO "basewyse_app" USING ((nullif(current_setting('app.client_company_id', true), '')::uuid is null or (false))) WITH CHECK ((nullif(current_setting('app.client_company_id', true), '')::uuid is null or (false)));--> statement-breakpoint
CREATE POLICY "document_reminder_staff" ON "document_reminder" AS RESTRICTIVE FOR ALL TO "basewyse_app" USING ((nullif(current_setting('app.client_company_id', true), '')::uuid is not null or (exists (select 1 from "document" d where d."id" = "document_reminder"."document_id")))) WITH CHECK ((nullif(current_setting('app.client_company_id', true), '')::uuid is not null or (exists (select 1 from "document" d where d."id" = "document_reminder"."document_id"))));
--> statement-breakpoint
GRANT SELECT, INSERT, UPDATE ON public.document_reminder TO basewyse_app;
--> statement-breakpoint
-- The worker discovers workspaces without reading any document or signer outside RLS.
CREATE FUNCTION public.document_follow_up_workspaces(expiry_day date)
  RETURNS TABLE (workspace_id uuid)
  LANGUAGE sql STABLE SECURITY DEFINER SET search_path = pg_catalog, public AS $$
    SELECT r.workspace_id
      FROM public.document_reminder r
      WHERE r.status IN ('queued', 'sending') AND r.next_attempt_at <= now()
    UNION
    SELECT d.workspace_id
      FROM public.document d
      WHERE d.status IN ('sent', 'partly_signed', 'executed') AND d.expires_on < expiry_day
  $$;
--> statement-breakpoint
REVOKE ALL ON FUNCTION public.document_follow_up_workspaces(date) FROM PUBLIC;
--> statement-breakpoint
GRANT EXECUTE ON FUNCTION public.document_follow_up_workspaces(date) TO basewyse_server;
