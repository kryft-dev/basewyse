CREATE TYPE "public"."deal_stage" AS ENUM('lead', 'contacted', 'proposal', 'won', 'lost');--> statement-breakpoint
CREATE TABLE "deal" (
	"id" uuid PRIMARY KEY DEFAULT pg_catalog.gen_random_uuid() NOT NULL,
	"workspace_id" uuid NOT NULL,
	"company_id" uuid NOT NULL,
	"title" text NOT NULL,
	"value_minor" bigint DEFAULT 0 NOT NULL,
	"currency" text DEFAULT 'USD' NOT NULL,
	"owner_id" uuid NOT NULL,
	"stage" "deal_stage" DEFAULT 'lead' NOT NULL,
	"expected_close_on" date,
	"description" text DEFAULT '' NOT NULL,
	"closed_reason" text,
	"closed_at" timestamp with time zone,
	"project_id" uuid,
	"created_by_id" uuid NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "deal_workspace_id_key" UNIQUE("workspace_id","id"),
	CONSTRAINT "deal_currency_check" CHECK ("deal"."currency" ~ '^[A-Z]{3}$'),
	CONSTRAINT "deal_value_check" CHECK ("deal"."value_minor" >= 0),
	CONSTRAINT "deal_lost_reason_check" CHECK ("deal"."stage" <> 'lost' or "deal"."closed_reason" is not null),
	CONSTRAINT "deal_project_when_won_check" CHECK ("deal"."project_id" is null or "deal"."stage" = 'won')
);
--> statement-breakpoint
ALTER TABLE "deal" ENABLE ROW LEVEL SECURITY;--> statement-breakpoint
ALTER TABLE "deal" ADD CONSTRAINT "deal_workspace_id_workspace_id_fk" FOREIGN KEY ("workspace_id") REFERENCES "public"."workspace"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "deal" ADD CONSTRAINT "deal_company_fk" FOREIGN KEY ("workspace_id","company_id") REFERENCES "public"."company"("workspace_id","id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "deal" ADD CONSTRAINT "deal_project_fk" FOREIGN KEY ("workspace_id","project_id") REFERENCES "public"."project"("workspace_id","id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "deal" ADD CONSTRAINT "deal_owner_fk" FOREIGN KEY ("workspace_id","owner_id") REFERENCES "public"."membership"("workspace_id","id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "deal" ADD CONSTRAINT "deal_created_by_fk" FOREIGN KEY ("workspace_id","created_by_id") REFERENCES "public"."membership"("workspace_id","id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
CREATE INDEX "deal_workspace_stage_idx" ON "deal" USING btree ("workspace_id","stage");--> statement-breakpoint
CREATE INDEX "deal_workspace_owner_idx" ON "deal" USING btree ("workspace_id","owner_id","stage");--> statement-breakpoint
CREATE INDEX "deal_workspace_company_idx" ON "deal" USING btree ("workspace_id","company_id");--> statement-breakpoint
CREATE POLICY "deal_in_workspace" ON "deal" AS PERMISSIVE FOR ALL TO "basewyse_app" USING ("deal"."workspace_id" = nullif(current_setting('app.workspace_id', true), '')::uuid) WITH CHECK ("deal"."workspace_id" = nullif(current_setting('app.workspace_id', true), '')::uuid);--> statement-breakpoint
-- What basewyse_app may touch in the new table (AGENTS.md: every workspace table needs a grant).
GRANT SELECT, INSERT, UPDATE, DELETE ON "deal" TO basewyse_app;
