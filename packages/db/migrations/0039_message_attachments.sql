CREATE TABLE "message_attachment" (
	"id" uuid PRIMARY KEY DEFAULT pg_catalog.gen_random_uuid() NOT NULL,
	"workspace_id" uuid NOT NULL,
	"message_id" uuid NOT NULL,
	"file_key" text NOT NULL,
	"file_name" text NOT NULL,
	"content_type" text NOT NULL,
	"size_bytes" bigint NOT NULL,
	"sha256" text NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL
);
--> statement-breakpoint
ALTER TABLE "message_attachment" ENABLE ROW LEVEL SECURITY;--> statement-breakpoint
ALTER TABLE "message_attachment" ADD CONSTRAINT "message_attachment_workspace_id_workspace_id_fk" FOREIGN KEY ("workspace_id") REFERENCES "public"."workspace"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "message_attachment" ADD CONSTRAINT "message_attachment_message_fk" FOREIGN KEY ("workspace_id","message_id") REFERENCES "public"."message"("workspace_id","id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
CREATE INDEX "message_attachment_message_idx" ON "message_attachment" USING btree ("message_id");--> statement-breakpoint
CREATE POLICY "message_attachment_in_workspace" ON "message_attachment" AS PERMISSIVE FOR ALL TO "basewyse_app" USING ("message_attachment"."workspace_id" = nullif(current_setting('app.workspace_id', true), '')::uuid) WITH CHECK ("message_attachment"."workspace_id" = nullif(current_setting('app.workspace_id', true), '')::uuid);--> statement-breakpoint
CREATE POLICY "message_attachment_client" ON "message_attachment" AS RESTRICTIVE FOR ALL TO "basewyse_app" USING ((nullif(current_setting('app.client_company_id', true), '')::uuid is null or (exists (select 1 from "message" m where m."id" = "message_attachment"."message_id")))) WITH CHECK ((nullif(current_setting('app.client_company_id', true), '')::uuid is null or (exists (select 1 from "message" m where m."id" = "message_attachment"."message_id"))));--> statement-breakpoint
CREATE POLICY "message_attachment_staff" ON "message_attachment" AS RESTRICTIVE FOR ALL TO "basewyse_app" USING ((nullif(current_setting('app.client_company_id', true), '')::uuid is not null or (exists (select 1 from "message" m where m."id" = "message_attachment"."message_id")))) WITH CHECK ((nullif(current_setting('app.client_company_id', true), '')::uuid is not null or (exists (select 1 from "message" m where m."id" = "message_attachment"."message_id"))));--> statement-breakpoint
GRANT SELECT, INSERT ON "message_attachment" TO basewyse_app;
