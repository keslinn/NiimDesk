import { calendarPlan } from "./calendar_fields";
import { hasInlineSequence, sequenceIssue, type Sequence, type SequenceIssue } from "./sequence";
import type { LegacyPrintTaskName as PrintTaskName } from "$/printer-adapter/task";
import { csvParseRows } from "d3-dsv";
import type { BatchIssue, BatchParseResult, BatchPrintRow, BatchRow, FabricJson } from "$/types";
import { util, iMatrix, type TMat2D } from "fabric";
import { encodeQr, qrGeometry, qrIssueDetail } from "./qrcode";
import { printFailureText } from "$/locale/print_failure";
import { readStatusLocale } from "$/locale/printer_status";
import { OBJECT_SIZE_DEFAULTS } from "$/defaults";
import { encodeBarcode, barcodeHeightIssue } from "$/utils/barcode";
import { extractVariableKeys, printContent } from "$/utils/canvas_preprocess";
import {
  pdfFailureLocationFromRow,
  pdfFailureLocationFields,
  type PdfFailureLocation,
  type PrintFailure,
  type PrintFailureReason,
} from "$/utils/print_failure";
import { batchIssueText } from "$/locale/data_dialog";

const errorMessage = (error: unknown): string => error instanceof Error ? error.message : `${error}`;

// d3-dsv decodes valid quoted fields but also recovers from malformed quotes.
function csvQuoteIssue(data: string): BatchIssue | undefined {
  let state: "start" | "plain" | "quoted" | "closed" = "start";
  let line = 1;
  let openingLine = 1;
  for (let i = 0; i < data.length; i++) {
    const char = data[i];
    if (char === "\n" || (char === "\r" && data[i + 1] !== "\n")) line++;
    if (state === "quoted") {
      if (char === '"') state = "closed";
    } else if (char === '"') {
      if (state === "plain") return { code: "quote-in-unquoted", line };
      if (state === "start") openingLine = line;
      state = "quoted"; // opening quote or a doubled quote inside a field
    } else if (char === "," || char === "\r" || char === "\n") {
      state = "start";
    } else {
      if (state === "closed") return { code: "text-after-quote", line };
      state = "plain";
    }
  }
  if (state === "quoted") return { code: "unclosed-quote", line: openingLine };
}

/** Keep the original English diagnostics while carrying structured reasons. */
const parsedResult = (
  columns: string[],
  rows: BatchRow[],
  issues: BatchIssue[],
): BatchParseResult => ({
  columns,
  rows,
  issues,
  errors: issues.map((issue) => batchIssueText(issue, "en")),
  valid: issues.length === 0,
});

/** Parse and validate comma-separated batch data. */
export const parseBatchCsv = (data: string): BatchParseResult => {
  const issues: BatchIssue[] = [];
  let table: string[][];

  const source = data.replace(/^\uFEFF/, "");
  const quoteIssue = csvQuoteIssue(source);
  if (quoteIssue) return parsedResult([], [], [quoteIssue]);

  try {
    table = csvParseRows(source);
  } catch (error) {
    return parsedResult([], [], [{ code: "parse", detail: errorMessage(error) }]);
  }

  if (table.length === 0) {
    return parsedResult([], [], [{ code: "empty" }]);
  }

  const columns = table[0].map((column, index) => index === 0 ? column.replace(/^\uFEFF/, "") : column);
  const seen = new Set<string>();

  columns.forEach((column, index) => {
    if (column.length === 0) {
      issues.push({ code: "empty-header", column: index + 1 });
    } else if (seen.has(column)) {
      issues.push({ code: "duplicate-header", name: column });
    }
    seen.add(column);
  });

  const rows: BatchRow[] = [];

  table.slice(1).forEach((fields, index) => {
    const sourceRow = index + 1;
    if (fields.length !== columns.length) {
      issues.push({ code: "field-count", row: sourceRow, actual: fields.length, expected: columns.length });
      return;
    }

    const values: Record<string, string> = Object.create(null);
    columns.forEach((column, columnIndex) => {
      values[column] = fields[columnIndex].replaceAll("\\n", "\n");
    });

    const rawTimes = values.$times ?? "";
    let times = 1;
    if (rawTimes !== "") {
      if (!/^\d+$/.test(rawTimes)) {
        issues.push({ code: "times-invalid", row: sourceRow, value: rawTimes });
        times = 0;
      } else {
        times = Number(rawTimes);
        if (!Number.isSafeInteger(times)) {
          issues.push({ code: "times-unsafe", row: sourceRow, value: rawTimes });
          times = 0;
        }
      }
    }

    rows.push({ sourceRow, values, times });
  });

  if (rows.length === 0 && issues.length === 0) {
    issues.push({ code: "header-without-rows" });
  }

  return parsedResult(columns, rows, issues);
};

