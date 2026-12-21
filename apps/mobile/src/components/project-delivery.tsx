import { openBrowserAsync } from "expo-web-browser";
import { useState } from "react";
import { StyleSheet, Text, View } from "react-native";

import { Button } from "@/components/button";
import { Glass } from "@/components/glass";
import type { ApiClient } from "@/lib/api";
import { formatDay } from "@/lib/deals";
import { useSession } from "@/lib/session";
import { themed } from "@/lib/theme";

type PortalProject = Awaited<ReturnType<ApiClient["portal"]["project"]>>;

/** The project API supplies the appropriate delivery records for the active membership. */
export function ProjectDelivery({
  project,
  portal = false,
}: {
  project: Pick<PortalProject, "id" | "milestones" | "files">;
  portal?: boolean;
}) {
  const styles = useStyles();
  const { instance, workspace } = useSession();
  const [opening, setOpening] = useState(false);
  const [error, setError] = useState(false);
  const { id, milestones, files } = project;
  const titles = new Map(milestones.map((one) => [one.id, one.title]));

  async function openFiles() {
    if (!instance || !workspace) {
      return;
    }
    setOpening(true);
    setError(false);
    try {
      const path = `${portal ? "/portal" : ""}/projects/${id}?workspaceId=${workspace.id}`;
      await openBrowserAsync(`${instance}${path}`);
    } catch {
      setError(true);
    } finally {
      setOpening(false);
    }
  }

  return (
    <>
      {milestones.length > 0 ? (
        <Glass radius={28} style={styles.card}>
          <Text accessibilityRole="header" style={styles.heading}>
            Milestones
          </Text>
          {milestones.map((milestone) => (
            <View key={milestone.id} style={styles.row}>
              <Text style={styles.title}>{milestone.title}</Text>
              <Text style={styles.meta}>
                {[
                  milestone.kind === "billing" ? "Billing" : "Completion",
                  milestone.completedAt ? "Completed" : "Open",
                  milestone.dueOn ? `Due ${formatDay(milestone.dueOn)}` : null,
                ]
                  .filter(Boolean)
                  .join(" · ")}
              </Text>
              {milestone.description ? (
                <Text style={styles.meta}>{milestone.description}</Text>
              ) : null}
            </View>
          ))}
        </Glass>
      ) : null}
      {files.length > 0 ? (
        <Glass radius={28} style={styles.card}>
          <Text accessibilityRole="header" style={styles.heading}>
            {portal ? "Shared files" : "Files"}
          </Text>
          {files.map((file) => {
            const milestone = file.milestoneId ? titles.get(file.milestoneId) : undefined;
            return (
              <View key={file.id} style={styles.row}>
                <Text style={styles.title}>{file.fileName}</Text>
                {milestone ? <Text style={styles.meta}>{milestone}</Text> : null}
              </View>
            );
          })}
          <Button
            variant="glass"
            label="Download files on the web"
            busy={opening}
            onPress={() => void openFiles()}
          />
          {error ? (
            <Text accessibilityRole="alert" style={styles.error}>
              Couldn’t open the web project.
            </Text>
          ) : null}
        </Glass>
      ) : null}
    </>
  );
}

const useStyles = themed((colors) =>
  StyleSheet.create({
    card: { padding: 20, gap: 10 },
    heading: { fontSize: 18, fontWeight: "700", color: colors.ink },
    row: {
      gap: 4,
      paddingTop: 10,
      borderTopWidth: StyleSheet.hairlineWidth,
      borderTopColor: colors.hairline,
    },
    title: { fontSize: 15, fontWeight: "600", color: colors.ink },
    meta: { fontSize: 14, color: colors.muted },
    error: { fontSize: 14, color: colors.bad },
  }),
);
