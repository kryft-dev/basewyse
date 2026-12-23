import { describe, expect, it } from "vite-plus/test";

import { messageParams, snoozeUntil } from "../src/lib/inbox-actions";

describe("Inbox actions", () => {
  it("names the message and its parent when opening a thread reply", () => {
    const channel = { id: "client", kind: "client", name: "Oro" } as const;
    expect(messageParams({ channel, messageId: "reply", parentId: "parent" })).toEqual({
      id: "client",
      messageId: "reply",
      threadId: "parent",
    });
    expect(messageParams({ channel, messageId: "root", parentId: null })).toEqual({
      id: "client",
      messageId: "root",
      threadId: undefined,
    });
  });

  it("snoozes until the advertised time, including across a calendar month", () => {
    const now = new Date(2026, 11, 31, 22, 30);
    expect(snoozeUntil("later", now)).toEqual(new Date(2027, 0, 1, 1, 30));
    expect(snoozeUntil("tomorrow", now)).toEqual(new Date(2027, 0, 1, 9));
    expect(snoozeUntil("week", now)).toEqual(new Date(2027, 0, 7, 9));
  });
});
