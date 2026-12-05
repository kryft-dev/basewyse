import { router } from "expo-router";
import { Pressable, StyleSheet, Text, View } from "react-native";

import type { InboxItem } from "@/lib/api";
import { themed, usePalette } from "@/lib/theme";

import { Icon } from "./icon";

/** When something happened: the time today, otherwise the date. */
export function when(date: Date) {
  const now = new Date();
  return date.toDateString() === now.toDateString()
    ? date.toLocaleTimeString(undefined, { hour: "2-digit", minute: "2-digit" })
    : date.toLocaleDateString(undefined, { day: "numeric", month: "short" });
}

/** "On you and Sana", "Open to anyone"; then who it is from, unless that is you. */
function describe(task: InboxItem, me: string | null) {
  const names = [
    ...task.assignees.filter((person) => person.id === me).map(() => "you"),
    ...task.assignees.filter((person) => person.id !== me).map((person) => person.name),
  ];
  const on =
    names.length === 0
      ? "Open to anyone"
      : `On ${names.length > 2 ? `${names.slice(0, 2).join(", ")} and ${names.length - 2} more` : names.join(" and ")}`;
  return task.createdById === me ? on : `${on} · from ${task.createdByName}`;
}

/**
 * One task in a glass list: its project (tap to open it), title, who it is on, and round buttons
 * to claim it or mark it done.
 */
export function TaskRow({
  task,
  me,
  first,
  showProject = true,
  onDone,
  onClaim,
}: {
  task: InboxItem;
  me: string | null;
  first: boolean;
  showProject?: boolean;
  onDone?: () => void;
  onClaim?: () => void;
}) {
  const styles = useStyles();
  const done = task.status === "done";
  const open = task.assignees.length === 0;
  return (
    <View style={[styles.row, first ? null : styles.rule]}>
      <View style={[styles.dot, done ? styles.dotDone : open ? styles.dotOpen : null]} />
      <View style={styles.text}>
        {showProject && task.project ? (
          <Pressable
            accessibilityRole="link"
            accessibilityLabel={`Open ${task.project.name}`}
            onPress={() =>
              router.push({ pathname: "/projects/[id]", params: { id: task.project?.id ?? "" } })
            }
            hitSlop={6}
          >
            <Text style={styles.kind} numberOfLines={1}>
              {task.project.name}
            </Text>
          </Pressable>
        ) : showProject ? (
          <Text style={styles.kind}>Task</Text>
        ) : null}
        <Text style={[styles.title, done ? styles.titleDone : null]}>
          <Text style={styles.number}>#{task.number} </Text>
          {task.title}
        </Text>
        {!done && (task.dueOn || task.status === "in_review") ? (
          <Text style={[styles.meta, task.overdue ? styles.overdue : null]}>
            {task.dueOn ? `${task.overdue ? "Overdue · due" : "Due"} ${task.dueOn}` : ""}
            {task.dueOn && task.status === "in_review" ? " · " : ""}
            {task.status === "in_review"
              ? `In review${task.reviewer ? ` · ${task.reviewer.name}` : ""}`
              : ""}
          </Text>
        ) : null}
        <Text style={styles.meta}>
          {describe(task, me)} · {when(task.completedAt ?? task.createdAt)}
        </Text>
      </View>
      {!done && open && onClaim ? (
        <RoundButton label={`Claim “${task.title}”`} icon="hand" onPress={onClaim} />
      ) : null}
      {!done && onDone ? (
        <RoundButton label={`Mark “${task.title}” done`} icon="check" onPress={onDone} />
      ) : null}
    </View>
  );
}

function RoundButton({
  label,
  icon,
  onPress,
}: {
  label: string;
  icon: "check" | "hand";
  onPress: () => void;
}) {
  const styles = useStyles();
  const colors = usePalette();
  return (
    <Pressable
      accessibilityRole="button"
      accessibilityLabel={label}
      onPress={onPress}
      hitSlop={8}
      style={({ pressed }) => [styles.button, pressed ? styles.buttonPressed : null]}
    >
      {({ pressed }) => (
        <Icon
          name={icon}
          size={18}
          strokeWidth={2.2}
          color={pressed ? colors.onAccent : colors.muted}
        />
      )}
    </Pressable>
  );
}

const useStyles = themed((colors) =>
  StyleSheet.create({
    number: { fontWeight: "500", color: colors.muted },
    overdue: { color: colors.bad, fontWeight: "600" },
    row: { flexDirection: "row", alignItems: "flex-start", gap: 10, padding: 16, paddingRight: 12 },
    rule: { borderTopWidth: StyleSheet.hairlineWidth * 2, borderTopColor: colors.hairline },
    dot: { width: 9, height: 9, marginTop: 7, borderRadius: 5, backgroundColor: colors.accent },
    dotOpen: { backgroundColor: "transparent", borderWidth: 2, borderColor: colors.accent },
    dotDone: { backgroundColor: colors.fg(0.2) },
    text: { flex: 1, gap: 2 },
    kind: { fontSize: 13, fontWeight: "600", color: colors.muted },
    title: { fontSize: 15, lineHeight: 21, fontWeight: "600", color: colors.ink },
    titleDone: { color: colors.muted, textDecorationLine: "line-through" },
    meta: { fontSize: 13, lineHeight: 18, color: colors.muted },
    button: {
      width: 36,
      height: 36,
      marginTop: 4,
      borderRadius: 18,
      alignItems: "center",
      justifyContent: "center",
      borderWidth: 1.5,
      borderColor: colors.fg(0.18),
      backgroundColor: colors.hi(0.6),
    },
    buttonPressed: { backgroundColor: colors.accent, borderColor: colors.accent },
  }),
);
