import { ProgrammeField, useProgrammes } from "#/components/work/programmes.tsx";
import { Field, FieldLabel } from "@ui-sdk/react/field";
import { Input } from "@ui-sdk/react/input";
import { useQuery, useQueryClient } from "@tanstack/react-query";
import { createFileRoute, Link, useNavigate } from "@tanstack/react-router";
import { useRef, useState } from "react";

import { LiveBadge } from "#/components/app-shell.tsx";
import { DocumentStatusPill, kindLabel, ReviewFlagBadge } from "#/components/documents.tsx";
import { Icon } from "#/components/icons.tsx";
import { Choice } from "#/components/money.tsx";
import { SubmitButton } from "#/components/submit-button.tsx";
import { client, orpc } from "#/lib/orpc.ts";

export const Route = createFileRoute("/_app/documents/")({
  loader: ({ context }) =>
    context.queryClient.ensureQueryData(orpc.document.list.queryOptions({ input: {} })),
  head: () => ({ meta: [{ title: "Documents · Basewyse" }] }),
  component: DocumentsPage,
  errorComponent: NotForYou,
});

const FILTERS = [
  { value: "all", label: "All" },
  { value: "draft", label: "Drafts" },
  { value: "in_review", label: "In review" },
  { value: "open", label: "Out for signing" },
  { value: "executed", label: "Executed" },
  { value: "void", label: "Void" },
] as const;
type Filter = (typeof FILTERS)[number]["value"];

function DocumentsPage() {
  const permissions = Route.useRouteContext().me.membership?.permissions ?? [];
  const [filter, setFilter] = useState<Filter>("all");
  const [q, setQ] = useState("");
  const [adding, setAdding] = useState<null | "template" | "upload">(null);
  const status = filter === "all" ? undefined : filter === "open" ? "open" : filter;
  const list = useQuery(
    orpc.document.list.queryOptions({ input: { status, q: q.trim() || undefined } }),
  );
  const canCreate = permissions.includes("document.create");
  const shown = (list.data ?? []).filter(
    (one) => filter !== "open" || one.status === "sent" || one.status === "partly_signed",
  );

  return (
    <>
      <header className="flex flex-wrap items-center gap-3">
        <h1 className="m-0 text-[34px] font-bold tracking-[-0.03em]">Documents</h1>
        <LiveBadge />
        {canCreate && adding === null && (
          <>
            <button type="button" className="btn btn-glass" onClick={() => setAdding("upload")}>
              Upload a PDF
            </button>
            <button type="button" className="btn btn-accent" onClick={() => setAdding("template")}>
              <Icon name="plus" size={18} />
              New document
            </button>
          </>
        )}
      </header>

      {adding === "template" && (
        <NewDocument
          canManageTemplates={permissions.includes("template.manage")}
          onDone={() => setAdding(null)}
        />
      )}
      {adding === "upload" && <UploadDocument onDone={() => setAdding(null)} />}

      <section aria-label="Documents" className="flex flex-col gap-3">
        <div className="flex flex-wrap items-center gap-3">
          <div
            className="glass flex max-w-full overflow-x-auto rounded-[20px] p-1 [scrollbar-width:none]"
            role="tablist"
            aria-label="Show"
          >
            {FILTERS.map((one) => (
              <button
                key={one.value}
                type="button"
                role="tab"
                aria-selected={filter === one.value}
                onClick={() => setFilter(one.value)}
                className={`inline-flex h-8 flex-none cursor-pointer items-center rounded-[16px] border-0 px-3.5 font-[inherit] text-sm font-semibold text-ink ${filter === one.value ? "bg-white shadow-[0_2px_8px_rgb(20_20_22/0.1)]" : "bg-transparent text-muted hover:text-ink"}`}
              >
                {one.label}
              </button>
            ))}
          </div>
          <Input
            aria-label="Search documents"
            placeholder="Search by title or party"
            value={q}
            onValueChange={(next) => setQ(next)}
            className="control !h-10 max-w-[280px] flex-1"
          />
        </div>
        {list.isError ? (
          <p className="glass glass-card m-0 px-6 py-10 text-center text-[15px] text-muted">
            We could not load the documents. It will retry on its own.
          </p>
        ) : shown.length === 0 ? (
          <div className="glass glass-card px-6 py-12 text-center">
            <p className="m-0 text-[17px] font-semibold">
              {filter === "all" && !q ? "No documents yet" : "None here"}
            </p>
            <p className="mt-1.5 mb-0 text-[15px] text-muted">
              {filter === "all" && !q
                ? "Draft one from a template for a party, or upload a PDF to send or file."
                : "Try another filter."}
            </p>
          </div>
        ) : (
          <ul className="glass glass-card m-0 list-none overflow-hidden p-0">
            {shown.map((one, index) => (
              <li key={one.id} className={index === 0 ? "" : "border-t border-line"}>
                <Link
                  to="/documents/$documentId"
                  params={{ documentId: one.id }}
                  className="grid grid-cols-[minmax(0,1fr)_auto] items-center gap-x-4 gap-y-1 px-5 py-4 text-ink no-underline transition-colors hover:bg-[rgb(255_255_255/0.45)] md:grid-cols-[minmax(0,1.6fr)_minmax(0,1fr)_120px_110px_130px_16px]"
                >
                  <span className="flex min-w-0 flex-col">
                    <span className="truncate text-[15px] font-semibold">{one.title}</span>
                    <span className="truncate text-[13px] text-muted">
                      {kindLabel(one.kind)}
                      {one.template
                        ? ` · ${one.template.name} v${one.template.version}`
                        : " · Uploaded PDF"}
                    </span>
                  </span>
                  <span className="col-start-1 truncate text-[14px] text-muted md:col-start-2">
                    {one.company?.name ?? "No party"}
                    {one.deal && ` · ${one.deal.title}`}
                  </span>
                  <span className="hidden md:block">
                    <ReviewFlagBadge flag={one.review} />
                  </span>
                  <span className="col-start-1 text-[13px] text-muted tabular-nums md:col-start-4">
                    {one.status === "draft"
                      ? `${one.signers.total} to sign`
                      : one.signers.onPaper
                        ? "Signed on paper"
                        : `${one.signers.signed} of ${one.signers.total} signed`}
                  </span>
                  <span className="col-start-2 row-start-1 justify-self-end md:col-start-5">
                    <DocumentStatusPill status={one.status} />
                  </span>
                  <span className="hidden md:block">
                    <Icon name="chevron" size={16} color="var(--bw-muted)" />
                  </span>
                </Link>
              </li>
            ))}
          </ul>
        )}
      </section>
    </>
  );
}

