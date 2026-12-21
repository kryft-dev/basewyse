CREATE TYPE "public"."task_priority" AS ENUM('low', 'normal', 'high', 'urgent');--> statement-breakpoint
ALTER TYPE "public"."task_status" ADD VALUE 'backlog' BEFORE 'to_do';--> statement-breakpoint
ALTER TYPE "public"."task_status" ADD VALUE 'wont_do';--> statement-breakpoint
ALTER TABLE "task" ADD COLUMN "parent_id" uuid;--> statement-breakpoint
ALTER TABLE "task" ADD COLUMN "notes" text DEFAULT '' NOT NULL;--> statement-breakpoint
ALTER TABLE "task" ADD COLUMN "priority" "task_priority" DEFAULT 'normal' NOT NULL;--> statement-breakpoint
ALTER TABLE "task" ADD CONSTRAINT "task_parent_fk" FOREIGN KEY ("workspace_id","parent_id") REFERENCES "public"."task"("workspace_id","id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
CREATE INDEX "task_workspace_parent_idx" ON "task" USING btree ("workspace_id","parent_id");--> statement-breakpoint
ALTER TABLE "task" ADD CONSTRAINT "task_not_own_parent_check" CHECK ("task"."parent_id" is null or "task"."parent_id" <> "task"."id");