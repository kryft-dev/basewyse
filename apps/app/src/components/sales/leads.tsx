// Leads (CONTEXT.md, Lead): companies a rep may write to, ticked off against the workspace's
// qualification checks and made deals once they pass. This module holds what the leads list, a
// lead's page and its peek share: words and glyphs, the actions with their keys and menus, and
// the dialogs that set a lead aside, make it a deal and add a new one.
import { useQuery, useQueryClient } from "@tanstack/react-query";
import type { QueryClient } from "@tanstack/react-query";
import { useRouteContext, useRouter } from "@tanstack/react-router";
import { useState } from "react";
import type { ReactNode } from "react";

import {
  ChoiceField,
  CURRENCIES,
  FormDialog,
  messageOf,
  TextField,
  toMinor,
} from "#/components/finance/common.tsx";
import { refreshDeals } from "#/components/sales/deals.tsx";
import { touchWords } from "#/components/sales/touches.tsx";
import { age, count } from "#/lib/format.ts";
import { useKeys } from "#/lib/keys/index.ts";
import type { KeyScope } from "#/lib/keys/index.ts";
import { client, orpc } from "#/lib/orpc.ts";
import { can } from "#/lib/session.ts";
import { Button } from "#/ui/button.tsx";
import type { Anchor } from "#/ui/floating.tsx";
import { Glyph } from "#/ui/icons.tsx";
import { PropRow, RailLabel } from "#/ui/list.tsx";
import { openPicker } from "#/ui/menu.tsx";
import type { MenuEntry } from "#/ui/menu.tsx";
import { Peek } from "#/ui/pane.tsx";
import { Avatar } from "#/ui/people.tsx";
import { Status } from "#/ui/status.tsx";
import type { StatusKind } from "#/ui/status.tsx";
import { toast } from "#/ui/toast.tsx";

export type Lead = Awaited<ReturnType<typeof client.lead.list>>[number];
export type LeadPage = Awaited<ReturnType<typeof client.lead.get>>;
export type Brief = LeadPage["briefs"][number];

// ---- Words and glyphs ----------------------------------------------------------------------------

/** How far a lead has come, in the status glyph: unchecked, part checked, qualified, a deal. */
export function leadKind(lead: Pick<Lead, "status" | "qualified" | "checks">): StatusKind {
  if (lead.status === "converted") {
    return "done";
  }
  if (lead.status === "disqualified") {
    return "wontdo";
  }
  if (lead.qualified) {
    return "review";
  }
  return Object.values(lead.checks).some(Boolean) ? "doing" : "todo";
}

/** "Open", "Qualified", "Set aside" or "Deal". */
export function leadState(lead: Pick<Lead, "status" | "qualified">) {
  if (lead.status === "converted") {
    return "Deal";
  }
  if (lead.status === "disqualified") {
    return "Set aside";
  }
  return lead.qualified ? "Qualified" : "Open";
}

export function LeadGlyph({ lead, label }: { lead: Lead; label?: string }) {
  return <Status status={leadKind(lead)} label={label ?? leadState(lead)} />;
}

/** "2 of 4 checks", for a lead still being qualified. */
export function checksWords(lead: Pick<Lead, "checks">, total: number) {
  const ticked = Object.values(lead.checks).filter(Boolean).length;
  return `${Math.min(ticked, total)} of ${total} checks`;
}

/** The lead's one muted line: what it needs, or why it was set aside, or the deal it became. */
export function leadLine(lead: Lead) {
  if (lead.status === "converted") {
    return lead.deal ? `Became ${lead.deal.title}` : "Became a deal";
  }
  if (lead.status === "disqualified") {
    return lead.disqualifiedReason ?? "Set aside";
  }
  return lead.description || lead.contactName || lead.website;
}

const nameOf = (leads: ReadonlyArray<Lead>) =>
  leads.length === 1 ? (leads[0]?.name ?? "") : count(leads.length, "lead");

// ---- Caches --------------------------------------------------------------------------------------

type Fields = Partial<Lead>;

