-- A task can have several assignees now (CONTEXT.md). Copy each task's one assignee into
-- task_assignee before the column goes, so no task loses the person it is on. Migrations run as
-- the owner, so row-level security does not hide any workspace's rows here.
INSERT INTO "task_assignee" ("workspace_id", "task_id", "membership_id", "created_at")
SELECT "workspace_id", "id", "assignee_id", "created_at" FROM "task" WHERE "assignee_id" IS NOT NULL
ON CONFLICT DO NOTHING;
--> statement-breakpoint
ALTER TABLE "task" DROP CONSTRAINT "task_assignee_fk";
--> statement-breakpoint
DROP INDEX "task_workspace_assignee_idx";--> statement-breakpoint
ALTER TABLE "task" DROP COLUMN "assignee_id";
