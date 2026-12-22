import { useQuery } from "@tanstack/react-query";
import { createFileRoute, Link, redirect } from "@tanstack/react-router";

import { DocumentStatusPill, kindLabel } from "#/components/documents.tsx";
import { Icon } from "#/components/icons.tsx";
import {
  actionButton,
  PortalAction,
  PortalHeading,
  PortalNote,
  portalRows,
  portalSubheading,
  ProgrammeGroups,
} from "#/components/portal-overview.tsx";
import { orpc } from "#/lib/orpc.ts";
import { can } from "#/lib/session.ts";

export const Route = createFileRoute("/portal/files")({
  beforeLoad: ({ context }) => {
    const { me } = context;
    const maySeeFiles = can(me, "portal.projects") && can(me, "portal.files.view");
    const maySeeDocuments = can(me, "portal.documents.view");
    if (!maySeeFiles && !maySeeDocuments) {
      throw redirect({ to: "/portal" });
    }
    return { maySeeFiles, maySeeDocuments };
  },
  head: () => ({ meta: [{ title: "Files" }] }),
  component: Files,
});

function Files() {
  const { maySeeFiles, maySeeDocuments } = Route.useRouteContext();
  const files = useQuery({
    ...orpc.portal.files.queryOptions(),
    enabled: maySeeFiles,
    retry: false,
  });
  const documents = useQuery({
    ...orpc.portal.documents.list.queryOptions(),
    enabled: maySeeDocuments,
    retry: false,
  });
  return (
    <>
      <PortalHeading>Files</PortalHeading>
      {maySeeFiles && (
        <section className="flex flex-col gap-3" aria-labelledby="portal-shared-files">
          <h2 id="portal-shared-files" className={portalSubheading}>
            Shared files
          </h2>
          {files.isError && <PortalNote alert>Couldn’t load your files.</PortalNote>}
          {files.data &&
            (files.data.length === 0 ? (
              <PortalNote>Files shared by the team will appear here.</PortalNote>
            ) : (
              <ul className={portalRows}>
                {files.data.map((file) => (
                  <PortalAction
                    key={file.id}
                    title={file.fileName}
                    detail={file.project.name}
                    icon="document"
                  >
                    <a
                      href={`/api/v1/portal/project-files/${file.id}`}
                      download={file.fileName}
                      className={actionButton}
                      aria-label={`Download ${file.fileName}`}
                    >
                      <Icon name="download" size={16} /> Download
                    </a>
                  </PortalAction>
                ))}
              </ul>
            ))}
        </section>
      )}
      {maySeeDocuments && (
        <section className="flex flex-col gap-3" aria-labelledby="portal-documents">
          <h2 id="portal-documents" className={portalSubheading}>
            Documents
          </h2>
          {documents.isError && <PortalNote alert>Couldn’t load your documents.</PortalNote>}
          {documents.data &&
            (documents.data.length === 0 ? (
              <PortalNote>Documents sent to you will appear here.</PortalNote>
            ) : (
              <ProgrammeGroups items={documents.data} direct="Direct documents">
                {(items) => (
                  <ul className={portalRows}>
                    {items.map((one) => (
                      <li key={one.id}>
                        <Link
                          to="/portal/documents/$documentId"
                          params={{ documentId: one.id }}
                          className="flex items-center gap-3 rounded-2xl px-4 py-3.5 text-ink no-underline hover:bg-glass-hover sm:px-5"
                        >
                          <Icon name="document" size={17} />
                          <span className="flex min-w-0 flex-1 flex-col">
                            <span className="font-semibold [overflow-wrap:anywhere]">
                              {one.title}
                            </span>
                            <span className="text-sm text-muted">{kindLabel(one.kind)}</span>
                          </span>
                          <DocumentStatusPill status={one.status} />
                          <Icon name="chevron" size={16} color="var(--bw-muted)" />
                        </Link>
                      </li>
                    ))}
                  </ul>
                )}
              </ProgrammeGroups>
            ))}
        </section>
      )}
    </>
  );
}
