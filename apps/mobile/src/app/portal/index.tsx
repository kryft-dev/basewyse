import { router } from "expo-router";
import { ActivityIndicator, Pressable, StyleSheet, Text, View } from "react-native";

import { Glass } from "@/components/glass";
import { Icon } from "@/components/icon";
import { Screen } from "@/components/screen";
import { StatusPill } from "@/components/status-pill";
import { useLiveQuery } from "@/lib/live-query";
import { formatAmounts } from "@/lib/money";
import { loadPortal } from "@/lib/portal";
import type { PortalHome } from "@/lib/portal";
import { useBrand } from "@/lib/brand";
import { useSession } from "@/lib/session";
import { colors } from "@/lib/theme";

/** The portal's Projects tab: the company's projects, their status, and their conversations. */
export default function PortalProjects() {
  const { workspace } = useSession();
  const home = useLiveQuery(loadPortal);
  const data = home.data;
  const { accent } = useBrand();

  return (
    <Screen
      title="Projects"
      overline={
        data?.company ? `${workspace?.name ?? ""} · for ${data.company.name}` : workspace?.name
      }
      refreshing={home.refreshing}
      onRefresh={() => void home.refresh()}
    >
      {home.error ? <Text style={styles.error}>{home.error}</Text> : null}
      {!data ? (
        <Glass radius={28} style={styles.empty}>
          <ActivityIndicator color={accent} />
        </Glass>
      ) : !data.company ? (
        <Glass radius={28} style={styles.empty}>
          <Text style={styles.emptyTitle}>Nothing here yet</Text>
          <Text style={styles.emptyText}>
            Your portal is not linked to a company. Ask the team who invited you.
          </Text>
        </Glass>
      ) : (
        <>
          {data.owed.length > 0 ? (
            <Pressable accessibilityRole="link" onPress={() => router.push("/portal/invoices")}>
              <Glass radius={28} style={styles.owed}>
                <Text style={styles.owedLabel}>To pay</Text>
                <Text style={styles.owedValue}>{formatAmounts(data.owed)}</Text>
              </Glass>
            </Pressable>
          ) : null}
          {data.projects.length === 0 ? (
            <Glass radius={28} style={styles.empty}>
              <Text style={styles.emptyTitle}>No projects yet</Text>
              <Text style={styles.emptyText}>
                Projects for {data.company.name} show up here once they start.
              </Text>
            </Glass>
          ) : (
            data.projects.map((project) => <ProjectCard key={project.id} project={project} />)
          )}
        </>
      )}
    </Screen>
  );
}

function ProjectCard({ project }: { project: PortalHome["projects"][number] }) {
  const unread = project.unreadCount > 0;
  const { accent } = useBrand();
  return (
    <Pressable
      accessibilityRole="link"
      accessibilityLabel={`${project.name}, ${project.status.replace("_", " ")}${unread ? `, ${project.unreadCount} unread` : ""}`}
      disabled={!project.channelId}
      onPress={() =>
        project.channelId
          ? router.push({ pathname: "/channels/[id]", params: { id: project.channelId } })
          : undefined
      }
      style={({ pressed }) => (pressed ? styles.pressed : null)}
    >
      <Glass radius={28} style={styles.card}>
        <View style={styles.cardTop}>
          <View style={styles.initial}>
            <Text style={styles.initialText}>{project.name.trim().charAt(0).toUpperCase()}</Text>
          </View>
          <View style={styles.cardText}>
            <Text style={styles.name} numberOfLines={1}>
              {project.name}
            </Text>
            <View style={styles.pill}>
              <StatusPill status={project.status} />
            </View>
          </View>
        </View>
        <View style={styles.cardBottom}>
          <Icon name="chat" size={17} color={colors.muted} />
          <Text style={styles.talk}>Conversation with the team</Text>
          {unread ? (
            <View style={[styles.badge, { backgroundColor: accent }]}>
              <Text style={styles.badgeText}>{project.unreadCount}</Text>
            </View>
          ) : (
            <Icon name="chevron" size={18} color={colors.muted} />
          )}
        </View>
      </Glass>
    </Pressable>
  );
}

const styles = StyleSheet.create({
  error: { fontSize: 14, color: colors.accentText },
  empty: { padding: 22, minHeight: 80, justifyContent: "center", gap: 6 },
  emptyTitle: { fontSize: 17, fontWeight: "600", color: colors.ink },
  emptyText: { fontSize: 15, lineHeight: 21, color: colors.muted },
  owed: { paddingHorizontal: 20, paddingVertical: 16, gap: 2 },
  owedLabel: { fontSize: 13, fontWeight: "600", color: colors.muted },
  owedValue: { fontSize: 24, fontWeight: "700", color: colors.ink, letterSpacing: -0.3 },
  pressed: { opacity: 0.85, transform: [{ scale: 0.99 }] },
  card: { padding: 18, gap: 14 },
  cardTop: { flexDirection: "row", alignItems: "center", gap: 14 },
  initial: {
    width: 46,
    height: 46,
    borderRadius: 16,
    borderCurve: "continuous",
    backgroundColor: "rgba(255,255,255,0.9)",
    alignItems: "center",
    justifyContent: "center",
  },
  initialText: { fontSize: 18, fontWeight: "700", color: colors.ink },
  cardText: { flex: 1, gap: 6 },
  name: { fontSize: 18, fontWeight: "600", color: colors.ink },
  pill: { flexDirection: "row" },
  cardBottom: {
    flexDirection: "row",
    alignItems: "center",
    gap: 8,
    paddingTop: 12,
    borderTopWidth: StyleSheet.hairlineWidth,
    borderTopColor: colors.hairline,
  },
  talk: { flex: 1, fontSize: 15, color: colors.muted },
  badge: {
    minWidth: 26,
    height: 26,
    borderRadius: 13,
    paddingHorizontal: 8,
    alignItems: "center",
    justifyContent: "center",
  },
  badgeText: { fontSize: 13, fontWeight: "700", color: colors.ink },
});
