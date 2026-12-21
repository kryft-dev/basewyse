CREATE TABLE "task_sequence" (
	"workspace_id" uuid PRIMARY KEY NOT NULL,
	"last" integer DEFAULT 0 NOT NULL
);
--> statement-breakpoint
ALTER TABLE "task_sequence" ENABLE ROW LEVEL SECURITY;--> statement-breakpoint
-- Edited by hand: existing tasks are numbered in the order they were made before the column is
-- required and unique.
ALTER TABLE "task" ADD COLUMN "number" integer;--> statement-breakpoint
UPDATE "task" t SET "number" = n.number FROM (
  SELECT id, row_number() OVER (PARTITION BY workspace_id ORDER BY created_at, id) AS number FROM "task"
) n WHERE n.id = t.id;--> statement-breakpoint
ALTER TABLE "task" ALTER COLUMN "number" SET DEFAULT 0;--> statement-breakpoint
ALTER TABLE "task" ALTER COLUMN "number" SET NOT NULL;--> statement-breakpoint
ALTER TABLE "task" ADD COLUMN "due_on" date;--> statement-breakpoint
ALTER TABLE "task" ADD COLUMN "reviewer_id" uuid;--> statement-breakpoint
ALTER TABLE "task_sequence" ADD CONSTRAINT "task_sequence_workspace_id_workspace_id_fk" FOREIGN KEY ("workspace_id") REFERENCES "public"."workspace"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "task" ADD CONSTRAINT "task_reviewer_fk" FOREIGN KEY ("workspace_id","reviewer_id") REFERENCES "public"."membership"("workspace_id","id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
CREATE INDEX "task_workspace_reviewer_idx" ON "task" USING btree ("workspace_id","reviewer_id","status");--> statement-breakpoint
ALTER TABLE "task" ADD CONSTRAINT "task_workspace_number_key" UNIQUE("workspace_id","number");--> statement-breakpoint
CREATE POLICY "task_sequence_in_workspace" ON "task_sequence" AS PERMISSIVE FOR ALL TO "basewyse_app" USING ("task_sequence"."workspace_id" = nullif(current_setting('app.workspace_id', true), '')::uuid) WITH CHECK ("task_sequence"."workspace_id" = nullif(current_setting('app.workspace_id', true), '')::uuid);--> statement-breakpoint
ALTER POLICY "task_staff" ON "task" TO basewyse_app USING ((nullif(current_setting('app.client_company_id', true), '')::uuid is not null or (coalesce(current_setting('app.scope.tasks', true), '') = 'all' or (coalesce(current_setting('app.scope.tasks', true), '') = 'project' and "task"."project_id" is not null and staff_on_project("task"."project_id")) or (coalesce(current_setting('app.scope.tasks', true), '') in ('own', 'project') and ("task"."created_by_id" = nullif(current_setting('app.membership_id', true), '')::uuid or "task"."reviewer_id" = nullif(current_setting('app.membership_id', true), '')::uuid or staff_assigned("task"."id")))))) WITH CHECK ((nullif(current_setting('app.client_company_id', true), '')::uuid is not null or (coalesce(current_setting('app.scope.tasks', true), '') = 'all' or (coalesce(current_setting('app.scope.tasks', true), '') = 'project' and "task"."project_id" is not null and staff_on_project("task"."project_id")) or (coalesce(current_setting('app.scope.tasks', true), '') in ('own', 'project') and ("task"."created_by_id" = nullif(current_setting('app.membership_id', true), '')::uuid or "task"."reviewer_id" = nullif(current_setting('app.membership_id', true), '')::uuid or staff_assigned("task"."id"))))));--> statement-breakpoint
-- Written by hand from here. Each workspace's counter starts where its tasks end.
INSERT INTO task_sequence (workspace_id, last)
  SELECT workspace_id, max("number") FROM "task" GROUP BY workspace_id;--> statement-breakpoint
-- Every new task takes the next number. The counter's row is locked by the update until the
-- transaction ends, so tasks added at the same moment queue for it and never share a number.
CREATE FUNCTION task_takes_a_number() RETURNS trigger
  LANGUAGE plpgsql SECURITY DEFINER SET search_path = pg_catalog, public AS $$
BEGIN
  INSERT INTO task_sequence (workspace_id, last) VALUES (NEW.workspace_id, 1)
    ON CONFLICT (workspace_id) DO UPDATE SET last = task_sequence.last + 1
    RETURNING last INTO NEW."number";
  RETURN NEW;
END $$;--> statement-breakpoint
CREATE TRIGGER task_takes_a_number BEFORE INSERT ON "task"
  FOR EACH ROW EXECUTE FUNCTION task_takes_a_number();--> statement-breakpoint
-- A task keeps its number.
CREATE FUNCTION task_keeps_its_number() RETURNS trigger LANGUAGE plpgsql AS $$
BEGIN
  IF NEW."number" IS DISTINCT FROM OLD."number" THEN
    RAISE EXCEPTION 'a task keeps its number' USING ERRCODE = 'check_violation';
  END IF;
  RETURN NEW;
END $$;--> statement-breakpoint
CREATE TRIGGER task_keeps_its_number BEFORE UPDATE OF "number" ON "task"
  FOR EACH ROW EXECUTE FUNCTION task_keeps_its_number();--> statement-breakpoint
GRANT SELECT ON "task_sequence" TO basewyse_app;
