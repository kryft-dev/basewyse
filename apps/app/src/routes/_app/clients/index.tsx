import { Input } from "@ui-sdk/react/input";
import { useQuery } from "@tanstack/react-query";
import { createFileRoute, Link } from "@tanstack/react-router";
import { useDeferredValue, useState } from "react";

import { Icon } from "#/components/icons.tsx";
import { orpc } from "#/lib/orpc.ts";

export const Route = createFileRoute("/_app/clients/")({
  loader: ({ context }) => context.queryClient.ensureQueryData(orpc.company.list.queryOptions()),
  head: () => ({ meta: [{ title: "Clients · Basewyse" }] }),
  component: ClientsPage,
});

/** How many rows to draw at once; the search finds the rest. */
const SHOWN = 200;

/** Every client, with work first, then the rest, each by name. Each row opens the client's page. */
function ClientsPage() {
  const companies = useQuery(orpc.company.list.queryOptions());
  const [query, setQuery] = useState("");
  const search = useDeferredValue(query.trim().toLowerCase());
  const all = companies.data ?? [];
  const matches = search ? all.filter((one) => one.name.toLowerCase().includes(search)) : all;
  const found = [...matches]
    .sort((a, b) => Number(b.projectCount > 0) - Number(a.projectCount > 0))
    .slice(0, SHOWN);
  const more = matches.length;

  return (
    <>
      <header className="flex flex-wrap items-center gap-3">
        <h1 className="m-0 text-[28px] font-bold tracking-[-0.025em]">Clients</h1>
        <span className="text-sm text-muted tabular-nums">{all.length}</span>
        <label className="glass ml-auto flex h-10 w-full max-w-[340px] items-center gap-2 rounded-[12px] px-3 text-muted">
          <Icon name="search" size={16} />
          <span className="sr-only">Search clients</span>
          <Input
            value={query}
            onValueChange={(value) => setQuery(value)}
            placeholder="Search clients"
            className="h-full min-w-0 flex-1 border-0 bg-transparent font-[inherit] text-[14px] text-ink outline-none placeholder:text-muted"
          />
        </label>
      </header>

      <section aria-label="Clients" className="glass glass-card overflow-hidden">
        {companies.isError ? (
          <p className="m-0 px-6 py-10 text-center text-[15px] text-muted">
            We could not load the clients. It will retry on its own.
          </p>
        ) : found.length === 0 ? (
          <p className="m-0 px-6 py-12 text-center text-[15px] text-muted">
            {search ? "No client matches that." : "No clients yet. Start a project for one."}
          </p>
        ) : (
          <ul className="m-0 list-none p-0">
            {found.map((one, index) => (
              <li key={one.id} className={index > 0 ? "border-t border-line" : ""}>
                <Link
                  to="/clients/$companyId"
                  params={{ companyId: one.id }}
                  className="grid grid-cols-[36px_minmax(0,1fr)_auto] items-center gap-3.5 px-5 py-3 text-ink no-underline transition-colors hover:bg-[rgb(var(--bw-hi-rgb)/0.45)]"
                >
                  <span
                    aria-hidden="true"
                    className="grid size-9 place-items-center rounded-[10px] bg-[rgb(var(--bw-fg-rgb)/0.07)] text-[13px] font-semibold"
                  >
                    {one.name.trim().charAt(0).toUpperCase()}
                  </span>
                  <span className="truncate text-[15px] font-semibold">{one.name}</span>
                  <span className="flex items-center gap-3 text-[13px] text-muted tabular-nums">
                    {one.projectCount === 0
                      ? "No projects"
                      : `${one.projectCount} ${one.projectCount === 1 ? "project" : "projects"}`}
                    <Icon name="chevron" size={15} color="var(--bw-muted)" />
                  </span>
                </Link>
              </li>
            ))}
          </ul>
        )}
        {more > SHOWN && (
          <p className="m-0 border-t border-line px-5 py-3 text-[13px] text-muted">
            Showing {SHOWN} of {more}. Search to find the others.
          </p>
        )}
      </section>
    </>
  );
}