/** Changes leads in every cached list and page at once; returns a function that puts them back. */
export function patchLeadCaches(queryClient: QueryClient, patches: ReadonlyMap<string, Fields>) {
  const saved = queryClient.getQueriesData({ queryKey: orpc.lead.key() });
  const one = <T extends { id: string }>(item: T): T => {
    const patch = patches.get(item.id);
    return patch ? { ...item, ...patch } : item;
  };
  queryClient.setQueriesData<Array<Lead>>({ queryKey: orpc.lead.list.key() }, (data) =>
    data?.map(one),
  );
  queryClient.setQueriesData<LeadPage>({ queryKey: orpc.lead.get.key() }, (data) =>
    data ? one(data) : data,
  );
  return () => {
    for (const [key, data] of saved) {
      queryClient.setQueryData(key, data);
    }
  };
}

/** Reads leads and what hangs off them again in the background. */
export function refreshLeads(queryClient: QueryClient) {
  for (const queryKey of [orpc.lead.key(), orpc.brief.key(), orpc.outreach.key()]) {
    void queryClient.invalidateQueries({ queryKey }, { cancelRefetch: false });
  }
}

/** Where a picker opens for these leads: beside the first one's row, or mid-screen. */
function anchorFor(leads: ReadonlyArray<Lead>, anchor?: Anchor): Anchor {
  if (anchor) {
    return anchor;
  }
  const found =
    leads[0] &&
    [...document.querySelectorAll(`[data-lead-id="${leads[0].id}"]`)].find(
      (element) => element.getClientRects().length > 0,
    );
  return found ?? { x: window.innerWidth / 2, y: window.innerHeight / 3 };
}

// ---- Actions -------------------------------------------------------------------------------------

export interface LeadActions {
  /** May change it: theirs to work, or every lead. */
  mayWork: (lead: Lead) => boolean;
  mayAssign: boolean;
  mayConvert: (lead: Lead) => boolean;
  mayAdd: boolean;
  /** Status picker: open, set aside, make a deal. */
  pickStatus: (leads: ReadonlyArray<Lead>, anchor?: Anchor) => void;
  pickOwner: (leads: ReadonlyArray<Lead>, anchor?: Anchor) => void;
  assignToMe: (leads: ReadonlyArray<Lead>) => void;
  disqualify: (leads: ReadonlyArray<Lead>) => void;
  reopen: (leads: ReadonlyArray<Lead>) => void;
  convert: (lead: Lead) => void;
  rename: (lead: Lead, name: string) => void;
  /** Saves fields typed on the lead's page: contact, website, description and the like. */
  update: (lead: Lead, fields: LeadFields, words: string) => void;
  tick: (lead: Lead, key: string, on: boolean, label: string) => void;
  newLead: () => void;
  /** The open dialog, if any: render it once on the page. */
  dialog: ReactNode;
}

export interface LeadFields {
  name?: string;
  contactName?: string;
  website?: string;
  country?: string | null;
  contact?: string;
  description?: string;
}

