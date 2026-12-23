import { router, useFocusEffect, useLocalSearchParams } from "expo-router";
import { Fragment, useCallback, useEffect, useMemo, useRef, useState } from "react";
import type { ComponentRef } from "react";
import {
  ActivityIndicator,
  Alert,
  AppState,
  FlatList,
  Keyboard,
  KeyboardAvoidingView,
  Pressable,
  ScrollView,
  StyleSheet,
  Text,
  TextInput,
  View,
} from "react-native";
import { useSafeAreaInsets } from "react-native-safe-area-context";

import { Background } from "@/components/background";
import { ChatPeople } from "@/components/chat-people";
import { Glass } from "@/components/glass";
import { Icon } from "@/components/icon";
import { when } from "@/components/task-row";
import { describeError, isAccessDenied } from "@/lib/api";
import type { ApiClient, ChannelPage, Message } from "@/lib/api";
import { channelTitle, initials, kindWords, mentionedIn, startsAWord } from "@/lib/chat";
import { openChatFile, pickAndSendChatFile } from "@/lib/chat-files";
import { useInbox } from "@/lib/inbox";
import { useLiveQuery } from "@/lib/live-query";
import { onLiveEvent, sendTyping } from "@/lib/realtime";
import { useBrand } from "@/lib/brand";
import { useSession } from "@/lib/session";
import { themed, usePalette } from "@/lib/theme";

const PAGE = 40;
/** Messages from the same person within five minutes sit under one name. */
const SAME_RUN = 5 * 60_000;

function openThread(threadId: string) {
  router.setParams({ threadId, messageId: "" });
}

/** One channel: its messages, newest at the bottom, live over the socket, and a composer. */
export default function ChannelScreen() {
  const { id, threadId, messageId } = useLocalSearchParams<{
    id: string;
    threadId?: string;
    messageId?: string;
  }>();
  const linked = useLiveQuery(
    useCallback(
      (api: ApiClient) =>
        messageId ? api.message.get({ channelId: id, id: messageId }) : Promise.resolve(null),
      [id, messageId],
    ),
  );
  const parentId =
    threadId || (linked.data?.id === messageId ? (linked.data?.parentId ?? undefined) : undefined);
  const waitingForLink = Boolean(
    messageId && !threadId && linked.data?.id !== messageId && !linked.error,
  );
  return (
    <Conversation
      key={`${id}:${waitingForLink ? "loading" : (parentId ?? "timeline")}`}
      id={id}
      parentId={parentId}
      messageId={messageId}
      linkedMessage={linked.data?.id === messageId ? linked.data : null}
      linkedError={linked.error}
      waitingForLink={waitingForLink}
    />
  );
}

