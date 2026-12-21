// The primitives, every state, in one page (development only, not in the sidebar). Pages are built
// from these; check a change here in light and dark before it reaches a page. The list at the end
// runs the real keyboard model on sample rows kept in this page, so nothing here writes data.
import { createFileRoute, notFound } from "@tanstack/react-router";
import { useState } from "react";
import type { ReactNode } from "react";

import { dueDay, money, taskKey } from "#/lib/format.ts";
import { useKeys, useSubject } from "#/lib/keys/index.ts";
import type { KeyBinding } from "#/lib/keys/index.ts";
import { useListNav } from "#/lib/keys/index.ts";
import type { TaskStatus } from "#/lib/tasks.ts";
import { isClosed } from "#/lib/tasks.ts";
import { themeChoice } from "#/lib/theme.ts";
import type { ThemeChoice } from "#/lib/theme.ts";
import { Button, IconButton } from "#/ui/button.tsx";
import { FilterChips, filterSearch, useUrlFilters, Capsules } from "#/ui/capsules.tsx";
import type { FilterField } from "#/ui/capsules.tsx";
import { AgentStrip, BigFigure, EmptyState, Suggestion } from "#/ui/content.tsx";
import { Glyph } from "#/ui/icons.tsx";
import { Kbd, Keys } from "#/ui/kbd.tsx";
import { GroupHeader, InboxRow, List, PropRow, Rail, RailLabel, Row } from "#/ui/list.tsx";
import { contextMenu, MenuButton, openPicker } from "#/ui/menu.tsx";
import type { MenuEntry } from "#/ui/menu.tsx";
import { NavItem } from "#/ui/nav-item.tsx";
import { BulkBar, Dock, PageHeader, Peek, Sheet } from "#/ui/pane.tsx";
import { AgentChip, AgentMark, Avatar, AvatarStack } from "#/ui/people.tsx";
import { priorityOptions, statusOptions } from "#/ui/pickers.tsx";
import { Priority, RowCheck, Status } from "#/ui/status.tsx";
import type { PriorityKind, StatusKind } from "#/ui/status.tsx";
import { Thread } from "#/ui/thread.tsx";
import { toast } from "#/ui/toast.tsx";

export const Route = createFileRoute("/_app/ui")({
  beforeLoad: () => {
    if (!import.meta.env.DEV) {
      throw notFound();
    }
  },
  validateSearch: filterSearch,
  staticData: { pane: "bare", dashboard: "personal" },
  head: () => ({ meta: [{ title: "Primitives · Basewyse" }] }),
  component: GalleryPage,
});

// ---- Sample rows --------------------------------------------------------------------------------

interface Sample {
  id: string;
  number: number;
  title: string;
  status: TaskStatus;
  priority: PriorityKind;
  dueOn: string | null;
  project: string;
  people: ReadonlyArray<string>;
  agent?: boolean;
}

const day = (offset: number) => {
  const date = new Date();
  date.setDate(date.getDate() + offset);
  return `${date.getFullYear()}-${String(date.getMonth() + 1).padStart(2, "0")}-${String(date.getDate()).padStart(2, "0")}`;
};

