// A deal's page (docs/ux/README.md section 9, "Pipeline and deal"): the detail pattern. The reading
// column holds the company, the title, the stages as a capsule track, the value, notes, its
// proposals and the activity, where touches are the activity. The rail holds stage, value and
// probability, owner, close date, source, referrer, company and contacts. Win, lose and start its
// project are the outcome; J and K walk the list it was opened from.
import { useQuery, useQueryClient } from "@tanstack/react-query";
import { createFileRoute, Link, useNavigate, useRouter } from "@tanstack/react-router";
import { useEffect, useRef, useState } from "react";
import type { ReactNode } from "react";

import { amount, messageOf, shortDay } from "#/components/finance/common.tsx";
import {
  companyHref,
  dealLine,
  dealQuery,
  dealTrail,
  NextStepField,
  refreshDeals,
  SalesThread,
  StageGlyph,
  useDealActions,
  useDealKeys,
  valueOf,
  weightedOf,
} from "#/components/sales/deals.tsx";
import type { Deal, DealActions, DealPage } from "#/components/sales/deals.tsx";
import { LogTouchDialog, TouchLine } from "#/components/sales/touches.tsx";
import type { Touch } from "#/components/sales/touches.tsx";
import { DOCUMENT_STATUS_LABELS } from "@basewyse/db/documents";
import { age, dealKey, dueDay } from "#/lib/format.ts";
import { ESC, useEscape, useKeys, useSubject } from "#/lib/keys/index.ts";
import { client, orpc } from "#/lib/orpc.ts";
import { can, canAny } from "#/lib/session.ts";
import { dueWords } from "#/lib/task-actions.tsx";
import { Button, IconButton } from "#/ui/button.tsx";
import { Capsules } from "#/ui/capsules.tsx";
import { EmptyState } from "#/ui/content.tsx";
import { Glyph } from "#/ui/icons.tsx";
import { PropRow, Rail, RailFoot, RailLabel } from "#/ui/list.tsx";
import { openPicker } from "#/ui/menu.tsx";
import { Dock, PageHeader, Sheet } from "#/ui/pane.tsx";
import { Avatar } from "#/ui/people.tsx";
import { toast } from "#/ui/toast.tsx";

export const Route = createFileRoute("/_app/deals/$dealId")({
  staticData: { pane: "bare", dashboard: "sales" },
  loader: async ({ context, params }) => {
    try {
      const deal = await context.queryClient.ensureQueryData(dealQuery(params.dealId));
      return { title: `${dealKey(deal.number)} ${deal.company.name} · ${deal.title}` };
    } catch {
      return { title: "Deal" };
    }
  },
  head: ({ loaderData }) => ({ meta: [{ title: `${loaderData?.title ?? "Deal"} · Basewyse` }] }),
  component: DealRoute,
});

