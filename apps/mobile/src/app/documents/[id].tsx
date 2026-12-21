import { useLocalSearchParams } from "expo-router";
import { useCallback } from "react";
import { ActivityIndicator, StyleSheet, Text } from "react-native";

import { DocumentView } from "@/components/document-view";
import { Glass } from "@/components/glass";
import { Screen } from "@/components/screen";
import type { ApiClient } from "@/lib/api";
import { useLiveQuery } from "@/lib/live-query";
import { useSession } from "@/lib/session";
import { themed, usePalette } from "@/lib/theme";

/** One of the agency's documents: its status, who signs, and its PDF. */
export default function DocumentScreen() {
  const styles = useStyles();
  const colors = usePalette();
  const { id } = useLocalSearchParams<{ id: string }>();
  const { api } = useSession();
  const load = useCallback((client: ApiClient) => client.document.get({ id }), [id]);
  const page = useLiveQuery(load);
  const doc = page.data;
  return (
    <Screen
      title={doc?.title ?? "Document"}
      back
      refreshing={page.refreshing}
      onRefresh={() => void page.refresh()}
    >
      {page.error ? <Text style={styles.error}>{page.error}</Text> : null}
      {!doc || !api ? (
        <Glass radius={28} style={styles.empty}>
          <ActivityIndicator color={colors.ink} />
        </Glass>
      ) : (
        <DocumentView
          document={doc}
          browserPath={`/documents/${id}`}
          signers={doc.signersList}
          executedSha256={doc.executedSha256}
          link={() => api.document.link({ id })}
        />
      )}
    </Screen>
  );
}

const useStyles = themed((colors) =>
  StyleSheet.create({
    empty: { padding: 28, alignItems: "center" },
    error: { fontSize: 14, color: colors.bad },
  }),
);
