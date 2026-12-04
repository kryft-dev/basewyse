CREATE TABLE "finance_settings" (
	"workspace_id" uuid PRIMARY KEY NOT NULL,
	"base_currency" text NOT NULL,
	"reporting_currency" text NOT NULL,
	"advances" text DEFAULT 'income' NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "finance_settings_base_check" CHECK ("finance_settings"."base_currency" ~ '^[A-Z]{3}$'),
	CONSTRAINT "finance_settings_reporting_check" CHECK ("finance_settings"."reporting_currency" ~ '^[A-Z]{3}$'),
	CONSTRAINT "finance_settings_advances_check" CHECK ("finance_settings"."advances" in ('income', 'liability'))
);
--> statement-breakpoint
ALTER TABLE "finance_settings" ENABLE ROW LEVEL SECURITY;--> statement-breakpoint
CREATE TABLE "fx_rate" (
	"id" uuid PRIMARY KEY DEFAULT pg_catalog.gen_random_uuid() NOT NULL,
	"workspace_id" uuid NOT NULL,
	"currency" text NOT NULL,
	"on" date NOT NULL,
	"rate" numeric(22, 10) NOT NULL,
	"source" text DEFAULT '' NOT NULL,
	"created_by_id" uuid,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "fx_rate_day_key" UNIQUE("workspace_id","currency","on"),
	CONSTRAINT "fx_rate_currency_check" CHECK ("fx_rate"."currency" ~ '^[A-Z]{3}$'),
	CONSTRAINT "fx_rate_positive_check" CHECK ("fx_rate"."rate" > 0)
);
--> statement-breakpoint
ALTER TABLE "fx_rate" ENABLE ROW LEVEL SECURITY;--> statement-breakpoint
ALTER TABLE "journal_entry" ADD COLUMN "code" text;--> statement-breakpoint
ALTER TABLE "journal_entry" ADD COLUMN "payee" text DEFAULT '' NOT NULL;--> statement-breakpoint
ALTER TABLE "journal_entry" ADD COLUMN "notes" text DEFAULT '' NOT NULL;--> statement-breakpoint
ALTER TABLE "journal_entry" ADD COLUMN "reference" text DEFAULT '' NOT NULL;--> statement-breakpoint
ALTER TABLE "journal_entry" ADD COLUMN "source" text DEFAULT 'manual' NOT NULL;--> statement-breakpoint
ALTER TABLE "journal_entry" ADD COLUMN "import_key" text;--> statement-breakpoint
-- Edited by hand: added empty, filled below, then made required.
ALTER TABLE "journal_line" ADD COLUMN "base_minor" bigint;--> statement-breakpoint
-- Edited by hand: added empty, filled below, then made required.
ALTER TABLE "ledger_account" ADD COLUMN "path" text;--> statement-breakpoint
ALTER TABLE "ledger_account" ADD COLUMN "member_id" uuid;--> statement-breakpoint
ALTER TABLE "ledger_account" ADD COLUMN "cash" boolean DEFAULT false NOT NULL;--> statement-breakpoint
ALTER TABLE "ledger_account" ADD COLUMN "currency" text;--> statement-breakpoint
ALTER TABLE "ledger_account" ADD COLUMN "receipt_required" boolean DEFAULT false NOT NULL;--> statement-breakpoint
ALTER TABLE "ledger_account" ADD COLUMN "deductible" boolean DEFAULT true NOT NULL;--> statement-breakpoint
ALTER TABLE "ledger_account" ADD COLUMN "description" text DEFAULT '' NOT NULL;--> statement-breakpoint
ALTER TABLE "ledger_account" ADD COLUMN "archived_at" timestamp with time zone;--> statement-breakpoint
ALTER TABLE "ledger_balance" ADD COLUMN "base_minor" bigint DEFAULT 0 NOT NULL;--> statement-breakpoint
ALTER TABLE "finance_settings" ADD CONSTRAINT "finance_settings_workspace_id_workspace_id_fk" FOREIGN KEY ("workspace_id") REFERENCES "public"."workspace"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "fx_rate" ADD CONSTRAINT "fx_rate_workspace_id_workspace_id_fk" FOREIGN KEY ("workspace_id") REFERENCES "public"."workspace"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "fx_rate" ADD CONSTRAINT "fx_rate_created_by_fk" FOREIGN KEY ("workspace_id","created_by_id") REFERENCES "public"."membership"("workspace_id","id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "ledger_account" ADD CONSTRAINT "ledger_account_member_fk" FOREIGN KEY ("workspace_id","member_id") REFERENCES "public"."membership"("workspace_id","id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "journal_entry" ADD CONSTRAINT "journal_entry_code_key" UNIQUE("workspace_id","code");--> statement-breakpoint
ALTER TABLE "journal_entry" ADD CONSTRAINT "journal_entry_import_key" UNIQUE("workspace_id","import_key");--> statement-breakpoint
ALTER TABLE "ledger_account" ADD CONSTRAINT "ledger_account_path_key" UNIQUE("workspace_id","path");--> statement-breakpoint
ALTER TABLE "journal_line" ADD CONSTRAINT "journal_line_base_sign_check" CHECK ("journal_line"."base_minor" = 0 or sign("journal_line"."base_minor") = sign("journal_line"."amount_minor"));--> statement-breakpoint
ALTER TABLE "ledger_account" ADD CONSTRAINT "ledger_account_path_check" CHECK ("ledger_account"."path" ~ '^[^:]+(:[^:]+)*$' and char_length("ledger_account"."path") <= 300);--> statement-breakpoint
ALTER TABLE "ledger_account" ADD CONSTRAINT "ledger_account_currency_check" CHECK ("ledger_account"."currency" is null or "ledger_account"."currency" ~ '^[A-Z]{3}$');--> statement-breakpoint
CREATE POLICY "finance_settings_in_workspace" ON "finance_settings" AS PERMISSIVE FOR ALL TO "basewyse_app" USING ("finance_settings"."workspace_id" = nullif(current_setting('app.workspace_id', true), '')::uuid) WITH CHECK ("finance_settings"."workspace_id" = nullif(current_setting('app.workspace_id', true), '')::uuid);--> statement-breakpoint
CREATE POLICY "finance_settings_client" ON "finance_settings" AS RESTRICTIVE FOR ALL TO "basewyse_app" USING ((nullif(current_setting('app.client_company_id', true), '')::uuid is null or (false))) WITH CHECK ((nullif(current_setting('app.client_company_id', true), '')::uuid is null or (false)));--> statement-breakpoint
CREATE POLICY "finance_settings_staff" ON "finance_settings" AS RESTRICTIVE FOR ALL TO "basewyse_app" USING ((nullif(current_setting('app.client_company_id', true), '')::uuid is not null or (true))) WITH CHECK ((nullif(current_setting('app.client_company_id', true), '')::uuid is not null or ((coalesce(current_setting('app.scope.ledger', true), '') = 'all' or coalesce(current_setting('app.scope.money', true), '') in ('project', 'all')))));--> statement-breakpoint
CREATE POLICY "fx_rate_in_workspace" ON "fx_rate" AS PERMISSIVE FOR ALL TO "basewyse_app" USING ("fx_rate"."workspace_id" = nullif(current_setting('app.workspace_id', true), '')::uuid) WITH CHECK ("fx_rate"."workspace_id" = nullif(current_setting('app.workspace_id', true), '')::uuid);--> statement-breakpoint
CREATE POLICY "fx_rate_client" ON "fx_rate" AS RESTRICTIVE FOR ALL TO "basewyse_app" USING ((nullif(current_setting('app.client_company_id', true), '')::uuid is null or (false))) WITH CHECK ((nullif(current_setting('app.client_company_id', true), '')::uuid is null or (false)));--> statement-breakpoint
CREATE POLICY "fx_rate_staff" ON "fx_rate" AS RESTRICTIVE FOR ALL TO "basewyse_app" USING ((nullif(current_setting('app.client_company_id', true), '')::uuid is not null or ((coalesce(current_setting('app.scope.ledger', true), '') = 'all' or coalesce(current_setting('app.scope.money', true), '') in ('project', 'all'))))) WITH CHECK ((nullif(current_setting('app.client_company_id', true), '')::uuid is not null or ((coalesce(current_setting('app.scope.ledger', true), '') = 'all' or coalesce(current_setting('app.scope.money', true), '') in ('project', 'all')))));
-- Written by hand.
--
-- Every account gets a colon path in the chart, from its kind and name (a company's receivable
-- goes under Receivable); two that would share one get the start of their id. Bank and cash are
-- cash accounts. Entries posted so far say what posted them.
WITH named AS (
  SELECT a.id, a.workspace_id,
    (CASE a.kind WHEN 'asset' THEN 'Assets' WHEN 'liability' THEN 'Liabilities' WHEN 'equity' THEN 'Equity'
      WHEN 'income' THEN 'Income' ELSE 'Expenses' END)
    || ':' || coalesce(nullif(btrim(regexp_replace(replace(split_part(a.name, ' · ', 1), ':', ' '), '\s+', ' ', 'g')), ''), 'Unnamed')
    || CASE WHEN c.name IS NULL THEN ''
       ELSE ':' || coalesce(nullif(btrim(regexp_replace(replace(c.name, ':', ' '), '\s+', ' ', 'g')), ''), 'Unnamed') END AS path
  FROM ledger_account a LEFT JOIN company c ON c.id = a.company_id
), numbered AS (
  SELECT id, path, row_number() OVER (PARTITION BY workspace_id, path ORDER BY id) AS n FROM named
)
UPDATE ledger_account a
SET path = CASE WHEN numbered.n = 1 THEN numbered.path ELSE numbered.path || ' (' || left(a.id::text, 8) || ')' END,
    cash = a.code IN ('bank', 'cash')
FROM numbered WHERE numbered.id = a.id;--> statement-breakpoint
ALTER TABLE "ledger_account" ALTER COLUMN "path" SET NOT NULL;--> statement-breakpoint
GRANT UPDATE ON "ledger_account" TO basewyse_app;--> statement-breakpoint
ALTER TABLE "journal_entry" DISABLE TRIGGER journal_entry_append_only;--> statement-breakpoint
UPDATE journal_entry SET source = CASE
  WHEN reverses_id IS NOT NULL THEN 'reversal'
  WHEN payment_id IS NOT NULL THEN 'payment'
  WHEN invoice_id IS NOT NULL THEN 'invoice'
  ELSE 'manual' END;--> statement-breakpoint
ALTER TABLE "journal_entry" ENABLE TRIGGER journal_entry_append_only;--> statement-breakpoint
--
-- Base currency (ADR 0001, amended again): every line also carries its value in the workspace's
-- base currency, and an entry must balance in base. A workspace that already posted gets the
-- currency it posted most in as its base and its reporting currency. Lines posted before this
-- migration in any other currency are valued one for one, since no rate was ever recorded; no
-- install had real books in more than one currency yet.
INSERT INTO finance_settings (workspace_id, base_currency, reporting_currency)
SELECT DISTINCT ON (workspace_id) workspace_id, currency, currency
FROM (SELECT workspace_id, currency, count(*) AS lines FROM journal_line GROUP BY workspace_id, currency) used
ORDER BY workspace_id, lines DESC, currency;--> statement-breakpoint
ALTER TABLE "journal_line" DISABLE TRIGGER journal_line_append_only;--> statement-breakpoint
UPDATE journal_line SET base_minor = amount_minor;--> statement-breakpoint
ALTER TABLE "journal_line" ENABLE TRIGGER journal_line_append_only;--> statement-breakpoint
ALTER TABLE "journal_line" ALTER COLUMN "base_minor" SET NOT NULL;--> statement-breakpoint
UPDATE ledger_balance SET base_minor = amount_minor;--> statement-breakpoint
GRANT SELECT, INSERT, UPDATE ON "finance_settings" TO basewyse_app;--> statement-breakpoint
GRANT SELECT, INSERT, UPDATE, DELETE ON "fx_rate" TO basewyse_app;--> statement-breakpoint
-- The workspace's base currency. A workspace that posts before setting up its books gets the
-- currency of its first line as its base (and reporting) currency.
CREATE FUNCTION workspace_base_currency(ws uuid, fallback text) RETURNS text
  LANGUAGE plpgsql SECURITY DEFINER SET search_path = pg_catalog, public AS $$
DECLARE
  found text;
BEGIN
  SELECT base_currency INTO found FROM finance_settings WHERE workspace_id = ws;
  IF found IS NULL THEN
    INSERT INTO finance_settings (workspace_id, base_currency, reporting_currency)
    VALUES (ws, fallback, fallback) ON CONFLICT (workspace_id) DO NOTHING;
    SELECT base_currency INTO found FROM finance_settings WHERE workspace_id = ws;
  END IF;
  RETURN found;
END $$;--> statement-breakpoint
-- A line in the base currency is worth its own amount: filled in if missing, refused if different.
-- A line in another currency must say what it is worth in base.
CREATE FUNCTION journal_line_base() RETURNS trigger LANGUAGE plpgsql AS $$
DECLARE
  base text := workspace_base_currency(NEW.workspace_id, NEW.currency);
BEGIN
  IF NEW.currency = base THEN
    IF NEW.base_minor IS NULL THEN
      NEW.base_minor := NEW.amount_minor;
    ELSIF NEW.base_minor <> NEW.amount_minor THEN
      RAISE EXCEPTION 'a line in the base currency % is worth its own amount', base
        USING ERRCODE = 'check_violation';
    END IF;
  ELSIF NEW.base_minor IS NULL THEN
    RAISE EXCEPTION 'a line in % needs its value in the base currency %', NEW.currency, base
      USING ERRCODE = 'check_violation';
  END IF;
  RETURN NEW;
END $$;--> statement-breakpoint
CREATE TRIGGER journal_line_base BEFORE INSERT ON "journal_line"
  FOR EACH ROW EXECUTE FUNCTION journal_line_base();--> statement-breakpoint
-- Every entry balances in base. One that touches a single currency also balances in it, so a
-- rounding in base can never hide a mistake in the amounts themselves.
CREATE OR REPLACE FUNCTION journal_entry_must_balance(entry uuid) RETURNS void LANGUAGE plpgsql AS $$
DECLARE
  lines integer;
  currencies integer;
  base_total bigint;
  off record;
BEGIN
  SELECT count(*), count(DISTINCT currency), coalesce(sum(base_minor), 0)
    INTO lines, currencies, base_total FROM journal_line WHERE entry_id = entry;
  IF lines < 2 THEN
    RAISE EXCEPTION 'journal entry % needs at least two lines', entry USING ERRCODE = 'check_violation';
  END IF;
  IF base_total <> 0 THEN
    RAISE EXCEPTION 'journal entry % does not balance in the base currency: off by %', entry, base_total
      USING ERRCODE = 'check_violation';
  END IF;
  IF currencies = 1 THEN
    SELECT currency, sum(amount_minor) AS total INTO off
      FROM journal_line WHERE entry_id = entry GROUP BY currency HAVING sum(amount_minor) <> 0 LIMIT 1;
    IF FOUND THEN
      RAISE EXCEPTION 'journal entry % does not balance in %: off by %', entry, off.currency, off.total
        USING ERRCODE = 'check_violation';
    END IF;
  END IF;
END $$;--> statement-breakpoint
CREATE OR REPLACE FUNCTION ledger_balance_add_line() RETURNS trigger
  LANGUAGE plpgsql SECURITY DEFINER SET search_path = pg_catalog, public AS $$
BEGIN
  INSERT INTO ledger_balance (workspace_id, account_id, currency, month, amount_minor, base_minor)
  SELECT NEW.workspace_id, NEW.account_id, NEW.currency,
         date_trunc('month', e.posted_on)::date, NEW.amount_minor, NEW.base_minor
  FROM journal_entry e WHERE e.id = NEW.entry_id
  ON CONFLICT (account_id, currency, month)
  DO UPDATE SET amount_minor = ledger_balance.amount_minor + EXCLUDED.amount_minor,
                base_minor = ledger_balance.base_minor + EXCLUDED.base_minor;
  RETURN NULL;
END $$;--> statement-breakpoint
-- The base currency is what every posted line is valued in: it never changes once there are any.
CREATE FUNCTION finance_settings_base_fixed() RETURNS trigger
  LANGUAGE plpgsql SECURITY DEFINER SET search_path = pg_catalog, public AS $$
BEGIN
  IF NEW.base_currency <> OLD.base_currency
     AND EXISTS (SELECT 1 FROM journal_line WHERE workspace_id = OLD.workspace_id) THEN
    RAISE EXCEPTION 'the base currency is fixed once anything is posted'
      USING ERRCODE = 'check_violation';
  END IF;
  RETURN NEW;
END $$;--> statement-breakpoint
CREATE TRIGGER finance_settings_base_fixed BEFORE UPDATE ON "finance_settings"
  FOR EACH ROW EXECUTE FUNCTION finance_settings_base_fixed();
