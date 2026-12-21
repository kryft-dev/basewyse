-- The role the app server connects as (docs/database-roles.md). Not a superuser, not the owner of
-- any table, and no BYPASSRLS, so it can neither change the schema nor skip row-level security.
-- It starts without LOGIN: the migrator gives it LOGIN and a password from APP_DATABASE_PASSWORD.
-- Roles are cluster-wide, so create it only once. Running this on an existing database is safe.
DO $$
BEGIN
  IF NOT EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'basewyse_server') THEN
    CREATE ROLE basewyse_server NOLOGIN NOSUPERUSER NOCREATEDB NOCREATEROLE NOBYPASSRLS NOINHERIT;
  END IF;
END
$$;
--> statement-breakpoint
-- withWorkspace switches into basewyse_app with SET LOCAL ROLE, which needs membership. NOINHERIT
-- means basewyse_server gets basewyse_app's rights only after switching, never by default.
GRANT basewyse_app TO basewyse_server;
--> statement-breakpoint
GRANT USAGE ON SCHEMA public TO basewyse_server;
--> statement-breakpoint
-- Better Auth's tables, which the server reads and writes outside any one workspace (sign-in,
-- creating a workspace, listing someone's workspaces). Nothing else: no task, project or company.
GRANT SELECT, INSERT, UPDATE, DELETE ON "user", "account", "workspace", "membership", "invitation" TO basewyse_server;
