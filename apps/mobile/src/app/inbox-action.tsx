import { router, useLocalSearchParams } from "expo-router";
import { openBrowserAsync } from "expo-web-browser";
import { useState } from "react";
import { ActivityIndicator, StyleSheet, Text } from "react-native";

import { Button } from "@/components/button";
import { Field } from "@/components/field";
import { Sheet } from "@/components/sheet";
import { describeError } from "@/lib/api";
import { channelTitle } from "@/lib/chat";
import { useInbox } from "@/lib/inbox";
import { inboxActionGroups, messageParams, snoozeOptions, snoozeUntil } from "@/lib/inbox-actions";
import type { InboxAction, InboxActionItem } from "@/lib/inbox-actions";
import { useSession } from "@/lib/session";
import { themed, usePalette } from "@/lib/theme";

export default function InboxActionScreen() {
  const { entryKey, action } = useLocalSearchParams<{ entryKey: string; action: InboxAction }>();
  const inbox = useInbox();
  const colors = usePalette();
  const entry = inboxActionGroups(inbox)
    .flatMap((group) => group.entries)
    .find((one) => one.key === entryKey);

  if (entry && (action === "open" || action === "snooze" || action === "done")) {
    return <ActionSheet key={`${entry.key}:${action}`} entry={entry} action={action} />;
  }
  return (
    <Sheet title="Inbox">
      {inbox.loaded ? (
        <Text style={{ color: colors.muted }} accessibilityLiveRegion="polite">
          This item is no longer in your Inbox.
        </Text>
      ) : (
        <ActivityIndicator color={colors.accent} accessibilityLabel="Loading Inbox item" />
      )}
    </Sheet>
  );
}

