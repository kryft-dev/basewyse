import { router, useLocalSearchParams } from "expo-router";
import { useCallback, useState } from "react";
import { ActivityIndicator, StyleSheet, Text, View } from "react-native";

import { Button } from "@/components/button";
import { Glass } from "@/components/glass";
import { Icon } from "@/components/icon";
import { InvoicePill } from "@/components/invoice-pill";
import { confirmInvoiceSend } from "@/components/invoice-send-confirmation";
import { PrintButton } from "@/components/print-button";
import { Screen } from "@/components/screen";
import { when } from "@/components/task-row";
import { describeError } from "@/lib/api";
import type { ApiClient } from "@/lib/api";
import { formatDay } from "@/lib/deals";
import { createInvoiceAction, invoiceReview, sendReviewedInvoice } from "@/lib/invoice-send";
import { useLiveQuery } from "@/lib/live-query";
import { formatAmount, invoiceLabel, methodWords } from "@/lib/money";
import type { InvoicePage } from "@/lib/money";
import { useSession } from "@/lib/session";
import { themed, usePalette } from "@/lib/theme";

/** One invoice: what it comes to, what is paid and owed, its lines and payments. Live. */
export default function InvoiceScreen() {
  const styles = useStyles();
  const colors = usePalette();
  const { id, sendFailed } = useLocalSearchParams<{ id: string; sendFailed?: string }>();
  const page = useLiveQuery(useCallback((api: ApiClient) => api.invoice.get({ id }), [id]));
  const invoice = page.data;

  return (
    <Screen
      title={invoice ? invoiceLabel(invoice) : "Invoice"}
      overline={invoice ? invoice.company.name : undefined}
      back
      refreshing={page.refreshing}
      onRefresh={() => void page.refresh()}
    >
      {page.error ? <Text style={styles.error}>{page.error}</Text> : null}
      {invoice ? (
        <Details invoice={invoice} reload={page.reload} sendFailed={sendFailed === "1"} />
      ) : (
        <Glass radius={28} style={styles.loading}>
          <ActivityIndicator color={colors.accent} />
        </Glass>
      )}
    </Screen>
  );
}

function Details({
  invoice,
  reload,
  sendFailed,
}: {
  invoice: InvoicePage;
  reload: () => void;
  sendFailed: boolean;
}) {
  const styles = useStyles();
  const colors = usePalette();
  const { api, can } = useSession();
  const money = (minor: number) => formatAmount(minor, invoice.currency);
  const open = invoice.state === "sent" || invoice.state === "partly_paid";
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
        {invoice.state !== "draft" && invoice.state !== "void" ? (
          <>
            <Total label="Paid" value={money(invoice.paidMinor)} />
            <Total label="Owed" value={money(invoice.dueMinor)} hot={invoice.overdue} />
          </>
        ) : null}
      </Glass>

      {open && can("payment.record") ? (
        <Button
          label="Record a payment"
          icon={<Icon name="check" size={20} strokeWidth={2.2} />}
          onPress={() => router.push({ pathname: "/money/pay", params: { id: invoice.id } })}
        />
      ) : null}
      {invoice.state === "draft" && can("invoice.send") ? (
        <SendDraft key={invoice.id} invoice={invoice} reload={reload} sendFailed={sendFailed} />
      ) : null}
      {invoice.voidReason ? <Text style={styles.meta}>Voided: {invoice.voidReason}</Text> : null}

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
          <Text style={styles.groupTitle}>Payments · {invoice.payments.length}</Text>
          <Glass radius={26} style={styles.list}>
            {invoice.payments.map((one, index) => (
              <View key={one.id} style={[styles.line, index > 0 ? styles.rule : null]}>
                <View style={styles.paid}>
                  <Icon name="check" size={15} strokeWidth={2.4} color={colors.good} />
                </View>
                <View style={styles.lineText}>
                  <Text style={styles.lineTitle}>
                    {money(one.amountMinor)} · {methodWords[one.method]}
                  </Text>
                  <Text style={styles.lineSub} numberOfLines={2}>
                    {formatDay(one.receivedOn)}
                    {one.reference ? ` · ${one.reference}` : ""} · {one.recordedBy.name},{" "}
                    {when(one.createdAt)}
                  </Text>
                </View>
              </View>
            ))}
          </Glass>
        </View>
      ) : null}
      {invoice.notes ? <Text style={styles.notes}>{invoice.notes}</Text> : null}
      {api ? <PrintButton ask={() => api.invoice.printLink({ id: invoice.id })} /> : null}
    </>
  );
}

function SendDraft({
  invoice,
  reload,
  sendFailed,
}: {
  invoice: InvoicePage;
  reload: () => void;
  sendFailed: boolean;
}) {
  const styles = useStyles();
  const { api } = useSession();
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(
    sendFailed ? "The send could not be confirmed. Review the draft and try again." : null,
  );
  const [run] = useState(createInvoiceAction);
  const send = async () => {
    if (!api) {
      return;
    }
    const review = invoiceReview(invoice);
    try {
      await run(
        async () => {
          setBusy(true);
          setError(null);
          await sendReviewedInvoice(api.invoice, invoice.id, review);
          reload();
        },
        () => confirmInvoiceSend(review),
      );
    } catch (error_) {
      reload();
      setError(describeError(error_));
      setBusy(false);
    }
  };
  return (
    <>
      <Button
        label="Send invoice"
        busy={busy}
        disabled={invoice.totalMinor <= 0}
        icon={<Icon name="arrow" size={20} />}
        onPress={() => void send()}
      />
      {error ? (
        <Text style={styles.error} accessibilityLiveRegion="polite">
          {error}
        </Text>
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
