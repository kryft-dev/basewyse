// Sales setup (docs/adr/0017-sales-and-outreach.md): the board's stages and their probabilities,
// the reasons deals are lost, where leads and deals come from, and the checks a lead passes before
// it becomes a deal, with the daily cap on agents' lead briefs. Each is one dense list: R renames,
// C adds, the row's menu moves and removes. Changes save at once, with Undo where it can be undone.
import { useQuery, useQueryClient } from "@tanstack/react-query";
import type { QueryKey } from "@tanstack/react-query";
import { createFileRoute, useNavigate } from "@tanstack/react-router";
import { useState } from "react";
import type { ReactNode } from "react";
import { z } from "zod";

import { messageOf, TableSkeleton } from "#/components/finance/common.tsx";
import { refreshDeals, SalesThread, StageGlyph } from "#/components/sales/deals.tsx";
import { RenameField } from "#/components/work/projects.tsx";
import { count } from "#/lib/format.ts";
import { useKeys, useListNav } from "#/lib/keys/index.ts";
import { client, orpc } from "#/lib/orpc.ts";
import { can } from "#/lib/session.ts";
import { Button } from "#/ui/button.tsx";
import { Capsules } from "#/ui/capsules.tsx";
import { EmptyState } from "#/ui/content.tsx";
import type { Anchor } from "#/ui/floating.tsx";
import { Glyph } from "#/ui/icons.tsx";
import { List, Row } from "#/ui/list.tsx";
import { contextMenu, openPicker } from "#/ui/menu.tsx";
import type { MenuEntry } from "#/ui/menu.tsx";
import { Dock, PageHeader } from "#/ui/pane.tsx";
import { toast } from "#/ui/toast.tsx";

type Pipeline = Awaited<ReturnType<typeof client.pipeline.get>>;
type Sources = Awaited<ReturnType<typeof client.source.list>>;
type Settings = Awaited<ReturnType<typeof client.sales.settings>>;
type SourceKind = Sources["sources"][number]["kind"];

const VIEWS = ["stages", "reasons", "sources", "checks"] as const;
type View = (typeof VIEWS)[number];
const VIEW_WORDS: Record<View, string> = {
  stages: "Stages",
  reasons: "Lost reasons",
  sources: "Sources",
  checks: "Qualification",
};
const NOUNS: Record<View, string> = {
  stages: "stage",
  reasons: "lost reason",
  sources: "source",
  checks: "check",
};

const KINDS: ReadonlyArray<SourceKind> = [
  "platform",
  "outreach",
  "warm",
  "referral",
  "partner",
  "other",
];
const KIND_WORDS: Record<SourceKind, string> = {
  platform: "Platform",
  outreach: "Outreach",
  warm: "Warm network",
  referral: "Referral",
  partner: "Agency partner",
  other: "Other",
};
const PROBABILITIES = [0, 5, 10, 15, 20, 25, 30, 35, 40, 50, 60, 70, 75, 80, 90, 95, 100];
const CAPS = [0, 3, 5, 10, 20, 30, 50, 100];
const STALE_DAYS = [3, 5, 7, 10, 14, 21, 30, 45, 60, 90];

export const Route = createFileRoute("/_app/sales/setup")({
  staticData: { pane: "bare" },
  validateSearch: z.object({ view: z.enum(VIEWS).optional() }),
  loader: ({ context }) =>
    Promise.all([
      context.queryClient.prefetchQuery(orpc.pipeline.get.queryOptions()),
      context.queryClient.prefetchQuery(orpc.source.list.queryOptions()),
      context.queryClient.prefetchQuery(orpc.sales.settings.queryOptions()),
    ]),
  head: () => ({ meta: [{ title: "Sales setup · Basewyse" }] }),
  component: SetupPage,
});

