import { sql } from "drizzle-orm";
import {
  bigint,
  boolean,
  check,
  foreignKey,
  index,
  pgEnum,
  pgTable,
  primaryKey,
  text,
  timestamp,
  unique,
  uuid,
} from "drizzle-orm/pg-core";

import { membership, workspace } from "./auth.ts";
import { programme, project } from "./project.ts";
import { task } from "./task.ts";
import {
  currentMembershipId,
  forClients,
  forStaff,
  inWorkspace,
  notForClients,
  scopeOf,
} from "./rls.ts";

const workspaceId = () =>
  uuid("workspace_id")
    .notNull()
    .references(() => workspace.id, { onDelete: "cascade" });
const createdAt = () => timestamp("created_at", { withTimezone: true }).defaultNow().notNull();

/**
 * What a channel is (CONTEXT.md, Channel): a general channel of the workspace, or one of a
 * project's two, internal (`project`) and with the client (`client`, the Client channel).
 * A Direct is for the team members in it, independent of project access.
 */
export const channelKind = pgEnum("channel_kind", ["general", "project", "client", "direct"]);
export type ChannelKind = (typeof channelKind.enumValues)[number];

/** A place people talk (CONTEXT.md). */
export const channel = pgTable(
  "channel",
  {
    id: uuid("id")
      .default(sql`pg_catalog.gen_random_uuid()`)
      .primaryKey(),
    workspaceId: workspaceId(),
    kind: channelKind("kind").notNull(),
    name: text("name").notNull(),
    /** The project a project or client channel belongs to. General channels have none. */
    projectId: uuid("project_id"),
    programmeId: uuid("programme_id"),
    /** A private general channel is seen only by its members. Project channels follow the project. */
    isPrivate: boolean("is_private").default(false).notNull(),
    createdAt: createdAt(),
  },
  (t) => [
    unique("channel_workspace_id_key").on(t.workspaceId, t.id),
    // A project has one channel of each kind.
    unique("channel_project_kind_key").on(t.projectId, t.kind),
    unique("channel_programme_kind_key").on(t.programmeId, t.kind),
    index("channel_workspace_kind_idx").on(t.workspaceId, t.kind),
    check(
      "channel_project_check",
      sql`(${t.kind}::text in ('general', 'direct')) = (${t.projectId} is null and ${t.programmeId} is null)
        and (${t.kind} = 'general' or ${t.isPrivate} = (${t.kind}::text = 'direct'))
        and (${t.programmeId} is null or (${t.kind} = 'client' and ${t.projectId} is null))`,
    ),
    foreignKey({
      name: "channel_project_fk",
      columns: [t.workspaceId, t.projectId],
      foreignColumns: [project.workspaceId, project.id],
    }).onDelete("cascade"),
    foreignKey({
      name: "channel_programme_fk",
      columns: [t.workspaceId, t.programmeId],
      foreignColumns: [programme.workspaceId, programme.id],
    }),
    inWorkspace("channel_in_workspace", t.workspaceId),
    // A client reads only the client channels of their own company's projects.
    forClients(
      "channel_client",
      sql`${t.kind} = 'client' and (exists (select 1 from "project" p where p."id" = ${t.projectId}) or exists (select 1 from "programme" g where g."id" = ${t.programmeId}))`,
    ),
    // Team members read public general channels, the private ones they are in, and the channels
    // of the projects they are on. With project.view.all (and in the server's own work) every
    // channel, though the API still shows a private one only to its members. They start general
    // channels, private ones too, before anyone is in them.
    forStaff(
      "channel_staff",
      sql`(${t.kind} = 'general' and (not ${t.isPrivate} or ${scopeOf("projects")} = 'all' or staff_in_channel(${t.id}))) or (${t.kind}::text = 'direct' and staff_in_channel(${t.id})) or (${t.kind} in ('project', 'client') and (${scopeOf("projects")} = 'all' or staff_on_project(${t.projectId})))`,
      sql`${t.kind} = 'general' or (${t.kind} in ('project', 'client') and (${scopeOf("projects")} = 'all' or staff_on_project(${t.projectId})))`,
    ),
  ],
);

/**
 * Someone in a general channel or a Direct. Project
 * and client channels have no rows here; who is in them follows the project (ADR 0003).
 */
