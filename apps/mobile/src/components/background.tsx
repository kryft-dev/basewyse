import type { ReactNode } from "react";
import { StyleSheet, View } from "react-native";

import { useBrand } from "@/lib/brand";
import { colors } from "@/lib/theme";

/** The soft light every screen floats on: orange and blue, or the portal's accent and blue. */
export function Background({ children }: { children?: ReactNode }) {
  const { backgroundImage } = useBrand();
  return <View style={[styles.ground, { backgroundImage }]}>{children}</View>;
}

const styles = StyleSheet.create({
  ground: { flex: 1, backgroundColor: colors.ground },
});
