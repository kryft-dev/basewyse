import { router } from "expo-router";
import { useState } from "react";
import { ActivityIndicator, Pressable, StyleSheet, Text, View } from "react-native";

import { DealBoard } from "@/components/deal-board";
import { Glass } from "@/components/glass";
import { Icon } from "@/components/icon";
import { Screen } from "@/components/screen";
import type { ApiClient } from "@/lib/api";
import { formatMoney, totalOf } from "@/lib/deals";
import { useLiveQuery } from "@/lib/live-query";
import { useSession } from "@/lib/session";
import { themed, usePalette } from "@/lib/theme";

type View_ = "overview" | "board" | "leads";

const loadBoard = async (api: ApiClient) => {
  const [deals, pipeline] = await Promise.all([api.deal.list(), api.pipeline.get()]);
  return { deals, stages: pipeline.stages };
};
const loadLeads = (api: ApiClient) => api.lead.list({ status: "open" });
const loadOverview = (api: ApiClient) => api.sales.overview();

/**
 * Sales on the phone (CONTEXT.md: Pipeline, Lead): the overview, the board and open leads, live
 * over the socket. Setup, commission statements and the full dashboard are on the web.
 */
export default function Sales() {
  const styles = useStyles();
  const { can } = useSession();
  const views = (
    [
      ["overview", "Overview", can("sales.reports.view.own")],
      ["board", "Board", can("deal.view.own")],
      ["leads", "Leads", can("lead.view.own")],
    ] as const
  ).filter(([, , shown]) => shown);
  const [chosen, setView] = useState<View_ | null>(null);
  const view = chosen ?? views[0]?.[0] ?? "board";
  return (
    <Screen title="Sales" back>
      <Glass radius={20} style={styles.segments}>
        {views.map(([key, label]) => (
          <Pressable
            key={key}
            accessibilityRole="tab"
            accessibilityState={{ selected: view === key }}
            onPress={() => setView(key)}
            style={[styles.segment, view === key ? styles.segmentOn : null]}
          >
            <Text style={[styles.segmentText, view === key ? null : styles.segmentIdle]}>
              {label}
            </Text>
          </Pressable>
        ))}
      </Glass>
      {view === "overview" ? <Overview /> : view === "board" ? <Board /> : <Leads />}
    </Screen>
  );
}

function Loading() {
  const styles = useStyles();
  const colors = usePalette();
  return (
    <Glass radius={28} style={styles.empty}>
      <ActivityIndicator color={colors.accent} />
    </Glass>
  );
}

function Board() {
  const styles = useStyles();
  const board = useLiveQuery(loadBoard);
  if (board.error) {
    return <Text style={styles.error}>{board.error}</Text>;
  }
  if (!board.data) {
    return <Loading />;
  }
  const open = board.data.deals.filter((deal) => deal.outcome === "open");
  return (
    <>
      <Text style={styles.summary}>
        {open.length} open{open.length > 0 ? ` · ${totalOf(open)}` : ""}
      </Text>
      {board.data.deals.length === 0 ? (
        <Glass radius={28} style={styles.empty}>
          <Text style={styles.emptyTitle}>No deals yet</Text>
          <Text style={styles.emptyText}>Deals you own show up here.</Text>
        </Glass>
      ) : (
        <DealBoard deals={board.data.deals} stages={board.data.stages} />
      )}
    </>
  );
}

