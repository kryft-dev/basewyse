import { Field, FieldLabel } from "@ui-sdk/react/field";
import { Input } from "@ui-sdk/react/input";
import { Textarea } from "@ui-sdk/react/textarea";
import { useQuery, useQueryClient } from "@tanstack/react-query";
import { createFileRoute } from "@tanstack/react-router";
import { useRef, useState } from "react";
import type { ReactNode } from "react";

import { LiveBadge } from "#/components/app-shell.tsx";
import { formatDay } from "#/components/deals.tsx";
import { formatWhen, Hash } from "#/components/documents.tsx";
import { Choice } from "#/components/money.tsx";
import { SubmitButton } from "#/components/submit-button.tsx";
import { client, orpc } from "#/lib/orpc.ts";

export const Route = createFileRoute("/_app/records")({
  head: () => ({ meta: [{ title: "Records · Basewyse" }] }),
  component: RecordsPage,
});

const TABS = [
  { value: "profile", label: "Legal profile", needs: "records.view" },
  { value: "files", label: "Statutory records", needs: "records.view" },
  { value: "resolutions", label: "Resolutions", needs: "records.view" },
  { value: "policies", label: "Policies", needs: null },
] as const;
type Tab = (typeof TABS)[number]["value"];

const FACT_CATEGORIES = [
  "identity",
  "address",
  "partner",
  "registration",
  "tax",
  "bank",
  "contact",
  "other",
] as const;
const today = () => new Date().toISOString().slice(0, 10);

/** A fact's value as one line: a string as it is, an address or list as its parts. */
function show(value: unknown): string {
  if (value === null || value === undefined) {
    return "";
  }
  if (typeof value === "string" || typeof value === "number" || typeof value === "boolean") {
    return String(value);
  }
  if (Array.isArray(value)) {
    return value.map(show).join("; ");
  }
  return Object.values(value).map(show).filter(Boolean).join(", ");
}

