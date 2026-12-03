import type { ReactNode } from "react";
import { StyleSheet, View } from "react-native";

import { backgroundImage, colors } from "@/lib/theme";

/** The soft orange and blue light every screen floats on. */
export function Background({ children }: { children?: ReactNode }) {
  return <View style={styles.ground}>{children}</View>;
}

const styles = StyleSheet.create({
  ground: { flex: 1, backgroundColor: colors.ground, backgroundImage },
});
