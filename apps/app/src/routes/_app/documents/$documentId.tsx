import { ProgrammeField, useProgrammes } from "#/components/work/programmes.tsx";
import { REVIEW_FLAGS } from "@basewyse/db/documents";
import type { ReviewFlag } from "@basewyse/db/documents";
import { Field, FieldLabel } from "@ui-sdk/react/field";
import { Input } from "@ui-sdk/react/input";
import { Textarea } from "@ui-sdk/react/textarea";
import { useQuery, useQueryClient } from "@tanstack/react-query";
import { createFileRoute, Link, useNavigate } from "@tanstack/react-router";
import { useRef, useState } from "react";
import type { ReactNode } from "react";

import { LiveBadge } from "#/components/app-shell.tsx";
import { ClientLink } from "#/components/client-link.tsx";
import { formatDay } from "#/components/deals.tsx";
import {
  DocumentStatusPill,
  FieldsForm,
  formatWhen,
  fromDraft,
  Hash,
  kindLabel,
  PdfFrame,
  ReviewFlagBadge,
  SignForm,
  toDraft,
  ActionButton,
} from "#/components/documents.tsx";
import type { DraftValues } from "#/components/documents.tsx";
import { FormDialog } from "#/components/finance/common.tsx";
import { Icon } from "#/components/icons.tsx";
import { SubmitButton } from "#/components/submit-button.tsx";
import { client, orpc } from "#/lib/orpc.ts";
import { can } from "#/lib/session.ts";
import { Button } from "#/ui/button.tsx";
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

type Page = Awaited<ReturnType<typeof client.document.get>>;

function DocumentPage() {
  const { documentId } = Route.useParams();
  const page = useQuery(orpc.document.get.queryOptions({ input: { id: documentId } }));
  const link = useQuery({
    ...orpc.document.link.queryOptions({ input: { id: documentId } }),
    // A fresh link whenever the document changes, so the preview shows what it is now.
    queryKey: ["document-link", documentId, page.data?.updatedAt.toISOString()],
  });
  if (!page.data) {
    return null;
  }
  const doc = page.data;
  const src = link.data ? `${link.data.path}?at=${doc.updatedAt.getTime()}` : undefined;

  return (
    <>
      <Link
        to="/documents"
        className="btn btn-glass btn-small w-fit gap-1.5 pr-4 pl-3 text-ink no-underline"
      >
        <Icon name="back" size={16} />
        Documents
      </Link>

      <header className="flex flex-wrap items-center gap-3">
        <div className="flex min-w-0 flex-col gap-1">
          <span className="text-sm font-semibold text-muted">
            {kindLabel(doc.kind)}
            {doc.company && (
              <>
                {" "}
                · <ClientLink company={doc.company} />
              </>
            )}
            {doc.programme && ` · ${doc.programme.name}`}
            {doc.template && ` · ${doc.template.name} v${doc.template.version}`}
          </span>
          <h1 className="m-0 text-[34px] leading-tight font-bold tracking-[-0.03em] [overflow-wrap:anywhere]">
            {doc.title}
          </h1>
        </div>
        <div className="ml-1 flex items-center gap-3 self-end pb-1.5">
          <DocumentStatusPill status={doc.status} />
          <ReviewFlagBadge flag={doc.review} />
        </div>
        <LiveBadge />
      </header>

      <Actions doc={doc} />

      <div className="grid items-start gap-5 xl:grid-cols-[minmax(0,1fr)_minmax(0,1fr)]">
        <div className="flex min-w-0 flex-col gap-5">
          {doc.template && <FillForm key={doc.updatedAt.toISOString()} doc={doc} />}
          {!doc.template && <StandaloneProgramme key={doc.updatedAt.toISOString()} doc={doc} />}
          <Checklist doc={doc} />
          <Signers doc={doc} />
          <Review doc={doc} />
          <Trail doc={doc} />
        </div>
        <div className="flex min-w-0 flex-col gap-3 xl:sticky xl:top-4">
          <div className="flex items-center gap-3 px-2">
            <h2 className="m-0 mr-auto text-[20px] font-bold tracking-[-0.02em]">
              {doc.status === "draft" || doc.status === "in_review" ? "Preview" : "PDF"}
            </h2>
            {src && (
              <a href={src} target="_blank" rel="noreferrer" className="btn btn-glass btn-small">
                Open
              </a>
            )}
          </div>
          <PdfFrame path={src} title={`${doc.title} PDF`} />
        </div>
      </div>
    </>
  );
}

