import { getClient } from "$/test/current-client";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { get } from "svelte/store";
import { Capacitor } from "@capacitor/core";
import {
  ConnectResult,
  createPrinterInfo,
  HeartbeatType,
  NiimbotCrc32Packet,
  NiimbotPacket,
  PacketGenerator,
  RequestCommandId,
  ResponseCommandId,
  type NiimbotAbstractClient,
} from "@mmote/niimbluelib";
import {
  availableTransports,
  connect,
  connectionError,
  connectionFailure,
  connectionState,
  connectionType,
  detectTransports,
  disconnect,
  firmwareUpdate,
  nativeHost,
  printerName,
  printLabel,
  printState,
  recoverConnection,
  runFirmwareUpgrade,
  selectConnectionType,
} from "$/printer";
import type { FabricJson, LabelProps } from "$/types";

/**
 * P1-132 real-SDK native Capacitor BLE lifecycle.
 *
 * The real NiimbotCapacitorBleClient, the real BleClient queue and the real
 * app connection service run here. Only the host's native bridge is replaced:
 * a fake Android WebView provides androidBridge, the BluetoothLe plugin header
 * and the nativePromise/nativeCallback entry points. The SDK and the plugin's
 * own JS layer therefore run unmodified. Cancellation is the plugin's actual
 * "requestDevice cancelled." rejection, and a lost link is delivered through
 * the same native "disconnected|<id>" event the plugin subscribes to.
 */

type SdkHooks = {
  setHeartbeatAutoStart: (value: boolean) => void;
  connectNegotiate: () => Promise<void>;
  fetchPrinterInfo: () => Promise<unknown>;
  fetchRfidInfo: () => Promise<unknown>;
};

const hookSdk = (client: NiimbotAbstractClient): SdkHooks => client as unknown as SdkHooks;

type NativeEventCallback = (payload: unknown) => void;

type FirmwareWrite = {
  command: number;
  chunk: number;
  data: number[];
  linked: boolean;
};

const native = vi.hoisted(() => {
  const calls = {
    initialize: 0,
    isEnabled: 0,
    requestDevice: 0,
    connect: 0,
    discoverServices: 0,
    getServices: 0,
    startNotifications: 0,
    stopNotifications: 0,
    disconnect: 0,
    writeWithoutResponse: 0,
  };
  const listeners = new Map<string, NativeEventCallback>();
  let nextCallbackId = 1;

  const state = {
    requestDeviceError: null as Error | null,
    requestDeviceResult: { deviceId: "AA:BB:CC:DD:EE:FF", name: "NIIMBOT B1" },
    startNotificationsError: null as Error | null,
    stopNotificationsError: null as Error | null,
    discoverServicesError: null as Error | null,
    disconnectError: null as Error | null,
    enabled: true,
    connectError: null as Error | null,
    services: [{
      uuid: "e7810a71-73ae-499d-8c15-faa9aef0c3f2",
      characteristics: [{
        uuid: "00002a37-0000-1000-8000-00805f9b34fb",
        properties: { notify: true, writeWithoutResponse: true },
      }],
    }] as Array<Record<string, unknown>>,
    /** Mirrors the plugin's process-wide GATT link for the selected device. */
    linked: false,
    linkedId: null as string | null,
    connectIds: [] as string[],
    disconnectIds: [] as string[],
    /** Raw writes handed to the native transport, in order. */
    writes: [] as FirmwareWrite[],
    onWrite: null as ((write: FirmwareWrite) => void) | null,
    /** Holds the notification listener removal, like a slow native cleanup. */
    removeListenerGate: null as { promise: Promise<void>; release: () => void } | null,
    removeListenerWaiting: false,
  };

  const implementations: Record<string, (options: Record<string, unknown>) => unknown> = {
    initialize: () => {
      calls.initialize += 1;
    },
    isEnabled: () => {
      calls.isEnabled += 1;
      return { value: state.enabled };
    },
    requestDevice: () => {
      calls.requestDevice += 1;
      if (state.requestDeviceError) throw state.requestDeviceError;
      return state.requestDeviceResult;
    },
    connect: (options) => {
      calls.connect += 1;
      if (state.connectError) throw state.connectError;
      const deviceId = String(options.deviceId ?? "");
      state.connectIds.push(deviceId);
      state.linked = true;
      state.linkedId = deviceId;
    },
    discoverServices: () => {
      calls.discoverServices += 1;
      if (state.discoverServicesError) throw state.discoverServicesError;
    },
    getServices: () => {
      calls.getServices += 1;
      return { services: state.services };
    },
    startNotifications: () => {
      calls.startNotifications += 1;
      if (state.startNotificationsError) throw state.startNotificationsError;
    },
    stopNotifications: () => {
      calls.stopNotifications += 1;
      if (state.stopNotificationsError) throw state.stopNotificationsError;
    },
    disconnect: (options) => {
      calls.disconnect += 1;
      const deviceId = String(options.deviceId ?? "");
      state.disconnectIds.push(deviceId);
      if (state.disconnectError) throw state.disconnectError;
      if (state.linkedId === deviceId) {
        state.linked = false;
        state.linkedId = null;
      }
    },
    writeWithoutResponse: (options) => {
      calls.writeWithoutResponse += 1;
      const raw = String(options.value ?? "");
      const bytes = raw === ""
        ? []
        : (raw.match(/../g) ?? []).map(part => parseInt(part, 16));
      const prefix = bytes[0] === 0x03 ? 1 : 0;
      const command = bytes.length >= prefix + 3 ? bytes[prefix + 2] : -1;
      const chunk = command === RequestCommandId.StartFirmwareUpgrade
        ? 0
        : (bytes[prefix + 3] ?? 0) * 256 + (bytes[prefix + 4] ?? 0);
      const lengthIndex = prefix + (command === RequestCommandId.StartFirmwareUpgrade ? 3 : 5);
      const dataStart = prefix + (command === RequestCommandId.StartFirmwareUpgrade ? 4 : 6);
      const length = bytes[lengthIndex] ?? 0;
      const write: FirmwareWrite = {
        command,
        chunk,
        data: bytes.slice(dataStart, dataStart + length),
        linked: state.linked,
      };
      state.writes.push(write);
      state.onWrite?.(write);
    },
    removeListener: async (options) => {
      const eventName = String(options.eventName);
      if (state.removeListenerGate !== null && eventName.startsWith("notification|")) {
        state.removeListenerWaiting = true;
        const gate = state.removeListenerGate;
        await gate.promise;
        state.removeListenerWaiting = false;
        state.removeListenerGate = null;
      }
      listeners.delete(eventName);
    },
  };

  const promiseMethods = Object.keys(implementations).map((name) => ({ name, rtype: "promise" }));

  const nativeBridge = {
    PluginHeaders: [{
      name: "BluetoothLe",
      methods: [...promiseMethods, { name: "addListener", rtype: "callback" }],
    }],
    Plugins: {},
    nativePromise: async (plugin: string, method: string, options?: Record<string, unknown>) => {
      if (plugin !== "BluetoothLe") throw new Error(`Unexpected plugin ${plugin}`);
      const implementation = implementations[method];
      if (implementation === undefined) throw new Error(`Unexpected native method ${method}`);
      return implementation(options ?? {});
    },
    nativeCallback: (
      plugin: string,
      method: string,
      options: Record<string, unknown> | undefined,
      callback: NativeEventCallback,
    ) => {
      if (plugin !== "BluetoothLe" || method !== "addListener") {
        throw new Error(`Unexpected native callback ${plugin}.${method}`);
      }
      const eventName = String(options?.eventName);
      listeners.set(eventName, callback);
      return `callback-${nextCallbackId++}`;
    },
  };

  // The Capacitor core module reads these globals when it initializes, so the
  // app and the plugin see a real Android host rather than a web page.
  (globalThis as unknown as { androidBridge: unknown }).androidBridge = {};
  (globalThis as unknown as { Capacitor: unknown }).Capacitor = nativeBridge;

  return {
    calls,
    state,
    reset(): void {
      for (const key of Object.keys(calls) as (keyof typeof calls)[]) calls[key] = 0;
      state.requestDeviceError = null;
      state.requestDeviceResult = { deviceId: "AA:BB:CC:DD:EE:FF", name: "NIIMBOT B1" };
      state.startNotificationsError = null;
      state.stopNotificationsError = null;
      state.discoverServicesError = null;
      state.disconnectError = null;
      state.enabled = true;
      state.connectError = null;
      state.services = [{
        uuid: "e7810a71-73ae-499d-8c15-faa9aef0c3f2",
        characteristics: [{
          uuid: "00002a37-0000-1000-8000-00805f9b34fb",
          properties: { notify: true, writeWithoutResponse: true },
        }],
      }];
      state.linked = false;
      state.linkedId = null;
      state.connectIds = [];
      state.disconnectIds = [];
      state.writes = [];
      state.onWrite = null;
      state.removeListenerGate = null;
      state.removeListenerWaiting = false;
      listeners.clear();
      nextCallbackId = 1;
    },
    emit(eventName: string, payload: unknown): void {
      listeners.get(eventName)?.(payload);
    },
    notificationKey(): string | undefined {
      return [...listeners.keys()].find(key => key.startsWith("notification|"));
    },
  };
});

