// Commission (CONTEXT.md: Pay rule, Commission): what each rep and referrer earned from net
// receipts this year, what the deals still open or won should bring, and the pay rules behind it.
// Earned lines open their payment's statement in a peek; Enter opens the deal. Rules are never
// rewritten: a new rule starts on a day and the old one ends the day before.
import { ORPCError } from "@orpc/client";
import { useQuery, useQueryClient } from "@tanstack/react-query";
import { createFileRoute, useNavigate, useRouter } from "@tanstack/react-router";
import { useRef, useState } from "react";
import { z } from "zod";

import {
  amount,
  ChoiceField,
  FormDialog,
  messageOf,
  shortDay,
  TableSkeleton,
  TextField,
  toMajorText,
  toMinor,
  todayIso,
} from "#/components/finance/common.tsx";
import { SalesThread } from "#/components/sales/deals.tsx";
import { invoiceKey } from "#/lib/format.ts";
import { useKeys, useListNav } from "#/lib/keys/index.ts";
import { client, orpc } from "#/lib/orpc.ts";
import { can } from "#/lib/session.ts";
import { Button, IconButton } from "#/ui/button.tsx";
import { Capsules } from "#/ui/capsules.tsx";
import { BigFigure, EmptyState } from "#/ui/content.tsx";
import { Glyph } from "#/ui/icons.tsx";
import { List, PropRow, RailLabel, Row } from "#/ui/list.tsx";
import { contextMenu, openPicker } from "#/ui/menu.tsx";
import { Dock, PageHeader, Peek } from "#/ui/pane.tsx";
import { Avatar } from "#/ui/people.tsx";
import { toast } from "#/ui/toast.tsx";

type Overview = Awaited<ReturnType<typeof client.commission.overview>>;
type Line = Overview["lines"][number];
type AttributionDecision = NonNullable<Line["attributionException"]>;
type Expected = Overview["expected"][number];
type Rule = Awaited<ReturnType<typeof client.commission.rules>>["rules"][number];

const VIEWS = ["earned", "expected", "rules"] as const;
type View = (typeof VIEWS)[number];
const VIEW_WORDS: Record<View, string> = {
  earned: "Earned",
  expected: "Expected",
  rules: "Pay rules",
};

export const Route = createFileRoute("/_app/sales/commission")({
  staticData: { pane: "bare" },
  validateSearch: z.object({
    view: z.enum(VIEWS).optional(),
    year: z.number().int().min(2000).max(2200).optional(),
  }),
  loaderDeps: ({ search }) => ({ year: search.year }),
  loader: ({ context, deps }) =>
    Promise.all([
      context.queryClient.prefetchQuery(
        orpc.commission.overview.queryOptions({ input: { year: deps.year } }),
      ),
      context.queryClient.prefetchQuery(orpc.commission.rules.queryOptions()),
    ]),
  head: () => ({ meta: [{ title: "Commission · Basewyse" }] }),
  component: CommissionPage,
});

/** 1000 basis points → "10%", 1250 → "12.5%". */
const pct = (basisPoints: number) => `${(basisPoints / 100).toLocaleString("en-GB")}%`;

/** A rule's tiers in words: "10% up to $10,000 · 12% above". */
function tiersWords(rule: Pick<Rule, "tiers" | "currency">) {
  return rule.tiers
    .map((tier, index) =>
      tier.upToMinor === null
        ? index === 0
          ? pct(tier.basisPoints)
          : `${pct(tier.basisPoints)} above`
        : `${pct(tier.basisPoints)} up to ${amount(tier.upToMinor, rule.currency, { whole: true })}`,
    )
    .join(" · ");
}

const thisYear = () => new Date().getFullYear();
const lineId = (line: Line) => `${line.paymentId}-${line.member.id}-${line.kind}`;
/** "12.5" → 1250 basis points, or null when it is not a percentage. */
const basis = (text: string) => {
  const value = Number(text.replace(",", "."));
  return Number.isFinite(value) && value >= 0 && value <= 100 ? Math.round(value * 100) : null;
};

