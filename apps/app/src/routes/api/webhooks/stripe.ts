import { stripeCheckoutWebhook, valkeyPublisher } from "@basewyse/api";
import { getDatabase } from "@basewyse/db";
import { createFileRoute } from "@tanstack/react-router";

import { getRedis } from "#/server/core.ts";

export const Route = createFileRoute("/api/webhooks/stripe")({
  server: {
    handlers: {
      POST: ({ request }) =>
        stripeCheckoutWebhook(request, {
          database: getDatabase(),
          realtime: valkeyPublisher(getRedis()),
        }),
    },
  },
});
