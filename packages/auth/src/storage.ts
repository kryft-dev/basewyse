import type { SecondaryStorage } from "better-auth";
import type { Redis } from "ioredis";

const PREFIX = "auth:";

/** Better Auth's sessions, verification tokens and rate limits, kept in Valkey (ADR 0006). */
export function valkeyStorage(redis: Redis): SecondaryStorage {
  return {
    get: (key) => redis.get(PREFIX + key),
    getAndDelete: (key) => redis.getdel(PREFIX + key),
    set: async (key, value, ttl) => {
      if (ttl) {
        await redis.set(PREFIX + key, value, "EX", ttl);
      } else {
        await redis.set(PREFIX + key, value);
      }
    },
    delete: async (key) => {
      await redis.del(PREFIX + key);
    },
    // The TTL applies only when the counter is created, so the window is fixed.
    increment: async (key, ttl) => {
      const result = await redis
        .multi()
        .set(PREFIX + key, 0, "EX", ttl, "NX")
        .incr(PREFIX + key)
        .exec();
      return Number(result?.[1]?.[1] ?? 1);
    },
  };
}
