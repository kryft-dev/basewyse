// Leads, their qualification checks, the outreach log and lead briefs (CONTEXT.md: Lead,
// Outreach log, Lead brief). Nothing here sends anything: outreach is written by people outside
// Basewyse and logged here with proof.
import { Field, FieldLabel } from "@ui-sdk/react/field";
import { Input } from "@ui-sdk/react/input";
import { Menu, MenuContent, MenuRadioGroup, MenuRadioItem, MenuTrigger } from "@ui-sdk/react/menu";
import { useQuery, useQueryClient } from "@tanstack/react-query";
import { Link } from "@tanstack/react-router";
import { useState } from "react";
import type { ReactNode } from "react";

import type { ApiClient } from "@basewyse/api/client";

import { client, orpc } from "#/lib/orpc.ts";

import { initials } from "./deals.tsx";
import { Icon } from "./icons.tsx";
import { SubmitButton } from "./submit-button.tsx";

export type Lead = Awaited<ReturnType<ApiClient["lead"]["list"]>>[number];
export type LeadPage = Awaited<ReturnType<ApiClient["lead"]["get"]>>;
export type Touch = Awaited<ReturnType<ApiClient["outreach"]["list"]>>[number];
export type Brief = Awaited<ReturnType<ApiClient["brief"]["list"]>>[number];

export const CHANNELS = [
  { key: "email", label: "Email" },
  { key: "linkedin", label: "LinkedIn DM" },
  { key: "platform", label: "Platform message" },
  { key: "social", label: "Other social DM" },
  { key: "call", label: "Call" },
  { key: "meeting", label: "Meeting" },
  { key: "other", label: "Other" },
] as const satisfies ReadonlyArray<{ key: Touch["channel"]; label: string }>;
export const channelWords: Record<Touch["channel"], string> = {
  email: "Email",
  linkedin: "LinkedIn DM",
  platform: "Platform message",
  social: "Other social DM",
  call: "Call",
  meeting: "Meeting",
  other: "Other",
};

const whenFormat = new Intl.DateTimeFormat(undefined, {
  day: "numeric",
  month: "short",
  hour: "2-digit",
  minute: "2-digit",
});
export const when = (date: Date) => whenFormat.format(date);

const statusWords = { open: "Open", disqualified: "Set aside", converted: "Deal" } as const;
const statusTones = {
  open: "bg-[rgb(var(--bw-fg-rgb)/0.07)] text-ink",
  disqualified: "bg-[rgb(var(--bw-fg-rgb)/0.07)] text-muted",
  converted: "bg-[rgb(var(--bw-good-rgb)/0.14)] text-good",
} as const;

export function LeadStatus({ lead }: { lead: Pick<Lead, "status" | "qualified"> }) {
  return (
    <span
      className={`inline-flex h-6 items-center rounded-full px-2.5 text-xs font-semibold whitespace-nowrap ${lead.status === "open" && lead.qualified ? "bg-[rgb(var(--bw-fg-rgb)/0.08)] text-ink" : statusTones[lead.status]}`}
    >
      {lead.status === "open" && lead.qualified ? "Qualified" : statusWords[lead.status]}
    </span>
  );
}

function Avatar({ name }: { name: string }) {
  return (
    <span
      className="grid size-7 flex-none place-items-center rounded-full bg-ink text-[10px] font-semibold text-on-ink"
      title={name}
      role="img"
      aria-label={name}
    >
      {initials(name)}
    </span>
  );
}

// ---------------------------------------------------------------------------------------------
// The leads list

type LeadFilter = "open" | "mine" | "all";

