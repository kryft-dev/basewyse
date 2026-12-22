import { ProgrammeAccessField, useProgrammes } from "./programmes.tsx";
// The pieces the clients list and a client's page share: the client's mark, what each client
// owes (from the open invoices), renaming with Undo, the row, the peek, and the line that adds a
// client.
import { useQuery, useQueryClient } from "@tanstack/react-query";
import type { QueryClient } from "@tanstack/react-query";
import { useRouteContext } from "@tanstack/react-router";
import type { AnyRouter } from "@tanstack/react-router";
import { forwardRef, useId, useImperativeHandle, useRef, useState } from "react";

import { messageOf } from "#/components/finance/common.tsx";
import { age, count, initials, money } from "#/lib/format.ts";
import type { ListRowProps } from "#/lib/keys/index.ts";
import { client, orpc } from "#/lib/orpc.ts";
import { can } from "#/lib/session.ts";
import { Button } from "#/ui/button.tsx";
import { Glyph } from "#/ui/icons.tsx";
import { Kbd } from "#/ui/kbd.tsx";
import { PropRow, Row } from "#/ui/list.tsx";
import { contextMenu } from "#/ui/menu.tsx";
import type { MenuEntry } from "#/ui/menu.tsx";
import { Peek } from "#/ui/pane.tsx";
import { toneOf } from "#/ui/people.tsx";
import { toast } from "#/ui/toast.tsx";

import type { Contact } from "./contacts.tsx";
import { ProjectGlyph, projectStatusWords, RenameField } from "./projects.tsx";

export type ClientRow = Awaited<ReturnType<typeof client.company.list>>[number];
export type ClientPage = Awaited<ReturnType<typeof client.company.get>>;

export const clientQuery = (id: string) => orpc.company.get.queryOptions({ input: { id } });

/** Where a client opens. */
export function openClient(router: AnyRouter, company: { id: string }) {
  void router.navigate({ to: "/clients/$companyId", params: { companyId: company.id } });
}

/** A client's mark: their initials on a soft rounded square, never a circle (people are round). */
export function ClientMark({ name, size = "sm" }: { name: string; size?: "sm" | "lg" }) {
  return (
    <span
      aria-hidden="true"
      data-tone={toneOf(name)}
      className={
        size === "lg"
          ? "bw-av inline-grid !size-12 flex-none place-items-center !rounded-[14px] !text-base !font-semibold"
          : "bw-av inline-grid !size-[18px] flex-none place-items-center !rounded-[6px] !text-[7.5px]"
      }
    >
      {initials(name)}
    </span>
  );
}

// ---- What they owe -------------------------------------------------------------------------------

export interface Owed {
  /** Still owed, per currency. */
  owed: Map<string, number>;
  /** The part past due, per currency. */
  late: Map<string, number>;
  /** How many open invoices are late. */
  lateCount: number;
}

/** Sums in several currencies, joined: "$4,800 + €900". Empty when there is nothing. */
export const sums = (map: ReadonlyMap<string, number>) =>
  [...map]
    .flatMap(([currency, minor]) => (minor === 0 ? [] : [money(minor, currency, { whole: true })]))
    .join(" + ");

/** What each client owes, by company id. Empty for those who do not see invoices. */
/** What each client owes, by company id; `pending` until the first answer, so "Nothing" is never a guess. */
export function useOwedByClient() {
  const { me } = useRouteContext({ from: "/_app" });
  const owed = useQuery({
    ...orpc.company.owed.queryOptions(),
    enabled: can(me, "invoice.view.project"),
    staleTime: 30_000,
  });
  const out = new Map<string, Owed>();
  for (const one of owed.data ?? []) {
    let entry = out.get(one.companyId);
    if (!entry) {
      entry = { owed: new Map(), late: new Map(), lateCount: 0 };
      out.set(one.companyId, entry);
    }
    entry.owed.set(one.currency, one.owedMinor);
    if (one.lateMinor > 0) {
      entry.late.set(one.currency, one.lateMinor);
    }
    entry.lateCount += one.lateCount;
  }
  return { owedBy: out, pending: owed.isPending && owed.fetchStatus !== "idle" };
}

/** A single number to order by: the largest owed amount in any currency. */
export const owedWeight = (owed: Owed | undefined) =>
  owed ? Math.max(0, ...owed.owed.values()) : 0;

// ---- Renaming ------------------------------------------------------------------------------------