function DealRoute() {
  const { dealId } = Route.useParams();
  const router = useRouter();
  const page = useQuery(dealQuery(dealId));
  const actions = useDealActions();
  const trail = dealTrail.use();
  const titleRef = useRef<HTMLTextAreaElement>(null);
  const deal = page.data;

  const at = trail ? trail.ids.indexOf(dealId) : -1;
  const go = (step: number) => {
    const id = trail && at >= 0 ? trail.ids[at + step] : undefined;
    if (id) {
      void router.navigate({ to: "/deals/$dealId", params: { dealId: id }, replace: true });
    }
  };
  const back = () => {
    if (trail && at >= 0) {
      void router.navigate({ href: trail.href });
    } else {
      void router.navigate({ to: "/sales/pipeline" });
    }
  };

  useDealKeys({
    actions,
    targets: () => (deal ? [deal] : []),
    scope: "page",
    prefix: "deal-page",
    onRename: () => {
      titleRef.current?.focus();
      titleRef.current?.select();
    },
  });
  useKeys([
    {
      id: "deal-page.next",
      keys: ["j", "arrowdown"],
      title: "Next deal in the list",
      group: "Deal",
      scope: "page",
      enabled: Boolean(trail && at >= 0 && at < trail.ids.length - 1),
      run: () => go(1),
    },
    {
      id: "deal-page.previous",
      keys: ["k", "arrowup"],
      title: "Previous deal in the list",
      group: "Deal",
      scope: "page",
      enabled: at > 0,
      run: () => go(-1),
    },
  ]);
  useEscape(back, ESC.back);
  useSubject(
    deal
      ? {
          key: dealKey(deal.number),
          label: `${deal.company.name} · ${deal.title}`,
          icon: <StageGlyph stage={deal.stage} label="" />,
        }
      : null,
  );

  return (
    <>
      <PageHeader
        thread={
          <SalesThread
            page="pipeline"
            tail={[
              {
                label: deal
                  ? `${dealKey(deal.number)} ${deal.company.name} · ${deal.title}`
                  : "Deal",
                icon: deal ? <StageGlyph stage={deal.stage} label="" /> : <Glyph name="deal" />,
                current: true,
              },
            ]}
          />
        }
        actions={deal && <OutcomeButton deal={deal} actions={actions} />}
      >
        {trail && at >= 0 && (
          <span className="flex items-center gap-1.5 text-sm whitespace-nowrap text-muted max-md:hidden">
            {at + 1} of {trail.ids.length} in {trail.label}
            <IconButton
              icon="arrowUp"
              label="Previous deal"
              keys="k"
              disabled={at <= 0}
              onClick={() => go(-1)}
            />
            <IconButton
              icon="arrowDown"
              label="Next deal"
              keys="j"
              disabled={at >= trail.ids.length - 1}
              onClick={() => go(1)}
            />
          </span>
        )}
      </PageHeader>
      {page.isPending ? (
        <DealSkeleton />
      ) : page.isError || !deal ? (
        <div className="mx-auto max-w-[700px] px-8 py-16">
          <EmptyState next={<Link to="/sales/pipeline">Back to the pipeline</Link>}>
            This deal is gone, or not yours to see.
          </EmptyState>
        </div>
      ) : (
        <DealBody deal={deal} actions={actions} titleRef={titleRef} />
      )}
      <Dock
        items={[
          { keys: "s", label: "stage", ids: ["deal-page.stage"] },
          { keys: "shift+.", label: "next stage", ids: ["deal-page.next-stage"] },
          ...(trail && at >= 0
            ? [{ keys: ["j", "k"], label: "next deal", ids: ["deal-page.next"] }]
            : []),
          { keys: "mod+k", label: "everything", ids: ["command.open"] },
        ]}
      />
      {actions.dialog}
    </>
  );
}

function DealSkeleton() {
  return (
    <div className="mx-auto flex max-w-[720px] flex-col gap-4 px-8 py-10" aria-busy="true">
      <div className="h-3 w-40 rounded-full bg-hover" />
      <div className="h-7 w-2/3 rounded-[10px] bg-tint" />
      <div className="h-8 w-full rounded-full bg-hover" />
      <div className="h-4 w-4/5 rounded-[8px] bg-hover" />
    </div>
  );
}

/**
 * The page's one primary action: Win while open (with Lose beside it), Start its project once won
 * without one.
 */
function OutcomeButton({ deal, actions }: { deal: Deal; actions: DealActions }) {
  if (deal.outcome === "open" && (actions.mayWin(deal) || actions.mayLose(deal))) {
    return (
      <>
        {actions.mayLose(deal) && (
          <Button keys="l" onClick={() => actions.lose([deal])}>
            Lose
          </Button>
        )}
        {actions.mayWin(deal) && (
          <Button tone="primary" icon="check" keys="w" onClick={() => actions.win(deal)}>
            Win deal
          </Button>
        )}
      </>
    );
  }
  if (deal.outcome === "won" && !deal.project && actions.mayWin(deal)) {
    return (
      <Button tone="primary" icon="project" onClick={() => actions.startProject(deal)}>
        Start its project
      </Button>
    );
  }
  if (deal.outcome === "lost" && actions.mayChange(deal)) {
    return (
      <Button icon="undo" onClick={() => actions.pickStage([deal])}>
        Reopen
      </Button>
    );
  }
  return null;
}