export function LeadsPanel({
  canAdd,
  canSeeAll,
  canAssign,
}: {
  canAdd: boolean;
  canSeeAll: boolean;
  canAssign: boolean;
}) {
  const [filter, setFilter] = useState<LeadFilter>("open");
  const [adding, setAdding] = useState(false);
  const leads = useQuery(
    orpc.lead.list.queryOptions({
      input:
        filter === "open" ? { status: "open" } : filter === "mine" ? { mine: true } : undefined,
    }),
  );
  const list = leads.data ?? [];
  return (
    <section className="flex flex-col gap-4" aria-label="Leads">
      <div className="flex flex-wrap items-center gap-3">
        <div className="glass flex rounded-[16px] p-1" role="tablist" aria-label="Which leads">
          {(
            [
              ["open", "Open"],
              ...(canSeeAll ? [["mine", "Mine"] as const] : []),
              ["all", "All"],
            ] as const
          ).map(([key, label]) => (
            <button
              key={key}
              type="button"
              role="tab"
              aria-selected={filter === key}
              onClick={() => setFilter(key)}
              className={`h-9 rounded-[12px] px-4 text-sm font-semibold ${filter === key ? "bg-surface text-ink shadow-[0_2px_8px_rgb(var(--bw-fg-rgb)/0.1)]" : "text-muted"}`}
            >
              {label}
            </button>
          ))}
        </div>
        {canAdd && !adding && (
          <button type="button" className="btn btn-accent ml-auto" onClick={() => setAdding(true)}>
            <Icon name="plus" size={18} />
            New lead
          </button>
        )}
      </div>
      {adding && <NewLead canAssign={canAssign} onDone={() => setAdding(false)} />}
      {leads.isError ? (
        <p className="glass glass-card m-0 px-6 py-10 text-center text-[15px] text-muted">
          We could not load the leads. It will retry on its own.
        </p>
      ) : list.length === 0 ? (
        <div className="glass glass-card px-6 py-12 text-center">
          <p className="m-0 text-[17px] font-semibold">No leads here</p>
          <p className="mt-1.5 mb-0 text-[15px] text-muted">
            Add the people you might work for, check they qualify, and log each touch with proof.
          </p>
        </div>
      ) : (
        <ul className="glass glass-card m-0 list-none overflow-hidden p-0">
          {list.map((lead, index) => (
            <li key={lead.id} className={index > 0 ? "border-t border-line" : ""}>
              <Link
                to="/sales/leads/$leadId"
                params={{ leadId: lead.id }}
                className="grid grid-cols-[minmax(0,1fr)_auto] items-center gap-4 px-5 py-4 text-ink no-underline transition-colors hover:bg-[rgb(var(--bw-hi-rgb)/0.45)]"
              >
                <span className="flex min-w-0 flex-col gap-[3px]">
                  <span className="truncate text-xs font-semibold text-muted">
                    {[lead.source?.name, lead.country].filter(Boolean).join(" · ") || "No source"}
                  </span>
                  <span className="truncate text-[15px] font-semibold">{lead.name}</span>
                  <span className="text-[13px] text-muted" suppressHydrationWarning>
                    {lead.touchCount === 0
                      ? "No touches yet"
                      : `${lead.touchCount} ${lead.touchCount === 1 ? "touch" : "touches"} · last ${when(lead.lastTouchAt ?? lead.updatedAt)}`}
                  </span>
                </span>
                <span className="flex items-center gap-3">
                  <LeadStatus lead={lead} />
                  {lead.owner ? (
                    <Avatar name={lead.owner.name} />
                  ) : (
                    <span className="text-xs text-muted">Nobody yet</span>
                  )}
                  <Icon name="chevron" size={16} color="var(--bw-muted)" />
                </span>
              </Link>
            </li>
          ))}
        </ul>
      )}
    </section>
  );
}