function patchClientCaches(queryClient: QueryClient, id: string, name: string) {
  const keys = [orpc.company.key()];
  const saved = keys.flatMap((queryKey) => queryClient.getQueriesData({ queryKey }));
  queryClient.setQueriesData<Array<ClientRow>>({ queryKey: orpc.company.list.key() }, (data) =>
    data?.map((one) => (one.id === id ? { ...one, name } : one)),
  );
  queryClient.setQueriesData<ClientPage>({ queryKey: orpc.company.get.key() }, (data) =>
    data && data.id === id ? { ...data, name } : data,
  );
  return () => {
    for (const [key, data] of saved) {
      queryClient.setQueryData(key, data);
    }
  };
}

export function refreshClients(queryClient: QueryClient) {
  for (const queryKey of [orpc.company.key(), orpc.project.key(), orpc.party.key()]) {
    void queryClient.invalidateQueries({ queryKey }, { cancelRefetch: false });
  }
}

export interface ClientActions {
  mayManage: boolean;
  rename: (company: { id: string; name: string }, name: string) => void;
}

export function useClientActions(): ClientActions {
  const queryClient = useQueryClient();
  const { me } = useRouteContext({ from: "/_app" });
  const mayManage = can(me, "company.manage.all");
  return {
    mayManage,
    rename: (company, name) => {
      const next = name.trim();
      if (!mayManage || !next || next === company.name) {
        return;
      }
      const rollback = patchClientCaches(queryClient, company.id, next);
      client.party.update({ id: company.id, name: next }).then(
        () => {
          refreshClients(queryClient);
          toast({
            message: `Renamed to ${next}`,
            undo: async () => {
              patchClientCaches(queryClient, company.id, company.name);
              await client.party.update({ id: company.id, name: company.name });
              refreshClients(queryClient);
            },
          });
        },
        () => {
          rollback();
          toast({ message: `Couldn't rename ${company.name}.`, tone: "bad" });
        },
      );
    },
  };
}

// ---- Row and peek --------------------------------------------------------------------------------

/** One client: mark, name, running work, last activity, what they owe. */
export function ClientListRow({
  company,
  owed,
  rowProps,
  actions,
  menu,
  renaming,
  onRenamed,
  onRename,
}: {
  company: ClientRow;
  owed: Owed | undefined;
  rowProps: ListRowProps;
  actions: ClientActions;
  menu: () => Array<MenuEntry>;
  renaming: boolean;
  onRenamed: () => void;
  onRename: () => void;
}) {
  const late = owed && owed.lateCount > 0;
  return (
    <Row
      {...rowProps}
      data-client-id={company.id}
      onContextMenu={contextMenu(menu)}
      lead={<ClientMark name={company.name} />}
      title={
        renaming ? (
          <RenameField
            value={company.name}
            label="Client name"
            onDone={(name) => {
              onRenamed();
              if (name !== null) {
                actions.rename(company, name);
              }
            }}
          />
        ) : (
          company.name
        )
      }
      onRename={actions.mayManage ? onRename : undefined}
      sub={late ? `${count(owed.lateCount, "invoice")} late` : undefined}
      meta={
        <span className="inline-block w-[168px] text-right">
          {company.activeProjectCount > 0
            ? `${count(company.activeProjectCount, "active project")}`
            : company.projectCount > 0
              ? "Nothing running"
              : "No projects yet"}
        </span>
      }
      due={{ label: age(company.lastActivityAt), tone: "plain" }}
      dim={company.activeProjectCount === 0 && !owed}
      amount={
        <span
          className={`inline-block w-[210px] truncate max-md:w-auto ${late ? "text-bad" : ""}`}
          title={owed ? sums(owed.owed) : undefined}
        >
          {owed ? sums(owed.owed) : ""}
        </span>
      }
    />
  );
}

