import { useQueryClient } from "@tanstack/react-query";
import { useState } from "react";
import type { ReactNode } from "react";

import { formatDay } from "#/components/deals.tsx";
import { FormDialog, TextField } from "#/components/finance/common.tsx";
import { formatBytes, saveFile } from "#/components/production.tsx";
import { client, orpc } from "#/lib/orpc.ts";
import { Button } from "#/ui/button.tsx";
import { Glyph } from "#/ui/icons.tsx";
import { toast } from "#/ui/toast.tsx";

import { projectQuery } from "./projects.tsx";
import type { ProjectPage } from "./projects.tsx";

type PortalProject = Awaited<ReturnType<typeof client.portal.project>>;
type Milestone = PortalProject["milestones"][number];
type ProjectFile = PortalProject["files"][number];

const milestoneKinds = { completion: "Completion", billing: "Billing" } as const;
const fieldClass = "flex min-w-0 flex-col gap-1.5 text-sm text-muted";
const listClass = "m-0 flex list-none flex-col divide-y divide-line p-0";
const rowClass = "flex min-w-0 flex-wrap items-start gap-x-4 gap-y-2 py-3";

function useRefreshDelivery(id: string) {
  const queryClient = useQueryClient();
  return () =>
    Promise.all([
      queryClient.invalidateQueries({ queryKey: projectQuery(id).queryKey }),
      queryClient.invalidateQueries({
        queryKey: orpc.portal.project.queryOptions({ input: { id } }).queryKey,
      }),
    ]);
}

function sharingNote(project: ProjectPage) {
  if (project.deliveryUnderNda) {
    return "The NDA keeps this project’s milestones and files private to its members.";
  }
  if (!project.canShareDelivery) {
    return "Only projects with a company can share milestones and files in the portal.";
  }
}

function DeliverySection({
  title,
  action,
  children,
  portal = false,
}: {
  title: string;
  action?: ReactNode;
  children: ReactNode;
  portal?: boolean;
}) {
  return (
    <section
      aria-label={title}
      className={
        portal
          ? "glass glass-card flex min-w-0 flex-col gap-2 p-5"
          : "flex min-w-0 flex-col gap-2 rounded-[18px] bg-glass-hover p-4 shadow-[inset_0_0_0_1px_var(--color-line)]"
      }
    >
      <div className="flex flex-wrap items-center justify-between gap-2">
        <h2 className="m-0 text-[17px] font-semibold tracking-[-0.015em]">{title}</h2>
        {action}
      </div>
      {children}
    </section>
  );
}

function MilestoneRow({
  milestone,
  visibility,
  action,
}: {
  milestone: Milestone;
  visibility?: string;
  action?: ReactNode;
}) {
  const completed = Boolean(milestone.completedAt);
  return (
    <li className={rowClass}>
      <span
        className={`mt-0.5 inline-flex size-7 shrink-0 items-center justify-center rounded-full bg-tint ${completed ? "text-good" : "text-muted"}`}
      >
        <Glyph name={completed ? "check" : milestone.kind === "billing" ? "invoice" : "week"} />
      </span>
      <div className="min-w-[min(12rem,100%)] flex-1 [overflow-wrap:anywhere]">
        <p className="m-0 text-sm font-semibold">{milestone.title}</p>
        <p className="mt-0.5 mb-0 text-[13px] text-muted" suppressHydrationWarning>
          {[
            milestoneKinds[milestone.kind],
            completed ? "Completed" : "Open",
            milestone.dueOn ? `Due ${formatDay(milestone.dueOn)}` : null,
            visibility,
          ]
            .filter(Boolean)
            .join(" · ")}
        </p>
        {milestone.description && (
          <p className="mt-1 mb-0 text-sm whitespace-pre-wrap">{milestone.description}</p>
        )}
      </div>
      {action}
    </li>
  );
}

export function StaffProjectMilestones({ project }: { project: ProjectPage }) {
  const [editing, setEditing] = useState<Milestone | "new" | null>(null);
  const note = sharingNote(project);
  return (
    <DeliverySection
      title="Milestones"
      action={
        project.canManageMilestones && (
          <Button icon="plus" onClick={() => setEditing("new")}>
            New milestone
          </Button>
        )
      }
    >
      {note && project.milestones.length > 0 && <p className="m-0 text-sm text-muted">{note}</p>}
      {project.milestones.length === 0 ? (
        <p className="m-0 text-sm text-muted">No milestones yet.</p>
      ) : (
        <ul className={listClass}>
          {project.milestones.map((milestone) => (
            <MilestoneRow
              key={milestone.id}
              milestone={milestone}
              visibility={milestone.published && project.canShareDelivery ? "Published" : "Private"}
              action={
                project.canManageMilestones && (
                  <Button
                    tone="quiet"
                    aria-label={`Edit ${milestone.title}`}
                    onClick={() => setEditing(milestone)}
                  >
                    Edit
                  </Button>
                )
              }
            />
          ))}
        </ul>
      )}
      {editing && project.canManageMilestones && (
        <MilestoneDialog
          project={project}
          milestone={editing === "new" ? undefined : editing}
          close={() => setEditing(null)}
        />
      )}
    </DeliverySection>
  );
}

