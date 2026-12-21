import { z } from "zod";

const uuid = z.uuid();

/** Only supported invoice, document and portal chat destinations can be carried through web sign-in. */
export function resourceDestination(href: string | undefined) {
  const match =
    /^\/(portal\/(?:invoices|documents|channels)|finance\/invoices|documents)\/([a-f0-9-]+)(?:\?workspaceId=([a-f0-9-]+))?$/i.exec(
      href ?? "",
    );
  if (!match || !uuid.safeParse(match[2]).success) {
    return;
  }
  const workspaceId = match[3];
  if (workspaceId && !uuid.safeParse(workspaceId).success) {
    return;
  }
  return {
    href: match[0],
    workspaceId,
    client: match[1]?.toLowerCase().startsWith("portal/") === true,
  };
}
