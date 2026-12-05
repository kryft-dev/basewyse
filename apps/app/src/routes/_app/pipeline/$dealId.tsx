import { Field, FieldLabel } from "@ui-sdk/react/field";
import { Input } from "@ui-sdk/react/input";
import { Menu, MenuContent, MenuRadioGroup, MenuRadioItem, MenuTrigger } from "@ui-sdk/react/menu";
import { Textarea } from "@ui-sdk/react/textarea";
import { useQuery, useQueryClient } from "@tanstack/react-query";
import { createFileRoute, Link, useNavigate } from "@tanstack/react-router";
import { useState } from "react";

import { LiveBadge } from "#/components/app-shell.tsx";
import {
  CloseDealDialog,
  formatDay,
  formatMoney,
  hasStarted,
  initials,
  MoveMenu,
  StagePill,
  toMajorText,
  toMinor,
  useMoveDeal,
} from "#/components/deals.tsx";
import type { Closing, Deal } from "#/components/deals.tsx";
import { ActionButton, DocumentStatusPill } from "#/components/documents.tsx";
import { Icon } from "#/components/icons.tsx";
import { LogTouch, TouchList } from "#/components/leads.tsx";
import { SubmitButton } from "#/components/submit-button.tsx";
import { when } from "#/components/tasks.tsx";
import { ClientLink } from "#/components/client-link.tsx";
import { client, orpc } from "#/lib/orpc.ts";

export const Route = createFileRoute("/_app/pipeline/$dealId")({
  loader: ({ context, params }) =>
    context.queryClient.ensureQueryData(
      orpc.deal.get.queryOptions({ input: { id: params.dealId } }),
    ),
  head: ({ loaderData }) => ({
    meta: [{ title: `${loaderData?.title ?? "Deal"} · Basewyse` }],
  }),
  component: DealPage,
  errorComponent: DealMissing,
});

function DealPage() {
  const { dealId } = Route.useParams();
  const page = useQuery(orpc.deal.get.queryOptions({ input: { id: dealId } }));
  const [closing, setClosing] = useState<Closing>(null);
  const moveTo = useMoveDeal(setClosing);

  if (!page.data) {
    return null;
  }
  const deal = page.data;
  const started = hasStarted(deal);
  const closed = deal.outcome !== "open";

  return (
    <>
      <Link
        to="/sales"
        search={{ tab: "board" }}
        className="btn btn-glass btn-small w-fit gap-1.5 pr-4 pl-3 text-ink no-underline"
      >
        <Icon name="back" size={16} />
        Sales
      </Link>

      <header className="flex flex-wrap items-center gap-3">
        <div className="flex min-w-0 flex-col gap-1">
          <span className="text-sm font-semibold text-muted">
            <ClientLink company={deal.company} />
            {deal.source ? ` · via ${deal.source.name}` : ""}
          </span>
          <h1 className="m-0 text-[34px] leading-tight font-bold tracking-[-0.03em] [overflow-wrap:anywhere]">
            {deal.title}
          </h1>
        </div>
        <div className="ml-1 self-end pb-1.5">
          <StagePill stage={deal.stage} />
        </div>
        <LiveBadge />
      </header>

      <section aria-label="Where it stands" className="flex flex-wrap items-center gap-2">
        {!started && deal.outcome !== "won" && deal.canWin && (
          <button
            type="button"
            className="btn btn-accent"
            onClick={() => setClosing({ mode: "win", deal })}
          >
            <Icon name="check" size={17} />
            Mark as won
          </button>
        )}
        {!started && deal.outcome !== "lost" && deal.canLose && (
          <button
            type="button"
            className="btn btn-glass"
            onClick={() => setClosing({ mode: "lose", deal })}
          >
            <Icon name="close" size={16} />
            Mark as lost
          </button>
        )}
        {deal.outcome === "won" && !deal.project && deal.canStartProject && (
          <button
            type="button"
            className="btn btn-accent"
            onClick={() => setClosing({ mode: "win", deal })}
          >
            <Icon name="projects" size={17} />
            Start the project
          </button>
        )}
        {!started && deal.canChange && (
          <MoveMenu
            deal={deal}
            onMove={(stage) => moveTo(deal, stage)}
            triggerClassName="btn btn-glass"
            trigger={
              <>
                {closed ? "Reopen" : "Move to"}
                <Icon name="chevron" size={15} />
              </>
            }
          />
        )}
      </section>

      {closed && <Outcome deal={deal} />}

      {deal.canChange ? (
        <Details
          // Start the form afresh whenever someone saves the deal, here or elsewhere.
          key={deal.updatedAt.toISOString()}
          deal={deal}
          canReassign={deal.canReassign}
        />
      ) : (
        <ReadOnlyDetails deal={deal} />
      )}

      <DealDocuments dealId={deal.id} />

      <DealOutreach dealId={deal.id} canLog={deal.canChange} />

      <CloseDealDialog
        closing={closing}
        onClose={() => setClosing(null)}
        canStartProject={deal.canStartProject}
      />
    </>
  );
}

