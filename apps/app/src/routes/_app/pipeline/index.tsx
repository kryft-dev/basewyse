import { Field, FieldLabel } from "@ui-sdk/react/field";
import { Input } from "@ui-sdk/react/input";
import {
  Menu,
  MenuContent,
  MenuRadioGroup,
  MenuRadioItem,
  MenuSeparator,
  MenuTrigger,
} from "@ui-sdk/react/menu";
import { useQuery, useQueryClient } from "@tanstack/react-query";
import { createFileRoute, Link } from "@tanstack/react-router";
import { useState } from "react";

import { LiveBadge } from "#/components/app-shell.tsx";
import {
  CloseDealDialog,
  formatDay,
  formatMoney,
  hasStarted,
  initials,
  MoveMenu,
  stageTone,
  toMinor,
  totalOf,
  useMoveDeal,
  usePipeline,
} from "#/components/deals.tsx";
import type { Closing, Deal, Stage } from "#/components/deals.tsx";
import { Icon } from "#/components/icons.tsx";
import { SubmitButton } from "#/components/submit-button.tsx";
import { client, orpc } from "#/lib/orpc.ts";
import { can } from "#/lib/session.ts";

export const Route = createFileRoute("/_app/pipeline/")({
  loader: ({ context }) =>
    Promise.all([
      context.queryClient.ensureQueryData(orpc.deal.list.queryOptions()),
      context.queryClient.ensureQueryData(orpc.pipeline.get.queryOptions()),
    ]),
  head: () => ({ meta: [{ title: "Pipeline · Basewyse" }] }),
  component: PipelinePage,
});

/** The type the board's drag carries, so drops from anywhere else are ignored. */
const DRAG_TYPE = "application/x-basewyse-deal";

