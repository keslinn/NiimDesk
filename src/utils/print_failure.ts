import type { BarcodeIssue } from "$/utils/barcode";
import type { QrIssue } from "$/utils/qrcode";

/**
 * App-owned print problems. The raw text stays in the printer stores for
 * logs, the print dialog and any vendor detail; these tags let the property
 * panel re-render the same reason, row and values after a language change
 * without starting the print again.
 */
export type RasterProblem =
  | { code: "minimum" }
  | { code: "dimension"; width: number; height: number; limit: number }
  | { code: "pixels"; width: number; height: number; limit: number }
  | { code: "offset-finite" }
  | { code: "offset-expand"; width: number; height: number; cause: RasterProblem };

export type PdfOutputProblem =
  | { code: "invalid-state"; page?: number }
  | { code: "missing-page"; page?: number }
  | { code: "incomplete-plan"; page?: number }
  | { code: "render"; page?: number; detail: string };

/** Extra context that uniquely locates one paged PDF output or CSV row. */
export type PdfFailureLocation = {
  sourcePage?: number;
  /**
   * One-based source CSV data row when CSV rows are printed over a PDF page.
   * Never the output position: zero-copy rows and row selections change the
   * output order without renumbering the source CSV.
   */
  row?: number;
  /** One-based output position in the whole print plan (pages mode). */
  outputPosition?: number;
  /** Total output positions in the whole print plan (pages mode). */
  outputCount?: number;
  /** Source PDF file name, when known. */
  sourceFile?: string;
};

export type PdfLocationFields = Pick<
  PdfFailureLocation,
  "row" | "outputPosition" | "outputCount" | "sourceFile"
>;

/** A standalone serial uses the same one-based row value as its navigator.
 * A serial over a CSV or PDF must keep that source's location instead. */
type RowLocation = PdfLocationFields & { sourcePage?: number; serial?: true };

export type PrintFailureReason =
  | { code: "not-connected" }
  | { code: "pdf-output"; problem: PdfOutputProblem }
  | { code: "firmware-running" }
  | { code: "device-refresh" }
  | { code: "already-printing" }
  | { code: "batch-empty" }
  | { code: "cancelled" }
  | { code: "icon-font" }
  | ({
      code: "output-range";
      problem: "qr" | "bars" | "aruco" | "offset" | "range" | "verify";
      stock?: "changed" | "reading" | "missing";
    } & RowLocation)
  | { code: "disconnected" }
  | { code: "previous-unconfirmed" }
  | { code: "page-unconfirmed" }
  | { code: "page-status-timeout"; expected: number }
  | { code: "page-status-stall"; expected: number; page: number; print: number; feed: number }
  | { code: "end-unconfirmed" }
  | { code: "end-unconfirmed-cause"; detail: string }
  | { code: "end-deadline" }
  | { code: "end-rejected"; beforeContent?: boolean }
  | {
      code: "end-rejected-cleanup";
      detail?: string;
      /** App-owned interruption after the end reply already settled. */
      interruption?: PrintEndCleanupInterruption;
    }
  | {
      code: "end-confirmed-cleanup";
      detail?: string;
      /** App-owned interruption after the end reply already settled. */
      interruption?: PrintEndCleanupInterruption;
    }
  | { code: "calendar"; number: number; issue: import("./calendar_fields").CalendarIssue }
  | ({ code: "barcode"; issue: BarcodeIssue; format: string } & RowLocation)
  | ({ code: "qr"; issue: QrIssue; minimum?: number } & RowLocation)
  | ({ code: "barcode-edge"; overlap: boolean; caption?: boolean } & RowLocation)
  | ({ code: "quantity-range"; row: number; limit: number; task: string } & RowLocation)
  | ({ code: "quantity-limit"; row: number; limit: number; task: string } & RowLocation)
  | ({ code: "image-tone" } & RowLocation)
  | { code: "raster"; problem: RasterProblem };

/** Why a cleanup exchange was interrupted after an explicit end reply. */
export type PrintEndCleanupInterruption = "deadline" | "disconnected" | "cancelled";

export type PrintRecovery =
  | "page-unconfirmed"
  | "previous-unconfirmed"
  | "check-paper"
  | "check-paper-reconnect"
  | "reconnect";

/** Values of one app-owned cancellation result. */
export type PrintCancellation = {
  submitted: number;
  total: number;
  pending: number;
  checkPaper: boolean;
  reconnect: boolean;
};

