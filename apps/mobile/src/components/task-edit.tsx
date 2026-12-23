import { router } from "expo-router";
import { useCallback, useState } from "react";
import { ActivityIndicator, Pressable, StyleSheet, Text, View } from "react-native";

import { describeError } from "@/lib/api";
import type { ApiClient } from "@/lib/api";
import { useInbox } from "@/lib/inbox";
import { useLiveQuery } from "@/lib/live-query";
import { useSession } from "@/lib/session";
import {
  isClosed,
  isTaskDueDay,
  priorityWords,
  statusWords,
  taskStatusChoices,
  taskPriorities,
} from "@/lib/tasks";
import { themed, usePalette } from "@/lib/theme";

import { Button } from "./button";
import { Field } from "./field";
import { Sheet } from "./sheet";
import { TaskPeoplePicker } from "./task-people-picker";
import type { TaskPerson } from "./task-people-picker";

type Task = Awaited<ReturnType<ApiClient["task"]["get"]>>;

export const taskEditLabels = {
  title: "Title",
  notes: "Notes",
  priority: "Priority",
  dueOn: "Due date",
  assignees: "Assignees",
  reviewer: "Reviewer",
  status: "Status",
};

export type TaskEditField = keyof typeof taskEditLabels;

export function TaskEdit({ task, field }: { task: Task; field: TaskEditField }) {
  const styles = useStyles();
  const colors = usePalette();
  const { api } = useSession();
  const { notifyChange } = useInbox();
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);

  const save: Save = async (run) => {
    if (!api || busy) {
      return;
    }
    setBusy(true);
    setError(null);
    try {
      await run(api);
      notifyChange();
      router.back();
    } catch (error_) {
      setError(describeError(error_));
      setBusy(false);
    }
  };

  const closed = isClosed(task.status);
  const editingPeople = field === "assignees" || field === "reviewer";
  const title =
    field === "status" && closed ? "Reopen task" : `Edit ${taskEditLabels[field].toLowerCase()}`;
  return (
    <Sheet title={title} scroll busy={busy}>
      {error ? (
        <Text style={styles.error} accessibilityLiveRegion="polite">
          {error}
        </Text>
      ) : null}
      {field === "status" && closed ? (
        <>
          <Text style={{ color: colors.ink }}>Move “{task.title}” back to To do.</Text>
          <Button
            label="Reopen task"
            busy={busy}
            onPress={() =>
              void save((client) => client.task.setStatus({ id: task.id, status: "to_do" }))
            }
          />
        </>
      ) : field === "status" ? (
        <TaskOptions
          field={field}
          current={task.status}
          values={taskStatusChoices(task)}
          words={statusWords}
          busy={busy}
          onSave={(status) => void save((client) => client.task.setStatus({ id: task.id, status }))}
        />
      ) : field === "priority" ? (
        <TaskOptions
          field={field}
          current={task.priority}
          values={taskPriorities}
          words={priorityWords}
          busy={busy}
          onSave={(priority) =>
            void save((client) => client.task.update({ id: task.id, priority }))
          }
        />
      ) : editingPeople ? (
        <TaskPeople task={task} field={field} busy={busy} save={save} />
      ) : (
        <TaskText task={task} field={field} busy={busy} save={save} />
      )}
    </Sheet>
  );
}

type TaskMutation = Awaited<ReturnType<ApiClient["task"]["update"]>>;
type Save = (run: (client: ApiClient) => Promise<TaskMutation>) => Promise<void>;

function TaskOptions<Value extends string>({
  field,
  current,
  values,
  words,
  busy,
  onSave,
}: {
  field: "status" | "priority";
  current: Value;
  values: ReadonlyArray<Value>;
  words: Record<Value, string>;
  busy: boolean;
  onSave: (value: Value) => void;
}) {
  const styles = useStyles();
  const [choice, setChoice] = useState(current);

  return (
    <>
      <View style={styles.options}>
        {values.map((value) => (
          <Pressable
            key={value}
            accessibilityRole="radio"
            accessibilityState={{ checked: choice === value, disabled: busy }}
            disabled={busy}
            style={[styles.option, choice === value ? styles.selected : null]}
            onPress={() => setChoice(value)}
          >
            <Text style={styles.label}>{words[value]}</Text>
          </Pressable>
        ))}
      </View>
      <Button
        label={`Save ${field}`}
        busy={busy}
        disabled={choice === current || !values.includes(choice)}
        onPress={() => onSave(choice)}
      />
    </>
  );
}

