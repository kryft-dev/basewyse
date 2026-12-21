import { router } from "expo-router";
import { ActivityIndicator, Pressable, StyleSheet, Text, View } from "react-native";

import { Glass } from "@/components/glass";
import { Icon } from "@/components/icon";
import { Screen } from "@/components/screen";
import { StatusPill } from "@/components/status-pill";
import type { ApiClient } from "@/lib/api";
import { useLiveQuery } from "@/lib/live-query";
import { shadow, themed, usePalette } from "@/lib/theme";

const loadProjects = (api: ApiClient) => api.project.list();

/** The projects the signed-in person can see: all of them for owners and admins. */
export default function Projects() {
  const styles = useStyles();
  const colors = usePalette();
  const projects = useLiveQuery(loadProjects);
  const list = projects.data ?? [];

  return (
    <Screen
      title="Projects"
      back
      refreshing={projects.refreshing}
      onRefresh={() => void projects.refresh()}
    >
      {projects.error ? <Text style={styles.error}>{projects.error}</Text> : null}
      {!projects.data ? (
        <Glass radius={28} style={styles.empty}>
          <ActivityIndicator color={colors.accent} />
        </Glass>
      ) : list.length === 0 ? (
        <Glass radius={28} style={styles.empty}>
          <Text style={styles.emptyTitle}>No projects yet</Text>
          <Text style={styles.emptyText}>
            Projects you are put on show up here. Owners and admins start them on the web.
          </Text>
        </Glass>
      ) : (
        <Glass radius={28} style={styles.list}>
          {list.map((project, index) => (
            <Pressable
              key={project.id}
              accessibilityRole="link"
              accessibilityLabel={`${project.name}, ${project.company?.name ?? "internal project"}`}
              onPress={() =>
                router.push({ pathname: "/projects/[id]", params: { id: project.id } })
              }
              style={({ pressed }) => [
                styles.row,
                index > 0 ? styles.rule : null,
                pressed ? styles.pressed : null,
              ]}
            >
              <View style={styles.badge}>
                <Text style={styles.badgeText}>{project.name.trim().charAt(0).toUpperCase()}</Text>
              </View>
              <View style={styles.text}>
                <Text style={styles.name} numberOfLines={1}>
                  {project.name}
                </Text>
                <Text style={styles.meta} numberOfLines={1}>
                  {project.company?.name ?? "Internal project"} · {project.openTaskCount} open
                </Text>
              </View>
              <StatusPill status={project.status} />
              <Icon name="chevron" size={16} strokeWidth={2} color={colors.muted} />
            </Pressable>
          ))}
        </Glass>
      )}
    </Screen>
  );
}

const useStyles = themed((colors) =>
  StyleSheet.create({
    error: { fontSize: 14, color: colors.bad },
    list: { overflow: "hidden" },
    row: { flexDirection: "row", alignItems: "center", gap: 12, padding: 14, paddingRight: 12 },
    rule: { borderTopWidth: StyleSheet.hairlineWidth * 2, borderTopColor: colors.hairline },
    pressed: { backgroundColor: colors.hi(0.5) },
    badge: {
      width: 40,
      height: 40,
      borderRadius: 14,
      borderCurve: "continuous",
      alignItems: "center",
      justifyContent: "center",
      backgroundColor: colors.hi(0.9),
      boxShadow: shadow.chip,
    },
    badgeText: { fontSize: 15, fontWeight: "600", color: colors.ink },
    text: { flex: 1, gap: 2 },
    name: { fontSize: 15, fontWeight: "600", color: colors.ink },
    meta: { fontSize: 13, color: colors.muted },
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