function CommissionPage() {
  const router = useRouter();
  const navigate = useNavigate({ from: "/sales/commission" });
  const { me } = Route.useRouteContext();
  const search = Route.useSearch();
  const view: View = search.view ?? "earned";
  const year = search.year ?? thisYear();
  const yearButton = useRef<HTMLButtonElement>(null);
  const [peek, setPeek] = useState<string | null>(null);
  const [dialog, setDialog] = useState<{ member?: string; from?: Rule } | null>(null);

  const overview = useQuery(
    orpc.commission.overview.queryOptions({ input: { year: search.year } }),
  );
  const rules = useQuery(orpc.commission.rules.queryOptions());
  const canManage = rules.data?.canManage ?? false;
  const o = overview.data;
  const c = o?.currency ?? "USD";
  const money = (minor: number) => amount(minor, c, { whole: true });

  const setView = (next: View) => {
    setPeek(null);
    void navigate({ search: (prev) => ({ ...prev, view: next === "earned" ? undefined : next }) });
  };
  const pickYear = () => {
    if (!yearButton.current) {
      return;
    }
    const now = thisYear();
    openPicker({
      anchor: yearButton.current,
      title: "Year",
      options: [now, now - 1, now - 2, now - 3].map((value) => ({
        value: String(value),
        label: String(value),
      })),
      value: String(year),
      onSelect: (value) =>
        void navigate({
          search: (prev) => ({ ...prev, year: Number(value) === now ? undefined : Number(value) }),
        }),
    });
  };

  const lines = [...(o?.lines ?? [])].sort((a, b) => b.receivedOn.localeCompare(a.receivedOn));
  const expected = [...(o?.expected ?? [])].sort((a, b) => b.expectedMinor - a.expectedMinor);
  const ruleList = [...(rules.data?.rules ?? [])].sort(
    (a, b) => a.member.name.localeCompare(b.member.name) || b.startsOn.localeCompare(a.startsOn),
  );

  const openDeal = (dealId: string) =>
    void router.navigate({ to: "/deals/$dealId", params: { dealId } });
  const lineNav = useListNav({
    items: view === "earned" ? lines : [],
    getId: lineId,
    noun: ["line", "lines"],
    selectable: false,
    onOpen: (line) => openDeal(line.deal.id),
    onPeek: (line) => setPeek(line?.paymentId ?? null),
    peekId: peek,
    enabled: view === "earned",
  });
  const expectedNav = useListNav({
    items: view === "expected" ? expected : [],
    getId: (one: Expected) => `${one.deal.id}-${one.member.id}-${one.kind}`,
    noun: ["deal", "deals"],
    selectable: false,
    onOpen: (one) => openDeal(one.deal.id),
    enabled: view === "expected",
  });
  const ruleNav = useListNav({
    items: view === "rules" ? ruleList : [],
    getId: (rule: Rule) => rule.id,
    noun: ["rule", "rules"],
    selectable: false,
    onOpen: (rule) => canManage && setDialog({ member: rule.member.id, from: rule }),
    enabled: view === "rules",
  });

  useKeys([
    ...VIEWS.map((value, index) => ({
      id: `commission.view-${value}`,
      keys: `alt+${index + 1}`,
      title: `Commission: ${VIEW_WORDS[value]}`,
      group: "View",
      run: () => setView(value),
    })),
    {
      id: "commission.year",
      title: "Commission for another year…",
      group: "View",
      icon: <Glyph name="clock" size={14} />,
      run: pickYear,
    },
    {
      id: "commission.new-rule",
      keys: "c",
      title: "Set a pay rule…",
      group: "Create",
      icon: <Glyph name="plus" size={14} />,
      enabled: canManage,
      run: () => setDialog({}),
    },
  ]);

  const summary = o && o.members.length > 0 && (
    <div className="bw-table mt-4 [--cols:minmax(0,1fr)_minmax(110px,auto)_minmax(110px,auto)_minmax(96px,auto)] @max-[640px]:[--cols:minmax(0,1fr)_auto_auto]">
      <div className="tr th">
        <span>Who</span>
        <span className="num">Earned</span>
        <span className="num">Expected</span>
        <span className="num @max-[640px]:hidden">Outside window</span>
      </div>
      {o.members.map((one) => (
        <div key={one.member.id} className="tr">
          <span className="c inline-flex items-center gap-2.5">
            <Avatar name={one.member.name} size="sm" title={false} />
            <span className="truncate">{one.member.name}</span>
          </span>
          <span className="num">{money(one.earnedMinor)}</span>
          <span className="num muted">{money(one.expectedMinor)}</span>
          <span className={`num @max-[640px]:hidden ${one.unattributedCount > 0 ? "" : "faint"}`}>
            {one.unattributedCount}
          </span>
        </div>
      ))}
    </div>
  );

  const loading = overview.isPending || (view === "rules" && rules.isPending);
  const failed = overview.isError || (view === "rules" && rules.isError);
  const body = loading ? (
    <TableSkeleton rows={10} figure />
  ) : failed ? (
    <EmptyState
      next={
        <Button onClick={() => void Promise.all([overview.refetch(), rules.refetch()])}>
          Try again
        </Button>
      }
    >
      Couldn’t work out the commission.
    </EmptyState>
  ) : view === "earned" ? (
    lines.length === 0 ? (
      <EmptyState>
        Nothing earned in {year}. Commission accrues when a won deal’s invoice is paid, from what
        lands in the bank.
      </EmptyState>
    ) : (
      <List label="Commission earned" {...lineNav.listProps} className="pb-28">
        {lines.map((line) => (
          <Row
            key={lineId(line)}
            {...lineNav.rowProps(line)}
            onContextMenu={contextMenu(() => [
              { kind: "label", id: "label", label: line.deal.title },
              {
                id: "statement",
                label: "Payment statement",
                icon: <Glyph name="search" size={14} />,
                keys: "space",
                onSelect: () => setPeek(line.paymentId),
              },
              {
                id: "deal",
                label: "Open the deal",
                icon: <Glyph name="deal" size={14} />,
                keys: "enter",
                onSelect: () => openDeal(line.deal.id),
              },
              {
                id: "invoice",
                label: "Open the invoice",
                icon: <Glyph name="invoice" size={14} />,
                onSelect: () =>
                  void router.navigate({
                    to: "/finance/invoices/$invoiceId",
                    params: { invoiceId: line.invoice.id },
                  }),
              },
            ])}
            dim={!line.attributed}
            itemKey={invoiceKey(line.invoice.number)}
            title={line.deal.title}
            sub={
              line.attributed
                ? `${pct(line.basisPoints)} of ${money(line.netBaseMinor)} net${line.kind === "referrer" ? " · referred" : ""}`
                : (line.note ?? "Outside the attribution window")
            }
            meta={shortDay(line.receivedOn)}
            amount={money(line.amountMinor)}
            tail={<Avatar name={line.member.name} size="sm" />}
          />
        ))}
      </List>
    )
  ) : view === "expected" ? (
    expected.length === 0 ? (
      <EmptyState>No open or won deal is expected to earn commission yet.</EmptyState>
    ) : (
      <List label="Commission expected" {...expectedNav.listProps} className="pb-28">
        {expected.map((one) => (
          <Row
            key={`${one.deal.id}-${one.member.id}-${one.kind}`}
            {...expectedNav.rowProps(one)}
            dim={one.deal.outcome === "lost"}
            title={one.deal.title}
            sub={`${pct(one.basisPoints)} of ${money(one.basisMinor)}${one.deal.outcome === "open" ? " weighted" : ""}${one.kind === "referrer" ? " · referred" : ""}`}
            meta={
              one.deal.outcome === "won" ? "Won" : one.deal.outcome === "lost" ? "Lost" : "Open"
            }
            amount={money(one.expectedMinor)}
            tail={<Avatar name={one.member.name} size="sm" />}
          />
        ))}
      </List>
    )
  ) : ruleList.length === 0 ? (
    <EmptyState
      next={
        canManage && (
          <Button icon="plus" keys="c" onClick={() => setDialog({})}>
            Set a pay rule
          </Button>
        )
      }
    >
      No pay rules yet. A rule gives a rep a share of what their deals bring in.
    </EmptyState>
  ) : (
    <List label="Pay rules" {...ruleNav.listProps} className="pb-28">
      {ruleList.map((rule) => (
        <Row
          key={rule.id}
          {...ruleNav.rowProps(rule)}
          onContextMenu={contextMenu(() => [
            { kind: "label", id: "label", label: rule.member.name },
            {
              id: "new",
              label: "New rule from this one…",
              icon: <Glyph name="plus" size={14} />,
              keys: "enter",
              disabled: !canManage,
              onSelect: () => setDialog({ member: rule.member.id, from: rule }),
            },
          ])}
          dim={rule.endsOn !== null}
          lead={<Avatar name={rule.member.name} size="sm" title={false} />}
          title={rule.member.name}
          sub={[
            tiersWords(rule),
            rule.referrerBasisPoints > 0 ? `${pct(rule.referrerBasisPoints)} when referring` : "",
            rule.attributionDays ? `touched within ${rule.attributionDays} days` : "",
            rule.note,
          ]
            .filter(Boolean)
            .join(" · ")}
          meta={
            rule.endsOn
              ? `${shortDay(rule.startsOn)} – ${shortDay(rule.endsOn)}`
              : `from ${shortDay(rule.startsOn)}`
          }
        />
      ))}
    </List>
  );

  return (
    <>
      <PageHeader
        thread={<SalesThread page="commission" />}
        views={
          <Capsules
            label="Commission"
            value={view}
            onChange={setView}
            items={VIEWS.map((value) => ({
              value,
              label: VIEW_WORDS[value],
              count:
                value === "rules"
                  ? rules.data?.rules.length
                  : value === "earned"
                    ? o?.lines.length
                    : o?.expected.length,
            }))}
          />
        }
        actions={
          canManage && (
            <Button tone="primary" icon="plus" keys="c" onClick={() => setDialog({})}>
              Pay rule
            </Button>
          )
        }
      >
        <button
          ref={yearButton}
          type="button"
          onClick={pickYear}
          className="inline-flex cursor-pointer items-center gap-1 rounded-full border-0 bg-transparent px-2 py-1 font-[inherit] text-sm text-muted hover:text-ink"
        >
          {year} <Glyph name="chevronDown" size={12} />
        </button>
      </PageHeader>
      <div className="h-full min-h-0 overflow-auto">
        {o && view !== "rules" && (
          <section className="px-[22px] pt-5" aria-label="Totals">
            <BigFigure
              value={money(o.members.reduce((sum, one) => sum + one.earnedMinor, 0))}
              label={`earned in ${o.year}${o.all ? ", everyone" : ", yours"} · ${money(o.members.reduce((sum, one) => sum + one.expectedMinor, 0))} expected`}
            />
          </section>
        )}
        {view !== "rules" && summary}
        <div className={view === "rules" ? "" : "mt-6"}>{body}</div>
      </div>
      {peek && <StatementPeek key={peek} paymentId={peek} onClose={() => setPeek(null)} />}
      {dialog && can(me, "payrule.manage") && (
        <RuleDialog
          member={dialog.member}
          from={dialog.from}
          rules={ruleList}
          onClose={() => setDialog(null)}
        />
      )}
      <Dock
        items={[
          { keys: ["j", "k"], label: "move", ids: ["list.next", "list.previous"] },
          ...(view === "earned" ? [{ keys: "space", label: "statement", ids: ["list.peek"] }] : []),
          ...(canManage ? [{ keys: "c", label: "pay rule", ids: ["commission.new-rule"] }] : []),
          { keys: "mod+k", label: "everything", ids: ["command.open"] },
        ]}
      />
    </>
  );
}