function NewLead({ canAssign, onDone }: { canAssign: boolean; onDone: () => void }) {
  const queryClient = useQueryClient();
  const sources = useQuery(orpc.source.list.queryOptions()).data?.sources ?? [];
  const people = useQuery({ ...orpc.member.list.queryOptions(), enabled: canAssign });
  const [name, setName] = useState("");
  const [contactName, setContactName] = useState("");
  const [website, setWebsite] = useState("");
  const [country, setCountry] = useState("");
  const [contact, setContact] = useState("");
  const [sourceId, setSourceId] = useState("");
  const [ownerId, setOwnerId] = useState("me");
  const [error, setError] = useState<string | null>(null);
  return (
    <form
      className="glass glass-card flex flex-col gap-4 p-6"
      aria-label="New lead"
      onSubmit={(event) => event.preventDefault()}
    >
      <div className="flex items-center justify-between">
        <h2 className="m-0 text-[20px] font-bold tracking-[-0.02em]">New lead</h2>
        <button
          type="button"
          className="btn btn-glass btn-small btn-round !size-9"
          aria-label="Close"
          onClick={onDone}
        >
          <Icon name="close" size={16} />
        </button>
      </div>
      <p className="m-0 text-[13px] text-muted">
        Keep only what they share in public: a business name, a published email, a profile link.
      </p>
      <div className="grid gap-4 md:grid-cols-2">
        <TextField label="Business or person" value={name} onChange={setName} required />
        <TextField
          label="Who to write to (optional)"
          value={contactName}
          onChange={setContactName}
        />
        <TextField label="Website" value={website} onChange={setWebsite} placeholder="https://" />
        <TextField
          label="Country (two letters)"
          value={country}
          onChange={setCountry}
          placeholder="DE"
        />
        <TextField
          label="Public contact"
          value={contact}
          onChange={setContact}
          placeholder="hello@… or a profile link"
        />
        <Picker
          label="Source"
          value={sourceId}
          onChange={setSourceId}
          options={sources.map((one) => ({ value: one.id, label: one.name }))}
          empty="Where did it come from?"
        />
        {canAssign && (
          <Picker
            label="Rep"
            value={ownerId}
            onChange={setOwnerId}
            options={[
              { value: "me", label: "You" },
              { value: "nobody", label: "Nobody yet" },
              ...(people.data ?? []).map((one) => ({ value: one.id, label: one.name })),
            ]}
          />
        )}
      </div>
      {error && (
        <p role="alert" className="field-error m-0">
          {error}
        </p>
      )}
      <div className="flex justify-end">
        <SubmitButton
          className="btn btn-accent"
          onSubmit={async () => {
            setError(null);
            if (!name.trim()) {
              setError("Name the business or person.");
              return;
            }
            try {
              await client.lead.create({
                name: name.trim(),
                contactName: contactName.trim(),
                website: website.trim(),
                country: country.trim() || null,
                contact: contact.trim(),
                sourceId: sourceId || null,
                ownerId: ownerId === "me" ? undefined : ownerId === "nobody" ? null : ownerId,
              });
              await queryClient.invalidateQueries();
              onDone();
            } catch {
              setError("Could not add the lead. Check the country is two letters, then try again.");
            }
          }}
        >
          Add lead
        </SubmitButton>
      </div>
    </form>
  );
}

export function TextField({
  label,
  value,
  onChange,
  placeholder,
  required,
  type,
}: {
  label: string;
  value: string;
  onChange: (value: string) => void;
  placeholder?: string;
  required?: boolean;
  type?: string;
}) {
  return (
    <Field>
      <FieldLabel className="label">{label}</FieldLabel>
      <Input
        required={required}
        type={type}
        value={value}
        onValueChange={(next) => onChange(next)}
        placeholder={placeholder}
        className="control"
      />
    </Field>
  );
}

export function Picker({
  label,
  value,
  onChange,
  options,
  empty = "Choose…",
}: {
  label: string;
  value: string;
  onChange: (value: string) => void;
  options: ReadonlyArray<{ value: string; label: string }>;
  empty?: string;
}) {
  const id = `picker-${label.toLowerCase().replaceAll(/[^a-z]+/g, "-")}`;
  const chosen = options.find((one) => one.value === value);
  return (
    <div>
      <span className="label" id={id}>
        {label}
      </span>
      <Menu>
        <MenuTrigger
          className="control flex cursor-pointer items-center justify-between text-left"
          aria-labelledby={id}
        >
          <span className={`truncate ${chosen ? "" : "text-muted"}`}>{chosen?.label ?? empty}</span>
          <Icon name="chevron" size={16} />
        </MenuTrigger>
        <MenuContent
          side="bottom"
          align="start"
          sideOffset={8}
          collisionPadding={16}
          className="glass glass-card z-20 max-h-[320px] min-w-[220px] overflow-y-auto !bg-[var(--bw-glass-solid)] p-1.5"
        >
          <MenuRadioGroup value={value} onValueChange={(next: string) => onChange(next)}>
            {options.map((one) => (
              <MenuRadioItem closeOnSelect key={one.value} value={one.value} className="menu-item">
                {one.label}
              </MenuRadioItem>
            ))}
          </MenuRadioGroup>
        </MenuContent>
      </Menu>
    </div>
  );
}

// ---------------------------------------------------------------------------------------------
// The outreach log

