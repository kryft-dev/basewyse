// Plain-text journals in ledger-cli's format, as hledger reads and writes it (CONTEXT.md, Ledger):
// how a ledger kept in a Git repository moves into Basewyse, and how Basewyse's ledger stays
// readable outside it. Printing then parsing gives back the same ledger, and printing that gives
// back the same text: the round trip the tests check.
//
// What is understood:
// - `YYYY-MM-DD [*|!] [(CODE)] Payee | Memo` transactions, with `; key: value` tags on the lines
//   below (`ref:`, `note:`, `receipt:` or `invoice:`, `source:`; any other goes into the notes).
// - Postings `Account  AMOUNT [@ unit price | @@ total price] [= assertion] [; comment]`, with the
//   commodity before or after the number, thousands separators, and one posting per transaction
//   whose amount is left out.
// - `account`, `commodity`, `D` (default commodity), `P` (market prices) and `include` directives.
//   Periodic (`~`) and automated (`=`) transactions are skipped and counted.
import { decimalToMinor, minorToDecimal } from "@basewyse/db/currencies";

const SYMBOLS = new Map<string, string>([
  ["$", "USD"],
  ["US$", "USD"],
  ["€", "EUR"],
  ["£", "GBP"],
  ["Rs", "PKR"],
  ["Rs.", "PKR"],
  ["₨", "PKR"],
  ["₹", "INR"],
  ["¥", "JPY"],
]);

export interface JournalAccount {
  path: string;
  kind: "asset" | "liability" | "equity" | "income" | "expense" | null;
  cash: boolean;
  sensitive: boolean;
  receiptRequired: boolean;
  deductible: boolean;
  currency: string | null;
}

export interface JournalPosting {
  account: string;
  currency: string;
  amountMinor: number;
  /** Its value in base when the journal said (`@@`, `@`), or it is in base. */
  baseMinor?: number;
}

export interface JournalTransaction {
  date: string;
  code: string | null;
  payee: string;
  memo: string;
  notes: string;
  reference: string;
  source: string | null;
  receipts: Array<string>;
  postings: Array<JournalPosting>;
  /** Where it starts, for messages: `file:line`. */
  at: string;
}

export interface ParsedJournal {
  accounts: Map<string, JournalAccount>;
  transactions: Array<JournalTransaction>;
  /** `P` directives: one unit of `currency` was worth `price` of `in` on `date`. */
  prices: Array<{ date: string; currency: string; price: string; in: string }>;
  skipped: number;
  problems: Array<string>;
}

// ---------------------------------------------------------------------------------------------
// Printing

export interface PrintEntry {
  postedOn: string;
  code: string | null;
  payee: string;
  memo: string;
  notes: string;
  reference: string;
  source: string;
  receipts: Array<string>;
  lines: Array<{ path: string; currency: string; amountMinor: number; baseMinor: number }>;
}

const TYPE_OF = { asset: "A", liability: "L", equity: "E", income: "R", expense: "X" } as const;

const oneLine = (text: string) => text.replaceAll(/\s*\n\s*/g, " ").trim();

/** A ledger as a journal: account directives, then every entry in date order. */
export function printJournal(input: {
  base: string;
  title: string;
  accounts: Array<Omit<JournalAccount, "kind"> & { kind: keyof typeof TYPE_OF }>;
  entries: Array<PrintEntry>;
}): string {
  const out: Array<string> = [`; ${input.title}`, `; Base currency ${input.base}.`, ""];
  const commodities = new Set<string>([input.base]);
  for (const entry of input.entries) {
    for (const line of entry.lines) {
      commodities.add(line.currency);
    }
  }
  for (const commodity of [...commodities].sort()) {
    out.push(`commodity ${commodity}`);
  }
  out.push("");
  for (const account of [...input.accounts].sort((a, b) => a.path.localeCompare(b.path))) {
    const tags = [
      `type: ${account.cash && account.kind === "asset" ? "C" : TYPE_OF[account.kind]}`,
      account.sensitive ? "sensitive: true" : null,
      account.receiptRequired ? "receipt: required" : null,
      account.deductible ? null : "deductible: false",
      account.currency ? `currency: ${account.currency}` : null,
    ].filter(Boolean);
    out.push(`account ${account.path}  ; ${tags.join(", ")}`);
  }
  for (const entry of input.entries) {
    out.push("");
    const description = entry.payee
      ? `${oneLine(entry.payee).replaceAll("|", "/")} | ${oneLine(entry.memo)}`
      : oneLine(entry.memo);
    out.push(`${entry.postedOn}${entry.code ? ` (${entry.code})` : ""} ${description}`.trimEnd());
    if (entry.source && entry.source !== "manual" && entry.source !== "import") {
      out.push(`    ; source: ${entry.source}`);
    }
    if (entry.reference) {
      out.push(`    ; ref: ${oneLine(entry.reference)}`);
    }
    for (const note of entry.notes.split("\n").filter((one) => one.trim())) {
      out.push(`    ; note: ${note.trim()}`);
    }
    for (const receipt of entry.receipts) {
      out.push(`    ; receipt: ${oneLine(receipt)}`);
    }
    const lines = [...entry.lines].sort(
      (a, b) =>
        b.amountMinor - a.amountMinor ||
        a.path.localeCompare(b.path) ||
        a.currency.localeCompare(b.currency),
    );
    for (const line of lines) {
      const amount = `${minorToDecimal(line.amountMinor, line.currency)} ${line.currency}`;
      const price =
        line.currency === input.base
          ? ""
          : ` @@ ${minorToDecimal(Math.abs(line.baseMinor), input.base)} ${input.base}`;
      out.push(`    ${line.path.padEnd(44)}  ${amount.padStart(20)}${price}`);
    }
  }
  return `${out.join("\n")}\n`;
}

