import { StyleSheet, Text, View } from "react-native";

import { usePalette } from "@/lib/theme";
import type { Palette } from "@/lib/theme";

import { statusWords } from "@/lib/documents";
import type { DocumentStatus } from "@/lib/documents";

const tonesFor = (colors: Palette) =>
  ({
    draft: { backgroundColor: colors.fg(0.07), color: colors.ink },
    in_review: { backgroundColor: colors.waitTint(0.2), color: colors.wait },
    sent: { backgroundColor: colors.fg(0.07), color: colors.ink },
    partly_signed: { backgroundColor: colors.fg(0.07), color: colors.ink },
    executed: { backgroundColor: colors.goodTint(0.14), color: colors.good },
    superseded: { backgroundColor: colors.fg(0.07), color: colors.muted },
    void: { backgroundColor: colors.fg(0.07), color: colors.muted },
    expired: { backgroundColor: colors.fg(0.07), color: colors.muted },
  }) as const satisfies Record<DocumentStatus, { backgroundColor: string; color: string }>;

/** A document's status (CONTEXT.md: Document status) as a small rounded pill. */
export function DocumentPill({ status }: { status: DocumentStatus }) {
  const tone = tonesFor(usePalette())[status];
  return (
    <View style={[styles.pill, { backgroundColor: tone.backgroundColor }]}>
      <Text style={[styles.text, { color: tone.color }]}>{statusWords[status]}</Text>
    </View>
  );
}

const styles = StyleSheet.create({
  pill: { height: 24, paddingHorizontal: 10, borderRadius: 12, justifyContent: "center" },
  text: { fontSize: 12, fontWeight: "600" },
});
