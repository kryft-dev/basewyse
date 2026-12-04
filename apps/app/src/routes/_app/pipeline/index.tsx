import { createFileRoute, redirect } from "@tanstack/react-router";

// The Pipeline became the sales dashboard's board.
export const Route = createFileRoute("/_app/pipeline/")({
  beforeLoad: () => {
    throw redirect({ to: "/sales", search: { tab: "board" } });
  },
});
