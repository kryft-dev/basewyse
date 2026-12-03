import { router } from "expo-router";
import { ActivityIndicator, Pressable, StyleSheet, Text, View } from "react-native";

import { Glass } from "@/components/glass";
import { Icon } from "@/components/icon";
import { Screen } from "@/components/screen";
import type { ApiClient } from "@/lib/api";
import { formatDay, formatMoney, initials, STAGES, stageWords, totalOf } from "@/lib/deals";
import type { Deal } from "@/lib/deals";
import { useLiveQuery } from "@/lib/live-query";
import { colors, shadow } from "@/lib/theme";

const loadDeals = (api: ApiClient) => api.deal.list();

const dotColors = {
  lead: "rgba(20,20,22,0.3)",
  contacted: "#5B8FD0",
  proposal: colors.accent,
  won: "#2BA36B",
  lost: "rgba(20,20,22,0.18)",
} as const;

/**
 * The Pipeline (CONTEXT.md): deals by stage, as a list for a phone's width. Tap a deal to move it,
 * win it or lose it. Live over the socket.
 */
export default function Pipeline() {
  const deals = useLiveQuery(loadDeals);
  const list = deals.data ?? [];
  const open = list.filter((deal) => deal.stage !== "won" && deal.stage !== "lost");

  return (
    <Screen
      title="Pipeline"
      back
      refreshing={deals.refreshing}
      onRefresh={() => void deals.refresh()}
    >
      {deals.data && list.length > 0 ? (
        <Text style={styles.summary}>
          {open.length} open{open.length > 0 ? ` · ${totalOf(open)}` : ""}
        </Text>
      ) : null}
      {deals.error ? <Text style={styles.error}>{deals.error}</Text> : null}
      {!deals.data ? (
        <Glass radius={28} style={styles.empty}>
          <ActivityIndicator color={colors.accent} />
        </Glass>
      ) : list.length === 0 ? (
        <Glass radius={28} style={styles.empty}>
          <Text style={styles.emptyTitle}>No deals yet</Text>
          <Text style={styles.emptyText}>
            Deals you own show up here. Add them on the web, then move them along from here.
          </Text>
        </Glass>
      ) : (
        STAGES.map((stage) => {
          const inStage = list.filter((deal) => deal.stage === stage);
          if (inStage.length === 0) {
            return null;
          }
          return (
            <View key={stage} style={styles.group}>
              <View style={styles.groupHead} accessibilityRole="header">
                <View style={[styles.dot, { backgroundColor: dotColors[stage] }]} />
                <Text style={styles.groupTitle}>
                  {stageWords[stage]} <Text style={styles.groupCount}>{inStage.length}</Text>
                </Text>
                <Text style={styles.groupTotal} numberOfLines={1}>
                  {totalOf(inStage)}
                </Text>
              </View>
              <Glass radius={26} style={styles.list}>
                {inStage.map((deal, index) => (
                  <DealRow key={deal.id} deal={deal} first={index === 0} />
                ))}
              </Glass>
            </View>
          );
        })
      )}
    </Screen>
  );
}

function DealRow({ deal, first }: { deal: Deal; first: boolean }) {
  const closed = deal.stage === "won" || deal.stage === "lost";
  const note =
    deal.stage === "won"
      ? deal.project
        ? `Project · ${deal.project.name}`
        : "No project yet"
      : deal.stage === "lost"
        ? (deal.closedReason ?? "")
        : deal.expectedCloseOn
          ? `${deal.overdue ? "Overdue · " : "Closes "}${formatDay(deal.expectedCloseOn)}`
          : null;
  return (
    <Pressable
      accessibilityRole="button"
      accessibilityLabel={`${deal.title}, ${deal.company.name}, ${formatMoney(deal.valueMinor, deal.currency)}, ${stageWords[deal.stage]}${deal.overdue ? ", overdue" : ""}`}
      accessibilityHint="Move it, win it or lose it"
      onPress={() => router.push({ pathname: "/pipeline/[id]", params: { id: deal.id } })}
      style={({ pressed }) => [
        styles.row,
        first ? null : styles.rule,
        pressed ? styles.pressed : null,
      ]}
    >
      <View style={styles.text}>
        <Text style={styles.company} numberOfLines={1}>
          {deal.company.name}
        </Text>
        <Text style={styles.title} numberOfLines={2}>
          {deal.title}
        </Text>
        {note ? (
          <Text
            style={[
              styles.note,
              deal.overdue ? styles.overdue : null,
              deal.stage === "won" ? styles.wonNote : null,
            ]}
            numberOfLines={1}
          >
            {note}
          </Text>
        ) : null}
      </View>
      <View style={styles.side}>
        <Text style={[styles.value, closed ? styles.closedValue : null]}>
          {formatMoney(deal.valueMinor, deal.currency)}
        </Text>
        <View style={styles.sideRow}>
          <View style={styles.avatar}>
            <Text style={styles.avatarText}>{initials(deal.owner.name)}</Text>
          </View>
          <Icon name="chevron" size={16} strokeWidth={2} color={colors.muted} />
        </View>
      </View>
    </Pressable>
  );
}

const styles = StyleSheet.create({
  summary: { fontSize: 15, fontWeight: "600", color: colors.muted, marginTop: -6 },
  error: { fontSize: 14, color: colors.accentText },
  group: { gap: 8 },
  groupHead: { flexDirection: "row", alignItems: "center", gap: 8, paddingHorizontal: 6 },
  dot: { width: 10, height: 10, borderRadius: 5 },
  groupTitle: { fontSize: 17, fontWeight: "600", color: colors.ink },
  groupCount: { fontSize: 14, fontWeight: "500", color: colors.muted },
  groupTotal: {
    flex: 1,
    textAlign: "right",
    fontSize: 14,
    fontWeight: "600",
    color: colors.muted,
    fontVariant: ["tabular-nums"],
  },
  list: { overflow: "hidden" },
  row: { flexDirection: "row", alignItems: "center", gap: 12, padding: 14, paddingRight: 12 },
  rule: { borderTopWidth: StyleSheet.hairlineWidth * 2, borderTopColor: colors.hairline },
  pressed: { backgroundColor: "rgba(255,255,255,0.5)" },
  text: { flex: 1, gap: 2 },
  company: { fontSize: 12, fontWeight: "600", color: colors.muted },
  title: { fontSize: 15, fontWeight: "600", color: colors.ink },
  note: { fontSize: 13, color: colors.muted },
  overdue: { color: colors.accentText, fontWeight: "600" },
  wonNote: { color: "#1E7A4F", fontWeight: "600" },
  side: { alignItems: "flex-end", gap: 6 },
  sideRow: { flexDirection: "row", alignItems: "center", gap: 6 },
  value: { fontSize: 16, fontWeight: "700", color: colors.ink, fontVariant: ["tabular-nums"] },
  closedValue: { color: colors.muted },
  avatar: {
    width: 26,
    height: 26,
    borderRadius: 13,
    alignItems: "center",
    justifyContent: "center",
    backgroundColor: colors.ink,
    boxShadow: shadow.chip,
  },
  avatarText: { fontSize: 10, fontWeight: "600", color: "#FFFFFF" },
  empty: { padding: 22, gap: 6, alignItems: "flex-start", minHeight: 80, justifyContent: "center" },
  emptyTitle: { fontSize: 20, fontWeight: "700", color: colors.ink },
  emptyText: { fontSize: 15, lineHeight: 22, color: colors.muted },
});
