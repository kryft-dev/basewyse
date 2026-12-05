// Where each kind of object opens, in one place. Pages, ⌘K search and references all ask here,
// so when a kind gets its own page (a task page, a client page), change it once.
import type { AnyRouter } from "@tanstack/react-router";

export type ObjectKind = "task" | "project" | "client" | "deal" | "invoice" | "document" | "lead";

/** Whether the app has a route with this path, such as "/clients/$companyId". */
export const hasRoute = (router: AnyRouter, path: string) => path in router.routesByPath;

export function hrefFor(
  router: AnyRouter,
  kind: ObjectKind,
  object: { id: string; projectId?: string | null },
): string | undefined {
  switch (kind) {
    case "task":
      if (hasRoute(router, "/tasks/$taskId")) {
        return `/tasks/${object.id}`;
      }
      return object.projectId ? `/projects/${object.projectId}` : "/my-work";
    case "project":
      return `/projects/${object.id}`;
    case "client":
      return hasRoute(router, "/clients/$companyId") ? `/clients/${object.id}` : undefined;
    case "deal":
      return `/pipeline/${object.id}`;
    case "invoice":
      return `/finance/invoices/${object.id}`;
    case "document":
      return `/documents/${object.id}`;
    case "lead":
      return `/sales/leads/${object.id}`;
  }
}
