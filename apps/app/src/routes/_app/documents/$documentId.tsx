import { ProgrammeField, useProgrammes } from "#/components/work/programmes.tsx";
import { Field, FieldLabel } from "@ui-sdk/react/field";
import { Input } from "@ui-sdk/react/input";
import { useQuery, useQueryClient } from "@tanstack/react-query";
import { createFileRoute, Link, useNavigate } from "@tanstack/react-router";
import { useEffect, useRef, useState } from "react";

import { LiveBadge } from "#/components/app-shell.tsx";
import {
  DocumentAuditTrail,
  DocumentReferences,
  DocumentReview,
  DocumentViewHistory,
} from "#/components/document-review.tsx";
import {
  DocumentCard,
  DocumentStatusPill,
  FieldsForm,
  formatWhen,
  fromDraft,
  Hash,
  kindLabel,
  ReviewFlagBadge,
  SignForm,
  toDraft,
  ActionButton,
} from "#/components/documents.tsx";
import type { DraftValues } from "#/components/documents.tsx";
import { FormDialog, TextField } from "#/components/finance/common.tsx";
import { Icon } from "#/components/icons.tsx";
import { SubmitButton } from "#/components/submit-button.tsx";
import { readingVersion, VERSION_LABELS, viewHistory } from "#/lib/document-reading.ts";
import type { DocumentPage as Page, DocumentVersion, PageAnchor } from "#/lib/document-reading.ts";
import { useKeys } from "#/lib/keys/index.ts";
import { client, orpc } from "#/lib/orpc.ts";
import { can } from "#/lib/session.ts";
import { Button } from "#/ui/button.tsx";
import { Glyph } from "#/ui/icons.tsx";
import { openPicker } from "#/ui/menu.tsx";
import { Dock, PageHeader } from "#/ui/pane.tsx";
import { Thread } from "#/ui/thread.tsx";
import { toast } from "#/ui/toast.tsx";

export const Route = createFileRoute("/_app/documents/$documentId")({
  loader: ({ context, params }) =>
    context.queryClient.ensureQueryData(
      orpc.document.get.queryOptions({ input: { id: params.documentId } }),
    ),
  head: ({ loaderData }) => ({
    meta: [{ title: `${loaderData?.title ?? "Document"} · Basewyse` }],
  }),
  component: DocumentPage,
  errorComponent: DocumentMissing,
});

function DocumentPage() {
  const { documentId } = Route.useParams();
  const page = useQuery(orpc.document.get.queryOptions({ input: { id: documentId } }));
  if (page.isError) {
    return <DocumentMissing />;
  }
  return page.data ? <DocumentWorkspace key={documentId} doc={page.data} /> : null;
}

