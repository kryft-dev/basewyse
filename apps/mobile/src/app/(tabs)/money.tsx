import { router } from "expo-router";
import { useCallback, useState } from "react";
import type { ReactNode } from "react";
import { ActivityIndicator, Pressable, StyleSheet, Text, View } from "react-native";

import { Button } from "@/components/button";
import { Glass } from "@/components/glass";
import { Icon } from "@/components/icon";
import { InvoicePill } from "@/components/invoice-pill";
import { Screen } from "@/components/screen";
import type { ApiClient } from "@/lib/api";
import { formatDay } from "@/lib/deals";
import { useLiveQuery } from "@/lib/live-query";
import { formatAmount, formatAmounts, invoiceLabel } from "@/lib/money";
import type { Invoice } from "@/lib/money";
import { useSession } from "@/lib/session";
import { shadow, themed, usePalette } from "@/lib/theme";

const FILTERS = [
  { value: "all", label: "All" },
  { value: "open", label: "Open" },
  { value: "overdue", label: "Overdue" },
  { value: "paid", label: "Paid" },
  { value: "draft", label: "Drafts" },
] as const;
type Filter = (typeof FILTERS)[number]["value"];

function matches(invoice: Invoice, filter: Filter) {
  if (filter === "all") {
    return true;
  }
  if (filter === "open") {
    return invoice.state === "sent" || invoice.state === "partly_paid";
  }
  if (filter === "overdue") {
    return invoice.overdue;
  }
  return invoice.state === filter;
}

const SEGMENTS = [
  { value: "overview", label: "Overview", needs: ["reports.financial.view"] },
  { value: "invoices", label: "Invoices", needs: ["invoice.view.all"] },
  { value: "expenses", label: "Expenses", needs: ["expense.submit.own", "expense.view.own"] },
] as const;
type Segment = (typeof SEGMENTS)[number]["value"];

/**
 * Finance (CONTEXT.md: Ledger): on the phone, the overview, the invoices and expenses; the
 * statements and the ledger itself are on the web. Each part shows to the members whose roles
 * reach it; live over the socket.
 */
export default function Finance() {
  const styles = useStyles();
  const { workspace, can } = useSession();
  const segments = SEGMENTS.filter((one) => one.needs.some((need) => can(need)));
  const [segment, setSegment] = useState<Segment | null>(null);
  const shown = segments.find((one) => one.value === segment)?.value ?? segments[0]?.value;
  if (workspace && !shown) {
    return (
      <Screen title="Finance">
        <Glass radius={28} style={styles.empty}>
          <Text style={styles.emptyTitle}>Finance is not in your roles</Text>
          <Text style={styles.emptyText}>
            Invoices, expenses and the figures are kept to the people whose roles handle money.
          </Text>
        </Glass>
      </Screen>
    );
  }
  const switcher =
    segments.length > 1 ? (
      <Glass radius={22} style={styles.filters}>
        {segments.map((one) => {
          const selected = shown === one.value;
          return (
            <Pressable
              key={one.value}
              accessibilityRole="tab"
              accessibilityState={{ selected }}
              onPress={() => setSegment(one.value)}
              style={[styles.filter, selected ? styles.filterOn : null]}
            >
              <Text style={[styles.filterText, selected ? styles.filterTextOn : null]}>
                {one.label}
              </Text>
            </Pressable>
          );
        })}
      </Glass>
    ) : null;
  if (shown === "overview") {
    return <Overview switcher={switcher} />;
  }
  if (shown === "expenses") {
    return <Expenses switcher={switcher} />;
  }
  return <MoneyForTheBooks switcher={switcher} />;
}

