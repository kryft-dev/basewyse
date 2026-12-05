import { router, useLocalSearchParams } from "expo-router";
import { useCallback, useState } from "react";
import { ActivityIndicator, Pressable, StyleSheet, Text, View } from "react-native";

import { Button } from "@/components/button";
import { Field } from "@/components/field";
import { Icon } from "@/components/icon";
import { Sheet } from "@/components/sheet";
import { StagePill } from "@/components/stage-pill";
import { describeError } from "@/lib/api";
import type { ApiClient } from "@/lib/api";
import { formatDay, formatMoney, hasStarted } from "@/lib/deals";
import type { DealPage, Pipeline } from "@/lib/deals";
import { useInbox } from "@/lib/inbox";
import { useLiveQuery } from "@/lib/live-query";
import { useSession } from "@/lib/session";
import { shadow, themed, usePalette } from "@/lib/theme";

type Mode = "actions" | "win" | "lose";

/**
 * One deal over the Pipeline: move it to another stage, win it (starting its project, for owners
 * and admins) or lose it with a reason.
 */
export default function DealSheet() {
  const styles = useStyles();
  const colors = usePalette();
  const { id } = useLocalSearchParams<{ id: string }>();
  const page = useLiveQuery(
    useCallback(
      async (client: ApiClient) => {
        const [deal, pipeline] = await Promise.all([
          client.deal.get({ id }),
          client.pipeline.get(),
        ]);
        return { deal, pipeline };
      },
      [id],
    ),
  );
  const deal = page.data?.deal;

  return (
    <Sheet title={deal?.title ?? "Deal"}>
      {deal && page.data ? (
        <DealActions deal={deal} pipeline={page.data.pipeline} reload={page.reload} />
      ) : page.error ? (
        <Text style={styles.error}>{page.error}</Text>
      ) : (
        <ActivityIndicator color={colors.accent} />
      )}
    </Sheet>
  );
}

function DealActions({
  deal,
  pipeline,
  reload,
}: {
  deal: DealPage;
  pipeline: Pipeline;
  reload: () => void;
}) {
  const styles = useStyles();
  const colors = usePalette();
  const { api } = useSession();
  const { membershipId } = useInbox();
  const [mode, setMode] = useState<Mode>("actions");
  const [reason, setReason] = useState("");
  const [reasonId, setReasonId] = useState<string | null>(null);
  const [startProject, setStartProject] = useState(true);
  const [busy, setBusy] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);
  const started = hasStarted(deal);
  const offerProject = deal.canStartProject && deal.project === null;

  async function act(key: string, run: (client: ApiClient) => Promise<object>, close: boolean) {
    if (!api) {
      return;
    }
    setBusy(key);
    setError(null);
    try {
      await run(api);
      if (close) {
        router.back();
        return;
      }
      reload();
    } catch (error_) {
      setError(describeError(error_));
    }
    setBusy(null);
  }

  const summary = (
    <View style={styles.summary}>
      <View style={styles.summaryRow}>
        <StagePill stage={deal.stage} />
        <Text style={styles.value}>{formatMoney(deal.valueMinor, deal.currency)}</Text>
      </View>
      <Text style={styles.meta} numberOfLines={2}>
        {deal.company.name} · {deal.owner.name}
        {deal.expectedCloseOn && deal.outcome === "open"
          ? ` · ${deal.overdue ? "overdue since" : "closes"} ${formatDay(deal.expectedCloseOn)}`
          : ""}
      </Text>
      {deal.closedReason ? (
        <Text style={styles.reason}>
          {deal.outcome === "won" ? "Won: " : "Lost: "}
          {deal.closedReason}
        </Text>
      ) : null}
    </View>
  );

  if (mode === "lose") {
    return (
      <>
        {summary}
        {pipeline.lostReasons.length > 0 ? (
          <View style={styles.chips} accessibilityRole="radiogroup">
            {pipeline.lostReasons.map((one) => {
              const current = reasonId === one.id;
              return (
                <Pressable
                  key={one.id}
                  accessibilityRole="radio"
                  accessibilityState={{ checked: current }}
                  onPress={() => {
                    setReasonId(current ? null : one.id);
                    setError(null);
                  }}
                  style={[styles.chip, current ? styles.chipOn : null]}
                >
                  <Text style={[styles.chipText, current ? styles.chipTextOn : null]}>
                    {one.name}
                  </Text>
                </Pressable>
              );
            })}
          </View>
        ) : null}
        <Field
          label={pipeline.lostReasons.length > 0 ? "In a few words (optional)" : "Why was it lost?"}
          value={reason}
          onChangeText={(text) => {
            setReason(text);
            setError(null);
          }}
          placeholder="They went with a cheaper studio"
          autoFocus
          maxLength={500}
          error={error}
        />
        <Button
          label="Mark as lost"
          busy={busy === "lose"}
          onPress={() => {
            if (!reason.trim() && !reasonId) {
              setError("Say why, so the next deal goes better.");
              return;
            }
            void act(
              "lose",
              (client) =>
                client.deal.lose({
                  id: deal.id,
                  reason: reason.trim() || undefined,
                  lostReasonId: reasonId ?? undefined,
                }),
              true,
            );
          }}
        />
        <Button variant="glass" label="Back" onPress={() => setMode("actions")} />
      </>
    );
  }

  if (mode === "win") {
    const alreadyWon = deal.outcome === "won";
    return (
      <>
        {summary}
        {alreadyWon ? null : (
          <Field
            label="Why did we win it? (optional)"
            value={reason}
            onChangeText={setReason}
            placeholder="Best portfolio"
            maxLength={500}
          />
        )}
        {offerProject ? (
          <Pressable
            accessibilityRole="checkbox"
            accessibilityState={{ checked: startProject }}
            onPress={() => setStartProject((current) => !current)}
            style={[styles.choice, startProject ? styles.choiceOn : null]}
          >
            <View style={[styles.check, startProject ? styles.checkOn : null]}>
              {startProject ? (
                <Icon name="check" size={14} strokeWidth={2.6} color={colors.onInk} />
              ) : null}
            </View>
            <View style={styles.choiceText}>
              <Text style={styles.choiceTitle}>Start the project</Text>
              <Text style={styles.choiceSub}>
                “{deal.title}” for {deal.company.name},{" "}
                {deal.owner.id === membershipId
                  ? "with you managing it."
                  : `with ${deal.owner.name} and you managing it.`}
              </Text>
            </View>
          </Pressable>
        ) : deal.canStartProject ? null : (
          <Text style={styles.meta}>An owner or admin starts the project for a won deal.</Text>
        )}
        {error ? <Text style={styles.error}>{error}</Text> : null}
        <Button
          label={alreadyWon ? "Start the project" : "Mark as won"}
          busy={busy === "win"}
          onPress={() =>
            void act(
              "win",
              (client) =>
                client.deal.win({
                  id: deal.id,
                  reason: reason.trim() || undefined,
                  project: offerProject && startProject ? { mode: "create" } : undefined,
                }),
              true,
            )
          }
        />
        <Button variant="glass" label="Back" onPress={() => setMode("actions")} />
      </>
    );
  }

  return (
    <>
      {summary}
      {started ? null : (
        <View style={styles.stages}>
          <Text style={styles.label}>{deal.outcome === "open" ? "Move to" : "Reopen in"}</Text>
          <View style={styles.chips} accessibilityRole="radiogroup">
            {pipeline.stages.flatMap((stage) => {
              if (stage.kind !== "open") {
                return [];
              }
              const current = deal.stage.id === stage.id;
              return (
                <Pressable
                  key={stage.id}
                  accessibilityRole="radio"
                  accessibilityState={{ checked: current, busy: busy === stage.id }}
                  disabled={current || busy !== null}
                  onPress={() =>
                    void act(
                      stage.id,
                      (client) => client.deal.move({ id: deal.id, stageId: stage.id }),
                      false,
                    )
                  }
                  style={[styles.chip, current ? styles.chipOn : null]}
                >
                  {busy === stage.id ? (
                    <ActivityIndicator size="small" color={colors.ink} />
                  ) : (
                    <Text style={[styles.chipText, current ? styles.chipTextOn : null]}>
                      {stage.name}
                    </Text>
                  )}
                </Pressable>
              );
            })}
          </View>
        </View>
      )}
      {error ? <Text style={styles.error}>{error}</Text> : null}
      {deal.outcome !== "won" ? (
        <Button
          label="Mark as won"
          icon={<Icon name="check" size={20} strokeWidth={2.2} />}
          onPress={() => {
            setReason("");
            setMode("win");
          }}
        />
      ) : null}
      {deal.outcome === "won" && offerProject ? (
        <Button
          label="Start the project"
          icon={<Icon name="projects" size={20} />}
          onPress={() => setMode("win")}
        />
      ) : null}
      {deal.project ? (
        <Button
          variant="glass"
          label={`Open ${deal.project.name}`}
          icon={<Icon name="projects" size={20} />}
          onPress={() => {
            const projectId = deal.project?.id ?? "";
            router.back();
            router.push({ pathname: "/projects/[id]", params: { id: projectId } });
          }}
        />
      ) : null}
      {!started && deal.outcome !== "lost" ? (
        <Button
          variant="glass"
          label="Mark as lost"
          icon={<Icon name="close" size={18} strokeWidth={2.2} />}
          onPress={() => {
            setReason("");
            setMode("lose");
          }}
        />
      ) : null}
    </>
  );
}

