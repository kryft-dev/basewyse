// What every Sales page shares about deals (docs/ux/README.md section 9, "Pipeline and deal";
// canvas frame 08): the thread, the stage glyph, how stale a deal is, optimistic moves and changes
// with Undo, the win and lose dialogs, the right-click menu, the keys, the peek and a new deal.
import { useQuery, useQueryClient } from "@tanstack/react-query";
import type { QueryClient } from "@tanstack/react-query";
import { useRouteContext } from "@tanstack/react-router";
import type { AnyRouter } from "@tanstack/react-router";
import { useState } from "react";
import type { ReactNode } from "react";

import {
  amount,
  ChoiceField,
  CURRENCIES,
  FormDialog,
  shortDay,
  sums,
  TextField,
  toMajorText,
  toMinor,
} from "#/components/finance/common.tsx";
import { touchWords } from "#/components/sales/touches.tsx";
import { DASHBOARDS } from "#/lib/dashboards.ts";
import { memoryValue } from "#/lib/device.ts";
import { age, count, daysFromToday, dealKey, dueDay } from "#/lib/format.ts";
import { useKeys } from "#/lib/keys/index.ts";
import type { KeyScope } from "#/lib/keys/index.ts";
import { hrefFor } from "#/lib/objects.ts";
import { client, orpc } from "#/lib/orpc.ts";
import { can } from "#/lib/session.ts";
import { dueOptions, dueWords } from "#/lib/task-actions.tsx";
import type { Trail } from "#/lib/trail.ts";
import { Button } from "#/ui/button.tsx";
import type { Anchor } from "#/ui/floating.tsx";
import { Glyph } from "#/ui/icons.tsx";
import { PropRow, RailLabel } from "#/ui/list.tsx";
import { openPicker } from "#/ui/menu.tsx";
import type { MenuEntry, PickerOption } from "#/ui/menu.tsx";
import { Peek } from "#/ui/pane.tsx";
import { Avatar } from "#/ui/people.tsx";
import { Status } from "#/ui/status.tsx";
import type { StatusKind } from "#/ui/status.tsx";
import { Thread } from "#/ui/thread.tsx";
import type { ThreadStepData } from "#/ui/thread.tsx";
import { toast } from "#/ui/toast.tsx";

export type Deal = Awaited<ReturnType<typeof client.deal.list>>[number];
export type DealPage = Awaited<ReturnType<typeof client.deal.get>>;
export type Pipeline = Awaited<ReturnType<typeof client.pipeline.get>>;
export type Stage = Pipeline["stages"][number];
type StageRef = Deal["stage"];

// ---- The thread ----------------------------------------------------------------------------------

const SALES = DASHBOARDS.find((one) => one.key === "sales");

/** Sales › <page>, each step's menu listing the dashboard's other pages the member may open. */
export function SalesThread({
  page,
  tail,
}: {
  page: string;
  tail?: ReadonlyArray<ThreadStepData>;
}) {
  const { me } = useRouteContext({ from: "/_app" });
  const pages = (SALES?.pages ?? []).filter(
    (one) => !one.needs || one.needs.some((need) => me.membership?.permissions.includes(need)),
  );
  const here = SALES?.pages.find((one) => one.id === page);
  const siblings = pages.map((one) => ({
    id: one.id,
    label: one.label,
    href: one.to,
    icon: <Glyph name={one.icon} />,
    current: one.id === page,
  }));
  const steps: Array<ThreadStepData> = [
    { label: "Sales", icon: <Glyph name="overview" />, href: pages[0]?.to, siblings },
  ];
  if (here) {
    steps.push({
      label: here.label,
      icon: <Glyph name={here.icon} />,
      href: tail?.length ? here.to : undefined,
      current: !tail?.length,
      siblings: tail?.length ? undefined : siblings,
    });
  }
  steps.push(...(tail ?? []));
  return <Thread steps={steps} />;
}

// ---- Words and figures ---------------------------------------------------------------------------

/** How far along a stage is, in the status glyph's liquid: won is solid, lost a cross. */
export function stageKind(stage: Pick<StageRef, "kind" | "probability">): StatusKind {
  if (stage.kind === "won") {
    return "done";
  }
  if (stage.kind === "lost") {
    return "wontdo";
  }
  return stage.probability < 15 ? "todo" : stage.probability < 50 ? "doing" : "review";
}

export function StageGlyph({
  stage,
  label,
}: {
  stage: Pick<StageRef, "name" | "kind" | "probability">;
  label?: string;
}) {
  return <Status status={stageKind(stage)} label={label ?? stage.name} />;
}

/** A deal's value times its stage's probability. */
export const weightedOf = (deal: Pick<Deal, "valueMinor" | "stage">) =>
  Math.round((deal.valueMinor * deal.stage.probability) / 100);

/** Sums of values kept apart by currency: "$42,000", or "$42,000 + €9,000". */
export const totalOf = (deals: ReadonlyArray<Deal>, weighted = false) =>
  sums(
    deals.map((one) => ({
      currency: one.currency,
      minor: weighted ? weightedOf(one) : one.valueMinor,
    })),
    { empty: amount(0, deals[0]?.currency ?? "USD", { whole: true }) },
  );

/** Whole days since the deal was last touched (or added, when never). */
export const daysUntouched = (deal: Pick<Deal, "lastTouchAt" | "createdAt">, now = new Date()) =>
  -daysFromToday(deal.lastTouchAt ?? deal.createdAt, now);

/** Open and untouched for longer than its stage allows: it says so in red. */
export const isStale = (deal: Deal) =>
  deal.outcome === "open" && daysUntouched(deal) > deal.stage.staleDays;

/** The quiet age on a card: since the last touch. */
export const touchAge = (deal: Deal) => age(deal.lastTouchAt ?? deal.createdAt);

/** Its project has started: a won deal with a project stays won. */
export const started = (deal: Deal) => deal.outcome === "won" && deal.project !== null;

export interface DealLine {
  text: string;
  tone?: "bad";
}

/** The next step and its day: "Send the quote · Thu", in red once its day has passed. */
export function nextStepLine(deal: Pick<Deal, "nextStep" | "nextStepOn" | "outcome">): DealLine {
  const due = dueDay(deal.nextStepOn, { closed: deal.outcome !== "open" });
  return {
    text: [deal.nextStep ?? "No next step", due.label].filter(Boolean).join(" · "),
    tone: due.tone === "late" ? "bad" : undefined,
  };
}

/** The second line of a card: its next step, else why it needs a look, or what it is. */
export function dealLine(deal: Deal): DealLine {
  if (deal.nextStep && deal.outcome === "open") {
    return nextStepLine(deal);
  }
  if (isStale(deal)) {
    return {
      text: deal.lastTouchAt
        ? `No touch in ${daysUntouched(deal)} days`
        : `Not touched since added, ${daysUntouched(deal)} days`,
      tone: "bad",
    };
  }
  if (deal.overdue && deal.expectedCloseOn) {
    return { text: `${deal.title} · was to close ${shortDay(deal.expectedCloseOn)}`, tone: "bad" };
  }
  return { text: deal.title };
}