const SAMPLES: ReadonlyArray<Sample> = [
  {
    id: "s1",
    number: 214,
    title: "Homepage hero copy, second pass",
    status: "doing",
    priority: "urgent",
    dueOn: day(-2),
    project: "Harbour & Pine · Website rebuild",
    people: ["Sara Kim"],
  },
  {
    id: "s2",
    number: 218,
    title: "Export the brand colours for print",
    status: "doing",
    priority: "high",
    dueOn: day(0),
    project: "Harbour & Pine · Brand refresh",
    people: ["Hammad Majid", "Sara Kim"],
  },
  {
    id: "s3",
    number: 221,
    title: "Draft the monthly report",
    status: "doing",
    priority: "normal",
    dueOn: day(1),
    project: "Cedar Clinic · Retainer",
    people: ["Hammad's agent"],
    agent: true,
  },
  {
    id: "s4",
    number: 225,
    title: "Fix the booking form on small phones",
    status: "to_do",
    priority: "high",
    dueOn: day(4),
    project: "Cedar Clinic · Patient portal",
    people: ["Leo Park"],
  },
  {
    id: "s5",
    number: 230,
    title: "Collect logos from the client",
    status: "to_do",
    priority: "low",
    dueOn: day(12),
    project: "Juniper Learning · Course site",
    people: [],
  },
  {
    id: "s6",
    number: 207,
    title: "Accessibility review of the checkout",
    status: "in_review",
    priority: "normal",
    dueOn: day(2),
    project: "Ember Health · Shop",
    people: ["Ana Ruiz"],
  },
  {
    id: "s7",
    number: 199,
    title: "Try a darker footer",
    status: "backlog",
    priority: "none",
    dueOn: null,
    project: "Internal",
    people: [],
  },
  {
    id: "s8",
    number: 190,
    title: "Kick-off call notes",
    status: "done",
    priority: "normal",
    dueOn: day(-6),
    project: "Juniper Learning · Course site",
    people: ["Sara Kim"],
  },
];

const GROUPS: ReadonlyArray<TaskStatus> = [
  "doing",
  "in_review",
  "to_do",
  "backlog",
  "done",
  "wont_do",
];

const statusWord: Record<TaskStatus, string> = {
  backlog: "Backlog",
  to_do: "To do",
  doing: "Doing",
  in_review: "In review",
  done: "Done",
  wont_do: "Won't do",
};

const FILTER_FIELDS: ReadonlyArray<FilterField> = [
  {
    id: "priority",
    label: "Priority",
    values: priorityOptions.map((option) => ({
      value: option.value,
      label: option.label,
      icon: option.icon,
    })),
  },
  {
    id: "due",
    label: "Due",
    values: [
      { value: "late", label: "late" },
      { value: "soon", label: "within two days" },
    ],
  },
];

// ---- The page -----------------------------------------------------------------------------------

function Section({ title, children }: { title: string; children: ReactNode }) {
  return (
    <section className="mb-10">
      <h2 className="mt-0 mb-3 text-[13px] font-semibold tracking-normal text-muted">{title}</h2>
      {children}
    </section>
  );
}

function Line({ children }: { children: ReactNode }) {
  return <div className="flex flex-wrap items-center gap-3">{children}</div>;
}

const THEMES: ReadonlyArray<{ value: ThemeChoice; label: string }> = [
  { value: "light", label: "Light" },
  { value: "dark", label: "Dark" },
  { value: "system", label: "System" },
];

function GalleryPage() {
  const theme = themeChoice.use();
  return (
    <>
      <PageHeader
        thread={
          <Thread
            steps={[
              { label: "Workspace", icon: <Glyph name="settings" />, href: "/settings" },
              { label: "Primitives", icon: <Glyph name="bolt" />, current: true },
            ]}
          />
        }
        views={
          <Capsules
            label="Theme"
            items={THEMES}
            value={theme}
            onChange={(value) => themeChoice.set(value)}
          />
        }
        actions={
          <Button tone="primary" icon="plus" keys="c" onClick={() => toast("C opens New…")}>
            New
          </Button>
        }
      />
      <div className="px-8 pt-6 pb-32 max-md:px-4">
        <h1 className="mt-0 mb-1 text-[28px] font-bold tracking-[-0.02em]">Primitives</h1>
        <p className="mt-0 mb-8 text-sm text-muted">
          Development only. Every primitive in every state; switch the theme above.
        </p>
        <GlyphsSection />
        <PeopleSection />
        <KeysAndButtons />
        <NavigationSection />
        <ContentSection />
        <OverlaysSection />
        <RowsSection />
        <ListSection />
      </div>
    </>
  );
}

