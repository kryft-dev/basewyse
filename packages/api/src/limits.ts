import type { Redis } from "ioredis";

/**
 * Counts things people can make the instance do over and over, such as sending email, so one
 * caller cannot flood an inbox or spend the instance's mail reputation.
 */
export interface Limiter {
  /** Counts one more under `key` and says whether it is still within `max` in a fixed window. */
  allow: (key: string, max: number, windowSeconds: number) => Promise<boolean>;
}

/** Counters in Valkey, shared by every app instance. */
export function valkeyLimiter(redis: Redis): Limiter {
  return {
    allow: async (key, max, windowSeconds) => {
      const name = `limit:${key}`;
      // The window starts with the first count and does not slide.
      const result = await redis.multi().set(name, 0, "EX", windowSeconds, "NX").incr(name).exec();
      return Number(result?.[1]?.[1] ?? 1) <= max;
    },
  };
}