const textTypes = new Set(["text", "itext", "i-text", "textbox", "barcode", "qrcode"]);

// Fabric renders a clip path directly as a mask, even if its own visible flag is off.
export function* textObjects(value: unknown, printableOnly: boolean, mask = false, parent = iMatrix): Generator<{ obj: Record<string, unknown>; matrix: TMat2D }> {
  if (!value || typeof value !== "object") return;
  const obj = value as Record<string, unknown>;
  if (printableOnly && !mask && (obj.visible === false || obj.opacity === 0)) return;
  const type = typeof obj.type === "string" ? obj.type.toLowerCase() : "";
  const matrix = printableOnly ? util.multiplyTransformMatrices(parent, util.composeMatrix(obj)) : parent;
  if (textTypes.has(type)) yield { obj, matrix };
  if (type === "group" && Array.isArray(obj.objects)) {
    for (const child of obj.objects) yield* textObjects(child, printableOnly, false, matrix);
  }
  if (obj.clipPath && typeof obj.clipPath === "object") {
    const absolute = "absolutePositioned" in obj.clipPath && obj.clipPath.absolutePositioned;
    yield* textObjects(obj.clipPath, printableOnly, true, absolute ? iMatrix : matrix);
  }
}

export const extractCanvasVariableKeys = (canvasJson: FabricJson, headers?: ReadonlySet<string>, includeDates = true): string[] => {
  const result = new Set<string>();
  for (const root of canvasJson.objects) {
    for (const { obj } of textObjects(root, false)) {
      if (obj.labelDeskSequence !== undefined || typeof obj.text !== "string") continue;
      for (const key of extractVariableKeys(obj.text, headers, obj.labelDeskCsvBindings, includeDates, obj.labelDeskCsvFragments)) result.add(key);
    }
  }
  return [...result];
};

export interface PrintSequence {
  config: Sequence;
  issue?: SequenceIssue;
}

export function printSequence(canvas: FabricJson, fromCsv = false): PrintSequence | undefined {
  let config: Sequence | undefined;
  for (const root of canvas.objects) {
    for (const { obj } of textObjects(root, true)) {
      const standalone = obj.labelDeskSequence !== undefined;
      if (!standalone && !hasInlineSequence(obj)) continue;
      const value = (standalone ? obj.labelDeskSequence : obj.labelDeskInlineSequence) as Sequence;
      const issue = sequenceIssue(value, fromCsv);
      if (issue) return { config: value, issue };
      if ((standalone && obj.type !== "Textbox") || (config && JSON.stringify(config) !== JSON.stringify(value))) {
        return { config: value, issue: "conflict" };
      }
      config = value;
    }
  }
  return config && { config };
}

export const hasPrintableBarcode = (canvas: FabricJson): boolean => canvas.objects.some(root => {
  for (const { obj } of textObjects(root, true)) if (String(obj.type).toLowerCase() === "barcode") return true;
  return false;
});

/**
 * Validate only pages that will be rendered, using their final substituted
 * data. Returns the app-owned reason and its values so the result can be
 * re-rendered after a language change; the caller keeps the raw text too.
 */
