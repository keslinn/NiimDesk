/**
 * Per-attempt device selection and ownership for the three transports.
 *
 * The browser/native pickers are called directly from the user's gesture once
 * per attempt; the selected handle stays with the session so failed setup can
 * release exactly the resource this attempt acquired.
 */
import { BleClient } from "@capacitor-community/bluetooth-le";
import {
  modelsLibrary,
  NiimbotBluetoothClient,
  NiimbotSerialClient,
  type ConnectionInfo,
  type NiimbotAbstractClient,
} from "@mmote/niimbluelib";
import type { AdapterTransportKind } from "./connection";
import type { NiimbotCapacitorBleClient } from "./clients";
import { ConnectionFlowError, type ConnectionText } from "./connection-failures";

type SerialPortLike = {
  open: (options?: unknown) => Promise<void>;
  close: () => Promise<void>;
  addEventListener: (type: string, listener: () => void, options?: AddEventListenerOptions) => void;
  removeEventListener: (type: string, listener: () => void) => void;
  getInfo: () => unknown;
  readonly readable: unknown;
  readonly writable: unknown;
};

/** Per-attempt delegation handed to the SDK; the native port is not patched. */
type DelegatingSerialPort = {
  open: (options?: unknown) => Promise<void>;
  close: () => Promise<void>;
  addEventListener: (type: string, listener: () => void) => void;
  removeEventListener: (type: string, listener: () => void) => void;
  getInfo: () => unknown;
  readonly readable: unknown;
  readonly writable: unknown;
};

type RealBluetoothGatt = {
  readonly connected?: boolean;
  connect: () => Promise<unknown>;
  disconnect: () => void;
};

type RealBluetoothDevice = {
  readonly name?: string;
  readonly gatt?: RealBluetoothGatt;
  addEventListener: (type: string, listener: () => void) => void;
  removeEventListener: (type: string, listener: () => void) => void;
};

type DelegatingBluetoothGatt = {
  readonly connected: boolean;
  connect: () => Promise<unknown>;
  disconnect: () => void;
};

type DelegatingBluetoothDevice = {
  readonly name?: string;
  readonly gatt: DelegatingBluetoothGatt | undefined;
  addEventListener: (type: string, listener: () => void) => void;
  removeEventListener: (type: string, listener: () => void) => void;
};

/** A serial port selected by the user for this attempt. */
export type OwnedSerialPort = {
  kind: "serial";
  port: SerialPortLike;
  /** Wrapper passed to the SDK; native methods and receiver stay untouched. */
  sdkPort: DelegatingSerialPort;
  opened: boolean;
  disconnected: boolean;
  /** True once the SDK called close; the port then belongs to its close path. */
  sdkCloseAttempted: boolean;
  error: unknown | undefined;
  release: () => void;
};

/** A Bluetooth device selected by the user for this attempt. */
export type OwnedBluetoothDevice = {
  kind: "bluetooth";
  device: DelegatingBluetoothDevice;
  realGatt: RealBluetoothGatt | undefined;
  /** This attempt observed the GATT disconnected and then connected it. */
  established: boolean;
  error: unknown | undefined;
  release: () => void;
};

/**
 * A native BLE device selected by the user for this attempt. The SDK only
 * remembers its device id after service discovery succeeds, so this handle
 * keeps the id and the employee-visible name from the picker. `released`
 * records a physical disconnect already confirmed for exactly this device.
 */
export type OwnedNativeDevice = {
  kind: "native-ble";
  deviceId: string;
  name: string | undefined;
  released: boolean;
  error: unknown | undefined;
  /** Physical release is asynchronous; cleanup owns it. */
  release: () => void;
};

export type OwnedHandle = OwnedSerialPort | OwnedBluetoothDevice | OwnedNativeDevice | undefined;

/**
 * BLE default filters derived from public SDK data: the de-duplicated first
 * letters of the model library plus the client's current service filter. This
 * matches the parameters the SDK builds for its own picker.
 */