export const channelMember = pgTable(
  "channel_member",
  {
    workspaceId: workspaceId(),
    channelId: uuid("channel_id").notNull(),
    membershipId: uuid("membership_id").notNull(),
    createdAt: createdAt(),
  },
  (t) => [
    primaryKey({ name: "channel_member_pkey", columns: [t.channelId, t.membershipId] }),
    index("channel_member_membership_idx").on(t.workspaceId, t.membershipId),
    foreignKey({
      name: "channel_member_channel_fk",
      columns: [t.workspaceId, t.channelId],
      foreignColumns: [channel.workspaceId, channel.id],
    }).onDelete("cascade"),
    foreignKey({
      name: "channel_member_membership_fk",
      columns: [t.workspaceId, t.membershipId],
      foreignColumns: [membership.workspaceId, membership.id],
    }).onDelete("cascade"),
    inWorkspace("channel_member_in_workspace", t.workspaceId),
    notForClients("channel_member_client"),
    forStaff(
      "channel_member_staff",
      sql`case when direct_channel(${t.channelId})
        then ${currentMembershipId} is null or staff_in_channel(${t.channelId})
        else ${t.membershipId} = ${currentMembershipId} or exists (select 1 from "channel" c where c."id" = ${t.channelId})
        end`,
      sql`not direct_channel(${t.channelId}) and (
        ${t.membershipId} = ${currentMembershipId} or exists (select 1 from "channel" c where c."id" = ${t.channelId})
      )`,
    ),
  ],
);

/** How far one member has read in one channel. Unread counts and mentions in the Inbox start after it. */
export const channelRead = pgTable(
  "channel_read",
  {
    workspaceId: workspaceId(),
    channelId: uuid("channel_id").notNull(),
    membershipId: uuid("membership_id").notNull(),
    lastReadAt: timestamp("last_read_at", { withTimezone: true }).notNull(),
    lastReadMessageId: uuid("last_read_message_id"),
  },
  (t) => [
    primaryKey({ name: "channel_read_pkey", columns: [t.channelId, t.membershipId] }),
    foreignKey({
      name: "channel_read_channel_fk",
      columns: [t.workspaceId, t.channelId],
      foreignColumns: [channel.workspaceId, channel.id],
    }).onDelete("cascade"),
    foreignKey({
      name: "channel_read_membership_fk",
      columns: [t.workspaceId, t.membershipId],
      foreignColumns: [membership.workspaceId, membership.id],
    }).onDelete("cascade"),
    inWorkspace("channel_read_in_workspace", t.workspaceId),
    forClients(
      "channel_read_client",
      sql`exists (select 1 from "channel" c where c."id" = ${t.channelId})`,
    ),
    forStaff(
      "channel_read_staff",
      sql`exists (select 1 from "channel" c where c."id" = ${t.channelId})`,
    ),
  ],
);

/** One post in a channel (CONTEXT.md). Deleting one blanks it and keeps its place. */
export const message = pgTable(
  "message",
  {
    id: uuid("id")
      .default(sql`pg_catalog.gen_random_uuid()`)
      .primaryKey(),
    workspaceId: workspaceId(),
    channelId: uuid("channel_id").notNull(),
    /** Null for top-level messages. Replies share the channel of their parent. */
    parentId: uuid("parent_id"),
    /** Actors are memberships (ADR 0002). */
    authorId: uuid("author_id").notNull(),
    body: text("body").notNull(),
    createdAt: createdAt(),
    editedAt: timestamp("edited_at", { withTimezone: true }),
    deletedAt: timestamp("deleted_at", { withTimezone: true }),
  },
  (t) => [
    unique("message_workspace_id_key").on(t.workspaceId, t.id),
    unique("message_channel_id_key").on(t.channelId, t.id),
    index("message_channel_created_idx").on(t.channelId, t.createdAt, t.id),
    index("message_parent_created_idx")
      .on(t.parentId, t.createdAt, t.id)
      .where(sql`${t.parentId} is not null`),
    check("message_parent_check", sql`${t.parentId} <> ${t.id}`),
    foreignKey({
      name: "message_parent_fk",
      columns: [t.channelId, t.parentId],
      foreignColumns: [t.channelId, t.id],
    }).onDelete("cascade"),
    check("message_body_check", sql`char_length(${t.body}) <= 10000`),
    foreignKey({
      name: "message_channel_fk",
      columns: [t.workspaceId, t.channelId],
      foreignColumns: [channel.workspaceId, channel.id],
    }).onDelete("cascade"),
    foreignKey({
      name: "message_author_fk",
      columns: [t.workspaceId, t.authorId],
      foreignColumns: [membership.workspaceId, membership.id],
    }),
    inWorkspace("message_in_workspace", t.workspaceId),
    forClients(
      "message_client",
      sql`exists (select 1 from "channel" c where c."id" = ${t.channelId})`,
    ),
    forStaff(
      "message_staff",
      sql`exists (select 1 from "channel" c where c."id" = ${t.channelId})`,
    ),
  ],
);

