import { StyleSheet, Text, View } from "react-native";

import { stageTone } from "@/lib/deals";
import { usePalette } from "@/lib/theme";
import type { Stage } from "@/lib/deals";

/** A deal's stage (CONTEXT.md: Stage) as a small rounded pill. */
export function StagePill({ stage }: { stage: Stage }) {
  const tone = stageTone(stage, usePalette());
  return (
    <View style={[styles.pill, { backgroundColor: tone.backgroundColor }]}>
      <Text style={[styles.text, { color: tone.color }]}>{stage.name}</Text>
    </View>
  );
}

const styles = StyleSheet.create({
  pill: { height: 24, paddingHorizontal: 10, borderRadius: 12, justifyContent: "center" },
  text: { fontSize: 12, fontWeight: "600" },
});
