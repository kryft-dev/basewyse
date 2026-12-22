import { decimalToMinor } from "@basewyse/db/currencies";
import { createHash } from "node:crypto";
import { z } from "zod";

import { Currency, Day } from "./pipeline.ts";

const MAX_ROWS = 2000;
const MAX_BYTES = 500_000;

export const StatementCsv = z.string().max(MAX_BYTES);

export const StatementPreviewRow = z.object({
  rowNumber: z.number().int(),
  postedOn: Day.nullable(),
  currency: Currency.nullable(),
  amountMinor: z.int().nullable(),
  description: z.string(),
  reference: z.string(),
  transactionId: z.string(),
  errors: z.array(z.string()),
  duplicate: z.boolean(),
});

type PreviewRow = z.infer<typeof StatementPreviewRow> & { sourceKey: string };

type CsvRecord = { rowNumber: number; cells: Array<string> };

interface CsvRead {
  records: Array<CsvRecord>;
  errors: Array<string>;
}

function csvRecords(csv: string): CsvRead {
  if (Buffer.byteLength(csv, "utf8") > MAX_BYTES) {
    return { records: [], errors: ["A statement can be up to 500 KB."] };
  }
  if (csv.includes("\0")) {
    return { records: [], errors: ["The CSV contains an invalid character."] };
  }
  const records: Array<CsvRecord> = [];
  const source = csv.replace(/^\uFEFF/, "").replaceAll(/\r\n?/g, "\n");
  let cells: Array<string> = [];
  let value = "";
  let line = 1;
  let rowNumber = 1;
  let quoted = false;
  let afterQuote = false;

  // A final newline flushes the last cell or record. Quoted line breaks stay in the cell.
  for (let index = 0; index <= source.length; index += 1) {
    const char = source[index] ?? "\n";
    if (quoted) {
      if (char === '"' && source[index + 1] === '"') {
        value += '"';
        index += 1;
      } else if (char === '"') {
        quoted = false;
        afterQuote = true;
      } else {
        value += char;
        if (char === "\n") {
          line += 1;
        }
      }
    } else if (char === "," || char === "\n") {
      cells.push(value.trim());
      value = "";
      afterQuote = false;
      if (char === "\n") {
        if (cells.some(Boolean)) {
          records.push({ rowNumber, cells });
        }
        if (records.length > MAX_ROWS + 1) {
          return { records: [], errors: [`A statement can contain up to ${MAX_ROWS} rows.`] };
        }
        cells = [];
        line += 1;
        rowNumber = line;
      }
    } else if (char === '"' && value === "" && !afterQuote) {
      quoted = true;
    } else if (char === '"' || afterQuote) {
      return { records, errors: [`Invalid CSV quoting on row ${rowNumber}.`] };
    } else {
      value += char;
    }
  }
  return { records, errors: quoted ? [`Unclosed CSV quote on row ${rowNumber}.`] : [] };
}

const sha256 = (text: string) => createHash("sha256").update(text).digest("hex");

const decimal = /^[+-]?(?:\d+|\d{1,3}(?:,\d{3})+)(?:\.\d+)?$/;

interface StatementRead {
  rows: Array<PreviewRow>;
  errors: Array<string>;
}

export function parseStatement(
  csv: string,
  accountCurrency: string | null,
  fallbackCurrency?: string,
): StatementRead {
  const { records, errors } = csvRecords(csv);
  if (errors.length) {
    return { rows: [], errors };
  }
  const [header, ...body] = records;
  const headers = header?.cells.map((name) => name.toLowerCase()) ?? [];
  if (!["date", "amount", "description"].every((name) => headers.includes(name))) {
    return { rows: [], errors: ["Include date, amount and description columns in the CSV."] };
  }
  if (new Set(headers).size !== headers.length) {
    return { rows: [], errors: ["CSV column names must be unique."] };
  }
  if (body.length === 0) {
    return { rows: [], errors: ["This statement has no rows."] };
  }
  if (accountCurrency && fallbackCurrency && accountCurrency !== fallbackCurrency) {
    return { rows: [], errors: [`This account uses ${accountCurrency}.`] };
  }

  const seen = new Map<string, PreviewRow>();
  const occurrences = new Map<string, number>();
  const rows = body.map(({ rowNumber, cells }): PreviewRow => {
    const cell = (name: string) => cells[headers.indexOf(name)] ?? "";
    const postedOn = Day.safeParse(cell("date")).data ?? null;
    const currencyInput = cell("currency") || fallbackCurrency || accountCurrency || "";
    const currency = Currency.safeParse(currencyInput).data ?? null;
    const amount = cell("amount");
    const amountMinor = currency && decimal.test(amount) ? decimalToMinor(amount, currency) : null;
    const description = cell("description");
    const reference = cell("reference");
    const transactionId = cell("id");
    const row: PreviewRow = {
      rowNumber,
      postedOn,
      currency,
      amountMinor,
      description,
      reference,
      transactionId,
      errors: [],
      duplicate: false,
      sourceKey: "",
    };
    if (cells.length !== headers.length) {
      row.errors.push("Column count differs from the header.");
    }
    if (!postedOn || postedOn.startsWith("0000")) {
      row.errors.push("Use a valid date in YYYY-MM-DD format.");
    }
    if (!currency) {
      row.errors.push("Use a three-letter currency code, such as USD.");
    } else if (accountCurrency && accountCurrency !== currency) {
      row.errors.push(`This account uses ${accountCurrency}.`);
    }
    if (amountMinor === null || amountMinor === 0) {
      row.errors.push("Enter a nonzero signed decimal amount at the currency's precision.");
    }
    if (description.length > 1000 || reference.length > 300 || transactionId.length > 300) {
      row.errors.push(
        "Use up to 1,000 characters for description and 300 each for reference and ID.",
      );
    }
    if (row.errors.length) {
      return row;
    }

    if (transactionId) {
      row.sourceKey = `id:${sha256(transactionId)}`;
      const key = `${currency}:${row.sourceKey}`;
      const previous = seen.get(key);
      if (previous && !sameStatementRow(previous, row)) {
        row.errors.push("This transaction ID appears with different statement details.");
      } else {
        row.duplicate = !!previous;
        seen.set(key, row);
      }
    } else {
      // Identical ID-less rows in one export are individual transactions. Preserve their count
      // on reimport, even when the file's ordering changes.
      const fingerprint = sha256(
        JSON.stringify([postedOn, currency, amountMinor, description, reference]),
      );
      const occurrence = (occurrences.get(fingerprint) ?? 0) + 1;
      occurrences.set(fingerprint, occurrence);
      row.sourceKey = `row:${fingerprint}:${occurrence}`;
    }
    return row;
  });
  return { rows, errors };
}

type StatementDetails = Pick<PreviewRow, "postedOn" | "amountMinor" | "description" | "reference">;

export function sameStatementRow(left: StatementDetails, right: StatementDetails) {
  return (
    left.postedOn === right.postedOn &&
    left.amountMinor === right.amountMinor &&
    left.description === right.description &&
    left.reference === right.reference
  );
}
