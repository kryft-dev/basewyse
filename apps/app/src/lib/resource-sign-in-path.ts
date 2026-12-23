import { z } from "zod";

const uuid = z.uuid();

/** Keeps supported resource and portal destinations through web sign-in. */
export function resourceDestination(href: string | undefined) {
  const portal = /^\/portal\?workspaceId=([a-f0-9-]+)$/i.exec(href ?? "");
  if (portal && uuid.safeParse(portal[1]).success) {
    return { href: portal[0], workspaceId: portal[1], client: true };
  }
  const match =
    /^\/(portal\/(?:projects|invoices|documents|channels)|projects|finance\/invoices|documents)\/([a-f0-9-]+)(?:\?workspaceId=([a-f0-9-]+)(?:&checkout=(return|cancel))?)?$/i.exec(
      href ?? "",
    );
  if (!match || !uuid.safeParse(match[2]).success) {
    return;
  }
  const workspaceId = match[3];
  if (
    (workspaceId && !uuid.safeParse(workspaceId).success) ||
    (match[4] && match[1]?.toLowerCase() !== "portal/invoices")
  ) {
    return;
  }
  return {
    href: match[0],
    workspaceId,
    client: match[1]?.toLowerCase().startsWith("portal/") === true,
  };
}
