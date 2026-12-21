import { router, useLocalSearchParams } from "expo-router";
import { Fragment, useCallback, useEffect, useMemo, useRef, useState } from "react";
import type { ComponentRef } from "react";
import {
  ActivityIndicator,
  Alert,
  FlatList,
  Keyboard,
  KeyboardAvoidingView,
  Pressable,
  StyleSheet,
  Text,
  TextInput,
  View,
} from "react-native";
import { useSafeAreaInsets } from "react-native-safe-area-context";

import { Background } from "@/components/background";
import { Glass } from "@/components/glass";
import { Icon } from "@/components/icon";
import { when } from "@/components/task-row";
import { describeError, isAccessDenied } from "@/lib/api";
import type { ApiClient, ChannelPage, Message } from "@/lib/api";
import { channelTitle, initials, kindWords, mentionedIn, startsAWord } from "@/lib/chat";
import { useInbox } from "@/lib/inbox";
import { useLiveQuery } from "@/lib/live-query";
import { onLiveEvent, sendTyping } from "@/lib/realtime";
import { useBrand } from "@/lib/brand";
import { useSession } from "@/lib/session";
import { themed, usePalette } from "@/lib/theme";

const PAGE = 40;
/** Messages from the same person within five minutes sit under one name. */
const SAME_RUN = 5 * 60_000;

/** One channel: its messages, newest at the bottom, live over the socket, and a composer. */
export default function ChannelScreen() {
  const styles = useStyles();
  const colors = usePalette();
  const { id } = useLocalSearchParams<{ id: string }>();
  const { api, client } = useSession();
  const inbox = useInbox();
  const insets = useSafeAreaInsets();
  const me = inbox.membershipId;
  const page = useLiveQuery(useCallback((client: ApiClient) => client.channel.get({ id }), [id]));
  const channel = page.data?.id === id ? page.data : null;
  const history = useHistory(id);
  const typing = useTyping(id, channel?.people ?? []);
  const [editing, setEditing] = useState<Message | null>(null);
  const [error, setError] = useState<string | null>(null);
  const newest = history.messages.at(-1)?.id;
  const keyboardUp = useKeyboardUp();

  // Looking at a channel reads it: its unread count and its mentions in the Inbox clear. Each
  // newest message is marked once: marking sends `channel.read`, which refetches the channel,
  // and that must not mark it again.
  const marked = useRef<string | null>(null);
  const unread = (channel?.unreadCount ?? 0) + (channel?.mentionCount ?? 0);
  const loaded = channel !== undefined && channel !== null;
  useEffect(() => {
    if (!api || !loaded || newest === undefined) {
      return;
    }
    const mark = `${id}:${newest}`;
    if (unread === 0 && marked.current === mark) {
      return;
    }
    marked.current = mark;
    void api.channel.markRead({ id }).catch(() => undefined);
  }, [api, loaded, id, newest, unread]);

  function act(message: Message) {
    Alert.alert("Your message", undefined, [
      { text: "Edit", onPress: () => setEditing(message) },
      {
        text: "Delete",
        style: "destructive",
        onPress: () => {
          if (!api) {
            return;
          }
          api.message.delete({ id: message.id }).then(history.reload, (error_: unknown) => {
            setError(describeError(error_));
          });
        },
      },
      { text: "Cancel", style: "cancel" },
    ]);
  }

  return (
    <Background>
      {/* The composer rides up with the keyboard, on Android's edge-to-edge screens too. */}
      <KeyboardAvoidingView style={styles.flex} behavior="padding">
        <View style={[styles.header, { paddingTop: insets.top + 4 }]}>
          <Pressable
            accessibilityRole="button"
            accessibilityLabel="Back"
            onPress={() => router.back()}
            hitSlop={4}
            style={styles.roundPress}
          >
            <Glass radius={22} interactive style={styles.round}>
              <Icon name="back" size={22} strokeWidth={2} />
            </Glass>
          </Pressable>
          <View style={styles.headerText}>
            <Text style={styles.title} numberOfLines={1} accessibilityRole="header">
              {channel ? channelTitle(channel) : "Channel"}
            </Text>
            {channel ? (
              <Text
                style={[styles.kind, channel.kind === "client" ? styles.kindClient : null]}
                numberOfLines={1}
              >
                {kindWords(channel)}
              </Text>
            ) : null}
          </View>
        </View>

        {channel?.kind === "client" && !client ? (
          <Glass radius={18} style={styles.clientNote}>
            <Icon name="person" size={16} color={colors.wait} />
            <Text style={styles.clientNoteText}>
              {channel.company?.name ?? "The client"}’s people read this channel in their portal.
            </Text>
          </Glass>
        ) : null}

        {page.error && !channel ? (
          <Glass radius={28} style={styles.empty}>
            <Text style={styles.emptyTitle}>This channel is not here</Text>
            <Text style={styles.emptyText}>{page.error}</Text>
          </Glass>
        ) : (
          <FlatList
            style={styles.flex}
            contentContainerStyle={styles.messages}
            data={channel ? history.newestFirst : []}
            inverted
            keyExtractor={(message) => message.id}
            keyboardShouldPersistTaps="handled"
            onEndReached={() => void history.loadOlder()}
            onEndReachedThreshold={0.3}
            ListEmptyComponent={
              history.loaded ? (
                <View style={styles.none}>
                  <Text style={styles.emptyTitle}>No messages yet</Text>
                  <Text style={styles.emptyText}>Say hello. Type @ to mention someone.</Text>
                </View>
              ) : (
                <ActivityIndicator color={colors.accent} style={styles.none} />
              )
            }
            ListFooterComponent={
              history.loadingOlder ? (
                <ActivityIndicator color={colors.accent} style={styles.older} />
              ) : undefined
            }
            renderItem={({ item, index }) => {
              // Inverted: the message shown above this one is the next in the array.
              const above = history.newestFirst[index + 1];
              const continues =
                above !== undefined &&
                above.author.id === item.author.id &&
                item.createdAt.getTime() - above.createdAt.getTime() < SAME_RUN;
              return (
                <MessageRow
                  message={item}
                  continues={continues}
                  mine={item.author.id === me}
                  onAct={() => act(item)}
                />
              );
            }}
          />
        )}

        <Text style={styles.typing} accessibilityLiveRegion="polite">
          {channel ? typing : ""}
        </Text>
        {error ? <Text style={styles.error}>{error}</Text> : null}
        {channel ? (
          <View style={{ paddingBottom: keyboardUp ? 8 : Math.max(insets.bottom, 12) }}>
            <Composer
              key={editing?.id ?? "new"}
              channel={channel}
              me={me}
              editing={editing}
              onCancelEdit={() => setEditing(null)}
              onSent={() => {
                setEditing(null);
                setError(null);
                history.reload();
              }}
              onJoined={page.reload}
              onError={setError}
            />
          </View>
        ) : null}
      </KeyboardAvoidingView>
    </Background>
  );
}