function RecordsPage() {
  const permissions = Route.useRouteContext().me.membership?.permissions ?? [];
  const manages = permissions.includes("records.manage");
  const tabs = TABS.filter((one) => !one.needs || permissions.includes(one.needs));
  const [tab, setTab] = useState<Tab>(tabs[0]?.value ?? "policies");

  return (
    <>
      <header className="flex flex-wrap items-center gap-3">
        <h1 className="m-0 text-[34px] font-bold tracking-[-0.03em]">Records</h1>
        <LiveBadge />
      </header>
      <div
        className="glass flex max-w-full self-start overflow-x-auto rounded-[16px] p-1 [scrollbar-width:none]"
        role="tablist"
        aria-label="Records"
      >
        {tabs.map((one) => (
          <button
            key={one.value}
            type="button"
            role="tab"
            aria-selected={tab === one.value}
            onClick={() => setTab(one.value)}
            className={`inline-flex h-8 flex-none cursor-pointer items-center rounded-[12px] border-0 px-3.5 font-[inherit] text-sm font-semibold text-ink ${tab === one.value ? "bg-surface shadow-[0_2px_8px_rgb(var(--bw-fg-rgb)/0.1)]" : "bg-transparent text-muted hover:text-ink"}`}
          >
            {one.label}
          </button>
        ))}
      </div>
      {tab === "profile" && <Profile manages={manages} />}
      {tab === "files" && <Files manages={manages} />}
      {tab === "resolutions" && <Resolutions manages={manages} />}
      {tab === "policies" && <Policies manages={manages} />}
    </>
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

/** The legal profile: each fact now, its history, and a form to record a new dated value. */
function Profile({ manages }: { manages: boolean }) {
  const queryClient = useQueryClient();
  const profile = useQuery(orpc.records.profile.get.queryOptions({ input: {} }));
  const [key, setKey] = useState("");
  const [category, setCategory] = useState<(typeof FACT_CATEGORIES)[number]>("other");
  const [value, setValue] = useState("");
  const [validFrom, setValidFrom] = useState(today());
  const [note, setNote] = useState("");
  const [error, setError] = useState<string | null>(null);
  const data = profile.data;
  return (
    <>
      <Card
        title="Legal profile"
        aside={
          data && (
            <span className="text-[13px] text-muted">
              As of {formatDay(data.on)}
              {data.country && ` · ${data.country}`}
            </span>
          )
        }
      >
        <p className="m-0 text-[14px] text-muted">
          The facts every template reads as company facts. A change is a new dated value: documents
          dated before it keep the old one.
        </p>
        {!data || data.current.length === 0 ? (
          <p className="m-0 text-[15px] text-muted">
            No facts yet. Start with name and registered_office.
          </p>
        ) : (
          <table className="w-full border-collapse text-[15px]">
            <thead>
              <tr className="text-left text-[13px] text-muted">
                <th className="py-2 pr-4 font-semibold">Fact</th>
                <th className="py-2 pr-4 font-semibold">Value</th>
                <th className="py-2 font-semibold">Since</th>
              </tr>
            </thead>
            <tbody>
              {data.current.map((one) => {
                const older = data.history.filter(
                  (row) => row.key === one.key && row.id !== one.id,
                );
                return (
                  <tr key={one.id} className="border-t border-line align-top">
                    <td className="py-2.5 pr-4">
                      <code className="text-[13px]">{one.key}</code>
                      <span className="block text-[12px] text-muted capitalize">
                        {one.category}
                      </span>
                    </td>
                    <td className="py-2.5 pr-4 [overflow-wrap:anywhere]">
                      {show(one.value)}
                      {older.length > 0 && (
                        <span className="block text-[12px] text-muted">
                          Before:{" "}
                          {older
                            .map(
                              (row) =>
                                `${show(row.value) || "removed"} (from ${formatDay(row.validFrom)})`,
                            )
                            .join(" · ")}
                        </span>
                      )}
                    </td>
                    <td className="py-2.5 whitespace-nowrap text-muted">
                      {formatDay(one.validFrom)}
                    </td>
                  </tr>
                );
              })}
            </tbody>
          </table>
        )}
      </Card>
      {manages && (
        <Card title="Record a fact">
          <div className="grid gap-4 md:grid-cols-2">
            <Field>
              <FieldLabel className="label">Fact</FieldLabel>
              <Input
                value={key}
                onValueChange={(next) => setKey(next)}
                placeholder="registered_office.city"
                className="control font-mono text-[14px]"
              />
            </Field>
            <Choice
              label="Kind"
              id="fact-category"
              value={category}
              options={FACT_CATEGORIES.map((one) => ({ value: one, label: one }))}
              onChange={(next) => {
                const found = FACT_CATEGORIES.find((one) => one === next);
                if (found) {
                  setCategory(found);
                }
              }}
            />
            <Field className="md:col-span-2">
              <FieldLabel className="label">
                Value (text, or JSON for an address or a list)
              </FieldLabel>
              <Textarea
                rows={2}
                value={value}
                onValueChange={(next) => setValue(next)}
                className="control !h-auto min-h-[64px] py-3"
              />
            </Field>
            <Field>
              <FieldLabel className="label">Holds from</FieldLabel>
              <Input
                type="date"
                value={validFrom}
                onValueChange={(next) => setValidFrom(next)}
                className="control"
              />
            </Field>
            <Field>
              <FieldLabel className="label">Note (optional)</FieldLabel>
              <Input value={note} onValueChange={(next) => setNote(next)} className="control" />
            </Field>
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
                const structured = /^[[{]/.test(value.trim());
                try {
                  await client.records.profile.set({
                    key: key.trim(),
                    category,
                    ...(structured ? { valueJson: value } : { value: value.trim() }),
                    validFrom,
                    note,
                  });
                  setKey("");
                  setValue("");
                  setNote("");
                  await queryClient.invalidateQueries();
                } catch (error_) {
                  setError(error_ instanceof Error ? error_.message : "Could not record it.");
                }
              }}
            >
              Record
            </SubmitButton>
          </div>
        </Card>
      )}
    </>
  );
}

/** Statutory records: files issued to the agency, under their own names, with their hashes. */
function Files({ manages }: { manages: boolean }) {
  const queryClient = useQueryClient();
  const files = useQuery(orpc.records.files.list.queryOptions({ input: { archived: false } }));
  const [title, setTitle] = useState("");
  const [authority, setAuthority] = useState("");
  const [reference, setReference] = useState("");
  const [issuedOn, setIssuedOn] = useState("");
  const picked = useRef<HTMLInputElement>(null);
  const [error, setError] = useState<string | null>(null);
  return (
    <>
      <Card title="Statutory records">
        {(files.data ?? []).length === 0 ? (
          <p className="m-0 text-[15px] text-muted">
            Certificates, filings and approvals issued to the agency go here, under the names they
            came with.
          </p>
        ) : (
          <ul className="m-0 flex list-none flex-col p-0">
            {(files.data ?? []).map((one, index) => (
              <li
                key={one.id}
                className={`flex flex-wrap items-center gap-3 py-3 ${index === 0 ? "" : "border-t border-line"}`}
              >
                <span className="flex min-w-0 flex-1 flex-col">
                  <span className="text-[15px] font-semibold">{one.title}</span>
                  <span className="text-[13px] text-muted">
                    {[one.authority, one.reference, one.issuedOn && formatDay(one.issuedOn)]
                      .filter(Boolean)
                      .join(" · ")}
                  </span>
                  <span className="text-[13px] text-muted">{one.fileName}</span>
                </span>
                <Hash value={one.sha256} />
                <button
                  type="button"
                  className="btn btn-glass btn-small"
                  onClick={() => {
                    void client.records.files.download({ id: one.id }).then((file) => {
                      const url = URL.createObjectURL(file);
                      const a = document.createElement("a");
                      a.href = url;
                      a.download = one.fileName;
                      a.click();
                      URL.revokeObjectURL(url);
                    });
                  }}
                >
                  Download
                </button>
              </li>
            ))}
          </ul>
        )}
      </Card>
      {manages && (
        <Card title="File a record">
          <div className="grid gap-4 md:grid-cols-2">
            <Field>
              <FieldLabel className="label">What it is</FieldLabel>
              <Input
                value={title}
                onValueChange={(next) => setTitle(next)}
                className="control"
                placeholder="Tax registration certificate"
              />
            </Field>
            <Field>
              <FieldLabel className="label">Issued by</FieldLabel>
              <Input
                value={authority}
                onValueChange={(next) => setAuthority(next)}
                className="control"
              />
            </Field>
            <Field>
              <FieldLabel className="label">Reference</FieldLabel>
              <Input
                value={reference}
                onValueChange={(next) => setReference(next)}
                className="control"
              />
            </Field>
            <Field>
              <FieldLabel className="label">Issued on</FieldLabel>
              <Input
                type="date"
                value={issuedOn}
                onValueChange={(next) => setIssuedOn(next)}
                className="control"
              />
            </Field>
            <label className="md:col-span-2">
              <span className="label">File</span>
              <input ref={picked} type="file" className="control pt-3" />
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
                const file = picked.current?.files?.[0];
                if (!file || !title.trim()) {
                  setError("Say what it is and choose its file.");
                  return;
                }
                await client.records.files.upload({
                  file,
                  title: title.trim(),
                  authority,
                  reference,
                  issuedOn: issuedOn || null,
                });
                setTitle("");
                await queryClient.invalidateQueries();
              }}
            >
              File it
            </SubmitButton>
          </div>
        </Card>
      )}
    </>
  );
}

