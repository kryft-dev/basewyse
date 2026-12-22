import {
  CURRENCY_CODE,
  decimalToMinor,
  minorDigitsOf,
  minorToDecimal,
} from "@basewyse/db/currencies";
import { useQuery, useQueryClient } from "@tanstack/react-query";
import { useState } from "react";

import { client, orpc } from "#/lib/orpc.ts";
import { Button } from "#/ui/button.tsx";
import { Capsules } from "#/ui/capsules.tsx";
import { EmptyState } from "#/ui/content.tsx";
import { toast } from "#/ui/toast.tsx";

import {
  AccountPath,
  ChoiceField,
  FormDialog,
  fullDay,
  messageOf,
  TableSkeleton,
  TextField,
  useMay,
} from "./common.tsx";

type Account = Awaited<ReturnType<typeof client.ledger.accounts.list>>[number];
type Result = Awaited<ReturnType<typeof client.ledger.reconciliation.list>>;
type Row = Result["rows"][number];
type Match = Row["matches"][number];
type Candidate = Awaited<
  ReturnType<typeof client.ledger.reconciliation.candidates>
>["rows"][number];
type Preview = Awaited<ReturnType<typeof client.ledger.reconciliation.preview>>;

const STATUSES = [
  { value: "all", label: "All rows" },
  { value: "unmatched", label: "Unmatched" },
  { value: "matched", label: "Matched" },
] as const;
type Status = (typeof STATUSES)[number]["value"];

const PAGE_SIZE = 25;
const MAX_CSV_BYTES = 500_000;
const MAX_ALLOCATIONS = 100;
const CELL = "px-3 py-2 align-top";
const TABLE_HEAD = "bg-glass-strong text-left text-xs font-medium text-muted";

/** Statement figures keep their currency and integer precision, even when totals exceed safe integers. */
function statementAmount(minor: number | bigint | string, currency: string) {
  const value = BigInt(minor);
  const digits = minorDigitsOf(currency);
  const scale = 10n ** BigInt(digits);
  const abs = value < 0n ? -value : value;
  const whole = (abs / scale).toLocaleString("en-US");
  const fraction = digits ? `.${String(abs % scale).padStart(digits, "0")}` : "";
  return `${currency} ${value < 0n ? "-" : ""}${whole}${fraction}`;
}

export function Reconciliation({ initialAccountId }: { initialAccountId?: string }) {
  const accounts = useQuery(orpc.ledger.accounts.list.queryOptions());
  const { may } = useMay();
  const [selected, setSelected] = useState(initialAccountId);
  if (accounts.isPending) {
    return <TableSkeleton rows={8} />;
  }
  if (accounts.isError) {
    return (
      <EmptyState next={<Button onClick={() => void accounts.refetch()}>Try again</Button>}>
        Couldn’t read the accounts. {messageOf(accounts.error, "")}
      </EmptyState>
    );
  }

  const available = accounts.data.filter((account) => account.cash);
  const account =
    available.find((one) => one.id === selected) ??
    available.find((one) => !one.archived) ??
    available[0];
  if (!account) {
    return (
      <EmptyState>Add a bank, cash, card or wallet account to reconcile a statement.</EmptyState>
    );
  }

  return (
    <section aria-label="Reconciliation" className="px-[22px] pt-5 pb-24">
      <div className="mb-4 max-w-lg">
        <ChoiceField
          label="Statement account"
          value={account.id}
          options={available.map((one) => ({
            value: one.id,
            label: one.path,
            hint: [one.currency ?? "Multiple currencies", one.archived ? "Archived" : ""]
              .filter(Boolean)
              .join(" · "),
          }))}
          onChange={setSelected}
        />
      </div>
      <StatementRows key={account.id} account={account} mayPost={may("ledger.post")} />
    </section>
  );
}