export function codePrintFailure(
  canvas: FabricJson,
  rows: ReadonlyArray<{
    sourceRow?: number;
    sourcePage?: number;
    sequenceIndex?: number;
    values?: Record<string, string>;
    sourceLocation?: PdfFailureLocation;
    pdfSourcePage?: number;
    pdfPageMode?: "pages" | "csv";
    pdfPageFileName?: string;
  }>,
  formatDate: (format?: string) => string,
): PrintFailure | undefined {
  const calendar = calendarPlan(canvas.objects, formatDate);
  const failed = calendar.failure;
  if (failed?.issue) return { reason: { code: "calendar", number: failed.number, issue: failed.issue } };
  const barcodes = canvas.objects.flatMap(root => Array.from(textObjects(root, true)).filter(({ obj }) =>
    String(obj.type).toLowerCase() === "qrcode" ||
    String(obj.type).toLowerCase() === "barcode",
  ));
  if (!barcodes.length) return;
  for (const row of rows) {
    const sourcePage = row.sourcePage ?? row.pdfSourcePage;
    const locationFields = pdfFailureLocationFields(
      row.sourceLocation ?? pdfFailureLocationFromRow({
        sourceRow: row.sourceRow,
        pdfSourcePage: sourcePage,
        pdfPageMode: row.pdfPageMode,
        pdfPageFileName: row.pdfPageFileName,
      }, rows.length > 1 ? rows.length : undefined),
    );
    try {
      for (const { obj, matrix } of barcodes) {
        const qr = String(obj.type).toLowerCase() === "qrcode";
        const text = typeof obj.text === "string" ? obj.text : qr && obj.text === undefined ? "Text" : "";
        const content = printContent(obj, text, row.values, formatDate, row.sequenceIndex, undefined, calendar.values.get(obj));
        if (qr) {
          const result = encodeQr(content, obj.mode, obj.ecl, obj.qrVersion);
          const geometry = qrGeometry(Number(obj.width ?? OBJECT_SIZE_DEFAULTS.width),
            Number(obj.height ?? OBJECT_SIZE_DEFAULTS.height), matrix);
          const detail = qrIssueDetail(result, geometry);
          if (detail) {
            return {
              reason: {
                code: "qr",
                row: row.sourceRow,
                ...(sourcePage === undefined ? {} : { sourcePage }),
                ...locationFields,
                issue: detail.issue,
                ...(detail.minimum === undefined ? {} : { minimum: detail.minimum }),
              },
            };
          }
        } else {
          const result = encodeBarcode(content, obj.encoding);
          const issue = result.issue ?? barcodeHeightIssue(obj.height, obj.fontSize, obj.printText);
          if (issue) {
            return {
              reason: {
                code: "barcode",
                row: row.sourceRow,
                ...(sourcePage === undefined ? {} : { sourcePage }),
                ...locationFields,
                issue,
                format: String(obj.encoding),
              },
            };
          }
        }
      }
    } catch (error) {
      // A paged failure gets its source page and output location from the
      // localized failure prefix; keeping the English row/page prefix in the
      // raw detail would repeat it. Non-paged rows keep their original prefix.
      const prefix = row.sourceRow !== undefined && sourcePage === undefined
        ? `Row ${row.sourceRow}: `
        : "";
      return {
        detail: prefix + errorMessage(error),
        ...(sourcePage === undefined ? {} : { sourcePage }),
        ...locationFields,
      };
    }
  }
}

/** Render the preflight failure in the interface language current at the source. */
export function codePrintError(
  canvas: FabricJson, rows: ReadonlyArray<{ sourceRow?: number; sourcePage?: number; sequenceIndex?: number; values?: Record<string, string> }>,
  formatDate: (format?: string) => string,
): string | undefined {
  const failure = codePrintFailure(canvas, rows, formatDate);
  return failure === undefined ? undefined : printFailureText(readStatusLocale(), failure);
}

export const missingBatchColumns = (canvasJson: FabricJson, headers: ReadonlySet<string>): string[] =>
  extractCanvasVariableKeys(canvasJson, headers, false).filter(key => !headers.has(key));

/** Add label-placeholder validation to a parsed CSV result. */
export const validateBatchForCanvas = (parsed: BatchParseResult, canvasJson: FabricJson): BatchParseResult => {
  const issues = [...parsed.issues];
  const missing = missingBatchColumns(canvasJson, new Set(parsed.columns));

  if (missing.length > 0) {
    issues.push({ code: "missing-columns", names: missing });
  }

  return {
    ...parsed,
    issues,
    errors: issues.map((issue) => batchIssueText(issue, "en")),
    valid: issues.length === 0,
  };
};

