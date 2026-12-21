import { ORPCError } from "@orpc/client";
import { useQuery, useQueryClient } from "@tanstack/react-query";
import { useState } from "react";

import { client, orpc } from "#/lib/orpc.ts";
import { Button, ButtonLink } from "#/ui/button.tsx";
import { Capsules } from "#/ui/capsules.tsx";
import { EmptyState } from "#/ui/content.tsx";
import { toast } from "#/ui/toast.tsx";

import {
  AccountPath,
  accountLabel,
  amount,
  ChoiceField,
  FormDialog,
  fullDay,
  messageOf,
  TableSkeleton,
  TextField,
  useMay,
} from "./common.tsx";

type Liabilities = Awaited<ReturnType<typeof client.ledger.accounts.memberLiabilities>>;
type Account = Liabilities["accounts"][number];
const UNMATCHED = "unmatched";
const filters = [
  { value: UNMATCHED, label: "Unmatched" },
  { value: "linked", label: "Linked" },
  { value: "all", label: "All accounts" },
] as const;
type Filter = (typeof filters)[number]["value"];

function memberName(members: Liabilities["members"], memberId: string | null) {
  if (!memberId) {
    return "Unmatched";
  }
  const member = members.find((one) => one.id === memberId);
  return member ? `${member.name}${member.removed ? " (removed)" : ""}` : "Former member";
}

export function MemberLiabilities() {
  const liabilities = useQuery(orpc.ledger.accounts.memberLiabilities.queryOptions());
  const { may } = useMay();
  const [filter, setFilter] = useState<Filter>(UNMATCHED);
  const [selected, setSelected] = useState<{ account: Account; liabilities: Liabilities } | null>(
    null,
  );
  if (liabilities.isPending) {
    return <TableSkeleton rows={8} />;
  }
  if (liabilities.isError) {
    return (
      <EmptyState next={<Button onClick={() => void liabilities.refetch()}>Try again</Button>}>
        Couldn’t read the member liabilities. {messageOf(liabilities.error, "")}
      </EmptyState>
    );
  }

  const data = liabilities.data;
  const { accounts, baseCurrency, members } = data;
  const unmatched = accounts.filter((one) => one.memberId === null);
  const rows =
    filter === UNMATCHED
      ? unmatched
      : filter === "linked"
        ? accounts.filter((one) => one.memberId !== null)
        : accounts;
  const unmatchedMinor = unmatched.reduce((sum, one) => sum + one.minor, 0);

  return (
    <section aria-label="Member liabilities" className="pb-28">
      <header className="px-[22px] pt-5 pb-3">
        <div className="flex flex-wrap items-center justify-between gap-2">
          <h2 className="m-0 text-lg font-semibold">Member liabilities</h2>
          {may("reports.financial.view") && (
            <ButtonLink to="/finance/overview" search={{ view: "people" }}>
              People report
            </ButtonLink>
          )}
        </div>
        <p className="mt-1 mb-3 text-sm text-muted">
          Review existing liabilities before linking an account to the member it is owed to.
        </p>
        <div className="flex flex-wrap items-center gap-x-5 gap-y-3">
          <Capsules label="Accounts" items={filters} value={filter} onChange={setFilter} />
          <p className="m-0 text-sm text-muted">
            Unmatched net balance{" "}
            <strong className="font-mono text-ink">{amount(unmatchedMinor, baseCurrency)}</strong>
            <span className="ml-2">as of {fullDay(data.asOf)}</span>
          </p>
        </div>
      </header>
      {rows.length === 0 ? (
        <EmptyState>
          {filter === UNMATCHED
            ? "No unmatched liability accounts."
            : "No liability accounts in this view."}
        </EmptyState>
      ) : (
        <div
          className="bw-table [--cols:minmax(0,1fr)_minmax(0,0.7fr)_minmax(115px,auto)_88px] @max-[560px]:[--cols:minmax(0,1fr)_minmax(90px,auto)_72px]"
          aria-label="Member liability accounts"
        >
          <div className="tr th">
            <span>Account</span>
            <span className="@max-[560px]:hidden">Member</span>
            <span className="num">Balance, {baseCurrency}</span>
            <span />
          </div>
          {rows.map((one) => {
            const member = memberName(members, one.memberId);
            return (
              <div className="tr" key={one.id}>
                <span className="c" title={accountLabel(one.path)}>
                  <AccountPath path={one.path} />
                  {one.archived && <span className="faint"> · Archived</span>}
                  <span className="faint hidden @max-[560px]:inline"> · {member}</span>
                </span>
                <span className="c muted @max-[560px]:hidden" title={member}>
                  {member}
                </span>
                <span className={`num ${one.minor < 0 ? "bad" : ""}`}>
                  {amount(one.minor, baseCurrency)}
                </span>
                <span className="flex justify-end">
                  {one.canMap ? (
                    <Button
                      tone="quiet"
                      aria-label={`${one.memberId ? "Change link for" : "Link"} ${accountLabel(one.path)}`}
                      onClick={() => setSelected({ account: one, liabilities: data })}
                    >
                      {one.memberId ? "Change" : "Link"}
                    </Button>
                  ) : (
                    <span className="text-xs text-muted">Automatic</span>
                  )}
                </span>
              </div>
            );
          })}
        </div>
      )}
      {selected && (
        <MappingDialog key={selected.account.id} {...selected} onClose={() => setSelected(null)} />
      )}
    </section>
  );
}