/** Opening a thread advances its read marker independently of its channel. */
export const threadRead = pgTable(
  "thread_read",
  {
    workspaceId: workspaceId(),
    parentId: uuid("parent_id").notNull(),
    membershipId: uuid("membership_id").notNull(),
    lastReadAt: timestamp("last_read_at", { withTimezone: true }).notNull(),
    lastReadMessageId: uuid("last_read_message_id"),
  },
  (t) => {
    const readable = sql`${t.membershipId} = ${currentMembershipId} and exists (select 1 from "message" m where m."id" = ${t.parentId} and m."parent_id" is null)`;
    return [
      primaryKey({ name: "thread_read_pkey", columns: [t.parentId, t.membershipId] }),
      foreignKey({
        name: "thread_read_message_fk",
        columns: [t.workspaceId, t.parentId],
        foreignColumns: [message.workspaceId, message.id],
      }).onDelete("cascade"),
      foreignKey({
        name: "thread_read_membership_fk",
        columns: [t.workspaceId, t.membershipId],
        foreignColumns: [membership.workspaceId, membership.id],
      }).onDelete("cascade"),
      inWorkspace("thread_read_in_workspace", t.workspaceId),
      forClients("thread_read_client", readable),
      forStaff("thread_read_staff", readable),
    ];
  },
);

/** A client-channel message the team flagged for follow-up, resolved once for the team. */
export const clientAsk = pgTable(
  "client_ask",
  {
    workspaceId: workspaceId(),
    messageId: uuid("message_id").primaryKey(),
    createdAt: createdAt(),
    resolvedAt: timestamp("resolved_at", { withTimezone: true }),
    taskId: uuid("task_id"),
  },
  (t) => [
    unique("client_ask_task_key").on(t.taskId),
    index("client_ask_workspace_open_idx")
      .on(t.workspaceId, t.createdAt)
      .where(sql`${t.resolvedAt} is null`),
    check("client_ask_resolved_check", sql`${t.taskId} is null or ${t.resolvedAt} is not null`),
    foreignKey({
      name: "client_ask_message_fk",
      columns: [t.workspaceId, t.messageId],
      foreignColumns: [message.workspaceId, message.id],
    }).onDelete("cascade"),
    foreignKey({
      name: "client_ask_task_fk",
      columns: [t.workspaceId, t.taskId],
      foreignColumns: [task.workspaceId, task.id],
    }).onDelete("cascade"),
    inWorkspace("client_ask_in_workspace", t.workspaceId),
    notForClients("client_ask_client"),
    forStaff(
      "client_ask_staff",
      sql`exists (select 1 from "message" m join "channel" c on c."id" = m."channel_id" where m."id" = ${t.messageId} and c."kind" = 'client')`,
    ),
  ],
);

/** A member named in a message (CONTEXT.md, Mention). It waits in their Inbox until they read the channel past it. */
export const messageMention = pgTable(
  "message_mention",
  {
    workspaceId: workspaceId(),
    messageId: uuid("message_id").notNull(),
    membershipId: uuid("membership_id").notNull(),
    createdAt: createdAt(),
  },
  (t) => [
    primaryKey({ name: "message_mention_pkey", columns: [t.messageId, t.membershipId] }),
    index("message_mention_membership_idx").on(t.workspaceId, t.membershipId),
    foreignKey({
      name: "message_mention_message_fk",
      columns: [t.workspaceId, t.messageId],
      foreignColumns: [message.workspaceId, message.id],
    }).onDelete("cascade"),
    foreignKey({
      name: "message_mention_membership_fk",
      columns: [t.workspaceId, t.membershipId],
      foreignColumns: [membership.workspaceId, membership.id],
    }).onDelete("cascade"),
    inWorkspace("message_mention_in_workspace", t.workspaceId),
    forClients(
      "message_mention_client",
      sql`exists (select 1 from "message" m where m."id" = ${t.messageId})`,
    ),
    forStaff(
      "message_mention_staff",
      sql`exists (select 1 from "message" m where m."id" = ${t.messageId})`,
    ),
  ],
);

/**
 * A file dropped into a message (CONTEXT.md, Attachment). Its bytes are in the file store; it is
 * seen by whoever sees its message. An NDA project's channels take none.
 */
export const messageAttachment = pgTable(
  "message_attachment",
  {
    id: uuid("id")
      .default(sql`pg_catalog.gen_random_uuid()`)
      .primaryKey(),
    workspaceId: workspaceId(),
    messageId: uuid("message_id").notNull(),
    fileKey: text("file_key").notNull(),
    fileName: text("file_name").notNull(),
    contentType: text("content_type").notNull(),
    sizeBytes: bigint("size_bytes", { mode: "number" }).notNull(),
    sha256: text("sha256").notNull(),
    createdAt: createdAt(),
  },
  (t) => [
    index("message_attachment_message_idx").on(t.messageId),
    foreignKey({
      name: "message_attachment_message_fk",
      columns: [t.workspaceId, t.messageId],
      foreignColumns: [message.workspaceId, message.id],
    }).onDelete("cascade"),
    inWorkspace("message_attachment_in_workspace", t.workspaceId),
    forClients(
      "message_attachment_client",
      sql`exists (select 1 from "message" m where m."id" = ${t.messageId})`,
    ),
    forStaff(
      "message_attachment_staff",
      sql`exists (select 1 from "message" m where m."id" = ${t.messageId})`,
    ),
  ],
);