vi.mock("$/fabric-object/custom_canvas", () => ({
  CustomCanvas: class {
    constructor(_element?: unknown, _options?: { width: number; height: number }) {}
    setCustomBackground() {}
    setHighlightMirror() {}
    setLabelProps() {}
    async loadFromJSON() {}
    cancelRequestedRender() {}
    forEachObject() {}
    async createMirroredObjects() {}
    renderAll() {}
    dispose() {}
    toCanvasElement() {
      throw new Error("print rendering is not part of the connection tests");
    }
  },
}));

class MemoryStorage {
  private readonly values = new Map<string, string>();
  getItem(key: string): string | null {
    return this.values.get(key) ?? null;
  }
  setItem(key: string, value: string): void {
    this.values.set(key, value);
  }
  removeItem(key: string): void {
    this.values.delete(key);
  }
  clear(): void {
    this.values.clear();
  }
}

const macrotask = () => new Promise((resolve) => setTimeout(resolve, 0));
const waitFor = async (predicate: () => boolean, attempts = 300): Promise<void> => {
  for (let i = 0; i < attempts; i += 1) {
    if (predicate()) return;
    await macrotask();
  }
  throw new Error("condition was not reached");
};

/** Start one attempt and install the fake printer handshake before it can run. */
const startNativeConnect = (options: { deviceId?: string } = {}) => {
  const promise = connect(options);
  const client = getClient();
  if (client === undefined) throw new Error("connect did not create a client");
  const sdk = hookSdk(client);
  sdk.setHeartbeatAutoStart(false);
  sdk.connectNegotiate = async () => {
    client.getPrinterInfo().connectResult = ConnectResult.Connected;
  };
  sdk.fetchPrinterInfo = async () => createPrinterInfo();
  sdk.fetchRfidInfo = async () => ({});
  return { promise, client };
};

const labelProps: LabelProps = { printDirection: "top", dpmm: 8, printDpmm: 8, size: { width: 13, height: 5 } };
const canvasJson = { version: "test", objects: [] } as unknown as FabricJson;

beforeEach(() => {
  native.reset();
  Object.defineProperty(globalThis, "localStorage", { configurable: true, value: new MemoryStorage() });
  // An Android WebView has no Web Bluetooth/Web Serial globals.
  vi.stubGlobal("navigator", {});
  connectionState.set("disconnected");
  printState.set("idle");
  connectionError.set("");
  connectionFailure.set(undefined);
  printerName.set("");
  nativeHost.set(false);
  availableTransports.set({ webBluetooth: false, webSerial: false, capacitorBle: false });
  connectionType.set("bluetooth");
});

afterEach(async () => {
  native.state.removeListenerGate?.release();
  native.state.removeListenerGate = null;
  try {
    await disconnect();
  } catch {
    // Leave state for the next test.
  }
  await macrotask();
  vi.restoreAllMocks();
  vi.unstubAllGlobals();
});