/** The template picker: a template, a party and a title, then the fill form on its own page. */
function NewDocument({
  onDone,
  canManageTemplates,
}: {
  onDone: () => void;
  canManageTemplates: boolean;
}) {
  const queryClient = useQueryClient();
  const navigate = useNavigate();
  const templates = useQuery(orpc.template.list.queryOptions());
  const parties = useQuery(orpc.party.list.queryOptions({ input: {} }));
  const [versionId, setVersionId] = useState("");
  const [companyId, setCompanyId] = useState("");
  const [programmeId, setProgrammeId] = useState<string | null>(null);
  const programmes = useProgrammes(companyId);
  const [title, setTitle] = useState("");
  const [error, setError] = useState<string | null>(null);
  const list = templates.data?.templates ?? [];
  const chosen = list.find((one) => one.latestVersionId === versionId);
  const party = (parties.data ?? []).find((one) => one.id === companyId);
  const rules = useQuery({
    ...orpc.party.countryRules.queryOptions({ input: { country: party?.country ?? "GB" } }),
    enabled: Boolean(party?.country),
  });

  return (
    <form
      className="glass glass-card flex flex-col gap-5 p-6"
      aria-label="New document"
      onSubmit={(event) => event.preventDefault()}
    >
      <div className="flex items-center justify-between">
        <h2 className="m-0 text-[20px] font-bold tracking-[-0.02em]">New document</h2>
        <button
          type="button"
          className="btn btn-glass btn-small btn-round !size-9"
          aria-label="Close"
          onClick={onDone}
        >
          <Icon name="close" size={16} />
        </button>
      </div>

      {list.length === 0 ? (
        <div className="rounded-[var(--bw-radius-card)] bg-[rgb(20_20_22/0.04)] px-5 py-6">
          <p className="m-0 text-[16px] font-semibold">No templates yet</p>
          <p className="mt-1 mb-4 text-[14px] text-muted">
            Start with Basewyse’s starters: an MSA, a statement of work, a mutual NDA and a
            contractor agreement. They are plain, generic and not legal advice: have a lawyer read
            them first.
          </p>
          {canManageTemplates ? (
            <SubmitButton
              className="btn btn-ink"
              onSubmit={async () => {
                await client.template.addStarters({});
                await queryClient.invalidateQueries();
              }}
            >
              Add the starter templates
            </SubmitButton>
          ) : (
            <p className="m-0 text-[14px] text-muted">
              Ask someone who changes templates to add them.
            </p>
          )}
        </div>
      ) : (
        <div role="radiogroup" aria-label="Template" className="grid gap-3 md:grid-cols-2">
          {list.map((one) => {
            const selected = one.latestVersionId === versionId;
            return (
              <button
                key={one.id}
                type="button"
                role="radio"
                aria-checked={selected}
                onClick={() => {
                  setVersionId(one.latestVersionId);
                  if (!title) {
                    setTitle(one.name);
                  }
                }}
                className={`flex cursor-pointer flex-col items-start gap-1 rounded-[var(--bw-radius-card)] border-0 px-5 py-4 text-left font-[inherit] text-ink transition-shadow ${selected ? "bg-white shadow-[0_0_0_2px_var(--bw-ink),0_6px_20px_rgb(20_20_22/0.1)]" : "bg-[rgb(255_255_255/0.55)] shadow-[0_1px_3px_rgb(20_20_22/0.06)] hover:bg-white"}`}
              >
                <span className="text-[15px] font-semibold">{one.name}</span>
                <span className="text-[13px] text-muted">
                  {kindLabel(one.kind)} · version {one.latestVersion}
                </span>
                {one.description && (
                  <span className="mt-1 line-clamp-2 text-[13px] text-muted">
                    {one.description}
                  </span>
                )}
              </button>
            );
          })}
        </div>
      )}

      {list.length > 0 && (
        <div className="grid gap-4 md:grid-cols-2">
          <Choice
            label="For which party"
            id="document-party"
            value={companyId}
            placeholder={
              (parties.data ?? []).length === 0 ? "Add a company first" : "Choose a party"
            }
            options={(parties.data ?? []).map((one) => ({
              value: one.id,
              label: one.countryName ? `${one.name} · ${one.countryName}` : one.name,
            }))}
            onChange={(value) => {
              setCompanyId(value);
              setProgrammeId(null);
            }}
          />
          <Field>
            <FieldLabel className="label">Title</FieldLabel>
            <Input
              maxLength={200}
              value={title}
              onValueChange={(next) => setTitle(next)}
              placeholder={chosen?.name ?? "Such as: MSA with Oro"}
              className="control"
            />
          </Field>
        </div>
      )}

      {list.length > 0 && (
        <ProgrammeField
          programmes={programmes.data?.programmes ?? []}
          value={programmeId}
          onChange={setProgrammeId}
        />
      )}

      {party && rules.data && (
        <CountryNote
          party={party.name}
          countryName={rules.data.countryName}
          checks={rules.data.checks}
          fields={rules.data.rule?.personalFieldsRestricted ?? []}
          disclaimer={rules.data.disclaimer}
        />
      )}
      {party && !party.country && (
        <p className="m-0 text-[14px] text-muted">
          {party.name} has no country yet. Set one on the party to see what its law asks for.
        </p>
      )}

      {error && (
        <p role="alert" className="field-error m-0">
          {error}
        </p>
      )}
      {list.length > 0 && (
        <div className="flex justify-end">
          <SubmitButton
            className="btn btn-ink"
            onSubmit={async () => {
              setError(null);
              if (!versionId) {
                setError("Choose a template.");
                return;
              }
              try {
                const made = await client.document.create({
                  templateVersionId: versionId,
                  companyId: companyId || null,
                  programmeId,
                  title: title.trim() || undefined,
                });
                await queryClient.invalidateQueries();
                await navigate({
                  to: "/documents/$documentId",
                  params: { documentId: made.id },
                });
              } catch {
                setError("Could not draft it. Try again.");
              }
            }}
          >
            Draft it
          </SubmitButton>
        </div>
      )}
    </form>
  );
}

