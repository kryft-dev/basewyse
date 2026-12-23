import { useState } from "react";
import { Pressable, StyleSheet, Text, View } from "react-native";

import { describeError } from "@/lib/api";
import { themed } from "@/lib/theme";

import { Button } from "./button";
import { Field } from "./field";
import { Glass } from "./glass";
import { Icon } from "./icon";

/**
 * Signing on the phone: a typed name and consent to sign electronically. The server records the
 * time, the address and the hash of the version signed (docs/adr/0015).
 */
export function SignForm({ onSign }: { onSign: (typedName: string) => Promise<void> }) {
  const styles = useStyles();
  const [name, setName] = useState("");
  const [consent, setConsent] = useState(false);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  return (
    <Glass radius={28} style={styles.card}>
      <Text style={styles.title}>Sign this document</Text>
      <Field
        label="Type your full name"
        value={name}
        onChangeText={setName}
        autoComplete="name"
        maxLength={120}
        placeholder="Your name"
      />
      <Pressable
        accessibilityRole="checkbox"
        accessibilityState={{ checked: consent }}
        onPress={() => setConsent(!consent)}
        style={styles.consent}
      >
        <View style={[styles.box, consent ? styles.boxOn : null]}>
          {consent ? <Icon name="check" size={16} color="#fff" /> : null}
        </View>
        <Text style={styles.consentText}>
          I agree to sign this document electronically, and that my typed name is my signature. The
          time and the address I sign from are recorded with it.
        </Text>
      </Pressable>
      {error ? <Text style={styles.error}>{error}</Text> : null}
      <Button
        label="Sign"
        busy={busy}
        disabled={!consent || name.trim().length < 2}
        onPress={() => {
          setBusy(true);
          setError(null);
          void onSign(name.trim())
            .catch((error_: unknown) => setError(describeError(error_)))
            .finally(() => setBusy(false));
        }}
      />
    </Glass>
  );
}

const useStyles = themed((colors) =>
  StyleSheet.create({
    card: { padding: 20, gap: 14 },
    title: { fontSize: 20, fontWeight: "700", color: colors.ink },
    consent: { flexDirection: "row", gap: 12, alignItems: "flex-start" },
    box: {
      width: 24,
      height: 24,
      borderRadius: 8,
      borderWidth: 1.5,
      borderColor: colors.ink,
      alignItems: "center",
      justifyContent: "center",
    },
    boxOn: { backgroundColor: colors.ink },
    consentText: { flex: 1, fontSize: 14, color: colors.ink, lineHeight: 20 },
    error: { fontSize: 14, color: colors.bad },
  }),
);
