import { router, useLocalSearchParams } from "expo-router";
import { useCallback, useRef, useState } from "react";
import { ActivityIndicator, Share, StyleSheet, Text, View } from "react-native";

import { BilledDealField, billedDealLabel } from "@/components/billed-deal";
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
        <Details
          key={invoice.id}
          invoice={invoice}
          reload={page.reload}
          refresh={page.refresh}
          sendFailed={sendFailed === "1"}
        />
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
  refresh,
  sendFailed,
}: {
  invoice: InvoicePage;
  reload: () => void;
  refresh: () => Promise<void>;
  sendFailed: boolean;
}) {
  const styles = useStyles();
  const { api, can } = useSession();
  const dealSaving = useRef(false);
  const [savingDeal, setSavingDeal] = useState(false);
  const [dealError, setDealError] = useState<string | null>(null);
  const [sending, setSending] = useState(false);
  const money = (minor: number) => formatAmount(minor, invoice.currency);
  const open = invoice.state === "sent" || invoice.state === "partly_paid";
  const dates = [
    invoice.issuedOn ? `Issued ${formatDay(invoice.issuedOn)}` : null,
    invoice.dueOn ? `${invoice.overdue ? "Was due" : "Due"} ${formatDay(invoice.dueOn)}` : null,
    invoice.project ? invoice.project.name : null,
    invoice.programme?.name ?? null,
  ].filter(Boolean);

  async function saveDeal(deal: InvoicePage["deal"]) {
    if (!api || sending || dealSaving.current) {
      return;
    }
    dealSaving.current = true;
    setSavingDeal(true);
    setDealError(null);
    try {
      await api.invoice.update({ id: invoice.id, dealId: deal?.id ?? null });
      await refresh();
    } catch (error_) {
      setDealError(describeError(error_));
    } finally {
      dealSaving.current = false;
      setSavingDeal(false);
    }
  }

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

      {invoice.state === "draft" && can("invoice.create") ? (
        <BilledDealField
          key={invoice.company.id}
          companyId={invoice.company.id}
          deal={invoice.deal}
          project={invoice.project !== null}
          disabled={savingDeal || sending}
          onChange={(deal) => void saveDeal(deal)}
        />
      ) : invoice.deal ? (
        <Text style={styles.meta}>Billed deal · {billedDealLabel(invoice.deal)}</Text>
      ) : null}
      {dealError ? (
        <Text style={styles.error} accessibilityLiveRegion="polite">
          {dealError}
        </Text>
      ) : null}
      {open && can("payment.record") ? (
        <Button
          label="Record a payment"
          icon={<Icon name="check" size={20} strokeWidth={2.2} />}
          onPress={() => router.push({ pathname: "/money/pay", params: { id: invoice.id } })}
        />
      ) : null}
      {invoice.state === "draft" && can("invoice.send") ? (
        <SendDraft
          invoice={invoice}
          reload={reload}
          sendFailed={sendFailed}
          disabled={savingDeal}
          busy={sending}
          setBusy={setSending}
        />
      ) : null}
      {invoice.number !== null && invoice.state !== "void" ? (
        <DeliveryActions key={invoice.id} invoice={invoice} reload={reload} />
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

      <InvoiceHistory invoice={invoice} />
      {invoice.notes ? <Text style={styles.notes}>{invoice.notes}</Text> : null}
      {api ? (
        <PrintButton
          browserPath={`/finance/invoices/${invoice.id}`}
          ask={() => api.invoice.printLink({ id: invoice.id })}
        />
      ) : null}
    </>
  );
}

function SendDraft({
  invoice,
  reload,
  sendFailed,
  disabled,
  busy,
  setBusy,
}: {
  invoice: InvoicePage;
  reload: () => void;
  sendFailed: boolean;
  disabled: boolean;
  busy: boolean;
  setBusy: (busy: boolean) => void;
}) {
  const styles = useStyles();
  const { api } = useSession();
  const [error, setError] = useState<string | null>(
    sendFailed ? "The send could not be confirmed. Review the draft and try again." : null,
  );
  const [run] = useState(createInvoiceAction);
  const send = async () => {
    if (!api || disabled) {
      return;
    }
    const review = invoiceReview(invoice);
    let recipients: ReadonlyArray<string> = [];
    try {
      await run(
        async () => {
          await sendReviewedInvoice(api.invoice, invoice.id, { ...review, recipients });
          reload();
        },
        async () => {
          setBusy(true);
          setError(null);
          const preview = await api.invoice.deliveryPreview({ id: invoice.id });
          recipients = preview.recipients;
          const confirmed = await confirmInvoiceSend(review, recipients);
          if (!confirmed) {
            setBusy(false);
          }
          return confirmed;
        },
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
        disabled={disabled || invoice.totalMinor <= 0}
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

function DeliveryActions({ invoice, reload }: { invoice: InvoicePage; reload: () => void }) {
  const styles = useStyles();
  const { api, can, instance, workspace } = useSession();
  const running = useRef(false);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);

  async function retry() {
    if (!api || running.current) {
      return;
    }
    running.current = true;
    setBusy(true);
    setError(null);
    try {
      await api.invoice.retryDelivery({ id: invoice.id });
    } catch (error_) {
      setError(describeError(error_));
    } finally {
      reload();
      running.current = false;
      setBusy(false);
    }
  }

  async function share() {
    if (!instance || !workspace) {
      return;
    }
    setError(null);
    try {
      await Share.share({
        message: `${instance}/portal/invoices/${invoice.id}?workspaceId=${workspace.id}`,
      });
    } catch (error_) {
      setError(describeError(error_));
    }
  }

  return (
    <>
      {invoice.delivery?.canRetry && invoice.delivery.status !== "queued" && can("invoice.send") ? (
        <Button
          variant="glass"
          label="Retry invoice email"
          busy={busy}
          onPress={() => void retry()}
        />
      ) : null}
      <Button variant="glass" label="Share portal link" onPress={() => void share()} />
      {error ? (
        <Text style={styles.error} accessibilityLiveRegion="polite">
          {error}
        </Text>
      ) : null}
    </>
  );
}

function InvoiceHistory({ invoice }: { invoice: InvoicePage }) {
  const styles = useStyles();
  const events = [
    {
      key: "draft",
      label: `Drafted by ${invoice.createdBy.name}`,
      at: invoice.createdAt,
      detail: when(invoice.createdAt),
    },
    ...invoice.reminders.map((reminder, index) => ({
      key: `reminder-${index}`,
      label: `Reminder sent by ${reminder.by.name}`,
      at: reminder.sentAt,
      detail: [reminder.sentTo.join(", "), when(reminder.sentAt)].filter(Boolean).join(" · "),
    })),
    ...invoice.payments.map((payment) => ({
      key: payment.id,
      label: `Paid ${formatAmount(payment.amountMinor, invoice.currency)} · ${methodWords[payment.method]}`,
      at: new Date(`${payment.receivedOn}T12:00:00Z`),
      detail: [
        formatDay(payment.receivedOn),
        payment.reference,
        `Recorded by ${payment.recordedBy.name}`,
        when(payment.createdAt),
      ]
        .filter(Boolean)
        .join(" · "),
    })),
  ];
  if (invoice.sentAt) {
    events.push({
      key: "issued",
      label: "Issued in the client portal",
      at: invoice.sentAt,
      detail: when(invoice.sentAt),
    });
  }
  if (invoice.delivery) {
    const delivery = invoice.delivery;
    const labels: Record<typeof delivery.status, string> = {
      queued: "Invoice email queued",
      sent: "Invoice link emailed",
      failed: delivery.sentAt ? "Some invoice emails failed" : "Invoice email failed",
      no_recipients: "No eligible email recipients. Share the portal link manually.",
    };
    events.push({
      key: "email",
      label: labels[delivery.status],
      at: delivery.sentAt ?? invoice.sentAt ?? invoice.createdAt,
      detail: [delivery.recipients.join(", "), delivery.sentAt && when(delivery.sentAt)]
        .filter(Boolean)
        .join(" · "),
    });
  }
  if (invoice.firstViewedAt) {
    events.push({
      key: "viewed",
      label: "First viewed by the client",
      at: invoice.firstViewedAt,
      detail: when(invoice.firstViewedAt),
    });
  }
  events.sort((left, right) => left.at.getTime() - right.at.getTime());
  return (
    <View style={styles.group}>
      <Text style={styles.groupTitle}>History</Text>
      <Glass radius={26} style={styles.list}>
        {events.map((event, index) => (
          <View key={event.key} style={[styles.line, index > 0 ? styles.rule : null]}>
            <View style={styles.lineText}>
              <Text style={styles.lineTitle}>{event.label}</Text>
              {event.detail ? <Text style={styles.lineSub}>{event.detail}</Text> : null}
            </View>
          </View>
        ))}
      </Glass>
    </View>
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
    notes: { fontSize: 14, lineHeight: 20, color: colors.muted, paddingHorizontal: 6 },
  }),
);
