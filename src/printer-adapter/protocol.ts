import type {
  AdapterError,
  CancelSignal,
  InterruptionKind,
  OperationGuard,
  RequestOutcome,
} from "./core";

/** Adapter-owned request description; command bytes stay internal. */
export interface RequestSpec<TReply = void> {
  /** Stable app-owned operation name, never an SDK command id or class. */
  readonly operation: string;
  readonly timeoutMs?: number;
  /** Replies count only after the transport write has started. */
  readonly acceptReply?: (reply: TReply) => boolean;
}

export interface RequestOptions {
  readonly timeoutMs?: number;
  readonly signal?: CancelSignal;
}

/** One request/reply exchange; no SDK packet type crosses this port. */
export interface RequestPort {
  exchange<TReply>(
    request: RequestSpec<TReply>,
    options?: RequestOptions,
  ): Promise<RequestOutcome<TReply>>;
}

/** Adapter-owned auto-shutdown choice; never an SDK numeric enum value. */
export type AutoShutdownDelay =
  | "15-minutes"
  | "30-minutes"
  | "45-or-60-minutes"
  | "60-minutes-or-never";

export interface SettingValues {
  readonly powerSound: boolean;
  readonly connectionSound: boolean;
  readonly autoShutdownTime: AutoShutdownDelay;
  readonly reset: undefined;
}

/** Device setting, a missing field was not actually read. */
export type SettingField = keyof SettingValues;

export type SettingValue<F extends SettingField> = SettingValues[F];

export type SettingWriteRequest =
  | {
      readonly field: "powerSound";
      readonly value: boolean;
      readonly guard: OperationGuard;
      readonly signal?: CancelSignal;
    }
  | {
      readonly field: "connectionSound";
      readonly value: boolean;
      readonly guard: OperationGuard;
      readonly signal?: CancelSignal;
    }
  | {
      readonly field: "autoShutdownTime";
      readonly value: AutoShutdownDelay;
      readonly guard: OperationGuard;
      readonly signal?: CancelSignal;
    }
  | {
      readonly field: "reset";
      readonly guard: OperationGuard;
      readonly signal?: CancelSignal;
    };

export interface SettingWriteBase<F extends SettingField = SettingField> {
  readonly field: F;
  readonly guard: OperationGuard;
}

export type SettingWriteOutcomeFor<F extends SettingField> =
  | (SettingWriteBase<F> & {
      readonly status: "not-submitted";
      readonly boundary: "not-submitted";
      readonly error?: AdapterError;
    })
  | (SettingWriteBase<F> & {
      readonly status: "write-started";
      readonly boundary: "write-started";
    })
  | (SettingWriteBase<F> & {
      readonly status: "confirmed";
      readonly boundary: "write-started";
    } & (F extends "reset"
      ? { readonly value?: undefined }
      : { readonly value: SettingValues[F] }))
  | (SettingWriteBase<F> & {
      readonly status: "explicitly-rejected";
      readonly boundary: "write-started";
      readonly error: AdapterError;
    })
  | (SettingWriteBase<F> & {
      readonly status: "unconfirmed";
      readonly boundary: "write-started";
      readonly error: AdapterError;
    });

/**
 * An explicitly rejected write keeps the last proven value; an unconfirmed
 * write may already have changed the device and must invalidate that value.
 * Confirmed values are concrete adapter-owned types per setting field.
 */
export type SettingWriteOutcome = {
  [F in SettingField]: SettingWriteOutcomeFor<F>;
}[SettingField];

export interface FirmwareProgress {
  readonly currentChunk: number;
  readonly totalChunks: number;
}

/**
 * Whether the irreversible final install command could have reached the
 * device. Once the commit is handed to the transport it stays "unconfirmed"
 * for that run and can never be reported as "not-sent" again.
 */
export type FirmwareCommitStatus = "not-sent" | "unconfirmed";

export type FirmwareUpdateOutcome =
  | {
      readonly status: "not-submitted";
      readonly guard: OperationGuard;
      readonly error?: AdapterError;
    }
  | {
      readonly status: "running";
      readonly guard: OperationGuard;
      readonly progress?: FirmwareProgress;
      readonly commit: FirmwareCommitStatus;
    }
  | {
      readonly status: "confirmed";
      readonly guard: OperationGuard;
      readonly progress?: FirmwareProgress;
      /** Set when the post-success disconnect/cleanup did not complete. */
      readonly cleanupError?: AdapterError;
    }
  | {
      readonly status: "explicitly-rejected";
      readonly guard: OperationGuard;
      readonly error: AdapterError;
      readonly commit: FirmwareCommitStatus;
    }
  | {
      readonly status: "interrupted";
      readonly guard: OperationGuard;
      readonly reason: InterruptionKind;
      readonly error: AdapterError;
      readonly commit: FirmwareCommitStatus;
    }
  | {
      readonly status: "unconfirmed";
      readonly guard: OperationGuard;
      readonly error: AdapterError;
      readonly commit: "unconfirmed";
    };

export interface FirmwareUpdateRequest {
  /** Firmware image bytes; owned as plain bytes, no SDK type. */
  readonly data: Uint8Array;
  readonly version: string;
  readonly guard: OperationGuard;
  readonly signal?: CancelSignal;
}
