CREATE TYPE "public"."restricted_kind" AS ENUM('identity', 'tax');--> statement-breakpoint
CREATE TYPE "public"."party_kind" AS ENUM('client', 'agency_partner', 'vendor', 'contractor', 'advisor', 'authority');--> statement-breakpoint
CREATE TABLE "audit_event" (
	"id" uuid PRIMARY KEY DEFAULT pg_catalog.gen_random_uuid() NOT NULL,
	"workspace_id" uuid NOT NULL,
	"membership_id" uuid,
	"action" text NOT NULL,
	"subject_type" text NOT NULL,
	"subject_id" uuid NOT NULL,
	"detail" jsonb DEFAULT '{}'::jsonb NOT NULL,
	"ip" text,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL
);
--> statement-breakpoint
ALTER TABLE "audit_event" ENABLE ROW LEVEL SECURITY;--> statement-breakpoint
CREATE TABLE "party_restricted" (
	"id" uuid PRIMARY KEY DEFAULT pg_catalog.gen_random_uuid() NOT NULL,
	"workspace_id" uuid NOT NULL,
	"company_id" uuid NOT NULL,
	"kind" "restricted_kind" NOT NULL,
	"label" text NOT NULL,
	"value" text NOT NULL,
	"reason" text NOT NULL,
	"entered_by_id" uuid NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "party_restricted_reason_check" CHECK (char_length(btrim("party_restricted"."reason")) between 3 and 500),
	CONSTRAINT "party_restricted_label_check" CHECK (char_length("party_restricted"."label") between 1 and 60),
	CONSTRAINT "party_restricted_value_check" CHECK (char_length("party_restricted"."value") <= 120)
);
--> statement-breakpoint
ALTER TABLE "party_restricted" ENABLE ROW LEVEL SECURITY;--> statement-breakpoint
ALTER TABLE "company" ADD COLUMN "kind" "party_kind" DEFAULT 'client' NOT NULL;--> statement-breakpoint
ALTER TABLE "company" ADD COLUMN "individual" boolean DEFAULT false NOT NULL;--> statement-breakpoint
ALTER TABLE "company" ADD COLUMN "country" text;--> statement-breakpoint
ALTER TABLE "company" ADD COLUMN "legal_name" text DEFAULT '' NOT NULL;--> statement-breakpoint
ALTER TABLE "company" ADD COLUMN "address" text DEFAULT '' NOT NULL;--> statement-breakpoint
ALTER TABLE "company" ADD COLUMN "email" text DEFAULT '' NOT NULL;--> statement-breakpoint
ALTER TABLE "company" ADD COLUMN "website" text DEFAULT '' NOT NULL;--> statement-breakpoint
ALTER TABLE "company" ADD COLUMN "registration_number" text DEFAULT '' NOT NULL;--> statement-breakpoint
ALTER TABLE "company" ADD COLUMN "signatory_name" text DEFAULT '' NOT NULL;--> statement-breakpoint
ALTER TABLE "company" ADD COLUMN "signatory_title" text DEFAULT '' NOT NULL;--> statement-breakpoint
ALTER TABLE "company" ADD COLUMN "details" jsonb DEFAULT '{}'::jsonb NOT NULL;--> statement-breakpoint
ALTER TABLE "audit_event" ADD CONSTRAINT "audit_event_workspace_id_workspace_id_fk" FOREIGN KEY ("workspace_id") REFERENCES "public"."workspace"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "audit_event" ADD CONSTRAINT "audit_event_membership_fk" FOREIGN KEY ("workspace_id","membership_id") REFERENCES "public"."membership"("workspace_id","id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "party_restricted" ADD CONSTRAINT "party_restricted_workspace_id_workspace_id_fk" FOREIGN KEY ("workspace_id") REFERENCES "public"."workspace"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "party_restricted" ADD CONSTRAINT "party_restricted_company_fk" FOREIGN KEY ("workspace_id","company_id") REFERENCES "public"."company"("workspace_id","id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "party_restricted" ADD CONSTRAINT "party_restricted_entered_by_fk" FOREIGN KEY ("workspace_id","entered_by_id") REFERENCES "public"."membership"("workspace_id","id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
CREATE INDEX "audit_event_subject_idx" ON "audit_event" USING btree ("workspace_id","subject_type","subject_id");--> statement-breakpoint
CREATE INDEX "party_restricted_company_idx" ON "party_restricted" USING btree ("workspace_id","company_id","kind","label");--> statement-breakpoint
ALTER TABLE "company" ADD CONSTRAINT "company_country_check" CHECK ("company"."country" ~ '^[A-Z]{2}$');--> statement-breakpoint
CREATE POLICY "audit_event_in_workspace" ON "audit_event" AS PERMISSIVE FOR ALL TO "basewyse_app" USING ("audit_event"."workspace_id" = nullif(current_setting('app.workspace_id', true), '')::uuid) WITH CHECK ("audit_event"."workspace_id" = nullif(current_setting('app.workspace_id', true), '')::uuid);--> statement-breakpoint
CREATE POLICY "audit_event_client" ON "audit_event" AS RESTRICTIVE FOR ALL TO "basewyse_app" USING ((nullif(current_setting('app.client_company_id', true), '')::uuid is null or (false))) WITH CHECK ((nullif(current_setting('app.client_company_id', true), '')::uuid is null or (false)));--> statement-breakpoint
CREATE POLICY "audit_event_staff" ON "audit_event" AS RESTRICTIVE FOR ALL TO "basewyse_app" USING ((nullif(current_setting('app.client_company_id', true), '')::uuid is not null or (coalesce(current_setting('app.scope.audit', true), '') = 'all'))) WITH CHECK ((nullif(current_setting('app.client_company_id', true), '')::uuid is not null or ("audit_event"."membership_id" = nullif(current_setting('app.membership_id', true), '')::uuid)));--> statement-breakpoint
CREATE POLICY "party_restricted_in_workspace" ON "party_restricted" AS PERMISSIVE FOR ALL TO "basewyse_app" USING ("party_restricted"."workspace_id" = nullif(current_setting('app.workspace_id', true), '')::uuid) WITH CHECK ("party_restricted"."workspace_id" = nullif(current_setting('app.workspace_id', true), '')::uuid);--> statement-breakpoint
CREATE POLICY "party_restricted_client" ON "party_restricted" AS RESTRICTIVE FOR ALL TO "basewyse_app" USING ((nullif(current_setting('app.client_company_id', true), '')::uuid is null or (false))) WITH CHECK ((nullif(current_setting('app.client_company_id', true), '')::uuid is null or (false)));--> statement-breakpoint
CREATE POLICY "party_restricted_staff" ON "party_restricted" AS RESTRICTIVE FOR ALL TO "basewyse_app" USING ((nullif(current_setting('app.client_company_id', true), '')::uuid is not null or (("party_restricted"."kind" = 'identity' and coalesce(current_setting('app.scope.party_identity', true), '') = 'all') or ("party_restricted"."kind" = 'tax' and coalesce(current_setting('app.scope.party_tax', true), '') = 'all')))) WITH CHECK ((nullif(current_setting('app.client_company_id', true), '')::uuid is not null or (("party_restricted"."kind" = 'identity' and coalesce(current_setting('app.scope.party_identity', true), '') = 'all') or ("party_restricted"."kind" = 'tax' and coalesce(current_setting('app.scope.party_tax', true), '') = 'all'))));--> statement-breakpoint
-- Restricted numbers and the audit log are records: never changed, never deleted (docs/adr/0015).
CREATE TRIGGER party_restricted_kept BEFORE UPDATE OR DELETE ON "party_restricted"
  FOR EACH ROW EXECUTE FUNCTION never_changed('record a new entry instead');--> statement-breakpoint
CREATE TRIGGER audit_event_kept BEFORE UPDATE OR DELETE ON "audit_event"
  FOR EACH ROW EXECUTE FUNCTION never_changed('the audit log is kept as written');--> statement-breakpoint
GRANT SELECT, INSERT ON "party_restricted", "audit_event" TO basewyse_app;--> statement-breakpoint
-- The presets as they are now in permissions.ts: the new restricted-number permissions for the
-- roles that handle parties' paperwork. A workspace that changed a preset keeps its own changes.
UPDATE "role" SET "permissions" = (
  SELECT array_agg(DISTINCT p ORDER BY p) FROM unnest("permissions" || CASE "preset"
    WHEN 'ceo' THEN ARRAY['party.identity.view', 'party.identity.manage']
    WHEN 'coo' THEN ARRAY['party.tax.view', 'party.identity.view', 'party.identity.manage']
    WHEN 'cfo' THEN ARRAY['party.identity.view']
  END) AS p
) WHERE "preset" IN ('ceo', 'coo', 'cfo');
