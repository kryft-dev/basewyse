import { useLocalSearchParams } from "expo-router";
import { useCallback, useState } from "react";
import { ActivityIndicator, Pressable, StyleSheet, Text, View } from "react-native";

import { Button } from "@/components/button";
import { Field } from "@/components/field";
import { Icon } from "@/components/icon";
import { Sheet } from "@/components/sheet";
import { when } from "@/components/task-row";
import { describeError } from "@/lib/api";
import type { ApiClient } from "@/lib/api";
import { useLiveQuery } from "@/lib/live-query";
import { useSession } from "@/lib/session";
import { themed, usePalette } from "@/lib/theme";

type LeadPage = Awaited<ReturnType<ApiClient["lead"]["get"]>>;
type Channel = LeadPage["touches"][number]["channel"];

const CHANNELS: ReadonlyArray<[Channel, string]> = [
  ["email", "Email"],
  ["linkedin", "LinkedIn"],
  ["platform", "Platform"],
  ["social", "Social DM"],
  ["call", "Call"],
  ["meeting", "Meeting"],
];
const channelWords = new Map<string, string>([...CHANNELS, ["other", "Other"]]);

/**
 * One lead on the phone (CONTEXT.md: Lead, Outreach log): its checks, its briefs, and its touches,
 * with a quick way to log one. Nothing here sends anything: the rep writes from their own apps.
 */
export default function LeadSheet() {
  const styles = useStyles();
  const colors = usePalette();
  const { id } = useLocalSearchParams<{ id: string }>();
  const page = useLiveQuery(useCallback((client: ApiClient) => client.lead.get({ id }), [id]));
  return (
    <Sheet title={page.data?.name ?? "Lead"}>
      {page.data ? (
        <LeadBody lead={page.data} reload={page.reload} />
      ) : page.error ? (
        <Text style={styles.error}>{page.error}</Text>
      ) : (
        <ActivityIndicator color={colors.accent} />
      )}
    </Sheet>
  );
}

function Chip({ label, on, onPress }: { label: string; on: boolean; onPress: () => void }) {
  const styles = useStyles();
  return (
    <Pressable
      accessibilityRole="radio"
      accessibilityState={{ checked: on }}
      onPress={onPress}
      style={[styles.chip, on ? styles.chipOn : null]}
    >
      <Text style={[styles.chipText, on ? styles.chipTextOn : null]}>{label}</Text>
    </Pressable>
  );
}

