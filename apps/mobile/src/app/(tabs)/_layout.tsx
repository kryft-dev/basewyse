import { NativeTabs } from "expo-router/native-tabs";
import { Platform } from "react-native";

import { GlassTabs, staffTabs } from "@/components/glass-tabs";
import { useSession } from "@/lib/session";
import { usePalette } from "@/lib/theme";

/**
 * iOS: the system's native tabs, which float as Liquid Glass on iOS 26 (ADR 0013).
 * Android: our own floating glass bar with the round New button,
 * because Android's native tabs are Material and ADR 0013 rejects Material.
 */
export default function TabsLayout() {
  const colors = usePalette();
  // Tabs follow the member's permissions: Finance for those who see every invoice, read the
  // reports, or claim expenses.
  const { can } = useSession();
  const money =
    can("invoice.view.all") || can("reports.financial.view") || can("expense.submit.own");
  if (Platform.OS !== "ios") {
    return <GlassTabs tabs={staffTabs.filter((tab) => tab.name !== "money" || money)} />;
  }
  return (
    <NativeTabs tintColor={colors.accent}>
      <NativeTabs.Trigger name="index">
        <NativeTabs.Trigger.Label>Inbox</NativeTabs.Trigger.Label>
        <NativeTabs.Trigger.Icon sf={{ default: "tray", selected: "tray.fill" }} />
      </NativeTabs.Trigger>
      <NativeTabs.Trigger name="my-work">
        <NativeTabs.Trigger.Label>My work</NativeTabs.Trigger.Label>
        <NativeTabs.Trigger.Icon
          sf={{ default: "checkmark.circle", selected: "checkmark.circle.fill" }}
        />
      </NativeTabs.Trigger>
      <NativeTabs.Trigger name="chat">
        <NativeTabs.Trigger.Label>Chat</NativeTabs.Trigger.Label>
        <NativeTabs.Trigger.Icon sf={{ default: "bubble.left", selected: "bubble.left.fill" }} />
      </NativeTabs.Trigger>
      <NativeTabs.Trigger name="money" hidden={!money}>
        <NativeTabs.Trigger.Label>Finance</NativeTabs.Trigger.Label>
        <NativeTabs.Trigger.Icon sf={{ default: "banknote", selected: "banknote.fill" }} />
      </NativeTabs.Trigger>
    </NativeTabs>
  );
}