function MappingDialog({
  account,
  liabilities,
  onClose,
}: {
  account: Account;
  liabilities: Liabilities;
  onClose: () => void;
}) {
  const queryClient = useQueryClient();
  const { accounts, baseCurrency, members } = liabilities;
  const [selection, setSelection] = useState(account.memberId ?? UNMATCHED);
  const [reason, setReason] = useState("");
  const [historyOpen, setHistoryOpen] = useState(false);
  const memberId = selection === UNMATCHED ? null : selection;
  const changed = memberId !== account.memberId;
  const activeMembers = members.filter((one) => !one.removed || one.id === account.memberId);
  const options = [
    { value: UNMATCHED, label: "Unmatched" },
    ...activeMembers.map((one) => ({
      value: one.id,
      label: memberName(members, one.id),
      hint: one.email,
      keywords: [one.email],
    })),
  ];
  const memberChanges = changed
    ? [account.memberId, memberId].flatMap((id) => {
        if (!id) {
          return [];
        }
        const before = accounts
          .filter((one) => one.memberId === id)
          .reduce((sum, one) => sum + one.minor, 0);
        return [{ id, before, after: before + (id === memberId ? account.minor : -account.minor) }];
      })
    : [];

  return (
    <FormDialog
      title={account.memberId ? "Change member link" : "Link liability to member"}
      sub={<AccountPath path={account.path} wrap />}
      submit="Save link"
      busy={!changed || !reason.trim()}
      onClose={onClose}
      onSubmit={async () => {
        try {
          await client.ledger.accounts.mapMember({
            id: account.id,
            memberId,
            expectedMemberId: account.memberId,
            reason: reason.trim(),
          });
        } catch (error_) {
          if (error_ instanceof ORPCError && error_.code === "CONFLICT") {
            await queryClient.invalidateQueries({
              queryKey: orpc.ledger.accounts.memberLiabilities.key(),
            });
            return "The link changed while you were editing. Reopen the account to review the latest mapping.";
          }
          return messageOf(error_, "Couldn’t save the member link. Try again.");
        }
        await Promise.all([
          queryClient.invalidateQueries({ queryKey: orpc.ledger.accounts.key() }),
          queryClient.invalidateQueries({ queryKey: orpc.report.key() }),
        ]);
        toast(memberId ? `Linked to ${memberName(members, memberId)}` : "Member link removed");
        onClose();
        return null;
      }}
    >
      <p className="m-0 text-sm text-muted">
        Account balance{" "}
        <strong className="font-mono text-ink">{amount(account.minor, baseCurrency)}</strong>
        {account.amounts.some((one) => one.currency !== baseCurrency) && (
          <span className="ml-2">
            ({account.amounts.map((one) => amount(one.minor, one.currency)).join(" · ")})
          </span>
        )}
      </p>
      <ChoiceField
        label="Member"
        value={selection}
        options={options}
        onChange={setSelection}
        render={(one) => (one.hint ? `${one.label} · ${one.hint}` : one.label)}
      />
      {memberChanges.length > 0 && (
        <section
          aria-label="Preview member balances"
          className="rounded-[14px] bg-tint px-3 py-2 text-sm"
        >
          <h3 className="m-0 mb-1 text-sm font-semibold">Preview member balances</h3>
          <dl className="m-0">
            {memberChanges.map(({ id, before, after }) => (
              <div key={id} className="flex flex-wrap justify-between gap-x-3">
                <dt>{memberName(members, id)}</dt>
                <dd className="m-0 font-mono">
                  <span className="sr-only">Before </span>
                  {amount(before, baseCurrency)} <span aria-hidden="true">→</span>{" "}
                  <span className="sr-only">After </span>
                  {amount(after, baseCurrency)}
                </dd>
              </div>
            ))}
          </dl>
        </section>
      )}
      <TextField
        label="Reason for the change"
        value={reason}
        onChange={setReason}
        maxLength={500}
      />
      <p className="m-0 text-sm text-muted">
        Saving updates the People report and records the change in the mapping history. To change a
        posted amount, use a journal reversal.
      </p>
      <details open={historyOpen} onToggle={(event) => setHistoryOpen(event.currentTarget.open)}>
        <summary className="cursor-pointer rounded-lg text-sm font-semibold">
          Mapping history
        </summary>
        {historyOpen && <MappingHistory accountId={account.id} members={members} />}
      </details>
    </FormDialog>
  );
}

const changeTime = new Intl.DateTimeFormat("en", {
  dateStyle: "medium",
  timeStyle: "short",
  timeZone: "UTC",
});

function MappingHistory({
  accountId,
  members,
}: {
  accountId: string;
  members: Liabilities["members"];
}) {
  const history = useQuery(
    orpc.ledger.accounts.memberMappingHistory.queryOptions({ input: { id: accountId } }),
  );
  if (history.isPending) {
    return (
      <p role="status" className="mb-0 text-sm text-muted">
        Loading changes…
      </p>
    );
  }
  if (history.isError) {
    return (
      <div className="mt-2 flex flex-wrap items-center gap-2 text-sm text-muted">
        Couldn’t load the mapping history.
        <Button onClick={() => void history.refetch()}>Try again</Button>
      </div>
    );
  }
  if (history.data.length === 0) {
    return <p className="mb-0 text-sm text-muted">No mapping changes yet.</p>;
  }
  return (
    <ol className="m-0 mt-2 flex max-h-44 list-none flex-col gap-2 overflow-auto p-0 text-sm">
      {history.data.map((one) => {
        const at = new Date(one.changedAt);
        return (
          <li key={one.id} className="rounded-[14px] bg-tint px-3 py-2">
            <p className="m-0 font-semibold">
              {memberName(members, one.previousMemberId)} → {memberName(members, one.memberId)}
            </p>
            <p className="m-0 text-muted">
              <time dateTime={at.toISOString()}>{changeTime.format(at)} UTC</time> ·{" "}
              {one.changedBy?.name ?? "Former member"}
            </p>
            <p className="m-0 mt-1 break-words">{one.reason}</p>
          </li>
        );
      })}
    </ol>
  );
}