function StatementRows({ account, mayPost }: { account: Account; mayPost: boolean }) {
  const queryClient = useQueryClient();
  const [status, setStatus] = useState<Status>("all");
  const [from, setFrom] = useState("");
  const [to, setTo] = useState("");
  const [currency, setCurrency] = useState("");
  const [offset, setOffset] = useState(0);
  const [importOpen, setImportOpen] = useState(false);
  const [editing, setEditing] = useState<Row | null>(null);
  const dateError = Boolean(from && to && from > to);
  const currencyError = Boolean(currency && !CURRENCY_CODE.test(currency));
  const result = useQuery({
    ...orpc.ledger.reconciliation.list.queryOptions({
      input: {
        accountId: account.id,
        currency: account.currency ?? (currency || undefined),
        status,
        from: from || undefined,
        to: to || undefined,
        limit: PAGE_SIZE,
        offset,
      },
    }),
    enabled: !dateError && !currencyError,
  });

  const refresh = async () => {
    // The journal's infinite query shares this prefix with reconciliation.
    await queryClient.invalidateQueries({ queryKey: orpc.ledger.key() });
  };

  return (
    <>
      <div className="flex flex-wrap items-center justify-between gap-3">
        <Capsules
          label="Statement status"
          items={STATUSES}
          value={status}
          onChange={(value) => {
            setStatus(value);
            setOffset(0);
          }}
        />
        {mayPost && (
          <Button tone="primary" icon="plus" onClick={() => setImportOpen(true)}>
            Import statement
          </Button>
        )}
      </div>
      <div className="my-3 flex flex-wrap items-end gap-3">
        <DateFields
          from={from}
          to={to}
          onFrom={(value) => {
            setFrom(value);
            setOffset(0);
          }}
          onTo={(value) => {
            setTo(value);
            setOffset(0);
          }}
        />
        {account.currency ? (
          <span className="pb-2 text-sm text-muted">{account.currency}</span>
        ) : (
          <TextField
            label="Currency filter"
            className="w-28"
            value={currency}
            placeholder="All"
            onChange={(value) => {
              setCurrency(value.trim().toUpperCase());
              setOffset(0);
            }}
            maxLength={3}
            aria-invalid={currencyError}
          />
        )}
      </div>
      {dateError || currencyError ? (
        <p role="alert" className="text-sm text-bad">
          {dateError
            ? "The end date must be on or after the start date."
            : "Use a three-letter currency code."}
        </p>
      ) : result.isPending ? (
        <TableSkeleton rows={8} />
      ) : result.isError ? (
        <EmptyState next={<Button onClick={() => void result.refetch()}>Try again</Button>}>
          Couldn’t read the statement rows. {messageOf(result.error, "")}
        </EmptyState>
      ) : (
        <>
          <UnmatchedTotals totals={result.data.unmatchedTotals} />
          {result.data.rows.length ? (
            <div className="overflow-x-auto rounded-xl border border-line">
              <table className="w-full border-collapse text-sm">
                <caption className="sr-only">Bank statement rows</caption>
                <thead className={TABLE_HEAD}>
                  <tr>
                    <th scope="col" className={CELL}>
                      Date
                    </th>
                    <th scope="col" className={CELL}>
                      Description
                    </th>
                    <th scope="col" className={`${CELL} text-right`}>
                      Amount
                    </th>
                    <th scope="col" className={CELL}>
                      Reconciliation
                    </th>
                    {mayPost && (
                      <th scope="col" className={CELL}>
                        <span className="sr-only">Actions</span>
                      </th>
                    )}
                  </tr>
                </thead>
                <tbody>
                  {result.data.rows.map((row) => {
                    const matched = row.matches.length > 0;
                    return (
                      <tr key={row.id} className="border-t border-line">
                        <td className={`${CELL} whitespace-nowrap`}>{fullDay(row.postedOn)}</td>
                        <td className={`${CELL} min-w-32 break-words`}>
                          {row.description || row.reference || "Statement row"}
                          <References
                            reference={row.description ? row.reference : ""}
                            transactionId={row.transactionId}
                          />
                        </td>
                        <td className={`${CELL} text-right font-mono whitespace-nowrap`}>
                          {statementAmount(row.amountMinor, row.currency)}
                        </td>
                        <td className={`${CELL} min-w-32`}>
                          <span className={matched ? "text-good" : "text-muted"}>
                            {matched ? "Matched" : "Unmatched"}
                          </span>
                          {row.locked && (
                            <span className="block text-xs text-muted">Closed period</span>
                          )}
                          {matched && (
                            <details className="mt-1 text-xs text-muted">
                              <summary className="cursor-pointer">
                                {row.matches.length === 1
                                  ? "1 posting"
                                  : `${row.matches.length} postings`}
                              </summary>
                              <ul className="my-1 space-y-1 pl-4">
                                {row.matches.map((match) => (
                                  <li key={match.lineId}>
                                    <Posting posting={match} /> ·{" "}
                                    {statementAmount(match.amountMinor, row.currency)}
                                  </li>
                                ))}
                              </ul>
                            </details>
                          )}
                        </td>
                        {mayPost && (
                          <td className={`${CELL} text-right whitespace-nowrap`}>
                            <Button
                              tone="quiet"
                              disabled={row.locked}
                              aria-label={`${matched ? "Edit match for" : "Match"} ${row.description || row.reference || fullDay(row.postedOn)}`}
                              onClick={() => setEditing(row)}
                            >
                              {matched ? "Edit match" : "Match"}
                            </Button>
                          </td>
                        )}
                      </tr>
                    );
                  })}
                </tbody>
              </table>
            </div>
          ) : (
            <EmptyState>No statement rows in this view.</EmptyState>
          )}
          <Pagination
            offset={offset}
            total={result.data.total}
            onChange={setOffset}
            label="statement rows"
          />
        </>
      )}
      {importOpen && (
        <ImportStatement
          account={account}
          onClose={() => setImportOpen(false)}
          onDone={async () => {
            setStatus("all");
            setOffset(0);
            await refresh();
          }}
        />
      )}
      {editing && (
        <MatchStatement
          key={editing.id}
          row={editing}
          onClose={() => setEditing(null)}
          onDone={refresh}
        />
      )}
    </>
  );
}

