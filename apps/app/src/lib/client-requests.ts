import type { QueryClient } from "@tanstack/react-query";

import { orpc } from "./orpc.ts";
import type { client } from "./orpc.ts";

export type ClientRequest = Awaited<ReturnType<typeof client.clientRequest.get>>;
export type PortalClientRequest = Awaited<
  ReturnType<typeof client.portal.home>
>["clientRequests"][number];

/** Each surface reads the same request, including when another session changes it. */
export function refreshClientRequests(queryClient: QueryClient) {
  return Promise.all(
    [
      orpc.clientRequest.get.key(),
      orpc.inbox.list.key(),
      orpc.week.get.key(),
      orpc.company.get.key(),
      orpc.project.get.key(),
      orpc.portal.home.key(),
      orpc.portal.project.key(),
    ].map((queryKey) => queryClient.invalidateQueries({ queryKey })),
  );
}

export const clientRequestAnchor = (id: string) => `client-request-${id}`;

export const clientRequestHref = (request: {
  id: string;
  company: { id: string };
  project: { id: string } | null;
}) =>
  `${request.project ? `/projects/${request.project.id}` : `/clients/${request.company.id}`}#${clientRequestAnchor(request.id)}`;
