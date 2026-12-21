import { useState } from "react";
import { KeyboardAvoidingView, Platform, StyleSheet, Text } from "react-native";
import { SafeAreaView } from "react-native-safe-area-context";

import { Background } from "@/components/background";
import { Button } from "@/components/button";
import { Field } from "@/components/field";
import { Glass } from "@/components/glass";
import { describeError } from "@/lib/api";
import { useSession } from "@/lib/session";
import { themed } from "@/lib/theme";

/** Sign up: someone signed in with no workspace makes one and becomes its owner (CONTEXT.md). */
export default function CreateWorkspace() {
  const styles = useStyles();
  const { me, createWorkspace, signOut } = useSession();
  const [name, setName] = useState("");
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);

  async function create() {
    const trimmed = name.trim();
    if (!trimmed) {
      setError("Give your workspace a name, such as your agency’s.");
      return;
    }
    setBusy(true);
    setError(null);
    try {
      await createWorkspace(trimmed);
    } catch (error_) {
      setError(describeError(error_));
      setBusy(false);
    }
  }

  return (
    <Background>
      <SafeAreaView style={styles.flex}>
        <KeyboardAvoidingView
          style={[styles.flex, styles.page]}
          behavior={Platform.OS === "ios" ? "padding" : undefined}
        >
          <Glass radius={32} style={styles.card}>
            <Text style={styles.title} accessibilityRole="header">
              Name your workspace
            </Text>
            <Text style={styles.lead}>
              {me ? `Signed in as ${me.user.email}. ` : ""}A workspace is your agency in Basewyse.
              You can invite people later.
            </Text>
            <Field
              label="Workspace name"
              value={name}
              onChangeText={(text) => {
                setName(text);
                setError(null);
              }}
              placeholder="Lumen Studio"
              autoCapitalize="words"
              returnKeyType="done"
              onSubmitEditing={() => void create()}
              maxLength={80}
              error={error}
            />
            <Button label="Create workspace" busy={busy} onPress={() => void create()} />
            <Button variant="glass" label="Sign out" onPress={() => void signOut()} />
          </Glass>
        </KeyboardAvoidingView>
      </SafeAreaView>
    </Background>
  );
}

const useStyles = themed((colors) =>
  StyleSheet.create({
    flex: { flex: 1 },
    page: { justifyContent: "center", padding: 20 },
    card: { padding: 24, gap: 14 },
    title: { fontSize: 28, fontWeight: "700", letterSpacing: -0.6, color: colors.ink },
    lead: { fontSize: 15, lineHeight: 22, color: colors.muted, marginTop: -6 },
  }),
);
