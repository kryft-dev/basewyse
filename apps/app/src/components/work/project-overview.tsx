import { useMutation, useQueryClient } from "@tanstack/react-query";
import { Link } from "@tanstack/react-router";
import { useState } from "react";
import type { ReactNode } from "react";

import { formatFullDay } from "#/components/money.tsx";
import { Pill, StageTrack } from "#/components/production.tsx";
import { client, orpc } from "#/lib/orpc.ts";
import { Button } from "#/ui/button.tsx";
import { toast } from "#/ui/toast.tsx";

import { PROJECT_TYPES, projectTypeWords, refreshProjects } from "./projects.tsx";
import type { ProjectPage } from "./projects.tsx";

type Health = ProjectPage["updates"][number]["health"];
const healthOptions = ["on_track", "at_risk", "off_track"] as const;
const healthWords: Record<Health, string> = {
  on_track: "On track",
  at_risk: "At risk",
  off_track: "Off track",
};
const healthTone = { on_track: "good", at_risk: "wait", off_track: "bad" } as const;
const formatUpdateDate = new Intl.DateTimeFormat("en-GB", {
  day: "numeric",
  month: "short",
  year: "numeric",
});
const links = {
  general: [],
  website: [
    { field: "websiteStagingUrl", label: "Staging" },
    { field: "websiteProductionUrl", label: "Production" },
  ],
  mobile: [
    { field: "mobileBetaUrl", label: "Beta build" },
    { field: "mobileStoreUrl", label: "App store" },
  ],
  video: [],
} as const;

const errorMessage = (error: unknown) =>
  error instanceof Error ? error.message : "Something went wrong. Try again.";
const nullableField = (fields: FormData, key: string) =>
  String(fields.get(key) ?? "").trim() || null;

export function ProjectHealth({ health }: { health?: Health | null }) {
  return health ? (
    <Pill tone={healthTone[health]}>{healthWords[health]}</Pill>
  ) : (
    <Pill>Health not set</Pill>
  );
}

export function ProjectOverviewDetails({
  project,
  canManage,
  canViewProduction,
}: {
  project: ProjectPage;
  canManage: boolean;
  canViewProduction: boolean;
}) {
  const projectLinks = links[project.type];
  return (
    <>
      <ProjectUpdates project={project} canManage={canManage} />
      {projectLinks.length > 0 && (
        <Panel title={project.type === "website" ? "Website environments" : "Mobile app releases"}>
          <dl className="m-0 grid gap-3 text-sm sm:grid-cols-2">
            {projectLinks.map(({ field, label }) => (
              <div key={field} className="min-w-0">
                <dt className="font-medium text-muted">{label}</dt>
                <dd className="m-0 mt-1 [overflow-wrap:anywhere]">
                  {project[field] ? (
                    <a href={project[field]} target="_blank" rel="noreferrer" className="text-ink">
                      {project[field]}
                    </a>
                  ) : (
                    <span className="text-muted">No link</span>
                  )}
                </dd>
              </div>
            ))}
          </dl>
        </Panel>
      )}
      {project.type === "video" && canViewProduction && (
        <VideoOverview project={project} canManage={canManage} />
      )}
    </>
  );
}

function VideoOverview({ project, canManage }: { project: ProjectPage; canManage: boolean }) {
  const queryClient = useQueryClient();
  const start = useMutation({
    mutationFn: () => client.production.create({ projectId: project.id }),
    onSuccess: () =>
      queryClient.invalidateQueries({
        queryKey: orpc.project.get.key({ input: { id: project.id } }),
      }),
  });
  return (
    <Panel
      title="Video production"
      action={
        project.production ? (
          <Link to="/production/$projectId" params={{ projectId: project.id }} className="bw-btn">
            Open production and reviews
          </Link>
        ) : canManage ? (
          <Button onClick={() => start.mutate()} disabled={start.isPending}>
            {start.isPending ? "Starting…" : "Start production"}
          </Button>
        ) : null
      }
    >
      {project.production ? (
        <>
          <StageTrack stage={project.production.stage} />
          {project.production.dueOn && (
            <p className="m-0 mt-3 text-sm text-muted">
              Production due {formatFullDay(project.production.dueOn)}
            </p>
          )}
        </>
      ) : (
        <p className="m-0 text-sm text-muted">No production stage or reviews yet.</p>
      )}
      {start.isError && (
        <p className="m-0 mt-2 text-sm text-bad" role="alert">
          {errorMessage(start.error)}
        </p>
      )}
    </Panel>
  );
}