function MilestoneDialog({
  project,
  milestone,
  close,
}: {
  project: ProjectPage;
  milestone?: Milestone;
  close: () => void;
}) {
  const refresh = useRefreshDelivery(project.id);
  const [kind, setKind] = useState(milestone?.kind ?? "completion");
  const [title, setTitle] = useState(milestone?.title ?? "");
  const [description, setDescription] = useState(milestone?.description ?? "");
  const [dueOn, setDueOn] = useState(milestone?.dueOn ?? "");
  const [completed, setCompleted] = useState(Boolean(milestone?.completedAt));
  const [published, setPublished] = useState(milestone?.published ?? false);

  return (
    <FormDialog
      title={milestone ? "Edit milestone" : "New milestone"}
      sub={sharingNote(project)}
      onClose={close}
      submit={
        milestone
          ? "Save milestone"
          : project.canShareDelivery && published
            ? "Publish milestone"
            : "Create milestone"
      }
      busy={!title.trim()}
      onSubmit={async () => {
        const values = {
          kind,
          title: title.trim(),
          description: description.trim(),
          dueOn: dueOn || null,
          completed,
          published: project.canShareDelivery && published,
        };
        if (milestone) {
          await client.projectMilestone.update({
            id: milestone.id,
            kind: values.kind === milestone.kind ? undefined : values.kind,
            title: values.title === milestone.title ? undefined : values.title,
            description:
              values.description === milestone.description ? undefined : values.description,
            dueOn: values.dueOn === milestone.dueOn ? undefined : values.dueOn,
            completed:
              values.completed === Boolean(milestone.completedAt) ? undefined : values.completed,
            published: published === milestone.published ? undefined : values.published,
          });
        } else {
          await client.projectMilestone.create({ projectId: project.id, ...values });
        }
        await refresh();
        close();
        return null;
      }}
    >
      <TextField label="Title" value={title} onChange={setTitle} maxLength={200} required />
      <label className={fieldClass}>
        Kind
        <select
          className="bw-input"
          value={kind}
          onChange={(event) => setKind(event.target.value === "billing" ? "billing" : "completion")}
        >
          {Object.entries(milestoneKinds).map(([value, label]) => (
            <option key={value} value={value}>
              {label}
            </option>
          ))}
        </select>
      </label>
      <label className={fieldClass}>
        Description (optional)
        <textarea
          className="bw-input min-h-20"
          value={description}
          maxLength={5000}
          onChange={(event) => setDescription(event.target.value)}
        />
      </label>
      <TextField label="Due day (optional)" type="date" value={dueOn} onChange={setDueOn} />
      <label className="flex items-center gap-2 text-sm">
        <input
          type="checkbox"
          checked={completed}
          onChange={(event) => setCompleted(event.target.checked)}
        />
        Completed
      </label>
      {(project.canShareDelivery || milestone?.published) && (
        <label className="flex items-center gap-2 text-sm">
          <input
            type="checkbox"
            checked={published}
            onChange={(event) => setPublished(event.target.checked)}
          />
          {project.canShareDelivery
            ? "Publish in the portal"
            : "Keep portal publication when sharing resumes"}
        </label>
      )}
    </FormDialog>
  );
}

export function StaffProjectFiles({ project }: { project: ProjectPage }) {
  const [adding, setAdding] = useState(false);
  const refresh = useRefreshDelivery(project.id);
  const milestones = new Map(project.milestones.map((milestone) => [milestone.id, milestone]));
  const note = sharingNote(project);

  return (
    <DeliverySection
      title="Files"
      action={
        project.canUploadFiles && (
          <Button icon="plus" onClick={() => setAdding(true)}>
            Attach file
          </Button>
        )
      }
    >
      {note && <p className="m-0 text-sm text-muted">{note}</p>}
      {project.files.length === 0 ? (
        <p className="m-0 text-sm text-muted">No project files yet.</p>
      ) : (
        <ul className={listClass}>
          {project.files.map((file) => {
            const milestone = file.milestoneId ? milestones.get(file.milestoneId) : undefined;
            const sharingAllowed = project.canShareDelivery && (!milestone || milestone.published);
            return (
              <FileRow
                key={file.id}
                file={file}
                milestone={milestone?.title}
                visibility={
                  file.shared
                    ? sharingAllowed
                      ? "Shared with client"
                      : "Sharing paused"
                    : "Private"
                }
                download={() => client.projectFile.download({ id: file.id })}
                changeSharing={
                  project.canShareFiles && (file.shared || sharingAllowed)
                    ? async () => {
                        await client.projectFile.setShared({ id: file.id, shared: !file.shared });
                        await refresh();
                      }
                    : undefined
                }
              />
            );
          })}
        </ul>
      )}
      {adding && project.canUploadFiles && (
        <UploadDialog project={project} close={() => setAdding(false)} />
      )}
    </DeliverySection>
  );
}

