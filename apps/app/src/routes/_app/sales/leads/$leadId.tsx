// A lead's page (docs/ux/README.md section 7, "Detail page"): the reading column holds its name,
// what they need, the qualification checks to tick, the briefs written for its rep and the
// outreach log as the activity. The rail holds status, who works it, how to reach them, source,
// company and the deal it became. Make a deal is the outcome once every check is ticked.
import { useQuery, useQueryClient } from "@tanstack/react-query";
import { createFileRoute, Link, useRouter } from "@tanstack/react-router";
import { useRef, useState } from "react";
import type { ReactNode } from "react";

import { FormDialog, messageOf, shortDay, TextField } from "#/components/finance/common.tsx";
import { SalesThread } from "#/components/sales/deals.tsx";
import {
  checksWords,
  LeadGlyph,
  leadState,
  refreshLeads,
  useLeadActions,
  useLeadKeys,
} from "#/components/sales/leads.tsx";
import type { Brief, LeadActions, LeadPage } from "#/components/sales/leads.tsx";
import { LogTouchDialog, TouchLine } from "#/components/sales/touches.tsx";
import { ContactForm, refreshContacts } from "#/components/work/contacts.tsx";
import { age } from "#/lib/format.ts";
import { ESC, useEscape, useKeys, useSubject } from "#/lib/keys/index.ts";
import { client, orpc } from "#/lib/orpc.ts";
import { can } from "#/lib/session.ts";
import { Button } from "#/ui/button.tsx";
import { EmptyState } from "#/ui/content.tsx";
import { Glyph } from "#/ui/icons.tsx";
import { PropRow, Rail, RailFoot, RailLabel } from "#/ui/list.tsx";
import { Dock, PageHeader, Sheet } from "#/ui/pane.tsx";
import { AgentChip, Avatar } from "#/ui/people.tsx";
import { Status } from "#/ui/status.tsx";
import { toast } from "#/ui/toast.tsx";

const leadQuery = (id: string) => orpc.lead.get.queryOptions({ input: { id } });

export const Route = createFileRoute("/_app/sales/leads/$leadId")({
  staticData: { pane: "bare", dashboard: "sales" },
  loader: async ({ context, params }) => {
    try {
      const lead = await context.queryClient.ensureQueryData(leadQuery(params.leadId));
      return { title: lead.name };
    } catch {
      return { title: "Lead" };
    }
  },
  head: ({ loaderData }) => ({ meta: [{ title: `${loaderData?.title ?? "Lead"} · Basewyse` }] }),
  component: LeadRoute,
});

function LeadRoute() {
  const { leadId } = Route.useParams();
  const router = useRouter();
  const page = useQuery(leadQuery(leadId));
  const actions = useLeadActions();
  const titleRef = useRef<HTMLInputElement>(null);
  const [editing, setEditing] = useState(false);
  const [makingContact, setMakingContact] = useState(false);
  const lead = page.data;
  const mayMakeContact = Boolean(lead?.canPromoteContact && !lead.contactId);

  const back = () => {
    if (router.history.canGoBack()) {
      router.history.back();
    } else {
      void router.navigate({ to: "/sales/leads" });
    }
  };
  useLeadKeys({
    actions,
    targets: () => (lead ? [lead] : []),
    scope: "page",
    prefix: "lead-page",
    onRename: () => {
      titleRef.current?.focus();
      titleRef.current?.select();
    },
  });
  useKeys([
    {
      id: "lead-page.edit",
      title: "Edit details…",
      group: "Lead",
      scope: "page",
      subject: true,
      icon: <Glyph name="compose" size={14} />,
      enabled: Boolean(lead && actions.mayWork(lead)),
      run: () => setEditing(true),
    },
    {
      id: "lead-page.make-contact",
      title: "Make contact…",
      group: "Lead",
      scope: "page",
      icon: <Glyph name="people" size={14} />,
      enabled: mayMakeContact,
      run: () => setMakingContact(true),
    },
  ]);
  useEscape(back, ESC.back);
  useSubject(
    lead ? { key: "Lead", label: lead.name, icon: <LeadGlyph lead={lead} label="" /> } : null,
  );

  return (
    <>
      <PageHeader
        thread={
          <SalesThread
            page="leads"
            tail={[
              {
                label: lead?.name ?? "Lead",
                icon: lead ? <LeadGlyph lead={lead} label="" /> : <Glyph name="lead" />,
                current: true,
              },
            ]}
          />
        }
        actions={lead && <OutcomeButton lead={lead} actions={actions} />}
      />
      {page.isPending ? (
        <LeadSkeleton />
      ) : page.isError || !lead ? (
        <div className="mx-auto max-w-[700px] px-8 py-16">
          <EmptyState next={<Link to="/sales/leads">Back to the leads</Link>}>
            This lead is gone, or not yours to see.
          </EmptyState>
        </div>
      ) : (
        <LeadBody
          lead={lead}
          actions={actions}
          titleRef={titleRef}
          onEdit={() => setEditing(true)}
          onMakeContact={mayMakeContact ? () => setMakingContact(true) : undefined}
        />
      )}
      <Dock
        items={[
          { keys: "s", label: "status", ids: ["lead-page.status"] },
          { keys: "a", label: "who works it", ids: ["lead-page.owner"] },
          { keys: "i", label: "assign to me", ids: ["lead-page.mine"] },
          { keys: "mod+k", label: "everything", ids: ["command.open"] },
        ]}
      />
      {editing && lead && (
        <EditDialog lead={lead} actions={actions} onClose={() => setEditing(false)} />
      )}
      {makingContact && lead && (
        <MakeContactDialog lead={lead} onClose={() => setMakingContact(false)} />
      )}
      {actions.dialog}
    </>
  );
}

