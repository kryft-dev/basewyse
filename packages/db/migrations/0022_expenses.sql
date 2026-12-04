CREATE TABLE "expense" (
	"id" uuid PRIMARY KEY DEFAULT pg_catalog.gen_random_uuid() NOT NULL,
	"workspace_id" uuid NOT NULL,
	"submitted_by_id" uuid NOT NULL,
	"spent_on" date NOT NULL,
	"vendor" text NOT NULL,
	"description" text DEFAULT '' NOT NULL,
	"currency" text NOT NULL,
	"total_minor" bigint NOT NULL,
	"base_minor" bigint,
	"project_id" uuid,
	"account_id" uuid,
	"paid_by_member_id" uuid,
	"paid_from_account_id" uuid,
	"status" text DEFAULT 'submitted' NOT NULL,
	"receipt_name" text,
	"receipt_type" text,
	"receipt_sha256" text,
	"receipt_key" text,
	"approved_by_id" uuid,
	"approved_at" timestamp with time zone,
	"rejected_reason" text,
	"entry_id" uuid,
	"reimbursed_entry_id" uuid,
	"reimbursed_at" timestamp with time zone,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "expense_workspace_id_key" UNIQUE("workspace_id","id"),
	CONSTRAINT "expense_total_check" CHECK ("expense"."total_minor" > 0),
	CONSTRAINT "expense_currency_check" CHECK ("expense"."currency" ~ '^[A-Z]{3}$'),
	CONSTRAINT "expense_status_check" CHECK ("expense"."status" in ('submitted', 'approved', 'reimbursed', 'paid', 'rejected')),
	CONSTRAINT "expense_paid_by_check" CHECK (("expense"."paid_by_member_id" is null) <> ("expense"."paid_from_account_id" is null)),
	CONSTRAINT "expense_posted_check" CHECK (("expense"."status" in ('approved', 'reimbursed', 'paid')) = ("expense"."entry_id" is not null))
);
--> statement-breakpoint
ALTER TABLE "expense" ENABLE ROW LEVEL SECURITY;--> statement-breakpoint
CREATE TABLE "expense_line" (
	"id" uuid PRIMARY KEY DEFAULT pg_catalog.gen_random_uuid() NOT NULL,
	"workspace_id" uuid NOT NULL,
	"expense_id" uuid NOT NULL,
	"position" integer NOT NULL,
	"account_id" uuid NOT NULL,
	"amount_minor" bigint NOT NULL,
	"tax_code" text,
	CONSTRAINT "expense_line_position_key" UNIQUE("expense_id","position"),
	CONSTRAINT "expense_line_amount_check" CHECK ("expense_line"."amount_minor" > 0)
);
--> statement-breakpoint
ALTER TABLE "expense_line" ENABLE ROW LEVEL SECURITY;--> statement-breakpoint
CREATE TABLE "subscription" (
	"id" uuid PRIMARY KEY DEFAULT pg_catalog.gen_random_uuid() NOT NULL,
	"workspace_id" uuid NOT NULL,
	"vendor" text NOT NULL,
	"description" text DEFAULT '' NOT NULL,
	"account_id" uuid,
	"currency" text NOT NULL,
	"amount_minor" bigint NOT NULL,
	"cadence" text DEFAULT 'monthly' NOT NULL,
	"next_on" date NOT NULL,
	"paid_by_member_id" uuid,
	"paid_from_account_id" uuid,
	"active" boolean DEFAULT true NOT NULL,
	"created_by_id" uuid NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "subscription_amount_check" CHECK ("subscription"."amount_minor" > 0),
	CONSTRAINT "subscription_cadence_check" CHECK ("subscription"."cadence" in ('monthly', 'quarterly', 'yearly'))
);
--> statement-breakpoint
ALTER TABLE "subscription" ENABLE ROW LEVEL SECURITY;--> statement-breakpoint
CREATE TABLE "vendor_bill" (
	"id" uuid PRIMARY KEY DEFAULT pg_catalog.gen_random_uuid() NOT NULL,
	"workspace_id" uuid NOT NULL,
	"vendor_company_id" uuid,
	"vendor" text NOT NULL,
	"number" text DEFAULT '' NOT NULL,
	"issued_on" date NOT NULL,
	"due_on" date NOT NULL,
	"currency" text NOT NULL,
	"total_minor" bigint NOT NULL,
	"account_id" uuid NOT NULL,
	"description" text DEFAULT '' NOT NULL,
	"status" text DEFAULT 'open' NOT NULL,
	"receipt_name" text,
	"receipt_type" text,
	"receipt_sha256" text,
	"receipt_key" text,
	"entry_id" uuid NOT NULL,
	"paid_entry_id" uuid,
	"paid_on" date,
	"withheld_minor" bigint DEFAULT 0 NOT NULL,
	"created_by_id" uuid NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "vendor_bill_workspace_id_key" UNIQUE("workspace_id","id"),
	CONSTRAINT "vendor_bill_total_check" CHECK ("vendor_bill"."total_minor" > 0),
	CONSTRAINT "vendor_bill_due_check" CHECK ("vendor_bill"."due_on" >= "vendor_bill"."issued_on"),
	CONSTRAINT "vendor_bill_status_check" CHECK ("vendor_bill"."status" in ('open', 'paid')),
	CONSTRAINT "vendor_bill_paid_check" CHECK (("vendor_bill"."status" = 'paid') = ("vendor_bill"."paid_entry_id" is not null))
);
--> statement-breakpoint
ALTER TABLE "vendor_bill" ENABLE ROW LEVEL SECURITY;--> statement-breakpoint
ALTER TABLE "expense" ADD CONSTRAINT "expense_workspace_id_workspace_id_fk" FOREIGN KEY ("workspace_id") REFERENCES "public"."workspace"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "expense" ADD CONSTRAINT "expense_submitted_by_fk" FOREIGN KEY ("workspace_id","submitted_by_id") REFERENCES "public"."membership"("workspace_id","id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "expense" ADD CONSTRAINT "expense_paid_by_fk" FOREIGN KEY ("workspace_id","paid_by_member_id") REFERENCES "public"."membership"("workspace_id","id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "expense" ADD CONSTRAINT "expense_approved_by_fk" FOREIGN KEY ("workspace_id","approved_by_id") REFERENCES "public"."membership"("workspace_id","id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "expense" ADD CONSTRAINT "expense_project_fk" FOREIGN KEY ("workspace_id","project_id") REFERENCES "public"."project"("workspace_id","id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "expense" ADD CONSTRAINT "expense_account_fk" FOREIGN KEY ("workspace_id","account_id") REFERENCES "public"."ledger_account"("workspace_id","id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "expense" ADD CONSTRAINT "expense_paid_from_fk" FOREIGN KEY ("workspace_id","paid_from_account_id") REFERENCES "public"."ledger_account"("workspace_id","id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "expense" ADD CONSTRAINT "expense_entry_fk" FOREIGN KEY ("workspace_id","entry_id") REFERENCES "public"."journal_entry"("workspace_id","id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "expense" ADD CONSTRAINT "expense_reimbursed_entry_fk" FOREIGN KEY ("workspace_id","reimbursed_entry_id") REFERENCES "public"."journal_entry"("workspace_id","id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "expense_line" ADD CONSTRAINT "expense_line_workspace_id_workspace_id_fk" FOREIGN KEY ("workspace_id") REFERENCES "public"."workspace"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "expense_line" ADD CONSTRAINT "expense_line_expense_fk" FOREIGN KEY ("workspace_id","expense_id") REFERENCES "public"."expense"("workspace_id","id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "expense_line" ADD CONSTRAINT "expense_line_account_fk" FOREIGN KEY ("workspace_id","account_id") REFERENCES "public"."ledger_account"("workspace_id","id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "subscription" ADD CONSTRAINT "subscription_workspace_id_workspace_id_fk" FOREIGN KEY ("workspace_id") REFERENCES "public"."workspace"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "subscription" ADD CONSTRAINT "subscription_account_fk" FOREIGN KEY ("workspace_id","account_id") REFERENCES "public"."ledger_account"("workspace_id","id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "subscription" ADD CONSTRAINT "subscription_paid_by_fk" FOREIGN KEY ("workspace_id","paid_by_member_id") REFERENCES "public"."membership"("workspace_id","id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "subscription" ADD CONSTRAINT "subscription_paid_from_fk" FOREIGN KEY ("workspace_id","paid_from_account_id") REFERENCES "public"."ledger_account"("workspace_id","id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "subscription" ADD CONSTRAINT "subscription_created_by_fk" FOREIGN KEY ("workspace_id","created_by_id") REFERENCES "public"."membership"("workspace_id","id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "vendor_bill" ADD CONSTRAINT "vendor_bill_workspace_id_workspace_id_fk" FOREIGN KEY ("workspace_id") REFERENCES "public"."workspace"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "vendor_bill" ADD CONSTRAINT "vendor_bill_vendor_fk" FOREIGN KEY ("workspace_id","vendor_company_id") REFERENCES "public"."company"("workspace_id","id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "vendor_bill" ADD CONSTRAINT "vendor_bill_account_fk" FOREIGN KEY ("workspace_id","account_id") REFERENCES "public"."ledger_account"("workspace_id","id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "vendor_bill" ADD CONSTRAINT "vendor_bill_entry_fk" FOREIGN KEY ("workspace_id","entry_id") REFERENCES "public"."journal_entry"("workspace_id","id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "vendor_bill" ADD CONSTRAINT "vendor_bill_paid_entry_fk" FOREIGN KEY ("workspace_id","paid_entry_id") REFERENCES "public"."journal_entry"("workspace_id","id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "vendor_bill" ADD CONSTRAINT "vendor_bill_created_by_fk" FOREIGN KEY ("workspace_id","created_by_id") REFERENCES "public"."membership"("workspace_id","id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
CREATE INDEX "expense_status_idx" ON "expense" USING btree ("workspace_id","status","spent_on");--> statement-breakpoint
CREATE INDEX "vendor_bill_status_idx" ON "vendor_bill" USING btree ("workspace_id","status","due_on");--> statement-breakpoint
CREATE POLICY "expense_in_workspace" ON "expense" AS PERMISSIVE FOR ALL TO "basewyse_app" USING ("expense"."workspace_id" = nullif(current_setting('app.workspace_id', true), '')::uuid) WITH CHECK ("expense"."workspace_id" = nullif(current_setting('app.workspace_id', true), '')::uuid);--> statement-breakpoint
CREATE POLICY "expense_client" ON "expense" AS RESTRICTIVE FOR ALL TO "basewyse_app" USING ((nullif(current_setting('app.client_company_id', true), '')::uuid is null or (false))) WITH CHECK ((nullif(current_setting('app.client_company_id', true), '')::uuid is null or (false)));--> statement-breakpoint
CREATE POLICY "expense_staff" ON "expense" AS RESTRICTIVE FOR ALL TO "basewyse_app" USING ((nullif(current_setting('app.client_company_id', true), '')::uuid is not null or ((coalesce(current_setting('app.scope.expenses', true), '') = 'all' or coalesce(current_setting('app.scope.ledger', true), '') = 'all')
        or (coalesce(current_setting('app.scope.expenses', true), '') in ('own', 'project') and ("expense"."submitted_by_id" = nullif(current_setting('app.membership_id', true), '')::uuid or "expense"."paid_by_member_id" = nullif(current_setting('app.membership_id', true), '')::uuid))
        or (coalesce(current_setting('app.scope.expenses', true), '') = 'project' and "expense"."project_id" is not null and staff_on_project("expense"."project_id"))))) WITH CHECK ((nullif(current_setting('app.client_company_id', true), '')::uuid is not null or ((coalesce(current_setting('app.scope.expenses', true), '') = 'all' or coalesce(current_setting('app.scope.ledger', true), '') = 'all')
        or (coalesce(current_setting('app.scope.expenses', true), '') in ('own', 'project') and ("expense"."submitted_by_id" = nullif(current_setting('app.membership_id', true), '')::uuid or "expense"."paid_by_member_id" = nullif(current_setting('app.membership_id', true), '')::uuid))
        or (coalesce(current_setting('app.scope.expenses', true), '') = 'project' and "expense"."project_id" is not null and staff_on_project("expense"."project_id")))));--> statement-breakpoint
CREATE POLICY "expense_line_in_workspace" ON "expense_line" AS PERMISSIVE FOR ALL TO "basewyse_app" USING ("expense_line"."workspace_id" = nullif(current_setting('app.workspace_id', true), '')::uuid) WITH CHECK ("expense_line"."workspace_id" = nullif(current_setting('app.workspace_id', true), '')::uuid);--> statement-breakpoint
CREATE POLICY "expense_line_client" ON "expense_line" AS RESTRICTIVE FOR ALL TO "basewyse_app" USING ((nullif(current_setting('app.client_company_id', true), '')::uuid is null or (false))) WITH CHECK ((nullif(current_setting('app.client_company_id', true), '')::uuid is null or (false)));--> statement-breakpoint
CREATE POLICY "expense_line_staff" ON "expense_line" AS RESTRICTIVE FOR ALL TO "basewyse_app" USING ((nullif(current_setting('app.client_company_id', true), '')::uuid is not null or (exists (select 1 from "expense" x where x."id" = "expense_line"."expense_id")))) WITH CHECK ((nullif(current_setting('app.client_company_id', true), '')::uuid is not null or (exists (select 1 from "expense" x where x."id" = "expense_line"."expense_id"))));--> statement-breakpoint
CREATE POLICY "subscription_in_workspace" ON "subscription" AS PERMISSIVE FOR ALL TO "basewyse_app" USING ("subscription"."workspace_id" = nullif(current_setting('app.workspace_id', true), '')::uuid) WITH CHECK ("subscription"."workspace_id" = nullif(current_setting('app.workspace_id', true), '')::uuid);--> statement-breakpoint
CREATE POLICY "subscription_client" ON "subscription" AS RESTRICTIVE FOR ALL TO "basewyse_app" USING ((nullif(current_setting('app.client_company_id', true), '')::uuid is null or (false))) WITH CHECK ((nullif(current_setting('app.client_company_id', true), '')::uuid is null or (false)));--> statement-breakpoint
CREATE POLICY "subscription_staff" ON "subscription" AS RESTRICTIVE FOR ALL TO "basewyse_app" USING ((nullif(current_setting('app.client_company_id', true), '')::uuid is not null or ((coalesce(current_setting('app.scope.expenses', true), '') = 'all' or coalesce(current_setting('app.scope.ledger', true), '') = 'all')))) WITH CHECK ((nullif(current_setting('app.client_company_id', true), '')::uuid is not null or ((coalesce(current_setting('app.scope.expenses', true), '') = 'all' or coalesce(current_setting('app.scope.ledger', true), '') = 'all'))));--> statement-breakpoint
CREATE POLICY "vendor_bill_in_workspace" ON "vendor_bill" AS PERMISSIVE FOR ALL TO "basewyse_app" USING ("vendor_bill"."workspace_id" = nullif(current_setting('app.workspace_id', true), '')::uuid) WITH CHECK ("vendor_bill"."workspace_id" = nullif(current_setting('app.workspace_id', true), '')::uuid);--> statement-breakpoint
CREATE POLICY "vendor_bill_client" ON "vendor_bill" AS RESTRICTIVE FOR ALL TO "basewyse_app" USING ((nullif(current_setting('app.client_company_id', true), '')::uuid is null or (false))) WITH CHECK ((nullif(current_setting('app.client_company_id', true), '')::uuid is null or (false)));--> statement-breakpoint
CREATE POLICY "vendor_bill_staff" ON "vendor_bill" AS RESTRICTIVE FOR ALL TO "basewyse_app" USING ((nullif(current_setting('app.client_company_id', true), '')::uuid is not null or ((coalesce(current_setting('app.scope.expenses', true), '') = 'all' or coalesce(current_setting('app.scope.ledger', true), '') = 'all')))) WITH CHECK ((nullif(current_setting('app.client_company_id', true), '')::uuid is not null or ((coalesce(current_setting('app.scope.expenses', true), '') = 'all' or coalesce(current_setting('app.scope.ledger', true), '') = 'all'))));
-- Written by hand. Claims and bills change as they move along; their lines once approved do not.
GRANT SELECT, INSERT, UPDATE ON "expense", "vendor_bill", "subscription" TO basewyse_app;--> statement-breakpoint
GRANT DELETE ON "subscription" TO basewyse_app;--> statement-breakpoint
GRANT SELECT, INSERT ON "expense_line" TO basewyse_app;--> statement-breakpoint
CREATE TRIGGER expense_line_append_only BEFORE UPDATE OR DELETE ON "expense_line"
  FOR EACH ROW EXECUTE FUNCTION ledger_is_append_only();