const buildBluetoothFilters = (client: NiimbotAbstractClient) => {
  const prefixes = [...new Set(modelsLibrary.map((model) => model.model[0]))];
  const services = (client as NiimbotBluetoothClient).getServiceUuidFilter();
  return [...prefixes.map((prefix) => ({ namePrefix: prefix })), { services }];
};

/** An explicit chooser dismissal, never a failure after a device was selected. */
export class BrowserPickerCancelled extends Error {}

function pickerFailure(error: unknown, kind: "serial" | "bluetooth"): never {
  // Chromium also uses NotFoundError for unavailable adapters, scan permission
  // failures and devices that vanished. Preserve unrecognized diagnostics.
  if (error instanceof DOMException && error.name === "NotFoundError") {
    const message = error.message.trim();
    const cancelled = kind === "serial"
      ? /(?:^|: )No port selected by the user\.?$/i.test(message)
      : /(?:^|: )User cancel(?:l)?ed(?: the requestDevice\(\) chooser)?\.?$/i.test(message);
    if (cancelled) throw new BrowserPickerCancelled();
  }
  throw error;
}

/**
 * Call the browser picker directly from the user's click, once per attempt.
 * Nothing global is replaced, so a read-only picker method still works and the
 * SDK's own filters, user gesture and single-selection semantics are kept.
 */
const requestBluetoothDevice = async (
  client: NiimbotAbstractClient,
  text: ConnectionText,
): Promise<RealBluetoothDevice> => {
  const nav = typeof navigator === "undefined"
    ? undefined
    : (navigator as unknown as {
        bluetooth?: { requestDevice: (options?: unknown) => Promise<RealBluetoothDevice> };
      });
  const bluetooth = nav?.bluetooth;
  if (typeof bluetooth?.requestDevice !== "function") {
    throw new ConnectionFlowError({ code: "bluetooth-picker-unavailable" }, text.bluetoothPickerUnavailable);
  }
  const filters = buildBluetoothFilters(client);
  try {
    return await bluetooth.requestDevice({ filters });
  } catch (error) {
    return pickerFailure(error, "bluetooth");
  }
};

const requestSerialPort = async (text: ConnectionText): Promise<SerialPortLike> => {
  const nav = typeof navigator === "undefined"
    ? undefined
    : (navigator as unknown as { serial?: { requestPort: () => Promise<SerialPortLike> } });
  const serial = nav?.serial;
  if (typeof serial?.requestPort !== "function") {
    throw new ConnectionFlowError({ code: "serial-picker-unavailable" }, text.serialPickerUnavailable);
  }
  try {
    return await serial.requestPort();
  } catch (error) {
    return pickerFailure(error, "serial");
  }
};

/** Delegate the attempt's calls to the native port and track open/close. */
export const createOwnedSerialPort = (port: SerialPortLike, text: ConnectionText): OwnedSerialPort => {
  const listeners = new AbortController();
  const disconnectOptions = { signal: listeners.signal, once: true };
  const handle: OwnedSerialPort = {
    kind: "serial",
    port,
    sdkPort: port as DelegatingSerialPort,
    opened: false,
    disconnected: false,
    sdkCloseAttempted: false,
    error: undefined,
    release: () => listeners.abort(),
  };

  port.addEventListener("disconnect", () => {
    handle.disconnected = true;
  }, disconnectOptions);

  handle.sdkPort = {
    open: async (options?: unknown) => {
      if (handle.disconnected) {
        throw new ConnectionFlowError(
          { code: "lost-during-setup" },
          text.lostDuringSetup,
        );
      }
      await port.open(options);
      handle.opened = true;
    },
    close: async () => {
      handle.sdkCloseAttempted = true;
      await port.close();
      handle.opened = false;
    },
    addEventListener: (type, listener) => {
      if (handle.disconnected) return;
      // One unplug ends this selection. Both listeners must receive that same event.
      const options = type === "disconnect" ? disconnectOptions : { signal: listeners.signal };
      port.addEventListener(type, listener, options);
    },
    removeEventListener: (type, listener) => port.removeEventListener(type, listener),
    getInfo: () => port.getInfo(),
    get readable() {
      return port.readable;
    },
    get writable() {
      return port.writable;
    },
  };
  return handle;
};

