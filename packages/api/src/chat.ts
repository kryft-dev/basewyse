// Channels, messages and mentions (CONTEXT.md: Conversation).
//
// Who reads what:
// - A public general channel: everyone who does the work (owners, admins, staff). They post once
//   they join it.
// - A private general channel: its members only. Owners and admins too only once they are put in.
// - A Direct: its current team participants only.
// - A project's internal and client channels: the people on the project, and owners and admins,
//   who see every project.
// - Client members: the client channels of their own company's projects, through the portal
//   (ADR 0003, `clientReaches`), and nothing else. They post there, and are among its readers, so
//   the agency hears them live. The client channel is marked on screen so nobody forgets they read it.
//
// Realtime events about a channel go only to its readers (`channelReaders`), never workspace-wide.
import type { Transaction } from "@basewyse/db";
import {
  channel,
  channelMember,
  channelRead,
  clientAsk,
  clientProgrammeAllows,
  clientProjectAllows,
  company,
  membership,
  message,
  messageAttachment,
  messageMention,
  programme,
  project,
  projectMember,
  task,
  threadRead,
  user,
} from "@basewyse/db/schema";
import { ORPCError } from "@orpc/server";
import { and, asc, desc, eq, inArray, isNull, sql } from "drizzle-orm";
import type { SQL } from "drizzle-orm";
import { z } from "zod";

import { createHash } from "node:crypto";

import type { ApiContext } from "./context.ts";
import { holds } from "./access.ts";
import { clientReaches, readableBy } from "./channels.ts";
import { defaultFileStore, newKey } from "./storage.ts";
import {
  accessFor,
  activeMember,
  can,
  requirePermission,
  teamProcedure,
  workspaceProcedure,
} from "./procedures.ts";
import type { ChannelEvent } from "./realtime.ts";
import type { Caller } from "./work.ts";
import {
  announce,
  announceTask,
  CompanyRef,
  displayName,
  insertTask,
  mayWorkProject,
  Person,
  projectAccess,
} from "./work.ts";

// ---------------------------------------------------------------------------------------------
// Shapes

const ChannelKindSchema = z.enum(["general", "project", "client", "direct"]);

export const Channel = z.object({
  id: z.uuid(),
  kind: ChannelKindSchema,
  /** The channel's name, or the project's name for the project's channels. */
  name: z.string(),
  isPrivate: z.boolean(),
  project: z.object({ id: z.uuid(), name: z.string() }).nullable(),
  /** The programme it belongs to directly or through its project. */
  programme: z.object({ id: z.uuid(), name: z.string() }).nullable(),
  /** For a client channel: the company whose people it is with. */
  company: CompanyRef.nullable(),
  unreadCount: z.number().int(),
  /** Unread messages that mention the caller. */
  mentionCount: z.number().int(),
  lastMessageAt: z.date().nullable(),
});
export type Channel = z.infer<typeof Channel>;

const ChannelPage = Channel.extend({
  /** In the channel: a member of a general one, or on the project. */
  joined: z.boolean(),
  canPost: z.boolean(),
  canAttach: z.boolean(),
  canJoin: z.boolean(),
  canLeave: z.boolean(),
  canManageMembers: z.boolean(),
  /** Everyone who reads it, so these are the people a message here can mention. */
  people: z.array(Person),
});

export const Message = z.object({
  id: z.uuid(),
  channelId: z.uuid(),
  parentId: z.uuid().nullable(),
  replyCount: z.number().int(),
  unreadReplyCount: z.number().int(),
  author: Person,
  /** Empty once deleted. */
  body: z.string(),
  mentions: z.array(Person),
  /** Files dropped into it, fetched with `message.attachment`. None once deleted. */
  attachments: z.array(
    z.object({ id: z.uuid(), name: z.string(), type: z.string(), sizeBytes: z.number().int() }),
  ),
  createdAt: z.date(),
  editedAt: z.date().nullable(),
  deletedAt: z.date().nullable(),
  /** Team-only state of a flag on this message. */
  clientAsk: z.enum(["open", "dismissed", "converted"]).nullable(),
});
export type Message = z.infer<typeof Message>;

/** The largest file one message takes. */
export const MAX_ATTACHMENT_BYTES = 25_000_000;

const fileStore = (context: Pick<ApiContext, "files">) => context.files ?? defaultFileStore();

const uploadPermission = (caller: Caller) =>
  caller.membership.client ? "portal.files.upload" : "file.upload";

async function filesStayInAssets(tx: Transaction, projectId: string | null) {
  if (!projectId) {
    return false;
  }
  const [found] = await tx
    .select({ nda: project.nda })
    .from(project)
    .where(eq(project.id, projectId));
  return found?.nda ?? false;
}

function chatFilename(value: string) {
  const name = value.trim().replaceAll(/[/\\\p{Cc}]/gu, "_");
  return !name || name === "." || name === ".." ? "file" : name;
}

/** A message that mentions the caller and that they have not read: an item in Needs you. */
export const MentionItem = z.object({
  messageId: z.uuid(),
  parentId: z.uuid().nullable(),
  channel: z.object({ id: z.uuid(), kind: ChannelKindSchema, name: z.string() }),
  author: Person,
  /** The start of the message. */
  excerpt: z.string(),
  createdAt: z.date(),
});
export type MentionItem = z.infer<typeof MentionItem>;

export const ClientAskItem = MentionItem.extend({
  canConvert: z.boolean(),
});

