import { QueryClient } from "@tanstack/react-query";
import { createRouter as createTanStackRouter } from "@tanstack/react-router";
import { setupRouterSsrQueryIntegration } from "@tanstack/react-router-ssr-query";

import { routeTree } from "./routeTree.gen";

export interface RouterContext {
  queryClient: QueryClient;
}

export function getRouter() {
  const queryClient = new QueryClient({ defaultOptions: { queries: { staleTime: 10_000 } } });

  const router = createTanStackRouter({
    routeTree,
    context: { queryClient },
    scrollRestoration: true,
    // The pages scroll inside the shell's pane, not the window: a new page starts at its top, and
    // going back returns to where the list was (the pane carries data-scroll-restoration-id).
    scrollToTopSelectors: [".bw-scroll"],
    defaultPreload: "intent",
    defaultPreloadStaleTime: 0,
  });
  // Sends the queries loaders fetched on the server along with the page, so the browser starts
  // with the same data and hydrates without a mismatch. Also provides the QueryClient.
  setupRouterSsrQueryIntegration({ router, queryClient });

  return router;
}

declare module "@tanstack/react-router" {
  interface Register {
    router: ReturnType<typeof getRouter>;
  }
}
