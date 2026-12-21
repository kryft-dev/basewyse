// This week (docs/ux/README.md section 9): the Monday check-in, written as a briefing rather than a
// widget grid. One reading column of about 720 px (the date, one sentence on what matters, Needs
// you, Urgent and high across the team, Waiting on clients, Last week in sentences) and a narrow
// margin of figures: money in, owed, weighted pipeline, and this week's due days.
import { useQuery } from "@tanstack/react-query";
import { createFileRoute, Link, useRouteContext, useRouter } from "@tanstack/react-router";
import { useState } from "react";
import type { ReactNode } from "react";

import { glyphOf } from "#/components/work/inbox-glyph.tsx";
import { ClientRequestRemind } from "#/components/work/client-requests.tsx";
import { ListSkeleton, openTask, TaskPeek, TaskRow } from "#/components/work/task-list.tsx";
import type { ListTask } from "#/components/work/task-list.tsx";
import { clientRequestHref } from "#/lib/client-requests.ts";
import { age, count, dueDay, money, parseDay, taskKey } from "#/lib/format.ts";
import { entryWords, inboxCleared, inboxEntries, inboxSnoozed, isShown } from "#/lib/inbox.ts";
import { useKeys, useListNav } from "#/lib/keys/index.ts";
import { hrefFor } from "#/lib/objects.ts";
import type { client } from "#/lib/orpc.ts";
import { orpc } from "#/lib/orpc.ts";
import { can } from "#/lib/session.ts";
import { useTaskActions, useTaskKeys } from "#/lib/task-actions.tsx";
import { Button, ButtonLink } from "#/ui/button.tsx";
import { EmptyState } from "#/ui/content.tsx";
import { Glyph } from "#/ui/icons.tsx";
import { InboxRow, List } from "#/ui/list.tsx";
import type { MenuEntry } from "#/ui/menu.tsx";
import { Dock, PageHeader } from "#/ui/pane.tsx";
import { Status } from "#/ui/status.tsx";
import { Thread } from "#/ui/thread.tsx";

export const Route = createFileRoute("/_app/this-week")({
  staticData: { pane: "bare" },
  loader: ({ context }) =>
    Promise.all([
      context.queryClient.prefetchQuery(orpc.week.get.queryOptions()),
      context.queryClient.prefetchQuery(orpc.inbox.list.queryOptions()),
    ]),
  head: () => ({ meta: [{ title: "This week · Basewyse" }] }),
  component: ThisWeekPage,
});

type Week = Awaited<ReturnType<typeof client.week.get>>;
type Amount = { currency: string; minor: number };

const NEEDS_SHOWN = 3;

const dayLong = new Intl.DateTimeFormat("en-GB", {
  weekday: "long",
  day: "numeric",
  month: "long",
});
const dayShort = new Intl.DateTimeFormat("en-GB", { day: "numeric", month: "short" });
const weekday = new Intl.DateTimeFormat("en-GB", { weekday: "narrow" });

const amounts = (list: ReadonlyArray<Amount>) =>
  list.length === 0
    ? money(0)
    : list.map((one) => money(one.minor, one.currency, { compact: true })).join(" + ");

const NUMBER_WORDS = ["No", "One", "Two", "Three", "Four", "Five", "Six", "Seven", "Eight", "Nine"];
const spelled = (n: number) => NUMBER_WORDS[n] ?? String(n);

/** The one sentence that says what matters this week. */
function headline(needs: number, week: Week): string {
  const parts: Array<string> = [];
  if (needs > 0) {
    parts.push(`${spelled(needs)} ${needs === 1 ? "thing needs" : "things need"} you`);
  }
  const holding = [...week.waitingOnClients].sort((a, b) => b.items.length - a.items.length)[0];
  if (holding) {
    parts.push(
      `${holding.company.name} ${holding.items.length === 1 ? "has one thing" : `has ${holding.items.length} things`} waiting on them`,
    );
  }
  const urgent = week.urgent.filter((task) => task.priority === "urgent").length;
  if (urgent > 0 && parts.length < 2) {
    parts.push(
      `${spelled(urgent).toLowerCase()} urgent ${urgent === 1 ? "task is" : "tasks are"} open`,
    );
  }
  if (parts.length === 0) {
    return "A clear week: nothing needs you and no client is holding anything up.";
  }
  return `${parts.join(", and ")}.`;
}

