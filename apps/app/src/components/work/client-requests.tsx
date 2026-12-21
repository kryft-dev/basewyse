import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { useState } from "react";

import { FormDialog, TextField } from "#/components/finance/common.tsx";
import { clientRequestAnchor, refreshClientRequests } from "#/lib/client-requests.ts";
import type { ClientRequest, PortalClientRequest } from "#/lib/client-requests.ts";
import { age, dueDay, parseDay } from "#/lib/format.ts";
import { client, orpc } from "#/lib/orpc.ts";
import { Button } from "#/ui/button.tsx";
import { Status } from "#/ui/status.tsx";
import { toast } from "#/ui/toast.tsx";

const DAY = new Intl.DateTimeFormat("en-GB", { dateStyle: "medium" });
const MOMENT = new Intl.DateTimeFormat("en-GB", { dateStyle: "medium", timeStyle: "short" });

export function ClientRequests({
  companyId,
  projectId,
  requests,
  canCreate,
}: {
  companyId: string;
  projectId?: string;
  requests: ReadonlyArray<ClientRequest>;
  canCreate: boolean;
}) {
  const [creating, setCreating] = useState(false);
  if (requests.length === 0 && !canCreate) {
    return null;
  }
  return (
    <section aria-label="Waiting on the client" className="flex flex-col gap-3">
      <div className="flex flex-wrap items-center justify-between gap-2">
        <h2 className="m-0 text-sm font-semibold">Waiting on the client</h2>
        {canCreate && (
          <Button icon="plus" onClick={() => setCreating(true)}>
            New request
          </Button>
        )}
      </div>
      {requests.length > 0 ? (
        <ul className="glass glass-card m-0 list-none divide-y divide-line p-0">
          {requests.map((request) => (
            <li
              key={request.id}
              id={clientRequestAnchor(request.id)}
              className="scroll-m-4 px-4 py-3 target:bg-hover"
            >
              <StaffClientRequest request={request} showProject={!projectId} />
            </li>
          ))}
        </ul>
      ) : (
        <p className="m-0 text-sm text-muted">No outstanding client requests.</p>
      )}
      {creating && (
        <NewClientRequest
          companyId={companyId}
          projectId={projectId}
          onClose={() => setCreating(false)}
        />
      )}
    </section>
  );
}

export function ProjectClientRequests({
  companyId,
  ...props
}: {
  companyId: string | null;
  projectId: string;
  requests: ReadonlyArray<ClientRequest>;
  canCreate: boolean;
}) {
  return companyId ? <ClientRequests companyId={companyId} {...props} /> : null;
}

function NewClientRequest({
  companyId,
  projectId,
  onClose,
}: {
  companyId: string;
  projectId?: string;
  onClose: () => void;
}) {
  const queryClient = useQueryClient();
  const contacts = useQuery(
    orpc.clientRequest.contacts.queryOptions({ input: { companyId, projectId } }),
  );
  const [contactId, setContactId] = useState("");
  const [title, setTitle] = useState("");
  const [dueOn, setDueOn] = useState("");
  const [description, setDescription] = useState("");
  const [privateNotes, setPrivateNotes] = useState("");
  const selectedContact = contacts.data?.find((one) => one.id === contactId);
  return (
    <FormDialog
      title="New client request"
      submit="Create request"
      busy={!selectedContact || !title.trim() || contacts.isError}
      onClose={onClose}
      onSubmit={async () => {
        if (!selectedContact || !title.trim()) {
          return "Choose a client contact and enter a request title.";
        }
        await client.clientRequest.create({
          companyId,
          projectId,
          contactId: selectedContact.id,
          title: title.trim(),
          description: description.trim(),
          privateNotes: privateNotes.trim(),
          dueOn: dueOn || null,
        });
        void refreshClientRequests(queryClient);
        toast("Client request created");
        onClose();
        return null;
      }}
    >
      <TextField label="Request title" value={title} onChange={setTitle} maxLength={200} required />
      <label className="flex min-w-0 flex-col gap-1.5 text-sm text-muted">
        Client contact
        <select
          className="bw-input"
          value={contactId}
          onChange={(event) => setContactId(event.target.value)}
          disabled={!contacts.data?.length}
          required
        >
          <option value="">{contacts.isPending ? "Loading contacts…" : "Choose a contact"}</option>
          {contacts.data?.map((one) => (
            <option key={one.id} value={one.id}>
              {one.name}
            </option>
          ))}
        </select>
      </label>
      {contacts.isError ? (
        <p className="m-0 text-sm text-bad" role="alert">
          Couldn’t load eligible contacts.{" "}
          <button
            type="button"
            className="cursor-pointer border-0 bg-transparent p-0 text-inherit underline"
            onClick={() => void contacts.refetch()}
          >
            Try again
          </button>
        </p>
      ) : (
        contacts.data?.length === 0 && (
          <p className="m-0 text-sm text-muted">
            A contact needs portal access here before you can assign them a request.
          </p>
        )
      )}
      <TextField label="Due date" type="date" value={dueOn} onChange={setDueOn} />
      <label className="flex flex-col gap-1.5 text-sm text-muted">
        Details for the client
        <textarea
          className="bw-field resize-y"
          rows={2}
          maxLength={5000}
          value={description}
          onChange={(event) => setDescription(event.target.value)}
        />
      </label>
      <label className="flex flex-col gap-1.5 text-sm text-muted">
        Private notes
        <textarea
          className="bw-field resize-y"
          rows={2}
          maxLength={5000}
          value={privateNotes}
          onChange={(event) => setPrivateNotes(event.target.value)}
        />
      </label>
    </FormDialog>
  );
}

