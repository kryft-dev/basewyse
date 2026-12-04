CREATE TYPE "public"."fact_category" AS ENUM('identity', 'address', 'partner', 'registration', 'tax', 'bank', 'contact', 'other');--> statement-breakpoint
CREATE TYPE "public"."record_category" AS ENUM('registration', 'certificate', 'filing', 'approval', 'tax', 'bank', 'other');--> statement-breakpoint
CREATE TABLE "policy" (
	"id" uuid PRIMARY KEY DEFAULT pg_catalog.gen_random_uuid() NOT NULL,
	"workspace_id" uuid NOT NULL,
	"key" text NOT NULL,
	"title" text NOT NULL,
	"created_by_id" uuid NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "policy_workspace_id_key" UNIQUE("workspace_id","id"),
	CONSTRAINT "policy_key_key" UNIQUE("workspace_id","key")
);
--> statement-breakpoint
ALTER TABLE "policy" ENABLE ROW LEVEL SECURITY;--> statement-breakpoint
CREATE TABLE "policy_ack" (
	"workspace_id" uuid NOT NULL,
	"policy_version_id" uuid NOT NULL,
	"membership_id" uuid NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "policy_ack_pkey" PRIMARY KEY("policy_version_id","membership_id")
);
--> statement-breakpoint
ALTER TABLE "policy_ack" ENABLE ROW LEVEL SECURITY;--> statement-breakpoint
CREATE TABLE "policy_version" (
	"id" uuid PRIMARY KEY DEFAULT pg_catalog.gen_random_uuid() NOT NULL,
	"workspace_id" uuid NOT NULL,
	"policy_id" uuid NOT NULL,
	"version" integer NOT NULL,
	"summary" text DEFAULT '' NOT NULL,
	"body" text NOT NULL,
	"effective_on" date NOT NULL,
	"created_by_id" uuid NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "policy_version_workspace_id_key" UNIQUE("workspace_id","id"),
	CONSTRAINT "policy_version_number_key" UNIQUE("policy_id","version")
);
--> statement-breakpoint
ALTER TABLE "policy_version" ENABLE ROW LEVEL SECURITY;--> statement-breakpoint
CREATE TABLE "record_fact" (
	"id" uuid PRIMARY KEY DEFAULT pg_catalog.gen_random_uuid() NOT NULL,
	"workspace_id" uuid NOT NULL,
	"key" text NOT NULL,
	"category" "fact_category" DEFAULT 'other' NOT NULL,
	"value" jsonb,
	"valid_from" date NOT NULL,
	"note" text DEFAULT '' NOT NULL,
	"entered_by_id" uuid NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "record_fact_key_check" CHECK ("record_fact"."key" ~ '^[a-z][a-z0-9_]*(\.[a-z0-9_]+)*$' and char_length("record_fact"."key") <= 120)
);
--> statement-breakpoint
ALTER TABLE "record_fact" ENABLE ROW LEVEL SECURITY;--> statement-breakpoint
CREATE TABLE "record_file" (
	"id" uuid PRIMARY KEY DEFAULT pg_catalog.gen_random_uuid() NOT NULL,
	"workspace_id" uuid NOT NULL,
	"title" text NOT NULL,
	"category" "record_category" DEFAULT 'other' NOT NULL,
	"authority" text DEFAULT '' NOT NULL,
	"reference" text DEFAULT '' NOT NULL,
	"issued_on" date,
	"file_name" text NOT NULL,
	"content_type" text NOT NULL,
	"size" integer NOT NULL,
	"sha256" text NOT NULL,
	"storage_key" text NOT NULL,
	"fact_keys" text[] DEFAULT '{}'::text[] NOT NULL,
	"archived_at" timestamp with time zone,
	"uploaded_by_id" uuid NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "record_file_workspace_id_key" UNIQUE("workspace_id","id"),
	CONSTRAINT "record_file_title_check" CHECK (char_length("record_file"."title") between 1 and 200)
);
--> statement-breakpoint
ALTER TABLE "record_file" ENABLE ROW LEVEL SECURITY;--> statement-breakpoint
CREATE TABLE "resolution" (
	"id" uuid PRIMARY KEY DEFAULT pg_catalog.gen_random_uuid() NOT NULL,
	"workspace_id" uuid NOT NULL,
	"number" integer NOT NULL,
	"title" text NOT NULL,
	"body" text DEFAULT '' NOT NULL,
	"passed_on" date NOT NULL,
	"document_id" uuid,
	"created_by_id" uuid NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "resolution_workspace_id_key" UNIQUE("workspace_id","id"),
	CONSTRAINT "resolution_number_key" UNIQUE("workspace_id","number"),
	CONSTRAINT "resolution_number_check" CHECK ("resolution"."number" >= 1),
	CONSTRAINT "resolution_title_check" CHECK (char_length("resolution"."title") between 1 and 200)
);
--> statement-breakpoint
ALTER TABLE "resolution" ENABLE ROW LEVEL SECURITY;--> statement-breakpoint
CREATE TABLE "resolution_link" (
	"id" uuid PRIMARY KEY DEFAULT pg_catalog.gen_random_uuid() NOT NULL,
	"workspace_id" uuid NOT NULL,
	"resolution_id" uuid NOT NULL,
	"kind" text NOT NULL,
	"target_id" uuid,
	"note" text DEFAULT '' NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "resolution_link_kind_check" CHECK ("resolution_link"."kind" in ('document', 'deal', 'project', 'invoice', 'record_file', 'note')),
	CONSTRAINT "resolution_link_target_check" CHECK (("resolution_link"."kind" = 'note') = ("resolution_link"."target_id" is null))
);
--> statement-breakpoint
ALTER TABLE "resolution_link" ENABLE ROW LEVEL SECURITY;--> statement-breakpoint
ALTER TABLE "policy" ADD CONSTRAINT "policy_workspace_id_workspace_id_fk" FOREIGN KEY ("workspace_id") REFERENCES "public"."workspace"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "policy" ADD CONSTRAINT "policy_created_by_fk" FOREIGN KEY ("workspace_id","created_by_id") REFERENCES "public"."membership"("workspace_id","id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "policy_ack" ADD CONSTRAINT "policy_ack_workspace_id_workspace_id_fk" FOREIGN KEY ("workspace_id") REFERENCES "public"."workspace"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "policy_ack" ADD CONSTRAINT "policy_ack_version_fk" FOREIGN KEY ("workspace_id","policy_version_id") REFERENCES "public"."policy_version"("workspace_id","id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "policy_ack" ADD CONSTRAINT "policy_ack_membership_fk" FOREIGN KEY ("workspace_id","membership_id") REFERENCES "public"."membership"("workspace_id","id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "policy_version" ADD CONSTRAINT "policy_version_workspace_id_workspace_id_fk" FOREIGN KEY ("workspace_id") REFERENCES "public"."workspace"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "policy_version" ADD CONSTRAINT "policy_version_policy_fk" FOREIGN KEY ("workspace_id","policy_id") REFERENCES "public"."policy"("workspace_id","id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "policy_version" ADD CONSTRAINT "policy_version_created_by_fk" FOREIGN KEY ("workspace_id","created_by_id") REFERENCES "public"."membership"("workspace_id","id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "record_fact" ADD CONSTRAINT "record_fact_workspace_id_workspace_id_fk" FOREIGN KEY ("workspace_id") REFERENCES "public"."workspace"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "record_fact" ADD CONSTRAINT "record_fact_entered_by_fk" FOREIGN KEY ("workspace_id","entered_by_id") REFERENCES "public"."membership"("workspace_id","id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "record_file" ADD CONSTRAINT "record_file_workspace_id_workspace_id_fk" FOREIGN KEY ("workspace_id") REFERENCES "public"."workspace"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "record_file" ADD CONSTRAINT "record_file_uploaded_by_fk" FOREIGN KEY ("workspace_id","uploaded_by_id") REFERENCES "public"."membership"("workspace_id","id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "resolution" ADD CONSTRAINT "resolution_workspace_id_workspace_id_fk" FOREIGN KEY ("workspace_id") REFERENCES "public"."workspace"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "resolution" ADD CONSTRAINT "resolution_created_by_fk" FOREIGN KEY ("workspace_id","created_by_id") REFERENCES "public"."membership"("workspace_id","id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "resolution_link" ADD CONSTRAINT "resolution_link_workspace_id_workspace_id_fk" FOREIGN KEY ("workspace_id") REFERENCES "public"."workspace"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "resolution_link" ADD CONSTRAINT "resolution_link_resolution_fk" FOREIGN KEY ("workspace_id","resolution_id") REFERENCES "public"."resolution"("workspace_id","id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
CREATE INDEX "record_fact_key_idx" ON "record_fact" USING btree ("workspace_id","key","valid_from");--> statement-breakpoint
CREATE POLICY "policy_in_workspace" ON "policy" AS PERMISSIVE FOR ALL TO "basewyse_app" USING ("policy"."workspace_id" = nullif(current_setting('app.workspace_id', true), '')::uuid) WITH CHECK ("policy"."workspace_id" = nullif(current_setting('app.workspace_id', true), '')::uuid);--> statement-breakpoint
CREATE POLICY "policy_client" ON "policy" AS RESTRICTIVE FOR ALL TO "basewyse_app" USING ((nullif(current_setting('app.client_company_id', true), '')::uuid is null or (false))) WITH CHECK ((nullif(current_setting('app.client_company_id', true), '')::uuid is null or (false)));--> statement-breakpoint
CREATE POLICY "policy_ack_in_workspace" ON "policy_ack" AS PERMISSIVE FOR ALL TO "basewyse_app" USING ("policy_ack"."workspace_id" = nullif(current_setting('app.workspace_id', true), '')::uuid) WITH CHECK ("policy_ack"."workspace_id" = nullif(current_setting('app.workspace_id', true), '')::uuid);--> statement-breakpoint
CREATE POLICY "policy_ack_client" ON "policy_ack" AS RESTRICTIVE FOR ALL TO "basewyse_app" USING ((nullif(current_setting('app.client_company_id', true), '')::uuid is null or (false))) WITH CHECK ((nullif(current_setting('app.client_company_id', true), '')::uuid is null or (false)));--> statement-breakpoint
CREATE POLICY "policy_version_in_workspace" ON "policy_version" AS PERMISSIVE FOR ALL TO "basewyse_app" USING ("policy_version"."workspace_id" = nullif(current_setting('app.workspace_id', true), '')::uuid) WITH CHECK ("policy_version"."workspace_id" = nullif(current_setting('app.workspace_id', true), '')::uuid);--> statement-breakpoint
CREATE POLICY "policy_version_client" ON "policy_version" AS RESTRICTIVE FOR ALL TO "basewyse_app" USING ((nullif(current_setting('app.client_company_id', true), '')::uuid is null or (false))) WITH CHECK ((nullif(current_setting('app.client_company_id', true), '')::uuid is null or (false)));--> statement-breakpoint
CREATE POLICY "record_fact_in_workspace" ON "record_fact" AS PERMISSIVE FOR ALL TO "basewyse_app" USING ("record_fact"."workspace_id" = nullif(current_setting('app.workspace_id', true), '')::uuid) WITH CHECK ("record_fact"."workspace_id" = nullif(current_setting('app.workspace_id', true), '')::uuid);--> statement-breakpoint
CREATE POLICY "record_fact_client" ON "record_fact" AS RESTRICTIVE FOR ALL TO "basewyse_app" USING ((nullif(current_setting('app.client_company_id', true), '')::uuid is null or (false))) WITH CHECK ((nullif(current_setting('app.client_company_id', true), '')::uuid is null or (false)));--> statement-breakpoint
CREATE POLICY "record_fact_staff" ON "record_fact" AS RESTRICTIVE FOR ALL TO "basewyse_app" USING ((nullif(current_setting('app.client_company_id', true), '')::uuid is not null or (coalesce(current_setting('app.scope.records', true), '') = 'all'))) WITH CHECK ((nullif(current_setting('app.client_company_id', true), '')::uuid is not null or (coalesce(current_setting('app.scope.records', true), '') = 'all')));--> statement-breakpoint
CREATE POLICY "record_file_in_workspace" ON "record_file" AS PERMISSIVE FOR ALL TO "basewyse_app" USING ("record_file"."workspace_id" = nullif(current_setting('app.workspace_id', true), '')::uuid) WITH CHECK ("record_file"."workspace_id" = nullif(current_setting('app.workspace_id', true), '')::uuid);--> statement-breakpoint
CREATE POLICY "record_file_client" ON "record_file" AS RESTRICTIVE FOR ALL TO "basewyse_app" USING ((nullif(current_setting('app.client_company_id', true), '')::uuid is null or (false))) WITH CHECK ((nullif(current_setting('app.client_company_id', true), '')::uuid is null or (false)));--> statement-breakpoint
CREATE POLICY "record_file_staff" ON "record_file" AS RESTRICTIVE FOR ALL TO "basewyse_app" USING ((nullif(current_setting('app.client_company_id', true), '')::uuid is not null or (coalesce(current_setting('app.scope.records', true), '') = 'all'))) WITH CHECK ((nullif(current_setting('app.client_company_id', true), '')::uuid is not null or (coalesce(current_setting('app.scope.records', true), '') = 'all')));--> statement-breakpoint
CREATE POLICY "resolution_in_workspace" ON "resolution" AS PERMISSIVE FOR ALL TO "basewyse_app" USING ("resolution"."workspace_id" = nullif(current_setting('app.workspace_id', true), '')::uuid) WITH CHECK ("resolution"."workspace_id" = nullif(current_setting('app.workspace_id', true), '')::uuid);--> statement-breakpoint
CREATE POLICY "resolution_client" ON "resolution" AS RESTRICTIVE FOR ALL TO "basewyse_app" USING ((nullif(current_setting('app.client_company_id', true), '')::uuid is null or (false))) WITH CHECK ((nullif(current_setting('app.client_company_id', true), '')::uuid is null or (false)));--> statement-breakpoint
CREATE POLICY "resolution_staff" ON "resolution" AS RESTRICTIVE FOR ALL TO "basewyse_app" USING ((nullif(current_setting('app.client_company_id', true), '')::uuid is not null or (coalesce(current_setting('app.scope.records', true), '') = 'all'))) WITH CHECK ((nullif(current_setting('app.client_company_id', true), '')::uuid is not null or (coalesce(current_setting('app.scope.records', true), '') = 'all')));--> statement-breakpoint
CREATE POLICY "resolution_link_in_workspace" ON "resolution_link" AS PERMISSIVE FOR ALL TO "basewyse_app" USING ("resolution_link"."workspace_id" = nullif(current_setting('app.workspace_id', true), '')::uuid) WITH CHECK ("resolution_link"."workspace_id" = nullif(current_setting('app.workspace_id', true), '')::uuid);--> statement-breakpoint
CREATE POLICY "resolution_link_client" ON "resolution_link" AS RESTRICTIVE FOR ALL TO "basewyse_app" USING ((nullif(current_setting('app.client_company_id', true), '')::uuid is null or (false))) WITH CHECK ((nullif(current_setting('app.client_company_id', true), '')::uuid is null or (false)));--> statement-breakpoint
CREATE POLICY "resolution_link_staff" ON "resolution_link" AS RESTRICTIVE FOR ALL TO "basewyse_app" USING ((nullif(current_setting('app.client_company_id', true), '')::uuid is not null or (coalesce(current_setting('app.scope.records', true), '') = 'all'))) WITH CHECK ((nullif(current_setting('app.client_company_id', true), '')::uuid is not null or (coalesce(current_setting('app.scope.records', true), '') = 'all')));--> statement-breakpoint
-- The legal profile is history: facts, policy versions and acknowledgements are never changed.
CREATE TRIGGER record_fact_kept BEFORE UPDATE OR DELETE ON "record_fact"
  FOR EACH ROW EXECUTE FUNCTION never_changed('record a new dated value instead');--> statement-breakpoint
CREATE TRIGGER policy_version_kept BEFORE UPDATE OR DELETE ON "policy_version"
  FOR EACH ROW EXECUTE FUNCTION never_changed('add a new version instead');--> statement-breakpoint
CREATE TRIGGER policy_ack_kept BEFORE UPDATE OR DELETE ON "policy_ack"
  FOR EACH ROW EXECUTE FUNCTION never_changed('an acknowledgement is kept');--> statement-breakpoint
-- A statutory record's file never changes: only its description, and whether it is archived.
CREATE FUNCTION record_file_guard() RETURNS trigger LANGUAGE plpgsql AS $$
BEGIN
  IF TG_OP = 'DELETE' THEN
    IF pg_trigger_depth() > 1 THEN
      RETURN OLD;
    END IF;
    RAISE EXCEPTION 'statutory records are archived, never deleted' USING ERRCODE = 'insufficient_privilege';
  END IF;
  IF NEW.sha256 <> OLD.sha256 OR NEW.storage_key <> OLD.storage_key OR NEW.file_name <> OLD.file_name
    OR NEW.size <> OLD.size THEN
    RAISE EXCEPTION 'a statutory record''s file never changes; upload a new record' USING ERRCODE = 'insufficient_privilege';
  END IF;
  RETURN NEW;
END $$;--> statement-breakpoint
CREATE TRIGGER record_file_guarded BEFORE UPDATE OR DELETE ON "record_file"
  FOR EACH ROW EXECUTE FUNCTION record_file_guard();--> statement-breakpoint
-- The legal profile as it stood on a day: each key's newest value from on or before it. For
-- templates, which read the agency's facts whatever the reader's own permissions; only the
-- current workspace's, and nothing removed.
CREATE FUNCTION record_facts_on(day date) RETURNS TABLE (key text, value jsonb)
  LANGUAGE sql STABLE SECURITY DEFINER SET search_path = pg_catalog, public AS $$
  SELECT f.key, f.value FROM (
    SELECT DISTINCT ON (r.key) r.key, r.value FROM record_fact r
    WHERE r.workspace_id = nullif(current_setting('app.workspace_id', true), '')::uuid
      AND r.valid_from <= day
    ORDER BY r.key, r.valid_from DESC, r.created_at DESC
  ) f WHERE f.value IS NOT NULL AND f.value <> 'null'::jsonb
$$;--> statement-breakpoint
REVOKE ALL ON FUNCTION record_facts_on(date) FROM PUBLIC;--> statement-breakpoint
GRANT EXECUTE ON FUNCTION record_facts_on(date) TO basewyse_app;--> statement-breakpoint
GRANT SELECT, INSERT ON "record_fact", "policy_version", "policy_ack" TO basewyse_app;--> statement-breakpoint
GRANT SELECT, INSERT, UPDATE ON "record_file", "resolution", "policy" TO basewyse_app;--> statement-breakpoint
GRANT SELECT, INSERT, DELETE ON "resolution_link" TO basewyse_app;--> statement-breakpoint
-- Client roles as they are now in permissions.ts: every client role sees its company's documents.
UPDATE "role" SET "permissions" = (
  SELECT array_agg(DISTINCT p ORDER BY p) FROM unnest("permissions" || ARRAY['portal.documents.view']) AS p
) WHERE "preset" IN ('client_viewer', 'client_contributor', 'client_admin', 'agency_partner');