export const valueOf = (deal: Pick<Deal, "valueMinor" | "currency">) =>
  amount(deal.valueMinor, deal.currency, { whole: true });

/** The list a deal was opened from, for J and K on the deal page ("3 of 40 in Pipeline"). */
export const dealTrail = memoryValue<Trail | null>(null);

/** Where a deal opens. With `trail`, J and K on its page walk that list. */
export function openDeal(router: AnyRouter, deal: { id: string }, trail?: Trail) {
  if (trail) {
    dealTrail.set(trail);
  }
  void router.navigate({ to: "/deals/$dealId", params: { dealId: deal.id } });
}

export const dealQuery = (id: string) => orpc.deal.get.queryOptions({ input: { id } });

// ---- Caches --------------------------------------------------------------------------------------

type Fields = Partial<
  Pick<
    Deal,
    | "title"
    | "stage"
    | "outcome"
    | "owner"
    | "expectedCloseOn"
    | "valueMinor"
    | "currency"
    | "description"
    | "nextStep"
    | "nextStepOn"
    | "source"
    | "closedReason"
    | "closedAt"
  >
>;

/** Changes deals in every cached list and page at once. Returns how to put them back. */
export function patchDealCaches(queryClient: QueryClient, patches: ReadonlyMap<string, Fields>) {
  const keys = [orpc.deal.key()];
  const saved = keys.flatMap((queryKey) => queryClient.getQueriesData({ queryKey }));
  const one = <T extends { id: string }>(item: T): T => {
    const patch = patches.get(item.id);
    return patch ? { ...item, ...patch } : item;
  };
  queryClient.setQueriesData<Array<Deal>>({ queryKey: orpc.deal.list.key() }, (data) =>
    data?.map(one),
  );
  queryClient.setQueriesData<DealPage>({ queryKey: orpc.deal.get.key() }, (data) =>
    data ? one(data) : data,
  );
  return () => {
    for (const [key, data] of saved) {
      queryClient.setQueryData(key, data);
    }
  };
}

/** Reads deals and what hangs off them again in the background. */
export function refreshDeals(queryClient: QueryClient) {
  for (const queryKey of [
    orpc.deal.key(),
    orpc.pipeline.key(),
    orpc.sales.key(),
    orpc.inbox.key(),
    orpc.outreach.key(),
  ]) {
    void queryClient.invalidateQueries({ queryKey }, { cancelRefetch: false });
  }
}

// ---- Actions -------------------------------------------------------------------------------------

export interface DealActions {
  /** May change and move it. */
  mayChange: (deal: Deal) => boolean;
  mayWin: (deal: Deal) => boolean;
  mayLose: (deal: Deal) => boolean;
  /** Its project has started: it stays won. */
  started: (deal: Deal) => boolean;
  stages: ReadonlyArray<Stage>;
  /** Moves to an open stage; a won or lost stage asks first. */
  move: (deals: ReadonlyArray<Deal>, stage: StageRef) => void;
  /** Shift+. : one stage on (the last open stage asks to win). */
  step: (deals: ReadonlyArray<Deal>, by: 1 | -1) => void;
  pickStage: (deals: ReadonlyArray<Deal>, anchor?: Anchor) => void;
  pickOwner: (deals: ReadonlyArray<Deal>, anchor?: Anchor) => void;
  pickClose: (deals: ReadonlyArray<Deal>, anchor?: Anchor) => void;
  pickSource: (deal: Deal, anchor?: Anchor) => void;
  editValue: (deal: Deal) => void;
  rename: (deal: Deal, title: string) => void;
  setDescription: (deal: Deal, description: string) => void;
  /** Sets the next step's words (blank clears it and its day). */
  setNextStep: (deal: Deal, text: string) => void;
  /** Picks the next step's day. */
  pickNextStepOn: (deal: Deal, anchor?: Anchor) => void;
  /** The next step and its day in a dialog: for rows and cards, where there is no field. */
  editNextStep: (deal: Deal) => void;
  win: (deal: Deal) => void;
  lose: (deals: ReadonlyArray<Deal>) => void;
  /** Starts or links the project of a deal won without one. */
  startProject: (deal: Deal) => void;
  newDeal: (preset?: { stageId?: string; companyId?: string }) => void;
  /** The open dialog, to render. */
  dialog: ReactNode;
}

const nameOf = (deals: ReadonlyArray<Deal>) =>
  deals.length === 1 ? (deals[0]?.company.name ?? "") : count(deals.length, "deal");

/** Where a picker opens for these deals: beside the first one's row or card, or mid-screen. */
function anchorFor(deals: ReadonlyArray<Deal>, anchor?: Anchor): Anchor {
  if (anchor) {
    return anchor;
  }
  const found =
    deals[0] &&
    [...document.querySelectorAll(`[data-deal-id="${deals[0].id}"]`)].find(
      (element) => element.getClientRects().length > 0,
    );
  return found ?? { x: window.innerWidth / 2, y: window.innerHeight / 3 };
}

