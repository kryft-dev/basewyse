CREATE TABLE "ledger_balance" (
	"workspace_id" uuid NOT NULL,
	"account_id" uuid NOT NULL,
	"currency" text NOT NULL,
	"month" date NOT NULL,
	"amount_minor" bigint NOT NULL,
	CONSTRAINT "ledger_balance_pkey" PRIMARY KEY("account_id","currency","month")
);
--> statement-breakpoint
ALTER TABLE "ledger_balance" ENABLE ROW LEVEL SECURITY;--> statement-breakpoint
ALTER TABLE "ledger_balance" ADD CONSTRAINT "ledger_balance_workspace_id_workspace_id_fk" FOREIGN KEY ("workspace_id") REFERENCES "public"."workspace"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "ledger_balance" ADD CONSTRAINT "ledger_balance_account_fk" FOREIGN KEY ("workspace_id","account_id") REFERENCES "public"."ledger_account"("workspace_id","id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
CREATE INDEX "ledger_balance_month_idx" ON "ledger_balance" USING btree ("workspace_id","month");--> statement-breakpoint
CREATE POLICY "ledger_balance_in_workspace" ON "ledger_balance" AS PERMISSIVE FOR ALL TO "basewyse_app" USING ("ledger_balance"."workspace_id" = nullif(current_setting('app.workspace_id', true), '')::uuid) WITH CHECK ("ledger_balance"."workspace_id" = nullif(current_setting('app.workspace_id', true), '')::uuid);--> statement-breakpoint
CREATE POLICY "ledger_balance_client" ON "ledger_balance" AS RESTRICTIVE FOR ALL TO "basewyse_app" USING ((nullif(current_setting('app.client_company_id', true), '')::uuid is null or (false))) WITH CHECK ((nullif(current_setting('app.client_company_id', true), '')::uuid is null or (false)));--> statement-breakpoint
CREATE POLICY "ledger_balance_staff" ON "ledger_balance" AS RESTRICTIVE FOR ALL TO "basewyse_app" USING ((nullif(current_setting('app.staff_membership_id', true), '')::uuid is null or (false))) WITH CHECK ((nullif(current_setting('app.staff_membership_id', true), '')::uuid is null or (false)));--> statement-breakpoint
-- Written by hand. The app reads balances and never writes them: the trigger below keeps them, as
-- the tables' owner, in the same transaction that posts each line. Journal lines are never
-- updated or deleted (0009), so adding each new line is all it takes. Existing lines are added up
-- once here.
GRANT SELECT ON "ledger_balance" TO basewyse_app;--> statement-breakpoint
CREATE FUNCTION ledger_balance_add_line() RETURNS trigger
  LANGUAGE plpgsql SECURITY DEFINER SET search_path = pg_catalog, public AS $$
BEGIN
  INSERT INTO ledger_balance (workspace_id, account_id, currency, month, amount_minor)
  SELECT NEW.workspace_id, NEW.account_id, NEW.currency,
         date_trunc('month', e.posted_on)::date, NEW.amount_minor
  FROM journal_entry e WHERE e.id = NEW.entry_id
  ON CONFLICT (account_id, currency, month)
  DO UPDATE SET amount_minor = ledger_balance.amount_minor + EXCLUDED.amount_minor;
  RETURN NULL;
END $$;--> statement-breakpoint
CREATE TRIGGER ledger_balance_add_line AFTER INSERT ON "journal_line"
  FOR EACH ROW EXECUTE FUNCTION ledger_balance_add_line();--> statement-breakpoint
INSERT INTO ledger_balance (workspace_id, account_id, currency, month, amount_minor)
SELECT l.workspace_id, l.account_id, l.currency, date_trunc('month', e.posted_on)::date,
       sum(l.amount_minor)
FROM journal_line l JOIN journal_entry e ON e.id = l.entry_id
GROUP BY l.workspace_id, l.account_id, l.currency, date_trunc('month', e.posted_on)::date;
