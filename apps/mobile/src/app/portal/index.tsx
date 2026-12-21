import { router } from "expo-router";
import { ActivityIndicator, Pressable, StyleSheet, Text, View } from "react-native";

import { Glass } from "@/components/glass";
import { Icon } from "@/components/icon";
import { PortalWaitingOnYou } from "@/components/portal-waiting-on-you";
import { ProgrammeGroups } from "@/components/programme-groups";
import { Screen } from "@/components/screen";
import { StatusPill } from "@/components/status-pill";
import type { ApiClient } from "@/lib/api";
import { useLiveQuery } from "@/lib/live-query";
import { formatAmounts } from "@/lib/money";
import { loadPortal } from "@/lib/portal";
import { stageWords, STAGES } from "@/lib/production";
import type { PortalApproval } from "@/lib/production";
import type { PortalHome } from "@/lib/portal";
import { useBrand } from "@/lib/brand";
import { useSession } from "@/lib/session";
import { themed, usePalette } from "@/lib/theme";

/** The portal's Projects tab: the company's projects, their status, and their conversations. */
export default function PortalProjects() {
  const styles = useStyles();
  const { workspace } = useSession();
  const home = useLiveQuery(loadPortal);
  const approvals = useLiveQuery(loadApprovals);
  const data = home.data;
  const waiting = (approvals.data ?? []).filter((one) => one.status === "pending");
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
          <PortalWaitingOnYou requests={data.clientRequests} showProject>
            {waiting.length > 0 ? <WaitingApprovals approvals={waiting} /> : null}
          </PortalWaitingOnYou>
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
            <ProgrammeGroups direct="Direct projects" items={data.projects}>
              {(projects) =>
                projects.map((project) => <ProjectCard key={project.id} project={project} />)
              }
            </ProgrammeGroups>
          )}
        </>
      )}
    </Screen>
  );
}

/** The client's own pending approvals, or none if their roles do not let them approve. */
const loadApprovals = (client: ApiClient) =>
  client.portal.approvals.list().catch((): Array<PortalApproval> => []);

function WaitingApprovals({ approvals }: { approvals: ReadonlyArray<PortalApproval> }) {
  const styles = useStyles();
  const colors = usePalette();
  const { accent } = useBrand();
  return (
    <View style={styles.waiting}>
      {approvals.map((one) => (
        <Pressable
          key={one.id}
          accessibilityRole="link"
          accessibilityLabel={`${one.title}, asked by ${one.requestedBy.name}`}
          onPress={() => router.push({ pathname: "/portal/approval/[id]", params: { id: one.id } })}
          style={({ pressed }) => [styles.waitingRow, pressed ? styles.pressed : null]}
        >
          <View style={[styles.waitingDot, { backgroundColor: accent }]}>
            <Icon name="check" size={17} color={colors.ink} />
          </View>
          <View style={styles.cardText}>
            <Text style={styles.waitingName} numberOfLines={1}>
              {one.title}
            </Text>
            <Text style={styles.talk} numberOfLines={1}>
              {[one.project?.name, `asked by ${one.requestedBy.name}`].filter(Boolean).join(" · ")}
            </Text>
          </View>
          <Icon name="chevron" size={18} color={colors.muted} />
        </Pressable>
      ))}
    </View>
  );
}

function ProjectCard({ project }: { project: PortalHome["projects"][number] }) {
  const styles = useStyles();
  const colors = usePalette();
  const unread = project.unreadCount > 0;
  const { accent } = useBrand();
  const { channelId } = project;
  return (
    <Glass radius={28} style={styles.card}>
      <Pressable
        accessibilityRole="link"
        accessibilityLabel={`Open project ${project.name}, ${project.status.replaceAll("_", " ")}`}
        onPress={() =>
          router.push({ pathname: "/portal-project/[id]", params: { id: project.id } })
        }
        style={({ pressed }) => [styles.cardTop, pressed ? styles.pressed : null]}
      >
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
          {project.productionStage ? (
            <View
              style={styles.stages}
              accessibilityLabel={`At ${stageWords[project.productionStage]}`}
            >
              {STAGES.map((stage, index) => (
                <View
                  key={stage}
                  style={[
                    styles.stage,
                    index <= STAGES.indexOf(project.productionStage ?? "brief")
                      ? { backgroundColor: accent }
                      : null,
                  ]}
                />
              ))}
              <Text style={styles.stageText}>{stageWords[project.productionStage]}</Text>
            </View>
          ) : null}
        </View>
        <Icon name="chevron" size={18} color={colors.muted} />
      </Pressable>
      {channelId ? (
        <Pressable
          accessibilityRole="link"
          accessibilityLabel={`Conversation with the team${unread ? `, ${project.unreadCount} unread` : ""}`}
          onPress={() => router.push({ pathname: "/channels/[id]", params: { id: channelId } })}
          style={({ pressed }) => [styles.cardBottom, pressed ? styles.pressed : null]}
        >
          <Icon name="chat" size={17} color={colors.muted} />
          <Text style={styles.talk}>Conversation with the team</Text>
          {unread ? (
            <View style={[styles.badge, { backgroundColor: accent }]}>
              <Text style={styles.badgeText}>{project.unreadCount}</Text>
            </View>
          ) : (
            <Icon name="chevron" size={18} color={colors.muted} />
          )}
        </Pressable>
      ) : null}
    </Glass>
  );
}

const useStyles = themed((colors) =>
  StyleSheet.create({
    error: { fontSize: 14, color: colors.bad },
    empty: { padding: 22, minHeight: 80, justifyContent: "center", gap: 6 },
    emptyTitle: { fontSize: 17, fontWeight: "600", color: colors.ink },
    emptyText: { fontSize: 15, lineHeight: 21, color: colors.muted },
    owed: { paddingHorizontal: 20, paddingVertical: 16, gap: 2 },
    owedLabel: { fontSize: 13, fontWeight: "600", color: colors.muted },
    owedValue: { fontSize: 24, fontWeight: "700", color: colors.ink, letterSpacing: -0.3 },
    pressed: { opacity: 0.85, transform: [{ scale: 0.99 }] },
    waiting: { gap: 10 },
    waitingRow: { flexDirection: "row", alignItems: "center", gap: 12, paddingVertical: 4 },
    waitingDot: {
      width: 38,
      height: 38,
      borderRadius: 19,
      alignItems: "center",
      justifyContent: "center",
    },
    waitingName: { fontSize: 16, fontWeight: "600", color: colors.ink },
    stages: { flexDirection: "row", alignItems: "center", gap: 3 },
    stage: { width: 14, height: 6, borderRadius: 3, backgroundColor: colors.hairline },
    stageText: { marginLeft: 6, fontSize: 13, fontWeight: "600", color: colors.muted },
    card: { padding: 18, gap: 14 },
    cardTop: { flexDirection: "row", alignItems: "center", gap: 14 },
    initial: {
      width: 46,
      height: 46,
      borderRadius: 16,
      borderCurve: "continuous",
      backgroundColor: colors.hi(0.9),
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
  }),
);