/** UI provenance for an attempt rejected before creating a device task.
 * Never infer this from an error code: even verify can fail between pages. */
export type PrintOrigin = {
  entry: "quick" | "dialog";
  documentIdentity: number;
  scope: "single" | "csv" | "serial" | "pages" | "pdf-csv";
};

export type PrintReceipt = {
  entry?: PrintOrigin["entry"];
  failure?: PrintFailure;
  cancellation?: PrintCancellation;
  notice: string;
};

export type PrintFailure = {
  /** The last actual job stays separate if a later preflight is rejected. */
  preflight?: PrintOrigin & {
    /** In-memory identity from the actual output plan. Different imports
     * can have identical filenames, page numbers and CSV row numbers. */
    pdfPageId?: string;
    previous?: PrintReceipt;
  };
  /** Host-submitted and in-flight copies, independent of physical completion. */
  copies?: Pick<PrintCancellation, "submitted" | "pending" | "total">;
  /** App-controlled cause, re-rendered in the current interface language. */
  reason?: PrintFailureReason;
  /** External/vendor text shown verbatim, never translated or re-derived. */
  detail?: string;
  /** App-owned recovery guidance that follows the reason/detail. */
  recovery?: PrintRecovery;
  /** A second failure that must stay visible with the first one. */
  next?: PrintFailure;
  /**
   * Source PDF page that was being printed when a page-level failure happened.
   * Kept on the failure so the current interface language can locate the page
   * without parsing vendor text or duplicating a reason that already carries
   * its own source page.
   */
  sourcePage?: number;
  /**
   * One-based source CSV data row for a paged PDF failure on a CSV row.
   * Kept distinct from outputPosition; it is never an output ordinal.
   */
  row?: number;
  /** Output position, count and source file for unambiguous multi-file failures. */
  outputPosition?: number;
  outputCount?: number;
  sourceFile?: string;
};

/** Counts, device recovery and chained failures must always stay visible. */
export function unsentPreflight(failure: PrintFailure | undefined) {
  return failure && !failure.copies && !failure.recovery && !failure.next ? failure.preflight : undefined;
}

/** Attach the original plan's meaning before a preview or job is replaced. */
export function withSerialPosition(failure: PrintFailure, standalone: boolean): PrintFailure {
  const reason = failure.reason;
  if (!standalone || !reason || !("row" in reason) || reason.row === undefined ||
      reason.sourcePage !== undefined || failure.sourcePage !== undefined) return failure;
  return { ...failure, reason: { ...reason, serial: true } };
}

/** An app decision that carries enough data to explain the failure later. */
export class AppPrintError extends Error {
  constructor(
    message: string,
    readonly failure: PrintFailure,
    options?: ErrorOptions,
  ) {
    super(message, options);
    // Keep the raw diagnostic/log prefix identical to the previous plain Error.
    this.name = "Error";
  }
}

export const printFailureFromError = (error: unknown): PrintFailure | undefined =>
  error instanceof AppPrintError ? error.failure : undefined;

/** Source PDF page already stored in a reason or problem, if any. */
export const printFailureReasonSourcePage = (
  reason: PrintFailureReason | undefined,
): number | undefined => {
  if (reason === undefined) return undefined;
  if (reason.code === "pdf-output") return reason.problem.page;
  switch (reason.code) {
    case "barcode":
    case "qr":
    case "barcode-edge":
    case "quantity-range":
    case "quantity-limit":
    case "image-tone":
      return reason.sourcePage;
    default:
      return undefined;
  }
};

export const printFailureSourcePage = (failure: PrintFailure): number | undefined =>
  failure.sourcePage ?? printFailureReasonSourcePage(failure.reason);

/** A generic PDF render error locates the page or CSV row on the
 * failure itself. Typed errors can carry the same fields in the reason. */
export const printFailureLocation = (failure: PrintFailure | undefined): PdfFailureLocation | undefined => {
  if (!failure) return;
  const reason = failure.reason;
  const at = reason && ("row" in reason || "sourcePage" in reason || "outputPosition" in reason)
    ? reason : undefined;
  const row = at?.row ?? failure.row;
  const sourcePage = at?.sourcePage ?? printFailureSourcePage(failure);
  const outputPosition = at?.outputPosition ?? failure.outputPosition;
  if (row === undefined && sourcePage === undefined && outputPosition === undefined) return;
  return { row, sourcePage, outputPosition, sourceFile: at?.sourceFile ?? failure.sourceFile };
};

