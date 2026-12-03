import { createFileRoute } from "@tanstack/react-router";

import { getAuth } from "#/server/auth.ts";

// Better Auth's endpoints: magic links, sessions and workspaces. Docs: https://better-auth.com
export const Route = createFileRoute("/api/auth/$")({
  server: {
    handlers: {
      GET: ({ request }) => getAuth().handler(request),
      POST: ({ request }) => getAuth().handler(request),
    },
  },
});