function MoneyForTheBooks({ switcher }: { switcher: ReactNode }) {
  const styles = useStyles();
  const colors = usePalette();
  const { can } = useSession();
  const [filter, setFilter] = useState<Filter>("all");
  // The newest hundred the filter shows, filtered on the server (docs/api.md, `invoice.list`).
  const loadMoney = useCallback(
    async (api: ApiClient) => ({
      summary: await api.money.summary(),
      invoices: (
        await api.invoice.list({ limit: 100, state: filter === "all" ? undefined : filter })
      ).invoices,
    }),
    [filter],
  );
  const money = useLiveQuery(loadMoney);
  const summary = money.data?.summary;
  const invoices = money.data?.invoices ?? [];
  const shown = invoices.filter((one) => matches(one, filter));

  return (
    <Screen title="Finance" refreshing={money.refreshing} onRefresh={() => void money.refresh()}>
      {switcher}
      {money.error ? <Text style={styles.error}>{money.error}</Text> : null}
      {!summary ? (
        <Glass radius={28} style={styles.empty}>
          <ActivityIndicator color={colors.accent} />
        </Glass>
      ) : (
        <>
          <View style={styles.figures}>
            <Figure label="Invoiced this month" value={formatAmounts(summary.invoicedThisMonth)} />
            <Figure label="Paid this month" value={formatAmounts(summary.paidThisMonth)} />
          </View>
          <Pressable
            accessibilityRole="button"
            accessibilityLabel={`Owed to you: ${formatAmounts(summary.owed)}${summary.overdueCount > 0 ? `, ${formatAmounts(summary.overdue)} overdue` : ""}`}
            accessibilityHint="Shows the overdue invoices"
            disabled={summary.overdueCount === 0}
            onPress={() => setFilter("overdue")}
          >
            <Glass
              radius={28}
              style={[styles.owed, summary.overdueCount > 0 ? styles.owedHot : null]}
            >
              <Text style={styles.figureLabel}>Owed to you</Text>
              <Text style={styles.owedValue} adjustsFontSizeToFit numberOfLines={1}>
                {formatAmounts(summary.owed)}
              </Text>
              {summary.overdueCount > 0 ? (
                <View style={styles.overdue}>
                  <Text style={styles.overdueText}>
                    {formatAmounts(summary.overdue)} overdue · {summary.overdueCount}{" "}
                    {summary.overdueCount === 1 ? "invoice" : "invoices"}
                  </Text>
                </View>
              ) : (
                <Text style={styles.quiet}>Nothing overdue</Text>
              )}
            </Glass>
          </Pressable>

          {can("invoice.create") ? (
            <Button
              label="New invoice"
              icon={<Icon name="plus" size={20} strokeWidth={2.2} />}
              onPress={() => router.push("/money/new")}
            />
          ) : null}

          <Glass radius={22} style={styles.filters}>
            {FILTERS.map((one) => {
              const selected = filter === one.value;
              return (
                <Pressable
                  key={one.value}
                  accessibilityRole="tab"
                  accessibilityState={{ selected }}
                  onPress={() => setFilter(one.value)}
                  style={[styles.filter, selected ? styles.filterOn : null]}
                >
                  <Text style={[styles.filterText, selected ? styles.filterTextOn : null]}>
                    {one.label}
                  </Text>
                </Pressable>
              );
            })}
          </Glass>

          {shown.length === 0 ? (
            <Glass radius={28} style={styles.empty}>
              <Text style={styles.emptyTitle}>
                {filter === "all" ? "No invoices yet" : "None here"}
              </Text>
              <Text style={styles.emptyText}>
                {filter === "all"
                  ? "Start one with New invoice. Record payments and follow them from here."
                  : "Try another filter."}
              </Text>
            </Glass>
          ) : (
            <Glass radius={28} style={styles.list}>
              {shown.map((invoice, index) => (
                <InvoiceRow key={invoice.id} invoice={invoice} first={index === 0} />
              ))}
            </Glass>
          )}
        </>
      )}
    </Screen>
  );
}