function ThisWeekPage() {
  const router = useRouter();
  const { me } = useRouteContext({ from: "/_app" });
  const week = useQuery(orpc.week.get.queryOptions());
  const inbox = useQuery(orpc.inbox.list.queryOptions());
  const owed = useQuery({
    ...orpc.money.summary.queryOptions(),
    enabled: can(me, "invoice.view.all"),
  });
  const actions = useTaskActions();
  const [peekId, setPeekId] = useState<string | null>(null);
  const cleared = inboxCleared.use();
  const snoozed = inboxSnoozed.use();

  const needs = inboxEntries(inbox.data).needs.filter((entry) => isShown(entry, cleared, snoozed));
  const urgent: Array<ListTask> = week.data?.urgent ?? [];
  const href = router.state.location.href;
  const trail = () => ({ label: "This week", href, ids: urgent.map((task) => task.id) });
  const nav = useListNav({
    items: urgent,
    getId: (task) => task.id,
    subjectOf: (task) => ({
      key: taskKey(task.number),
      label: task.title,
      icon: <Status status={task.status} label="" />,
    }),
    noun: ["task", "tasks"],
    onOpen: (task) => openTask(router, task, trail()),
    onPeek: (task) => setPeekId(task?.id ?? null),
    peekId,
  });
  useTaskKeys({ actions, targets: nav.targets, prefix: "this-week" });
  useKeys([
    {
      id: "this-week.inbox",
      keys: "shift+i",
      title: "Open the Inbox",
      group: "Go",
      icon: <Glyph name="inbox" size={14} />,
      run: () => void router.navigate({ to: "/inbox" }),
    },
  ]);

  const menuExtra = (task: ListTask): Array<MenuEntry> => [
    {
      id: "open",
      label: "Open",
      icon: <Glyph name="chevronRight" size={14} />,
      keys: "enter",
      onSelect: () => openTask(router, task, trail()),
    },
    {
      id: "peek",
      label: "Peek",
      icon: <Glyph name="search" size={14} />,
      keys: "space",
      onSelect: () => setPeekId(task.id),
    },
  ];

  return (
    <>
      <PageHeader
        thread={
          <Thread steps={[{ label: "This week", icon: <Glyph name="week" />, current: true }]} />
        }
        actions={
          <ButtonLink to="/inbox" icon="inbox" keys="shift+i">
            Inbox
          </ButtonLink>
        }
      />

      <div className="@container px-[22px] pt-2 pb-28">
        {week.isPending ? (
          <div className="mx-auto max-w-[720px]" aria-busy="true" aria-label="Loading">
            <span className="mt-4 block h-3 w-40 rounded-full bg-hover" />
            <span className="mt-3 block h-7 w-4/5 rounded-[10px] bg-tint" />
            <ListSkeleton rows={8} />
          </div>
        ) : week.isError ? (
          <EmptyState next={<Button onClick={() => void week.refetch()}>Try again</Button>}>
            Couldn’t load this week’s briefing.
          </EmptyState>
        ) : (
          <div className="mx-auto flex max-w-[1000px] flex-col gap-10 @[960px]:flex-row @[960px]:items-start">
            <article className="max-w-[720px] min-w-0 flex-1">
              <p className="mt-3 mb-1 text-sm text-faint">
                {dayLong.format(parseDay(week.data.today))}
              </p>
              <h1 className="m-0 text-2xl leading-[1.25] font-semibold tracking-[-0.02em] text-balance">
                {inbox.data ? headline(needs.length, week.data) : " "}
              </h1>

              <Section
                title="Needs you"
                count={needs.length}
                link={
                  needs.length > NEEDS_SHOWN && (
                    <Link to="/inbox" className="text-sm text-muted no-underline hover:text-ink">
                      All {needs.length} in the Inbox
                    </Link>
                  )
                }
              >
                {needs.length === 0 ? (
                  <Quiet>Nothing needs you. Your Inbox is clear.</Quiet>
                ) : (
                  <div className="-mx-2">
                    {needs.slice(0, NEEDS_SHOWN).map((entry) => {
                      const words = entryWords(entry);
                      return (
                        <Link
                          key={entry.key}
                          to="/inbox"
                          search={{ item: entry.key }}
                          className="block text-inherit no-underline"
                        >
                          <InboxRow
                            glyph={glyphOf(entry)}
                            itemKey={words.itemKey}
                            title={words.title}
                            age={words.age}
                            verb={words.verb}
                            reason={words.reason}
                          />
                        </Link>
                      );
                    })}
                  </div>
                )}
              </Section>

              <Section title="Urgent and high" count={urgent.length}>
                {urgent.length === 0 ? (
                  <Quiet>Nothing urgent or high is open across the team.</Quiet>
                ) : (
                  <List label="Urgent and high" {...nav.listProps} className="-mx-[22px]">
                    {urgent.map((task) => (
                      <TaskRow
                        key={task.id}
                        task={task}
                        rowProps={nav.rowProps(task)}
                        actions={actions}
                        targets={() => (nav.selection.has(task.id) ? nav.selected : [task])}
                        menuExtra={menuExtra(task)}
                      />
                    ))}
                  </List>
                )}
              </Section>

              <Section title="Waiting on clients" count={week.data.waitingOnClients.length}>
                {week.data.waitingOnClients.length === 0 ? (
                  <Quiet>No client is holding anything up.</Quiet>
                ) : (
                  <ul className="m-0 flex list-none flex-col gap-1 p-0">
                    {week.data.waitingOnClients.map((group) => (
                      <WaitingLine key={group.company.id} group={group} />
                    ))}
                  </ul>
                )}
              </Section>

              <Section title="Last week">
                <LastWeek week={week.data} />
              </Section>
            </article>

            <aside
              aria-label="Figures"
              className="flex flex-col gap-6 @[960px]:sticky @[960px]:top-4 @[960px]:w-[230px] @[960px]:shrink-0 @[960px]:pt-10"
            >
              {week.data.money && <MoneyIn money={week.data.money} />}
              {owed.data && (
                <Figure label="Owed to you">
                  <span className="font-mono text-xl">{amounts(owed.data.owed)}</span>
                  {owed.data.overdueCount > 0 && (
                    <Link to="/money" className="text-sm text-bad no-underline hover:underline">
                      {amounts(owed.data.overdue)} late on{" "}
                      {count(owed.data.overdueCount, "invoice")}
                    </Link>
                  )}
                </Figure>
              )}
              {week.data.pipeline && (
                <Figure label="Weighted pipeline">
                  <span className="font-mono text-xl">{amounts(week.data.pipeline.weighted)}</span>
                  <Link to="/pipeline" className="text-sm text-muted no-underline hover:text-ink">
                    across {count(week.data.pipeline.open, "open deal")}
                  </Link>
                </Figure>
              )}
              <DueThisWeek days={week.data.dueThisWeek} today={week.data.today} />
            </aside>
          </div>
        )}
      </div>

      {peekId && (
        <TaskPeek
          taskId={peekId}
          actions={actions}
          onClose={() => setPeekId(null)}
          onExpand={() => openTask(router, { id: peekId }, trail())}
        />
      )}
      <Dock
        items={[
          { keys: ["j", "k"], label: "move", ids: ["list.next", "list.previous"] },
          { keys: "space", label: "peek", ids: ["list.peek"] },
          { keys: "shift+i", label: "inbox", ids: ["this-week.inbox"] },
          { keys: "mod+k", label: "everything", ids: ["command.open"] },
        ]}
      />
    </>
  );
}

