-- Written by hand: the functions the staff policies below call (docs/database-roles.md, Staff).
-- A policy on project that read project_member, whose own policy reads project, would loop, and
-- so would task and task_assignee, and channel and channel_member. These functions run as the
-- tables' owner, past row-level security, and answer only about the staff member the transaction
-- is for (app.staff_membership_id), so they reveal nothing else.
CREATE FUNCTION staff_on_project(project_id uuid) RETURNS boolean
  LANGUAGE sql STABLE SECURITY DEFINER SET search_path = pg_catalog, public AS $$
  SELECT EXISTS (
    SELECT 1 FROM project_member pm
    WHERE pm.project_id = staff_on_project.project_id
      AND pm.membership_id = nullif(current_setting('app.staff_membership_id', true), '')::uuid
  )
$$;--> statement-breakpoint
CREATE FUNCTION staff_assigned(task_id uuid) RETURNS boolean
  LANGUAGE sql STABLE SECURITY DEFINER SET search_path = pg_catalog, public AS $$
  SELECT EXISTS (
    SELECT 1 FROM task_assignee ta
    WHERE ta.task_id = staff_assigned.task_id
      AND ta.membership_id = nullif(current_setting('app.staff_membership_id', true), '')::uuid
  )
$$;--> statement-breakpoint
CREATE FUNCTION staff_sees_project(project_id uuid) RETURNS boolean
  LANGUAGE sql STABLE SECURITY DEFINER SET search_path = pg_catalog, public AS $$
  SELECT staff_on_project(staff_sees_project.project_id)
    OR EXISTS (
      SELECT 1 FROM task t JOIN task_assignee ta ON ta.task_id = t.id
      WHERE t.project_id = staff_sees_project.project_id
        AND ta.membership_id = nullif(current_setting('app.staff_membership_id', true), '')::uuid
    )
    OR EXISTS (
      SELECT 1 FROM deal d
      WHERE d.project_id = staff_sees_project.project_id
        AND d.owner_id = nullif(current_setting('app.staff_membership_id', true), '')::uuid
    )
$$;--> statement-breakpoint
CREATE FUNCTION staff_in_channel(channel_id uuid) RETURNS boolean
  LANGUAGE sql STABLE SECURITY DEFINER SET search_path = pg_catalog, public AS $$
  SELECT EXISTS (
    SELECT 1 FROM channel_member cm
    WHERE cm.channel_id = staff_in_channel.channel_id
      AND cm.membership_id = nullif(current_setting('app.staff_membership_id', true), '')::uuid
  )