function Resolutions({ manages }: { manages: boolean }) {
  const queryClient = useQueryClient();
  const list = useQuery(orpc.records.resolutions.list.queryOptions());
  const [title, setTitle] = useState("");
  const [body, setBody] = useState("");
  const [passedOn, setPassedOn] = useState(today());
  const [authorises, setAuthorises] = useState("");
  return (
    <>
      <Card title="Resolutions">
        {(list.data ?? []).length === 0 ? (
          <p className="m-0 text-[15px] text-muted">
            Numbered decisions of the partners, and what each authorises.
          </p>
        ) : (
          <ol className="m-0 flex list-none flex-col p-0">
            {(list.data ?? []).map((one, index) => (
              <li
                key={one.id}
                className={`flex gap-4 py-3 ${index === 0 ? "" : "border-t border-line"}`}
              >
                <span className="w-12 flex-none text-[15px] font-bold tabular-nums">
                  {String(one.number).padStart(3, "0")}
                </span>
                <span className="flex min-w-0 flex-col gap-0.5">
                  <span className="text-[15px] font-semibold">{one.title}</span>
                  <span className="text-[13px] text-muted">Passed {formatDay(one.passedOn)}</span>
                  {one.links.length > 0 && (
                    <span className="text-[13px]">
                      Authorises: {one.links.map((link) => link.label).join("; ")}
                    </span>
                  )}
                  {one.body && (
                    <span className="text-[14px] whitespace-pre-wrap text-muted">{one.body}</span>
                  )}
                </span>
              </li>
            ))}
          </ol>
        )}
      </Card>
      {manages && (
        <Card title="Record a resolution">
          <div className="grid gap-4 md:grid-cols-2">
            <Field>
              <FieldLabel className="label">Resolved</FieldLabel>
              <Input
                value={title}
                onValueChange={(next) => setTitle(next)}
                className="control"
                placeholder="Open a business bank account"
              />
            </Field>
            <Field>
              <FieldLabel className="label">Passed on</FieldLabel>
              <Input
                type="date"
                value={passedOn}
                onValueChange={(next) => setPassedOn(next)}
                className="control"
              />
            </Field>
            <Field className="md:col-span-2">
              <FieldLabel className="label">What it authorises</FieldLabel>
              <Input
                value={authorises}
                onValueChange={(next) => setAuthorises(next)}
                className="control"
                placeholder="Any partner may sign alone"
              />
            </Field>
            <Field className="md:col-span-2">
              <FieldLabel className="label">Text (optional)</FieldLabel>
              <Textarea
                rows={3}
                value={body}
                onValueChange={(next) => setBody(next)}
                className="control !h-auto min-h-[88px] py-3"
              />
            </Field>
          </div>
          <div className="flex justify-end">
            <SubmitButton
              className="btn btn-ink"
              disabled={!title.trim()}
              onSubmit={async () => {
                await client.records.resolutions.create({
                  title: title.trim(),
                  body,
                  passedOn,
                  links: authorises.trim() ? [{ kind: "note", note: authorises.trim() }] : [],
                });
                setTitle("");
                setBody("");
                setAuthorises("");
                await queryClient.invalidateQueries();
              }}
            >
              Record it
            </SubmitButton>
          </div>
        </Card>
      )}
    </>
  );
}

