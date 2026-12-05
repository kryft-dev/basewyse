import { StyleSheet, Text, View } from "react-native";

import { usePalette } from "@/lib/theme";
import type { Palette } from "@/lib/theme";

export const statusWords = { active: "Active", on_hold: "On hold", done: "Done" } as const;

const tonesFor = (colors: Palette) =>
  ({
    active: { backgroundColor: colors.goodTint(0.14), color: colors.good },
    on_hold: { backgroundColor: colors.waitTint(0.18), color: colors.wait },
    done: { backgroundColor: colors.fg(0.07), color: colors.muted },
  }) as const;

/** A project's status (CONTEXT.md: Project status) as a small rounded pill. */
export function StatusPill({ status }: { status: keyof typeof statusWords }) {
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
