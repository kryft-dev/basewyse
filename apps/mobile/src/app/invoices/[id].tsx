import { useLocalSearchParams } from "expo-router";
import { useCallback } from "react";
import { ActivityIndicator, StyleSheet, Text, View } from "react-native";

import { Glass } from "@/components/glass";
import { Icon } from "@/components/icon";
import { InvoicePill } from "@/components/invoice-pill";
import { PrintButton } from "@/components/print-button";
import { Screen } from "@/components/screen";
import type { ApiClient } from "@/lib/api";
import { formatDay } from "@/lib/deals";
import { useLiveQuery } from "@/lib/live-query";
import { formatAmount, invoiceLabel, methodWords } from "@/lib/money";
import { useSession } from "@/lib/session";
import { useBrand } from "@/lib/brand";
import { themed, usePalette } from "@/lib/theme";

const methodByName = new Map<string, string>(Object.entries(methodWords));
const methodWord = (method: string) => methodByName.get(method) ?? method;

type PortalInvoicePage = Awaited<ReturnType<ApiClient["portal"]["invoice"]>>;

/** One invoice in the portal: what it is for, what has been paid and what is still owed. */
export default function PortalInvoiceScreen() {
  const styles = useStyles();
  const { accent } = useBrand();
  const { id } = useLocalSearchParams<{ id: string }>();
  const page = useLiveQuery(useCallback((api: ApiClient) => api.portal.invoice({ id }), [id]));
  const invoice = page.data;

  return (
    <Screen
      title={invoice ? invoiceLabel(invoice) : "Invoice"}
      overline={invoice ? `From ${invoice.from}` : undefined}
      back
      refreshing={page.refreshing}
      onRefresh={() => void page.refresh()}
    >
      {page.error ? <Text style={styles.error}>{page.error}</Text> : null}
      {invoice ? (
        <Details invoice={invoice} />
      ) : (
        <Glass radius={28} style={styles.loading}>
          <ActivityIndicator color={accent} />
        </Glass>
      )}
    </Screen>
  );
}

function Details({ invoice }: { invoice: PortalInvoicePage }) {
  const styles = useStyles();
  const colors = usePalette();
  const { api } = useSession();
  const money = (minor: number) => formatAmount(minor, invoice.currency);
  const dates = [
    invoice.issuedOn ? `Issued ${formatDay(invoice.issuedOn)}` : null,
    invoice.dueOn ? `${invoice.overdue ? "Was due" : "Due"} ${formatDay(invoice.dueOn)}` : null,
    invoice.project ? invoice.project.name : null,
  ].filter(Boolean);

  return (
    <>
      <View style={styles.head}>
        <InvoicePill invoice={invoice} />
        <Text style={[styles.meta, invoice.overdue ? styles.hot : null]} numberOfLines={2}>
          {dates.join(" · ")}
        </Text>
      </View>

      <Glass radius={28} style={styles.totals}>
        <Total label="Total" value={money(invoice.totalMinor)} />
        <Total label="Paid" value={money(invoice.paidMinor)} />
        <Total
          label="To pay"
          value={money(invoice.state === "void" ? 0 : invoice.dueMinor)}
          hot={invoice.overdue}
        />
      </Glass>

      <View style={styles.group}>
        <Text style={styles.groupTitle}>Lines</Text>
        <Glass radius={26} style={styles.list}>
          {invoice.lines.map((line, index) => (
            <View key={line.id} style={[styles.line, index > 0 ? styles.rule : null]}>
              <View style={styles.lineText}>
                <Text style={styles.lineTitle}>{line.description}</Text>
                <Text style={styles.lineSub}>
                  {line.quantity} × {money(line.unitPriceMinor)}
                </Text>
              </View>
              <Text style={styles.lineAmount}>{money(line.amountMinor)}</Text>
            </View>
          ))}
        </Glass>
      </View>

      {invoice.payments.length > 0 ? (
        <View style={styles.group}>
          <Text style={styles.groupTitle}>Payments received</Text>
          <Glass radius={26} style={styles.list}>
            {invoice.payments.map((one, index) => (
              <View key={one.id} style={[styles.line, index > 0 ? styles.rule : null]}>
                <View style={styles.paid}>
                  <Icon name="check" size={15} strokeWidth={2.4} color={colors.good} />
                </View>
                <View style={styles.lineText}>
                  <Text style={styles.lineTitle}>{money(one.amountMinor)}</Text>
                  <Text style={styles.lineSub}>
                    {formatDay(one.receivedOn)} · {methodWord(one.method)}
                  </Text>
                </View>
              </View>
            ))}
          </Glass>
        </View>
      ) : null}
      {invoice.notes ? <Text style={styles.notes}>{invoice.notes}</Text> : null}
      {api ? (
        <PrintButton
          browserPath={`/portal/invoices/${invoice.id}`}
          ask={() => api.portal.printLink({ id: invoice.id })}
        />
      ) : null}
    </>
  );
}

function Total({ label, value, hot }: { label: string; value: string; hot?: boolean }) {
  const styles = useStyles();
  return (
    <View style={styles.total}>
      <Text style={styles.totalLabel}>{label}</Text>
      <Text
        style={[styles.totalValue, hot ? styles.hot : null]}
        adjustsFontSizeToFit
        numberOfLines={1}
      >
        {value}
      </Text>
    </View>
  );
}

const useStyles = themed((colors) =>
  StyleSheet.create({
    error: { fontSize: 14, color: colors.bad },
    loading: { paddingVertical: 36, alignItems: "center" },
    head: { flexDirection: "row", alignItems: "center", gap: 10, marginTop: -6 },
    meta: { flex: 1, fontSize: 14, color: colors.muted },
    hot: { color: colors.bad, fontWeight: "600" },
    totals: { flexDirection: "row", paddingHorizontal: 18, paddingVertical: 16, gap: 12 },
    total: { flex: 1, gap: 4 },
    totalLabel: { fontSize: 13, fontWeight: "600", color: colors.muted },
    totalValue: {
      fontSize: 20,
      fontWeight: "700",
      color: colors.ink,
      letterSpacing: -0.3,
      fontVariant: ["tabular-nums"],
    },
    group: { gap: 8 },
    groupTitle: { fontSize: 17, fontWeight: "600", color: colors.ink, paddingHorizontal: 6 },
    list: { overflow: "hidden" },
    line: {
      flexDirection: "row",
      alignItems: "center",
      gap: 12,
      paddingHorizontal: 18,
      paddingVertical: 14,
    },
    rule: { borderTopWidth: StyleSheet.hairlineWidth, borderTopColor: colors.hairline },
    lineText: { flex: 1, gap: 2 },
    lineTitle: { fontSize: 15, fontWeight: "600", color: colors.ink },
    lineSub: { fontSize: 13, color: colors.muted, fontVariant: ["tabular-nums"] },
    lineAmount: {
      fontSize: 15,
      fontWeight: "700",
      color: colors.ink,
      fontVariant: ["tabular-nums"],
    },
    paid: {
      width: 30,
      height: 30,
      borderRadius: 15,
      alignItems: "center",
      justifyContent: "center",
      backgroundColor: colors.goodTint(0.16),
    },
    notes: { fontSize: 14, lineHeight: 20, color: colors.muted, paddingHorizontal: 6 },
  }),
);
