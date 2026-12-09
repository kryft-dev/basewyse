// The Pipeline, the Sales home (docs/ux/README.md section 9, "Pipeline and deal"; canvas frame 08).
// The page itself is components/sales/pipeline-page.tsx, shared with My next steps.
import { createFileRoute, useNavigate } from "@tanstack/react-router";
import { z } from "zod";

import { PipelinePage, VIEWS } from "#/components/sales/pipeline-page.tsx";
import { orpc } from "#/lib/orpc.ts";

export const Route = createFileRoute("/_app/sales/pipeline")({
  staticData: { pane: "bare" },
  validateSearch: z.object({
    view: z.enum(VIEWS).optional(),
    filter: z.string().optional(),
    new: z.union([z.boolean(), z.number(), z.string()]).optional(),
  }),
  loader: ({ context }) =>
    Promise.all([
      context.queryClient.prefetchQuery(orpc.deal.list.queryOptions()),
      context.queryClient.prefetchQuery(orpc.pipeline.get.queryOptions()),
    ]),
  head: () => ({ meta: [{ title: "Pipeline · Basewyse" }] }),
  component: Pipeline,
});

function Pipeline() {
  const search = Route.useSearch();
  const navigate = useNavigate({ from: "/sales/pipeline" });
  return (
    <PipelinePage
      view={search.view ?? "board"}
      adding={Boolean(search.new)}
      onView={(view) =>
        void navigate({
          search: (prev) => ({ ...prev, view: view === "board" ? undefined : view }),
        })
      }
      onAdding={() =>
        void navigate({ search: (prev) => ({ ...prev, new: undefined }), replace: true })
      }
    />
  );
}
