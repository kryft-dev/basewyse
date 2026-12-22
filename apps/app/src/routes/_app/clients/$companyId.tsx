import { ClientProgrammes } from "#/components/work/programmes.tsx";
import { groupByProgramme } from "#/lib/programmes.ts";
// A client's page, the hub (docs/ux/README.md section 9, "Clients and the client page"; canvas
// frame 04): the thread from Clients, view capsules (Work, Money, Documents, Chat) and New project.
// A header with the client's mark, name and facts; a strip of five numbers; then the tab: their
// projects by status (done ones folded away), invoices, documents or chat. The rail holds
// contacts with Invite to portal, open documents, open invoices, deals and the latest chat.
import { DOCUMENT_STATUS_LABELS } from "@basewyse/db/documents";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { createFileRoute, Link, useNavigate, useRouter } from "@tanstack/react-router";
import { useRef, useState } from "react";
import type { ReactNode } from "react";
import { z } from "zod";

import {
  ClientMark,
  clientQuery,
  InviteToPortal,
  sums,
  useClientActions,
  useOwedByClient,
} from "#/components/work/clients.tsx";
import type { ClientPage, Owed } from "#/components/work/clients.tsx";
import { formatDay } from "#/components/deals.tsx";
import { ClientRequests } from "#/components/work/client-requests.tsx";
import { CompanyContactForm } from "#/components/work/contacts.tsx";
import type { Contact } from "#/components/work/contacts.tsx";
import { InvoiceRow } from "#/components/work/invoice-rows.tsx";
import type { InvoiceSummary } from "#/components/work/invoice-rows.tsx";
import {
  NewProjectLine,
  openProject,
  PROJECT_STATUSES,
  ProjectGlyph,
  ProjectPeek,
  Progress,
  ProjectRow,
  ProjectSkeleton,
  projectStatusWords,
  RenameField,
  useProjectActions,
  useProjectKeys,
} from "#/components/work/projects.tsx";
import type { NewProjectHandle, ProjectSummary } from "#/components/work/projects.tsx";
import { ProjectHealth } from "#/components/work/project-overview.tsx";
import { ListSkeleton } from "#/components/work/task-list.tsx";
import { age, count, dueDay, invoiceKey, money } from "#/lib/format.ts";
import { ESC, useEscape, useKeys, useListNav } from "#/lib/keys/index.ts";
import { hrefFor } from "#/lib/objects.ts";
import { client, orpc } from "#/lib/orpc.ts";
import { can, canAny } from "#/lib/session.ts";
import { Button } from "#/ui/button.tsx";
import { Capsules } from "#/ui/capsules.tsx";
import { EmptyState } from "#/ui/content.tsx";
import { HrefLink } from "#/ui/href-link.tsx";
import { Glyph } from "#/ui/icons.tsx";
import { GroupHeader, List, Rail, RailLabel, Row } from "#/ui/list.tsx";
import { contextMenu } from "#/ui/menu.tsx";
import type { MenuEntry } from "#/ui/menu.tsx";
import { BulkBar, Dock, PageHeader, Sheet } from "#/ui/pane.tsx";
import { Avatar } from "#/ui/people.tsx";
import { Thread } from "#/ui/thread.tsx";
import type { ThreadStepData } from "#/ui/thread.tsx";

const TABS = ["work", "money", "documents", "chat"] as const;
type Tab = (typeof TABS)[number];
const TAB_WORDS: Record<Tab, string> = {
  work: "Work",
  money: "Money",
  documents: "Documents",
  chat: "Chat",
};

export const Route = createFileRoute("/_app/clients/$companyId")({
  staticData: { pane: "bare", dashboard: "work" },
  validateSearch: z.object({
    tab: z.enum(TABS).optional(),
    contact: z
      .string()
      .optional()
      .transform((id) => z.uuid().safeParse(id).data),
  }),
  loader: async ({ context, params }) => {
    try {
      const page = await context.queryClient.ensureQueryData(clientQuery(params.companyId));
      return { title: page.name };
    } catch {
      return { title: "Client" };
    }
  },
  head: ({ loaderData }) => ({ meta: [{ title: `${loaderData?.title ?? "Client"} · Basewyse` }] }),
  component: ClientRoute,
});

const SINCE = new Intl.DateTimeFormat("en-GB", { month: "short", year: "numeric" });

function ClientRoute() {
  const { companyId } = Route.useParams();
  const router = useRouter();
  const page = useQuery(clientQuery(companyId));
  useEscape(() => {
    if (window.history.length > 1) {
      router.history.back();
    } else {
      void router.navigate({ to: "/clients" });
    }
  }, ESC.back);

  const clientsStep: ThreadStepData = {
    label: "Clients",
    icon: <Glyph name="client" />,
    href: "/clients",
  };
  if (page.isPending) {
    return (
      <>
        <PageHeader thread={<Thread steps={[clientsStep, { label: "…" }]} />} />
        <ProjectSkeleton />
      </>
    );
  }
  if (page.isError || !page.data) {
    return (
      <>
        <PageHeader thread={<Thread steps={[clientsStep, { label: "Not found" }]} />} />
        <div className="mx-auto max-w-[700px] px-8 py-16">
          <EmptyState next={<Link to="/clients">All clients</Link>}>
            This client is gone, or not yours to see.
          </EmptyState>
        </div>
      </>
    );
  }
  return <ClientBody key={companyId} page={page.data} />;
}