/** A payment's commission: what landed after its route and what each person earned from it. */
function StatementPeek({ paymentId, onClose }: { paymentId: string; onClose: () => void }) {
  const statement = useQuery(orpc.commission.statement.queryOptions({ input: { paymentId } }));
  const s = statement.data;
  return (
    <Peek title="Payment" onClose={onClose}>
      {statement.isPending ? (
        <p className="m-0 text-sm text-muted">…</p>
      ) : statement.isError || !s ? (
        <p className="m-0 text-sm text-muted">Couldn’t load this payment’s statement.</p>
      ) : (
        <>
          <p className="m-0 text-sm text-muted">Received {shortDay(s.payment.receivedOn)}</p>
          <p className="mt-1 mb-4 font-mono text-[22px] font-medium tracking-[-0.02em]">
            {amount(s.payment.amountMinor, s.payment.currency)}
          </p>
          <PropRow label="Route">{s.payment.route}</PropRow>
          <PropRow label="Landed" empty="Not worked out">
            {s.payment.netBaseMinor !== null && (
              <span className="font-mono">{amount(s.payment.netBaseMinor, s.currency)}</span>
            )}
          </PropRow>
          <RailLabel>Commission</RailLabel>
          <ul className="m-0 list-none p-0">
            {s.lines.map((line) => (
              <StatementLine
                key={`${line.member.id}-${line.kind}`}
                line={line}
                currency={s.currency}
                canOverride={s.canOverrideAttribution}
              />
            ))}
          </ul>
        </>
      )}
    </Peek>
  );
}

