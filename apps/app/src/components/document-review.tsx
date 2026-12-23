import { REVIEW_FLAGS } from "@basewyse/db/documents";
import type { ReviewFlag } from "@basewyse/db/documents";
import { useQueryClient } from "@tanstack/react-query";
import { Link, useRouteContext } from "@tanstack/react-router";
import { Textarea } from "@ui-sdk/react/textarea";
import { useState } from "react";
import type { ReactNode, RefObject } from "react";

import { ClientLink } from "#/components/client-link.tsx";
import { formatDay } from "#/components/deals.tsx";
import { DocumentCard, formatWhen, Hash, ReviewFlagBadge } from "#/components/documents.tsx";
import { TextField } from "#/components/finance/common.tsx";
import { Icon } from "#/components/icons.tsx";
import { SubmitButton } from "#/components/submit-button.tsx";
import type {
  DocumentPage as Page,
  DocumentVersion,
  PageAnchor,
  viewHistory,
} from "#/lib/document-reading.ts";
import { client, orpc } from "#/lib/orpc.ts";
import { can } from "#/lib/session.ts";
import { Button } from "#/ui/button.tsx";

/** Review flags belong to the document; a comment can cite a frozen page or template field. */
export function DocumentReview({
  doc,
  version,
  readingPage,
  inputRef,
  onOpenPage,
}: {
  doc: Page;
  version?: DocumentVersion;
  readingPage?: number;
  inputRef: RefObject<HTMLTextAreaElement | null>;
  onOpenPage: (anchor: PageAnchor) => void;
}) {
  const queryClient = useQueryClient();
  const [body, setBody] = useState("");
  const [target, setTarget] = useState("");
  const [page, setPage] = useState("");
  const [quote, setQuote] = useState("");
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const field = doc.fields.find((one) => `${doc.templateVersionId}:${one.key}` === target);
  const pageTarget = doc.versions.find((one) => one.id === target);
  const missingTarget = target !== "" && !pageTarget && !field;
  const refresh = () => queryClient.invalidateQueries({ queryKey: orpc.document.key() });
  return (
    <DocumentCard
      title="Review comments"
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
        <p className="m-0 text-sm text-muted">No comments yet.</p>
      ) : (
        <ul className="m-0 flex list-none flex-col gap-3 p-0">
          {doc.comments.map((one) => {
            const { anchor } = one;
            const frozen =
              anchor?.kind === "page" && doc.versions.find((item) => item.id === anchor.versionId);
            return (
              <li key={one.id} className="rounded-[20px] bg-glass-hover px-4 py-3">
                <div className="flex flex-wrap items-center gap-2 text-[13px] text-muted">
                  <span className="font-semibold text-ink">{one.author}</span>
                  {one.byAgent && <span className="font-semibold">AI agent</span>}
                  <ReviewFlagBadge flag={one.flag} />
                  <time dateTime={one.createdAt.toISOString()}>{formatWhen(one.createdAt)}</time>
                </div>
                {anchor?.kind === "page" && (
                  <div className="mt-2 flex flex-col items-start gap-1">
                    {frozen ? (
                      <Button tone="quiet" icon="document" onClick={() => onOpenPage(anchor)}>
                        v{frozen.number} · Page {anchor.page}
                      </Button>
                    ) : (
                      <span className="text-sm text-muted">
                        Page {anchor.page} · Earlier version
                      </span>
                    )}
                    {anchor.quote && (
                      <q className="text-sm text-muted [overflow-wrap:anywhere]">{anchor.quote}</q>
                    )}
                  </div>
                )}
                {anchor?.kind === "field" && (
                  <p className="mt-1 mb-0 text-sm text-muted">
                    Field ·{" "}
                    {anchor.templateVersionId === doc.templateVersionId
                      ? (doc.fields.find((item) => item.key === anchor.fieldKey)?.label ??
                        anchor.fieldKey)
                      : `${anchor.fieldKey} · Earlier template version`}
                  </p>
                )}
                <p className="mt-1 mb-0 text-[15px] whitespace-pre-wrap [overflow-wrap:anywhere]">
                  {one.body}
                </p>
              </li>
            );
          })}
        </ul>
      )}
      {doc.can.comment && (
        <form className="flex flex-col gap-3" onSubmit={(event) => event.preventDefault()}>
          <Textarea
            ref={inputRef}
            aria-label="Comment"
            rows={3}
            value={body}
            maxLength={10_000}
            onValueChange={setBody}
            placeholder="Add a review comment"
            className="control !h-auto min-h-[88px] resize-y py-3"
          />
          {(doc.versions.length > 0 || doc.fields.length > 0 || missingTarget) && (
            <label className="flex min-w-0 flex-col gap-1.5 text-sm text-muted">
              Comment on
              <select
                className="bw-input"
                value={target}
                onChange={(event) => {
                  setTarget(event.target.value);
                  setPage(String(event.target.value === version?.id ? (readingPage ?? 1) : 1));
                  setQuote("");
                  setError(null);
                }}
              >
                <option value="">Whole document</option>
                {missingTarget && (
                  <option value={target} disabled>
                    Choose a new anchor
                  </option>
                )}
                {doc.versions.map((one) => (
                  <option key={one.id} value={one.id}>
                    PDF page · v{one.number}
                  </option>
                ))}
                {doc.fields.map((one) => (
                  <option key={one.key} value={`${doc.templateVersionId}:${one.key}`}>
                    Field · {one.label}
                  </option>
                ))}
              </select>
            </label>
          )}
          {pageTarget && (
            <div key={pageTarget.id} className="grid gap-3 sm:grid-cols-[minmax(90px,130px)_1fr]">
              <label className="flex flex-col gap-1.5 text-sm text-muted">
                PDF page
                <input
                  required
                  type="number"
                  min={1}
                  step={1}
                  inputMode="numeric"
                  className="bw-input"
                  value={page}
                  onChange={(event) => setPage(event.target.value)}
                />
              </label>
              <TextField
                label="Quote (optional)"
                value={quote}
                maxLength={500}
                onChange={setQuote}
              />
            </div>
          )}
          {error && (
            <p role="alert" className="field-error m-0">
              {error}
            </p>
          )}
          <div className="flex justify-end">
            <SubmitButton
              className="btn btn-ink btn-small"
              disabled={!body.trim() || missingTarget || saving}
              onSubmit={async () => {
                setError(null);
                setSaving(true);
                try {
                  await client.document.comment({
                    id: doc.id,
                    body: body.trim(),
                    anchor: pageTarget
                      ? {
                          kind: "page",
                          versionId: pageTarget.id,
                          page: Number(page),
                          quote: quote.trim() || undefined,
                        }
                      : field && { kind: "field", fieldKey: field.key },
                  });
                  setBody("");
                  setQuote("");
                  await refresh();
                } catch (error_) {
                  setError(error_ instanceof Error ? error_.message : "Couldn’t post the comment.");
                } finally {
                  setSaving(false);
                }
              }}
            >
              Post comment
            </SubmitButton>
          </div>
        </form>
      )}
      {doc.can.review && (
        <ReviewFlagForm
          disabled={saving}
          withComment={target === "" && !!body.trim()}
          onSave={async (flag) => {
            const note = target === "" ? body.trim() : "";
            setSaving(true);
            try {
              await client.document.review({ id: doc.id, flag, comment: note || undefined });
              if (note) {
                setBody((current) => (current.trim() === note ? "" : current));
              }
              await refresh();
            } finally {
              setSaving(false);
            }
          }}
        />
      )}
    </DocumentCard>
  );
}

