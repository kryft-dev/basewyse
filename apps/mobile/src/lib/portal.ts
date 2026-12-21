import type { ApiClient } from "./api";

export type PortalHome = Awaited<ReturnType<ApiClient["portal"]["home"]>>;
export type PortalInvoice = PortalHome["invoices"][number];
export type PortalClientRequest = PortalHome["clientRequests"][number];

/** The portal's front page, shared by its tabs. */
export const loadPortal = (client: ApiClient) => client.portal.home();