function GlyphsSection() {
  const kinds: ReadonlyArray<StatusKind> = [
    "backlog",
    "todo",
    "doing",
    "review",
    "done",
    "wontdo",
    "waiting",
  ];
  const priorities: ReadonlyArray<PriorityKind> = ["urgent", "high", "normal", "low", "none"];
  return (
    <>
      <Section title="Status">
        <Line>
          {kinds.map((kind) => (
            <span key={kind} className="inline-flex items-center gap-1.5 text-sm">
              <Status status={kind} label="" /> {kind}
            </span>
          ))}
        </Line>
      </Section>
      <Section title="Priority, and the row check">
        <Line>
          {priorities.map((priority) => (
            <span key={priority} className="inline-flex items-center gap-1.5 text-sm">
              <Priority priority={priority} label="" /> {priority}
            </span>
          ))}
          <span className="inline-flex items-center gap-1.5 text-sm">
            <RowCheck /> selected
          </span>
        </Line>
      </Section>
    </>
  );
}

function PeopleSection() {
  return (
    <>
      <Section title="Avatar">
        <Line>
          <Avatar name="Sara Kim" size="sm" />
          <Avatar name="Leo Park" />
          <Avatar name="Ana Ruiz" size="lg" />
          <Avatar name="Hammad Majid" size="xl" />
          <AvatarStack names={["Sara Kim", "Leo Park", "Ana Ruiz", "Mia Chen", "Omar Haddad"]} />
        </Line>
      </Section>
      <Section title="Agent chip (purple is for agents only)">
        <Line>
          <AgentChip name="Hammad's agent" />
          <AgentChip name="Hammad's agent" working />
          <AgentChip name="Northlight agent" role="Bookkeeping" />
          <AgentChip name="Composer" bare />
          <AgentMark />
        </Line>
      </Section>
    </>
  );
}

function KeysAndButtons() {
  return (
    <>
      <Section title="Keys">
        <Line>
          <Kbd>K</Kbd>
          <Keys combo="mod+k" />
          <Keys combo="g i" />
          <Keys combo="shift+x" />
          <Keys combo="alt+f" />
          <Keys combo={["j", "arrowdown"]} all />
          <Keys combo="escape" />
          <Keys combo="enter" />
        </Line>
      </Section>
      <Section title="Buttons">
        <div className="flex flex-col gap-3">
          <Line>
            <Button tone="primary" keys="c">
              New task
            </Button>
            <Button keys="s">Status</Button>
            <Button tone="quiet" keys="escape">
              Cancel
            </Button>
            <Button tone="agent" keys="a">
              Approve
            </Button>
            <Button tone="danger" keys="mod+backspace">
              Delete
            </Button>
            <Button disabled>Disabled</Button>
          </Line>
          <Line>
            <Button tone="primary" size="lg" icon="plus">
              Large primary
            </Button>
            <Button size="lg" icon="filter">
              Large
            </Button>
            <Button icon="more" aria-label="More" />
            <IconButton icon="search" label="Search" keys="/" />
            <IconButton icon="compose" label="New" keys="c" />
            <IconButton icon="sidebar" label="Collapse the sidebar" keys="[" />
          </Line>
        </div>
      </Section>
    </>
  );
}

function NavigationSection() {
  const [view, setView] = useState<"list" | "board" | "calendar">("list");
  return (
    <>
      <Section title="Nav items">
        <div className="flex w-[232px] flex-col gap-0.5">
          <NavItem href="/inbox" label="Inbox" icon="inbox" count={4} strong />
          <NavItem href="/my-work" label="My work" icon="myWork" count={12} active />
          <NavItem href="/projects" label="Projects" icon="project" />
          <NavItem href="/channels" label="Channels" icon="chat" count={2} />
        </div>
      </Section>
      <Section title="Thread (each step opens its siblings)">
        <Thread
          steps={[
            {
              label: "Harbour & Pine",
              icon: <Glyph name="client" />,
              href: "/projects",
              siblings: [
                { id: "a", label: "Harbour & Pine", href: "/projects", current: true },
                { id: "b", label: "Cedar Clinic", href: "/projects" },
              ],
            },
            { label: "Website rebuild", icon: <Glyph name="project" />, href: "/projects" },
            { label: "#214", icon: <Status status="doing" label="" />, current: true },
          ]}
        />
      </Section>
      <Section title="Capsules">
        <Capsules
          label="View"
          value={view}
          onChange={setView}
          items={[
            { value: "list", label: "List", count: 12 },
            { value: "board", label: "Board" },
            { value: "calendar", label: "Calendar" },
          ]}
        />
      </Section>
      <Section title="Filter chips (kept in the URL; F adds one)">
        <FilterChips fields={FILTER_FIELDS} />
      </Section>
    </>
  );
}