function DocumentWorkspace({ doc }: { doc: Page }) {
  const { me } = Route.useRouteContext();
  const queryClient = useQueryClient();
  const [reading, setReading] = useState<{ versionId?: string; page?: number; jump?: number }>({});
  const [dialog, setDialog] = useState<"remind" | "expire" | null>(null);
  const readerHeading = useRef<HTMLHeadingElement>(null);
  const versionsButton = useRef<HTMLButtonElement>(null);
  const closeVersions = useRef<(() => void) | null>(null);
  const [versionsOpen, setVersionsOpen] = useState(false);
  const commentInput = useRef<HTMLTextAreaElement>(null);
  const version = readingVersion(doc, reading.versionId);
  const currentVersion = readingVersion(doc);
  const { url, pdf } = useReadingPdf(doc, version);
  const signingVersionId =
    doc.can.signForAgency && url && version?.id === doc.currentVersionId
      ? doc.currentVersionId
      : null;
  const draft =
    !version && !!doc.templateVersionId && (doc.status === "draft" || doc.status === "in_review");
  const viewUrl =
    url && `${url}#pagemode=none&view=FitH${reading.page ? `&page=${reading.page}` : ""}`;
  const history = viewHistory(doc.events);
  const refresh = () => queryClient.invalidateQueries({ queryKey: orpc.document.key() });
  useEffect(() => () => closeVersions.current?.(), []);
  const showVersions = () => {
    if (closeVersions.current) {
      closeVersions.current();
      return;
    }
    const anchor = versionsButton.current;
    if (!anchor) {
      return;
    }
    closeVersions.current = openPicker({
      anchor,
      title: "Document versions",
      options: [
        {
          value: "current",
          label: "Current reading",
          hint: currentVersion ? `v${currentVersion.number}` : "Draft preview",
        },
        ...doc.versions.map((one) => ({
          value: one.id,
          label: `v${one.number} · ${VERSION_LABELS[one.kind]}`,
          keywords: [one.fileName, one.sha256],
        })),
      ],
      value: reading.versionId ?? "current",
      onSelect: (value) => setReading(value === "current" ? {} : { versionId: value }),
      onClose: () => {
        closeVersions.current = null;
        setVersionsOpen(false);
      },
    });
    setVersionsOpen(true);
  };
  const openComment = () => commentInput.current?.focus();
  const openPage = (anchor: PageAnchor) => {
    setReading((previous) => ({
      versionId: anchor.versionId,
      page: anchor.page,
      jump: (previous.jump ?? 0) + 1,
    }));
    readerHeading.current?.focus();
  };
  useKeys([
    {
      id: "document.remind",
      keys: "r",
      title: "Remind signers",
      group: "Document",
      subject: true,
      enabled: doc.can.remind,
      run: () => setDialog("remind"),
    },
    {
      id: "document.versions",
      keys: "v",
      title: "Document versions",
      group: "Document",
      subject: true,
      enabled: doc.versions.length > 0,
      run: showVersions,
    },
    {
      id: "document.comment",
      keys: "m",
      title: "Comment on document",
      group: "Document",
      subject: true,
      enabled: doc.can.comment,
      run: openComment,
    },
  ]);

  return (
    <>
      <PageHeader
        thread={
          <Thread
            steps={[
              ...(doc.company
                ? [
                    {
                      label: doc.company.name,
                      icon: <Glyph name="client" />,
                      href: can(me, "company.view.all") ? `/clients/${doc.company.id}` : undefined,
                    },
                  ]
                : []),
              ...(doc.deal
                ? [
                    {
                      label: doc.deal.title,
                      icon: <Glyph name="deal" />,
                      href: can(me, "deal.view.all") ? `/deals/${doc.deal.id}` : undefined,
                    },
                  ]
                : []),
              { label: doc.title, icon: <Glyph name="document" /> },
            ]}
          />
        }
        actions={
          <div className="flex flex-wrap items-center gap-2">
            {url ? (
              <a className="bw-btn no-underline" href={url} download={pdf.data?.name}>
                <Glyph name="arrowDown" size={14} /> Download PDF
              </a>
            ) : (
              <Button icon="arrowDown" disabled>
                Download PDF
              </Button>
            )}
            {doc.can.remind && (
              <Button icon="clock" keys="r" onClick={() => setDialog("remind")}>
                Remind
              </Button>
            )}
          </div>
        }
      />
      <Link
        to="/documents"
        className="btn btn-glass btn-small w-fit gap-1.5 pr-4 pl-3 text-ink no-underline"
      >
        <Icon name="back" size={16} />
        Documents
      </Link>

      <header className="flex min-w-0 flex-col gap-1.5">
        <div className="flex flex-wrap items-center gap-2">
          <span className="text-sm font-semibold text-muted">{kindLabel(doc.kind)}</span>
          <DocumentStatusPill status={doc.status} />
          <ReviewFlagBadge flag={doc.review} />
          <LiveBadge />
        </div>
        <h1 className="m-0 text-[34px] leading-tight font-bold tracking-[-0.03em] [overflow-wrap:anywhere]">
          {doc.title}
        </h1>
      </header>

      <Actions doc={doc} signingVersionId={signingVersionId} onExpire={() => setDialog("expire")} />

      <div className="grid items-start gap-5 xl:grid-cols-[minmax(0,1fr)_minmax(310px,0.62fr)]">
        <div className="mx-auto flex w-full min-w-0 max-w-[760px] flex-col gap-5">
          <DocumentCard
            title={draft ? "Draft preview" : "PDF reader"}
            headingRef={readerHeading}
            aside={
              <div className="flex flex-wrap items-center gap-2">
                {doc.versions.length > 0 && (
                  <Button
                    ref={versionsButton}
                    keys="v"
                    icon="chevronDown"
                    aria-haspopup="listbox"
                    aria-expanded={versionsOpen}
                    onClick={showVersions}
                  >
                    Versions
                  </Button>
                )}
                {doc.can.comment && (
                  <Button keys="m" icon="compose" onClick={openComment}>
                    Comment
                  </Button>
                )}
              </div>
            }
          >
            {version && (
              <div className="flex flex-wrap items-center gap-x-3 gap-y-1 text-sm text-muted">
                <span role="status" className="font-semibold text-ink">
                  v{version.number} · {VERSION_LABELS[version.kind]}
                  {reading.page && ` · Page ${reading.page}`}
                </span>
                <span className="[overflow-wrap:anywhere]">{version.fileName}</span>
                <Hash value={version.sha256} />
              </div>
            )}
            <div className="flex flex-col gap-2">
              {viewUrl ? (
                <>
                  <a
                    className="bw-btn w-fit no-underline"
                    href={viewUrl}
                    target="_blank"
                    rel="noreferrer"
                  >
                    Open PDF
                  </a>
                  <iframe
                    key={`${viewUrl}-${reading.jump ?? 0}`}
                    title={`${doc.title} PDF`}
                    src={viewUrl}
                    referrerPolicy="no-referrer"
                    className="h-[min(68vh,760px)] min-h-[360px] w-full rounded-[20px] border-0 bg-white"
                  />
                </>
              ) : pdf.isError ? (
                <div className="flex min-h-32 flex-col items-start justify-center gap-2">
                  <p role="alert" className="m-0 text-sm whitespace-pre-wrap text-muted">
                    {pdf.error instanceof Error ? pdf.error.message : "Couldn’t open the PDF."}
                  </p>
                  <Button onClick={() => void pdf.refetch()}>Try again</Button>
                </div>
              ) : (
                <p
                  role="status"
                  className="m-0 grid min-h-32 place-items-center text-sm text-muted"
                >
                  Loading PDF…
                </p>
              )}
            </div>
          </DocumentCard>
          <DocumentReview
            doc={doc}
            version={version}
            readingPage={reading.page}
            inputRef={commentInput}
            onOpenPage={openPage}
          />
          {doc.template && <FillForm key={doc.updatedAt.toISOString()} doc={doc} />}
          {!doc.template && <UploadedSettings key={doc.updatedAt.toISOString()} doc={doc} />}
          <Checklist doc={doc} />
        </div>
        <aside aria-label="Document details" className="flex min-w-0 flex-col gap-5">
          <Signers key={`${doc.id}-${doc.can.edit}`} doc={doc} history={history} />
          <DocumentReferences doc={doc} />
          <DocumentViewHistory doc={doc} history={history} />
          <DocumentAuditTrail doc={doc} />
        </aside>
      </div>

      <Dock
        items={[
          ...(doc.can.remind ? [{ keys: "r", label: "remind", ids: ["document.remind"] }] : []),
          ...(doc.versions.length > 0
            ? [{ keys: "v", label: "versions", ids: ["document.versions"] }]
            : []),
          ...(doc.can.comment ? [{ keys: "m", label: "comment", ids: ["document.comment"] }] : []),
          { keys: "mod+k", label: "everything", ids: ["command.open"] },
        ]}
      />

      {dialog === "remind" && doc.can.remind && (
        <FormDialog
          title="Remind signers?"
          sub="Send a signing reminder to eligible people who still need to sign."
          submit="Queue reminders"
          onClose={() => setDialog(null)}
          onSubmit={async () => {
            const { queued } = await client.document.remind({ id: doc.id });
            toast(
              queued
                ? `${queued} signing ${queued === 1 ? "reminder" : "reminders"} queued`
                : "No new reminders were queued today",
            );
            setDialog(null);
            await refresh();
            return null;
          }}
        />
      )}
      {dialog === "expire" && doc.can.expire && (
        <FormDialog
          title="Expire this document?"
          sub="This ends signing. The document, signatures and audit trail will stay available."
          submit="Expire document"
          tone="danger"
          onClose={() => setDialog(null)}
          onSubmit={async () => {
            await client.document.expire({ id: doc.id });
            toast("Document expired");
            setDialog(null);
            await refresh();
            return null;
          }}
        />
      )}
    </>
  );
}