/**
 * Wrap the selected device so the app can tell whether this attempt actually
 * established the GATT. A device that was already connected when selected is
 * never treated as this attempt's resource.
 */
const createOwnedBluetoothDevice = (device: RealBluetoothDevice): OwnedBluetoothDevice => {
  const realGatt = device.gatt;
  const handle: OwnedBluetoothDevice = {
    kind: "bluetooth",
    device: undefined as unknown as DelegatingBluetoothDevice,
    realGatt,
    established: false,
    error: undefined,
    release: () => undefined,
  };

  const gatt: DelegatingBluetoothGatt | undefined = realGatt === undefined
    ? undefined
    : {
        get connected() {
          return realGatt.connected === true;
        },
        connect: async () => {
          const wasConnected = realGatt.connected === true;
          const server = await realGatt.connect();
          handle.established = !wasConnected;
          return server;
        },
        disconnect: () => realGatt.disconnect(),
      };

  handle.device = {
    get name() {
      return device.name;
    },
    get gatt() {
      return gatt;
    },
    addEventListener: (type, listener) => device.addEventListener(type, listener),
    removeEventListener: (type, listener) => device.removeEventListener(type, listener),
  };
  return handle;
};

/**
 * A device whose GATT is already connected is not ours to take over: the SDK
 * disconnects the server it is handed on feature discovery, retry and
 * handshake failures. Refuse before entering the SDK, so an existing
 * connection is never touched.
 */
export const requestOwnedBluetoothDevice = async (
  client: NiimbotAbstractClient,
  text: ConnectionText,
): Promise<OwnedBluetoothDevice> => {
  const device = await requestBluetoothDevice(client, text);
  if (device.gatt !== undefined && device.gatt.connected === true) {
    throw new ConnectionFlowError(
      { code: "bluetooth-active" },
      text.bluetoothActive,
    );
  }
  return createOwnedBluetoothDevice(device);
};

/**
 * Select the native device in the app, so this attempt owns an exact id even
 * when the SDK later fails before it saves one. The plugin must be initialized
 * before its picker can request permissions; the SDK repeats that idempotent
 * initialization and then connects to the id instead of opening a second
 * picker. The picker result also carries the employee-visible device name.
 */
export const requestOwnedNativeDevice = async (text: ConnectionText): Promise<OwnedNativeDevice> => {
  await BleClient.initialize({ androidNeverForLocation: true });
  if (!(await BleClient.isEnabled())) {
    throw new Error(text.nativeBluetoothDisabled);
  }
  const device = await BleClient.requestDevice();
  return {
    kind: "native-ble",
    deviceId: device.deviceId,
    name: device.name,
    released: false,
    error: undefined,
    release: () => undefined,
  };
};

/**
 * Own a device id supplied by the advanced automation configuration without
 * opening the picker. The same initialization check as the picker runs before
 * the handle exists, so a disabled adapter or missing permission fails like a
 * normal attempt instead of leaving a link to recover. The SDK then connects
 * to this exact id, and a later failure can release only this device through
 * the existing cleanup path.
 */
export const requestConfiguredNativeDevice = async (
  deviceId: string,
  text: ConnectionText,
): Promise<OwnedNativeDevice> => {
  await BleClient.initialize({ androidNeverForLocation: true });
  if (!(await BleClient.isEnabled())) {
    throw new Error(text.nativeBluetoothDisabled);
  }
  return {
    kind: "native-ble",
    deviceId,
    name: undefined,
    released: false,
    error: undefined,
    release: () => undefined,
  };
};

export const requestSerialPortOwned = async (text: ConnectionText): Promise<OwnedSerialPort> =>
  createOwnedSerialPort(await requestSerialPort(text), text);

