import { useLocalSearchParams } from "expo-router";
import { useCallback } from "react";
import { ActivityIndicator, Text } from "react-native";

import { Sheet } from "@/components/sheet";
import { TaskEdit, taskEditLabels } from "@/components/task-edit";
import type { TaskEditField } from "@/components/task-edit";
import type { ApiClient } from "@/lib/api";
import { useLiveQuery } from "@/lib/live-query";
import { isClosed } from "@/lib/tasks";
import { usePalette } from "@/lib/theme";

export default function EditTaskScreen() {
  const { id, field } = useLocalSearchParams<{ id: string; field: TaskEditField }>();
  const colors = usePalette();
  const query = useLiveQuery(useCallback((client: ApiClient) => client.task.get({ id }), [id]));
  const task = query.data;
  const validField = Object.hasOwn(taskEditLabels, field);
  const allowed =
    validField && (field === "status" ? task?.canWork : task?.canEdit && !isClosed(task.status));

  if (task?.id === id && allowed) {
    return <TaskEdit key={`${id}:${field}`} task={task} field={field} />;
  }
  return (
    <Sheet title="Edit task">
      {query.error || task || !validField ? (
        <Text style={{ color: colors.bad }} accessibilityLiveRegion="polite">
          {query.error || "This task can no longer be changed here."}
        </Text>
      ) : (
        <ActivityIndicator color={colors.accent} accessibilityLabel="Loading task" />
      )}
    </Sheet>
  );
}
