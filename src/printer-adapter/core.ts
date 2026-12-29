/**
 * Shared type-only vocabulary for the printer adapter contract.
 *
 * These declarations are owned by the adapter: callers read them without
 * importing SDK, Svelte or application business types. Nothing in this module
 * exists at runtime.
 */

/** App-owned error categories. Vendor text stays verbatim in `detail`. */
export type AdapterErrorKind =
  | "cancelled"
  | "disconnected"
  | "timeout"
  | "explicit-rejection"
  | "unconfirmed"
  | "cleanup"
  | "invalid-request"
  | "not-connected"
  | "unsupported"
  | "protocol";

/** Why an in-flight operation stopped before a definitive device reply. */
export type InterruptionKind = "cancelled" | "disconnected" | "timeout";

/** Whether any bytes were handed to the transport for this operation. */
export type WriteBoundary = "not-submitted" | "write-started";

export interface AdapterError {
  readonly kind: AdapterErrorKind;
  /** App-owned reason tag, independent of the interface language. */
  readonly code?: string;
  /** Raw device/transport/SDK diagnostic, kept verbatim. */
  readonly detail?: string;
  /** True once a write started, so the side effect may already be on device. */
  readonly writeStarted: boolean;
  /** Earlier/primary error when this error happened during follow-up work. */
  readonly cause?: AdapterError;
}

/**
 * Settlement of one request or write:
 * - not-submitted: no bytes were handed to the transport.
 * - write-started: the write began; the request may already be at the device.
 * - possibly-delivered: it stopped after write start (cancel, disconnect or
 *   timeout) without a definitive reply; this must never be treated as unsent.
 * - explicitly-rejected: the device answered with a refusal.
 * - confirmed: the device confirmed completion.
 * - result-unknown: no definitive answer; the side effect cannot be ruled out.
 */
export type RequestStatus =
  | "not-submitted"
  | "write-started"
  | "possibly-delivered"
  | "explicitly-rejected"
  | "confirmed"
  | "result-unknown";

export type RequestOutcome<TReply = void> =
  | {
      readonly status: "not-submitted";
      readonly boundary: "not-submitted";
      readonly maybeDelivered: false;
      readonly error?: AdapterError;
    }
  | {
      readonly status: "write-started";
      readonly boundary: "write-started";
      readonly maybeDelivered: true;
    }
  | {
      readonly status: "possibly-delivered";
      readonly boundary: "write-started";
      readonly maybeDelivered: true;
      readonly interruption: InterruptionKind;
    }
  | {
      readonly status: "explicitly-rejected";
      readonly boundary: "write-started";
      readonly maybeDelivered: true;
      readonly error: AdapterError;
    }
  | {
      readonly status: "confirmed";
      readonly boundary: "write-started";
      readonly maybeDelivered: true;
      readonly reply: TReply;
    }
  | {
      readonly status: "result-unknown";
      readonly boundary: "write-started";
      readonly maybeDelivered: true;
      readonly error: AdapterError;
    };

/** Cancellation signal/controller owned by the adapter (no DOM/SDK types). */
export interface CancelSignal {
  readonly aborted: boolean;
  readonly reason?: InterruptionKind;
  subscribe(listener: () => void): () => void;
}

export interface CancelController {
  readonly signal: CancelSignal;
  cancel(reason?: InterruptionKind): void;
}

/** Operations that must not overlap another exclusive device mutation. */
export type ExclusiveOperation =
  | "print"
  | "setting-read"
  | "setting-write"
  | "firmware"
  | "device-info"
  | "heartbeat";

/** Ownership token; only the current session/token may publish a result. */
export interface OperationGuard {
  readonly operation: ExclusiveOperation;
  readonly sessionId: string;
  readonly sessionRevision: number;
  readonly token: string;
}