/** Whether the keyboard is showing: the composer then sits on it, without the room for the home bar. */
function useKeyboardUp() {
  const [up, setUp] = useState(false);
  useEffect(() => {
    const shown = Keyboard.addListener("keyboardDidShow", () => setUp(true));
    const hidden = Keyboard.addListener("keyboardDidHide", () => setUp(false));
    return () => {
      shown.remove();
      hidden.remove();
    };
  }, []);
  return up;
}

/** A channel's messages: the newest page, refetched on every realtime event, and older pages on demand. */
function useHistory(channelId: string) {
  const { api } = useSession();
  const { onChange } = useInbox();
  const [byId, setById] = useState<ReadonlyMap<string, Message>>(new Map());
  const [cursor, setCursor] = useState<string | null | undefined>(undefined);
  const [loaded, setLoaded] = useState(false);
  const [loadingOlder, setLoadingOlder] = useState(false);
  const latest = useRef(0);

  const merge = useCallback((messages: ReadonlyArray<Message>) => {
    setById((current) => {
      const next = new Map(current);
      for (const message of messages) {
        next.set(message.id, message);
      }
      return next;
    });
  }, []);

  const loadNewest = useCallback(async () => {
    if (!api) {
      return;
    }
    const call = ++latest.current;
    try {
      const page = await api.message.list({ channelId, limit: PAGE });
      if (call === latest.current) {
        merge(page.messages);
        // Only the first load sets where older pages start; later ones just refresh the newest.
        setCursor((current) => (current === undefined ? page.nextCursor : current));
      }
    } catch (error_) {
      if (call === latest.current && isAccessDenied(error_)) {
        setById(new Map());
        setCursor(null);
      }
    } finally {
      setLoaded(true);
    }
  }, [api, channelId, merge]);

  useEffect(() => {
    // The state changes only once the request answers, never synchronously.
    // oxlint-disable-next-line react/set-state-in-effect
    void loadNewest();
  }, [loadNewest]);
  useEffect(() => onChange(() => void loadNewest()), [onChange, loadNewest]);

  const loadOlder = useCallback(async () => {
    if (!api || !cursor || loadingOlder) {
      return;
    }
    setLoadingOlder(true);
    const pending = latest.current;
    try {
      const page = await api.message.list({ channelId, before: cursor, limit: PAGE });
      if (pending === latest.current) {
        merge(page.messages);
        setCursor(page.nextCursor);
      }
    } catch (error_) {
      if (pending === latest.current && isAccessDenied(error_)) {
        setById(new Map());
        setCursor(null);
      }
    } finally {
      setLoadingOlder(false);
    }
  }, [api, channelId, cursor, loadingOlder, merge]);

  const messages = useMemo(
    () =>
      [...byId.values()].sort(
        (a, b) => a.createdAt.getTime() - b.createdAt.getTime() || a.id.localeCompare(b.id),
      ),
    [byId],
  );
  const newestFirst = useMemo(() => [...messages].reverse(), [messages]);
  return {
    messages,
    newestFirst,
    loaded,
    loadingOlder,
    loadOlder,
    reload: () => void loadNewest(),
  };
}

