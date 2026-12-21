import { StyleSheet, Text, View } from "react-native";

import { themed } from "@/lib/theme";

export function PortalProjectTeam({ names }: { names: ReadonlyArray<string> }) {
  const styles = useStyles();
  if (names.length === 0) {
    return null;
  }
  return (
    <View style={styles.section}>
      <Text accessibilityRole="header" style={styles.heading}>
        Project team
      </Text>
      <Text style={styles.names}>{names.join(", ")}</Text>
    </View>
  );
}

const useStyles = themed((colors) =>
  StyleSheet.create({
    section: { gap: 4 },
    heading: { fontSize: 13, fontWeight: "600", color: colors.muted },
    names: { fontSize: 15, lineHeight: 20, color: colors.ink },
  }),
);