function DealBody({
  deal,
  actions,
  titleRef,
}: {
  deal: DealPage;
  actions: DealActions;
  titleRef: React.RefObject<HTMLTextAreaElement | null>;
}) {
  const router = useRouter();
  const [sheet, setSheet] = useState(false);
  const change = actions.mayChange(deal);
  const href = companyHref(router, deal);
  const line = dealLine(deal);
  return (
    <div className="@container flex h-full min-h-0">
      <div className="min-w-0 flex-1 overflow-auto">
        <article className="mx-auto max-w-[720px] px-8 pt-8 pb-32 max-md:px-4 max-md:pt-4">
          <p className="m-0 mb-1.5 text-sm text-muted">
            {href ? (
              <Link to={href} className="text-muted no-underline hover:text-ink">
                {deal.company.name}
              </Link>
            ) : (
              deal.company.name
            )}
          </p>
          <TitleField key={deal.title} deal={deal} actions={actions} titleRef={titleRef} />
          <StageTrack deal={deal} actions={actions} />
          <p className="mt-4 mb-1 flex flex-wrap items-baseline gap-x-3 gap-y-1">
            <button
              type="button"
              disabled={!change}
              onClick={() => actions.editValue(deal)}
              className="cursor-pointer rounded-[8px] border-0 bg-transparent p-0 font-mono text-[26px] leading-none font-medium tracking-[-0.03em] text-ink tabular-nums hover:bg-hover disabled:cursor-default disabled:hover:bg-transparent"
              aria-label={`Value ${valueOf(deal)}: change`}
            >
              {valueOf(deal)}
            </button>
            {deal.outcome === "open" && (
              <span className="text-sm text-muted">
                <span className="font-mono">
                  {amount(weightedOf(deal), deal.currency, { whole: true })}
                </span>{" "}
                weighted at {deal.stage.probability}%
              </span>
            )}
          </p>
          {line.tone === "bad" && !deal.nextStep && (
            <p className="m-0 text-sm text-bad">{line.text}</p>
          )}
          {deal.outcome === "open" && (change || deal.nextStep) && (
            <NextStepField deal={deal} actions={actions} className="-mx-1.5 mt-3" />
          )}
          <InlineProps deal={deal} actions={actions} onMore={() => setSheet(true)} />
          <Outcome deal={deal} actions={actions} />
          <NotesField deal={deal} actions={actions} />
          <Documents dealId={deal.id} />
          <Activity deal={deal} />
        </article>
      </div>
      <div className="hidden @[920px]:flex">
        <DealRail deal={deal} actions={actions} />
      </div>
      {sheet && (
        <Sheet label={`Properties of ${deal.company.name}`} onClose={() => setSheet(false)}>
          <div className="max-h-[70vh] overflow-auto px-3 pb-4 [&_.bw-rail]:m-0 [&_.bw-rail]:w-full [&_.bw-rail]:bg-transparent [&_.bw-rail]:shadow-none">
            <DealRail deal={deal} actions={actions} />
          </div>
        </Sheet>
      )}
    </div>
  );
}

/** A textarea that grows with its text. */
function useAutosize(ref: React.RefObject<HTMLTextAreaElement | null>, value: string) {
  useEffect(() => {
    const element = ref.current;
    if (!element) {
      return;
    }
    const fit = () => {
      element.style.height = "0px";
      element.style.height = `${element.scrollHeight}px`;
    };
    fit();
    // Again when the column's width changes: a phone held the other way, the rail folding away.
    let width = element.clientWidth;
    const observer = new ResizeObserver(() => {
      if (element.clientWidth !== width) {
        width = element.clientWidth;
        fit();
      }
    });
    observer.observe(element);
    return () => observer.disconnect();
  }, [ref, value]);
}

function TitleField({
  deal,
  actions,
  titleRef,
}: {
  deal: Deal;
  actions: DealActions;
  titleRef: React.RefObject<HTMLTextAreaElement | null>;
}) {
  // Keyed by the title where it is drawn, so a change from elsewhere starts the field over.
  const [draft, setDraft] = useState(deal.title);
  useAutosize(titleRef, draft);
  const save = () => {
    if (draft.trim() && draft.trim() !== deal.title) {
      actions.rename(deal, draft);
    } else {
      setDraft(deal.title);
    }
  };
  return (
    <h1 className="m-0 mb-3">
      <textarea
        ref={titleRef}
        value={draft}
        rows={1}
        readOnly={!actions.mayChange(deal)}
        aria-label="Deal name"
        maxLength={120}
        onChange={(event) => setDraft(event.target.value.replaceAll("\n", " "))}
        onBlur={save}
        onKeyDown={(event) => {
          if (event.key === "Enter") {
            event.preventDefault();
            event.currentTarget.blur();
          } else if (event.key === "Escape") {
            event.preventDefault();
            event.stopPropagation();
            setDraft(deal.title);
            requestAnimationFrame(() => titleRef.current?.blur());
          }
        }}
        className="block w-full resize-none overflow-hidden rounded-[10px] border-0 bg-transparent p-0 font-[inherit] text-xl leading-[1.25] font-semibold tracking-[-0.02em] text-ink outline-none focus-visible:bg-hover"
      />
    </h1>
  );
}

