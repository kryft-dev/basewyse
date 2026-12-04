import { Field, FieldLabel } from "@ui-sdk/react/field";
import { Input } from "@ui-sdk/react/input";
import {
  Menu,
  MenuContent,
  MenuRadioGroup,
  MenuRadioItem,
  MenuSeparator,
  MenuTrigger,
} from "@ui-sdk/react/menu";
import { useQuery, useQueryClient } from "@tanstack/react-query";
import { createFileRoute, Link, useNavigate } from "@tanstack/react-router";
import { useState } from "react";

import { LiveBadge } from "#/components/app-shell.tsx";
import { Icon } from "#/components/icons.tsx";
import { StatusPill } from "#/components/project-status.tsx";
import { SubmitButton } from "#/components/submit-button.tsx";
import { client, orpc } from "#/lib/orpc.ts";
import { leadsWorkspace } from "#/lib/session.ts";

export const Route = createFileRoute("/_app/projects/")({
  loader: ({ context }) => context.queryClient.ensureQueryData(orpc.project.list.queryOptions()),
  head: () => ({ meta: [{ title: "Projects · Basewyse" }] }),
  component: ProjectsPage,
});

function ProjectsPage() {
  const { workspace } = Route.useRouteContext();
  const projects = useQuery(orpc.project.list.queryOptions());
  const [adding, setAdding] = useState(false);
  const lead = leadsWorkspace(workspace.role);
  const list = projects.data ?? [];

  return (
    <>
      <header className="flex flex-wrap items-center gap-3">
        <h1 className="m-0 text-[34px] font-bold tracking-[-0.03em]">Projects</h1>
        <span className="glass ml-2 inline-flex h-10 items-center rounded-[20px] px-4 text-sm font-semibold">
          {list.filter((one) => one.status === "active").length} active
        </span>
        <LiveBadge />
        {lead && !adding && (
          <button type="button" className="btn btn-accent" onClick={() => setAdding(true)}>
            <Icon name="plus" size={18} />
            New project
          </button>
        )}
      </header>

      {adding && <NewProject onDone={() => setAdding(false)} />}

      <section aria-label="Projects" className="glass glass-card overflow-hidden">
        {projects.isError ? (
          <p className="m-0 px-6 py-10 text-center text-[15px] text-muted">
            We could not load the projects. It will retry on its own.
          </p>
        ) : list.length === 0 ? (
          <div className="px-6 py-14 text-center">
            <p className="m-0 text-[17px] font-semibold">No projects yet</p>
            <p className="mt-1.5 mb-0 text-[15px] text-muted">
              {lead
                ? "Start one for a client's company, or an internal one for your own work."
                : "Projects you are put on show up here."}
            </p>
          </div>
        ) : (
          <ul className="m-0 list-none p-0">
            {list.map((project, index) => (
              <li key={project.id} className={index > 0 ? "border-t border-line" : ""}>
                <Link
                  to="/projects/$projectId"
                  params={{ projectId: project.id }}
                  className="grid grid-cols-[40px_minmax(0,1fr)_auto] items-center gap-4 px-5 py-4 text-ink no-underline transition-colors hover:bg-[rgb(255_255_255/0.45)] sm:grid-cols-[40px_minmax(0,1fr)_90px_90px_auto]"
                >
                  <span
                    aria-hidden="true"
                    className="grid size-10 place-items-center rounded-[14px] bg-white/85 text-sm font-semibold shadow-[0_2px_8px_rgb(20_20_22/0.08)]"
                  >
                    {project.name.trim().charAt(0).toUpperCase()}
                  </span>
                  <span className="flex min-w-0 flex-col gap-[3px]">
                    <span className="truncate text-[15px] font-semibold">{project.name}</span>
                    <span className="truncate text-[13px] text-muted">
                      {project.company?.name ?? "Internal project"}
                    </span>
                  </span>
                  <span className="hidden text-sm text-muted tabular-nums sm:block">
                    {project.openTaskCount} open
                  </span>
                  <span className="hidden text-sm text-muted tabular-nums sm:block">
                    {project.memberCount} {project.memberCount === 1 ? "person" : "people"}
                  </span>
                  <span className="flex items-center justify-end gap-3 sm:w-[112px]">
                    <StatusPill status={project.status} />
                    <Icon name="chevron" size={16} color="var(--bw-muted)" />
                  </span>
                </Link>
              </li>
            ))}
          </ul>
        )}
      </section>
    </>
  );
}