function useReadingPdf(doc: Page, version: DocumentVersion | undefined) {
  const pdf = useQuery({
    queryKey: [
      "document-pdf",
      doc.id,
      version?.id ?? "draft",
      version ? null : doc.updatedAt.toISOString(),
    ],
    queryFn: () => client.document.pdf({ id: doc.id, versionId: version?.id }),
    staleTime: version ? "static" : Infinity,
    gcTime: 0,
    retry: false,
  });
  const file = pdf.isError ? undefined : pdf.data;
  const [source, setSource] = useState<{ file: File; url: string }>();
  useEffect(() => {
    if (!file) {
      return;
    }
    const url = URL.createObjectURL(file);
    // The object URL belongs to this effect so a change or unmount can revoke it.
    // oxlint-disable-next-line react/set-state-in-effect
    setSource({ file, url });
    return () => URL.revokeObjectURL(url);
  }, [file]);
  return { pdf, url: source?.file === file ? source?.url : undefined };
}

/** What can be done with it now, by the caller's permissions and its status. */
function Actions({
  doc,
  signingVersionId,
  onExpire,
}: {
  doc: Page;
  signingVersionId: string | null;
  onExpire: () => void;
}) {
  const queryClient = useQueryClient();
  const navigate = useNavigate();
  const [signIntent, setSignIntent] = useState<string | null>(null);
  const [voiding, setVoiding] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const scan = useRef<HTMLInputElement>(null);
  const run = async (action: () => Promise<void>, failed: string) => {
    setError(null);
    try {
      await action();
      await queryClient.invalidateQueries();
    } catch (error_) {
      setError(error_ instanceof Error && error_.message ? error_.message : failed);
    }
  };
  const missing = doc.fields.filter(
    (one) => one.required && one.kind !== "company_fact" && !doc.values[one.key],
  );

  return (
    <section aria-label="What to do" className="flex flex-col gap-3">
      <div className="flex flex-wrap items-center gap-2">
        {doc.can.edit && doc.status === "draft" && (
          <ActionButton
            className="btn btn-glass"
            onClick={() =>
              run(async () => {
                await client.document.requestReview({ id: doc.id });
              }, "Could not ask for a review.")
            }
          >
            Ask for review
          </ActionButton>
        )}
        {doc.can.send && (
          <ActionButton
            className="btn btn-accent"
            disabled={doc.review === "red" || missing.length > 0 || doc.paperOnly}
            onClick={() =>
              run(async () => {
                await client.document.send({ id: doc.id });
              }, "Could not send it.")
            }
          >
            <Icon name="send" size={17} />
            Send for signing
          </ActionButton>
        )}
        {signingVersionId && signIntent !== signingVersionId && (
          <button
            type="button"
            className="btn btn-accent"
            onClick={() => setSignIntent(signingVersionId)}
          >
            <Icon name="check" size={17} />
            Sign for the agency
          </button>
        )}
        {doc.can.uploadSigned && (
          <>
            <button type="button" className="btn btn-glass" onClick={() => scan.current?.click()}>
              File a signed scan
            </button>
            <input
              ref={scan}
              type="file"
              accept="application/pdf"
              hidden
              onChange={(event) => {
                const file = event.target.files?.[0];
                if (file) {
                  void run(async () => {
                    await client.document.uploadSigned({ id: doc.id, file });
                  }, "Could not file the scan.");
                }
              }}
            />
          </>
        )}
        {doc.can.toSow && (
          <ActionButton
            className="btn btn-glass"
            onClick={() =>
              run(async () => {
                const sow = await client.document.toSow({ id: doc.id });
                await navigate({ to: "/documents/$documentId", params: { documentId: sow.id } });
              }, "Could not make the SOW.")
            }
          >
            Make it the SOW
          </ActionButton>
        )}
        {doc.can.withdraw && (
          <ActionButton
            className="btn btn-glass"
            onClick={() =>
              run(async () => {
                await client.document.withdraw({ id: doc.id });
              }, "Could not withdraw it.")
            }
          >
            Withdraw to draft
          </ActionButton>
        )}
        {doc.can.void && !voiding && (
          <button type="button" className="btn btn-glass" onClick={() => setVoiding(true)}>
            Void
          </button>
        )}
        {doc.can.expire && <Button onClick={onExpire}>Expire</Button>}
        {doc.can.remove && (
          <ActionButton
            className="btn btn-glass"
            onClick={() =>
              run(async () => {
                await client.document.remove({ id: doc.id });
                await navigate({ to: "/documents" });
              }, "Could not delete it.")
            }
          >
            Delete draft
          </ActionButton>
        )}
      </div>
      {doc.can.send && doc.paperOnly && (
        <p className="m-0 text-[14px] text-muted">
          Secondary parties sign on paper. Collect all signatures, then file the signed scan.
        </p>
      )}
      {doc.can.send && !doc.paperOnly && missing.length > 0 && (
        <p className="m-0 text-[14px] text-muted">
          To send it, fill in {missing.map((one) => one.label).join(", ")}.
        </p>
      )}
      {doc.can.send && doc.review === "red" && (
        <p className="m-0 text-[14px] font-semibold text-accent-ink">
          The review flagged this red: fix it and flag it again before sending.
        </p>
      )}
      {signingVersionId && signIntent === signingVersionId && (
        <SignForm
          key={signingVersionId}
          title="Sign for the agency"
          onCancel={() => setSignIntent(null)}
          onSign={(typedName) =>
            run(async () => {
              await client.document.sign({
                id: doc.id,
                expectedVersionId: signingVersionId,
                typedName,
                consent: true,
              });
              setSignIntent(null);
            }, "Could not sign it.")
          }
        />
      )}
      {voiding && (
        <VoidForm
          onCancel={() => setVoiding(false)}
          onVoid={(reason) =>
            run(async () => {
              await client.document.void({ id: doc.id, reason });
              setVoiding(false);
            }, "Could not void it.")
          }
        />
      )}
      {error && (
        <p role="alert" className="field-error m-0">
          {error}
        </p>
      )}
      {doc.status === "void" && doc.voidReason && (
        <p className="m-0 text-[14px] text-muted">Voided: {doc.voidReason}</p>
      )}
      {doc.supersededBy && (
        <p className="m-0 text-[14px] text-muted">
          Superseded by{" "}
          <Link to="/documents/$documentId" params={{ documentId: doc.supersededBy.id }}>
            {doc.supersededBy.title}
          </Link>
        </p>
      )}
    </section>
  );
}

