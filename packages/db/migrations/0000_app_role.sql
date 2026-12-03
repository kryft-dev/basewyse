-- The role workspace queries run as (see src/schema/rls.ts). Roles are cluster-wide, so create it only once.
DO $$
BEGIN
  IF NOT EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'basewyse_app') THEN
    CREATE ROLE basewyse_app NOLOGIN NOSUPERUSER NOINHERIT NOBYPASSRLS;
  END IF;
END
$$;
--> statement-breakpoint
-- The connecting user switches into it with SET LOCAL ROLE, which needs membership.
-- Superusers can switch without it; on managed Postgres (Neon) the owner needs the grant.
DO $$
BEGIN
  IF NOT pg_has_role(current_user, 'basewyse_app', 'MEMBER') THEN
    EXECUTE format('GRANT basewyse_app TO %I', current_user);
  END IF;
END
$$;
--> statement-breakpoint
GRANT USAGE ON SCHEMA public TO basewyse_app;
