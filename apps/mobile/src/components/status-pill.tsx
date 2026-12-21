import { StyleSheet, Text, View } from "react-native";

import { colors } from "@/lib/theme";

export const statusWords = { active: "Active", on_hold: "On hold", done: "Done" } as const;

const tones = {
  active: { backgroundColor: "rgba(43,163,107,0.14)", color: "#1E7A4F" },
  on_hold: { backgroundColor: "rgba(242,84,45,0.14)", color: colors.accentText },
  done: { backgroundColor: "rgba(20,20,22,0.07)", color: colors.muted },
} as const;

/** A project's status (CONTEXT.md: Project status) as a small rounded pill. */
export function StatusPill({ status }: { status: keyof typeof statusWords }) {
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