function LeadSkeleton() {
  return (
    <div className="mx-auto flex max-w-[720px] flex-col gap-4 px-8 py-10" aria-busy="true">
      <div className="h-3 w-40 rounded-full bg-hover" />
      <div className="h-7 w-2/3 rounded-[10px] bg-tint" />
      <div className="h-4 w-4/5 rounded-[8px] bg-hover" />
      <div className="h-4 w-3/5 rounded-[8px] bg-hover" />
    </div>
  );
}

/** The page's one primary action: Make a deal once qualified, Open the deal once made. */
function OutcomeButton({ lead, actions }: { lead: LeadPage; actions: LeadActions }) {
  if (lead.deal) {
    return (
      <Link
        to="/deals/$dealId"
        params={{ dealId: lead.deal.id }}
        className="btn btn-glass btn-small gap-1.5 text-ink no-underline"
      >
        <Glyph name="deal" size={14} />
        Open the deal
      </Link>
    );
  }
  if (lead.status === "disqualified" && actions.mayWork(lead)) {
    return (
      <Button icon="undo" onClick={() => actions.reopen([lead])}>
        Reopen
      </Button>
    );
  }
  if (lead.status === "open" && lead.canConvert) {
    return (
      <Button tone="primary" icon="deal" keys="shift+d" onClick={() => actions.convert(lead)}>
        Make a deal
      </Button>
    );
  }
  return null;
}

function LeadBody({
  lead,
  actions,
  titleRef,
  onEdit,
  onMakeContact,
}: {
  lead: LeadPage;
  actions: LeadActions;
  titleRef: React.RefObject<HTMLInputElement | null>;
  onEdit: () => void;
  onMakeContact?: () => void;
}) {
  const [sheet, setSheet] = useState(false);
  const work = actions.mayWork(lead);
  return (
    <div className="@container flex h-full min-h-0">
      <div className="min-w-0 flex-1 overflow-auto">
        <article className="mx-auto max-w-[720px] px-8 pt-8 pb-32 max-md:px-4 max-md:pt-4">
          <p className="m-0 mb-1.5 text-sm text-muted">
            {[
              lead.source?.name,
              lead.country,
              lead.owner ? `with ${lead.owner.name}` : "nobody's yet",
            ]
              .filter(Boolean)
              .join(" · ")}
          </p>
          <NameField key={lead.name} lead={lead} actions={actions} titleRef={titleRef} />
          <p className="mt-2 mb-0 flex flex-wrap items-center gap-2 text-sm text-muted">
            <LeadGlyph lead={lead} label="" />
            {leadState(lead)}
            {lead.status === "open" &&
              !lead.qualified &&
              ` · ${checksWords(lead, lead.qualificationChecks.length)}`}
            {lead.disqualifiedReason && ` · ${lead.disqualifiedReason}`}
            <span className="ml-auto @[920px]:hidden">
              <Button tone="quiet" icon="more" onClick={() => setSheet(true)}>
                Properties
              </Button>
            </span>
          </p>
          {lead.description ? (
            <p className="mt-5 mb-0 text-[14.5px] leading-[1.6] whitespace-pre-wrap">
              {lead.description}
            </p>
          ) : (
            work && (
              <button
                type="button"
                onClick={onEdit}
                className="mt-5 cursor-pointer border-0 bg-transparent p-0 font-[inherit] text-[14.5px] text-faint hover:text-muted"
              >
                Add what they need, with the evidence…
              </button>
            )
          )}
          <Checks lead={lead} actions={actions} />
          {lead.briefs.length > 0 && <Briefs briefs={lead.briefs} />}
          <Activity lead={lead} />
        </article>
      </div>
      <div className="hidden @[920px]:flex">
        <LeadRail lead={lead} actions={actions} onEdit={onEdit} onMakeContact={onMakeContact} />
      </div>
      {sheet && (
        <Sheet label={`Properties of ${lead.name}`} onClose={() => setSheet(false)}>
          <div className="max-h-[70vh] overflow-auto px-3 pb-4 [&_.bw-rail]:m-0 [&_.bw-rail]:w-full [&_.bw-rail]:bg-transparent [&_.bw-rail]:shadow-none">
            <LeadRail
              lead={lead}
              actions={actions}
              onEdit={onEdit}
              onMakeContact={
                onMakeContact &&
                (() => {
                  setSheet(false);
                  onMakeContact();
                })
              }
            />
          </div>
        </Sheet>
      )}
    </div>
  );
}