/** One row of whichever list is in view. */
interface Item {
  id: string;
  name: string;
  /** Won and lost stay at the end of the board: renamed, never moved or removed. */
  fixed?: boolean;
  glyph?: ReactNode;
  sub?: string;
  meta?: ReactNode;
  /** The row's one property picker: probability, kind. */
  pick?: { label: string; run: (anchor?: Anchor) => void };
  /** An open stage's days before an untouched deal goes stale. */
  stale?: { label: string; run: (anchor?: Anchor) => void };
}

/** A key for a new check, from its label: "Fits what we do" → "fits_what_we_do". */
function keyFor(label: string, taken: ReadonlySet<string>) {
  const base =
    label
      .toLowerCase()
      .replaceAll(/[^a-z0-9]+/g, "_")
      .replaceAll(/^_+|_+$/g, "")
      .slice(0, 34) || "check";
  let key = base;
  for (let n = 2; taken.has(key); n++) {
    key = `${base}_${n}`;
  }
  return key;
}

const NEW = "new";
const isNew = (id: string) => id.startsWith(NEW);
const keep = (id: string) => (isNew(id) ? undefined : id);

/** Moves the item at `from` by `by` places. */
function moved<T>(list: ReadonlyArray<T>, from: number, by: number) {
  const to = Math.max(0, Math.min(list.length - 1, from + by));
  const next = [...list];
  const [item] = next.splice(from, 1);
  if (item !== undefined) {
    next.splice(to, 0, item);
  }
  return next;
}

/** Saves the open stages in order, kept ones by id, and the won and lost names. */
const saveStages = (
  list: ReadonlyArray<{ id: string; name: string; probability: number; staleDays: number }>,
  names: { won?: string; lost?: string } = {},
  moveDealsTo: Record<string, string> = {},
) =>
  client.pipeline.saveStages({
    open: list.map((one) => ({
      id: keep(one.id),
      name: one.name,
      probability: one.probability,
      staleDays: one.staleDays,
    })),
    wonName: names.won,
    lostName: names.lost,
    moveDealsTo,
  });

