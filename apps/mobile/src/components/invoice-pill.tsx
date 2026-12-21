import { StyleSheet, Text, View } from "react-native";

import { usePalette } from "@/lib/theme";
import type { Palette } from "@/lib/theme";

import { stateWords } from "@/lib/money";
import type { Invoice } from "@/lib/money";

const tonesFor = (colors: Palette) =>
  ({
    draft: { backgroundColor: colors.fg(0.07), color: colors.ink },
    sent: { backgroundColor: colors.fg(0.07), color: colors.ink },
    partly_paid: { backgroundColor: colors.waitTint(0.18), color: colors.wait },
    paid: { backgroundColor: colors.goodTint(0.14), color: colors.good },
    void: { backgroundColor: colors.fg(0.07), color: colors.muted },
  }) as const;

/** An invoice's state as a rounded pill; overdue shows instead of sent or partly paid. */
export function InvoicePill({ invoice }: { invoice: Pick<Invoice, "state" | "overdue"> }) {
  const colors = usePalette();
  const tone = invoice.overdue
    ? { backgroundColor: colors.badTint(0.14), color: colors.bad }
    : tonesFor(colors)[invoice.state];
  return (
    <View style={[styles.pill, { backgroundColor: tone.backgroundColor }]}>
      <Text style={[styles.text, { color: tone.color }]}>
        {invoice.overdue ? "Overdue" : stateWords[invoice.state]}
      </Text>
    </View>
  );
}

const styles = StyleSheet.create({
  pill: { height: 24, paddingHorizontal: 10, borderRadius: 12, justifyContent: "center" },
  text: { fontSize: 12, fontWeight: "600" },
});