function VoidForm({
  onVoid,
  onCancel,
}: {
  onVoid: (reason: string) => Promise<void>;
  onCancel: () => void;
}) {
  const [reason, setReason] = useState("");
  return (
    <form
      aria-label="Void"
      className="glass glass-card flex flex-wrap items-end gap-3 p-5"
      onSubmit={(event) => event.preventDefault()}
    >
      <Field className="min-w-[240px] flex-1">
        <FieldLabel className="label">Why void it</FieldLabel>
        <Input value={reason} onValueChange={(next) => setReason(next)} className="control" />
      </Field>
      <button type="button" className="btn btn-glass" onClick={onCancel}>
        Cancel
      </button>
      <SubmitButton
        className="btn btn-ink"
        disabled={!reason.trim()}
        onSubmit={() => onVoid(reason.trim())}
      >
        Void
      </SubmitButton>
    </form>
  );
}

function UploadedSettings({ doc }: { doc: Page }) {
  const queryClient = useQueryClient();
  const programmes = useProgrammes(doc.can.edit && !doc.project ? doc.company?.id : null);
  const [programmeId, setProgrammeId] = useState(doc.programmeId);
  const [expiresOn, setExpiresOn] = useState(doc.expiresOn ?? "");
  const [error, setError] = useState<string | null>(null);
  if (!doc.can.edit) {
    return null;
  }
  return (
    <DocumentCard title="Document settings">
      <form className="flex flex-col gap-3" onSubmit={(event) => event.preventDefault()}>
        <TextField
          label="Expires at end of day UTC (optional)"
          type="date"
          value={expiresOn}
          onChange={setExpiresOn}
        />
        {!doc.project && !!programmes.data?.programmes.length && (
          <ProgrammeField
            programmes={programmes.data.programmes}
            value={programmeId}
            onChange={setProgrammeId}
          />
        )}
        {error && (
          <p role="alert" className="field-error m-0">
            {error}
          </p>
        )}
        <div className="flex justify-end">
          <SubmitButton
            disabled={programmeId === doc.programmeId && expiresOn === (doc.expiresOn ?? "")}
            className="btn btn-glass"
            onSubmit={async () => {
              setError(null);
              try {
                await client.document.update({
                  id: doc.id,
                  programmeId: programmeId === doc.programmeId ? undefined : programmeId,
                  expiresOn: expiresOn === (doc.expiresOn ?? "") ? undefined : expiresOn || null,
                });
                await queryClient.invalidateQueries();
              } catch (error_) {
                setError(
                  error_ instanceof Error
                    ? error_.message
                    : "Could not save the document settings.",
                );
              }
            }}
          >
            Save settings
          </SubmitButton>
        </div>
      </form>
    </DocumentCard>
  );
}

