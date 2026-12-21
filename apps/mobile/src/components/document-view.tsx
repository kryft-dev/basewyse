import { openBrowserAsync } from "expo-web-browser";
import { useState } from "react";
import { StyleSheet, Text, View } from "react-native";

import { describeError } from "@/lib/api";
import { formatWhen, kindWords } from "@/lib/documents";
import type { DocumentStatus, DocumentSummary } from "@/lib/documents";
import { useSession } from "@/lib/session";
import { themed } from "@/lib/theme";

import { Button } from "./button";
import { DocumentPill } from "./document-pill";
import { Glass } from "./glass";
import { Icon } from "./icon";

interface SignerLine {
  id: string;
  side: "agency" | "party";
  name: string;
  title: string;
  signature: { signedAt: Date } | null;
}

/**
 * One document on the phone: what it is, who signs, and its PDF, opened in the system browser
 * from a short-lived document link (docs/api.md, Document links).
 */
export function DocumentView({
  document,
  signers,
  executedSha256,
  link,
  browserPath,
}: {
  document: Pick<DocumentSummary, "title" | "kind" | "company" | "executedAt"> & {
    status: DocumentStatus;
  };
  signers: ReadonlyArray<SignerLine>;
  executedSha256: string | null;
  link: () => Promise<{ path: string; requiresSession?: boolean }>;
  browserPath?: string;
}) {
  const styles = useStyles();
  const { instance, workspace } = useSession();
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  return (
    <>
      <Glass radius={28} style={styles.card}>
        <View style={styles.head}>
          <Text style={styles.kind}>
            {kindWords[document.kind]}
            {document.company ? ` · ${document.company.name}` : ""}
          </Text>
          <DocumentPill status={document.status} />
        </View>
        {document.status === "executed" && executedSha256 ? (
          <Text style={styles.locked}>
            Executed{document.executedAt ? ` ${formatWhen(document.executedAt)}` : ""} and locked.
            SHA-256 {executedSha256.slice(0, 12)}…
          </Text>
        ) : null}
        <Button
          variant="glass"
          label="Open the PDF"
          icon={<Icon name="arrow" size={20} />}
          busy={busy}
          onPress={() => {
            if (!instance) {
              return;
            }
            setBusy(true);
            setError(null);
            void link()
              .then(({ path, requiresSession }) => {
                const destination =
                  requiresSession && browserPath && workspace
                    ? `${browserPath}?workspaceId=${workspace.id}`
                    : path;
                return openBrowserAsync(`${instance}${destination}`);
              })
              .catch((error_: unknown) => setError(describeError(error_)))
              .finally(() => setBusy(false));
          }}
        />
        {error ? <Text style={styles.error}>{error}</Text> : null}
      </Glass>
      <Glass radius={28} style={styles.card}>
        <Text style={styles.title}>Who signs</Text>
        {signers.map((one) => (
          <View key={one.id} style={styles.signer}>
            <Text style={styles.signerName} numberOfLines={1}>
              {one.name || (one.side === "agency" ? "The agency" : "Their signatory")}
              {one.title ? ` · ${one.title}` : ""}
            </Text>
            <Text style={styles.signed}>
              {one.signature ? `Signed ${formatWhen(one.signature.signedAt)}` : "Waiting"}
            </Text>
          </View>
        ))}
      </Glass>
    </>
  );
}

const useStyles = themed((colors) =>
  StyleSheet.create({
    card: { padding: 20, gap: 12 },
    head: { flexDirection: "row", alignItems: "center", gap: 10 },
    kind: { flex: 1, fontSize: 14, fontWeight: "600", color: colors.muted },
    locked: { fontSize: 14, color: colors.good },
    title: { fontSize: 20, fontWeight: "700", color: colors.ink },
    signer: { flexDirection: "row", gap: 10, alignItems: "center" },
    signerName: { flex: 1, fontSize: 15, color: colors.ink },
    signed: { fontSize: 13, color: colors.muted },
    error: { fontSize: 14, color: colors.bad },
  }),
);
