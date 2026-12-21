CREATE TYPE "public"."template_kind" AS ENUM('contract', 'sow', 'nda', 'proposal', 'amendment', 'addendum', 'resolution', 'letter', 'other');--> statement-breakpoint
CREATE TABLE "template" (
	"id" uuid PRIMARY KEY DEFAULT pg_catalog.gen_random_uuid() NOT NULL,
	"workspace_id" uuid NOT NULL,
	"key" text NOT NULL,
	"name" text NOT NULL,
	"kind" "template_kind" DEFAULT 'contract' NOT NULL,
	"description" text DEFAULT '' NOT NULL,
	"starter" text,
	"created_by_id" uuid NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "template_workspace_id_key" UNIQUE("workspace_id","id"),
	CONSTRAINT "template_key_key" UNIQUE("workspace_id","key"),
	CONSTRAINT "template_key_check" CHECK ("template"."key" ~ '^[a-z][a-z0-9_]{0,59}$'),
	CONSTRAINT "template_name_check" CHECK (char_length("template"."name") between 1 and 120)
);
--> statement-breakpoint
ALTER TABLE "template" ENABLE ROW LEVEL SECURITY;--> statement-breakpoint
CREATE TABLE "template_file" (
	"id" uuid PRIMARY KEY DEFAULT pg_catalog.gen_random_uuid() NOT NULL,
	"workspace_id" uuid NOT NULL,
	"path" text NOT NULL,
	"content" "bytea" NOT NULL,
	"sha256" text NOT NULL,
	"created_by_id" uuid NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "template_file_path_key" UNIQUE("workspace_id","path"),
	CONSTRAINT "template_file_path_check" CHECK ("template_file"."path" ~ '^(lib|assets|fonts)/[A-Za-z0-9_.-]+(/[A-Za-z0-9_.-]+)*$' and "template_file"."path" !~ '\.\.'),
	CONSTRAINT "template_file_size_check" CHECK (octet_length("template_file"."content") <= 10000000)
);
--> statement-breakpoint
ALTER TABLE "template_file" ENABLE ROW LEVEL SECURITY;--> statement-breakpoint
CREATE TABLE "template_version" (
	"id" uuid PRIMARY KEY DEFAULT pg_catalog.gen_random_uuid() NOT NULL,
	"workspace_id" uuid NOT NULL,
	"template_id" uuid NOT NULL,
	"version" integer NOT NULL,
	"source" text NOT NULL,
	"fields" jsonb DEFAULT '[]'::jsonb NOT NULL,
	"notes" text DEFAULT '' NOT NULL,
	"created_by_id" uuid NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "template_version_workspace_id_key" UNIQUE("workspace_id","id"),
	CONSTRAINT "template_version_number_key" UNIQUE("template_id","version"),
	CONSTRAINT "template_version_number_check" CHECK ("template_version"."version" >= 1),
	CONSTRAINT "template_version_source_check" CHECK (octet_length("template_version"."source") <= 1000000)
);
--> statement-breakpoint
ALTER TABLE "template_version" ENABLE ROW LEVEL SECURITY;--> statement-breakpoint
ALTER TABLE "template" ADD CONSTRAINT "template_workspace_id_workspace_id_fk" FOREIGN KEY ("workspace_id") REFERENCES "public"."workspace"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "template" ADD CONSTRAINT "template_created_by_fk" FOREIGN KEY ("workspace_id","created_by_id") REFERENCES "public"."membership"("workspace_id","id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "template_file" ADD CONSTRAINT "template_file_workspace_id_workspace_id_fk" FOREIGN KEY ("workspace_id") REFERENCES "public"."workspace"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "template_file" ADD CONSTRAINT "template_file_created_by_fk" FOREIGN KEY ("workspace_id","created_by_id") REFERENCES "public"."membership"("workspace_id","id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "template_version" ADD CONSTRAINT "template_version_workspace_id_workspace_id_fk" FOREIGN KEY ("workspace_id") REFERENCES "public"."workspace"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "template_version" ADD CONSTRAINT "template_version_template_fk" FOREIGN KEY ("workspace_id","template_id") REFERENCES "public"."template"("workspace_id","id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "template_version" ADD CONSTRAINT "template_version_created_by_fk" FOREIGN KEY ("workspace_id","created_by_id") REFERENCES "public"."membership"("workspace_id","id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
CREATE POLICY "template_in_workspace" ON "template" AS PERMISSIVE FOR ALL TO "basewyse_app" USING ("template"."workspace_id" = nullif(current_setting('app.workspace_id', true), '')::uuid) WITH CHECK ("template"."workspace_id" = nullif(current_setting('app.workspace_id', true), '')::uuid);--> statement-breakpoint
CREATE POLICY "template_client" ON "template" AS RESTRICTIVE FOR ALL TO "basewyse_app" USING ((nullif(current_setting('app.client_company_id', true), '')::uuid is null or (false))) WITH CHECK ((nullif(current_setting('app.client_company_id', true), '')::uuid is null or (false)));--> statement-breakpoint
CREATE POLICY "template_file_in_workspace" ON "template_file" AS PERMISSIVE FOR ALL TO "basewyse_app" USING ("template_file"."workspace_id" = nullif(current_setting('app.workspace_id', true), '')::uuid) WITH CHECK ("template_file"."workspace_id" = nullif(current_setting('app.workspace_id', true), '')::uuid);--> statement-breakpoint
CREATE POLICY "template_file_client" ON "template_file" AS RESTRICTIVE FOR ALL TO "basewyse_app" USING ((nullif(current_setting('app.client_company_id', true), '')::uuid is null or (false))) WITH CHECK ((nullif(current_setting('app.client_company_id', true), '')::uuid is null or (false)));--> statement-breakpoint
CREATE POLICY "template_version_in_workspace" ON "template_version" AS PERMISSIVE FOR ALL TO "basewyse_app" USING ("template_version"."workspace_id" = nullif(current_setting('app.workspace_id', true), '')::uuid) WITH CHECK ("template_version"."workspace_id" = nullif(current_setting('app.workspace_id', true), '')::uuid);--> statement-breakpoint
CREATE POLICY "template_version_client" ON "template_version" AS RESTRICTIVE FOR ALL TO "basewyse_app" USING ((nullif(current_setting('app.client_company_id', true), '')::uuid is null or (false))) WITH CHECK ((nullif(current_setting('app.client_company_id', true), '')::uuid is null or (false)));--> statement-breakpoint
-- Rows the database keeps forever: no UPDATE, no DELETE, for any role. Only deleting what they
-- belong to, which cascades from a foreign key (so runs one trigger level down), takes them along.
CREATE FUNCTION never_changed() RETURNS trigger LANGUAGE plpgsql AS $$
BEGIN
  IF TG_OP = 'DELETE' AND pg_trigger_depth() > 1 THEN
    RETURN OLD;
  END IF;
  RAISE EXCEPTION '% rows are never changed or deleted: %', TG_TABLE_NAME, TG_ARGV[0]
    USING ERRCODE = 'insufficient_privilege';
END $$;--> statement-breakpoint
-- A template version is frozen: different terms are a new version (docs/adr/0015).
CREATE TRIGGER template_version_frozen BEFORE UPDATE OR DELETE ON "template_version"
  FOR EACH ROW EXECUTE FUNCTION never_changed('add a new version instead');--> statement-breakpoint
GRANT SELECT, INSERT, UPDATE, DELETE ON "template", "template_file" TO basewyse_app;--> statement-breakpoint
GRANT SELECT, INSERT ON "template_version" TO basewyse_app;
