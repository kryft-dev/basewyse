CREATE TABLE "sales_source" (
	"id" uuid PRIMARY KEY DEFAULT pg_catalog.gen_random_uuid() NOT NULL,
	"workspace_id" uuid NOT NULL,
	"name" text NOT NULL,
	"kind" text NOT NULL,
	"company_id" uuid,
	"position" integer DEFAULT 0 NOT NULL,
	"archived_at" timestamp with time zone,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "sales_source_workspace_id_key" UNIQUE("workspace_id","id"),
	CONSTRAINT "sales_source_kind_check" CHECK ("sales_source"."kind" in ('platform', 'outreach', 'warm', 'referral', 'partner', 'other')),
	CONSTRAINT "sales_source_name_check" CHECK (length("sales_source"."name") between 1 and 80),
	CONSTRAINT "sales_source_partner_check" CHECK ("sales_source"."company_id" is null or "sales_source"."kind" = 'partner')
);
--> statement-breakpoint
ALTER TABLE "sales_source" ENABLE ROW LEVEL SECURITY;--> statement-breakpoint
ALTER TABLE "deal" ADD COLUMN "source_id" uuid;--> statement-breakpoint
ALTER TABLE "sales_source" ADD CONSTRAINT "sales_source_workspace_id_workspace_id_fk" FOREIGN KEY ("workspace_id") REFERENCES "public"."workspace"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "sales_source" ADD CONSTRAINT "sales_source_company_fk" FOREIGN KEY ("workspace_id","company_id") REFERENCES "public"."company"("workspace_id","id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "deal" ADD CONSTRAINT "deal_source_fk" FOREIGN KEY ("workspace_id","source_id") REFERENCES "public"."sales_source"("workspace_id","id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
CREATE POLICY "sales_source_in_workspace" ON "sales_source" AS PERMISSIVE FOR ALL TO "basewyse_app" USING ("sales_source"."workspace_id" = nullif(current_setting('app.workspace_id', true), '')::uuid) WITH CHECK ("sales_source"."workspace_id" = nullif(current_setting('app.workspace_id', true), '')::uuid);--> statement-breakpoint
CREATE POLICY "sales_source_client" ON "sales_source" AS RESTRICTIVE FOR ALL TO "basewyse_app" USING ((nullif(current_setting('app.client_company_id', true), '')::uuid is null or (false))) WITH CHECK ((nullif(current_setting('app.client_company_id', true), '')::uuid is null or (false)));--> statement-breakpoint
-- Written by hand from here: the default sources join the defaults every workspace starts with.
CREATE OR REPLACE FUNCTION seed_sales_defaults(ws uuid) RETURNS void
  LANGUAGE plpgsql SECURITY DEFINER SET search_path = pg_catalog, public AS $$
BEGIN
  IF NOT EXISTS (SELECT 1 FROM pipeline_stage WHERE workspace_id = ws) THEN
    INSERT INTO pipeline_stage (workspace_id, name, kind, probability, position) VALUES
      (ws, 'Researched', 'open', 5, 0),
      (ws, 'Contacted', 'open', 10, 1),
      (ws, 'Replied', 'open', 20, 2),
      (ws, 'Call booked', 'open', 35, 3),
      (ws, 'Proposal sent', 'open', 50, 4),
      (ws, 'Contract sent', 'open', 75, 5),
      (ws, 'Won', 'won', 100, 6),
      (ws, 'Lost', 'lost', 0, 7);
  END IF;
  IF NOT EXISTS (SELECT 1 FROM lost_reason WHERE workspace_id = ws) THEN
    INSERT INTO lost_reason (workspace_id, name, position) VALUES
      (ws, 'No budget', 0),
      (ws, 'Chose someone else', 1),
      (ws, 'Went quiet', 2),
      (ws, 'Not a fit', 3),
      (ws, 'Bad timing', 4),
      (ws, 'Other', 5);
  END IF;
  IF NOT EXISTS (SELECT 1 FROM sales_source WHERE workspace_id = ws) THEN
    INSERT INTO sales_source (workspace_id, name, kind, position) VALUES
      (ws, 'Upwork', 'platform', 0),
      (ws, 'Other platform', 'platform', 1),
      (ws, 'Hand-written outreach', 'outreach', 2),
      (ws, 'Warm network', 'warm', 3),
      (ws, 'Referral', 'referral', 4);
  END IF;
END $$;--> statement-breakpoint
REVOKE ALL ON FUNCTION seed_sales_defaults(uuid) FROM PUBLIC;--> statement-breakpoint
SELECT seed_sales_defaults(id) FROM "workspace";--> statement-breakpoint
GRANT SELECT, INSERT, UPDATE ON "sales_source" TO basewyse_app;
