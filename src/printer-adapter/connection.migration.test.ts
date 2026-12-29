import { getClient } from "$/test/current-client";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { get } from "svelte/store";
import { Capacitor } from "@capacitor/core";
import { ConnectResult, type PrinterModelMeta } from "@mmote/niimbluelib";
import {
  connect,
  connectionError,
  connectionFailure,
  connectionSessionRevision,
  connectionState,
  connectionType,
  detectTransports,
  disconnect,
  heartbeat,
  printerName,
  printState,
  recoverConnection,
} from "$/printer";

/**
 * Connection-management migration behavior across the three transports.
 *
 * The SDK client factory and the native Bluetooth plugin boundary are
 * fake, while printer.ts, the printer-adapter connection runtime, device
 * ownership and the real printer_client seam path run as production code.
 */

type TransportKind = "bluetooth" | "serial" | "capacitor-ble";

type Gate = { promise: Promise<void>; resolve: () => void };

const makeGate = (): Gate => {
  let resolve!: () => void;
  const promise = new Promise<void>(res => { resolve = res; });
  return { promise, resolve };
};

const h = vi.hoisted(() => {
  const native = {
    initialize: 0,
    isEnabled: 0,
    requestDevice: 0,
    connect: 0,
    disconnect: 0,
    failDisconnect: false,
  };
  return {
    clients: [] as FakeClientHandle[],
    picks: 0,
    native,
    connectFailure: null as Error | null,
    afterConnectFailure: null as Error | null,
    reset(): void {
      this.clients.length = 0;
      this.picks = 0;
      this.native.initialize = 0;
      this.native.isEnabled = 0;
      this.native.requestDevice = 0;
      this.native.connect = 0;
      this.native.disconnect = 0;
      this.native.failDisconnect = false;
      this.connectFailure = null;
      this.afterConnectFailure = null;
    },
  };
});

type FakeClientHandle = {
  readonly kind: TransportKind;
  connected: boolean;
  bound: unknown;
  disconnectImpl: (() => Promise<void>) | null;
  connect: (options?: Record<string, unknown>) => Promise<{ deviceName: string; result: ConnectResult }>;
  isConnected: () => boolean;
  emit: (event: string, payload?: unknown) => void;
  listenerCount: (event: string) => number;
};

vi.mock("@capacitor-community/bluetooth-le", () => {
  const BleClient = {
    initialize: () => {
      h.native.initialize += 1;
      return Promise.resolve();
    },
    isEnabled: () => {
      h.native.isEnabled += 1;
      return Promise.resolve(true);
    },
    requestDevice: () => {
      h.native.requestDevice += 1;
      h.picks += 1;
      return Promise.resolve({ deviceId: "AA:BB:CC:DD:EE:FF", name: "Native Printer" });
    },
    connect: () => {
      h.native.connect += 1;
      return Promise.resolve();
    },
    disconnect: () => {
      h.native.disconnect += 1;
      if (h.native.failDisconnect) return Promise.reject(new Error("native disconnect failed"));
      return Promise.resolve();
    },
    discoverServices: () => Promise.resolve(),
    getServices: () => Promise.resolve({ services: [] }),
    startNotifications: () => Promise.resolve(),
    stopNotifications: () => Promise.resolve(),
    writeWithoutResponse: () => Promise.resolve(),
  };
  return { BleClient };
});