describe("native Capacitor BLE transport", () => {
  it("is the exclusive transport and connects, disconnects and blocks printing afterwards", async () => {
    const transports = detectTransports();

    expect(transports).toEqual({ webBluetooth: false, webSerial: false, capacitorBle: true });
    expect(get(nativeHost)).toBe(true);
    expect(get(availableTransports).capacitorBle).toBe(true);
    expect(get(connectionType)).toBe("capacitor-ble");
    expect(selectConnectionType("capacitor-ble")).toBe(true);
    expect(localStorage.getItem("connection_type")).toBe("capacitor-ble");

    const { promise } = startNativeConnect();
    await promise;

    expect(get(connectionState)).toBe("connected");
    expect(get(printerName)).toBe("NIIMBOT B1");
    // The app initializes and picks first; the SDK repeats the idempotent
    // initialization and then connects to that exact id.
    expect(native.calls.initialize).toBe(2);
    expect(native.calls.isEnabled).toBe(2);
    expect(native.calls.requestDevice).toBe(1);
    expect(native.calls.connect).toBe(1);
    expect(native.calls.discoverServices).toBe(1);
    expect(native.calls.startNotifications).toBe(1);
    expect(native.state.connectIds).toEqual(["AA:BB:CC:DD:EE:FF"]);
    expect(native.state.linked).toBe(true);
    expect(getClient()?.getType()).toBe("capacitor-ble");

    await disconnect();
    expect(native.calls.stopNotifications).toBe(1);
    expect(native.calls.disconnect).toBe(1);
    expect(native.state.disconnectIds).toEqual(["AA:BB:CC:DD:EE:FF"]);
    expect(native.state.linked).toBe(false);
    expect(get(connectionState)).toBe("disconnected");
    expect(get(printerName)).toBe("");
    expect(getClient()).toBeUndefined();

    // The original document may be edited, but no print may run on a closed
    // native connection.
    await expect(printLabel(canvasJson, labelProps, { quantity: 1 }))
      .rejects.toThrow("Printer not connected");
  });

  it("connects a configured native device id without opening the picker", async () => {
    detectTransports();
    const configuredId = "11:22:33:44:55:66";

    const { promise } = startNativeConnect({ deviceId: configuredId });
    await promise;

    expect(get(connectionState)).toBe("connected");
    expect(get(printerName)).toBe(configuredId);
    expect(native.calls.initialize).toBe(2);
    expect(native.calls.isEnabled).toBe(2);
    expect(native.calls.requestDevice).toBe(0);
    expect(native.state.connectIds).toEqual([configuredId]);
    expect(native.state.linkedId).toBe(configuredId);

    await disconnect();
    expect(native.state.disconnectIds).toEqual([configuredId]);
    expect(get(connectionState)).toBe("disconnected");
  });

  it("releases exactly the configured device id after a failed setup, then retries", async () => {
    detectTransports();
    const configuredId = "11:22:33:44:55:66";
    native.state.discoverServicesError = new Error("Service discovery failed");

    const failed = startNativeConnect({ deviceId: configuredId });
    await expect(failed.promise).rejects.toThrow("Service discovery failed");
    await macrotask();

    expect(native.calls.requestDevice).toBe(0);
    expect(native.state.connectIds).toEqual([configuredId]);
    expect(native.state.disconnectIds).toEqual([configuredId]);
    expect(native.state.linked).toBe(false);
    expect(get(connectionState)).toBe("disconnected");
    expect(get(connectionError)).toContain("Service discovery failed");
    // The configured path keeps the same failed-setup release and does not
    // leave the connection in the explicit-recovery state.
    expect(get(connectionFailure)).toBeUndefined();

    native.state.discoverServicesError = null;
    const retry = startNativeConnect({ deviceId: configuredId });
    await retry.promise;
    expect(get(connectionState)).toBe("connected");
    expect(native.state.connectIds).toEqual([configuredId, configuredId]);
  });

  it("fails a configured connection on a disabled adapter before owning a link", async () => {
    detectTransports();
    native.state.enabled = false;

    const failed = connect({ deviceId: "11:22:33:44:55:66" });
    await expect(failed).rejects.toThrow("Bluetooth is not enabled");
    await macrotask();

    expect(native.calls.requestDevice).toBe(0);
    expect(native.calls.connect).toBe(0);
    expect(native.calls.disconnect).toBe(0);
    expect(get(connectionState)).toBe("disconnected");
    expect(get(connectionError)).toContain("Bluetooth is not enabled");

    native.state.enabled = true;
    const retry = startNativeConnect({ deviceId: "11:22:33:44:55:66" });
    await retry.promise;
    expect(get(connectionState)).toBe("connected");
  });

  it("keeps the real requestDevice cancellation retryable and touches no connection", async () => {
    detectTransports();
    // Another link already exists in the host: cancelling this picker must not
    // release it. getConnectedDevices is deliberately not needed here.
    native.state.linked = true;
    native.state.linkedId = "OTHER-DEVICE";
    native.state.requestDeviceError = new Error("requestDevice cancelled.");

    const cancelled = startNativeConnect();
    await expect(cancelled.promise).rejects.toThrow("requestDevice cancelled.");
    expect(get(connectionState)).toBe("disconnected");
    expect(get(connectionError)).toContain("requestDevice cancelled.");
    // The existing cancel semantics keep the vendor text, stay retryable and
    // do not claim a cleanup failure.
    expect(get(connectionFailure)).toEqual({ detail: "Error: requestDevice cancelled." });
    expect(native.calls.requestDevice).toBe(1);
    expect(native.calls.connect).toBe(0);
    expect(native.calls.disconnect).toBe(0);
    expect(native.state.disconnectIds).toEqual([]);
    expect(native.state.linked).toBe(true);
    expect(native.state.linkedId).toBe("OTHER-DEVICE");

    native.state.requestDeviceError = null;
    const retry = startNativeConnect();
    await retry.promise;
    expect(get(connectionState)).toBe("connected");
    expect(get(printerName)).toBe("NIIMBOT B1");
    expect(native.calls.requestDevice).toBe(2);
  });

  it("releases the GATT after startNotifications fails and lets the employee retry", async () => {
    detectTransports();
    native.state.startNotificationsError = new Error("Notifications refused");

    const failed = startNativeConnect();
    await expect(failed.promise).rejects.toThrow("Notifications refused");
    await macrotask();

    expect(get(connectionState)).toBe("disconnected");
    expect(get(connectionError)).toContain("Notifications refused");
    expect(native.calls.stopNotifications).toBe(1);
    expect(native.calls.disconnect).toBe(1);
    expect(native.state.disconnectIds).toEqual(["AA:BB:CC:DD:EE:FF"]);
    expect(native.state.linked).toBe(false);

    native.state.startNotificationsError = null;
    const retry = startNativeConnect();
    await retry.promise;
    expect(get(connectionState)).toBe("connected");
    expect(get(printerName)).toBe("NIIMBOT B1");
  });

  it("releases the exact selected device when service discovery rejects", async () => {
    detectTransports();
    native.state.discoverServicesError = new Error("Service discovery failed");

    const failed = startNativeConnect();
    await expect(failed.promise).rejects.toThrow("Service discovery failed");
    await macrotask();

    expect(get(connectionState)).toBe("disconnected");
    expect(get(connectionError)).toContain("Service discovery failed");
    // The SDK pre-cleaned before it had a device id; only the app fallback may
    // release the device this attempt selected, and only once.
    expect(native.calls.connect).toBe(1);
    expect(native.calls.discoverServices).toBe(1);
    expect(native.calls.disconnect).toBe(1);
    expect(native.state.connectIds).toEqual(["AA:BB:CC:DD:EE:FF"]);
    expect(native.state.disconnectIds).toEqual(["AA:BB:CC:DD:EE:FF"]);
    expect(native.state.linked).toBe(false);

    native.state.discoverServicesError = null;
    const retry = startNativeConnect();
    await retry.promise;
    expect(get(connectionState)).toBe("connected");
    expect(get(printerName)).toBe("NIIMBOT B1");
  });

  it("releases the exact selected device when no usable channel is found", async () => {
    detectTransports();
    native.state.services = [{
      uuid: "e7810a71-73ae-499d-8c15-faa9aef0c3f2",
      characteristics: [{
        uuid: "00002a37-0000-1000-8000-00805f9b34fb",
        properties: { notify: true, writeWithoutResponse: false },
      }],
    }];

    const failed = startNativeConnect();
    await expect(failed.promise).rejects.toThrow("Unable to find suitable channel characteristic");
    await macrotask();

    expect(get(connectionState)).toBe("disconnected");
    expect(native.calls.disconnect).toBe(1);
    expect(native.state.disconnectIds).toEqual(["AA:BB:CC:DD:EE:FF"]);
    expect(native.state.linked).toBe(false);
  });

  it("releases the native link when stopNotifications fails during a user disconnect", async () => {
    detectTransports();
    const first = startNativeConnect();
    await first.promise;
    expect(native.state.linked).toBe(true);

    native.state.stopNotificationsError = new Error("notification cleanup failed");
    await expect(disconnect()).resolves.toBeUndefined();

    expect(get(connectionState)).toBe("disconnected");
    expect(get(connectionError)).toBe("");
    expect(native.calls.stopNotifications).toBe(1);
    // The SDK could not reach its own BleClient.disconnect; the app fallback
    // released exactly the selected device.
    expect(native.calls.disconnect).toBe(1);
    expect(native.state.disconnectIds).toEqual(["AA:BB:CC:DD:EE:FF"]);
    expect(native.state.linked).toBe(false);

    native.state.stopNotificationsError = null;
    const retry = startNativeConnect();
    await retry.promise;
    expect(get(connectionState)).toBe("connected");
  });

  it("stops a paced packet while stopNotifications is still waiting", async () => {
    detectTransports();
    const { promise, client } = startNativeConnect();
    await promise;
    expect(native.state.writes).toEqual([]);

    const gate = (() => {
      let release!: () => void;
      const pending = new Promise<void>(resolve => { release = resolve; });
      return { promise: pending, release };
    })();
    native.state.removeListenerGate = gate;
    client.setPacketInterval(60);
    const paced = client.sendRaw(
      PacketGenerator.heartbeat(HeartbeatType.Basic).toBytes(),
      true,
    ).then(() => "sent", error => error);
    const closing = disconnect();
    await waitFor(() => native.state.removeListenerWaiting);
    // The link is still up and native cleanup is blocked; the paced packet
    // must not enter the plugin queue, let alone reach the transport.
    await new Promise(resolve => setTimeout(resolve, 120));
    expect(native.state.linked).toBe(true);
    expect(native.state.writes).toEqual([]);
    expect(native.calls.writeWithoutResponse).toBe(0);

    gate.release();
    await closing;
    expect(await paced).toBeInstanceOf(Error);
    expect(native.state.writes).toEqual([]);
    expect(native.calls.writeWithoutResponse).toBe(0);
    expect(get(connectionState)).toBe("disconnected");
    expect(getClient()).toBeUndefined();
  });

  it("keeps a manual disconnect in recovery when the native release also fails", async () => {
    detectTransports();
    const first = startNativeConnect();
    await first.promise;
    expect(native.state.linked).toBe(true);

    native.state.stopNotificationsError = new Error("notification cleanup failed");
    native.state.disconnectError = new Error("native disconnect failed");
    await expect(disconnect()).rejects.toThrow("notification cleanup failed");

    expect(get(connectionState)).toBe("error");
    expect(get(connectionError)).toContain("notification cleanup failed");
    expect(get(connectionError)).toContain("native disconnect failed");
    expect(native.state.linked).toBe(true);

    native.state.stopNotificationsError = null;
    native.state.disconnectError = null;
    await expect(recoverConnection()).resolves.toBe(true);
    expect(get(connectionState)).toBe("disconnected");
    expect(get(connectionError)).toBe("");
    expect(native.state.linked).toBe(false);

    const retry = startNativeConnect();
    await retry.promise;
    expect(get(connectionState)).toBe("connected");
  });

  it("keeps both a failed SDK close and a failed native release in recovery", async () => {
    detectTransports();
    native.state.startNotificationsError = new Error("Notifications refused");
    native.state.stopNotificationsError = new Error("notification cleanup failed");
    native.state.disconnectError = new Error("native disconnect failed");

    const failed = startNativeConnect();
    await expect(failed.promise).rejects.toThrow("Notifications refused");
    await macrotask();

    expect(get(connectionState)).toBe("error");
    expect(get(connectionError)).toContain("Notifications refused");
    expect(get(connectionError)).toContain("notification cleanup failed");
    expect(get(connectionError)).toContain("native disconnect failed");
    expect(native.state.linked).toBe(true);

    native.state.stopNotificationsError = null;
    native.state.disconnectError = null;
    native.state.startNotificationsError = null;
    await expect(recoverConnection()).resolves.toBe(true);
    expect(get(connectionState)).toBe("disconnected");
    expect(get(connectionError)).toBe("");
    expect(native.calls.disconnect).toBe(2);
    expect(native.state.linked).toBe(false);

    const retry = startNativeConnect();
    await retry.promise;
    expect(get(connectionState)).toBe("connected");
  });

  it("treats the plugin's lost-link event as an unexpected disconnect and reconnects", async () => {
    detectTransports();
    const first = startNativeConnect();
    await first.promise;
    expect(get(connectionState)).toBe("connected");

    // The plugin's BleClient subscribes to this native event and forwards it
    // to the SDK's onBleDisconnect callback.
    native.emit("disconnected|AA:BB:CC:DD:EE:FF", null);
    await macrotask();

    expect(get(connectionState)).toBe("disconnected");
    expect(get(printerName)).toBe("");
    expect(getClient()).toBeUndefined();

    const retry = startNativeConnect();
    await retry.promise;
    expect(get(connectionState)).toBe("connected");
    expect(native.calls.requestDevice).toBe(2);
  });

  it("restores a saved native choice on a hybrid host while web remains the default", () => {
    vi.stubGlobal("navigator", { bluetooth: { requestDevice: vi.fn() } });
    localStorage.setItem("connection_type", "capacitor-ble");

    const transports = detectTransports();
    expect(transports).toEqual({ webBluetooth: true, webSerial: false, capacitorBle: true });
    expect(get(connectionType)).toBe("capacitor-ble");

    localStorage.removeItem("connection_type");
    detectTransports();
    expect(get(connectionType)).toBe("bluetooth");
  });

  it("keeps a refused native handshake out of the linked state and retryable", async () => {
    detectTransports();
    const attempt = connect();
    const client = getClient();
    if (client === undefined) throw new Error("connect did not create a client");
    client.setHeartbeatAutoStart(false);
    vi.spyOn(client, "sendPacketWaitResponse").mockImplementation(async (packet) => {
      if (packet.command === RequestCommandId.Connect) {
        return new NiimbotPacket(ResponseCommandId.In_Connect, [ConnectResult.Disconnect]);
      }
      throw new Error(`Unexpected handshake command ${packet.command}`);
    });

    await expect(attempt).rejects.toThrow(/Unable to perform initial negotiate/);
    await macrotask();

    expect(get(connectionState)).toBe("disconnected");
    expect(get(connectionFailure)).toEqual({
      reason: { code: "handshake-disconnect", handshakeCode: ConnectResult.Disconnect },
    });
    expect(native.calls.stopNotifications).toBe(1);
    expect(native.calls.disconnect).toBe(1);

    const retry = startNativeConnect();
    await retry.promise;
    expect(get(connectionState)).toBe("connected");
  });

  it("does not offer native BLE on a native host that lacks the BluetoothLe plugin", async () => {
    vi.spyOn(Capacitor, "isPluginAvailable").mockReturnValue(false);

    const transports = detectTransports();
    expect(transports).toEqual({ webBluetooth: false, webSerial: false, capacitorBle: false });
    expect(get(nativeHost)).toBe(true);
    expect(selectConnectionType("capacitor-ble")).toBe(false);

    await expect(connect()).rejects.toThrow("No supported connection available");
    expect(get(connectionFailure)).toEqual({ reason: { code: "no-transport" } });
    expect(get(connectionState)).toBe("disconnected");
  });
});