function ClientBody({ page }: { page: ClientPage }) {
  const navigate = useNavigate({ from: "/clients/$companyId" });
  const { me } = Route.useRouteContext();
  const { tab = "work", contact: contactId } = Route.useSearch();
  const actions = useClientActions();
  const { owedBy, pending: owedPending } = useOwedByClient();
  const owed = owedBy.get(page.id);
  const newProject = useRef<NewProjectHandle>(null);
  const [renaming, setRenaming] = useState(false);
  const [inviting, setInviting] = useState<{ contact?: Contact } | null>(null);
  const [addingContact, setAddingContact] = useState(false);
  const [editingOwner, setEditingOwner] = useState(false);
  const [sheet, setSheet] = useState(false);
  const mayStart = can(me, "project.create");
  const mayInvite = can(me, "people.invite.client");
  const mayManageContacts = can(me, "contact.manage");
  const seeContacts = can(me, "contact.view.all");
  const contact = useQuery({
    ...orpc.contact.get.queryOptions({ input: { id: contactId ?? "" } }),
    enabled: seeContacts && Boolean(contactId),
  });
  const selectedContact = contact.data?.companyId === page.id ? contact.data : undefined;
  const showContact = (id: string | undefined) =>
    void navigate({ search: (previous) => ({ ...previous, contact: id }), replace: !id });
  const startInvite = (one?: Contact) => {
    setSheet(false);
    setInviting({ contact: one });
  };
  const startContact = () => {
    setSheet(false);
    setAddingContact(true);
  };
  const editOwner = () => {
    setSheet(false);
    setEditingOwner(true);
  };
  const railActions = {
    onInvite: mayInvite ? startInvite : undefined,
    onAddContact: mayManageContacts ? startContact : undefined,
    onContact: (one: Contact) => {
      setSheet(false);
      showContact(one.id);
    },
  };
  const seeMoney = can(me, "invoice.view.project");
  const seeDocuments = canAny(me, [
    "document.view.own",
    "document.view.project",
    "document.view.all",
  ]);
  const tabs = TABS.filter(
    (one) => (one !== "money" || seeMoney) && (one !== "documents" || seeDocuments),
  );

  const others = useQuery(orpc.company.list.queryOptions());
  const steps: Array<ThreadStepData> = [
    { label: "Clients", icon: <Glyph name="client" />, href: "/clients" },
    {
      label: page.name,
      icon: <ClientMark name={page.name} />,
      current: true,
      siblings: () =>
        (others.data ?? []).map((one) => ({
          id: one.id,
          label: one.name,
          href: `/clients/${one.id}`,
          current: one.id === page.id,
        })),
    },
  ];

  const setTab = (next: Tab) =>
    void navigate({ search: { tab: next === "work" ? undefined : next } });
  const startProject = () => {
    if (tab !== "work") {
      setTab("work");
    }
    requestAnimationFrame(() => newProject.current?.focus());
  };
  useKeys([
    {
      id: "client-page.new",
      keys: "c",
      title: `New project for ${page.name}`,
      group: "Create",
      icon: <Glyph name="plus" size={14} />,
      enabled: mayStart,
      run: startProject,
    },
    {
      id: "client-page.rename",
      keys: "r",
      title: "Rename client",
      group: "Client",
      scope: "page",
      icon: <Glyph name="compose" size={14} />,
      enabled: actions.mayManage,
      run: () => setRenaming(true),
    },
    {
      id: "client-page.invite",
      title: "Invite to portal…",
      group: "Client",
      icon: <Glyph name="people" size={14} />,
      keywords: ["contact", "portal", "invite"],
      enabled: mayInvite,
      run: () => startInvite(),
    },
    {
      id: "client-page.add-contact",
      title: "Add contact…",
      group: "Client",
      icon: <Glyph name="plus" size={14} />,
      enabled: mayManageContacts,
      run: startContact,
    },
    {
      id: "client-page.owner",
      title: "Change client owner…",
      group: "Client",
      icon: <Glyph name="people" size={14} />,
      enabled: actions.mayManage,
      run: editOwner,
    },
    ...tabs.map((value, index) => ({
      id: `client-page.tab-${value}`,
      title: `Show ${TAB_WORDS[value].toLowerCase()}`,
      group: "View",
      keys: `alt+${index + 1}`,
      run: () => setTab(value),
    })),
  ]);

  return (
    <>
      <PageHeader
        thread={<Thread steps={steps} />}
        views={
          <Capsules
            label="Client"
            value={tab}
            onChange={setTab}
            items={tabs.map((value) => ({ value, label: TAB_WORDS[value] }))}
          />
        }
        actions={
          mayStart && (
            <Button tone="primary" icon="plus" keys="c" onClick={startProject}>
              New project
            </Button>
          )
        }
      />
      <div className="@container flex h-full min-h-0">
        <div className="min-w-0 flex-1">
          <ClientHead
            page={page}
            owed={owed}
            owedPending={owedPending}
            renaming={renaming}
            onRenamed={() => setRenaming(false)}
            onRename={actions.mayManage ? () => setRenaming(true) : undefined}
            onMore={() => setSheet(true)}
            onOwner={actions.mayManage ? editOwner : undefined}
          />
          <div className="border-t border-line">
            {tab === "money" ? (
              <ClientMoney companyId={page.id} />
            ) : tab === "documents" ? (
              <ClientDocuments companyId={page.id} />
            ) : tab === "chat" ? (
              <ClientChat companyId={page.id} />
            ) : (
              <ClientWork page={page} newProject={newProject} mayStart={mayStart} />
            )}
          </div>
        </div>
        <div className="hidden @[1000px]:flex">
          <ClientRail page={page} {...railActions} />
        </div>
      </div>
      {sheet && (
        <Sheet label={`About ${page.name}`} onClose={() => setSheet(false)}>
          <div className="max-h-[70vh] overflow-auto px-3 pb-4 [&_.bw-rail]:m-0 [&_.bw-rail]:w-full [&_.bw-rail]:bg-transparent [&_.bw-rail]:shadow-none">
            <ClientRail page={page} {...railActions} />
          </div>
        </Sheet>
      )}
      {inviting && (
        <Sheet label={`Invite to ${page.name}'s portal`} onClose={() => setInviting(null)}>
          <InviteToPortal
            company={page}
            contacts={page.contacts}
            contact={inviting.contact}
            onDone={() => setInviting(null)}
          />
        </Sheet>
      )}
      {editingOwner && <ClientOwnerSheet page={page} onClose={() => setEditingOwner(false)} />}
      {addingContact && (
        <CompanyContactForm company={page} onClose={() => setAddingContact(false)} />
      )}
      {contactId && seeContacts && !inviting && (
        <ContactDetails
          contact={selectedContact}
          pending={contact.isPending}
          onClose={() => showContact(undefined)}
          edit={mayManageContacts}
          company={page}
          onInvite={mayInvite ? startInvite : undefined}
        />
      )}
    </>
  );
}