function Policies({ manages }: { manages: boolean }) {
  const queryClient = useQueryClient();
  const list = useQuery(orpc.records.policies.list.queryOptions());
  const [key, setKey] = useState("");
  const [title, setTitle] = useState("");
  const [body, setBody] = useState("");
  return (
    <>
      {(list.data ?? []).length === 0 ? (
        <Card title="Policies">
          <p className="m-0 text-[15px] text-muted">No policies yet.</p>
        </Card>
      ) : (
        (list.data ?? []).map((one) => (
          <Card
            key={one.id}
            title={one.title}
            aside={
              one.current && (
                <span className="text-[13px] text-muted">
                  Version {one.current.version} · from {formatDay(one.current.effectiveOn)}
                </span>
              )
            }
          >
            {one.current && (
              <>
                {one.current.summary && (
                  <p className="m-0 text-[15px] font-semibold">{one.current.summary}</p>
                )}
                <p className="m-0 text-[15px] leading-relaxed whitespace-pre-wrap">
                  {one.current.body}
                </p>
                <div className="flex flex-wrap items-center gap-3">
                  {one.current.acknowledged ? (
                    <span className="text-[14px] font-semibold text-good">
                      You acknowledged this version
                    </span>
                  ) : (
                    <SubmitButton
                      className="btn btn-ink btn-small"
                      onSubmit={async () => {
                        await client.records.policies.acknowledge({ versionId: one.current!.id });
                        await queryClient.invalidateQueries();
                      }}
                    >
                      I have read it and accept it
                    </SubmitButton>
                  )}
                  {one.current.acknowledgedBy.length > 0 && (
                    <span className="text-[13px] text-muted">
                      Acknowledged by{" "}
                      {one.current.acknowledgedBy
                        .map((ack) => `${ack.name} (${formatWhen(ack.at)})`)
                        .join(", ")}
                    </span>
                  )}
                </div>
              </>
            )}
          </Card>
        ))
      )}
      {manages && (
        <Card title="Publish a policy version">
          <div className="grid gap-4 md:grid-cols-2">
            <Field>
              <FieldLabel className="label">Key</FieldLabel>
              <Input
                value={key}
                onValueChange={(next) => setKey(next)}
                className="control font-mono text-[14px]"
                placeholder="security"
              />
            </Field>
            <Field>
              <FieldLabel className="label">Title</FieldLabel>
              <Input value={title} onValueChange={(next) => setTitle(next)} className="control" />
            </Field>
            <Field className="md:col-span-2">
              <FieldLabel className="label">Text</FieldLabel>
              <Textarea
                rows={5}
                value={body}
                onValueChange={(next) => setBody(next)}
                className="control !h-auto min-h-[132px] py-3"
              />
            </Field>
          </div>
          <div className="flex justify-end">
            <SubmitButton
              className="btn btn-ink"
              disabled={!key.trim() || !title.trim() || !body.trim()}
              onSubmit={async () => {
                await client.records.policies.publish({
                  key: key.trim(),
                  title: title.trim(),
                  body,
                  effectiveOn: today(),
                });
                setKey("");
                setTitle("");
                setBody("");
                await queryClient.invalidateQueries();
              }}
            >
              Publish
            </SubmitButton>
          </div>
        </Card>
      )}
    </>
  );
}