/** A briefing section: a small heading with its count, and one dense element under it. */
function Section({
  title,
  count: n,
  link,
  children,
}: {
  title: string;
  count?: number;
  link?: ReactNode;
  children: ReactNode;
}) {
  return (
    <section aria-label={title} className="mt-9">
      <h2 className="m-0 mb-2 flex items-baseline gap-2 text-sm font-semibold tracking-[-0.005em]">
        {title}
        {n !== undefined && n > 0 && <span className="font-normal text-faint">{n}</span>}
        <span className="ml-auto font-normal">{link}</span>
      </h2>
      {children}
    </section>
  );
}

function Quiet({ children }: { children: ReactNode }) {
  return <p className="m-0 py-1 text-base text-muted">{children}</p>;
}

/** One client and what waits on them: the items, the oldest's age, and where to see them. */
function WaitingLine({ group }: { group: Week["waitingOnClients"][number] }) {
  const router = useRouter();
  const oldest = group.items.reduce<Date | null>(
    (first, one) => (first && first < one.since ? first : one.since),
    null,
  );
  const clientHref = hrefFor(router, "client", group.company);
  const requests = group.items.filter((item) => item.kind === "request");
  const otherItems = group.items.filter((item) => item.kind !== "request");
  const itemHref = (item: Week["waitingOnClients"][number]["items"][number]) =>
    item.kind === "document"
      ? `/documents/${item.id}`
      : item.projectId
        ? `/production/${item.projectId}`
        : "/production";
  return (
    <li className="-mx-2 rounded-[12px] px-2 py-1.5 hover:bg-hover">
      <div className="flex flex-wrap items-baseline gap-x-3">
        <span className="w-[150px] shrink-0 truncate text-base font-medium">
          {clientHref ? (
            <a href={clientHref} className="text-inherit no-underline hover:underline">
              {group.company.name}
            </a>
          ) : (
            group.company.name
          )}
        </span>
        <span className="min-w-0 flex-1 truncate text-base text-muted">
          {otherItems.map((item, index) => (
            <span key={item.id}>
              {index > 0 && ", "}
              <a href={itemHref(item)} className="text-inherit no-underline hover:text-ink">
                {item.kind === "approval" ? "approve" : "sign"} {item.title}
              </a>
            </span>
          ))}
        </span>
        <span className="shrink-0 font-mono text-xs text-faint" title="Waiting since the oldest">
          {oldest && age(oldest)}
        </span>
      </div>
      {requests.length > 0 && (
        <ul className="m-0 mt-1 list-none p-0 sm:pl-[162px]">
          {requests.map((item) => {
            const due = dueDay(item.dueOn);
            const href = clientRequestHref({
              id: item.id,
              company: group.company,
              project: item.projectId ? { id: item.projectId } : null,
            });
            return (
              <li className="flex items-center gap-2 py-1" key={item.id}>
                <Status status="waiting" />
                <div className="min-w-0 flex-1">
                  <a
                    href={href}
                    className="text-sm font-medium break-words text-ink no-underline hover:underline"
                  >
                    {item.title}
                  </a>
                  <p className="m-0 text-xs text-muted">
                    {item.on} · {age(item.since)}
                    {due.label && ` · ${due.tone === "late" ? due.label : `due ${due.label}`}`}
                  </p>
                </div>
                {item.canManage && <ClientRequestRemind id={item.id} />}
              </li>
            );
          })}
        </ul>
      )}
    </li>
  );
}

