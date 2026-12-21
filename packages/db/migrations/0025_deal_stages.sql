CREATE TABLE "lost_reason" (
	"id" uuid PRIMARY KEY DEFAULT pg_catalog.gen_random_uuid() NOT NULL,
	"workspace_id" uuid NOT NULL,
	"name" text NOT NULL,
	"position" integer DEFAULT 0 NOT NULL,
	"archived_at" timestamp with time zone,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "lost_reason_workspace_id_key" UNIQUE("workspace_id","id"),
	CONSTRAINT "lost_reason_name_check" CHECK (length("lost_reason"."name") between 1 and 80)
);
--> statement-breakpoint
ALTER TABLE "lost_reason" ENABLE ROW LEVEL SECURITY;--> statement-breakpoint
CREATE TABLE "pipeline_stage" (
	"id" uuid PRIMARY KEY DEFAULT pg_catalog.gen_random_uuid() NOT NULL,
	"workspace_id" uuid NOT NULL,
	"name" text NOT NULL,
	"kind" text DEFAULT 'open' NOT NULL,
	"probability" integer DEFAULT 10 NOT NULL,
	"position" integer DEFAULT 0 NOT NULL,
	"archived_at" timestamp with time zone,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "pipeline_stage_workspace_id_key" UNIQUE("workspace_id","id"),
	CONSTRAINT "pipeline_stage_workspace_id_kind_key" UNIQUE("workspace_id","id","kind"),
	CONSTRAINT "pipeline_stage_kind_check" CHECK ("pipeline_stage"."kind" in ('open', 'won', 'lost')),
	CONSTRAINT "pipeline_stage_probability_check" CHECK ("pipeline_stage"."probability" between 0 and 100),
	CONSTRAINT "pipeline_stage_name_check" CHECK (length("pipeline_stage"."name") between 1 and 60)
);
--> statement-breakpoint
ALTER TABLE "pipeline_stage" ENABLE ROW LEVEL SECURITY;--> statement-breakpoint
ALTER TABLE "deal" ADD COLUMN "stage_id" uuid;--> statement-breakpoint
ALTER TABLE "deal" ADD COLUMN "outcome" text DEFAULT 'open' NOT NULL;--> statement-breakpoint
ALTER TABLE "deal" ADD COLUMN "lost_reason_id" uuid;--> statement-breakpoint
ALTER TABLE "lost_reason" ADD CONSTRAINT "lost_reason_workspace_id_workspace_id_fk" FOREIGN KEY ("workspace_id") REFERENCES "public"."workspace"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "pipeline_stage" ADD CONSTRAINT "pipeline_stage_workspace_id_workspace_id_fk" FOREIGN KEY ("workspace_id") REFERENCES "public"."workspace"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
CREATE UNIQUE INDEX "pipeline_stage_one_end_idx" ON "pipeline_stage" USING btree ("workspace_id","kind") WHERE "pipeline_stage"."kind" <> 'open';--> statement-breakpoint
CREATE INDEX "pipeline_stage_workspace_idx" ON "pipeline_stage" USING btree ("workspace_id","position");--> statement-breakpoint
ALTER TABLE "deal" ADD CONSTRAINT "deal_stage_fk" FOREIGN KEY ("workspace_id","stage_id","outcome") REFERENCES "public"."pipeline_stage"("workspace_id","id","kind") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "deal" ADD CONSTRAINT "deal_lost_reason_fk" FOREIGN KEY ("workspace_id","lost_reason_id") REFERENCES "public"."lost_reason"("workspace_id","id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
CREATE INDEX "deal_workspace_stage_id_idx" ON "deal" USING btree ("workspace_id","stage_id");--> statement-breakpoint
CREATE POLICY "lost_reason_in_workspace" ON "lost_reason" AS PERMISSIVE FOR ALL TO "basewyse_app" USING ("lost_reason"."workspace_id" = nullif(current_setting('app.workspace_id', true), '')::uuid) WITH CHECK ("lost_reason"."workspace_id" = nullif(current_setting('app.workspace_id', true), '')::uuid);--> statement-breakpoint
CREATE POLICY "lost_reason_client" ON "lost_reason" AS RESTRICTIVE FOR ALL TO "basewyse_app" USING ((nullif(current_setting('app.client_company_id', true), '')::uuid is null or (false))) WITH CHECK ((nullif(current_setting('app.client_company_id', true), '')::uuid is null or (false)));--> statement-breakpoint
CREATE POLICY "pipeline_stage_in_workspace" ON "pipeline_stage" AS PERMISSIVE FOR ALL TO "basewyse_app" USING ("pipeline_stage"."workspace_id" = nullif(current_setting('app.workspace_id', true), '')::uuid) WITH CHECK ("pipeline_stage"."workspace_id" = nullif(current_setting('app.workspace_id', true), '')::uuid);--> statement-breakpoint
CREATE POLICY "pipeline_stage_client" ON "pipeline_stage" AS RESTRICTIVE FOR ALL TO "basewyse_app" USING ((nullif(current_setting('app.client_company_id', true), '')::uuid is null or (false))) WITH CHECK ((nullif(current_setting('app.client_company_id', true), '')::uuid is null or (false)));--> statement-breakpoint
-- Written by hand from here: the defaults every workspace starts with, the move of existing deals
-- off the fixed stages, and the grants.
CREATE FUNCTION seed_sales_defaults(ws uuid) RETURNS void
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
END $$;--> statement-breakpoint
CREATE FUNCTION workspace_sales_defaults() RETURNS trigger
  LANGUAGE plpgsql SECURITY DEFINER SET search_path = pg_catalog, public AS $$
BEGIN
  PERFORM seed_sales_defaults(NEW.id);
  RETURN NEW;
END $$;--> statement-breakpoint
CREATE TRIGGER workspace_sales_defaults AFTER INSERT ON "workspace"
  FOR EACH ROW EXECUTE FUNCTION workspace_sales_defaults();--> statement-breakpoint
SELECT seed_sales_defaults(id) FROM "workspace";--> statement-breakpoint
-- lead, contacted and proposal become Researched, Contacted and Proposal sent; won and lost stay.
UPDATE "deal" d SET
  "stage_id" = s."id",
  "outcome" = s."kind"
FROM "pipeline_stage" s
WHERE s."workspace_id" = d."workspace_id" AND s."name" = CASE d."stage"
  WHEN 'lead' THEN 'Researched'
  WHEN 'contacted' THEN 'Contacted'
  WHEN 'proposal' THEN 'Proposal sent'
  WHEN 'won' THEN 'Won'
  ELSE 'Lost' END;--> statement-breakpoint
ALTER TABLE "deal" ALTER COLUMN "stage_id" SET NOT NULL;--> statement-breakpoint
REVOKE ALL ON FUNCTION seed_sales_defaults(uuid) FROM PUBLIC;--> statement-breakpoint
GRANT SELECT, INSERT, UPDATE, DELETE ON "pipeline_stage", "lost_reason" TO basewyse_app;