/** What can be done with it now, by the caller's permissions and its status. */
function Actions({ doc }: { doc: Page }) {
  const queryClient = useQueryClient();
  const navigate = useNavigate();
  const [mode, setMode] = useState<null | "sign" | "void">(null);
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
            disabled={doc.review === "red" || missing.length > 0}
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
        {doc.can.signForAgency && mode !== "sign" && (
          <button type="button" className="btn btn-accent" onClick={() => setMode("sign")}>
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
        {doc.can.void && mode !== "void" && (
          <button type="button" className="btn btn-glass" onClick={() => setMode("void")}>
            Void
          </button>
        )}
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
      {doc.can.send && missing.length > 0 && (
        <p className="m-0 text-[14px] text-muted">
          To send it, fill in {missing.map((one) => one.label).join(", ")}.
        </p>
      )}
      {doc.can.send && doc.review === "red" && (
        <p className="m-0 text-[14px] font-semibold text-accent-ink">
          The review flagged this red: fix it and flag it again before sending.
        </p>
      )}
      {mode === "sign" && (
        <SignForm
          title="Sign for the agency"
          onCancel={() => setMode(null)}
          onSign={(typedName) =>
            run(async () => {
              await client.document.sign({ id: doc.id, typedName, consent: true });
              setMode(null);
            }, "Could not sign it.")
          }
        />
      )}
      {mode === "void" && (
        <VoidForm
          onCancel={() => setMode(null)}
          onVoid={(reason) =>
            run(async () => {
              await client.document.void({ id: doc.id, reason });
              setMode(null);
            }, "Could not void it.")
          }
        />
      )}
      {error && (
        <p role="alert" className="field-error m-0">
          {error}
        </p>
      )}
      {doc.status === "executed" && doc.executedSha256 && (
        <p className="m-0 flex flex-wrap items-center gap-2 text-[14px] text-muted">
          <Icon name="check" size={15} color="#1E7A4F" />
          Executed {doc.executedAt && formatWhen(doc.executedAt)} and locked. SHA-256{" "}
          <Hash value={doc.executedSha256} />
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

function Card({
  title,
  children,
  aside,
}: {
  title: string;
  children: ReactNode;
  aside?: ReactNode;
}) {
  return (
    <section aria-label={title} className="glass glass-card flex flex-col gap-4 p-6">
      <div className="flex flex-wrap items-center gap-3">
        <h2 className="m-0 mr-auto text-[20px] font-bold tracking-[-0.02em]">{title}</h2>
        {aside}
      </div>
      {children}
    </section>
  );
}

function StandaloneProgramme({ doc }: { doc: Page }) {
  const queryClient = useQueryClient();
  const programmes = useProgrammes(doc.can.edit && !doc.project ? doc.company?.id : null);
  const [selection, setSelection] = useState(doc.programmeId);
  const [error, setError] = useState<string | null>(null);
  if (!doc.can.edit || doc.project || !programmes.data?.programmes.length) {
    return null;
  }
  return (
    <Card title="Programme">
      <ProgrammeField
        programmes={programmes.data.programmes}
        value={selection}
        onChange={setSelection}
      />
      {error && (
        <p role="alert" className="field-error m-0">
          {error}
        </p>
      )}
      <div className="flex justify-end">
        <SubmitButton
          disabled={selection === doc.programmeId}
          className="btn btn-glass"
          onSubmit={async () => {
            setError(null);
            try {
              await client.document.update({ id: doc.id, programmeId: selection });
              await queryClient.invalidateQueries();
            } catch (error_) {
              setError(error_ instanceof Error ? error_.message : "Could not save the programme.");
            }
          }}
        >
          Save programme
        </SubmitButton>
      </div>
    </Card>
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
    <Card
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
          <FieldLabel className="label">Expires (optional)</FieldLabel>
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
    </Card>
  );
}

/** The country rules' add-ons for its parties (starter pack, not legal advice). */
function Checklist({ doc }: { doc: Page }) {
  if (doc.checklist.length === 0) {
    return null;
  }
  return (
    <Card title="Country checklist">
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
    </Card>
  );
}

function Signers({ doc }: { doc: Page }) {
  const { me } = Route.useRouteContext();
  const [editing, setEditing] = useState(false);
  const maySelect =
    doc.can.edit &&
    can(me, "contact.view.all") &&
    (doc.company || doc.signersList.some((one) => one.side === "party" && one.companyId));
  return (
    <Card
      title="Who signs"
      aside={
        maySelect && (
          <Button tone="quiet" icon="people" onClick={() => setEditing(true)}>
            Choose contact signers
          </Button>
        )
      }
    >
      <ul className="m-0 flex list-none flex-col gap-0 p-0">
        {doc.signersList.map((one, index) => (
          <li
            key={one.id}
            className={`flex flex-wrap items-center gap-3 py-3 ${index === 0 ? "" : "border-t border-line"}`}
          >
            <span className="flex min-w-0 flex-1 flex-col">
              <span className="text-[15px] font-semibold">
                {one.name ||
                  (one.side === "agency" ? "Someone who signs for the agency" : "Their signatory")}
              </span>
              <span className="text-[13px] text-muted">
                {one.side === "agency"
                  ? "For the agency"
                  : `For ${doc.parties.find((party) => party.id === one.companyId)?.name ?? "the party"}`}
                {one.title && ` · ${one.title}`}
              </span>
            </span>
            {one.signature ? (
              <span className="flex flex-col items-end text-right text-[13px]">
                <span className="font-serif text-[16px] italic">{one.signature.typedName}</span>
                <span className="text-muted">
                  {one.signature.method === "scan" ? "On paper" : "Signed"}{" "}
                  {formatWhen(one.signature.signedAt)}
                  {one.signature.ip && ` · ${one.signature.ip}`}
                </span>
              </span>
            ) : (
              <span className="text-[13px] text-muted">
                {doc.status === "sent" || doc.status === "partly_signed" ? "Waiting" : "Not yet"}
              </span>
            )}
          </li>
        ))}
      </ul>
      {maySelect && editing && <ContactSigners doc={doc} onClose={() => setEditing(false)} />}
    </Card>
  );
}

function ContactSigners({ doc, onClose }: { doc: Page; onClose: () => void }) {
  const queryClient = useQueryClient();
  const [replacements, setReplacements] = useState<Record<string, string>>({});
  const [addedContactId, setAddedContactId] = useState("");
  const partySigners = doc.signersList.filter((one) => one.side === "party" && one.companyId);
  const changed = Boolean(addedContactId || Object.values(replacements).some(Boolean));

  return (
    <FormDialog
      title="Choose contact signers"
      sub="A contact needs portal signing access to sign."
      submit="Save signers"
      busy={!changed}
      onClose={onClose}
      onSubmit={async () => {
        const signers: Parameters<typeof client.document.setSigners>[0]["signers"] = doc.signersList
          .filter((one) => replacements[one.id] !== "remove")
          .map((one) => {
            const replacement = replacements[one.id];
            if (replacement) {
              return { side: one.side, companyId: one.companyId, contactId: replacement };
            }
            return {
              side: one.side,
              companyId: one.companyId,
              contactId: one.contactId,
              membershipId: one.membershipId,
              name: one.name,
              email: one.email,
              title: one.title,
            };
          });
        if (doc.company && addedContactId) {
          signers.push({ side: "party", companyId: doc.company.id, contactId: addedContactId });
        }
        if (signers.length === 0) {
          return "Keep at least one signer.";
        }
        const assigned = signers.flatMap((one) => (one.contactId ? [one.contactId] : []));
        if (new Set(assigned).size !== assigned.length) {
          return "Choose a different contact for each signer.";
        }
        await client.document.setSigners({ id: doc.id, signers });
        await queryClient.invalidateQueries({ queryKey: orpc.document.key() });
        toast("Signers saved");
        onClose();
        return null;
      }}
    >
      {partySigners.map((one) => (
        <SignerContactChoice
          key={one.id}
          companyId={one.companyId!}
          label={`For ${doc.parties.find((party) => party.id === one.companyId)?.name ?? "the party"}`}
          removable
          placeholder={one.name ? `Keep ${one.name}` : "Keep current signer"}
          value={replacements[one.id] ?? ""}
          onChange={(value) => setReplacements((old) => ({ ...old, [one.id]: value }))}
        />
      ))}
      {doc.company && doc.signersList.length < 20 && (
        <SignerContactChoice
          companyId={doc.company.id}
          label={`Add signer for ${doc.company.name}`}
          placeholder="Choose a contact"
          value={addedContactId}
          onChange={setAddedContactId}
        />
      )}
    </FormDialog>
  );
}

function SignerContactChoice({
  companyId,
  label,
  placeholder,
  removable = false,
  value,
  onChange,
}: {
  companyId: string;
  label: string;
  placeholder: string;
  removable?: boolean;
  value: string;
  onChange: (value: string) => void;
}) {
  const contacts = useQuery(orpc.contact.list.queryOptions({ input: { companyId } }));
  const options = (contacts.data ?? []).filter((one) => one.email);

  return (
    <label className="flex min-w-0 flex-col gap-1.5 text-sm text-muted">
      {label}
      <select
        className="bw-input"
        value={value}
        onChange={(event) => onChange(event.target.value)}
        disabled={!options.length && !removable}
      >
        <option value="">{placeholder}</option>
        {options.map((one) => (
          <option key={one.id} value={one.id}>
            {one.name}
            {one.email && ` · ${one.email}`}
          </option>
        ))}
        {removable && <option value="remove">Remove this signer</option>}
      </select>
      {!options.length && (
        <span className="text-xs text-faint">
          {contacts.isPending
            ? "Loading contacts…"
            : contacts.isError
              ? "Couldn’t load contacts."
              : "No contacts with an email address at this company yet."}
        </span>
      )}
    </label>
  );
}

/** The review flag, set by a person, and the comments, which an AI agent may write. */
function Review({ doc }: { doc: Page }) {
  const queryClient = useQueryClient();
  const [body, setBody] = useState("");
  const [flag, setFlag] = useState<ReviewFlag | "">("");
  return (
    <Card
      title="Review"
      aside={
        doc.review && (
          <span className="text-[13px] text-muted">
            <ReviewFlagBadge flag={doc.review} />
            {doc.reviewedBy && ` by ${doc.reviewedBy}`}
          </span>
        )
      }
    >
      {doc.comments.length === 0 ? (
        <p className="m-0 text-[15px] text-muted">No comments yet.</p>
      ) : (
        <ul className="m-0 flex list-none flex-col gap-3 p-0">
          {doc.comments.map((one) => (
            <li key={one.id} className="rounded-[20px] bg-[rgb(255_255_255/0.6)] px-4 py-3">
              <span className="flex flex-wrap items-center gap-2 text-[13px] text-muted">
                <span className="font-semibold text-ink">{one.author}</span>
                {one.byAgent && (
                  <span className="rounded-full bg-[rgb(20_20_22/0.07)] px-2 py-0.5 text-[11px] font-semibold">
                    AI agent
                  </span>
                )}
                <ReviewFlagBadge flag={one.flag} />
                <span>{formatWhen(one.createdAt)}</span>
              </span>
              <p className="mt-1 mb-0 text-[15px] whitespace-pre-wrap">{one.body}</p>
            </li>
          ))}
        </ul>
      )}
      {(doc.can.review || doc.can.edit) && (
        <form className="flex flex-col gap-3" onSubmit={(event) => event.preventDefault()}>
          <Textarea
            aria-label="Comment"
            rows={3}
            value={body}
            onValueChange={(next) => setBody(next)}
            placeholder="What should change before it goes out?"
            className="control !h-auto min-h-[88px] resize-y py-3"
          />
          <div className="flex flex-wrap items-center gap-2">
            {doc.can.review &&
              REVIEW_FLAGS.map((one) => (
                <button
                  key={one}
                  type="button"
                  aria-pressed={flag === one}
                  onClick={() => setFlag(flag === one ? "" : one)}
                  className={`btn btn-small capitalize ${flag === one ? "btn-ink" : "btn-glass"}`}
                >
                  {one}
                </button>
              ))}
            <span className="flex-1" />
            <SubmitButton
              className="btn btn-ink btn-small"
              disabled={!body.trim() && !flag}
              onSubmit={async () => {
                if (flag && doc.can.review) {
                  await client.document.review({
                    id: doc.id,
                    flag,
                    comment: body.trim() || undefined,
                  });
                } else {
                  await client.document.comment({ id: doc.id, body: body.trim() });
                }
                setBody("");
                setFlag("");
                await queryClient.invalidateQueries();
              }}
            >
              {flag ? "Flag it" : "Comment"}
            </SubmitButton>
          </div>
        </form>
      )}
    </Card>
  );
}

const EVENT_WORDS = {
  created: "Drafted",
  changed: "Changed",
  review_requested: "Sent for review",
  reviewed: "Reviewed",
  sent: "Sent for signing",
  withdrawn: "Withdrawn to draft",
  viewed: "Opened in the portal",
  signed: "Signed",
  executed: "Executed and locked",
  superseded: "Superseded",
  voided: "Voided",
  expired: "Expired",
};

const eventWord = (type: string) =>
  Object.entries(EVENT_WORDS).find(([key]) => key === type)?.[1] ?? type;

/** The legal audit trail and the frozen versions with their hashes. */
function Trail({ doc }: { doc: Page }) {
  return (
    <Card title="History">
      {doc.versions.length > 0 && (
        <div className="flex flex-col gap-2">
          <span className="label">Versions</span>
          <ul className="m-0 flex list-none flex-col gap-2 p-0">
            {doc.versions.map((one) => (
              <li key={one.id} className="flex flex-wrap items-center gap-2 text-[14px]">
                <span className="font-semibold tabular-nums">v{one.number}</span>
                <span className="text-muted">
                  {
                    {
                      rendered: "Sent for signing",
                      uploaded: "Uploaded",
                      signed_scan: "Signed scan",
                      executed: "Executed",
                    }[one.kind]
                  }
                </span>
                <span className="truncate text-muted">{one.fileName}</span>
                <Hash value={one.sha256} />
              </li>
            ))}
          </ul>
        </div>
      )}
      <ol className="m-0 flex list-none flex-col gap-2 p-0">
        {doc.events.map((one) => (
          <li key={one.id} className="flex flex-wrap items-baseline gap-x-2 text-[14px]">
            <span className="font-semibold">{eventWord(one.type)}</span>
            <span className="text-muted">
              {one.by ?? "Basewyse"} · {formatWhen(one.createdAt)}
              {one.ip && ` · ${one.ip}`}
            </span>
          </li>
        ))}
      </ol>
      {doc.expiresOn && (
        <p className="m-0 text-[13px] text-muted">Expires {formatDay(doc.expiresOn)}</p>
      )}
    </Card>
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
