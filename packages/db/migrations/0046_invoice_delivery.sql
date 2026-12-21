CREATE TABLE "invoice_delivery" (
	"id" uuid PRIMARY KEY DEFAULT pg_catalog.gen_random_uuid() NOT NULL,
	"workspace_id" uuid NOT NULL,
	"invoice_id" uuid NOT NULL,
	"recipient" text,
	"status" text NOT NULL,
	"next_attempt_at" timestamp with time zone DEFAULT now() NOT NULL,
	"sent_at" timestamp with time zone,
	CONSTRAINT "invoice_delivery_recipient_key" UNIQUE NULLS NOT DISTINCT("workspace_id","invoice_id","recipient"),
	CONSTRAINT "invoice_delivery_status_check" CHECK ("invoice_delivery"."status" in ('queued', 'sending', 'sent', 'failed', 'unconfirmed', 'skipped', 'no_recipients')),
	CONSTRAINT "invoice_delivery_recipient_check" CHECK (("invoice_delivery"."recipient" is null) = ("invoice_delivery"."status" = 'no_recipients')),
	CONSTRAINT "invoice_delivery_sent_check" CHECK (("invoice_delivery"."sent_at" is not null) = ("invoice_delivery"."status" = 'sent'))
);
--> statement-breakpoint
ALTER TABLE "invoice_delivery" ENABLE ROW LEVEL SECURITY;--> statement-breakpoint
CREATE TABLE "invoice_first_view" (
	"workspace_id" uuid NOT NULL,
	"invoice_id" uuid NOT NULL,
	"viewed_by_id" uuid NOT NULL,
	"viewed_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "invoice_first_view_pkey" PRIMARY KEY("workspace_id","invoice_id")
);
--> statement-breakpoint
ALTER TABLE "invoice_first_view" ENABLE ROW LEVEL SECURITY;--> statement-breakpoint
ALTER TABLE "invoice_delivery" ADD CONSTRAINT "invoice_delivery_workspace_id_workspace_id_fk" FOREIGN KEY ("workspace_id") REFERENCES "public"."workspace"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "invoice_delivery" ADD CONSTRAINT "invoice_delivery_invoice_fk" FOREIGN KEY ("workspace_id","invoice_id") REFERENCES "public"."invoice"("workspace_id","id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "invoice_first_view" ADD CONSTRAINT "invoice_first_view_workspace_id_workspace_id_fk" FOREIGN KEY ("workspace_id") REFERENCES "public"."workspace"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "invoice_first_view" ADD CONSTRAINT "invoice_first_view_invoice_fk" FOREIGN KEY ("workspace_id","invoice_id") REFERENCES "public"."invoice"("workspace_id","id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "invoice_first_view" ADD CONSTRAINT "invoice_first_view_viewed_by_fk" FOREIGN KEY ("workspace_id","viewed_by_id") REFERENCES "public"."membership"("workspace_id","id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
CREATE INDEX "invoice_delivery_runnable_idx" ON "invoice_delivery" USING btree ("next_attempt_at","workspace_id") WHERE "invoice_delivery"."status" in ('queued', 'sending');--> statement-breakpoint
CREATE POLICY "invoice_delivery_in_workspace" ON "invoice_delivery" AS PERMISSIVE FOR ALL TO "basewyse_app" USING ("invoice_delivery"."workspace_id" = nullif(current_setting('app.workspace_id', true), '')::uuid) WITH CHECK ("invoice_delivery"."workspace_id" = nullif(current_setting('app.workspace_id', true), '')::uuid);--> statement-breakpoint
CREATE POLICY "invoice_delivery_client" ON "invoice_delivery" AS RESTRICTIVE FOR ALL TO "basewyse_app" USING ((nullif(current_setting('app.client_company_id', true), '')::uuid is null or (false))) WITH CHECK ((nullif(current_setting('app.client_company_id', true), '')::uuid is null or (false)));--> statement-breakpoint
CREATE POLICY "invoice_delivery_staff" ON "invoice_delivery" AS RESTRICTIVE FOR ALL TO "basewyse_app" USING ((nullif(current_setting('app.client_company_id', true), '')::uuid is not null or (exists (select 1 from "invoice" i where i."id" = "invoice_delivery"."invoice_id")))) WITH CHECK ((nullif(current_setting('app.client_company_id', true), '')::uuid is not null or (exists (select 1 from "invoice" i where i."id" = "invoice_delivery"."invoice_id"))));--> statement-breakpoint
CREATE POLICY "invoice_first_view_in_workspace" ON "invoice_first_view" AS PERMISSIVE FOR ALL TO "basewyse_app" USING ("invoice_first_view"."workspace_id" = nullif(current_setting('app.workspace_id', true), '')::uuid) WITH CHECK ("invoice_first_view"."workspace_id" = nullif(current_setting('app.workspace_id', true), '')::uuid);--> statement-breakpoint
CREATE POLICY "invoice_first_view_client" ON "invoice_first_view" AS RESTRICTIVE FOR ALL TO "basewyse_app" USING ((nullif(current_setting('app.client_company_id', true), '')::uuid is null or (exists (select 1 from "invoice" i where i."id" = "invoice_first_view"."invoice_id")))) WITH CHECK ((nullif(current_setting('app.client_company_id', true), '')::uuid is null or (exists (select 1 from "invoice" i where i."id" = "invoice_first_view"."invoice_id"))));--> statement-breakpoint
CREATE POLICY "invoice_first_view_staff" ON "invoice_first_view" AS RESTRICTIVE FOR ALL TO "basewyse_app" USING ((nullif(current_setting('app.client_company_id', true), '')::uuid is not null or (exists (select 1 from "invoice" i where i."id" = "invoice_first_view"."invoice_id")))) WITH CHECK ((nullif(current_setting('app.client_company_id', true), '')::uuid is not null or (false)));--> statement-breakpoint
CREATE POLICY "invoice_first_view_actor" ON "invoice_first_view" AS RESTRICTIVE FOR INSERT TO "basewyse_app" WITH CHECK ("invoice_first_view"."viewed_by_id" = nullif(current_setting('app.membership_id', true), '')::uuid
        and member_holds("invoice_first_view"."viewed_by_id", array['portal.invoices.view']::text[])
        and exists (
          select 1 from "membership" m
          where m."id" = "invoice_first_view"."viewed_by_id" and m."client" and m."removed_at" is null
            and m."company_id" = nullif(current_setting('app.client_company_id', true), '')::uuid
        ));
--> statement-breakpoint
GRANT SELECT, INSERT ON "invoice_delivery" TO basewyse_app;
--> statement-breakpoint
GRANT UPDATE ("status", "next_attempt_at", "sent_at") ON "invoice_delivery" TO basewyse_app;
--> statement-breakpoint
GRANT SELECT, INSERT ON "invoice_first_view" TO basewyse_app;
--> statement-breakpoint
-- The worker discovers which workspaces have committed jobs without reading any recipient or
-- invoice outside a workspace transaction.
CREATE FUNCTION public.invoice_delivery_workspaces() RETURNS TABLE (workspace_id uuid)
  LANGUAGE sql STABLE SECURITY DEFINER SET search_path = pg_catalog, public AS $$
    SELECT d.workspace_id
      FROM public.invoice_delivery d
      WHERE d.status IN ('queued', 'sending') AND d.next_attempt_at <= now()
      GROUP BY d.workspace_id
      ORDER BY min(d.next_attempt_at), d.workspace_id
      LIMIT 50
  $$;
--> statement-breakpoint
REVOKE ALL ON FUNCTION public.invoice_delivery_workspaces() FROM PUBLIC;
--> statement-breakpoint
GRANT EXECUTE ON FUNCTION public.invoice_delivery_workspaces() TO basewyse_server;
