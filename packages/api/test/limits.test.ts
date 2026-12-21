// Rate limits on the API (docs/api.md, Rate limits): a generous one per caller, stricter ones on
// writes people could use to flood a channel or the books, and one per address before sign-in.
import { createRouterClient } from "@orpc/server";
import { afterAll, describe, expect, it } from "vite-plus/test";

import { API_LIMITS } from "../src/procedures.ts";
import { router } from "../src/router.ts";
import { agency, auth, closeAll, database, errorCode, limiter, signIn } from "./harness.ts";

afterAll(closeAll);

/** Calls `call` `times` times in order and gives the error code of each. */
async function codes<T>(times: number, call: () => Promise<T>) {
  const out: Array<string> = [];
  for (let i = 0; i < times; i++) {
    out.push(await errorCode(call()));
  }
  return out;
}

describe("API rate limits", () => {
  it("allow a generous number of calls a minute per caller, then answer TOO_MANY_REQUESTS", async () => {
    const api = await signIn("busy");
    const max = API_LIMITS.default.max;
    const results = await codes(max + 2, () => api.me());
    expect(results.slice(0, max).every((one) => one === "no error")).toBe(true);
    expect(results.slice(max)).toEqual(["TOO_MANY_REQUESTS", "TOO_MANY_REQUESTS"]);
    // Somebody else is not held up by it.
    expect(await errorCode((await signIn("calm")).me())).toBe("no error");
  });

  it("allow far fewer message sends a minute per member", async () => {
    const { owner } = await agency();
    const { channels } = await owner.channel.list();
    const general = channels.find((one) => one.kind === "general")!;
    const max = API_LIMITS["message.send"].max;
    const results = await codes(max + 1, () =>
      owner.message.send({ channelId: general.id, body: "Hello" }),
    );
    expect(results.slice(0, max).every((one) => one === "no error")).toBe(true);
    expect(results[max]).toBe("TOO_MANY_REQUESTS");
    // Reading is still fine.
    expect(await errorCode(owner.message.list({ channelId: general.id }))).toBe("no error");
  });

  it("limit invoice and deal writes too", async () => {
    expect(API_LIMITS["invoice.create"].max).toBeLessThan(API_LIMITS.default.max);
    expect(API_LIMITS["deal.create"].max).toBeLessThan(API_LIMITS.default.max);
    const { owner } = await agency();
    const oro = await owner.company.create({ name: "Oro" });
    const max = API_LIMITS["deal.create"].max;
    const results = await codes(max + 1, () =>
      owner.deal.create({ title: "Deal", companyId: oro.id }),
    );
    expect(results.slice(0, max).every((one) => one === "no error")).toBe(true);
    expect(results[max]).toBe("TOO_MANY_REQUESTS");
  });

  it("count unsigned callers by their address", async () => {
    const address = `203.0.113.${Math.floor(Math.random() * 250)}`;
    const stranger = createRouterClient(router, {
      context: {
        headers: new Headers(),
        clientAddress: address,
        auth,
        database,
        realtime: { publish: async () => {} },
        mail: { sendInvitation: async () => {}, sendInvoiceReminder: async () => {} },
        limiter,
      },
    });
    const max = API_LIMITS.unsigned.max;
    const results = await codes(max + 1, () => stranger.me());
    expect(results.slice(0, max).every((one) => one === "UNAUTHORIZED")).toBe(true);
    expect(results[max]).toBe("TOO_MANY_REQUESTS");
  });
});
