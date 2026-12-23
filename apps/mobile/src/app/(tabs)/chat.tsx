import { router } from "expo-router";
import { useState } from "react";
import { ActivityIndicator, Pressable, StyleSheet, Text, View } from "react-native";

import { ChatPeople } from "@/components/chat-people";
import { Glass } from "@/components/glass";
import { Icon } from "@/components/icon";
import { Screen } from "@/components/screen";
import { describeError } from "@/lib/api";
import type { ApiClient, Channel } from "@/lib/api";
import { channelTitle, kindWords } from "@/lib/chat";
import { useLiveQuery } from "@/lib/live-query";
import { useBrand } from "@/lib/brand";
import { useSession } from "@/lib/session";
import { themed, usePalette } from "@/lib/theme";

const loadChannels = (client: ApiClient) => client.channel.list();

/** Chat: the channels the person is in, with unread counts, live over the socket. */
export default function Chat() {
  const styles = useStyles();
  const colors = usePalette();
  const { api } = useSession();
  const list = useLiveQuery(loadChannels);
  const [joinError, setJoinError] = useState<string | null>(null);
  const [startingDirect, setStartingDirect] = useState(false);
  const channels = list.data?.channels ?? [];
  const general = channels.filter((one) => one.kind === "general");
  const directs = channels.filter((one) => one.kind === "direct");
  const ofProjects = channels.filter((one) => one.kind !== "general" && one.project);
  const ofProgrammes = channels.filter(
    (one) => one.kind === "client" && !one.project && one.programme,
  );
  const others = list.data?.others ?? [];

  async function join(id: string) {
    if (!api) {
      return;
    }
    setJoinError(null);
    try {
      await api.channel.join({ id });
      list.reload();
      router.push({ pathname: "/channels/[id]", params: { id } });
    } catch (error_) {
      setJoinError(describeError(error_));
    }
  }

  return (
    <Screen title="Chat" refreshing={list.refreshing} onRefresh={() => void list.refresh()}>
      <Pressable
        accessibilityRole="button"
        onPress={() => setStartingDirect(true)}
        style={styles.startDirect}
      >
        <Icon name="plus" size={18} />
        <Text style={styles.joinText}>Start a Direct</Text>
      </Pressable>
      {startingDirect && api ? (
        <ChatPeople
          title="Start a Direct"
          submit="Open Direct"
          multiple
          onClose={() => setStartingDirect(false)}
          onSubmit={async (memberIds) => {
            const { id } = await api.channel.openDirect({ memberIds });
            list.reload();
            router.push({ pathname: "/channels/[id]", params: { id } });
          }}
        />
      ) : null}
      {list.error ? <Text style={styles.error}>{list.error}</Text> : null}
      {joinError ? <Text style={styles.error}>{joinError}</Text> : null}
      {!list.data ? (
        <Glass radius={28} style={styles.empty}>
          <ActivityIndicator color={colors.accent} />
        </Glass>
      ) : (
        <>
          <Section title="Channels" channels={general} />
          <Section title="Directs" channels={directs} />
          <Section title="Projects" channels={ofProjects} />
          <Section title="Programmes" channels={ofProgrammes} />
          {others.length > 0 ? (
            <View style={styles.group}>
              <Text style={styles.groupTitle}>More channels</Text>
              <Glass radius={28} style={styles.list}>
                {others.map((channel, index) => (
                  <View key={channel.id} style={[styles.row, index > 0 ? styles.rule : null]}>
                    <Text style={[styles.name, styles.muted]} numberOfLines={1}>
                      {channelTitle(channel)}
                    </Text>
                    <Pressable
                      accessibilityRole="button"
                      accessibilityLabel={`Join ${channelTitle(channel)}`}
                      onPress={() => void join(channel.id)}
                      style={styles.join}
                    >
                      <Text style={styles.joinText}>Join</Text>
                    </Pressable>
                  </View>
                ))}
              </Glass>
            </View>
          ) : null}
        </>
      )}
    </Screen>
  );
}

function Section({ title, channels }: { title: string; channels: ReadonlyArray<Channel> }) {
  const styles = useStyles();
  if (channels.length === 0) {
    return null;
  }
  return (
    <View style={styles.group}>
      <Text style={styles.groupTitle}>{title}</Text>
      <Glass radius={28} style={styles.list}>
        {channels.map((channel, index) => (
          <ChannelRow key={channel.id} channel={channel} first={index === 0} />
        ))}
      </Glass>
    </View>
  );
}