function ActionSheet({ entry, action }: { entry: InboxActionItem; action: InboxAction }) {
  const styles = useStyles();
  const inbox = useInbox();
  const { api, can, instance, workspace } = useSession();
  const [busy, setBusy] = useState(false);
  const [confirmation, setConfirmation] = useState<"approved" | "rejected" | "convert" | null>(
    null,
  );
  const [note, setNote] = useState("");
  const [error, setError] = useState<string | null>(null);

  function run(work: () => Promise<void>, close = true) {
    if (busy) {
      return;
    }
    setBusy(true);
    setError(null);
    void work()
      .then(() => {
        if (close) {
          router.back();
        }
      })
      .catch((error_: unknown) => {
        setError(describeError(error_));
      })
      .finally(() => setBusy(false));
  }

  const title =
    entry.kind === "clientAsk" ? `Client ask from ${entry.item.author.name}` : entry.item.title;
  const errorMessage = error ? (
    <Text style={styles.error} accessibilityLiveRegion="polite">
      {error}
    </Text>
  ) : null;

  if (action === "snooze") {
    return (
      <Sheet title="Snooze" scroll busy={busy}>
        <Text style={styles.body}>Choose when “{title}” returns to this device’s Inbox.</Text>
        {errorMessage}
        {snoozeOptions.map((choice) => (
          <Button
            key={choice.key}
            label={choice.title}
            variant="glass"
            disabled={busy}
            onPress={() => run(() => inbox.snooze(entry.key, snoozeUntil(choice.key)))}
          />
        ))}
      </Sheet>
    );
  }

  if (action === "done") {
    const isAsk = entry.kind === "clientAsk";
    return (
      <Sheet title={isAsk ? "Dismiss client ask?" : "Mark as done?"} scroll busy={busy}>
        <Text style={styles.body}>{title}</Text>
        <Text style={styles.context}>
          {entry.kind === "clientAsk"
            ? "This removes the ask from the team’s Inbox. The original message stays in the channel."
            : entry.kind === "signature"
              ? "This hides the item on this device. The document still needs your signature."
              : "This hides the item on this device. The approval request stays pending."}
        </Text>
        {errorMessage}
        <Button
          label={isAsk ? "Dismiss for the team" : "Mark done on this device"}
          busy={busy}
          onPress={() =>
            run(() => (isAsk ? inbox.dismissClientAsk(entry.id) : inbox.clearLocal(entry.key)))
          }
        />
        <Button label="Cancel" variant="glass" disabled={busy} onPress={() => router.back()} />
      </Sheet>
    );
  }

  if (entry.kind === "clientAsk") {
    const ask = entry.item;
    return (
      <Sheet title={confirmation === "convert" ? "Convert client ask?" : title} scroll busy={busy}>
        <Text style={styles.context}>{channelTitle(ask.channel)} · Client channel</Text>
        <Text style={styles.body}>{ask.excerpt || "Client attachment"}</Text>
        {errorMessage}
        {confirmation === "convert" && ask.canConvert ? (
          <>
            <Text style={styles.context}>
              Create an internal task assigned to you and clear the ask from the team’s Inbox.
            </Text>
            <Button
              label="Create task"
              busy={busy}
              disabled={!api}
              onPress={() => {
                if (api) {
                  run(async () => {
                    const task = await api.inbox.convertClientAsk({ messageId: ask.messageId });
                    inbox.notifyChange();
                    router.replace({ pathname: "/tasks/[id]", params: { id: task.id } });
                  }, false);
                }
              }}
            />
            <Button
              label="Cancel"
              variant="glass"
              disabled={busy}
              onPress={() => setConfirmation(null)}
            />
          </>
        ) : (
          <>
            <Button
              label="Open source message"
              variant="glass"
              onPress={() =>
                router.replace({ pathname: "/channels/[id]", params: messageParams(ask) })
              }
            />
            {ask.canConvert ? (
              <Button label="Convert to task" onPress={() => setConfirmation("convert")} />
            ) : null}
          </>
        )}
      </Sheet>
    );
  }

  if (entry.kind === "signature") {
    return (
      <Sheet title={title}>
        <Button
          label="Open document"
          onPress={() => router.replace({ pathname: "/documents/[id]", params: { id: entry.id } })}
        />
      </Sheet>
    );
  }

  const approval = entry.item;
  const decision = confirmation === "approved" || confirmation === "rejected" ? confirmation : null;
  const mayDecide = can("approval.decide");
  const sourceUrl = /^https?:\/\//i.test(approval.linkUrl) ? approval.linkUrl : null;
  const reviewUrl =
    instance && workspace && approval.project
      ? `${instance}/production/${approval.project.id}?workspaceId=${workspace.id}`
      : null;

  return (
    <Sheet
      title={
        decision === "approved"
          ? "Approve request?"
          : decision === "rejected"
            ? "Decline request?"
            : "Review approval"
      }
      scroll
      busy={busy}
    >
      <Text style={styles.title}>{approval.title}</Text>
      <Text style={styles.context}>
        Asked by {approval.requestedBy.name}
        {approval.project ? ` · ${approval.project.name}` : ""}
      </Text>
      {approval.details ? <Text style={styles.body}>{approval.details}</Text> : null}
      {approval.asset ? (
        <Text style={styles.body}>File to review · {approval.asset.name}</Text>
      ) : null}
      {errorMessage}
      {decision && mayDecide ? (
        <>
          <Text style={styles.context}>
            {decision === "approved"
              ? "Record your approval and notify the person who asked."
              : "Record your decision and send your note to the person who asked."}
          </Text>
          <Field
            label="Note (optional)"
            value={note}
            onChangeText={setNote}
            maxLength={2000}
            multiline
            style={styles.note}
            editable={!busy}
          />
          <Button
            label={decision === "approved" ? "Confirm approval" : "Confirm decline"}
            busy={busy}
            disabled={!api}
            onPress={() => {
              if (api) {
                run(async () => {
                  await api.approval.decide({
                    id: approval.id,
                    decision,
                    note: note.trim() || undefined,
                  });
                  inbox.notifyChange();
                });
              }
            }}
          />
          <Button
            label="Cancel"
            variant="glass"
            disabled={busy}
            onPress={() => setConfirmation(null)}
          />
        </>
      ) : (
        <>
          {sourceUrl ? (
            <Button
              label="Open review link"
              variant="glass"
              disabled={busy}
              onPress={() =>
                run(async () => {
                  await openBrowserAsync(sourceUrl);
                }, false)
              }
            />
          ) : null}
          {reviewUrl ? (
            <Button
              label="Open production on the web"
              variant="glass"
              disabled={busy}
              onPress={() =>
                run(async () => {
                  await openBrowserAsync(reviewUrl);
                }, false)
              }
            />
          ) : null}
          {mayDecide ? (
            <>
              <Button label="Approve" disabled={busy} onPress={() => setConfirmation("approved")} />
              <Button
                label="Decline"
                variant="glass"
                disabled={busy}
                onPress={() => setConfirmation("rejected")}
              />
            </>
          ) : (
            <Text style={styles.context}>Your role cannot decide approvals.</Text>
          )}
        </>
      )}
    </Sheet>
  );
}

const useStyles = themed((colors) =>
  StyleSheet.create({
    title: { color: colors.ink, fontSize: 18, fontWeight: "700" },
    body: { color: colors.ink, fontSize: 16, lineHeight: 22 },
    context: { color: colors.muted, fontSize: 14, lineHeight: 20 },
    error: { color: colors.bad, fontSize: 14 },
    note: { minHeight: 92, paddingTop: 12, textAlignVertical: "top" },
  }),
);