/** The stages as a capsule track, the current one raised: a click moves the deal there. */
function StageTrack({ deal, actions }: { deal: Deal; actions: DealActions }) {
  const change = actions.mayChange(deal) && !(deal.outcome === "won" && deal.project);
  const items = actions.stages.map((stage) => ({ value: stage.id, label: stage.name }));
  if (items.length === 0) {
    return null;
  }
  return (
    <div className="-mx-1 overflow-x-auto pb-1 [scrollbar-width:none]">
      <Capsules
        label="Stage"
        value={deal.stage.id}
        items={items}
        onChange={(id) => {
          const stage = actions.stages.find((one) => one.id === id);
          if (!change) {
            toast({
              message:
                deal.outcome === "won" && deal.project
                  ? "A won deal whose project has started stays won."
                  : "You can see this deal but not change it.",
              tone: "bad",
            });
          } else if (stage && stage.id !== deal.stage.id) {
            actions.move([deal], stage);
          }
        }}
      />
    </div>
  );
}

/** Under the title where the rail does not fit: stage, owner, close date and More. */
function InlineProps({
  deal,
  actions,
  onMore,
}: {
  deal: Deal;
  actions: DealActions;
  onMore: () => void;
}) {
  const change = actions.mayChange(deal);
  const due = dueDay(deal.expectedCloseOn, { closed: deal.outcome !== "open" });
  const pill =
    "inline-flex h-8 cursor-pointer items-center gap-1.5 rounded-full border-0 bg-glass-hover px-3 font-[inherit] text-sm text-ink shadow-[inset_0_0_0_1px_var(--color-line)] hover:bg-hover disabled:cursor-default";
  return (
    <div className="mt-3 flex flex-wrap gap-1.5 @[920px]:hidden">
      <button
        type="button"
        className={pill}
        disabled={!change}
        aria-label="Owner: change"
        onClick={(event) => actions.pickOwner([deal], event.currentTarget)}
      >
        <Avatar name={deal.owner.name} size="sm" title={false} /> {deal.owner.name}
      </button>
      <button
        type="button"
        className={pill}
        disabled={!change}
        aria-label="Closes: change"
        onClick={(event) => actions.pickClose([deal], event.currentTarget)}
      >
        <Glyph name="clock" size={13} />
        <span className={due.tone === "late" ? "text-bad" : ""}>
          {deal.expectedCloseOn ? dueWords(deal.expectedCloseOn) : "No close date"}
        </span>
      </button>
      <button type="button" className={pill} onClick={onMore}>
        <Glyph name="more" size={13} /> All properties
      </button>
    </div>
  );
}

/** Won or lost: why, and for a won deal its project or the step to start it. */
function Outcome({ deal, actions }: { deal: Deal; actions: DealActions }) {
  if (deal.outcome === "open") {
    return null;
  }
  const won = deal.outcome === "won";
  return (
    <section
      className="mt-5 flex flex-wrap items-center gap-x-3 gap-y-2 rounded-[14px] bg-tint px-4 py-3 text-sm"
      aria-label="Outcome"
    >
      <StageGlyph stage={deal.stage} label="" />
      <span className="min-w-0 flex-1">
        <b className="font-semibold">{won ? "Won" : "Lost"}</b>
        {deal.closedAt && (
          <span className="text-muted"> {shortDay(deal.closedAt.toISOString().slice(0, 10))}</span>
        )}
        {deal.closedReason && <span className="text-muted"> · {deal.closedReason}</span>}
      </span>
      {won &&
        (deal.project ? (
          <Link
            to="/projects/$projectId"
            params={{ projectId: deal.project.id }}
            className="inline-flex items-center gap-1.5 font-medium text-ink no-underline hover:underline"
          >
            <Glyph name="project" size={13} /> {deal.project.name}
          </Link>
        ) : (
          actions.mayWin(deal) && (
            <Button icon="project" onClick={() => actions.startProject(deal)}>
              Start its project
            </Button>
          )
        ))}
      {!won && actions.mayChange(deal) && (
        <Button icon="undo" onClick={() => actions.pickStage([deal])}>
          Reopen
        </Button>
      )}
    </section>
  );
}

