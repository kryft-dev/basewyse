import type { Programme } from "#/lib/programmes.ts";
import { useQuery, useQueryClient } from "@tanstack/react-query";
import { useNavigate, useRouteContext } from "@tanstack/react-router";
import { useId, useState } from "react";

import { FormDialog, TextField } from "#/components/finance/common.tsx";
import { client, orpc } from "#/lib/orpc.ts";
import { can } from "#/lib/session.ts";
import { Button } from "#/ui/button.tsx";

export function useProgrammes(companyId: string | null | undefined) {
  return useQuery({
    ...orpc.programme.list.queryOptions({ input: { companyId: companyId ?? "" } }),
    enabled: Boolean(companyId),
  });
}

export function ProgrammeField({
  programmes,
  value,
  onChange,
  className,
}: {
  programmes: ReadonlyArray<Programme>;
  value: string | null;
  onChange: (id: string | null) => void;
  className?: string;
}) {
  if (programmes.length === 0) {
    return null;
  }
  return (
    <label className={className ?? "flex min-w-0 flex-col gap-1 text-sm text-muted"}>
      Programme
      <select
        className="bw-input"
        value={value ?? ""}
        onChange={(event) => onChange(event.target.value || null)}
      >
        <option value="">No programme</option>
        {programmes.map((programme) => (
          <option key={programme.id} value={programme.id}>
            {programme.name}
          </option>
        ))}
      </select>
    </label>
  );
}

export function ProgrammeAccessField({
  programmes,
  value,
  onChange,
}: {
  programmes: ReadonlyArray<Programme>;
  value: ReadonlyArray<string> | null;
  onChange: (ids: Array<string> | null) => void;
}) {
  const name = useId();
  return (
    <fieldset className="m-0 flex flex-col gap-2 border-0 p-0">
      <legend className="mb-1.5 text-sm font-medium">Portal access</legend>
      <label className="flex items-start gap-2 text-sm">
        <input
          type="radio"
          name={name}
          className="mt-0.5 accent-[var(--color-ink)]"
          checked={value === null}
          onChange={() => onChange(null)}
        />
        Whole company, including future programmes
      </label>
      <label className="flex items-start gap-2 text-sm">
        <input
          type="radio"
          name={name}
          className="mt-0.5 accent-[var(--color-ink)]"
          checked={value !== null}
          onChange={() => onChange([])}
        />
        Selected programmes only
      </label>
      {value !== null && (
        <div className="flex max-h-52 flex-col gap-2 overflow-auto pl-6">
          {programmes.map((one) => (
            <label key={one.id} className="flex items-start gap-2 text-sm">
              <input
                type="checkbox"
                className="mt-0.5 accent-[var(--color-ink)]"
                checked={value.includes(one.id)}
                onChange={(event) =>
                  onChange(
                    event.target.checked ? [...value, one.id] : value.filter((id) => id !== one.id),
                  )
                }
              />
              {one.name}
            </label>
          ))}
          {value.length === 0 && <p className="m-0 text-sm text-muted">No programme access.</p>}
        </div>
      )}
    </fieldset>
  );
}

export function ClientProgrammes({ companyId }: { companyId: string }) {
  const { me } = useRouteContext({ from: "/_app" });
  const list = useProgrammes(companyId);
  const canManage = can(me, "company.manage.all");
  const canManageAccess = can(me, "roles.manage");
  const canStartChannel = can(me, "channel.create") && can(me, "project.view.all");
  const programmes = list.data?.programmes ?? [];
  const [editing, setEditing] = useState<Programme | "new" | null>(null);
  const [access, setAccess] = useState(false);
  const channels = useQuery({ ...orpc.channel.list.queryOptions(), enabled: canStartChannel });
  if (programmes.length === 0 && !canManage && !canManageAccess) {
    return null;
  }
  return (
    <section className="flex flex-col gap-2 border-b border-line px-4 py-3" aria-label="Programmes">
      <div className="flex flex-wrap items-center gap-2">
        <h2 className="m-0 mr-auto text-sm font-semibold">Programmes</h2>
        {canManageAccess && <Button onClick={() => setAccess(true)}>Manage portal access</Button>}
        {canManage && (
          <Button icon="plus" onClick={() => setEditing("new")}>
            New programme
          </Button>
        )}
      </div>
      {list.isError && <p className="m-0 text-sm text-bad">Could not load programmes.</p>}
      {programmes.length > 0 && (
        <ul className="m-0 flex list-none flex-col gap-1 p-0">
          {programmes.map((one) => (
            <li
              key={one.id}
              className="flex flex-wrap items-center gap-2 rounded-[12px] bg-glass-hover px-3 py-1.5"
            >
              <span className="mr-auto text-sm font-medium">{one.name}</span>
              {canManage && (
                <Button
                  tone="quiet"
                  aria-label={`Rename ${one.name}`}
                  onClick={() => setEditing(one)}
                >
                  Rename
                </Button>
              )}
              {canStartChannel && channels.data && (
                <ProgrammeChannel
                  programme={one}
                  channelId={
                    channels.data.channels.find(
                      (channel) => !channel.project && channel.programme?.id === one.id,
                    )?.id
                  }
                />
              )}
            </li>
          ))}
        </ul>
      )}
      {editing && (
        <ProgrammeEditor
          companyId={companyId}
          programme={editing === "new" ? null : editing}
          onClose={() => setEditing(null)}
        />
      )}
      {access && (
        <ProgrammeMembers
          companyId={companyId}
          programmes={programmes}
          onClose={() => setAccess(false)}
        />
      )}
    </section>
  );
}