/** Last week in sentences, numbers in bold, then tasks closed per person as bars. */
function LastWeek({ week }: { week: Week }) {
  const last = week.lastWeek;
  const lastMoney = week.money?.weeks.at(-2);
  const most = Math.max(1, ...last.byPerson.map((one) => one.count));
  return (
    <>
      <p className="m-0 text-base leading-[1.65] text-muted">
        From {dayShort.format(parseDay(last.from))} to {dayShort.format(parseDay(last.to))} the team
        closed <b className="font-semibold text-ink">{count(last.tasksClosed, "task")}</b>
        {last.slipped > 0 ? (
          <>
            , and <b className="font-semibold text-ink">{last.slipped}</b> slipped past{" "}
            {last.slipped === 1 ? "its" : "their"} due day.
          </>
        ) : (
          <>, and nothing slipped past its due day.</>
        )}
        {lastMoney && week.money && (
          <>
            {" "}
            <b className="font-semibold text-ink">
              {money(lastMoney.inMinor, week.money.currency, { whole: true })}
            </b>{" "}
            came in and{" "}
            <b className="font-semibold text-ink">
              {money(lastMoney.outMinor, week.money.currency, { whole: true })}
            </b>{" "}
            went out.
          </>
        )}
        {last.deals && (
          <>
            {" "}
            {last.deals.won.length > 0 ? (
              <>
                Won <b className="font-semibold text-ink">{count(last.deals.won.length, "deal")}</b>{" "}
                (
                {last.deals.won.map((deal, index) => (
                  <span key={deal.id}>
                    {index > 0 && ", "}
                    <Link
                      to="/pipeline/$dealId"
                      params={{ dealId: deal.id }}
                      className="text-inherit underline decoration-line underline-offset-2 hover:text-ink"
                    >
                      {deal.company || deal.title}
                    </Link>{" "}
                    {money(deal.valueMinor, deal.currency, { compact: true })}
                  </span>
                ))}
                )
              </>
            ) : (
              <>No deal was won</>
            )}
            {last.deals.lost > 0 ? (
              <>
                {" "}
                and lost <b className="font-semibold text-ink">{last.deals.lost}</b>.
              </>
            ) : (
              <>.</>
            )}
          </>
        )}
      </p>
      {last.byPerson.length > 0 && (
        <ul
          className="m-0 mt-4 flex list-none flex-col gap-1.5 p-0"
          aria-label="Tasks closed by person"
        >
          {last.byPerson.map((one) => (
            <li key={one.id} className="flex items-center gap-3 text-sm">
              <span className="w-[150px] shrink-0 truncate text-muted">{one.name}</span>
              <span className="h-2 min-w-0 flex-1">
                <span
                  className="block h-2 rounded-full bg-ink opacity-25"
                  style={{ width: `${(one.count / most) * 100}%` }}
                />
              </span>
              <span className="w-8 shrink-0 text-right font-mono text-xs text-muted">
                {one.count}
              </span>
            </li>
          ))}
        </ul>
      )}
    </>
  );
}

