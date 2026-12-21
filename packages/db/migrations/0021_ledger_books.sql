CREATE TABLE "entry_receipt" (
	"id" uuid PRIMARY KEY DEFAULT pg_catalog.gen_random_uuid() NOT NULL,
	"workspace_id" uuid NOT NULL,
	"entry_id" uuid NOT NULL,
	"file_name" text NOT NULL,
	"content_type" text DEFAULT 'application/octet-stream' NOT NULL,
	"size" bigint DEFAULT 0 NOT NULL,
	"sha256" text,
	"storage_key" text,
	"uploaded_by_id" uuid NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "entry_receipt_file_check" CHECK (("entry_receipt"."storage_key" is null) = ("entry_receipt"."sha256" is null))
);
--> statement-breakpoint
ALTER TABLE "entry_receipt" ENABLE ROW LEVEL SECURITY;--> statement-breakpoint
CREATE TABLE "entry_sequence" (
	"workspace_id" uuid NOT NULL,
	"month" date NOT NULL,
	"last_number" integer NOT NULL,
	CONSTRAINT "entry_sequence_pkey" PRIMARY KEY("workspace_id","month")
);
--> statement-breakpoint
ALTER TABLE "entry_sequence" ENABLE ROW LEVEL SECURITY;--> statement-breakpoint
CREATE TABLE "period_event" (
	"id" uuid PRIMARY KEY DEFAULT pg_catalog.gen_random_uuid() NOT NULL,
	"workspace_id" uuid NOT NULL,
	"month" date NOT NULL,
	"action" text NOT NULL,
	"sha256" text NOT NULL,
	"reason" text DEFAULT '' NOT NULL,
	"by_id" uuid NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "period_event_action_check" CHECK ("period_event"."action" in ('close', 'reopen')),
	CONSTRAINT "period_event_reason_check" CHECK ("period_event"."action" = 'close' or char_length(btrim("period_event"."reason")) > 0)
);
--> statement-breakpoint
ALTER TABLE "period_event" ENABLE ROW LEVEL SECURITY;--> statement-breakpoint
CREATE TABLE "period_lock" (
	"workspace_id" uuid NOT NULL,
	"month" date NOT NULL,
	"sha256" text NOT NULL,
	"closed_by_id" uuid NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "period_lock_pkey" PRIMARY KEY("workspace_id","month"),
	CONSTRAINT "period_lock_month_check" CHECK (extract(day from "period_lock"."month") = 1)
);
--> statement-breakpoint
ALTER TABLE "period_lock" ENABLE ROW LEVEL SECURITY;--> statement-breakpoint
ALTER TABLE "invoice" ADD COLUMN "advance" boolean DEFAULT false NOT NULL;--> statement-breakpoint
ALTER TABLE "invoice" ADD COLUMN "recognised_at" timestamp with time zone;--> statement-breakpoint
ALTER TABLE "entry_receipt" ADD CONSTRAINT "entry_receipt_workspace_id_workspace_id_fk" FOREIGN KEY ("workspace_id") REFERENCES "public"."workspace"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "entry_receipt" ADD CONSTRAINT "entry_receipt_entry_fk" FOREIGN KEY ("workspace_id","entry_id") REFERENCES "public"."journal_entry"("workspace_id","id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "entry_receipt" ADD CONSTRAINT "entry_receipt_uploaded_by_fk" FOREIGN KEY ("workspace_id","uploaded_by_id") REFERENCES "public"."membership"("workspace_id","id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "entry_sequence" ADD CONSTRAINT "entry_sequence_workspace_id_workspace_id_fk" FOREIGN KEY ("workspace_id") REFERENCES "public"."workspace"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "period_event" ADD CONSTRAINT "period_event_workspace_id_workspace_id_fk" FOREIGN KEY ("workspace_id") REFERENCES "public"."workspace"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "period_event" ADD CONSTRAINT "period_event_by_fk" FOREIGN KEY ("workspace_id","by_id") REFERENCES "public"."membership"("workspace_id","id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "period_lock" ADD CONSTRAINT "period_lock_workspace_id_workspace_id_fk" FOREIGN KEY ("workspace_id") REFERENCES "public"."workspace"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "period_lock" ADD CONSTRAINT "period_lock_closed_by_fk" FOREIGN KEY ("workspace_id","closed_by_id") REFERENCES "public"."membership"("workspace_id","id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
CREATE INDEX "entry_receipt_entry_idx" ON "entry_receipt" USING btree ("workspace_id","entry_id");--> statement-breakpoint
CREATE INDEX "period_event_month_idx" ON "period_event" USING btree ("workspace_id","month");--> statement-breakpoint
CREATE POLICY "entry_receipt_in_workspace" ON "entry_receipt" AS PERMISSIVE FOR ALL TO "basewyse_app" USING ("entry_receipt"."workspace_id" = nullif(current_setting('app.workspace_id', true), '')::uuid) WITH CHECK ("entry_receipt"."workspace_id" = nullif(current_setting('app.workspace_id', true), '')::uuid);--> statement-breakpoint
CREATE POLICY "entry_receipt_client" ON "entry_receipt" AS RESTRICTIVE FOR ALL TO "basewyse_app" USING ((nullif(current_setting('app.client_company_id', true), '')::uuid is null or (false))) WITH CHECK ((nullif(current_setting('app.client_company_id', true), '')::uuid is null or (false)));--> statement-breakpoint
CREATE POLICY "entry_receipt_staff" ON "entry_receipt" AS RESTRICTIVE FOR ALL TO "basewyse_app" USING ((nullif(current_setting('app.client_company_id', true), '')::uuid is not null or (exists (select 1 from "journal_entry" e where e."id" = "entry_receipt"."entry_id")))) WITH CHECK ((nullif(current_setting('app.client_company_id', true), '')::uuid is not null or (exists (select 1 from "journal_entry" e where e."id" = "entry_receipt"."entry_id"))));--> statement-breakpoint
CREATE POLICY "entry_sequence_in_workspace" ON "entry_sequence" AS PERMISSIVE FOR ALL TO "basewyse_app" USING ("entry_sequence"."workspace_id" = nullif(current_setting('app.workspace_id', true), '')::uuid) WITH CHECK ("entry_sequence"."workspace_id" = nullif(current_setting('app.workspace_id', true), '')::uuid);--> statement-breakpoint
CREATE POLICY "entry_sequence_client" ON "entry_sequence" AS RESTRICTIVE FOR ALL TO "basewyse_app" USING ((nullif(current_setting('app.client_company_id', true), '')::uuid is null or (false))) WITH CHECK ((nullif(current_setting('app.client_company_id', true), '')::uuid is null or (false)));--> statement-breakpoint
CREATE POLICY "entry_sequence_staff" ON "entry_sequence" AS RESTRICTIVE FOR ALL TO "basewyse_app" USING ((nullif(current_setting('app.client_company_id', true), '')::uuid is not null or (true))) WITH CHECK ((nullif(current_setting('app.client_company_id', true), '')::uuid is not null or (true)));--> statement-breakpoint
CREATE POLICY "period_event_in_workspace" ON "period_event" AS PERMISSIVE FOR ALL TO "basewyse_app" USING ("period_event"."workspace_id" = nullif(current_setting('app.workspace_id', true), '')::uuid) WITH CHECK ("period_event"."workspace_id" = nullif(current_setting('app.workspace_id', true), '')::uuid);--> statement-breakpoint
CREATE POLICY "period_event_client" ON "period_event" AS RESTRICTIVE FOR ALL TO "basewyse_app" USING ((nullif(current_setting('app.client_company_id', true), '')::uuid is null or (false))) WITH CHECK ((nullif(current_setting('app.client_company_id', true), '')::uuid is null or (false)));--> statement-breakpoint
CREATE POLICY "period_event_staff" ON "period_event" AS RESTRICTIVE FOR ALL TO "basewyse_app" USING ((nullif(current_setting('app.client_company_id', true), '')::uuid is not null or (coalesce(current_setting('app.scope.ledger', true), '') = 'all'))) WITH CHECK ((nullif(current_setting('app.client_company_id', true), '')::uuid is not null or (true)));--> statement-breakpoint
CREATE POLICY "period_lock_in_workspace" ON "period_lock" AS PERMISSIVE FOR ALL TO "basewyse_app" USING ("period_lock"."workspace_id" = nullif(current_setting('app.workspace_id', true), '')::uuid) WITH CHECK ("period_lock"."workspace_id" = nullif(current_setting('app.workspace_id', true), '')::uuid);--> statement-breakpoint
CREATE POLICY "period_lock_client" ON "period_lock" AS RESTRICTIVE FOR ALL TO "basewyse_app" USING ((nullif(current_setting('app.client_company_id', true), '')::uuid is null or (false))) WITH CHECK ((nullif(current_setting('app.client_company_id', true), '')::uuid is null or (false)));--> statement-breakpoint
CREATE POLICY "period_lock_staff" ON "period_lock" AS RESTRICTIVE FOR ALL TO "basewyse_app" USING ((nullif(current_setting('app.client_company_id', true), '')::uuid is not null or (true))) WITH CHECK ((nullif(current_setting('app.client_company_id', true), '')::uuid is not null or (true)));
-- Written by hand.
GRANT SELECT, INSERT, UPDATE ON "entry_sequence" TO basewyse_app;--> statement-breakpoint
GRANT SELECT, INSERT, DELETE ON "period_lock" TO basewyse_app;--> statement-breakpoint
GRANT SELECT, INSERT ON "period_event" TO basewyse_app;--> statement-breakpoint
GRANT SELECT, INSERT, DELETE ON "entry_receipt" TO basewyse_app;--> statement-breakpoint
CREATE TRIGGER period_event_append_only BEFORE UPDATE OR DELETE ON "period_event"
  FOR EACH ROW EXECUTE FUNCTION ledger_is_append_only();--> statement-breakpoint
-- A month's fingerprint: SHA-256 of every line of every entry dated in it, in a fixed order.
-- Closing a month keeps it; anyone may check later that the month still hashes the same. Reads
-- past row-level security (sensitive accounts count too), and only for the transaction's own
-- workspace.
CREATE FUNCTION period_hash(ws uuid, first date) RETURNS text
  LANGUAGE sql STABLE SECURITY DEFINER SET search_path = pg_catalog, public AS $$
  SELECT encode(sha256(convert_to(coalesce(string_agg(
    e.id::text || '|' || e.posted_on::text || '|' || coalesce(e.code, '') || '|' || e.memo || '|'
      || l.account_id::text || '|' || l.currency || '|' || l.amount_minor::text || '|' || l.base_minor::text,
    E'\n' ORDER BY e.id, l.id), ''), 'UTF8')), 'hex')
  FROM journal_entry e JOIN journal_line l ON l.entry_id = e.id
  WHERE e.workspace_id = ws
    AND ws = nullif(current_setting('app.workspace_id', true), '')::uuid
    AND e.posted_on >= first AND e.posted_on < (first + interval '1 month')::date
$$;--> statement-breakpoint
-- A closed month takes no new entries, whoever posts them. Reopening is the only way back.
CREATE FUNCTION journal_entry_month_open() RETURNS trigger
  LANGUAGE plpgsql SECURITY DEFINER SET search_path = pg_catalog, public AS $$
BEGIN
  IF EXISTS (SELECT 1 FROM period_lock WHERE workspace_id = NEW.workspace_id
             AND month = date_trunc('month', NEW.posted_on)::date) THEN
    RAISE EXCEPTION 'the month of % is closed: reopen it to post in it', NEW.posted_on
      USING ERRCODE = 'check_violation';
  END IF;
  RETURN NEW;
END $$;--> statement-breakpoint
CREATE TRIGGER journal_entry_month_open BEFORE INSERT ON "journal_entry"
  FOR EACH ROW EXECUTE FUNCTION journal_entry_month_open();--> statement-breakpoint
-- Receipts are part of what a closed month holds: added and removed only while it is open.
CREATE FUNCTION entry_receipt_month_open() RETURNS trigger
  LANGUAGE plpgsql SECURITY DEFINER SET search_path = pg_catalog, public AS $$
DECLARE
  row_ entry_receipt;
BEGIN
  IF TG_OP = 'DELETE' THEN
    IF pg_trigger_depth() > 1 THEN
      RETURN OLD;
    END IF;
    row_ := OLD;
  ELSE
    row_ := NEW;
  END IF;
  IF EXISTS (SELECT 1 FROM journal_entry e JOIN period_lock p
               ON p.workspace_id = e.workspace_id AND p.month = date_trunc('month', e.posted_on)::date
             WHERE e.id = row_.entry_id) THEN
    RAISE EXCEPTION 'the entry''s month is closed, so its receipts are fixed'
      USING ERRCODE = 'check_violation';
  END IF;
  IF TG_OP = 'DELETE' THEN
    RETURN OLD;
  END IF;
  RETURN NEW;
END $$;--> statement-breakpoint
CREATE TRIGGER entry_receipt_month_open BEFORE INSERT OR DELETE ON "entry_receipt"
  FOR EACH ROW EXECUTE FUNCTION entry_receipt_month_open();