/** Cash, what is owed both ways, this month's profit and the year's target, in base. */
function Overview({ switcher }: { switcher: ReactNode }) {
  const styles = useStyles();
  const colors = usePalette();
  const load = useCallback((api: ApiClient) => api.report.overview(), []);
  const overview = useLiveQuery(load);
  const o = overview.data;
  const month = o?.months.at(-1);
  return (
    <Screen
      title="Finance"
      refreshing={overview.refreshing}
      onRefresh={() => void overview.refresh()}
    >
      {switcher}
      {overview.error ? <Text style={styles.error}>{overview.error}</Text> : null}
      {!o ? (
        <Glass radius={28} style={styles.empty}>
          <ActivityIndicator color={colors.accent} />
        </Glass>
      ) : (
        <>
          <View style={styles.figures}>
            <Figure label="Cash" value={formatAmount(o.cashTotalMinor, o.baseCurrency, true)} />
            <Figure
              label="Profit this month"
              value={formatAmount(month?.profitMinor ?? 0, o.baseCurrency, true)}
            />
          </View>
          <View style={styles.figures}>
            <Figure
              label="Owed to you"
              value={formatAmount(o.owedToUsMinor, o.baseCurrency, true)}
            />
            <Figure
              label="Owed by you"
              value={formatAmount(o.owedByUsMinor, o.baseCurrency, true)}
            />
          </View>
          {o.overdueMinor > 0 ? (
            <View style={styles.overdue}>
              <Text style={styles.overdueText}>
                {formatAmount(o.overdueMinor, o.baseCurrency, true)} overdue
              </Text>
            </View>
          ) : null}
          <Glass radius={28} style={styles.owed}>
            <Text style={styles.figureLabel}>Revenue against target, {o.target.year}</Text>
            <Text style={styles.owedValue} adjustsFontSizeToFit numberOfLines={1}>
              {formatAmount(o.target.actualMinor, o.target.currency, true)}
            </Text>
            {o.target.targetMinor ? (
              <>
                <View
                  style={styles.track}
                  accessibilityRole="progressbar"
                  accessibilityValue={{
                    min: 0,
                    max: 100,
                    now: Math.min(
                      100,
                      Math.round((o.target.actualMinor / o.target.targetMinor) * 100),
                    ),
                  }}
                >
                  <View
                    style={[
                      styles.fill,
                      {
                        width: `${Math.min(100, (o.target.actualMinor / o.target.targetMinor) * 100)}%`,
                      },
                    ]}
                  />
                </View>
                <Text style={styles.quiet}>
                  of {formatAmount(o.target.targetMinor, o.target.currency, true)} ·{" "}
                  {formatAmount(o.target.neededPerMonthMinor ?? 0, o.target.currency, true)} needed
                  each month
                </Text>
              </>
            ) : (
              <Text style={styles.quiet}>No target set for this year.</Text>
            )}
          </Glass>
          <Glass radius={28} style={styles.list}>
            {o.cash.map((one, index) => (
              <View key={one.id} style={[styles.row, index === 0 ? null : styles.rule]}>
                <View style={styles.rowText}>
                  <Text style={styles.company} numberOfLines={1}>
                    {one.name}
                  </Text>
                  <Text style={styles.note} numberOfLines={1}>
                    {one.path}
                  </Text>
                </View>
                <Text style={styles.amount}>{formatAmount(one.baseMinor, o.baseCurrency)}</Text>
              </View>
            ))}
          </Glass>
        </>
      )}
    </Screen>
  );
}

const expenseWords = {
  submitted: "Waiting",
  approved: "To reimburse",
  reimbursed: "Reimbursed",
  paid: "Paid",
  rejected: "Rejected",
} as const;