function ContentSection() {
  const [suggesting, setSuggesting] = useState(true);
  return (
    <>
      <Section title="Big figures">
        <div className="flex flex-wrap gap-12">
          <BigFigure value={money(4_835_000, "USD", { whole: true })} label="owed across 11" />
          <BigFigure value={money(1_240_000, "USD", { whole: true })} label="late" tone="bad" />
          <BigFigure value={money(98_050, "EUR")} label="this month" size="md" />
        </div>
      </Section>
      <Section title="Formatters">
        <div className="grid max-w-[520px] grid-cols-2 gap-x-6 gap-y-1 font-mono text-sm">
          {[-3, 0, 1, 2, 4, 20, 400].map((offset) => {
            const due = dueDay(day(offset));
            return (
              <span key={offset} className="contents">
                <span className="text-muted">day {offset > 0 ? `+${offset}` : offset}</span>
                <span data-tone={due.tone}>
                  {due.label} · {due.tone}
                </span>
              </span>
            );
          })}
          <span className="text-muted">money 480000 USD</span>
          <span>{money(480_000, "USD")}</span>
          <span className="text-muted">compact 12345600</span>
          <span>{money(12_345_600, "USD", { compact: true })}</span>
        </div>
      </Section>
      <Section title="Empty state">
        <EmptyState next={<Button keys="c">New task</Button>}>Nothing due this week.</EmptyState>
      </Section>
      <Section title="Agent strip and suggestion">
        <div className="flex max-w-[720px] flex-col gap-3">
          <AgentStrip
            agent="Hammad's agent"
            action="Send reminder"
            actionKeys="shift+a"
            onAction={() => toast("The agent would send the reminder now")}
            secondary={<Button tone="quiet">Edit</Button>}
          >
            INV-0042 is 34 days late. Send Cedar Clinic the second reminder?
          </AgentStrip>
          {suggesting ? (
            <Suggestion
              onAccept={() => {
                setSuggesting(false);
                toast("Suggestion accepted");
              }}
              onDismiss={() => setSuggesting(false)}
            >
              Due Friday, the day the client asked for in the brief.
            </Suggestion>
          ) : (
            <Button tone="quiet" onClick={() => setSuggesting(true)}>
              Show the suggestion again
            </Button>
          )}
        </div>
      </Section>
    </>
  );
}

function OverlaysSection() {
  const [status, setStatus] = useState<TaskStatus>("doing");
  const [sheet, setSheet] = useState(false);
  const menu: ReadonlyArray<MenuEntry> = [
    { kind: "label", id: "l", label: "Task" },
    {
      id: "open",
      label: "Open",
      icon: <Glyph name="chevronRight" />,
      keys: "enter",
      onSelect: () => {},
    },
    {
      id: "copy",
      label: "Copy link",
      icon: <Glyph name="link" />,
      keys: "mod+shift+c",
      onSelect: () => toast("Link copied"),
    },
    { kind: "separator", id: "s" },
    {
      id: "delete",
      label: "Delete",
      danger: true,
      keys: "mod+backspace",
      onSelect: () => toast({ message: "#214 deleted", undo: () => void toast("#214 is back") }),
    },
    { id: "disabled", label: "Not allowed here", disabled: true, onSelect: () => {} },
  ];
  return (
    <>
      <Section title="Toasts (Undo stays 10 s; ⌘Z undoes)">
        <Line>
          <Button onClick={() => toast("Saved")}>Plain</Button>
          <Button
            onClick={() =>
              toast({
                message: "#214 done",
                detail: "Undo brings it back to Doing",
                undo: () => void toast("#214 is back in Doing"),
              })
            }
          >
            With Undo
          </Button>
          <Button
            tone="danger"
            onClick={() =>
              toast({ message: "Couldn't save #214. It's back as it was.", tone: "bad" })
            }
          >
            Failure
          </Button>
        </Line>
      </Section>
      <Section title="Picker, menu, right-click menu, sheet">
        <Line>
          <Button
            onClick={(event) =>
              openPicker({
                anchor: event.currentTarget,
                title: "Change status…",
                options: statusOptions,
                value: status,
                onSelect: setStatus,
              })
            }
          >
            <Status status={status} label="" /> {statusWord[status]}
          </Button>
          <MenuButton label="Actions" entries={menu} search="Search actions…">
            Menu
          </MenuButton>
          <div
            className="inline-flex h-9 items-center rounded-[12px] border border-dashed border-line px-4 text-sm text-muted"
            onContextMenu={contextMenu(menu)}
          >
            Right-click here
          </div>
          <Button onClick={() => setSheet(true)}>Open a sheet</Button>
        </Line>
        {sheet && (
          <Sheet label="Example sheet" onClose={() => setSheet(false)}>
            <p className="m-0 px-2 py-4 text-sm">
              A bottom sheet, as phones show the sidebar. Esc closes it.
            </p>
          </Sheet>
        )}
      </Section>
    </>
  );
}

