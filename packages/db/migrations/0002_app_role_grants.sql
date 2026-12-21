-- What basewyse_app may touch. Row-level security then limits it to the current workspace.
-- Every new workspace table needs its own grant here, in the migration that creates it.
GRANT SELECT ON "user", "workspace", "membership", "invitation" TO basewyse_app;
--> statement-breakpoint
GRANT SELECT, INSERT, UPDATE, DELETE ON "task" TO basewyse_app;
