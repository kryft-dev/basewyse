import { BlurTargetView } from "expo-blur";
import { router } from "expo-router";
import type { Href } from "expo-router";
import { TabList, TabSlot, TabTrigger, Tabs } from "expo-router/ui";
import type { TabTriggerSlotProps } from "expo-router/ui";
import { useRef } from "react";
import type { ComponentRef } from "react";
import { Pressable, StyleSheet, Text, View } from "react-native";
import { useSafeAreaInsets } from "react-native-safe-area-context";

import { useBrand } from "@/lib/brand";
import { shadow, themed, usePalette } from "@/lib/theme";

import { Glass } from "./glass";
import { Icon } from "./icon";
import type { IconName } from "./icon";

export interface GlassTab {
  name: string;
  href: Href;
  label: string;
  icon: IconName;
}

/** The team's tabs. Finance shows only to members whose roles reach money, reports or expenses. */
export const staffTabs = [
  { name: "index", href: "/", label: "Inbox", icon: "inbox" },
  { name: "my-work", href: "/my-work", label: "My work", icon: "check" },
  { name: "chat", href: "/chat", label: "Chat", icon: "chat" },
  { name: "money", href: "/money", label: "Finance", icon: "money" },
] as const satisfies ReadonlyArray<GlassTab>;

/**
 * Android's tab bar: a floating glass pill with the round New button beside it, drawn by us
 * over the screens (ADR 0013). The screens are the blur target, so on Android 12 and later the
 * bar frosts what scrolls under it.
 */
export function GlassTabs({
  tabs = staffTabs,
  newTask = true,
}: {
  tabs?: ReadonlyArray<GlassTab>;
  /** The round New button beside the bar. The portal has none. */
  newTask?: boolean;
}) {
  const styles = useStyles();
  const colors = usePalette();
  const insets = useSafeAreaInsets();
  const target = useRef<ComponentRef<typeof View>>(null);

  return (
    <Tabs style={styles.flex}>
      <BlurTargetView ref={target} style={styles.flex}>
        <TabSlot />
      </BlurTargetView>
      {/* The routes. The visible bar below renders its own triggers. */}
      <TabList style={styles.hidden}>
        {tabs.map((tab) => (
          <TabTrigger key={tab.name} name={tab.name} href={tab.href} />
        ))}
      </TabList>
      <View style={[styles.dock, { bottom: insets.bottom + 16 }]} pointerEvents="box-none">
        <Glass radius={32} blurTarget={target} style={styles.bar}>
          {tabs.map((tab) => (
            <TabTrigger key={tab.name} name={tab.name} asChild>
              <TabButton label={tab.label} icon={tab.icon} />
            </TabTrigger>
          ))}
        </Glass>
        {newTask ? (
          <Pressable
            accessibilityRole="button"
            accessibilityLabel="New task"
            onPress={() => router.push("/new-task")}
            style={({ pressed }) => [styles.fab, pressed ? styles.fabPressed : null]}
          >
            <Icon name="plus" size={26} strokeWidth={2.2} color={colors.onAccent} />
          </Pressable>
        ) : null}
      </View>
    </Tabs>
  );
}

function TabButton({
  label,
  icon,
  isFocused,
  ref: _ref,
  ...props
}: TabTriggerSlotProps & { label: string; icon: IconName }) {
  const styles = useStyles();
  const colors = usePalette();
  const { accent, accentText } = useBrand();
  const color = isFocused ? accentText : colors.ink;
  return (
    <Pressable
      {...props}
      accessibilityRole="tab"
      accessibilityState={{ selected: isFocused }}
      accessibilityLabel={label}
      style={[styles.tab, isFocused ? styles.tabSelected : null]}
    >
      <Icon name={icon} size={24} color={isFocused ? accent : colors.ink} />
      <Text style={[styles.tabLabel, { color }]}>{label}</Text>
    </Pressable>
  );
}

const useStyles = themed((colors) =>
  StyleSheet.create({
    flex: { flex: 1 },
    hidden: { display: "none" },
    dock: { position: "absolute", left: 16, right: 16, flexDirection: "row", gap: 10 },
    bar: { flex: 1, flexDirection: "row", padding: 4, alignItems: "center" },
    tab: {
      flex: 1,
      alignItems: "center",
      gap: 2,
      paddingVertical: 7,
      borderRadius: 28,
      borderCurve: "continuous",
    },
    tabSelected: { backgroundColor: colors.selected, boxShadow: shadow.chip },
    tabLabel: { fontSize: 12, fontWeight: "600" },
    fab: {
      width: 62,
      height: 62,
      alignSelf: "center",
      borderRadius: 31,
      alignItems: "center",
      justifyContent: "center",
      backgroundColor: colors.accent,
      boxShadow: shadow.accent,
    },
    fabPressed: { transform: [{ scale: 0.96 }] },
  }),
);
