import { router } from "expo-router";
import { ActivityIndicator, Pressable, StyleSheet, Text, View } from "react-native";

import { Glass } from "@/components/glass";
import { Icon } from "@/components/icon";
import { Screen } from "@/components/screen";
import { TaskRow } from "@/components/task-row";
import { useInbox } from "@/lib/inbox";
import type { ApiClient } from "@/lib/api";
import { useLiveQuery } from "@/lib/live-query";
import { themed, usePalette } from "@/lib/theme";

const loadMyWork = (api: ApiClient) => api.myWork.list();

/** My work (CONTEXT.md): every open task on me, grouped by project, live over the socket. */
export default function MyWork() {
  const styles = useStyles();
  const colors = usePalette();
  const inbox = useInbox();
  const work = useLiveQuery(loadMyWork);
  const groups = work.data?.groups ?? [];
  const total = groups.reduce((sum, group) => sum + group.tasks.length, 0);

  return (
    <Screen title="My work" refreshing={work.refreshing} onRefresh={() => void work.refresh()}>
      <View style={styles.bar}>
        <Glass radius={20} style={styles.count}>
          <Text style={styles.countText}>{total} open</Text>
        </Glass>
        <Pressable
          accessibilityRole="button"
          accessibilityLabel="All projects"
          onPress={() => router.push("/projects")}
          hitSlop={4}
        >
          <Glass radius={20} interactive style={styles.projects}>
            <Icon name="projects" size={18} strokeWidth={2} />
            <Text style={styles.projectsText}>Projects</Text>
          </Glass>
        </Pressable>
      </View>

      {work.error ? <Text style={styles.error}>{work.error}</Text> : null}

      {!work.data ? (
        <Glass radius={28} style={styles.empty}>
          <ActivityIndicator color={colors.accent} />
        </Glass>
      ) : groups.length === 0 ? (
        <Glass radius={28} style={styles.empty}>
          <Text style={styles.emptyTitle}>You are all caught up</Text>
          <Text style={styles.emptyText}>Tasks on you, from every project, gather here.</Text>
        </Glass>
      ) : (
        groups.map((group) => (
          <View key={group.project?.id ?? "none"} style={styles.group}>
            {group.project ? (
              <Pressable
                accessibilityRole="link"
                accessibilityLabel={`Open ${group.project.name}`}
                onPress={() =>
                  router.push({
                    pathname: "/projects/[id]",
                    params: { id: group.project?.id ?? "" },
                  })
                }
                style={styles.groupHead}
              >
                <Text style={styles.groupTitle} numberOfLines={1}>
                  {group.project.name}
                </Text>
                <Icon name="chevron" size={16} strokeWidth={2} />
                {group.project.company ? (
                  <Text style={styles.groupCompany} numberOfLines={1}>
                    {group.project.company.name}
                  </Text>
                ) : null}
              </Pressable>
            ) : (
              <View style={styles.groupHead}>
                <Text style={styles.groupTitle}>Not on a project</Text>
              </View>
            )}
            <Glass radius={28} style={styles.list}>
              {group.tasks.map((task, index) => (
                <TaskRow
                  key={task.id}
                  task={task}
                  me={work.data?.membershipId ?? null}
                  first={index === 0}
                  showProject={false}
                  onDone={() => void inbox.complete(task.id)}
                />
              ))}
            </Glass>
          </View>
        ))
      )}
    </Screen>
  );
}

const useStyles = themed((colors) =>
  StyleSheet.create({
    bar: { flexDirection: "row", alignItems: "center", justifyContent: "space-between" },
    count: { height: 40, paddingHorizontal: 16, justifyContent: "center" },
    countText: { fontSize: 14, fontWeight: "600", color: colors.ink },
    projects: {
      height: 40,
      paddingHorizontal: 14,
      flexDirection: "row",
      alignItems: "center",
      gap: 6,
    },
    projectsText: { fontSize: 14, fontWeight: "600", color: colors.ink },
    error: { fontSize: 14, color: colors.bad },
    group: { gap: 8 },
    groupHead: { flexDirection: "row", alignItems: "center", gap: 4, paddingHorizontal: 6 },
    groupTitle: { fontSize: 17, fontWeight: "600", color: colors.ink, flexShrink: 1 },
    groupCompany: { marginLeft: 4, fontSize: 14, color: colors.muted, flexShrink: 1 },
    list: { overflow: "hidden" },
    empty: {
      padding: 22,
      gap: 6,
      alignItems: "flex-start",
      minHeight: 80,
      justifyContent: "center",
    },
    emptyTitle: { fontSize: 20, fontWeight: "700", color: colors.ink },
    emptyText: { fontSize: 15, lineHeight: 22, color: colors.muted },
  }),
);