export function useLeadActions(): LeadActions {
  const queryClient = useQueryClient();
  const router = useRouter();
  const { me } = useRouteContext({ from: "/_app" });
  const mayAssign = can(me, "lead.assign");
  const members = useQuery({
    ...orpc.member.list.queryOptions(),
    staleTime: 60_000,
    enabled: mayAssign,
  });
  const [dialog, setDialog] = useState<ReactNode>(null);
  const close = () => setDialog(null);
  const self = me.membership?.id;

  const mayWork = (lead: Lead) =>
    can(me, "lead.manage.all") || (can(me, "lead.manage.own") && lead.owner?.id === self);
  const mayConvert = (lead: Lead) =>
    mayWork(lead) && can(me, "deal.manage.own") && lead.status === "open" && lead.qualified;

  /** Changes `leads` at once, saves them, and offers Undo with `undo` (or none without). */
  const change = (
    leads: ReadonlyArray<Lead>,
    fields: (lead: Lead) => Fields,
    save: (lead: Lead) => Promise<Lead>,
    words: { done: string; failed: string },
    undo?: (lead: Lead) => Promise<Lead>,
  ) => {
    if (leads.length === 0) {
      return;
    }
    const rollback = patchLeadCaches(
      queryClient,
      new Map(leads.map((lead) => [lead.id, fields(lead)])),
    );
    void Promise.all(leads.map((lead) => save(lead))).then(
      () => {
        refreshLeads(queryClient);
        toast({
          message: words.done,
          undo: undo
            ? async () => {
                patchLeadCaches(queryClient, new Map(leads.map((lead) => [lead.id, lead])));
                await Promise.all(leads.map((lead) => undo(lead)));
                refreshLeads(queryClient);
              }
            : undefined,
        });
      },
      (error: unknown) => {
        rollback();
        refreshLeads(queryClient);
        toast({ message: messageOf(error, words.failed), tone: "bad" });
      },
    );
  };

  const workable = (leads: ReadonlyArray<Lead>, test = mayWork) => {
    const mine = leads.filter(test);
    if (mine.length < leads.length) {
      toast({
        message:
          mine.length === 0
            ? "You can see this lead but not work it."
            : `Only ${count(mine.length, "lead")} of these are yours to work.`,
        tone: "bad",
      });
    }
    return mine;
  };

  const assign = (leads: ReadonlyArray<Lead>, person: { id: string; name: string } | null) => {
    const moving = leads.filter((one) => (one.owner?.id ?? null) !== (person?.id ?? null));
    change(
      moving,
      () => ({ owner: person }),
      (lead) => client.lead.assign({ id: lead.id, ownerId: person?.id ?? null }),
      {
        done: person
          ? `${nameOf(moving)} now ${person.name}'s`
          : `${nameOf(moving)} given to nobody`,
        failed: `Couldn't give ${nameOf(moving)} to ${person?.name ?? "nobody"}.`,
      },
      (lead) => client.lead.assign({ id: lead.id, ownerId: lead.owner?.id ?? null }),
    );
  };

  const pickOwner: LeadActions["pickOwner"] = (leads, anchor) => {
    if (!mayAssign) {
      toast({ message: "Only people who hand leads out can change who works one.", tone: "bad" });
      return;
    }
    const first = leads[0];
    openPicker({
      anchor: anchorFor(leads, anchor),
      title: "Who works it",
      numbered: false,
      options: [
        ...(members.data ?? []).map((person) => ({
          value: person.id,
          label: person.id === self ? `${person.name} (you)` : person.name,
          icon: <Avatar name={person.name} size="sm" title={false} />,
        })),
        { value: "none", label: "Nobody yet", icon: <Glyph name="x" size={14} /> },
      ],
      value: leads.every((one) => one.owner?.id === first?.owner?.id)
        ? (first?.owner?.id ?? "none")
        : null,
      onSelect: (id) => {
        if (id === "none") {
          assign(leads, null);
          return;
        }
        const person = (members.data ?? []).find((one) => one.id === id);
        if (person) {
          assign(leads, { id: person.id, name: person.name });
        }
      },
    });
  };

  const assignToMe: LeadActions["assignToMe"] = (leads) => {
    if (!mayAssign || !self) {
      toast({ message: "Only people who hand leads out can take one.", tone: "bad" });
      return;
    }
    assign(leads, { id: self, name: me.user.name });
  };

  const reopen: LeadActions["reopen"] = (leads) => {
    const mine = workable(leads).filter((one) => one.status === "disqualified");
    change(
      mine,
      () => ({ status: "open", disqualifiedReason: null }),
      (lead) => client.lead.reopen({ id: lead.id }),
      { done: `${nameOf(mine)} reopened`, failed: `Couldn't reopen ${nameOf(mine)}.` },
      (lead) =>
        client.lead.disqualify({ id: lead.id, reason: lead.disqualifiedReason ?? "Set aside" }),
    );
  };

  const disqualify: LeadActions["disqualify"] = (leads) => {
    const mine = workable(leads).filter((one) => one.status === "open");
    if (mine.length === 0) {
      return;
    }
    setDialog(
      <DisqualifyDialog
        leads={mine}
        onClose={close}
        onSet={(reason) => {
          close();
          change(
            mine,
            () => ({ status: "disqualified", disqualifiedReason: reason }),
            (lead) => client.lead.disqualify({ id: lead.id, reason }),
            {
              done: `${nameOf(mine)} set aside`,
              failed: `Couldn't set ${nameOf(mine)} aside.`,
            },
            (lead) => client.lead.reopen({ id: lead.id }),
          );
        }}
      />,
    );
  };

  const convert: LeadActions["convert"] = (lead) => {
    if (lead.status === "converted") {
      toast({ message: "This lead is already a deal." });
      return;
    }
    if (!mayConvert(lead)) {
      toast({
        message: lead.qualified
          ? "You can see this lead but not make it a deal."
          : "Tick every qualification check first.",
        tone: "bad",
      });
      return;
    }
    setDialog(
      <ConvertDialog
        lead={lead}
        onClose={close}
        onMade={(deal) => {
          close();
          refreshLeads(queryClient);
          refreshDeals(queryClient);
          toast({ message: `${lead.name} is now a deal` });
          void router.navigate({ to: "/deals/$dealId", params: { dealId: deal.id } });
        }}
      />,
    );
  };

  const pickStatus: LeadActions["pickStatus"] = (leads, anchor) => {
    const mine = workable(leads);
    const first = mine[0];
    if (!first) {
      return;
    }
    const single = mine.length === 1 ? first : undefined;
    openPicker({
      anchor: anchorFor(mine, anchor),
      title: "Status",
      options: [
        { value: "open", label: "Open", icon: <Status status="todo" label="" /> },
        { value: "disqualified", label: "Set aside…", icon: <Status status="wontdo" label="" /> },
        ...(single && mayConvert(single)
          ? [{ value: "converted", label: "Make a deal…", icon: <Status status="done" label="" /> }]
          : []),
      ],
      value: mine.every((one) => one.status === first.status) ? first.status : null,
      onSelect: (value) => {
        if (value === "open") {
          reopen(mine);
        } else if (value === "disqualified") {
          disqualify(mine);
        } else if (single) {
          convert(single);
        }
      },
    });
  };

  const update: LeadActions["update"] = (lead, fields, words) => {
    const [mine] = workable([lead]);
    if (!mine) {
      return;
    }
    const before: LeadFields = {
      name: lead.name,
      contactName: lead.contactName,
      website: lead.website,
      country: lead.country,
      contact: lead.contact,
      description: lead.description,
    };
    change(
      [mine],
      () => fields,
      () => client.lead.update({ id: lead.id, ...fields }),
      { done: words, failed: `Couldn't save ${lead.name}.` },
      () => client.lead.update({ id: lead.id, ...before }),
    );
  };

  const rename: LeadActions["rename"] = (lead, name) => {
    const trimmed = name.trim();
    if (trimmed && trimmed !== lead.name) {
      update(lead, { name: trimmed }, `Renamed to ${trimmed}`);
    }
  };

  const tick: LeadActions["tick"] = (lead, key, on, label) => {
    const [mine] = workable([lead]);
    if (!mine) {
      return;
    }
    change(
      [mine],
      (one) => ({ checks: { ...one.checks, [key]: on } }),
      () => client.lead.check({ id: lead.id, checks: { [key]: on } }),
      { done: `${on ? "Ticked" : "Unticked"}: ${label}`, failed: `Couldn't change ${label}.` },
      () => client.lead.check({ id: lead.id, checks: { [key]: lead.checks[key] === true } }),
    );
  };

  const newLead = () => {
    if (!can(me, "lead.manage.own")) {
      return;
    }
    setDialog(
      <NewLeadDialog
        mayAssign={mayAssign}
        members={members.data ?? []}
        selfId={self}
        onClose={close}
        onAdded={(lead) => {
          close();
          refreshLeads(queryClient);
          toast({ message: `${lead.name} added` });
        }}
      />,
    );
  };

  return {
    mayWork,
    mayAssign,
    mayConvert,
    mayAdd: can(me, "lead.manage.own"),
    pickStatus,
    pickOwner,
    assignToMe,
    disqualify,
    reopen,
    convert,
    rename,
    update,
    tick,
    newLead,
    dialog,
  };
}