function ReviewFlagForm({
  disabled,
  withComment,
  onSave,
}: {
  disabled: boolean;
  withComment: boolean;
  onSave: (flag: ReviewFlag) => Promise<void>;
}) {
  const [flag, setFlag] = useState<ReviewFlag | "">("");
  const [error, setError] = useState<string | null>(null);
  return (
    <form
      className="flex flex-col gap-2 border-t border-line pt-3"
      onSubmit={(event) => event.preventDefault()}
    >
      <div className="flex flex-wrap items-center gap-2">
        <span className="text-sm text-muted">Document review flag</span>
        {REVIEW_FLAGS.map((one) => (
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
        <div className="ml-auto">
          <SubmitButton
            className="btn btn-glass btn-small"
            disabled={!flag || disabled}
            onSubmit={async () => {
              if (!flag) {
                return;
              }
              setError(null);
              try {
                await onSave(flag);
                setFlag("");
              } catch (error_) {
                setError(error_ instanceof Error ? error_.message : "Couldn’t save the flag.");
              }
            }}
          >
            {withComment ? "Save flag and comment" : "Save flag"}
          </SubmitButton>
        </div>
      </div>
      {error && (
        <p role="alert" className="field-error m-0">
          {error}
        </p>
      )}
    </form>
  );
}

export function DocumentReferences({ doc }: { doc: Page }) {
  const { me } = useRouteContext({ from: "/_app" });
  const refs: Array<ReactNode> = [];
  if (doc.company) {
    refs.push(<ClientLink company={doc.company} />);
  }
  if (doc.deal) {
    const { id, title } = doc.deal;
    refs.push(
      can(me, "deal.view.all") ? (
        <Link to="/deals/$dealId" params={{ dealId: id }}>
          {title}
        </Link>
      ) : (
        title
      ),
    );
  }
  if (doc.project) {
    const { id, name } = doc.project;
    refs.push(
      can(me, "project.view.all") ? (
        <Link to="/projects/$projectId" params={{ projectId: id }}>
          {name}
        </Link>
      ) : (
        name
      ),
    );
  }
  if (doc.programme) {
    refs.push(doc.programme.name);
  }
  if (doc.invoice) {
    const { id, number } = doc.invoice;
    const label = number === null ? "Draft invoice" : `Invoice #${number}`;
    refs.push(
      can(me, "invoice.view.all") ? (
        <Link to="/finance/invoices/$invoiceId" params={{ invoiceId: id }}>
          {label}
        </Link>
      ) : (
        label
      ),
    );
  }
  if (doc.template) {
    refs.push(`${doc.template.name} · Template v${doc.template.version}`);
  }
  if (doc.amends) {
    refs.push(
      <>
        Amends{" "}
        <Link to="/documents/$documentId" params={{ documentId: doc.amends.id }}>
          {doc.amends.title}
        </Link>
      </>,
    );
  }
  if (doc.supersedes) {
    refs.push(
      <>
        Supersedes{" "}
        <Link to="/documents/$documentId" params={{ documentId: doc.supersedes.id }}>
          {doc.supersedes.title}
        </Link>
      </>,
    );
  }
  return (
    refs.length > 0 && (
      <DocumentCard title="References">
        <ul className="m-0 flex list-none flex-wrap gap-2 p-0">
          {refs.map((one, index) => (
            <li
              key={index}
              className="rounded-xl bg-glass-hover px-3 py-1 text-sm [overflow-wrap:anywhere]"
            >
              {one}
            </li>
          ))}
        </ul>
      </DocumentCard>
    )
  );
}

export function DocumentViewHistory({
  doc,
  history,
}: {
  doc: Page;
  history: ReturnType<typeof viewHistory>;
}) {
  return (
    <DocumentCard title="View history">
      {history.length === 0 ? (
        <p className="m-0 text-sm text-muted">No portal views yet.</p>
      ) : (
        <ol className="m-0 flex list-none flex-col gap-2 p-0">
          {history.map((event) => {
            const version = doc.versions.find((one) => one.id === event.versionId);
            return (
              <li key={event.id} className="flex flex-wrap items-baseline gap-x-2 text-sm">
                <span className="font-semibold">{event.by ?? "Portal member"}</span>
                {version && (
                  <span className="rounded-lg bg-glass-hover px-1.5 font-mono text-xs text-muted">
                    v{version.number}
                  </span>
                )}
                <time
                  className="font-mono text-xs text-muted"
                  dateTime={event.createdAt.toISOString()}
                >
                  {formatWhen(event.createdAt)}
                </time>
              </li>
            );
          })}
        </ol>
      )}
    </DocumentCard>
  );
}

const EVENT_WORDS = new Map(
  Object.entries({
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
    reminder_queued: "Signing reminders queued",
    reminder_sent: "Signing reminder sent",
    reminder_skipped: "Signing reminder skipped",
    reminder_failed: "Signing reminder failed",
    reminder_unconfirmed: "Signing reminder delivery unconfirmed",
  }),
);

export function DocumentAuditTrail({ doc }: { doc: Page }) {
  return (
    <DocumentCard title="Audit trail">
      {doc.expiresOn && (
        <p className="m-0 text-sm text-muted">
          Scheduled expiry {formatDay(doc.expiresOn)} at end of day UTC
        </p>
      )}
      <ol className="m-0 flex list-none flex-col gap-2 p-0">
        {doc.events.map((one) => {
          const version = doc.versions.find((item) => item.id === one.detail.version);
          const word =
            one.type === "expired" && one.detail.automatic === true
              ? "Expired automatically"
              : (EVENT_WORDS.get(one.type) ?? "Document updated");
          return (
            <li key={one.id} className="flex flex-wrap items-baseline gap-x-2 text-sm">
              <span className="font-semibold">{word}</span>
              <span className="text-muted">
                {one.by ?? "Basewyse"}
                {version && ` · v${version.number}`}
              </span>
              <time className="font-mono text-xs text-muted" dateTime={one.createdAt.toISOString()}>
                {formatWhen(one.createdAt)}
              </time>
              {one.ip && <span className="font-mono text-xs text-muted">{one.ip}</span>}
            </li>
          );
        })}
      </ol>
      {doc.executedSha256 && (
        <p className="m-0 flex flex-wrap items-center gap-2 text-sm text-muted">
          <Icon name="check" size={15} color="#1E7A4F" />
          {doc.signers.onPaper ? "Signed scan sealed" : "Sealed on last signature"}
          {doc.executedAt && (
            <time dateTime={doc.executedAt.toISOString()}>{formatWhen(doc.executedAt)}</time>
          )}
          <Hash value={doc.executedSha256} />
        </p>
      )}
    </DocumentCard>
  );
}
