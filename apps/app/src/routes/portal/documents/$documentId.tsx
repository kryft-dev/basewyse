import { useQuery, useQueryClient } from "@tanstack/react-query";
import { createFileRoute, Link } from "@tanstack/react-router";
import { useState } from "react";

import {
  DocumentStatusPill,
  formatWhen,
  Hash,
  kindLabel,
  PdfFrame,
  SignForm,
} from "#/components/documents.tsx";
import { Icon } from "#/components/icons.tsx";
import { client, orpc } from "#/lib/orpc.ts";

export const Route = createFileRoute("/portal/documents/$documentId")({
  head: () => ({ meta: [{ title: "Document" }] }),
  component: PortalDocument,
  errorComponent: () => (
    <div className="glass glass-card px-6 py-14 text-center">
      <p className="m-0 text-[17px] font-semibold">This document is not here</p>
    </div>
  ),
});

/** One of the company's documents: read it, and sign it if it waits on the caller. */
function PortalDocument() {
  const { documentId } = Route.useParams();
  const queryClient = useQueryClient();
  const page = useQuery({
    ...orpc.portal.documents.get.queryOptions({ input: { id: documentId } }),
    retry: false,
  });
  const versionId = page.data?.executedVersionId ?? page.data?.currentVersionId ?? undefined;
  const link = useQuery({
    ...orpc.portal.documents.link.queryOptions({ input: { id: documentId, versionId } }),
    enabled: !!page.data,
  });
  const [error, setError] = useState<string | null>(null);
  if (page.isError) {
    return (
      <Link to="/portal/files" className="btn btn-glass btn-small w-fit">
        Back to files
      </Link>
    );
  }
  if (!page.data) {
    return null;
  }
  const doc = page.data;
  const signingVersionId = doc.mySignerId ? doc.currentVersionId : null;
  return (
    <>
      <Link
        to="/portal/files"
        className="btn btn-glass btn-small w-fit gap-1.5 pr-4 pl-3 text-ink no-underline"
      >
        <Icon name="back" size={16} />
        Files
      </Link>
      <header className="flex flex-wrap items-end gap-3">
        <div className="flex min-w-0 flex-col gap-1">
          <span className="text-sm font-semibold text-muted">{kindLabel(doc.kind)}</span>
          <h1 className="m-0 text-[34px] leading-tight font-bold tracking-[-0.03em] [overflow-wrap:anywhere]">
            {doc.title}
          </h1>
        </div>
        <div className="pb-1.5">
          <DocumentStatusPill status={doc.status} />
        </div>
      </header>
      <div className="grid items-start gap-5 lg:grid-cols-[minmax(0,1.3fr)_minmax(0,1fr)]">
        <PdfFrame path={link.data?.path} title={`${doc.title} PDF`} />
        <div className="flex flex-col gap-5">
          {signingVersionId && link.data ? (
            <SignForm
              key={signingVersionId}
              title="Sign this document"
              onSign={async (typedName) => {
                setError(null);
                try {
                  await client.portal.documents.sign({
                    id: doc.id,
                    expectedVersionId: signingVersionId,
                    typedName,
                    consent: true,
                  });
                  await queryClient.invalidateQueries();
                } catch (error_) {
                  setError(error_ instanceof Error ? error_.message : "Could not sign it.");
                }
              }}
            />
          ) : (
            doc.status === "executed" && (
              <section className="glass glass-card flex flex-col gap-2 p-6">
                <p className="m-0 text-[17px] font-semibold">Signed by everyone</p>
                <p className="m-0 text-[14px] text-muted">
                  {doc.executedAt && `Executed ${formatWhen(doc.executedAt)}. `}This PDF is locked;
                  its SHA-256 is {doc.executedSha256 && <Hash value={doc.executedSha256} />}
                </p>
              </section>
            )
          )}
          {error && (
            <p role="alert" className="field-error m-0">
              {error}
            </p>
          )}
          <section aria-label="Who signs" className="glass glass-card flex flex-col gap-3 p-6">
            <h2 className="m-0 text-[20px] font-bold tracking-[-0.02em]">Who signs</h2>
            <ul className="m-0 flex list-none flex-col gap-3 p-0">
              {doc.signersList.map((one) => (
                <li key={one.id} className="flex items-center gap-3 text-[15px]">
                  <span className="flex-1">
                    {one.name || (one.side === "agency" ? "The agency" : "Your company")}
                    {one.title && <span className="text-muted"> · {one.title}</span>}
                  </span>
                  <span className="text-[13px] text-muted">
                    {one.signature ? `Signed ${formatWhen(one.signature.signedAt)}` : "Waiting"}
                  </span>
                </li>
              ))}
            </ul>
          </section>
        </div>
      </div>
    </>
  );
}