/** What a party's country asks for, shown when the party is chosen. */
export function CountryNote({
  party,
  countryName,
  checks,
  fields,
  disclaimer,
}: {
  party: string;
  countryName: string;
  checks: ReadonlyArray<{ key: string; label: string; why: string; applies: string }>;
  fields: ReadonlyArray<string>;
  disclaimer: string;
}) {
  return (
    <div className="flex flex-col gap-2 rounded-[var(--bw-radius-card)] bg-[rgb(46_110_230/0.08)] px-5 py-4">
      <p className="m-0 text-[15px] font-semibold">
        {party} is in {countryName}
      </p>
      {checks.length === 0 ? (
        <p className="m-0 text-[14px] text-muted">No add-ons in the starter pack for it.</p>
      ) : (
        <ul className="m-0 flex list-none flex-col gap-1.5 p-0 text-[14px]">
          {checks.map((one) => (
            <li key={one.key}>
              <strong>{one.label}</strong>
              {one.applies === "if_processing" && (
                <span className="text-muted"> if you handle personal data for them</span>
              )}
              <span className="block text-[13px] text-muted">{one.why}</span>
            </li>
          ))}
        </ul>
      )}
      {fields.length > 0 && (
        <p className="m-0 text-[13px] text-muted">
          Keep only in the restricted field, and only if needed: {fields.join(", ")}.
        </p>
      )}
      <p className="m-0 text-[12px] text-muted">{disclaimer}</p>
    </div>
  );
}