function SetupPage() {
  const queryClient = useQueryClient();
  const navigate = useNavigate({ from: "/sales/setup" });
  const { me } = Route.useRouteContext();
  const search = Route.useSearch();
  const view: View = search.view ?? "stages";
  const may = can(me, "pipeline.configure");
  const [renamingId, setRenamingId] = useState<string | null>(null);
  const [adding, setAdding] = useState(false);

  const pipeline = useQuery(orpc.pipeline.get.queryOptions());
  const sources = useQuery(orpc.source.list.queryOptions());
  const settings = useQuery(orpc.sales.settings.queryOptions());
  const companies = useQuery({
    ...orpc.company.list.queryOptions(),
    enabled: may && view === "sources",
    staleTime: 60_000,
  });

  /** Shows `next` at once, saves it, and offers Undo with `undo` where it can be undone. */
  const commit = <T,>({
    queryKey,
    next,
    save,
    undo,
    done,
    failed,
  }: {
    queryKey: QueryKey;
    next: T;
    save: () => Promise<T>;
    undo?: () => Promise<T>;
    done: string;
    failed: string;
  }) => {
    const before = queryClient.getQueryData<T>(queryKey);
    queryClient.setQueryData(queryKey, next);
    save().then(
      (saved) => {
        queryClient.setQueryData(queryKey, saved);
        refreshDeals(queryClient);
        toast({
          message: done,
          undo: undo
            ? async () => {
                if (before !== undefined) {
                  queryClient.setQueryData(queryKey, before);
                }
                queryClient.setQueryData(queryKey, await undo());
                refreshDeals(queryClient);
              }
            : undefined,
        });
      },
      (error: unknown) => {
        queryClient.setQueryData(queryKey, before);
        toast({ message: messageOf(error, failed), tone: "bad" });
      },
    );
  };

  // ---- Stages ----
  const stages = pipeline.data?.stages ?? [];
  const openStages = stages.filter((one) => one.kind === "open");
  const withOpen = (
    list: ReadonlyArray<(typeof openStages)[number]>,
    patch?: { id: string; name: string },
  ): Pipeline | undefined =>
    pipeline.data && {
      ...pipeline.data,
      stages: [
        ...list,
        ...stages
          .filter((one) => one.kind !== "open")
          .map((one) => (patch?.id === one.id ? { ...one, name: patch.name } : one)),
      ],
    };
  const stageAction = (
    list: ReadonlyArray<(typeof openStages)[number]>,
    words: { done: string; failed: string },
    extra: { names?: { won?: string; lost?: string }; moveDealsTo?: Record<string, string> } = {},
    undoable = true,
  ) => {
    const next = withOpen(
      list,
      extra.names
        ? {
            id: stages.find((one) => one.kind === (extra.names?.won ? "won" : "lost"))?.id ?? "",
            name: extra.names.won ?? extra.names.lost ?? "",
          }
        : undefined,
    );
    if (!next) {
      return;
    }
    const previous = openStages;
    const won = stages.find((one) => one.kind === "won")?.name;
    const lost = stages.find((one) => one.kind === "lost")?.name;
    commit({
      queryKey: orpc.pipeline.get.queryKey(),
      next,
      save: () => saveStages(list, extra.names, extra.moveDealsTo),
      undo: undoable ? () => saveStages(previous, { won, lost }) : undefined,
      ...words,
    });
  };

  // ---- Lost reasons ----
  const reasons = pipeline.data?.lostReasons ?? [];
  const reasonAction = (
    list: ReadonlyArray<{ id: string; name: string }>,
    words: { done: string; failed: string },
  ) => {
    if (!pipeline.data) {
      return;
    }
    const previous = reasons;
    commit({
      queryKey: orpc.pipeline.get.queryKey(),
      next: { ...pipeline.data, lostReasons: list },
      save: () =>
        client.pipeline.saveLostReasons({
          reasons: list.map((one) => ({ id: keep(one.id), name: one.name })),
        }),
      undo: () => client.pipeline.saveLostReasons({ reasons: previous }),
      ...words,
    });
  };

  // ---- Sources ----
  const sourceList = sources.data?.sources ?? [];
  const sourceAction = (list: Sources["sources"], words: { done: string; failed: string }) => {
    if (!sources.data) {
      return;
    }
    const payload = (rows: Sources["sources"]) =>
      rows.map((one) => ({
        id: keep(one.id),
        name: one.name,
        kind: one.kind,
        companyId: one.company?.id ?? null,
      }));
    const previous = sourceList;
    commit({
      queryKey: orpc.source.list.queryKey(),
      next: { ...sources.data, sources: list },
      save: () => client.source.save({ sources: payload(list) }),
      undo: () => client.source.save({ sources: payload(previous) }),
      ...words,
    });
  };

  // ---- Checks and the brief cap ----
  const checks = settings.data?.qualificationChecks ?? [];
  const settingsAction = (
    change: { qualificationChecks?: Settings["qualificationChecks"]; briefDailyCap?: number },
    words: { done: string; failed: string },
  ) => {
    if (!settings.data) {
      return;
    }
    const previous = {
      qualificationChecks: settings.data.qualificationChecks,
      briefDailyCap: settings.data.briefDailyCap,
    };
    commit({
      queryKey: orpc.sales.settings.queryKey(),
      next: { ...settings.data, ...change },
      save: () => client.sales.updateSettings(change),
      undo: () => client.sales.updateSettings(previous),
      ...words,
    });
  };

  // ---- The rows in view ----
  const pickProbability = (stage: (typeof openStages)[number], anchor?: Anchor) =>
    openPicker({
      anchor: anchor ?? anchorOf(stage.id),
      title: `Probability of ${stage.name}`,
      numbered: false,
      options: PROBABILITIES.map((value) => ({ value: String(value), label: `${value}%` })),
      value: String(stage.probability),
      onSelect: (value) =>
        stageAction(
          openStages.map((one) =>
            one.id === stage.id ? { ...one, probability: Number(value) } : one,
          ),
          {
            done: `${stage.name} now ${value}%`,
            failed: `Couldn't change ${stage.name}.`,
          },
        ),
    });
  const pickStale = (stage: (typeof openStages)[number], anchor?: Anchor) =>
    openPicker({
      anchor: anchor ?? anchorOf(stage.id, "stale"),
      title: `${stage.name}: stale after`,
      numbered: false,
      options: [...new Set([...STALE_DAYS, stage.staleDays])]
        .sort((a, b) => a - b)
        .map((value) => ({ value: String(value), label: count(value, "day") })),
      value: String(stage.staleDays),
      onSelect: (value) =>
        stageAction(
          openStages.map((one) =>
            one.id === stage.id ? { ...one, staleDays: Number(value) } : one,
          ),
          {
            done: `Deals in ${stage.name} go stale after ${count(Number(value), "day")}`,
            failed: `Couldn't change ${stage.name}.`,
          },
        ),
    });
  const pickKind = (source: Sources["sources"][number], anchor?: Anchor) =>
    openPicker({
      anchor: anchor ?? anchorOf(source.id),
      title: `Kind of ${source.name}`,
      options: KINDS.map((value) => ({ value, label: KIND_WORDS[value] })),
      value: source.kind,
      onSelect: (kind) => {
        const apply = (company: { id: string; name: string } | null) =>
          sourceAction(
            sourceList.map((one) => (one.id === source.id ? { ...one, kind, company } : one)),
            {
              done: `${source.name} is now ${KIND_WORDS[kind].toLowerCase()}`,
              failed: `Couldn't change ${source.name}.`,
            },
          );
        if (kind !== "partner") {
          apply(null);
          return;
        }
        openPicker({
          anchor: anchor ?? anchorOf(source.id),
          title: "The partner agency",
          numbered: false,
          options: [
            { value: "none", label: "Not said" },
            ...(companies.data ?? []).map((one) => ({ value: one.id, label: one.name })),
          ],
          value: source.company?.id ?? "none",
          onSelect: (id) => {
            const found = (companies.data ?? []).find((one) => one.id === id);
            apply(found ? { id: found.id, name: found.name } : null);
          },
        });
      },
    });

  const items: Array<Item> =
    view === "stages"
      ? stages.map((stage) => ({
          id: stage.id,
          name: stage.name,
          fixed: stage.kind !== "open",
          glyph: <StageGlyph stage={stage} label="" />,
          sub:
            stage.kind === "won"
              ? "Where won deals go"
              : stage.kind === "lost"
                ? "Where lost deals go"
                : undefined,
          meta: stage.dealCount > 0 ? count(stage.dealCount, "deal") : "",
          pick:
            stage.kind === "open"
              ? {
                  label: `${stage.probability}%`,
                  run: (anchor) => pickProbability(stage, anchor),
                }
              : undefined,
          stale:
            stage.kind === "open"
              ? {
                  label: `Stale after ${count(stage.staleDays, "day")}`,
                  run: (anchor) => pickStale(stage, anchor),
                }
              : undefined,
        }))
      : view === "reasons"
        ? reasons.map((reason) => ({ id: reason.id, name: reason.name }))
        : view === "sources"
          ? sourceList.map((source) => ({
              id: source.id,
              name: source.name,
              sub: source.company ? `For ${source.company.name}` : undefined,
              pick: { label: KIND_WORDS[source.kind], run: (anchor) => pickKind(source, anchor) },
            }))
          : checks.map((check) => ({ id: check.key, name: check.label }));

  const rename = (item: Item, name: string) => {
    const trimmed = name.trim();
    if (!trimmed || trimmed === item.name) {
      return;
    }
    const words = { done: `Renamed to ${trimmed}`, failed: `Couldn't rename ${item.name}.` };
    if (view === "stages") {
      const stage = stages.find((one) => one.id === item.id);
      if (stage?.kind === "open") {
        stageAction(
          openStages.map((one) => (one.id === item.id ? { ...one, name: trimmed } : one)),
          words,
        );
      } else if (stage) {
        stageAction(openStages, words, {
          names: stage.kind === "won" ? { won: trimmed } : { lost: trimmed },
        });
      }
    } else if (view === "reasons") {
      reasonAction(
        reasons.map((one) => (one.id === item.id ? { ...one, name: trimmed } : one)),
        words,
      );
    } else if (view === "sources") {
      sourceAction(
        sourceList.map((one) => (one.id === item.id ? { ...one, name: trimmed } : one)),
        words,
      );
    } else {
      settingsAction(
        {
          qualificationChecks: checks.map((one) =>
            one.key === item.id ? { ...one, label: trimmed } : one,
          ),
        },
        words,
      );
    }
  };

  const move = (item: Item, by: -1 | 1) => {
    const words = { done: `Moved ${item.name}`, failed: `Couldn't move ${item.name}.` };
    if (view === "stages") {
      const at = openStages.findIndex((one) => one.id === item.id);
      if (at >= 0) {
        stageAction(moved(openStages, at, by), words);
      }
    } else if (view === "reasons") {
      reasonAction(
        moved(
          reasons,
          reasons.findIndex((one) => one.id === item.id),
          by,
        ),
        words,
      );
    } else if (view === "sources") {
      sourceAction(
        moved(
          sourceList,
          sourceList.findIndex((one) => one.id === item.id),
          by,
        ),
        words,
      );
    } else {
      settingsAction(
        {
          qualificationChecks: moved(
            checks,
            checks.findIndex((one) => one.key === item.id),
            by,
          ),
        },
        words,
      );
    }
  };

  const remove = (item: Item) => {
    const words = { done: `${item.name} removed`, failed: `Couldn't remove ${item.name}.` };
    if (view === "stages") {
      const stage = openStages.find((one) => one.id === item.id);
      const rest = openStages.filter((one) => one.id !== item.id);
      if (!stage || rest.length === 0) {
        toast({ message: "Keep at least one open stage.", tone: "bad" });
        return;
      }
      if (stage.dealCount === 0) {
        stageAction(rest, words, {}, false);
        return;
      }
      openPicker({
        anchor: anchorOf(stage.id),
        title: `Move its ${count(stage.dealCount, "deal")} to`,
        options: rest.map((one) => ({
          value: one.id,
          label: one.name,
          hint: `${one.probability}%`,
        })),
        value: null,
        onSelect: (target) =>
          stageAction(
            rest,
            {
              done: `${stage.name} removed; its deals moved to ${rest.find((one) => one.id === target)?.name ?? "another stage"}`,
              failed: words.failed,
            },
            { moveDealsTo: { [stage.id]: target } },
            false,
          ),
      });
    } else if (view === "reasons") {
      reasonAction(
        reasons.filter((one) => one.id !== item.id),
        words,
      );
    } else if (view === "sources") {
      sourceAction(
        sourceList.filter((one) => one.id !== item.id),
        words,
      );
    } else {
      settingsAction({ qualificationChecks: checks.filter((one) => one.key !== item.id) }, words);
    }
  };

  const add = (name: string) => {
    const trimmed = name.trim();
    if (!trimmed) {
      return;
    }
    const words = { done: `${trimmed} added`, failed: `Couldn't add ${trimmed}.` };
    if (view === "stages") {
      stageAction(
        [
          ...openStages,
          {
            id: `${NEW}-stage`,
            name: trimmed,
            probability: openStages.at(-1)?.probability ?? 50,
            staleDays: 14,
            kind: "open",
            position: openStages.length,
            dealCount: 0,
          },
        ],
        words,
        {},
        false,
      );
    } else if (view === "reasons") {
      reasonAction([...reasons, { id: `${NEW}-reason`, name: trimmed }], words);
    } else if (view === "sources") {
      sourceAction(
        [...sourceList, { id: `${NEW}-source`, name: trimmed, kind: "other", company: null }],
        words,
      );
    } else {
      settingsAction(
        {
          qualificationChecks: [
            ...checks,
            { key: keyFor(trimmed, new Set(checks.map((one) => one.key))), label: trimmed },
          ],
        },
        words,
      );
    }
  };

  const movable = (item: Item) => !item.fixed && !isNew(item.id);
  const nav = useListNav({
    items,
    getId: (item) => item.id,
    noun: [NOUNS[view], `${NOUNS[view]}s`],
    selectable: false,
    onOpen: (item) => may && !isNew(item.id) && setRenamingId(item.id),
  });
  const focused = nav.focused;

  const setView = (next: View) => {
    setRenamingId(null);
    setAdding(false);
    void navigate({ search: { view: next === "stages" ? undefined : next } });
  };
  useKeys([
    ...VIEWS.map((value, index) => ({
      id: `setup.view-${value}`,
      keys: `alt+${index + 1}`,
      title: `Sales setup: ${VIEW_WORDS[value]}`,
      group: "View",
      run: () => setView(value),
    })),
    {
      id: "setup.add",
      keys: "c",
      title: `New ${NOUNS[view]}`,
      group: "Create",
      icon: <Glyph name="plus" size={14} />,
      enabled: may,
      run: () => setAdding(true),
    },
    {
      id: "setup.rename",
      keys: "r",
      title: "Rename",
      group: "Setup",
      scope: "list",
      icon: <Glyph name="compose" size={14} />,
      enabled: may && Boolean(focused),
      run: () => focused && setRenamingId(focused.id),
    },
    {
      id: "setup.pick",
      keys: view === "stages" ? "p" : "s",
      title: view === "stages" ? "Probability…" : "Kind…",
      group: "Setup",
      scope: "list",
      enabled: may && Boolean(focused?.pick),
      run: () => focused?.pick?.run(),
    },
    {
      id: "setup.stale",
      title: "Stale after…",
      group: "Setup",
      scope: "list",
      icon: <Glyph name="clock" size={14} />,
      enabled: may && Boolean(focused?.stale),
      run: () => focused?.stale?.run(),
    },
    {
      id: "setup.up",
      title: "Move up",
      group: "Setup",
      scope: "list",
      icon: <Glyph name="arrowUp" size={14} />,
      enabled: may && Boolean(focused && movable(focused)),
      run: () => focused && move(focused, -1),
    },
    {
      id: "setup.down",
      title: "Move down",
      group: "Setup",
      scope: "list",
      icon: <Glyph name="arrowDown" size={14} />,
      enabled: may && Boolean(focused && movable(focused)),
      run: () => focused && move(focused, 1),
    },
    {
      id: "setup.remove",
      title: `Remove ${NOUNS[view]}`,
      group: "Setup",
      scope: "list",
      icon: <Glyph name="x" size={14} />,
      enabled: may && Boolean(focused && movable(focused)),
      run: () => focused && remove(focused),
    },
  ]);

  const menuFor = (item: Item): Array<MenuEntry> => [
    { kind: "label", id: "label", label: item.name },
    {
      id: "rename",
      label: "Rename",
      icon: <Glyph name="compose" size={14} />,
      keys: "r",
      disabled: !may,
      onSelect: () => setRenamingId(item.id),
    },
    ...(item.pick
      ? [
          {
            id: "pick",
            label: view === "stages" ? "Probability…" : "Kind…",
            icon: <Glyph name={view === "stages" ? "pipeline" : "lead"} size={14} />,
            keys: view === "stages" ? "p" : "s",
            disabled: !may,
            onSelect: () => item.pick?.run(),
          },
        ]
      : []),
    ...(item.stale
      ? [
          {
            id: "stale",
            label: "Stale after…",
            icon: <Glyph name="clock" size={14} />,
            disabled: !may,
            onSelect: () => item.stale?.run(),
          },
        ]
      : []),
    { kind: "separator", id: "sep" },
    {
      id: "up",
      label: "Move up",
      icon: <Glyph name="arrowUp" size={14} />,
      disabled: !may || !movable(item),
      onSelect: () => move(item, -1),
    },
    {
      id: "down",
      label: "Move down",
      icon: <Glyph name="arrowDown" size={14} />,
      disabled: !may || !movable(item),
      onSelect: () => move(item, 1),
    },
    {
      id: "remove",
      label: "Remove",
      icon: <Glyph name="x" size={14} />,
      danger: true,
      disabled: !may || !movable(item),
      onSelect: () => remove(item),
    },
  ];

  const loading =
    view === "sources"
      ? sources.isPending
      : view === "checks"
        ? settings.isPending
        : pipeline.isPending;
  const failed =
    view === "sources" ? sources.isError : view === "checks" ? settings.isError : pipeline.isError;
  const explain: Record<View, string> = {
    stages:
      "The board’s columns, left to right. A deal’s value times its stage’s probability is its weighted value. A deal untouched for longer than its stage allows is going stale.",
    reasons: "What a rep chooses from when a deal is lost, so the reasons can be counted.",
    sources: "Where leads and deals come from. An agency partner names its agency.",
    checks: "What a lead must pass before it becomes a deal. Reps tick them on the lead.",
  };

  return (
    <>
      <PageHeader
        thread={<SalesThread page="sales-setup" />}
        views={
          <Capsules
            label="Setup"
            value={view}
            onChange={setView}
            items={VIEWS.map((value) => ({ value, label: VIEW_WORDS[value] }))}
          />
        }
        actions={
          may && (
            <Button tone="primary" icon="plus" keys="c" onClick={() => setAdding(true)}>
              {NOUNS[view].charAt(0).toUpperCase() + NOUNS[view].slice(1)}
            </Button>
          )
        }
      />
      <div className="h-full min-h-0 overflow-auto">
        <p className="m-0 px-[22px] pt-4 pb-2 text-sm text-muted">
          {explain[view]}
          {!may && " Only people who configure the pipeline can change them."}
        </p>
        {loading ? (
          <TableSkeleton rows={8} />
        ) : failed ? (
          <EmptyState
            next={
              <Button
                onClick={() =>
                  void Promise.all([pipeline.refetch(), sources.refetch(), settings.refetch()])
                }
              >
                Try again
              </Button>
            }
          >
            Couldn’t load the sales setup.
          </EmptyState>
        ) : (
          <List label={VIEW_WORDS[view]} {...nav.listProps} className="pb-28">
            {items.map((item) => (
              <Row
                key={item.id}
                {...nav.rowProps(item)}
                data-setup-id={item.id}
                onContextMenu={contextMenu(() => menuFor(item))}
                onRename={may ? () => setRenamingId(item.id) : undefined}
                lead={item.glyph}
                title={
                  renamingId === item.id ? (
                    <RenameField
                      value={item.name}
                      label={`${NOUNS[view]} name`}
                      onDone={(name) => {
                        setRenamingId(null);
                        if (name !== null) {
                          rename(item, name);
                        }
                      }}
                    />
                  ) : (
                    item.name
                  )
                }
                sub={item.sub}
                meta={item.meta}
                tail={
                  <>
                    {/* Won and Lost have no stale days or odds: blanks the same width keep
                        their deal counts in the open stages' column. */}
                    {view === "stages" && !item.stale && (
                      <span aria-hidden="true" className="min-w-[136px] max-md:hidden" />
                    )}
                    {view === "stages" && !item.pick && (
                      <span aria-hidden="true" className="min-w-[56px] max-md:hidden" />
                    )}
                    {item.stale && (
                      <button
                        type="button"
                        data-stale
                        disabled={!may}
                        onClick={(event) => {
                          event.stopPropagation();
                          item.stale?.run(event.currentTarget);
                        }}
                        className="min-w-[136px] cursor-pointer rounded-full border-0 bg-transparent px-2 py-0.5 text-right font-[inherit] text-sm whitespace-nowrap text-muted tabular-nums hover:bg-hover hover:text-ink disabled:cursor-default"
                      >
                        {item.stale.label}
                      </button>
                    )}
                    {item.pick && (
                      <button
                        type="button"
                        data-pick
                        disabled={!may}
                        onClick={(event) => {
                          event.stopPropagation();
                          item.pick?.run(event.currentTarget);
                        }}
                        className="min-w-[56px] cursor-pointer rounded-full border-0 bg-transparent px-2 py-0.5 text-right font-[inherit] text-sm text-muted tabular-nums hover:bg-hover hover:text-ink disabled:cursor-default"
                      >
                        {item.pick.label}
                      </button>
                    )}
                  </>
                }
              />
            ))}
            {adding && (
              <div className="bw-row" data-focus>
                <span className="t">
                  <RenameField
                    value=""
                    label={`New ${NOUNS[view]}`}
                    onDone={(name) => {
                      setAdding(false);
                      if (name !== null) {
                        add(name);
                      }
                    }}
                  />
                </span>
              </div>
            )}
            {items.length === 0 && !adding && (
              <EmptyState
                next={
                  may && (
                    <Button icon="plus" keys="c" onClick={() => setAdding(true)}>
                      New {NOUNS[view]}
                    </Button>
                  )
                }
              >
                No {NOUNS[view]}s yet.
              </EmptyState>
            )}
          </List>
        )}
        {view === "checks" && settings.data && (
          <BriefCap
            cap={settings.data.briefDailyCap}
            may={may}
            onPick={(value) =>
              settingsAction(
                { briefDailyCap: value },
                {
                  done: `Agents write up to ${count(value, "brief")} a day`,
                  failed: "Couldn't change the cap.",
                },
              )
            }
          />
        )}
      </div>
      <Dock
        items={[
          { keys: ["j", "k"], label: "move", ids: ["list.next", "list.previous"] },
          { keys: "r", label: "rename", ids: ["setup.rename"] },
          { keys: "c", label: `new ${NOUNS[view]}`, ids: ["setup.add"] },
          { keys: "mod+k", label: "everything", ids: ["command.open"] },
        ]}
      />
    </>
  );
}

