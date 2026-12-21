CREATE TABLE "contact" (
	"id" uuid PRIMARY KEY DEFAULT pg_catalog.gen_random_uuid() NOT NULL,
	"workspace_id" uuid NOT NULL,
	"company_id" uuid NOT NULL,
	"name" text NOT NULL,
	"email" text,
	"title" text DEFAULT '' NOT NULL,
	"phone" text DEFAULT '' NOT NULL,
	"active" boolean DEFAULT true NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "contact_workspace_company_id_key" UNIQUE("workspace_id","company_id","id"),
	CONSTRAINT "contact_workspace_company_email_key" UNIQUE("workspace_id","company_id","email"),
	CONSTRAINT "contact_name_check" CHECK (length(trim("contact"."name")) between 1 and 200),
	CONSTRAINT "contact_email_check" CHECK ("contact"."email" is null or (length("contact"."email") between 1 and 254 and "contact"."email" = lower(trim("contact"."email"))))
);
--> statement-breakpoint
ALTER TABLE "contact" ENABLE ROW LEVEL SECURITY;--> statement-breakpoint
ALTER TABLE "document_signer" ADD COLUMN "contact_id" uuid;--> statement-breakpoint
ALTER TABLE "lead" ADD COLUMN "contact_id" uuid;--> statement-breakpoint
ALTER TABLE "contact" ADD CONSTRAINT "contact_workspace_id_workspace_id_fk" FOREIGN KEY ("workspace_id") REFERENCES "public"."workspace"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "contact" ADD CONSTRAINT "contact_company_fk" FOREIGN KEY ("workspace_id","company_id") REFERENCES "public"."company"("workspace_id","id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "document_signer" ADD CONSTRAINT "document_signer_contact_fk" FOREIGN KEY ("workspace_id","company_id","contact_id") REFERENCES "public"."contact"("workspace_id","company_id","id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "lead" ADD CONSTRAINT "lead_contact_fk" FOREIGN KEY ("workspace_id","company_id","contact_id") REFERENCES "public"."contact"("workspace_id","company_id","id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "document_signer" ADD CONSTRAINT "document_signer_contact_company_check" CHECK ("document_signer"."contact_id" is null or "document_signer"."company_id" is not null);--> statement-breakpoint
ALTER TABLE "lead" ADD CONSTRAINT "lead_contact_company_check" CHECK ("lead"."contact_id" is null or "lead"."company_id" is not null);--> statement-breakpoint
CREATE POLICY "contact_in_workspace" ON "contact" AS PERMISSIVE FOR ALL TO "basewyse_app" USING ("contact"."workspace_id" = nullif(current_setting('app.workspace_id', true), '')::uuid) WITH CHECK ("contact"."workspace_id" = nullif(current_setting('app.workspace_id', true), '')::uuid);--> statement-breakpoint
CREATE POLICY "contact_client" ON "contact" AS RESTRICTIVE FOR ALL TO "basewyse_app" USING ((nullif(current_setting('app.client_company_id', true), '')::uuid is null or (false))) WITH CHECK ((nullif(current_setting('app.client_company_id', true), '')::uuid is null or (false)));--> statement-breakpoint
CREATE POLICY "contact_staff" ON "contact" AS RESTRICTIVE FOR ALL TO "basewyse_app" USING ((nullif(current_setting('app.client_company_id', true), '')::uuid is not null or (coalesce(current_setting('app.scope.contacts', true), '') in ('all', 'manage')))) WITH CHECK ((nullif(current_setting('app.client_company_id', true), '')::uuid is not null or (coalesce(current_setting('app.scope.contacts', true), '') = 'manage')));
--> statement-breakpoint
GRANT SELECT, INSERT ON "contact" TO basewyse_app;--> statement-breakpoint
GRANT UPDATE ("name", "email", "title", "phone", "active", "updated_at") ON "contact" TO basewyse_app;
