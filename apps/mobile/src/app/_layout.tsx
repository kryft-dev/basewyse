import { Stack } from "expo-router";
import { hideAsync, preventAutoHideAsync } from "expo-splash-screen";
import { StatusBar } from "expo-status-bar";
import { useEffect } from "react";
import { GestureHandlerRootView } from "react-native-gesture-handler";

import { BrandProvider } from "@/lib/brand";
import { InboxProvider } from "@/lib/inbox";
import { SessionProvider, useSession } from "@/lib/session";
import { usePalette } from "@/lib/theme";

void preventAutoHideAsync();

export default function RootLayout() {
  return (
    <GestureHandlerRootView style={{ flex: 1 }}>
      <SessionProvider>
        <StatusBar style="auto" />
        <RootStack />
      </SessionProvider>
    </GestureHandlerRootView>
  );
}

const overlay = {
  presentation: "transparentModal",
  animation: "fade",
  contentStyle: { backgroundColor: "transparent" },
} as const;

function RootStack() {
  const colors = usePalette();
  const { status, workspace, client, me, instance } = useSession();

  useEffect(() => {
    if (status !== "loading") {
      void hideAsync();
    }
  }, [status]);

  if (status === "loading") {
    return null;
  }

  return (
    <InboxProvider key={JSON.stringify([instance, workspace?.id, me?.membership?.id, me?.user.id])}>
      <BrandProvider>
        <Stack
          screenOptions={{ headerShown: false, contentStyle: { backgroundColor: colors.ground } }}
        >
          <Stack.Protected guard={status === "signed-out"}>
            <Stack.Screen name="sign-in" />
          </Stack.Protected>
          <Stack.Protected guard={status === "unreachable"}>
            <Stack.Screen name="unreachable" />
          </Stack.Protected>
          <Stack.Protected guard={status === "invitations"}>
            <Stack.Screen name="invitations" />
          </Stack.Protected>
          <Stack.Protected guard={status === "no-workspace"}>
            <Stack.Screen name="workspace" />
          </Stack.Protected>
          {/* A client member gets the portal: their company's projects, invoices and client channels. */}
          <Stack.Protected guard={status === "ready" && client}>
            <Stack.Screen name="portal" />
            <Stack.Screen name="portal-project/[id]" />
            <Stack.Screen name="invoices/[id]" />
            <Stack.Screen name="sign/[id]" />
          </Stack.Protected>
          <Stack.Protected guard={status === "ready" && !client}>
            <Stack.Screen name="(tabs)" />
            <Stack.Screen name="new-task" options={overlay} />
            <Stack.Screen name="tasks/[id]" />
            <Stack.Screen name="task-edit" options={overlay} />
            <Stack.Screen name="inbox-action" options={overlay} />
            <Stack.Screen name="projects/index" />
            <Stack.Screen name="projects/[id]" />
            <Stack.Screen name="documents/index" />
            <Stack.Screen name="documents/[id]" />
            <Stack.Screen name="pipeline/index" />
            <Stack.Screen name="sales/index" />
            <Stack.Screen name="sales/leads/[id]" options={overlay} />
            <Stack.Screen name="pipeline/[id]" options={overlay} />
            <Stack.Screen name="money/new" />
            <Stack.Screen name="money/[id]" />
            <Stack.Screen name="money/pay" options={overlay} />
          </Stack.Protected>
          <Stack.Protected guard={status === "ready"}>
            <Stack.Screen name="profile" options={overlay} />
            <Stack.Screen name="channels/[id]" />
          </Stack.Protected>
        </Stack>
      </BrandProvider>
    </InboxProvider>
  );
}
