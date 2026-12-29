import type { AdapterError, InterruptionKind } from "./core";

/** Positive integer copy count. */
export type CopyCount = number;

/** App-owned print route; never a mutable SDK task class or enum value. */
export type PrintRoute =
  | "b1"
  | "b21-v1"
  | "b21-l2b"
  | "d11-v1"
  | "d110"
  | "d110m-v4"
  | "h1s";

/** App-owned color mode; maps to SDK page colors inside the adapter only. */
export type PrintColorMode = "single-color" | "double-color" | "grayscale";

/** App-owned label media; never the SDK LabelType numeric enum. */
export type LabelMediaType =
  | "with-gaps"
  | "black"
  | "continuous"
  | "perforated"
  | "transparent"
  | "pvc-tag"
  | "black-mark-gap"
  | "heat-shrink-tube";

/** Print density as an adapter-owned number validated against the range. */
export type PrintDensity = number;

/** App-owned speed level; never an SDK task option value. */
export type PrintSpeed = "slow" | "normal";

/** Canvas axis across the printhead; never an SDK enum. */
export type PrintDirection = "left" | "top";

/** Transport-ready encoded image owned by the adapter (never an SDK type). */
export interface TaskImage {
  readonly bytes: Uint8Array;
  readonly width: number;
  readonly height: number;
  /** Optional encoding label, opaque to callers. */
  readonly encoding?: string;
}

/** One ordered output row and how many copies its page write sends. */
export interface PrintTaskRow {
  readonly sourceRow: number;
  readonly image: TaskImage;
  readonly quantity: CopyCount;
}

export interface PrintTask {
  readonly taskId: string;
  readonly route: PrintRoute;
  readonly color: PrintColorMode;
  readonly density: PrintDensity;
  readonly labelType: LabelMediaType;
  readonly speed: PrintSpeed;
  readonly direction?: PrintDirection;
  readonly reverseFeed?: boolean;
  readonly rows: readonly PrintTaskRow[];
  /** Copies per row are carried by PrintTaskRow.quantity; this is their sum. */
  readonly totalCopies: CopyCount;
}

/**
 * Mirrors the existing PrintTaskPort order:
 * printInit -> per row: printPage then waitForPageFinished -> waitForFinished
 * -> printEnd once (always, including after failure or cancellation).
 *
 * A production port can consume a rendered surface directly. The adapter
 * encodes it privately, so no SDK image crosses that boundary. The defaults
 * keep the original byte-image contract for existing consumers.
 */
export interface AdapterPrintTaskPort<Image = TaskImage, Failure = AdapterError> {
  printInit(): Promise<void>;
  printPage(image: Image, quantity: CopyCount): Promise<void>;
  waitForPageFinished(): Promise<void>;
  waitForFinished(): Promise<void>;
  /** True only when the printer confirms the end of the task. */
  printEnd(primaryError?: Failure): Promise<boolean>;
}

/** Runtime row executor. Older callers may omit quantity for one copy. */
export interface PrintTaskPort<Image> extends AdapterPrintTaskPort<Image, unknown> {
  printPage(image: Image, quantity?: CopyCount): Promise<void>;
}

export interface PrintTaskObservers {
  onRowStarted?(row: PrintTaskRow): void;
  onRowSent?(row: PrintTaskRow, sentCopies: CopyCount): void;
  onRowCompleted?(row: PrintTaskRow): void;
  onProgress?(progress: PrintProgress): void;
  /** Called once with the terminal outcome, after the task is settled. */
  onSettled?(outcome: PrintOutcome): void;
}

export type PrintPhase =
  | "initializing"
  | "encoding"
  | "sending"
  | "waiting-page"
  | "waiting-task"
  | "ending"
  | "settled";

export interface PrintProgressBase {
  readonly phase: PrintPhase;
  readonly totalCopies: CopyCount;
  readonly rowIndex?: number;
  readonly sourceRow?: number;
  /** 0..100 transfer percentage, when the transport reports it. */
  readonly sendPercent?: number;
  /** 0..100 confirmed device progress, when the printer reports it. */
  readonly confirmedPercent?: number;
}

/**
 * Exact copy facts shared by progress and settlement:
 * - submittedCopies: copies whose printPage call completed successfully;
 *   this is never proof that paper was printed.
 * - pendingCopies: copies in the current unconfirmed page submission that may
 *   already have reached the printer.
 * - checkPaper: true whenever submitted or pending copies may have produced
 *   paper.
 */
export type PrintCopyFacts =
  | {
      readonly submittedCopies: 0;
      readonly pendingCopies: 0;
      readonly checkPaper: false;
    }
  | {
      readonly submittedCopies: CopyCount;
      readonly pendingCopies: CopyCount;
      readonly checkPaper: true;
    };

/**
 * Progress keeps submitted copies separate from the exact pending submission:
 * before any write neither count can be positive; after a write both are
 * explicit and pending copies are never collapsed into a boolean.
 */