function RequestTiming({
  request,
}: {
  request: Pick<PortalClientRequest, "dueOn" | "createdAt" | "status">;
}) {
  const due = dueDay(request.dueOn, { closed: request.status === "resolved" });
  const elapsed = age(request.createdAt);
  const when =
    elapsed === "now"
      ? "just now"
      : /^\d+[mhdw]$/.test(elapsed)
        ? `${elapsed} ago`
        : `on ${elapsed}`;
  return (
    <>
      <time dateTime={request.createdAt.toISOString()} title={MOMENT.format(request.createdAt)}>
        Added {when}
      </time>
      {request.dueOn && (
        <time dateTime={request.dueOn} className={due.tone === "late" ? "text-bad" : undefined}>
          Due {DAY.format(parseDay(request.dueOn))}
          {due.tone === "late" && ` (${due.label})`}
        </time>
      )}
    </>
  );
}

const REMINDER_WORDS: Record<ClientRequest["reminders"][number]["status"], string> = {
  queued: "Queued",
  sending: "Sending",
  sent: "Sent",
  failed: "Failed",
  unconfirmed: "Delivery unconfirmed",
  skipped: "Skipped",
};

export function ClientRequestRemind({ id, disabled }: { id: string; disabled?: boolean }) {
  const queryClient = useQueryClient();
  const remind = useMutation({
    mutationFn: () => client.clientRequest.remind({ id }),
    onSuccess: (reminder) => {
      toast(
        reminder.deduplicated ? "A reminder was already recorded today" : "Client reminder queued",
      );
    },
    onError: () => toast({ message: "Couldn’t send the reminder.", tone: "bad" }),
    onSettled: () => refreshClientRequests(queryClient),
  });
  return (
    <Button
      tone="quiet"
      icon="clock"
      disabled={disabled || remind.isPending}
      onClick={() => remind.mutate()}
    >
      {remind.isPending ? "Reminding…" : "Remind"}
    </Button>
  );
}

export function useResolveClientRequest() {
  const queryClient = useQueryClient();
  return useMutation({
    mutationFn: (id: string) => client.clientRequest.resolve({ id }),
    onSuccess: () => toast("Client request resolved"),
    onError: () => toast({ message: "Couldn’t resolve the client request.", tone: "bad" }),
    onSettled: () => refreshClientRequests(queryClient),
  });
}

