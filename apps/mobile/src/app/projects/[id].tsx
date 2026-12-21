import { router, useLocalSearchParams } from "expo-router";
import { useCallback, useState } from "react";
import { ActivityIndicator, Pressable, StyleSheet, Text, TextInput, View } from "react-native";

import { Glass } from "@/components/glass";
import { Icon } from "@/components/icon";
import { ProjectDelivery } from "@/components/project-delivery";
import { Screen } from "@/components/screen";
import { StatusPill } from "@/components/status-pill";
import { TaskRow } from "@/components/task-row";
import { describeError } from "@/lib/api";
import type { ApiClient } from "@/lib/api";
import { useInbox } from "@/lib/inbox";
import { useLiveQuery } from "@/lib/live-query";
import { useSession } from "@/lib/session";
import { isClosed } from "@/lib/tasks";
import { themed, usePalette } from "@/lib/theme";

const roleWords = { manager: "Manager", contributor: "Contributor", viewer: "Viewer" } as const;

function initials(name: string) {
  const parts = name.trim().split(/\s+/).filter(Boolean);
  return (
    (parts[0]?.[0] ?? "") + (parts.length > 1 ? (parts.at(-1)?.[0] ?? "") : (parts[0]?.[1] ?? ""))
  ).toUpperCase();
}

/** One project: who is on it and its tasks, to add, claim and complete. Live over the socket. */
export default function ProjectScreen() {
  const styles = useStyles();
  const colors = usePalette();
  const { id } = useLocalSearchParams<{ id: string }>();
  const { api } = useSession();
  const inbox = useInbox();
  const page = useLiveQuery(useCallback((client: ApiClient) => client.project.get({ id }), [id]));
  const [actionError, setActionError] = useState<string | null>(null);
  const project = page.data;

  async function act(run: (client: NonNullable<typeof api>) => Promise<object | undefined>) {
    if (!api) {
      return;
    }
    setActionError(null);
    try {
      await run(api);
    } catch (error_) {
      setActionError(describeError(error_));
    }
    page.reload();
  }

  if (!project) {
    return (
      <Screen title="Project" back>
        {page.error ? (
          <Glass radius={28} style={styles.empty}>
            <Text style={styles.emptyTitle}>This project is not here</Text>
            <Text style={styles.emptyText}>{page.error}</Text>
          </Glass>
        ) : (
          <Glass radius={28} style={styles.empty}>
            <ActivityIndicator color={colors.accent} />
          </Glass>
        )}
      </Screen>
    );
  }

  const open = project.tasks.filter((task) => !isClosed(task.status));
  const closed = project.tasks.filter((task) => isClosed(task.status));
  const me = inbox.membershipId;

  return (
    <Screen
      title={project.name}
      overline={project.company?.name ?? "Internal project"}
      back
      refreshing={page.refreshing}
      onRefresh={() => void page.refresh()}
    >
      <View style={styles.statusRow}>
        <StatusPill status={project.status} />
        <Text style={styles.meta}>
          {open.length} open · {project.members.length}{" "}
          {project.members.length === 1 ? "person" : "people"}
        </Text>
      </View>

      <View style={styles.people}>
        {project.members.map((member) => (
          <Glass key={member.id} radius={20} style={styles.chip}>
            <View style={styles.avatar}>
              <Text style={styles.avatarText}>{initials(member.name)}</Text>
            </View>
            <Text style={styles.chipName}>{member.name}</Text>
            <Text style={styles.chipRole}>{roleWords[member.role]}</Text>
          </Glass>
        ))}
      </View>

      <View style={styles.channels}>
        {project.channels.map((one) => (
          <Pressable
            key={one.id}
            accessibilityRole="link"
            onPress={() => router.push({ pathname: "/channels/[id]", params: { id: one.id } })}
            style={styles.channelPress}
          >
            <Glass radius={20} interactive style={styles.channel}>
              <Icon
                name={one.kind === "client" ? "person" : "chat"}
                size={16}
                color={one.kind === "client" ? colors.wait : colors.ink}
              />
              <Text style={[styles.channelText, one.kind === "client" ? styles.clientText : null]}>
                {one.kind === "client"
                  ? `Client channel · ${project.company?.name ?? "client"}`
                  : "Internal channel"}
              </Text>
            </Glass>
          </Pressable>
        ))}
      </View>

      <ProjectDelivery project={project} />

      {project.canWork ? (
        <AddTask
          projectName={project.name}
          onAdd={(title) =>
            act((client) => client.task.create({ title, projectId: id, assigneeIds: [] }))
          }
        />
      ) : null}

      {actionError ? <Text style={styles.error}>{actionError}</Text> : null}

      {open.length === 0 ? (
        <Glass radius={28} style={styles.empty}>
          <Text style={styles.emptyTitle}>No open tasks</Text>
          <Text style={styles.emptyText}>
            {project.canWork
              ? "Add one above. It is open to anyone on the project until someone claims it."
              : "Nothing is waiting here."}
          </Text>
        </Glass>
      ) : (
        <Glass radius={28} style={styles.list}>
          {open.map((task, index) => {
            const mayWork = project.canWork || (me !== null && task.assigneeIds.includes(me));
            return (
              <TaskRow
                key={task.id}
                task={task}
                me={me}
                first={index === 0}
                showProject={false}
                onClaim={
                  mayWork
                    ? () => void act((client) => client.task.claim({ id: task.id }))
                    : undefined
                }
                onDone={
                  mayWork
                    ? () =>
                        void act(async () => {
                          await inbox.complete(task.id);
                          return undefined;
                        })
                    : undefined
                }
              />
            );
          })}
        </Glass>
      )}

      {closed.length > 0 ? (
        <View style={styles.group}>
          <Text style={styles.groupTitle}>Closed · {closed.length}</Text>
          <Glass radius={28} style={styles.list}>
            {closed.map((task, index) => (
              <TaskRow key={task.id} task={task} me={me} first={index === 0} showProject={false} />
            ))}
          </Glass>
        </View>
      ) : null}
    </Screen>
  );
}

