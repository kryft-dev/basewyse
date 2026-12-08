import { createFileRoute, redirect } from "@tanstack/react-router";
import { z } from "zod";

// The sales dashboard's tabs became pages of their own (docs/ux/README.md section 9). Old links
// with ?tab= land on the page that took the tab over.
const PAGES = new Map([
  ["board", "/sales/pipeline"],
  ["overview", "/sales/forecast"],
  ["leads", "/sales/leads"],
  ["outreach", "/sales/outreach"],
  ["commission", "/sales/commission"],
  ["setup", "/sales/setup"],
] as const);

export const Route = createFileRoute("/_app/sales/")({
  validateSearch: z.object({ tab: z.string().optional() }),
  beforeLoad: ({ search }) => {
    const to = [...PAGES].find(([tab]) => tab === search.tab)?.[1] ?? "/sales/pipeline";
    throw redirect({ to, replace: true });
  },
});
