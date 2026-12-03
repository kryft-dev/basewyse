import { router } from "expo-router";
import { useState } from "react";
import { ActivityIndicator, Pressable, StyleSheet, Text, View } from "react-native";

import { Button } from "@/components/button";
import { Glass } from "@/components/glass";
import { Screen } from "@/components/screen";
import { TaskRow } from "@/components/task-row";
import { useInbox } from "@/lib/inbox";
import { colors, shadow } from "@/lib/theme";

const socketWords = { live: "Live", connecting: "Connecting", offline: "Offline" } as const;

/** What needs the signed-in person, and what waits on others, live over the socket. */
export default function Inbox() {
  const inbox = useInbox();
  const [view, setView] = useState<"needs-you" | "waiting">("needs-you");
  const list = view === "needs-you" ? inbox.items : inbox.waitingOnOthers;

  return (
    <Screen title="Inbox" refreshing={inbox.refreshing} onRefresh={() => void inbox.refresh()}>
      <View style={styles.bar}>
        <Glass radius={20} style={styles.segments}>
          <Segment
            label={`Needs you · ${inbox.items.length}`}
            selected={view === "needs-you"}
            onPress={() => setView("needs-you")}
          />
          <Segment
            label={`Waiting · ${inbox.waitingOnOthers.length}`}
            selected={view === "waiting"}
            onPress={() => setView("waiting")}
          />
        </Glass>
        <View
          style={styles.live}
          accessibilityLabel={`Updates: ${socketWords[inbox.socket]}`}
          accessibilityLiveRegion="polite"
        >
          <View
            style={[
              styles.liveDot,
              { backgroundColor: inbox.socket === "live" ? "#2FA36B" : colors.muted },
            ]}
          />
          <Text style={styles.liveText}>{socketWords[inbox.socket]}</Text>
        </View>
      </View>

      {inbox.error ? <Text style={styles.error}>{inbox.error}</Text> : null}

      {!inbox.loaded ? (
        <Glass radius={28} style={styles.empty}>
          <ActivityIndicator color={colors.accent} />
        </Glass>
      ) : list.length === 0 ? (
        view === "needs-you" ? (
          <Glass radius={28} style={styles.empty}>
            <Text style={styles.emptyTitle}>Nothing needs you</Text>
            <Text style={styles.emptyText}>Tasks put on you land here, as they happen.</Text>
            <Button
              label="Add a task"
              onPress={() => router.push("/new-task")}
              style={styles.emptyButton}
            />
          </Glass>
        ) : (
          <Glass radius={28} style={styles.empty}>
            <Text style={styles.emptyTitle}>Nothing is waiting on others</Text>
            <Text style={styles.emptyText}>
              Tasks you put on other people show up here until they are done.
            </Text>
          </Glass>
        )
      ) : (
        <Glass radius={28} style={styles.list}>
          {list.map((item, index) => (
            <TaskRow
              key={item.id}
              task={item}
              me={inbox.membershipId}
              first={index === 0}
              onDone={() => void inbox.complete(item.id)}
            />
          ))}
        </Glass>
      )}
    </Screen>
  );
}

function Segment({
  label,
  selected,
  onPress,
}: {
  label: string;
  selected: boolean;
  onPress: () => void;
}) {
  return (
    <Pressable
      accessibilityRole="tab"
      accessibilityState={{ selected }}
      onPress={onPress}
      style={[styles.segment, selected ? styles.segmentSelected : null]}
    >
      <Text style={[styles.segmentText, selected ? null : styles.segmentIdle]}>{label}</Text>
    </Pressable>
  );
}

const styles = StyleSheet.create({
  bar: { flexDirection: "row", alignItems: "center", justifyContent: "space-between" },
  segments: { flexDirection: "row", padding: 4 },
  segment: { height: 32, paddingHorizontal: 12, borderRadius: 16, justifyContent: "center" },
  segmentSelected: { backgroundColor: "#FFFFFF", boxShadow: shadow.chip },
  segmentText: { fontSize: 14, fontWeight: "600", color: colors.ink },
  segmentIdle: { color: colors.muted },
  live: { flexDirection: "row", alignItems: "center", gap: 6, paddingHorizontal: 6 },
  liveDot: { width: 8, height: 8, borderRadius: 4 },
  liveText: { fontSize: 13, color: colors.muted },
  error: { fontSize: 14, color: colors.accentText },
  list: { overflow: "hidden" },
  empty: { padding: 22, gap: 6, alignItems: "flex-start", minHeight: 80, justifyContent: "center" },
  emptyTitle: { fontSize: 20, fontWeight: "700", color: colors.ink },
  emptyText: { fontSize: 15, lineHeight: 22, color: colors.muted },
  emptyButton: { marginTop: 10 },
});