/** Claims the member may see, with approving and reimbursing for those whose roles do. */
function Expenses({ switcher }: { switcher: ReactNode }) {
  const styles = useStyles();
  const colors = usePalette();
  const { can, me, api } = useSession();
  const membershipId = me?.membership?.id;
  const load = useCallback((client: ApiClient) => client.expense.list(), []);
  const expenses = useLiveQuery(load);
  const [busy, setBusy] = useState<string | null>(null);
  const act = async (id: string, run: (client: ApiClient) => Promise<{ id: string }>) => {
    if (!api) {
      return;
    }
    setBusy(id);
    try {
      await run(api);
      await expenses.refresh();
    } finally {
      setBusy(null);
    }
  };
  return (
    <Screen
      title="Finance"
      refreshing={expenses.refreshing}
      onRefresh={() => void expenses.refresh()}
    >
      {switcher}
      {expenses.error ? <Text style={styles.error}>{expenses.error}</Text> : null}
      {!expenses.data ? (
        <Glass radius={28} style={styles.empty}>
          <ActivityIndicator color={colors.accent} />
        </Glass>
      ) : expenses.data.length === 0 ? (
        <Glass radius={28} style={styles.empty}>
          <Text style={styles.emptyTitle}>No expenses yet</Text>
          <Text style={styles.emptyText}>Claim one with its receipt on the web.</Text>
        </Glass>
      ) : (
        <Glass radius={28} style={styles.list}>
          {expenses.data.map((one, index) => (
            <View key={one.id} style={[styles.row, index === 0 ? null : styles.rule]}>
              <View style={styles.rowText}>
                <Text style={styles.company} numberOfLines={1}>
                  {one.vendor}
                </Text>
                <Text style={styles.note} numberOfLines={1}>
                  {formatDay(one.spentOn)} · {one.submittedBy.name} · {expenseWords[one.status]}
                </Text>
                {one.status === "submitted" &&
                can("expense.approve") &&
                one.submittedBy.id !== membershipId &&
                one.paidBy?.id !== membershipId ? (
                  <View style={styles.actions}>
                    <Button
                      label="Approve"
                      disabled={busy === one.id}
                      onPress={() => void act(one.id, (api) => api.expense.approve({ id: one.id }))}
                    />
                  </View>
                ) : null}
                {one.status === "approved" && can("expense.pay") ? (
                  <View style={styles.actions}>
                    <Button
                      label="Reimburse"
                      disabled={busy === one.id}
                      onPress={() =>
                        void act(one.id, (api) => api.expense.reimburse({ id: one.id }))
                      }
                    />
                  </View>
                ) : null}
              </View>
              <Text style={styles.amount}>{formatAmount(one.totalMinor, one.currency)}</Text>
            </View>
          ))}
        </Glass>
      )}
    </Screen>
  );
}

function Figure({ label, value }: { label: string; value: string }) {
  const styles = useStyles();
  return (
    <Glass radius={26} style={styles.figure}>
      <Text style={styles.figureLabel} numberOfLines={1}>
        {label}
      </Text>
      <Text style={styles.figureValue} adjustsFontSizeToFit numberOfLines={1}>
        {value}
      </Text>
    </Glass>
  );
}

function InvoiceRow({ invoice, first }: { invoice: Invoice; first: boolean }) {
  const styles = useStyles();
  const colors = usePalette();
  const note =
    invoice.state === "void"
      ? "Voided"
      : invoice.state === "paid"
        ? "Paid in full"
        : invoice.state === "partly_paid"
          ? `${formatAmount(invoice.dueMinor, invoice.currency)} owed`
          : invoice.dueOn
            ? `${invoice.overdue ? "Was due" : "Due"} ${formatDay(invoice.dueOn)}`
            : "No due date";
  return (
    <Pressable
      accessibilityRole="button"
      accessibilityLabel={`${invoiceLabel(invoice)}, ${invoice.company.name}, ${formatAmount(invoice.totalMinor, invoice.currency)}, ${invoice.overdue ? "overdue" : invoice.state.replace("_", " ")}`}
      onPress={() => router.push({ pathname: "/money/[id]", params: { id: invoice.id } })}
      style={({ pressed }) => [
        styles.row,
        first ? null : styles.rule,
        pressed ? styles.pressed : null,
      ]}
    >
      <View style={styles.rowText}>
        <Text style={styles.number}>
          {invoice.number === null ? "Not numbered until sent" : invoiceLabel(invoice)}
        </Text>
        <Text style={styles.company} numberOfLines={1}>
          {invoice.company.name}
        </Text>
        <Text style={[styles.note, invoice.overdue ? styles.noteHot : null]} numberOfLines={1}>
          {note}
        </Text>
      </View>
      <View style={styles.side}>
        <Text style={styles.amount}>{formatAmount(invoice.totalMinor, invoice.currency)}</Text>
        <View style={styles.sideRow}>
          <InvoicePill invoice={invoice} />
          <Icon name="chevron" size={16} strokeWidth={2} color={colors.muted} />
        </View>
      </View>
    </Pressable>
  );
}

