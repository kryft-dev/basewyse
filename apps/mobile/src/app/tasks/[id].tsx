import { router, useLocalSearchParams } from "expo-router";
import { useCallback } from "react";
import { ActivityIndicator, Pressable, StyleSheet, Text, View } from "react-native";

import { Button } from "@/components/button";
import { Glass } from "@/components/glass";
import { Icon } from "@/components/icon";
import { Screen } from "@/components/screen";
import { taskEditLabels } from "@/components/task-edit";
import type { TaskEditField } from "@/components/task-edit";
import { TaskRow } from "@/components/task-row";
import type { ApiClient } from "@/lib/api";
import { useInbox } from "@/lib/inbox";
import { useLiveQuery } from "@/lib/live-query";
import { isClosed, priorityWords, statusWords } from "@/lib/tasks";
import { themed, usePalette } from "@/lib/theme";

export default function TaskScreen() {
  const { id } = useLocalSearchParams<{ id: string }>();
  const styles = useStyles();
  const colors = usePalette();
  const { membershipId } = useInbox();
  const page = useLiveQuery(useCallback((client: ApiClient) => client.task.get({ id }), [id]));
  const task = page.data?.id === id ? page.data : null;

  function change(field: TaskEditField) {
    router.push({ pathname: "/task-edit", params: { id, field } });
  }

  if (!task) {
    return (
      <Screen title="Task" back refreshing={page.refreshing} onRefresh={() => void page.refresh()}>
        <Glass radius={28} style={styles.card}>
          {page.error ? (
            <Text style={styles.error} accessibilityLiveRegion="polite">
              {page.error}
            </Text>
          ) : (
            <ActivityIndicator color={colors.accent} accessibilityLabel="Loading task" />
          )}
        </Glass>
      </Screen>
    );
  }

  const closed = isClosed(task.status);
  const values = {
    status: statusWords[task.status],
    title: task.title,
    notes: task.notes || "No notes",
    priority: priorityWords[task.priority],
    dueOn: task.dueOn ?? "No due date",
    assignees: task.assignees.map(({ name }) => name).join(", ") || "Open to anyone",
    reviewer: task.reviewer?.name ?? "No reviewer",
  };

  const fields: Array<TaskEditField> = [
    "status",
    "priority",
    "dueOn",
    "assignees",
    "reviewer",
    "notes",
  ];
  if (task.canEdit && !closed) {
    fields.unshift("title");
  }

  return (
    <Screen
      title={task.title}
      overline={`#${task.number}`}
      back
      refreshing={page.refreshing}
      onRefresh={() => void page.refresh()}
    >
      {page.error ? (
        <Text style={styles.error} accessibilityLiveRegion="polite">
          {page.error}
        </Text>
      ) : null}
      {task.project ? (
        <Button
          label={task.project.name}
          variant="glass"
          onPress={() => {
            if (task.project) {
              router.push({ pathname: "/projects/[id]", params: { id: task.project.id } });
            }
          }}
        />
      ) : null}
      {closed ? (
        <Glass radius={28} style={styles.card}>
          <Text style={styles.primary}>Closed · {statusWords[task.status]}</Text>
          {task.canWork ? (
            <>
              <Text style={styles.secondary}>Reopen this task to make changes.</Text>
              <Button label="Reopen task" variant="glass" onPress={() => change("status")} />
            </>
          ) : null}
        </Glass>
      ) : null}
      <Glass radius={28} style={styles.details}>
        {fields.map((field) => {
          const editable = !closed && (field === "status" ? task.canWork : task.canEdit);
          const content = (
            <>
              <View style={styles.value}>
                <Text style={styles.secondary}>{taskEditLabels[field]}</Text>
                <Text style={styles.primary}>{values[field]}</Text>
              </View>
              {editable ? <Icon name="chevron" size={18} color={colors.muted} /> : null}
            </>
          );
          return editable ? (
            <Pressable
              key={field}
              accessibilityRole="button"
              accessibilityLabel={`Edit ${taskEditLabels[field].toLowerCase()}, ${values[field]}`}
              onPress={() => change(field)}
              style={({ pressed }) => [styles.row, pressed ? styles.pressed : null]}
            >
              {content}
            </Pressable>
          ) : (
            <View key={field} style={styles.row}>
              {content}
            </View>
          );
        })}
      </Glass>
      {task.sourceMessage ? (
        <Button
          label="Open source message"
          variant="glass"
          onPress={() => {
            if (task.sourceMessage) {
              router.push({
                pathname: "/channels/[id]",
                params: { id: task.sourceMessage.channelId, messageId: task.sourceMessage.id },
              });
            }
          }}
        />
      ) : null}
      {task.parent ? (
        <Button
          label={`Parent task #${task.parent.number}`}
          variant="glass"
          onPress={() => {
            if (task.parent) {
              router.push({ pathname: "/tasks/[id]", params: { id: task.parent.id } });
            }
          }}
        />
      ) : null}
      {task.subtasks.length > 0 ? (
        <View style={styles.subtasks}>
          <Text style={styles.secondary} accessibilityRole="header">
            Subtasks
          </Text>
          <Glass radius={28} style={styles.details}>
            {task.subtasks.map((subtask, index) => (
              <TaskRow
                key={subtask.id}
                task={subtask}
                me={membershipId}
                first={index === 0}
                showProject={false}
              />
            ))}
          </Glass>
        </View>
      ) : null}
    </Screen>
  );
}

const useStyles = themed((colors) =>
  StyleSheet.create({
    card: { padding: 16, gap: 10 },
    details: { overflow: "hidden" },
    subtasks: { gap: 8 },
    row: {
      minHeight: 48,
      flexDirection: "row",
      alignItems: "center",
      paddingHorizontal: 16,
      paddingVertical: 10,
      gap: 8,
      borderBottomWidth: StyleSheet.hairlineWidth,
      borderBottomColor: colors.hairline,
    },
    pressed: { backgroundColor: colors.hi(0.5) },
    value: { flex: 1, gap: 2 },
    primary: { color: colors.ink, fontSize: 16, fontWeight: "600" },
    secondary: { color: colors.muted, fontSize: 14 },
    error: { color: colors.bad, fontSize: 14 },
  }),
);