const INTERNAL = "internal";
const NEW_COMPANY = "new";

/** Starts a project: a name, and the company it is for, a new one, or none (internal). */
function NewProject({ onDone }: { onDone: () => void }) {
  const navigate = useNavigate();
  const queryClient = useQueryClient();
  const companies = useQuery(orpc.company.list.queryOptions());
  const [name, setName] = useState("");
  const [companyChoice, setCompanyChoice] = useState<string>(INTERNAL);
  const [companyName, setCompanyName] = useState("");
  const [error, setError] = useState<string | null>(null);

  const chosenLabel =
    companyChoice === INTERNAL
      ? "Internal project"
      : companyChoice === NEW_COMPANY
        ? "New company"
        : (companies.data?.find((one) => one.id === companyChoice)?.name ?? "Company");

  return (
    <form
      className="glass glass-card flex flex-col gap-4 p-6"
      aria-label="New project"
      onSubmit={(event) => event.preventDefault()}
    >
      <div className="flex items-center justify-between">
        <h2 className="m-0 text-[20px] font-bold tracking-[-0.02em]">New project</h2>
        <button
          type="button"
          className="btn btn-glass btn-small btn-round !size-9"
          aria-label="Close"
          onClick={onDone}
        >
          <Icon name="close" size={16} />
        </button>
      </div>
      <div className="grid gap-4 md:grid-cols-2">
        <Field>
          <FieldLabel className="label">Name</FieldLabel>
          <Input
            required
            maxLength={120}
            value={name}
            onValueChange={(value) => setName(value)}
            placeholder="Website redesign"
            className="control"
          />
        </Field>
        <div>
          <span className="label" id="company-label">
            For
          </span>
          <Menu>
            <MenuTrigger
              className="control flex cursor-pointer items-center justify-between text-left"
              aria-labelledby="company-label"
            >
              <span className="truncate">{chosenLabel}</span>
              <Icon name="chevron" size={16} />
            </MenuTrigger>
            <MenuContent
              side="bottom"
              align="start"
              sideOffset={8}
              collisionPadding={16}
              className="glass glass-card z-20 max-h-[320px] min-w-[260px] overflow-y-auto !bg-[var(--bw-glass-solid)] p-1.5"
            >
              <MenuRadioGroup value={companyChoice} onValueChange={setCompanyChoice}>
                <MenuRadioItem closeOnSelect value={INTERNAL} className="menu-item">
                  Internal project
                </MenuRadioItem>
                {(companies.data ?? []).map((one) => (
                  <MenuRadioItem closeOnSelect key={one.id} value={one.id} className="menu-item">
                    {one.name}
                  </MenuRadioItem>
                ))}
                <MenuSeparator className="mx-2 my-1 h-px bg-[var(--bw-line)]" />
                <MenuRadioItem closeOnSelect value={NEW_COMPANY} className="menu-item">
                  <Icon name="plus" size={15} />
                  New company…
                </MenuRadioItem>
              </MenuRadioGroup>
            </MenuContent>
          </Menu>
        </div>
        {companyChoice === NEW_COMPANY && (
          <Field className="md:col-start-2">
            <FieldLabel className="label">Company name</FieldLabel>
            <Input
              required
              maxLength={120}
              value={companyName}
              onValueChange={(value) => setCompanyName(value)}
              placeholder="Oro Coffee"
              className="control"
            />
          </Field>
        )}
      </div>
      {error && (
        <p role="alert" className="field-error m-0">
          {error}
        </p>
      )}
      <div className="flex justify-end">
        <SubmitButton
          className="btn btn-accent"
          onSubmit={async () => {
            setError(null);
            try {
              let companyId: string | null = null;
              if (companyChoice === NEW_COMPANY) {
                companyId = (await client.company.create({ name: companyName.trim() })).id;
              } else if (companyChoice !== INTERNAL) {
                companyId = companyChoice;
              }
              const { id } = await client.project.create({ name: name.trim(), companyId });
              await queryClient.invalidateQueries();
              onDone();
              await navigate({ to: "/projects/$projectId", params: { projectId: id } });
            } catch {
              setError("Could not start the project. Try again.");
            }
          }}
        >
          Start project
        </SubmitButton>
      </div>
    </form>
  );
}