/** The fill form: one input per field of the template version, saved together. */
function FillForm({ doc }: { doc: Page }) {
  const queryClient = useQueryClient();
  const [draft, setDraft] = useState<DraftValues>(() => toDraft(doc.fields, doc.values));
  const [title, setTitle] = useState(doc.title);
  const [effectiveOn, setEffectiveOn] = useState(doc.effectiveOn ?? "");
  const [expiresOn, setExpiresOn] = useState(doc.expiresOn ?? "");
  const [winsDeal, setWinsDeal] = useState(doc.winsDeal);
  const [error, setError] = useState<string | null>(null);
  const editable = doc.can.edit;
  const programmes = useProgrammes(editable && !doc.project ? doc.company?.id : null);
  const [programmeId, setProgrammeId] = useState(doc.programmeId);

  return (
    <DocumentCard
      title="Fill in"
      aside={
        !editable && <span className="text-[13px] text-muted">Withdraw it to change anything.</span>
      }
    >
      <div className="grid gap-4 md:grid-cols-2">
        <Field className="md:col-span-2">
          <FieldLabel className="label">Title</FieldLabel>
          <Input
            disabled={!editable}
            value={title}
            maxLength={200}
            onValueChange={(next) => setTitle(next)}
            className="control"
          />
        </Field>
        <Field>
          <FieldLabel className="label">Dated (company facts as of)</FieldLabel>
          <Input
            type="date"
            disabled={!editable}
            value={effectiveOn}
            onValueChange={(next) => setEffectiveOn(next)}
            className="control"
          />
        </Field>
        <Field>
          <FieldLabel className="label">Expires at end of day UTC (optional)</FieldLabel>
          <Input
            type="date"
            disabled={!editable}
            value={expiresOn}
            onValueChange={(next) => setExpiresOn(next)}
            className="control"
          />
        </Field>
      </div>
      <ProgrammeField
        programmes={programmes.data?.programmes ?? []}
        value={programmeId}
        onChange={setProgrammeId}
      />
      <FieldsForm
        fields={doc.fields}
        draft={draft}
        onChange={setDraft}
        facts={doc.facts}
        disabled={!editable}
      />
      {doc.deal && (
        <label className="flex cursor-pointer items-center gap-3 text-[15px]">
          <input
            type="checkbox"
            disabled={!editable}
            checked={winsDeal}
            onChange={(event) => setWinsDeal(event.target.checked)}
            className="size-5 accent-[var(--bw-ink)]"
          />
          Win the deal “{doc.deal.title}” when this is signed
        </label>
      )}
      {error && (
        <p role="alert" className="field-error m-0">
          {error}
        </p>
      )}
      {editable && (
        <div className="flex justify-end">
          <SubmitButton
            className="btn btn-ink"
            onSubmit={async () => {
              setError(null);
              const read = fromDraft(doc.fields, draft);
              if ("error" in read) {
                setError(read.error);
                return;
              }
              try {
                await client.document.update({
                  id: doc.id,
                  title: title.trim() || doc.title,
                  fields: read.values,
                  effectiveOn: effectiveOn || null,
                  expiresOn: expiresOn || null,
                  winsDeal,
                  programmeId:
                    doc.project || programmeId === doc.programmeId ? undefined : programmeId,
                });
                await queryClient.invalidateQueries();
              } catch (error_) {
                setError(error_ instanceof Error ? error_.message : "Could not save it.");
              }
            }}
          >
            Save
          </SubmitButton>
        </div>
      )}
    </DocumentCard>
  );
}

