import { z } from "zod";

const uuid = z.uuid();

/** Only invoice portal destinations can be carried through web sign-in. */
export function portalInvoiceDestination(href: string | undefined) {
  const match = /^\/portal\/invoices\/([a-f0-9-]+)(?:\?workspaceId=([a-f0-9-]+))?$/i.exec(
    href ?? "",
  );
  if (!match || !uuid.safeParse(match[1]).success) {
    return;
  }
  const workspaceId = match[2];
  if (workspaceId && !uuid.safeParse(workspaceId).success) {
    return;
  }
  return { href: match[0], workspaceId };
}