function DateFields({
  from,
  to,
  onFrom,
  onTo,
}: {
  from: string;
  to: string;
  onFrom: (value: string) => void;
  onTo: (value: string) => void;
}) {
  return (
    <>
      <TextField label="From" type="date" value={from} onChange={onFrom} />
      <TextField label="To" type="date" value={to} onChange={onTo} />
    </>
  );
}

function Pagination({
  offset,
  total,
  onChange,
  label,
}: {
  offset: number;
  total: number;
  onChange: (value: number) => void;
  label: string;
}) {
  if (offset === 0 && total <= PAGE_SIZE) {
    return null;
  }
  return (
    <nav
      aria-label={`Pages of ${label}`}
      className="mt-3 flex flex-wrap items-center justify-end gap-2 text-sm text-muted"
    >
      <span>
        {offset < total
          ? `${offset + 1}–${Math.min(offset + PAGE_SIZE, total)} of ${total}`
          : `${total} total`}
      </span>
      <Button
        tone="quiet"
        onClick={() => onChange(Math.max(0, offset - PAGE_SIZE))}
        disabled={offset === 0}
      >
        Previous
      </Button>
      <Button
        tone="quiet"
        onClick={() => onChange(offset + PAGE_SIZE)}
        disabled={offset + PAGE_SIZE >= total}
      >
        Next
      </Button>
    </nav>
  );
}