/** Why an inclusive row range cannot print, with the values the decision used. */
export type BatchRowRangeIssue =
  | { code: "no-rows" }
  | { code: "not-whole"; startRow: number; endRow: number }
  | { code: "below-one"; startRow: number; endRow: number }
  | { code: "end-after-last"; startRow: number; endRow: number; lastRow: number }
  | { code: "start-after-end"; startRow: number; endRow: number }
  | { code: "start-after-last"; startRow: number; endRow: number; lastRow: number };

/** Structured counterpart of validateBatchRowRange, for live re-rendering. */
export const batchRowRangeIssue = (
  parsed: BatchParseResult,
  startRow: number,
  endRow: number,
): BatchRowRangeIssue | null => {
  const lastRow = parsed.rows.length;
  if (lastRow === 0) return { code: "no-rows" };
  if (!Number.isInteger(startRow) || !Number.isInteger(endRow)) {
    return { code: "not-whole", startRow, endRow };
  }
  if (startRow < 1 || endRow < 1) return { code: "below-one", startRow, endRow };
  if (endRow > lastRow) {
    return { code: "end-after-last", startRow, endRow, lastRow };
  }
  if (startRow > endRow) return { code: "start-after-end", startRow, endRow };
  if (startRow > lastRow) {
    return { code: "start-after-last", startRow, endRow, lastRow };
  }
  return null;
};

/** Human-readable reason an inclusive row range cannot be printed, or null.
 *  Existing callers keep the original English text; the print dialog renders
 *  the structured issue in the current interface language instead. */
export const validateBatchRowRange = (
  parsed: BatchParseResult,
  startRow: number,
  endRow: number,
): string | null => {
  const issue = batchRowRangeIssue(parsed, startRow, endRow);
  switch (issue?.code) {
    case undefined:
      return null;
    case "no-rows":
      return "CSV data has no data rows.";
    case "not-whole":
      return "Row range must use whole numbers.";
    case "below-one":
      return "Row range must start at 1 or higher.";
    case "end-after-last":
      return `To row must be at or before the last data row (${issue.lastRow}).`;
    case "start-after-end":
      return "From row must be less than or equal to To row.";
    case "start-after-last":
      return `From row must be at or before the last data row (${issue.lastRow}).`;
  }
};

// Only a bad $times belongs to an otherwise addressable record. A field
// count, header, quoting or binding error still blocks the whole table.
const isRowQuantityIssue = (issue: BatchIssue) =>
  issue.code === "times-invalid" || issue.code === "times-unsafe";

export const canSelectBatchRows = (parsed: BatchParseResult): boolean =>
  parsed.valid || (parsed.issues.length > 0 && parsed.issues.every(isRowQuantityIssue));

function selectBatchRows(
  parsed: BatchParseResult,
  startRow: number,
  endRow: number,
  copies: number,
  picked?: ReadonlySet<number>,
): { rows: BatchPrintRow[]; issues: BatchIssue[] } {
  if (!canSelectBatchRows(parsed)) return { rows: [], issues: parsed.issues };
  const includes = (row: number) => row >= startRow && row <= endRow && (!picked || picked.has(row));
  // Invalid quantities also have times=0 in the parse result. Validate them
  // before skipping real zero-copy rows, without changing DataDialog's errors.
  const issues = parsed.issues.filter(issue => !isRowQuantityIssue(issue) || includes(issue.row));
  if (issues.length || batchRowRangeIssue(parsed, startRow, endRow) ||
      !Number.isInteger(copies) || copies < 1 || copies > 99) return { rows: [], issues };

  const rows = parsed.rows
    .filter(({ sourceRow, times }) => includes(sourceRow) && times > 0)
    .map((row) => ({ ...row, quantity: row.times * copies }));
  return { rows, issues };
}

export const buildBatchPrintRows = (...args: Parameters<typeof selectBatchRows>): BatchPrintRow[] =>
  selectBatchRows(...args).rows;

export const totalBatchLabels = (rows: BatchPrintRow[]): number =>
  rows.reduce((total, row) => total + row.quantity, 0);


// These SDK tasks send one page per copy. The others encode a 16-bit
// quantity and track total pages through a 16-bit start, status or page index.
export const sendsIndividualCopies = (task: PrintTaskName): boolean =>
  task === "B21_V1" || task === "B21_L2B";

