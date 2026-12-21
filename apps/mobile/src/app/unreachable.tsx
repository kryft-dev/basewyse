import { useState } from "react";
import { StyleSheet, Text } from "react-native";
import { SafeAreaView } from "react-native-safe-area-context";

import { Background } from "@/components/background";
import { Button } from "@/components/button";
import { Glass } from "@/components/glass";
import { useSession } from "@/lib/session";
import { themed } from "@/lib/theme";

/** The app could not finish loading the signed-in account. */
export default function Unreachable() {
  const styles = useStyles();
  const { error, instance, reload, signOut } = useSession();
  const [busy, setBusy] = useState(false);
  return (
    <Background>
      <SafeAreaView style={styles.page}>
        <Glass radius={32} style={styles.card}>
          <Text style={styles.title} accessibilityRole="header">
            Couldn’t open Basewyse
          </Text>
          <Text style={styles.lead}>
            {error ?? "Something went wrong."} {instance ? `(${instance})` : ""}
          </Text>
          <Button
            label="Try again"
            busy={busy}
            onPress={() => {
              setBusy(true);
              void reload().finally(() => setBusy(false));
            }}
          />
          <Button variant="glass" label="Sign out" onPress={() => void signOut()} />
        </Glass>
      </SafeAreaView>
    </Background>
  );
}

const useStyles = themed((colors) =>
  StyleSheet.create({
    page: { flex: 1, justifyContent: "center", padding: 20 },
    card: { padding: 24, gap: 14 },
    title: { fontSize: 28, fontWeight: "700", letterSpacing: -0.6, color: colors.ink },
    lead: { fontSize: 15, lineHeight: 22, color: colors.muted },
  }),
);