function ProjectUpdates({ project, canManage }: { project: ProjectPage; canManage: boolean }) {
  const queryClient = useQueryClient();
  const [composing, setComposing] = useState(false);
  const [latest, ...earlier] = project.updates;
  const add = useMutation({
    mutationFn: (input: { health: Health; body: string }) =>
      client.project.addUpdate({ id: project.id, ...input }),
    onSuccess: async () => {
      await queryClient.invalidateQueries({
        queryKey: orpc.project.get.key({ input: { id: project.id } }),
      });
      setComposing(false);
      toast("Posted project update");
    },
  });

  return (
    <Panel
      title="Project updates"
      action={
        canManage &&
        !composing && (
          <Button
            icon="plus"
            onClick={() => {
              add.reset();
              setComposing(true);
            }}
          >
            New update
          </Button>
        )
      }
    >
      {composing && canManage && (
        <form
          className="mb-4 grid gap-3"
          onSubmit={(event) => {
            event.preventDefault();
            const fields = new FormData(event.currentTarget);
            const health = healthOptions.find((value) => value === fields.get("health"));
            const body = String(fields.get("body")).trim();
            if (health && body && !add.isPending) {
              add.mutate({ health, body });
            }
          }}
        >
          <label className="grid max-w-56 gap-1 text-sm font-medium">
            Health
            <select name="health" defaultValue={latest?.health ?? "on_track"} className="bw-input">
              {healthOptions.map((value) => (
                <option key={value} value={value}>
                  {healthWords[value]}
                </option>
              ))}
            </select>
          </label>
          <label className="grid gap-1 text-sm font-medium">
            Written update
            <textarea
              name="body"
              required
              maxLength={20_000}
              rows={3}
              className="bw-input resize-y"
            />
          </label>
          {add.isError && (
            <p role="alert" className="m-0 text-sm text-bad">
              {errorMessage(add.error)}
            </p>
          )}
          <div className="flex gap-2">
            <Button submit tone="primary" disabled={add.isPending}>
              {add.isPending ? "Posting…" : "Post update"}
            </Button>
            <Button disabled={add.isPending} onClick={() => setComposing(false)}>
              Cancel
            </Button>
          </div>
        </form>
      )}
      {latest ? (
        <Update update={latest} />
      ) : (
        <p className="m-0 text-sm text-muted">No written updates yet.</p>
      )}
      {earlier.length > 0 && (
        <details className="mt-3 border-t border-line pt-3 text-sm">
          <summary className="cursor-pointer font-medium">
            Earlier updates ({earlier.length})
          </summary>
          <ol className="m-0 mt-3 grid list-none gap-3 p-0">
            {earlier.map((update) => (
              <li key={update.id} className="border-t border-line pt-3">
                <Update update={update} />
              </li>
            ))}
          </ol>
        </details>
      )}
    </Panel>
  );
}

function Update({ update }: { update: ProjectPage["updates"][number] }) {
  return (
    <div className="grid gap-2">
      <div className="flex flex-wrap items-center gap-x-2 gap-y-1 text-sm text-muted">
        <ProjectHealth health={update.health} />
        <time dateTime={update.createdAt.toISOString()}>
          {formatUpdateDate.format(update.createdAt)}
        </time>
        {update.author && <span>· {update.author.name}</span>}
      </div>
      <p className="m-0 text-sm leading-relaxed whitespace-pre-wrap [overflow-wrap:anywhere]">
        {update.body}
      </p>
    </div>
  );
}