/** "Sana is typing…" for about five seconds after each typing event from someone else. */
function useTyping(channelId: string, people: ReadonlyArray<{ id: string; name: string }>) {
  const [typists, setTypists] = useState<ReadonlyMap<string, number>>(new Map());
  useEffect(() => {
    const stop = onLiveEvent((event) => {
      if (event.channelId !== channelId) {
        return;
      }
      if (event.type === "typing" && event.membershipId) {
        const who = event.membershipId;
        setTypists((current) => new Map(current).set(who, Date.now() + 5000));
      } else if (event.type === "message.created") {
        setTypists(new Map());
      }
    });
    const timer = setInterval(() => {
      setTypists((current) => {
        const now = Date.now();
        const next = new Map([...current].filter(([, until]) => until > now));
        return next.size === current.size ? current : next;
      });
    }, 1000);
    return () => {
      stop();
      clearInterval(timer);
    };
  }, [channelId]);
  const names = [...typists.keys()].map(
    (id) => people.find((one) => one.id === id)?.name ?? "Someone",
  );
  if (names.length === 0) {
    return "";
  }
  return names.length === 1 ? `${names[0]} is typing…` : `${names.join(" and ")} are typing…`;
}

function MessageRow({
  message,
  continues,
  mine,
  onAct,
}: {
  message: Message;
  continues: boolean;
  mine: boolean;
  onAct: () => void;
}) {
  const styles = useStyles();
  const deleted = message.deletedAt !== null;
  return (
    <Pressable
      onLongPress={mine && !deleted ? onAct : undefined}
      accessibilityHint={mine && !deleted ? "Long press to edit or delete" : undefined}
      style={[styles.message, continues ? null : styles.messageStart]}
    >
      {continues ? (
        <View style={styles.avatarSpace} />
      ) : (
        <View style={styles.avatar}>
          <Text style={styles.avatarText}>{initials(message.author.name)}</Text>
        </View>
      )}
      <View style={styles.messageText}>
        {continues ? null : (
          <View style={styles.byline}>
            <Text style={styles.author}>{message.author.name}</Text>
            <Text style={styles.time}>{when(message.createdAt)}</Text>
          </View>
        )}
        {deleted ? (
          <Text style={styles.deleted}>This message was deleted.</Text>
        ) : (
          <Text style={styles.body}>
            <Body message={message} />
            {message.editedAt ? <Text style={styles.edited}> (edited)</Text> : null}
          </Text>
        )}
      </View>
    </Pressable>
  );
}

/** A message's text, with each mention in the accent. */
function Body({ message }: { message: Message }) {
  const styles = useStyles();
  const names = message.mentions.map((one) => one.name).sort((a, b) => b.length - a.length);
  if (names.length === 0) {
    return <>{message.body}</>;
  }
  const pattern = new RegExp(
    `(@(?:${names.map((name) => name.replaceAll(/[.*+?^${}()|[\]\\]/g, String.raw`\$&`)).join("|")}))`,
    "g",
  );
  return (
    <>
      {message.body.split(pattern).map((part, index) =>
        index % 2 === 1 ? (
          <Text key={index} style={styles.mention}>
            {part}
          </Text>
        ) : (
          <Fragment key={index}>{part}</Fragment>
        ),
      )}
    </>
  );
}

