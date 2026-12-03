/**
 * The BETTER_AUTH_SECRET values the repo ships in its example files. Anyone can read them, so a
 * production instance signing sessions with one would let anyone forge them.
 */
export const EXAMPLE_SECRETS: ReadonlyArray<string> = [
  "change-me-to-a-long-random-string", // .env.example
  "dev-only-secret-change-me-to-anything-long", // apps/app/.env.example
];

/**
 * Throws when production would sign sessions with no secret or a published example one. Outside
 * production the example values are fine: they are what `vp run dev` and the tests use.
 */
export function checkAuthSecret(secret: string | undefined, nodeEnv: string | undefined) {
  if (nodeEnv !== "production") {
    return;
  }
  const value = secret?.trim() ?? "";
  if (!value) {
    throw new Error(
      "BETTER_AUTH_SECRET is not set. Make a long random one with `openssl rand -base64 32` and put it in .env.",
    );
  }
  if (EXAMPLE_SECRETS.includes(value)) {
    throw new Error(
      "BETTER_AUTH_SECRET is still the example value from .env.example, which anyone can read, so " +
        "anyone could forge a session. Basewyse will not start in production with it. Make a long " +
        "random one with `openssl rand -base64 32`, put it in .env, and start again. (Changing it " +
        "signs everyone out once.)",
    );
  }
}