// ---- Header and figures --------------------------------------------------------------------------

function ClientHead({
  page,
  owed,
  owedPending,
  renaming,
  onRename,
  onRenamed,
  onMore,
  onOwner,
}: {
  page: ClientPage;
  owed: Owed | undefined;
  owedPending: boolean;
  renaming: boolean;
  onRename?: () => void;
  onRenamed: () => void;
  onMore: () => void;
  onOwner?: () => void;
}) {
  const actions = useClientActions();
  const { me } = Route.useRouteContext();
  const party = useQuery(orpc.party.get.queryOptions({ input: { id: page.id } }));
  const invoices = useQuery({
    ...orpc.invoice.list.queryOptions({ input: { companyId: page.id, limit: 100 } }),
    enabled: can(me, "invoice.view.project"),
  });
  const facts = [
    party.data?.countryName,
    party.data?.website,
    party.data?.email,
    `Client since ${SINCE.format(page.createdAt)}`,
  ].filter((one): one is string => Boolean(one));

  const active = page.projects.filter((one) => one.status === "active");
  const onHold = page.projects.filter((one) => one.status === "on_hold").length;
  const openTasks = active.reduce((sum, one) => sum + one.openTaskCount, 0);
  const openDeals = page.deals.filter((one) => one.outcome === "open");
  const [year] = useState(() => String(new Date().getFullYear()));
  const billed = new Map<string, number>();
  for (const one of invoices.data?.invoices ?? []) {
    if (one.state !== "draft" && one.state !== "void" && one.issuedOn?.startsWith(year)) {
      billed.set(one.currency, (billed.get(one.currency) ?? 0) + one.totalMinor);
    }
  }
  const dealValue = new Map<string, number>();
  for (const one of openDeals) {
    dealValue.set(one.currency, (dealValue.get(one.currency) ?? 0) + one.valueMinor);
  }

  return (
    <header className="px-[30px] pt-6 pb-5 max-md:px-4 max-md:pt-3">
      <div className="flex items-center gap-4 max-md:flex-wrap max-md:gap-y-3">
        <ClientMark name={page.name} size="lg" />
        <div className="min-w-0 flex-1 max-md:basis-[calc(100%-5rem)]">
          <h1 className="m-0 text-xl leading-[1.25] font-semibold tracking-[-0.02em]">
            {renaming ? (
              <RenameField
                value={page.name}
                label="Client name"
                onDone={(name) => {
                  onRenamed();
                  if (name !== null) {
                    actions.rename(page, name);
                  }
                }}
              />
            ) : (
              <span
                onDoubleClick={onRename}
                title={onRename ? "Double-click or R to rename" : undefined}
              >
                {page.name}
              </span>
            )}
          </h1>
          <p className="m-0 mt-1 flex flex-wrap gap-x-3 gap-y-0.5 text-sm text-muted">
            {facts.map((fact) => (
              <span key={fact} className="truncate">
                {fact}
              </span>
            ))}
          </p>
        </div>
        <button
          type="button"
          onClick={onMore}
          className="inline-flex h-8 flex-none cursor-pointer items-center gap-1.5 rounded-full border-0 bg-glass-hover px-3 font-[inherit] text-sm text-ink shadow-[inset_0_0_0_1px_var(--color-line)] hover:bg-hover @[1000px]:hidden"
        >
          <Glyph name="people" size={13} /> Contacts and more
        </button>
      </div>
      <dl className="m-0 mt-4 flex flex-wrap gap-x-6 gap-y-2 text-sm">
        <div className="flex items-center gap-2">
          <dt className="text-muted">Client owner</dt>
          <dd className="m-0 font-medium">
            {onOwner ? (
              <button
                type="button"
                className="cursor-pointer rounded-lg border-0 bg-hover px-2 py-1 font-[inherit] text-ink hover:bg-glass-hover"
                onClick={onOwner}
              >
                {page.owner?.name ?? "Assign owner"}
              </button>
            ) : (
              (page.owner?.name ?? "Unassigned")
            )}
          </dd>
        </div>
        <div className="flex items-center gap-2">
          <dt className="text-muted">Last activity</dt>
          <dd className="m-0 font-medium" suppressHydrationWarning>
            {age(page.lastActivityAt)}
          </dd>
        </div>
        {page.nextMilestone && (
          <div className="flex items-center gap-2">
            <dt className="text-muted">Next milestone</dt>
            <dd className="m-0 font-medium">
              <Link
                to="/projects/$projectId"
                params={{ projectId: page.nextMilestone.projectId }}
                className="text-ink underline-offset-4 hover:underline"
              >
                {page.nextMilestone.title} · {formatDay(page.nextMilestone.dueOn)}
              </Link>
            </dd>
          </div>
        )}
      </dl>
      <dl className="m-0 mt-5 grid grid-cols-[repeat(auto-fill,minmax(128px,1fr))] gap-x-8 gap-y-4">
        <Figure
          label="Active projects"
          value={String(active.length)}
          note={onHold > 0 ? `${onHold} on hold` : undefined}
        />
        <Figure label="Open tasks" value={String(openTasks)} note="on running projects" />
        <Figure label="Waiting on them" value={String(page.waitingCount)} />
        <Figure
          label="Owes"
          mono={Boolean(owed)}
          value={owed ? sums(owed.owed) : owedPending ? "…" : "Nothing"}
          tone={owed && owed.lateCount > 0 ? "bad" : undefined}
          note={owed && owed.lateCount > 0 ? `${count(owed.lateCount, "invoice")} late` : undefined}
        />
        <Figure
          label={`Billed in ${year}`}
          mono={billed.size > 0}
          value={sums(billed) || (invoices.isPending ? "…" : "Nothing yet")}
        />
        <Figure
          label="Open deals"
          value={String(openDeals.length)}
          mono={false}
          note={openDeals.length > 0 ? sums(dealValue) : undefined}
        />
      </dl>
    </header>
  );
}