type AttributionEdit = "grant" | "correct" | "revoke";

const attributionTitle: Record<AttributionEdit, string> = {
  grant: "Grant attribution exception",
  correct: "Correct exception reason",
  revoke: "Revoke attribution exception",
};

function StatementLine({
  line,
  currency,
  canOverride,
}: {
  line: Line;
  currency: string;
  canOverride: boolean;
}) {
  const [edit, setEdit] = useState<{
    kind: AttributionEdit;
    decision: Line["attributionException"];
  } | null>(null);
  const [historyOpen, setHistoryOpen] = useState(false);
  const decision = line.attributionException;
  const mayEdit = canOverride && line.kind === "rep";
  const open = (kind: AttributionEdit) => setEdit({ kind, decision });

  return (
    <li className="py-1.5 text-sm">
      <div className="flex items-start gap-2 text-muted">
        <Avatar name={line.member.name} size="sm" title={false} />
        <span className="min-w-0 flex-1 wrap-anywhere">
          <b className="font-medium text-ink">{line.member.name}</b>{" "}
          {line.kind === "referrer" ? "referred" : "rep"} ·{" "}
          {line.attributed ? pct(line.basisPoints) : (line.note ?? "not attributed")}
        </span>
        <span className="shrink-0 font-mono text-ink tabular-nums">
          {amount(line.amountMinor, currency)}
        </span>
      </div>
      {decision && (
        <div className="mt-2 rounded-[14px] bg-tint px-3 py-2">
          <p className="m-0 font-semibold">{attributionStatus(decision)}</p>
          <AttributionRecord decision={decision} />
        </div>
      )}
      {mayEdit && (
        <>
          {(decision?.action === "grant" || !line.attributed) && (
            <div className="mt-2 flex flex-wrap gap-2">
              {decision?.action === "grant" ? (
                <>
                  <Button onClick={() => open("correct")}>{attributionTitle.correct}</Button>
                  <Button onClick={() => open("revoke")}>Revoke exception</Button>
                </>
              ) : (
                <Button onClick={() => open("grant")}>{attributionTitle.grant}</Button>
              )}
            </div>
          )}
          {decision && (
            <details
              className="mt-2"
              open={historyOpen}
              onToggle={(event) => setHistoryOpen(event.currentTarget.open)}
            >
              <summary className="cursor-pointer rounded-lg font-medium">Exception history</summary>
              {historyOpen && (
                <AttributionHistory dealId={line.deal.id} memberId={line.member.id} />
              )}
            </details>
          )}
          {edit && (
            <AttributionDialog
              line={line}
              kind={edit.kind}
              decision={edit.decision}
              onClose={() => setEdit(null)}
            />
          )}
        </>
      )}
    </li>
  );
}