const hex = (bytes: Uint8Array): string =>
  [...bytes].map(byte => byte.toString(16).padStart(2, "0")).join("");

const packetFrame = (command: ResponseCommandId, data: number[]): string =>
  hex(new NiimbotPacket(command, data).toBytes());

const crcFrame = (command: ResponseCommandId, chunk: number, data: number[]): string =>
  hex(new NiimbotCrc32Packet(command, chunk as unknown as ResponseCommandId, data).toBytes());

/** Deliver one already-framed device packet to the SDK without a live link. */
const injectPacket = (client: NiimbotAbstractClient, frame: string): void => {
  const bytes = Uint8Array.from((frame.match(/../g) ?? []).map(part => parseInt(part, 16)));
  (client as unknown as { processRawPacket(data: Uint8Array): void }).processRawPacket(bytes);
};

/** Simulated B1 printer replies for one chunked firmware exchange. */
const firmwareReplies = () => {
  const chunkRequests = new Map<number, string>();
  for (let chunk = 0; chunk <= 8; chunk += 1) {
    chunkRequests.set(chunk, crcFrame(ResponseCommandId.In_RequestFirmwareChunk, chunk, [1]));
  }
  return {
    started: packetFrame(ResponseCommandId.In_StartFirmwareUpgrade, [1]),
    askCrc: crcFrame(ResponseCommandId.In_RequestFirmwareCrc, 0, [1]),
    chunkRequest: (chunk: number) =>
      chunkRequests.get(chunk) ?? crcFrame(ResponseCommandId.In_RequestFirmwareChunk, chunk, [1]),
    valid: crcFrame(ResponseCommandId.In_FirmwareCheckResult, 0, [1]),
    done: crcFrame(ResponseCommandId.In_FirmwareResult, 0, [1]),
  };
};