function Conversation({
  id,
  parentId,
  messageId,
  linkedMessage,
  linkedError,
  waitingForLink,
}: {
  id: string;
  parentId?: string;
  messageId?: string;
  linkedMessage: Message | null;
  linkedError: string | null;
  waitingForLink: boolean;
}) {
  const styles = useStyles();
  const colors = usePalette();
  const { api, client, me: profile, instance, getCookie } = useSession();
  const insets = useSafeAreaInsets();
  const me = profile?.membership?.id ?? null;
  const page = useLiveQuery(useCallback((client: ApiClient) => client.channel.get({ id }), [id]));
  const channel = page.data?.id === id ? page.data : null;
  const history = useHistory(id, parentId, Boolean(channel) && !waitingForLink);
  const typing = useTyping(id, channel?.people ?? []);
  const [editing, setEditing] = useState<Message | null>(null);
  const [adding, setAdding] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const newest = history.messages.at(-1)?.id;
  const keyboardUp = useKeyboardUp();

  // Mark only the visible conversation as read, including when the app returns to the foreground.
  const marked = useRef<string | null>(null);
  const loaded = Boolean(channel && history.loaded && !history.error);
  useFocusEffect(
    useCallback(() => {
      function read() {
        if (
          !api ||
          !loaded ||
          !newest ||
          marked.current === newest ||
          AppState.currentState !== "active"
        ) {
          return;
        }
        marked.current = newest;
        void api.channel.markRead({ id, parentId, messageId: newest }).catch(() => {
          if (marked.current === newest) {
            marked.current = null;
          }
        });
      }
      read();
      const listener = AppState.addEventListener("change", read);
      return () => listener.remove();
    }, [api, loaded, id, parentId, newest]),
  );

  function closeThread() {
    router.replace({ pathname: "/channels/[id]", params: { id } });
  }

  function act(message: Message) {
    if (!api) {
      return;
    }
    const mine = message.author.id === me;
    const canFlag = channel?.kind === "client" && !client && !message.clientAsk;
    const options = [
      ...(mine
        ? [
            { text: "Edit", onPress: () => setEditing(message) },
            {
              text: "Delete",
              style: "destructive" as const,
              onPress: () => {
                void api.message.delete({ id: message.id }).then(
                  () => history.reload(),
                  (error_: unknown) => {
                    setError(describeError(error_));
                  },
                );
              },
            },
          ]
        : []),
      ...(canFlag
        ? [
            {
              text: "Flag as client ask",
              onPress: () => {
                void api.message
                  .flagAsk({ id: message.id })
                  .then(history.reload, (error_: unknown) => {
                    setError(describeError(error_));
                  });
              },
            },
          ]
        : []),
    ];
    const cancel = { text: "Cancel", style: "cancel" as const };
    Alert.alert("Message actions", undefined, options.length < 3 ? [cancel, ...options] : options, {
      cancelable: true,
    });
  }

  function manageChannel() {
    if (!api || !channel) {
      return;
    }
    const direct = channel.kind === "direct";
    const leave = direct ? "Leave Direct" : "Leave channel";
    Alert.alert("Channel actions", undefined, [
      { text: "Cancel", style: "cancel" },
      ...(channel.canManageMembers
        ? [{ text: "Add a member", onPress: () => setAdding(true) }]
        : []),
      ...(channel.canLeave
        ? [
            {
              text: leave,
              style: "destructive" as const,
              onPress: () =>
                Alert.alert(
                  `${leave}?`,
                  channel.isPrivate
                    ? "You will lose access to this conversation and its threads."
                    : undefined,
                  [
                    { text: "Cancel", style: "cancel" },
                    {
                      text: "Leave",
                      style: "destructive",
                      onPress: () => {
                        void api.channel.leave({ id }).then(
                          () => router.back(),
                          (error_: unknown) => {
                            setError(describeError(error_));
                          },
                        );
                      },
                    },
                  ],
                ),
            },
          ]
        : []),
    ]);
  }

  function showAttachment(attachment: Message["attachments"][number]) {
    if (instance) {
      setError(null);
      void openChatFile({ instance, getCookie }, attachment).catch((error_: unknown) => {
        setError(error_ instanceof Error ? error_.message : "Could not open the attachment.");
      });
    }
  }

  function row(message: Message, continues = false, canOpenThread = false) {
    const canFlag = channel?.kind === "client" && !client;
    return (
      <MessageRow
        message={message}
        continues={continues && message.id !== messageId}
        highlight={message.id === messageId}
        canAct={message.author.id === me || (canFlag && !message.clientAsk)}
        canFlag={canFlag}
        onAct={() => act(message)}
        onAttachment={showAttachment}
        onThread={canOpenThread ? () => openThread(message.id) : undefined}
      />
    );
  }

  return (
    <Background>
      {/* The composer rides up with the keyboard, on Android's edge-to-edge screens too. */}
      <KeyboardAvoidingView style={styles.flex} behavior="padding">
        <View style={[styles.header, { paddingTop: insets.top + 4 }]}>
          <Pressable
            accessibilityRole="button"
            accessibilityLabel={parentId ? "Back to channel" : "Back"}
            onPress={parentId ? closeThread : () => router.back()}
            hitSlop={4}
            style={styles.roundPress}
          >
            <Glass radius={22} interactive style={styles.round}>
              <Icon name="back" size={22} strokeWidth={2} />
            </Glass>
          </Pressable>
          <View style={styles.headerText}>
            <Text style={styles.title} numberOfLines={1} accessibilityRole="header">
              {parentId ? "Thread" : channel ? channelTitle(channel) : "Channel"}
            </Text>
            {channel ? (
              <Text
                style={[styles.kind, channel.kind === "client" ? styles.kindClient : null]}
                numberOfLines={1}
              >
                {parentId ? channelTitle(channel) : kindWords(channel)}
              </Text>
            ) : null}
          </View>
          {channel && !client && (channel.canManageMembers || channel.canLeave) ? (
            <Pressable
              accessibilityRole="button"
              accessibilityLabel="Channel actions"
              onPress={manageChannel}
              style={styles.roundPress}
            >
              <Glass radius={22} interactive style={styles.round}>
                <Icon name="more" size={20} />
              </Glass>
            </Pressable>
          ) : null}
        </View>

        {adding && api && channel?.canManageMembers ? (
          <ChatPeople
            title="Add a member"
            submit="Add member"
            excluded={channel.isPrivate ? channel.people.map((person) => person.id) : undefined}
            onClose={() => setAdding(false)}
            onSubmit={async ([membershipId]) => {
              await api.channel.addMember({ id, membershipId });
              page.reload();
            }}
          />
        ) : null}
        {channel?.kind === "client" && !client ? (
          <Glass radius={18} style={styles.clientNote}>
            <Icon name="person" size={16} color={colors.wait} />
            <Text style={styles.clientNoteText}>
              {channel.company?.name ?? "The client"}’s people read this channel in their portal.
            </Text>
          </Glass>
        ) : null}

        {channel && (history.parent || (messageId && (linkedMessage || linkedError))) ? (
          <Glass radius={18} style={styles.threadCard}>
            <ScrollView keyboardShouldPersistTaps="handled">
              {history.parent ? row(history.parent) : null}
              {linkedMessage && linkedMessage.id !== history.parent?.id ? (
                <>
                  <Text style={styles.linkedTitle}>Linked message</Text>
                  {row(linkedMessage, false, !parentId)}
                </>
              ) : null}
              {messageId && linkedError ? (
                <Text style={styles.linkedTitle}>This message is unavailable.</Text>
              ) : null}
            </ScrollView>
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
              history.error ? (
                <View style={styles.none}>
                  <Text style={styles.emptyText}>{history.error}</Text>
                </View>
              ) : history.loaded ? (
                <View style={styles.none}>
                  <Text style={styles.emptyTitle}>
                    {parentId ? "No replies yet" : "No messages yet"}
                  </Text>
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
              return row(item, continues, !parentId);
            }}
          />
        )}

        <Text style={styles.typing} accessibilityLiveRegion="polite">
          {channel ? typing : ""}
        </Text>
        {error ? <Text style={styles.error}>{error}</Text> : null}
        {channel && !waitingForLink && (!parentId || history.parent) ? (
          <View style={{ paddingBottom: keyboardUp ? 8 : Math.max(insets.bottom, 12) }}>
            {history.parent?.deletedAt && !editing ? (
              <Text style={styles.closed}>
                Replies are closed because the original message was deleted.
              </Text>
            ) : (
              <Composer
                key={editing?.id ?? "new"}
                channel={channel}
                parentId={parentId}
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
            )}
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
function useHistory(channelId: string, parentId: string | undefined, enabled: boolean) {
  const { api } = useSession();
  const { onChange } = useInbox();
  const [byId, setById] = useState<ReadonlyMap<string, Message>>(new Map());
  const [cursor, setCursor] = useState<string | null | undefined>(undefined);
  const [parent, setParent] = useState<Message | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [loaded, setLoaded] = useState(false);
  const [loadingOlder, setLoadingOlder] = useState(false);
  const latest = useRef(0);
  const olderStarts = useRef<Array<string>>([]);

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
    if (!api || !enabled) {
      return;
    }
    const call = ++latest.current;
    try {
      const [page, ...older] = await Promise.all([
        api.message.list({ channelId, parentId, limit: PAGE }),
        ...olderStarts.current.map((before) =>
          api.message.list({ channelId, parentId, limit: PAGE, before }),
        ),
      ]);
      if (call === latest.current) {
        for (const block of older) {
          merge(block.messages);
        }
        merge(page.messages);
        setParent(page.parent);
        setError(null);
        // Only the first load sets where older pages start; later ones just refresh the newest.
        setCursor((current) => (current === undefined ? page.nextCursor : current));
      }
    } catch (error_) {
      if (call === latest.current) {
        setError(describeError(error_));
        if (isAccessDenied(error_)) {
          setById(new Map());
          setParent(null);
          setCursor(null);
        }
      }
    } finally {
      if (call === latest.current) {
        setLoaded(true);
      }
    }
  }, [api, channelId, parentId, merge, enabled]);

  useEffect(() => {
    // The state changes only once the request answers, never synchronously.
    void loadNewest();
  }, [loadNewest]);
  useEffect(() => onChange(() => void loadNewest()), [onChange, loadNewest]);

  const loadOlder = useCallback(async () => {
    if (!api || !enabled || !cursor || loadingOlder) {
      return;
    }
    setLoadingOlder(true);
    const pending = latest.current;
    try {
      const page = await api.message.list({ channelId, parentId, before: cursor, limit: PAGE });
      if (pending === latest.current) {
        if (!olderStarts.current.includes(cursor)) {
          olderStarts.current.push(cursor);
        }
        merge(page.messages);
        setCursor(page.nextCursor);
      }
    } catch (error_) {
      if (pending === latest.current) {
        setError(describeError(error_));
        if (isAccessDenied(error_)) {
          setById(new Map());
          setParent(null);
          setCursor(null);
        }
      }
    } finally {
      setLoadingOlder(false);
    }
  }, [api, channelId, parentId, cursor, enabled, loadingOlder, merge]);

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
    parent,
    error,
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
  highlight,
  canAct,
  canFlag,
  onAct,
  onAttachment,
  onThread,
}: {
  message: Message;
  continues: boolean;
  highlight: boolean;
  canAct: boolean;
  canFlag: boolean;
  onAct: () => void;
  onAttachment: (attachment: Message["attachments"][number]) => void;
  onThread?: () => void;
}) {
  const styles = useStyles();
  const deleted = message.deletedAt !== null;
  return (
    <View
      style={[
        styles.message,
        continues ? null : styles.messageStart,
        highlight ? styles.highlight : null,
      ]}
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
        {!deleted &&
          message.attachments.map((attachment) => (
            <Pressable
              key={attachment.id}
              accessibilityRole="button"
              accessibilityLabel={`Open ${attachment.name}`}
              onPress={() => onAttachment(attachment)}
              style={styles.messageButton}
            >
              <Icon name="document" size={16} />
              <Text style={styles.actionLabel} numberOfLines={1}>
                {attachment.name}
              </Text>
            </Pressable>
          ))}
        {!deleted && canFlag && message.clientAsk ? (
          <Text style={styles.linkedTitle}>
            {message.clientAsk === "open"
              ? "Client ask"
              : message.clientAsk === "converted"
                ? "Converted to task"
                : "Ask dismissed"}
          </Text>
        ) : null}
        {onThread && (!deleted || message.replyCount > 0) ? (
          <Pressable accessibilityRole="button" onPress={onThread} style={styles.messageButton}>
            <Icon name="chat" size={16} />
            <Text style={styles.actionLabel}>
              {message.replyCount > 0
                ? `${message.replyCount} ${message.replyCount === 1 ? "reply" : "replies"}`
                : "Reply in thread"}
            </Text>
            {message.unreadReplyCount > 0 ? (
              <Text style={styles.threadUnread}>{message.unreadReplyCount} unread</Text>
            ) : null}
          </Pressable>
        ) : null}
      </View>
      {canAct && !deleted ? (
        <Pressable
          accessibilityRole="button"
          accessibilityLabel="Message actions"
          onPress={onAct}
          hitSlop={6}
          style={styles.messageActions}
        >
          <Icon name="more" size={18} />
        </Pressable>
      ) : null}
    </View>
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
  parentId,
  me,
  editing,
  onCancelEdit,
  onSent,
  onJoined,
  onError,
}: {
  channel: ChannelPage;
  parentId?: string;
  me: string | null;
  editing: Message | null;
  onCancelEdit: () => void;
  onSent: () => void;
  onJoined: () => void;
  onError: (message: string | null) => void;
}) {
  const styles = useStyles();
  const colors = usePalette();
  const { api, instance, getCookie } = useSession();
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
  const label = parentId ? "Reply in thread" : `Message ${channelTitle(channel)}`;

  if (!channel.canPost && !editing) {
    if (!channel.canJoin) {
      return null;
    }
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
        await api.message.send({ channelId: channel.id, parentId, body: trimmed, mentionIds });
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

  async function attach() {
    if (!instance || busy) {
      return;
    }
    setBusy(true);
    onError(null);
    try {
      const sent = await pickAndSendChatFile(
        { instance, getCookie },
        {
          channelId: channel.id,
          parentId,
          body: trimmed,
          mentionIds: mentionedIn(trimmed, channel.people, me),
        },
      );
      if (sent) {
        setText("");
        setCaret(0);
        onSent();
      }
    } catch (error_) {
      onError(error_ instanceof Error ? error_.message : "Could not send the file.");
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
        {!editing && channel.canAttach ? (
          <Pressable
            accessibilityRole="button"
            accessibilityLabel="Attach a file"
            disabled={busy}
            onPress={() => void attach()}
            style={styles.attach}
          >
            <Icon name="plus" size={20} />
          </Pressable>
        ) : null}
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
          placeholder={label}
          placeholderTextColor={colors.muted}
          accessibilityLabel={editing ? "Edit message" : label}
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
    threadCard: { marginHorizontal: 12, marginVertical: 4, maxHeight: "35%", padding: 8 },
    linkedTitle: { fontSize: 13, fontWeight: "600", color: colors.muted },
    highlight: { borderRadius: 16, backgroundColor: colors.selected },
    messageButton: {
      alignSelf: "flex-start",
      maxWidth: "100%",
      flexDirection: "row",
      alignItems: "center",
      gap: 6,
      minHeight: 38,
      marginVertical: 2,
      borderRadius: 19,
      paddingHorizontal: 10,
      backgroundColor: colors.hi(0.6),
    },
    actionLabel: { fontSize: 14, fontWeight: "600", color: colors.ink, flexShrink: 1 },
    threadUnread: { fontSize: 12, fontWeight: "700", color: colors.ink },
    messageActions: {
      width: 34,
      height: 34,
      borderRadius: 17,
      alignItems: "center",
      justifyContent: "center",
    },
    closed: { paddingHorizontal: 20, fontSize: 14, color: colors.muted },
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
    attach: {
      width: 36,
      height: 40,
      alignItems: "center",
      justifyContent: "center",
      borderRadius: 20,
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