function attributionStatus(decision: AttributionDecision) {
  if (decision.applied) {
    return "Attribution exception applied";
  }
  return decision.action === "revoke"
    ? "Attribution exception revoked"
    : "Attribution exception granted · regular attribution applies";
}

const attributionTime = new Intl.DateTimeFormat("en-GB", {
  dateStyle: "medium",
  timeStyle: "short",
  timeZone: "UTC",
});

function AttributionRecord({ decision }: { decision: Omit<AttributionDecision, "applied"> }) {
  return (
    <>
      <p className="m-0 text-muted">
        {decision.owner.name || "Former owner"} ·{" "}
        <time dateTime={decision.recordedAt}>
          {attributionTime.format(new Date(decision.recordedAt))} UTC
        </time>
      </p>
      <p className="m-0 mt-1 wrap-anywhere whitespace-pre-wrap">{decision.reason}</p>
    </>
  );
}

function AttributionHistory({ dealId, memberId }: { dealId: string; memberId: string }) {
  const history = useQuery(
    orpc.commission.attributionHistory.queryOptions({ input: { dealId, memberId } }),
  );
  if (history.isPending) {
    return (
      <p role="status" className="mb-0 text-muted">
        Loading exception history…
      </p>
    );
  }
  if (history.isError) {
    return (
      <div className="mt-2 flex flex-wrap items-center gap-2 text-muted">
        Couldn’t load exception history.
        <Button onClick={() => void history.refetch()}>Try again</Button>
      </div>
    );
  }
  const { decisions } = history.data;
  return (
    <ol className="m-0 mt-2 flex list-none flex-col gap-2 p-0">
      {decisions.map((decision, index) => (
        <li key={decision.id} className="rounded-[14px] bg-tint px-3 py-2">
          <p className="m-0 font-semibold">
            {decision.action === "revoke"
              ? "Revoked"
              : decisions[index + 1]?.action === "grant"
                ? "Reason corrected"
                : "Granted"}
          </p>
          <AttributionRecord decision={decision} />
        </li>
      ))}
    </ol>
  );
}