function Figure({ label, children }: { label: string; children: ReactNode }) {
  return (
    <div className="flex flex-col gap-1">
      <span className="text-xs text-faint">{label}</span>
      {children}
    </div>
  );
}

/** Money in over eight weeks as a sparkline, with last week's figure. */
function MoneyIn({ money: data }: { money: NonNullable<Week["money"]> }) {
  const values = data.weeks.map((one) => one.inMinor);
  const top = Math.max(1, ...values);
  const width = 200;
  const height = 36;
  const step = width / Math.max(1, values.length - 1);
  const points = values
    .map(
      (value, index) =>
        `${(index * step).toFixed(1)},${(height - 2 - (value / top) * (height - 4)).toFixed(1)}`,
    )
    .join(" ");
  const total = values.reduce((sum, value) => sum + value, 0);
  return (
    <Figure label="Money in, 8 weeks">
      <span className="font-mono text-xl">{money(total, data.currency, { compact: true })}</span>
      <svg
        viewBox={`0 0 ${width} ${height}`}
        className="h-9 w-full max-w-[230px] overflow-visible text-muted"
        role="img"
        aria-label={`Money in per week: ${values.map((value) => money(value, data.currency, { whole: true })).join(", ")}`}
      >
        <polyline
          points={points}
          fill="none"
          stroke="currentColor"
          strokeWidth="1.5"
          strokeLinecap="round"
          strokeLinejoin="round"
        />
      </svg>
    </Figure>
  );
}

/** The seven days ahead with how many tasks fall due on each. */
function DueThisWeek({ days, today }: { days: Week["dueThisWeek"]; today: string }) {
  const most = Math.max(1, ...days.map((one) => one.count));
  const total = days.reduce((sum, one) => sum + one.count, 0);
  return (
    <Figure label="Due this week">
      <span className="text-sm text-muted">{count(total, "task")}</span>
      <div className="flex h-12 items-end gap-1.5" role="list" aria-label="Tasks due per day">
        {days.map((one) => (
          <div
            key={one.day}
            role="listitem"
            className="flex flex-1 flex-col items-center gap-1"
            title={`${dayShort.format(parseDay(one.day))}: ${count(one.count, "task")}`}
          >
            <span
              className="block w-full rounded-[4px] bg-ink"
              style={{
                height: `${Math.max(2, (one.count / most) * 28)}px`,
                opacity: one.count === 0 ? 0.08 : 0.3,
              }}
            />
            <span
              className="text-[10px] text-faint data-[today]:font-semibold data-[today]:text-ink"
              data-today={one.day === today ? true : undefined}
            >
              {weekday.format(parseDay(one.day))}
            </span>
          </div>
        ))}
      </div>
    </Figure>
  );
}