const installFirmwarePrinter = (
  options: { holdVerification?: boolean; holdCommitReply?: boolean } = {},
) => {
  const replies = firmwareReplies();
  let releaseVerification: (() => void) | undefined;
  let sawNoMoreChunks = false;
  const notify = (frame: string, delay = 2) => {
    setTimeout(() => {
      const key = native.notificationKey();
      if (key !== undefined) native.emit(key, { value: frame });
    }, delay);
  };
  native.state.onWrite = (write) => {
    switch (write.command) {
      case RequestCommandId.StartFirmwareUpgrade:
        notify(replies.started);
        notify(replies.askCrc, 4);
        break;
      case RequestCommandId.FirmwareCrc:
        notify(replies.chunkRequest(0), 4);
        break;
      case RequestCommandId.FirmwareChunk:
        notify(replies.chunkRequest(write.chunk + 1), 4);
        break;
      case RequestCommandId.FirmwareNoMoreChunks:
        sawNoMoreChunks = true;
        if (options.holdVerification) releaseVerification = () => notify(replies.valid, 2);
        else notify(replies.valid, 4);
        break;
      case RequestCommandId.FirmwareCommit:
        if (!options.holdCommitReply) notify(replies.done, 4);
        break;
    }
  };
  return {
    releaseVerification: () => releaseVerification?.(),
    doneFrame: replies.done,
    get sawNoMoreChunks() {
      return sawNoMoreChunks;
    },
  };
};