const useStyles = themed((colors) =>
  StyleSheet.create({
    summary: { gap: 6 },
    summaryRow: { flexDirection: "row", alignItems: "center", gap: 10 },
    value: { fontSize: 20, fontWeight: "700", color: colors.ink, fontVariant: ["tabular-nums"] },
    meta: { fontSize: 14, color: colors.muted },
    reason: { fontSize: 14, color: colors.ink },
    error: { fontSize: 14, color: colors.bad },
    label: { fontSize: 14, fontWeight: "600", color: colors.ink },
    stages: { gap: 8 },
    chips: {
      flexDirection: "row",
      gap: 4,
      padding: 4,
      borderRadius: 22,
      borderCurve: "continuous",
      backgroundColor: colors.fg(0.05),
    },
    chip: {
      flex: 1,
      height: 38,
      borderRadius: 19,
      alignItems: "center",
      justifyContent: "center",
    },
    chipOn: { backgroundColor: colors.selected, boxShadow: shadow.chip },
    chipText: { fontSize: 14, fontWeight: "600", color: colors.muted },
    chipTextOn: { color: colors.ink },
    choice: {
      flexDirection: "row",
      gap: 12,
      padding: 14,
      borderRadius: 20,
      borderCurve: "continuous",
      backgroundColor: colors.fg(0.04),
    },
    choiceOn: { backgroundColor: colors.selected, boxShadow: shadow.chip },
    check: {
      width: 22,
      height: 22,
      borderRadius: 11,
      borderWidth: 1.5,
      borderColor: colors.fg(0.3),
      alignItems: "center",
      justifyContent: "center",
    },
    checkOn: { backgroundColor: colors.ink, borderColor: colors.ink },
    choiceText: { flex: 1, gap: 2 },
    choiceTitle: { fontSize: 15, fontWeight: "600", color: colors.ink },
    choiceSub: { fontSize: 13, lineHeight: 18, color: colors.muted },
  }),
);
