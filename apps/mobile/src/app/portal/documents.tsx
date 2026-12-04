import { router } from "expo-router";

import { DocumentList } from "@/components/document-list";
import { Screen } from "@/components/screen";
import type { ApiClient } from "@/lib/api";
import { useLiveQuery } from "@/lib/live-query";

const loadDocuments = (api: ApiClient) => api.portal.documents.list();

/** The portal's Documents tab: what the team sent the company to sign, and what is signed. */
export default function PortalDocuments() {
  const documents = useLiveQuery(loadDocuments);
  const list = documents.data ?? [];
  const waiting = list.filter((one) => one.status === "sent" || one.status === "partly_signed");
  return (
    <Screen
      title="Documents"
      refreshing={documents.refreshing}
      onRefresh={() => void documents.refresh()}
    >
      <DocumentList
        documents={[...waiting, ...list.filter((one) => !waiting.includes(one))]}
        loading={!documents.data}
        empty="Documents the team sends you to sign show up here."
        onOpen={(id) => router.push({ pathname: "/sign/[id]", params: { id } })}
      />
    </Screen>
  );
}
