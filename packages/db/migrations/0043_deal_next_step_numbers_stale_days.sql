CREATE TABLE "deal_sequence" (
	"workspace_id" uuid PRIMARY KEY NOT NULL,
	"last" integer DEFAULT 0 NOT NULL
);
--> statement-breakpoint
ALTER TABLE "deal_sequence" ENABLE ROW LEVEL SECURITY;--> statement-breakpoint
-- Edited by hand: existing deals are numbered in the order they were made before the column is
-- required and unique, as task numbers were (0032).
ALTER TABLE "deal" ADD COLUMN "number" integer;--> statement-breakpoint
UPDATE "deal" d SET "number" = n.number FROM (
  SELECT id, row_number() OVER (PARTITION BY workspace_id ORDER BY created_at, id) AS number FROM "deal"
) n WHERE n.id = d.id;--> statement-breakpoint
ALTER TABLE "deal" ALTER COLUMN "number" SET DEFAULT 0;--> statement-breakpoint
ALTER TABLE "deal" ALTER COLUMN "number" SET NOT NULL;--> statement-breakpoint
ALTER TABLE "deal" ADD COLUMN "next_step" text;--> statement-breakpoint
ALTER TABLE "deal" ADD COLUMN "next_step_on" date;--> statement-breakpoint
ALTER TABLE "pipeline_stage" ADD COLUMN "stale_days" integer DEFAULT 14 NOT NULL;--> statement-breakpoint
ALTER TABLE "deal_sequence" ADD CONSTRAINT "deal_sequence_workspace_id_workspace_id_fk" FOREIGN KEY ("workspace_id") REFERENCES "public"."workspace"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "deal" ADD CONSTRAINT "deal_workspace_number_key" UNIQUE("workspace_id","number");--> statement-breakpoint
ALTER TABLE "deal" ADD CONSTRAINT "deal_next_step_check" CHECK ("deal"."next_step" is null or length("deal"."next_step") between 1 and 200);--> statement-breakpoint
ALTER TABLE "pipeline_stage" ADD CONSTRAINT "pipeline_stage_stale_days_check" CHECK ("pipeline_stage"."stale_days" between 1 and 365);--> statement-breakpoint
CREATE POLICY "deal_sequence_in_workspace" ON "deal_sequence" AS PERMISSIVE FOR ALL TO "basewyse_app" USING ("deal_sequence"."workspace_id" = nullif(current_setting('app.workspace_id', true), '')::uuid) WITH CHECK ("deal_sequence"."workspace_id" = nullif(current_setting('app.workspace_id', true), '')::uuid);--> statement-breakpoint
CREATE POLICY "deal_sequence_client" ON "deal_sequence" AS RESTRICTIVE FOR ALL TO "basewyse_app" USING ((nullif(current_setting('app.client_company_id', true), '')::uuid is null or (false))) WITH CHECK ((nullif(current_setting('app.client_company_id', true), '')::uuid is null or (false)));--> statement-breakpoint
-- Written by hand from here. Each workspace's counter starts where its deals end.
INSERT INTO deal_sequence (workspace_id, last)
  SELECT workspace_id, max("number") FROM "deal" GROUP BY workspace_id;--> statement-breakpoint
-- Every new deal takes the next number. The counter's row is locked by the update until the
-- transaction ends, so deals added at the same moment queue for it and never share a number.
CREATE FUNCTION deal_takes_a_number() RETURNS trigger
  LANGUAGE plpgsql SECURITY DEFINER SET search_path = pg_catalog, public AS $$
BEGIN
  INSERT INTO deal_sequence (workspace_id, last) VALUES (NEW.workspace_id, 1)
    ON CONFLICT (workspace_id) DO UPDATE SET last = deal_sequence.last + 1
    RETURNING last INTO NEW."number";
  RETURN NEW;
END $$;--> statement-breakpoint
CREATE TRIGGER deal_takes_a_number BEFORE INSERT ON "deal"
  FOR EACH ROW EXECUTE FUNCTION deal_takes_a_number();--> statement-breakpoint
-- A deal keeps its number.
CREATE FUNCTION deal_keeps_its_number() RETURNS trigger LANGUAGE plpgsql AS $$
BEGIN
  IF NEW."number" IS DISTINCT FROM OLD."number" THEN
    RAISE EXCEPTION 'a deal keeps its number' USING ERRCODE = 'check_violation';
  END IF;
  RETURN NEW;
END $$;--> statement-breakpoint
CREATE TRIGGER deal_keeps_its_number BEFORE UPDATE OF "number" ON "deal"
  FOR EACH ROW EXECUTE FUNCTION deal_keeps_its_number();--> statement-breakpoint
GRANT SELECT ON "deal_sequence" TO basewyse_app;