export function useDealActions(): DealActions {
  const queryClient = useQueryClient();
  const { me } = useRouteContext({ from: "/_app" });
  const pipeline = useQuery({ ...orpc.pipeline.get.queryOptions(), staleTime: 60_000 });
  const members = useQuery({
    ...orpc.member.list.queryOptions(),
    staleTime: 60_000,
    enabled: can(me, "deal.reassign"),
  });
  const sources = useQuery({ ...orpc.source.list.queryOptions(), staleTime: 60_000 });
  const [dialog, setDialog] = useState<ReactNode>(null);
  const close = () => setDialog(null);
  const stages = pipeline.data?.stages ?? [];
  const openStages = stages.filter((one) => one.kind === "open");
  const self = me.membership?.id;

  const mayChange = (deal: Deal) =>
    can(me, "deal.manage.all") || (can(me, "deal.manage.own") && deal.owner.id === self);
  const mayWin = (deal: Deal) => mayChange(deal) && can(me, "deal.win");
  const mayLose = (deal: Deal) => mayChange(deal) && can(me, "deal.lose") && !started(deal);

  /** Changes `deals` at once, saves them, and offers Undo with `undo` (or none without). */
  const change = (
    deals: ReadonlyArray<Deal>,
    fields: (deal: Deal) => Fields,
    save: (deal: Deal) => Promise<Deal>,
    words: { done: string; failed: string },
    undo?: (deal: Deal) => Promise<Deal>,
  ) => {
    if (deals.length === 0) {
      return;
    }
    const rollback = patchDealCaches(
      queryClient,
      new Map(deals.map((deal) => [deal.id, fields(deal)])),
    );
    void Promise.all(deals.map((deal) => save(deal))).then(
      () => {
        refreshDeals(queryClient);
        toast({
          message: words.done,
          undo: undo
            ? async () => {
                patchDealCaches(queryClient, new Map(deals.map((deal) => [deal.id, deal])));
                await Promise.all(deals.map((deal) => undo(deal)));
                refreshDeals(queryClient);
              }
            : undefined,
        });
      },
      () => {
        rollback();
        refreshDeals(queryClient);
        toast({ message: words.failed, tone: "bad" });
      },
    );
  };

  const workable = (deals: ReadonlyArray<Deal>, test = mayChange) => {
    const mine = deals.filter(test);
    if (mine.length < deals.length) {
      toast({
        message:
          mine.length === 0
            ? "You can see this deal but not change it."
            : `Only ${count(mine.length, "deal")} of these are yours to change.`,
        tone: "bad",
      });
    }
    return mine;
  };

  const move: DealActions["move"] = (deals, stage) => {
    if (stage.kind === "won") {
      const one = deals[0];
      if (deals.length === 1 && one && mayWin(one)) {
        win(one);
      } else if (deals.length > 1) {
        toast({ message: "Win deals one at a time: each may start its project.", tone: "bad" });
      }
      return;
    }
    if (stage.kind === "lost") {
      lose(deals);
      return;
    }
    const mine = workable(deals).filter((one) => one.stage.id !== stage.id && !started(one));
    if (mine.length === 0) {
      if (deals.some(started)) {
        toast({ message: "A won deal whose project has started stays won.", tone: "bad" });
      }
      return;
    }
    change(
      mine,
      () => ({ stage, outcome: "open", closedAt: null, closedReason: null }),
      (deal) => client.deal.move({ id: deal.id, stageId: stage.id }),
      {
        done: `${nameOf(mine)} moved to ${stage.name}`,
        failed: `Couldn't move ${nameOf(mine)}. It's back where it was.`,
      },
      (deal) =>
        deal.outcome === "open"
          ? client.deal.move({ id: deal.id, stageId: deal.stage.id })
          : deal.outcome === "won"
            ? client.deal.win({ id: deal.id, reason: deal.closedReason ?? undefined })
            : client.deal.lose({
                id: deal.id,
                reason: deal.closedReason ?? "Lost",
                lostReasonId: deal.lostReason?.id,
              }),
    );
  };

  const step: DealActions["step"] = (deals, by) => {
    const one = deals[0];
    if (!one || openStages.length === 0) {
      return;
    }
    const at = openStages.findIndex((stage) => stage.id === one.stage.id);
    if (one.outcome !== "open") {
      if (by === -1 && one.outcome === "lost") {
        move(deals, openStages.at(-1) ?? one.stage);
      }
      return;
    }
    const next = at + by;
    if (next >= openStages.length) {
      const won = stages.find((stage) => stage.kind === "won");
      if (won) {
        move(deals, won);
      }
      return;
    }
    const target = openStages[Math.max(0, next)];
    if (target && deals.every((deal) => deal.stage.id === one.stage.id)) {
      move(deals, target);
    } else if (target) {
      // A mixed selection moves each one step along.
      for (const deal of deals) {
        const from = openStages.findIndex((stage) => stage.id === deal.stage.id);
        const to = openStages[Math.min(openStages.length - 1, Math.max(0, from + by))];
        if (to && deal.outcome === "open") {
          move([deal], to);
        }
      }
    }
  };

  const pickStage: DealActions["pickStage"] = (deals, anchor) => {
    const first = deals[0];
    if (!first) {
      return;
    }
    openPicker({
      anchor: anchorFor(deals, anchor),
      title: "Move to stage",
      options: stages.map((stage): PickerOption<string> => ({
        value: stage.id,
        label: stage.kind === "won" ? "Won…" : stage.kind === "lost" ? "Lost…" : stage.name,
        hint: stage.kind === "open" ? `${stage.probability}%` : undefined,
        icon: <StageGlyph stage={stage} label="" />,
      })),
      value: deals.every((one) => one.stage.id === first.stage.id) ? first.stage.id : null,
      onSelect: (id) => {
        const stage = stages.find((one) => one.id === id);
        if (stage) {
          move(deals, stage);
        }
      },
    });
  };

  const pickOwner: DealActions["pickOwner"] = (deals, anchor) => {
    const mine = workable(deals);
    if (mine.length === 0) {
      return;
    }
    if (!can(me, "deal.reassign")) {
      toast({ message: "Only people who may reassign deals can change the owner.", tone: "bad" });
      return;
    }
    const first = mine[0];
    openPicker({
      anchor: anchorFor(mine, anchor),
      title: "Owner",
      numbered: false,
      options: (members.data ?? []).map((person) => ({
        value: person.id,
        label: person.name,
        icon: <Avatar name={person.name} size="sm" title={false} />,
      })),
      value: mine.every((one) => one.owner.id === first?.owner.id)
        ? (first?.owner.id ?? null)
        : null,
      onSelect: (id) => {
        const person = (members.data ?? []).find((one) => one.id === id);
        if (!person) {
          return;
        }
        const moving = mine.filter((one) => one.owner.id !== id);
        change(
          moving,
          () => ({ owner: { id: person.id, name: person.name } }),
          (deal) => client.deal.update({ id: deal.id, ownerId: id }),
          {
            done: `${nameOf(moving)} now ${person.name}'s`,
            failed: `Couldn't give ${nameOf(moving)} to ${person.name}.`,
          },
          (deal) => client.deal.update({ id: deal.id, ownerId: deal.owner.id }),
        );
      },
    });
  };

  const pickClose: DealActions["pickClose"] = (deals, anchor) => {
    const mine = workable(deals);
    const first = mine[0];
    if (!first) {
      return;
    }
    openPicker({
      anchor: anchorFor(mine, anchor),
      title: "Expected to close",
      numbered: false,
      options: dueOptions().map((option) =>
        option.value === "none" ? { ...option, label: "No close date" } : option,
      ),
      value: mine.every((one) => one.expectedCloseOn === first.expectedCloseOn)
        ? (first.expectedCloseOn ?? "none")
        : null,
      onSelect: (value) => {
        const day = value === "none" ? null : value;
        change(
          mine,
          () => ({ expectedCloseOn: day }),
          (deal) => client.deal.update({ id: deal.id, expectedCloseOn: day }),
          {
            done: day
              ? `${nameOf(mine)} expected to close ${dueWords(day)}`
              : `${nameOf(mine)} has no close date`,
            failed: `Couldn't change when ${nameOf(mine)} closes.`,
          },
          (deal) => client.deal.update({ id: deal.id, expectedCloseOn: deal.expectedCloseOn }),
        );
      },
    });
  };

  const pickSource: DealActions["pickSource"] = (deal, anchor) => {
    if (workable([deal]).length === 0) {
      return;
    }
    const list = sources.data?.sources ?? [];
    openPicker({
      anchor: anchorFor([deal], anchor),
      title: "Source",
      numbered: false,
      options: [
        ...list.map((one) => ({ value: one.id, label: one.name })),
        { value: "none", label: "Not said", icon: <Glyph name="x" size={14} /> },
      ],
      value: deal.source?.id ?? "none",
      onSelect: (id) => {
        const source = list.find((one) => one.id === id) ?? null;
        change(
          [deal],
          () => ({
            source: source ? { id: source.id, name: source.name, kind: source.kind } : null,
          }),
          () => client.deal.update({ id: deal.id, sourceId: source?.id ?? null }),
          {
            done: source ? `${deal.company.name} came from ${source.name}` : "Source cleared",
            failed: "Couldn't change the source.",
          },
          () => client.deal.update({ id: deal.id, sourceId: deal.source?.id ?? null }),
        );
      },
    });
  };

  const editValue: DealActions["editValue"] = (deal) => {
    if (workable([deal]).length === 0) {
      return;
    }
    setDialog(
      <ValueDialog
        deal={deal}
        onClose={close}
        onSave={(valueMinor, currency) => {
          close();
          change(
            [deal],
            () => ({ valueMinor, currency }),
            () => client.deal.update({ id: deal.id, valueMinor, currency }),
            {
              done: `${deal.company.name} now ${amount(valueMinor, currency, { whole: true })}`,
              failed: "Couldn't change the value.",
            },
            () =>
              client.deal.update({
                id: deal.id,
                valueMinor: deal.valueMinor,
                currency: deal.currency,
              }),
          );
        }}
      />,
    );
  };

  const rename: DealActions["rename"] = (deal, title) => {
    const next = title.trim();
    if (!next || next === deal.title || !mayChange(deal)) {
      return;
    }
    change(
      [deal],
      () => ({ title: next }),
      () => client.deal.update({ id: deal.id, title: next }),
      { done: `Renamed to ${next}`, failed: `Couldn't rename ${deal.title}.` },
      () => client.deal.update({ id: deal.id, title: deal.title }),
    );
  };

  const setDescription: DealActions["setDescription"] = (deal, description) => {
    if (description === deal.description || !mayChange(deal)) {
      return;
    }
    const rollback = patchDealCaches(queryClient, new Map([[deal.id, { description }]]));
    client.deal.update({ id: deal.id, description }).then(
      () => refreshDeals(queryClient),
      () => {
        rollback();
        toast({ message: "Couldn't save the notes. Your text is still here.", tone: "bad" });
      },
    );
  };

  const setNextStep: DealActions["setNextStep"] = (deal, text) => {
    const next = text.trim() || null;
    if (next === deal.nextStep || workable([deal]).length === 0) {
      return;
    }
    change(
      [deal],
      () => (next ? { nextStep: next } : { nextStep: null, nextStepOn: null }),
      () => client.deal.update({ id: deal.id, nextStep: next }),
      {
        done: next ? `Next step: ${next}` : "Next step cleared",
        failed: "Couldn't save the next step.",
      },
      () =>
        client.deal.update({ id: deal.id, nextStep: deal.nextStep, nextStepOn: deal.nextStepOn }),
    );
  };

  const pickNextStepOn: DealActions["pickNextStepOn"] = (deal, anchor) => {
    if (workable([deal]).length === 0) {
      return;
    }
    openPicker({
      anchor: anchorFor([deal], anchor),
      title: "Next step by",
      numbered: false,
      options: dueOptions().map((option) =>
        option.value === "none" ? { ...option, label: "No day" } : option,
      ),
      value: deal.nextStepOn ?? "none",
      onSelect: (value) => {
        const day = value === "none" ? null : value;
        if (day === deal.nextStepOn) {
          return;
        }
        change(
          [deal],
          () => ({ nextStepOn: day }),
          () => client.deal.update({ id: deal.id, nextStepOn: day }),
          {
            done: day ? `Next step by ${dueWords(day)}` : "Next step has no day",
            failed: "Couldn't change the next step's day.",
          },
          () => client.deal.update({ id: deal.id, nextStepOn: deal.nextStepOn }),
        );
      },
    });
  };

  const editNextStep: DealActions["editNextStep"] = (deal) => {
    if (workable([deal]).length === 0) {
      return;
    }
    setDialog(
      <NextStepDialog
        deal={deal}
        onClose={close}
        onSave={(text, day) => {
          close();
          const next = text.trim() || null;
          const on = next ? day : null;
          if (next === deal.nextStep && on === deal.nextStepOn) {
            return;
          }
          change(
            [deal],
            () => ({ nextStep: next, nextStepOn: on }),
            () => client.deal.update({ id: deal.id, nextStep: next, nextStepOn: on }),
            {
              done: next ? `Next step: ${next}` : "Next step cleared",
              failed: "Couldn't save the next step.",
            },
            () =>
              client.deal.update({
                id: deal.id,
                nextStep: deal.nextStep,
                nextStepOn: deal.nextStepOn,
              }),
          );
        }}
      />,
    );
  };

  const win: DealActions["win"] = (deal) => {
    if (!mayWin(deal)) {
      toast({ message: "You may not win this deal.", tone: "bad" });
      return;
    }
    setDialog(
      <WinDialog
        deal={deal}
        canStartProject={can(me, "project.create")}
        onClose={close}
        onWon={(won) => {
          close();
          patchDealCaches(queryClient, new Map([[deal.id, won]]));
          refreshDeals(queryClient);
          void queryClient.invalidateQueries({ queryKey: orpc.project.key() });
          toast({
            message: won.project
              ? `${deal.company.name} won · ${won.project.name} started`
              : `${deal.company.name} won`,
            // A started project is real work: it stays won. Without one, Undo puts it back.
            undo:
              won.project || deal.outcome !== "open"
                ? undefined
                : async () => {
                    patchDealCaches(queryClient, new Map([[deal.id, deal]]));
                    await client.deal.move({ id: deal.id, stageId: deal.stage.id });
                    refreshDeals(queryClient);
                  },
          });
        }}
      />,
    );
  };

  const startProject: DealActions["startProject"] = (deal) => {
    if (deal.outcome !== "won" || deal.project) {
      return;
    }
    win(deal);
  };

  const lose: DealActions["lose"] = (deals) => {
    const mine = workable(deals, mayLose);
    if (mine.length === 0) {
      return;
    }
    setDialog(
      <LoseDialog
        deals={mine}
        reasons={pipeline.data?.lostReasons ?? []}
        onClose={close}
        onLose={(reason, lostReasonId) => {
          close();
          const lostStage = stages.find((one) => one.kind === "lost");
          change(
            mine,
            () => {
              const fields: Fields = {
                outcome: "lost",
                closedReason: reason ?? null,
                closedAt: new Date(),
              };
              if (lostStage) {
                fields.stage = lostStage;
              }
              return fields;
            },
            (deal) => client.deal.lose({ id: deal.id, reason, lostReasonId }),
            {
              done: `${nameOf(mine)} lost`,
              failed: `Couldn't mark ${nameOf(mine)} lost.`,
            },
            (deal) =>
              deal.outcome === "open"
                ? client.deal.move({ id: deal.id, stageId: deal.stage.id })
                : client.deal.win({ id: deal.id, reason: deal.closedReason ?? undefined }),
          );
        }}
      />,
    );
  };

  const newDeal: DealActions["newDeal"] = (preset) => {
    if (!can(me, "deal.manage.own")) {
      toast({ message: "Only people who sell can add deals.", tone: "bad" });
      return;
    }
    setDialog(
      <NewDealDialog
        preset={preset}
        stages={openStages}
        canAddCompany={can(me, "company.manage.all")}
        canReassign={can(me, "deal.reassign")}
        members={members.data ?? []}
        selfId={self}
        onClose={close}
        onAdded={(deal) => {
          close();
          queryClient.setQueriesData<Array<Deal>>({ queryKey: orpc.deal.list.key() }, (data) =>
            data ? [...data, deal] : data,
          );
          refreshDeals(queryClient);
          toast(`Added ${deal.company.name} · ${deal.title}`);
        }}
      />,
    );
  };

  return {
    mayChange,
    mayWin,
    mayLose,
    started,
    stages,
    move,
    step,
    pickStage,
    pickOwner,
    pickClose,
    pickSource,
    editValue,
    rename,
    setDescription,
    setNextStep,
    pickNextStepOn,
    editNextStep,
    win,
    lose,
    startProject,
    newDeal,
    dialog,
  };
}