/** The country rules' add-ons for its parties (starter pack, not legal advice). */
function Checklist({ doc }: { doc: Page }) {
  if (doc.checklist.length === 0) {
    return null;
  }
  return (
    <DocumentCard title="Country checklist">
      <ul className="m-0 flex list-none flex-col gap-3 p-0">
        {doc.checklist.map((one) => (
          <li key={`${one.partyId}-${one.key}`} className="flex items-start gap-3">
            <span
              aria-hidden="true"
              className={`mt-0.5 grid size-6 flex-none place-items-center rounded-full ${one.satisfied ? "bg-[rgb(43_163_107/0.16)]" : "bg-[rgb(232_170_20/0.2)]"}`}
            >
              <Icon
                name={one.satisfied ? "check" : "more"}
                size={14}
                color={one.satisfied ? "#1E7A4F" : "#7A5600"}
              />
            </span>
            <span className="flex flex-col gap-0.5 text-[15px]">
              <span>
                <strong>{one.label}</strong> for {one.partyName} ({one.rule})
                {one.applies === "if_processing" && (
                  <span className="text-muted"> if you handle personal data for them</span>
                )}
              </span>
              <span className="text-[13px] text-muted">{one.why}</span>
              {!one.satisfied && (
                <span className="text-[13px] text-muted">
                  None yet: a document from a template with the key “{one.key}” covers it.
                </span>
              )}
            </span>
          </li>
        ))}
      </ul>
      <p className="m-0 text-[12px] text-muted">
        A starter checklist, not legal advice. Check with a lawyer in the party’s country.
      </p>
    </DocumentCard>
  );
}

