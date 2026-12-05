import type { ReactNode } from "react";
import { ActivityIndicator, Pressable, StyleSheet, Text, View } from "react-native";
import type { StyleProp, ViewStyle } from "react-native";

import { useBrand } from "@/lib/brand";
import { themed, usePalette } from "@/lib/theme";

import { IconColor } from "./icon";
import { Glass } from "./glass";

interface ButtonProps {
  label: string;
  onPress: () => void;
  /** Accent is the one main action on a screen; glass is everything else. */
  variant?: "accent" | "glass";
  busy?: boolean;
  disabled?: boolean;
  icon?: ReactNode;
  style?: StyleProp<ViewStyle>;
}

/** A pill button: the accent with its own text colour, or glass with ink text. */
export function Button({
  label,
  onPress,
  variant = "accent",
  busy,
  disabled,
  icon,
  style,
}: ButtonProps) {
  const styles = useStyles();
  const colors = usePalette();
  const { accent, onAccent, accentShadow } = useBrand();
  const text = variant === "accent" ? onAccent : colors.ink;
  const content = (
    <IconColor value={text}>
      <View style={styles.content}>
        {busy ? <ActivityIndicator color={text} /> : icon}
        <Text style={[styles.label, { color: text }]}>{label}</Text>
      </View>
    </IconColor>
  );
  return (
    <Pressable
      accessibilityRole="button"
      accessibilityState={{ disabled: disabled || busy, busy }}
      disabled={disabled || busy}
      onPress={onPress}
      style={({ pressed }) => [
        { opacity: disabled ? 0.5 : 1, transform: [{ scale: pressed ? 0.98 : 1 }] },
        style,
      ]}
    >
      {variant === "accent" ? (
        <View style={[styles.accent, { backgroundColor: accent, boxShadow: accentShadow }]}>
          {content}
        </View>
      ) : (
        <Glass radius={25} interactive style={styles.glass}>
          {content}
        </Glass>
      )}
    </Pressable>
  );
}

/** A round icon button on glass, 44 points, for headers. */
export function GlassIconButton({
  onPress,
  label,
  children,
}: {
  onPress: () => void;
  label: string;
  children: ReactNode;
}) {
  const styles = useStyles();
  return (
    <Pressable accessibilityRole="button" accessibilityLabel={label} onPress={onPress} hitSlop={4}>
      <Glass radius={22} interactive style={styles.iconButton}>
        {children}
      </Glass>
    </Pressable>
  );
}

const useStyles = themed((colors) =>
  StyleSheet.create({
    content: {
      flexDirection: "row",
      alignItems: "center",
      justifyContent: "center",
      gap: 8,
      height: 50,
      paddingHorizontal: 22,
    },
    label: { fontSize: 16, fontWeight: "600" },
    accent: { borderRadius: 25, borderCurve: "continuous" },
    glass: { overflow: "hidden" },
    iconButton: { width: 44, height: 44, alignItems: "center", justifyContent: "center" },
  }),
);