function RowsSection() {
  return (
    <>
      <Section title="Inbox rows (unread and read)">
        <div className="max-w-[720px]">
          <InboxRow
            glyph={<AgentMark />}
            itemKey="INV-0042"
            title="Cedar Clinic, monthly retainer"
            age="2h"
            unread
            verb="Approve"
            reason="Hammad's agent wants to send a reminder, 34 days late"
          />
          <InboxRow
            glyph={<Status status="in_review" label="" />}
            itemKey="#207"
            title="Accessibility review of the checkout"
            age="1d"
            verb="Review"
            reason="Ana moved it to review"
          />
        </div>
      </Section>
      <Section title="Property rail">
        <div className="max-w-[300px]">
          <Rail>
            <RailLabel>Properties</RailLabel>
            <PropRow label="Status" keys="s" onPick={() => toast("S opens the status picker")}>
              <Status status="doing" label="" /> Doing
            </PropRow>
            <PropRow label="Priority" keys="p" onPick={() => toast("P opens the priority picker")}>
              <Priority priority="high" label="" /> High
            </PropRow>
            <PropRow label="Due" keys="d" onPick={() => toast("D opens the date picker")} />
            <PropRow label="Project">Website rebuild</PropRow>
          </Rail>
        </div>
      </Section>
    </>
  );
}

// ---- A working list ----------------------------------------------------------------------------