function UnmatchedTotals({ totals }: { totals: Result["unmatchedTotals"] }) {
  return (
    <section aria-label="Unmatched totals" className="my-4 rounded-xl border border-line p-3">
      <h2 className="m-0 text-sm font-semibold">Unmatched totals</h2>
      {totals.length ? (
        <dl className="mb-0 flex flex-wrap gap-x-6 gap-y-2 text-sm">
          {totals.map((total) => (
            <div key={total.currency}>
              <dt className="text-muted">
                {total.currency} · {total.count} {total.count === 1 ? "row" : "rows"}
              </dt>
              <dd className="m-0 flex flex-wrap gap-x-3 font-mono">
                <span>In {statementAmount(total.inflowMinor, total.currency)}</span>
                <span>Out {statementAmount(total.outflowMinor, total.currency)}</span>
                <span>Net {statementAmount(total.netMinor, total.currency)}</span>
              </dd>
            </div>
          ))}
        </dl>
      ) : (
        <p className="mt-1 mb-0 text-sm text-muted">
          No unmatched rows in this date and currency range.
        </p>
      )}
    </section>
  );
}

function References({ reference, transactionId }: { reference: string; transactionId: string }) {
  return (
    <>
      {reference && <span className="block text-xs break-all text-muted">Ref {reference}</span>}
      {transactionId && (
        <span className="block text-xs break-all text-muted">ID {transactionId}</span>
      )}
    </>
  );
}

function Posting({ posting }: { posting: Pick<Match, "code" | "postedOn" | "memo"> }) {
  return (
    <>
      {posting.memo}{" "}
      <span className="text-muted">
        · {posting.code ?? "Journal entry"} · {fullDay(posting.postedOn)}
      </span>
    </>
  );
}

function ImportStatement({
  account,
  onClose,
  onDone,
}: {
  account: Account;
  onClose: () => void;
  onDone: () => Promise<void>;
}) {
  const [file, setFile] = useState<File | null>(null);
  const [currency, setCurrency] = useState("");
  const [checked, setChecked] = useState<{
    file: File;
    input: Parameters<typeof client.ledger.reconciliation.preview>[0];
    data: Preview;
  } | null>(null);
  const preview =
    checked?.file === file && (checked?.input.currency ?? "") === currency ? checked : null;
  const invalid = Boolean(
    preview && (preview.data.errors.length || preview.data.rows.some((row) => row.errors.length)),
  );
  return (
    <FormDialog
      title="Import a bank statement"
      sub={<AccountPath path={account.path} wrap />}
      submit={preview ? "Import rows" : "Preview CSV"}
      busy={!file || invalid}
      wide
      onClose={onClose}
      onSubmit={async () => {
        if (!file) {
          return "Choose a CSV file first.";
        }
        if (preview) {
          const result = await client.ledger.reconciliation.import(preview.input);
          await onDone();
          toast(`${result.imported} imported, ${result.duplicates} skipped as duplicates`);
          onClose();
          return null;
        }
        if (file.size > MAX_CSV_BYTES) {
          return "A statement can be up to 500 KB.";
        }
        if (currency && !CURRENCY_CODE.test(currency)) {
          return "Use a three-letter currency code.";
        }
        const input = {
          accountId: account.id,
          currency: currency || undefined,
          csv: await file.text(),
        };
        const data = await client.ledger.reconciliation.preview(input);
        setChecked({ file, input, data });
        return null;
      }}
    >
      <p className="m-0 text-sm text-muted">
        Use date, amount and description columns. Dates use YYYY-MM-DD and amounts are signed
        decimals. Optional columns are currency, reference and id. Use the bank’s transaction ID
        when statements overlap.
      </p>
      <div className="flex flex-wrap items-end gap-3">
        <label className="flex min-w-0 flex-col gap-1.5 text-sm text-muted">
          Statement CSV
          <input
            type="file"
            accept=".csv,text/csv"
            className="max-w-full"
            onChange={(event) => {
              setFile(event.target.files?.[0] ?? null);
              setChecked(null);
            }}
          />
        </label>
        {account.currency ? (
          <span className="text-sm text-muted">{account.currency}</span>
        ) : (
          <TextField
            label="Currency for rows without one"
            value={currency}
            placeholder="e.g. USD"
            onChange={(value) => {
              setCurrency(value.trim().toUpperCase());
              setChecked(null);
            }}
            maxLength={3}
          />
        )}
      </div>
      {preview && <PreviewRows preview={preview.data} invalid={invalid} />}
    </FormDialog>
  );
}