vi.mock("$/printer-adapter/client-factory", async () => {
  const actual = await import("@mmote/niimbluelib");

  class FakeClient implements FakeClientHandle {
    readonly kind: TransportKind;
    connected = false;
    bound: unknown = undefined;
    disconnectImpl: (() => Promise<void>) | null = null;
    disconnectCalls = 0;
    private readonly listeners = new Map<string, Set<(payload: unknown) => void>>();

    constructor(kind: TransportKind) {
      this.kind = kind;
      h.clients.push(this);
    }

    protocol = {
      printEnd: async () => true,
      send: async () => new Promise<never>(() => undefined),
      connectNegotiate: async () => ({
        connectResult: actual.ConnectResult.Connected,
        protocolVersion: 1,
        supportColor: false,
      }),
      getPacketTimeout: () => 1000,
      newPrintTask: () => new Promise<never>(() => undefined),
    };

    async sendPacket() {
      return new Promise<never>(() => undefined);
    }

    async connect(options?: Record<string, unknown>) {
      if (h.connectFailure) throw h.connectFailure;
      if (this.kind === "serial") {
        const port = options?.authorizedPort as { open(options?: unknown): Promise<void> };
        await port.open({ baudRate: 115200 });
        this.bound = port;
      } else if (this.kind === "bluetooth") {
        const device = options?.authorizedDevice as { gatt: { connect(): Promise<unknown> } };
        await device.gatt.connect();
        this.bound = device;
      } else {
        this.bound = options?.deviceId;
      }
      if (h.afterConnectFailure) throw h.afterConnectFailure;
      this.connected = true;
      return { deviceName: `${this.kind} printer`, result: actual.ConnectResult.Connected };
    }

    async disconnect(): Promise<void> {
      this.disconnectCalls += 1;
      if (this.disconnectImpl) {
        await this.disconnectImpl();
        return;
      }
      await this.releaseTransport();
    }

    async releaseTransport(): Promise<void> {
      if (this.kind === "serial") {
        const port = this.bound as { close(): Promise<void> } | undefined;
        if (port) await port.close();
      } else if (this.kind === "bluetooth") {
        const device = this.bound as { gatt: { disconnect(): void } } | undefined;
        device?.gatt.disconnect();
      }
      this.connected = false;
    }

    on(event: string, callback: (payload: unknown) => void) {
      const handlers = this.listeners.get(event) ?? new Set();
      handlers.add(callback);
      this.listeners.set(event, handlers);
      return this;
    }

    off(event: string, callback: (payload: unknown) => void) {
      this.listeners.get(event)?.delete(callback);
      return this;
    }

    emit(event: string, payload?: unknown) {
      for (const handler of [...(this.listeners.get(event) ?? [])]) handler(payload);
    }

    listenerCount(event: string): number {
      return this.listeners.get(event)?.size ?? 0;
    }

    isConnected() {
      return this.connected;
    }

    setPacketInterval() {}
    getPacketInterval() { return 0; }
    getHeartbeatAutoStart() { return false; }
    getHeartbeatMaxFails() { return 5; }
    startHeartbeat() {}
    stopHeartbeat() {}
    getModelMetadata(): PrinterModelMeta {
      return { densityDefault: 3 } as PrinterModelMeta;
    }
    getPrinterInfo() {
      return actual.createPrinterInfo();
    }
    getRfidInfo() {
      return {};
    }
    getPrintTaskType() {
      return "B1";
    }
    getServiceUuidFilter() {
      return ["e7810a71-73ae-499d-8c15-faa9aef0c3f2"];
    }
    getType() {
      return this.kind;
    }
  }

  return {
    instantiateClient: (type: TransportKind) => new FakeClient(type),
  };
});

