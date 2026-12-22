CREATE TABLE "bank_statement_match" (
	"workspace_id" uuid NOT NULL,
	"row_id" uuid NOT NULL,
	"line_id" uuid NOT NULL,
	"amount_minor" bigint NOT NULL,
	CONSTRAINT "bank_statement_match_row_line_key" UNIQUE("workspace_id","row_id","line_id"),
	CONSTRAINT "bank_statement_match_amount_check" CHECK ("bank_statement_match"."amount_minor" <> 0)
);
--> statement-breakpoint
ALTER TABLE "bank_statement_match" ENABLE ROW LEVEL SECURITY;--> statement-breakpoint
CREATE TABLE "bank_statement_row" (
	"id" uuid PRIMARY KEY DEFAULT pg_catalog.gen_random_uuid() NOT NULL,
	"workspace_id" uuid NOT NULL,
	"account_id" uuid NOT NULL,
	"posted_on" date NOT NULL,
	"currency" text NOT NULL,
	"amount_minor" bigint NOT NULL,
	"description" text NOT NULL,
	"reference" text NOT NULL,
	"transaction_id" text NOT NULL,
	"source_key" text NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "bank_statement_row_workspace_id_key" UNIQUE("workspace_id","id"),
	CONSTRAINT "bank_statement_row_source_key" UNIQUE("workspace_id","account_id","currency","source_key"),
	CONSTRAINT "bank_statement_row_currency_check" CHECK ("bank_statement_row"."currency" ~ '^[A-Z]{3}$'),
	CONSTRAINT "bank_statement_row_amount_check" CHECK ("bank_statement_row"."amount_minor" <> 0)
);
--> statement-breakpoint
ALTER TABLE "bank_statement_row" ENABLE ROW LEVEL SECURITY;--> statement-breakpoint
ALTER TABLE "bank_statement_match" ADD CONSTRAINT "bank_statement_match_workspace_id_workspace_id_fk" FOREIGN KEY ("workspace_id") REFERENCES "public"."workspace"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "bank_statement_match" ADD CONSTRAINT "bank_statement_match_row_fk" FOREIGN KEY ("workspace_id","row_id") REFERENCES "public"."bank_statement_row"("workspace_id","id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "journal_line" ADD CONSTRAINT "journal_line_workspace_id_key" UNIQUE("workspace_id","id");--> statement-breakpoint
ALTER TABLE "bank_statement_match" ADD CONSTRAINT "bank_statement_match_line_fk" FOREIGN KEY ("workspace_id","line_id") REFERENCES "public"."journal_line"("workspace_id","id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "bank_statement_row" ADD CONSTRAINT "bank_statement_row_workspace_id_workspace_id_fk" FOREIGN KEY ("workspace_id") REFERENCES "public"."workspace"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "bank_statement_row" ADD CONSTRAINT "bank_statement_row_account_fk" FOREIGN KEY ("workspace_id","account_id") REFERENCES "public"."ledger_account"("workspace_id","id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
CREATE INDEX "bank_statement_match_line_idx" ON "bank_statement_match" USING btree ("workspace_id","line_id");--> statement-breakpoint
CREATE INDEX "bank_statement_row_account_date_idx" ON "bank_statement_row" USING btree ("workspace_id","account_id","posted_on");--> statement-breakpoint
CREATE POLICY "bank_statement_match_in_workspace" ON "bank_statement_match" AS PERMISSIVE FOR ALL TO "basewyse_app" USING ("bank_statement_match"."workspace_id" = nullif(current_setting('app.workspace_id', true), '')::uuid) WITH CHECK ("bank_statement_match"."workspace_id" = nullif(current_setting('app.workspace_id', true), '')::uuid);--> statement-breakpoint
CREATE POLICY "bank_statement_match_client" ON "bank_statement_match" AS RESTRICTIVE FOR ALL TO "basewyse_app" USING ((nullif(current_setting('app.client_company_id', true), '')::uuid is null or (false))) WITH CHECK ((nullif(current_setting('app.client_company_id', true), '')::uuid is null or (false)));--> statement-breakpoint
CREATE POLICY "bank_statement_match_staff" ON "bank_statement_match" AS RESTRICTIVE FOR ALL TO "basewyse_app" USING ((nullif(current_setting('app.client_company_id', true), '')::uuid is not null or (coalesce(current_setting('app.scope.ledger', true), '') = 'all' and exists (select 1 from "bank_statement_row" s where s."id" = "bank_statement_match"."row_id")
        and exists (select 1 from "journal_line" l where l."id" = "bank_statement_match"."line_id")))) WITH CHECK ((nullif(current_setting('app.client_company_id', true), '')::uuid is not null or (coalesce(current_setting('app.scope.ledger', true), '') = 'all' and exists (select 1 from "bank_statement_row" s where s."id" = "bank_statement_match"."row_id")
        and exists (select 1 from "journal_line" l where l."id" = "bank_statement_match"."line_id"))));--> statement-breakpoint
CREATE POLICY "bank_statement_row_in_workspace" ON "bank_statement_row" AS PERMISSIVE FOR ALL TO "basewyse_app" USING ("bank_statement_row"."workspace_id" = nullif(current_setting('app.workspace_id', true), '')::uuid) WITH CHECK ("bank_statement_row"."workspace_id" = nullif(current_setting('app.workspace_id', true), '')::uuid);--> statement-breakpoint
CREATE POLICY "bank_statement_row_client" ON "bank_statement_row" AS RESTRICTIVE FOR ALL TO "basewyse_app" USING ((nullif(current_setting('app.client_company_id', true), '')::uuid is null or (false))) WITH CHECK ((nullif(current_setting('app.client_company_id', true), '')::uuid is null or (false)));--> statement-breakpoint
CREATE POLICY "bank_statement_row_staff" ON "bank_statement_row" AS RESTRICTIVE FOR ALL TO "basewyse_app" USING ((nullif(current_setting('app.client_company_id', true), '')::uuid is not null or (coalesce(current_setting('app.scope.ledger', true), '') = 'all' and exists (select 1 from "ledger_account" a where a."id" = "bank_statement_row"."account_id")))) WITH CHECK ((nullif(current_setting('app.client_company_id', true), '')::uuid is not null or (coalesce(current_setting('app.scope.ledger', true), '') = 'all' and exists (select 1 from "ledger_account" a where a."id" = "bank_statement_row"."account_id"))));
--> statement-breakpoint
GRANT SELECT, INSERT ON "bank_statement_row" TO basewyse_app;
--> statement-breakpoint
GRANT SELECT, INSERT, DELETE ON "bank_statement_match" TO basewyse_app;
