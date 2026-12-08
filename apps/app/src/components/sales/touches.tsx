// Outreach touches (CONTEXT.md, Outreach log): one muted line each in a deal's or lead's activity
// and in the outreach log, and the dialog that logs one. A touch is never changed or deleted: a
// mistake is put right by logging a new touch that corrects it.
import { useQueryClient } from "@tanstack/react-query";
import { useState } from "react";
import type { ReactNode } from "react";

import { ChoiceField, FormDialog, TextField } from "#/components/finance/common.tsx";
import { age } from "#/lib/format.ts";
import { client, orpc } from "#/lib/orpc.ts";
import { Glyph } from "#/ui/icons.tsx";
import { AgentChip, Avatar } from "#/ui/people.tsx";
import { toast } from "#/ui/toast.tsx";

export type Touch = Awaited<ReturnType<typeof client.outreach.list>>[number];
type Channel = Touch["channel"];

export const channelWords: Record<Channel, string> = {
  email: "email",
  linkedin: "LinkedIn",
  platform: "platform message",
  social: "social DM",
  call: "call",
  meeting: "meeting",
  other: "other",
};

/** Every channel, in the order the log dialog offers them. */
export const CHANNELS: ReadonlyArray<Channel> = [
  "email",
  "linkedin",
  "platform",
  "social",
  "call",
  "meeting",
  "other",
];

const WHEN = new Intl.DateTimeFormat("en-GB", {
  day: "numeric",
  month: "short",
  hour: "2-digit",
  minute: "2-digit",
});
/** "6 Dec, 14:30", for a title. */
export const whenText = (date: Date) => WHEN.format(date);

/** What a touch was, in words: "wrote by email", "heard back on LinkedIn". */
export const touchWords = (touch: Touch) =>
  `${touch.direction === "out" ? "wrote" : "heard back"} · ${channelWords[touch.channel]}`;

/** Opens a touch's proof file in a new tab. */
export function openProof(touch: Touch) {
  void client.outreach.proof({ id: touch.id }).then(
    (file) => window.open(URL.createObjectURL(file), "_blank", "noopener"),
    () => toast({ message: "Couldn't open the proof.", tone: "bad" }),
  );
}

/** One touch as an activity line: who, which way and how, the note, and its proof. */
export function TouchLine({ touch, subject }: { touch: Touch; subject?: ReactNode }) {
  const corrected = touch.correctedBy.length > 0;
  return (
    <li className="flex items-start gap-2.5 py-1.5 text-sm text-muted">
      <span className="mt-px flex-none">
        {touch.byAgent ? (
          <AgentChip name={touch.byAgent} bare />
        ) : (
          <Avatar name={touch.member.name} size="sm" title={false} />
        )}
      </span>
      <span className={`min-w-0 flex-1 ${corrected ? "line-through opacity-70" : ""}`}>
        <b className="font-medium text-ink">{touch.member.name}</b>{" "}
        <span className="inline-flex align-[-1px]">
          <Glyph name={touch.direction === "out" ? "arrowUp" : "arrowDown"} size={12} />
        </span>{" "}
        {touchWords(touch)}
        {subject && <> · {subject}</>}
        {touch.correctsId && " · puts right an earlier touch"}
        {touch.note && (
          <span className="mt-0.5 block whitespace-pre-wrap text-ink [overflow-wrap:anywhere]">
            {touch.note}
          </span>
        )}
        {(touch.proofUrl || touch.proofFile) && (
          <span className="mt-0.5 flex flex-wrap gap-3">
            {touch.proofUrl && (
              <a
                href={touch.proofUrl}
                target="_blank"
                rel="noreferrer noopener"
                className="text-ink underline-offset-2 hover:underline"
              >
                Proof link
              </a>
            )}
            {touch.proofFile && (
              <button
                type="button"
                className="cursor-pointer border-0 bg-transparent p-0 font-[inherit] text-ink underline-offset-2 hover:underline"
                onClick={() => openProof(touch)}
              >
                {touch.proofFile.name}
              </button>
            )}
          </span>
        )}
      </span>
      <span
        className="flex-none text-xs text-faint tabular-nums"
        title={whenText(touch.happenedAt)}
        suppressHydrationWarning
      >
        {age(touch.happenedAt)}
      </span>
    </li>
  );
}

/** Logs a touch on a lead or a deal, optionally putting right an earlier one. */
export function LogTouchDialog({
  subject,
  name,
  touches,
  onClose,
}: {
  subject: { leadId: string } | { dealId: string };
  /** "Tidewell Foods": what it is logged on, for the dialog's line. */
  name: string;
  /** Earlier touches a new one may put right. */
  touches: ReadonlyArray<Touch>;
  onClose: () => void;
}) {
  const queryClient = useQueryClient();
  const [channel, setChannel] = useState<Channel>("email");
  const [direction, setDirection] = useState<"out" | "in">("out");
  const [note, setNote] = useState("");
  const [proofUrl, setProofUrl] = useState("");
  const [proof, setProof] = useState<File | null>(null);
  const [correctsId, setCorrectsId] = useState<string>("none");
  return (
    <FormDialog
      title="Log a touch"
      sub={`${name}. Touches are never changed or deleted: commission is worked out from them.`}
      submit="Log touch"
      onClose={onClose}
      onSubmit={async () => {
        if (proofUrl.trim() && !/^https?:\/\//.test(proofUrl.trim())) {
          return "A proof link starts with https://.";
        }
        await client.outreach.log({
          ...subject,
          channel,
          direction,
          note: note.trim() || undefined,
          proofUrl: proofUrl.trim() || undefined,
          proof: proof ?? undefined,
          correctsId: correctsId === "none" ? undefined : correctsId,
        });
        for (const queryKey of [
          orpc.outreach.key(),
          orpc.deal.key(),
          orpc.lead.key(),
          orpc.sales.key(),
        ]) {
          void queryClient.invalidateQueries({ queryKey });
        }
        toast(`Touch logged on ${name}`);
        onClose();
        return null;
      }}
    >
      <div className="grid grid-cols-2 gap-3">
        <ChoiceField
          label="Which way"
          value={direction}
          options={[
            { value: "out", label: "We wrote", icon: <Glyph name="arrowUp" size={14} /> },
            { value: "in", label: "They replied", icon: <Glyph name="arrowDown" size={14} /> },
          ]}
          onChange={setDirection}
        />
        <ChoiceField
          label="Channel"
          value={channel}
          options={CHANNELS.map((one) => ({
            value: one,
            label: channelWords[one].replace(/^./, (first) => first.toUpperCase()),
          }))}
          onChange={setChannel}
        />
      </div>
      <TextField label="What was said" value={note} onChange={setNote} maxLength={5000} />
      <TextField
        label="Proof link"
        value={proofUrl}
        onChange={setProofUrl}
        placeholder="https://… the sent message or thread"
      />
      <label className="flex min-w-0 flex-col gap-1.5 text-sm text-muted">
        Or a screenshot or PDF
        <input
          type="file"
          accept="image/png,image/jpeg,image/webp,application/pdf"
          className="bw-input pt-1.5"
          onChange={(event) => setProof(event.target.files?.[0] ?? null)}
        />
      </label>
      {touches.length > 0 && (
        <ChoiceField
          label="Puts right an earlier touch"
          value={correctsId}
          options={[
            { value: "none", label: "No, a new touch" },
            ...touches.map((one) => ({
              value: one.id,
              label: `${touchWords(one)} · ${whenText(one.happenedAt)}`,
            })),
          ]}
          onChange={setCorrectsId}
        />
      )}
    </FormDialog>
  );
}