// ---- Menus and keys ------------------------------------------------------------------------------

/** The right-click menu for deals, with extra entries (Open, Peek) on top. */
export function dealMenu(
  actions: DealActions,
  deals: ReadonlyArray<Deal>,
  {
    extra = [],
    onRename,
  }: { extra?: ReadonlyArray<MenuEntry>; onRename?: (deal: Deal) => void } = {},
): Array<MenuEntry> {
  const single = deals.length === 1 ? deals[0] : undefined;
  const change = deals.some(actions.mayChange);
  const open = deals.every((one) => one.outcome === "open");
  return [
    { kind: "label", id: "label", label: nameOf(deals) },
    ...extra,
    ...(extra.length > 0 ? [{ kind: "separator" as const, id: "sep-0" }] : []),
    {
      id: "stage",
      label: "Move to stage…",
      icon: <Glyph name="pipeline" size={14} />,
      keys: "s",
      disabled: !change,
      onSelect: () => actions.pickStage(deals),
    },
    {
      id: "next",
      label: "Next stage",
      icon: <Glyph name="chevronRight" size={14} />,
      keys: ">",
      disabled: !change || !open,
      onSelect: () => actions.step(deals, 1),
    },
    {
      id: "previous",
      label: "Previous stage",
      icon: <Glyph name="undo" size={14} />,
      keys: "<",
      disabled: !change || !open,
      onSelect: () => actions.step(deals, -1),
    },
    { kind: "separator", id: "sep-1" },
    {
      id: "owner",
      label: "Owner…",
      icon: <Glyph name="people" size={14} />,
      keys: "a",
      disabled: !change,
      onSelect: () => actions.pickOwner(deals),
    },
    {
      id: "close",
      label: "Expected to close…",
      icon: <Glyph name="clock" size={14} />,
      keys: "d",
      disabled: !change,
      onSelect: () => actions.pickClose(deals),
    },
    {
      id: "next-step",
      label: "Next step…",
      icon: <Glyph name="clock" size={14} />,
      disabled: !single || !actions.mayChange(single),
      onSelect: () => single && actions.editNextStep(single),
    },
    {
      id: "value",
      label: "Change value…",
      icon: <Glyph name="money" size={14} />,
      disabled: !single || !actions.mayChange(single),
      onSelect: () => single && actions.editValue(single),
    },
    {
      id: "rename",
      label: "Rename",
      icon: <Glyph name="compose" size={14} />,
      keys: "r",
      disabled: !single || !actions.mayChange(single) || !onRename,
      onSelect: () => single && onRename?.(single),
    },
    { kind: "separator", id: "sep-2" },
    ...(single?.outcome === "won" && !single.project
      ? [
          {
            id: "project",
            label: "Start its project…",
            icon: <Glyph name="project" size={14} />,
            disabled: !actions.mayWin(single),
            onSelect: () => actions.startProject(single),
          },
        ]
      : []),
    {
      id: "win",
      label: "Win…",
      icon: <Status status="done" label="" />,
      keys: "w",
      disabled: !single || !actions.mayWin(single) || single.outcome === "won",
      onSelect: () => single && actions.win(single),
    },
    {
      id: "lose",
      label: "Lose…",
      icon: <Status status="wontdo" label="" />,
      keys: "l",
      danger: true,
      disabled: !deals.some(actions.mayLose) || deals.every((one) => one.outcome === "lost"),
      onSelect: () => actions.lose(deals),
    },
  ];
}

