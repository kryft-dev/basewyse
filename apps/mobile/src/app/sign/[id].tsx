import { useLocalSearchParams } from "expo-router";
import { useCallback } from "react";
import { ActivityIndicator, StyleSheet, Text } from "react-native";

import { DocumentView } from "@/components/document-view";
import { Glass } from "@/components/glass";
import { Screen } from "@/components/screen";
import { SignForm } from "@/components/sign-form";
import type { ApiClient } from "@/lib/api";
import { useLiveQuery } from "@/lib/live-query";
import { useSession } from "@/lib/session";
import { themed, usePalette } from "@/lib/theme";

/** A document in the portal: read its PDF, and sign it for the company if it waits on you. */
export default function PortalDocumentScreen() {
  const styles = useStyles();
  const colors = usePalette();
  const { id } = useLocalSearchParams<{ id: string }>();
  const { api } = useSession();
  const load = useCallback((client: ApiClient) => client.portal.documents.get({ id }), [id]);
  const page = useLiveQuery(load);
  const doc = page.data;
  const versionId = doc?.executedVersionId ?? doc?.currentVersionId ?? undefined;
  const signingVersionId = doc?.mySignerId ? doc.currentVersionId : null;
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
        <>
          <DocumentView
            document={doc}
            browserPath={`/portal/documents/${id}`}
            signers={doc.signersList}
            executedSha256={doc.executedSha256}
            link={() => api.portal.documents.link({ id, versionId })}
          />
          {signingVersionId ? (
            <SignForm
              key={signingVersionId}
              onSign={async (typedName) => {
                await api.portal.documents.sign({
                  id,
                  expectedVersionId: signingVersionId,
                  typedName,
                  consent: true,
                });
                await page.refresh();
              }}
            />
          ) : null}
        </>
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
