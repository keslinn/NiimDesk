import type { AdapterTransportKind } from "./connection";
import type {
  LabelMediaType,
  PrintColorMode,
  PrintDirection,
  PrintRoute,
} from "./print";
import type { AutoShutdownDelay } from "./protocol";

/** Where a value shown for the device came from. */
export type DeviceDataSource =
  | "device"
  | "capabilities"
  | "model"
  | "retained"
  | "fallback";

/** Why a field has no usable value; invalid is never confused with absent. */
export type DeviceDataUnavailableReason =
  | "unread"
  | "unsupported"
  | "read-failed"
  | "invalid"
  | "refresh-failed"
  | "write-unconfirmed";

/**
 * A known field carries its source and whether a real read proved it.
 * Model metadata and static fallbacks can suggest a value but can never be
 * confirmed device returns (for example model-derived 296-dot head width).
 * Retained values are always stale. Unknown/invalid fields keep their source
 * and reason without pretending to be a value.
 */
export type DeviceDataValue<T> =
  | {
      readonly known: true;
      readonly value: T;
      readonly source: "device" | "capabilities";
      readonly confirmed: boolean;
      readonly stale: boolean;
    }
  | {
      readonly known: true;
      readonly value: T;
      /** Model metadata / static fallback is never a confirmed device reply. */
      readonly source: "model" | "fallback";
      readonly confirmed: false;
      readonly stale: boolean;
    }
  | {
      readonly known: true;
      readonly value: T;
      readonly source: "retained";
      readonly confirmed: boolean;
      readonly stale: true;
    }
  | {
      readonly known: false;
      readonly source: DeviceDataSource;
      readonly reason: DeviceDataUnavailableReason;
      readonly stale: boolean;
      /** Raw diagnostic text for an invalid/unavailable value. */
      readonly detail?: string;
    };

export type DeviceDataCandidate<T> =
  | {
      readonly value: T;
      readonly source: "device" | "capabilities" | "retained";
      readonly confirmed: boolean;
      readonly stale: boolean;
    }
  | {
      readonly value: T;
      readonly source: "model" | "fallback";
      readonly confirmed: false;
      readonly stale: boolean;
    };

/** Disagreement stays visible instead of silently picking one source. */
export interface DeviceDataConflict<T = unknown> {
  readonly field: DeviceDataField;
  readonly candidates: readonly DeviceDataCandidate<T>[];
  /** False until a live/confirmed read resolves the disagreement. */
  readonly resolved: boolean;
}

export type DeviceDataField =
  | "model"
  | "serialNumber"
  | "protocol"
  | "firmware"
  | "battery"
  | "consumables"
  | "printheadWidth"
  | "printheadPosition"
  | "resolution"
  | "direction"
  | "task"
  | "colorCapability"
  | "settings"
  | "heartbeat";

export interface DeviceModel {
  readonly id: number;
  readonly name?: string;
}

export interface DeviceProtocol {
  readonly version: number;
  readonly name?: string;
}

export interface DeviceFirmware {
  readonly softwareVersion: string;
  readonly hardwareVersion?: string;
}

export interface DeviceBattery {
  readonly percent: number;
  readonly charging?: boolean;
  readonly voltageState?: number;
}

export interface DevicePaper {
  readonly inserted?: boolean;
  readonly rfidSuccess?: boolean;
  readonly valid?: boolean;
  readonly labelType?: LabelMediaType;
  readonly widthDots?: number;
  readonly heightDots?: number;
  readonly gapDots?: number;
  readonly widthMm?: number;
  readonly heightMm?: number;
}

export interface DeviceRibbon {
  readonly inserted?: boolean;
  readonly rfidSuccess?: boolean;
  readonly labelType?: LabelMediaType;
  readonly capacity?: number;
  readonly used?: number;
}

export interface DeviceConsumables {
  readonly paper?: DevicePaper;
  readonly ribbon?: DeviceRibbon;
  readonly rfidPresent?: boolean;
}

export interface DevicePrintheadWidth {
  /** Width in printable dots; model-derived values keep source "model". */
  readonly dots: number;
}

export interface DevicePrintheadPosition {
  /** Device/hardware alignment value; never an SDK enum. */
  readonly alignment: number;
}

export interface DeviceResolution {
  /** Resolution in dots per inch (for example 203 or 300). */
  readonly dpi: number;
  readonly dpmm?: number;
}

export interface DeviceColorCapability {
  readonly supportsColor: boolean;
  readonly modes: readonly PrintColorMode[];
}

export interface DeviceSettingsSnapshot {
  readonly powerSound: DeviceDataValue<boolean>;
  readonly connectionSound: DeviceDataValue<boolean>;
  readonly autoShutdownTime: DeviceDataValue<AutoShutdownDelay>;
}

export interface DeviceHeartbeat {
  readonly paperInserted?: boolean;
  readonly paperRfidSuccess?: boolean;
  readonly lidClosed?: boolean;
  readonly battery?: DeviceBattery;
  readonly temperature?: number;
  readonly ribbonInserted?: boolean;
  readonly ribbonRfidSuccess?: boolean;
  readonly wifiRssi?: number;
  readonly errorCode?: number;
  readonly voltageState?: number;
}

/** Concrete, fully typed snapshot fields; no DeviceDataValue<unknown> map. */
export interface DeviceSnapshotValues {
  readonly model: DeviceDataValue<DeviceModel>;
  readonly serialNumber: DeviceDataValue<string>;
  readonly protocol: DeviceDataValue<DeviceProtocol>;
  readonly firmware: DeviceDataValue<DeviceFirmware>;
  readonly battery: DeviceDataValue<DeviceBattery>;
  readonly consumables: DeviceDataValue<DeviceConsumables>;
  readonly printheadWidth: DeviceDataValue<DevicePrintheadWidth>;
  readonly printheadPosition: DeviceDataValue<DevicePrintheadPosition>;
  readonly resolution: DeviceDataValue<DeviceResolution>;
  readonly direction: DeviceDataValue<PrintDirection>;
  readonly task: DeviceDataValue<PrintRoute>;
  readonly colorCapability: DeviceDataValue<DeviceColorCapability>;
  readonly settings: DeviceDataValue<DeviceSettingsSnapshot>;
  readonly heartbeat: DeviceDataValue<DeviceHeartbeat>;
}

export interface DeviceSnapshot {
  /** Session identity that owns this snapshot. */
  readonly sessionId: string;
  readonly sessionRevision: number;
  /** True when a retained snapshot was not proven by this session's refresh. */
  readonly stale: boolean;
  readonly values: DeviceSnapshotValues;
  readonly conflicts: readonly DeviceDataConflict[];
}

export interface AdapterCapabilities {
  readonly transports: readonly AdapterTransportKind[];
  readonly deviceInfoRead: boolean;
  readonly settingsRead: boolean;
  readonly settingsWrite: boolean;
  readonly firmwareUpdate: boolean;
  readonly printEndConfirmation: boolean;
}
