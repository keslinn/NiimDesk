/**
 * Unified type-only exports and callable boundary for the printer adapter.
 * Phase 1 provides interfaces and regression samples only; no runtime logic.
 */
import type {
  CancelSignal,
  OperationGuard,
  RequestOutcome,
} from "./core";
import type {
  AdapterSession,
  AdapterTransportKind,
  SessionHandle,
} from "./connection";
import type {
  FirmwareUpdateOutcome,
  FirmwareUpdateRequest,
  SettingWriteOutcome,
  SettingWriteRequest,
} from "./protocol";
import type {
  DeviceHeartbeat,
  DeviceSettingsSnapshot,
  DeviceSnapshot,
} from "./device";
import type {
  PrintOutcome,
  PrintTask,
  PrintTaskObservers,
} from "./print";

export type * from "./core";
export type * from "./connection";
export type * from "./protocol";
export type * from "./device";
export type * from "./print";

/** Choose one transport and open a session. */
export interface ConnectRequest {
  readonly transport: AdapterTransportKind;
  readonly signal?: CancelSignal;
  readonly timeoutMs?: number;
}

/** Shared per-session operation ownership: guard, cancellation, deadline. */
export interface SessionOperationOptions {
  readonly guard: OperationGuard;
  readonly signal?: CancelSignal;
  readonly timeoutMs?: number;
}

export type DeviceInfoReadOutcome = RequestOutcome<DeviceSnapshot>;
export type HeartbeatReadOutcome = RequestOutcome<DeviceHeartbeat>;
export type SettingsReadOutcome = RequestOutcome<DeviceSettingsSnapshot>;

export interface FirmwareUpdateObserver {
  /** Reports running/terminal firmware outcomes; completion is the promise. */
  onUpdate?(outcome: FirmwareUpdateOutcome): void;
}

export interface PrintRequest {
  readonly task: PrintTask;
  readonly guard: OperationGuard;
  readonly signal?: CancelSignal;
}

/** Connection choice boundary; session lifecycle stays on SessionHandle. */
export interface PrinterConnection {
  connect(request: ConnectRequest): Promise<SessionHandle>;
}

/**
 * Per-session device operations. Reads return concrete snapshot/heartbeat/
 * settings types; writes use the existing guarded outcomes. Printing exposes
 * progress/settlement observers and resolves its terminal PrintOutcome.
 */
export interface PrinterSessionOperations {
  readDeviceInfo(
    session: AdapterSession,
    options: SessionOperationOptions,
  ): Promise<DeviceInfoReadOutcome>;
  readHeartbeat(
    session: AdapterSession,
    options: SessionOperationOptions,
  ): Promise<HeartbeatReadOutcome>;
  readSettings(
    session: AdapterSession,
    options: SessionOperationOptions,
  ): Promise<SettingsReadOutcome>;
  writeSetting(
    session: AdapterSession,
    request: SettingWriteRequest,
  ): Promise<SettingWriteOutcome>;
  updateFirmware(
    session: AdapterSession,
    request: FirmwareUpdateRequest,
    observer?: FirmwareUpdateObserver,
  ): Promise<FirmwareUpdateOutcome>;
  print(
    session: AdapterSession,
    request: PrintRequest,
    observers?: PrintTaskObservers,
  ): Promise<PrintOutcome>;
}

/** Unified callable adapter boundary; type-only until implementation exists. */
export interface PrinterAdapter extends PrinterConnection, PrinterSessionOperations {}
