import { NativeTabs } from "expo-router/native-tabs";
import { Platform } from "react-native";

import { GlassTabs } from "@/components/glass-tabs";
import { useBrand } from "@/lib/brand";

const tabs = [
  { name: "index", href: "/portal", label: "Projects", icon: "projects" },
  { name: "invoices", href: "/portal/invoices", label: "Invoices", icon: "money" },
  { name: "documents", href: "/portal/documents", label: "Documents", icon: "document" },
  { name: "chat", href: "/portal/chat", label: "Chat", icon: "chat" },
] as const;

/**
 * The portal (CONTEXT.md, Portal) for a client member: their company's projects, its invoices,
 * and the client channels where they talk with the team. The same tab bars as the agency's tabs.
 */
export default function PortalLayout() {
  const { accent } = useBrand();
  if (Platform.OS !== "ios") {
    return <GlassTabs tabs={tabs} newTask={false} />;
  }
  return (
    <NativeTabs tintColor={accent}>
      <NativeTabs.Trigger name="index">
        <NativeTabs.Trigger.Label>Projects</NativeTabs.Trigger.Label>
        <NativeTabs.Trigger.Icon sf={{ default: "folder", selected: "folder.fill" }} />
      </NativeTabs.Trigger>
      <NativeTabs.Trigger name="invoices">
        <NativeTabs.Trigger.Label>Invoices</NativeTabs.Trigger.Label>
        <NativeTabs.Trigger.Icon sf={{ default: "doc.text", selected: "doc.text.fill" }} />
      </NativeTabs.Trigger>
      <NativeTabs.Trigger name="documents">
        <NativeTabs.Trigger.Label>Documents</NativeTabs.Trigger.Label>
        <NativeTabs.Trigger.Icon sf={{ default: "signature", selected: "signature" }} />
      </NativeTabs.Trigger>
      <NativeTabs.Trigger name="chat">
        <NativeTabs.Trigger.Label>Chat</NativeTabs.Trigger.Label>
        <NativeTabs.Trigger.Icon sf={{ default: "bubble.left", selected: "bubble.left.fill" }} />
      </NativeTabs.Trigger>
    </NativeTabs>
  );
}
