import { router, useLocalSearchParams } from "expo-router";
import { useCallback, useState } from "react";
import { ActivityIndicator, Text } from "react-native";

import { Button } from "@/components/button";
import { Field } from "@/components/field";
import { Sheet } from "@/components/sheet";
import { TaskPeoplePicker } from "@/components/task-people-picker";
import type { TaskPerson } from "@/components/task-people-picker";
import { describeError } from "@/lib/api";
import type { ApiClient } from "@/lib/api";
import { useInbox } from "@/lib/inbox";
import { useLiveQuery } from "@/lib/live-query";
import { useSession } from "@/lib/session";
import { usePalette } from "@/lib/theme";

export default function NewTask() {
  const { projectId, projectName } = useLocalSearchParams<{
    projectId?: string;
    projectName?: string;
  }>();
  const { api, can, me } = useSession();
  const { notifyChange } = useInbox();
  const load = useCallback(
    (client: ApiClient) => client.task.eligiblePeople(projectId ? { projectId } : {}),
    [projectId],
  );
  const people = useLiveQuery(load);
  const colors = usePalette();
  const [title, setTitle] = useState("");
  const [assignees, setAssignees] = useState<ReadonlyArray<TaskPerson> | null>(null);
  const [reviewer, setReviewer] = useState<ReadonlyArray<TaskPerson>>([]);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const defaultAssignees = projectId
    ? []
    : (people.data?.assignees.filter(({ id }) => id === me?.membership?.id) ?? []);
  const selected = assignees ?? defaultAssignees;
  const canCreate = can("task.manage.own");
  const validPeople =
    selected.every(({ id }) => people.data?.assignees.some((person) => person.id === id)) &&
    reviewer.every(({ id }) => people.data?.reviewers.some((person) => person.id === id));

  async function save() {
    if (!api || !title.trim() || busy || !people.data || !validPeople || !canCreate) {
      return;
    }
    setError(null);
    setBusy(true);
    try {
      await api.task.create({
        title: title.trim(),
        projectId,
        assigneeIds: selected.map(({ id }) => id),
        reviewerId: reviewer[0]?.id ?? null,
      });
      notifyChange();
      router.back();
    } catch (error_) {
      setError(describeError(error_));
      setBusy(false);
    }
  }

  return (
    <Sheet title="New task" scroll busy={busy}>
      {projectName ? <Text style={{ color: colors.muted }}>{projectName}</Text> : null}
      <Field
        label="What needs doing?"
        value={title}
        onChangeText={setTitle}
        maxLength={500}
        editable={canCreate && !busy}
      />
      {people.data && canCreate ? (
        <>
          <TaskPeoplePicker
            label="Assignees"
            emptyLabel="Open to anyone"
            options={people.data.assignees}
            selected={selected}
            onChange={setAssignees}
            multiple
            disabled={busy}
          />
          <TaskPeoplePicker
            label="Reviewer"
            emptyLabel="No reviewer"
            options={people.data.reviewers}
            selected={reviewer}
            onChange={setReviewer}
            disabled={busy}
          />
        </>
      ) : canCreate && !people.error ? (
        <ActivityIndicator color={colors.accent} accessibilityLabel="Loading eligible people" />
      ) : null}
      {!canCreate || error || people.error || !validPeople ? (
        <Text style={{ color: colors.bad }} accessibilityLiveRegion="polite">
          {!canCreate
            ? "Your role cannot create tasks."
            : error || people.error || "Remove people who are no longer eligible before saving."}
        </Text>
      ) : null}
      {people.error ? <Button label="Retry" variant="glass" onPress={people.reload} /> : null}
      <Button
        label="Add task"
        busy={busy}
        disabled={!canCreate || !title.trim() || !people.data || !validPeople}
        onPress={() => void save()}
      />
    </Sheet>
  );
}