function NotesField({ deal, actions }: { deal: Deal; actions: DealActions }) {
  const ref = useRef<HTMLTextAreaElement>(null);
  const [draft, setDraft] = useState(deal.description);
  const timer = useRef<ReturnType<typeof setTimeout>>(undefined);
  const change = actions.mayChange(deal);
  useEffect(() => {
    if (document.activeElement !== ref.current) {
      setDraft(deal.description);
    }
  }, [deal.description]);
  useAutosize(ref, draft);
  if (!change && !deal.description) {
    return null;
  }
  const save = (text: string) => {
    clearTimeout(timer.current);
    actions.setDescription(deal, text);
  };
  return (
    <textarea
      ref={ref}
      value={draft}
      readOnly={!change}
      aria-label="Notes"
      placeholder="Add notes: what they need, who decides, what's next…"
      maxLength={5000}
      onChange={(event) => {
        const value = event.target.value;
        setDraft(value);
        clearTimeout(timer.current);
        timer.current = setTimeout(() => save(value), 700);
      }}
      onBlur={() => save(draft)}
      onKeyDown={(event) => {
        if (event.key === "Escape") {
          event.preventDefault();
          event.stopPropagation();
          save(draft);
          event.currentTarget.blur();
        }
      }}
      className="mt-5 block min-h-[48px] w-full resize-none overflow-hidden rounded-[10px] border-0 bg-transparent p-0 font-[inherit] text-[14.5px] leading-[1.6] text-ink outline-none placeholder:text-faint"
    />
  );
}

/** The deal's proposals and contracts, and a proposal to write for it. */
function Documents({ dealId }: { dealId: string }) {
  const navigate = useNavigate();
  const { me } = Route.useRouteContext();
  const sees = canAny(me, ["document.view.own", "document.view.project", "document.view.all"]);
  const writes = canAny(me, ["proposal.create", "document.create"]);
  const list = useQuery({
    ...orpc.document.list.queryOptions({ input: { dealId } }),
    enabled: sees,
  });
  const [writing, setWriting] = useState(false);
  if (!sees && !writes) {
    return null;
  }
  const documents = list.data ?? [];
  const write = async () => {
    setWriting(true);
    try {
      const made = await client.document.fromDeal({ dealId });
      await navigate({ to: "/documents/$documentId", params: { documentId: made.id } });
    } catch (error) {
      toast({ message: messageOf(error, "Couldn't start the proposal."), tone: "bad" });
    } finally {
      setWriting(false);
    }
  };
  return (
    <section className="mt-10" aria-label="Proposals and contracts">
      <div className="mb-1 flex items-center gap-2">
        <h2 className="m-0 flex-1 text-base font-semibold">
          Proposals and contracts{" "}
          {documents.length > 0 && (
            <span className="font-normal text-faint">{documents.length}</span>
          )}
        </h2>
        {writes && (
          <Button tone="quiet" icon="plus" disabled={writing} onClick={() => void write()}>
            {writing ? "Writing…" : "Write a proposal"}
          </Button>
        )}
      </div>
      {documents.length === 0 ? (
        <p className="m-0 text-sm text-muted">
          {list.isPending && sees
            ? "…"
            : "No proposal or contract yet. A deal is won when its SOW or contract is signed."}
        </p>
      ) : (
        <ul className="-mx-[22px] m-0 list-none p-0">
          {documents.map((one) => (
            <li key={one.id}>
              <Link
                to="/documents/$documentId"
                params={{ documentId: one.id }}
                className="bw-row text-ink no-underline [&:hover]:before:bg-glass-hover"
              >
                <span className="ld">
                  <Glyph name="document" size={14} />
                </span>
                <span className="t">{one.title}</span>
                <span className="sub" />
                <span className="m">{DOCUMENT_STATUS_LABELS[one.status]}</span>
              </Link>
            </li>
          ))}
        </ul>
      )}
    </section>
  );
}

