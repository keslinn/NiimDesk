import type { DeviceParameterModel, DeviceParameterSnapshot } from "./device-parameters";
import type { DeviceTaskInfo } from "./task";
import type { PrintDirection } from "./print";
import type { ShutdownCode } from "./preferences";

// These views name only the data consumed by the application. They leave
// optional diagnostics on the original object intact for the raw JSON panel.
export interface ModelSnapshot extends DeviceParameterModel {
  readonly model: string;
  readonly id: readonly number[];
  readonly dpi: number;
  readonly printDirection: PrintDirection;
  readonly paperTypes: readonly number[];
  readonly densityMin: number;
  readonly densityMax: number;
  readonly densityDefault: number;
}

export interface PrinterSnapshot extends DeviceParameterSnapshot, DeviceTaskInfo {
  // Raw diagnostics only. Settings controls use the separate confirmed reads.
  readonly settings: {
    readonly powerSound: boolean;
    readonly connectionSound: boolean;
    readonly autoShutdownTime: ShutdownCode;
  };
  readonly hardwareVersion?: string;
  readonly softwareVersion?: string;
  readonly serial?: string;
  readonly mac?: string;
  readonly batteryPercents?: number;
}

export interface HeartbeatSnapshot {
  readonly batteryPercents?: number;
  readonly paperInserted?: boolean;
  readonly paperRfidSuccess?: boolean;
  readonly ribbonRfidSuccess?: boolean;
  readonly lidClosed?: boolean;
  readonly temp?: number;
}