function Figure({
  label,
  value,
  note,
  tone,
  mono,
}: {
  label: string;
  /** "$4,800 + €900" reads one currency per line. */
  value: string;
  note?: string;
  tone?: "bad";
  mono?: boolean;
}) {
  const lines = value.split(" + ");
  return (
    <div className="min-w-0">
      <dt className="text-sm text-muted">{label}</dt>
      <dd
        className={`m-0 mt-1 leading-tight font-semibold tabular-nums ${lines.length > 1 ? "text-base" : "text-lg"} ${mono ? "font-mono" : ""} ${tone === "bad" ? "text-bad" : "text-ink"}`}
      >
        {lines.map((line) => (
          <span key={line} className="block truncate">
            {line}
          </span>
        ))}
      </dd>
      {note && <dd className="m-0 mt-0.5 text-xs text-faint">{note}</dd>}
    </div>
  );
}

function ClientOwnerSheet({ page, onClose }: { page: ClientPage; onClose: () => void }) {
  const queryClient = useQueryClient();
  const team = useQuery(orpc.member.list.queryOptions());
  const [ownerId, setOwnerId] = useState(page.owner?.id ?? "");
  const save = useMutation({
    mutationFn: () => client.company.updateOwner({ id: page.id, ownerId: ownerId || null }),
    onSuccess: ({ owner }) => {
      queryClient.setQueryData<ClientPage>(clientQuery(page.id).queryKey, (current) =>
        current ? { ...current, owner } : current,
      );
      void queryClient.invalidateQueries({ queryKey: orpc.company.key() });
      onClose();
    },
  });

  return (
    <Sheet label="Client owner" onClose={onClose}>
      <form
        className="flex flex-col gap-3 px-5 pb-5"
        onSubmit={(event) => {
          event.preventDefault();
          if (team.isSuccess && !save.isPending) {
            save.mutate();
          }
        }}
      >
        <label htmlFor="client-owner" className="text-sm font-medium">
          Owner for {page.name}
        </label>
        <select
          id="client-owner"
          className="control rounded-xl"
          value={ownerId}
          onChange={(event) => setOwnerId(event.target.value)}
          disabled={!team.isSuccess || save.isPending}
        >
          <option value="">Unassigned</option>
          {(team.data ?? []).map((one) => (
            <option key={one.id} value={one.id}>
              {one.name}
            </option>
          ))}
        </select>
        {team.isError && (
          <p role="alert" className="m-0 text-sm text-bad">
            Couldn’t load the team.
          </p>
        )}
        {save.isError && (
          <p role="alert" className="m-0 text-sm text-bad">
            Couldn’t save the owner. Try again.
          </p>
        )}
        <div className="flex justify-end gap-2">
          <Button tone="quiet" onClick={onClose}>
            Cancel
          </Button>
          <Button
            submit
            tone="primary"
            disabled={!team.isSuccess || save.isPending || ownerId === (page.owner?.id ?? "")}
          >
            {save.isPending ? "Saving…" : "Save owner"}
          </Button>
        </div>
      </form>
    </Sheet>
  );
}

// ---- Work ----------------------------------------------------------------------------------------

function hubProjectDetails(project: ClientPage["projects"][number]) {
  const total = project.completedTaskCount + project.openTaskCount;
  return {
    sub: (
      <>
        {project.lead?.name}
        {project.lead && " · "}
        <span suppressHydrationWarning>Activity · {age(project.lastActivityAt)}</span>
      </>
    ),
    meta: (
      <span className="inline-flex items-center gap-2 max-sm:hidden">
        {project.waitingCount > 0 && (
          <span className="text-wait-ink">{project.waitingCount} waiting</span>
        )}
        {project.health && <ProjectHealth health={project.health} />}
      </span>
    ),
    due: project.dueOn ? dueDay(project.dueOn, { closed: project.status === "done" }) : undefined,
    tail:
      total > 0 ? (
        <span className="flex items-center gap-1.5 text-xs text-muted tabular-nums">
          <Progress done={project.completedTaskCount} total={total} width="w-10 max-sm:hidden" />
          <span title={`${project.completedTaskCount} of ${total} tasks done`}>
            {project.completedTaskCount}/{total}
          </span>
        </span>
      ) : undefined,
  };
}

