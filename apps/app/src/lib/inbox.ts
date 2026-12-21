// The Inbox as one list (docs/ux/README.md section 9, "Inbox"): everything `inbox.list` returns,
// turned into entries with the verb you owe and why, in two sections, Needs you and Waiting on
// others. The sidebar's count and This week's "Needs you" read the same entries.
//
// Tasks, mentions and briefs are cleared on the server (done, read, brief done). Other kinds have
// no server state to clear yet (an overdue invoice stays overdue), so marking one done, snoozing
// it or marking it unread is kept on this device, keyed by the item and what makes it new, so an
// item that changes (a bigger balance, a new due day) comes back.
import { z } from "zod";

import { deviceValue } from "./device.ts";
import { age, dealKey, dueDay, invoiceKey, money, taskKey } from "./format.ts";
import type { client } from "./orpc.ts";

export type InboxData = Awaited<ReturnType<typeof client.inbox.list>>;
type TaskItem = InboxData["items"][number];

/** The capsules across the top filter by these. */
export const INBOX_KINDS = [
  "approve",
  "sign",
  "review",
  "clientAsk",
  "clientRequest",
  "mention",
  "task",
  "money",
  "sales",
] as const;
export type InboxKind = (typeof INBOX_KINDS)[number];

export const KIND_WORDS: Record<InboxKind, string> = {
  approve: "Approve",
  sign: "Sign",
  review: "Review",
  clientAsk: "Client asks",
  clientRequest: "Client requests",
  mention: "Mentions",
  task: "Tasks",
  money: "Money",
  sales: "Sales",
};

export type InboxEntry = { key: string; kind: InboxKind; at: Date } & (
  | { source: "task"; task: TaskItem; review: boolean; waiting: boolean }
  | { source: "approval"; approval: InboxData["approvals"][number] }
  | { source: "signature"; document: InboxData["signatures"][number] }
  | { source: "mention"; mention: InboxData["mentions"][number] }
  | { source: "clientAsk"; ask: InboxData["clientAsks"][number] }
  | { source: "clientRequest"; request: InboxData["clientRequests"][number] }
  | { source: "invoice"; invoice: InboxData["invoices"][number] }
  | { source: "deal"; deal: InboxData["deals"][number] }
  | { source: "brief"; brief: InboxData["briefs"][number] }
);

const stamp = z.record(z.string(), z.string());
/** Items marked done on this device: key → when. */
export const inboxCleared = deviceValue("inbox.cleared", stamp, {});
/** Items snoozed on this device: key → until (ISO). */
export const inboxSnoozed = deviceValue("inbox.snoozed", stamp, {});
/** Items opened on this device: key → when. Unread is "not yet opened". */
export const inboxRead = deviceValue("inbox.read", stamp, {});

/** Keeps a device record from growing: entries older than 60 days go. */
export function keepRecent(record: Record<string, string>): Record<string, string> {
  const cutoff = Date.now() - 60 * 86_400_000;
  return Object.fromEntries(
    Object.entries(record).filter(
      ([, when]) => Date.parse(when) > cutoff || Number.isNaN(Date.parse(when)),
    ),
  );
}

const dayDate = (day: string | null | undefined, fallback: Date) =>
  day ? new Date(`${day}T09:00:00`) : fallback;

/** The Inbox's two sections. */
export interface InboxSections {
  needs: Array<InboxEntry>;
  waiting: Array<InboxEntry>;
}

/** What a row says. */
export interface EntryWords {
  itemKey?: string;
  title: string;
  verb: string;
  reason: string;
  age: string;
}