/** Connect the fresh SDK client to the object the user selected. */
export const connectSelected = (
  type: AdapterTransportKind,
  client: NiimbotAbstractClient,
  owned: OwnedSerialPort | OwnedBluetoothDevice | OwnedNativeDevice | undefined,
): Promise<ConnectionInfo> => {
  if (type === "capacitor-ble") {
    // The id comes from this attempt's picker or the advanced automation
    // configuration, so a failed setup can release exactly this device even
    // though the SDK has not saved the id yet.
    const options = { deviceId: (owned as OwnedNativeDevice).deviceId } as NonNullable<
      Parameters<NiimbotCapacitorBleClient["connect"]>[0]
    >;
    return (client as NiimbotCapacitorBleClient).connect(options);
  }
  if (owned?.kind === "bluetooth") {
    const options = { authorizedDevice: owned.device } as unknown as NonNullable<
      Parameters<NiimbotBluetoothClient["connect"]>[0]
    >;
    return (client as NiimbotBluetoothClient).connect(options);
  }
  const options = { authorizedPort: (owned as OwnedSerialPort).sdkPort } as unknown as NonNullable<
    Parameters<NiimbotSerialClient["connect"]>[0]
  >;
  return (client as NiimbotSerialClient).connect(options);
};

/** Keep disconnect listeners while a failed close can still be followed by an unplug. */
export const ownedPending = (owned: OwnedHandle): boolean => {
  if (owned === undefined) return false;
  if (owned.kind === "serial") {
    return owned.opened && !owned.disconnected;
  }
  if (owned.kind === "native-ble") return !owned.released;
  return owned.established && owned.realGatt?.connected === true;
};

/** Record that the SDK itself closed the native link it owned. */
export const markNativeReleased = (owned: OwnedHandle): void => {
  if (owned?.kind !== "native-ble") return;
  owned.released = true;
  owned.error = undefined;
};

/**
 * Physically disconnect exactly the device this attempt selected. The plugin
 * resolves a disconnect for a device that is not linked, so this is safe when
 * the SDK already released it. A failure stays on the handle for the explicit
 * recovery path instead of being reported as a clean close.
 */
export const releaseNativeOwned = async (owned: OwnedHandle): Promise<unknown | undefined> => {
  if (owned?.kind !== "native-ble") return undefined;
  if (owned.released) return undefined;
  try {
    await BleClient.disconnect(owned.deviceId);
    owned.released = true;
    owned.error = undefined;
  } catch (error) {
    owned.error = error;
  }
  return owned.error;
};

/**
 * Release only the resource this attempt acquired and still needs closing.
 * The SDK owns the serial port once it called close; a physically removed
 * port/GATT, or one the SDK already closed, counts as settled. A native link
 * is released by its exact device id. Everything else is retried once per
 * explicit recovery.
 */
export const cleanupOwnedHandle = async (owned: OwnedHandle): Promise<unknown | undefined> => {
  if (owned === undefined) return undefined;

  if (owned.kind === "native-ble") return releaseNativeOwned(owned);

  if (owned.kind === "bluetooth") {
    if (!owned.established || owned.realGatt === undefined || owned.realGatt.connected !== true) {
      owned.error = undefined;
      return undefined;
    }
    try {
      owned.realGatt.disconnect();
      owned.error = undefined;
    } catch (error) {
      owned.error = error;
    }
    return owned.error;
  }

  if (owned.sdkCloseAttempted) return owned.error;
  if (!owned.opened || owned.disconnected) {
    owned.error = undefined;
    return undefined;
  }
  try {
    await owned.port.close();
    owned.opened = false;
    owned.error = undefined;
  } catch (error) {
    owned.error = error;
  }
  return owned.error;
};

/**
 * True when a native attempt's own fallback release already settled the
 * physical resource. A vendor close error such as a failed stopNotifications
 * is then only diagnostic: the device is no longer linked, so the employee may
 * retry without the explicit recovery step.
 */
export const nativeCleanupSettled = (owned: OwnedHandle): boolean =>
  owned?.kind === "native-ble" && owned.released && owned.error === undefined;

/** Keep the employee-visible picker name when the SDK was given only an id. */
export const visibleDeviceName = (
  info: ConnectionInfo,
  owned: OwnedHandle,
): string | undefined =>
  owned?.kind === "native-ble" ? owned.name || info.deviceName : info.deviceName;