function PipelinePage() {
  const { me } = Route.useRouteContext();
  const mayAdd = can(me, "deal.manage.own");
  const deals = useQuery(orpc.deal.list.queryOptions());
  const [adding, setAdding] = useState(false);
  const [closing, setClosing] = useState<Closing>(null);
  const [over, setOver] = useState<string | null>(null);
  const moveTo = useMoveDeal(setClosing);
  const stages = usePipeline().data?.stages ?? [];
  const list = deals.data ?? [];
  const open = list.filter((deal) => deal.outcome === "open");

  const dropOn = (stage: Stage, id: string) => {
    const deal = list.find((one) => one.id === id);
    if (deal) {
      moveTo(deal, stage);
    }
  };

  return (
    <>
      <header className="flex flex-wrap items-center gap-3">
        <h1 className="m-0 text-[34px] font-bold tracking-[-0.03em]">Pipeline</h1>
        <span
          className="glass ml-2 inline-flex h-10 items-center rounded-[20px] px-4 text-sm font-semibold"
          suppressHydrationWarning
        >
          {open.length} open{open.length > 0 ? ` · ${totalOf(open)}` : ""}
        </span>
        <LiveBadge />
        {mayAdd && !adding && (
          <button type="button" className="btn btn-accent" onClick={() => setAdding(true)}>
            <Icon name="plus" size={18} />
            New deal
          </button>
        )}
      </header>

      {adding && (
        <NewDeal
          canAddCompany={can(me, "company.manage.all")}
          canReassign={can(me, "deal.reassign")}
          onDone={() => setAdding(false)}
        />
      )}

      {deals.isError ? (
        <p className="glass glass-card m-0 px-6 py-10 text-center text-[15px] text-muted">
          We could not load the pipeline. It will retry on its own.
        </p>
      ) : (
        <div
          className="-mx-1 grid flex-1 snap-x auto-cols-[minmax(248px,1fr)] grid-flow-col gap-3 overflow-x-auto px-1 pb-3 [scrollbar-color:rgb(20_20_22/0.25)_transparent] [scrollbar-width:thin]"
          aria-label="Pipeline"
          role="group"
          // A drag that ends anywhere, dropped or not, clears the highlighted column.
          onDragEnd={() => setOver(null)}
        >
          {stages.map((stage, index) => {
            const inStage = list.filter((deal) => deal.stage.id === stage.id);
            const total = totalOf(inStage);
            return (
              <section
                key={stage.id}
                aria-label={`${stage.name}, ${inStage.length} ${inStage.length === 1 ? "deal" : "deals"}`}
                className={`glass glass-card flex min-h-[220px] snap-start flex-col gap-2 p-2.5 transition-shadow ${over === stage.id ? "shadow-[var(--bw-glass-shadow),0_0_0_2px_var(--bw-ink)]" : ""}`}
                onDragOver={(event) => {
                  if (event.dataTransfer.types.includes(DRAG_TYPE)) {
                    event.preventDefault();
                    event.dataTransfer.dropEffect = "move";
                    setOver(stage.id);
                  }
                }}
                onDrop={(event) => {
                  event.preventDefault();
                  setOver(null);
                  dropOn(stage, event.dataTransfer.getData(DRAG_TYPE));
                }}
              >
                <header className="flex flex-col gap-0.5 px-2 pt-1.5 pb-1">
                  <h2 className="m-0 flex items-center gap-2 text-[15px] font-semibold">
                    <StageDot stage={stage} />
                    {stage.name}
                    <span className="text-[13px] font-medium text-muted">{inStage.length}</span>
                  </h2>
                  <span
                    className="min-h-[18px] pl-[18px] text-[13px] font-semibold text-muted tabular-nums [overflow-wrap:anywhere]"
                    suppressHydrationWarning
                  >
                    {total ?? "Nothing yet"}
                  </span>
                </header>
                {inStage.length === 0 ? (
                  <p className="m-0 rounded-[20px] border border-dashed border-[rgb(20_20_22/0.14)] px-3 py-6 text-center text-[13px] text-muted">
                    {index === 0 ? "New deals start here." : "Drag a deal here."}
                  </p>
                ) : (
                  <ul className="m-0 flex list-none flex-col gap-2 p-0">
                    {inStage.map((deal) => (
                      <DealCard key={deal.id} deal={deal} onMove={(to) => moveTo(deal, to)} />
                    ))}
                  </ul>
                )}
              </section>
            );
          })}
        </div>
      )}

      {list.length === 0 && !deals.isError && !adding && (
        <p className="m-0 -mt-2 px-2 text-[15px] text-muted">
          No deals yet. Add the work you are pursuing with a company, and move it along as it goes.
        </p>
      )}

      <CloseDealDialog
        closing={closing}
        onClose={() => setClosing(null)}
        canStartProject={can(me, "project.create")}
      />
    </>
  );
}

function StageDot({ stage }: { stage: Stage }) {
  return <span aria-hidden="true" className={`size-2.5 rounded-full ${stageTone(stage).dot}`} />;
}