/** Touches, newest first, each with its proof; corrected ones are struck through. */
export function TouchList({
  touches,
  showSubject,
}: {
  touches: ReadonlyArray<Touch>;
  showSubject?: ReactNode;
}) {
  if (touches.length === 0) {
    return (
      <p className="m-0 rounded-[16px] bg-[rgb(var(--bw-fg-rgb)/0.04)] px-5 py-6 text-center text-[15px] text-muted">
        No touches logged yet.
      </p>
    );
  }
  return (
    <ol className="m-0 flex list-none flex-col gap-2 p-0" aria-label="Outreach log">
      {touches.map((touch) => (
        <li
          key={touch.id}
          className="flex items-start gap-3 rounded-[16px] bg-[rgb(var(--bw-hi-rgb)/0.6)] px-4 py-3"
        >
          <span
            aria-hidden="true"
            className={`mt-1 grid size-7 flex-none place-items-center rounded-full ${touch.direction === "out" ? "bg-[rgb(var(--bw-fg-rgb)/0.08)] text-ink" : "bg-[rgb(var(--bw-good-rgb)/0.14)] text-good"}`}
          >
            <Icon name={touch.direction === "out" ? "send" : "inbox"} size={14} />
          </span>
          <div className="flex min-w-0 flex-1 flex-col gap-0.5">
            <span
              className={`text-[15px] font-semibold ${touch.correctedBy.length > 0 ? "text-muted line-through" : ""}`}
            >
              {channelWords[touch.channel]} · {touch.direction === "out" ? "sent" : "came in"}
              {showSubject}
            </span>
            <span className="text-[13px] text-muted" suppressHydrationWarning>
              {touch.member.name}
              {touch.byAgent ? ` (via ${touch.byAgent})` : ""} · {when(touch.happenedAt)}
              {touch.correctsId ? " · corrects an earlier touch" : ""}
            </span>
            {touch.note && (
              <span className="text-[14px] [overflow-wrap:anywhere] whitespace-pre-wrap">
                {touch.note}
              </span>
            )}
            <span className="flex flex-wrap gap-3 text-[13px]">
              {touch.proofUrl && (
                <a
                  href={touch.proofUrl}
                  target="_blank"
                  rel="noreferrer noopener"
                  className="text-ink"
                >
                  Proof link
                </a>
              )}
              {touch.proofFile && (
                <button
                  type="button"
                  className="text-ink underline"
                  onClick={() => {
                    void client.outreach.proof({ id: touch.id }).then((file) => {
                      window.open(URL.createObjectURL(file), "_blank", "noopener");
                    });
                  }}
                >
                  {touch.proofFile.name}
                </button>
              )}
            </span>
          </div>
        </li>
      ))}
    </ol>
  );
}

