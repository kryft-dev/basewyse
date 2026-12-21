CREATE TYPE "public"."channel_kind" AS ENUM('general', 'project', 'client');--> statement-breakpoint
CREATE TABLE "channel" (
	"id" uuid PRIMARY KEY DEFAULT pg_catalog.gen_random_uuid() NOT NULL,
	"workspace_id" uuid NOT NULL,
	"kind" "channel_kind" NOT NULL,
	"name" text NOT NULL,
	"project_id" uuid,
	"is_private" boolean DEFAULT false NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "channel_workspace_id_key" UNIQUE("workspace_id","id"),
	CONSTRAINT "channel_project_kind_key" UNIQUE("project_id","kind"),
	CONSTRAINT "channel_project_check" CHECK (("channel"."kind" = 'general') = ("channel"."project_id" is null) and ("channel"."kind" = 'general' or not "channel"."is_private"))
);
--> statement-breakpoint
ALTER TABLE "channel" ENABLE ROW LEVEL SECURITY;--> statement-breakpoint
CREATE TABLE "channel_member" (
	"workspace_id" uuid NOT NULL,
	"channel_id" uuid NOT NULL,
	"membership_id" uuid NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "channel_member_pkey" PRIMARY KEY("channel_id","membership_id")
);
--> statement-breakpoint
ALTER TABLE "channel_member" ENABLE ROW LEVEL SECURITY;--> statement-breakpoint
CREATE TABLE "channel_read" (
	"workspace_id" uuid NOT NULL,
	"channel_id" uuid NOT NULL,
	"membership_id" uuid NOT NULL,
	"last_read_at" timestamp with time zone NOT NULL,
	CONSTRAINT "channel_read_pkey" PRIMARY KEY("channel_id","membership_id")
);
--> statement-breakpoint
ALTER TABLE "channel_read" ENABLE ROW LEVEL SECURITY;--> statement-breakpoint
CREATE TABLE "message" (
	"id" uuid PRIMARY KEY DEFAULT pg_catalog.gen_random_uuid() NOT NULL,
	"workspace_id" uuid NOT NULL,
	"channel_id" uuid NOT NULL,
	"author_id" uuid NOT NULL,
	"body" text NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"edited_at" timestamp with time zone,
	"deleted_at" timestamp with time zone,
	CONSTRAINT "message_workspace_id_key" UNIQUE("workspace_id","id"),
	CONSTRAINT "message_body_check" CHECK (char_length("message"."body") <= 10000)
);
--> statement-breakpoint
ALTER TABLE "message" ENABLE ROW LEVEL SECURITY;--> statement-breakpoint
CREATE TABLE "message_mention" (
	"workspace_id" uuid NOT NULL,
	"message_id" uuid NOT NULL,
	"membership_id" uuid NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "message_mention_pkey" PRIMARY KEY("message_id","membership_id")
);
--> statement-breakpoint
ALTER TABLE "message_mention" ENABLE ROW LEVEL SECURITY;--> statement-breakpoint
ALTER TABLE "channel" ADD CONSTRAINT "channel_workspace_id_workspace_id_fk" FOREIGN KEY ("workspace_id") REFERENCES "public"."workspace"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "channel" ADD CONSTRAINT "channel_project_fk" FOREIGN KEY ("workspace_id","project_id") REFERENCES "public"."project"("workspace_id","id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "channel_member" ADD CONSTRAINT "channel_member_workspace_id_workspace_id_fk" FOREIGN KEY ("workspace_id") REFERENCES "public"."workspace"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "channel_member" ADD CONSTRAINT "channel_member_channel_fk" FOREIGN KEY ("workspace_id","channel_id") REFERENCES "public"."channel"("workspace_id","id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "channel_member" ADD CONSTRAINT "channel_member_membership_fk" FOREIGN KEY ("workspace_id","membership_id") REFERENCES "public"."membership"("workspace_id","id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "channel_read" ADD CONSTRAINT "channel_read_workspace_id_workspace_id_fk" FOREIGN KEY ("workspace_id") REFERENCES "public"."workspace"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "channel_read" ADD CONSTRAINT "channel_read_channel_fk" FOREIGN KEY ("workspace_id","channel_id") REFERENCES "public"."channel"("workspace_id","id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "channel_read" ADD CONSTRAINT "channel_read_membership_fk" FOREIGN KEY ("workspace_id","membership_id") REFERENCES "public"."membership"("workspace_id","id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "message" ADD CONSTRAINT "message_workspace_id_workspace_id_fk" FOREIGN KEY ("workspace_id") REFERENCES "public"."workspace"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "message" ADD CONSTRAINT "message_channel_fk" FOREIGN KEY ("workspace_id","channel_id") REFERENCES "public"."channel"("workspace_id","id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "message" ADD CONSTRAINT "message_author_fk" FOREIGN KEY ("workspace_id","author_id") REFERENCES "public"."membership"("workspace_id","id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "message_mention" ADD CONSTRAINT "message_mention_workspace_id_workspace_id_fk" FOREIGN KEY ("workspace_id") REFERENCES "public"."workspace"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "message_mention" ADD CONSTRAINT "message_mention_message_fk" FOREIGN KEY ("workspace_id","message_id") REFERENCES "public"."message"("workspace_id","id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "message_mention" ADD CONSTRAINT "message_mention_membership_fk" FOREIGN KEY ("workspace_id","membership_id") REFERENCES "public"."membership"("workspace_id","id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
CREATE INDEX "channel_workspace_kind_idx" ON "channel" USING btree ("workspace_id","kind");--> statement-breakpoint
CREATE INDEX "channel_member_membership_idx" ON "channel_member" USING btree ("workspace_id","membership_id");--> statement-breakpoint
CREATE INDEX "message_channel_created_idx" ON "message" USING btree ("channel_id","created_at","id");--> statement-breakpoint
CREATE INDEX "message_mention_membership_idx" ON "message_mention" USING btree ("workspace_id","membership_id");--> statement-breakpoint
CREATE POLICY "channel_in_workspace" ON "channel" AS PERMISSIVE FOR ALL TO "basewyse_app" USING ("channel"."workspace_id" = nullif(current_setting('app.workspace_id', true), '')::uuid) WITH CHECK ("channel"."workspace_id" = nullif(current_setting('app.workspace_id', true), '')::uuid);--> statement-breakpoint
CREATE POLICY "channel_member_in_workspace" ON "channel_member" AS PERMISSIVE FOR ALL TO "basewyse_app" USING ("channel_member"."workspace_id" = nullif(current_setting('app.workspace_id', true), '')::uuid) WITH CHECK ("channel_member"."workspace_id" = nullif(current_setting('app.workspace_id', true), '')::uuid);--> statement-breakpoint
CREATE POLICY "channel_read_in_workspace" ON "channel_read" AS PERMISSIVE FOR ALL TO "basewyse_app" USING ("channel_read"."workspace_id" = nullif(current_setting('app.workspace_id', true), '')::uuid) WITH CHECK ("channel_read"."workspace_id" = nullif(current_setting('app.workspace_id', true), '')::uuid);--> statement-breakpoint
CREATE POLICY "message_in_workspace" ON "message" AS PERMISSIVE FOR ALL TO "basewyse_app" USING ("message"."workspace_id" = nullif(current_setting('app.workspace_id', true), '')::uuid) WITH CHECK ("message"."workspace_id" = nullif(current_setting('app.workspace_id', true), '')::uuid);--> statement-breakpoint
CREATE POLICY "message_mention_in_workspace" ON "message_mention" AS PERMISSIVE FOR ALL TO "basewyse_app" USING ("message_mention"."workspace_id" = nullif(current_setting('app.workspace_id', true), '')::uuid) WITH CHECK ("message_mention"."workspace_id" = nullif(current_setting('app.workspace_id', true), '')::uuid);--> statement-breakpoint
-- What basewyse_app may touch in the new tables (AGENTS.md: every workspace table needs a grant).
GRANT SELECT, INSERT, UPDATE, DELETE ON "channel", "channel_member", "channel_read", "message", "message_mention" TO basewyse_app;--> statement-breakpoint
-- Existing workspaces get a general channel with everyone who does the work in it.
INSERT INTO "channel" ("workspace_id", "kind", "name")
SELECT w."id", 'general', 'general' FROM "workspace" w;--> statement-breakpoint
INSERT INTO "channel_member" ("workspace_id", "channel_id", "membership_id")
SELECT c."workspace_id", c."id", m."id"
FROM "channel" c
JOIN "membership" m ON m."workspace_id" = c."workspace_id"
WHERE c."kind" = 'general' AND m."role" NOT LIKE '%client%';--> statement-breakpoint
-- Every existing project gets its internal channel, and a client channel when it is for a company.
INSERT INTO "channel" ("workspace_id", "kind", "name", "project_id")
SELECT p."workspace_id", 'project', 'internal', p."id" FROM "project" p;--> statement-breakpoint
INSERT INTO "channel" ("workspace_id", "kind", "name", "project_id")
SELECT p."workspace_id", 'client', 'client', p."id" FROM "project" p WHERE p."company_id" IS NOT NULL;