function NameField({
  lead,
  actions,
  titleRef,
}: {
  lead: LeadPage;
  actions: LeadActions;
  titleRef: React.RefObject<HTMLInputElement | null>;
}) {
  // Keyed by the name where it is drawn, so a change from elsewhere starts the field over.
  const [draft, setDraft] = useState(lead.name);
  const save = () => {
    if (draft.trim() && draft.trim() !== lead.name) {
      actions.rename(lead, draft);
    } else {
      setDraft(lead.name);
    }
  };
  return (
    <input
      ref={titleRef}
      value={draft}
      readOnly={!actions.mayWork(lead)}
      aria-label="Lead name"
      maxLength={200}
      onChange={(event) => setDraft(event.target.value)}
      onBlur={save}
      onKeyDown={(event) => {
        if (event.key === "Enter") {
          event.preventDefault();
          event.currentTarget.blur();
        } else if (event.key === "Escape") {
          event.preventDefault();
          event.stopPropagation();
          setDraft(lead.name);
          requestAnimationFrame(() => titleRef.current?.blur());
        }
      }}
      className="block w-full rounded-[10px] border-0 bg-transparent p-0 font-[inherit] text-[26px] leading-[1.25] font-semibold tracking-[-0.02em] text-ink outline-none"
    />
  );
}

/** The workspace's qualification checks, ticked here; all ticked makes it a deal-to-be. */
function Checks({ lead, actions }: { lead: LeadPage; actions: LeadActions }) {
  const work = actions.mayWork(lead) && lead.status === "open";
  if (lead.qualificationChecks.length === 0) {
    return null;
  }
  return (
    <section className="mt-8" aria-label="Qualification">
      <h2 className="m-0 mb-1 text-base font-semibold">Qualification</h2>
      <ul className="m-0 list-none p-0">
        {lead.qualificationChecks.map((check) => {
          const on = lead.checks[check.key] === true;
          return (
            <li key={check.key}>
              <button
                type="button"
                role="checkbox"
                aria-checked={on}
                disabled={!work}
                onClick={() => actions.tick(lead, check.key, !on, check.label)}
                className="flex w-full items-start gap-3 rounded-[10px] border-0 bg-transparent px-2 py-1.5 text-left font-[inherit] text-sm enabled:cursor-pointer enabled:hover:bg-hover"
              >
                <span className="mt-0.5 flex flex-none">
                  <Status status={on ? "done" : "todo"} label="" />
                </span>
                <span className={on ? "text-ink" : "text-muted"}>{check.label}</span>
              </button>
            </li>
          );
        })}
      </ul>
      {lead.status === "open" && (
        <p className="m-0 mt-1 px-2 text-sm text-muted">
          {lead.qualified
            ? lead.canConvert
              ? "Every check is ticked: it can become a deal."
              : "Every check is ticked."
            : "Tick every check before it becomes a deal."}
        </p>
      )}
    </section>
  );
}

