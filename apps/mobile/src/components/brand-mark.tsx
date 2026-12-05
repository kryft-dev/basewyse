import { Image } from "expo-image";
import { StyleSheet, Text, View } from "react-native";

import type { Brand } from "@/lib/brand";
import { themed } from "@/lib/theme";

function initials(name: string) {
  const parts = name.trim().split(/\s+/).filter(Boolean);
  return (
    (parts[0]?.[0] ?? "") + (parts.length > 1 ? (parts.at(-1)?.[0] ?? "") : (parts[0]?.[1] ?? ""))
  ).toUpperCase();
}

/**
 * The workspace's logo, or its initials on ink when it has none: the portal's mark, as on the
 * web (CONTEXT.md, Branding). The logo is an https address or an uploaded image the API checked.
 */
export function BrandMark({ brand, size = 32 }: { brand: Brand; size?: number }) {
  const styles = useStyles();
  const shape = { width: size, height: size, borderRadius: Math.round(size * 0.35) };
  if (brand.logo) {
    return (
      <Image
        source={{ uri: brand.logo }}
        style={[styles.logo, shape]}
        contentFit="contain"
        accessibilityLabel={brand.name}
      />
    );
  }
  return (
    <View style={[styles.initials, shape]} accessibilityLabel={brand.name}>
      <Text style={[styles.initialsText, { fontSize: Math.round(size * 0.38) }]}>
        {initials(brand.name)}
      </Text>
    </View>
  );
}

const useStyles = themed((colors) =>
  StyleSheet.create({
    logo: { backgroundColor: "#FFFFFF" /* logos are drawn for white */, borderCurve: "continuous" },
    initials: {
      backgroundColor: colors.ink,
      alignItems: "center",
      justifyContent: "center",
      borderCurve: "continuous",
    },
    initialsText: { fontWeight: "700", color: colors.onInk },
  }),
);
