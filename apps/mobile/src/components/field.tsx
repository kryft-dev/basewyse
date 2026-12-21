import type { ComponentRef, Ref } from "react";
import { StyleSheet, Text, TextInput, View } from "react-native";
import type { TextInputProps } from "react-native";

import { colors } from "@/lib/theme";

interface FieldProps extends TextInputProps {
  label: string;
  error?: string | null;
  ref?: Ref<ComponentRef<typeof TextInput>>;
}

/** A labelled, rounded text field on glass. */
export function Field({ label, error, style, ref, ...input }: FieldProps) {
  return (
    <View style={styles.wrap}>
      <Text style={styles.label}>{label}</Text>
      <TextInput
        ref={ref}
        placeholderTextColor={colors.muted}
        style={[styles.input, error ? styles.invalid : null, style]}
        accessibilityLabel={label}
        {...input}
      />
      {error ? (
        <Text style={styles.error} accessibilityLiveRegion="polite">
          {error}
        </Text>
      ) : null}
    </View>
  );
}

const styles = StyleSheet.create({
  wrap: { gap: 6 },
  label: { fontSize: 14, fontWeight: "600", color: colors.ink },
  input: {
    height: 50,
    paddingHorizontal: 18,
    borderRadius: 22,
    borderCurve: "continuous",
    backgroundColor: "rgba(255,255,255,0.8)",
    borderWidth: 1,
    borderColor: "rgba(20,20,22,0.08)",
    fontSize: 16,
    color: colors.ink,
  },
  invalid: { borderColor: colors.accentText },
  error: { fontSize: 14, color: colors.accentText },
});
