// My next steps (docs/ux/README.md section 9, "Pipeline and deal": "List view for my next steps by
// date"): a saved list view of the pipeline, the caller's own open deals by next-step date,
// overdue first.
import { createFileRoute } from "@tanstack/react-router";

import { PipelinePage } from "#/components/sales/pipeline-page.tsx";
import { orpc } from "#/lib/orpc.ts";
import { filterSearch } from "#/ui/capsules.tsx";

export const Route = createFileRoute("/_app/sales/next-steps")({
  staticData: { pane: "bare" },
  validateSearch: filterSearch,
  loader: ({ context }) =>
    Promise.all([
      context.queryClient.prefetchQuery(orpc.deal.list.queryOptions()),
      context.queryClient.prefetchQuery(orpc.pipeline.get.queryOptions()),
    ]),
  head: () => ({ meta: [{ title: "My next steps · Basewyse" }] }),
  component: NextSteps,
});

function NextSteps() {
  return <PipelinePage mode="next" />;
}
