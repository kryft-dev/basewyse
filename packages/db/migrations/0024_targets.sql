CREATE TABLE "revenue_target" (
	"workspace_id" uuid NOT NULL,
	"year" integer NOT NULL,
	"currency" text NOT NULL,
	"amount_minor" bigint NOT NULL,
	"note" text DEFAULT '' NOT NULL,
	"set_by_id" uuid NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "revenue_target_pkey" PRIMARY KEY("workspace_id","year"),
	CONSTRAINT "revenue_target_amount_check" CHECK ("revenue_target"."amount_minor" > 0),
	CONSTRAINT "revenue_target_year_check" CHECK ("revenue_target"."year" between 2000 and 2200)
);
--> statement-breakpoint
ALTER TABLE "revenue_target" ENABLE ROW LEVEL SECURITY;--> statement-breakpoint
ALTER TABLE "revenue_target" ADD CONSTRAINT "revenue_target_workspace_id_workspace_id_fk" FOREIGN KEY ("workspace_id") REFERENCES "public"."workspace"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "revenue_target" ADD CONSTRAINT "revenue_target_set_by_fk" FOREIGN KEY ("workspace_id","set_by_id") REFERENCES "public"."membership"("workspace_id","id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
CREATE POLICY "revenue_target_in_workspace" ON "revenue_target" AS PERMISSIVE FOR ALL TO "basewyse_app" USING ("revenue_target"."workspace_id" = nullif(current_setting('app.workspace_id', true), '')::uuid) WITH CHECK ("revenue_target"."workspace_id" = nullif(current_setting('app.workspace_id', true), '')::uuid);--> statement-breakpoint
CREATE POLICY "revenue_target_client" ON "revenue_target" AS RESTRICTIVE FOR ALL TO "basewyse_app" USING ((nullif(current_setting('app.client_company_id', true), '')::uuid is null or (false))) WITH CHECK ((nullif(current_setting('app.client_company_id', true), '')::uuid is null or (false)));--> statement-breakpoint
CREATE POLICY "revenue_target_staff" ON "revenue_target" AS RESTRICTIVE FOR ALL TO "basewyse_app" USING ((nullif(current_setting('app.client_company_id', true), '')::uuid is not null or ((coalesce(current_setting('app.scope.ledger', true), '') = 'all' or coalesce(current_setting('app.scope.money', true), '') in ('project', 'all'))))) WITH CHECK ((nullif(current_setting('app.client_company_id', true), '')::uuid is not null or ((coalesce(current_setting('app.scope.ledger', true), '') = 'all' or coalesce(current_setting('app.scope.money', true), '') in ('project', 'all')))));
-- Written by hand.
GRANT SELECT, INSERT, UPDATE, DELETE ON "revenue_target" TO basewyse_app;