/** A PDF made elsewhere, added as a draft to send for signing or to file once signed. */
function UploadDocument({ onDone }: { onDone: () => void }) {
  const queryClient = useQueryClient();
  const navigate = useNavigate();
  const parties = useQuery(orpc.party.list.queryOptions({ input: {} }));
  const [companyId, setCompanyId] = useState("");
  const [programmeId, setProgrammeId] = useState<string | null>(null);
  const programmes = useProgrammes(companyId);
  const [title, setTitle] = useState("");
  const [error, setError] = useState<string | null>(null);
  const file = useRef<HTMLInputElement>(null);
  return (
    <form
      className="glass glass-card flex flex-col gap-4 p-6"
      aria-label="Upload a PDF"
      onSubmit={(event) => event.preventDefault()}
    >
      <div className="flex items-center justify-between">
        <h2 className="m-0 text-[20px] font-bold tracking-[-0.02em]">Upload a PDF</h2>
        <button
          type="button"
          className="btn btn-glass btn-small btn-round !size-9"
          aria-label="Close"
          onClick={onDone}
        >
          <Icon name="close" size={16} />
        </button>
      </div>
      <div className="grid gap-4 md:grid-cols-2">
        <Field>
          <FieldLabel className="label">Title</FieldLabel>
          <Input
            required
            maxLength={200}
            value={title}
            onValueChange={(next) => setTitle(next)}
            className="control"
          />
        </Field>
        <Choice
          label="For which party"
          id="upload-party"
          value={companyId}
          placeholder="Choose a party"
          options={(parties.data ?? []).map((one) => ({ value: one.id, label: one.name }))}
          onChange={(value) => {
            setCompanyId(value);
            setProgrammeId(null);
          }}
        />
        <ProgrammeField
          programmes={programmes.data?.programmes ?? []}
          value={programmeId}
          onChange={setProgrammeId}
        />
        <label className="md:col-span-2">
          <span className="label">PDF</span>
          <input ref={file} type="file" accept="application/pdf" className="control pt-3" />
        </label>
      </div>
      {error && (
        <p role="alert" className="field-error m-0">
          {error}
        </p>
      )}
      <div className="flex justify-end">
        <SubmitButton
          className="btn btn-ink"
          onSubmit={async () => {
            setError(null);
            const chosen = file.current?.files?.[0];
            if (!chosen || !title.trim()) {
              setError("Give it a title and choose a PDF.");
              return;
            }
            try {
              const made = await client.document.upload({
                title: title.trim(),
                file: chosen,
                companyId: companyId || null,
                programmeId,
              });
              await queryClient.invalidateQueries();
              await navigate({ to: "/documents/$documentId", params: { documentId: made.id } });
            } catch {
              setError("Could not upload it. Is it a PDF under 25 MB?");
            }
          }}
        >
          Upload
        </SubmitButton>
      </div>
    </form>
  );
}

function NotForYou() {
  return (
    <div className="glass glass-card px-6 py-14 text-center">
      <p className="m-0 text-[17px] font-semibold">Documents are not in your roles</p>
      <p className="mt-1.5 mb-0 text-[15px] text-muted">
        Ask an owner for a role that sees documents.
      </p>
    </div>
  );
}
