import { router } from "expo-router";

import { DocumentList } from "@/components/document-list";
import { Screen } from "@/components/screen";
import type { ApiClient } from "@/lib/api";
import { useLiveQuery } from "@/lib/live-query";

const loadDocuments = (api: ApiClient) => api.document.list({});

/** The agency's documents (CONTEXT.md, Document), newest change first. Drafting is on the web. */
export default function Documents() {
  const documents = useLiveQuery(loadDocuments);
  return (
    <Screen
      title="Documents"
      back
      refreshing={documents.refreshing}
      onRefresh={() => void documents.refresh()}
    >
      <DocumentList
        documents={documents.data ?? []}
        loading={!documents.data}
        empty="No documents yet. Draft them from templates on the web."
        onOpen={(id) => router.push({ pathname: "/documents/[id]", params: { id } })}
      />
    </Screen>
  );
}