export function ProjectSettings({ project }: { project: ProjectPage }) {
  const queryClient = useQueryClient();
  const [type, setType] = useState(project.type);
  const details = useMutation({
    mutationFn: (input: Parameters<typeof client.project.update>[0]) =>
      client.project.update(input),
    onSuccess: () => {
      refreshProjects(queryClient);
      toast("Project settings saved");
    },
  });
  const disclosure = useMutation({
    mutationFn: (clientTeamVisible: boolean) =>
      client.project.update({ id: project.id, clientTeamVisible }),
    onSuccess: async () => {
      await queryClient.invalidateQueries({
        queryKey: orpc.project.get.key({ input: { id: project.id } }),
      });
      void queryClient.invalidateQueries({ queryKey: orpc.portal.key() });
    },
  });
  return (
    <div className="grid gap-4 px-[30px] pb-10 max-md:px-4">
      <Panel title="Project details">
        <form
          className="grid gap-3"
          onSubmit={(event) => {
            event.preventDefault();
            const fields = new FormData(event.currentTarget);
            details.mutate({
              id: project.id,
              type,
              leadId: nullableField(fields, "leadId"),
              startedOn: nullableField(fields, "startedOn"),
              dueOn: nullableField(fields, "dueOn"),
              ...Object.fromEntries(
                links[type].map(({ field }) => [field, nullableField(fields, field)]),
              ),
            });
          }}
        >
          <div className="grid gap-3 sm:grid-cols-2">
            <label className="grid min-w-0 gap-1 text-sm font-medium">
              Project type
              <select
                value={type}
                onChange={(event) => {
                  const value = PROJECT_TYPES.find((one) => one === event.currentTarget.value);
                  if (value) {
                    setType(value);
                  }
                }}
                className="bw-input"
              >
                {PROJECT_TYPES.map((value) => (
                  <option key={value} value={value}>
                    {projectTypeWords[value]}
                  </option>
                ))}
              </select>
            </label>
            <label className="grid min-w-0 gap-1 text-sm font-medium">
              Project lead
              <select name="leadId" defaultValue={project.leadId ?? ""} className="bw-input">
                <option value="">No lead</option>
                {project.members.map((member) => (
                  <option key={member.id} value={member.id}>
                    {member.name}
                  </option>
                ))}
              </select>
            </label>
            {(
              [
                { name: "startedOn", label: "Start date" },
                { name: "dueOn", label: "Due date" },
              ] as const
            ).map(({ name, label }) => (
              <label key={name} className="grid min-w-0 gap-1 text-sm font-medium">
                {label}
                <input
                  type="date"
                  name={name}
                  defaultValue={project[name] ?? ""}
                  className="bw-input"
                />
              </label>
            ))}
            {links[type].map(({ field: name, label }) => (
              <label key={name} className="grid min-w-0 gap-1 text-sm font-medium">
                {label} URL
                <input
                  type="url"
                  name={name}
                  defaultValue={project[name] ?? ""}
                  className="bw-input min-w-0"
                  placeholder="https://"
                />
              </label>
            ))}
          </div>
          {details.isError && (
            <p role="alert" className="m-0 text-sm text-bad">
              {errorMessage(details.error)}
            </p>
          )}
          <div>
            <Button submit tone="primary" disabled={details.isPending}>
              {details.isPending ? "Saving…" : "Save details"}
            </Button>
          </div>
        </form>
      </Panel>
      {project.company && (
        <Panel title="Client portal">
          <label className="flex w-fit cursor-pointer items-center gap-2 text-sm font-medium">
            <input
              type="checkbox"
              role="switch"
              checked={disclosure.isPending ? disclosure.variables : project.clientTeamVisible}
              disabled={disclosure.isPending}
              onChange={(event) => disclosure.mutate(event.currentTarget.checked)}
              aria-describedby="project-team-disclosure"
              className="size-4 accent-ink"
            />
            Client sees the team
          </label>
          <p id="project-team-disclosure" className="m-0 mt-1 text-sm text-muted">
            Show project team names in the client portal.
          </p>
          {disclosure.isError && (
            <p role="alert" className="m-0 mt-2 text-sm text-bad">
              {errorMessage(disclosure.error)}
            </p>
          )}
        </Panel>
      )}
    </div>
  );
}

function Panel({
  title,
  action,
  children,
}: {
  title: string;
  action?: ReactNode;
  children: ReactNode;
}) {
  return (
    <section
      aria-label={title}
      className="rounded-[18px] bg-glass-hover p-4 shadow-[inset_0_0_0_1px_var(--color-line)]"
    >
      <div className="mb-3 flex flex-wrap items-center justify-between gap-2">
        <h2 className="m-0 text-base font-semibold">{title}</h2>
        {action}
      </div>
      {children}
    </section>
  );
}