/** One deal on the board. Drag it to another column, or use its menu. */
function DealCard({ deal, onMove }: { deal: Deal; onMove: (stage: Stage) => void }) {
  const started = hasStarted(deal);
  const [dragging, setDragging] = useState(false);
  return (
    <li
      draggable={!started}
      onDragStart={(event) => {
        event.dataTransfer.setData(DRAG_TYPE, deal.id);
        event.dataTransfer.effectAllowed = "move";
        setDragging(true);
      }}
      onDragEnd={() => setDragging(false)}
      className={`flex flex-col gap-2 rounded-[20px] border border-[var(--bw-glass-border)] bg-[rgb(255_255_255/0.82)] p-3.5 shadow-[0_2px_10px_rgb(20_20_22/0.07)] ${started ? "" : "cursor-grab active:cursor-grabbing"} ${dragging ? "opacity-50" : ""}`}
    >
      <div className="flex items-start gap-2">
        <div className="flex min-w-0 flex-1 flex-col gap-0.5">
          <span className="truncate text-xs font-semibold text-muted">{deal.company.name}</span>
          <Link
            to="/pipeline/$dealId"
            params={{ dealId: deal.id }}
            draggable={false}
            className="rounded-[8px] text-[15px] leading-snug font-semibold text-ink no-underline [overflow-wrap:anywhere] hover:underline focus-visible:shadow-[var(--bw-focus)] focus-visible:outline-none"
          >
            {deal.title}
          </Link>
        </div>
        {!started && (
          <MoveMenu
            deal={deal}
            onMove={onMove}
            triggerClassName="btn btn-glass btn-small btn-round !size-8 flex-none"
            trigger={<Icon name="more" size={16} />}
          />
        )}
      </div>
      <span className="text-[17px] font-semibold tabular-nums" suppressHydrationWarning>
        {formatMoney(deal.valueMinor, deal.currency, true)}
      </span>
      <div className="flex min-h-7 items-center gap-1.5">
        {deal.expectedCloseOn && deal.outcome === "open" && (
          <span
            className={`inline-flex h-6 items-center rounded-full text-xs font-semibold whitespace-nowrap ${deal.overdue ? "bg-[rgb(242_84_45/0.14)] px-2 text-accent-ink" : "text-muted"}`}
            title={deal.overdue ? "Past its expected close date" : "Expected to close"}
            suppressHydrationWarning
          >
            {deal.overdue ? "Overdue · " : "Closes "}
            {formatDay(deal.expectedCloseOn)}
          </span>
        )}
        {deal.outcome === "won" &&
          (deal.project ? (
            <Link
              to="/projects/$projectId"
              params={{ projectId: deal.project.id }}
              draggable={false}
              className="inline-flex min-w-0 items-center gap-1.5 rounded-full bg-[rgb(43_163_107/0.12)] px-2.5 py-1 text-xs font-semibold text-[#1E7A4F] no-underline"
            >
              <Icon name="projects" size={13} />
              <span className="truncate">{deal.project.name}</span>
            </Link>
          ) : (
            <span className="text-xs text-muted">No project yet</span>
          ))}
        {deal.outcome === "lost" && deal.closedReason && (
          <span className="min-w-0 text-xs text-muted [overflow-wrap:anywhere]">
            {deal.closedReason}
          </span>
        )}
        <span
          className="ml-auto grid size-7 flex-none place-items-center rounded-full bg-ink text-[10px] font-semibold text-white"
          title={deal.owner.name}
          aria-label={`Owner: ${deal.owner.name}`}
          role="img"
        >
          {initials(deal.owner.name)}
        </span>
      </div>
    </li>
  );
}

const NEW_COMPANY = "new";
const CURRENCIES = ["USD", "EUR", "GBP", "PKR", "AED", "CAD", "AUD", "INR"] as const;

