import { router } from "expo-router";
import { ActivityIndicator, Pressable, StyleSheet, Text, View } from "react-native";

import { Button } from "@/components/button";
import { Glass } from "@/components/glass";
import { Icon } from "@/components/icon";
import { Screen } from "@/components/screen";
import type { InboxItem } from "@/lib/api";
import { useInbox } from "@/lib/inbox";
import { colors, shadow } from "@/lib/theme";

/** When a task arrived: the time today, otherwise the date. */
function when(date: Date) {
  const now = new Date();
  return date.toDateString() === now.toDateString()
    ? date.toLocaleTimeString(undefined, { hour: "2-digit", minute: "2-digit" })
    : date.toLocaleDateString(undefined, { day: "numeric", month: "short" });
}

const socketWords = { live: "Live", connecting: "Connecting", offline: "Offline" } as const;

/** What needs the signed-in person: their open tasks, live over the socket. */
export default function Inbox() {
  const inbox = useInbox();

  return (
    <Screen title="Inbox" refreshing={inbox.refreshing} onRefresh={() => void inbox.refresh()}>
      <View style={styles.bar}>
        <Glass radius={20} style={styles.segments}>
          <View style={styles.segment}>
            <Text style={styles.segmentText}>Needs you · {inbox.items.length}</Text>
          </View>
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
      ) : inbox.items.length === 0 ? (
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
        <Glass radius={28} style={styles.list}>
          {inbox.items.map((item, index) => (
            <Row
              key={item.id}
              item={item}
              mine={item.createdById === inbox.membershipId}
              first={index === 0}
              onDone={() => void inbox.complete(item.id)}
            />
          ))}
        </Glass>
      )}
    </Screen>
  );
}

function Row({
  item,
  mine,
  first,
  onDone,
}: {
  item: InboxItem;
  mine: boolean;
  first: boolean;
  onDone: () => void;
}) {
  return (
    <View style={[styles.row, first ? null : styles.rowRule]}>
      <View style={styles.dot} />
      <View style={styles.rowText}>
        <View style={styles.rowTop}>
          <Text style={styles.kind}>Task</Text>
          <Text style={styles.meta}>{when(item.createdAt)}</Text>
        </View>
        <Text style={styles.titleText}>{item.title}</Text>
        <Text style={styles.meta}>From {mine ? "you" : item.createdByName}</Text>
      </View>
      <Pressable
        accessibilityRole="button"
        accessibilityLabel={`Mark “${item.title}” done`}
        onPress={onDone}
        hitSlop={8}
        style={({ pressed }) => [styles.doneButton, pressed ? styles.donePressed : null]}
      >
        {({ pressed }) => (
          <Icon
            name="check"
            size={18}
            strokeWidth={2.2}
            color={pressed ? colors.ink : colors.muted}
          />
        )}
      </Pressable>
    </View>
  );
}

const styles = StyleSheet.create({
  bar: { flexDirection: "row", alignItems: "center", justifyContent: "space-between" },
  segments: { flexDirection: "row", padding: 4 },
  segment: {
    height: 32,
    paddingHorizontal: 14,
    borderRadius: 16,
    justifyContent: "center",
    backgroundColor: "#FFFFFF",
    boxShadow: shadow.chip,
  },
  segmentText: { fontSize: 14, fontWeight: "600", color: colors.ink },
  live: { flexDirection: "row", alignItems: "center", gap: 6, paddingHorizontal: 6 },
  liveDot: { width: 8, height: 8, borderRadius: 4 },
  liveText: { fontSize: 13, color: colors.muted },
  error: { fontSize: 14, color: colors.accentText },
  list: { overflow: "hidden" },
  row: { flexDirection: "row", alignItems: "flex-start", gap: 12, padding: 16, paddingRight: 12 },
  rowRule: { borderTopWidth: StyleSheet.hairlineWidth * 2, borderTopColor: colors.hairline },
  dot: { width: 9, height: 9, marginTop: 7, borderRadius: 5, backgroundColor: colors.accent },
  rowText: { flex: 1, gap: 2 },
  rowTop: { flexDirection: "row", justifyContent: "space-between" },
  kind: { fontSize: 15, fontWeight: "600", color: colors.ink },
  titleText: { fontSize: 15, lineHeight: 21, color: colors.ink },
  meta: { fontSize: 14, color: colors.muted },
  doneButton: {
    width: 36,
    height: 36,
    marginTop: 4,
    borderRadius: 18,
    alignItems: "center",
    justifyContent: "center",
    borderWidth: 1.5,
    borderColor: "rgba(20,20,22,0.18)",
    backgroundColor: "rgba(255,255,255,0.6)",
  },
  donePressed: { backgroundColor: colors.accent, borderColor: colors.accent },
  empty: { padding: 22, gap: 6, alignItems: "flex-start", minHeight: 80, justifyContent: "center" },
  emptyTitle: { fontSize: 20, fontWeight: "700", color: colors.ink },
  emptyText: { fontSize: 15, lineHeight: 22, color: colors.muted },
  emptyButton: { marginTop: 10 },
});
