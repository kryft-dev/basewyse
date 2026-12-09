// The command menu (docs/ux/README.md section 6): one box, ⌘K. With a selection or an open object,
// the header says what it acts on and that object's actions come first; then every other command
// from the key registry, then Go to (pages, and a search across tasks, projects, clients, deals,
// invoices and documents through the API), then Ask. Each row shows its key. `/` opens it in
// search mode, `C` in New mode. Tab asks the composer; no composer is configured yet, and Ask
// says so in place rather than inventing an answer.
import { useQuery } from "@tanstack/react-query";
import { useRouter } from "@tanstack/react-router";
import { useEffect, useMemo, useRef, useState } from "react";
import type { ReactNode } from "react";

import { closeCommandMenu, commandMenu } from "#/lib/command.ts";
import type { CommandMode } from "#/lib/command.ts";
import { hrefOf } from "#/lib/dashboards.ts";
import type { Dashboard, NavPage } from "#/lib/dashboards.ts";
import { invoiceKey, money, taskKey } from "#/lib/format.ts";
import {
  allBindings,
  capsOf,
  combosOf,
  runBinding,
  useApple,
  useCurrentSubject,
} from "#/lib/keys/index.ts";
import type { KeyBinding } from "#/lib/keys/index.ts";
import { match } from "#/lib/match.ts";
import { hrefFor, keyFor } from "#/lib/objects.ts";
import type { ObjectKind } from "#/lib/objects.ts";
import { orpc } from "#/lib/orpc.ts";
import { Scrim } from "#/ui/floating.tsx";
import { Glyph } from "#/ui/icons.tsx";
import { Kbd } from "#/ui/kbd.tsx";
import { AgentChip, AgentMark } from "#/ui/people.tsx";
import { Status } from "#/ui/status.tsx";

interface Row {
  id: string;
  section: string;
  title: string;
  icon?: ReactNode;
  hint?: string;
  keys?: string;
  /** For a typed key in mono before the title: "#214". */
  itemKey?: string;
  keywords?: ReadonlyArray<string>;
  run: () => void;
}

const MAX_PER_KIND = 5;

interface SearchObject {
  kind: ObjectKind;
  id: string;
  projectId?: string | null;
  itemKey?: string;
  title: string;
  hint?: string | null;
  icon: ReactNode;
}

/** Runs a registered command after the menu has gone, so focus and modals are back to the page. */
const runAfterClose = (binding: KeyBinding) => () => {
  closeCommandMenu();
  setTimeout(() => runBinding(binding), 0);
};