function Composer({
  channel,
  me,
  editing,
  onCancelEdit,
  onSent,
  onJoined,
  onError,
}: {
  channel: ChannelPage;
  me: string | null;
  editing: Message | null;
  onCancelEdit: () => void;
  onSent: () => void;
  onJoined: () => void;
  onError: (message: string | null) => void;
}) {
  const styles = useStyles();
  const colors = usePalette();
  const { api } = useSession();
  const { accent, accentShadow } = useBrand();
  const [text, setText] = useState(editing?.body ?? "");
  const [caret, setCaret] = useState(text.length);
  const [busy, setBusy] = useState(false);
  const lastTyping = useRef(0);
  const input = useRef<ComponentRef<typeof TextInput>>(null);
  const query = /(^|\s)@([^\s@]{0,30})$/.exec(text.slice(0, caret))?.[2];
  const matches =
    query === undefined
      ? []
      : channel.people.filter((one) => one.id !== me && startsAWord(one.name, query)).slice(0, 5);
  const trimmed = text.trim();

  if (!channel.canPost) {
    return (
      <Glass radius={26} style={styles.joinBar}>
        <Text style={styles.joinText}>You can read {channelTitle(channel)}. Join it to post.</Text>
        <Pressable
          accessibilityRole="button"
          onPress={() => {
            void api?.channel.join({ id: channel.id }).then(onJoined, (error_: unknown) => {
              onError(describeError(error_));
            });
          }}
          style={[styles.joinButton, { backgroundColor: accent }]}
        >
          <Text style={styles.joinButtonText}>Join</Text>
        </Pressable>
      </Glass>
    );
  }

  async function submit() {
    if (!api || !trimmed || busy) {
      return;
    }
    setBusy(true);
    onError(null);
    try {
      const mentionIds = mentionedIn(trimmed, channel.people, me);
      if (editing) {
        await api.message.edit({ id: editing.id, body: trimmed, mentionIds });
      } else {
        await api.message.send({ channelId: channel.id, body: trimmed, mentionIds });
      }
      setText("");
      setCaret(0);
      onSent();
    } catch (error_) {
      onError(describeError(error_));
    } finally {
      setBusy(false);
    }
  }

  function pick(person: { name: string }) {
    const before = text.slice(0, caret).replace(/@([^\s@]{0,30})$/, `@${person.name} `);
    setText(before + text.slice(caret));
    setCaret(before.length);
    input.current?.focus();
  }

  return (
    <View style={styles.composerWrap}>
      {matches.length > 0 ? (
        <Glass radius={22} style={styles.suggestions}>
          {matches.map((person, index) => (
            <Pressable
              key={person.id}
              accessibilityRole="button"
              accessibilityLabel={`Mention ${person.name}`}
              onPress={() => pick(person)}
              style={({ pressed }) => [
                styles.suggestion,
                index > 0 ? styles.rule : null,
                pressed ? styles.pressed : null,
              ]}
            >
              <View style={[styles.avatar, styles.avatarSmall]}>
                <Text style={styles.avatarSmallText}>{initials(person.name)}</Text>
              </View>
              <Text style={styles.suggestionName}>{person.name}</Text>
            </Pressable>
          ))}
        </Glass>
      ) : null}
      {editing ? (
        <View style={styles.editingBar}>
          <Text style={styles.editingText}>Editing your message</Text>
          <Pressable accessibilityRole="button" onPress={onCancelEdit} hitSlop={8}>
            <Text style={styles.editingCancel}>Cancel</Text>
          </Pressable>
        </View>
      ) : null}
      <Glass radius={26} style={styles.composer}>
        <TextInput
          ref={input}
          value={text}
          onChangeText={(next) => {
            setText(next);
            if (next !== "" && Date.now() - lastTyping.current > 2000) {
              lastTyping.current = Date.now();
              sendTyping(channel.id);
            }
          }}
          onSelectionChange={(event) => setCaret(event.nativeEvent.selection.start)}
          placeholder={`Message ${channelTitle(channel)}`}
          placeholderTextColor={colors.muted}
          accessibilityLabel={editing ? "Edit message" : `Message ${channelTitle(channel)}`}
          multiline
          maxLength={10_000}
          autoFocus={editing !== null}
          style={styles.input}
        />
        <Pressable
          accessibilityRole="button"
          accessibilityLabel={editing ? "Save" : "Send"}
          accessibilityState={{ disabled: !trimmed || busy }}
          disabled={!trimmed || busy}
          onPress={() => void submit()}
          style={[
            styles.send,
            { backgroundColor: accent, boxShadow: accentShadow },
            !trimmed || busy ? styles.sendDisabled : null,
          ]}
        >
          {busy ? (
            <ActivityIndicator color={colors.ink} />
          ) : (
            <Icon name={editing ? "check" : "send"} size={20} strokeWidth={2.2} />
          )}
        </Pressable>
      </Glass>
    </View>
  );
}