function UploadDialog({ project, close }: { project: ProjectPage; close: () => void }) {
  const refresh = useRefreshDelivery(project.id);
  const [file, setFile] = useState<File | null>(null);
  const [milestoneId, setMilestoneId] = useState("");
  const [shared, setShared] = useState(false);
  const milestone = project.milestones.find((one) => one.id === milestoneId);
  const canShare =
    project.canShareFiles && project.canShareDelivery && (!milestone || milestone.published);

  return (
    <FormDialog
      title="Attach file"
      sub={sharingNote(project) ?? "Files are private until you share them in the portal."}
      onClose={close}
      submit="Attach file"
      busy={!file}
      onSubmit={async () => {
        if (!file) {
          return "Choose a file.";
        }
        await client.projectFile.upload({
          projectId: project.id,
          file,
          milestoneId: milestoneId || null,
          shared: canShare && shared,
        });
        await refresh();
        close();
        return null;
      }}
    >
      <label className={fieldClass}>
        File
        <input
          type="file"
          required
          className="bw-input"
          onChange={(event) => setFile(event.target.files?.[0] ?? null)}
        />
      </label>
      {project.milestones.length > 0 && (
        <label className={fieldClass}>
          Milestone (optional)
          <select
            className="bw-input"
            value={milestoneId}
            onChange={(event) => {
              setMilestoneId(event.target.value);
              setShared(false);
            }}
          >
            <option value="">No milestone</option>
            {project.milestones.map((one) => (
              <option key={one.id} value={one.id}>
                {one.title}
              </option>
            ))}
          </select>
        </label>
      )}
      {canShare ? (
        <label className="flex items-center gap-2 text-sm">
          <input
            type="checkbox"
            checked={shared}
            onChange={(event) => setShared(event.target.checked)}
          />
          Share in the portal
        </label>
      ) : (
        project.canShareDelivery &&
        project.canShareFiles &&
        milestone && (
          <p className="m-0 text-sm text-muted">Publish this milestone before sharing its files.</p>
        )
      )}
    </FormDialog>
  );
}

function FileRow({
  file,
  milestone,
  visibility,
  download,
  changeSharing,
}: {
  file: ProjectFile;
  milestone?: string;
  visibility?: string;
  download: () => Promise<File>;
  changeSharing?: () => Promise<void>;
}) {
  const [working, setWorking] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const action = async (run: () => Promise<void>, failure: string) => {
    setWorking(true);
    setError(null);
    try {
      await run();
    } catch {
      setError(failure);
    } finally {
      setWorking(false);
    }
  };

  return (
    <li className={rowClass}>
      <span className="mt-0.5 inline-flex size-7 shrink-0 items-center justify-center rounded-full bg-tint text-muted">
        <Glyph name="document" />
      </span>
      <div className="min-w-[min(12rem,100%)] flex-1 [overflow-wrap:anywhere]">
        <p className="m-0 text-sm font-semibold">{file.fileName}</p>
        <p className="mt-0.5 mb-0 text-[13px] text-muted">
          {[milestone, formatBytes(file.sizeBytes), visibility].filter(Boolean).join(" · ")}
        </p>
        {error && (
          <p className="mt-1 mb-0 text-sm text-bad" role="alert">
            {error}
          </p>
        )}
      </div>
      <div className="flex flex-wrap items-center gap-1.5">
        <Button
          tone="quiet"
          icon="arrowDown"
          aria-label={`Download ${file.fileName}`}
          disabled={working}
          onClick={() =>
            void action(
              async () => saveFile(await download(), file.fileName),
              "Couldn’t download this file. Refresh the project and try again.",
            )
          }
        >
          Download
        </Button>
        {changeSharing && (
          <Button
            disabled={working}
            aria-label={`${file.shared ? "Revoke sharing for" : "Share"} ${file.fileName}`}
            onClick={() =>
              void action(async () => {
                await changeSharing();
                toast(file.shared ? "File sharing revoked" : "File shared in the portal");
              }, "Couldn’t change file sharing. Try again.")
            }
          >
            {file.shared ? "Revoke sharing" : "Share"}
          </Button>
        )}
      </div>
    </li>
  );
}

export function PortalProjectSharing({
  project,
}: {
  project: Pick<PortalProject, "milestones" | "files">;
}) {
  const milestones = new Map(
    project.milestones.map((milestone) => [milestone.id, milestone.title]),
  );
  return (
    <>
      {project.milestones.length > 0 && (
        <DeliverySection title="Milestones" portal>
          <ul className={listClass}>
            {project.milestones.map((milestone) => (
              <MilestoneRow key={milestone.id} milestone={milestone} />
            ))}
          </ul>
        </DeliverySection>
      )}
      {project.files.length > 0 && (
        <DeliverySection title="Shared files" portal>
          <ul className={listClass}>
            {project.files.map((file) => (
              <FileRow
                key={file.id}
                file={file}
                milestone={file.milestoneId ? milestones.get(file.milestoneId) : undefined}
                download={() => client.portal.projectFile({ id: file.id })}
              />
            ))}
          </ul>
        </DeliverySection>
      )}
    </>
  );
}
