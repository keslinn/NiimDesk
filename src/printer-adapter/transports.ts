/**
 * Transport capability detection for the three supported printer links.
 *
 * UI stores and the persisted transport preference stay in the entry module;
 * this module only reports what the current host can actually drive.
 */
import { Capacitor } from "@capacitor/core";
import { NiimbotBluetoothClient, NiimbotSerialClient } from "@mmote/niimbluelib";
import type { AdapterTransportKind } from "./connection";

export type AvailableTransports = { webBluetooth: boolean; webSerial: boolean; capacitorBle: boolean };

export interface DetectedTransports {
  transports: AvailableTransports;
  nativeHost: boolean;
}

/** Unavailable until detection runs against the real browser/host. */
export const NO_TRANSPORTS: AvailableTransports = { webBluetooth: false, webSerial: false, capacitorBle: false };

export const isTransportAvailable = (
  transports: AvailableTransports,
  type: AdapterTransportKind,
): boolean => {
  if (type === "bluetooth") return transports.webBluetooth;
  if (type === "serial") return transports.webSerial;
  return transports.capacitorBle;
};

/**
 * The SDK treats every non-web platform as Capacitor BLE capable, but a host
 * whose build omitted the BluetoothLe plugin cannot open the native picker.
 * Ask Capacitor for the registered plugin so the UI never offers a dead path.
 */
const nativeBlePluginAvailable = (): boolean => {
  try {
    return Capacitor.isPluginAvailable("BluetoothLe");
  } catch {
    return false;
  }
};

/**
 * Detect the available transports. Native BLE capability is narrowed by the
 * real plugin registration; a host that only satisfies the SDK's platform
 * check is kept visible as a native host without a usable Bluetooth transport.
 */
export const detectTransports = (): DetectedTransports => {
  let detected: AvailableTransports;
  try {
    detected = {
      webBluetooth: NiimbotBluetoothClient.isAvailable(),
      webSerial: NiimbotSerialClient.isAvailable(),
      capacitorBle: Capacitor.getPlatform() !== "web",
    };
  } catch {
    detected = NO_TRANSPORTS;
  }

  return {
    transports: {
      webBluetooth: detected.webBluetooth,
      webSerial: detected.webSerial,
      capacitorBle: detected.capacitorBle && nativeBlePluginAvailable(),
    },
    nativeHost: detected.capacitorBle,
  };
};
