ALTER TYPE "public"."channel_kind" ADD VALUE 'direct';--> statement-breakpoint
CREATE TABLE "thread_read" (
	"workspace_id" uuid NOT NULL,
	"parent_id" uuid NOT NULL,
	"membership_id" uuid NOT NULL,
	"last_read_at" timestamp with time zone NOT NULL,
	CONSTRAINT "thread_read_pkey" PRIMARY KEY("parent_id","membership_id")
);
--> statement-breakpoint
ALTER TABLE "thread_read" ENABLE ROW LEVEL SECURITY;--> statement-breakpoint
ALTER TABLE "channel" DROP CONSTRAINT "channel_project_check";--> statement-breakpoint
ALTER TABLE "message" ADD COLUMN "parent_id" uuid;--> statement-breakpoint
ALTER TABLE "thread_read" ADD CONSTRAINT "thread_read_workspace_id_workspace_id_fk" FOREIGN KEY ("workspace_id") REFERENCES "public"."workspace"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "thread_read" ADD CONSTRAINT "thread_read_message_fk" FOREIGN KEY ("workspace_id","parent_id") REFERENCES "public"."message"("workspace_id","id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "thread_read" ADD CONSTRAINT "thread_read_membership_fk" FOREIGN KEY ("workspace_id","membership_id") REFERENCES "public"."membership"("workspace_id","id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "message" ADD CONSTRAINT "message_channel_id_key" UNIQUE("channel_id","id");--> statement-breakpoint
ALTER TABLE "message" ADD CONSTRAINT "message_parent_fk" FOREIGN KEY ("channel_id","parent_id") REFERENCES "public"."message"("channel_id","id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
CREATE INDEX "message_parent_created_idx" ON "message" USING btree ("parent_id","created_at","id") WHERE "message"."parent_id" is not null;--> statement-breakpoint
ALTER TABLE "channel" ADD CONSTRAINT "channel_project_check" CHECK (("channel"."kind"::text in ('general', 'direct')) = ("channel"."project_id" is null and "channel"."programme_id" is null)
        and ("channel"."kind" = 'general' or "channel"."is_private" = ("channel"."kind"::text = 'direct'))
        and ("channel"."programme_id" is null or ("channel"."kind" = 'client' and "channel"."project_id" is null)));--> statement-breakpoint
ALTER TABLE "message" ADD CONSTRAINT "message_parent_check" CHECK ("message"."parent_id" <> "message"."id");--> statement-breakpoint
CREATE POLICY "thread_read_in_workspace" ON "thread_read" AS PERMISSIVE FOR ALL TO "basewyse_app" USING ("thread_read"."workspace_id" = nullif(current_setting('app.workspace_id', true), '')::uuid) WITH CHECK ("thread_read"."workspace_id" = nullif(current_setting('app.workspace_id', true), '')::uuid);--> statement-breakpoint
CREATE POLICY "thread_read_client" ON "thread_read" AS RESTRICTIVE FOR ALL TO "basewyse_app" USING ((nullif(current_setting('app.client_company_id', true), '')::uuid is null or ("thread_read"."membership_id" = nullif(current_setting('app.membership_id', true), '')::uuid and exists (select 1 from "message" m where m."id" = "thread_read"."parent_id" and m."parent_id" is null)))) WITH CHECK ((nullif(current_setting('app.client_company_id', true), '')::uuid is null or ("thread_read"."membership_id" = nullif(current_setting('app.membership_id', true), '')::uuid and exists (select 1 from "message" m where m."id" = "thread_read"."parent_id" and m."parent_id" is null))));--> statement-breakpoint
CREATE POLICY "thread_read_staff" ON "thread_read" AS RESTRICTIVE FOR ALL TO "basewyse_app" USING ((nullif(current_setting('app.client_company_id', true), '')::uuid is not null or ("thread_read"."membership_id" = nullif(current_setting('app.membership_id', true), '')::uuid and exists (select 1 from "message" m where m."id" = "thread_read"."parent_id" and m."parent_id" is null)))) WITH CHECK ((nullif(current_setting('app.client_company_id', true), '')::uuid is not null or ("thread_read"."membership_id" = nullif(current_setting('app.membership_id', true), '')::uuid and exists (select 1 from "message" m where m."id" = "thread_read"."parent_id" and m."parent_id" is null))));--> statement-breakpoint
ALTER POLICY "channel_staff" ON "channel" TO basewyse_app USING ((nullif(current_setting('app.client_company_id', true), '')::uuid is not null or (("channel"."kind" = 'general' and (not "channel"."is_private" or coalesce(current_setting('app.scope.projects', true), '') = 'all' or staff_in_channel("channel"."id"))) or ("channel"."kind"::text = 'direct' and staff_in_channel("channel"."id")) or ("channel"."kind" in ('project', 'client') and (coalesce(current_setting('app.scope.projects', true), '') = 'all' or staff_on_project("channel"."project_id")))))) WITH CHECK ((nullif(current_setting('app.client_company_id', true), '')::uuid is not null or ("channel"."kind" = 'general' or ("channel"."kind" in ('project', 'client') and (coalesce(current_setting('app.scope.projects', true), '') = 'all' or staff_on_project("channel"."project_id"))))));--> statement-breakpoint
-- The channel and its participants cannot consult each other's policies recursively.
CREATE FUNCTION public.direct_channel(channel_id uuid) RETURNS boolean
  LANGUAGE sql STABLE SECURITY DEFINER SET search_path = pg_catalog, public AS $$
  SELECT EXISTS (
    SELECT 1 FROM public.channel c
    WHERE c.id = direct_channel.channel_id
      AND c.workspace_id = nullif(current_setting('app.workspace_id', true), '')::uuid
      AND c.kind::text = 'direct'
  )
$$;
--> statement-breakpoint
REVOKE ALL ON FUNCTION public.direct_channel(uuid) FROM PUBLIC;
--> statement-breakpoint
GRANT EXECUTE ON FUNCTION public.direct_channel(uuid) TO basewyse_app;
--> statement-breakpoint
ALTER POLICY "channel_member_staff" ON "channel_member" TO basewyse_app USING ((nullif(current_setting('app.client_company_id', true), '')::uuid is not null or (case when direct_channel("channel_member"."channel_id")
        then nullif(current_setting('app.membership_id', true), '')::uuid is null or staff_in_channel("channel_member"."channel_id")
        else "channel_member"."membership_id" = nullif(current_setting('app.membership_id', true), '')::uuid or exists (select 1 from "channel" c where c."id" = "channel_member"."channel_id")
        end))) WITH CHECK ((nullif(current_setting('app.client_company_id', true), '')::uuid is not null or (not direct_channel("channel_member"."channel_id") and (
        "channel_member"."membership_id" = nullif(current_setting('app.membership_id', true), '')::uuid or exists (select 1 from "channel" c where c."id" = "channel_member"."channel_id")
      ))));--> statement-breakpoint
GRANT SELECT, INSERT, UPDATE, DELETE ON public.thread_read TO basewyse_app;
--> statement-breakpoint
-- Opening the same set concurrently must produce one Direct. Lock the active memberships
-- in id order, including the caller, so membership removal and concurrent opens serialize.
CREATE FUNCTION public.open_direct(other_ids uuid[]) RETURNS TABLE (id uuid, created boolean)
  LANGUAGE plpgsql SECURITY DEFINER SET search_path = pg_catalog, public AS $$
DECLARE
  ws uuid := nullif(current_setting('app.workspace_id', true), '')::uuid;
  caller_id uuid := nullif(current_setting('app.membership_id', true), '')::uuid;
  participants uuid[];
  active_count int;
  direct_id uuid;
BEGIN
  IF ws IS NULL OR caller_id IS NULL
    OR nullif(current_setting('app.client_company_id', true), '') IS NOT NULL THEN
    RETURN;
  END IF;
  SELECT array_agg(DISTINCT member_id ORDER BY member_id) INTO participants
    FROM unnest(other_ids || caller_id) AS people(member_id);
  IF cardinality(participants) NOT BETWEEN 2 AND 101 THEN
    RETURN;
  END IF;
  PERFORM m.id FROM public.membership m
    WHERE m.workspace_id = ws AND m.id = ANY(participants) AND NOT m.client AND m.removed_at IS NULL
    ORDER BY m.id FOR NO KEY UPDATE;
  GET DIAGNOSTICS active_count = ROW_COUNT;
  IF active_count <> cardinality(participants) THEN
    RETURN;
  END IF;
  SELECT c.id INTO direct_id FROM public.channel c
    JOIN public.channel_member mine ON mine.channel_id = c.id AND mine.membership_id = caller_id
    WHERE c.workspace_id = ws AND c.kind::text = 'direct'
      AND participants = (SELECT array_agg(cm.membership_id ORDER BY cm.membership_id)
        FROM public.channel_member cm WHERE cm.channel_id = c.id)
    ORDER BY c.created_at, c.id LIMIT 1;
  IF direct_id IS NOT NULL THEN
    RETURN QUERY SELECT direct_id, false;
    RETURN;
  END IF;
  INSERT INTO public.channel (workspace_id, kind, name, is_private)
    VALUES (ws, 'direct', 'Direct', true) RETURNING channel.id INTO direct_id;
  INSERT INTO public.channel_member (workspace_id, channel_id, membership_id)
    SELECT ws, direct_id, unnest(participants);
  RETURN QUERY SELECT direct_id, true;
END
$$;
--> statement-breakpoint
REVOKE ALL ON FUNCTION public.open_direct(uuid[]) FROM PUBLIC;
--> statement-breakpoint
GRANT EXECUTE ON FUNCTION public.open_direct(uuid[]) TO basewyse_app;