function Leads() {
  const styles = useStyles();
  const colors = usePalette();
  const leads = useLiveQuery(loadLeads);
  if (leads.error) {
    return <Text style={styles.error}>{leads.error}</Text>;
  }
  if (!leads.data) {
    return <Loading />;
  }
  if (leads.data.length === 0) {
    return (
      <Glass radius={28} style={styles.empty}>
        <Text style={styles.emptyTitle}>No open leads</Text>
        <Text style={styles.emptyText}>Leads given to you show up here. Add them on the web.</Text>
      </Glass>
    );
  }
  return (
    <Glass radius={26} style={styles.list}>
      {leads.data.map((lead, index) => (
        <Pressable
          key={lead.id}
          accessibilityRole="button"
          accessibilityLabel={`${lead.name}${lead.qualified ? ", qualified" : ""}, ${lead.touchCount} touches`}
          onPress={() => router.push({ pathname: "/sales/leads/[id]", params: { id: lead.id } })}
          style={({ pressed }) => [
            styles.row,
            index > 0 ? styles.rule : null,
            pressed ? styles.pressed : null,
          ]}
        >
          <View style={styles.rowText}>
            <Text style={styles.rowOver} numberOfLines={1}>
              {[lead.source?.name, lead.country].filter(Boolean).join(" · ") || "No source"}
            </Text>
            <Text style={styles.rowTitle} numberOfLines={2}>
              {lead.name}
            </Text>
            <Text style={styles.rowNote} numberOfLines={1}>
              {lead.touchCount === 0
                ? "No touches yet"
                : `${lead.touchCount} ${lead.touchCount === 1 ? "touch" : "touches"}`}
              {lead.qualified ? " · qualified" : ""}
            </Text>
          </View>
          <Icon name="chevron" size={16} strokeWidth={2} color={colors.muted} />
        </Pressable>
      ))}
    </Glass>
  );
}

const pct = (value: number | null) => (value === null ? "–" : `${Math.round(value * 100)}%`);

function Overview() {
  const styles = useStyles();
  const colors = usePalette();
  const overview = useLiveQuery(loadOverview);
  if (overview.error) {
    return <Text style={styles.error}>{overview.error}</Text>;
  }
  if (!overview.data) {
    return <Loading />;
  }
  const data = overview.data;
  const c = data.currency;
  const max = Math.max(1, ...data.funnel.map((one) => one.reached));
  return (
    <>
      <View style={styles.figures}>
        <Figure
          label="Open"
          value={formatMoney(data.open.valueMinor, c)}
          note={`${data.open.count} deals`}
        />
        <Figure label="Weighted" value={formatMoney(data.open.weightedMinor, c)} note="by stage" />
        <Figure
          label={`Won ${data.year}`}
          value={formatMoney(data.closed.wonValueMinor, c)}
          note={`${data.closed.won} won`}
        />
        <Figure
          label="Win rate"
          value={pct(data.closed.winRate)}
          note={`${data.closed.lost} lost`}
        />
      </View>
      {data.target ? (
        <Glass radius={26} style={styles.card}>
          <Text style={styles.cardTitle}>Forecast against target</Text>
          <Text style={styles.rowNote}>
            {formatMoney(data.target.actualMinor, c)} received ·{" "}
            {formatMoney(data.target.forecastMinor, c)} forecast
            {data.target.targetMinor === null
              ? ""
              : ` · ${formatMoney(data.target.targetMinor, c)} target`}
          </Text>
          <View style={styles.track}>
            <View
              style={[
                styles.fill,
                {
                  backgroundColor: colors.fg(0.3),
                  width: `${Math.min(100, (data.target.forecastMinor / Math.max(1, data.target.targetMinor ?? data.target.forecastMinor)) * 100)}%`,
                },
              ]}
            />
            <View
              style={[
                styles.fill,
                styles.over,
                {
                  backgroundColor: colors.ink,
                  width: `${Math.min(100, (data.target.actualMinor / Math.max(1, data.target.targetMinor ?? data.target.forecastMinor)) * 100)}%`,
                },
              ]}
            />
          </View>
        </Glass>
      ) : null}
      <Glass radius={26} style={styles.card}>
        <Text style={styles.cardTitle}>Funnel</Text>
        {data.funnel.map((one) => (
          <View
            key={one.stage.id}
            style={styles.barRow}
            accessibilityLabel={`${one.stage.name}: ${one.reached} reached, ${one.count} now`}
          >
            <Text style={styles.barLabel} numberOfLines={1}>
              {one.stage.name}
            </Text>
            <View style={styles.trackSmall}>
              <View
                style={[
                  styles.fill,
                  {
                    backgroundColor: one.stage.kind === "won" ? colors.goodDot : colors.accent,
                    width: `${Math.max(3, (one.reached / max) * 100)}%`,
                  },
                ]}
              />
            </View>
            <Text style={styles.barValue}>{one.reached}</Text>
          </View>
        ))}
      </Glass>
      {data.outreach.length > 0 ? (
        <Glass radius={26} style={styles.card}>
          <Text style={styles.cardTitle}>Outreach, 30 days</Text>
          {data.outreach.map((one) => (
            <View key={one.member.id} style={styles.barRow}>
              <Text style={styles.barLabel} numberOfLines={1}>
                {one.member.name}
              </Text>
              <Text style={styles.rowNote}>
                {one.out} out · {one.in} in
              </Text>
            </View>
          ))}
        </Glass>
      ) : null}
    </>
  );
}

