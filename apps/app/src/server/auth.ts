// Better Auth for requests handled by TanStack Start. tanstackStartCookies goes last, as it must.
import { tanstackStartCookies } from "better-auth/tanstack-start";

import type { Auth } from "@basewyse/auth";

import { makeAuth } from "./core.ts";

let auth: Auth | undefined;

export function getAuth() {
  auth ??= makeAuth([tanstackStartCookies()]);
  return auth;
}