function TaskPeople({
  task,
  field,
  busy,
  save,
}: {
  task: Task;
  field: "assignees" | "reviewer";
  busy: boolean;
  save: Save;
}) {
  const styles = useStyles();
  const colors = usePalette();
  const load = useCallback(
    (client: ApiClient) => client.task.eligiblePeople({ taskId: task.id }),
    [task.id],
  );
  const people = useLiveQuery(load);
  const multiple = field === "assignees";
  const [draft, setDraft] = useState<ReadonlyArray<TaskPerson> | null>(null);
  const current = multiple ? task.assignees : task.reviewer ? [task.reviewer] : [];
  const selected = draft ?? current;
  const choices = multiple ? people.data?.assignees : people.data?.reviewers;
  const allowEmpty = multiple || task.status !== "in_review";
  const valid = selected.every(({ id }) => choices?.some((person) => person.id === id));
  const changed =
    selected.length !== current.length ||
    selected.some(({ id }) => !current.some((person) => person.id === id));
  return (
    <>
      {people.error ? (
        <>
          <Text style={styles.error} accessibilityLiveRegion="polite">
            {people.error}
          </Text>
          <Button variant="glass" label="Retry" onPress={people.reload} />
        </>
      ) : null}
      {choices ? (
        <>
          <TaskPeoplePicker
            label={taskEditLabels[field]}
            emptyLabel={multiple ? "Open to anyone" : "No reviewer"}
            options={choices}
            selected={selected}
            onChange={setDraft}
            multiple={multiple}
            allowEmpty={allowEmpty}
            disabled={busy}
          />
          {!valid && changed ? (
            <Text style={styles.error} accessibilityLiveRegion="polite">
              Remove people who are no longer eligible before saving.
            </Text>
          ) : null}
          <Button
            label={`Save ${field}`}
            busy={busy}
            disabled={!valid || !changed || (!allowEmpty && selected.length === 0)}
            onPress={() =>
              void save((client) =>
                multiple
                  ? client.task.setAssignees({
                      id: task.id,
                      assigneeIds: selected.map(({ id }) => id),
                    })
                  : client.task.update({ id: task.id, reviewerId: selected[0]?.id ?? null }),
              )
            }
          />
        </>
      ) : !people.error ? (
        <ActivityIndicator color={colors.accent} accessibilityLabel="Loading eligible people" />
      ) : null}
    </>
  );
}

function TaskText({
  task,
  field,
  busy,
  save,
}: {
  task: Task;
  field: "title" | "notes" | "dueOn";
  busy: boolean;
  save: Save;
}) {
  const styles = useStyles();
  const [draft, setDraft] = useState(task[field] ?? "");
  const value = field === "notes" ? draft : draft.trim();
  const invalid =
    field === "title" ? !value : field === "dueOn" && value !== "" && !isTaskDueDay(value);
  return (
    <>
      <Field
        label={taskEditLabels[field]}
        value={draft}
        onChangeText={setDraft}
        editable={!busy}
        multiline={field === "notes"}
        style={field === "notes" ? styles.notes : null}
        maxLength={field === "notes" ? 20_000 : field === "title" ? 500 : 10}
        placeholder={field === "dueOn" ? "YYYY-MM-DD" : undefined}
        autoCapitalize={field === "dueOn" ? "none" : "sentences"}
        autoCorrect={field !== "dueOn"}
        error={
          field === "dueOn" && invalid
            ? "Enter a date in YYYY-MM-DD format, or leave it blank."
            : undefined
        }
      />
      <Button
        label={`Save ${taskEditLabels[field].toLowerCase()}`}
        busy={busy}
        disabled={invalid || value === (task[field] ?? "")}
        onPress={() =>
          void save((client) =>
            client.task.update({
              id: task.id,
              [field]: field === "dueOn" ? value || null : value,
            }),
          )
        }
      />
    </>
  );
}

const useStyles = themed((colors) =>
  StyleSheet.create({
    error: { color: colors.bad, fontSize: 14 },
    options: { gap: 6 },
    option: {
      backgroundColor: colors.hi(0.7),
      minHeight: 44,
      justifyContent: "center",
      paddingHorizontal: 14,
      borderRadius: 20,
    },
    selected: { borderWidth: 1.5, borderColor: colors.accent },
    label: { color: colors.ink, fontSize: 16 },
    notes: { minHeight: 112, textAlignVertical: "top", paddingTop: 12 },
  }),
);