function AttributionDialog({
  line,
  kind,
  decision,
  onClose,
}: {
  line: Line;
  kind: AttributionEdit;
  decision: Line["attributionException"];
  onClose: () => void;
}) {
  const queryClient = useQueryClient();
  const [reason, setReason] = useState(kind === "correct" ? (decision?.reason ?? "") : "");
  const [outdated, setOutdated] = useState(false);
  return (
    <FormDialog
      title={attributionTitle[kind]}
      sub={`${line.member.name} · ${line.deal.title}. The decision applies to this rep’s commission on all payments for the deal.`}
      submit={
        kind === "correct"
          ? "Save correction"
          : kind === "revoke"
            ? "Revoke exception"
            : "Grant exception"
      }
      tone={kind === "revoke" ? "danger" : "primary"}
      busy={outdated}
      onClose={onClose}
      onSubmit={async () => {
        const trimmed = reason.trim();
        if (!trimmed || trimmed.length > 500) {
          return "Enter a reason between 1 and 500 characters.";
        }
        try {
          await client.commission.setAttributionException({
            dealId: line.deal.id,
            memberId: line.member.id,
            action: kind === "revoke" ? "revoke" : "grant",
            reason: trimmed,
            expectedId: decision?.id ?? null,
          });
        } catch (error) {
          if (error instanceof ORPCError && error.code === "CONFLICT") {
            setOutdated(true);
            await queryClient.invalidateQueries({ queryKey: orpc.commission.key() });
            return "The exception changed while you were editing. Close this dialog to review the latest decision.";
          }
          return messageOf(error, "Couldn’t record the attribution decision.");
        }
        await queryClient.invalidateQueries({ queryKey: orpc.commission.key() });
        toast({ message: "Attribution decision recorded" });
        onClose();
        return null;
      }}
    >
      <label className="flex min-w-0 flex-col gap-1.5 text-sm text-muted">
        Reason
        <textarea
          value={reason}
          onChange={(event) => setReason(event.target.value)}
          rows={4}
          required
          className="bw-input resize-y"
        />
      </label>
    </FormDialog>
  );
}

interface TierDraft {
  upTo: string;
  percent: string;
}

