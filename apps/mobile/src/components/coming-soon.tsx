import { StyleSheet, Text, View } from "react-native";

import { themed, usePalette } from "@/lib/theme";

import { Glass } from "./glass";
import { Icon } from "./icon";
import type { IconName } from "./icon";
import { Screen } from "./screen";

/** A tab that is not built yet: what will live there, in one line. */
export function ComingSoon({ title, icon, text }: { title: string; icon: IconName; text: string }) {
  const styles = useStyles();
  const colors = usePalette();
  return (
    <Screen title={title}>
      <Glass radius={28} style={styles.card}>
        <View style={styles.badge}>
          <Icon name={icon} size={24} color={colors.accent} />
        </View>
        <Text style={styles.heading}>Coming soon</Text>
        <Text style={styles.text}>{text}</Text>
      </Glass>
    </Screen>
  );
}

const useStyles = themed((colors) =>
  StyleSheet.create({
    card: { padding: 22, gap: 8 },
    badge: {
      width: 48,
      height: 48,
      borderRadius: 24,
      marginBottom: 6,
      alignItems: "center",
      justifyContent: "center",
      backgroundColor: colors.hi(0.9),
      boxShadow: "0px 2px 8px rgba(20,20,22,0.10)",
    },
    heading: { fontSize: 20, fontWeight: "700", color: colors.ink },
    text: { fontSize: 15, lineHeight: 22, color: colors.muted },
  }),
);