/** Space on a client row: who they are and their work, over the list. */
export function ClientPeek({
  companyId,
  owed,
  owedPending = false,
  onClose,
  onExpand,
}: {
  companyId: string;
  owed: Owed | undefined;
  owedPending?: boolean;
  onClose: () => void;
  onExpand: () => void;
}) {
  const page = useQuery(clientQuery(companyId)).data;
  const running = (page?.projects ?? []).filter((one) => one.status !== "done");
  const openDeals = (page?.deals ?? []).filter((one) => one.outcome === "open");
  return (
    <Peek title="Client" onClose={onClose} onExpand={onExpand}>
      {page ? (
        <>
          <div className="mt-1 mb-4 flex items-center gap-3">
            <ClientMark name={page.name} size="lg" />
            <div className="min-w-0">
              <h3 className="m-0 truncate text-lg leading-[1.3] font-semibold tracking-[-0.015em]">
                {page.name}
              </h3>
              <p className="m-0 text-sm text-muted">
                Client since{" "}
                {page.createdAt.toLocaleDateString("en-GB", { month: "short", year: "numeric" })}
              </p>
            </div>
          </div>
          <div className="mb-4">
            <PropRow label="Running">{count(running.length, "project")}</PropRow>
            <PropRow label="Owes" empty={owedPending ? "…" : "Nothing"}>
              {owed && (
                <span className={`font-mono ${owed.lateCount > 0 ? "text-bad" : ""}`}>
                  {sums(owed.owed)}
                </span>
              )}
            </PropRow>
            <PropRow label="Open deals" empty="None">
              {openDeals.length > 0 && count(openDeals.length, "deal")}
            </PropRow>
          </div>
          <h4 className="m-0 mb-1 text-sm font-semibold">
            Projects <span className="font-normal text-faint">{page.projects.length}</span>
          </h4>
          {page.projects.length === 0 ? (
            <p className="m-0 text-sm text-muted">No projects yet.</p>
          ) : (
            <ul className="m-0 list-none p-0">
              {page.projects.slice(0, 10).map((one) => (
                <li key={one.id} className="flex h-8 items-center gap-2 text-sm">
                  <ProjectGlyph status={one.status} />
                  <span className="truncate">{one.name}</span>
                  <span className="ml-auto flex-none text-faint">
                    {one.status === "active"
                      ? `${one.openTaskCount} open`
                      : projectStatusWords[one.status]}
                  </span>
                </li>
              ))}
            </ul>
          )}
        </>
      ) : (
        <div className="flex flex-col gap-3 pt-2" aria-busy="true">
          <span className="h-5 w-3/4 rounded-[8px] bg-tint" />
          <span className="h-3 w-full rounded-full bg-hover" />
        </div>
      )}
    </Peek>
  );
}

// ---- Adding a client -----------------------------------------------------------------------------

export interface NewClientHandle {
  focus: () => void;
}

/** One line that adds a client by name. Enter adds it and keeps the line; Esc leaves it. */
export const NewClientLine = forwardRef<NewClientHandle, { className?: string }>(
  function NewClientLine({ className }, ref) {
    const queryClient = useQueryClient();
    const input = useRef<HTMLInputElement>(null);
    const [text, setText] = useState("");
    const [pending, setPending] = useState(0);
    useImperativeHandle(ref, () => ({ focus: () => input.current?.focus() }), []);
    const add = () => {
      const name = text.trim();
      if (!name) {
        return;
      }
      setText("");
      setPending((n) => n + 1);
      client.company
        .create({ name })
        .then(
          () => {
            refreshClients(queryClient);
            toast(`Added ${name}`);
          },
          () => {
            setText((current) => current || name);
            toast({ message: `Couldn't add “${name}”. It's back in the box.`, tone: "bad" });
          },
        )
        .finally(() => setPending((n) => n - 1));
    };
    return (
      <label
        className={`group flex h-10 items-center gap-2.5 rounded-[12px] px-3 text-base text-muted transition-colors focus-within:bg-glass-strong focus-within:shadow-[var(--shadow-lift)] hover:bg-glass-hover ${className ?? ""}`}
      >
        <Glyph name="plus" size={14} className={pending > 0 ? "animate-pulse" : undefined} />
        <input
          ref={input}
          value={text}
          onChange={(event) => setText(event.target.value)}
          onKeyDown={(event) => {
            if (event.key === "Enter" && !event.nativeEvent.isComposing) {
              event.preventDefault();
              add();
            } else if (event.key === "Escape") {
              event.preventDefault();
              event.stopPropagation();
              setText("");
              input.current?.blur();
            }
          }}
          placeholder="Add a client…"
          aria-label="Add a client"
          maxLength={120}
          className="min-w-0 flex-1 border-0 bg-transparent p-0 font-[inherit] text-ink outline-none placeholder:text-faint"
        />
        {text.trim() && (
          <span className="flex items-center gap-1 text-xs text-faint">
            <Kbd>↵</Kbd> add
          </span>
        )}
      </label>
    );
  },
);