function Signers({ doc, history }: { doc: Page; history: ReturnType<typeof viewHistory> }) {
  const { me } = Route.useRouteContext();
  const [editing, setEditing] = useState(false);
  const waiting = doc.status === "sent" || doc.status === "partly_signed";
  const { signed, total, onPaper } = doc.signers;
  const empty = total === 0 ? "No signers listed." : `${signed} of ${total} signed`;
  const progress = onPaper ? "Signed on paper" : empty;
  return (
    <DocumentCard
      title="Signer progress"
      aside={
        doc.can.edit && (
          <Button tone="quiet" icon="people" onClick={() => setEditing(true)}>
            Edit signers
          </Button>
        )
      }
    >
      <div
        className={`w-fit rounded-full px-3 py-1 text-sm font-semibold ${onPaper || (total > 0 && signed === total) ? "bg-good-soft text-ink" : waiting ? "bg-wait-soft text-wait-ink" : "bg-glass-hover text-muted"}`}
      >
        {progress}
      </div>
      {doc.signersList.length > 0 && (
        <ol className="m-0 flex list-none flex-col gap-2 p-0">
          {doc.signersList.map((one, index) => {
            const views = one.membershipId
              ? history.filter((event) => event.memberId === one.membershipId)
              : [];
            const latest = views.at(-1);
            return (
              <li
                key={one.id}
                className={`flex min-w-0 items-start gap-3 rounded-[18px] p-3 ${one.signature || onPaper ? "bg-good-soft" : waiting ? "bg-wait-soft" : "bg-glass-hover"}`}
              >
                <span
                  className="grid size-6 flex-none place-items-center rounded-full bg-glass-strong text-xs font-semibold tabular-nums text-muted"
                  aria-hidden="true"
                >
                  {one.signature || onPaper ? <Glyph name="check" size={14} /> : index + 1}
                </span>
                <div className="flex min-w-0 flex-1 flex-col gap-1 [overflow-wrap:anywhere]">
                  <span className="text-[15px] font-semibold">
                    {one.name || (one.side === "agency" ? "Agency signatory" : "Party signatory")}
                  </span>
                  <span className="text-[13px] text-muted">
                    {one.side === "agency"
                      ? "For the agency"
                      : `For ${doc.parties.find((party) => party.id === one.companyId)?.name ?? "the party"}`}
                    {one.title && ` · ${one.title}`}
                    {one.side === "party" && one.companyId !== doc.company?.id && " · Paper only"}
                  </span>
                  {one.signature ? (
                    <div className="flex flex-col text-[13px] text-muted">
                      <span className="font-serif text-[17px] text-ink italic">
                        {one.signature.typedName}
                      </span>
                      <span>
                        {one.signature.method === "scan" ? "Signed on paper" : "Signed"}{" "}
                        <time dateTime={one.signature.signedAt.toISOString()}>
                          {formatWhen(one.signature.signedAt)}
                        </time>
                        {one.signature.ip && ` · ${one.signature.ip}`}
                      </span>
                    </div>
                  ) : (
                    <span className="text-[13px] font-medium text-muted">
                      {onPaper ? "See signed scan" : waiting ? "Waiting for signature" : "Unsigned"}
                    </span>
                  )}
                  {latest && (
                    <span className="text-[13px] text-muted">
                      {views.length === 1 ? "1 version opened" : `${views.length} versions opened`}{" "}
                      · Last opened{" "}
                      <time dateTime={latest.createdAt.toISOString()}>
                        {formatWhen(latest.createdAt)}
                      </time>
                    </span>
                  )}
                </div>
              </li>
            );
          })}
        </ol>
      )}
      {doc.can.edit && editing && (
        <EditSigners
          doc={doc}
          canChooseContacts={can(me, "contact.view.all")}
          onClose={() => setEditing(false)}
        />
      )}
    </DocumentCard>
  );
}

type SignerInput = Parameters<typeof client.document.setSigners>[0]["signers"][number];

const MAX_SIGNERS = 20;

function signerFor(companyId: string | null): SignerInput {
  return { side: companyId ? "party" : "agency", companyId };
}

