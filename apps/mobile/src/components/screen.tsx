import { router } from "expo-router";
import type { ReactNode } from "react";
import {
  Platform,
  Pressable,
  RefreshControl,
  ScrollView,
  StyleSheet,
  Text,
  View,
} from "react-native";
import { useSafeAreaInsets } from "react-native-safe-area-context";

import { useBrand } from "@/lib/brand";
import { useSession } from "@/lib/session";
import { themed } from "@/lib/theme";

import { Background } from "./background";
import { BrandMark } from "./brand-mark";
import { Glass } from "./glass";
import { Icon } from "./icon";
import { LogoSymbol } from "./logo";

/** Room under the content for the floating tab bar. */
const TAB_BAR_ROOM = Platform.OS === "android" ? 120 : 110;

interface ScreenProps {
  title: string;
  /** A small line above the title, such as a project's company. */
  overline?: string;
  /** A screen pushed over the tabs: a back button instead of the logo, and no tab bar below. */
  back?: boolean;
  children: ReactNode;
  refreshing?: boolean;
  onRefresh?: () => void;
}

/** A tab's page: the logo and actions on glass, a large title, and scrolling content. */
export function Screen({ title, overline, back, children, refreshing, onRefresh }: ScreenProps) {
  const styles = useStyles();
  const insets = useSafeAreaInsets();
  // Client members make no tasks.
  const { client } = useSession();
  // A client member's portal wears the workspace's mark and accent (CONTEXT.md, Branding).
  const { brand, accent } = useBrand();
  return (
    <Background>
      <ScrollView
        contentContainerStyle={[
          styles.content,
          { paddingTop: insets.top + 4, paddingBottom: insets.bottom + (back ? 32 : TAB_BAR_ROOM) },
        ]}
        keyboardShouldPersistTaps="handled"
        refreshControl={
          onRefresh ? (
            <RefreshControl
              refreshing={refreshing ?? false}
              onRefresh={onRefresh}
              tintColor={accent}
              colors={[accent]}
              progressViewOffset={insets.top}
            />
          ) : undefined
        }
      >
        <View style={styles.header}>
          {back ? (
            <Pressable
              accessibilityRole="button"
              accessibilityLabel="Back"
              onPress={() => router.back()}
              hitSlop={4}
              // Android draws its focus highlight in the view's shape: keep it round.
              style={styles.roundPress}
            >
              <Glass radius={22} interactive style={styles.round}>
                <Icon name="back" size={22} strokeWidth={2} />
              </Glass>
            </Pressable>
          ) : (
            <Glass radius={22} style={styles.round}>
              {brand ? <BrandMark brand={brand} size={32} /> : <LogoSymbol size={20} />}
            </Glass>
          )}
          <Glass radius={22} style={styles.actions}>
            {Platform.OS === "ios" && !client ? (
              <Pressable
                accessibilityRole="button"
                accessibilityLabel="New task"
                onPress={() => router.push("/new-task")}
                style={styles.action}
              >
                <Icon name="plus" size={22} strokeWidth={2} />
              </Pressable>
            ) : null}
            <Pressable
              accessibilityRole="button"
              accessibilityLabel="You and your workspace"
              onPress={() => router.push("/profile")}
              style={styles.action}
            >
              <Icon name="more" size={22} strokeWidth={2.4} />
            </Pressable>
          </Glass>
        </View>
        <View>
          {overline ? <Text style={styles.overline}>{overline}</Text> : null}
          <Text style={styles.title} accessibilityRole="header">
            {title}
          </Text>
        </View>
        {children}
      </ScrollView>
    </Background>
  );
}

const useStyles = themed((colors) =>
  StyleSheet.create({
    content: { paddingHorizontal: 16, gap: 14 },
    header: { flexDirection: "row", justifyContent: "space-between", alignItems: "center" },
    round: { width: 44, height: 44, alignItems: "center", justifyContent: "center" },
    roundPress: { borderRadius: 22, overflow: "hidden" },
    actions: { flexDirection: "row" },
    action: { width: 44, height: 44, alignItems: "center", justifyContent: "center" },
    overline: { marginTop: 6, fontSize: 14, fontWeight: "600", color: colors.muted },
    title: {
      marginTop: 6,
      fontSize: 34,
      fontWeight: "700",
      letterSpacing: Platform.OS === "ios" ? 0.3 : -0.3,
      color: colors.ink,
    },
  }),
);
