import { useLocalSearchParams } from "expo-router";
import { useCallback, useState } from "react";
import { ActivityIndicator, StyleSheet, Text, TextInput, View } from "react-native";

import { Button } from "@/components/button";
import { Glass } from "@/components/glass";
import { Screen } from "@/components/screen";
import { describeError } from "@/lib/api";
import type { ApiClient } from "@/lib/api";
import { useBrand } from "@/lib/brand";
import { useLiveQuery } from "@/lib/live-query";
import { approvalWords } from "@/lib/production";
import { useSession } from "@/lib/session";
import { radius, themed, usePalette } from "@/lib/theme";

/**
 * One approval asked of the client: what it is, and a yes or a request for changes with a note.
 * The answer is a record with their name on it; a final render waits for an approved preview.
 */
export default function PortalApprovalScreen() {
  const styles = useStyles();
  const colors = usePalette();
  const { id } = useLocalSearchParams<{ id: string }>();
  const { api } = useSession();
  const { accent } = useBrand();
  const page = useLiveQuery(
    useCallback((client: ApiClient) => client.portal.approvals.get({ id }), [id]),
  );
  const [note, setNote] = useState("");
  const [busy, setBusy] = useState<"approved" | "rejected" | null>(null);
  const [error, setError] = useState<string | null>(null);
  const approval = page.data;

  async function decide(decision: "approved" | "rejected") {
    if (!api) {
      return;
    }
    setBusy(decision);
    setError(null);
    try {
      await api.portal.approvals.decide({ id, decision, note: note.trim() || undefined });
      await page.refresh();
    } catch (error_) {
      setError(describeError(error_));
    } finally {
      setBusy(null);
    }
  }

  return (
    <Screen
      title={approval?.title ?? "Approval"}
      overline={approval?.project?.name}
      back
      refreshing={page.refreshing}
      onRefresh={() => void page.refresh()}
    >
      {!approval ? (
        <Glass radius={28} style={styles.card}>
          <ActivityIndicator color={accent} />
        </Glass>
      ) : (
        <>
          <Glass radius={28} style={styles.card}>
            <Text style={styles.overline}>
              {approval.kind === "preview" ? "Preview to approve" : "Approval"} · asked by{" "}
              {approval.requestedBy.name}
            </Text>
            <View style={styles.row}>
              <View style={[styles.pill, approval.status === "pending" && styles.pillWait]}>
                <Text style={styles.pillText}>{approvalWords[approval.status]}</Text>
              </View>
            </View>
            {approval.asset ? (
              <Text style={styles.body}>
                To look at: {approval.asset.name}. Open it in the portal on the web to watch it at
                full size.
              </Text>
            ) : null}
            {approval.details ? <Text style={styles.body}>{approval.details}</Text> : null}
          </Glass>
          {approval.status === "pending" ? (
            <Glass radius={28} style={styles.card}>
              <Text style={styles.label}>Note for the team</Text>
              <TextInput
                value={note}
                onChangeText={setNote}
                multiline
                placeholder="What to change, or that it is good to go"
                placeholderTextColor={colors.muted}
                style={styles.input}
                accessibilityLabel="Note for the team"
              />
              {error ? <Text style={styles.error}>{error}</Text> : null}
              <Button
                label="Approve"
                busy={busy === "approved"}
                disabled={busy !== null}
                onPress={() => void decide("approved")}
              />
              <Button
                label="Ask for changes"
                variant="glass"
                busy={busy === "rejected"}
                disabled={busy !== null}
                onPress={() => void decide("rejected")}
              />
              <Text style={styles.small}>
                Your answer is recorded with your name.
                {approval.kind === "preview"
                  ? " The final render goes ahead once you approve."
                  : ""}
              </Text>
            </Glass>
          ) : (
            <Glass radius={28} style={styles.card}>
              <Text style={styles.body}>
                {approval.status === "withdrawn"
                  ? "The team withdrew this request."
                  : approval.status === "approved"
                    ? "You approved it."
                    : "You asked for changes."}
              </Text>
              {approval.note ? <Text style={styles.small}>“{approval.note}”</Text> : null}
            </Glass>
          )}
        </>
      )}
    </Screen>
  );
}

const useStyles = themed((colors) =>
  StyleSheet.create({
    card: { padding: 20, gap: 12 },
    overline: { fontSize: 13, fontWeight: "600", color: colors.muted },
    row: { flexDirection: "row" },
    pill: {
      height: 28,
      paddingHorizontal: 12,
      borderRadius: radius.pill,
      backgroundColor: colors.selected,
      justifyContent: "center",
    },
    pillWait: { backgroundColor: colors.waitTint(0.2) },
    pillText: { fontSize: 13, fontWeight: "600", color: colors.ink },
    body: { fontSize: 15, lineHeight: 21, color: colors.ink },
    small: { fontSize: 13, lineHeight: 18, color: colors.muted },
    label: { fontSize: 13, fontWeight: "600", color: colors.muted },
    input: {
      minHeight: 96,
      borderRadius: radius.control,
      borderCurve: "continuous",
      backgroundColor: colors.selected,
      paddingHorizontal: 16,
      paddingVertical: 12,
      fontSize: 15,
      color: colors.ink,
      textAlignVertical: "top",
    },
    error: { fontSize: 14, color: colors.bad },
  }),
);
