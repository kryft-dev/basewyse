import type { ReactNode } from "react";
import { StyleSheet, View } from "react-native";

import { useBrand } from "@/lib/brand";
import { themed } from "@/lib/theme";

/** The neutral light every screen floats on, or a hint of the portal's accent. */
export function Background({ children }: { children?: ReactNode }) {
  const styles = useStyles();
  const { backgroundImage } = useBrand();
  return <View style={[styles.ground, { backgroundImage }]}>{children}</View>;
}

const useStyles = themed((colors) =>
  StyleSheet.create({
    ground: { flex: 1, backgroundColor: colors.ground },
  }),
);