/** Sets a member's pay rule from a day: tiers by deal value, the window and the referrer share. */
function RuleDialog({
  member,
  from,
  rules,
  onClose,
}: {
  member?: string;
  from?: Rule;
  rules: ReadonlyArray<Rule>;
  onClose: () => void;
}) {
  const queryClient = useQueryClient();
  const team = useQuery({ ...orpc.member.list.queryOptions(), staleTime: 60_000 });
  const currency = from?.currency ?? rules[0]?.currency ?? "USD";
  const [memberId, setMemberId] = useState<string | null>(member ?? null);
  const [startsOn, setStartsOn] = useState(todayIso());
  const [tiers, setTiers] = useState<Array<TierDraft>>(
    from?.tiers.map((tier) => ({
      upTo: tier.upToMinor === null ? "" : toMajorText(tier.upToMinor, currency),
      percent: String(tier.basisPoints / 100),
    })) ?? [{ upTo: "", percent: "10" }],
  );
  const [days, setDays] = useState(from?.attributionDays ? String(from.attributionDays) : "");
  const [referrer, setReferrer] = useState(from ? String(from.referrerBasisPoints / 100) : "0");
  const [note, setNote] = useState("");
  const setTier = (index: number, patch: Partial<TierDraft>) =>
    setTiers((current) => current.map((one, at) => (at === index ? { ...one, ...patch } : one)));
  return (
    <FormDialog
      title="Set a pay rule"
      sub={`A share of net receipts by deal value in ${currency}. Their current rule ends the day before this one starts.`}
      submit="Set rule"
      onClose={onClose}
      onSubmit={async () => {
        if (!memberId) {
          return "Choose who the rule is for.";
        }
        const parsed = tiers.map((tier, index) => ({
          upToMinor:
            index === tiers.length - 1 || !tier.upTo.trim() ? null : toMinor(tier.upTo, currency),
          basisPoints: basis(tier.percent),
        }));
        if (parsed.some((tier) => tier.basisPoints === null)) {
          return "Write each share as a percentage from 0 to 100.";
        }
        if (parsed.slice(0, -1).some((tier) => tier.upToMinor === null)) {
          return "Every tier but the last needs the value it goes up to.";
        }
        const referrerBasis = basis(referrer || "0");
        if (referrerBasis === null) {
          return "Write the referrer share as a percentage from 0 to 100.";
        }
        try {
          await client.commission.setRule({
            memberId,
            startsOn,
            tiers: parsed.map((tier) => ({
              upToMinor: tier.upToMinor,
              basisPoints: tier.basisPoints ?? 0,
            })),
            attributionDays: days.trim() ? Number(days) : null,
            referrerBasisPoints: referrerBasis,
            note,
          });
          void queryClient.invalidateQueries({ queryKey: orpc.commission.key() });
          toast({ message: "Pay rule set" });
          onClose();
          return null;
        } catch (error) {
          return messageOf(error, "Couldn't set the rule.");
        }
      }}
    >
      <ChoiceField
        label="Who"
        value={memberId}
        placeholder="Choose someone…"
        options={(team.data ?? []).map((one) => ({ value: one.id, label: one.name }))}
        onChange={setMemberId}
      />
      <TextField label="Starts on" type="date" value={startsOn} onChange={setStartsOn} required />
      <fieldset className="m-0 flex flex-col gap-2 border-0 p-0">
        <legend className="mb-1.5 p-0 text-sm text-muted">Tiers</legend>
        {tiers.map((tier, index) => {
          const last = index === tiers.length - 1;
          return (
            // Tiers are positional: the draft has no ids.
            <div key={index} className="flex items-end gap-2">
              <TextField
                label="Share %"
                value={tier.percent}
                onChange={(value) => setTier(index, { percent: value })}
                inputMode="decimal"
                className="w-24"
              />
              <TextField
                label={last ? "Up to (any value above)" : "Up to"}
                value={last ? "" : tier.upTo}
                disabled={last}
                placeholder={last ? "any" : "10000"}
                onChange={(value) => setTier(index, { upTo: value })}
                inputMode="decimal"
                className="flex-1"
              />
              {tiers.length > 1 && (
                <IconButton
                  icon="x"
                  label="Remove tier"
                  onClick={() => setTiers((current) => current.filter((_, at) => at !== index))}
                />
              )}
            </div>
          );
        })}
        {tiers.length < 10 && (
          <span>
            <Button
              tone="quiet"
              icon="plus"
              onClick={() =>
                setTiers((current) => [
                  ...current.slice(0, -1),
                  { upTo: current.at(-1)?.upTo ?? "", percent: current.at(-1)?.percent ?? "10" },
                  { upTo: "", percent: current.at(-1)?.percent ?? "10" },
                ])
              }
            >
              Add a tier
            </Button>
          </span>
        )}
      </fieldset>
      <div className="grid grid-cols-2 gap-3">
        <TextField
          label="Attribution window, days"
          value={days}
          onChange={setDays}
          inputMode="numeric"
          placeholder="Any time"
          hint="Their own touch must fall within it."
        />
        <TextField
          label="Referrer share %"
          value={referrer}
          onChange={setReferrer}
          inputMode="decimal"
        />
      </div>
      <TextField label="Note" value={note} onChange={setNote} maxLength={500} />
    </FormDialog>
  );
}
