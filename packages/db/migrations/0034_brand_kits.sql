CREATE TABLE "brand_kit" (
	"company_id" uuid PRIMARY KEY NOT NULL,
	"workspace_id" uuid NOT NULL,
	"colours" jsonb DEFAULT '[]'::jsonb NOT NULL,
	"fonts" jsonb DEFAULT '[]'::jsonb NOT NULL,
	"dos" text[] DEFAULT '{}'::text[] NOT NULL,
	"donts" text[] DEFAULT '{}'::text[] NOT NULL,
	"notes" text DEFAULT '' NOT NULL,
	"logo_key" text,
	"logo_name" text,
	"logo_type" text,
	"updated_by_id" uuid NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL
);
--> statement-breakpoint
ALTER TABLE "brand_kit" ENABLE ROW LEVEL SECURITY;--> statement-breakpoint
ALTER TABLE "brand_kit" ADD CONSTRAINT "brand_kit_workspace_id_workspace_id_fk" FOREIGN KEY ("workspace_id") REFERENCES "public"."workspace"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "brand_kit" ADD CONSTRAINT "brand_kit_company_fk" FOREIGN KEY ("workspace_id","company_id") REFERENCES "public"."company"("workspace_id","id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "brand_kit" ADD CONSTRAINT "brand_kit_updated_by_fk" FOREIGN KEY ("workspace_id","updated_by_id") REFERENCES "public"."membership"("workspace_id","id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
CREATE POLICY "brand_kit_in_workspace" ON "brand_kit" AS PERMISSIVE FOR ALL TO "basewyse_app" USING ("brand_kit"."workspace_id" = nullif(current_setting('app.workspace_id', true), '')::uuid) WITH CHECK ("brand_kit"."workspace_id" = nullif(current_setting('app.workspace_id', true), '')::uuid);--> statement-breakpoint
CREATE POLICY "brand_kit_client" ON "brand_kit" AS RESTRICTIVE FOR ALL TO "basewyse_app" USING ((nullif(current_setting('app.client_company_id', true), '')::uuid is null or ("brand_kit"."company_id" = nullif(current_setting('app.client_company_id', true), '')::uuid))) WITH CHECK ((nullif(current_setting('app.client_company_id', true), '')::uuid is null or ("brand_kit"."company_id" = nullif(current_setting('app.client_company_id', true), '')::uuid)));--> statement-breakpoint
GRANT SELECT, INSERT, UPDATE, DELETE ON "brand_kit" TO basewyse_app;