/** Where a picker opens for a row of the list in view. */
function anchorOf(id: string, which: "pick" | "stale" = "pick"): Anchor {
  return (
    document.querySelector(`[data-setup-id="${id}"] [data-${which}]`) ??
    document.querySelector(`[data-setup-id="${id}"]`) ?? {
      x: window.innerWidth / 2,
      y: window.innerHeight / 3,
    }
  );
}

/** The daily cap on lead briefs agents write for reps, under the checks. */
function BriefCap({
  cap,
  may,
  onPick,
}: {
  cap: number;
  may: boolean;
  onPick: (value: number) => void;
}) {
  return (
    <p className="m-0 flex flex-wrap items-center gap-1.5 px-[22px] pb-28 text-sm text-muted">
      Agents write up to
      <button
        type="button"
        disabled={!may}
        onClick={(event) =>
          openPicker({
            anchor: event.currentTarget,
            title: "Briefs a day",
            numbered: false,
            options: CAPS.map((value) => ({ value: String(value), label: String(value) })),
            value: String(cap),
            onSelect: (value) => onPick(Number(value)),
          })
        }
        className="cursor-pointer rounded-full border-0 bg-tint px-2 py-0.5 font-mono text-sm text-ink tabular-nums hover:bg-hover disabled:cursor-default"
      >
        {cap}
      </button>
      lead briefs a day for the whole workspace.
    </p>
  );
}