function Figure({ label, value, note }: { label: string; value: string; note: string }) {
  const styles = useStyles();
  return (
    <Glass radius={24} style={styles.figure}>
      <Text style={styles.figureLabel}>{label}</Text>
      <Text style={styles.figureValue} numberOfLines={1} adjustsFontSizeToFit>
        {value}
      </Text>
      <Text style={styles.rowNote}>{note}</Text>
    </Glass>
  );
}

const useStyles = themed((colors) =>
  StyleSheet.create({
    segments: { flexDirection: "row", padding: 4, alignSelf: "flex-start" },
    segment: { height: 36, paddingHorizontal: 16, borderRadius: 16, justifyContent: "center" },
    segmentOn: { backgroundColor: colors.selected },
    segmentText: { fontSize: 14, fontWeight: "600", color: colors.ink },
    segmentIdle: { color: colors.muted },
    summary: { fontSize: 15, fontWeight: "600", color: colors.muted },
    error: { fontSize: 14, color: colors.bad },
    empty: { padding: 22, gap: 6, minHeight: 80, justifyContent: "center" },
    emptyTitle: { fontSize: 20, fontWeight: "700", color: colors.ink },
    emptyText: { fontSize: 15, lineHeight: 22, color: colors.muted },
    list: { overflow: "hidden" },
    row: { flexDirection: "row", alignItems: "center", gap: 12, padding: 14 },
    rule: { borderTopWidth: StyleSheet.hairlineWidth * 2, borderTopColor: colors.hairline },
    pressed: { backgroundColor: colors.hi(0.5) },
    rowText: { flex: 1, gap: 2 },
    rowOver: { fontSize: 12, fontWeight: "600", color: colors.muted },
    rowTitle: { fontSize: 15, fontWeight: "600", color: colors.ink },
    rowNote: { fontSize: 13, color: colors.muted },
    figures: { flexDirection: "row", flexWrap: "wrap", gap: 10 },
    figure: { flexBasis: "47%", flexGrow: 1, padding: 16, gap: 2 },
    figureLabel: { fontSize: 13, fontWeight: "600", color: colors.muted },
    figureValue: {
      fontSize: 22,
      fontWeight: "700",
      color: colors.ink,
      fontVariant: ["tabular-nums"],
    },
    card: { padding: 18, gap: 10 },
    cardTitle: { fontSize: 17, fontWeight: "700", color: colors.ink },
    track: {
      height: 18,
      borderRadius: 9,
      backgroundColor: colors.fg(0.06),
      overflow: "hidden",
    },
    trackSmall: {
      flex: 1,
      height: 12,
      borderRadius: 6,
      backgroundColor: colors.fg(0.06),
      overflow: "hidden",
    },
    fill: { position: "absolute", top: 0, bottom: 0, left: 0, borderRadius: 9 },
    over: { zIndex: 1 },
    barRow: { flexDirection: "row", alignItems: "center", gap: 10 },
    barLabel: { width: 110, fontSize: 14, fontWeight: "600", color: colors.ink },
    barValue: {
      width: 28,
      textAlign: "right",
      fontSize: 13,
      fontWeight: "600",
      color: colors.muted,
    },
  }),
);
