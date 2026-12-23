import { router } from "expo-router";
import type { ReactNode } from "react";
import {
  KeyboardAvoidingView,
  Platform,
  Pressable,
  ScrollView,
  StyleSheet,
  Text,
  View,
} from "react-native";
import { useSafeAreaInsets } from "react-native-safe-area-context";

import { themed } from "@/lib/theme";

import { Glass } from "./glass";
import { Icon } from "./icon";

/** A glass card that rises from the bottom over a dimmed screen. Tapping outside closes it. */
export function Sheet({
  title,
  children,
  scroll = false,
  busy = false,
}: {
  title: string;
  children: ReactNode;
  scroll?: boolean;
  busy?: boolean;
}) {
  const styles = useStyles();
  const insets = useSafeAreaInsets();
  return (
    <KeyboardAvoidingView
      style={styles.flex}
      behavior={Platform.OS === "ios" ? "padding" : "height"}
    >
      <Pressable
        style={styles.backdrop}
        accessible={false}
        importantForAccessibility="no"
        disabled={busy}
        onPress={() => router.back()}
      />
      <View
        style={[styles.holder, { paddingBottom: insets.bottom + 12, marginTop: insets.top }]}
        accessibilityViewIsModal
      >
        <Glass radius={32} style={styles.card}>
          <View style={styles.head}>
            <Text style={styles.title} accessibilityRole="header">
              {title}
            </Text>
            <Pressable
              accessibilityRole="button"
              accessibilityLabel="Close"
              accessibilityState={{ disabled: busy }}
              disabled={busy}
              onPress={() => router.back()}
              hitSlop={8}
              style={styles.close}
            >
              <Icon name="close" size={18} strokeWidth={2.2} />
            </Pressable>
          </View>
          {scroll ? (
            <ScrollView contentContainerStyle={styles.fields} keyboardShouldPersistTaps="handled">
              {children}
            </ScrollView>
          ) : (
            children
          )}
        </Glass>
      </View>
    </KeyboardAvoidingView>
  );
}

const useStyles = themed((colors) =>
  StyleSheet.create({
    flex: { flex: 1, justifyContent: "flex-end" },
    backdrop: { ...StyleSheet.absoluteFill, backgroundColor: colors.fg(0.28) },
    holder: { paddingHorizontal: 12, flexShrink: 1 },
    // Opaque enough that the screen behind never reads through the text.
    card: { padding: 22, gap: 14, flexShrink: 1, backgroundColor: colors.glassOpaque },
    head: { flexDirection: "row", alignItems: "center", justifyContent: "space-between" },
    title: {
      fontSize: 22,
      fontWeight: "700",
      letterSpacing: -0.4,
      color: colors.ink,
      flexShrink: 1,
    },
    fields: { gap: 14 },
    close: {
      width: 34,
      height: 34,
      borderRadius: 17,
      alignItems: "center",
      justifyContent: "center",
      backgroundColor: colors.fg(0.06),
    },
  }),
);