// ---- Menus and keys ------------------------------------------------------------------------------

/** The right-click menu for one lead or a selection. */
export function leadMenu(
  actions: LeadActions,
  leads: ReadonlyArray<Lead>,
  {
    extra = [],
    onRename,
  }: { extra?: ReadonlyArray<MenuEntry>; onRename?: (lead: Lead) => void } = {},
): Array<MenuEntry> {
  const single = leads.length === 1 ? leads[0] : undefined;
  const work = leads.some(actions.mayWork);
  return [
    { kind: "label", id: "label", label: nameOf(leads) },
    ...extra,
    ...(extra.length > 0 ? [{ kind: "separator" as const, id: "sep-0" }] : []),
    {
      id: "status",
      label: "Status…",
      icon: <Glyph name="lead" size={14} />,
      keys: "s",
      disabled: !work,
      onSelect: () => actions.pickStatus(leads),
    },
    {
      id: "owner",
      label: "Who works it…",
      icon: <Glyph name="people" size={14} />,
      keys: "a",
      disabled: !actions.mayAssign,
      onSelect: () => actions.pickOwner(leads),
    },
    {
      id: "mine",
      label: "Assign to me",
      icon: <Avatar name="me" size="sm" title={false} />,
      keys: "i",
      disabled: !actions.mayAssign,
      onSelect: () => actions.assignToMe(leads),
    },
    {
      id: "rename",
      label: "Rename",
      icon: <Glyph name="compose" size={14} />,
      keys: "r",
      disabled: !single || !actions.mayWork(single) || !onRename,
      onSelect: () => single && onRename?.(single),
    },
    { kind: "separator", id: "sep-1" },
    {
      id: "convert",
      label: "Make a deal…",
      icon: <Glyph name="deal" size={14} />,
      keys: "shift+d",
      disabled: !single || !actions.mayConvert(single),
      onSelect: () => single && actions.convert(single),
    },
    leads.every((one) => one.status === "disqualified")
      ? {
          id: "reopen",
          label: "Reopen",
          icon: <Glyph name="undo" size={14} />,
          disabled: !work,
          onSelect: () => actions.reopen(leads),
        }
      : {
          id: "disqualify",
          label: "Set aside…",
          icon: <Glyph name="x" size={14} />,
          danger: true,
          disabled: !work || !leads.some((one) => one.status === "open"),
          onSelect: () => actions.disqualify(leads),
        },
  ];
}

