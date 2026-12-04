import { StyleSheet, Text, View } from "react-native";

import { statusWords } from "@/lib/documents";
import type { DocumentStatus } from "@/lib/documents";
import { colors } from "@/lib/theme";

const tones = {
  draft: { backgroundColor: "rgba(20,20,22,0.07)", color: colors.ink },
  in_review: { backgroundColor: "rgba(232,170,20,0.2)", color: "#7A5600" },
  sent: { backgroundColor: "rgba(46,110,230,0.14)", color: "#1D4FB0" },
  partly_signed: { backgroundColor: "rgba(46,110,230,0.14)", color: "#1D4FB0" },
  executed: { backgroundColor: "rgba(43,163,107,0.14)", color: "#1E7A4F" },
  superseded: { backgroundColor: "rgba(20,20,22,0.07)", color: colors.muted },
  void: { backgroundColor: "rgba(20,20,22,0.07)", color: colors.muted },
  expired: { backgroundColor: "rgba(20,20,22,0.07)", color: colors.muted },
} as const satisfies Record<DocumentStatus, { backgroundColor: string; color: string }>;

/** A document's status (CONTEXT.md: Document status) as a small rounded pill. */
export function DocumentPill({ status }: { status: DocumentStatus }) {
  const tone = tones[status];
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