export type PrintProgress =
  | (PrintProgressBase & {
      readonly boundary: "not-submitted";
      readonly submittedCopies: 0;
      readonly pendingCopies: 0;
      readonly checkPaper: false;
    })
  | (PrintProgressBase & { readonly boundary: "write-started" } & PrintCopyFacts);

/**
 * Result of the printEnd cleanup exchange:
 * - not-called: printEnd was never invoked.
 * - interrupted-before-write: printEnd was invoked, but end bytes were not
 *   handed to the transport (for example a transport already closed).
 * - written-unconfirmed: end bytes were written, but no definitive reply
 *   arrived.
 * - explicitly-rejected: the device refused the end request.
 * - confirmed: the device confirmed the end of the task; this says nothing
 *   about whether page content was delivered or paper was printed.
 */
export type PrintEndOutcome =
  | { readonly kind: "not-called" }
  | {
      readonly kind: "interrupted-before-write";
      readonly reason: InterruptionKind;
      readonly error: AdapterError;
    }
  | { readonly kind: "written-unconfirmed"; readonly error: AdapterError }
  | { readonly kind: "explicitly-rejected"; readonly error: AdapterError }
  | { readonly kind: "confirmed" };

/** End states that prove printEnd was actually invoked. */
export type PrintCalledEndOutcome = Exclude<
  PrintEndOutcome,
  { readonly kind: "not-called" }
>;

/** End states possible when no bytes at all were written for the task. */
export type PrintUnwrittenEndOutcome = Extract<
  PrintEndOutcome,
  { readonly kind: "not-called" | "interrupted-before-write" }
>;

/** End states that prove printEnd bytes were handed to the transport. */
export type PrintWrittenEndOutcome = Extract<
  PrintEndOutcome,
  { readonly kind: "written-unconfirmed" | "explicitly-rejected" | "confirmed" }
>;

export interface PrintOutcomeBase {
  readonly totalCopies: CopyCount;
  /** First error, kept visible independently of cleanup failures. */
  readonly primaryError?: AdapterError;
  /** Cleanup failure kept separately so the first error stays visible. */
  readonly cleanupError?: AdapterError;
  /** True when recovery requires reconnecting before another print. */
  readonly reconnect: boolean;
}

/** Content facts after any bytes were handed to the transport. */
type PrintStartedFacts = { readonly boundary: "write-started" } & PrintCopyFacts;

/**
 * Settlement of one print operation:
 * - not-submitted: failure or rejection before any write; zero submitted or
 *   pending copies and no paper risk. printEnd may be not-called or may have
 *   been called and interrupted before writing its bytes, and any cleanup
 *   error stays separate from the first error.
 * - confirmed: task success; printEnd confirmed after content was submitted
 *   and no copy remains pending. End confirmation alone never proves that
 *   pages were delivered or paper was printed.
 * - explicitly-rejected: a definitive refusal after writing began.
 * - cancelled/disconnected/timeout: an interruption after writing began, even
 *   with zero pending copies, retaining the interruption reason, write facts,
 *   the first error, reconnect advice and any separate cleanup error.
 * - result-unknown: post-write outcome with no definitive end reply.
 * - submittedCopies/pendingCopies always preserve exact content-delivery
 *   facts; checkPaper never denies paper risk when either count is positive.
 * - After content writes, printEnd may still be not-called or interrupted
 *   before writing; a written end can be confirmed, rejected or unconfirmed.
 */
export type PrintOutcome =
  | (PrintOutcomeBase & {
      readonly status: "not-submitted";
      readonly boundary: "not-submitted";
      readonly submittedCopies: 0;
      readonly pendingCopies: 0;
      readonly checkPaper: false;
      readonly end: PrintUnwrittenEndOutcome;
      /** Pre-write failure or rejection. */
      readonly primaryError: AdapterError;
    })
  | (PrintOutcomeBase & {
      readonly status: "confirmed";
      readonly boundary: "write-started";
      readonly submittedCopies: CopyCount;
      readonly pendingCopies: 0;
      readonly checkPaper: true;
      readonly end: { readonly kind: "confirmed" };
      readonly primaryError?: undefined;
    })
  | (PrintOutcomeBase & PrintStartedFacts & {
      readonly status: "explicitly-rejected";
      readonly end: PrintEndOutcome;
      readonly primaryError: AdapterError;
    })
  | (PrintOutcomeBase & PrintStartedFacts & {
      readonly status: "cancelled";
      readonly interruption: "cancelled";
      readonly end: PrintEndOutcome;
      readonly primaryError: AdapterError;
    })
  | (PrintOutcomeBase & PrintStartedFacts & {
      readonly status: "disconnected";
      readonly interruption: "disconnected";
      readonly end: PrintEndOutcome;
      readonly primaryError: AdapterError;
    })
  | (PrintOutcomeBase & PrintStartedFacts & {
      readonly status: "timeout";
      readonly interruption: "timeout";
      readonly end: PrintEndOutcome;
      readonly primaryError: AdapterError;
    })
  | (PrintOutcomeBase & PrintStartedFacts & {
      readonly status: "result-unknown";
      readonly end: PrintEndOutcome;
      readonly primaryError?: AdapterError;
    });
