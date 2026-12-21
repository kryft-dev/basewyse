import { ORPCError } from "@orpc/client";
import { useRef, useState } from "react";
import { ScrollView, StyleSheet, Text, View } from "react-native";
import { SafeAreaView } from "react-native-safe-area-context";

import { Background } from "@/components/background";
import { BrandMark } from "@/components/brand-mark";
import { Button } from "@/components/button";
import { Glass } from "@/components/glass";
import { describeError } from "@/lib/api";
import { useSession } from "@/lib/session";
import { themed } from "@/lib/theme";

export default function Invitations() {
  const styles = useStyles();
  const { me, invitations, verifying, acceptInvitation, skipInvitations, signOut } = useSession();
  const acting = useRef(false);
  const [busy, setBusy] = useState<string | null>(null);
  const [error, setError] = useState<{ action: string; message: string } | null>(null);
  const [unavailable, setUnavailable] = useState<Array<string>>([]);

  async function act(action: string, run: () => Promise<void>) {
    if (acting.current || verifying) {
      return;
    }
    acting.current = true;
    setBusy(action);
    setError(null);
    try {
      await run();
    } catch (error_) {
      if (action === "continue" || action === "sign-out") {
        setError({ action, message: describeError(error_) });
      } else if (error_ instanceof ORPCError && error_.code === "NOT_FOUND") {
        setUnavailable((previous) => [...previous, action]);
        setError({
          action,
          message: "That invitation is no longer available. Ask the sender for a new one.",
        });
      } else {
        setError({ action, message: "Couldn’t confirm that invitation. Try accepting it again." });
      }
    } finally {
      acting.current = false;
      setBusy(null);
    }
  }

  return (
    <Background>
      <SafeAreaView style={styles.flex}>
        <ScrollView contentContainerStyle={styles.scroll}>
          <Glass radius={32} style={styles.card}>
            <Text style={styles.title} accessibilityRole="header">
              Your invitations
            </Text>
            <Text style={styles.lead}>Signed in as {me?.user.email}.</Text>
            {error ? (
              <Text accessibilityRole="alert" accessibilityLiveRegion="polite" style={styles.error}>
                {error.message}
              </Text>
            ) : null}
            {invitations.map((invite) => (
              <Glass key={invite.id} radius={20} style={styles.invite}>
                <View style={styles.row}>
                  <BrandMark brand={invite.workspace} size={40} />
                  <View style={styles.flex}>
                    <Text style={styles.workspace} accessibilityRole="header">
                      {invite.workspace.name}
                    </Text>
                    <Text style={styles.detail}>
                      {invite.client
                        ? invite.company
                          ? `Client portal for ${invite.company}`
                          : "Client portal"
                        : invite.roles.length
                          ? `Team · ${invite.roles.join(", ")}`
                          : "Team"}
                    </Text>
                  </View>
                </View>
                <Button
                  label={
                    error?.action === invite.id && !unavailable.includes(invite.id)
                      ? "Try accepting again"
                      : "Accept invitation"
                  }
                  busy={busy === invite.id}
                  disabled={
                    verifying ||
                    (busy !== null && busy !== invite.id) ||
                    unavailable.includes(invite.id)
                  }
                  onPress={() => void act(invite.id, () => acceptInvitation(invite.id))}
                />
              </Glass>
            ))}
            <Button
              label="Continue without accepting"
              variant="glass"
              busy={busy === "continue"}
              disabled={verifying || (busy !== null && busy !== "continue")}
              onPress={() => void act("continue", skipInvitations)}
            />
            <Button
              label="Sign out"
              variant="glass"
              busy={busy === "sign-out"}
              disabled={verifying || (busy !== null && busy !== "sign-out")}
              onPress={() => void act("sign-out", signOut)}
            />
          </Glass>
        </ScrollView>
      </SafeAreaView>
    </Background>
  );
}

const useStyles = themed((colors) =>
  StyleSheet.create({
    flex: { flex: 1 },
    scroll: { flexGrow: 1, justifyContent: "center", padding: 20 },
    card: { padding: 24, gap: 14 },
    title: { fontSize: 28, fontWeight: "700", letterSpacing: -0.6, color: colors.ink },
    lead: { fontSize: 15, lineHeight: 22, color: colors.muted, marginTop: -6 },
    error: { fontSize: 14, lineHeight: 20, color: colors.bad },
    invite: { padding: 14, gap: 12 },
    row: { flexDirection: "row", alignItems: "center", gap: 10 },
    workspace: { fontSize: 17, fontWeight: "600", color: colors.ink },
    detail: { fontSize: 14, color: colors.muted, marginTop: 2 },
  }),
);