/** The deal's outreach log, with its lead's, and a way to log a touch. */
function DealOutreach({ dealId, canLog }: { dealId: string; canLog: boolean }) {
  const touches = useQuery(orpc.outreach.list.queryOptions({ input: { dealId } }));
  if (!touches.data) {
    return null;
  }
  return (
    <section aria-label="Outreach" className="glass glass-card flex flex-col gap-4 p-6">
      <h2 className="m-0 text-[20px] font-bold tracking-[-0.02em]">Outreach log</h2>
      {canLog && <LogTouch subject={{ dealId }} touches={touches.data} />}
      <TouchList touches={touches.data} />
    </section>
  );
}

/** How it ended: won or lost, when, why, and the project it became. */
function Outcome({ deal }: { deal: Deal }) {
  const won = deal.outcome === "won";
  return (
    <section
      aria-label={won ? "Won" : "Lost"}
      className="glass glass-card flex flex-wrap items-center gap-4 px-6 py-5"
    >
      <span
        aria-hidden="true"
        className={`grid size-11 flex-none place-items-center rounded-full ${won ? "bg-[rgb(var(--bw-good-rgb)/0.16)]" : "bg-[rgb(var(--bw-fg-rgb)/0.07)]"}`}
      >
        <Icon
          name={won ? "check" : "close"}
          size={20}
          color={won ? "var(--bw-good-ink)" : "var(--bw-muted)"}
        />
      </span>
      <div className="flex min-w-0 flex-1 flex-col gap-0.5">
        <span className="text-[17px] font-semibold">
          {won ? "Won" : "Lost"}
          {deal.closedAt && (
            <span className="font-normal text-muted" suppressHydrationWarning>
              {" "}
              · {when(deal.closedAt)}
            </span>
          )}
        </span>
        <span className="text-[15px] text-muted [overflow-wrap:anywhere]">
          {deal.closedReason ?? (won ? "No reason given." : "")}
        </span>
      </div>
      {won &&
        (deal.project ? (
          <Link
            to="/projects/$projectId"
            params={{ projectId: deal.project.id }}
            className="btn btn-glass btn-small text-ink no-underline"
          >
            <Icon name="projects" size={15} />
            {deal.project.name}
            <Icon name="chevron" size={14} />
          </Link>
        ) : (
          <span className="text-[13px] text-muted">No project yet</span>
        ))}
    </section>
  );
}

/** The deal's details for someone who may see the deal but not change it (deal.manage.*). */
function ReadOnlyDetails({ deal }: { deal: Deal }) {
  return (
    <section aria-label="Details" className="glass glass-card flex flex-col gap-4 p-6">
      <div className="flex flex-wrap items-center gap-x-6 gap-y-2">
        <h2 className="m-0 mr-auto text-[20px] font-bold tracking-[-0.02em]">Details</h2>
        <span className="text-[15px] font-semibold tabular-nums" suppressHydrationWarning>
          {formatMoney(deal.valueMinor, deal.currency)}
        </span>
        <span className="inline-flex items-center gap-2 text-[15px]">
          <span className="grid size-7 place-items-center rounded-full bg-ink text-[10px] font-semibold text-on-ink">
            {initials(deal.owner.name)}
          </span>
          {deal.owner.name}
        </span>
        {deal.expectedCloseOn && (
          <span
            className={`text-[15px] ${deal.overdue ? "font-semibold text-bad" : "text-muted"}`}
            suppressHydrationWarning
          >
            {deal.overdue ? "Overdue · " : "Closes "}
            {formatDay(deal.expectedCloseOn)}
          </span>
        )}
      </div>
      <p className="m-0 text-[15px] leading-relaxed whitespace-pre-wrap text-muted [overflow-wrap:anywhere]">
        {deal.description || "No description."}
      </p>
      <p className="m-0 text-[13px] text-muted">You can see this deal but not change it.</p>
    </section>
  );
}

