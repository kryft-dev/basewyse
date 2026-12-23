import type { ApiClient } from "./api";

export type InboxData = Awaited<ReturnType<ApiClient["inbox"]["list"]>>;
export type InboxMarker = "done" | number;
export type InboxMarkers = Readonly<Record<string, InboxMarker | undefined>>;

export const inboxKey = {
  task: (id: string) => `task.${id}`,
  review: (id: string) => `review.${id}`,
  waiting: (id: string) => `waiting.${id}`,
  mention: (id: string) => `mention.${id}`,
  invoice: (id: string) => `invoice.${id}`,
  deal: (id: string) => `deal.${id}`,
  brief: (id: string) => `brief.${id}`,
  approval: (id: string) => `approval.${id}`,
  signature: (document: InboxData["signatures"][number]) =>
    `signature.${document.id}.${document.signers.signed}`,
  clientAsk: (id: string) => `clientAsk.${id}`,
};

const withId =
  <T extends { id: string }>(key: (id: string) => string) =>
  (item: T) =>
    key(item.id);

function keyed<T>(items: Array<T>, key: (item: T) => string) {
  return items.map((item) => ({ item, key: key(item) }));
}

export function inboxGroups(inbox: InboxData | null) {
  const reviewing = new Set(inbox?.reviews.map((item) => item.id));
  return {
    items: keyed(
      inbox?.items.filter((item) => !reviewing.has(item.id)) ?? [],
      withId(inboxKey.task),
    ),
    waitingOnOthers: keyed(inbox?.waitingOnOthers ?? [], withId(inboxKey.waiting)),
    reviews: keyed(inbox?.reviews ?? [], withId(inboxKey.review)),
    mentions: keyed(inbox?.mentions ?? [], (item) => inboxKey.mention(item.messageId)),
    invoices: keyed(inbox?.invoices ?? [], withId(inboxKey.invoice)),
    deals: keyed(inbox?.deals ?? [], withId(inboxKey.deal)),
    briefs: keyed(inbox?.briefs ?? [], withId(inboxKey.brief)),
    approvals: keyed(inbox?.approvals ?? [], withId(inboxKey.approval)),
    signatures: keyed(inbox?.signatures ?? [], inboxKey.signature),
    clientAsks: keyed(inbox?.clientAsks ?? [], (item) => inboxKey.clientAsk(item.messageId)),
  };
}

type InboxGroups = ReturnType<typeof inboxGroups>;

export function visibleInbox(groups: InboxGroups, markers: InboxMarkers, now: number) {
  function visible<T>(entries: ReadonlyArray<{ item: T; key: string }>) {
    return entries.flatMap(({ item, key }) => {
      const marker = markers[key];
      return marker === "done" || (typeof marker === "number" && marker > now) ? [] : [item];
    });
  }

  function snoozed<T>(
    entries: ReadonlyArray<{ item: T; key: string }>,
    title: (item: T) => string,
  ) {
    return entries.flatMap(({ item, key }) => {
      const until = markers[key];
      return typeof until === "number" && until > now ? [{ key, title: title(item), until }] : [];
    });
  }

  const needsYou = {
    items: visible(groups.items),
    reviews: visible(groups.reviews),
    mentions: visible(groups.mentions),
    invoices: visible(groups.invoices),
    deals: visible(groups.deals),
    briefs: visible(groups.briefs),
    approvals: visible(groups.approvals),
    signatures: visible(groups.signatures),
    clientAsks: visible(groups.clientAsks),
  };
  return {
    ...needsYou,
    waitingOnOthers: visible(groups.waitingOnOthers),
    needsCount: Object.values(needsYou).reduce((count, group) => count + group.length, 0),
    snoozed: [
      ...snoozed(groups.approvals, (approval) => approval.title),
      ...snoozed(groups.signatures, (document) => document.title),
      ...snoozed(groups.clientAsks, (ask) => `Client ask from ${ask.author.name}`),
    ].sort((a, b) => a.until - b.until),
  };
}

// A device preference can belong to only one membership on one workspace and instance.
export const inboxMarkerScope = (instance: string, workspaceId: string, membershipId: string) =>
  JSON.stringify([instance, workspaceId, membershipId]);

export function parseInboxMarker(value: string | null): InboxMarker | undefined {
  if (value === "done") {
    return "done";
  }
  const time = Number(value);
  return Number.isSafeInteger(time) && time > 0 ? time : undefined;
}