function ClientWork({
  page,
  newProject,
  mayStart,
}: {
  page: ClientPage;
  newProject: React.RefObject<NewProjectHandle | null>;
  mayStart: boolean;
}) {
  const router = useRouter();
  const actions = useProjectActions();
  const [collapsed, setCollapsed] = useState<ReadonlyMap<string, boolean>>(new Map());
  const [peekId, setPeekId] = useState<string | null>(null);
  const [renamingId, setRenamingId] = useState<string | null>(null);

  const programmeGroups = groupByProgramme(page.projects).map(({ programme, items }) => ({
    programme,
    groups: PROJECT_STATUSES.flatMap((status) => {
      const projects = items
        .filter((one) => one.status === status)
        .sort((a, b) => a.name.localeCompare(b.name));
      const key = `${programme?.id ?? "direct"}:${status}`;
      return projects.length > 0
        ? [{ key, status, projects, collapsed: collapsed.get(key) ?? status === "done" }]
        : [];
    }),
  }));
  const visible = programmeGroups.flatMap(({ groups }) =>
    groups.flatMap((one) => (one.collapsed ? [] : one.projects)),
  );
  const nav = useListNav({
    items: visible,
    getId: (one) => one.id,
    subjectOf: (one) => ({
      key: page.name,
      label: one.name,
      icon: <ProjectGlyph status={one.status} />,
    }),
    noun: ["project", "projects"],
    onOpen: (one) => openProject(router, one),
    onPeek: (one) => setPeekId(one?.id ?? null),
    peekId,
  });
  useProjectKeys({ actions, targets: nav.targets, onRename: (one) => setRenamingId(one.id) });
  const menuExtra = (one: ProjectSummary): Array<MenuEntry> => [
    {
      id: "open",
      label: "Open",
      icon: <Glyph name="chevronRight" size={14} />,
      keys: "enter",
      onSelect: () => openProject(router, one),
    },
    {
      id: "peek",
      label: "Peek",
      icon: <Glyph name="search" size={14} />,
      keys: "space",
      onSelect: () => setPeekId(one.id),
    },
  ];

  return (
    <>
      {(page.clientRequests.length > 0 || page.canCreateClientRequest) && (
        <div className="px-[30px] py-4 max-md:px-4">
          <ClientRequests
            companyId={page.id}
            requests={page.clientRequests}
            canCreate={page.canCreateClientRequest}
          />
        </div>
      )}
      <ClientProgrammes companyId={page.id} />
      {mayStart && (
        <div className="px-3 pt-2 pb-1">
          <NewProjectLine
            ref={newProject}
            companyId={page.id}
            placeholder={`Start a project for ${page.name}…`}
          />
        </div>
      )}
      {page.projects.length === 0 ? (
        <EmptyState>
          {mayStart
            ? `No projects for ${page.name} yet. Start one above.`
            : `No projects for ${page.name} that you can see.`}
        </EmptyState>
      ) : (
        <List label={`${page.name}'s projects`} {...nav.listProps} className="pb-28">
          {programmeGroups.map(({ programme, groups }) => (
            <section
              key={programme?.id ?? "direct"}
              aria-label={programme?.name ?? "Direct projects"}
            >
              {(programme || programmeGroups.length > 1) && (
                <h2 className="m-0 px-6 pt-4 pb-2 text-sm font-semibold">
                  {programme?.name ?? "Direct projects"}
                </h2>
              )}
              {groups.map((one) => (
                <div key={one.status}>
                  <GroupHeader
                    icon={<ProjectGlyph status={one.status} />}
                    label={one.status === "done" ? "Done projects" : projectStatusWords[one.status]}
                    count={one.projects.length}
                    collapsed={one.collapsed}
                    onToggle={() =>
                      setCollapsed((current) => new Map(current).set(one.key, !one.collapsed))
                    }
                  />
                  {!one.collapsed &&
                    one.projects.map((project) => (
                      <ProjectRow
                        key={project.id}
                        project={project}
                        rowProps={nav.rowProps(project)}
                        actions={actions}
                        targets={() => (nav.selection.has(project.id) ? nav.selected : [project])}
                        menuExtra={menuExtra(project)}
                        showClient={false}
                        details={hubProjectDetails(project)}
                        renaming={renamingId === project.id}
                        onRename={(target) => setRenamingId(target.id)}
                        onRenamed={() => setRenamingId(null)}
                      />
                    ))}
                </div>
              ))}
            </section>
          ))}
        </List>
      )}
      {peekId && (
        <ProjectPeek
          projectId={peekId}
          actions={actions}
          onClose={() => setPeekId(null)}
          onExpand={() => openProject(router, { id: peekId })}
        />
      )}
      <BulkBar
        count={nav.selection.size}
        noun={["project", "projects"]}
        onClear={nav.clearSelection}
        actions={[
          { label: "Status", keys: "s", onClick: () => actions.pickStatus(nav.selected) },
          { label: "On hold", onClick: () => actions.setStatus(nav.selected, "on_hold") },
          { label: "Done", keys: "e", onClick: () => actions.setStatus(nav.selected, "done") },
        ]}
      />
      <Dock
        items={[
          { keys: "space", label: "peek project", ids: ["list.peek"] },
          ...(mayStart ? [{ keys: "c", label: "new project", ids: ["client-page.new"] }] : []),
          { keys: "alt+2", label: "money", ids: ["client-page.tab-money"] },
          { keys: "mod+k", label: "everything", ids: ["command.open"] },
        ]}
      />
    </>
  );
}

// ---- Money, documents, chat ----------------------------------------------------------------------

function ClientMoney({ companyId }: { companyId: string }) {
  const router = useRouter();
  const invoices = useQuery(orpc.invoice.list.queryOptions({ input: { companyId, limit: 100 } }));
  const list = invoices.data?.invoices ?? [];
  const open = (invoice: InvoiceSummary) =>
    void router.navigate({ href: hrefFor(router, "invoice", invoice) ?? "/finance" });
  const nav = useListNav({
    items: list,
    getId: (one) => one.id,
    subjectOf: (one) => ({
      key: invoiceKey(one.number),
      label: money(one.totalMinor, one.currency),
    }),
    noun: ["invoice", "invoices"],
    onOpen: open,
    selectable: false,
  });
  if (invoices.isPending) {
    return <ListSkeleton />;
  }
  if (invoices.isError) {
    return (
      <EmptyState next={<Button onClick={() => void invoices.refetch()}>Try again</Button>}>
        Couldn’t load the invoices.
      </EmptyState>
    );
  }
  if (list.length === 0) {
    return <EmptyState>No invoices for this client yet.</EmptyState>;
  }
  return (
    <List label="Invoices" {...nav.listProps} className="pt-2 pb-28">
      {list.map((invoice) => (
        <InvoiceRow
          key={invoice.id}
          invoice={invoice}
          meta={invoice.programme?.name}
          rowProps={nav.rowProps(invoice)}
          onOpen={() => open(invoice)}
        />
      ))}
    </List>
  );
}

