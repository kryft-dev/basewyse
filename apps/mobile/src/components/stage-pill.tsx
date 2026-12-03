import { StyleSheet, Text, View } from "react-native";

import { stageWords } from "@/lib/deals";
import type { Stage } from "@/lib/deals";
import { colors } from "@/lib/theme";

const tones = {
  lead: { backgroundColor: "rgba(20,20,22,0.07)", color: colors.ink },
  contacted: { backgroundColor: "rgba(120,170,230,0.22)", color: "#1F4E86" },
  proposal: { backgroundColor: "rgba(242,84,45,0.14)", color: colors.accentText },
  won: { backgroundColor: "rgba(43,163,107,0.14)", color: "#1E7A4F" },
  lost: { backgroundColor: "rgba(20,20,22,0.07)", color: colors.muted },
} as const satisfies Record<Stage, { backgroundColor: string; color: string }>;

/** A deal's stage (CONTEXT.md: Stage) as a small rounded pill. */
export function StagePill({ stage }: { stage: Stage }) {
  const tone = tones[stage];
  return (
    <View style={[styles.pill, { backgroundColor: tone.backgroundColor }]}>
      <Text style={[styles.text, { color: tone.color }]}>{stageWords[stage]}</Text>
    </View>
  );
}

const styles = StyleSheet.create({
  pill: { height: 24, paddingHorizontal: 10, borderRadius: 12, justifyContent: "center" },
  text: { fontSize: 12, fontWeight: "600" },
});
