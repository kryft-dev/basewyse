ALTER TABLE "deal" DROP CONSTRAINT "deal_lost_reason_check";--> statement-breakpoint
ALTER TABLE "deal" DROP CONSTRAINT "deal_project_when_won_check";--> statement-breakpoint
DROP INDEX "deal_workspace_stage_idx";--> statement-breakpoint
DROP INDEX "deal_workspace_owner_idx";--> statement-breakpoint
CREATE INDEX "deal_workspace_outcome_idx" ON "deal" USING btree ("workspace_id","outcome");--> statement-breakpoint
CREATE INDEX "deal_workspace_owner_idx" ON "deal" USING btree ("workspace_id","owner_id","outcome");--> statement-breakpoint
ALTER TABLE "deal" DROP COLUMN "stage";--> statement-breakpoint
ALTER TABLE "deal" ADD CONSTRAINT "deal_lost_reason_check" CHECK ("deal"."outcome" <> 'lost' or "deal"."closed_reason" is not null);--> statement-breakpoint
ALTER TABLE "deal" ADD CONSTRAINT "deal_project_when_won_check" CHECK ("deal"."project_id" is null or "deal"."outcome" = 'won');--> statement-breakpoint
DROP TYPE "public"."deal_stage";