// ---------------------------------------------------------------------------------------------
// Parsing

/** An amount as written: a number with its commodity before or after, either sign. */
function parseAmount(
  text: string,
  fallback: string | null,
): { currency: string; minor: number } | null {
  const clean = text.trim();
  const match =
    /^(-)?\s*([^\d\s.,+-]+)?\s*([+-]?[\d][\d,._ ]*(?:\.\d+)?)\s*([^\d\s.,;@=+-][^\s;@=]*)?$/.exec(
      clean,
    );
  if (!match) {
    return null;
  }
  const symbol = (match[2] ?? match[4] ?? "").trim();
  const commodity = symbol ? (SYMBOLS.get(symbol) ?? symbol.toUpperCase()) : fallback;
  if (!commodity || !/^[A-Z]{3}$/.test(commodity)) {
    return null;
  }
  const number = match[3].replaceAll(" ", "");
  const minor = decimalToMinor(number, commodity);
  if (minor === null) {
    return null;
  }
  return { currency: commodity, minor: match[1] === "-" ? -minor : minor };
}

/** Tags in a comment: `key: value`, separated by commas when on one line. */
function tagsOf(comment: string): Array<[string, string]> {
  const tags: Array<[string, string]> = [];
  for (const part of comment.split(/,(?=\s*[\w-]+:)/)) {
    const match = /^\s*([\w-]+):\s*(.*)$/.exec(part);
    if (match) {
      tags.push([match[1].toLowerCase(), match[2].trim()]);
    }
  }
  return tags;
}

const KIND_OF_TYPE = new Map<string, JournalAccount["kind"]>([
  ["a", "asset"],
  ["c", "asset"],
  ["l", "liability"],
  ["e", "equity"],
  ["r", "income"],
  ["x", "expense"],
  ["asset", "asset"],
  ["cash", "asset"],
  ["liability", "liability"],
  ["equity", "equity"],
  ["revenue", "income"],
  ["expense", "expense"],
]);

/**
 * Parses journal files. `files` maps a name to its text; `main` is where to start, and `include`
 * directives are followed among the other files, by path relative to the including file.
 */