/** Every entry, newest concern first within each section. */
export function inboxEntries(data: InboxData | undefined): InboxSections {
  if (!data) {
    return { needs: [], waiting: [] };
  }
  const needs: Array<InboxEntry> = [
    ...data.approvals.map((approval): InboxEntry => ({
      key: `approval:${approval.id}`,
      kind: "approve",
      at: approval.createdAt,
      source: "approval",
      approval,
    })),
    ...data.signatures.map((document): InboxEntry => ({
      key: `signature:${document.id}:${document.signers.signed}`,
      kind: "sign",
      at: document.sentAt ?? document.updatedAt,
      source: "signature",
      document,
    })),
    ...data.reviews.map((task): InboxEntry => ({
      key: `review:${task.id}`,
      kind: "review",
      at: task.createdAt,
      source: "task",
      task,
      review: true,
      waiting: false,
    })),
    ...data.mentions.map((mention): InboxEntry => ({
      key: `mention:${mention.messageId}`,
      kind: "mention",
      at: mention.createdAt,
      source: "mention",
      mention,
    })),
    ...data.clientAsks.map((ask): InboxEntry => ({
      key: `clientAsk:${ask.messageId}`,
      kind: "clientAsk",
      at: ask.createdAt,
      source: "clientAsk",
      ask,
    })),
    ...data.items.map((task): InboxEntry => ({
      key: `task:${task.id}`,
      kind: "task",
      at: task.createdAt,
      source: "task",
      task,
      review: false,
      waiting: false,
    })),
    ...data.briefs.map((brief): InboxEntry => ({
      key: `brief:${brief.id}`,
      kind: "sales",
      at: brief.createdAt,
      source: "brief",
      brief,
    })),
    ...data.deals.map((deal): InboxEntry => ({
      key: `deal:${deal.id}:${deal.expectedCloseOn ?? ""}`,
      kind: "sales",
      at: dayDate(deal.expectedCloseOn, deal.updatedAt),
      source: "deal",
      deal,
    })),
    ...data.invoices.map((invoice): InboxEntry => ({
      key: `invoice:${invoice.id}:${invoice.dueMinor}`,
      kind: "money",
      at: dayDate(invoice.dueOn, invoice.createdAt),
      source: "invoice",
      invoice,
    })),
  ].filter((entry) => entry.source !== "task" || isOpen(entry.task));
  const waiting = data.waitingOnOthers
    .filter((task) => isOpen(task))
    .map((task): InboxEntry => ({
      key: `waiting:${task.id}`,
      kind: "task",
      at: task.createdAt,
      source: "task",
      task,
      review: false,
      waiting: true,
    }));
  waiting.push(
    ...data.clientRequests.map((request): InboxEntry => ({
      key: `clientRequest:${request.id}`,
      kind: "clientRequest",
      at: request.createdAt,
      source: "clientRequest",
      request,
    })),
  );
  return { needs, waiting };
}

const isOpen = (task: TaskItem) => task.status !== "done" && task.status !== "wont_do";

/** Whether an entry shows now: not done on this device, not snoozed into the future. */
export function isShown(
  entry: InboxEntry,
  cleared: Record<string, string>,
  snoozed: Record<string, string>,
  now = Date.now(),
): boolean {
  if (cleared[entry.key]) {
    return false;
  }
  const until = snoozed[entry.key];
  return !until || Date.parse(until) <= now;
}

/** How many things need the signed-in member, as the sidebar counts them. */
export function useNeedsYouCount(data: InboxData | undefined): number | undefined {
  const cleared = inboxCleared.use();
  const snoozed = inboxSnoozed.use();
  if (!data) {
    return undefined;
  }
  return inboxEntries(data).needs.filter((entry) => isShown(entry, cleared, snoozed)).length;
}

