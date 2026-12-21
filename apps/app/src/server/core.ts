// The server's shared services, made once per process on first use, from environment variables.
// Server-only: never import this from code that runs in the browser.
import { defaultFileStore, valkeyAccessCache, valkeyLimiter, valkeyPublisher } from "@basewyse/api";
import type { ApiContext } from "@basewyse/api";
import { checkAuthSecret, createAuth } from "@basewyse/auth";
import type { Auth, AuthDeps } from "@basewyse/auth";
import { getDatabase } from "@basewyse/db";
import { Redis } from "ioredis";

import { sendInvitationEmail, sendInvoiceReminderEmail, sendMagicLinkEmail } from "./mail.ts";

function env(name: string, fallback?: string) {
  const value = process.env[name] ?? fallback;
  if (!value) {
    throw new Error(`${name} is not set. See .env.example.`);
  }
  return value;
}

let redis: Redis | undefined;

/** The shared Valkey connection for commands and publishing. Subscribers need their own (see socket.ts). */
export function getRedis() {
  redis ??= new Redis(env("REDIS_URL", "redis://localhost:6379"), { maxRetriesPerRequest: 3 });
  return redis;
}

export function newRedisConnection() {
  return new Redis(env("REDIS_URL", "redis://localhost:6379"));
}

export function baseURL() {
  return env("BETTER_AUTH_URL", "http://localhost:3000").replace(/\/$/, "");
}

/** The origins this instance's own pages are served from: browser requests from anywhere else are refused. */
export function trustedOrigins() {
  return [baseURL()];
}

export function makeAuth(plugins: AuthDeps["plugins"] = []): Auth {
  // Also checked at startup (startup.ts); this catches any path that gets here first.
  checkAuthSecret(process.env.BETTER_AUTH_SECRET, process.env.NODE_ENV);
  return createAuth({
    db: getDatabase().db,
    redis: getRedis(),
    baseURL: baseURL(),
    secret: env("BETTER_AUTH_SECRET"),
    sendMagicLink: sendMagicLinkEmail,
    // The People screens of those who invite hear about it at once.
    onMemberJoined: ({ workspaceId, membershipId }) =>
      valkeyPublisher(getRedis()).publish({ type: "member.joined", workspaceId, membershipId }),
    plugins,
  });
}

let plainAuth: Auth | undefined;

/** Auth without framework plugins, for places outside TanStack Start such as the socket. */
export function getPlainAuth() {
  plainAuth ??= makeAuth();
  return plainAuth;
}

export function apiContext(headers: Headers, auth: Auth): ApiContext {
  return {
    headers,
    auth,
    database: getDatabase(),
    realtime: valkeyPublisher(getRedis()),
    mail: {
      sendInvitation: (mail) => sendInvitationEmail(mail, baseURL()),
      sendInvoiceReminder: (mail) => sendInvoiceReminderEmail(mail, baseURL()),
    },
    limiter: valkeyLimiter(getRedis()),
    // Members' permissions, forgotten whenever a role in their workspace changes.
    accessCache: valkeyAccessCache(getRedis()),
    // Uploaded files: the folder in FILES_DIR (a Docker volume in docker-compose.yml).
    files: defaultFileStore(),
  };
}
