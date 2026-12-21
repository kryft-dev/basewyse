import { router } from "expo-router";

import { DocumentList } from "@/components/document-list";
import { ProgrammeGroups } from "@/components/programme-groups";
import { Screen } from "@/components/screen";
import type { ApiClient } from "@/lib/api";
import { useLiveQuery } from "@/lib/live-query";

const openDocument = (id: string) => router.push({ pathname: "/sign/[id]", params: { id } });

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
      {list.length > 0 ? (
        <ProgrammeGroups
          direct="Direct documents"
          items={[...waiting, ...list.filter((one) => !waiting.includes(one))]}
        >
          {(group) => (
            <DocumentList documents={group} loading={false} empty="" onOpen={openDocument} />
          )}
        </ProgrammeGroups>
      ) : (
        <DocumentList
          documents={[]}
          loading={!documents.data && !documents.error}
          empty={documents.error ?? "Documents the team sends you to sign show up here."}
          onOpen={openDocument}
        />
      )}
    </Screen>
  );
}
