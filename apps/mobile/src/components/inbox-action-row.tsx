import { router } from "expo-router";
import { useRef } from "react";
import { Pressable, StyleSheet, Text, View } from "react-native";
import Swipeable, { SwipeDirection } from "react-native-gesture-handler/ReanimatedSwipeable";
import type { SwipeableMethods } from "react-native-gesture-handler/ReanimatedSwipeable";

import { channelTitle } from "@/lib/chat";
import type { InboxAction, InboxActionItem } from "@/lib/inbox-actions";
import { themed } from "@/lib/theme";

import { Icon } from "./icon";

export function InboxActionRow({ entry, first }: { entry: InboxActionItem; first: boolean }) {
  const styles = useStyles();
  const swipe = useRef<SwipeableMethods>(null);
  const { title, context, preview } =
    entry.kind === "approval"
      ? {
          title: entry.item.title,
          context: [`Asked by ${entry.item.requestedBy.name}`, entry.item.project?.name]
            .filter(Boolean)
            .join(" · "),
          preview: entry.item.details,
        }
      : entry.kind === "signature"
        ? {
            title: entry.item.title,
            context: entry.item.company?.name ?? "Agency signature",
            preview: `${entry.item.signers.signed} of ${entry.item.signers.total} signed`,
          }
        : {
            title: entry.item.author.name,
            context: channelTitle(entry.item.channel),
            preview: entry.item.excerpt || "Client attachment",
          };

  function open(action: InboxAction) {
    if (action === "open" && entry.kind === "signature") {
      router.push({ pathname: "/documents/[id]", params: { id: entry.id } });
      return;
    }
    router.push({ pathname: "/inbox-action", params: { entryKey: entry.key, action } });
  }

  return (
    <Swipeable
      ref={swipe}
      leftThreshold={56}
      rightThreshold={56}
      overshootLeft={false}
      overshootRight={false}
      renderLeftActions={() => <SwipeHint label="Done" />}
      renderRightActions={() => <SwipeHint label="Snooze" />}
      onSwipeableOpen={(direction) => {
        swipe.current?.reset();
        open(direction === SwipeDirection.RIGHT ? "done" : "snooze");
      }}
    >
      <View style={[styles.row, first ? null : styles.rule]}>
        <Pressable
          accessibilityRole="button"
          accessibilityLabel={`Open ${title}, ${context}${preview ? `, ${preview}` : ""}`}
          onPress={() => open("open")}
          style={styles.content}
        >
          <View style={styles.text}>
            <Text style={styles.title}>{title}</Text>
            <Text style={styles.context}>{context}</Text>
            {preview ? (
              <Text style={styles.preview} numberOfLines={2}>
                {preview}
              </Text>
            ) : null}
          </View>
          <Icon name="chevron" size={17} color={styles.context.color} />
        </Pressable>
        <View style={styles.actions}>
          <RowAction
            label="Done"
            accessibilityLabel={`Done, ${title}`}
            onPress={() => open("done")}
          />
          <RowAction
            label="Snooze"
            accessibilityLabel={`Snooze, ${title}`}
            onPress={() => open("snooze")}
          />
        </View>
      </View>
    </Swipeable>
  );
}

function SwipeHint({ label }: { label: string }) {
  const styles = useStyles();
  return (
    <View
      accessibilityElementsHidden
      importantForAccessibility="no-hide-descendants"
      style={styles.swipe}
    >
      <Text style={styles.swipeText}>{label}</Text>
    </View>
  );
}

function RowAction({
  label,
  accessibilityLabel,
  onPress,
}: {
  label: string;
  accessibilityLabel: string;
  onPress: () => void;
}) {
  const styles = useStyles();
  return (
    <Pressable
      accessibilityRole="button"
      accessibilityLabel={accessibilityLabel}
      style={({ pressed }) => [styles.action, pressed ? styles.pressed : null]}
      onPress={onPress}
    >
      <Text style={styles.actionText}>{label}</Text>
    </Pressable>
  );
}

const useStyles = themed((colors) =>
  StyleSheet.create({
    row: { backgroundColor: colors.glassOpaque, paddingHorizontal: 14, paddingTop: 12 },
    rule: { borderTopWidth: StyleSheet.hairlineWidth, borderTopColor: colors.hairline },
    content: { minHeight: 48, flexDirection: "row", alignItems: "center", gap: 10 },
    text: { flex: 1, gap: 3 },
    title: { color: colors.ink, fontSize: 16, fontWeight: "700" },
    context: { color: colors.muted, fontSize: 13 },
    preview: { color: colors.ink, fontSize: 14 },
    actions: { flexDirection: "row", flexWrap: "wrap", gap: 8 },
    action: { minHeight: 44, paddingHorizontal: 10, justifyContent: "center", borderRadius: 16 },
    pressed: { backgroundColor: colors.hi(0.7) },
    actionText: { color: colors.ink, fontSize: 14, fontWeight: "600" },
    swipe: {
      minWidth: 112,
      justifyContent: "center",
      alignItems: "center",
      backgroundColor: colors.accent,
    },
    swipeText: { color: colors.onAccent, fontSize: 15, fontWeight: "700" },
  }),
);
