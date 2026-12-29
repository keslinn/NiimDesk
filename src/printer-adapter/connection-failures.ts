/**
 * Runtime failure vocabulary shared by the connection adapter modules.
 *
 * This file lives beside the type-only AD01 contract; the public contract
 * files stay untouched. User-facing text is injected by the entry module so
 * the adapter never owns localized UI copy.
 */

export type ConnectionFailureReason =
  | { code: "handshake-disconnect"; handshakeCode: number }
  | { code: "handshake-firmware"; handshakeCode: number }
  | { code: "handshake-unknown"; handshakeCode: number }
  | { code: "bluetooth-picker-unavailable" }
  | { code: "serial-picker-unavailable" }
  | { code: "bluetooth-active" }
  | { code: "no-transport" }
  | { code: "lost-during-setup" }
  | { code: "recovery-failed" };

export interface ConnectionFailure {
  reason?: ConnectionFailureReason;
  detail?: string;
  closeError?: string;
  resourceError?: string;
}

/** Entry-owned copy for app decisions; the adapter only chooses the cause. */
export interface ConnectionText {
  handshakeDisconnect(code: number): string;
  handshakeFirmware(code: number): string;
  handshakeUnknown(code: number): string;
  bluetoothPickerUnavailable: string;
  serialPickerUnavailable: string;
  bluetoothActive: string;
  nativeBluetoothDisabled: string;
  noTransport: string;
  lostDuringSetup: string;
  lostDuringSetupPrimary: string;
  recoveryFailed: string;
}

/** App decision that carries a structured cause without re-parsing its text. */
export class ConnectionFlowError extends Error {
  constructor(
    readonly reason: ConnectionFailureReason,
    message: string,
  ) {
    super(message);
    this.name = "Error";
  }
}

export const connectionFailureFromError = (error: unknown): ConnectionFailure | undefined =>
  error instanceof ConnectionFlowError ? { reason: error.reason } : undefined;

export const errorText = (error: unknown | undefined): string | undefined =>
  error === undefined ? undefined : `${error}`;