/** Quantity rejections that carry the task, row and limit they actually used. */
export type BatchQuantityIssue = Extract<
  PrintFailureReason,
  { code: "quantity-range" | "quantity-limit" }
>;

/** Tag a quantity rejection with the task, row and limit it actually used. */
export const batchQuantityIssue = (
  rows: BatchPrintRow[],
  task: PrintTaskName,
): BatchQuantityIssue | undefined => {
  const limit = sendsIndividualCopies(task) ? Number.MAX_SAFE_INTEGER : 0xffff;
  let total = 0;
  for (const row of rows) {
    const { sourceRow, quantity, pdfSourcePage } = row;
    const locationFields = row.sequenceIndex !== undefined && row.sequenceCsvCount === undefined && pdfSourcePage === undefined
      ? { serial: true as const }
      : pdfFailureLocationFields(pdfFailureLocationFromRow(row, rows.length));
    if (!Number.isSafeInteger(quantity) || quantity < 0 || quantity > limit) {
      return {
        code: "quantity-range", row: sourceRow, limit, task,
        ...(pdfSourcePage === undefined ? {} : { sourcePage: pdfSourcePage }),
        ...locationFields,
      };
    }
    if (quantity > limit - total) {
      return {
        code: "quantity-limit", row: sourceRow, limit, task,
        ...(pdfSourcePage === undefined ? {} : { sourcePage: pdfSourcePage }),
        ...locationFields,
      };
    }
    total += quantity;
  }
  return undefined;
};

export const batchQuantityError = (rows: BatchPrintRow[], task: PrintTaskName): string | null => {
  const issue = batchQuantityIssue(rows, task);
  // The raw store keeps the same English diagnostic as before; the tagged
  // reason above is what the property panel re-renders per language.
  return issue === undefined ? null : printFailureText("en", { reason: issue });
};

export type BatchPrintScope = "all" | "range" | "picked";

export function sequencePlan(sequence: PrintSequence, copies: number): BatchPrintPlan {
  const { config, issue } = sequence;
  const count = issue || !Number.isInteger(copies) || copies < 1 || copies > 99 ? 0 : Number(config.count);
  const rows = Array.from({ length: count }, (_, sequenceIndex) => ({
    sourceRow: sequenceIndex + 1, sequenceIndex, times: 1, quantity: copies, values: {},
  }));
  return { rows, issues: [], key: JSON.stringify({ config, copies, issue }) };
}

export interface BatchPrintPlan {
  rows: BatchPrintRow[];
  issues: BatchIssue[];
  /** Identity of the exact rows, values, quantities, range and copies shown/submitted. */
  key: string;
}

/**
 * Build the rows and an identity for one visible/submitted batch. The key
 * includes source rows, values, $times, computed quantity, scope, range and
 * copies; equal totals or a single preview variable are not enough.
 */
export const buildBatchPrintPlan = (
  parsed: BatchParseResult,
  scope: BatchPrintScope,
  startRow: number,
  endRow: number,
  copies: number,
  sequence?: PrintSequence,
  picked?: ReadonlySet<number>,
): BatchPrintPlan => {
  // Never widen a missing or obsolete selection to the whole file. Include
  // checked zero-copy rows in the confirmation identity but not the print job.
  const selection = scope === "picked" ? picked ?? new Set<number>() : undefined;
  const selected = selection && parsed.rows.filter(row => selection.has(row.sourceRow)).map(row => row.sourceRow);
  const batch = selectBatchRows(parsed, startRow, endRow, copies, selection);
  const rows = sequence?.issue || selected?.length !== selection?.size ? [] : batch.rows;
  // Number only the surviving records. Their source row is still used for diagnostics.
  if (sequence) rows.forEach((row, index) => {
    row.sequenceIndex = index;
    row.sequenceCsvCount = rows.length;
  });
  const key = JSON.stringify({
    sequence,
    scope,
    selected,
    startRow,
    endRow,
    copies,
    rows: rows.map((row) => ({
      sourceRow: row.sourceRow,
      values: row.values,
      times: row.times,
      quantity: row.quantity,
    })),
  });
  return { rows, issues: batch.issues, key };
};
