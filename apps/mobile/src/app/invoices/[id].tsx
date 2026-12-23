import { openURL } from "expo-linking";
import { useLocalSearchParams } from "expo-router";
import { useCallback, useEffect, useState } from "react";
import { ActivityIndicator, AppState, Pressable, StyleSheet, Text, View } from "react-native";

import { Button } from "@/components/button";
import { Field } from "@/components/field";
import { Glass } from "@/components/glass";
import { Icon } from "@/components/icon";
import { InvoicePill } from "@/components/invoice-pill";
import { PrintButton } from "@/components/print-button";
import { Screen } from "@/components/screen";
import type { ApiClient } from "@/lib/api";
import { describeError } from "@/lib/api";
import { formatDay } from "@/lib/deals";
import { useLiveQuery } from "@/lib/live-query";
import { formatAmount, invoiceLabel, methodWords, minorDigits, toMinor } from "@/lib/money";
import { useSession } from "@/lib/session";
import { useBrand } from "@/lib/brand";
import { themed, usePalette } from "@/lib/theme";

const methodByName = new Map<string, string>(Object.entries(methodWords));
const methodWord = (method: string) => methodByName.get(method) ?? method;

type PortalInvoicePage = Awaited<ReturnType<ApiClient["portal"]["invoice"]>>;

const checkoutWords = {
  pending: "Payment pending",
  failed: "Payment failed",
  paid: "Payment confirmed",
  partly_refunded: "Payment partly refunded",
  refunded: "Payment refunded",
} satisfies Record<NonNullable<PortalInvoicePage["checkout"]["status"]>, string>;

/** One invoice in the portal: what it is for, what has been paid and what is still owed. */
export default function PortalInvoiceScreen() {
  const styles = useStyles();
  const { accent } = useBrand();
  const { id } = useLocalSearchParams<{ id: string }>();
  const page = useLiveQuery(useCallback((api: ApiClient) => api.portal.invoice({ id }), [id]));
  const invoice = page.data;
  const { reload } = page;
  const pending = invoice?.checkout.status === "pending";
  useEffect(() => {
    let interval: ReturnType<typeof setInterval> | undefined;
    let timeout: ReturnType<typeof setTimeout> | undefined;
    const stop = () => {
      clearInterval(interval);
      clearTimeout(timeout);
    };
    const poll = () => {
      if (pending) {
        interval = setInterval(reload, 2000);
        timeout = setTimeout(stop, 30_000);
      }
    };
    poll();
    const appState = AppState.addEventListener("change", (state) => {
      stop();
      if (state === "active") {
        reload();
        poll();
      }
    });
    return () => {
      stop();
      appState.remove();
    };
  }, [pending, reload]);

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
        <Details key={invoice.id} invoice={invoice} reload={reload} />
      ) : (
        <Glass radius={28} style={styles.loading}>
          <ActivityIndicator color={accent} />
        </Glass>
      )}
    </Screen>
  );
}

function Details({ invoice, reload }: { invoice: PortalInvoicePage; reload: () => void }) {
  const styles = useStyles();
  const colors = usePalette();
  const { api } = useSession();
  const [receiptError, setReceiptError] = useState<string | null>(null);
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

      <InvoiceCheckout invoice={invoice} reload={reload} />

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
                  {one.refundedMinor > 0 && (
                    <Text style={styles.lineSub}>{money(one.refundedMinor)} refunded</Text>
                  )}
                  {one.customerCreditMinor > 0 && (
                    <Text style={styles.lineSub}>
                      {money(one.customerCreditMinor)} held as customer credit
                    </Text>
                  )}
                </View>
                {one.receiptUrl && (
                  <Pressable
                    accessibilityRole="link"
                    hitSlop={6}
                    style={styles.receipt}
                    onPress={() => {
                      setReceiptError(null);
                      void openURL(one.receiptUrl!).catch(() =>
                        setReceiptError("Could not open the receipt."),
                      );
                    }}
                  >
                    <Text style={styles.receiptText}>View receipt</Text>
                  </Pressable>
                )}
              </View>
            ))}
          </Glass>
          {receiptError && (
            <Text style={styles.error} accessibilityLiveRegion="polite">
              {receiptError}
            </Text>
          )}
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

function InvoiceCheckout({ invoice, reload }: { invoice: PortalInvoicePage; reload: () => void }) {
  const styles = useStyles();
  const { api } = useSession();
  const { checkout, currency, dueMinor, id } = invoice;
  const [partial, setPartial] = useState(false);
  const [amount, setAmount] = useState("");
  const [amountError, setAmountError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  if (!checkout.status && !checkout.canPay && !checkout.canResume) {
    return null;
  }
  const money = (minor: number) => formatAmount(minor, currency);
  const editAmount = checkout.canPay && partial;
  const pay = async () => {
    if (!api || busy) {
      return;
    }
    let amountMinor: number | undefined;
    if (editAmount) {
      const text = amount.trim().replace(",", ".");
      const minor =
        /^\d+(?:\.\d+)?$/.test(text) && (text.split(".")[1]?.length ?? 0) <= minorDigits(currency)
          ? toMinor(text, currency)
          : null;
      if (minor === null || minor <= 0 || minor > dueMinor) {
        setAmountError(`Enter an amount in ${currency} up to ${money(dueMinor)}.`);
        return;
      }
      amountMinor = minor;
    }
    setBusy(true);
    setError(null);
    try {
      const { url } = await api.portal.pay({ id, amountMinor });
      if (url) {
        await openURL(url);
      }
    } catch (error_) {
      setError(describeError(error_));
    } finally {
      reload();
      setBusy(false);
    }
  };
  return (
    <Glass radius={28} style={styles.checkout}>
      <Text style={styles.checkoutTitle}>Online payment</Text>
      {checkout.status && (
        <Text style={styles.lineTitle} accessibilityLiveRegion="polite">
          {checkoutWords[checkout.status]}
          {checkout.amountMinor !== null && ` · ${money(checkout.amountMinor)}`}
        </Text>
      )}
      {editAmount && (
        <Field
          label={`Amount (${currency})`}
          inputMode="decimal"
          value={amount}
          editable={!busy}
          error={amountError}
          onChangeText={(value) => {
            setAmount(value);
            setAmountError(null);
            setError(null);
          }}
        />
      )}
      {(checkout.canPay || checkout.canResume) && (
        <Button
          label={
            checkout.canResume
              ? "Resume payment"
              : editAmount
                ? "Continue to Stripe"
                : `Pay ${money(dueMinor)}`
          }
          busy={busy}
          disabled={!api}
          onPress={() => void pay()}
        />
      )}
      {checkout.canPay && (
        <Button
          variant="glass"
          label={editAmount ? "Pay full balance" : "Pay a partial amount"}
          disabled={busy}
          onPress={() => {
            setPartial(!partial);
            setAmountError(null);
            setError(null);
          }}
        />
      )}
      {error && (
        <Text style={styles.error} accessibilityLiveRegion="polite">
          {error}
        </Text>
      )}
    </Glass>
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
    checkout: { paddingHorizontal: 18, paddingVertical: 16, gap: 10 },
    checkoutTitle: { fontSize: 17, fontWeight: "600", color: colors.ink },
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
    receipt: { minHeight: 44, justifyContent: "center" },
    receiptText: {
      fontSize: 14,
      fontWeight: "600",
      color: colors.ink,
      textDecorationLine: "underline",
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