function ListSection() {
  const [tasks, setTasks] = useState<ReadonlyArray<Sample>>(SAMPLES);
  const [collapsed, setCollapsed] = useState<ReadonlySet<TaskStatus>>(new Set(["done"]));
  const [peekId, setPeekId] = useState<string | null>(null);
  const { filters } = useUrlFilters();

  const passes = (task: Sample) =>
    filters.every((filter) => {
      if (filter.field === "priority") {
        return task.priority === filter.value;
      }
      if (filter.field === "due") {
        return dueDay(task.dueOn, { closed: isClosed(task.status) }).tone === filter.value;
      }
      return true;
    });
  const groups = GROUPS.flatMap((status) => {
    const rows = tasks.filter((task) => task.status === status && passes(task));
    return rows.length > 0 ? [{ status, rows }] : [];
  });
  const visible = groups.flatMap((group) => (collapsed.has(group.status) ? [] : group.rows));

  const nav = useListNav({
    items: visible,
    getId: (task) => task.id,
    subjectOf: (task) => ({
      key: taskKey(task.number),
      label: task.title,
      icon: <Status status={task.status} label="" />,
    }),
    noun: ["task", "tasks"],
    onOpen: (task) => toast(`Enter would open ${taskKey(task.number)}`),
    onPeek: (task) => setPeekId(task?.id ?? null),
    peekId,
  });
  const peeked = tasks.find((task) => task.id === peekId);
  useSubject(
    peeked
      ? {
          key: taskKey(peeked.number),
          label: peeked.title,
          icon: <Status status={peeked.status} label="" />,
        }
      : null,
  );

  /** Changes rows at once, then offers Undo (the same shape a page uses around a mutation). */
  const change = (targets: ReadonlyArray<Sample>, patch: Partial<Sample>, message: string) => {
    if (targets.length === 0) {
      return;
    }
    const before = new Map(targets.map((task) => [task.id, task]));
    setTasks((list) => list.map((task) => (before.has(task.id) ? { ...task, ...patch } : task)));
    toast({
      message,
      undo: () => setTasks((list) => list.map((task) => before.get(task.id) ?? task)),
    });
  };
  const label = (targets: ReadonlyArray<Sample>) =>
    targets.length === 1 && targets[0] ? taskKey(targets[0].number) : `${targets.length} tasks`;
  const anchorOf = (targets: ReadonlyArray<Sample>) =>
    (targets[0] && document.getElementById(targets[0].id)) ?? {
      x: window.innerWidth / 2,
      y: window.innerHeight / 3,
    };

  const pickStatus = (targets: ReadonlyArray<Sample>) =>
    openPicker({
      anchor: anchorOf(targets),
      title: "Change status…",
      options: statusOptions,
      value: targets.length === 1 ? targets[0]?.status : null,
      onSelect: (status) =>
        change(targets, { status }, `${label(targets)} moved to ${statusWord[status]}`),
    });
  const pickPriority = (targets: ReadonlyArray<Sample>) =>
    openPicker({
      anchor: anchorOf(targets),
      title: "Set priority…",
      options: priorityOptions,
      value: targets.length === 1 ? targets[0]?.priority : null,
      onSelect: (priority) => change(targets, { priority }, `${label(targets)} priority set`),
    });
  const markDone = (targets: ReadonlyArray<Sample>) =>
    change(targets, { status: "done" }, `${label(targets)} done`);
  const wontDo = (targets: ReadonlyArray<Sample>) =>
    change(targets, { status: "wont_do" }, `${label(targets)} won't do`);

  const bindings: Array<KeyBinding> = [
    {
      id: "gallery.status",
      keys: "s",
      title: "Change status…",
      group: "Task",
      scope: "list",
      subject: true,
      icon: <Status status="doing" label="" />,
      enabled: nav.targets().length > 0,
      run: () => pickStatus(nav.targets()),
    },
    {
      id: "gallery.priority",
      keys: "p",
      title: "Set priority…",
      group: "Task",
      scope: "list",
      subject: true,
      icon: <Priority priority="high" label="" />,
      enabled: nav.targets().length > 0,
      run: () => pickPriority(nav.targets()),
    },
    {
      id: "gallery.done",
      keys: "e",
      title: "Mark done",
      group: "Task",
      scope: "list",
      subject: true,
      icon: <Status status="done" label="" />,
      enabled: nav.targets().length > 0,
      run: () => markDone(nav.targets()),
    },
    {
      id: "gallery.wont-do",
      keys: "shift+e",
      title: "Won't do",
      group: "Task",
      scope: "list",
      subject: true,
      icon: <Status status="wont_do" label="" />,
      enabled: nav.targets().length > 0,
      run: () => wontDo(nav.targets()),
    },
  ];
  useKeys(bindings);

  const rowMenu = (task: Sample): ReadonlyArray<MenuEntry> => {
    const targets = nav.selection.has(task.id) ? nav.selected : [task];
    return [
      { kind: "label", id: "l", label: label(targets) },
      { id: "status", label: "Change status…", keys: "s", onSelect: () => pickStatus(targets) },
      { id: "priority", label: "Set priority…", keys: "p", onSelect: () => pickPriority(targets) },
      { id: "done", label: "Mark done", keys: "e", onSelect: () => markDone(targets) },
      { id: "wont", label: "Won't do", keys: "shift+e", onSelect: () => wontDo(targets) },
      { kind: "separator", id: "s" },
      { id: "peek", label: "Peek", keys: "space", onSelect: () => setPeekId(task.id) },
    ];
  };

  return (
    <Section title="A working list: J/K, hover, Enter, Space (hold to peek), X, Shift+X, ⌘A, S, P, E, right-click, Esc">
      <List label="Sample tasks" {...nav.listProps} className="-mx-4">
        {groups.map((group) => (
          <div key={group.status}>
            <GroupHeader
              icon={<Status status={group.status} label="" />}
              label={statusWord[group.status]}
              count={group.rows.length}
              collapsed={collapsed.has(group.status)}
              onToggle={() =>
                setCollapsed((current) => {
                  const next = new Set(current);
                  if (!next.delete(group.status)) {
                    next.add(group.status);
                  }
                  return next;
                })
              }
              onAdd={() => toast(`C would add a task in ${statusWord[group.status]}`)}
              addLabel={`New task in ${statusWord[group.status]}`}
            />
            {!collapsed.has(group.status) &&
              group.rows.map((task) => (
                <Row
                  key={task.id}
                  {...nav.rowProps(task)}
                  onContextMenu={contextMenu(() => rowMenu(task))}
                  priority={task.priority}
                  itemKey={taskKey(task.number)}
                  lead={<Status status={task.status} label="" />}
                  title={task.title}
                  meta={task.project}
                  due={dueDay(task.dueOn, { closed: isClosed(task.status) })}
                  dim={isClosed(task.status)}
                  tail={
                    task.agent ? (
                      <AgentChip name={task.people[0] ?? "Agent"} bare />
                    ) : task.people.length > 0 ? (
                      <AvatarStack names={task.people} />
                    ) : (
                      <span />
                    )
                  }
                />
              ))}
          </div>
        ))}
        {groups.length === 0 && <EmptyState>No sample task matches these filters.</EmptyState>}
      </List>

      {peeked && (
        <Peek
          itemKey={taskKey(peeked.number)}
          title="Task"
          onClose={() => setPeekId(null)}
          onExpand={() => toast(`Enter would open ${taskKey(peeked.number)} in full`)}
          actions={
            <Button keys="e" onClick={() => markDone([peeked])}>
              Mark done
            </Button>
          }
        >
          <h3 className="mt-0 mb-4 text-[20px] font-bold tracking-[-0.02em]">{peeked.title}</h3>
          <Rail>
            <PropRow
              label="Status"
              keys="s"
              onPick={(anchor) =>
                openPicker({
                  anchor,
                  title: "Change status…",
                  options: statusOptions,
                  value: peeked.status,
                  onSelect: (status) =>
                    change(
                      [peeked],
                      { status },
                      `${taskKey(peeked.number)} moved to ${statusWord[status]}`,
                    ),
                })
              }
            >
              <Status status={peeked.status} label="" /> {statusWord[peeked.status]}
            </PropRow>
            <PropRow
              label="Priority"
              keys="p"
              onPick={(anchor) =>
                openPicker({
                  anchor,
                  title: "Set priority…",
                  options: priorityOptions,
                  value: peeked.priority,
                  onSelect: (priority) =>
                    change([peeked], { priority }, `${taskKey(peeked.number)} priority set`),
                })
              }
            >
              <Priority priority={peeked.priority} label="" />
            </PropRow>
            <PropRow label="Due">{dueDay(peeked.dueOn).label}</PropRow>
            <PropRow label="Project">{peeked.project}</PropRow>
          </Rail>
        </Peek>
      )}

      <BulkBar
        count={nav.selection.size}
        noun={["task", "tasks"]}
        onClear={nav.clearSelection}
        actions={[
          { label: "Status", keys: "s", onClick: () => pickStatus(nav.selected) },
          { label: "Done", keys: "e", onClick: () => markDone(nav.selected) },
          { label: "Won't do", keys: "shift+e", onClick: () => wontDo(nav.selected), danger: true },
        ]}
      />
      <Dock
        items={[
          { keys: ["j", "k"], label: "move", ids: ["list.next", "list.previous"] },
          { keys: "space", label: "peek", ids: ["list.peek"] },
          { keys: "s", label: "status", ids: ["gallery.status"] },
          { keys: "mod+k", label: "everything", ids: ["command.open"] },
        ]}
      />
    </Section>
  );
}
