CREATE TABLE "commission_attribution_decision" (
	"id" uuid PRIMARY KEY DEFAULT pg_catalog.gen_random_uuid() NOT NULL,
	"workspace_id" uuid NOT NULL,
	"deal_id" uuid NOT NULL,
	"member_id" uuid NOT NULL,
	"owner_id" uuid NOT NULL,
	"revision" integer NOT NULL,
	"action" text NOT NULL,
	"reason" text NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "commission_attribution_revision_key" UNIQUE("workspace_id","deal_id","member_id","revision"),
	CONSTRAINT "commission_attribution_revision_check" CHECK ("commission_attribution_decision"."revision" > 0),
	CONSTRAINT "commission_attribution_action_check" CHECK ("commission_attribution_decision"."action" in ('grant', 'revoke')),
	CONSTRAINT "commission_attribution_reason_check" CHECK (length(btrim("commission_attribution_decision"."reason")) between 1 and 500)
);
--> statement-breakpoint
ALTER TABLE "commission_attribution_decision" ENABLE ROW LEVEL SECURITY;--> statement-breakpoint
ALTER TABLE "commission_attribution_decision" ADD CONSTRAINT "commission_attribution_decision_workspace_id_workspace_id_fk" FOREIGN KEY ("workspace_id") REFERENCES "public"."workspace"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "commission_attribution_decision" ADD CONSTRAINT "commission_attribution_deal_fk" FOREIGN KEY ("workspace_id","deal_id") REFERENCES "public"."deal"("workspace_id","id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "commission_attribution_decision" ADD CONSTRAINT "commission_attribution_member_fk" FOREIGN KEY ("workspace_id","member_id") REFERENCES "public"."membership"("workspace_id","id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "commission_attribution_decision" ADD CONSTRAINT "commission_attribution_owner_fk" FOREIGN KEY ("workspace_id","owner_id") REFERENCES "public"."membership"("workspace_id","id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
CREATE POLICY "commission_attribution_in_workspace" ON "commission_attribution_decision" AS PERMISSIVE FOR ALL TO "basewyse_app" USING ("commission_attribution_decision"."workspace_id" = nullif(current_setting('app.workspace_id', true), '')::uuid) WITH CHECK ("commission_attribution_decision"."workspace_id" = nullif(current_setting('app.workspace_id', true), '')::uuid);--> statement-breakpoint
CREATE POLICY "commission_attribution_client" ON "commission_attribution_decision" AS RESTRICTIVE FOR ALL TO "basewyse_app" USING ((nullif(current_setting('app.client_company_id', true), '')::uuid is null or (false))) WITH CHECK ((nullif(current_setting('app.client_company_id', true), '')::uuid is null or (false)));--> statement-breakpoint
CREATE POLICY "commission_attribution_staff" ON "commission_attribution_decision" AS RESTRICTIVE FOR ALL TO "basewyse_app" USING ((nullif(current_setting('app.client_company_id', true), '')::uuid is not null or (coalesce(current_setting('app.scope.commission', true), '') = 'all' or (coalesce(current_setting('app.scope.commission', true), '') = 'own' and "commission_attribution_decision"."member_id" = nullif(current_setting('app.membership_id', true), '')::uuid)))) WITH CHECK ((nullif(current_setting('app.client_company_id', true), '')::uuid is not null or ("commission_attribution_decision"."owner_id" = nullif(current_setting('app.membership_id', true), '')::uuid and exists (
        select 1 from "membership" m
        where m.workspace_id = "commission_attribution_decision"."workspace_id" and m.id = "commission_attribution_decision"."owner_id"
          and m.owner and m.removed_at is null
      ))));
--> statement-breakpoint
-- Owners correct a decision by appending a new row. The app cannot rewrite or erase history.
GRANT SELECT, INSERT ON "commission_attribution_decision" TO basewyse_app;