/** The deal's details, edited in place and saved together. */
function Details({ deal, canReassign }: { deal: Deal; canReassign: boolean }) {
  const queryClient = useQueryClient();
  const people = useQuery({ ...orpc.member.list.queryOptions(), enabled: canReassign });
  const [title, setTitle] = useState(deal.title);
  const [value, setValue] = useState(toMajorText(deal.valueMinor, deal.currency));
  const [closeOn, setCloseOn] = useState(deal.expectedCloseOn ?? "");
  const [ownerId, setOwnerId] = useState(deal.owner.id);
  const [description, setDescription] = useState(deal.description);
  const [error, setError] = useState<string | null>(null);
  const ownerName = (people.data ?? []).find((one) => one.id === ownerId)?.name ?? deal.owner.name;

  return (
    <form
      aria-label="Details"
      className="glass glass-card flex flex-col gap-4 p-6"
      onSubmit={(event) => event.preventDefault()}
    >
      <div className="flex flex-wrap items-center gap-x-6 gap-y-2">
        <h2 className="m-0 mr-auto text-[20px] font-bold tracking-[-0.02em]">Details</h2>
        <span className="text-[15px] font-semibold tabular-nums" suppressHydrationWarning>
          {formatMoney(deal.valueMinor, deal.currency)}
        </span>
        <span className="inline-flex items-center gap-2 text-[15px]">
          <span className="grid size-7 place-items-center rounded-full bg-ink text-[10px] font-semibold text-on-ink">
            {initials(deal.owner.name)}
          </span>
          {deal.owner.name}
        </span>
        {deal.expectedCloseOn && (
          <span
            className={`text-[15px] ${deal.overdue ? "font-semibold text-bad" : "text-muted"}`}
            suppressHydrationWarning
          >
            {deal.overdue ? "Overdue · " : "Closes "}
            {formatDay(deal.expectedCloseOn)}
          </span>
        )}
      </div>
      <div className="grid gap-4 md:grid-cols-2">
        <Field>
          <FieldLabel className="label">What is it</FieldLabel>
          <Input
            required
            maxLength={120}
            value={title}
            onValueChange={(next) => setTitle(next)}
            className="control"
          />
        </Field>
        <Field>
          <FieldLabel className="label">Value ({deal.currency})</FieldLabel>
          <Input
            inputMode="decimal"
            value={value}
            onValueChange={(next) => setValue(next)}
            placeholder="0"
            className="control tabular-nums"
          />
        </Field>
        <Field>
          <FieldLabel className="label">Expected to close</FieldLabel>
          <Input
            type="date"
            value={closeOn}
            onValueChange={(next) => setCloseOn(next)}
            className="control"
          />
        </Field>
        {canReassign ? (
          <div>
            <span className="label" id="owner-label">
              Owner
            </span>
            <Menu>
              <MenuTrigger
                className="control flex cursor-pointer items-center justify-between text-left"
                aria-labelledby="owner-label"
              >
                <span className="truncate">{ownerName}</span>
                <Icon name="chevron" size={16} />
              </MenuTrigger>
              <MenuContent
                side="bottom"
                align="start"
                sideOffset={8}
                collisionPadding={16}
                className="glass glass-card z-20 max-h-[320px] min-w-[220px] overflow-y-auto !bg-[var(--bw-glass-solid)] p-1.5"
              >
                <MenuRadioGroup value={ownerId} onValueChange={setOwnerId}>
                  {(people.data ?? []).map((person) => (
                    <MenuRadioItem
                      closeOnSelect
                      key={person.id}
                      value={person.id}
                      className="menu-item"
                    >
                      {person.name}
                    </MenuRadioItem>
                  ))}
                </MenuRadioGroup>
              </MenuContent>
            </Menu>
          </div>
        ) : (
          <div>
            <span className="label">Owner</span>
            <p className="m-0 flex h-12 items-center px-1 text-[16px]">{deal.owner.name}</p>
          </div>
        )}
        <Field className="md:col-span-2">
          <FieldLabel className="label">Description</FieldLabel>
          <Textarea
            rows={4}
            maxLength={5000}
            value={description}
            onValueChange={(next) => setDescription(next)}
            placeholder="What they want, who to talk to, what was promised."
            className="control !h-auto min-h-[112px] resize-y py-3 leading-relaxed"
          />
        </Field>
      </div>
      {error && (
        <p role="alert" className="field-error m-0">
          {error}
        </p>
      )}
      <div className="flex items-center justify-end gap-3">
        <SubmitButton
          className="btn btn-ink"
          onSubmit={async () => {
            setError(null);
            const valueMinor = toMinor(value, deal.currency);
            if (valueMinor === null) {
              setError("Write the value as a number, such as 12000 or 12,000.50.");
              return;
            }
            try {
              await client.deal.update({
                id: deal.id,
                title: title.trim(),
                valueMinor,
                expectedCloseOn: closeOn || null,
                description,
                ownerId: canReassign ? ownerId : undefined,
              });
              await queryClient.invalidateQueries();
            } catch {
              setError("Could not save the deal. Try again.");
            }
          }}
        >
          Save
        </SubmitButton>
      </div>
    </form>
  );
}