/** The row's words: key, title, the verb you owe, and why. */
export function entryWords(entry: InboxEntry): EntryWords {
  switch (entry.source) {
    case "task": {
      const { task } = entry;
      const due = dueDay(task.dueOn);
      const where = task.project?.name;
      if (entry.waiting) {
        const on = task.assignees.map((one) => one.name).join(", ");
        return {
          itemKey: taskKey(task.number),
          title: task.title,
          verb: "Waiting",
          reason: [`On ${on}`, due.label && `due ${due.label}`, where].filter(Boolean).join(" · "),
          age: age(task.createdAt),
        };
      }
      if (entry.review) {
        const by = task.assignees.map((one) => one.name).join(", ") || task.createdByName;
        return {
          itemKey: taskKey(task.number),
          title: task.title,
          verb: "Review",
          reason: [`${by} moved it to review; you're the reviewer`, where]
            .filter(Boolean)
            .join(" · "),
          age: age(task.createdAt),
        };
      }
      return {
        itemKey: taskKey(task.number),
        title: task.title,
        verb: task.overdue ? "Overdue" : "Assigned",
        reason: [
          task.overdue ? `Due ${dueDay(task.dueOn).label}` : due.label ? `Due ${due.label}` : "",
          task.createdByName && `from ${task.createdByName}`,
          where,
        ]
          .filter(Boolean)
          .join(" · "),
        age: age(task.createdAt),
      };
    }
    case "approval": {
      const { approval } = entry;
      return {
        itemKey: "Approval",
        title: approval.title,
        verb: "Approve",
        reason: [`${approval.requestedBy.name} asks`, approval.project?.name, approval.details]
          .filter(Boolean)
          .join(" · "),
        age: age(approval.createdAt),
      };
    }
    case "signature": {
      const { document } = entry;
      return {
        itemKey: "Doc",
        title: [document.company?.name, document.title].filter(Boolean).join(" · "),
        verb: "Sign",
        reason: `${document.signers.signed} of ${document.signers.total} signed; your signature for the agency`,
        age: age(entry.at),
      };
    }
    case "clientAsk": {
      const { ask } = entry;
      return {
        title: ask.excerpt || "Client attachment",
        verb: "Client ask",
        reason: `${ask.author.name} · ${ask.channel.name}`,
        age: age(ask.createdAt),
      };
    }
    case "clientRequest": {
      const { request } = entry;
      const due = dueDay(request.dueOn);
      return {
        title: request.title,
        verb: "Waiting",
        reason: [
          `On ${request.contact.name}`,
          request.project?.name ?? request.company.name,
          due.tone === "late" ? due.label : due.label && `due ${due.label}`,
        ]
          .filter(Boolean)
          .join(" · "),
        age: age(request.createdAt),
      };
    }
    case "mention": {
      const { mention } = entry;
      return {
        itemKey: "Chat",
        title: `${mention.author.name} in #${mention.channel.name}`,
        verb: "Mention",
        reason: `“${mention.excerpt}”`,
        age: age(mention.createdAt),
      };
    }
    case "invoice": {
      const { invoice } = entry;
      const late = invoice.dueOn ? dueDay(invoice.dueOn).label : "";
      return {
        itemKey: invoiceKey(invoice.number),
        title: [invoice.company.name, invoice.project?.name].filter(Boolean).join(" · "),
        verb: "Chase",
        reason: `${money(invoice.dueMinor, invoice.currency, { whole: true })} still owed${late ? `, ${late}` : ""}`,
        age: age(entry.at),
      };
    }
    case "deal": {
      const { deal } = entry;
      return {
        itemKey: dealKey(deal.number),
        title: `${deal.company.name} · ${deal.title}`,
        verb: "Follow up",
        reason: `Expected to close ${dueDay(deal.expectedCloseOn).label || "by now"} · ${money(deal.valueMinor, deal.currency, { whole: true })} · ${deal.stage.name}`,
        age: age(entry.at),
      };
    }
    case "brief": {
      const { brief } = entry;
      return {
        itemKey: "Lead",
        title: `Brief on ${brief.lead.name}`,
        verb: "Read",
        reason: brief.byAgent ? `${brief.byAgent} wrote it · ${brief.summary}` : brief.summary,
        age: age(brief.createdAt),
      };
    }
  }
}