/** Logs a touch on a lead or deal. Corrections reference the touch they put right. */
export function LogTouch({
  subject,
  touches,
}: {
  subject: { leadId: string } | { dealId: string };
  touches: ReadonlyArray<Touch>;
}) {
  const queryClient = useQueryClient();
  const [channel, setChannel] = useState<Touch["channel"]>("email");
  const [direction, setDirection] = useState<"out" | "in">("out");
  const [proofUrl, setProofUrl] = useState("");
  const [proof, setProof] = useState<File | null>(null);
  const [note, setNote] = useState("");
  const [correctsId, setCorrectsId] = useState("");
  const [error, setError] = useState<string | null>(null);
  return (
    <form
      className="flex flex-col gap-3"
      aria-label="Log a touch"
      onSubmit={(event) => event.preventDefault()}
    >
      <div className="grid gap-3 md:grid-cols-2">
        <Picker
          label="Channel"
          value={channel}
          onChange={(next) => setChannel(CHANNELS.find((one) => one.key === next)?.key ?? "email")}
          options={CHANNELS.map((one) => ({ value: one.key, label: one.label }))}
        />
        <div>
          <span className="label" id="touch-direction">
            Which way
          </span>
          <div
            className="flex gap-1 rounded-[14px] bg-[rgb(var(--bw-fg-rgb)/0.05)] p-1"
            role="radiogroup"
            aria-labelledby="touch-direction"
          >
            {(
              [
                ["out", "We wrote"],
                ["in", "They replied"],
              ] as const
            ).map(([key, label]) => (
              <label
                key={key}
                className="flex h-10 flex-1 cursor-pointer items-center justify-center rounded-[14px] text-sm font-semibold text-muted has-[:checked]:bg-surface has-[:checked]:text-ink has-[:checked]:shadow-[0_2px_8px_rgb(var(--bw-fg-rgb)/0.1)]"
              >
                <input
                  type="radio"
                  name="touch-direction"
                  className="sr-only"
                  checked={direction === key}
                  onChange={() => setDirection(key)}
                />
                {label}
              </label>
            ))}
          </div>
        </div>
        <TextField
          label="Proof link"
          value={proofUrl}
          onChange={setProofUrl}
          placeholder="https://… the sent message or thread"
        />
        <Field>
          <FieldLabel className="label">Or a screenshot</FieldLabel>
          <input
            type="file"
            accept="image/png,image/jpeg,image/webp,application/pdf"
            className="control pt-2"
            onChange={(event) => setProof(event.target.files?.[0] ?? null)}
          />
        </Field>
      </div>
      <TextField label="Note" value={note} onChange={setNote} placeholder="What was said" />
      {touches.length > 0 && (
        <Picker
          label="Puts right an earlier touch (optional)"
          value={correctsId}
          onChange={setCorrectsId}
          empty="No, a new touch"
          options={[
            { value: "", label: "No, a new touch" },
            ...touches.map((one) => ({
              value: one.id,
              label: `${channelWords[one.channel]} · ${when(one.happenedAt)}`,
            })),
          ]}
        />
      )}
      {error && (
        <p role="alert" className="field-error m-0">
          {error}
        </p>
      )}
      <div className="flex items-center justify-between gap-3">
        <span className="text-[13px] text-muted">
          Touches are never changed or deleted: commission is worked out from them.
        </span>
        <SubmitButton
          className="btn btn-ink"
          onSubmit={async () => {
            setError(null);
            try {
              await client.outreach.log({
                ...subject,
                channel,
                direction,
                proofUrl: proofUrl.trim() || undefined,
                proof: proof ?? undefined,
                note: note.trim() || undefined,
                correctsId: correctsId || undefined,
              });
              setNote("");
              setProofUrl("");
              setProof(null);
              setCorrectsId("");
              await queryClient.invalidateQueries();
            } catch {
              setError("Could not log it. A proof link starts with https://.");
            }
          }}
        >
          Log touch
        </SubmitButton>
      </div>
    </form>
  );
}

// ---------------------------------------------------------------------------------------------
// Lead briefs in the Inbox

export function LeadBriefs({ briefs }: { briefs: ReadonlyArray<Brief> }) {
  if (briefs.length === 0) {
    return null;
  }
  return (
    <section aria-label="Lead briefs" className="flex flex-col gap-2.5">
      <h2 className="m-0 px-2 text-[17px] font-semibold">Lead briefs · {briefs.length}</h2>
      <ul className="glass glass-card m-0 list-none overflow-hidden p-0">
        {briefs.map((brief, index) => (
          <li key={brief.id} className={index > 0 ? "border-t border-line" : ""}>
            <Link
              to="/sales/leads/$leadId"
              params={{ leadId: brief.lead.id }}
              className="grid grid-cols-[12px_minmax(0,1fr)_auto] items-center gap-4 px-5 py-4 text-ink no-underline transition-colors hover:bg-[rgb(var(--bw-hi-rgb)/0.45)]"
            >
              <span
                aria-hidden="true"
                className="size-2.5 rounded-full bg-[rgb(var(--bw-fg-rgb)/0.45)]"
              />
              <span className="flex min-w-0 flex-col gap-[3px]">
                <span className="truncate text-xs font-semibold text-muted">
                  {brief.lead.name}
                  {brief.byAgent ? ` · by ${brief.byAgent}` : ` · by ${brief.writtenBy.name}`}
                </span>
                <span className="truncate text-[15px] font-semibold">{brief.summary}</span>
                <span className="text-[13px] text-muted">
                  Read it, write to them yourself, and log the touch.
                </span>
              </span>
              <Icon name="chevron" size={16} color="var(--bw-muted)" />
            </Link>
          </li>
        ))}
      </ul>
    </section>
  );
}
