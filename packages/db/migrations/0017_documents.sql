CREATE TYPE "public"."document_status" AS ENUM('draft', 'in_review', 'sent', 'partly_signed', 'executed', 'superseded', 'void', 'expired');--> statement-breakpoint
CREATE TYPE "public"."review_flag" AS ENUM('green', 'yellow', 'red');--> statement-breakpoint
CREATE TYPE "public"."sign_method" AS ENUM('portal', 'agency', 'scan');--> statement-breakpoint
CREATE TYPE "public"."signer_side" AS ENUM('agency', 'party');--> statement-breakpoint
CREATE TYPE "public"."document_version_kind" AS ENUM('rendered', 'uploaded', 'signed_scan', 'executed');--> statement-breakpoint
CREATE TABLE "document" (
	"id" uuid PRIMARY KEY DEFAULT pg_catalog.gen_random_uuid() NOT NULL,
	"workspace_id" uuid NOT NULL,
	"title" text NOT NULL,
	"kind" "template_kind" DEFAULT 'contract' NOT NULL,
	"template_version_id" uuid,
	"fields" jsonb DEFAULT '{}'::jsonb NOT NULL,
	"status" "document_status" DEFAULT 'draft' NOT NULL,
	"company_id" uuid,
	"deal_id" uuid,
	"project_id" uuid,
	"invoice_id" uuid,
	"amends_id" uuid,
	"supersedes_id" uuid,
	"wins_deal" boolean DEFAULT false NOT NULL,
	"review" "review_flag",
	"reviewed_by_id" uuid,
	"reviewed_at" timestamp with time zone,
	"effective_on" date,
	"expires_on" date,
	"identity_included" boolean DEFAULT false NOT NULL,
	"current_version_id" uuid,
	"sent_at" timestamp with time zone,
	"executed_version_id" uuid,
	"executed_sha256" text,
	"executed_at" timestamp with time zone,
	"void_reason" text,
	"created_by_id" uuid NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "document_workspace_id_key" UNIQUE("workspace_id","id"),
	CONSTRAINT "document_title_check" CHECK (char_length("document"."title") between 1 and 200),
	CONSTRAINT "document_executed_check" CHECK (("document"."status" in ('executed', 'superseded') or ("document"."status" = 'expired' and "document"."executed_at" is not null)) = ("document"."executed_sha256" is not null and "document"."executed_version_id" is not null and "document"."executed_at" is not null)),
	CONSTRAINT "document_void_check" CHECK ("document"."status" <> 'void' or "document"."void_reason" is not null)
);
--> statement-breakpoint
ALTER TABLE "document" ENABLE ROW LEVEL SECURITY;--> statement-breakpoint
CREATE TABLE "document_comment" (
	"id" uuid PRIMARY KEY DEFAULT pg_catalog.gen_random_uuid() NOT NULL,
	"workspace_id" uuid NOT NULL,
	"document_id" uuid NOT NULL,
	"author_id" uuid NOT NULL,
	"body" text NOT NULL,
	"flag" "review_flag",
	"by_agent" boolean DEFAULT false NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "document_comment_body_check" CHECK (char_length("document_comment"."body") between 1 and 10000)
);
--> statement-breakpoint
ALTER TABLE "document_comment" ENABLE ROW LEVEL SECURITY;--> statement-breakpoint
CREATE TABLE "document_event" (
	"id" uuid PRIMARY KEY DEFAULT pg_catalog.gen_random_uuid() NOT NULL,
	"workspace_id" uuid NOT NULL,
	"document_id" uuid NOT NULL,
	"membership_id" uuid,
	"type" text NOT NULL,
	"detail" jsonb DEFAULT '{}'::jsonb NOT NULL,
	"ip" text,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL
);
--> statement-breakpoint
ALTER TABLE "document_event" ENABLE ROW LEVEL SECURITY;--> statement-breakpoint
CREATE TABLE "document_signature" (
	"id" uuid PRIMARY KEY DEFAULT pg_catalog.gen_random_uuid() NOT NULL,
	"workspace_id" uuid NOT NULL,
	"document_id" uuid NOT NULL,
	"signer_id" uuid NOT NULL,
	"version_id" uuid NOT NULL,
	"sha256" text NOT NULL,
	"method" "sign_method" NOT NULL,
	"membership_id" uuid NOT NULL,
	"typed_name" text NOT NULL,
	"consent" boolean NOT NULL,
	"ip" text,
	"user_agent" text,
	"signed_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "document_signature_once_key" UNIQUE("signer_id","version_id"),
	CONSTRAINT "document_signature_consent_check" CHECK ("document_signature"."consent"),
	CONSTRAINT "document_signature_name_check" CHECK (char_length(btrim("document_signature"."typed_name")) between 2 and 120)
);
--> statement-breakpoint
ALTER TABLE "document_signature" ENABLE ROW LEVEL SECURITY;--> statement-breakpoint
CREATE TABLE "document_signer" (
	"id" uuid PRIMARY KEY DEFAULT pg_catalog.gen_random_uuid() NOT NULL,
	"workspace_id" uuid NOT NULL,
	"document_id" uuid NOT NULL,
	"side" "signer_side" NOT NULL,
	"company_id" uuid,
	"name" text DEFAULT '' NOT NULL,
	"email" text DEFAULT '' NOT NULL,
	"title" text DEFAULT '' NOT NULL,
	"membership_id" uuid,
	"position" integer DEFAULT 0 NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "document_signer_workspace_id_key" UNIQUE("workspace_id","id"),
	CONSTRAINT "document_signer_side_check" CHECK (("document_signer"."side" = 'agency') = ("document_signer"."company_id" is null))
);
--> statement-breakpoint
ALTER TABLE "document_signer" ENABLE ROW LEVEL SECURITY;--> statement-breakpoint
CREATE TABLE "document_version" (
	"id" uuid PRIMARY KEY DEFAULT pg_catalog.gen_random_uuid() NOT NULL,
	"workspace_id" uuid NOT NULL,
	"document_id" uuid NOT NULL,
	"number" integer NOT NULL,
	"kind" "document_version_kind" NOT NULL,
	"file_name" text NOT NULL,
	"pdf" "bytea" NOT NULL,
	"sha256" text NOT NULL,
	"created_by_id" uuid,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "document_version_workspace_id_key" UNIQUE("workspace_id","id"),
	CONSTRAINT "document_version_number_key" UNIQUE("document_id","number"),
	CONSTRAINT "document_version_sha256_check" CHECK ("document_version"."sha256" ~ '^[0-9a-f]{64}$'),
	CONSTRAINT "document_version_hash_check" CHECK ("document_version"."sha256" = encode(sha256("document_version"."pdf"), 'hex')),
	CONSTRAINT "document_version_size_check" CHECK (octet_length("document_version"."pdf") <= 30000000)
);
--> statement-breakpoint
ALTER TABLE "document_version" ENABLE ROW LEVEL SECURITY;--> statement-breakpoint
ALTER TABLE "document" ADD CONSTRAINT "document_workspace_id_workspace_id_fk" FOREIGN KEY ("workspace_id") REFERENCES "public"."workspace"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "document" ADD CONSTRAINT "document_template_version_fk" FOREIGN KEY ("workspace_id","template_version_id") REFERENCES "public"."template_version"("workspace_id","id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "document" ADD CONSTRAINT "document_company_fk" FOREIGN KEY ("workspace_id","company_id") REFERENCES "public"."company"("workspace_id","id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "document" ADD CONSTRAINT "document_deal_fk" FOREIGN KEY ("workspace_id","deal_id") REFERENCES "public"."deal"("workspace_id","id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "document" ADD CONSTRAINT "document_project_fk" FOREIGN KEY ("workspace_id","project_id") REFERENCES "public"."project"("workspace_id","id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "document" ADD CONSTRAINT "document_invoice_fk" FOREIGN KEY ("workspace_id","invoice_id") REFERENCES "public"."invoice"("workspace_id","id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "document" ADD CONSTRAINT "document_amends_fk" FOREIGN KEY ("workspace_id","amends_id") REFERENCES "public"."document"("workspace_id","id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "document" ADD CONSTRAINT "document_supersedes_fk" FOREIGN KEY ("workspace_id","supersedes_id") REFERENCES "public"."document"("workspace_id","id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "document" ADD CONSTRAINT "document_created_by_fk" FOREIGN KEY ("workspace_id","created_by_id") REFERENCES "public"."membership"("workspace_id","id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "document" ADD CONSTRAINT "document_reviewed_by_fk" FOREIGN KEY ("workspace_id","reviewed_by_id") REFERENCES "public"."membership"("workspace_id","id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "document_comment" ADD CONSTRAINT "document_comment_workspace_id_workspace_id_fk" FOREIGN KEY ("workspace_id") REFERENCES "public"."workspace"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "document_comment" ADD CONSTRAINT "document_comment_document_fk" FOREIGN KEY ("workspace_id","document_id") REFERENCES "public"."document"("workspace_id","id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "document_comment" ADD CONSTRAINT "document_comment_author_fk" FOREIGN KEY ("workspace_id","author_id") REFERENCES "public"."membership"("workspace_id","id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "document_event" ADD CONSTRAINT "document_event_workspace_id_workspace_id_fk" FOREIGN KEY ("workspace_id") REFERENCES "public"."workspace"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "document_event" ADD CONSTRAINT "document_event_document_fk" FOREIGN KEY ("workspace_id","document_id") REFERENCES "public"."document"("workspace_id","id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "document_event" ADD CONSTRAINT "document_event_membership_fk" FOREIGN KEY ("workspace_id","membership_id") REFERENCES "public"."membership"("workspace_id","id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "document_signature" ADD CONSTRAINT "document_signature_workspace_id_workspace_id_fk" FOREIGN KEY ("workspace_id") REFERENCES "public"."workspace"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "document_signature" ADD CONSTRAINT "document_signature_document_fk" FOREIGN KEY ("workspace_id","document_id") REFERENCES "public"."document"("workspace_id","id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "document_signature" ADD CONSTRAINT "document_signature_signer_fk" FOREIGN KEY ("workspace_id","signer_id") REFERENCES "public"."document_signer"("workspace_id","id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "document_signature" ADD CONSTRAINT "document_signature_version_fk" FOREIGN KEY ("workspace_id","version_id") REFERENCES "public"."document_version"("workspace_id","id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "document_signature" ADD CONSTRAINT "document_signature_membership_fk" FOREIGN KEY ("workspace_id","membership_id") REFERENCES "public"."membership"("workspace_id","id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "document_signer" ADD CONSTRAINT "document_signer_workspace_id_workspace_id_fk" FOREIGN KEY ("workspace_id") REFERENCES "public"."workspace"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "document_signer" ADD CONSTRAINT "document_signer_document_fk" FOREIGN KEY ("workspace_id","document_id") REFERENCES "public"."document"("workspace_id","id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "document_signer" ADD CONSTRAINT "document_signer_company_fk" FOREIGN KEY ("workspace_id","company_id") REFERENCES "public"."company"("workspace_id","id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "document_signer" ADD CONSTRAINT "document_signer_membership_fk" FOREIGN KEY ("workspace_id","membership_id") REFERENCES "public"."membership"("workspace_id","id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "document_version" ADD CONSTRAINT "document_version_workspace_id_workspace_id_fk" FOREIGN KEY ("workspace_id") REFERENCES "public"."workspace"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "document_version" ADD CONSTRAINT "document_version_document_fk" FOREIGN KEY ("workspace_id","document_id") REFERENCES "public"."document"("workspace_id","id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "document_version" ADD CONSTRAINT "document_version_created_by_fk" FOREIGN KEY ("workspace_id","created_by_id") REFERENCES "public"."membership"("workspace_id","id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
CREATE INDEX "document_workspace_status_idx" ON "document" USING btree ("workspace_id","status");--> statement-breakpoint
CREATE INDEX "document_workspace_company_idx" ON "document" USING btree ("workspace_id","company_id");--> statement-breakpoint
CREATE INDEX "document_workspace_deal_idx" ON "document" USING btree ("workspace_id","deal_id");--> statement-breakpoint
CREATE INDEX "document_workspace_project_idx" ON "document" USING btree ("workspace_id","project_id");--> statement-breakpoint
CREATE INDEX "document_comment_document_idx" ON "document_comment" USING btree ("workspace_id","document_id");--> statement-breakpoint
CREATE INDEX "document_event_document_idx" ON "document_event" USING btree ("workspace_id","document_id","created_at");--> statement-breakpoint
CREATE INDEX "document_signer_document_idx" ON "document_signer" USING btree ("workspace_id","document_id");--> statement-breakpoint
CREATE POLICY "document_in_workspace" ON "document" AS PERMISSIVE FOR ALL TO "basewyse_app" USING ("document"."workspace_id" = nullif(current_setting('app.workspace_id', true), '')::uuid) WITH CHECK ("document"."workspace_id" = nullif(current_setting('app.workspace_id', true), '')::uuid);--> statement-breakpoint
CREATE POLICY "document_client" ON "document" AS RESTRICTIVE FOR ALL TO "basewyse_app" USING ((nullif(current_setting('app.client_company_id', true), '')::uuid is null or ("document"."company_id" = nullif(current_setting('app.client_company_id', true), '')::uuid and "document"."status" not in ('draft', 'in_review')))) WITH CHECK ((nullif(current_setting('app.client_company_id', true), '')::uuid is null or ("document"."company_id" = nullif(current_setting('app.client_company_id', true), '')::uuid and "document"."status" not in ('draft', 'in_review'))));--> statement-breakpoint
CREATE POLICY "document_staff" ON "document" AS RESTRICTIVE FOR ALL TO "basewyse_app" USING ((nullif(current_setting('app.client_company_id', true), '')::uuid is not null or (coalesce(current_setting('app.scope.documents', true), '') = 'all'
    or (coalesce(current_setting('app.scope.documents', true), '') in ('own', 'project') and ("document"."created_by_id" = nullif(current_setting('app.membership_id', true), '')::uuid
      or exists (select 1 from "deal" d where d."id" = "document"."deal_id" and d."owner_id" = nullif(current_setting('app.membership_id', true), '')::uuid)))
    or (coalesce(current_setting('app.scope.documents', true), '') = 'project' and "document"."project_id" is not null and staff_on_project("document"."project_id"))))) WITH CHECK ((nullif(current_setting('app.client_company_id', true), '')::uuid is not null or (coalesce(current_setting('app.scope.documents', true), '') = 'all'
    or (coalesce(current_setting('app.scope.documents', true), '') in ('own', 'project') and ("document"."created_by_id" = nullif(current_setting('app.membership_id', true), '')::uuid
      or exists (select 1 from "deal" d where d."id" = "document"."deal_id" and d."owner_id" = nullif(current_setting('app.membership_id', true), '')::uuid)))
    or (coalesce(current_setting('app.scope.documents', true), '') = 'project' and "document"."project_id" is not null and staff_on_project("document"."project_id")))));--> statement-breakpoint
CREATE POLICY "document_comment_in_workspace" ON "document_comment" AS PERMISSIVE FOR ALL TO "basewyse_app" USING ("document_comment"."workspace_id" = nullif(current_setting('app.workspace_id', true), '')::uuid) WITH CHECK ("document_comment"."workspace_id" = nullif(current_setting('app.workspace_id', true), '')::uuid);--> statement-breakpoint
CREATE POLICY "document_comment_client" ON "document_comment" AS RESTRICTIVE FOR ALL TO "basewyse_app" USING ((nullif(current_setting('app.client_company_id', true), '')::uuid is null or (false))) WITH CHECK ((nullif(current_setting('app.client_company_id', true), '')::uuid is null or (false)));--> statement-breakpoint
CREATE POLICY "document_comment_staff" ON "document_comment" AS RESTRICTIVE FOR ALL TO "basewyse_app" USING ((nullif(current_setting('app.client_company_id', true), '')::uuid is not null or (exists (select 1 from "document" d where d."id" = "document_comment"."document_id")))) WITH CHECK ((nullif(current_setting('app.client_company_id', true), '')::uuid is not null or (exists (select 1 from "document" d where d."id" = "document_comment"."document_id"))));--> statement-breakpoint
CREATE POLICY "document_event_in_workspace" ON "document_event" AS PERMISSIVE FOR ALL TO "basewyse_app" USING ("document_event"."workspace_id" = nullif(current_setting('app.workspace_id', true), '')::uuid) WITH CHECK ("document_event"."workspace_id" = nullif(current_setting('app.workspace_id', true), '')::uuid);--> statement-breakpoint
CREATE POLICY "document_event_client" ON "document_event" AS RESTRICTIVE FOR ALL TO "basewyse_app" USING ((nullif(current_setting('app.client_company_id', true), '')::uuid is null or (exists (select 1 from "document" d where d."id" = "document_event"."document_id")))) WITH CHECK ((nullif(current_setting('app.client_company_id', true), '')::uuid is null or (exists (select 1 from "document" d where d."id" = "document_event"."document_id"))));--> statement-breakpoint
CREATE POLICY "document_event_staff" ON "document_event" AS RESTRICTIVE FOR ALL TO "basewyse_app" USING ((nullif(current_setting('app.client_company_id', true), '')::uuid is not null or (exists (select 1 from "document" d where d."id" = "document_event"."document_id")))) WITH CHECK ((nullif(current_setting('app.client_company_id', true), '')::uuid is not null or (exists (select 1 from "document" d where d."id" = "document_event"."document_id"))));--> statement-breakpoint
CREATE POLICY "document_signature_in_workspace" ON "document_signature" AS PERMISSIVE FOR ALL TO "basewyse_app" USING ("document_signature"."workspace_id" = nullif(current_setting('app.workspace_id', true), '')::uuid) WITH CHECK ("document_signature"."workspace_id" = nullif(current_setting('app.workspace_id', true), '')::uuid);--> statement-breakpoint
CREATE POLICY "document_signature_client" ON "document_signature" AS RESTRICTIVE FOR ALL TO "basewyse_app" USING ((nullif(current_setting('app.client_company_id', true), '')::uuid is null or (exists (select 1 from "document" d where d."id" = "document_signature"."document_id")))) WITH CHECK ((nullif(current_setting('app.client_company_id', true), '')::uuid is null or (exists (select 1 from "document" d where d."id" = "document_signature"."document_id"))));--> statement-breakpoint
CREATE POLICY "document_signature_staff" ON "document_signature" AS RESTRICTIVE FOR ALL TO "basewyse_app" USING ((nullif(current_setting('app.client_company_id', true), '')::uuid is not null or (exists (select 1 from "document" d where d."id" = "document_signature"."document_id")))) WITH CHECK ((nullif(current_setting('app.client_company_id', true), '')::uuid is not null or (exists (select 1 from "document" d where d."id" = "document_signature"."document_id"))));--> statement-breakpoint
CREATE POLICY "document_signer_in_workspace" ON "document_signer" AS PERMISSIVE FOR ALL TO "basewyse_app" USING ("document_signer"."workspace_id" = nullif(current_setting('app.workspace_id', true), '')::uuid) WITH CHECK ("document_signer"."workspace_id" = nullif(current_setting('app.workspace_id', true), '')::uuid);--> statement-breakpoint
CREATE POLICY "document_signer_client" ON "document_signer" AS RESTRICTIVE FOR ALL TO "basewyse_app" USING ((nullif(current_setting('app.client_company_id', true), '')::uuid is null or (exists (select 1 from "document" d where d."id" = "document_signer"."document_id")))) WITH CHECK ((nullif(current_setting('app.client_company_id', true), '')::uuid is null or (exists (select 1 from "document" d where d."id" = "document_signer"."document_id"))));--> statement-breakpoint
CREATE POLICY "document_signer_staff" ON "document_signer" AS RESTRICTIVE FOR ALL TO "basewyse_app" USING ((nullif(current_setting('app.client_company_id', true), '')::uuid is not null or (exists (select 1 from "document" d where d."id" = "document_signer"."document_id")))) WITH CHECK ((nullif(current_setting('app.client_company_id', true), '')::uuid is not null or (exists (select 1 from "document" d where d."id" = "document_signer"."document_id"))));--> statement-breakpoint
CREATE POLICY "document_version_in_workspace" ON "document_version" AS PERMISSIVE FOR ALL TO "basewyse_app" USING ("document_version"."workspace_id" = nullif(current_setting('app.workspace_id', true), '')::uuid) WITH CHECK ("document_version"."workspace_id" = nullif(current_setting('app.workspace_id', true), '')::uuid);--> statement-breakpoint
CREATE POLICY "document_version_client" ON "document_version" AS RESTRICTIVE FOR ALL TO "basewyse_app" USING ((nullif(current_setting('app.client_company_id', true), '')::uuid is null or (exists (select 1 from "document" d where d."id" = "document_version"."document_id")))) WITH CHECK ((nullif(current_setting('app.client_company_id', true), '')::uuid is null or (exists (select 1 from "document" d where d."id" = "document_version"."document_id"))));--> statement-breakpoint
CREATE POLICY "document_version_staff" ON "document_version" AS RESTRICTIVE FOR ALL TO "basewyse_app" USING ((nullif(current_setting('app.client_company_id', true), '')::uuid is not null or (exists (select 1 from "document" d where d."id" = "document_version"."document_id")))) WITH CHECK ((nullif(current_setting('app.client_company_id', true), '')::uuid is not null or (exists (select 1 from "document" d where d."id" = "document_version"."document_id"))));--> statement-breakpoint
-- Every move a document's status may make: DOCUMENT_MOVES in src/documents.ts, which the tests
-- check against this function.
CREATE FUNCTION document_status_moves(from_status text, to_status text) RETURNS boolean
  LANGUAGE sql IMMUTABLE AS $$
  SELECT (from_status, to_status) IN (VALUES
    ('draft', 'in_review'), ('draft', 'sent'), ('draft', 'void'),
    ('in_review', 'draft'), ('in_review', 'sent'), ('in_review', 'void'),
    ('sent', 'draft'), ('sent', 'partly_signed'), ('sent', 'executed'), ('sent', 'void'), ('sent', 'expired'),
    ('partly_signed', 'executed'), ('partly_signed', 'void'), ('partly_signed', 'expired'),
    ('executed', 'superseded'), ('executed', 'expired'))
$$;--> statement-breakpoint
-- A document's guard: statuses move only as above; what is out for signing keeps its terms; an
-- executed document is locked, its hash checked against the version it names; finished documents
-- never change; only drafts are deleted.
CREATE FUNCTION document_guard() RETURNS trigger LANGUAGE plpgsql AS $$
DECLARE
  locked record;
  changed jsonb;
BEGIN
  IF TG_OP = 'DELETE' THEN
    IF pg_trigger_depth() > 1 OR OLD.status = 'draft' THEN
      RETURN OLD;
    END IF;
    RAISE EXCEPTION 'only a draft document is deleted; void it instead'
      USING ERRCODE = 'insufficient_privilege';
  END IF;
  IF NEW.status <> OLD.status AND NOT document_status_moves(OLD.status::text, NEW.status::text) THEN
    RAISE EXCEPTION 'a document never moves from % to %', OLD.status, NEW.status
      USING ERRCODE = 'check_violation';
  END IF;
  IF OLD.status IN ('superseded', 'void', 'expired') THEN
    RAISE EXCEPTION 'a % document is never changed', OLD.status USING ERRCODE = 'insufficient_privilege';
  END IF;
  changed := (SELECT jsonb_object_agg(n.key, n.value) FROM jsonb_each(to_jsonb(NEW)) n
    WHERE n.value IS DISTINCT FROM to_jsonb(OLD) -> n.key);
  changed := coalesce(changed, '{}'::jsonb) - 'updated_at';
  IF OLD.status = 'executed' AND (changed - 'status') <> '{}'::jsonb THEN
    RAISE EXCEPTION 'an executed document is locked: it only becomes superseded or expired'
      USING ERRCODE = 'insufficient_privilege';
  END IF;
  IF OLD.status IN ('sent', 'partly_signed') AND NEW.status IN ('sent', 'partly_signed', 'executed')
    AND changed ?| ARRAY['fields', 'template_version_id', 'company_id', 'kind', 'title',
      'identity_included', 'effective_on', 'current_version_id', 'amends_id', 'supersedes_id'] THEN
    RAISE EXCEPTION 'a document out for signing keeps its terms; withdraw it to change them'
      USING ERRCODE = 'insufficient_privilege';
  END IF;
  IF NEW.status = 'executed' AND OLD.status <> 'executed' THEN
    SELECT v.sha256, v.kind INTO locked FROM document_version v
      WHERE v.id = NEW.executed_version_id AND v.document_id = NEW.id;
    IF locked IS NULL OR locked.sha256 <> NEW.executed_sha256 OR locked.kind NOT IN ('executed', 'signed_scan') THEN
      RAISE EXCEPTION 'an executed document names its executed version and that version''s hash'
        USING ERRCODE = 'check_violation';
    END IF;
  END IF;
  RETURN NEW;
END $$;--> statement-breakpoint
CREATE TRIGGER document_guarded BEFORE UPDATE OR DELETE ON "document"
  FOR EACH ROW EXECUTE FUNCTION document_guard();--> statement-breakpoint
-- Signers change only while the document does.
CREATE FUNCTION document_signer_guard() RETURNS trigger LANGUAGE plpgsql AS $$
DECLARE
  doc uuid := CASE WHEN TG_OP = 'DELETE' THEN OLD.document_id ELSE NEW.document_id END;
BEGIN
  IF TG_OP = 'DELETE' AND pg_trigger_depth() > 1 THEN
    RETURN OLD;
  END IF;
  IF NOT EXISTS (SELECT 1 FROM document d WHERE d.id = doc AND d.status IN ('draft', 'in_review')) THEN
    RAISE EXCEPTION 'signers change only while the document is a draft or in review'
      USING ERRCODE = 'insufficient_privilege';
  END IF;
  RETURN CASE WHEN TG_OP = 'DELETE' THEN OLD ELSE NEW END;
END $$;--> statement-breakpoint
CREATE TRIGGER document_signer_guarded BEFORE INSERT OR UPDATE OR DELETE ON "document_signer"
  FOR EACH ROW EXECUTE FUNCTION document_signer_guard();--> statement-breakpoint
-- A signature is made against the version out for signing, by one of the document's signers,
-- with that version's hash.
CREATE FUNCTION document_signature_check() RETURNS trigger LANGUAGE plpgsql AS $$
BEGIN
  IF NOT EXISTS (
    SELECT 1 FROM document d
      JOIN document_version v ON v.id = d.current_version_id
      JOIN document_signer s ON s.document_id = d.id
    WHERE d.id = NEW.document_id AND d.status IN ('sent', 'partly_signed')
      AND v.id = NEW.version_id AND v.sha256 = NEW.sha256 AND s.id = NEW.signer_id
  ) THEN
    RAISE EXCEPTION 'a signature is made by one of the document''s signers, against the version out for signing'
      USING ERRCODE = 'check_violation';
  END IF;
  RETURN NEW;
END $$;--> statement-breakpoint
CREATE TRIGGER document_signature_checked BEFORE INSERT ON "document_signature"
  FOR EACH ROW EXECUTE FUNCTION document_signature_check();--> statement-breakpoint
CREATE TRIGGER document_version_frozen BEFORE UPDATE OR DELETE ON "document_version"
  FOR EACH ROW EXECUTE FUNCTION never_changed('a version is frozen; add a new one');--> statement-breakpoint
CREATE TRIGGER document_signature_kept BEFORE UPDATE OR DELETE ON "document_signature"
  FOR EACH ROW EXECUTE FUNCTION never_changed('a signature is kept as made');--> statement-breakpoint
CREATE TRIGGER document_event_kept BEFORE UPDATE OR DELETE ON "document_event"
  FOR EACH ROW EXECUTE FUNCTION never_changed('the audit trail is kept as written');--> statement-breakpoint
CREATE TRIGGER document_comment_kept BEFORE UPDATE OR DELETE ON "document_comment"
  FOR EACH ROW EXECUTE FUNCTION never_changed('comments are kept as written');--> statement-breakpoint
GRANT SELECT, INSERT, UPDATE, DELETE ON "document", "document_signer" TO basewyse_app;--> statement-breakpoint
GRANT SELECT, INSERT ON "document_version", "document_signature", "document_comment", "document_event" TO basewyse_app;--> statement-breakpoint
-- The presets as they are now in permissions.ts: reviewing documents, and documents for sales.
UPDATE "role" SET "permissions" = (
  SELECT array_agg(DISTINCT p ORDER BY p) FROM unnest("permissions" || CASE "preset"
    WHEN 'ceo' THEN ARRAY['document.review', 'document.view.own']
    WHEN 'coo' THEN ARRAY['document.review', 'document.void']
    WHEN 'sales_lead' THEN ARRAY['document.view.all']
    WHEN 'sales_rep' THEN ARRAY['document.view.own']
  END) AS p
) WHERE "preset" IN ('ceo', 'coo', 'sales_lead', 'sales_rep');
