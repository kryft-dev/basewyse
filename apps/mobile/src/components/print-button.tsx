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
 * That browser has no session, so the page opens from a print link: signed by the instance, for
 * this invoice and this person, and working for a few minutes (docs/api.md, Print links).
 */
export function PrintButton({ ask }: { ask: () => Promise<{ path: string }> }) {
  const styles = useStyles();
  const { instance } = useSession();
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  if (!instance) {
    return null;
  }
  const open = async () => {
    setBusy(true);
    setError(null);
    try {
      const { path } = await ask();
      await openBrowserAsync(`${instance}${path}`);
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
