import { openBrowserAsync } from "expo-web-browser";
import { useState } from "react";
import { StyleSheet, Text } from "react-native";

import { describeError } from "@/lib/api";
import { useSession } from "@/lib/session";
import { themed } from "@/lib/theme";

import { Button } from "./button";
import { Icon } from "./icon";

/**
 * Opens the invoice's printable page in the system browser, where Print and Save as PDF live.
 * A short-lived print link serves the sheet. Restricted clients sign in to the portal in
 * the browser before printing (docs/api.md, Print links).
 */
export function PrintButton({
  ask,
  browserPath,
}: {
  ask: () => Promise<{ path: string; requiresSession?: boolean }>;
  browserPath?: string;
}) {
  const styles = useStyles();
  const { instance, workspace } = useSession();
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  if (!instance) {
    return null;
  }
  const open = async () => {
    setBusy(true);
    setError(null);
    try {
      const { path, requiresSession } = await ask();
      const destination =
        requiresSession && browserPath && workspace
          ? `${browserPath}?workspaceId=${workspace.id}`
          : path;
      await openBrowserAsync(`${instance}${destination}`);
    } catch (error_) {
      setError(describeError(error_));
    } finally {
      setBusy(false);
    }
  };
  return (
    <>
      <Button
        variant="glass"
        label="Print or save as PDF"
        icon={<Icon name="arrow" size={20} />}
        busy={busy}
        onPress={() => void open()}
      />
      {error ? <Text style={styles.error}>{error}</Text> : null}
    </>
  );
}

const useStyles = themed((colors) =>
  StyleSheet.create({
    error: { fontSize: 14, color: colors.bad, paddingHorizontal: 6 },
  }),
);
