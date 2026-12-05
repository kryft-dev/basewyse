import { useState } from "react";
import {
  ActivityIndicator,
  KeyboardAvoidingView,
  Platform,
  ScrollView,
  StyleSheet,
  Text,
  View,
} from "react-native";
import { SafeAreaView } from "react-native-safe-area-context";

import { Background } from "@/components/background";
import { Button } from "@/components/button";
import { Field } from "@/components/field";
import { Glass } from "@/components/glass";
import { Icon } from "@/components/icon";
import { LogoSymbol } from "@/components/logo";
import { DEFAULT_INSTANCE, normalizeInstance } from "@/lib/instance";
import { useSession } from "@/lib/session";
import { themed, usePalette } from "@/lib/theme";

const EMAIL = /^[^\s@]+@[^\s@]+\.[^\s@]+$/;

/** Sign in with a link by email (docs/api.md). The link opens the app at basewyse://sign-in. */
export default function SignIn() {
  const styles = useStyles();
  const colors = usePalette();
  const session = useSession();
  const [address, setAddress] = useState(session.instance ?? DEFAULT_INSTANCE);
  const [email, setEmail] = useState("");
  const [sentTo, setSentTo] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const [addressError, setAddressError] = useState<string | null>(null);
  const [emailError, setEmailError] = useState<string | null>(null);
  const [sendError, setSendError] = useState<string | null>(null);

  async function send() {
    const instance = normalizeInstance(address);
    const trimmed = email.trim();
    setAddressError(instance ? null : "Enter the address you open Basewyse at.");
    setEmailError(EMAIL.test(trimmed) ? null : "Enter an email address like you@agency.com.");
    setSendError(null);
    if (!instance || !EMAIL.test(trimmed)) {
      return;
    }
    setBusy(true);
    try {
      await session.requestLink(instance, trimmed);
      setSentTo(trimmed);
    } catch (error) {
      setSendError(
        error instanceof TypeError
          ? `Could not reach ${instance}. Check the address and your connection.`
          : error instanceof Error
            ? error.message
            : "We could not send the email. Try again.",
      );
    } finally {
      setBusy(false);
    }
  }

  let card;
  if (session.verifying) {
    card = (
      <View style={styles.row} accessibilityLiveRegion="polite">
        <ActivityIndicator color={colors.accent} />
        <Text style={styles.status}>Signing you in…</Text>
      </View>
    );
  } else if (sentTo) {
    card = (
      <>
        <View style={styles.badge}>
          <Icon name="mail" size={22} color={colors.accent} />
        </View>
        <Text style={styles.title} accessibilityRole="header">
          Check your email
        </Text>
        <Text style={styles.lead} accessibilityLiveRegion="polite">
          We sent a sign-in link to <Text style={styles.strong}>{sentTo}</Text>. Open it on this
          phone. It works once, for 15 minutes.
        </Text>
        {session.error ? <Text style={styles.error}>{session.error}</Text> : null}
        <Button variant="glass" label="Use a different email" onPress={() => setSentTo(null)} />
      </>
    );
  } else {
    card = (
      <>
        <Text style={styles.title} accessibilityRole="header">
          Sign in
        </Text>
        <Text style={styles.lead}>We will email you a link. No password to remember.</Text>
        <View style={styles.fields}>
          <Field
            label="Basewyse address"
            value={address}
            onChangeText={(text) => {
              setAddress(text);
              setAddressError(null);
            }}
            placeholder="basewyse.youragency.com"
            autoCapitalize="none"
            autoCorrect={false}
            keyboardType="url"
            textContentType="URL"
            error={addressError}
          />
          <Field
            label="Email"
            value={email}
            onChangeText={(text) => {
              setEmail(text);
              setEmailError(null);
            }}
            placeholder="you@agency.com"
            autoCapitalize="none"
            autoCorrect={false}
            autoComplete="email"
            keyboardType="email-address"
            textContentType="emailAddress"
            returnKeyType="send"
            onSubmitEditing={() => void send()}
            error={emailError}
          />
        </View>
        {(sendError ?? session.error) ? (
          <Text style={styles.error} accessibilityLiveRegion="polite">
            {sendError ?? session.error}
          </Text>
        ) : null}
        <Button label="Email me a link" busy={busy} onPress={() => void send()} />
      </>
    );
  }

  return (
    <Background>
      <SafeAreaView style={styles.flex}>
        <KeyboardAvoidingView
          style={styles.flex}
          behavior={Platform.OS === "ios" ? "padding" : undefined}
        >
          <ScrollView contentContainerStyle={styles.scroll} keyboardShouldPersistTaps="handled">
            <View style={styles.brand}>
              <Glass radius={30} style={styles.logo}>
                <LogoSymbol size={26} />
              </Glass>
            </View>
            <Glass radius={32} style={styles.card}>
              {card}
            </Glass>
          </ScrollView>
        </KeyboardAvoidingView>
      </SafeAreaView>
    </Background>
  );
}

const useStyles = themed((colors) =>
  StyleSheet.create({
    flex: { flex: 1 },
    scroll: { flexGrow: 1, justifyContent: "center", padding: 20, gap: 24 },
    brand: { alignItems: "center", gap: 10 },
    logo: { width: 60, height: 60, alignItems: "center", justifyContent: "center" },
    card: { padding: 24, gap: 14 },
    title: { fontSize: 30, fontWeight: "700", letterSpacing: -0.6, color: colors.ink },
    lead: { fontSize: 15, lineHeight: 22, color: colors.muted, marginTop: -6 },
    strong: { fontWeight: "600", color: colors.ink },
    fields: { gap: 14, marginTop: 4 },
    error: { fontSize: 14, lineHeight: 20, color: colors.bad },
    row: { flexDirection: "row", alignItems: "center", gap: 12, paddingVertical: 8 },
    status: { fontSize: 17, fontWeight: "600", color: colors.ink },
    badge: {
      width: 48,
      height: 48,
      borderRadius: 24,
      alignItems: "center",
      justifyContent: "center",
      backgroundColor: colors.hi(0.9),
      boxShadow: "0px 2px 8px rgba(20,20,22,0.10)",
    },
  }),
);