/** S, A, I and R on the focused lead or the selection, and the rest in ⌘K. */
export function useLeadKeys({
  actions,
  targets,
  onRename,
  scope = "list",
  prefix = "lead",
}: {
  actions: LeadActions;
  targets: () => ReadonlyArray<Lead>;
  onRename?: (lead: Lead) => void;
  scope?: KeyScope;
  prefix?: string;
}) {
  const now = targets();
  const work = now.some(actions.mayWork);
  const single = now.length === 1 ? now[0] : undefined;
  useKeys([
    {
      id: `${prefix}.status`,
      keys: "s",
      title: "Status…",
      group: "Lead",
      scope,
      subject: true,
      icon: <Glyph name="lead" size={14} />,
      enabled: work,
      run: () => actions.pickStatus(targets()),
    },
    {
      id: `${prefix}.owner`,
      keys: "a",
      title: "Who works it…",
      group: "Lead",
      scope,
      subject: true,
      icon: <Glyph name="people" size={14} />,
      enabled: now.length > 0 && actions.mayAssign,
      run: () => actions.pickOwner(targets()),
    },
    {
      id: `${prefix}.mine`,
      keys: "i",
      title: "Assign to me",
      group: "Lead",
      scope,
      subject: true,
      enabled: now.length > 0 && actions.mayAssign,
      run: () => actions.assignToMe(targets()),
    },
    {
      id: `${prefix}.rename`,
      keys: "r",
      title: "Rename",
      group: "Lead",
      scope,
      subject: true,
      icon: <Glyph name="compose" size={14} />,
      enabled: Boolean(single && actions.mayWork(single) && onRename),
      run: () => single && onRename?.(single),
    },
    {
      id: `${prefix}.convert`,
      keys: "shift+d",
      title: "Make a deal…",
      group: "Lead",
      scope,
      subject: true,
      icon: <Glyph name="deal" size={14} />,
      enabled: Boolean(single && actions.mayConvert(single)),
      run: () => single && actions.convert(single),
    },
    {
      id: `${prefix}.disqualify`,
      title: "Set aside…",
      group: "Lead",
      scope,
      subject: true,
      icon: <Glyph name="x" size={14} />,
      enabled: work && now.some((one) => one.status === "open"),
      run: () => actions.disqualify(targets()),
    },
    {
      id: `${prefix}.reopen`,
      title: "Reopen",
      group: "Lead",
      scope,
      subject: true,
      icon: <Glyph name="undo" size={14} />,
      enabled: work && now.length > 0 && now.every((one) => one.status === "disqualified"),
      run: () => actions.reopen(targets()),
    },
  ]);
}