export function StaffClientRequest({
  request,
  showProject = true,
}: {
  request: ClientRequest;
  showProject?: boolean;
}) {
  const resolve = useResolveClientRequest();
  return (
    <>
      <div className="flex flex-wrap items-start justify-between gap-2">
        <div className="min-w-0 flex-1">
          <h3 className="m-0 flex items-start gap-2 text-base font-semibold break-words">
            <span className="mt-1 shrink-0">
              <Status status={request.status === "open" ? "waiting" : "done"} />
            </span>
            <span className="min-w-0">{request.title}</span>
          </h3>
          <div className="mt-1 flex flex-wrap gap-x-3 gap-y-0.5 pl-[22px] text-xs text-muted">
            <span>Assigned to {request.contact.name}</span>
            {showProject && request.project && <span>{request.project.name}</span>}
            <RequestTiming request={request} />
            {request.resolvedAt && <span>Resolved {DAY.format(request.resolvedAt)}</span>}
          </div>
        </div>
        {request.status === "open" && request.canManage && (
          <div className="flex flex-wrap items-center gap-1">
            <ClientRequestRemind id={request.id} disabled={resolve.isPending} />
            <Button
              tone="quiet"
              icon="check"
              disabled={resolve.isPending}
              onClick={() => resolve.mutate(request.id)}
            >
              {resolve.isPending ? "Resolving…" : "Mark resolved"}
            </Button>
          </div>
        )}
      </div>
      {request.description && (
        <p className="m-0 mt-2 pl-[22px] text-sm break-words whitespace-pre-wrap text-muted">
          {request.description}
        </p>
      )}
      <details className="mt-2 pl-[22px] text-sm text-muted">
        <summary className="w-fit cursor-pointer hover:text-ink">
          {request.privateNotes ? "Private notes and reminders" : "Reminders"}
          {request.reminders.length > 0 && ` (${request.reminders.length})`}
        </summary>
        {request.privateNotes && (
          <div className="mt-2 rounded-[12px] bg-hover px-3 py-2">
            <p className="m-0 text-xs font-semibold">Private notes</p>
            <p className="m-0 mt-1 break-words whitespace-pre-wrap">{request.privateNotes}</p>
          </div>
        )}
        {request.reminders.length > 0 ? (
          <ul aria-label="Reminder history" className="m-0 mt-2 list-none space-y-1 p-0">
            {request.reminders.map((reminder) => (
              <li key={reminder.id} className="flex flex-wrap gap-x-2">
                <span>{REMINDER_WORDS[reminder.status]}</span>
                <time dateTime={(reminder.sentAt ?? reminder.createdAt).toISOString()}>
                  {MOMENT.format(reminder.sentAt ?? reminder.createdAt)}
                </time>
              </li>
            ))}
          </ul>
        ) : (
          <p className="m-0 mt-2">No reminders yet.</p>
        )}
      </details>
    </>
  );
}

function PortalRequest({
  request,
  showProject,
}: {
  request: PortalClientRequest;
  showProject?: boolean;
}) {
  const queryClient = useQueryClient();
  const resolve = useMutation({
    mutationFn: () => client.portal.requests.resolve({ id: request.id }),
    onSettled: () => refreshClientRequests(queryClient),
  });
  return (
    <li className="flex flex-wrap items-start justify-between gap-2 px-2 py-3">
      <div className="min-w-0 flex-1">
        <h3 className="m-0 flex items-start gap-2 text-[15px] font-semibold">
          <span className="mt-1 shrink-0">
            <Status status="waiting" label="Open request" />
          </span>
          <span className="min-w-0 break-words">{request.title}</span>
        </h3>
        <div className="mt-1 flex flex-wrap gap-x-3 gap-y-0.5 pl-[22px] text-[13px] text-muted">
          {showProject && request.project && <span>{request.project.name}</span>}
          <RequestTiming request={request} />
        </div>
        {request.description && (
          <p className="m-0 mt-2 pl-[22px] text-[14px] break-words whitespace-pre-wrap text-muted">
            {request.description}
          </p>
        )}
        {resolve.isError && (
          <p className="m-0 mt-2 pl-[22px] text-sm text-bad" role="alert">
            Couldn’t mark this request complete. Try again.
          </p>
        )}
      </div>
      <Button icon="check" disabled={resolve.isPending} onClick={() => resolve.mutate()}>
        {resolve.isPending ? "Completing…" : "Mark complete"}
      </Button>
    </li>
  );
}

export function PortalClientRequestList({
  requests,
  showProject,
}: {
  requests: ReadonlyArray<PortalClientRequest>;
  showProject?: boolean;
}) {
  return (
    <ul aria-label="Client requests" className="m-0 list-none divide-y divide-line p-0">
      {requests.map((request) => (
        <PortalRequest key={request.id} request={request} showProject={showProject} />
      ))}
    </ul>
  );
}

export function PortalProjectClientRequests({
  requests,
}: {
  requests: ReadonlyArray<PortalClientRequest>;
}) {
  return requests.length > 0 ? (
    <section aria-label="Waiting on you" className="glass glass-card flex flex-col gap-2 p-5">
      <h2 className="m-0 text-[17px] font-bold">Waiting on you</h2>
      <PortalClientRequestList requests={requests} />
    </section>
  ) : null;
}
