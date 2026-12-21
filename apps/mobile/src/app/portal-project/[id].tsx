import { useLocalSearchParams } from "expo-router";
import { useCallback } from "react";
import { ActivityIndicator, StyleSheet, Text } from "react-native";

import { Glass } from "@/components/glass";
import { PortalProjectTeam } from "@/components/portal-project-team";
import { PortalWaitingOnYou } from "@/components/portal-waiting-on-you";
import { ProjectDelivery } from "@/components/project-delivery";
import { Screen } from "@/components/screen";
import { StatusPill } from "@/components/status-pill";
import type { ApiClient } from "@/lib/api";
import { useLiveQuery } from "@/lib/live-query";
import { themed } from "@/lib/theme";

export default function PortalProjectScreen() {
  const { id } = useLocalSearchParams<{ id: string }>();
  const styles = useStyles();
  const page = useLiveQuery(
    useCallback((client: ApiClient) => client.portal.project({ id }), [id]),
  );
  const project = page.data;

  return (
    <Screen
      title={project?.name ?? "Project"}
      overline={
        project
          ? [project.company.name, project.programme?.name].filter(Boolean).join(" · ")
          : undefined
      }
      back
      refreshing={page.refreshing}
      onRefresh={() => void page.refresh()}
    >
      {page.error ? (
        <Text accessibilityRole="alert" style={styles.error}>
          {page.error}
        </Text>
      ) : null}
      {project ? (
        <>
          <StatusPill status={project.status} />
          <PortalWaitingOnYou requests={project.clientRequests} />
          <PortalProjectTeam names={project.clientTeam} />
          <ProjectDelivery project={project} portal />
          {project.milestones.length === 0 && project.files.length === 0 ? (
            <Glass radius={28} style={styles.card}>
              <Text style={styles.body}>No milestones or files have been shared here yet.</Text>
            </Glass>
          ) : null}
        </>
      ) : page.error ? null : (
        <ActivityIndicator />
      )}
    </Screen>
  );
}

const useStyles = themed((colors) =>
  StyleSheet.create({
    card: { padding: 20 },
    body: { fontSize: 15, color: colors.muted },
    error: { fontSize: 14, color: colors.bad },
  }),
);