function ClientDocuments({ companyId }: { companyId: string }) {
  const router = useRouter();
  const documents = useQuery(orpc.document.list.queryOptions({ input: { companyId } }));
  const list = documents.data ?? [];
  const open = (one: { id: string }) =>
    void router.navigate({ to: "/documents/$documentId", params: { documentId: one.id } });
  const nav = useListNav({
    items: list,
    getId: (one) => one.id,
    subjectOf: (one) => ({ key: "Document", label: one.title }),
    noun: ["document", "documents"],
    onOpen: open,
    selectable: false,
  });
  if (documents.isPending) {
    return <ListSkeleton />;
  }
  if (documents.isError) {
    return (
      <EmptyState next={<Button onClick={() => void documents.refetch()}>Try again</Button>}>
        Couldn’t load the documents.
      </EmptyState>
    );
  }
  if (list.length === 0) {
    return <EmptyState>No documents for this client yet.</EmptyState>;
  }
  return (
    <List label="Documents" {...nav.listProps} className="pt-2 pb-28">
      {list.map((one) => (
        <Row
          key={one.id}
          {...nav.rowProps(one)}
          onContextMenu={contextMenu([
            {
              id: "open",
              label: "Open",
              icon: <Glyph name="chevronRight" size={14} />,
              keys: "enter",
              onSelect: () => open(one),
            },
          ])}
          lead={<Glyph name="document" size={14} />}
          title={one.title}
          sub={
            one.status === "sent" || one.status === "partly_signed"
              ? `${one.signers.signed} of ${one.signers.total} signed`
              : DOCUMENT_STATUS_LABELS[one.status]
          }
          meta={[one.programme?.name, one.project?.name ?? one.deal?.title]
            .filter(Boolean)
            .join(" · ")}
          due={{ label: age(one.updatedAt), tone: "plain" }}
          dim={one.status === "void" || one.status === "superseded" || one.status === "expired"}
        />
      ))}
    </List>
  );
}

function ClientChat({ companyId }: { companyId: string }) {
  const router = useRouter();
  const channels = useQuery(orpc.channel.list.queryOptions());
  const list = (channels.data?.channels ?? [])
    .filter((one) => one.kind === "client" && one.company?.id === companyId)
    .sort((a, b) => (b.lastMessageAt?.getTime() ?? 0) - (a.lastMessageAt?.getTime() ?? 0));
  const open = (one: { id: string }) =>
    void router.navigate({ to: "/channels/$channelId", params: { channelId: one.id } });
  const nav = useListNav({
    items: list,
    getId: (one) => one.id,
    subjectOf: (one) => ({ key: "Channel", label: one.name }),
    noun: ["channel", "channels"],
    onOpen: open,
    selectable: false,
  });
  if (channels.isPending) {
    return <ListSkeleton />;
  }
  if (list.length === 0) {
    return (
      <EmptyState>
        No client chat yet. Each project for this client gets one, shared with their portal.
      </EmptyState>
    );
  }
  return (
    <List label="Client chat" {...nav.listProps} className="pt-2 pb-28">
      {list.map((one) => (
        <Row
          key={one.id}
          {...nav.rowProps(one)}
          onContextMenu={contextMenu([
            {
              id: "open",
              label: "Open",
              icon: <Glyph name="chevronRight" size={14} />,
              keys: "enter",
              onSelect: () => open(one),
            },
          ])}
          lead={<Glyph name="chat" size={14} />}
          title={one.project?.name ?? one.name}
          meta={one.programme?.name}
          sub={one.unreadCount > 0 ? `${count(one.unreadCount, "unread message")}` : undefined}
          due={{ label: one.lastMessageAt ? age(one.lastMessageAt) : "", tone: "plain" }}
          tail={
            one.mentionCount > 0 ? (
              <span className="text-sm font-semibold text-ink">@{one.mentionCount}</span>
            ) : (
              <span />
            )
          }
        />
      ))}
    </List>
  );
}

// ---- Rail ----------------------------------------------------------------------------------------

function RailHead({ children, action }: { children: ReactNode; action?: ReactNode }) {
  return (
    <div className="flex items-center justify-between gap-2">
      <RailLabel>{children}</RailLabel>
      {action}
    </div>
  );
}

const railLink = "truncate text-ink no-underline hover:underline";
const railAction =
  "mt-3 inline-flex cursor-pointer items-center gap-1 border-0 bg-transparent p-0 font-[inherit] text-xs text-muted no-underline hover:text-ink";

function ContactDetails({
  contact,
  pending,
  company,
  edit,
  onClose,
  onInvite,
}: {
  contact: Contact | undefined;
  pending: boolean;
  company: ClientPage;
  edit: boolean;
  onClose: () => void;
  onInvite?: (contact: Contact) => void;
}) {
  const [editing, setEditing] = useState(false);
  if (contact && editing) {
    return (
      <CompanyContactForm company={company} contact={contact} onClose={() => setEditing(false)} />
    );
  }
  return (
    <Sheet label={contact?.name ?? "Contact"} onClose={onClose}>
      <div className="flex flex-col gap-4 px-5 pt-2 pb-5">
        {contact ? (
          <>
            <div className="flex items-center gap-3">
              <Avatar name={contact.name} size="lg" title={false} />
              <div className="min-w-0">
                <h2 className="m-0 text-lg font-semibold [overflow-wrap:anywhere]">
                  {contact.name}
                </h2>
                <p className="mt-1 mb-0 text-sm text-muted [overflow-wrap:anywhere]">
                  {[contact.title, company.name, !contact.active && "Archived"]
                    .filter(Boolean)
                    .join(" · ")}
                </p>
              </div>
            </div>
            {(contact.email || contact.phone) && (
              <dl className="m-0 grid grid-cols-[auto_minmax(0,1fr)] gap-x-4 gap-y-2 text-sm">
                {contact.email && (
                  <>
                    <dt className="text-muted">Email</dt>
                    <dd className="m-0 [overflow-wrap:anywhere]">
                      <a className="text-ink" href={`mailto:${contact.email}`}>
                        {contact.email}
                      </a>
                    </dd>
                  </>
                )}
                {contact.phone && (
                  <>
                    <dt className="text-muted">Phone</dt>
                    <dd className="m-0 [overflow-wrap:anywhere]">{contact.phone}</dd>
                  </>
                )}
              </dl>
            )}
            <div className="flex flex-wrap justify-end gap-2">
              <Button tone="quiet" onClick={onClose}>
                Close
              </Button>
              {edit && (
                <Button icon="compose" onClick={() => setEditing(true)}>
                  Edit contact
                </Button>
              )}
              {onInvite && contact.active && contact.email && (
                <Button icon="link" onClick={() => onInvite(contact)}>
                  Invite to portal
                </Button>
              )}
            </div>
          </>
        ) : (
          <p role="status" className="m-0 text-sm text-muted">
            {pending ? "Loading contact…" : "This contact is unavailable."}
          </p>
        )}
      </div>
    </Sheet>
  );
}