function LeadBody({ lead, reload }: { lead: LeadPage; reload: () => void }) {
  const styles = useStyles();
  const colors = usePalette();
  const { api } = useSession();
  const [channel, setChannel] = useState<Channel>("email");
  const [direction, setDirection] = useState<"out" | "in">("out");
  const [note, setNote] = useState("");
  const [proofUrl, setProofUrl] = useState("");
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);

  async function act(run: (client: ApiClient) => Promise<object>) {
    if (!api) {
      return;
    }
    setBusy(true);
    setError(null);
    try {
      await run(api);
      reload();
    } catch (error_) {
      setError(describeError(error_));
    }
    setBusy(false);
  }

  return (
    <>
      <Text style={styles.meta}>
        {[lead.source?.name, lead.country, lead.owner?.name ?? "nobody's yet"]
          .filter(Boolean)
          .join(" · ")}
      </Text>
      {lead.contact ? <Text style={styles.body}>{lead.contact}</Text> : null}

      <Text style={styles.label}>Qualification</Text>
      {lead.qualificationChecks.map((check) => {
        const passed = lead.checks[check.key] === true;
        return (
          <Pressable
            key={check.key}
            accessibilityRole="checkbox"
            accessibilityState={{ checked: passed, disabled: !lead.canWork }}
            disabled={!lead.canWork || lead.status !== "open"}
            onPress={() =>
              void act((client) =>
                client.lead.check({ id: lead.id, checks: { [check.key]: !passed } }),
              )
            }
            style={[styles.check, passed ? styles.checkOn : null]}
          >
            <View style={[styles.box, passed ? styles.boxOn : null]}>
              {passed ? (
                <Icon name="check" size={13} strokeWidth={2.6} color={colors.onInk} />
              ) : null}
            </View>
            <Text style={styles.checkText}>{check.label}</Text>
          </Pressable>
        );
      })}

      {lead.briefs.length > 0 ? <Text style={styles.label}>Briefs</Text> : null}
      {lead.briefs.map((brief) => (
        <View key={brief.id} style={styles.card}>
          <Text style={styles.cardTitle}>{brief.summary}</Text>
          <Text style={styles.meta}>
            {brief.byAgent ?? brief.writtenBy.name} · {when(brief.createdAt)}
          </Text>
          <Text style={styles.body} numberOfLines={12}>
            {brief.body}
          </Text>
          {brief.doneAt === null && brief.forMember.id === lead.owner?.id ? (
            <Button
              variant="glass"
              label="Done"
              onPress={() => void act((client) => client.brief.done({ id: brief.id }))}
            />
          ) : null}
        </View>
      ))}

      {lead.canLog && lead.status !== "converted" ? (
        <>
          <Text style={styles.label}>Log a touch</Text>
          <View style={styles.chips} accessibilityRole="radiogroup">
            {CHANNELS.map(([key, label]) => (
              <Chip key={key} label={label} on={channel === key} onPress={() => setChannel(key)} />
            ))}
          </View>
          <View style={styles.chips} accessibilityRole="radiogroup">
            <Chip label="We wrote" on={direction === "out"} onPress={() => setDirection("out")} />
            <Chip label="They replied" on={direction === "in"} onPress={() => setDirection("in")} />
          </View>
          <Field
            label="Proof link"
            value={proofUrl}
            onChangeText={setProofUrl}
            placeholder="https://"
            autoCapitalize="none"
          />
          <Field label="Note" value={note} onChangeText={setNote} placeholder="What was said" />
          {error ? <Text style={styles.error}>{error}</Text> : null}
          <Button
            label="Log touch"
            busy={busy}
            onPress={() =>
              void act(async (client) => {
                const made = await client.outreach.log({
                  leadId: lead.id,
                  channel,
                  direction,
                  note: note.trim() || undefined,
                  proofUrl: proofUrl.trim() || undefined,
                });
                setNote("");
                setProofUrl("");
                return made;
              })
            }
          />
        </>
      ) : null}

      <Text style={styles.label}>Outreach log</Text>
      {lead.touches.length === 0 ? <Text style={styles.meta}>No touches yet.</Text> : null}
      {lead.touches.map((touch) => (
        <View key={touch.id} style={styles.touch}>
          <Text style={[styles.cardTitle, touch.correctedBy.length > 0 ? styles.struck : null]}>
            {channelWords.get(touch.channel)} · {touch.direction === "out" ? "sent" : "came in"}
          </Text>
          <Text style={styles.meta}>
            {touch.member.name}
            {touch.byAgent ? ` (via ${touch.byAgent})` : ""} · {when(touch.happenedAt)}
          </Text>
          {touch.note ? <Text style={styles.body}>{touch.note}</Text> : null}
        </View>
      ))}
    </>
  );
}

const useStyles = themed((colors) =>
  StyleSheet.create({
    meta: { fontSize: 14, color: colors.muted },
    body: { fontSize: 15, lineHeight: 21, color: colors.ink },
    error: { fontSize: 14, color: colors.bad },
    label: { fontSize: 15, fontWeight: "700", color: colors.ink, marginTop: 6 },
    check: {
      flexDirection: "row",
      alignItems: "flex-start",
      gap: 10,
      padding: 12,
      borderRadius: 16,
      backgroundColor: colors.fg(0.04),
    },
    checkOn: { backgroundColor: colors.goodTint(0.1) },
    box: {
      width: 20,
      height: 20,
      borderRadius: 7,
      borderWidth: 1.5,
      borderColor: colors.fg(0.3),
      alignItems: "center",
      justifyContent: "center",
    },
    boxOn: { backgroundColor: colors.ink, borderColor: colors.ink },
    checkText: { flex: 1, fontSize: 14, lineHeight: 20, color: colors.ink },
    card: { gap: 6, padding: 14, borderRadius: 20, backgroundColor: colors.hi(0.6) },
    cardTitle: { fontSize: 15, fontWeight: "600", color: colors.ink },
    chips: { flexDirection: "row", flexWrap: "wrap", gap: 6 },
    chip: {
      height: 36,
      paddingHorizontal: 14,
      borderRadius: 18,
      justifyContent: "center",
      backgroundColor: colors.fg(0.05),
    },
    chipOn: { backgroundColor: colors.ink },
    chipText: { fontSize: 14, fontWeight: "600", color: colors.muted },
    chipTextOn: { color: colors.onInk },
    touch: {
      gap: 2,
      paddingVertical: 8,
      borderTopWidth: StyleSheet.hairlineWidth * 2,
      borderTopColor: colors.hairline,
    },
    struck: { textDecorationLine: "line-through", color: colors.muted },
  }),
);