/** A glass bar to add a task to the project, open to anyone. */
function AddTask({
  projectName,
  onAdd,
}: {
  projectName: string;
  onAdd: (title: string) => Promise<void>;
}) {
  const styles = useStyles();
  const colors = usePalette();
  const [title, setTitle] = useState("");
  const [busy, setBusy] = useState(false);
  const trimmed = title.trim();

  async function save() {
    if (!trimmed || busy) {
      return;
    }
    setBusy(true);
    await onAdd(trimmed);
    setTitle("");
    setBusy(false);
  }

  return (
    <Glass radius={26} style={styles.add}>
      <TextInput
        value={title}
        onChangeText={setTitle}
        placeholder={`Add a task to ${projectName}`}
        placeholderTextColor={colors.muted}
        accessibilityLabel="New task"
        returnKeyType="done"
        onSubmitEditing={() => void save()}
        maxLength={500}
        style={styles.addInput}
      />
      <Pressable
        accessibilityRole="button"
        accessibilityLabel="Add task"
        accessibilityState={{ disabled: !trimmed || busy }}
        disabled={!trimmed || busy}
        onPress={() => void save()}
        style={[styles.addButton, !trimmed || busy ? styles.addDisabled : null]}
      >
        {busy ? (
          <ActivityIndicator color={colors.onInk} />
        ) : (
          <Icon name="plus" size={20} strokeWidth={2.2} color={colors.onInk} />
        )}
      </Pressable>
    </Glass>
  );
}

const useStyles = themed((colors) =>
  StyleSheet.create({
    channels: { flexDirection: "row", flexWrap: "wrap", gap: 8 },
    channelPress: { borderRadius: 20, overflow: "hidden" },
    channel: {
      flexDirection: "row",
      alignItems: "center",
      gap: 8,
      height: 40,
      paddingHorizontal: 14,
    },
    channelText: { fontSize: 14, fontWeight: "600", color: colors.ink },
    clientText: { color: colors.wait },
    statusRow: { flexDirection: "row", alignItems: "center", gap: 10 },
    meta: { fontSize: 14, color: colors.muted },
    people: { flexDirection: "row", flexWrap: "wrap", gap: 8 },
    chip: {
      flexDirection: "row",
      alignItems: "center",
      gap: 6,
      height: 40,
      paddingLeft: 4,
      paddingRight: 12,
    },
    avatar: {
      width: 32,
      height: 32,
      borderRadius: 16,
      alignItems: "center",
      justifyContent: "center",
      backgroundColor: colors.ink,
    },
    avatarText: { fontSize: 11, fontWeight: "600", color: colors.onInk },
    chipName: { fontSize: 14, fontWeight: "600", color: colors.ink },
    chipRole: { fontSize: 13, color: colors.muted },
    add: { flexDirection: "row", alignItems: "center", gap: 8, padding: 6, paddingLeft: 18 },
    addInput: { flex: 1, height: 44, fontSize: 15, color: colors.ink },
    addButton: {
      width: 44,
      height: 44,
      borderRadius: 22,
      alignItems: "center",
      justifyContent: "center",
      backgroundColor: colors.ink,
    },
    addDisabled: { opacity: 0.45 },
    error: { fontSize: 14, color: colors.bad },
    group: { gap: 8 },
    groupTitle: { fontSize: 17, fontWeight: "600", color: colors.ink, paddingHorizontal: 6 },
    list: { overflow: "hidden" },
    empty: {
      padding: 22,
      gap: 6,
      alignItems: "flex-start",
      minHeight: 80,
      justifyContent: "center",
    },
    emptyTitle: { fontSize: 20, fontWeight: "700", color: colors.ink },
    emptyText: { fontSize: 15, lineHeight: 22, color: colors.muted },
  }),
);
