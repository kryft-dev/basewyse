import { useState } from "react";
import type { ReactNode } from "react";
import { StyleSheet, Text, View } from "react-native";

import { describeError } from "@/lib/api";
import { formatDay } from "@/lib/deals";
import { useInbox } from "@/lib/inbox";
import type { PortalClientRequest } from "@/lib/portal";
import { useSession } from "@/lib/session";
import { themed } from "@/lib/theme";

import { Button } from "./button";
import { Glass } from "./glass";

export function PortalWaitingOnYou({
  requests,
  showProject,
  children,
}: {
  requests: ReadonlyArray<PortalClientRequest>;
  showProject?: boolean;
  children?: ReactNode;
}) {
  const styles = useStyles();
  if (requests.length === 0 && !children) {
    return null;
  }
  return (
    <Glass radius={28} style={styles.card}>
      <Text accessibilityRole="header" style={styles.heading}>
        Waiting on you
      </Text>
      {requests.map((request) => (
        <RequestRow key={request.id} request={request} showProject={showProject} />
      ))}
      {children}
    </Glass>
  );
}

function RequestRow({
  request,
  showProject,
}: {
  request: PortalClientRequest;
  showProject?: boolean;
}) {
  const styles = useStyles();
  const { api } = useSession();
  const { notifyChange } = useInbox();
  const [state, setState] = useState<"idle" | "saving" | "complete">("idle");
  const [error, setError] = useState<string | null>(null);
  const [shownAt] = useState(Date.now);
  const days = Math.max(0, Math.floor((shownAt - request.createdAt.getTime()) / 86_400_000));
  const details = [
    showProject ? request.project?.name : null,
    request.dueOn ? `Due ${formatDay(request.dueOn)}` : null,
    days ? `Added ${days} ${days === 1 ? "day" : "days"} ago` : "Added less than a day ago",
  ]
    .filter(Boolean)
    .join(" · ");

  async function complete() {
    if (!api || state !== "idle") {
      return;
    }
    setState("saving");
    setError(null);
    try {
      await api.portal.requests.resolve({ id: request.id });
      setState("complete");
      notifyChange();
    } catch (error_) {
      setError(describeError(error_));
      setState("idle");
    }
  }

  return (
    <View style={styles.row}>
      <Text style={styles.title}>{request.title}</Text>
      <Text style={styles.details}>{details}</Text>
      {request.description ? <Text style={styles.body}>{request.description}</Text> : null}
      {error ? (
        <Text accessibilityRole="alert" style={styles.error}>
          {error}
        </Text>
      ) : null}
      <Button
        label={state === "complete" ? "Completed" : "Mark complete"}
        variant="glass"
        style={styles.button}
        busy={state === "saving"}
        disabled={state === "complete" || !api}
        onPress={() => void complete()}
      />
    </View>
  );
}

const useStyles = themed((colors) =>
  StyleSheet.create({
    card: { padding: 18, gap: 10 },
    heading: { fontSize: 17, fontWeight: "700", color: colors.ink },
    row: {
      gap: 6,
      paddingVertical: 8,
      borderBottomWidth: StyleSheet.hairlineWidth,
      borderBottomColor: colors.hairline,
    },
    title: { fontSize: 16, fontWeight: "600", color: colors.ink },
    details: { fontSize: 13, lineHeight: 18, color: colors.muted },
    body: { fontSize: 15, lineHeight: 21, color: colors.ink },
    button: { alignSelf: "flex-start" },
    error: { fontSize: 14, color: colors.bad },
  }),
);