/** S, >, <, A, D, W, L and R for whatever `targets()` gives: the focused deal or selection. */
export function useDealKeys({
  actions,
  targets,
  onRename,
  scope = "list",
  prefix = "deal",
  enabled = true,
}: {
  actions: DealActions;
  targets: () => ReadonlyArray<Deal>;
  onRename?: (deal: Deal) => void;
  scope?: KeyScope;
  prefix?: string;
  enabled?: boolean;
}) {
  const now = targets();
  const on = enabled && now.some(actions.mayChange);
  const single = now.length === 1 ? now[0] : undefined;
  useKeys([
    {
      id: `${prefix}.stage`,
      keys: "s",
      title: "Move to stage…",
      group: "Deal",
      scope,
      subject: true,
      icon: <Glyph name="pipeline" size={14} />,
      enabled: on,
      run: () => actions.pickStage(targets()),
    },
    {
      id: `${prefix}.next-stage`,
      keys: ">",
      title: "Next stage",
      group: "Deal",
      scope,
      subject: true,
      icon: <Glyph name="chevronRight" size={14} />,
      enabled: on,
      run: () => actions.step(targets(), 1),
    },
    {
      id: `${prefix}.previous-stage`,
      keys: "<",
      title: "Previous stage",
      group: "Deal",
      scope,
      subject: true,
      icon: <Glyph name="undo" size={14} />,
      enabled: on,
      run: () => actions.step(targets(), -1),
    },
    {
      id: `${prefix}.owner`,
      keys: "a",
      title: "Change owner…",
      group: "Deal",
      scope,
      subject: true,
      icon: <Glyph name="people" size={14} />,
      enabled: on,
      run: () => actions.pickOwner(targets()),
    },
    {
      id: `${prefix}.close`,
      keys: "d",
      title: "Expected to close…",
      group: "Deal",
      scope,
      subject: true,
      icon: <Glyph name="clock" size={14} />,
      enabled: on,
      run: () => actions.pickClose(targets()),
    },
    {
      id: `${prefix}.value`,
      title: "Change value…",
      group: "Deal",
      scope,
      subject: true,
      icon: <Glyph name="money" size={14} />,
      enabled: Boolean(single && actions.mayChange(single)),
      run: () => single && actions.editValue(single),
    },
    {
      id: `${prefix}.next-step`,
      title: "Next step…",
      group: "Deal",
      scope,
      subject: true,
      icon: <Glyph name="clock" size={14} />,
      enabled: Boolean(single && actions.mayChange(single)),
      run: () => single && actions.editNextStep(single),
    },
    {
      id: `${prefix}.win`,
      keys: "w",
      title: "Win deal…",
      group: "Deal",
      scope,
      subject: true,
      icon: <Status status="done" label="" />,
      enabled: Boolean(single && actions.mayWin(single) && single.outcome !== "won"),
      run: () => single && actions.win(single),
    },
    {
      id: `${prefix}.project`,
      title: "Start the won deal's project…",
      group: "Deal",
      scope,
      subject: true,
      icon: <Glyph name="project" size={14} />,
      enabled: Boolean(
        single && single.outcome === "won" && !single.project && actions.mayWin(single),
      ),
      run: () => single && actions.startProject(single),
    },
    {
      id: `${prefix}.lose`,
      keys: "l",
      title: "Lose deal…",
      group: "Deal",
      scope,
      subject: true,
      icon: <Status status="wontdo" label="" />,
      enabled: now.some(actions.mayLose) && !now.every((one) => one.outcome === "lost"),
      run: () => actions.lose(targets()),
    },
    {
      id: `${prefix}.rename`,
      keys: "r",
      title: "Rename deal",
      group: "Deal",
      scope,
      subject: true,
      icon: <Glyph name="compose" size={14} />,
      enabled: Boolean(single && actions.mayChange(single) && onRename),
      run: () => single && onRename?.(single),
    },
  ]);
}