/** Briefs written for the lead's rep, newest first; an agent's marked in purple. */
function Briefs({ briefs }: { briefs: ReadonlyArray<Brief> }) {
  const queryClient = useQueryClient();
  const { me } = Route.useRouteContext();
  const [openId, setOpenId] = useState<string | null>(
    briefs.find((one) => !one.doneAt)?.id ?? null,
  );
  const done = (brief: Brief) =>
    client.brief.done({ id: brief.id }).then(
      () => {
        refreshLeads(queryClient);
        void queryClient.invalidateQueries({ queryKey: orpc.inbox.key() });
        toast({ message: "Brief marked done" });
      },
      (error: unknown) =>
        toast({ message: messageOf(error, "Couldn't mark it done."), tone: "bad" }),
    );
  return (
    <section className="mt-8" aria-label="Briefs">
      <h2 className="m-0 mb-1 text-base font-semibold">Briefs</h2>
      <ul className="m-0 list-none p-0">
        {briefs.map((brief) => (
          <li key={brief.id} className="py-1">
            <button
              type="button"
              aria-expanded={openId === brief.id}
              onClick={() => setOpenId(openId === brief.id ? null : brief.id)}
              className="flex w-full cursor-pointer items-center gap-2.5 rounded-[10px] border-0 bg-transparent px-2 py-1.5 text-left font-[inherit] text-sm text-muted hover:bg-hover"
            >
              {brief.byAgent ? (
                <AgentChip name={brief.byAgent} bare />
              ) : (
                <Avatar name={brief.writtenBy.name} size="sm" title={false} />
              )}
              <span className={`min-w-0 flex-1 truncate ${brief.doneAt ? "" : "text-ink"}`}>
                {brief.summary}
              </span>
              <span className="text-xs text-faint">
                for {brief.forMember.name} · {age(brief.createdAt)}
                {brief.doneAt && " · done"}
              </span>
            </button>
            {openId === brief.id && (
              <div className="mx-2 mt-1 mb-2 rounded-[14px] bg-tint px-4 py-3">
                <p className="m-0 text-[14px] leading-[1.6] whitespace-pre-wrap">{brief.body}</p>
                {!brief.doneAt && brief.forMember.id === me.membership?.id && (
                  <div className="mt-3">
                    <Button icon="check" onClick={() => void done(brief)}>
                      Mark done
                    </Button>
                  </div>
                )}
              </div>
            )}
          </li>
        ))}
      </ul>
    </section>
  );
}

interface Entry {
  at: Date;
  key: string;
  node: ReactNode;
}

/** A muted activity line: what happened, its glyph and how long ago. */
const line = (key: string, at: Date, children: ReactNode, glyph: ReactNode): Entry => ({
  at,
  key,
  node: (
    <li key={key} className="flex items-center gap-2.5 py-1.5 text-sm text-muted">
      <span className="flex w-5 flex-none justify-center">{glyph}</span>
      <span className="min-w-0 flex-1">{children}</span>
      <span className="text-xs text-faint tabular-nums" suppressHydrationWarning>
        {age(at)}
      </span>
    </li>
  ),
});

/** One feed: added, every touch, and how it ended. */
function Activity({ lead }: { lead: LeadPage }) {
  const [logging, setLogging] = useState(false);
  const mayLog = lead.canLog && lead.status !== "converted";
  useKeys([
    {
      id: "lead-page.log-touch",
      title: "Log a touch",
      group: "Lead",
      scope: "page",
      subject: true,
      icon: <Glyph name="chat" size={14} />,
      enabled: mayLog,
      run: () => setLogging(true),
    },
  ]);
  const entries: Array<Entry> = [
    line("created", lead.createdAt, <>Added as a lead</>, <Glyph name="plus" size={13} />),
    ...lead.touches.map((touch): Entry => ({
      at: touch.happenedAt,
      key: touch.id,
      node: <TouchLine key={touch.id} touch={touch} />,
    })),
  ].sort((a, b) => a.at.getTime() - b.at.getTime());
  return (
    <section className="mt-10" aria-label="Activity">
      <div className="mb-1 flex items-center gap-2">
        <h2 className="m-0 flex-1 text-base font-semibold">Activity</h2>
        {mayLog && (
          <Button tone="quiet" icon="plus" onClick={() => setLogging(true)}>
            Log a touch
          </Button>
        )}
      </div>
      <ul className="m-0 list-none p-0">{entries.map((one) => one.node)}</ul>
      {lead.touches.length === 0 && (
        <p className="m-0 mt-1 text-sm text-muted">
          No touches logged yet. Log each email, call or message, with its proof.
        </p>
      )}
      {logging && (
        <LogTouchDialog
          subject={{ leadId: lead.id }}
          name={lead.name}
          touches={lead.touches}
          onClose={() => setLogging(false)}
        />
      )}
    </section>
  );
}

