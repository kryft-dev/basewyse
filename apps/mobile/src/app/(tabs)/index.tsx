import { router } from "expo-router";
import { useState } from "react";
import { ActivityIndicator, Pressable, StyleSheet, Text, View } from "react-native";

import { Button } from "@/components/button";
import { Glass } from "@/components/glass";
import { InboxActionRow } from "@/components/inbox-action-row";
import { Screen } from "@/components/screen";
import { TaskRow, when } from "@/components/task-row";
import { channelTitle } from "@/lib/chat";
import { formatDay, formatMoney } from "@/lib/deals";
import { formatAmount, invoiceLabel } from "@/lib/money";
import { useInbox } from "@/lib/inbox";
import { inboxActionGroups, messageParams } from "@/lib/inbox-actions";
import { describeError } from "@/lib/api";
import { useSession } from "@/lib/session";
import { shadow, themed, usePalette } from "@/lib/theme";

const socketWords = { live: "Live", connecting: "Connecting", offline: "Reconnecting" } as const;

/** What needs the signed-in person, and what waits on others, live over the socket. */
export default function Inbox() {
  const styles = useStyles();
  const colors = usePalette();
  const inbox = useInbox();
  const { can } = useSession();
  const [view, setView] = useState<"needs-you" | "waiting">("needs-you");
  const [error, setError] = useState<string | null>(null);
  const list = view === "needs-you" ? inbox.items : inbox.waitingOnOthers;
  const mentions = view === "needs-you" ? inbox.mentions : [];
  const invoices = view === "needs-you" ? inbox.invoices : [];
  const deals = view === "needs-you" ? inbox.deals : [];
  const briefs = view === "needs-you" ? inbox.briefs : [];
  const reviews = view === "needs-you" ? inbox.reviews : [];
  const actions = view === "needs-you" && inbox.loaded ? inboxActionGroups(inbox) : [];
  const snoozed = view === "needs-you" && inbox.loaded ? inbox.snoozed : [];

  function restore(key: string) {
    setError(null);
    void inbox.restore(key).catch((error_: unknown) => setError(describeError(error_)));
  }

  return (
    <Screen title="Inbox" refreshing={inbox.refreshing} onRefresh={() => void inbox.refresh()}>
      <View style={styles.bar}>
        <Glass radius={20} style={styles.segments}>
          <Segment
            label={`Needs you · ${inbox.loaded ? inbox.needsCount : "…"}`}
            selected={view === "needs-you"}
            onPress={() => setView("needs-you")}
          />
          <Segment
            label={`Waiting · ${inbox.waitingOnOthers.length}`}
            selected={view === "waiting"}
            onPress={() => setView("waiting")}
          />
        </Glass>
        {/* Only a dropped connection is worth a word: a permanent "Live" told people nothing. */}
        {inbox.socket === "offline" ? (
          <View
            style={styles.live}
            accessibilityLabel={`Updates: ${socketWords[inbox.socket]}`}
            accessibilityLiveRegion="polite"
          >
            <View style={[styles.liveDot, { backgroundColor: colors.waitTint(1) }]} />
            <Text style={styles.liveText}>{socketWords[inbox.socket]}</Text>
          </View>
        ) : null}
      </View>

      {inbox.error || error ? (
        <Text style={styles.error} accessibilityLiveRegion="polite">
          {error || inbox.error}
        </Text>
      ) : null}

      {actions.map(({ label, entries }) =>
        entries.length > 0 ? (
          <View key={label} style={styles.group}>
            <Text style={styles.groupTitle} accessibilityRole="header">
              {label} · {entries.length}
            </Text>
            <Glass radius={28} style={styles.list}>
              {entries.map((entry, index) => (
                <InboxActionRow key={entry.key} entry={entry} first={index === 0} />
              ))}
            </Glass>
          </View>
        ) : null,
      )}

      {invoices.length > 0 ? (
        <View style={styles.group}>
          <Text style={styles.groupTitle}>Overdue invoices · {invoices.length}</Text>
          <Glass radius={28} style={styles.list}>
            {invoices.map((invoice, index) => (
              <Pressable
                key={invoice.id}
                accessibilityRole="link"
                accessibilityLabel={`${invoiceLabel(invoice)}, ${invoice.company.name}, ${formatAmount(invoice.dueMinor, invoice.currency)} overdue`}
                onPress={() => router.push({ pathname: "/money/[id]", params: { id: invoice.id } })}
                style={({ pressed }) => [
                  styles.mention,
                  index > 0 ? styles.rule : null,
                  pressed ? styles.pressed : null,
                ]}
              >
                <View style={styles.late} />
                <View style={styles.mentionText}>
                  <Text style={styles.mentionWhere} numberOfLines={1}>
                    {invoiceLabel(invoice)}
                    {invoice.dueOn ? ` · was due ${formatDay(invoice.dueOn)}` : ""}
                  </Text>
                  <Text style={styles.invoiceCompany} numberOfLines={1}>
                    {invoice.company.name}
                  </Text>
                </View>
                <Text style={styles.invoiceAmount}>
                  {formatAmount(invoice.dueMinor, invoice.currency)}
                </Text>
              </Pressable>
            ))}
          </Glass>
        </View>
      ) : null}

      {deals.length > 0 ? (
        <View style={styles.group}>
          <Text style={styles.groupTitle}>Deals past their close date · {deals.length}</Text>
          <Glass radius={28} style={styles.list}>
            {deals.map((deal, index) => (
              <Pressable
                key={deal.id}
                accessibilityRole="link"
                accessibilityLabel={`${deal.title}, ${deal.company.name}, ${deal.stage.name}, overdue`}
                onPress={() => router.push({ pathname: "/pipeline/[id]", params: { id: deal.id } })}
                style={({ pressed }) => [
                  styles.mention,
                  index > 0 ? styles.rule : null,
                  pressed ? styles.pressed : null,
                ]}
              >
                <View style={styles.late} />
                <View style={styles.mentionText}>
                  <Text style={styles.mentionWhere} numberOfLines={1}>
                    {deal.company.name} · {deal.stage.name}
                    {deal.expectedCloseOn ? ` · was due ${formatDay(deal.expectedCloseOn)}` : ""}
                  </Text>
                  <Text style={styles.invoiceCompany} numberOfLines={1}>
                    {deal.title}
                  </Text>
                </View>
                <Text style={styles.invoiceAmount}>
                  {formatMoney(deal.valueMinor, deal.currency)}
                </Text>
              </Pressable>
            ))}
          </Glass>
        </View>
      ) : null}

      {reviews.length > 0 ? (
        <View style={styles.group}>
          <Text style={styles.groupTitle}>For you to review · {reviews.length}</Text>
          <Glass radius={28} style={styles.list}>
            {reviews.map((item, index) => (
              <TaskRow
                key={item.id}
                task={item}
                me={inbox.membershipId}
                first={index === 0}
                onDone={() => void inbox.complete(item.id)}
              />
            ))}
          </Glass>
        </View>
      ) : null}

      {briefs.length > 0 ? (
        <View style={styles.group}>
          <Text style={styles.groupTitle}>Lead briefs · {briefs.length}</Text>
          <Glass radius={28} style={styles.list}>
            {briefs.map((brief, index) => (
              <Pressable
                key={brief.id}
                accessibilityRole="link"
                accessibilityLabel={`Brief on ${brief.lead.name}: ${brief.summary}`}
                onPress={() =>
                  router.push({ pathname: "/sales/leads/[id]", params: { id: brief.lead.id } })
                }
                style={({ pressed }) => [
                  styles.mention,
                  index > 0 ? styles.rule : null,
                  pressed ? styles.pressed : null,
                ]}
              >
                <View style={[styles.late, styles.briefDot]} />
                <View style={styles.mentionText}>
                  <Text style={styles.mentionWhere} numberOfLines={1}>
                    {brief.lead.name}
                    {brief.byAgent ? ` · by ${brief.byAgent}` : ""}
                  </Text>
                  <Text style={styles.invoiceCompany} numberOfLines={2}>
                    {brief.summary}
                  </Text>
                </View>
                <Text style={styles.mentionTime}>{when(brief.createdAt)}</Text>
              </Pressable>
            ))}
          </Glass>
        </View>
      ) : null}

      {mentions.length > 0 ? (
        <View style={styles.group}>
          <Text style={styles.groupTitle}>Mentions · {mentions.length}</Text>
          <Glass radius={28} style={styles.list}>
            {mentions.map((mention, index) => (
              <Pressable
                key={mention.messageId}
                accessibilityRole="link"
                accessibilityLabel={`${mention.author.name} mentioned you in ${channelTitle(mention.channel)}: ${mention.excerpt}`}
                onPress={() =>
                  router.push({ pathname: "/channels/[id]", params: messageParams(mention) })
                }
                style={({ pressed }) => [
                  styles.mention,
                  index > 0 ? styles.rule : null,
                  pressed ? styles.pressed : null,
                ]}
              >
                <View style={styles.at}>
                  <Text style={styles.atText}>@</Text>
                </View>
                <View style={styles.mentionText}>
                  <Text style={styles.mentionWhere} numberOfLines={1}>
                    {mention.author.name} in {channelTitle(mention.channel)}
                    {mention.channel.kind === "client" ? " · client channel" : ""}
                  </Text>
                  <Text style={styles.mentionExcerpt} numberOfLines={2}>
                    {mention.excerpt}
                  </Text>
                </View>
                <Text style={styles.mentionTime}>{when(mention.createdAt)}</Text>
              </Pressable>
            ))}
          </Glass>
        </View>
      ) : null}

      {!inbox.loaded ? (
        <Glass radius={28} style={styles.empty}>
          <ActivityIndicator color={colors.accent} />
        </Glass>
      ) : list.length === 0 ? (
        view === "needs-you" && inbox.needsCount === 0 ? (
          <Glass radius={28} style={styles.empty}>
            <Text style={styles.emptyTitle}>Nothing needs you</Text>
            {can("task.manage.own") ? (
              <Button
                label="Add a task"
                onPress={() => router.push("/new-task")}
                style={styles.emptyButton}
              />
            ) : null}
          </Glass>
        ) : view === "waiting" ? (
          <Glass radius={28} style={styles.empty}>
            <Text style={styles.emptyTitle}>Nothing is waiting on others</Text>
            <Text style={styles.emptyText}>
              Tasks you put on other people show up here until they are done.
            </Text>
          </Glass>
        ) : null
      ) : (
        <Glass radius={28} style={styles.list}>
          {list.map((item, index) => (
            <TaskRow
              key={item.id}
              task={item}
              me={inbox.membershipId}
              first={index === 0}
              onDone={view === "needs-you" ? () => void inbox.complete(item.id) : undefined}
            />
          ))}
        </Glass>
      )}
      {snoozed.length > 0 ? (
        <View style={styles.group}>
          <Text style={styles.groupTitle} accessibilityRole="header">
            Snoozed · {snoozed.length}
          </Text>
          <Glass radius={28} style={styles.list}>
            {snoozed.map((item, index) => (
              <View
                key={item.key}
                style={[styles.mention, index > 0 ? styles.rule : null, styles.snoozed]}
              >
                <View style={styles.mentionText}>
                  <Text style={styles.invoiceCompany}>{item.title}</Text>
                  <Text style={styles.mentionWhere}>
                    {new Date(item.until).toLocaleString(undefined, {
                      month: "short",
                      day: "numeric",
                      hour: "numeric",
                      minute: "2-digit",
                    })}
                  </Text>
                </View>
                <Pressable
                  accessibilityRole="button"
                  accessibilityLabel={`Unsnooze ${item.title}`}
                  onPress={() => restore(item.key)}
                  style={styles.unsnooze}
                >
                  <Text style={styles.segmentText}>Unsnooze</Text>
                </Pressable>
              </View>
            ))}
          </Glass>
        </View>
      ) : null}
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
  const styles = useStyles();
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

const useStyles = themed((colors) =>
  StyleSheet.create({
    late: { width: 10, height: 10, borderRadius: 5, backgroundColor: colors.accent },
    briefDot: { backgroundColor: colors.fg(0.45) },
    invoiceCompany: { fontSize: 15, fontWeight: "600", color: colors.ink },
    invoiceAmount: {
      fontSize: 15,
      fontWeight: "700",
      color: colors.bad,
      fontVariant: ["tabular-nums"],
    },
    bar: {
      flexDirection: "row",
      flexWrap: "wrap",
      gap: 6,
      alignItems: "center",
      justifyContent: "space-between",
    },
    segments: { flexDirection: "row", flexWrap: "wrap", padding: 4 },
    segment: { minHeight: 44, paddingHorizontal: 12, borderRadius: 20, justifyContent: "center" },
    segmentSelected: { backgroundColor: colors.selected, boxShadow: shadow.chip },
    segmentText: { fontSize: 14, fontWeight: "600", color: colors.ink },
    segmentIdle: { color: colors.muted },
    live: { flexDirection: "row", alignItems: "center", gap: 6, paddingHorizontal: 6 },
    liveDot: { width: 8, height: 8, borderRadius: 4 },
    liveText: { fontSize: 13, color: colors.muted },
    error: { fontSize: 14, color: colors.bad },
    list: { overflow: "hidden" },
    group: { gap: 8 },
    groupTitle: { fontSize: 15, fontWeight: "600", color: colors.muted, paddingHorizontal: 8 },
    rule: { borderTopWidth: StyleSheet.hairlineWidth, borderTopColor: colors.hairline },
    pressed: { backgroundColor: colors.hi(0.5) },
    mention: { flexDirection: "row", alignItems: "center", gap: 12, padding: 16 },
    at: {
      width: 34,
      height: 34,
      borderRadius: 17,
      backgroundColor: colors.accent,
      alignItems: "center",
      justifyContent: "center",
    },
    atText: { fontSize: 16, fontWeight: "700", color: colors.onAccent },
    mentionText: { flex: 1, gap: 2 },
    mentionWhere: { fontSize: 12, fontWeight: "600", color: colors.muted },
    mentionExcerpt: { fontSize: 15, fontWeight: "600", color: colors.ink },
    mentionTime: { fontSize: 12, color: colors.muted },
    empty: {
      padding: 22,
      gap: 6,
      alignItems: "flex-start",
      minHeight: 80,
      justifyContent: "center",
    },
    emptyTitle: { fontSize: 20, fontWeight: "700", color: colors.ink },
    emptyText: { fontSize: 15, lineHeight: 22, color: colors.muted },
    emptyButton: { marginTop: 10 },
    snoozed: { flexWrap: "wrap" },
    unsnooze: { minHeight: 44, paddingHorizontal: 8, justifyContent: "center" },
  }),
);