const useStyles = themed((colors) =>
  StyleSheet.create({
    error: { fontSize: 14, color: colors.bad },
    figures: { flexDirection: "row", gap: 12 },
    figure: { flex: 1, paddingHorizontal: 18, paddingVertical: 16, gap: 6 },
    figureLabel: { fontSize: 13, fontWeight: "600", color: colors.muted },
    figureValue: {
      fontSize: 24,
      fontWeight: "700",
      color: colors.ink,
      letterSpacing: -0.4,
      fontVariant: ["tabular-nums"],
    },
    owed: { paddingHorizontal: 20, paddingVertical: 18, gap: 8 },
    owedHot: { borderWidth: 1.5, borderColor: colors.badTint(0.45) },
    owedValue: {
      fontSize: 32,
      fontWeight: "700",
      color: colors.ink,
      letterSpacing: -0.6,
      fontVariant: ["tabular-nums"],
    },
    overdue: {
      alignSelf: "flex-start",
      paddingHorizontal: 12,
      height: 28,
      borderRadius: 14,
      justifyContent: "center",
      backgroundColor: colors.badTint(0.14),
    },
    overdueText: { fontSize: 13, fontWeight: "600", color: colors.bad },
    quiet: { fontSize: 13, color: colors.muted },
    filters: { flexDirection: "row", padding: 4, gap: 2 },
    filter: {
      flex: 1,
      height: 36,
      borderRadius: 18,
      alignItems: "center",
      justifyContent: "center",
    },
    filterOn: { backgroundColor: colors.selected, boxShadow: shadow.chip },
    filterText: { fontSize: 13, fontWeight: "600", color: colors.muted },
    filterTextOn: { color: colors.ink },
    list: { overflow: "hidden" },
    row: {
      flexDirection: "row",
      alignItems: "center",
      gap: 12,
      paddingHorizontal: 18,
      paddingVertical: 14,
    },
    rule: { borderTopWidth: StyleSheet.hairlineWidth, borderTopColor: colors.hairline },
    pressed: { backgroundColor: colors.hi(0.5) },
    rowText: { flex: 1, gap: 2 },
    number: { fontSize: 12, fontWeight: "600", color: colors.muted, fontVariant: ["tabular-nums"] },
    company: { fontSize: 16, fontWeight: "600", color: colors.ink },
    note: { fontSize: 13, color: colors.muted },
    noteHot: { color: colors.bad, fontWeight: "600" },
    side: { alignItems: "flex-end", gap: 6 },
    sideRow: { flexDirection: "row", alignItems: "center", gap: 4 },
    amount: { fontSize: 16, fontWeight: "700", color: colors.ink, fontVariant: ["tabular-nums"] },
    track: {
      height: 12,
      borderRadius: 6,
      backgroundColor: colors.fg(0.08),
      overflow: "hidden",
    },
    fill: { height: 12, borderRadius: 6, backgroundColor: colors.ink },
    actions: { flexDirection: "row", gap: 8, marginTop: 8 },
    empty: { paddingVertical: 36, paddingHorizontal: 24, alignItems: "center", gap: 6 },
    emptyTitle: { fontSize: 17, fontWeight: "600", color: colors.ink, textAlign: "center" },
    emptyText: { fontSize: 15, color: colors.muted, textAlign: "center", lineHeight: 21 },
  }),
);