function PreviewRows({ preview, invalid }: { preview: Preview; invalid: boolean }) {
  const duplicates = preview.rows.filter((row) => row.duplicate).length;
  return (
    <>
      {preview.errors.length > 0 && (
        <ul role="alert" className="m-0 pl-5 text-sm text-bad">
          {preview.errors.map((error) => (
            <li key={error}>{error}</li>
          ))}
        </ul>
      )}
      {preview.rows.length > 0 && (
        <>
          <p role="status" className="m-0 text-sm text-muted">
            {invalid
              ? "Correct the errors in the CSV and select it again."
              : `${preview.rows.length - duplicates} ready to import · ${duplicates} duplicates to skip`}
          </p>
          <div className="max-h-[45vh] overflow-auto rounded-xl border border-line">
            <table className="w-full border-collapse text-sm">
              <caption className="sr-only">Preview for {preview.account.path}</caption>
              <thead className={`sticky top-0 ${TABLE_HEAD}`}>
                <tr>
                  {["Row", "Date", "Description", "Amount", "Validation"].map((label) => (
                    <th key={label} scope="col" className={CELL}>
                      {label}
                    </th>
                  ))}
                </tr>
              </thead>
              <tbody>
                {preview.rows.map((row) => (
                  <tr key={row.rowNumber} className="border-t border-line">
                    <td className={CELL}>{row.rowNumber}</td>
                    <td className={`${CELL} whitespace-nowrap`}>{row.postedOn ?? "—"}</td>
                    <td className={`${CELL} min-w-28 break-words`}>
                      {row.description}
                      <References reference={row.reference} transactionId={row.transactionId} />
                    </td>
                    <td className={`${CELL} font-mono whitespace-nowrap`}>
                      {row.currency && row.amountMinor !== null
                        ? statementAmount(row.amountMinor, row.currency)
                        : (row.currency ?? "—")}
                    </td>
                    <td className={`${CELL} min-w-28`}>
                      {row.errors.length ? (
                        <ul className="m-0 list-none space-y-1 p-0 text-bad">
                          {row.errors.map((error) => (
                            <li key={error}>{error}</li>
                          ))}
                        </ul>
                      ) : row.duplicate ? (
                        "Duplicate · skip"
                      ) : (
                        "Ready"
                      )}
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        </>
      )}
    </>
  );
}

type SelectedPosting = {
  posting: Match;
  text: string;
  availableMinor?: number;
};

function MatchStatement({
  row,
  onClose,
  onDone,
}: {
  row: Row;
  onClose: () => void;
  onDone: () => Promise<void>;
}) {
  const [search, setSearch] = useState("");
  const [from, setFrom] = useState("");
  const [to, setTo] = useState("");
  const [offset, setOffset] = useState(0);
  const [confirmUnmatch, setConfirmUnmatch] = useState(false);
  const [selected, setSelected] = useState<Array<SelectedPosting>>(() =>
    row.matches.map((posting) => ({
      posting,
      text: minorToDecimal(posting.amountMinor, row.currency),
    })),
  );
  const dateError = Boolean(from && to && from > to);
  const candidates = useQuery({
    ...orpc.ledger.reconciliation.candidates.queryOptions({
      input: {
        rowId: row.id,
        search: search.trim() || undefined,
        from: from || undefined,
        to: to || undefined,
        limit: PAGE_SIZE,
        offset,
      },
    }),
    enabled: !dateError && !confirmUnmatch,
  });
  const parsed = selected.map(({ posting, text, availableMinor }) => {
    const candidate = candidates.data?.rows.find((one) => one.lineId === posting.lineId);
    const available = candidate?.availableMinor ?? availableMinor;
    const amountMinor = decimalToMinor(text, row.currency);
    const valid = Boolean(
      !candidate?.locked &&
      amountMinor &&
      Math.sign(amountMinor) === Math.sign(available ?? posting.amountMinor) &&
      (available === undefined || Math.abs(amountMinor) <= Math.abs(available)),
    );
    return { posting, amountMinor, available, valid };
  });
  const total = parsed.reduce((sum, item) => sum + BigInt(item.amountMinor ?? 0), 0n);
  const remaining = BigInt(row.amountMinor) - total;
  const canSave = selected.length > 0 && parsed.every((one) => one.valid) && remaining === 0n;

  const add = (posting: Candidate) => {
    setSelected((current) => [
      ...current,
      {
        posting,
        text: minorToDecimal(posting.availableMinor, row.currency),
        availableMinor: posting.availableMinor,
      },
    ]);
  };

  return (
    <FormDialog
      title={
        confirmUnmatch
          ? "Unmatch statement row"
          : row.matches.length
            ? "Edit statement match"
            : "Match statement row"
      }
      sub={`${row.description || row.reference || "Statement row"} · ${fullDay(row.postedOn)} · ${statementAmount(row.amountMinor, row.currency)}`}
      submit={confirmUnmatch ? "Confirm unmatch" : "Save match"}
      tone={confirmUnmatch ? "danger" : "primary"}
      busy={!confirmUnmatch && !canSave}
      wide
      onClose={onClose}
      onSubmit={async () => {
        if (confirmUnmatch) {
          await client.ledger.reconciliation.unmatch({ rowId: row.id });
        } else {
          await client.ledger.reconciliation.match({
            rowId: row.id,
            allocations: parsed.flatMap(({ posting, amountMinor }) =>
              amountMinor ? [{ lineId: posting.lineId, amountMinor }] : [],
            ),
          });
        }
        await onDone();
        toast(confirmUnmatch ? "Statement row unmatched" : "Statement row matched");
        onClose();
        return null;
      }}
    >
      {confirmUnmatch ? (
        <>
          <p className="m-0 text-sm text-muted">
            Release all postings allocated to this statement row?
          </p>
          <div>
            <Button tone="quiet" onClick={() => setConfirmUnmatch(false)}>
              Back to match
            </Button>
          </div>
        </>
      ) : (
        <>
          <section aria-label="Selected postings" className="rounded-xl border border-line p-3">
            <div className="flex flex-wrap items-center justify-between gap-2">
              <h3 className="m-0 text-sm font-semibold">Selected postings</h3>
              {row.matches.length > 0 && (
                <Button tone="quiet" onClick={() => setConfirmUnmatch(true)}>
                  Unmatch
                </Button>
              )}
            </div>
            {selected.length ? (
              <ul className="m-0 list-none p-0">
                {selected.map(({ posting, text }, index) => (
                  <li
                    key={posting.lineId}
                    className="flex flex-wrap items-end gap-2 border-b border-line py-2"
                  >
                    <div className="min-w-32 flex-1 break-words text-sm">
                      <Posting posting={posting} />
                    </div>
                    <TextField
                      label={`Allocation (${row.currency})`}
                      aria-label={`Allocation for ${posting.memo} ${posting.code ?? ""} ${index + 1}`}
                      className="w-32"
                      inputMode="decimal"
                      value={text}
                      maxLength={30}
                      aria-invalid={!parsed[index].valid}
                      onChange={(value) =>
                        setSelected((current) =>
                          current.map((one) =>
                            one.posting.lineId === posting.lineId ? { ...one, text: value } : one,
                          ),
                        )
                      }
                    />
                    <Button
                      tone="quiet"
                      aria-label={`Remove ${posting.memo} ${posting.code ?? ""} from match`}
                      onClick={() =>
                        setSelected((current) =>
                          current.filter((one) => one.posting.lineId !== posting.lineId),
                        )
                      }
                    >
                      Remove
                    </Button>
                    {!parsed[index].valid && (
                      <p role="alert" className="m-0 w-full text-xs text-bad">
                        Enter a nonzero signed amount within the posting’s available balance
                        {parsed[index].available === undefined
                          ? "."
                          : ` (${statementAmount(parsed[index].available, row.currency)}).`}
                      </p>
                    )}
                  </li>
                ))}
              </ul>
            ) : (
              <p className="mt-1 mb-0 text-sm text-muted">
                Choose one or more postings. Edit the allocation to use part of a posting.
              </p>
            )}
            <p role="status" className="mt-2 mb-0 text-sm text-muted">
              Allocated{" "}
              <strong className="font-mono text-ink">{statementAmount(total, row.currency)}</strong>
              {" · "}Remaining{" "}
              <strong className="font-mono text-ink">
                {statementAmount(remaining, row.currency)}
              </strong>
            </p>
          </section>
          <section aria-label="Available postings">
            <h3 className="m-0 mb-2 text-sm font-semibold">Available postings</h3>
            <div className="mb-2 flex flex-wrap items-end gap-2">
              <TextField
                label="Find postings"
                value={search}
                className="min-w-40 flex-1"
                placeholder="Memo, payee, reference or entry code"
                maxLength={100}
                onChange={(value) => {
                  setSearch(value);
                  setOffset(0);
                }}
              />
              <DateFields
                from={from}
                to={to}
                onFrom={(value) => {
                  setFrom(value);
                  setOffset(0);
                }}
                onTo={(value) => {
                  setTo(value);
                  setOffset(0);
                }}
              />
            </div>
            {dateError ? (
              <p role="alert" className="text-sm text-bad">
                The end date must be on or after the start date.
              </p>
            ) : candidates.isPending ? (
              <TableSkeleton rows={4} />
            ) : candidates.isError ? (
              <p className="text-sm text-bad">
                Couldn’t read the available postings. {messageOf(candidates.error, "")}{" "}
                <Button tone="quiet" onClick={() => void candidates.refetch()}>
                  Try again
                </Button>
              </p>
            ) : (
              <>
                {candidates.data.rows.length ? (
                  <ul className="m-0 max-h-56 list-none divide-y divide-line overflow-y-auto rounded-xl border border-line p-0">
                    {candidates.data.rows.map((posting) => {
                      const added = selected.some((one) => one.posting.lineId === posting.lineId);
                      return (
                        <li
                          key={posting.lineId}
                          className="flex flex-wrap items-center gap-2 px-3 py-2 text-sm"
                        >
                          <div className="min-w-32 flex-1 break-words">
                            <Posting posting={posting} />
                            <References reference={posting.reference} transactionId="" />
                            <div className="font-mono text-xs text-muted">
                              {statementAmount(posting.availableMinor, row.currency)} available
                              {posting.availableMinor !== posting.amountMinor &&
                                ` of ${statementAmount(posting.amountMinor, row.currency)}`}
                            </div>
                          </div>
                          <Button
                            tone="quiet"
                            disabled={added || posting.locked || selected.length >= MAX_ALLOCATIONS}
                            aria-label={`Add ${posting.memo} ${posting.code ?? ""} to match`}
                            onClick={() => add(posting)}
                          >
                            {posting.locked ? "Closed period" : added ? "Selected" : "Add"}
                          </Button>
                        </li>
                      );
                    })}
                  </ul>
                ) : (
                  <p className="text-sm text-muted">No available postings in this view.</p>
                )}
                <Pagination
                  offset={offset}
                  total={candidates.data.total}
                  onChange={setOffset}
                  label="postings"
                />
              </>
            )}
            {selected.length >= MAX_ALLOCATIONS && (
              <p className="mb-0 text-xs text-muted">
                A statement row can match up to {MAX_ALLOCATIONS} postings.
              </p>
            )}
          </section>
        </>
      )}
    </FormDialog>
  );
}