// ---- Peek ----------------------------------------------------------------------------------------

/** Space on a lead: its state, checks and latest touches in a solid glass sheet over the list. */
export function LeadPeek({
  lead,
  actions,
  checks,
  onClose,
  onExpand,
}: {
  lead: Lead;
  actions: LeadActions;
  checks: ReadonlyArray<{ key: string; label: string }>;
  onClose: () => void;
  onExpand: () => void;
}) {
  const { me } = useRouteContext({ from: "/_app" });
  const touches = useQuery({
    ...orpc.outreach.list.queryOptions({ input: { leadId: lead.id, limit: 6 } }),
    enabled: can(me, "outreach.view.own"),
  });
  const work = actions.mayWork(lead);
  return (
    <Peek
      title="Lead"
      onClose={onClose}
      onExpand={onExpand}
      actions={
        work && (
          <>
            {actions.mayConvert(lead) && (
              <Button keys="shift+d" onClick={() => actions.convert(lead)}>
                Make a deal
              </Button>
            )}
            {lead.status === "open" && (
              <Button onClick={() => actions.disqualify([lead])}>Set aside</Button>
            )}
            {lead.status === "disqualified" && (
              <Button onClick={() => actions.reopen([lead])}>Reopen</Button>
            )}
          </>
        )
      }
    >
      <p className="m-0 text-sm text-muted">
        {[lead.source?.name, lead.country].filter(Boolean).join(" · ") || "Lead"}
      </p>
      <h3 className="mt-1 mb-1 text-lg leading-[1.3] font-semibold tracking-[-0.015em]">
        {lead.name}
      </h3>
      {lead.description && <p className="mt-0 mb-3 text-sm text-muted">{lead.description}</p>}
      <div className="mb-4">
        <PropRow
          label="Status"
          keys={work ? "s" : undefined}
          onPick={work ? (anchor) => actions.pickStatus([lead], anchor) : undefined}
        >
          <LeadGlyph lead={lead} label="" /> {leadState(lead)}
          {lead.status === "open" && !lead.qualified && (
            <span className="text-sm text-faint">{checksWords(lead, checks.length)}</span>
          )}
        </PropRow>
        <PropRow
          label="Who works it"
          keys={actions.mayAssign ? "a" : undefined}
          empty="Nobody yet"
          onPick={actions.mayAssign ? (anchor) => actions.pickOwner([lead], anchor) : undefined}
        >
          {lead.owner && (
            <span className="inline-flex min-w-0 items-center gap-2">
              <Avatar name={lead.owner.name} size="sm" title={false} />
              <span className="truncate">{lead.owner.name}</span>
            </span>
          )}
        </PropRow>
        <PropRow label="Write to" empty="Not known">
          {lead.contactName}
        </PropRow>
        <PropRow label="Website" empty="None">
          {lead.website && (
            <span className="truncate">{lead.website.replace(/^https?:\/\//, "")}</span>
          )}
        </PropRow>
        {lead.disqualifiedReason && (
          <PropRow label="Why set aside">{lead.disqualifiedReason}</PropRow>
        )}
      </div>
      <RailLabel>Touches</RailLabel>
      {touches.data && touches.data.length > 0 ? (
        <ul className="m-0 list-none p-0">
          {touches.data.map((touch) => (
            <li key={touch.id} className="flex items-center gap-2 py-1.5 text-sm text-muted">
              <Glyph name={touch.direction === "in" ? "arrowDown" : "arrowUp"} size={13} />
              <span className="min-w-0 flex-1 truncate">
                <b className="font-medium text-ink">{touch.member.name}</b> {touchWords(touch)}
                {touch.note && ` · ${touch.note}`}
              </span>
              <span className="text-xs text-faint tabular-nums">{age(touch.happenedAt)}</span>
            </li>
          ))}
        </ul>
      ) : (
        <p className="m-0 text-sm text-muted">
          {touches.isPending && can(me, "outreach.view.own") ? "…" : "No touches logged yet."}
        </p>
      )}
    </Peek>
  );
}

// ---- Dialogs -------------------------------------------------------------------------------------

function DisqualifyDialog({
  leads,
  onClose,
  onSet,
}: {
  leads: ReadonlyArray<Lead>;
  onClose: () => void;
  onSet: (reason: string) => void;
}) {
  const [reason, setReason] = useState("");
  return (
    <FormDialog
      title={`Set ${nameOf(leads)} aside`}
      sub="Say why, so nobody writes to them again by mistake. Reopen it any time."
      submit="Set aside"
      tone="danger"
      onClose={onClose}
      onSubmit={() => {
        if (!reason.trim()) {
          return "Say why in a few words.";
        }
        onSet(reason.trim());
        return null;
      }}
    >
      <TextField
        label="Why"
        value={reason}
        onChange={setReason}
        maxLength={500}
        placeholder="No public way to reach them"
      />
    </FormDialog>
  );
}

function ConvertDialog({
  lead,
  onClose,
  onMade,
}: {
  lead: Lead;
  onClose: () => void;
  onMade: (deal: { id: string }) => void;
}) {
  const pipeline = useQuery({ ...orpc.pipeline.get.queryOptions(), staleTime: 60_000 });
  const stages = (pipeline.data?.stages ?? []).filter((one) => one.kind === "open");
  const [title, setTitle] = useState(lead.description.split(".")[0]?.slice(0, 120) ?? "");
  const [value, setValue] = useState("");
  const [currency, setCurrency] = useState("USD");
  const [stageId, setStageId] = useState<string | null>(null);
  const [closeOn, setCloseOn] = useState("");
  return (
    <FormDialog
      title={`Make ${lead.name} a deal`}
      sub="It keeps its outreach log, its source and who works it."
      submit="Make the deal"
      onClose={onClose}
      onSubmit={async () => {
        const valueMinor = value.trim() ? toMinor(value, currency) : 0;
        if (valueMinor === null) {
          return "Write the value as a number, such as 12000.";
        }
        try {
          const made = await client.lead.convert({
            id: lead.id,
            title: title.trim() || undefined,
            valueMinor,
            currency,
            stageId: stageId ?? undefined,
            expectedCloseOn: closeOn || undefined,
          });
          onMade(made.deal);
          return null;
        } catch (error) {
          return messageOf(error, "Couldn't make the deal.");
        }
      }}
    >
      <TextField
        label="What it is"
        value={title}
        onChange={setTitle}
        maxLength={200}
        placeholder="New website"
      />
      <div className="grid grid-cols-[minmax(0,1fr)_120px] gap-3">
        <TextField
          label="Value"
          value={value}
          onChange={setValue}
          inputMode="decimal"
          placeholder="12000"
        />
        <ChoiceField
          label="Currency"
          value={currency}
          options={CURRENCIES.map((one) => ({ value: one, label: one }))}
          onChange={setCurrency}
        />
      </div>
      {stages.length > 0 && (
        <ChoiceField
          label="Stage"
          value={stageId ?? stages[0]?.id ?? null}
          options={stages.map((one) => ({
            value: one.id,
            label: one.name,
            hint: `${one.probability}%`,
          }))}
          onChange={setStageId}
        />
      )}
      <TextField label="Expected to close" type="date" value={closeOn} onChange={setCloseOn} />
    </FormDialog>
  );
}

function NewLeadDialog({
  mayAssign,
  members,
  selfId,
  onClose,
  onAdded,
}: {
  mayAssign: boolean;
  members: ReadonlyArray<{ id: string; name: string }>;
  selfId: string | undefined;
  onClose: () => void;
  onAdded: (lead: Lead) => void;
}) {
  const sources = useQuery({ ...orpc.source.list.queryOptions(), staleTime: 60_000 }).data?.sources;
  const [name, setName] = useState("");
  const [contactName, setContactName] = useState("");
  const [website, setWebsite] = useState("");
  const [contact, setContact] = useState("");
  const [country, setCountry] = useState("");
  const [description, setDescription] = useState("");
  const [sourceId, setSourceId] = useState<string | null>(null);
  const [ownerId, setOwnerId] = useState<string | null>(selfId ?? null);
  return (
    <FormDialog
      title="New lead"
      sub="Only what they share in public: a site, a public email, a profile."
      submit="Add lead"
      onClose={onClose}
      onSubmit={async () => {
        if (!name.trim()) {
          return "Give the lead a name.";
        }
        try {
          const made = await client.lead.create({
            name,
            contactName: contactName || undefined,
            website: website || undefined,
            contact: contact || undefined,
            country: country.trim() || undefined,
            description: description || undefined,
            sourceId: sourceId ?? undefined,
            ownerId: mayAssign ? (ownerId === "none" ? null : ownerId) : undefined,
          });
          onAdded(made);
          return null;
        } catch (error) {
          return messageOf(error, "Couldn't add the lead.");
        }
      }}
    >
      <TextField
        label="Company"
        value={name}
        onChange={setName}
        maxLength={200}
        placeholder="Umber Studios"
      />
      <div className="grid grid-cols-2 gap-3 max-sm:grid-cols-1">
        <TextField
          label="Who to write to"
          value={contactName}
          onChange={setContactName}
          maxLength={200}
        />
        <TextField
          label="Website"
          value={website}
          onChange={setWebsite}
          maxLength={500}
          placeholder="https://"
        />
      </div>
      <div className="grid grid-cols-[minmax(0,1fr)_120px] gap-3">
        <TextField
          label="Public contact"
          value={contact}
          onChange={setContact}
          maxLength={1000}
          placeholder="hello@ or a profile link"
        />
        <TextField
          label="Country"
          value={country}
          onChange={setCountry}
          maxLength={2}
          placeholder="DE"
        />
      </div>
      <TextField
        label="What they need"
        value={description}
        onChange={setDescription}
        maxLength={5000}
      />
      {sources && sources.length > 0 && (
        <ChoiceField
          label="Source"
          value={sourceId}
          placeholder="Not said"
          options={sources.map((one) => ({ value: one.id, label: one.name }))}
          onChange={setSourceId}
        />
      )}
      {mayAssign && (
        <ChoiceField
          label="Who works it"
          value={ownerId ?? "none"}
          options={[
            ...members.map((one) => ({
              value: one.id,
              label: one.id === selfId ? `${one.name} (you)` : one.name,
            })),
            { value: "none", label: "Nobody yet" },
          ]}
          onChange={setOwnerId}
        />
      )}
    </FormDialog>
  );
}