const ChannelName = z
  .string()
  .trim()
  .min(1)
  .max(80)
  .transform((name) => name.replace(/^#+/, "").trim())
  .pipe(z.string().min(1));
const Body = z.string().trim().min(1).max(10_000);
const MentionIds = z.array(z.uuid()).max(50);

// ---------------------------------------------------------------------------------------------
// Access

interface ChannelAccess {
  row: typeof channel.$inferSelect;
  /** In it: a member of a general channel, or on the project. */
  joined: boolean;
  canPost: boolean;
}

/** What the caller may do in a channel. NOT_FOUND when they may not read it. */
export async function channelAccess(
  tx: Transaction,
  caller: Caller,
  channelId: string,
): Promise<ChannelAccess> {
  const [found] = await tx
    .select({
      row: channel,
      member: sql<boolean>`exists (select 1 from ${channelMember} where ${channelMember.channelId} = ${channel.id} and ${channelMember.membershipId} = ${caller.membership.id})`,
      onProject: sql<boolean>`exists (select 1 from ${projectMember} where ${projectMember.projectId} = ${channel.projectId} and ${projectMember.membershipId} = ${caller.membership.id})`,
    })
    .from(channel)
    .where(and(eq(channel.id, channelId), readableBy(caller)));
  if (!found) {
    throw new ORPCError("NOT_FOUND", { message: "No such channel in this workspace." });
  }
  // A client is in their company's client channels by being the client (ADR 0003).
  const joined =
    found.row.kind === "general" || found.row.kind === "direct"
      ? found.member
      : found.onProject || caller.membership.client || found.row.programmeId !== null;
  // A general channel takes posts from its members; a project's channels from everyone who reads them.
  const canPost = found.row.kind === "general" ? found.member : true;
  return { row: found.row, joined, canPost };
}

/**
 * Channel readers are the realtime audience. The client directory limits project staff names
 * and mention choices to people already visible in the conversation when disclosure is off.
 */
export async function channelReaders(
  tx: Transaction,
  row: Pick<typeof channel.$inferSelect, "id" | "kind" | "isPrivate" | "projectId" | "programmeId">,
  options: { teamOnly?: boolean; clientDirectory?: boolean } = {},
): Promise<Array<{ id: string; name: string }>> {
  const clientScope =
    row.kind !== "client" || options.teamOnly
      ? sql`false`
      : row.projectId
        ? clientProjectAllows(membership.id, membership.companyId, row.projectId)
        : clientProgrammeAllows(membership.id, membership.companyId, row.programmeId);
  const inChannel = sql<boolean>`exists (select 1 from ${channelMember} where ${channelMember.channelId} = ${row.id} and ${channelMember.membershipId} = ${membership.id})`;
  const onProject = row.projectId
    ? sql<boolean>`exists (select 1 from ${projectMember} where ${projectMember.projectId} = ${row.projectId} and ${projectMember.membershipId} = ${membership.id})
        or (${row.kind === "client"} and client_project_channel_staff(${row.id}, ${membership.id}))`
    : sql<boolean>`false`;
  const staffVisible =
    options.clientDirectory && row.kind === "client" && row.projectId
      ? sql<boolean>`exists (
          select 1 from ${project} where ${project.id} = ${row.projectId} and ${project.clientTeamVisible}
        ) or exists (
          select 1 from ${message} where ${message.channelId} = ${row.id} and ${message.deletedAt} is null
            and (${message.authorId} = ${membership.id} or exists (
              select 1 from ${messageMention}
                where ${messageMention.messageId} = ${message.id}
                  and ${messageMention.membershipId} = ${membership.id}
            ))
        )`
      : sql<boolean>`true`;
  const rows = await tx
    .select({
      id: membership.id,
      client: membership.client,
      seesAllProjects: holds(membership.id, "project.view.all"),
      clientCanRead: sql<boolean>`${holds(membership.id, "portal.channel")} and ${clientScope}`,
      name: user.name,
      email: user.email,
      inChannel,
      onProject,
      staffVisible,
    })
    .from(membership)
    .innerJoin(user, eq(user.id, membership.userId))
    .where(and(activeMember, options.teamOnly ? eq(membership.client, false) : undefined))
    .orderBy(asc(membership.createdAt));
  return rows
    .filter((one) => {
      if (one.client) {
        return one.clientCanRead;
      }
      if (row.kind === "general" || row.kind === "direct") {
        return !row.isPrivate || one.inChannel;
      }
      return one.staffVisible && (one.onProject || one.seesAllProjects);
    })
    .map((one) => ({ id: one.id, name: displayName(one.name, one.email) }));
}

/** A channel event without its address. */
type ChannelEventBody = ChannelEvent extends infer One
  ? One extends ChannelEvent
    ? Omit<One, "workspaceId" | "channelId" | "to" | "direct">
    : never
  : never;

/** Addresses a channel event to the channel's readers, as they are inside this transaction. */
async function announceToReaders(
  context: Caller,
  tx: Transaction,
  row: typeof channel.$inferSelect,
  body: ChannelEventBody,
): Promise<ChannelEvent> {
  const to = (await channelReaders(tx, row, { teamOnly: body.type === "message.askChanged" })).map(
    (one) => one.id,
  );
  return {
    ...body,
    workspaceId: context.workspaceId,
    channelId: row.id,
    to,
    direct: row.kind === "direct" ? true : undefined,
  };
}

// ---------------------------------------------------------------------------------------------
// Reading

/** The name a channel goes by on screen. */
const shownName = (
  memberId: string,
) => sql<string>`coalesce(${project.name}, case when ${channel.kind} = 'direct' then (
  select string_agg(coalesce(nullif(btrim(u.name), ''), split_part(u.email, '@', 1)), ', ' order by u.name, cm.membership_id)
  from ${channelMember} cm
  join ${membership} person on person.id = cm.membership_id
  join ${user} u on u.id = person.user_id
  where cm.channel_id = ${channel.id} and cm.membership_id <> ${memberId} and person.removed_at is null
) end, ${channel.name})`;

/** Compare the same (created_at, id) order used by message history. Old markers covered their entire timestamp. */
const afterRead = (createdAt: SQL, id: SQL, readAt: SQL, readId: SQL) => sql`(${createdAt}, ${id}) >
  (coalesce(${readAt}, '-infinity'::timestamptz), coalesce(${readId}, 'ffffffff-ffff-ffff-ffff-ffffffffffff'::uuid))`;

const unreadReply = (createdAt: SQL, id: SQL, parentId: SQL, memberId: string) => sql`
  coalesce((select ${afterRead(createdAt, id, sql`tr.last_read_at`, sql`tr.last_read_message_id`)}
    from ${threadRead} tr where tr.parent_id = ${parentId} and tr.membership_id = ${memberId}), true)`;

const unreadMessage = (createdAt: SQL, id: SQL, parentId: SQL, memberId: string) => sql`case
  when ${parentId} is null then
    ${afterRead(createdAt, id, sql`${channelRead.lastReadAt}`, sql`${channelRead.lastReadMessageId}`)}
  else ${unreadReply(createdAt, id, parentId, memberId)}
end`;

/** Channels matching `where`, with the caller's unread and mention counts. */
export async function loadChannels(
  tx: Transaction,
  caller: Caller,
  where: SQL,
): Promise<Array<Channel>> {
  const me = caller.membership.id;
  const mine = and(eq(channelMember.channelId, channel.id), eq(channelMember.membershipId, me));
  const onProject = and(
    eq(projectMember.projectId, channel.projectId),
    eq(projectMember.membershipId, me),
  );
  const read = and(eq(channelRead.channelId, channel.id), eq(channelRead.membershipId, me));
  // Unread starts after the read marker, and never before the caller joined.
  const joinedAt = sql`coalesce(${channelMember.createdAt}, ${projectMember.createdAt}, '-infinity'::timestamptz)`;
  const unread = unreadMessage(sql`m.created_at`, sql`m.id`, sql`m.parent_id`, me);
  const name = shownName(me);
  const rows = await tx
    .select({
      id: channel.id,
      kind: channel.kind,
      name,
      isPrivate: channel.isPrivate,
      projectId: project.id,
      projectName: project.name,
      programmeId: programme.id,
      programmeName: programme.name,
      companyId: company.id,
      companyName: company.name,
      unreadCount: sql<number>`(select count(*)::int from ${message} m where m.channel_id = ${channel.id} and m.deleted_at is null and m.author_id <> ${me} and m.created_at > ${joinedAt} and ${unread})`,
      mentionCount: sql<number>`(select count(*)::int from ${messageMention} mm join ${message} m on m.id = mm.message_id where m.channel_id = ${channel.id} and mm.membership_id = ${me} and m.deleted_at is null and ${unread})`,
      lastMessageAt: sql<Date | null>`(select max(m.created_at) from ${message} m where m.channel_id = ${channel.id} and m.deleted_at is null)`,
    })
    .from(channel)
    .leftJoin(project, eq(project.id, channel.projectId))
    .leftJoin(
      programme,
      eq(programme.id, sql`coalesce(${channel.programmeId}, ${project.programmeId})`),
    )
    .leftJoin(
      company,
      and(
        eq(company.id, sql`coalesce(${project.companyId}, ${programme.companyId})`),
        eq(channel.kind, "client"),
      ),
    )
    .leftJoin(channelMember, mine)
    .leftJoin(projectMember, onProject)
    .leftJoin(channelRead, read)
    .where(and(readableBy(caller), where))
    // General channels first, then each project's internal channel before its client channel.
    .orderBy(sql`(${channel.kind} <> 'general')`, asc(sql`lower(${name})`), asc(channel.kind));
  return rows.map(
    ({
      projectId,
      projectName,
      programmeId,
      programmeName,
      companyId,
      companyName,
      lastMessageAt,
      ...row
    }) => ({
      ...row,
      project: projectId && projectName ? { id: projectId, name: projectName } : null,
      programme: programmeId && programmeName ? { id: programmeId, name: programmeName } : null,
      company: companyId && companyName ? { id: companyId, name: companyName } : null,
      // A raw subquery comes back as text from the driver.
      lastMessageAt: lastMessageAt ? new Date(lastMessageAt) : null,
    }),
  );
}

/**
 * The channels the caller is in: general channels they joined or were put in, and their projects'.
 * A client is in every channel they reach.
 */
const inChannel = (caller: Caller) =>
  caller.membership.client
    ? clientReaches(caller)
    : sql`((${channel.kind} in ('general', 'direct') and exists (select 1 from ${channelMember} where ${channelMember.channelId} = ${channel.id} and ${channelMember.membershipId} = ${caller.membership.id}))
      or (${channel.kind} in ('project', 'client') and exists (select 1 from ${projectMember} where ${projectMember.projectId} = ${channel.projectId} and ${projectMember.membershipId} = ${caller.membership.id}))
      or (${channel.programmeId} is not null and ${can(caller, "project.view.all")}))`;

/** Messages matching `where`, with their authors and mentions, oldest first. */
async function loadMessages(
  tx: Transaction,
  where: SQL | undefined,
  caller: Caller,
  options: { limit?: number } = {},
): Promise<Array<Message>> {
  const me = caller.membership.id;
  const unread = unreadReply(sql`r.created_at`, sql`r.id`, sql`r.parent_id`, me);
  const joinedAt = sql`coalesce(
    (select cm.created_at from ${channelMember} cm where cm.channel_id = ${message.channelId} and cm.membership_id = ${me}),
    (select pm.created_at from ${channel} c join ${projectMember} pm on pm.project_id = c.project_id
      where c.id = ${message.channelId} and pm.membership_id = ${me}),
    '-infinity'::timestamptz
  )`;
  const query = tx
    .select({
      id: message.id,
      channelId: message.channelId,
      parentId: message.parentId,
      replyCount: sql<number>`(select count(*)::int from ${message} r where r.parent_id = ${message.id} and r.deleted_at is null)`,
      unreadReplyCount: sql<number>`(select count(*)::int from ${message} r
        where r.parent_id = ${message.id} and r.deleted_at is null and r.author_id <> ${me}
          and r.created_at > ${joinedAt} and ${unread})`,
      authorId: message.authorId,
      authorName: user.name,
      authorEmail: user.email,
      body: message.body,
      createdAt: message.createdAt,
      editedAt: message.editedAt,
      deletedAt: message.deletedAt,
      askId: clientAsk.messageId,
      askResolvedAt: clientAsk.resolvedAt,
      askTaskId: clientAsk.taskId,
    })
    .from(message)
    .innerJoin(membership, eq(membership.id, message.authorId))
    .innerJoin(user, eq(user.id, membership.userId))
    .leftJoin(clientAsk, eq(clientAsk.messageId, message.id))
    .where(where)
    .orderBy(desc(message.createdAt), desc(message.id));
  const rows = (options.limit ? await query.limit(options.limit) : await query).toReversed();
  if (rows.length === 0) {
    return [];
  }
  const mentioned = await tx
    .select({
      messageId: messageMention.messageId,
      id: messageMention.membershipId,
      name: user.name,
      email: user.email,
    })
    .from(messageMention)
    .innerJoin(membership, eq(membership.id, messageMention.membershipId))
    .innerJoin(user, eq(user.id, membership.userId))
    .where(
      inArray(
        messageMention.messageId,
        rows.map((row) => row.id),
      ),
    );
  const byMessage = new Map<string, Array<{ id: string; name: string }>>();
  for (const one of mentioned) {
    const list = byMessage.get(one.messageId) ?? [];
    list.push({ id: one.id, name: displayName(one.name, one.email) });
    byMessage.set(one.messageId, list);
  }
  const files = await tx
    .select({
      id: messageAttachment.id,
      messageId: messageAttachment.messageId,
      name: messageAttachment.fileName,
      type: messageAttachment.contentType,
      sizeBytes: messageAttachment.sizeBytes,
    })
    .from(messageAttachment)
    .where(
      inArray(
        messageAttachment.messageId,
        rows.map((row) => row.id),
      ),
    )
    .orderBy(asc(messageAttachment.createdAt));
  return rows.map(
    ({ authorId, authorName, authorEmail, askId, askResolvedAt, askTaskId, ...row }) => ({
      ...row,
      author: { id: authorId, name: displayName(authorName, authorEmail) },
      clientAsk:
        !askId || row.deletedAt
          ? null
          : askTaskId
            ? "converted"
            : askResolvedAt
              ? "dismissed"
              : "open",
      mentions: byMessage.get(row.id) ?? [],
      attachments: row.deletedAt
        ? []
        : files.flatMap(({ messageId, ...file }) => (messageId === row.id ? [file] : [])),
    }),
  );
}

async function oneMessage(tx: Transaction, caller: Caller, messageId: string) {
  const [one] = await loadMessages(tx, eq(message.id, messageId), caller);
  return one;
}

/** Messages that mention the caller in channels they read, after their read marker: Needs you. */
export async function mentionsFor(tx: Transaction, caller: Caller): Promise<Array<MentionItem>> {
  const me = caller.membership.id;
  const rows = await tx
    .select({
      messageId: message.id,
      parentId: message.parentId,
      channelId: channel.id,
      channelKind: channel.kind,
      channelName: shownName(caller.membership.id),
      authorId: message.authorId,
      authorName: user.name,
      authorEmail: user.email,
      body: message.body,
      createdAt: message.createdAt,
    })
    .from(messageMention)
    .innerJoin(message, eq(message.id, messageMention.messageId))
    .innerJoin(channel, eq(channel.id, message.channelId))
    .leftJoin(project, eq(project.id, channel.projectId))
    .innerJoin(membership, eq(membership.id, message.authorId))
    .innerJoin(user, eq(user.id, membership.userId))
    .leftJoin(
      channelRead,
      and(eq(channelRead.channelId, channel.id), eq(channelRead.membershipId, me)),
    )
    .where(
      and(
        eq(messageMention.membershipId, me),
        isNull(message.deletedAt),
        unreadMessage(sql`${message.createdAt}`, sql`${message.id}`, sql`${message.parentId}`, me),
        readableBy(caller),
      ),
    )
    .orderBy(desc(message.createdAt))
    .limit(100);
  return rows.map((row) => ({
    messageId: row.messageId,
    parentId: row.parentId,
    channel: { id: row.channelId, kind: row.channelKind, name: row.channelName },
    author: { id: row.authorId, name: displayName(row.authorName, row.authorEmail) },
    excerpt: row.body.length > 200 ? `${row.body.slice(0, 199)}…` : row.body,
    createdAt: row.createdAt,
  }));
}

export async function clientAsksFor(tx: Transaction, caller: Caller) {
  const rows = await tx
    .select({
      messageId: message.id,
      parentId: message.parentId,
      channelId: channel.id,
      channelName: shownName(caller.membership.id),
      projectId: channel.projectId,
      authorId: message.authorId,
      authorName: user.name,
      authorEmail: user.email,
      body: message.body,
      createdAt: clientAsk.createdAt,
      role: projectMember.role,
    })
    .from(clientAsk)
    .innerJoin(message, eq(message.id, clientAsk.messageId))
    .innerJoin(channel, eq(channel.id, message.channelId))
    .leftJoin(project, eq(project.id, channel.projectId))
    .innerJoin(membership, eq(membership.id, message.authorId))
    .innerJoin(user, eq(user.id, membership.userId))
    .leftJoin(
      projectMember,
      and(
        eq(projectMember.projectId, project.id),
        eq(projectMember.membershipId, caller.membership.id),
      ),
    )
    .where(
      and(
        eq(channel.kind, "client"),
        isNull(message.deletedAt),
        isNull(clientAsk.resolvedAt),
        readableBy(caller),
      ),
    )
    .orderBy(desc(clientAsk.createdAt), desc(message.id));
  return rows.map((row): z.infer<typeof ClientAskItem> => ({
    messageId: row.messageId,
    parentId: row.parentId,
    channel: { id: row.channelId, kind: "client", name: row.channelName },
    author: { id: row.authorId, name: displayName(row.authorName, row.authorEmail) },
    excerpt: row.body.length > 200 ? `${row.body.slice(0, 199)}…` : row.body,
    createdAt: row.createdAt,
    canConvert:
      can(caller, "task.manage.own") &&
      (row.projectId === null ||
        ((can(caller, "project.view.all") || can(caller, "project.view.project")) &&
          mayWorkProject(caller, row.role))),
  }));
}

// ---------------------------------------------------------------------------------------------
// Writing

/** Keeps the mentions that name someone who reads the channel, other than the author. */
async function checkMentions(
  tx: Transaction,
  row: typeof channel.$inferSelect,
  author: Caller["membership"],
  ids: ReadonlyArray<string> | undefined,
) {
  if (!ids || ids.length === 0) {
    return [];
  }
  const readers = new Set(
    (await channelReaders(tx, row, { clientDirectory: author.client })).map((one) => one.id),
  );
  return [...new Set(ids)].filter((id) => id !== author.id && readers.has(id));
}

async function setMentions(
  tx: Transaction,
  workspaceId: string,
  messageId: string,
  ids: ReadonlyArray<string>,
) {
  await tx.delete(messageMention).where(eq(messageMention.messageId, messageId));
  if (ids.length > 0) {
    await tx
      .insert(messageMention)
      .values(ids.map((membershipId) => ({ workspaceId, messageId, membershipId })));
  }
}

const conversationMessages = (channelId: string, parentId: string | undefined) =>
  and(
    eq(message.channelId, channelId),
    parentId ? eq(message.parentId, parentId) : isNull(message.parentId),
  );

const advanceReadCursor = (readAt: SQL, readId: SQL) =>
  afterRead(sql`excluded.last_read_at`, sql`excluded.last_read_message_id`, readAt, readId);

/** Read through the exact message and keep the timestamp at Postgres precision. */
async function markConversationRead(
  tx: Transaction,
  caller: Caller,
  channelId: string,
  parentId: string | undefined,
  messageId: string,
) {
  const values = {
    workspaceId: caller.workspaceId,
    membershipId: caller.membership.id,
    lastReadAt: sql`(select ${message.createdAt} from ${message} where ${message.id} = ${messageId})`,
    lastReadMessageId: messageId,
  };
  const set = {
    lastReadAt: sql`excluded.last_read_at`,
    lastReadMessageId: sql`excluded.last_read_message_id`,
  };
  if (parentId) {
    await tx
      .insert(threadRead)
      .values({ ...values, parentId })
      .onConflictDoUpdate({
        target: [threadRead.parentId, threadRead.membershipId],
        set,
        setWhere: advanceReadCursor(
          sql`${threadRead.lastReadAt}`,
          sql`${threadRead.lastReadMessageId}`,
        ),
      });
    return;
  }
  await tx
    .insert(channelRead)
    .values({ ...values, channelId })
    .onConflictDoUpdate({
      target: [channelRead.channelId, channelRead.membershipId],
      set,
      setWhere: advanceReadCursor(
        sql`${channelRead.lastReadAt}`,
        sql`${channelRead.lastReadMessageId}`,
      ),
    });
}

/** A thread belongs to a top-level message. Its tombstone stays readable after deletion. */
async function threadParent(
  tx: Transaction,
  channelId: string,
  parentId: string,
  options: { replying?: boolean } = {},
) {
  const query = tx
    .select({ id: message.id, deletedAt: message.deletedAt })
    .from(message)
    .where(
      and(eq(message.channelId, channelId), eq(message.id, parentId), isNull(message.parentId)),
    );
  // A concurrent deletion must wait until this reply is inserted, or win and close the thread.
  const [parent] = options.replying ? await query.for("share") : await query;
  if (!parent) {
    throw new ORPCError("NOT_FOUND", { message: "No such thread in this channel." });
  }
  if (options.replying && parent.deletedAt) {
    throw new ORPCError("CONFLICT", { message: "This thread's parent message was deleted." });
  }
  return parent;
}

/** A message the caller wrote and may still change. */
async function ownMessage(tx: Transaction, caller: Caller, messageId: string) {
  const [row] = await tx
    .select()
    .from(message)
    .where(eq(message.id, messageId))
    .for("no key update");
  if (!row) {
    throw new ORPCError("NOT_FOUND", { message: "No such message in this workspace." });
  }
  const access = await channelAccess(tx, caller, row.channelId).catch(() => {
    throw new ORPCError("NOT_FOUND", { message: "No such message in this workspace." });
  });
  if (row.authorId !== caller.membership.id) {
    throw new ORPCError("FORBIDDEN", { message: "You can change only your own messages." });
  }
  if (row.deletedAt) {
    throw new ORPCError("CONFLICT", { message: "This message was deleted." });
  }
  return { row, access };
}

async function send(context: ApiContext, event: ChannelEvent) {
  await announce(context, event);
}

/** Serializes flag and resolution with one another and with message deletion. */
async function lockAskMessage(tx: Transaction, caller: Caller, messageId: string) {
  const [found] = await tx
    .select({ row: channel, parentId: message.parentId })
    .from(message)
    .innerJoin(channel, eq(channel.id, message.channelId))
    .where(and(eq(message.id, messageId), isNull(message.deletedAt), readableBy(caller)))
    .for("update", { of: message });
  if (!found) {
    throw new ORPCError("NOT_FOUND", { message: "No such message in this workspace." });
  }
  if (found.row.kind !== "client") {
    throw new ORPCError("BAD_REQUEST", { message: "Flag asks in the client channel." });
  }
  return found;
}

const ClientAskInput = z.object({ messageId: z.uuid() });

async function resolveAsk(tx: Transaction, messageId: string, taskId?: string) {
  const [resolved] = await tx
    .update(clientAsk)
    .set({ taskId, resolvedAt: new Date() })
    .where(eq(clientAsk.messageId, messageId))
    .returning({ messageId: clientAsk.messageId });
  // Access can change during the transaction. A conversion must roll back if its link was lost.
  if (!resolved) {
    throw new ORPCError("NOT_FOUND", { message: "No such client ask." });
  }
}

export const clientAskProcedures = {
  dismissClientAsk: teamProcedure
    .route({
      method: "POST",
      path: "/inbox/client-asks/{messageId}/dismiss",
      summary: "Dismiss a client ask",
    })
    .input(ClientAskInput)
    .output(ClientAskInput)
    .handler(async ({ input, context }) => {
      const event = await context.inWorkspace(async (tx) => {
        const { row, parentId } = await lockAskMessage(tx, context, input.messageId);
        const [ask] = await tx
          .select()
          .from(clientAsk)
          .where(eq(clientAsk.messageId, input.messageId));
        if (!ask) {
          throw new ORPCError("NOT_FOUND", { message: "No such client ask." });
        }
        if (ask.resolvedAt) {
          return null;
        }
        await resolveAsk(tx, input.messageId);
        return announceToReaders(context, tx, row, {
          type: "message.askChanged",
          messageId: input.messageId,
          parentId: parentId ?? undefined,
        });
      });
      if (event) {
        await send(context, event);
      }
      return input;
    }),

  convertClientAsk: teamProcedure
    .route({
      method: "POST",
      path: "/inbox/client-asks/{messageId}/task",
      summary: "Convert a client ask to a task",
    })
    .input(
      ClientAskInput.extend({
        title: z.string().trim().min(1).max(500).default("Follow up on client ask"),
      }),
    )
    .output(z.object({ id: z.uuid() }))
    .handler(async ({ input, context }) => {
      requirePermission(context, "task.manage.own");
      const { id, event } = await context.inWorkspace(async (tx) => {
        const { row, parentId } = await lockAskMessage(tx, context, input.messageId);
        const access = row.projectId ? await projectAccess(tx, context, row.projectId) : null;
        if (access && !access.canWork) {
          throw new ORPCError("FORBIDDEN", {
            message: "You need permission to add tasks to this project.",
          });
        }
        const [ask] = await tx
          .select()
          .from(clientAsk)
          .where(eq(clientAsk.messageId, input.messageId));
        if (!ask) {
          throw new ORPCError("NOT_FOUND", { message: "No such client ask." });
        }
        if (ask.taskId) {
          const [existing] = await tx
            .select({ id: task.id })
            .from(task)
            .where(eq(task.id, ask.taskId));
          if (!existing) {
            throw new ORPCError("CONFLICT", { message: "This ask already has a task." });
          }
          return { id: existing.id, event: null };
        }
        if (ask.resolvedAt) {
          throw new ORPCError("CONFLICT", { message: "This ask was dismissed." });
        }
        const id = await insertTask(tx, context, { projectId: row.projectId, title: input.title }, [
          context.membership.id,
        ]);
        await resolveAsk(tx, input.messageId, id);
        return {
          id,
          event: await announceToReaders(context, tx, row, {
            type: "message.askChanged",
            messageId: input.messageId,
            parentId: parentId ?? undefined,
          }),
        };
      });
      if (event) {
        await send(context, event);
        await announceTask(context, id);
      }
      return { id };
    }),
};

// ---------------------------------------------------------------------------------------------
// Procedures

const ChannelInput = z.object({ id: z.uuid() });

export const channelProcedures = {
  /**
   * The channels the caller is in (`channels`), with unread and mention counts, and the public
   * channels they could join (`others`).
   */
  list: workspaceProcedure
    .route({ method: "GET", path: "/channels", summary: "Your channels" })
    .output(z.object({ channels: z.array(Channel), others: z.array(Channel) }))
    .handler(({ context }) =>
      context.inWorkspace(async (tx) => ({
        channels: await loadChannels(tx, context, inChannel(context)),
        others: await loadChannels(
          tx,
          context,
          sql`(${channel.kind} = 'general' and not ${inChannel(context)})`,
        ),
      })),
    ),

  /** One channel: whether the caller is in it and may post, and who reads it. */
  get: workspaceProcedure
    .route({ method: "GET", path: "/channels/{id}", summary: "A channel" })
    .input(ChannelInput)
    .output(ChannelPage)
    .handler(({ input, context }) =>
      context.inWorkspace(async (tx) => {
        const access = await channelAccess(tx, context, input.id);
        const [summary] = await loadChannels(tx, context, eq(channel.id, input.id));
        return {
          ...summary,
          joined: access.joined,
          canPost: access.canPost,
          canAttach:
            access.canPost &&
            can(context, uploadPermission(context)) &&
            !(await filesStayInAssets(tx, access.row.projectId)),
          canJoin: access.row.kind === "general" && !access.joined && !access.row.isPrivate,
          canLeave:
            (access.row.kind === "general" || access.row.kind === "direct") && access.joined,
          canManageMembers: access.row.kind === "general" && access.joined,
          people: await channelReaders(tx, access.row, {
            clientDirectory: context.membership.client,
          }),
        };
      }),
    ),

  /** Starts a general channel, public or private, with the caller and `memberIds` in it. */
  create: teamProcedure
    .route({ method: "POST", path: "/channels", summary: "Start a channel" })
    .input(
      z.object({
        name: ChannelName,
        isPrivate: z.boolean().default(false),
        memberIds: z.array(z.uuid()).max(100).optional(),
      }),
    )
    .output(z.object({ id: z.uuid() }))
    .handler(async ({ input, context }) => {
      requirePermission(context, "channel.create");
      const { created, event } = await context.inWorkspace(async (tx) => {
        const ids = [...new Set([context.membership.id, ...(input.memberIds ?? [])])];
        const found = await tx
          .select({ id: membership.id, client: membership.client })
          .from(membership)
          .where(and(activeMember, inArray(membership.id, ids)));
        if (found.length !== ids.length || found.some((one) => one.client)) {
          throw new ORPCError("BAD_REQUEST", {
            message: "Only members of this workspace who are not clients go in a channel.",
          });
        }
        // No RETURNING: a staff member reads a private channel only once they are in it
        // (row-level security), so the row is read back after its members go in.
        const id = crypto.randomUUID();
        await tx.insert(channel).values({
          id,
          workspaceId: context.workspaceId,
          kind: "general",
          name: input.name,
          isPrivate: input.isPrivate,
        });
        await tx.insert(channelMember).values(
          ids.map((membershipId) => ({
            workspaceId: context.workspaceId,
            channelId: id,
            membershipId,
          })),
        );
        const [row] = await tx.select().from(channel).where(eq(channel.id, id));
        return {
          created: { id: row.id },
          event: await announceToReaders(context, tx, row, { type: "channel.changed" }),
        };
      });
      await send(context, event);
      return created;
    }),

  /** Starts or reopens a Direct for the caller and a chosen set of team members. */
  openDirect: teamProcedure
    .route({ method: "POST", path: "/directs", summary: "Open a Direct" })
    .input(z.object({ memberIds: z.array(z.uuid()).min(1).max(100) }))
    .output(ChannelInput)
    .handler(async ({ input, context }) => {
      const { id, event } = await context.inWorkspace(async (tx) => {
        const ids = sql.join(
          input.memberIds.map((id) => sql`${id}::uuid`),
          sql`, `,
        );
        const [opened] = await tx.execute<{ id: string; created: boolean }>(
          sql`select * from open_direct(array[${ids}])`,
        );
        if (!opened) {
          throw new ORPCError("BAD_REQUEST", {
            message: "Choose at least one other active team member in this workspace.",
          });
        }
        if (!opened.created) {
          return { id: opened.id, event: null };
        }
        const { row } = await channelAccess(tx, context, opened.id);
        return {
          id: opened.id,
          event: await announceToReaders(context, tx, row, { type: "channel.changed" }),
        };
      });
      if (event) {
        await send(context, event);
      }
      return { id };
    }),

  /** Starts the programme's direct client channel. Project channels still belong to each project. */
  createProgramme: teamProcedure
    .route({
      method: "POST",
      path: "/programmes/{programmeId}/channel",
      summary: "Start a client programme channel",
    })
    .input(z.object({ programmeId: z.uuid(), name: ChannelName.optional() }))
    .output(ChannelInput)
    .handler(async ({ input, context }) => {
      requirePermission(context, "channel.create");
      requirePermission(context, "project.view.all");
      const { id, event } = await context.inWorkspace(async (tx) => {
        const [ofProgramme] = await tx
          .select({ name: programme.name })
          .from(programme)
          .where(eq(programme.id, input.programmeId));
        if (!ofProgramme) {
          throw new ORPCError("NOT_FOUND", { message: "No such programme in this workspace." });
        }
        const [created] = await tx
          .insert(channel)
          .values({
            workspaceId: context.workspaceId,
            programmeId: input.programmeId,
            kind: "client",
            name: input.name ?? ofProgramme.name,
          })
          .onConflictDoNothing({ target: [channel.programmeId, channel.kind] })
          .returning();
        if (created) {
          return {
            id: created.id,
            event: await announceToReaders(context, tx, created, { type: "channel.changed" }),
          };
        }
        const [existing] = await tx
          .select({ id: channel.id })
          .from(channel)
          .where(and(eq(channel.programmeId, input.programmeId), eq(channel.kind, "client")));
        return { id: existing.id, event: null };
      });
      if (event) {
        await send(context, event);
      }
      return { id };
    }),

  /** Joins a public general channel. */
  join: teamProcedure
    .route({ method: "POST", path: "/channels/{id}/join", summary: "Join a channel" })
    .input(ChannelInput)
    .output(ChannelInput)
    .handler(async ({ input, context }) => {
      const event = await context.inWorkspace(async (tx) => {
        const { row } = await channelAccess(tx, context, input.id);
        if (row.kind !== "general") {
          throw new ORPCError("BAD_REQUEST", {
            message: "Only general channels can be joined.",
          });
        }
        await tx
          .insert(channelMember)
          .values({
            workspaceId: context.workspaceId,
            channelId: row.id,
            membershipId: context.membership.id,
          })
          .onConflictDoNothing();
        return announceToReaders(context, tx, row, { type: "channel.changed" });
      });
      await send(context, event);
      return input;
    }),

  /** Leaves a general channel or a Direct. */
  leave: teamProcedure
    .route({ method: "POST", path: "/channels/{id}/leave", summary: "Leave a channel" })
    .input(ChannelInput)
    .output(ChannelInput)
    .handler(async ({ input, context }) => {
      const event = await context.inWorkspace(async (tx) => {
        const { row } = await channelAccess(tx, context, input.id);
        if (row.kind !== "general" && row.kind !== "direct") {
          throw new ORPCError("BAD_REQUEST", {
            message: "Only general channels and Directs can be left.",
          });
        }
        // Worked out before leaving, so the leaver's other devices hear about it too.
        const announced = await announceToReaders(context, tx, row, { type: "channel.changed" });
        await tx
          .delete(channelMember)
          .where(
            and(
              eq(channelMember.channelId, row.id),
              eq(channelMember.membershipId, context.membership.id),
            ),
          );
        return announced;
      });
      await send(context, event);
      return input;
    }),

  /** Puts someone in a general channel. Anyone in it may. */
  addMember: teamProcedure
    .route({ method: "POST", path: "/channels/{id}/members", summary: "Put someone in a channel" })
    .input(z.object({ id: z.uuid(), membershipId: z.uuid() }))
    .output(z.object({ id: z.uuid(), membershipId: z.uuid() }))
    .handler(async ({ input, context }) => {
      const event = await context.inWorkspace(async (tx) => {
        const { row, joined } = await channelAccess(tx, context, input.id);
        if (row.kind !== "general") {
          throw new ORPCError("BAD_REQUEST", {
            message: "Members can only be added to general channels.",
          });
        }
        if (!joined) {
          throw new ORPCError("FORBIDDEN", { message: "Join the channel first." });
        }
        const [who] = await tx
          .select({ client: membership.client })
          .from(membership)
          .where(and(activeMember, eq(membership.id, input.membershipId)));
        if (!who || who.client) {
          throw new ORPCError("BAD_REQUEST", {
            message: "Only members of this workspace who are not clients go in a channel.",
          });
        }
        await tx
          .insert(channelMember)
          .values({
            workspaceId: context.workspaceId,
            channelId: row.id,
            membershipId: input.membershipId,
          })
          .onConflictDoNothing();
        return announceToReaders(context, tx, row, { type: "channel.changed" });
      });
      await send(context, event);
      return input;
    }),

  /** Clears unread messages and mentions in the chosen timeline or thread. */
  markRead: workspaceProcedure
    .route({
      method: "POST",
      path: "/channels/{id}/read",
      summary: "Mark a channel or thread read",
    })
    .input(ChannelInput.extend({ parentId: z.uuid().optional(), messageId: z.uuid() }))
    .output(ChannelInput)
    .handler(async ({ input, context }) => {
      const direct = await context.inWorkspace(async (tx) => {
        const { row } = await channelAccess(tx, context, input.id);
        const [cursor] = await tx
          .select({ id: message.id })
          .from(message)
          .where(
            and(eq(message.id, input.messageId), conversationMessages(input.id, input.parentId)),
          );
        if (!cursor) {
          throw new ORPCError("NOT_FOUND", { message: "No such message in this conversation." });
        }
        await markConversationRead(tx, context, input.id, input.parentId, cursor.id);
        return row.kind === "direct" ? true : undefined;
      });
      // Only the reader's own sockets: their other tabs and devices clear the count too.
      await send(context, {
        type: "channel.read",
        workspaceId: context.workspaceId,
        channelId: input.id,
        parentId: input.parentId,
        to: [context.membership.id],
        direct,
      });
      return input;
    }),
};

export const messageProcedures = {
  /** An exact message link also works for messages older than the loaded channel page. */
  get: workspaceProcedure
    .route({
      method: "GET",
      path: "/channels/{channelId}/messages/{id}",
      summary: "A message in a channel",
    })
    .input(z.object({ channelId: z.uuid(), id: z.uuid() }))
    .output(Message)
    .handler(({ input, context }) =>
      context.inWorkspace(async (tx) => {
        await channelAccess(tx, context, input.channelId);
        const [found] = await loadMessages(
          tx,
          and(
            eq(message.channelId, input.channelId),
            eq(message.id, input.id),
            isNull(message.deletedAt),
          ),
          context,
        );
        if (!found) {
          throw new ORPCError("NOT_FOUND", { message: "No such message in this channel." });
        }
        return found;
      }),
    ),

  flagAsk: teamProcedure
    .route({
      method: "POST",
      path: "/messages/{id}/client-ask",
      summary: "Flag a message as a client ask",
    })
    .input(z.object({ id: z.uuid() }))
    .output(ClientAskInput)
    .handler(async ({ input, context }) => {
      const event = await context.inWorkspace(async (tx) => {
        const { row, parentId } = await lockAskMessage(tx, context, input.id);
        const [added] = await tx
          .insert(clientAsk)
          .values({ workspaceId: context.workspaceId, messageId: input.id })
          .onConflictDoNothing()
          .returning({ id: clientAsk.messageId });
        return added
          ? announceToReaders(context, tx, row, {
              type: "message.askChanged",
              messageId: input.id,
              parentId: parentId ?? undefined,
            })
          : null;
      });
      if (event) {
        await send(context, event);
      }
      return { messageId: input.id };
    }),

  /**
   * A page of a channel's messages, oldest first. Without `before`, the newest page; pass
   * `nextCursor` as `before` for the page older than it. `nextCursor` is null at the start.
   */
  list: workspaceProcedure
    .route({ method: "GET", path: "/channels/{channelId}/messages", summary: "Messages" })
    .input(
      z.object({
        channelId: z.uuid(),
        parentId: z.uuid().optional(),
        before: z.uuid().optional(),
        limit: z.coerce.number().int().min(1).max(100).default(50),
      }),
    )
    .output(
      z.object({
        messages: z.array(Message),
        nextCursor: z.uuid().nullable(),
        parent: Message.nullable(),
      }),
    )
    .handler(({ input, context }) =>
      context.inWorkspace(async (tx) => {
        await channelAccess(tx, context, input.channelId);
        const parent = input.parentId
          ? await oneMessage(
              tx,
              context,
              (await threadParent(tx, input.channelId, input.parentId)).id,
            )
          : null;
        const inConversation = conversationMessages(input.channelId, input.parentId);
        let older: SQL | undefined;
        if (input.before) {
          const [cursor] = await tx
            .select({ id: message.id })
            .from(message)
            .where(and(eq(message.id, input.before), inConversation));
          if (!cursor) {
            throw new ORPCError("BAD_REQUEST", {
              message: "That cursor is not in this conversation.",
            });
          }
          // Compared in SQL: a JavaScript Date would drop Postgres's microseconds.
          older = sql`(${message.createdAt}, ${message.id}) < (select c.created_at, c.id from ${message} c where c.id = ${cursor.id})`;
        }
        const page = await loadMessages(tx, and(inConversation, older), context, {
          limit: input.limit + 1,
        });
        const more = page.length > input.limit;
        const messages = more ? page.slice(1) : page;
        return { messages, nextCursor: more ? (messages[0]?.id ?? null) : null, parent };
      }),
    ),

  /** Posts a message. `mentionIds` names people who read the channel; each gets it in Needs you. */
  send: workspaceProcedure
    .route({ method: "POST", path: "/channels/{channelId}/messages", summary: "Send a message" })
    .input(
      z.object({
        channelId: z.uuid(),
        parentId: z.uuid().optional(),
        body: Body,
        mentionIds: MentionIds.optional(),
      }),
    )
    .output(Message)
    .handler(async ({ input, context }) => {
      const { sent, event } = await context.inWorkspace(async (tx) => {
        const access = await channelAccess(tx, context, input.channelId);
        if (!access.canPost) {
          throw new ORPCError("FORBIDDEN", { message: "Join the channel to post in it." });
        }
        if (input.parentId) {
          await threadParent(tx, input.channelId, input.parentId, { replying: true });
        }
        const [row] = await tx
          .insert(message)
          .values({
            workspaceId: context.workspaceId,
            channelId: input.channelId,
            parentId: input.parentId,
            authorId: context.membership.id,
            body: input.body,
          })
          .returning({ id: message.id });
        const mentions = await checkMentions(tx, access.row, context.membership, input.mentionIds);
        await setMentions(tx, context.workspaceId, row.id, mentions);
        await markConversationRead(tx, context, input.channelId, input.parentId, row.id);
        return {
          sent: await oneMessage(tx, context, row.id),
          event: await announceToReaders(context, tx, access.row, {
            type: "message.created",
            messageId: row.id,
            parentId: input.parentId,
          }),
        };
      });
      await send(context, event);
      return sent;
    }),

  /**
   * Sends a message with a file (up to 25 MB): team members with file.upload, clients with
   * portal.files.upload. An NDA project's channels take no files: its files stay in its assets.
   */
  sendFile: workspaceProcedure
    .route({
      method: "POST",
      path: "/channels/{channelId}/files",
      summary: "Send a file in a message",
    })
    .input(
      z.object({
        channelId: z.uuid(),
        parentId: z.uuid().optional(),
        file: z.file().max(MAX_ATTACHMENT_BYTES, "Files in chat are up to 25 MB."),
        /** Native pickers can give the cached file a different name from the chosen file. */
        filename: z.string().trim().min(1).max(255).optional(),
        body: z.string().trim().max(10_000).optional(),
        mentionIds: MentionIds.optional(),
      }),
    )
    .output(Message)
    .handler(async ({ input, context }) => {
      requirePermission(context, uploadPermission(context));
      const bytes = new Uint8Array(await input.file.arrayBuffer());
      const { sent, event } = await context.inWorkspace(async (tx) => {
        const access = await channelAccess(tx, context, input.channelId);
        if (!access.canPost) {
          throw new ORPCError("FORBIDDEN", { message: "Join the channel to post in it." });
        }
        if (await filesStayInAssets(tx, access.row.projectId)) {
          throw new ORPCError("FORBIDDEN", {
            message: "This project is under an NDA: add files to its assets, not to chat.",
          });
        }
        if (input.parentId) {
          await threadParent(tx, input.channelId, input.parentId, { replying: true });
        }
        const mentions = await checkMentions(tx, access.row, context.membership, input.mentionIds);
        const key = newKey(context.workspaceId, "chat");
        await fileStore(context).put(key, bytes, input.file.type || "application/octet-stream");
        const [row] = await tx
          .insert(message)
          .values({
            workspaceId: context.workspaceId,
            channelId: input.channelId,
            parentId: input.parentId,
            authorId: context.membership.id,
            body: input.body ?? "",
          })
          .returning({ id: message.id });
        await tx.insert(messageAttachment).values({
          workspaceId: context.workspaceId,
          messageId: row.id,
          fileKey: key,
          fileName: chatFilename(input.filename ?? input.file.name),
          contentType: input.file.type || "application/octet-stream",
          sizeBytes: bytes.length,
          sha256: createHash("sha256").update(bytes).digest("hex"),
        });
        await setMentions(tx, context.workspaceId, row.id, mentions);
        await markConversationRead(tx, context, input.channelId, input.parentId, row.id);
        return {
          sent: await oneMessage(tx, context, row.id),
          event: await announceToReaders(context, tx, access.row, {
            type: "message.created",
            messageId: row.id,
            parentId: input.parentId,
          }),
        };
      });
      await send(context, event);
      return sent;
    }),

  /** A file in a message the caller can read. */
  attachment: workspaceProcedure
    .route({ method: "GET", path: "/attachments/{id}", summary: "A file from a message" })
    .input(z.object({ id: z.uuid() }))
    .output(z.file())
    .handler(async ({ input, context }) => {
      const row = await context.inWorkspace(async (tx) => {
        const [found] = await tx
          .select({
            file: messageAttachment,
            channelId: message.channelId,
            deletedAt: message.deletedAt,
          })
          .from(messageAttachment)
          .innerJoin(message, eq(message.id, messageAttachment.messageId))
          .where(eq(messageAttachment.id, input.id));
        if (!found || found.deletedAt) {
          return null;
        }
        // Row-level security shows it to whoever sees the channel; reading needs more.
        const access = await channelAccess(tx, context, found.channelId).catch(() => null);
        return access ? found.file : null;
      });
      const bytes = row ? await fileStore(context).get(row.fileKey) : null;
      if (!row || !bytes) {
        throw new ORPCError("NOT_FOUND", { message: "No such file." });
      }
      return new File([new Uint8Array(bytes)], row.fileName, { type: row.contentType });
    }),

  /** Changes the text of one of the caller's own messages, and who it mentions. */
  edit: workspaceProcedure
    .route({ method: "POST", path: "/messages/{id}", summary: "Edit a message" })
    .input(z.object({ id: z.uuid(), body: Body, mentionIds: MentionIds.optional() }))
    .output(Message)
    .handler(async ({ input, context }) => {
      const { edited, event } = await context.inWorkspace(async (tx) => {
        const { row, access } = await ownMessage(tx, context, input.id);
        await tx
          .update(message)
          .set({ body: input.body, editedAt: new Date() })
          .where(eq(message.id, row.id));
        const mentions = await checkMentions(tx, access.row, context.membership, input.mentionIds);
        await setMentions(tx, context.workspaceId, row.id, mentions);
        return {
          edited: await oneMessage(tx, context, row.id),
          event: await announceToReaders(context, tx, access.row, {
            type: "message.updated",
            messageId: row.id,
            parentId: row.parentId ?? undefined,
          }),
        };
      });
      await send(context, event);
      return edited;
    }),

  /** Deletes one of the caller's own messages: its text goes, its place in the channel stays. */
  delete: workspaceProcedure
    .route({ method: "DELETE", path: "/messages/{id}", summary: "Delete a message" })
    .input(z.object({ id: z.uuid() }))
    .output(Message)
    .handler(async ({ input, context }) => {
      const { deleted, event } = await context.inWorkspace(async (tx) => {
        const { row, access } = await ownMessage(tx, context, input.id);
        await tx
          .update(message)
          .set({ body: "", deletedAt: new Date() })
          .where(eq(message.id, row.id));
        await setMentions(tx, context.workspaceId, row.id, []);
        return {
          deleted: await oneMessage(tx, context, row.id),
          event: await announceToReaders(context, tx, access.row, {
            type: "message.deleted",
            messageId: row.id,
            parentId: row.parentId ?? undefined,
          }),
        };
      });
      await send(context, event);
      return deleted;
    }),
};

// ---------------------------------------------------------------------------------------------
// Typing, from the socket

/**
 * The typing event for a member typing in a channel, addressed to its readers, or null when the
 * member may not post there. The socket calls this for every `typing` a client sends.
 */
export async function typingEvent(
  database: ApiContext["database"],
  workspaceId: string,
  membershipId: string,
  channelId: string,
): Promise<ChannelEvent | null> {
  return database.withWorkspace(
    workspaceId,
    async (tx) => {
      const [me] = await tx
        .select({
          id: membership.id,
          owner: membership.owner,
          client: membership.client,
          companyId: membership.companyId,
        })
        .from(membership)
        .where(and(activeMember, eq(membership.id, membershipId)));
      if (!me) {
        return null;
      }
      const caller: Caller = {
        workspaceId,
        membership: me,
        access: await accessFor({ database }, workspaceId, me),
      };
      const access = await channelAccess(tx, caller, channelId).catch(() => null);
      if (!access?.canPost) {
        return null;
      }
      const to = (await channelReaders(tx, access.row))
        .map((one) => one.id)
        .filter((id) => id !== membershipId);
      return {
        type: "typing",
        workspaceId,
        channelId,
        membershipId,
        to,
        direct: access.row.kind === "direct" ? true : undefined,
      };
    },
    { membershipId },
  );
}