vi.mock("$/fabric-object/custom_canvas", () => ({
  CustomCanvas: class {
    constructor(_element?: unknown, _options?: { width: number; height: number }) {}
    dispose() {}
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

class FakeSerialPort extends EventTarget {
  readable: unknown = {};
  writable: unknown = {};
  openCalls = 0;
  closeCalls = 0;
  failClose = false;

  async open(): Promise<void> {
    this.openCalls += 1;
  }

  async close(): Promise<void> {
    this.closeCalls += 1;
    if (this.failClose) throw new Error("port close failed");
  }

  getInfo() {
    return { usbVendorId: 0x1234, usbProductId: 0x5678 };
  }
}

type FakeGatt = {
  connected: boolean;
  failDisconnect: boolean;
  connect: () => Promise<unknown>;
  disconnect: () => void;
  disconnectCalls: number;
};

type FakeDevice = {
  readonly name: string;
  readonly gatt: FakeGatt;
  addEventListener: (type: string, listener: () => void) => void;
  removeEventListener: (type: string, listener: () => void) => void;
};

const makeBluetoothDevice = (): FakeDevice => {
  const gatt: FakeGatt = {
    connected: false,
    failDisconnect: false,
    disconnectCalls: 0,
    async connect() {
      gatt.connected = true;
      return { disconnect: () => gatt.disconnect() };
    },
    disconnect() {
      gatt.disconnectCalls += 1;
      if (gatt.failDisconnect) throw new Error("gatt disconnect failed");
      gatt.connected = false;
    },
  };
  return {
    name: "BLE Printer",
    gatt,
    addEventListener: () => undefined,
    removeEventListener: () => undefined,
  };
};

const macrotask = () => new Promise((resolve) => setTimeout(resolve, 0));
const waitFor = async (predicate: () => boolean): Promise<void> => {
  for (let i = 0; i < 200; i += 1) {
    if (predicate()) return;
    await macrotask();
  }
  throw new Error("condition was not reached");
};

type Harness = {
  port?: FakeSerialPort;
  device?: FakeDevice;
  client: FakeClientHandle;
};

const startConnection = async (type: TransportKind): Promise<Harness> => {
  const harness: Harness = { client: undefined as unknown as FakeClientHandle };
  const promise = connect();
  const client = getClient() as unknown as FakeClientHandle;
  if (client === undefined) throw new Error("connect did not create a client");
  harness.client = client;
  determineHarnessResources(harness, type);
  await promise;
  return harness;
};

let serialPort: FakeSerialPort | undefined;
let bluetoothDevice: FakeDevice | undefined;

const determineHarnessResources = (harness: Harness, type: TransportKind): void => {
  if (type === "serial") harness.port = serialPort;
  if (type === "bluetooth") harness.device = bluetoothDevice;
};

const stubTransport = (type: TransportKind): void => {
  serialPort = undefined;
  bluetoothDevice = undefined;
  if (type === "serial") {
    const port = new FakeSerialPort();
    serialPort = port;
    vi.stubGlobal("navigator", {
      serial: {
        requestPort: async () => {
          h.picks += 1;
          return port;
        },
      },
    });
  } else if (type === "bluetooth") {
    const device = makeBluetoothDevice();
    bluetoothDevice = device;
    vi.stubGlobal("navigator", {
      bluetooth: {
        requestDevice: async () => {
          h.picks += 1;
          return device;
        },
      },
    });
  } else {
    vi.stubGlobal("navigator", {});
    vi.spyOn(Capacitor, "getPlatform").mockReturnValue("android");
    vi.spyOn(Capacitor, "isPluginAvailable").mockReturnValue(true);
  }
  detectTransports();
  expect(get(connectionType)).toBe(type);
};

beforeEach(() => {
  h.reset();
  Object.defineProperty(globalThis, "localStorage", { configurable: true, value: new MemoryStorage() });
  connectionState.set("disconnected");
  printState.set("idle");
  connectionError.set("");
  connectionFailure.set(undefined);
  printerName.set("");
  heartbeat.set(undefined);
});

afterEach(async () => {
  try {
    await disconnect();
  } catch {
    // Leave failed-close diagnostics for the test that caused them.
  }
  await macrotask();
  vi.restoreAllMocks();
  vi.unstubAllGlobals();
});

const transports: readonly TransportKind[] = ["serial", "bluetooth", "capacitor-ble"];

describe.each(transports)("connection management migration over %s", (type) => {
  it("shares one close across repeated disconnect calls and releases once", async () => {
    stubTransport(type);
    const { client, port, device } = await startConnection(type);
    expect(get(connectionState)).toBe("connected");

    const gate = makeGate();
    let closeCalls = 0;
    const impl = async () => {
      closeCalls += 1;
      await gate.promise;
      await (client as unknown as { releaseTransport(): Promise<void> }).releaseTransport();
    };
    (client as unknown as { disconnectImpl: () => Promise<void> }).disconnectImpl = impl;

    const first = disconnect();
    const second = disconnect();

    expect(get(connectionState)).toBe("disconnecting");
    expect(getClient()).toBeUndefined();
    expect(closeCalls).toBe(1);
    await connect();
    expect(get(connectionState)).toBe("disconnecting");
    expect(h.picks).toBe(1);

    gate.resolve();
    await Promise.all([first, second]);

    expect(closeCalls).toBe(1);
    expect(get(connectionState)).toBe("disconnected");
    await disconnect();
    expect(closeCalls).toBe(1);
    if (port) expect(port.closeCalls).toBe(1);
    if (device) expect(device.gatt.disconnectCalls).toBe(1);
    if (type === "capacitor-ble") expect(h.native.disconnect).toBe(0);
  });

  it("keeps a failed setup release recoverable and releases on explicit recovery", async () => {
    stubTransport(type);
    h.afterConnectFailure = new Error("setup failed");

    if (type === "serial") {
      serialPort!.failClose = true;
    } else if (type === "bluetooth") {
      bluetoothDevice!.gatt.failDisconnect = true;
    } else {
      h.native.failDisconnect = true;
    }

    const attempting = connect();
    const client = getClient() as unknown as FakeClientHandle;
    await expect(attempting).rejects.toThrow("setup failed");
    await waitFor(() => get(connectionState) === "error");

    expect(get(connectionState)).toBe("error");
    expect(getClient()).toBeUndefined();
    expect(get(connectionError)).toContain("setup failed");
    if (type === "serial") {
      expect(serialPort!.closeCalls).toBe(1);
      expect(get(connectionError)).toContain("port close failed");
    } else if (type === "bluetooth") {
      expect(bluetoothDevice!.gatt.disconnectCalls).toBe(2);
      expect(get(connectionError)).toContain("gatt disconnect failed");
    } else {
      expect(h.native.disconnect).toBe(1);
      expect(get(connectionError)).toContain("native disconnect failed");
    }
    expect(client.isConnected()).toBe(false);

    if (type === "serial") {
      serialPort!.failClose = false;
    } else if (type === "bluetooth") {
      bluetoothDevice!.gatt.failDisconnect = false;
    } else {
      h.native.failDisconnect = false;
    }

    await expect(recoverConnection()).resolves.toBe(true);
    expect(get(connectionState)).toBe("disconnected");
    expect(get(connectionError)).toBe("");
    if (type === "serial") {
      expect(serialPort!.closeCalls).toBe(2);
    } else if (type === "bluetooth") {
      expect(bluetoothDevice!.gatt.connected).toBe(false);
    } else {
      expect(h.native.disconnect).toBe(2);
    }
  });

  it("ignores events from a retired session after a new connection is up", async () => {
    stubTransport(type);
    const first = await startConnection(type);
    await disconnect();
    expect(get(connectionState)).toBe("disconnected");

    const second = await startConnection(type);
    expect(get(connectionState)).toBe("connected");
    const connectedName = get(printerName);
    const revision = get(connectionSessionRevision);
    second.client.emit("heartbeat", { data: { batteryPercents: 63 } });
    expect(get(heartbeat)).toEqual({ batteryPercents: 63 });

    first.client.emit("heartbeat", { data: { batteryPercents: 99 } });
    first.client.emit("printerinfofetched", { info: { settings: {} } });
    first.client.emit("rfidinfofetched", { info: {} });
    first.client.emit("connect", {});
    first.client.emit("disconnect", {});
    await macrotask();

    expect(get(connectionState)).toBe("connected");
    expect(getClient()).toBe(second.client);
    expect(get(printerName)).toBe(connectedName);
    expect(get(heartbeat)).toEqual({ batteryPercents: 63 });
    expect(get(connectionSessionRevision)).toBe(revision);
    expect(first.client.listenerCount("heartbeat")).toBe(0);
  });
});
