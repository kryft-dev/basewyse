import { router } from "expo-router";
import { useCallback, useState } from "react";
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
import { colors, shadow } from "@/lib/theme";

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

/**
 * Money (CONTEXT.md): what was invoiced and paid this month, what is owed with the overdue part,
 * and the invoices. For members whose roles see every invoice; live over the socket. The tab is
 * hidden from everyone else, and this says why if they reach it anyway.
 */
export default function Money() {
  const { workspace, can } = useSession();
  if (workspace && !can("invoice.view.all")) {
    return (
      <Screen title="Money">
        <Glass radius={28} style={styles.empty}>
          <Text style={styles.emptyTitle}>Money is not in your roles</Text>
          <Text style={styles.emptyText}>
            Invoices and what clients owe are kept to the people whose roles handle money.
          </Text>
        </Glass>
      </Screen>
    );
  }
  return <MoneyForTheBooks />;
}

function MoneyForTheBooks() {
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
    <Screen title="Money" refreshing={money.refreshing} onRefresh={() => void money.refresh()}>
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

function Figure({ label, value }: { label: string; value: string }) {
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

const styles = StyleSheet.create({
  error: { fontSize: 14, color: colors.accentText },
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
  owedHot: { borderWidth: 1.5, borderColor: "rgba(242,84,45,0.45)" },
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
    backgroundColor: "rgba(242,84,45,0.14)",
  },
  overdueText: { fontSize: 13, fontWeight: "600", color: colors.accentText },
  quiet: { fontSize: 13, color: colors.muted },
  filters: { flexDirection: "row", padding: 4, gap: 2 },
  filter: {
    flex: 1,
    height: 36,
    borderRadius: 18,
    alignItems: "center",
    justifyContent: "center",
  },
  filterOn: { backgroundColor: "#FFFFFF", boxShadow: shadow.chip },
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
  pressed: { backgroundColor: "rgba(255,255,255,0.5)" },
  rowText: { flex: 1, gap: 2 },
  number: { fontSize: 12, fontWeight: "600", color: colors.muted, fontVariant: ["tabular-nums"] },
  company: { fontSize: 16, fontWeight: "600", color: colors.ink },
  note: { fontSize: 13, color: colors.muted },
  noteHot: { color: colors.accentText, fontWeight: "600" },
  side: { alignItems: "flex-end", gap: 6 },
  sideRow: { flexDirection: "row", alignItems: "center", gap: 4 },
  amount: { fontSize: 16, fontWeight: "700", color: colors.ink, fontVariant: ["tabular-nums"] },
  empty: { paddingVertical: 36, paddingHorizontal: 24, alignItems: "center", gap: 6 },
  emptyTitle: { fontSize: 17, fontWeight: "600", color: colors.ink, textAlign: "center" },
  emptyText: { fontSize: 15, color: colors.muted, textAlign: "center", lineHeight: 21 },
});
