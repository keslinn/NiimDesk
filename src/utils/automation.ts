import type { AutomationProps, ConnectionType } from "$/types";
import { LocalStoragePersistence } from "$/utils/persistence";

/** Options passed to the native connection path for an advanced configuration. */
export type ConfiguredConnectOptions = { deviceId?: string };

/**
 * Read NiimBlue's advanced `automation` record once per page start. A missing
 * record is ordinary (no advanced behavior). A malformed record stays in
 * storage untouched, is reported to the console and does nothing, matching
 * the original readable store's startup read.
 */
export const loadAutomationConfig = (): AutomationProps | undefined => {
  try {
    return LocalStoragePersistence.loadAutomation() ?? undefined;
  } catch (error) {
    console.error("Automation settings could not be read:", error);
    return undefined;
  }
};

/**
 * NiimBlue only auto-connects through the native Capacitor BLE client. The
 * resolved transport is the employee's saved/available choice; this never
 * changes it. A configured device id skips the native picker, while its
 * absence keeps the plugin's own picker.
 */
export const autoConnectOptions = (
  automation: AutomationProps | undefined,
  transport: ConnectionType | null,
): ConfiguredConnectOptions | null => {
  if (automation?.autoConnect !== true || transport !== "capacitor-ble") return null;
  return automation.autoConnectDeviceId !== undefined
    ? { deviceId: automation.autoConnectDeviceId }
    : {};
};

/**
 * NiimBlue's connector passed the configured id to every native connect,
 * including an explicit employee click. Web Bluetooth, serial and any other
 * transport keep their existing selector.
 */
export const nativeConnectOptions = (
  automation: AutomationProps | undefined,
  transport: ConnectionType | null,
): ConfiguredConnectOptions | undefined => {
  if (transport !== "capacitor-ble" || automation?.autoConnectDeviceId === undefined) {
    return undefined;
  }
  return { deviceId: automation.autoConnectDeviceId };
};