/** The invite form for a client's portal: an email and the client role they get. */
export function InviteToPortal({
  company,
  contacts,
  contact,
  onDone,
}: {
  company: { id: string; name: string };
  contacts: Array<Contact>;
  contact?: Contact;
  onDone: () => void;
}) {
  const queryClient = useQueryClient();
  const roles = useQuery(orpc.role.list.queryOptions());
  const programmes = useProgrammes(company.id);
  const [programmeIds, setProgrammeIds] = useState<Array<string> | null>(null);
  const clientRoles = (roles.data ?? []).filter((one) => one.client);
  const [roleId, setRoleId] = useState<string | null>(null);
  const [email, setEmail] = useState("");
  const contactSelectId = useId();
  const options = contacts.filter((one) => one.email);
  const [contactId, setContactId] = useState(contact?.id ?? "");
  const selected = options.find((one) => one.id === contactId);
  const [sending, setSending] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const chosen = roleId ?? clientRoles[0]?.id ?? null;

  const send = () => {
    if (!(selected || email.trim()) || !chosen || sending) {
      return;
    }
    setSending(true);
    setError(null);
    client.invitation
      .create({
        ...(selected ? { contactId: selected.id } : { email: email.trim() }),
        roleIds: [chosen],
        companyId: company.id,
        programmeIds,
      })
      .then(
        (made) => {
          void queryClient.invalidateQueries({ queryKey: orpc.invitation.key() });
          void queryClient.invalidateQueries({ queryKey: orpc.member.key() });
          toast(`Invite sent to ${made.email}`);
          onDone();
        },
        (error_: unknown) => {
          setSending(false);
          setError(messageOf(error_, "Couldn't send the invite. Check the address and try again."));
        },
      );
  };

  return (
    <form
      className="flex flex-col gap-4 px-5 pt-2 pb-5"
      onSubmit={(event) => {
        event.preventDefault();
        send();
      }}
    >
      <div>
        <h2 className="m-0 text-lg font-semibold">Invite to {company.name}’s portal</h2>
        <p className="mt-1 mb-0 text-sm text-muted">
          They sign in by email and get the access you choose here.
        </p>
      </div>
      {options.length > 0 && (
        <div className="flex min-w-0 flex-col gap-1.5 text-sm text-muted">
          <label htmlFor={contactSelectId}>Contact</label>
          <select
            id={contactSelectId}
            autoFocus
            value={contactId}
            onChange={(event) => setContactId(event.target.value)}
            className="bw-input"
          >
            <option value="">Enter an email address</option>
            {options.map((one) => (
              <option key={one.id} value={one.id}>
                {one.name} · {one.email}
              </option>
            ))}
          </select>
        </div>
      )}
      {!selected && (
        <label className="flex min-w-0 flex-col gap-1.5 text-sm text-muted">
          Email
          <input
            autoFocus={options.length === 0}
            type="email"
            required
            value={email}
            onChange={(event) => setEmail(event.target.value)}
            onKeyDown={(event) => {
              if (event.key === "Enter" && (event.metaKey || event.ctrlKey)) {
                event.preventDefault();
                if (event.currentTarget.reportValidity()) {
                  send();
                }
              }
            }}
            className="bw-input"
          />
        </label>
      )}
      {clientRoles.length > 1 && (
        <fieldset className="m-0 flex flex-col gap-1 border-0 p-0">
          <legend className="mb-1.5 text-sm text-muted">What they can do</legend>
          {clientRoles.map((role) => (
            <label key={role.id} className="flex cursor-pointer items-start gap-2 text-sm">
              <input
                type="radio"
                name="role"
                checked={chosen === role.id}
                onChange={() => setRoleId(role.id)}
                className="mt-0.5 accent-[var(--color-ink)]"
              />
              <span>
                <b className="font-medium">{role.name}</b>
                {role.description && <span className="text-muted"> · {role.description}</span>}
              </span>
            </label>
          ))}
        </fieldset>
      )}
      <ProgrammeAccessField
        programmes={programmes.data?.programmes ?? []}
        value={programmeIds}
        onChange={setProgrammeIds}
      />
      {programmes.isError && (
        <p role="alert" className="m-0 text-sm text-bad">
          Could not load programmes.
        </p>
      )}
      {error && (
        <p role="alert" className="m-0 text-sm text-bad">
          {error}
        </p>
      )}
      <div className="flex justify-end gap-2">
        <Button tone="quiet" keys="escape" onClick={onDone}>
          Cancel
        </Button>
        <Button tone="primary" icon="link" keys="mod+enter" submit disabled={!chosen || sending}>
          {sending ? "Sending…" : "Send invite"}
        </Button>
      </div>
    </form>
  );
}