function ago(date: Date) {
  const short = age(date);
  return short === "now" ? "just now" : /^\d+[mhdw]$/.test(short) ? `${short} ago` : short;
}

function LeadRail({
  lead,
  actions,
  onEdit,
  onMakeContact,
}: {
  lead: LeadPage;
  actions: LeadActions;
  onEdit: () => void;
  onMakeContact?: () => void;
}) {
  const { me } = Route.useRouteContext();
  const work = actions.mayWork(lead);
  const site = lead.website.replace(/^https?:\/\//, "").replace(/\/$/, "");
  const savedContact = useQuery({
    ...orpc.contact.get.queryOptions({ input: { id: lead.contactId ?? "" } }),
    enabled: Boolean(lead.contactId && can(me, "contact.view.all")),
  });
  return (
    <Rail>
      <PropRow
        label="Status"
        keys={work ? "s" : undefined}
        onPick={work ? (anchor) => actions.pickStatus([lead], anchor) : undefined}
      >
        <LeadGlyph lead={lead} label="" /> {leadState(lead)}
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
      <RailLabel>Reach</RailLabel>
      <PropRow label="Write to" empty="Not known" onPick={work ? onEdit : undefined}>
        {lead.contactName}
      </PropRow>
      <PropRow label="Public contact" empty="None public">
        {lead.contact && <span className="truncate">{lead.contact}</span>}
      </PropRow>
      <PropRow label="Website" empty="None">
        {site && (
          <a
            href={lead.website.startsWith("http") ? lead.website : `https://${lead.website}`}
            target="_blank"
            rel="noreferrer noopener"
            className="truncate text-ink"
          >
            {site}
          </a>
        )}
      </PropRow>
      <PropRow label="Country" empty="Not said">
        {lead.country}
      </PropRow>
      <RailLabel>Linked</RailLabel>
      <PropRow label="Source" empty="Not said">
        {lead.source?.name}
      </PropRow>
      <PropRow label="Company" empty="None yet">
        {lead.company?.name}
      </PropRow>
      {lead.contactId && (
        <PropRow label="Contact" empty={savedContact.isPending ? "Loading…" : "Unavailable"}>
          {savedContact.data &&
            (can(me, "company.view.all") ? (
              <Link
                to="/clients/$companyId"
                params={{ companyId: savedContact.data.companyId }}
                search={{ contact: savedContact.data.id }}
                className="truncate text-ink no-underline hover:underline"
              >
                {savedContact.data.name}
              </Link>
            ) : (
              savedContact.data.name
            ))}
        </PropRow>
      )}
      {onMakeContact && (
        <div className="py-1">
          <Button tone="quiet" icon="people" onClick={onMakeContact}>
            Make contact
          </Button>
        </div>
      )}
      <PropRow label="Deal" empty="None yet">
        {lead.deal && (
          <Link
            to="/deals/$dealId"
            params={{ dealId: lead.deal.id }}
            className="truncate text-ink no-underline hover:underline"
          >
            {lead.deal.title}
          </Link>
        )}
      </PropRow>
      <RailFoot>
        Added <b>{shortDay(lead.createdAt.toISOString().slice(0, 10))}</b>
        <br />
        Changed <b suppressHydrationWarning>{ago(lead.updatedAt)}</b>
        {lead.lastTouchAt && (
          <>
            <br />
            Last touch <b suppressHydrationWarning>{ago(lead.lastTouchAt)}</b>
          </>
        )}
      </RailFoot>
    </Rail>
  );
}

function MakeContactDialog({ lead, onClose }: { lead: LeadPage; onClose: () => void }) {
  const queryClient = useQueryClient();
  const { me } = Route.useRouteContext();
  const seeContacts = can(me, "contact.view.all");
  const allowCreate = Boolean(lead.company || can(me, "company.manage.all"));
  const companies = useQuery({
    ...orpc.company.list.queryOptions(),
    enabled: !lead.company && seeContacts && can(me, "company.view.all"),
  });
  const contacts = useQuery({
    ...orpc.contact.list.queryOptions({ input: { companyId: lead.company?.id } }),
    enabled: seeContacts,
  });
  const companyNames = new Map(companies.data?.map((one) => [one.id, one.name]));
  const existing = (contacts.data ?? []).map((one) => ({
    id: one.id,
    label: [one.name, one.email, !lead.company && companyNames.get(one.companyId)]
      .filter(Boolean)
      .join(" · "),
  }));
  const publicContact = lead.contact.trim();
  const save = async (fields: Omit<Parameters<typeof client.lead.promoteContact>[0], "id">) => {
    const promoted = await client.lead.promoteContact({ id: lead.id, ...fields });
    queryClient.setQueryData<LeadPage>(
      leadQuery(lead.id).queryKey,
      (prior) => prior && { ...prior, ...promoted.lead, canPromoteContact: false },
    );
    if (seeContacts) {
      queryClient.setQueryData(
        orpc.contact.get.queryOptions({ input: { id: promoted.contact.id } }).queryKey,
        promoted.contact,
      );
    }
    refreshContacts(queryClient);
    toast("Contact linked to the lead");
  };

  return (
    <ContactForm
      title={allowCreate ? "Make contact from this lead" : "Link a company contact to this lead"}
      sub={
        lead.company
          ? `Link a contact at ${lead.company.name} and keep this lead’s activity.`
          : allowCreate
            ? "Link an existing contact or create one with a new company. This lead keeps its activity."
            : contacts.isPending
              ? "Loading contacts…"
              : contacts.isError
                ? "Couldn’t load company contacts."
                : existing.length
                  ? "The lead keeps its activity and takes the contact’s company."
                  : "Add a contact to a company before linking it to this lead."
      }
      initial={{
        name: lead.contactName || lead.name,
        email: /^[^\s@]+@[^\s@]+\.[^\s@]+$/u.test(publicContact) ? publicContact : null,
      }}
      submit="Make contact"
      existing={{ options: existing, link: (contactId) => save({ contactId }) }}
      allowCreate={allowCreate}
      onClose={onClose}
      onSave={save}
    />
  );
}

/** The lead's details in one form: who to write to, how, where, and what they need. */
function EditDialog({
  lead,
  actions,
  onClose,
}: {
  lead: LeadPage;
  actions: LeadActions;
  onClose: () => void;
}) {
  const [contactName, setContactName] = useState(lead.contactName);
  const [website, setWebsite] = useState(lead.website);
  const [contact, setContact] = useState(lead.contact);
  const [country, setCountry] = useState(lead.country ?? "");
  const [description, setDescription] = useState(lead.description);
  return (
    <FormDialog
      title={`Details of ${lead.name}`}
      sub="Only what they share in public."
      submit="Save"
      onClose={onClose}
      onSubmit={() => {
        const code = country.trim().toUpperCase();
        if (code && !/^[A-Z]{2}$/.test(code)) {
          return "Use a two-letter country code, such as DE.";
        }
        actions.update(
          lead,
          {
            contactName: contactName.trim(),
            website: website.trim(),
            contact: contact.trim(),
            country: code || null,
            description: description.trim(),
          },
          "Details saved",
        );
        onClose();
        return null;
      }}
    >
      <div className="grid grid-cols-2 gap-3 max-sm:grid-cols-1">
        <TextField
          label="Who to write to"
          value={contactName}
          onChange={setContactName}
          maxLength={200}
        />
        <TextField label="Website" value={website} onChange={setWebsite} maxLength={500} />
      </div>
      <div className="grid grid-cols-[minmax(0,1fr)_120px] gap-3">
        <TextField label="Public contact" value={contact} onChange={setContact} maxLength={1000} />
        <TextField label="Country" value={country} onChange={setCountry} maxLength={2} />
      </div>
      <label className="flex min-w-0 flex-col gap-1.5 text-sm text-muted">
        What they need
        <textarea
          value={description}
          onChange={(event) => setDescription(event.target.value)}
          maxLength={5000}
          rows={4}
          className="bw-input resize-y"
        />
      </label>
    </FormDialog>
  );
}
