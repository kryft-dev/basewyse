import { expect, it } from "vite-plus/test";

import { messageHistory } from "../src/lib/chat";

it("reads through the last message in the newest server page at sub-millisecond precision", () => {
  const earlier = {
    id: "ffffffff-ffff-4fff-8fff-ffffffffffff",
    createdAt: new Date("2026-12-04T12:00:00.100001Z"),
  };
  const later = {
    id: "00000000-0000-4000-8000-000000000000",
    createdAt: new Date("2026-12-04T12:00:00.100009Z"),
  };
  const older = {
    id: "00000000-0000-4000-8000-000000000001",
    createdAt: new Date("2026-12-04T12:00:00.099999Z"),
  };

  expect(earlier.createdAt.getTime()).toBe(later.createdAt.getTime());
  expect(earlier.id.localeCompare(later.id)).toBeGreaterThan(0);
  expect(messageHistory([{ messages: [earlier, later] }, { messages: [older] }])).toEqual({
    newestMessageId: later.id,
    newestFirst: [later, earlier, older],
  });
});