$$;--> statement-breakpoint
CREATE POLICY "channel_staff" ON "channel" AS RESTRICTIVE FOR ALL TO "basewyse_app" USING ((nullif(current_setting('app.staff_membership_id', true), '')::uuid is null or (("channel"."kind" = 'general' and (not "channel"."is_private" or staff_in_channel("channel"."id"))) or ("channel"."kind" <> 'general' and staff_on_project("channel"."project_id"))))) WITH CHECK ((nullif(current_setting('app.staff_membership_id', true), '')::uuid is null or ("channel"."kind" = 'general' or staff_on_project("channel"."project_id"))));--> statement-breakpoint
CREATE POLICY "channel_member_staff" ON "channel_member" AS RESTRICTIVE FOR ALL TO "basewyse_app" USING ((nullif(current_setting('app.staff_membership_id', true), '')::uuid is null or ("channel_member"."membership_id" = nullif(current_setting('app.staff_membership_id', true), '')::uuid or exists (select 1 from "channel" c where c."id" = "channel_member"."channel_id")))) WITH CHECK ((nullif(current_setting('app.staff_membership_id', true), '')::uuid is null or ("channel_member"."membership_id" = nullif(current_setting('app.staff_membership_id', true), '')::uuid or exists (select 1 from "channel" c where c."id" = "channel_member"."channel_id"))));--> statement-breakpoint
CREATE POLICY "channel_read_staff" ON "channel_read" AS RESTRICTIVE FOR ALL TO "basewyse_app" USING ((nullif(current_setting('app.staff_membership_id', true), '')::uuid is null or (exists (select 1 from "channel" c where c."id" = "channel_read"."channel_id")))) WITH CHECK ((nullif(current_setting('app.staff_membership_id', true), '')::uuid is null or (exists (select 1 from "channel" c where c."id" = "channel_read"."channel_id"))));--> statement-breakpoint
CREATE POLICY "message_staff" ON "message" AS RESTRICTIVE FOR ALL TO "basewyse_app" USING ((nullif(current_setting('app.staff_membership_id', true), '')::uuid is null or (exists (select 1 from "channel" c where c."id" = "message"."channel_id")))) WITH CHECK ((nullif(current_setting('app.staff_membership_id', true), '')::uuid is null or (exists (select 1 from "channel" c where c."id" = "message"."channel_id"))));--> statement-breakpoint
CREATE POLICY "message_mention_staff" ON "message_mention" AS RESTRICTIVE FOR ALL TO "basewyse_app" USING ((nullif(current_setting('app.staff_membership_id', true), '')::uuid is null or (exists (select 1 from "message" m where m."id" = "message_mention"."message_id")))) WITH CHECK ((nullif(current_setting('app.staff_membership_id', true), '')::uuid is null or (exists (select 1 from "message" m where m."id" = "message_mention"."message_id"))));--> statement-breakpoint
CREATE POLICY "deal_staff" ON "deal" AS RESTRICTIVE FOR ALL TO "basewyse_app" USING ((nullif(current_setting('app.staff_membership_id', true), '')::uuid is null or ("deal"."owner_id" = nullif(current_setting('app.staff_membership_id', true), '')::uuid))) WITH CHECK ((nullif(current_setting('app.staff_membership_id', true), '')::uuid is null or ("deal"."owner_id" = nullif(current_setting('app.staff_membership_id', true), '')::uuid)));--> statement-breakpoint
CREATE POLICY "invoice_staff" ON "invoice" AS RESTRICTIVE FOR ALL TO "basewyse_app" USING ((nullif(current_setting('app.staff_membership_id', true), '')::uuid is null or (false))) WITH CHECK ((nullif(current_setting('app.staff_membership_id', true), '')::uuid is null or (false)));--> statement-breakpoint
CREATE POLICY "invoice_line_staff" ON "invoice_line" AS RESTRICTIVE FOR ALL TO "basewyse_app" USING ((nullif(current_setting('app.staff_membership_id', true), '')::uuid is null or (false))) WITH CHECK ((nullif(current_setting('app.staff_membership_id', true), '')::uuid is null or (false)));--> statement-breakpoint
CREATE POLICY "invoice_sequence_staff" ON "invoice_sequence" AS RESTRICTIVE FOR ALL TO "basewyse_app" USING ((nullif(current_setting('app.staff_membership_id', true), '')::uuid is null or (false))) WITH CHECK ((nullif(current_setting('app.staff_membership_id', true), '')::uuid is null or (false)));--> statement-breakpoint
CREATE POLICY "journal_entry_staff" ON "journal_entry" AS RESTRICTIVE FOR ALL TO "basewyse_app" USING ((nullif(current_setting('app.staff_membership_id', true), '')::uuid is null or (false))) WITH CHECK ((nullif(current_setting('app.staff_membership_id', true), '')::uuid is null or (false)));--> statement-breakpoint
CREATE POLICY "journal_line_staff" ON "journal_line" AS RESTRICTIVE FOR ALL TO "basewyse_app" USING ((nullif(current_setting('app.staff_membership_id', true), '')::uuid is null or (false))) WITH CHECK ((nullif(current_setting('app.staff_membership_id', true), '')::uuid is null or (false)));--> statement-breakpoint
CREATE POLICY "ledger_account_staff" ON "ledger_account" AS RESTRICTIVE FOR ALL TO "basewyse_app" USING ((nullif(current_setting('app.staff_membership_id', true), '')::uuid is null or (false))) WITH CHECK ((nullif(current_setting('app.staff_membership_id', true), '')::uuid is null or (false)));--> statement-breakpoint
CREATE POLICY "payment_staff" ON "payment" AS RESTRICTIVE FOR ALL TO "basewyse_app" USING ((nullif(current_setting('app.staff_membership_id', true), '')::uuid is null or (false))) WITH CHECK ((nullif(current_setting('app.staff_membership_id', true), '')::uuid is null or (false)));--> statement-breakpoint
CREATE POLICY "project_staff" ON "project" AS RESTRICTIVE FOR ALL TO "basewyse_app" USING ((nullif(current_setting('app.staff_membership_id', true), '')::uuid is null or (staff_sees_project("project"."id")))) WITH CHECK ((nullif(current_setting('app.staff_membership_id', true), '')::uuid is null or (staff_sees_project("project"."id"))));--> statement-breakpoint
CREATE POLICY "project_member_staff" ON "project_member" AS RESTRICTIVE FOR ALL TO "basewyse_app" USING ((nullif(current_setting('app.staff_membership_id', true), '')::uuid is null or (staff_on_project("project_member"."project_id")))) WITH CHECK ((nullif(current_setting('app.staff_membership_id', true), '')::uuid is null or (staff_on_project("project_member"."project_id"))));--> statement-breakpoint
CREATE POLICY "task_staff" ON "task" AS RESTRICTIVE FOR ALL TO "basewyse_app" USING ((nullif(current_setting('app.staff_membership_id', true), '')::uuid is null or (("task"."project_id" is not null and staff_on_project("task"."project_id")) or "task"."created_by_id" = nullif(current_setting('app.staff_membership_id', true), '')::uuid or staff_assigned("task"."id")))) WITH CHECK ((nullif(current_setting('app.staff_membership_id', true), '')::uuid is null or (("task"."project_id" is not null and staff_on_project("task"."project_id")) or "task"."created_by_id" = nullif(current_setting('app.staff_membership_id', true), '')::uuid or staff_assigned("task"."id"))));--> statement-breakpoint
CREATE POLICY "task_assignee_staff" ON "task_assignee" AS RESTRICTIVE FOR ALL TO "basewyse_app" USING ((nullif(current_setting('app.staff_membership_id', true), '')::uuid is null or (exists (select 1 from "task" t where t."id" = "task_assignee"."task_id")))) WITH CHECK ((nullif(current_setting('app.staff_membership_id', true), '')::uuid is null or (exists (select 1 from "task" t where t."id" = "task_assignee"."task_id"))));