export function parseJournal(
  files: Map<string, string>,
  main: string,
  base: string,
): ParsedJournal {
  const parsed: ParsedJournal = {
    accounts: new Map(),
    transactions: [],
    prices: [],
    skipped: 0,
    problems: [],
  };
  let fallback: string | null = null;
  const seen = new Set<string>();

  const readFile = (name: string) => {
    if (seen.has(name)) {
      return;
    }
    seen.add(name);
    const text = files.get(name);
    if (text === undefined) {
      parsed.problems.push(`${name}: not among the files given.`);
      return;
    }
    const folder = name.includes("/") ? name.slice(0, name.lastIndexOf("/") + 1) : "";
    const lines = text.replaceAll("\r\n", "\n").split("\n");
    let current: JournalTransaction | null = null;
    let skipping = false;
    const finish = () => {
      if (current) {
        parsed.transactions.push(current);
        current = null;
      }
    };
    for (const [index, raw] of lines.entries()) {
      const at = `${name}:${index + 1}`;
      const line = raw.replace(/\s+$/, "");
      if (line === "") {
        finish();
        skipping = false;
        continue;
      }
      if (/^\s/.test(line)) {
        if (skipping) {
          continue;
        }
        const body = line.trim();
        if (body.startsWith(";") || body.startsWith("#")) {
          if (current) {
            for (const [key, value] of tagsOf(body.slice(1))) {
              if (key === "ref") {
                current.reference = value;
              } else if (key === "note") {
                current.notes = current.notes ? `${current.notes}\n${value}` : value;
              } else if (key === "receipt" || key === "invoice") {
                current.receipts.push(value);
              } else if (key === "source") {
                current.source = value;
              } else if (key !== "id") {
                current.notes = current.notes
                  ? `${current.notes}\n${key}: ${value}`
                  : `${key}: ${value}`;
              }
            }
          }
          continue;
        }
        if (!current) {
          continue;
        }
        const [posting] = body.split(/\s;/);
        const match = /^(?:[*!]\s+)?(\S(?:.*?\S)?)(?:(?:\s{2,}|\t)\s*(.*))?$/.exec(posting.trim());
        if (!match) {
          parsed.problems.push(`${at}: cannot read this posting.`);
          continue;
        }
        const account = match[1];
        if (/^[([]/.test(account)) {
          parsed.problems.push(`${at}: virtual postings are skipped.`);
          continue;
        }
        const rest = (match[2] ?? "").split("=")[0].trim();
        if (!rest) {
          current.postings.push({ account, currency: "", amountMinor: 0 });
          continue;
        }
        const [amountText, priceText] = rest.split(/@@|@/);
        const total = rest.includes("@@");
        const amount = parseAmount(amountText, fallback);
        if (!amount) {
          parsed.problems.push(`${at}: cannot read the amount "${amountText.trim()}".`);
          continue;
        }
        const posted: JournalPosting = {
          account,
          currency: amount.currency,
          amountMinor: amount.minor,
        };
        if (priceText !== undefined) {
          const price = parseAmount(priceText, fallback);
          if (!price || price.currency !== base) {
            parsed.problems.push(`${at}: a price must be in the base currency ${base}.`);
            continue;
          }
          const absolute = Math.abs(price.minor);
          posted.baseMinor = total
            ? Math.sign(amount.minor) * absolute
            : Math.round((amount.minor * absolute) / 10 ** decimalsOf(amount.currency));
        } else if (amount.currency === base) {
          posted.baseMinor = amount.minor;
        }
        current.postings.push(posted);
        continue;
      }
      finish();
      if (line.startsWith(";") || line.startsWith("#") || line.startsWith("*")) {
        continue;
      }
      const date =
        /^(\d{4})[-/.](\d{2})[-/.](\d{2})(?:=\S+)?\s*([*!])?\s*(?:\(([^)]*)\))?\s*(.*)$/.exec(line);
      if (date) {
        const description = date[6].split(/\s;/)[0].trim();
        const [payee, ...memo] = description.split("|");
        current = {
          date: `${date[1]}-${date[2]}-${date[3]}`,
          code: date[5]?.trim() || null,
          payee: memo.length > 0 ? payee.trim() : "",
          memo: memo.length > 0 ? memo.join("|").trim() : description,
          notes: "",
          reference: "",
          source: null,
          receipts: [],
          postings: [],
          at,
        };
        continue;
      }
      if (line.startsWith("~") || line.startsWith("=")) {
        parsed.skipped += 1;
        skipping = true;
        continue;
      }
      const directive = /^(\S+)\s*(.*)$/.exec(line);
      const word = directive?.[1] ?? "";
      const rest = directive?.[2] ?? "";
      if (word === "include") {
        const target = rest.trim();
        const path = target.startsWith("/") ? target.slice(1) : `${folder}${target}`;
        readFile(normalise(path));
      } else if (word === "account") {
        const [path, comment = ""] = rest.split(/\s{2,};|\t;|\s;/);
        const tags = new Map(tagsOf(comment));
        const type = (tags.get("type") ?? "").toLowerCase();
        parsed.accounts.set(path.trim(), {
          path: path.trim(),
          kind: KIND_OF_TYPE.get(type) ?? null,
          cash: type === "c" || type === "cash" || tags.get("cash") === "true",
          sensitive: tags.get("sensitive") === "true",
          receiptRequired: tags.get("receipt") === "required",
          deductible: tags.get("deductible") !== "false",
          currency: tags.get("currency") ?? null,
        });
      } else if (word === "D") {
        fallback = parseAmount(rest, null)?.currency ?? fallback;
      } else if (word === "P") {
        const price = /^(\d{4}-\d{2}-\d{2})\s+(\S+)\s+(.+)$/.exec(rest.trim());
        const commodity = price ? (SYMBOLS.get(price[2]) ?? price[2]) : null;
        const value = price ? /^([\d.,]+)\s*([A-Z]{3})$/.exec(price[3].trim()) : null;
        if (price && commodity && value) {
          parsed.prices.push({
            date: price[1],
            currency: commodity,
            price: value[1].replaceAll(",", ""),
            in: value[2],
          });
        }
      } else if (!KNOWN_DIRECTIVES.has(word)) {
        parsed.problems.push(`${at}: "${word}" is not understood and was skipped.`);
      }
    }
    finish();
  };
  readFile(normalise(main));
  return parsed;
}

/** Directives that change nothing Basewyse keeps. */
const KNOWN_DIRECTIVES = new Set([
  "commodity",
  "alias",
  "payee",
  "tag",
  "decimal-mark",
  "year",
  "Y",
]);

const decimalsOf = (currency: string) => {
  const one = minorToDecimal(1, currency);
  return one.includes(".") ? one.split(".")[1].length : 0;
};

function normalise(path: string) {
  const parts: Array<string> = [];
  for (const part of path.replaceAll("\\", "/").split("/")) {
    if (part === "..") {
      parts.pop();
    } else if (part && part !== ".") {
      parts.push(part);
    }
  }
  return parts.join("/");
}
