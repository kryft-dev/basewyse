CREATE TYPE "public"."account_kind" AS ENUM('asset', 'liability', 'equity', 'income', 'expense');--> statement-breakpoint
CREATE TYPE "public"."invoice_status" AS ENUM('draft', 'sent', 'void');--> statement-breakpoint
CREATE TYPE "public"."payment_method" AS ENUM('bank_transfer', 'stripe', 'cash', 'other');--> statement-breakpoint
CREATE TABLE "invoice" (
	"id" uuid PRIMARY KEY DEFAULT pg_catalog.gen_random_uuid() NOT NULL,
	"workspace_id" uuid NOT NULL,
	"number" integer,
	"company_id" uuid NOT NULL,
	"project_id" uuid,
	"currency" text NOT NULL,
	"status" "invoice_status" DEFAULT 'draft' NOT NULL,
	"issued_on" date,
	"due_on" date,
	"notes" text DEFAULT '' NOT NULL,
	"total_minor" bigint DEFAULT 0 NOT NULL,
	"created_by_id" uuid NOT NULL,
	"sent_at" timestamp with time zone,
	"sent_by_id" uuid,
	"voided_at" timestamp with time zone,
	"voided_by_id" uuid,
	"void_reason" text,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "invoice_workspace_id_key" UNIQUE("workspace_id","id"),
	CONSTRAINT "invoice_workspace_id_currency_key" UNIQUE("workspace_id","id","currency"),
	CONSTRAINT "invoice_number_key" UNIQUE("workspace_id","number"),
	CONSTRAINT "invoice_currency_check" CHECK ("invoice"."currency" ~ '^[A-Z]{3}$'),
	CONSTRAINT "invoice_total_check" CHECK ("invoice"."total_minor" >= 0),
	CONSTRAINT "invoice_sent_check" CHECK ("invoice"."status" = 'draft' or ("invoice"."status" = 'void' and "invoice"."number" is null) or ("invoice"."number" is not null and "invoice"."issued_on" is not null and "invoice"."due_on" is not null and "invoice"."sent_at" is not null)),
	CONSTRAINT "invoice_due_check" CHECK ("invoice"."due_on" is null or "invoice"."issued_on" is null or "invoice"."due_on" >= "invoice"."issued_on"),
	CONSTRAINT "invoice_void_check" CHECK (("invoice"."status" = 'void') = ("invoice"."voided_at" is not null))
);
--> statement-breakpoint
ALTER TABLE "invoice" ENABLE ROW LEVEL SECURITY;--> statement-breakpoint
CREATE TABLE "invoice_line" (
	"id" uuid PRIMARY KEY DEFAULT pg_catalog.gen_random_uuid() NOT NULL,
	"workspace_id" uuid NOT NULL,
	"invoice_id" uuid NOT NULL,
	"position" integer NOT NULL,
	"description" text NOT NULL,
	"quantity" numeric(12, 2) NOT NULL,
	"unit_price_minor" bigint NOT NULL,
	"amount_minor" bigint NOT NULL,
	CONSTRAINT "invoice_line_position_key" UNIQUE("invoice_id","position"),
	CONSTRAINT "invoice_line_quantity_check" CHECK ("invoice_line"."quantity" > 0),
	CONSTRAINT "invoice_line_price_check" CHECK ("invoice_line"."unit_price_minor" >= 0),
	CONSTRAINT "invoice_line_amount_check" CHECK ("invoice_line"."amount_minor" = round("invoice_line"."quantity" * "invoice_line"."unit_price_minor"))
);
--> statement-breakpoint
ALTER TABLE "invoice_line" ENABLE ROW LEVEL SECURITY;--> statement-breakpoint
CREATE TABLE "invoice_sequence" (
	"workspace_id" uuid PRIMARY KEY NOT NULL,
	"last_number" integer NOT NULL
);
--> statement-breakpoint
ALTER TABLE "invoice_sequence" ENABLE ROW LEVEL SECURITY;--> statement-breakpoint
CREATE TABLE "journal_entry" (
	"id" uuid PRIMARY KEY DEFAULT pg_catalog.gen_random_uuid() NOT NULL,
	"workspace_id" uuid NOT NULL,
	"posted_on" date NOT NULL,
	"memo" text NOT NULL,
	"invoice_id" uuid,
	"payment_id" uuid,
	"reverses_id" uuid,
	"created_by_id" uuid NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "journal_entry_reverses_key" UNIQUE("reverses_id"),
	CONSTRAINT "journal_entry_workspace_id_key" UNIQUE("workspace_id","id")
);
--> statement-breakpoint
ALTER TABLE "journal_entry" ENABLE ROW LEVEL SECURITY;--> statement-breakpoint
CREATE TABLE "journal_line" (
	"id" uuid PRIMARY KEY DEFAULT pg_catalog.gen_random_uuid() NOT NULL,
	"workspace_id" uuid NOT NULL,
	"entry_id" uuid NOT NULL,
	"account_id" uuid NOT NULL,
	"currency" text NOT NULL,
	"amount_minor" bigint NOT NULL,
	CONSTRAINT "journal_line_currency_check" CHECK ("journal_line"."currency" ~ '^[A-Z]{3}$'),
	CONSTRAINT "journal_line_amount_check" CHECK ("journal_line"."amount_minor" <> 0)
);
--> statement-breakpoint
ALTER TABLE "journal_line" ENABLE ROW LEVEL SECURITY;--> statement-breakpoint
CREATE TABLE "ledger_account" (
	"id" uuid PRIMARY KEY DEFAULT pg_catalog.gen_random_uuid() NOT NULL,
	"workspace_id" uuid NOT NULL,
	"code" text NOT NULL,
	"name" text NOT NULL,
	"kind" "account_kind" NOT NULL,
	"company_id" uuid,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "ledger_account_workspace_id_key" UNIQUE("workspace_id","id"),
	CONSTRAINT "ledger_account_code_key" UNIQUE NULLS NOT DISTINCT("workspace_id","code","company_id")
);
--> statement-breakpoint
ALTER TABLE "ledger_account" ENABLE ROW LEVEL SECURITY;--> statement-breakpoint
CREATE TABLE "payment" (
	"id" uuid PRIMARY KEY DEFAULT pg_catalog.gen_random_uuid() NOT NULL,
	"workspace_id" uuid NOT NULL,
	"invoice_id" uuid NOT NULL,
	"currency" text NOT NULL,
	"amount_minor" bigint NOT NULL,
	"received_on" date NOT NULL,
	"method" "payment_method" NOT NULL,
	"reference" text DEFAULT '' NOT NULL,
	"created_by_id" uuid NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "payment_workspace_id_key" UNIQUE("workspace_id","id"),
	CONSTRAINT "payment_amount_check" CHECK ("payment"."amount_minor" > 0)
);
--> statement-breakpoint
ALTER TABLE "payment" ENABLE ROW LEVEL SECURITY;--> statement-breakpoint
ALTER TABLE "invoice" ADD CONSTRAINT "invoice_workspace_id_workspace_id_fk" FOREIGN KEY ("workspace_id") REFERENCES "public"."workspace"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "invoice" ADD CONSTRAINT "invoice_company_fk" FOREIGN KEY ("workspace_id","company_id") REFERENCES "public"."company"("workspace_id","id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "invoice" ADD CONSTRAINT "invoice_project_fk" FOREIGN KEY ("workspace_id","project_id") REFERENCES "public"."project"("workspace_id","id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "invoice" ADD CONSTRAINT "invoice_created_by_fk" FOREIGN KEY ("workspace_id","created_by_id") REFERENCES "public"."membership"("workspace_id","id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "invoice" ADD CONSTRAINT "invoice_sent_by_fk" FOREIGN KEY ("workspace_id","sent_by_id") REFERENCES "public"."membership"("workspace_id","id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "invoice" ADD CONSTRAINT "invoice_voided_by_fk" FOREIGN KEY ("workspace_id","voided_by_id") REFERENCES "public"."membership"("workspace_id","id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "invoice_line" ADD CONSTRAINT "invoice_line_workspace_id_workspace_id_fk" FOREIGN KEY ("workspace_id") REFERENCES "public"."workspace"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "invoice_line" ADD CONSTRAINT "invoice_line_invoice_fk" FOREIGN KEY ("workspace_id","invoice_id") REFERENCES "public"."invoice"("workspace_id","id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "invoice_sequence" ADD CONSTRAINT "invoice_sequence_workspace_id_workspace_id_fk" FOREIGN KEY ("workspace_id") REFERENCES "public"."workspace"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "journal_entry" ADD CONSTRAINT "journal_entry_workspace_id_workspace_id_fk" FOREIGN KEY ("workspace_id") REFERENCES "public"."workspace"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "journal_entry" ADD CONSTRAINT "journal_entry_invoice_fk" FOREIGN KEY ("workspace_id","invoice_id") REFERENCES "public"."invoice"("workspace_id","id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "journal_entry" ADD CONSTRAINT "journal_entry_payment_fk" FOREIGN KEY ("workspace_id","payment_id") REFERENCES "public"."payment"("workspace_id","id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "journal_entry" ADD CONSTRAINT "journal_entry_reverses_fk" FOREIGN KEY ("workspace_id","reverses_id") REFERENCES "public"."journal_entry"("workspace_id","id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "journal_entry" ADD CONSTRAINT "journal_entry_created_by_fk" FOREIGN KEY ("workspace_id","created_by_id") REFERENCES "public"."membership"("workspace_id","id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "journal_line" ADD CONSTRAINT "journal_line_workspace_id_workspace_id_fk" FOREIGN KEY ("workspace_id") REFERENCES "public"."workspace"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "journal_line" ADD CONSTRAINT "journal_line_entry_fk" FOREIGN KEY ("workspace_id","entry_id") REFERENCES "public"."journal_entry"("workspace_id","id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "journal_line" ADD CONSTRAINT "journal_line_account_fk" FOREIGN KEY ("workspace_id","account_id") REFERENCES "public"."ledger_account"("workspace_id","id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "ledger_account" ADD CONSTRAINT "ledger_account_workspace_id_workspace_id_fk" FOREIGN KEY ("workspace_id") REFERENCES "public"."workspace"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "ledger_account" ADD CONSTRAINT "ledger_account_company_fk" FOREIGN KEY ("workspace_id","company_id") REFERENCES "public"."company"("workspace_id","id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "payment" ADD CONSTRAINT "payment_workspace_id_workspace_id_fk" FOREIGN KEY ("workspace_id") REFERENCES "public"."workspace"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "payment" ADD CONSTRAINT "payment_invoice_fk" FOREIGN KEY ("workspace_id","invoice_id","currency") REFERENCES "public"."invoice"("workspace_id","id","currency") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "payment" ADD CONSTRAINT "payment_created_by_fk" FOREIGN KEY ("workspace_id","created_by_id") REFERENCES "public"."membership"("workspace_id","id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
CREATE INDEX "invoice_workspace_status_idx" ON "invoice" USING btree ("workspace_id","status","due_on");--> statement-breakpoint
CREATE INDEX "invoice_workspace_company_idx" ON "invoice" USING btree ("workspace_id","company_id");--> statement-breakpoint
CREATE INDEX "journal_entry_invoice_idx" ON "journal_entry" USING btree ("workspace_id","invoice_id");--> statement-breakpoint
CREATE INDEX "journal_entry_posted_idx" ON "journal_entry" USING btree ("workspace_id","posted_on");--> statement-breakpoint
CREATE INDEX "journal_line_entry_idx" ON "journal_line" USING btree ("entry_id");--> statement-breakpoint
CREATE INDEX "journal_line_account_idx" ON "journal_line" USING btree ("workspace_id","account_id","currency");--> statement-breakpoint
CREATE INDEX "payment_invoice_idx" ON "payment" USING btree ("workspace_id","invoice_id");--> statement-breakpoint
CREATE POLICY "invoice_in_workspace" ON "invoice" AS PERMISSIVE FOR ALL TO "basewyse_app" USING ("invoice"."workspace_id" = nullif(current_setting('app.workspace_id', true), '')::uuid) WITH CHECK ("invoice"."workspace_id" = nullif(current_setting('app.workspace_id', true), '')::uuid);--> statement-breakpoint
CREATE POLICY "invoice_line_in_workspace" ON "invoice_line" AS PERMISSIVE FOR ALL TO "basewyse_app" USING ("invoice_line"."workspace_id" = nullif(current_setting('app.workspace_id', true), '')::uuid) WITH CHECK ("invoice_line"."workspace_id" = nullif(current_setting('app.workspace_id', true), '')::uuid);--> statement-breakpoint
CREATE POLICY "invoice_sequence_in_workspace" ON "invoice_sequence" AS PERMISSIVE FOR ALL TO "basewyse_app" USING ("invoice_sequence"."workspace_id" = nullif(current_setting('app.workspace_id', true), '')::uuid) WITH CHECK ("invoice_sequence"."workspace_id" = nullif(current_setting('app.workspace_id', true), '')::uuid);--> statement-breakpoint
CREATE POLICY "journal_entry_in_workspace" ON "journal_entry" AS PERMISSIVE FOR ALL TO "basewyse_app" USING ("journal_entry"."workspace_id" = nullif(current_setting('app.workspace_id', true), '')::uuid) WITH CHECK ("journal_entry"."workspace_id" = nullif(current_setting('app.workspace_id', true), '')::uuid);--> statement-breakpoint
CREATE POLICY "journal_line_in_workspace" ON "journal_line" AS PERMISSIVE FOR ALL TO "basewyse_app" USING ("journal_line"."workspace_id" = nullif(current_setting('app.workspace_id', true), '')::uuid) WITH CHECK ("journal_line"."workspace_id" = nullif(current_setting('app.workspace_id', true), '')::uuid);--> statement-breakpoint
CREATE POLICY "ledger_account_in_workspace" ON "ledger_account" AS PERMISSIVE FOR ALL TO "basewyse_app" USING ("ledger_account"."workspace_id" = nullif(current_setting('app.workspace_id', true), '')::uuid) WITH CHECK ("ledger_account"."workspace_id" = nullif(current_setting('app.workspace_id', true), '')::uuid);--> statement-breakpoint
CREATE POLICY "payment_in_workspace" ON "payment" AS PERMISSIVE FOR ALL TO "basewyse_app" USING ("payment"."workspace_id" = nullif(current_setting('app.workspace_id', true), '')::uuid) WITH CHECK ("payment"."workspace_id" = nullif(current_setting('app.workspace_id', true), '')::uuid);--> statement-breakpoint
-- What basewyse_app may touch in the new tables (AGENTS.md: every workspace table needs a grant).
-- The ledger and payments are append-only: no UPDATE or DELETE, and the triggers below refuse
-- them even to roles that have them. Invoices are voided, never deleted; their lines change only
-- while they are drafts.
GRANT SELECT, INSERT ON "ledger_account", "journal_entry", "journal_line", "payment" TO basewyse_app;--> statement-breakpoint
GRANT SELECT, INSERT, UPDATE ON "invoice", "invoice_sequence" TO basewyse_app;--> statement-breakpoint
GRANT SELECT, INSERT, UPDATE, DELETE ON "invoice_line" TO basewyse_app;--> statement-breakpoint
-- Every journal entry balances: its lines sum to zero in each currency (ADR 0001). Checked when
-- the transaction commits, so an entry and its lines can be written one row at a time.
CREATE FUNCTION journal_entry_must_balance(entry uuid) RETURNS void LANGUAGE plpgsql AS $$
DECLARE
  off record;
BEGIN
  IF (SELECT count(*) FROM journal_line WHERE entry_id = entry) < 2 THEN
    RAISE EXCEPTION 'journal entry % needs at least two lines', entry USING ERRCODE = 'check_violation';
  END IF;
  SELECT currency, sum(amount_minor) AS total INTO off
    FROM journal_line WHERE entry_id = entry GROUP BY currency HAVING sum(amount_minor) <> 0 LIMIT 1;
  IF FOUND THEN
    RAISE EXCEPTION 'journal entry % does not balance in %: off by %', entry, off.currency, off.total
      USING ERRCODE = 'check_violation';
  END IF;
END $$;--> statement-breakpoint
CREATE FUNCTION journal_entry_balances() RETURNS trigger LANGUAGE plpgsql AS $$
BEGIN
  PERFORM journal_entry_must_balance(NEW.id);
  RETURN NULL;
END $$;--> statement-breakpoint
CREATE FUNCTION journal_line_balances() RETURNS trigger LANGUAGE plpgsql AS $$
BEGIN
  PERFORM journal_entry_must_balance(NEW.entry_id);
  RETURN NULL;
END $$;--> statement-breakpoint
CREATE CONSTRAINT TRIGGER journal_entry_balances AFTER INSERT ON "journal_entry"
  DEFERRABLE INITIALLY DEFERRED FOR EACH ROW EXECUTE FUNCTION journal_entry_balances();--> statement-breakpoint
CREATE CONSTRAINT TRIGGER journal_line_balances AFTER INSERT ON "journal_line"
  DEFERRABLE INITIALLY DEFERRED FOR EACH ROW EXECUTE FUNCTION journal_line_balances();--> statement-breakpoint
-- The ledger is never rewritten: no updates, no deletes. Only deleting a whole workspace, which
-- cascades from a foreign key (so runs one trigger level down), may take its ledger with it.
CREATE FUNCTION ledger_is_append_only() RETURNS trigger LANGUAGE plpgsql AS $$
BEGIN
  IF TG_OP = 'DELETE' AND pg_trigger_depth() > 1 THEN
    RETURN OLD;
  END IF;
  RAISE EXCEPTION '% rows are never changed or deleted; post a reversing entry instead', TG_TABLE_NAME
    USING ERRCODE = 'insufficient_privilege';
END $$;--> statement-breakpoint
CREATE TRIGGER journal_entry_append_only BEFORE UPDATE OR DELETE ON "journal_entry"
  FOR EACH ROW EXECUTE FUNCTION ledger_is_append_only();--> statement-breakpoint
CREATE TRIGGER journal_line_append_only BEFORE UPDATE OR DELETE ON "journal_line"
  FOR EACH ROW EXECUTE FUNCTION ledger_is_append_only();--> statement-breakpoint
CREATE TRIGGER payment_append_only BEFORE UPDATE OR DELETE ON "payment"
  FOR EACH ROW EXECUTE FUNCTION ledger_is_append_only();--> statement-breakpoint
-- A sent or void invoice's lines are what was sent: they never change.
CREATE FUNCTION invoice_line_only_in_draft() RETURNS trigger LANGUAGE plpgsql AS $$
DECLARE
  parent uuid;
BEGIN
  IF TG_OP = 'DELETE' THEN
    IF pg_trigger_depth() > 1 THEN
      RETURN OLD;
    END IF;
    parent := OLD.invoice_id;
  ELSE
    parent := NEW.invoice_id;
  END IF;
  IF (SELECT status FROM invoice WHERE id = parent) <> 'draft' THEN
    RAISE EXCEPTION 'invoice % is no longer a draft, so its lines are fixed', parent
      USING ERRCODE = 'check_violation';
  END IF;
  IF TG_OP = 'DELETE' THEN
    RETURN OLD;
  END IF;
  RETURN NEW;
END $$;--> statement-breakpoint
CREATE TRIGGER invoice_line_draft_only BEFORE INSERT OR UPDATE OR DELETE ON "invoice_line"
  FOR EACH ROW EXECUTE FUNCTION invoice_line_only_in_draft();--> statement-breakpoint
-- A sent invoice keeps its number, company, currency, dates and total; it can only be voided.
CREATE FUNCTION invoice_frozen_once_sent() RETURNS trigger LANGUAGE plpgsql AS $$
BEGIN
  IF OLD.status = 'void' THEN
    RAISE EXCEPTION 'invoice % is void and never changes', OLD.id USING ERRCODE = 'check_violation';
  END IF;
  IF OLD.status = 'sent' AND (
    NEW.status = 'draft'
    OR NEW.number IS DISTINCT FROM OLD.number
    OR NEW.company_id IS DISTINCT FROM OLD.company_id
    OR NEW.project_id IS DISTINCT FROM OLD.project_id
    OR NEW.currency IS DISTINCT FROM OLD.currency
    OR NEW.issued_on IS DISTINCT FROM OLD.issued_on
    OR NEW.due_on IS DISTINCT FROM OLD.due_on
    OR NEW.total_minor IS DISTINCT FROM OLD.total_minor
    OR NEW.notes IS DISTINCT FROM OLD.notes
  ) THEN
    RAISE EXCEPTION 'invoice % was sent, so it is voided and cloned, never edited', OLD.id
      USING ERRCODE = 'check_violation';
  END IF;
  RETURN NEW;
END $$;--> statement-breakpoint
CREATE TRIGGER invoice_frozen BEFORE UPDATE ON "invoice"
  FOR EACH ROW EXECUTE FUNCTION invoice_frozen_once_sent();
