import { describe, expect, it } from "vite-plus/test";

import {
  inboxGroups,
  inboxKey,
  inboxMarkerScope,
  parseInboxMarker,
  visibleInbox,
} from "../src/lib/inbox-state";
import type { InboxData } from "../src/lib/inbox-state";

const createdAt = new Date(0);
const author = { id: "member", name: "Alice" };
const task = (id: string): InboxData["items"][number] => ({
  id,
  number: 1,
  title: "Build the form",
  status: id === "review" ? "in_review" : "to_do",
  priority: "normal",
  parentId: null,
  dueOn: null,
  overdue: false,
  reviewerId: null,
  clientVisible: false,
  projectId: null,
  assigneeIds: [],
  createdById: author.id,
  createdAt,
  completedAt: null,
  createdByName: author.name,
  assignees: [],
  reviewer: null,
  project: null,
});
const snapshot: InboxData = {
  membershipId: "member",
  items: [task("task"), task("review")],
  reviews: [task("review")],
  waitingOnOthers: [task("wait")],
  approvals: [
    {
      id: "approval",
      project: null,
      kind: "step",
      title: "Approve the layout",
      details: "",
      asset: null,
      renderRunId: null,
      archivedOutputLinks: [],
      archivedOutputAssets: [],
      linkUrl: "",
      approver: { ...author, client: false },
      requestedBy: author,
      status: "pending",
      note: "",
      decidedAt: null,
      createdAt,
    },
  ],
  signatures: [
    {
      id: "document",
      title: "Agreement",
      kind: "contract",
      status: "partly_signed",
      review: null,
      company: null,
      deal: null,
      project: null,
      programme: null,
      programmeId: null,
      template: null,
      signers: { signed: 1, total: 3, onPaper: false },
      sentAt: createdAt,
      executedAt: null,
      expiresOn: null,
      createdAt,
      updatedAt: createdAt,
    },
  ],
  clientAsks: [
    {
      messageId: "ask",
      parentId: null,
      channel: { id: "channel", kind: "client", name: "Client channel" },
      author,
      excerpt: "Could you update the logo?",
      createdAt,
      canConvert: true,
    },
  ],
  mentions: [],
  invoices: [],
  deals: [],
  briefs: [],
  clientRequests: [],
};

const now = 1000;

describe("phone Inbox counts and local actions", () => {
  it("counts each needs-you row once, including an assigned task the caller reviews", () => {
    const visible = visibleInbox(inboxGroups(snapshot), {}, now);
    expect(visible.needsCount).toBe(5);
    expect(visible.items.map(({ id }) => id)).toEqual(["task"]);
    expect(visible.reviews.map(({ id }) => id)).toEqual(["review"]);
    expect(visible.waitingOnOthers.map(({ id }) => id)).toEqual(["wait"]);
  });

  it("keeps counts in sync with Done, elapsed snoozes and new signature progress", () => {
    const [document] = snapshot.signatures;
    const markers = {
      [inboxKey.approval("approval")]: "done",
      [inboxKey.signature(document)]: "done",
      [inboxKey.clientAsk("ask")]: now + 1,
    } as const;
    expect(visibleInbox(inboxGroups(snapshot), markers, now)).toMatchObject({
      needsCount: 2,
      approvals: [],
      signatures: [],
      clientAsks: [],
      snoozed: [{ key: inboxKey.clientAsk("ask"), title: "Client ask from Alice", until: now + 1 }],
    });
    const updated = {
      ...snapshot,
      signatures: [{ ...document, signers: { ...document.signers, signed: 2 } }],
    };
    expect(visibleInbox(inboxGroups(updated), markers, now + 1)).toMatchObject({
      needsCount: 4,
      approvals: [],
      signatures: updated.signatures,
      clientAsks: snapshot.clientAsks,
      snoozed: [],
    });
    expect(
      visibleInbox(inboxGroups({ ...updated, clientAsks: [] }), markers, now + 1).needsCount,
    ).toBe(3);
  });

  it("separates marks by server, workspace and membership and ignores invalid stored values", () => {
    const key = inboxMarkerScope("https://one.example", "workspace", "member");
    expect(inboxMarkerScope("https://two.example", "workspace", "member")).not.toBe(key);
    expect(inboxMarkerScope("https://one.example", "other", "member")).not.toBe(key);
    expect(inboxMarkerScope("https://one.example", "workspace", "other")).not.toBe(key);
    expect(parseInboxMarker("done")).toBe("done");
    expect(parseInboxMarker("1000")).toBe(1000);
    for (const value of [null, "", "1.5", "NaN", "Infinity", "-2"]) {
      expect(parseInboxMarker(value)).toBeUndefined();
    }
  });
});
