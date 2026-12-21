import { StyleSheet, Text, View } from "react-native";

import { stateWords } from "@/lib/money";
import type { Invoice } from "@/lib/money";
import { colors } from "@/lib/theme";

const tones = {
  draft: { backgroundColor: "rgba(20,20,22,0.07)", color: colors.ink },
  sent: { backgroundColor: "rgba(120,170,230,0.22)", color: "#1F4E86" },
  partly_paid: { backgroundColor: "rgba(255,177,120,0.3)", color: "#8A4B12" },
  paid: { backgroundColor: "rgba(43,163,107,0.14)", color: "#1E7A4F" },
  void: { backgroundColor: "rgba(20,20,22,0.07)", color: colors.muted },
} as const;

/** An invoice's state as a rounded pill; overdue shows instead of sent or partly paid. */
export function InvoicePill({ invoice }: { invoice: Pick<Invoice, "state" | "overdue"> }) {
  const tone = invoice.overdue
    ? { backgroundColor: "rgba(242,84,45,0.14)", color: colors.accentText }
    : tones[invoice.state];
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