const failureHasSourcePage = (failure: PrintFailure): boolean =>
  printFailureSourcePage(failure) !== undefined ||
  (failure.next !== undefined && failureHasSourcePage(failure.next));

/**
 * Attach a row's source PDF page to its page-level failure. Cancellations stay
 * cancellations, non-PDF rows stay untouched, and a failure that already
 * carries a page (for example a preflight render reason) is not duplicated.
 */
export const withPrintFailureSourcePage = (
  failure: PrintFailure,
  sourcePage: number | undefined,
): PrintFailure => {
  if (sourcePage === undefined) return failure;
  if (failure.reason?.code === "cancelled" || failureHasSourcePage(failure)) return failure;
  return { ...failure, sourcePage };
};

/** Read the extra location fields without changing any existing source-page rule. */
export const pdfFailureLocationFields = (
  location: PdfFailureLocation | undefined,
): PdfLocationFields => ({
  ...(location?.row === undefined ? {} : { row: location.row }),
  ...(location?.outputPosition === undefined ? {} : { outputPosition: location.outputPosition }),
  ...(location?.outputCount === undefined ? {} : { outputCount: location.outputCount }),
  ...(location?.sourceFile === undefined ? {} : { sourceFile: location.sourceFile }),
});

/**
 * Attach the unique output location to a failure. Cancellation stays a
 * cancellation, and an existing source page in a reason is preserved while
 * the extra position/count/file fields are filled in.
 */
export const withPrintFailurePdfLocation = (
  failure: PrintFailure,
  location: PdfFailureLocation | undefined,
): PrintFailure => {
  if (!location || failure.reason?.code === "cancelled") return failure;
  const next: PrintFailure = { ...failure };
  let changed = false;
  if (
    next.sourcePage === undefined &&
    location.sourcePage !== undefined &&
    printFailureSourcePage(failure) === undefined
  ) {
    next.sourcePage = location.sourcePage;
    changed = true;
  }
  const reasonRow = failure.reason !== undefined && "row" in failure.reason
    ? failure.reason.row
    : undefined;
  if (next.row === undefined && location.row !== undefined && reasonRow === undefined) {
    next.row = location.row;
    changed = true;
  }
  if (location.outputPosition !== undefined && next.outputPosition === undefined) {
    next.outputPosition = location.outputPosition;
    changed = true;
  }
  if (location.outputCount !== undefined && next.outputCount === undefined) {
    next.outputCount = location.outputCount;
    changed = true;
  }
  if (location.sourceFile !== undefined && next.sourceFile === undefined) {
    next.sourceFile = location.sourceFile;
    changed = true;
  }
  return changed ? next : failure;
};

/**
 * Location of one paged PDF row in the print plan. Legacy callers that only
 * attach `pdfSourcePage` (without the paged mode/file markers) keep their
 * original single-page diagnostics.
 */
export const pdfFailureLocationFromRow = (
  row: {
    sourceRow?: number;
    pdfSourcePage?: number;
    pdfPageMode?: "pages" | "csv";
    pdfPageFileName?: string;
  },
  outputCount?: number,
): PdfFailureLocation | undefined => {
  if (row.pdfSourcePage === undefined) return undefined;
  if (row.pdfPageMode === undefined && row.pdfPageFileName === undefined) return undefined;
  const pagesMode = row.pdfPageMode === "pages";
  const csvMode = row.pdfPageMode === "csv";
  const includePosition = pagesMode && row.sourceRow !== undefined &&
    (outputCount === undefined || outputCount > 1);
  const includeRow = csvMode && row.sourceRow !== undefined;
  const location: PdfFailureLocation = {
    sourcePage: row.pdfSourcePage,
    ...(includeRow ? { row: row.sourceRow } : {}),
    ...(includePosition ? { outputPosition: row.sourceRow } : {}),
    ...(includePosition && outputCount !== undefined ? { outputCount } : {}),
    ...(row.pdfPageFileName ? { sourceFile: row.pdfPageFileName } : {}),
  };
  return location.row !== undefined ||
    location.outputPosition !== undefined ||
    location.outputCount !== undefined ||
    location.sourceFile !== undefined
    ? location
    : undefined;
};
