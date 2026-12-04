CREATE TABLE "deal_stage_log" (
	"id" uuid PRIMARY KEY DEFAULT pg_catalog.gen_random_uuid() NOT NULL,
	"workspace_id" uuid NOT NULL,
	"deal_id" uuid NOT NULL,
	"stage_id" uuid NOT NULL,
	"at" timestamp with time zone DEFAULT now() NOT NULL
);
--> statement-breakpoint
ALTER TABLE "deal_stage_log" ENABLE ROW LEVEL SECURITY;--> statement-breakpoint
ALTER TABLE "deal_stage_log" ADD CONSTRAINT "deal_stage_log_workspace_id_workspace_id_fk" FOREIGN KEY ("workspace_id") REFERENCES "public"."workspace"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "deal_stage_log" ADD CONSTRAINT "deal_stage_log_stage_fk" FOREIGN KEY ("workspace_id","stage_id") REFERENCES "public"."pipeline_stage"("workspace_id","id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
CREATE INDEX "deal_stage_log_deal_idx" ON "deal_stage_log" USING btree ("workspace_id","deal_id","at");--> statement-breakpoint
CREATE INDEX "deal_stage_log_stage_idx" ON "deal_stage_log" USING btree ("workspace_id","stage_id");--> statement-breakpoint
CREATE POLICY "deal_stage_log_in_workspace" ON "deal_stage_log" AS PERMISSIVE FOR ALL TO "basewyse_app" USING ("deal_stage_log"."workspace_id" = nullif(current_setting('app.workspace_id', true), '')::uuid) WITH CHECK ("deal_stage_log"."workspace_id" = nullif(current_setting('app.workspace_id', true), '')::uuid);--> statement-breakpoint
CREATE POLICY "deal_stage_log_client" ON "deal_stage_log" AS RESTRICTIVE FOR ALL TO "basewyse_app" USING ((nullif(current_setting('app.client_company_id', true), '')::uuid is null or (false))) WITH CHECK ((nullif(current_setting('app.client_company_id', true), '')::uuid is null or (false)));--> statement-breakpoint
CREATE POLICY "deal_stage_log_staff" ON "deal_stage_log" AS RESTRICTIVE FOR ALL TO "basewyse_app" USING ((nullif(current_setting('app.client_company_id', true), '')::uuid is not null or (exists (select 1 from "deal" d where d."id" = "deal_stage_log"."deal_id")))) WITH CHECK ((nullif(current_setting('app.client_company_id', true), '')::uuid is not null or (exists (select 1 from "deal" d where d."id" = "deal_stage_log"."deal_id"))));--> statement-breakpoint
-- Written by hand from here. The deal's foreign key to its log is left out on purpose: the log
-- outlives nothing, and deals are never deleted but with their workspace.
CREATE FUNCTION deal_stage_logged() RETURNS trigger
  LANGUAGE plpgsql SECURITY DEFINER SET search_path = pg_catalog, public AS $$
BEGIN
  IF TG_OP = 'INSERT' OR NEW.stage_id IS DISTINCT FROM OLD.stage_id THEN
    INSERT INTO deal_stage_log (workspace_id, deal_id, stage_id) VALUES (NEW.workspace_id, NEW.id, NEW.stage_id);
  END IF;
  RETURN NEW;
END $$;--> statement-breakpoint
CREATE TRIGGER deal_stage_logged AFTER INSERT OR UPDATE OF stage_id ON "deal"
  FOR EACH ROW EXECUTE FUNCTION deal_stage_logged();--> statement-breakpoint
INSERT INTO deal_stage_log (workspace_id, deal_id, stage_id, at)
  SELECT workspace_id, id, stage_id, created_at FROM "deal";--> statement-breakpoint
GRANT SELECT ON "deal_stage_log" TO basewyse_app;
