-- The last step before delivery describes readiness, regardless of how the files were made.
ALTER TYPE "production_stage" RENAME VALUE 'final_render' TO 'ready_for_delivery';--> statement-breakpoint

-- Keep original identifiers and references to files, posted costs, and preview approvals.
ALTER TABLE "render_run" RENAME TO "render_run_archive";--> statement-breakpoint
ALTER TABLE "render_run_archive" RENAME CONSTRAINT "render_run_workspace_id_workspace_id_fk" TO "render_run_archive_workspace_id_workspace_id_fk";--> statement-breakpoint
REVOKE INSERT, UPDATE ON "render_run_archive" FROM basewyse_app;--> statement-breakpoint
REVOKE INSERT ON "project_cost" FROM basewyse_app;--> statement-breakpoint
DROP TRIGGER "render_run_final_needs_approval" ON "render_run_archive";--> statement-breakpoint
DROP FUNCTION "render_run_final_needs_approval"();--> statement-breakpoint

UPDATE "role"
SET "permissions" = array_remove("permissions", 'render.run')
WHERE 'render.run' = ANY ("permissions");