function EditSigners({
  doc,
  canChooseContacts,
  onClose,
}: {
  doc: Page;
  canChooseContacts: boolean;
  onClose: () => void;
}) {
  const queryClient = useQueryClient();
  const nextKey = useRef(0);
  const [rows, setRows] = useState<Array<{ key: string; signer: SignerInput }>>(() =>
    doc.signersList.map(
      ({ id: key, side, companyId, contactId, membershipId, name, email, title }) => ({
        key,
        signer: { side, companyId, contactId, membershipId, name, email, title },
      }),
    ),
  );
  const [changed, setChanged] = useState(false);
  const update = (key: string, signer: SignerInput) => {
    setRows((current) => current.map((one) => (one.key === key ? { key, signer } : one)));
    setChanged(true);
  };
  const move = (index: number, offset: number) => {
    setRows((current) => {
      const next = [...current];
      [next[index], next[index + offset]] = [next[index + offset], next[index]];
      return next;
    });
    setChanged(true);
  };

  return (
    <FormDialog
      title="Edit signers"
      sub="The primary company signs in the portal. Secondary parties sign on paper."
      submit="Save signers"
      busy={!changed}
      wide
      onClose={onClose}
      onSubmit={async () => {
        const signers = rows.map(({ signer }) =>
          signer.contactId ? signer : { ...signer, email: signer.email?.trim() },
        );
        if (signers.length === 0) {
          return "Keep at least one signer.";
        }
        const contacts = signers.flatMap((one) => (one.contactId ? [one.contactId] : []));
        if (contacts.length !== new Set(contacts).size) {
          return "Choose a different contact for each signer.";
        }
        await client.document.setSigners({ id: doc.id, signers });
        await queryClient.invalidateQueries({ queryKey: orpc.document.key() });
        toast("Signers saved");
        onClose();
        return null;
      }}
    >
      {rows.map(({ key, signer }, index) => (
        <fieldset
          key={key}
          className="m-0 flex min-w-0 flex-col gap-3 rounded-[var(--bw-radius-card)] border border-line px-3 pt-2 pb-3"
        >
          <legend className="px-1 text-sm font-semibold">Signer {index + 1}</legend>
          <div className="grid items-start gap-3 sm:grid-cols-2">
            <label className="flex min-w-0 flex-col gap-1.5 text-sm text-muted">
              Signs for
              <select
                className="bw-input"
                value={signer.companyId ?? ""}
                onChange={(event) => update(key, signerFor(event.target.value || null))}
              >
                <option value="">The agency</option>
                {doc.parties.map((party) => (
                  <option key={party.id} value={party.id}>
                    {party.name}
                    {party.id !== doc.company?.id && " (paper only)"}
                  </option>
                ))}
              </select>
            </label>
            {signer.companyId && canChooseContacts && (
              <SignerContactChoice
                companyId={signer.companyId}
                signer={signer}
                onChange={(contactId) =>
                  update(key, { ...signerFor(signer.companyId ?? null), contactId })
                }
              />
            )}
          </div>
          {signer.contactId ? (
            <div className="flex flex-wrap items-center gap-2 empty:hidden">
              {signer.name && (
                <span className="min-w-0 text-sm text-muted [overflow-wrap:anywhere]">
                  {[signer.name, signer.email, signer.title].filter(Boolean).join(" · ")}
                </span>
              )}
              {!canChooseContacts && (
                <Button
                  tone="quiet"
                  onClick={() => update(key, signerFor(signer.companyId ?? null))}
                >
                  Use manual details
                </Button>
              )}
            </div>
          ) : (
            <div className="grid gap-3 sm:grid-cols-3">
              <TextField
                label="Name (optional)"
                value={signer.name ?? ""}
                maxLength={200}
                onChange={(name) => update(key, { ...signer, name })}
              />
              <TextField
                label="Email (optional)"
                type="email"
                value={signer.email ?? ""}
                maxLength={254}
                onChange={(email) => update(key, { ...signer, email })}
              />
              <TextField
                label="Title (optional)"
                value={signer.title ?? ""}
                maxLength={120}
                onChange={(title) => update(key, { ...signer, title })}
              />
            </div>
          )}
          <div className="flex flex-wrap justify-end gap-1">
            <Button tone="quiet" disabled={index === 0} onClick={() => move(index, -1)}>
              Move up
            </Button>
            <Button
              tone="quiet"
              disabled={index === rows.length - 1}
              onClick={() => move(index, 1)}
            >
              Move down
            </Button>
            <Button
              tone="quiet"
              onClick={() => {
                setRows((current) => current.filter((one) => one.key !== key));
                setChanged(true);
              }}
            >
              Remove
            </Button>
          </div>
        </fieldset>
      ))}
      <div className="flex items-center gap-3">
        <Button
          icon="plus"
          disabled={rows.length >= MAX_SIGNERS}
          onClick={() => {
            const added = { key: `new-${nextKey.current++}`, signer: signerFor(null) };
            setRows((current) => [...current, added]);
            setChanged(true);
          }}
        >
          Add signer
        </Button>
        {rows.length >= MAX_SIGNERS && (
          <span className="text-sm text-muted">Up to {MAX_SIGNERS} signers.</span>
        )}
      </div>
    </FormDialog>
  );
}

function SignerContactChoice({
  companyId,
  signer,
  onChange,
}: {
  companyId: string;
  signer: SignerInput;
  onChange: (value: string | null) => void;
}) {
  const contacts = useQuery(orpc.contact.list.queryOptions({ input: { companyId } }));
  const options = (contacts.data ?? []).filter((one) => one.email);

  return (
    <label className="flex min-w-0 flex-col gap-1.5 text-sm text-muted">
      Contact
      <select
        className="bw-input"
        value={signer.contactId ?? ""}
        onChange={(event) => onChange(event.target.value || null)}
        disabled={!options.length && !signer.contactId}
      >
        <option value="">Use manual details</option>
        {signer.contactId && !options.some((one) => one.id === signer.contactId) && (
          <option value={signer.contactId}>Keep {signer.name || "current contact"}</option>
        )}
        {options.map((one) => (
          <option key={one.id} value={one.id}>
            {one.name} · {one.email}
          </option>
        ))}
      </select>
      {!options.length && (
        <span className="text-xs text-faint">
          {contacts.isPending
            ? "Loading contacts…"
            : contacts.isError
              ? "Couldn’t load contacts."
              : "No active contacts with an email address for this party."}
        </span>
      )}
    </label>
  );
}

function DocumentMissing() {
  return (
    <div className="glass glass-card px-6 py-14 text-center">
      <p className="m-0 text-[17px] font-semibold">This document is not here</p>
      <p className="mt-1.5 mb-4 text-[15px] text-muted">
        It may be in another workspace, or out of your roles’ reach.
      </p>
      <Link to="/documents" className="btn btn-glass btn-small text-ink no-underline">
        Documents
      </Link>
    </div>
  );
}