/** Adds a deal: what it is, for which company, worth how much, who owns it and when it should close. */
function NewDeal({
  canAddCompany,
  canReassign,
  onDone,
}: {
  canAddCompany: boolean;
  canReassign: boolean;
  onDone: () => void;
}) {
  const queryClient = useQueryClient();
  const companies = useQuery(orpc.company.list.queryOptions());
  const people = useQuery({ ...orpc.member.list.queryOptions(), enabled: canReassign });
  const me = useQuery(orpc.inbox.list.queryOptions()).data?.membershipId;
  const [title, setTitle] = useState("");
  const [companyChoice, setCompanyChoice] = useState<string>("");
  const [companyName, setCompanyName] = useState("");
  const [value, setValue] = useState("");
  const [currency, setCurrency] = useState<string>("USD");
  const [ownerId, setOwnerId] = useState<string>("");
  const [closeOn, setCloseOn] = useState("");
  const openStages = (usePipeline().data?.stages ?? []).filter((one) => one.kind === "open");
  const sources = useQuery(orpc.source.list.queryOptions()).data?.sources ?? [];
  const [sourceId, setSourceId] = useState<string>("");
  const chosenSource = sources.find((one) => one.id === sourceId);
  const [stageChoice, setStage] = useState<string | null>(null);
  const stage = stageChoice ?? openStages[0]?.id ?? null;
  const [error, setError] = useState<string | null>(null);

  const companyList = companies.data ?? [];
  const chosenCompany =
    companyChoice === NEW_COMPANY
      ? "New company"
      : (companyList.find((one) => one.id === companyChoice)?.name ?? "Choose a company");
  const owner = ownerId || me || "";
  const ownerName =
    (people.data ?? []).find((one) => one.id === owner)?.name ?? (owner === me ? "You" : "");

  return (
    <form
      className="glass glass-card flex flex-col gap-4 p-6"
      aria-label="New deal"
      onSubmit={(event) => event.preventDefault()}
    >
      <div className="flex items-center justify-between">
        <h2 className="m-0 text-[20px] font-bold tracking-[-0.02em]">New deal</h2>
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
          <FieldLabel className="label">What is it</FieldLabel>
          <Input
            required
            maxLength={120}
            value={title}
            onValueChange={(next) => setTitle(next)}
            placeholder="Website redesign"
            className="control"
          />
        </Field>
        <div>
          <span className="label" id="deal-company-label">
            Company
          </span>
          <Menu>
            <MenuTrigger
              className="control flex cursor-pointer items-center justify-between text-left"
              aria-labelledby="deal-company-label"
            >
              <span className={`truncate ${companyChoice ? "" : "text-muted"}`}>
                {chosenCompany}
              </span>
              <Icon name="chevron" size={16} />
            </MenuTrigger>
            <MenuContent
              side="bottom"
              align="start"
              sideOffset={8}
              collisionPadding={16}
              className="glass glass-card z-20 max-h-[320px] min-w-[260px] overflow-y-auto !bg-[var(--bw-glass-solid)] p-1.5"
            >
              <MenuRadioGroup value={companyChoice} onValueChange={setCompanyChoice}>
                {companyList.map((one) => (
                  <MenuRadioItem closeOnSelect key={one.id} value={one.id} className="menu-item">
                    {one.name}
                  </MenuRadioItem>
                ))}
                {canAddCompany && (
                  <>
                    {companyList.length > 0 && (
                      <MenuSeparator className="mx-2 my-1 h-px bg-[var(--bw-line)]" />
                    )}
                    <MenuRadioItem closeOnSelect value={NEW_COMPANY} className="menu-item">
                      <Icon name="plus" size={15} />
                      New company…
                    </MenuRadioItem>
                  </>
                )}
                {!canAddCompany && companyList.length === 0 && (
                  <p className="m-0 px-3 py-2 text-[13px] text-muted">
                    No companies yet. Someone who manages companies adds them.
                  </p>
                )}
              </MenuRadioGroup>
            </MenuContent>
          </Menu>
        </div>
        {companyChoice === NEW_COMPANY && (
          <Field className="md:col-start-2">
            <FieldLabel className="label">Company name</FieldLabel>
            <Input
              required
              maxLength={120}
              value={companyName}
              onValueChange={(next) => setCompanyName(next)}
              placeholder="Oro Coffee"
              className="control"
            />
          </Field>
        )}
        <div className="grid grid-cols-[minmax(0,1fr)_112px] gap-2">
          <Field>
            <FieldLabel className="label">Value</FieldLabel>
            <Input
              inputMode="decimal"
              value={value}
              onValueChange={(next) => setValue(next)}
              placeholder="12,000"
              className="control tabular-nums"
            />
          </Field>
          <div>
            <span className="label" id="deal-currency-label">
              Currency
            </span>
            <Menu>
              <MenuTrigger
                className="control flex cursor-pointer items-center justify-between text-left"
                aria-labelledby="deal-currency-label"
              >
                <span>{currency}</span>
                <Icon name="chevron" size={16} />
              </MenuTrigger>
              <MenuContent
                side="bottom"
                align="end"
                sideOffset={8}
                collisionPadding={16}
                className="glass glass-card z-20 max-h-[320px] min-w-[140px] overflow-y-auto !bg-[var(--bw-glass-solid)] p-1.5"
              >
                <MenuRadioGroup value={currency} onValueChange={setCurrency}>
                  {CURRENCIES.map((code) => (
                    <MenuRadioItem closeOnSelect key={code} value={code} className="menu-item">
                      {code}
                    </MenuRadioItem>
                  ))}
                </MenuRadioGroup>
              </MenuContent>
            </Menu>
          </div>
        </div>
        <Field>
          <FieldLabel className="label">Expected to close</FieldLabel>
          <Input
            type="date"
            value={closeOn}
            onValueChange={(next) => setCloseOn(next)}
            className="control"
          />
        </Field>
        {canReassign && (
          <div>
            <span className="label" id="deal-owner-label">
              Owner
            </span>
            <Menu>
              <MenuTrigger
                className="control flex cursor-pointer items-center justify-between text-left"
                aria-labelledby="deal-owner-label"
              >
                <span className="truncate">{ownerName || "You"}</span>
                <Icon name="chevron" size={16} />
              </MenuTrigger>
              <MenuContent
                side="bottom"
                align="start"
                sideOffset={8}
                collisionPadding={16}
                className="glass glass-card z-20 max-h-[320px] min-w-[220px] overflow-y-auto !bg-[var(--bw-glass-solid)] p-1.5"
              >
                <MenuRadioGroup value={owner} onValueChange={setOwnerId}>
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
        )}
        <div>
          <span className="label" id="deal-source-label">
            Source
          </span>
          <Menu>
            <MenuTrigger
              className="control flex cursor-pointer items-center justify-between text-left"
              aria-labelledby="deal-source-label"
            >
              <span className={`truncate ${chosenSource ? "" : "text-muted"}`}>
                {chosenSource?.name ?? "Where did it come from?"}
              </span>
              <Icon name="chevron" size={16} />
            </MenuTrigger>
            <MenuContent
              side="bottom"
              align="start"
              sideOffset={8}
              collisionPadding={16}
              className="glass glass-card z-20 max-h-[320px] min-w-[240px] overflow-y-auto !bg-[var(--bw-glass-solid)] p-1.5"
            >
              <MenuRadioGroup
                value={sourceId}
                onValueChange={(next: string) => {
                  setSourceId(next);
                  const partner = sources.find((one) => one.id === next)?.company;
                  if (partner && !companyChoice) {
                    setCompanyChoice(partner.id);
                  }
                }}
              >
                {sources.map((one) => (
                  <MenuRadioItem closeOnSelect key={one.id} value={one.id} className="menu-item">
                    {one.name}
                  </MenuRadioItem>
                ))}
              </MenuRadioGroup>
            </MenuContent>
          </Menu>
        </div>
        <div>
          <span className="label" id="deal-stage-label">
            Stage
          </span>
          <div
            className="flex flex-wrap gap-1 rounded-[22px] bg-[rgb(20_20_22/0.05)] p-1"
            role="radiogroup"
            aria-labelledby="deal-stage-label"
          >
            {openStages.map((one) => (
              <label
                key={one.id}
                className="flex h-10 flex-1 cursor-pointer items-center justify-center rounded-[18px] px-3 text-sm font-semibold whitespace-nowrap text-muted has-[:checked]:bg-white has-[:checked]:text-ink has-[:checked]:shadow-[0_2px_8px_rgb(20_20_22/0.1)] has-[:focus-visible]:shadow-[var(--bw-focus)]"
              >
                <input
                  type="radio"
                  name="deal-stage"
                  className="sr-only"
                  checked={stage === one.id}
                  onChange={() => setStage(one.id)}
                />
                {one.name}
              </label>
            ))}
          </div>
        </div>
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
            const valueMinor = toMinor(value, currency);
            if (valueMinor === null) {
              setError("Write the value as a number, such as 12000 or 12,000.50.");
              return;
            }
            if (!companyChoice) {
              setError("Choose the company the deal is with.");
              return;
            }
            try {
              await client.deal.create({
                title: title.trim(),
                ...(companyChoice === NEW_COMPANY
                  ? { companyName: companyName.trim() }
                  : { companyId: companyChoice }),
                valueMinor,
                currency,
                ownerId: canReassign && owner ? owner : undefined,
                expectedCloseOn: closeOn || null,
                stageId: stage ?? undefined,
                sourceId: sourceId || undefined,
              });
              await queryClient.invalidateQueries();
              onDone();
            } catch {
              setError("Could not add the deal. Try again.");
            }
          }}
        >
          Add deal
        </SubmitButton>
      </div>
    </form>
  );
}