// ---- The peek ------------------------------------------------------------------------------------

/** Space on a deal: its properties and latest touches in a solid glass sheet over the list. */
export function DealPeek({
  deal,
  actions,
  onClose,
  onExpand,
}: {
  deal: Deal;
  actions: DealActions;
  onClose: () => void;
  onExpand: () => void;
}) {
  const { me } = useRouteContext({ from: "/_app" });
  const touches = useQuery({
    ...orpc.outreach.list.queryOptions({ input: { dealId: deal.id, limit: 6 } }),
    enabled: can(me, "outreach.view.own"),
  });
  const change = actions.mayChange(deal);
  const due = dueDay(deal.expectedCloseOn, { closed: deal.outcome !== "open" });
  const line = dealLine(deal);
  return (
    <Peek
      itemKey={dealKey(deal.number)}
      title="Deal"
      onClose={onClose}
      onExpand={onExpand}
      actions={
        change && (
          <>
            {deal.outcome === "open" && (
              <Button keys=">" onClick={() => actions.step([deal], 1)}>
                Next stage
              </Button>
            )}
            {deal.outcome !== "won" && actions.mayWin(deal) && (
              <Button keys="w" onClick={() => actions.win(deal)}>
                Win
              </Button>
            )}
            {deal.outcome !== "lost" && actions.mayLose(deal) && (
              <Button keys="l" onClick={() => actions.lose([deal])}>
                Lose
              </Button>
            )}
          </>
        )
      }
    >
      <p className="m-0 text-sm text-muted">{deal.company.name}</p>
      <h3 className="mt-1 mb-1 text-lg leading-[1.3] font-semibold tracking-[-0.015em]">
        {deal.title}
      </h3>
      <p className="mt-0 mb-4 font-mono text-[22px] font-medium tracking-[-0.02em]">
        {valueOf(deal)}
        {deal.outcome === "open" && (
          <span className="ml-2 font-sans text-sm font-normal text-muted">
            {amount(weightedOf(deal), deal.currency, { whole: true })} weighted
          </span>
        )}
      </p>
      {line.tone === "bad" && !deal.nextStep && (
        <p className="mt-0 mb-3 text-sm text-bad">{line.text}</p>
      )}
      {(change || deal.nextStep) && deal.outcome === "open" && (
        <NextStepField deal={deal} actions={actions} className="mb-3" />
      )}
      <div className="mb-4">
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
          label="Owner"
          keys={change ? "a" : undefined}
          onPick={change ? (anchor) => actions.pickOwner([deal], anchor) : undefined}
        >
          <span className="inline-flex min-w-0 items-center gap-2">
            <Avatar name={deal.owner.name} size="sm" title={false} />
            <span className="truncate">{deal.owner.name}</span>
          </span>
        </PropRow>
        <PropRow
          label="Closes"
          keys={change ? "d" : undefined}
          empty="No close date"
          onPick={change ? (anchor) => actions.pickClose([deal], anchor) : undefined}
        >
          {deal.expectedCloseOn && (
            <span className={due.tone === "late" ? "text-bad" : ""}>
              {dueWords(deal.expectedCloseOn)}
              {due.tone === "late" && ` · ${due.label}`}
            </span>
          )}
        </PropRow>
        <PropRow label="Source" empty="Not said">
          {deal.source?.name}
        </PropRow>
        {deal.closedReason && (
          <PropRow label={deal.outcome === "won" ? "Why won" : "Why lost"}>
            {deal.closedReason}
          </PropRow>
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

// ---- The next step --------------------------------------------------------------------------------

/**
 * The next step where a deal is read: its words in a field that saves on Enter or leaving it
 * (blank clears it), and its day beside it as a picker.
 */
export function NextStepField({
  deal,
  actions,
  className = "",
}: {
  deal: Deal;
  actions: DealActions;
  className?: string;
}) {
  const change = actions.mayChange(deal);
  // Only while it is being written: otherwise the field shows the deal's own.
  const [draft, setDraft] = useState<string | null>(null);
  const due = dueDay(deal.nextStepOn, { closed: deal.outcome !== "open" });
  const save = () => {
    if (draft !== null) {
      actions.setNextStep(deal, draft);
    }
    setDraft(null);
  };
  return (
    <div className={`flex min-w-0 items-center gap-2 text-sm ${className}`}>
      <Glyph name="clock" size={14} />
      <input
        value={draft ?? deal.nextStep ?? ""}
        readOnly={!change}
        maxLength={200}
        aria-label="Next step"
        placeholder="Next step: what moves it along?"
        onFocus={() => setDraft(deal.nextStep ?? "")}
        onChange={(event) => setDraft(event.target.value)}
        onBlur={save}
        onKeyDown={(event) => {
          if (event.key === "Enter") {
            event.preventDefault();
            event.currentTarget.blur();
          } else if (event.key === "Escape") {
            event.preventDefault();
            event.stopPropagation();
            setDraft(null);
            const input = event.currentTarget;
            requestAnimationFrame(() => input.blur());
          }
        }}
        className="h-8 min-w-0 flex-1 rounded-[10px] border-0 bg-transparent px-1.5 font-[inherit] text-sm text-ink outline-none placeholder:text-faint hover:bg-hover focus-visible:bg-hover"
      />
      <button
        type="button"
        disabled={!change}
        aria-label={
          deal.nextStepOn
            ? `Next step by ${dueWords(deal.nextStepOn)}: change`
            : "Next step's day: choose"
        }
        onClick={(event) => actions.pickNextStepOn(deal, event.currentTarget)}
        className={`inline-flex h-8 flex-none cursor-pointer items-center rounded-full border-0 bg-glass-hover px-3 font-[inherit] text-sm whitespace-nowrap shadow-[inset_0_0_0_1px_var(--color-line)] hover:bg-hover disabled:cursor-default ${due.tone === "late" ? "text-bad" : deal.nextStepOn ? "text-ink" : "text-faint"}`}
      >
        {deal.nextStepOn
          ? due.tone === "late"
            ? `${dueWords(deal.nextStepOn)} · ${due.label}`
            : dueWords(deal.nextStepOn)
          : "No day"}
      </button>
    </div>
  );
}

function NextStepDialog({
  deal,
  onClose,
  onSave,
}: {
  deal: Deal;
  onClose: () => void;
  onSave: (text: string, day: string | null) => void;
}) {
  const [text, setText] = useState(deal.nextStep ?? "");
  const [day, setDay] = useState(deal.nextStepOn ?? "");
  return (
    <FormDialog
      title="Next step"
      sub={`${deal.company.name} · ${deal.title}`}
      submit="Save next step"
      onClose={onClose}
      onSubmit={() => {
        onSave(text, day || null);
        return null;
      }}
    >
      <TextField
        label="What moves it along"
        value={text}
        onChange={setText}
        maxLength={200}
        placeholder="Send the revised quote"
      />
      <TextField label="By (optional)" type="date" value={day} onChange={setDay} />
    </FormDialog>
  );
}

// ---- Dialogs -------------------------------------------------------------------------------------

function ValueDialog({
  deal,
  onClose,
  onSave,
}: {
  deal: Deal;
  onClose: () => void;
  onSave: (valueMinor: number, currency: string) => void;
}) {
  const [value, setValue] = useState(toMajorText(deal.valueMinor, deal.currency));
  const [currency, setCurrency] = useState(deal.currency);
  return (
    <FormDialog
      title="Change value"
      sub={`${deal.company.name} · ${deal.title}`}
      submit="Save value"
      onClose={onClose}
      onSubmit={() => {
        const minor = toMinor(value, currency);
        if (minor === null) {
          return "Write the value as a number, such as 12000 or 12,000.50.";
        }
        onSave(minor, currency);
        return null;
      }}
    >
      <div className="grid grid-cols-[minmax(0,1fr)_120px] gap-3">
        <TextField label="Value" inputMode="decimal" value={value} onChange={setValue} />
        <ChoiceField
          label="Currency"
          value={currency}
          options={[...new Set([deal.currency, ...CURRENCIES])].map((one) => ({
            value: one,
            label: one,
          }))}
          onChange={setCurrency}
        />
      </div>
    </FormDialog>
  );
}

type ProjectMode = "create" | "link" | "none";

/**
 * Winning: why, in a few words, and what happens about the work: start its project now, link one
 * of the company's projects, or leave that for later. The deal is won with its project or not at
 * all.
 */
function WinDialog({
  deal,
  canStartProject,
  onClose,
  onWon,
}: {
  deal: Deal;
  canStartProject: boolean;
  onClose: () => void;
  onWon: (deal: Deal) => void;
}) {
  const page = useQuery(dealQuery(deal.id));
  const projects = page.data?.companyProjects ?? [];
  const already = deal.outcome === "won";
  const [reason, setReason] = useState(deal.outcome === "won" ? (deal.closedReason ?? "") : "");
  const [mode, setMode] = useState<ProjectMode>(canStartProject ? "create" : "none");
  const [name, setName] = useState(deal.title);
  const [projectId, setProjectId] = useState<string | null>(null);
  const modes: Array<PickerOption<ProjectMode>> = [
    ...(canStartProject
      ? [
          {
            value: "create" as const,
            label: "Start a project",
            icon: <Glyph name="plus" size={14} />,
          },
          ...(projects.length > 0
            ? [
                {
                  value: "link" as const,
                  label: "Link one of its projects",
                  icon: <Glyph name="link" size={14} />,
                },
              ]
            : []),
        ]
      : []),
    ...(already
      ? []
      : [{ value: "none" as const, label: "Not yet", icon: <Glyph name="clock" size={14} /> }]),
  ];
  return (
    <FormDialog
      title={already ? "Start its project" : `Win ${deal.company.name}`}
      sub={`${deal.title} · ${valueOf(deal)}`}
      submit={already ? "Start project" : mode === "none" ? "Win deal" : "Win and start"}
      onClose={onClose}
      onSubmit={async () => {
        if (mode === "link" && !projectId) {
          return "Choose the project to link.";
        }
        const won = await client.deal.win({
          id: deal.id,
          reason: reason.trim() || undefined,
          project:
            mode === "create"
              ? { mode: "create", name: name.trim() || undefined }
              : mode === "link" && projectId
                ? { mode: "link", projectId }
                : undefined,
        });
        onWon(won);
        return null;
      }}
    >
      {!already && (
        <TextField
          label="Why we won (optional)"
          value={reason}
          onChange={setReason}
          maxLength={500}
          placeholder="Liked the reel samples"
        />
      )}
      {modes.length > 0 && (
        <ChoiceField label="Its project" value={mode} options={modes} onChange={setMode} />
      )}
      {mode === "create" && (
        <TextField label="Project name" value={name} onChange={setName} maxLength={120} />
      )}
      {mode === "link" && (
        <ChoiceField
          label="Project"
          value={projectId}
          placeholder="Choose a project…"
          options={projects.map((one) => ({
            value: one.id,
            label: one.name,
            hint: one.status === "done" ? "done" : undefined,
            icon: <Glyph name="project" size={14} />,
          }))}
          onChange={setProjectId}
        />
      )}
      {!canStartProject && (
        <p className="m-0 text-sm text-muted">
          Someone who starts projects can start its project later.
        </p>
      )}
    </FormDialog>
  );
}

function LoseDialog({
  deals,
  reasons,
  onClose,
  onLose,
}: {
  deals: ReadonlyArray<Deal>;
  reasons: ReadonlyArray<{ id: string; name: string }>;
  onClose: () => void;
  onLose: (reason: string | undefined, lostReasonId: string | undefined) => void;
}) {
  const [reasonId, setReasonId] = useState<string | null>(null);
  const [words, setWords] = useState("");
  return (
    <FormDialog
      title={`Lose ${nameOf(deals)}`}
      sub="Say why, so the reasons can be counted."
      submit="Mark lost"
      tone="danger"
      onClose={onClose}
      onSubmit={() => {
        if (!reasonId && !words.trim()) {
          return "Choose a reason or say why in a few words.";
        }
        onLose(words.trim() || undefined, reasonId ?? undefined);
        return null;
      }}
    >
      {reasons.length > 0 && (
        <ChoiceField
          label="Reason"
          value={reasonId}
          placeholder="Choose a reason…"
          options={reasons.map((one) => ({ value: one.id, label: one.name }))}
          onChange={setReasonId}
        />
      )}
      <TextField
        label={reasons.length > 0 ? "In words (optional)" : "Why"}
        value={words}
        onChange={setWords}
        maxLength={500}
        placeholder="Went with a cheaper studio"
      />
    </FormDialog>
  );
}

const NEW_COMPANY = "__new";

function NewDealDialog({
  preset,
  stages,
  canAddCompany,
  canReassign,
  members,
  selfId,
  onClose,
  onAdded,
}: {
  preset?: { stageId?: string; companyId?: string };
  stages: ReadonlyArray<Stage>;
  canAddCompany: boolean;
  canReassign: boolean;
  members: ReadonlyArray<{ id: string; name: string }>;
  selfId: string | undefined;
  onClose: () => void;
  onAdded: (deal: Deal) => void;
}) {
  const companies = useQuery(orpc.company.list.queryOptions());
  const sources = useQuery(orpc.source.list.queryOptions()).data?.sources ?? [];
  const [title, setTitle] = useState("");
  const [companyId, setCompanyId] = useState<string | null>(preset?.companyId ?? null);
  const [companyName, setCompanyName] = useState("");
  const [value, setValue] = useState("");
  const [currency, setCurrency] = useState("USD");
  const [stageId, setStageId] = useState<string | null>(preset?.stageId ?? stages[0]?.id ?? null);
  const [ownerId, setOwnerId] = useState<string | null>(selfId ?? null);
  const [closeOn, setCloseOn] = useState("");
  const [sourceId, setSourceId] = useState<string | null>(null);
  return (
    <FormDialog
      title="New deal"
      submit="Add deal"
      onClose={onClose}
      onSubmit={async () => {
        if (!title.trim()) {
          return "Say what the deal is, such as Website redesign.";
        }
        const partner = sources.find((one) => one.id === sourceId)?.company;
        if (!companyId && !partner) {
          return "Choose the company the deal is with.";
        }
        if (companyId === NEW_COMPANY && !companyName.trim()) {
          return "Name the new company.";
        }
        const valueMinor = value.trim() ? toMinor(value, currency) : 0;
        if (valueMinor === null) {
          return "Write the value as a number, such as 12000 or 12,000.50.";
        }
        const made = await client.deal.create({
          title: title.trim(),
          companyName: companyId === NEW_COMPANY ? companyName.trim() : undefined,
          companyId: companyId && companyId !== NEW_COMPANY ? companyId : undefined,
          valueMinor,
          currency,
          stageId: stageId ?? undefined,
          ownerId: canReassign && ownerId ? ownerId : undefined,
          expectedCloseOn: closeOn || null,
          sourceId: sourceId ?? undefined,
        });
        onAdded(made);
        return null;
      }}
    >
      <TextField
        label="What is it"
        value={title}
        onChange={setTitle}
        maxLength={120}
        placeholder="Website redesign"
      />
      <ChoiceField
        label="Company"
        value={companyId}
        placeholder="Choose a company…"
        options={[
          ...(canAddCompany
            ? [{ value: NEW_COMPANY, label: "New company…", icon: <Glyph name="plus" size={14} /> }]
            : []),
          ...(companies.data ?? []).map((one) => ({
            value: one.id,
            label: one.name,
            icon: <Glyph name="client" size={14} />,
          })),
        ]}
        onChange={setCompanyId}
      />
      {companyId === NEW_COMPANY && (
        <TextField
          label="Company name"
          value={companyName}
          onChange={setCompanyName}
          maxLength={120}
          placeholder="Oro Coffee"
        />
      )}
      <div className="grid grid-cols-[minmax(0,1fr)_120px] gap-3">
        <TextField
          label="Value"
          inputMode="decimal"
          value={value}
          onChange={setValue}
          placeholder="12,000"
        />
        <ChoiceField
          label="Currency"
          value={currency}
          options={CURRENCIES.map((one) => ({ value: one, label: one }))}
          onChange={setCurrency}
        />
      </div>
      <div className="grid grid-cols-2 gap-3 max-sm:grid-cols-1">
        <ChoiceField
          label="Stage"
          value={stageId}
          options={stages.map((one) => ({
            value: one.id,
            label: one.name,
            hint: `${one.probability}%`,
            icon: <StageGlyph stage={one} label="" />,
          }))}
          onChange={setStageId}
        />
        <TextField label="Expected to close" type="date" value={closeOn} onChange={setCloseOn} />
      </div>
      <div className="grid grid-cols-2 gap-3 max-sm:grid-cols-1">
        {canReassign && (
          <ChoiceField
            label="Owner"
            value={ownerId}
            options={members.map((one) => ({
              value: one.id,
              label: one.id === selfId ? `${one.name} (you)` : one.name,
            }))}
            onChange={setOwnerId}
          />
        )}
        <ChoiceField
          label="Source"
          value={sourceId}
          placeholder="Where did it come from?"
          options={sources.map((one) => ({ value: one.id, label: one.name }))}
          onChange={(next) => {
            setSourceId(next);
            const partner = sources.find((one) => one.id === next)?.company;
            if (partner && !companyId) {
              setCompanyId(partner.id);
            }
          }}
        />
      </div>
    </FormDialog>
  );
}

/** The deal's company as a link to its client page, where there is one. */
export function companyHref(router: AnyRouter, deal: Pick<Deal, "company">) {
  return hrefFor(router, "client", { id: deal.company.id });
}
