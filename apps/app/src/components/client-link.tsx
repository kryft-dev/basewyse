import { Link, useRouteContext } from "@tanstack/react-router";

import { can } from "#/lib/session.ts";

/**
 * A company's name that opens its client page, for members who see every client; plain text for
 * the rest. Records link to their client so the client page stays the hub (usability session 1).
 */
export function ClientLink({
  company,
  className,
}: {
  company: { id: string; name: string };
  className?: string;
}) {
  const { me } = useRouteContext({ from: "/_app" });
  if (!can(me, "company.view.all")) {
    return <span className={className}>{company.name}</span>;
  }
  return (
    <Link
      to="/clients/$companyId"
      params={{ companyId: company.id }}
      className={`text-inherit underline decoration-[rgb(var(--bw-fg-rgb)/0.25)] underline-offset-2 hover:decoration-current ${className ?? ""}`}
    >
      {company.name}
    </Link>
  );
}