function useObjectSearch(enabled: boolean, permissions: ReadonlyArray<string>) {
  const may = (...needs: Array<string>) => needs.some((need) => permissions.includes(need));
  const opts = { staleTime: 30_000 };
  const work = useQuery({ ...orpc.myWork.list.queryOptions(), ...opts, enabled });
  const inbox = useQuery({ ...orpc.inbox.list.queryOptions(), ...opts, enabled });
  const projects = useQuery({
    ...orpc.project.list.queryOptions(),
    ...opts,
    enabled: enabled && may("project.view.project"),
  });
  const companies = useQuery({
    ...orpc.company.list.queryOptions(),
    ...opts,
    enabled: enabled && may("company.view.all"),
  });
  const deals = useQuery({
    ...orpc.deal.list.queryOptions(),
    ...opts,
    enabled: enabled && may("deal.view.own"),
  });
  const invoices = useQuery({
    ...orpc.invoice.list.queryOptions({ input: { limit: 100 } }),
    ...opts,
    enabled: enabled && may("invoice.view.project"),
  });
  const documents = useQuery({
    ...orpc.document.list.queryOptions({ input: {} }),
    ...opts,
    enabled: enabled && may("document.view.own", "proposal.create"),
  });

  const loading = [work, projects, companies, deals, invoices, documents].some(
    (one) => one.isLoading,
  );
  const objects = useMemo<Array<SearchObject>>(() => {
    const tasks = new Map<
      string,
      NonNullable<typeof work.data>["groups"][number]["tasks"][number]
    >();
    for (const group of work.data?.groups ?? []) {
      for (const task of group.tasks) {
        tasks.set(task.id, task);
      }
    }
    for (const task of [
      ...(inbox.data?.items ?? []),
      ...(inbox.data?.reviews ?? []),
      ...(inbox.data?.waitingOnOthers ?? []),
    ]) {
      tasks.set(task.id, task);
    }
    return [
      ...[...tasks.values()].map((task): SearchObject => ({
        kind: "task",
        id: task.id,
        projectId: task.projectId,
        itemKey: taskKey(task.number),
        title: task.title,
        hint: task.project?.name,
        icon: <Status status={task.status} label="" />,
      })),
      ...(projects.data ?? []).map((project): SearchObject => ({
        kind: "project",
        id: project.id,
        title: project.name,
        hint: project.company?.name ?? "Internal",
        icon: <Glyph name="project" />,
      })),
      ...(companies.data ?? []).map((company): SearchObject => ({
        kind: "client",
        id: company.id,
        title: company.name,
        hint: `${company.projectCount} projects`,
        icon: <Glyph name="client" />,
      })),
      ...(deals.data ?? []).map((deal): SearchObject => ({
        kind: "deal",
        id: deal.id,
        itemKey: keyFor("deal", deal),
        title: deal.title,
        hint: `${deal.company.name} · ${money(deal.valueMinor, deal.currency, { whole: true })}`,
        icon: <Glyph name="deal" />,
      })),
      ...(invoices.data?.invoices ?? []).map((invoice): SearchObject => ({
        kind: "invoice",
        id: invoice.id,
        itemKey: invoiceKey(invoice.number),
        title: invoice.company.name,
        hint: money(invoice.totalMinor, invoice.currency),
        icon: <Glyph name="invoice" />,
      })),
      ...(documents.data ?? []).map((document): SearchObject => ({
        kind: "document",
        id: document.id,
        title: document.title,
        hint: document.company?.name,
        icon: <Glyph name="document" />,
      })),
    ];
  }, [
    work.data,
    inbox.data,
    projects.data,
    companies.data,
    deals.data,
    invoices.data,
    documents.data,
  ]);
  return { loading, objects };
}

/** Whether `query` is this key, with or without its prefix: "D-17", "d-17" or "17" for D-17. */
function sameKey(query: string, key: string | undefined) {
  if (!key) {
    return false;
  }
  const q = query.trim().toLowerCase();
  return q === key.toLowerCase() || (/^\d+$/.test(q) && key.replace(/^\D+/, "") === q);
}

const KIND_WORD: Record<ObjectKind, string> = {
  task: "Task",
  project: "Project",
  client: "Client",
  deal: "Deal",
  invoice: "Invoice",
  document: "Document",
  lead: "Lead",
};

/** Marks the first row of each section with its heading. */
function withHeadings(rows: ReadonlyArray<Row>): Array<Row & { heading: string | null }> {
  return rows.map((row, index) => ({
    ...row,
    heading: index === 0 || rows[index - 1]?.section !== row.section ? row.section : null,
  }));
}

function Highlighted({ text, query }: { text: string; query: string }) {
  const found = query ? match(query, text) : null;
  if (!found || found.ranges.length === 0) {
    return <>{text}</>;
  }
  const parts: Array<ReactNode> = [];
  let at = 0;
  for (const [start, end] of found.ranges) {
    parts.push(text.slice(at, start), <mark key={start}>{text.slice(start, end)}</mark>);
    at = end;
  }
  parts.push(text.slice(at));
  return <>{parts}</>;
}