function ProgrammeEditor({
  companyId,
  programme,
  onClose,
}: {
  companyId: string;
  programme: Programme | null;
  onClose: () => void;
}) {
  const queryClient = useQueryClient();
  const [name, setName] = useState(programme?.name ?? "");
  return (
    <FormDialog
      title={programme ? "Rename programme" : "New programme"}
      submit={programme ? "Save name" : "Create programme"}
      onClose={onClose}
      onSubmit={async () => {
        const trimmed = name.trim();
        if (!trimmed) {
          return "Enter a name for the programme.";
        }
        if (programme) {
          await client.programme.update({ id: programme.id, name: trimmed });
        } else {
          await client.programme.create({ companyId, name: trimmed });
        }
        await queryClient.invalidateQueries();
        onClose();
        return null;
      }}
    >
      <TextField label="Programme name" required value={name} maxLength={120} onChange={setName} />
    </FormDialog>
  );
}

function ProgrammeMembers({
  companyId,
  programmes,
  onClose,
}: {
  companyId: string;
  programmes: ReadonlyArray<Programme>;
  onClose: () => void;
}) {
  const queryClient = useQueryClient();
  const members = useQuery(orpc.programme.memberAccess.queryOptions({ input: { companyId } }));
  const [selected, setSelected] = useState<{
    id: string;
    programmeIds: Array<string> | null;
  } | null>(null);
  const list = members.data?.members ?? [];
  const member = list.find((one) => one.id === selected?.id);
  return (
    <FormDialog
      title="Manage portal access"
      submit="Save access"
      busy={!member || !selected}
      onClose={onClose}
      onSubmit={async () => {
        if (member && selected) {
          await client.programme.setMemberAccess({
            membershipId: member.id,
            programmeIds: selected.programmeIds,
          });
          await queryClient.invalidateQueries({ queryKey: orpc.programme.key() });
          onClose();
        }
        return null;
      }}
    >
      {members.isPending && (
        <p role="status" className="m-0 text-sm text-muted">
          Loading client members…
        </p>
      )}
      {members.isError && (
        <p role="alert" className="m-0 text-sm text-bad">
          Could not load client members.
        </p>
      )}
      {members.data && list.length === 0 && (
        <p className="m-0 text-sm text-muted">
          Invite someone to the client portal to manage their access.
        </p>
      )}
      {list.length > 0 && (
        <label className="flex flex-col gap-1 text-sm text-muted">
          Client member
          <select
            className="bw-input"
            value={selected?.id ?? ""}
            onChange={(event) => {
              const next = list.find((one) => one.id === event.target.value);
              setSelected(next ? { id: next.id, programmeIds: next.programmeIds } : null);
            }}
          >
            <option value="">Choose a client member</option>
            {list.map((one) => (
              <option key={one.id} value={one.id}>
                {one.name} · {one.email}
              </option>
            ))}
          </select>
        </label>
      )}
      {selected && (
        <ProgrammeAccessField
          programmes={programmes}
          value={selected.programmeIds}
          onChange={(programmeIds) => setSelected({ ...selected, programmeIds })}
        />
      )}
    </FormDialog>
  );
}

function ProgrammeChannel({ programme, channelId }: { programme: Programme; channelId?: string }) {
  const queryClient = useQueryClient();
  const navigate = useNavigate();
  const [creating, setCreating] = useState(false);
  return (
    <>
      <Button
        tone="quiet"
        onClick={() => {
          if (channelId) {
            void navigate({ to: "/channels/$channelId", params: { channelId } });
          } else {
            setCreating(true);
          }
        }}
      >
        {channelId ? "Open programme chat" : "Start programme chat"}
      </Button>
      {creating && (
        <FormDialog
          title="Start programme chat"
          sub={programme.name}
          submit="Start chat"
          onClose={() => setCreating(false)}
          onSubmit={async () => {
            const channel = await client.channel.createProgramme({ programmeId: programme.id });
            await queryClient.invalidateQueries({ queryKey: orpc.channel.key() });
            await navigate({ to: "/channels/$channelId", params: { channelId: channel.id } });
            return null;
          }}
        >
          <p className="m-0 text-sm text-muted">
            Client members with access to this programme can join the conversation.
          </p>
        </FormDialog>
      )}
    </>
  );
}