/** "3d ago", "just now", or a day for older ones. */
function ago(date: Date) {
  const short = age(date);
  return short === "now" ? "just now" : /^\d+[mhdw]$/.test(short) ? `${short} ago` : short;
}

interface Entry {
  at: Date;
  key: string;
  node: ReactNode;
}

/** A muted activity line: what happened, its glyph and how long ago. */
const muted = (key: string, at: Date, children: ReactNode, glyph: ReactNode): Entry => ({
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

/** One feed: added, each stage it reached, every touch, and how it closed. */
function Activity({ deal }: { deal: DealPage }) {
  const { me } = Route.useRouteContext();
  const seesTouches = can(me, "outreach.view.own");
  const touches = useQuery({
    ...orpc.outreach.list.queryOptions({ input: { dealId: deal.id } }),
    enabled: seesTouches,
  });
  const [logging, setLogging] = useState(false);
  const mayLog = can(me, "outreach.log.own") && (can(me, "deal.manage.all") || deal.canChange);
  useKeys([
    {
      id: "deal-page.log-touch",
      title: "Log a touch",
      group: "Deal",
      scope: "page",
      subject: true,
      icon: <Glyph name="chat" size={14} />,
      enabled: mayLog,
      run: () => setLogging(true),
    },
  ]);

  const entries: Array<Entry> = [
    muted(
      "created",
      deal.createdAt,
      <>Added for {deal.company.name}</>,
      <Glyph name="plus" size={13} />,
    ),
    ...deal.stageHistory.slice(1).map((one, index) =>
      muted(
        `stage-${index}`,
        one.at,
        <>
          {one.stage.kind === "won" ? "Won" : one.stage.kind === "lost" ? "Lost" : "Moved to"}{" "}
          {one.stage.kind === "open" && <b className="font-medium text-ink">{one.stage.name}</b>}
        </>,
        <StageGlyph stage={one.stage} label="" />,
      ),
    ),
    ...(touches.data ?? []).map((touch: Touch): Entry => ({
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
      {seesTouches && touches.data?.length === 0 && (
        <p className="m-0 mt-1 text-sm text-muted">
          No touches logged yet. Log each email, call or meeting: commission is worked out from
          them.
        </p>
      )}
      {logging && (
        <LogTouchDialog
          subject={{ dealId: deal.id }}
          name={deal.company.name}
          touches={touches.data ?? []}
          onClose={() => setLogging(false)}
        />
      )}
    </section>
  );
}

/** The rail: state, money, people, where, linked, and who made it. */
function DealRail({ deal, actions }: { deal: DealPage; actions: DealActions }) {
  const router = useRouter();
  const queryClient = useQueryClient();
  const { me } = Route.useRouteContext();
  const change = actions.mayChange(deal);
  const due = dueDay(deal.expectedCloseOn, { closed: deal.outcome !== "open" });
  const href = companyHref(router, deal);
  const people = useQuery({
    ...orpc.member.people.queryOptions(),
    enabled: can(me, "people.view"),
    staleTime: 60_000,
  });
  const team = (people.data ?? []).filter((one) => !one.client && !one.removedAt);
  const referrer = team.find((one) => one.id === deal.referrerId);
  const pickReferrer = (anchor: HTMLElement) =>
    openPicker({
      anchor,
      title: "Referred by",
      numbered: false,
      options: [
        ...team.map((one) => ({
          value: one.id,
          label: one.name,
          icon: <Avatar name={one.name} size="sm" title={false} />,
        })),
        { value: "none", label: "Nobody", icon: <Glyph name="x" size={14} /> },
      ],
      value: deal.referrerId ?? "none",
      onSelect: (id) => {
        const referrerId = id === "none" ? null : id;
        client.deal.update({ id: deal.id, referrerId }).then(
          () => {
            refreshDeals(queryClient);
            toast({
              message: referrerId ? "Referrer set" : "Referrer cleared",
              undo: async () => {
                await client.deal.update({ id: deal.id, referrerId: deal.referrerId });
                refreshDeals(queryClient);
              },
            });
          },
          (error: unknown) =>
            toast({ message: messageOf(error, "Couldn't set the referrer."), tone: "bad" }),
        );
      },
    });
  return (
    <Rail>
      <PropRow
        label="Stage"
        keys={change ? "s" : undefined}
        onPick={change ? (anchor) => actions.pickStage([deal], anchor) : undefined}
      >
        <StageGlyph stage={deal.stage} label="" /> {deal.stage.name}
        {deal.outcome === "open" && (
          <span className="text-sm text-faint">{deal.stage.probability}%</span>
        )}
      </PropRow>
      <PropRow
        label="Value"
        onPick={change ? () => actions.editValue(deal) : undefined}
        name="Deal value"
      >
        <span className="font-mono">{valueOf(deal)}</span>
      </PropRow>
      {deal.outcome === "open" && (
        <PropRow label="Weighted">
          <span className="font-mono">
            {amount(weightedOf(deal), deal.currency, { whole: true })}
          </span>
        </PropRow>
      )}
      <PropRow
        label="Closes"
        keys={change ? "d" : undefined}
        empty="No close date"
        onPick={change ? (anchor) => actions.pickClose([deal], anchor) : undefined}
      >
        {deal.expectedCloseOn && (
          <span
            className={
              due.tone === "late" ? "text-bad" : due.tone === "soon" ? "text-wait-ink" : ""
            }
          >
            {dueWords(deal.expectedCloseOn)}
            {due.tone === "late" && ` · ${due.label}`}
          </span>
        )}
      </PropRow>

      <RailLabel>People</RailLabel>
      <PropRow
        label="Owner"
        keys={change && deal.canReassign ? "a" : undefined}
        onPick={
          change && deal.canReassign ? (anchor) => actions.pickOwner([deal], anchor) : undefined
        }
      >
        <span className="inline-flex min-w-0 items-center gap-2">
          <Avatar name={deal.owner.name} size="sm" title={false} />
          <span className="truncate">{deal.owner.name}</span>
        </span>
      </PropRow>
      <PropRow
        label="Referred by"
        empty="Nobody"
        onPick={change && deal.canReassign && team.length > 0 ? pickReferrer : undefined}
      >
        {referrer?.name ?? (deal.referrerId ? "A former member" : "")}
      </PropRow>
      <PropRow
        label="Source"
        empty="Not said"
        onPick={change ? (anchor) => actions.pickSource(deal, anchor) : undefined}
      >
        {deal.source?.name}
      </PropRow>

      <RailLabel>Where</RailLabel>
      <PropRow label="Company">
        {href ? (
          <Link to={href} className="truncate text-ink no-underline hover:underline">
            {deal.company.name}
          </Link>
        ) : (
          deal.company.name
        )}
      </PropRow>
      {deal.project && (
        <PropRow label="Project">
          <Link
            to="/projects/$projectId"
            params={{ projectId: deal.project.id }}
            className="truncate text-ink no-underline hover:underline"
          >
            {deal.project.name}
          </Link>
        </PropRow>
      )}
      {can(me, "contact.view.all") && (
        <>
          <RailLabel>Contacts</RailLabel>
          {deal.contacts.length > 0 ? (
            <ul className="m-0 flex list-none flex-col gap-2 p-0 py-1">
              {deal.contacts.map((one) => (
                <li key={one.id} className="flex min-w-0 items-center gap-2 text-sm">
                  <Avatar name={one.name} size="sm" title={false} />
                  <span className="min-w-0 flex-1">
                    {can(me, "company.view.all") ? (
                      <Link
                        to="/clients/$companyId"
                        params={{ companyId: deal.company.id }}
                        search={{ contact: one.id }}
                        className="block truncate text-ink no-underline hover:underline"
                      >
                        {one.name}
                      </Link>
                    ) : (
                      <span className="block truncate">{one.name}</span>
                    )}
                    {(one.title || one.email) && (
                      <span className="block truncate text-xs text-muted">
                        {one.title || one.email}
                      </span>
                    )}
                  </span>
                </li>
              ))}
            </ul>
          ) : (
            <p className="m-0 py-1 text-sm text-muted">No contacts at this company yet.</p>
          )}
        </>
      )}
      <RailFoot>
        Added <b>{shortDay(deal.createdAt.toISOString().slice(0, 10))}</b>
        <br />
        Changed <b suppressHydrationWarning>{ago(deal.updatedAt)}</b>
        {deal.lastTouchAt && (
          <>
            <br />
            Last touch <b suppressHydrationWarning>{ago(deal.lastTouchAt)}</b>
          </>
        )}
      </RailFoot>
    </Rail>
  );
}