function ChannelRow({ channel, first }: { channel: Channel; first: boolean }) {
  const styles = useStyles();
  const colors = usePalette();
  const unread = channel.unreadCount > 0;
  const { accent } = useBrand();
  const label = `${channelTitle(channel)}, ${kindWords(channel)}${unread ? `, ${channel.unreadCount} unread` : ""}${channel.mentionCount > 0 ? `, ${channel.mentionCount} mention you` : ""}`;
  return (
    <Pressable
      accessibilityRole="link"
      accessibilityLabel={label}
      onPress={() => router.push({ pathname: "/channels/[id]", params: { id: channel.id } })}
      style={({ pressed }) => [
        styles.row,
        first ? null : styles.rule,
        pressed ? styles.pressed : null,
      ]}
    >
      <View style={[styles.mark, channel.kind === "client" ? styles.markClient : null]}>
        {channel.kind === "general" ? (
          <Text style={styles.hash}>#</Text>
        ) : (
          <Icon
            name={channel.kind === "client" ? "person" : "chat"}
            size={18}
            color={channel.kind === "client" ? colors.wait : colors.ink}
          />
        )}
      </View>
      <View style={styles.text}>
        <Text style={[styles.name, unread ? styles.bold : null]} numberOfLines={1}>
          {channel.kind === "general" ? channel.name : channelTitle(channel)}
        </Text>
        <Text
          style={[styles.kind, channel.kind === "client" ? styles.kindClient : null]}
          numberOfLines={1}
        >
          {kindWords(channel)}
        </Text>
      </View>
      {unread ? (
        <View style={[styles.badge, { backgroundColor: accent }]}>
          <Text style={styles.badgeText}>
            {channel.mentionCount > 0 ? "@" : ""}
            {channel.unreadCount}
          </Text>
        </View>
      ) : (
        <Icon name="chevron" size={18} color={colors.muted} />
      )}
    </Pressable>
  );
}

const useStyles = themed((colors) =>
  StyleSheet.create({
    error: { fontSize: 14, color: colors.bad },
    empty: { padding: 22, minHeight: 80, justifyContent: "center" },
    startDirect: {
      alignSelf: "flex-start",
      flexDirection: "row",
      gap: 6,
      alignItems: "center",
      minHeight: 44,
      paddingHorizontal: 14,
      borderRadius: 22,
      backgroundColor: colors.selected,
    },
    group: { gap: 8 },
    groupTitle: { fontSize: 15, fontWeight: "600", color: colors.muted, paddingHorizontal: 8 },
    list: { overflow: "hidden" },
    row: {
      flexDirection: "row",
      alignItems: "center",
      gap: 12,
      minHeight: 60,
      paddingHorizontal: 16,
      paddingVertical: 10,
    },
    rule: { borderTopWidth: StyleSheet.hairlineWidth, borderTopColor: colors.hairline },
    pressed: { backgroundColor: colors.hi(0.5) },
    mark: {
      width: 36,
      height: 36,
      borderRadius: 18,
      backgroundColor: colors.hi(0.85),
      alignItems: "center",
      justifyContent: "center",
    },
    markClient: { backgroundColor: colors.waitTint(0.16) },
    hash: { fontSize: 18, fontWeight: "700", color: colors.ink },
    text: { flex: 1, gap: 2 },
    name: { fontSize: 16, fontWeight: "500", color: colors.ink },
    bold: { fontWeight: "700" },
    muted: { flex: 1, color: colors.muted },
    kind: { fontSize: 13, color: colors.muted },
    kindClient: { color: colors.wait, fontWeight: "600" },
    badge: {
      minWidth: 26,
      height: 26,
      borderRadius: 13,
      paddingHorizontal: 8,
      alignItems: "center",
      justifyContent: "center",
    },
    badgeText: { fontSize: 13, fontWeight: "700", color: colors.ink },
    join: {
      height: 34,
      paddingHorizontal: 16,
      borderRadius: 17,
      backgroundColor: colors.selected,
      justifyContent: "center",
    },
    joinText: { fontSize: 14, fontWeight: "600", color: colors.ink },
  }),
);