export function CommandMenu({
  dashboards,
  personal,
  other,
  permissions,
  workspaceName,
}: {
  dashboards: ReadonlyArray<Dashboard>;
  personal: ReadonlyArray<NavPage>;
  other: ReadonlyArray<NavPage>;
  permissions: ReadonlyArray<string>;
  workspaceName: string;
}) {
  const state = commandMenu.use();
  if (!state.open) {
    return null;
  }
  return (
    <Scrim onClose={closeCommandMenu} label="Command menu">
      <CommandBox
        initialMode={state.mode}
        initialQuery={state.query}
        dashboards={dashboards}
        personal={personal}
        other={other}
        permissions={permissions}
        workspaceName={workspaceName}
      />
    </Scrim>
  );
}

function CommandBox({
  initialMode,
  initialQuery,
  dashboards,
  personal,
  other,
  permissions,
  workspaceName,
}: {
  initialMode: CommandMode;
  initialQuery: string;
  dashboards: ReadonlyArray<Dashboard>;
  personal: ReadonlyArray<NavPage>;
  other: ReadonlyArray<NavPage>;
  permissions: ReadonlyArray<string>;
  workspaceName: string;
}) {
  const router = useRouter();
  const apple = useApple();
  const subject = useCurrentSubject();
  const [mode, setMode] = useState<CommandMode>(initialMode);
  const [query, setQuery] = useState(initialQuery);
  const [asked, setAsked] = useState<string | null>(null);
  const [active, setActive] = useState(0);
  const inputRef = useRef<HTMLInputElement>(null);
  const listRef = useRef<HTMLDivElement>(null);
  // Read once on open: what the page offers right now.
  const [bindings] = useState<Array<KeyBinding>>(() =>
    allBindings().filter((binding) => binding.command !== false),
  );
  const search = useObjectSearch(true, permissions);

  useEffect(() => {
    inputRef.current?.focus();
  }, []);
  const rows = useMemo<Array<Row & { heading: string | null }>>(() => {
    const go = (href: string) => {
      closeCommandMenu();
      void router.navigate({ href });
    };
    const run = runAfterClose;
    const q = query.trim();
    const out: Array<Row & { score: number }> = [];
    const add = (row: Row, extra: ReadonlyArray<string> = []) => {
      const found = match(q, row.title, [
        ...(row.keywords ?? []),
        ...extra,
        row.hint ?? "",
        row.itemKey ?? "",
      ]);
      if (found) {
        out.push({ ...row, score: found.score });
      }
    };
    const keysOf = (binding: KeyBinding) => combosOf(binding)[0];

    if (mode === "create") {
      for (const binding of bindings.filter((one) => one.group === "Create")) {
        add({
          id: binding.id,
          section: "New",
          title: binding.title,
          icon: binding.icon,
          keys: keysOf(binding),
          run: run(binding),
        });
      }
      return withHeadings(out.sort((a, b) => b.score - a.score));
    }

    if (mode === "all") {
      for (const binding of bindings.filter((one) => one.subject)) {
        add({
          id: binding.id,
          section: subject ? `Actions on ${subject.key ?? subject.label}` : "Actions",
          title: binding.title,
          hint: binding.hint,
          icon: binding.icon,
          keys: keysOf(binding),
          keywords: binding.keywords,
          run: run(binding),
        });
      }
      for (const binding of bindings.filter((one) => !one.subject)) {
        // With nothing typed, keep the list short: page actions and creating things.
        if (!q && binding.scope === "global" && binding.group !== "Create") {
          continue;
        }
        add({
          id: binding.id,
          section: binding.group === "Create" ? "New" : "Commands",
          title: binding.title,
          hint: binding.hint,
          icon: binding.icon,
          keys: keysOf(binding),
          keywords: binding.keywords,
          run: run(binding),
        });
      }
    }

    const page = (one: NavPage, where: string) =>
      add({
        id: `page-${where}-${one.id}`,
        section: "Go to",
        title: one.label,
        hint: where,
        icon: <Glyph name={one.icon} />,
        keys: one.go ? `g ${one.go}` : undefined,
        keywords: one.keywords,
        run: () => go(hrefOf(one)),
      });
    for (const one of personal) {
      page(one, "");
    }
    for (const dashboard of dashboards) {
      for (const one of dashboard.pages) {
        page(one, dashboard.name);
      }
    }
    for (const one of other) {
      page(one, workspaceName);
    }

    if (q) {
      const counts = new Map<ObjectKind, number>();
      const found = search.objects
        .map((object) => ({
          object,
          // Its key typed whole ("D-17", "#214", or just "17") puts it first.
          hit: sameKey(q, object.itemKey)
            ? { score: 110, ranges: [] }
            : match(q, object.title, [object.itemKey ?? "", object.hint ?? ""]),
        }))
        .filter((one) => one.hit && one.hit.score >= 40)
        .sort((a, b) => (b.hit?.score ?? 0) - (a.hit?.score ?? 0));
      for (const { object, hit } of found) {
        const n = counts.get(object.kind) ?? 0;
        const href = hrefFor(router, object.kind, object);
        if (n >= MAX_PER_KIND || !href) {
          continue;
        }
        counts.set(object.kind, n + 1);
        out.push({
          id: `${object.kind}-${object.id}`,
          section: "Go to",
          title: object.title,
          itemKey: object.itemKey,
          hint: [KIND_WORD[object.kind], object.hint].filter(Boolean).join(" · "),
          icon: object.icon,
          score: (hit?.score ?? 0) - 5,
          run: () => go(href),
        });
      }
    }

    const order = (row: Row) =>
      row.section.startsWith("Actions")
        ? 0
        : row.section === "New"
          ? 1
          : row.section === "Commands"
            ? 2
            : 3;
    return withHeadings(out.sort((a, b) => order(a) - order(b) || b.score - a.score).slice(0, 60));
  }, [
    query,
    mode,
    bindings,
    subject,
    search.objects,
    dashboards,
    personal,
    other,
    workspaceName,
    router,
  ]);

  const askRow = mode !== "create";
  const total = rows.length + (askRow ? 1 : 0);
  const ask = () => setAsked(query.trim() || "");

  useEffect(() => {
    listRef.current?.querySelector("[data-active]")?.scrollIntoView({ block: "nearest" });
  }, [active]);

  const onKeyDown = (event: React.KeyboardEvent) => {
    if (event.key === "ArrowDown" || (event.ctrlKey && event.key === "n")) {
      event.preventDefault();
      setActive((index) => (index + 1) % Math.max(1, total));
    } else if (event.key === "ArrowUp" || (event.ctrlKey && event.key === "p")) {
      event.preventDefault();
      setActive((index) => (index - 1 + total) % Math.max(1, total));
    } else if (event.key === "Enter") {
      event.preventDefault();
      if (asked !== null) {
        return;
      }
      if (active < rows.length) {
        rows[active]?.run();
      } else if (askRow) {
        ask();
      }
    } else if (event.key === "Tab" && askRow) {
      event.preventDefault();
      ask();
    } else if (event.key === "Backspace" && !query && (mode !== "all" || asked !== null)) {
      event.preventDefault();
      setAsked(null);
      setMode("all");
      setActive(0);
    }
  };

  const placeholder =
    asked !== null
      ? "Ask the composer…"
      : mode === "search"
        ? "Search tasks, projects, clients, deals, invoices…"
        : mode === "create"
          ? "New…"
          : "Type a command, search, or ask…";

  return (
    <div className="bw-cmdk bw-float" onKeyDown={onKeyDown}>
      {(subject || mode !== "all" || asked !== null) && (
        <div className="bw-cmdk-head">
          {asked !== null ? (
            <span className="inline-flex items-center gap-1.5 text-agent-ink">
              <AgentMark /> Ask
            </span>
          ) : mode === "search" ? (
            <span>Search</span>
          ) : mode === "create" ? (
            <span>New</span>
          ) : null}
          {subject && asked === null && mode === "all" && (
            <>
              <span>Acting on</span>
              <span className="bw-cmdk-subject">
                {subject.key && <code>{subject.key}</code>}
                {subject.label}
              </span>
            </>
          )}
        </div>
      )}
      <div className="bw-cmdk-input">
        <Glyph name={asked !== null ? "bot" : "search"} size={16} className="text-faint" />
        <input
          ref={inputRef}
          value={asked !== null ? asked : query}
          onChange={(event) => {
            if (asked !== null) {
              setAsked(event.target.value);
            } else {
              setQuery(event.target.value);
              setActive(0);
            }
          }}
          placeholder={placeholder}
          role="combobox"
          aria-expanded="true"
          aria-controls="bw-cmdk-list"
          aria-autocomplete="list"
          spellCheck={false}
        />
        {search.loading && query && asked === null && (
          <span className="text-xs text-faint">Searching…</span>
        )}
      </div>
      <div
        className="bw-cmdk-list"
        id="bw-cmdk-list"
        role="listbox"
        ref={listRef}
        aria-label="Commands"
      >
        {asked !== null ? (
          <div className="bw-answer" role="status">
            <AgentChip name="Composer" />
            <p>
              No composer is configured for {workspaceName} yet, so there is nothing to answer
              {asked ? <> “{asked}”</> : " questions"}. Nothing was searched or changed.
            </p>
            <p>
              Owners will connect one in Settings once composers ship. Until then, ⌘K searches and
              runs every action. Press <Kbd>⌫</Kbd> to go back.
            </p>
          </div>
        ) : (
          <>
            {rows.length === 0 && !askRow && (
              <div className="bw-menu-label">Nothing matches “{query}”.</div>
            )}
            {rows.map((row, index) => {
              const heading = row.heading;
              return (
                <div key={row.id}>
                  {heading && <div className="bw-menu-label">{heading}</div>}
                  <div
                    className="bw-mi"
                    role="option"
                    aria-selected={index === active}
                    data-active={index === active ? true : undefined}
                    onMouseMove={() => setActive(index)}
                    onClick={row.run}
                  >
                    <span className="g">{row.icon ?? <Glyph name="bolt" />}</span>
                    <span className="l">
                      {row.itemKey && (
                        <span className="mr-1.5 font-mono text-xs text-faint">{row.itemKey}</span>
                      )}
                      <Highlighted text={row.title} query={query} />
                      {row.hint && <span className="hint"> {row.hint}</span>}
                    </span>
                    {row.keys && (
                      <span className="bw-kbds">
                        {capsOf(row.keys, apple).map((cap, step) => (
                          <kbd key={`${cap}-${step}`} className="bw-kbd">
                            {cap}
                          </kbd>
                        ))}
                      </span>
                    )}
                  </div>
                </div>
              );
            })}
            {askRow && (
              <div>
                <div className="bw-menu-label">Ask</div>
                <div
                  className="bw-mi"
                  role="option"
                  aria-selected={active === rows.length}
                  data-active={active === rows.length ? true : undefined}
                  onMouseMove={() => setActive(rows.length)}
                  onClick={ask}
                >
                  <span className="g">
                    <AgentMark />
                  </span>
                  <span className="l text-agent-ink">
                    {query.trim() ? (
                      <>Ask the composer about “{query.trim()}”</>
                    ) : (
                      "Ask the composer"
                    )}
                  </span>
                  <Kbd>Tab</Kbd>
                </div>
              </div>
            )}
          </>
        )}
      </div>
      <div className="bw-cmdk-foot">
        <span>
          <Kbd>↑</Kbd>
          <Kbd>↓</Kbd> move
        </span>
        <span>
          <Kbd>↵</Kbd> run
        </span>
        {askRow && (
          <span>
            <Kbd>Tab</Kbd> ask
          </span>
        )}
        <span className="flex-1" />
        <span>
          <Kbd>?</Kbd> all shortcuts
        </span>
      </div>
    </div>
  );
}
