import { router, useLocalSearchParams } from "expo-router";
import { useCallback, useState } from "react";
import { ActivityIndicator, Pressable, StyleSheet, Text, View } from "react-native";

import { Button } from "@/components/button";
import { Field } from "@/components/field";
import { Icon } from "@/components/icon";
import { Sheet } from "@/components/sheet";
import { describeError } from "@/lib/api";
import type { ApiClient } from "@/lib/api";
import { useInbox } from "@/lib/inbox";
import { useLiveQuery } from "@/lib/live-query";
import {
  formatAmount,
  invoiceLabel,
  METHODS,
  methodWords,
  toMajorText,
  today,
  toMinor,
} from "@/lib/money";
import type { InvoicePage, Method } from "@/lib/money";
import { useSession } from "@/lib/session";
import { shadow, themed, usePalette } from "@/lib/theme";

/** Records money in against an invoice: all that is owed by default, or part of it. */
export default function RecordPayment() {
  const styles = useStyles();
  const colors = usePalette();
  const { id } = useLocalSearchParams<{ id: string }>();
  const page = useLiveQuery(useCallback((api: ApiClient) => api.invoice.get({ id }), [id]));
  return (
    <Sheet title="Record a payment">
      {page.data ? (
        <PaymentForm invoice={page.data} />
      ) : page.error ? (
        <Text style={styles.error}>{page.error}</Text>
      ) : (
        <ActivityIndicator color={colors.accent} />
      )}
    </Sheet>
  );
}

function PaymentForm({ invoice }: { invoice: InvoicePage }) {
  const styles = useStyles();
  const { api } = useSession();
  const { refresh } = useInbox();
  const [amount, setAmount] = useState(toMajorText(invoice.dueMinor, invoice.currency));
  const [method, setMethod] = useState<Method>("bank_transfer");
  const [reference, setReference] = useState("");
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);

  async function record() {
    const amountMinor = toMinor(amount, invoice.currency);
    if (!amountMinor) {
      setError("Write the amount as a number above zero.");
      return;
    }
    if (amountMinor > invoice.dueMinor) {
      setError(`That is more than the ${formatAmount(invoice.dueMinor, invoice.currency)} owed.`);
      return;
    }
    if (!api) {
      return;
    }
    setBusy(true);
    setError(null);
    try {
      await api.payment.record({
        invoiceId: invoice.id,
        amountMinor,
        method,
        receivedOn: today(),
        reference: reference.trim() || undefined,
      });
      void refresh();
      router.back();
    } catch (error_) {
      setError(describeError(error_));
      setBusy(false);
    }
  }

  return (
    <>
      <Text style={styles.meta}>
        {invoiceLabel(invoice)} · {invoice.company.name} ·{" "}
        {formatAmount(invoice.dueMinor, invoice.currency)} owed
      </Text>
      <Field
        label={`Amount (${invoice.currency})`}
        value={amount}
        onChangeText={(text) => {
          setAmount(text);
          setError(null);
        }}
        keyboardType="decimal-pad"
        selectTextOnFocus
        error={error}
      />
      <View style={styles.methods}>
        <Text style={styles.label}>How it came in</Text>
        <View style={styles.chips} accessibilityRole="radiogroup">
          {METHODS.map((one) => {
            const selected = method === one;
            return (
              <Pressable
                key={one}
                accessibilityRole="radio"
                accessibilityState={{ checked: selected }}
                onPress={() => setMethod(one)}
                style={[styles.chip, selected ? styles.chipOn : null]}
              >
                <Text style={[styles.chipText, selected ? styles.chipTextOn : null]}>
                  {methodWords[one]}
                </Text>
              </Pressable>
            );
          })}
        </View>
      </View>
      <Field
        label="Reference (optional)"
        value={reference}
        onChangeText={setReference}
        placeholder="The bank's reference"
        maxLength={200}
      />
      <Button
        label="Record payment"
        busy={busy}
        icon={<Icon name="check" size={20} strokeWidth={2.2} />}
        onPress={() => void record()}
      />
    </>
  );
}

const useStyles = themed((colors) =>
  StyleSheet.create({
    error: { fontSize: 14, color: colors.bad },
    meta: { fontSize: 14, color: colors.muted, marginTop: -4 },
    label: { fontSize: 14, fontWeight: "600", color: colors.ink },
    methods: { gap: 8 },
    chips: {
      flexDirection: "row",
      gap: 4,
      padding: 4,
      borderRadius: 22,
      borderCurve: "continuous",
      backgroundColor: colors.fg(0.05),
    },
    chip: { flex: 1, height: 38, borderRadius: 19, alignItems: "center", justifyContent: "center" },
    chipOn: { backgroundColor: colors.selected, boxShadow: shadow.chip },
    chipText: { fontSize: 14, fontWeight: "600", color: colors.muted },
    chipTextOn: { color: colors.ink },
  }),
);