const useStyles = themed((colors) =>
  StyleSheet.create({
    flex: { flex: 1 },
    header: {
      flexDirection: "row",
      alignItems: "center",
      gap: 12,
      paddingHorizontal: 16,
      paddingBottom: 10,
    },
    round: { width: 44, height: 44, alignItems: "center", justifyContent: "center" },
    roundPress: { borderRadius: 22, overflow: "hidden" },
    headerText: { flex: 1, gap: 1 },
    title: { fontSize: 22, fontWeight: "700", color: colors.ink, letterSpacing: -0.2 },
    kind: { fontSize: 13, color: colors.muted },
    kindClient: { color: colors.wait, fontWeight: "600" },
    clientNote: {
      marginHorizontal: 16,
      marginBottom: 6,
      paddingHorizontal: 14,
      paddingVertical: 10,
      flexDirection: "row",
      alignItems: "center",
      gap: 10,
    },
    clientNoteText: { flex: 1, fontSize: 13, lineHeight: 18, color: colors.wait },
    messages: { paddingHorizontal: 12, paddingVertical: 8 },
    none: { paddingVertical: 40, alignItems: "center", gap: 6 },
    older: { paddingVertical: 12 },
    empty: { margin: 16, padding: 22, gap: 6 },
    emptyTitle: { fontSize: 18, fontWeight: "700", color: colors.ink },
    emptyText: { fontSize: 15, lineHeight: 22, color: colors.muted },
    message: { flexDirection: "row", gap: 10, paddingHorizontal: 4, paddingVertical: 2 },
    messageStart: { marginTop: 10 },
    avatar: {
      width: 36,
      height: 36,
      borderRadius: 18,
      backgroundColor: colors.ink,
      alignItems: "center",
      justifyContent: "center",
    },
    avatarSpace: { width: 36 },
    avatarText: { fontSize: 12, fontWeight: "600", color: colors.onInk },
    avatarSmall: { width: 28, height: 28, borderRadius: 14 },
    avatarSmallText: { fontSize: 11, fontWeight: "600", color: colors.onInk },
    messageText: { flex: 1, gap: 2 },
    byline: { flexDirection: "row", alignItems: "baseline", gap: 8 },
    author: { fontSize: 15, fontWeight: "600", color: colors.ink },
    time: { fontSize: 12, color: colors.muted },
    body: { fontSize: 16, lineHeight: 22, color: colors.ink },
    mention: { color: colors.ink, fontWeight: "600" },
    edited: { fontSize: 12, color: colors.muted },
    deleted: { fontSize: 15, fontStyle: "italic", color: colors.muted },
    typing: { minHeight: 18, paddingHorizontal: 20, fontSize: 13, color: colors.muted },
    error: { paddingHorizontal: 20, fontSize: 14, color: colors.bad },
    composerWrap: { paddingHorizontal: 12, gap: 8 },
    suggestions: { overflow: "hidden" },
    suggestion: {
      flexDirection: "row",
      alignItems: "center",
      gap: 10,
      minHeight: 48,
      paddingHorizontal: 14,
    },
    suggestionName: { fontSize: 16, fontWeight: "500", color: colors.ink },
    rule: { borderTopWidth: StyleSheet.hairlineWidth, borderTopColor: colors.hairline },
    pressed: { backgroundColor: colors.hi(0.5) },
    editingBar: {
      flexDirection: "row",
      justifyContent: "space-between",
      paddingHorizontal: 12,
    },
    editingText: { fontSize: 13, fontWeight: "600", color: colors.muted },
    editingCancel: { fontSize: 13, fontWeight: "600", color: colors.muted },
    composer: {
      flexDirection: "row",
      alignItems: "flex-end",
      gap: 8,
      paddingLeft: 18,
      paddingRight: 6,
      paddingVertical: 6,
    },
    input: {
      flex: 1,
      minHeight: 40,
      maxHeight: 140,
      paddingTop: 10,
      paddingBottom: 10,
      fontSize: 16,
      color: colors.ink,
    },
    send: {
      width: 40,
      height: 40,
      borderRadius: 20,
      alignItems: "center",
      justifyContent: "center",
    },
    sendDisabled: { opacity: 0.45, boxShadow: "none" },
    joinBar: {
      marginHorizontal: 12,
      flexDirection: "row",
      alignItems: "center",
      gap: 10,
      paddingLeft: 18,
      paddingRight: 6,
      paddingVertical: 6,
    },
    joinText: { flex: 1, fontSize: 14, color: colors.muted },
    joinButton: {
      height: 40,
      paddingHorizontal: 18,
      borderRadius: 20,
      justifyContent: "center",
    },
    joinButtonText: { fontSize: 15, fontWeight: "600", color: colors.ink },
  }),
);
