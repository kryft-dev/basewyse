CREATE TABLE "client_ask" (
  "workspace_id" uuid NOT NULL,
  "message_id" uuid PRIMARY KEY NOT NULL,
  "created_at" timestamp with time zone DEFAULT now() NOT NULL,
  "resolved_at" timestamp with time zone,
  "task_id" uuid,
  CONSTRAINT "client_ask_task_key" UNIQUE ("task_id"),
  CONSTRAINT "client_ask_resolved_check" CHECK ("task_id" IS NULL OR "resolved_at" IS NOT NULL),
  CONSTRAINT "client_ask_workspace_id_workspace_id_fk" FOREIGN KEY ("workspace_id") REFERENCES "workspace" ("id") ON DELETE cascade,
  CONSTRAINT "client_ask_message_fk" FOREIGN KEY ("workspace_id", "message_id") REFERENCES "message" ("workspace_id", "id") ON DELETE cascade,
  CONSTRAINT "client_ask_task_fk" FOREIGN KEY ("workspace_id", "task_id") REFERENCES "task" ("workspace_id", "id") ON DELETE cascade
);
--> statement-breakpoint
ALTER TABLE "client_ask" ENABLE ROW LEVEL SECURITY;
--> statement-breakpoint
CREATE INDEX "client_ask_workspace_open_idx" ON "client_ask" ("workspace_id", "created_at") WHERE "resolved_at" IS NULL;
--> statement-breakpoint
CREATE POLICY "client_ask_in_workspace" ON "client_ask" AS PERMISSIVE FOR ALL TO basewyse_app
  USING ("workspace_id" = nullif(current_setting('app.workspace_id', true), '')::uuid)
  WITH CHECK ("workspace_id" = nullif(current_setting('app.workspace_id', true), '')::uuid);
--> statement-breakpoint
CREATE POLICY "client_ask_client" ON "client_ask" AS RESTRICTIVE FOR ALL TO basewyse_app
  USING (nullif(current_setting('app.client_company_id', true), '')::uuid IS NULL)
  WITH CHECK (nullif(current_setting('app.client_company_id', true), '')::uuid IS NULL);
--> statement-breakpoint
CREATE POLICY "client_ask_staff" ON "client_ask" AS RESTRICTIVE FOR ALL TO basewyse_app
  USING (
    EXISTS (
      SELECT 1 FROM "message" m JOIN "channel" c ON c."id" = m."channel_id"
      WHERE m."id" = "client_ask"."message_id" AND c."kind" = 'client'
    )
  )
  WITH CHECK (
    EXISTS (
      SELECT 1 FROM "message" m JOIN "channel" c ON c."id" = m."channel_id"
      WHERE m."id" = "client_ask"."message_id" AND c."kind" = 'client'
    )
  );
--> statement-breakpoint
GRANT SELECT, INSERT, UPDATE ON "client_ask" TO basewyse_app;
