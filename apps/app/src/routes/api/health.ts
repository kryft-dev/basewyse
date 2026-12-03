import { createFileRoute } from "@tanstack/react-router";

// Docker and load balancers poll this to know the app is up.
export const Route = createFileRoute("/api/health")({
  server: {
    handlers: {
      GET: () => Response.json({ ok: true }),
    },
  },
});
