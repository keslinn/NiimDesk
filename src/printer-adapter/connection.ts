import type { AdapterError, CancelController } from "./core";

/** The three connection transports supported by the app. */
export type AdapterTransportKind = "bluetooth" | "serial" | "capacitor-ble";

export type SessionState =
  | "connecting"
  | "connected"
  | "closing"
  | "closed"
  | "error";

export interface SessionBase {
  readonly id: string;
  /** Changes when the session is retired; late results for it are dropped. */
  readonly revision: number;
  readonly state: SessionState;
  /** True only while this session still owns the device connection. */
  readonly current: boolean;
  /** Cancel in-flight work; cancellation never undoes bytes already written. */
  readonly cancel: CancelController;
}

/** Web Bluetooth transport session. */
export interface WebBluetoothSession extends SessionBase {
  readonly transport: "bluetooth";
}

/** Web Serial transport session. */
export interface WebSerialSession extends SessionBase {
  readonly transport: "serial";
}

/** Capacitor native BLE transport session. */
export interface CapacitorBleSession extends SessionBase {
  readonly transport: "capacitor-ble";
}

export type AdapterSession =
  | WebBluetoothSession
  | WebSerialSession
  | CapacitorBleSession;

export interface SessionCloseResult {
  readonly closed: boolean;
  /** Release/cleanup failure; never replaces an operation's first error. */
  readonly cleanupError?: AdapterError;
  /** True when the terminal transport release must be retried explicitly. */
  readonly recoverable: boolean;
}

export interface SessionHandle {
  readonly session: AdapterSession;
  cancel(reason?: "cancelled" | "disconnected"): void;
  close(): Promise<SessionCloseResult>;
}