function ContactRailRow({
  contact,
  onOpen,
  status,
}: {
  contact: Contact;
  onOpen: () => void;
  status?: "Portal" | "Invited";
}) {
  return (
    <li>
      <button
        type="button"
        onClick={onOpen}
        className="flex w-full min-w-0 cursor-pointer items-center gap-2.5 rounded-xl border-0 bg-transparent py-1 text-left text-sm text-ink hover:bg-hover focus-visible:bg-hover"
      >
        <Avatar name={contact.name} size="lg" title={false} />
        <span className="min-w-0 flex-1">
          <span className="block truncate font-medium">{contact.name}</span>
          {(contact.title || contact.email) && (
            <span className="block truncate text-xs text-muted">
              {contact.title || contact.email}
            </span>
          )}
        </span>
        {status && (
          <span className={status === "Invited" ? "text-xs text-wait-ink" : "text-xs text-faint"}>
            {status}
          </span>
        )}
      </button>
    </li>
  );
}

function ClientRail({
  page,
  onInvite,
  onAddContact,
  onContact,
}: {
  page: ClientPage;
  onInvite?: (contact?: Contact) => void;
  onAddContact?: () => void;
  onContact: (contact: Contact) => void;
}) {
  const { me } = Route.useRouteContext();
  const navigate = useNavigate({ from: "/clients/$companyId" });
  const seePeople = can(me, "people.view");
  const seeContacts = can(me, "contact.view.all");
  const [showArchived, setShowArchived] = useState(false);
  const seeMoney = can(me, "invoice.view.project");
  const seeDocuments = canAny(me, [
    "document.view.own",
    "document.view.project",
    "document.view.all",
  ]);
  const people = useQuery({ ...orpc.member.people.queryOptions(), enabled: seePeople });
  const members = (people.data ?? []).filter(
    (one) => one.client && one.company?.id === page.id && !one.removedAt,
  );
  const allContacts = useQuery({
    ...orpc.contact.list.queryOptions({ input: { companyId: page.id, includeInactive: true } }),
    enabled: seeContacts && showArchived,
  });
  const archived = (allContacts.data ?? []).filter((one) => !one.active);
  const invites = useQuery({ ...orpc.invitation.list.queryOptions(), enabled: Boolean(onInvite) });
  const invited = (invites.data ?? []).filter(
    (one) => one.client && one.company?.id === page.id && one.state === "pending",
  );
  const memberEmails = new Set(members.map((one) => one.email.toLowerCase()));
  const invitedEmails = new Set(invited.map((one) => one.email.toLowerCase()));
  const contactEmails = new Set(page.contacts.map((one) => one.email?.toLowerCase()));
  const otherMembers = members.filter((one) => !contactEmails.has(one.email.toLowerCase()));
  const otherInvites = invited.filter((one) => !contactEmails.has(one.email.toLowerCase()));
  const documents = useQuery({
    ...orpc.document.list.queryOptions({ input: { companyId: page.id, status: "open" } }),
    enabled: seeDocuments,
  });
  const invoices = useQuery({
    ...orpc.invoice.list.queryOptions({
      input: { companyId: page.id, state: "open", limit: 100 },
    }),
    enabled: seeMoney,
  });
  const channels = useQuery(orpc.channel.list.queryOptions());
  const latest = (channels.data?.channels ?? [])
    .filter((one) => one.kind === "client" && one.company?.id === page.id && one.lastMessageAt)
    .sort((a, b) => (b.lastMessageAt?.getTime() ?? 0) - (a.lastMessageAt?.getTime() ?? 0))[0];
  const messages = useQuery({
    ...orpc.message.list.queryOptions({ input: { channelId: latest?.id ?? "", limit: 3 } }),
    enabled: Boolean(latest),
  });
  const deals = page.deals.filter((one) => one.outcome === "open");
  const goTab = (tab: Tab) => void navigate({ search: { tab } });

  return (
    <Rail label={`About ${page.name}`}>
      {(seeContacts || onAddContact) && (
        <>
          <RailHead
            action={
              onAddContact && (
                <button type="button" className={railAction} onClick={onAddContact}>
                  <Glyph name="plus" size={11} /> Add contact
                </button>
              )
            }
          >
            Contacts
          </RailHead>
          {seeContacts && (
            <>
              {page.contacts.length === 0 ? (
                <p className="m-0 py-1 text-sm text-muted">No contacts yet.</p>
              ) : (
                <ul className="m-0 flex list-none flex-col gap-1 p-0 py-1">
                  {page.contacts.map((one) => {
                    const email = one.email?.toLowerCase();
                    return (
                      <ContactRailRow
                        key={one.id}
                        contact={one}
                        onOpen={() => onContact(one)}
                        status={
                          email && memberEmails.has(email)
                            ? "Portal"
                            : email && invitedEmails.has(email)
                              ? "Invited"
                              : undefined
                        }
                      />
                    );
                  })}
                </ul>
              )}
              <button
                type="button"
                className={`${railAction} !mt-1`}
                aria-expanded={showArchived}
                onClick={() => setShowArchived(!showArchived)}
              >
                {showArchived ? "Hide archived contacts" : "Show archived contacts"}
              </button>
              {showArchived &&
                (archived.length ? (
                  <ul className="m-0 flex list-none flex-col gap-1 p-0 py-1">
                    {archived.map((one) => (
                      <ContactRailRow key={one.id} contact={one} onOpen={() => onContact(one)} />
                    ))}
                  </ul>
                ) : (
                  <p role="status" className="m-0 py-1 text-sm text-muted">
                    {allContacts.isPending
                      ? "Loading archived contacts…"
                      : allContacts.isError
                        ? "Couldn’t load archived contacts."
                        : "No archived contacts."}
                  </p>
                ))}
            </>
          )}
        </>
      )}
      {(onInvite || otherMembers.length > 0 || otherInvites.length > 0) && (
        <RailHead
          action={
            onInvite && (
              <button type="button" className={railAction} onClick={() => onInvite()}>
                <Glyph name="plus" size={11} /> Invite to portal
              </button>
            )
          }
        >
          Portal access
        </RailHead>
      )}
      {(otherMembers.length > 0 || otherInvites.length > 0) && (
        <ul className="m-0 flex list-none flex-col gap-2 p-0 py-1">
          {otherMembers.map((one) => (
            <li key={one.id} className="flex min-w-0 items-center gap-2.5 text-sm">
              <Avatar name={one.name} size="lg" title={false} />
              <span className="min-w-0 flex-1">
                <span className="block truncate font-medium">{one.name}</span>
                <span className="block truncate text-xs text-muted">
                  {one.roles.map((role) => role.name).join(", ") || one.email}
                </span>
              </span>
              <span className="text-xs text-faint">portal</span>
            </li>
          ))}
          {otherInvites.map((one) => (
            <li key={one.id} className="flex min-w-0 items-center gap-2.5 text-sm">
              <Avatar name={one.email} size="lg" title={false} />
              <span className="min-w-0 flex-1">
                <span className="block truncate font-medium">{one.email}</span>
                <span className="block truncate text-xs text-muted">
                  {one.roles.map((role) => role.name).join(", ")}
                </span>
              </span>
              <span className="text-xs text-wait-ink">invited</span>
            </li>
          ))}
        </ul>
      )}

      {seeDocuments && (
        <>
          <RailHead
            action={
              <button type="button" className={railAction} onClick={() => goTab("documents")}>
                All
              </button>
            }
          >
            Open documents
          </RailHead>
          <RailList
            empty="None waiting."
            items={(documents.data ?? []).slice(0, 4).map((one) => ({
              id: one.id,
              href: `/documents/${one.id}`,
              title: one.title,
              hint:
                one.status === "sent" || one.status === "partly_signed"
                  ? `${one.signers.signed} of ${one.signers.total} signed`
                  : DOCUMENT_STATUS_LABELS[one.status].toLowerCase(),
              tone: one.status === "partly_signed" || one.status === "sent" ? "wait" : undefined,
            }))}
          />
        </>
      )}

      {seeMoney && (
        <>
          <RailHead
            action={
              <button type="button" className={railAction} onClick={() => goTab("money")}>
                Money
              </button>
            }
          >
            Open invoices
          </RailHead>
          <RailList
            empty="Nothing owed."
            items={(invoices.data?.invoices ?? []).slice(0, 4).map((one) => {
              const due = one.dueOn ? dueDay(one.dueOn) : null;
              return {
                id: one.id,
                href: `/money/${one.id}`,
                key: invoiceKey(one.number),
                title: money(one.dueMinor, one.currency, { whole: true }),
                hint: one.overdue ? `${due?.label ?? "late"}` : due ? `due ${due.label}` : "",
                tone: one.overdue ? "bad" : undefined,
              };
            })}
          />
        </>
      )}

      {deals.length > 0 && (
        <>
          <RailHead>Open deals</RailHead>
          <RailList
            empty=""
            items={deals.slice(0, 4).map((one) => ({
              id: one.id,
              href: `/pipeline/${one.id}`,
              title: one.title,
              hint: `${one.stage.name} · ${money(one.valueMinor, one.currency, { whole: true, compact: true })}`,
            }))}
          />
        </>
      )}

      {latest && (
        <>
          <RailHead
            action={
              <Link
                to="/channels/$channelId"
                params={{ channelId: latest.id }}
                className={railAction}
              >
                Open
              </Link>
            }
          >
            {latest.project?.name ?? "Client chat"}
          </RailHead>
          <ul className="m-0 flex list-none flex-col gap-1.5 p-0 py-1">
            {(messages.data?.messages ?? [])
              .filter((one) => !one.deletedAt)
              .slice(-2)
              .map((one) => (
                <li key={one.id} className="line-clamp-2 text-sm leading-[1.45] text-muted">
                  <b className="font-medium text-ink">{one.author.name.split(" ")[0]}</b> {one.body}{" "}
                  <span className="text-faint">· {age(one.createdAt)}</span>
                </li>
              ))}
          </ul>
        </>
      )}
    </Rail>
  );
}

function RailList({
  items,
  empty,
}: {
  items: ReadonlyArray<{
    id: string;
    href: string;
    key?: string;
    title: string;
    hint?: string;
    tone?: "bad" | "wait";
  }>;
  empty: string;
}) {
  if (items.length === 0) {
    return empty ? <p className="m-0 py-1 text-sm text-muted">{empty}</p> : null;
  }
  return (
    <ul className="m-0 flex list-none flex-col p-0">
      {items.map((one) => (
        <li key={one.id} className="flex h-7 min-w-0 items-center gap-2 text-sm">
          {one.key && <span className="flex-none font-mono text-xs text-faint">{one.key}</span>}
          <HrefLink href={one.href} className={`${railLink} min-w-0 flex-1`}>
            {one.title}
          </HrefLink>
          {one.hint && (
            <span
              className={`flex-none text-xs ${one.tone === "bad" ? "text-bad" : one.tone === "wait" ? "text-wait-ink" : "text-faint"}`}
            >
              {one.hint}
            </span>
          )}
        </li>
      ))}
    </ul>
  );
}