describe("firmware upload over the real native BLE SDK", () => {
  it("sends the confirmed image, commit and normal close in order", async () => {
    detectTransports();
    const { promise } = startNativeConnect();
    await promise;
    installFirmwarePrinter();

    // The real SDK computes the CRC, walks the chunks and commits.
    await expect(runFirmwareUpgrade(Uint8Array.from([7, 8, 9]), "2.22")).resolves.toBe(true);

    const writes = native.state.writes;
    expect(writes.map(write => write.command)).toEqual([
      RequestCommandId.StartFirmwareUpgrade,
      RequestCommandId.FirmwareCrc,
      RequestCommandId.FirmwareChunk,
      RequestCommandId.FirmwareNoMoreChunks,
      RequestCommandId.FirmwareCommit,
    ]);
    expect(writes[0].data).toEqual([2, 22]);
    expect(writes[2].data).toEqual([7, 8, 9]);
    // The commit was handed to the transport while the link was still up.
    expect(writes.find(write => write.command === RequestCommandId.FirmwareCommit)?.linked).toBe(true);
    expect(get(firmwareUpdate)).toMatchObject({ state: "succeeded", finalizing: false });
    expect(get(connectionState)).toBe("disconnected");
    expect(native.calls.disconnect).toBe(1);
  });

  it("stops the commit requested by a late device reply after the app disconnects", async () => {
    detectTransports();
    const { promise, client } = startNativeConnect();
    await promise;
    const printer = installFirmwarePrinter({ holdVerification: true });
    const requested = vi.spyOn(client.protocol, "send");

    const gate = (() => {
      let release!: () => void;
      const pending = new Promise<void>(resolve => { release = resolve; });
      return { promise: pending, release };
    })();
    native.state.removeListenerGate = gate;

    const run = runFirmwareUpgrade(Uint8Array.from([7, 8, 9]), "2.22");
    await waitFor(() => printer.sawNoMoreChunks);
    // The device is withholding its validation reply until the app closes.
    expect(native.state.writes.some(w => w.command === RequestCommandId.FirmwareCommit)).toBe(false);

    const closing = disconnect();
    // The app has already published the interruption while native cleanup
    // (notification removal) is still in progress and the link is still up.
    expect(get(firmwareUpdate)).toEqual({ state: "interrupted", commit: "not-sent" });
    await waitFor(() => native.state.removeListenerWaiting);
    expect(native.state.linked).toBe(true);

    printer.releaseVerification();
    await waitFor(() =>
      requested.mock.calls.some(([packet]) => packet.command === RequestCommandId.FirmwareCommit));

    // Let the native cleanup finish. The SDK requested the commit during it;
    // that packet must not reach the transport, before or after the close.
    gate.release();
    await closing;
    // Cover the SDK packet interval and the plugin/native queue before
    // judging the writes; an unwanted commit would land in this window.
    await new Promise(resolve => setTimeout(resolve, 40));
    expect(native.state.writes.some(w => w.command === RequestCommandId.FirmwareCommit)).toBe(false);
    expect(get(firmwareUpdate)).toEqual({ state: "interrupted", commit: "not-sent" });
    expect(get(connectionState)).toBe("disconnected");
    await expect(run).resolves.toBe(false);
    // Nothing was re-sent automatically once the close completed.
    expect(native.state.writes.some(w => w.command === RequestCommandId.FirmwareCommit)).toBe(false);
  });

  it("stops a commit still inside the configured packet interval when the employee disconnects", async () => {
    detectTransports();
    const { promise, client } = startNativeConnect();
    await promise;
    // The same legitimate persisted value from the failing replay.
    client.setPacketInterval(160);
    const printer = installFirmwarePrinter({ holdVerification: true });
    const requested = vi.spyOn(client.protocol, "send");

    const run = runFirmwareUpgrade(Uint8Array.from([7, 8, 9]), "2.22");
    await waitFor(() => printer.sawNoMoreChunks, 2000);
    printer.releaseVerification();
    await waitFor(
      () => requested.mock.calls.some(([packet]) => packet.command === RequestCommandId.FirmwareCommit),
      600,
    );

    // The commit is now waiting out the packet interval. It must not reach
    // the transport during the first 40 ms even though the SDK requested it.
    const writesDuringInterval = native.state.writes.map(write => write.command);
    await new Promise(resolve => setTimeout(resolve, 40));
    expect(native.state.writes.map(write => write.command)).toEqual(writesDuringInterval);

    // The employee disconnects before the interval elapses, while the native
    // link is still up. The pending commit must then be stopped, not written.
    await disconnect();

    expect(get(connectionState)).toBe("disconnected");
    expect(get(firmwareUpdate)).toEqual({ state: "interrupted", commit: "not-sent" });
    await expect(run).resolves.toBe(false);
    // Cover the rest of the interval and the plugin queue before judging.
    await new Promise(resolve => setTimeout(resolve, 200));
    expect(native.state.writes.some(w => w.command === RequestCommandId.FirmwareCommit)).toBe(false);
    expect(get(firmwareUpdate)).toEqual({ state: "interrupted", commit: "not-sent" });
  });

  it("marks an already delegated commit as unconfirmed when the link drops before the device result", async () => {
    detectTransports();
    const { promise, client } = startNativeConnect();
    await promise;
    const printer = installFirmwarePrinter({ holdCommitReply: true });

    const run = runFirmwareUpgrade(Uint8Array.from([7, 8, 9]), "2.22");
    await waitFor(() =>
      native.state.writes.some(w => w.command === RequestCommandId.FirmwareCommit));
    const writesBefore = native.state.writes.map(write => write.command);

    await disconnect();
    // The command was already handed to the transport, so the interruption
    // must not claim it was never sent.
    expect(get(firmwareUpdate)).toEqual({ state: "interrupted", commit: "unconfirmed" });
    expect(get(connectionState)).toBe("disconnected");

    // A late device result from the old session must not report success.
    await macrotask();
    injectPacket(client, printer.doneFrame);
    await expect(run).resolves.toBe(false);
    await new Promise(resolve => setTimeout(resolve, 40));
    expect(native.state.writes.map(write => write.command)).toEqual(writesBefore);
    expect(get(firmwareUpdate)).toEqual({ state: "interrupted", commit: "unconfirmed" });
  });

  it("drops a failed run's queued chunk before the replacement image starts", async () => {
    detectTransports();
    const { promise, client } = startNativeConnect();
    await promise;
    // The replay's failed run used a slow packet interval, so its first chunk
    // was still waiting when the device rejected the image and the employee
    // confirmed another one on the same connection.
    client.setPacketInterval(60);
    const replies = firmwareReplies();
    const replacement = [42, 43, 44];
    const notify = (frame: string, delay = 2) => {
      setTimeout(() => {
        const key = native.notificationKey();
        if (key !== undefined) native.emit(key, { value: frame });
      }, delay);
    };
    let crcWrites = 0;
    native.state.onWrite = (write) => {
      switch (write.command) {
        case RequestCommandId.StartFirmwareUpgrade:
          notify(replies.started);
          notify(replies.askCrc, 4);
          break;
        case RequestCommandId.FirmwareCrc:
          crcWrites += 1;
          notify(replies.chunkRequest(0), 4);
          if (crcWrites === 1) {
            // A's first chunk is queued behind the interval. The device
            // rejects A before that chunk can be written.
            notify(crcFrame(ResponseCommandId.In_FirmwareResult, 0, [0]), 15);
          }
          break;
        case RequestCommandId.FirmwareChunk:
          if (write.data.length === replacement.length && write.data[0] === replacement[0]) {
            notify(replies.chunkRequest(write.chunk + 1), 4);
          }
          break;
        case RequestCommandId.FirmwareNoMoreChunks:
          notify(replies.valid, 4);
          break;
        case RequestCommandId.FirmwareCommit:
          notify(replies.done, 4);
          break;
      }
    };

    const failed = runFirmwareUpgrade(Uint8Array.from([7, 8, 9]), "2.22");
    await waitFor(() => get(firmwareUpdate)?.state === "failed");
    const writesBeforeReplacement = native.state.writes.length;
    expect(native.state.writes.map(write => write.command)).toEqual([
      RequestCommandId.StartFirmwareUpgrade,
      RequestCommandId.FirmwareCrc,
    ]);

    // The employee keeps the connection and confirms the replacement image.
    const replacementRun = runFirmwareUpgrade(Uint8Array.from(replacement), "2.33");
    await expect(failed).resolves.toBe(false);
    await expect(replacementRun).resolves.toBe(true);

    // A's queued chunk must never be written into B's run; B must complete on
    // its own version, CRC, chunk, commit and final state.
    const replacementWrites = native.state.writes.slice(writesBeforeReplacement);
    expect(replacementWrites.map(write => write.command)).toEqual([
      RequestCommandId.StartFirmwareUpgrade,
      RequestCommandId.FirmwareCrc,
      RequestCommandId.FirmwareChunk,
      RequestCommandId.FirmwareNoMoreChunks,
      RequestCommandId.FirmwareCommit,
    ]);
    expect(replacementWrites[0].data).toEqual([2, 33]);
    expect(replacementWrites[1].data).toEqual([142, 51, 139, 174]);
    expect(replacementWrites[2]).toMatchObject({ chunk: 0, data: replacement });
    expect(replacementWrites[4].linked).toBe(true);
    expect(get(firmwareUpdate)).toMatchObject({ state: "succeeded", finalizing: false });
    expect(get(connectionState)).toBe("disconnected");
  });

  it("drops a failed run's chunk queued behind an SDK read before the replacement image starts", async () => {
    detectTransports();
    const { promise, client } = startNativeConnect();
    await promise;
    const replies = firmwareReplies();
    const replacement = [42, 43, 44];
    const notify = (frame: string, delay = 2) => {
      setTimeout(() => {
        const key = native.notificationKey();
        if (key !== undefined) native.emit(key, { value: frame });
      }, delay);
    };
    // A heartbeat reply makes the SDK read RFID and paper in the background.
    // Those reads hold the real send lock, so a firmware request submitted
    // meanwhile waits inside the SDK queue instead of reaching sendRaw.
    const { mutex } = client as unknown as {
      mutex: { runExclusive<T>(task: () => Promise<T>): Promise<T> };
    };
    let releaseRead!: () => void;
    let readTask: Promise<void> | undefined;
    let crcWrites = 0;
    native.state.onWrite = (write) => {
      switch (write.command) {
        case RequestCommandId.StartFirmwareUpgrade:
          notify(replies.started);
          notify(replies.askCrc, 4);
          break;
        case RequestCommandId.FirmwareCrc:
          crcWrites += 1;
          notify(replies.chunkRequest(0), 4);
          if (crcWrites === 1) {
            // Claim the lock after A's CRC and release it only after the
            // employee has replaced A, so A's chunk request stays queued.
            readTask = mutex.runExclusive(
              () => new Promise<void>(resolve => { releaseRead = resolve; }),
            );
            // The device rejects A while its first chunk waits behind the read.
            notify(crcFrame(ResponseCommandId.In_FirmwareResult, 0, [0]), 15);
          }
          break;
        case RequestCommandId.FirmwareChunk:
          if (write.data.length === replacement.length && write.data[0] === replacement[0]) {
            notify(replies.chunkRequest(write.chunk + 1), 4);
          }
          break;
        case RequestCommandId.FirmwareNoMoreChunks:
          notify(replies.valid, 4);
          break;
        case RequestCommandId.FirmwareCommit:
          notify(replies.done, 4);
          break;
      }
    };

    const failed = runFirmwareUpgrade(Uint8Array.from([7, 8, 9]), "2.22");
    await waitFor(() => get(firmwareUpdate)?.state === "failed");
    const writesBeforeReplacement = native.state.writes.length;
    expect(native.state.writes.map(write => write.command)).toEqual([
      RequestCommandId.StartFirmwareUpgrade,
      RequestCommandId.FirmwareCrc,
    ]);

    // The employee keeps the connection and confirms the replacement image.
    // Its start request waits behind A's abandoned chunk, still ahead in the
    // SDK queue, until the background read finishes.
    const requested = vi.spyOn(client.protocol, "send");
    const replacementRun = runFirmwareUpgrade(Uint8Array.from(replacement), "2.33");
    await waitFor(() =>
      requested.mock.calls.some(([packet]) => packet.command === RequestCommandId.StartFirmwareUpgrade));
    expect(native.state.writes.length).toBe(writesBeforeReplacement);

    releaseRead();
    await readTask;
    await expect(failed).resolves.toBe(false);
    await expect(replacementRun).resolves.toBe(true);

    // A's queued chunk must be discarded by its own run's failure, not written
    // into B's run. B must complete on its own version, CRC, chunk and commit.
    const replacementWrites = native.state.writes.slice(writesBeforeReplacement);
    expect(replacementWrites.map(write => write.command)).toEqual([
      RequestCommandId.StartFirmwareUpgrade,
      RequestCommandId.FirmwareCrc,
      RequestCommandId.FirmwareChunk,
      RequestCommandId.FirmwareNoMoreChunks,
      RequestCommandId.FirmwareCommit,
    ]);
    expect(replacementWrites[0].data).toEqual([2, 33]);
    expect(replacementWrites[1].data).toEqual([142, 51, 139, 174]);
    expect(replacementWrites[2]).toMatchObject({ chunk: 0, data: replacement });
    expect(replacementWrites[4].linked).toBe(true);
    expect(native.state.writes.some(write => write.data.join() === "7,8,9")).toBe(false);
    expect(get(firmwareUpdate)).toMatchObject({ state: "succeeded", finalizing: false });
    expect(get(connectionState)).toBe("disconnected");
  });

  const firmwareReplyCommands: number[] = [
    ResponseCommandId.In_StartFirmwareUpgrade,
    ResponseCommandId.In_RequestFirmwareCrc,
    ResponseCommandId.In_RequestFirmwareChunk,
    ResponseCommandId.In_FirmwareCheckResult,
    ResponseCommandId.In_FirmwareResult,
  ];
  const otherBusinessReply = packetFrame(ResponseCommandId.In_SoundSettings, [1, 2, 3]);
  const lateStaleReplies = [
    ["a stale start reply", packetFrame(ResponseCommandId.In_StartFirmwareUpgrade, [1])],
    ["a stale CRC request", crcFrame(ResponseCommandId.In_RequestFirmwareCrc, 0, [1])],
    ["a stale chunk request", crcFrame(ResponseCommandId.In_RequestFirmwareChunk, 1, [1])],
    ["a stale check failure", crcFrame(ResponseCommandId.In_FirmwareCheckResult, 0, [0])],
    ["a stale rejection result", crcFrame(ResponseCommandId.In_FirmwareResult, 0, [0])],
  ] as const;

  const emitDeviceNotification = (frame: string) => {
    const key = native.notificationKey();
    expect(key).toBeDefined();
    native.emit(key!, { value: frame });
  };

  it.each([
    ...lateStaleReplies.map(([label, frame]) => [label, "the SDK read lock", frame, "read"] as const),
    ...lateStaleReplies.map(([label, frame]) => [label, "the packet interval", frame, "interval"] as const),
  ])(
    "drops %s arriving while the replacement start waits behind %s",
    async (_label, _mode, staleFrame, wait) => {
      detectTransports();
      const { promise, client } = startNativeConnect();
      await promise;
      const replies = firmwareReplies();
      const replacement = [42, 43, 44];
      const notify = (frame: string, delay = 2) => {
        setTimeout(() => {
          const key = native.notificationKey();
          if (key !== undefined) native.emit(key, { value: frame });
        }, delay);
      };
      const { mutex } = client as unknown as {
        mutex: { runExclusive<T>(task: () => Promise<T>): Promise<T> };
      };
      let releaseRead!: () => void;
      let readTask: Promise<void> | undefined;
      let crcWrites = 0;
      let capturePending = false;
      let pendingAtReplacementStartWrite: number[] = [];
      if (wait === "interval") client.setPacketInterval(40);
      native.state.onWrite = (write) => {
        switch (write.command) {
          case RequestCommandId.StartFirmwareUpgrade:
            if (capturePending) {
              const target = client as unknown as { pendingPackets?: NiimbotPacket[] };
              pendingAtReplacementStartWrite = (target.pendingPackets ?? []).map(packet => packet.command);
            }
            notify(replies.started);
            notify(replies.askCrc, 4);
            break;
          case RequestCommandId.FirmwareCrc:
            crcWrites += 1;
            notify(replies.chunkRequest(0), 4);
            if (crcWrites === 1) {
              if (wait === "read") {
                // Claim the lock after A's CRC and hold it until after the
                // replacement request is queued and its stale reply arrives.
                readTask = mutex.runExclusive(
                  () => new Promise<void>(resolve => { releaseRead = resolve; }),
                );
              }
              notify(crcFrame(ResponseCommandId.In_FirmwareResult, 0, [0]), 15);
            }
            break;
          case RequestCommandId.FirmwareChunk:
            if (write.data.length === replacement.length && write.data[0] === replacement[0]) {
              notify(replies.chunkRequest(write.chunk + 1), 4);
            }
            break;
          case RequestCommandId.FirmwareNoMoreChunks:
            notify(replies.valid, 4);
            break;
          case RequestCommandId.FirmwareCommit:
            notify(replies.done, 4);
            break;
        }
      };

      const failed = runFirmwareUpgrade(Uint8Array.from([7, 8, 9]), "2.22");
      await waitFor(() => get(firmwareUpdate)?.state === "failed");
      const writesBeforeReplacement = native.state.writes.length;
      expect(native.state.writes.map(write => write.command)).toEqual([
        RequestCommandId.StartFirmwareUpgrade,
        RequestCommandId.FirmwareCrc,
      ]);

      const requested = vi.spyOn(client.protocol, "send");
      const sendRaw = wait === "interval" ? vi.spyOn(client, "sendRaw") : undefined;
      capturePending = true;
      const replacementRun = runFirmwareUpgrade(Uint8Array.from(replacement), "2.33");
      await waitFor(() =>
        requested.mock.calls.some(([packet]) => packet.command === RequestCommandId.StartFirmwareUpgrade));
      expect(native.state.writes.length).toBe(writesBeforeReplacement);

      if (wait === "read") {
        emitDeviceNotification(staleFrame);
        emitDeviceNotification(otherBusinessReply);
        releaseRead();
        await readTask;
      } else {
        // The SDK lock is already held and its per-request pending cleanup has
        // run; the replacement start is now waiting out the packet interval.
        await waitFor(() => (sendRaw?.mock.calls.length ?? 0) > 0);
        expect(native.state.writes.length).toBe(writesBeforeReplacement);
        emitDeviceNotification(staleFrame);
        emitDeviceNotification(otherBusinessReply);
      }

      await expect(failed).resolves.toBe(false);
      await expect(replacementRun).resolves.toBe(true);

      // The stale firmware reply must not survive into B's start write; other
      // business replies in the same SDK cache must stay untouched.
      expect(pendingAtReplacementStartWrite.filter(command => firmwareReplyCommands.includes(command))).toEqual([]);
      expect(pendingAtReplacementStartWrite).toContain(ResponseCommandId.In_SoundSettings);

      const replacementWrites = native.state.writes.slice(writesBeforeReplacement);
      expect(replacementWrites.map(write => write.command)).toEqual([
        RequestCommandId.StartFirmwareUpgrade,
        RequestCommandId.FirmwareCrc,
        RequestCommandId.FirmwareChunk,
        RequestCommandId.FirmwareNoMoreChunks,
        RequestCommandId.FirmwareCommit,
      ]);
      expect(replacementWrites[0].data).toEqual([2, 33]);
      expect(replacementWrites[1].data).toEqual([142, 51, 139, 174]);
      expect(replacementWrites[2]).toMatchObject({ chunk: 0, data: replacement });
      expect(replacementWrites[4].linked).toBe(true);
      expect(native.state.writes.some(write => write.data.join() === "7,8,9")).toBe(false);
      expect(get(firmwareUpdate)).toMatchObject({ state: "succeeded", finalizing: false });
      expect(get(connectionState)).toBe("disconnected");
    },
  );
});

describe("Web control after native BLE was added", () => {
  it("still uses the Web Bluetooth picker and never touches the native bridge", async () => {
    const picker = vi.fn(async () => {
      throw new DOMException("User cancelled", "NotFoundError");
    });
    vi.stubGlobal("navigator", { bluetooth: { requestDevice: picker } });
    vi.spyOn(Capacitor, "getPlatform").mockReturnValue("web");

    const transports = detectTransports();
    expect(transports).toEqual({ webBluetooth: true, webSerial: false, capacitorBle: false });
    expect(get(nativeHost)).toBe(false);
    expect(get(connectionType)).toBe("bluetooth");
    expect(selectConnectionType("capacitor-ble")).toBe(false);

    await expect(connect()).resolves.toBeUndefined();
    expect(get(connectionError)).toBe("");
    expect(get(connectionFailure)).toBeUndefined();
    expect(get(connectionState)).toBe("disconnected");
    expect(picker).toHaveBeenCalledTimes(1);
    expect(native.calls.requestDevice).toBe(0);
    expect(native.calls.initialize).toBe(0);
  });
});