function DealMissing() {
  return (
    <div className="glass glass-card px-6 py-14 text-center">
      <p className="m-0 text-[17px] font-semibold">This deal is not here</p>
      <p className="mt-1.5 mb-4 text-[15px] text-muted">
        It may be in another workspace, or someone else owns it.
      </p>
      <Link
        to="/sales"
        search={{ tab: "board" }}
        className="btn btn-glass btn-small text-ink no-underline"
      >
        The pipeline
      </Link>
    </div>
  );
}

/** The deal's documents, and a proposal to write for it (CONTEXT.md, Proposal). */
function DealDocuments({ dealId }: { dealId: string }) {
  const navigate = useNavigate();
  const permissions = Route.useRouteContext().me.membership?.permissions ?? [];
  const sees = permissions.includes("document.view.own");
  const writes = permissions.includes("proposal.create") || permissions.includes("document.create");
  const list = useQuery({
    ...orpc.document.list.queryOptions({ input: { dealId } }),
    enabled: sees,
  });
  const [error, setError] = useState<string | null>(null);
  if (!sees && !writes) {
    return null;
  }
  const documents = list.data ?? [];
  return (
    <section aria-label="Documents" className="glass glass-card flex flex-col gap-4 p-6">
      <div className="flex flex-wrap items-center gap-3">
        <h2 className="m-0 mr-auto text-[20px] font-bold tracking-[-0.02em]">Documents</h2>
        {writes && (
          <ActionButton
            className="btn btn-glass btn-small"
            onClick={async () => {
              setError(null);
              try {
                const made = await client.document.fromDeal({ dealId });
                await navigate({ to: "/documents/$documentId", params: { documentId: made.id } });
              } catch (error_) {
                setError(error_ instanceof Error ? error_.message : "Could not write it.");
              }
            }}
          >
            <Icon name="plus" size={15} />
            Write a proposal
          </ActionButton>
        )}
      </div>
      {documents.length === 0 ? (
        <p className="m-0 text-[15px] text-muted">
          No proposal or contract yet. The deal is won when its SOW or contract is signed.
        </p>
      ) : (
        <ul className="m-0 flex list-none flex-col p-0">
          {documents.map((one, index) => (
            <li key={one.id} className={index === 0 ? "" : "border-t border-line"}>
              <Link
                to="/documents/$documentId"
                params={{ documentId: one.id }}
                className="flex items-center gap-3 py-3 text-ink no-underline"
              >
                <span className="flex-1 truncate text-[15px] font-semibold">{one.title}</span>
                <DocumentStatusPill status={one.status} />
                <Icon name="chevron" size={15} color="var(--bw-muted)" />
              </Link>
            </li>
          ))}
        </ul>
      )}
      {error && (
        <p role="alert" className="field-error m-0">
          {error}
        </p>
      )}
    </section>
  );
}
