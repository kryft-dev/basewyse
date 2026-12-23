import type { MentionItem } from "./api";
import { inboxKey } from "./inbox-state";
import type { InboxData } from "./inbox-state";

type ActionGroups = Pick<InboxData, "approvals" | "signatures" | "clientAsks">;

export type InboxAction = "open" | "done" | "snooze";
export type InboxActionItem =
  | { kind: "approval"; id: string; key: string; item: InboxData["approvals"][number] }
  | { kind: "signature"; id: string; key: string; item: InboxData["signatures"][number] }
  | { kind: "clientAsk"; id: string; key: string; item: InboxData["clientAsks"][number] };

export function inboxActionGroups(groups: ActionGroups) {
  return [
    {
      label: "Approvals",
      entries: groups.approvals.map((item): InboxActionItem => ({
        kind: "approval",
        id: item.id,
        key: inboxKey.approval(item.id),
        item,
      })),
    },
    {
      label: "Signatures",
      entries: groups.signatures.map((item): InboxActionItem => ({
        kind: "signature",
        id: item.id,
        key: inboxKey.signature(item),
        item,
      })),
    },
    {
      label: "Client asks",
      entries: groups.clientAsks.map((item): InboxActionItem => ({
        kind: "clientAsk",
        id: item.messageId,
        key: inboxKey.clientAsk(item.messageId),
        item,
      })),
    },
  ];
}

export function messageParams(message: Pick<MentionItem, "channel" | "messageId" | "parentId">) {
  return {
    id: message.channel.id,
    messageId: message.messageId,
    threadId: message.parentId ?? undefined,
  };
}

export const snoozeOptions = [
  { key: "later", title: "Later today · in 3 hours" },
  { key: "tomorrow", title: "Tomorrow · 9 am" },
  { key: "week", title: "In a week · 9 am" },
] as const;

export function snoozeUntil(choice: (typeof snoozeOptions)[number]["key"], now = new Date()) {
  if (choice === "later") {
    return new Date(now.getTime() + 3 * 60 * 60 * 1000);
  }
  const days = choice === "tomorrow" ? 1 : 7;
  return new Date(now.getFullYear(), now.getMonth(), now.getDate() + days, 9);
}
