import { getClient } from "$/test/current-client";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { testHandshake } from "$/test/handshake";
import { get } from "svelte/store";
import {
  ImageEncoder,
  AutoShutdownTime,
  ConnectResult,
  createPrinterInfo,
  HeartbeatType,
  modelsLibrary,
  NIIMBOT_CLIENT_DEFAULTS,
  NiimbotPacket,
  PacketGenerator,
  PacketParser,
  PrintError,
  RequestCommandId as Tx,
  ResponseCommandId as Rx,
  type NiimbotAbstractClient,
} from "@mmote/niimbluelib";
import {
  cancelPrint,
  connect,
  connectionError,
  connectionFailure,
  connectionState,
  detectTransports,
  deviceSettingWrite,
  deviceSettings,
  deviceSettingsAttempted,
  deviceSettingsError,
  deviceSettingsReading,
  disconnect,
  heartbeatRunning,
  PRINT_RECOVERY_MESSAGE,
  printBatch,
  printCancellation,
  printCancelNotice,
  printError,
  printFailure,
  printLabel,
  printProgress,
  printSendProgress,
  printerInfo,
  printerName,
  printState,
  readDeviceSettings,
  recoverConnection,
  refreshDeviceInfo,
  resetPrinterDevice,
  setDeviceAutoShutdownTime,
  setDeviceConnectionSound,
  setDevicePowerSound,
  startPrinterHeartbeat,
  stopPrinterHeartbeat,
} from "$/printer";
import { setPacketIntervalMs } from "$/utils/app_config_store";
import { printFailureText } from "$/locale/print_failure";
import type { FabricJson, LabelProps } from "$/types";

/**
 * P1-003 real-SDK Bluetooth early-failure cleanup.
 *
 * Uses the real NiimbotBluetoothClient with a fake Web Bluetooth device/GATT.
 * Only the browser boundary is replaced; the SDK's own connect, GATT lookup,
 * startNotifications call, disconnect and event listeners run for real.
 */

type SdkHooks = {
  setHeartbeatAutoStart: (value: boolean) => void;
  connectNegotiate: () => Promise<void>;
  fetchPrinterInfo: () => Promise<unknown>;
  fetchRfidInfo: () => Promise<unknown>;
};

const hookSdk = (client: NiimbotAbstractClient): SdkHooks => client as unknown as SdkHooks;

type ImageDataLike = { data: Uint8ClampedArray; width: number; height: number };

const h = vi.hoisted(() => ({
  previewCanvas: null as null | {
    width: number;
    height: number;
    getContext: () => { getImageData: () => ImageDataLike };
  },
}));

class FakeImageData implements ImageDataLike {
  data: Uint8ClampedArray;
  readonly colorSpace = "srgb" as const;
  constructor(data: Uint8ClampedArray, public width: number, public height: number) {
    this.data = data;
  }
}

const makeLabelImageData = (): ImageDataLike => {
  const width = 13;
  const height = 5;
  const data = new Uint8ClampedArray(width * height * 4).fill(255);
  const index = (1 * width + 2) * 4;
  data[index] = 0;
  data[index + 1] = 0;
  data[index + 2] = 0;
  return { data, width, height };
};

const makeStagingCanvas = () => {
  let stored: ImageDataLike | undefined;
  return {
    width: 0,
    height: 0,
    getContext: () => ({
      fillStyle: "",
      fillRect: () => undefined,
      putImageData: (imageData: ImageDataLike) => {
        stored = imageData;
      },
      getImageData: () => {
        if (!stored) throw new Error("print canvas was not drawn before encoding");
        return stored;
      },
    }),
  };
};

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
      if (!h.previewCanvas) throw new Error("preview canvas not configured");
      return h.previewCanvas;
    }
  },
}));

type CharacteristicLike = {
  uuid: string;
  properties: { notify: boolean; writeWithoutResponse: boolean };
  addEventListener: (type: string, listener: (event: { target: { value: DataView } }) => void) => void;
  startNotifications: () => Promise<void>;
  writeValueWithoutResponse: (data: ArrayBuffer) => Promise<void>;
};

type ServiceLike = {
  uuid: string;
  getCharacteristics: () => Promise<CharacteristicLike[]>;
};

type GattServerLike = {
  getPrimaryServices: () => Promise<ServiceLike[]>;
  disconnect: () => void;
};

type GattLike = {
  readonly connected: boolean;
  connect: () => Promise<GattServerLike>;
  disconnect: () => void;
};

type DeviceLike = {
  name: string;
  gatt: GattLike;
  addEventListener: (type: string, listener: () => void) => void;
  removeEventListener: (type: string, listener: () => void) => void;
};

const makeBleDevice = (
  options: {
    startNotifications?: () => Promise<void>;
    failDisconnectOnce?: boolean;
    preConnected?: boolean;
    connectError?: Error;
  } = {},
) => {
  const disconnectedListeners = new Set<() => void>();
  let connected = options.preConnected ?? false;
  let failDisconnectOnce = options.failDisconnectOnce ?? false;

  const disconnectImpl = vi.fn(() => {
    if (failDisconnectOnce) {
      failDisconnectOnce = false;
      throw new Error("gatt disconnect failed");
    }
    const wasConnected = connected;
    connected = false;
    if (wasConnected) {
      for (const listener of [...disconnectedListeners]) listener();
    }
  });

  const characteristic: CharacteristicLike = {
    uuid: "2a37",
    properties: { notify: true, writeWithoutResponse: true },
    addEventListener: () => undefined,
    startNotifications: vi.fn(options.startNotifications ?? (async () => undefined)),
    writeValueWithoutResponse: async () => undefined,
  };

  const service: ServiceLike = {
    uuid: "e7810a71-73ae-499d-8c15-faa9aef0c3f2",
    getCharacteristics: async () => [characteristic],
  };

  let gattServer!: GattServerLike;
  const connectImpl = vi.fn(async () => {
    if (options.connectError !== undefined) throw options.connectError;
    connected = true;
    return gattServer;
  });
  const gatt: GattLike = {
    get connected() {
      return connected;
    },
    connect: connectImpl,
    disconnect: disconnectImpl,
  };

  const device: DeviceLike = {
    name: "B1-Test",
    gatt,
    addEventListener: (type, listener) => {
      if (type === "gattserverdisconnected") disconnectedListeners.add(listener);
    },
    removeEventListener: (type, listener) => {
      if (type === "gattserverdisconnected") disconnectedListeners.delete(listener);
    },
  };

  gattServer = {
    getPrimaryServices: async () => [service],
    disconnect: () => gatt.disconnect(),
  };

  const unplug = () => {
    const wasConnected = connected;
    connected = false;
    if (wasConnected) {
      for (const listener of [...disconnectedListeners]) listener();
    }
  };

  return { device, gatt, characteristic, connectImpl, disconnectImpl, unplug };
};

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

const prepareSdk = (client: NiimbotAbstractClient): void => {
  const sdk = hookSdk(client);
  sdk.setHeartbeatAutoStart(false);
  sdk.connectNegotiate = async () => {
    client.getPrinterInfo().connectResult = ConnectResult.Connected;
  };
  sdk.fetchPrinterInfo = async () => createPrinterInfo();
  sdk.fetchRfidInfo = async () => ({});
};

const stubBluetooth = (requestDevice: () => Promise<DeviceLike>): void => {
  vi.stubGlobal("navigator", { bluetooth: { requestDevice: vi.fn(requestDevice) } });
};

const startConnect = () => {
  const promise = connect();
  const client = getClient();
  if (client === undefined) throw new Error("connect did not create a client");
  prepareSdk(client);
  return { promise, client };
};

const labelProps = (printDirection: LabelProps["printDirection"]): LabelProps => ({
  printDirection,
  dpmm: 8, printDpmm: 8,
  size: { width: 13, height: 5 },
});
const canvasJson = { version: "test", objects: [] } as unknown as FabricJson;

beforeEach(() => {
  h.previewCanvas = {
    width: 13,
    height: 5,
    getContext: () => ({ getImageData: makeLabelImageData }),
  };
  vi.stubGlobal("ImageData", FakeImageData);
  vi.stubGlobal("document", { createElement: () => makeStagingCanvas() });
  Object.defineProperty(globalThis, "localStorage", { configurable: true, value: new MemoryStorage() });
  connectionState.set("disconnected");
  printerName.set("");
  printState.set("idle");
  connectionError.set("");
  deviceSettings.set({});
  deviceSettingsAttempted.set(false);
  deviceSettingsError.set("");
  deviceSettingsReading.set(false);
  deviceSettingWrite.set(undefined);
  heartbeatRunning.set(false);
});

afterEach(async () => {
  try {
    await disconnect();
  } catch {
    // Leave the error/recovery state for the next test.
  }
  await macrotask();
  vi.unstubAllGlobals();
});

testHandshake(() => {
  const ble = makeBleDevice();
  stubBluetooth(async () => ble.device);
  detectTransports();
  return {
    promise: connect(),
    assertReleased: () => {
      expect(ble.gatt.connected).toBe(false);
      expect(ble.disconnectImpl).toHaveBeenCalledTimes(1);
    },
  };
}, () => printLabel(canvasJson, labelProps("top")));

describe("real SDK Bluetooth early failures", () => {
  it("disconnects the GATT once when startNotifications is rejected", async () => {
    const refused = makeBleDevice({
      startNotifications: async () => {
        throw new DOMException("Notifications refused", "NotAllowedError");
      },
    });
    stubBluetooth(async () => refused.device);
    detectTransports();

    const { promise } = startConnect();
    await expect(promise).rejects.toThrow("Notifications refused");
    await macrotask();

    expect(refused.disconnectImpl).toHaveBeenCalledTimes(1);
    expect(refused.gatt.connected).toBe(false);
    expect(get(connectionState)).toBe("disconnected");
    expect(get(connectionError)).toContain("Notifications refused");
    await expect(printLabel(canvasJson, labelProps("top"), { quantity: 1 }))
      .rejects.toThrow("Printer not connected");

    const healthy = makeBleDevice();
    stubBluetooth(async () => healthy.device);
    const retry = startConnect();
    await retry.promise;

    expect(get(connectionState)).toBe("connected");
    expect(get(printerName)).toBe("B1-Test");
    await disconnect();
    expect(healthy.disconnectImpl).toHaveBeenCalledTimes(1);
    expect(get(connectionState)).toBe("disconnected");
  });

  it.each([
    "Bluetooth adapter not available.",
    "User selected a device that doesn't exist anymore.",
    "User denied the browser permission to scan for Bluetooth devices.",
  ])("keeps real Bluetooth NotFoundError diagnostics: %s", async message => {
    const error = new DOMException(message, "NotFoundError");
    stubBluetooth(async () => { throw error; });
    detectTransports();
    await expect(startConnect().promise).rejects.toBe(error);
    expect(get(connectionError)).toContain(message);
    expect(get(connectionState)).toBe("disconnected");
  });

  it.each(["User cancelled", "Failed to execute 'requestDevice' on 'Bluetooth': User cancelled the requestDevice() chooser."])(
    "clears stale errors and retries after Web Bluetooth dismissal: %s", async message => {
    connectionError.set("earlier failure");
    stubBluetooth(async () => {
      throw new DOMException(message, "NotFoundError");
    });
    detectTransports();

    const { promise } = startConnect();
    await expect(promise).resolves.toBeUndefined();
    expect(get(connectionState)).toBe("disconnected");
    expect(get(connectionError)).toBe("");
    expect(get(connectionFailure)).toBeUndefined();
    expect(getClient()).toBeUndefined();

    const healthy = makeBleDevice();
    stubBluetooth(async () => healthy.device);
    const retry = startConnect();
    await retry.promise;
    expect(get(connectionState)).toBe("connected");
  });

  it("connects, disconnects once and connects a second device", async () => {
    const first = makeBleDevice();
    stubBluetooth(async () => first.device);
    detectTransports();

    const one = startConnect();
    await one.promise;
    expect(get(connectionState)).toBe("connected");
    expect(get(printerName)).toBe("B1-Test");
    await disconnect();
    expect(first.disconnectImpl).toHaveBeenCalledTimes(1);

    const second = makeBleDevice();
    stubBluetooth(async () => second.device);
    const two = startConnect();
    await two.promise;
    expect(get(connectionState)).toBe("connected");
    expect(first.disconnectImpl).toHaveBeenCalledTimes(1);

    await disconnect();
    expect(second.disconnectImpl).toHaveBeenCalledTimes(1);
    expect(get(connectionState)).toBe("disconnected");
  });

  it("keeps the notification and GATT cleanup errors until explicit recovery", async () => {
    const refused = makeBleDevice({
      startNotifications: async () => {
        throw new Error("notifications refused");
      },
      failDisconnectOnce: true,
    });
    stubBluetooth(async () => refused.device);
    detectTransports();

    const { promise } = startConnect();
    await expect(promise).rejects.toThrow("notifications refused");
    await macrotask();

    expect(get(connectionState)).toBe("error");
    expect(get(connectionError)).toContain("notifications refused");
    expect(get(connectionError)).toContain("gatt disconnect failed");
    await expect(printLabel(canvasJson, labelProps("top"), { quantity: 1 }))
      .rejects.toThrow("Printer not connected");

    await expect(recoverConnection()).resolves.toBe(true);
    expect(refused.disconnectImpl).toHaveBeenCalledTimes(2);
    expect(refused.gatt.connected).toBe(false);
    expect(get(connectionState)).toBe("disconnected");
    expect(get(connectionError)).toBe("");

    const healthy = makeBleDevice();
    stubBluetooth(async () => healthy.device);
    const retry = startConnect();
    await retry.promise;
    expect(get(connectionState)).toBe("connected");
  });

  it("refreshes device info through the same service over BLE", async () => {
    const healthy = makeBleDevice();
    stubBluetooth(async () => healthy.device);
    detectTransports();

    const started = startConnect();
    await started.promise;
    const fetchPrinter = vi.spyOn(started.client, "fetchPrinterInfo").mockResolvedValue(
      createPrinterInfo(),
    );
    const fetchRfid = vi.spyOn(started.client, "fetchRfidInfo").mockResolvedValue({});

    await expect(refreshDeviceInfo()).resolves.toBe(true);
    expect(fetchPrinter).toHaveBeenCalledTimes(1);
    expect(fetchRfid).toHaveBeenCalledTimes(1);
    expect(get(connectionState)).toBe("connected");
  });
});

describe("session-scoped BLE selection and ownership (G/H/I)", () => {
  it("keeps picker and selected device method identity", async () => {
    const refused = makeBleDevice({
      startNotifications: async () => {
        throw new Error("notifications refused");
      },
    });
    stubBluetooth(async () => refused.device);
    detectTransports();
    const picker = (navigator as unknown as { bluetooth: { requestDevice: unknown } }).bluetooth
      .requestDevice;
    const connectRef = refused.gatt.connect;
    const disconnectRef = refused.gatt.disconnect;

    const { promise, client } = startConnect();
    await expect(promise).rejects.toThrow("notifications refused");
    await macrotask();

    const currentPicker = (navigator as unknown as { bluetooth: { requestDevice: unknown } }).bluetooth
      .requestDevice;
    expect(currentPicker).toBe(picker);
    expect(refused.gatt.connect).toBe(connectRef);
    expect(refused.gatt.disconnect).toBe(disconnectRef);
    expect(client.protocol).toBeDefined();
  });

  it("refuses a device that already has an active GATT before entering the SDK", async () => {
    const existing = makeBleDevice({ preConnected: true });
    stubBluetooth(async () => existing.device);
    detectTransports();

    const { promise } = startConnect();
    await expect(promise).rejects.toThrow("already has an active connection");
    await macrotask();

    expect(existing.connectImpl).not.toHaveBeenCalled();
    expect(existing.disconnectImpl).not.toHaveBeenCalled();
    expect(existing.gatt.connected).toBe(true);
    expect(get(connectionState)).toBe("disconnected");
    expect(get(connectionError)).toContain("already has an active connection");
    expect(get(connectionFailure)).toEqual({ reason: { code: "bluetooth-active" } });
    await expect(printLabel(canvasJson, labelProps("top"), { quantity: 1 }))
      .rejects.toThrow("Printer not connected");
  });

  it("connects the same device after the original connection ends", async () => {
    const existing = makeBleDevice({ preConnected: true });
    const request = vi.fn(async () => existing.device);
    stubBluetooth(request);
    detectTransports();

    const first = startConnect();
    await expect(first.promise).rejects.toThrow("already has an active connection");
    expect(existing.connectImpl).not.toHaveBeenCalled();
    expect(request).toHaveBeenCalledTimes(1);

    existing.unplug();
    expect(existing.gatt.connected).toBe(false);

    const second = startConnect();
    await second.promise;
    expect(get(connectionState)).toBe("connected");
    expect(get(printerName)).toBe("B1-Test");
    expect(request).toHaveBeenCalledTimes(2);
    expect(existing.connectImpl).toHaveBeenCalledTimes(1);

    vi.spyOn(second.client, "getPrintTaskType").mockReturnValue("B21_V1");
    const task = {
      printInit: vi.fn(async () => undefined),
      printPage: vi.fn(async () => undefined),
      waitForPageFinished: vi.fn(async () => undefined),
      waitForFinished: vi.fn(async () => undefined),
      printEnd: vi.fn(async () => true),
    };
    const factory = vi.spyOn(second.client.protocol, "newPrintTask").mockReturnValue(task as never);
    const protocolEnd = vi.spyOn(second.client.protocol, "printEnd").mockResolvedValue(true);
    await printLabel(canvasJson, labelProps("top"), { quantity: 1 });
    expect(factory).toHaveBeenCalledTimes(1);
    expect(task.printInit).toHaveBeenCalledTimes(1);
    expect(protocolEnd).toHaveBeenCalledTimes(1);

    await disconnect();
    expect(existing.disconnectImpl).toHaveBeenCalledTimes(1);
    expect(get(connectionState)).toBe("disconnected");
  });

  it("passes the same BLE filter parameters the SDK builds", async () => {
    const healthy = makeBleDevice();
    stubBluetooth(async () => healthy.device);
    detectTransports();

    const { promise, client } = startConnect();
    await promise;

    const bluetooth = (navigator as unknown as {
      bluetooth: { requestDevice: { mock: { calls: unknown[][] } } };
    }).bluetooth;
    expect(bluetooth.requestDevice.mock.calls).toHaveLength(1);
    const options = bluetooth.requestDevice.mock.calls[0][0] as { filters: unknown[] };
    const sdk = client as unknown as { getServiceUuidFilter: () => string[] };
    const expected = [
      ...[...new Set(modelsLibrary.map((model) => model.model[0]))].map((prefix) => ({
        namePrefix: prefix,
      })),
      { services: sdk.getServiceUuidFilter() },
    ];

    expect(options.filters).toEqual(expected);
    expect(options.filters).toHaveLength(16);
  });

  it("ends the error state after the GATT is physically gone", async () => {
    const refused = makeBleDevice({
      startNotifications: async () => {
        throw new Error("notifications refused");
      },
      failDisconnectOnce: true,
    });
    stubBluetooth(async () => refused.device);
    detectTransports();

    const { promise } = startConnect();
    await expect(promise).rejects.toThrow("notifications refused");
    await macrotask();
    expect(get(connectionState)).toBe("error");
    expect(refused.disconnectImpl).toHaveBeenCalledTimes(1);

    refused.unplug();
    await expect(recoverConnection()).resolves.toBe(true);
    expect(refused.disconnectImpl).toHaveBeenCalledTimes(1);
    expect(get(connectionState)).toBe("disconnected");

    const healthy = makeBleDevice();
    stubBluetooth(async () => healthy.device);
    const retry = startConnect();
    await retry.promise;
    expect(get(connectionState)).toBe("connected");
  });
});

// Capture the real SDK's bytes on the GATT characteristic and deliver replies
// through that characteristic's notification listener. The test owns only the
// PrintEnd reply; normal setup, image data and status packets use the SDK.
type WireSettings = {
  powerSound: boolean;
  connectionSound: boolean;
  autoShutdownTime: AutoShutdownTime;
};

async function openPrinter(
  model: "B1" | "D110" | "D110M_V4" | "B21_V1" | "B21_L2B" | "D11_V1" = "B1",
  ble = makeBleDevice(),
  transport: "bluetooth" | "serial" = "bluetooth",
  settings: Partial<WireSettings> = {},
  options: {
    suppressReply?: (packet: NiimbotPacket) => boolean;
    onSerialPort?: (port: EventTarget) => void;
    onNativeWrite?: (command: Tx) => void | Promise<void>;
    onStatusWrite?: (deliver: (packet: NiimbotPacket) => void) => Promise<void>;
  } = {},
) {
  const { device, characteristic } = ble;
  const wireSettings: WireSettings = {
    powerSound: true,
    connectionSound: false,
    autoShutdownTime: AutoShutdownTime.ShutdownTime2,
    ...settings,
  };
  const commands: Tx[] = [];
  const endReplies: number[] = [];
  let receive!: (bytes: Uint8Array<ArrayBuffer>) => void;
  const deliver = (...packets: NiimbotPacket[]) => {
    receive(Uint8Array.from(packets.flatMap(packet => Array.from(packet.toBytes()))));
  };
  const reply = (id: Rx, data: number[], delay = 1) => {
    setTimeout(() => {
      if (id === Rx.In_PrintEnd) endReplies.push(data[0]);
      deliver(new NiimbotPacket(id, data));
    }, delay);
  };
  const onPageStart = vi.fn((id: Rx) => reply(id, [1]));
  const onPageEnd = vi.fn((id: Rx) => reply(id, [1]));
  const onEnd = vi.fn<() => void | Promise<void>>();
  const onHeartbeat = vi.fn<() => void | Promise<void>>();
  const nativePrintStart = vi.fn<() => void | Promise<void>>();
  const nativeSetPageSize = vi.fn<() => void | Promise<void>>();
  const nativePageEnd = vi.fn<() => void | Promise<void>>();
  const write = async (bytes: Uint8Array) => {
    for (const packet of PacketParser.parsePacketBundle(bytes)) {
      const command = packet.command as Tx;
      commands.push(command);
      if (options.onNativeWrite) await options.onNativeWrite(command);
      if (command === Tx.PrintStatus) await options.onStatusWrite?.(deliver);
      if (command === Tx.PrintEnd) await onEnd();
      if (command === Tx.Heartbeat) await onHeartbeat();
      if (command === Tx.PrintStart) await nativePrintStart();
      if (command === Tx.SetPageSize) await nativeSetPageSize();
      if (command === Tx.PageEnd) await nativePageEnd();
    }
  };
  if (transport === "serial") {
    const port = Object.assign(new EventTarget(), {
      open: async () => {}, close: async () => {}, getInfo: () => ({}),
      readable: new ReadableStream<Uint8Array>({ start(controller) {
        receive = bytes => controller.enqueue(bytes);
      } }),
      writable: new WritableStream<Uint8Array>({ write }),
    });
    options.onSerialPort?.(port);
    vi.stubGlobal("navigator", { serial: { requestPort: async () => port } });
  } else {
    characteristic.addEventListener = (type, listener) => {
      if (type === "characteristicvaluechanged") receive = bytes => listener({ target: { value: new DataView(bytes.buffer) } });
    };
    characteristic.writeValueWithoutResponse = data => write(new Uint8Array(data));
    stubBluetooth(async () => device);
  }
  detectTransports();
  const { promise, client } = startConnect();
  await promise;
  const initialPacketInterval = client.getPacketInterval();
  client.setPacketInterval(0);
  vi.spyOn(client, "getPrintTaskType").mockReturnValue(model);
  const tasks = vi.spyOn(client.protocol, "newPrintTask");
  client.on("packetsent", ({ packet }) => {
    if (packet.oneWay || packet.command === Tx.PrintEnd) return;
    if (options.suppressReply?.(packet)) return;
    const id = packet.validResponseIds[0];
    if (id === undefined) return;
    if (packet.command === Tx.PageStart) onPageStart(id);
    else if (packet.command === Tx.PageEnd) onPageEnd(id);
    else if (packet.command === Tx.SoundSettings) {
      // The read parser expects [stateType, item, value]; a write only waits
      // for the settings reply id.
      const [action, item] = packet.data;
      if (action === 2) {
        const value = item === 2 ? wireSettings.powerSound : wireSettings.connectionSound;
        reply(id, [2, item, value ? 1 : 0]);
      } else {
        reply(id, [1]);
      }
    } else if (packet.command === Tx.PrinterInfo && packet.data[0] === 7) {
      // The group's first ID (79) is area. Both observed printers answer
      // the shutdown query with 71, independently of the SDK array order.
      reply(Rx.In_PrinterInfoAutoShutDownTime, [wireSettings.autoShutdownTime]);
    } else reply(id, packet.command === Tx.PrintStatus ? [0, 1, 100, 100] : [1]);
  });
  return {
    ble, client, commands, endReplies, onEnd, onHeartbeat, onPageStart, onPageEnd,
    nativePrintStart, nativeSetPageSize, nativePageEnd, deliver, reply, tasks, initialPacketInterval,
  };
}

const single = () => printLabel(canvasJson, labelProps("top"));
const batch = () => printBatch(canvasJson, labelProps("top"), [
  { sourceRow: 1, values: { sku: "A" }, times: 1, quantity: 1 },
]);
const outcome = (job: Promise<void>) => job.catch((error: Error) => error);

function expectIdle(client: NiimbotAbstractClient) {
  expect(get(printState)).toBe("idle");
  expect(client.listenerCount("printprogress")).toBe(0);
  // A live session keeps exactly one app diagnostic packet listener for
  // logging; a retired one has none. A print's own packet listener must be
  // gone either way.
  expect(client.listenerCount("packetreceived")).toBe(getClient() === client ? 1 : 0);
  expect(client.protocol.getPacketTimeout()).toBe(1000);
}

describe("batch quantity at the SDK boundary", () => {
  beforeEach(() => { vi.useFakeTimers(); });
  afterEach(() => { vi.useRealTimers(); });

  it("rejects the first overflowing row before creating a task or writing a packet", async () => {
    const wire = await openPrinter();
    for (const quantities of [[65536], [65535, 0, 1]]) {
      const rows = quantities.map((quantity, index) => ({ sourceRow: index + 1, values: {}, times: quantity, quantity }));
      await expect(printBatch(canvasJson, labelProps("top"), rows)).rejects.toThrow(
        new RegExp(`Row ${quantities.length}.*65535`),
      );
    }
    expect(wire.tasks).not.toHaveBeenCalled();
    expect(wire.commands).toEqual([]);
  });

  it("submits a valid B1 quantity in one page and reports its cancellation boundary", async () => {
    const wire = await openPrinter();
    const fields: number[][] = [];
    wire.client.on("packetsent", ({ packet }) => {
      if (packet.command === Tx.PrintStart) fields.push(Array.from(packet.data.slice(0, 2)));
      if (packet.command === Tx.SetPageSize) fields.push(Array.from(packet.data.slice(4, 6)));
    });
    let cancelling = "";
    wire.nativePageEnd.mockImplementationOnce(() => {
      cancelPrint();
      cancelling = get(printCancelNotice);
    });
    wire.onEnd.mockImplementation(() => wire.reply(Rx.In_PrintEnd, [1]));
    const result = outcome(printLabel(canvasJson, labelProps("top"), { quantity: 65535 }));
    await vi.advanceTimersByTimeAsync(1000);
    expect(await result).toMatchObject({ name: "PrintCancelledError" });
    expect(fields).toEqual([[255, 255], [255, 255]]);
    expect(cancelling).toMatch(/65535 more may have reached/);
    expect(get(printCancelNotice)).toMatch(/Submitted 65535 of 65535 copies.*Check the paper/);
    expect(wire.nativePageEnd).toHaveBeenCalledOnce();
    expect(wire.onEnd).toHaveBeenCalledOnce();
  });

  it.each(["B21_V1", "B21_L2B"] as const)("stops %s between host-sent copies without a 16-bit row cap", async model => {
    const wire = await openPrinter(model);
    wire.nativePageEnd.mockImplementationOnce(() => { cancelPrint(); });
    wire.onEnd.mockImplementation(() => wire.reply(Rx.In_PrintEnd, [1]));
    const result = outcome(printLabel(canvasJson, labelProps("top"), { quantity: 65536 }));
    await vi.advanceTimersByTimeAsync(1000);
    expect(await result).toMatchObject({ name: "PrintCancelledError" });
    expect(wire.commands.filter(command => command === Tx.PageStart)).toHaveLength(1);
    expect(wire.nativePageEnd).toHaveBeenCalledOnce();
    expect(get(printCancelNotice)).toMatch(/Submitted 1 of 65536 copies/);
  });
});

describe("B21_L2B cancellation feedback", () => {
  beforeEach(() => { vi.useFakeTimers(); });
  afterEach(() => { vi.useRealTimers(); });

  it.each(["accepted", "refused", "missing"] as const)("preserves cancellation and the %s end result", async end => {
    const wire = await openPrinter("B21_L2B");
    wire.nativePageEnd.mockImplementationOnce(() => { cancelPrint(); });
    if (end !== "missing") wire.onEnd.mockImplementationOnce(() => wire.reply(Rx.In_PrintEnd, [end === "accepted" ? 1 : 0]));

    const result = outcome(printLabel(canvasJson, labelProps("top"), { quantity: 3 }));
    await vi.advanceTimersByTimeAsync(1200);
    expect(await result).toMatchObject({ name: "PrintCancelledError" });
    expect(get(printCancelNotice)).toMatch(/Submitted 1 of 3 copies/);
    expect(wire.onEnd).toHaveBeenCalledOnce();
    expect(wire.nativePageEnd).toHaveBeenCalledOnce();
    if (end === "accepted") expect(get(printError)).toBe("");
    if (end === "refused") expect(get(printError)).toMatch(/rejected.*check the paper/i);
    if (end === "missing") {
      expect(get(printError)).toMatch(/did not confirm.*reconnect/i);
      await expect(single()).rejects.toThrow(/reconnect/i);
      expect(wire.tasks).toHaveBeenCalledOnce();
    }
    if (end === "refused") {
      wire.onEnd.mockImplementationOnce(() => wire.reply(Rx.In_PrintEnd, [1]));
      const retry = outcome(single());
      await vi.advanceTimersByTimeAsync(100);
      expect(await retry).toBeUndefined();
    }
  });

  it("keeps a cancellation made during the end request when the printer then refuses it", async () => {
    const wire = await openPrinter("B21_L2B");
    wire.onEnd.mockImplementationOnce(() => {
      cancelPrint();
      wire.reply(Rx.In_PrintEnd, [0]);
    });
    const result = outcome(single());
    await vi.advanceTimersByTimeAsync(100);
    expect(await result).toMatchObject({ name: "PrintCancelledError" });
    expect(get(printError)).toMatch(/rejected.*check the paper/i);
    expect(get(printCancelNotice)).toMatch(/Submitted 1 of 1/);
  });

  it("reports no submitted copy when page setup was refused on every attempt", async () => {
    const wire = await openPrinter("B21_L2B");
    wire.onPageStart.mockImplementation(id => {
      cancelPrint();
      wire.reply(id, [0]);
    });
    wire.onEnd.mockImplementationOnce(() => wire.reply(Rx.In_PrintEnd, [1]));
    const result = outcome(printLabel(canvasJson, labelProps("top"), { quantity: 3 }));
    await vi.advanceTimersByTimeAsync(3000);
    expect(await result).toBeInstanceOf(Error);
    expect(wire.onPageStart).toHaveBeenCalledTimes(5);
    expect(wire.commands).not.toContain(Tx.SetPageSize);
    expect(wire.nativePageEnd).not.toHaveBeenCalled();
    expect(get(printCancelNotice)).toBe("Print cancelled. Submitted 0 of 3 copies.");
  });

  it.each(["bluetooth", "serial"] as const)("retains uncertainty after a native %s page write fails", async transport => {
    const wire = await openPrinter("B21_L2B", makeBleDevice(), transport);
    wire.nativePageEnd.mockImplementationOnce(() => {
      cancelPrint();
      throw new Error("Page write failed");
    });
    wire.onEnd.mockImplementation(() => wire.reply(Rx.In_PrintEnd, [1]));
    const result = outcome(printLabel(canvasJson, labelProps("top"), { quantity: 3 }));
    await vi.advanceTimersByTimeAsync(1500);
    expect(await result).toBeInstanceOf(Error);
    expect(wire.onPageStart).toHaveBeenCalledOnce();
    expect(get(printCancelNotice)).toMatch(/Submitted 0 of 3 copies.*1 more may have reached/);
  });
});

describe("ordinary SDK PrintEnd acknowledgements", () => {
  beforeEach(() => { vi.useFakeTimers(); });
  afterEach(() => { vi.useRealTimers(); });

  it.each([1, 0])("blocks retries before and after a timed-out job's late f4(%i)", async value => {
    const wire = await openPrinter();
    wire.onEnd.mockImplementationOnce(() => wire.reply(Rx.In_PrintEnd, [value], 1400));
    const first = outcome(single());
    await vi.advanceTimersByTimeAsync(1100);
    const timeout = await first;
    const packets = wire.commands.slice();

    // The second job gets no reply of its own. F03 used the first job's f4
    // to resolve or reject it after silently transmitting a second page.
    const second = outcome(single());
    await vi.advanceTimersByTimeAsync(600);
    expect(await second).toMatchObject({ message: PRINT_RECOVERY_MESSAGE });
    const third = outcome(batch());
    await vi.advanceTimersByTimeAsync(1100);
    expect(await third).toMatchObject({ message: PRINT_RECOVERY_MESSAGE });

    expect(timeout).toMatchObject({ message: expect.stringMatching(/reconnect/i) });
    expect(get(connectionState)).toBe("connected");
    expect(get(printError)).toBe(PRINT_RECOVERY_MESSAGE);
    expect(wire.tasks).toHaveBeenCalledTimes(1);
    expect(wire.commands).toEqual(packets);
    expect(wire.commands.filter(cmd => cmd === Tx.PageStart)).toHaveLength(1);
    expect(wire.onEnd).toHaveBeenCalledTimes(1);
    expectIdle(wire.client);
  });

  it.each([
    ["timeout", true], ["timeout", false],
    ["generic error", true], ["generic error", false],
  ] as const)("requires the reconnected B1's own response after %s (new reply %s)", async (failure, acknowledge) => {
    const old = await openPrinter();
    old.onEnd.mockImplementationOnce(() => {
      if (failure === "generic error") old.reply(Rx.In_PrintError, [2], 20);
      old.reply(Rx.In_PrintEnd, [1], failure === "timeout" ? 1400 : 500);
    });
    const first = outcome(single());
    await vi.advanceTimersByTimeAsync(failure === "timeout" ? 1100 : 100);
    expect(await first).toMatchObject({ message: expect.stringMatching(/reconnect/i) });
    await disconnect();
    expect(get(connectionState)).toBe("disconnected");

    const fresh = await openPrinter();
    const settled = vi.fn();
    const second = outcome(batch()).then(settled);
    await vi.advanceTimersByTimeAsync(500); // The old channel has now delivered its f4.
    expect(fresh.onEnd).toHaveBeenCalledTimes(1);
    expect(settled).not.toHaveBeenCalled();
    expect(get(printState)).toBe("printing");
    if (acknowledge) fresh.reply(Rx.In_PrintEnd, [1]);
    await vi.advanceTimersByTimeAsync(650);
    await second;
    if (acknowledge) {
      expect(settled).toHaveBeenCalledWith(undefined);
      expect(get(printError)).toBe("");
    } else {
      expect(settled).toHaveBeenCalledWith(expect.objectContaining({ message: expect.stringMatching(/reconnect/i) }));
    }

    expect(old.tasks).toHaveBeenCalledTimes(1);
    expect(fresh.tasks).toHaveBeenCalledTimes(1);
    expect(old.onEnd).toHaveBeenCalledTimes(1);
    expect(fresh.onEnd).toHaveBeenCalledTimes(1);
    expect(fresh.commands).toEqual(old.commands);
    expectIdle(old.client);
    expectIdle(fresh.client);
  });

  it("keeps the dedicated f4(0) refusal visible and allows the next job", async () => {
    const wire = await openPrinter();
    const restartHeartbeat = vi.spyOn(wire.client, "startHeartbeat");
    wire.onEnd.mockImplementationOnce(() => wire.reply(Rx.In_PrintEnd, [0]));
    const refused = outcome(single());
    await vi.advanceTimersByTimeAsync(100);
    const error = await refused;
    expect(error).toBeInstanceOf(Error);
    expect(get(printError)).toMatch(/refus|reject/i);
    expect(get(printError)).not.toMatch(/reconnect/i);
    expectIdle(wire.client);

    wire.onEnd.mockImplementationOnce(() => wire.reply(Rx.In_PrintEnd, [1]));
    const next = outcome(single());
    await vi.advanceTimersByTimeAsync(100);
    expect(await next).toBeUndefined();
    expect(get(printError)).toBe("");
    expect(wire.tasks).toHaveBeenCalledTimes(2);
    expect(wire.onEnd).toHaveBeenCalledTimes(2);
    expect(restartHeartbeat).toHaveBeenCalledTimes(2);
    expectIdle(wire.client);
  });

  describe.each([
    [Rx.In_PrintError, 2, "Print error 2: LackPaper"],
    [Rx.In_NotSupported, 0, "Feature not supported"],
  ] as const)("generic device error %i/%i", (command, code, detail) => {
    it.each([1, 0])("isolates the connection before and after its late f4(%i)", async late => {
      const wire = await openPrinter();
      wire.onEnd.mockImplementationOnce(() => {
        wire.reply(command, [code], 20);
        wire.reply(Rx.In_PrintEnd, [late], 500);
      });
      const first = outcome(single());
      await vi.advanceTimersByTimeAsync(100);
      const firstError = await first;
      const firstMessage = get(printError);
      const firstPackets = wire.commands.slice();

      // Retry at 100 ms. This second job never receives a reply of its own.
      const retry = outcome(single());
      await vi.advanceTimersByTimeAsync(100);
      const beforeLate = get(printError);
      await vi.advanceTimersByTimeAsync(400); // Now past the old f4 but before the periodic idle heartbeat.
      expect(wire.tasks).toHaveBeenCalledTimes(1);
      expect(wire.commands).toEqual(firstPackets);
      expect(wire.onEnd).toHaveBeenCalledTimes(1);
      expect(await retry).toMatchObject({ message: expect.stringMatching(/reconnect/i) });
      expect(beforeLate).toMatch(/reconnect/i);
      expect(get(printError)).toBe(beforeLate);
      expect(firstError).toMatchObject({ message: expect.stringContaining(detail) });
      expect(firstMessage).toContain(detail);
      expect(firstMessage).toMatch(/check the paper/i);
      expect(firstMessage).toMatch(/reconnect/i);
      expect(firstMessage).not.toMatch(/printer rejected the request/i);

      const afterLate = outcome(batch());
      await vi.advanceTimersByTimeAsync(1100);
      expect(await afterLate).toMatchObject({ message: expect.stringMatching(/reconnect/i) });
      expect(wire.tasks).toHaveBeenCalledTimes(1);
      expect(wire.commands).toEqual(firstPackets);
      expectIdle(wire.client);
    });
  });

  it("preserves the page error and generic device error when cleanup is unconfirmed", async () => {
    const wire = await openPrinter();
    vi.spyOn(ImageEncoder, "encodeCanvas").mockImplementationOnce(() => { throw new Error("page encode failed"); });
    wire.onEnd.mockImplementationOnce(() => wire.reply(Rx.In_PrintError, [2], 20));
    const first = outcome(single());
    await vi.advanceTimersByTimeAsync(100);
    expect(await first).toMatchObject({ message: "page encode failed" });
    expect(get(printError)).toContain("page encode failed");
    expect(get(printError)).toContain("Print error 2: LackPaper");
    expect(get(printError)).toMatch(/reconnect/i);
    expect(wire.commands).not.toContain(Tx.PageStart);
    expect(wire.onEnd).toHaveBeenCalledTimes(1);
    const packets = wire.commands.slice();
    const retry = outcome(batch());
    await vi.advanceTimersByTimeAsync(1100);
    expect(await retry).toMatchObject({ message: expect.stringMatching(/reconnect/i) });
    expect(wire.tasks).toHaveBeenCalledTimes(1);
    expect(wire.commands).toEqual(packets);
    expectIdle(wire.client);
  });

  it.each([true, false])("isolates an end write failure while preserving the primary result (page failed %s)", async pageFailed => {
    const wire = await openPrinter();
    if (pageFailed) vi.spyOn(ImageEncoder, "encodeCanvas").mockImplementationOnce(() => { throw new Error("page encode failed"); });
    wire.onEnd.mockImplementationOnce(() => { throw new Error("GATT end write failed"); });
    const job = outcome(single());
    await vi.advanceTimersByTimeAsync(100);
    const message = pageFailed ? /page encode failed/ : /reconnect/i;
    expect(await job).toMatchObject({ message: expect.stringMatching(message) });
    expect(get(printError)).toMatch(message);
    expect(wire.commands.includes(Tx.PageEnd)).toBe(!pageFailed);
    expectIdle(wire.client);
    const packets = wire.commands.slice();
    const retry = outcome(batch());
    await vi.advanceTimersByTimeAsync(1100);
    expect(await retry).toMatchObject({ message: PRINT_RECOVERY_MESSAGE });
    expect(wire.tasks).toHaveBeenCalledTimes(1);
    expect(wire.commands).toEqual(packets);
    expect(wire.onEnd).toHaveBeenCalledTimes(1);
  });

  it("retains normal status polling and acknowledged completion on D110", async () => {
    const wire = await openPrinter("D110");
    const restartHeartbeat = vi.spyOn(wire.client, "startHeartbeat");
    wire.onEnd.mockImplementationOnce(() => wire.reply(Rx.In_PrintEnd, [1]));
    const job = outcome(single());
    await vi.advanceTimersByTimeAsync(100);
    expect(await job).toBeUndefined();
    expect(get(printError)).toBe("");
    expect(wire.tasks).toHaveBeenCalledTimes(1);
    expect(wire.commands).toContain(Tx.PrintStatus);
    expect(wire.onEnd).toHaveBeenCalledTimes(1);
    expect(restartHeartbeat).toHaveBeenCalledTimes(1);
    expectIdle(wire.client);
  });

  it.each([1, 0])("retains the D110M_V4 end reply %i when the trailing heartbeat write fails", async value => {
    const wire = await openPrinter("D110M_V4");
    wire.onEnd.mockImplementationOnce(() => {
      wire.reply(Rx.In_PrintEnd, [value]);
      wire.onHeartbeat.mockImplementationOnce(() => { throw new Error("trailing heartbeat write failed"); });
    });
    const first = outcome(single());
    await vi.advanceTimersByTimeAsync(100);
    expect(await first).toBeInstanceOf(Error);
    expect(get(printError)).toMatch(value ? /printer confirmed/i : /printer rejected/i);
    expect(get(printError)).toContain("trailing heartbeat write failed");
    expect(get(printError)).not.toMatch(/reconnect/i);
    expect(wire.commands.slice(-2)).toEqual([Tx.PrintEnd, Tx.Heartbeat]);
    expectIdle(wire.client);

    wire.onEnd.mockImplementationOnce(() => wire.reply(Rx.In_PrintEnd, [1]));
    const next = outcome(single());
    await vi.advanceTimersByTimeAsync(100);
    expect(await next).toBeUndefined();
    expect(get(printError)).toBe("");
    expect(wire.tasks).toHaveBeenCalledTimes(2);
    expect(wire.onEnd).toHaveBeenCalledTimes(2);
    expectIdle(wire.client);
  });
});

function holdWrite() {
  let release!: () => void;
  let reject!: (error: Error) => void;
  const promise = new Promise<void>((resolve, fail) => { release = resolve; reject = fail; });
  return { promise, release, reject };
}

describe("B21 SDK PrintEnd interruption", () => {
  beforeEach(() => { vi.useFakeTimers(); });
  afterEach(() => { vi.useRealTimers(); });

  it.each(["cancel", "disconnect", "unplug", "deadline"] as const)("settles %s while the native end write is still pending", async cause => {
    const wire = await openPrinter("B21_V1");
    const held = holdWrite();
    wire.onEnd.mockImplementationOnce(() => held.promise);
    const restart = vi.spyOn(wire.client, "startHeartbeat");
    const settled = vi.fn();
    void outcome(single()).then(settled);
    await vi.advanceTimersByTimeAsync(100);
    expect(wire.onEnd).toHaveBeenCalledOnce();
    expect(get(printState)).toBe("printing");
    const packets = wire.commands.slice();

    if (cause === "deadline") {
      await vi.advanceTimersByTimeAsync(29_000);
      expect(settled).not.toHaveBeenCalled();
      await vi.advanceTimersByTimeAsync(1000);
      expect(settled).toHaveBeenCalledWith(expect.objectContaining({ message: expect.stringMatching(/deadline/i) }));
    } else {
      if (cause === "unplug") wire.ble.unplug();
      else if (cause === "disconnect") await disconnect();
      else cancelPrint();
      await vi.advanceTimersByTimeAsync(0);
      const name = cause === "cancel" ? "PrintCancelledError" : "PrintDisconnectedError";
      expect(settled).toHaveBeenCalledWith(expect.objectContaining({ name }));
    }

    expect(get(printError)).toMatch(/check the paper/i);
    expect(get(printError)).toMatch(/reconnect/i);
    expectIdle(wire.client);
    await vi.advanceTimersByTimeAsync(60_000);
    await expect(batch()).rejects.toThrow(cause === "unplug" || cause === "disconnect" ? /not connected/i : /reconnect/i);
    const displayed = get(printError);
    held.release();
    await vi.advanceTimersByTimeAsync(10);
    expectIdle(wire.client);
    expect(vi.getTimerCount()).toBe(0);
    wire.reply(Rx.In_PrintEnd, [0]);
    await vi.advanceTimersByTimeAsync(8500);
    expect(settled).toHaveBeenCalledTimes(1);
    expect(get(printError)).toBe(displayed);
    expect(wire.endReplies).toEqual([0]);
    expect(wire.commands).toEqual(packets);
    expect(wire.tasks).toHaveBeenCalledTimes(1);
    expect(restart).not.toHaveBeenCalled();
    expectIdle(wire.client);
  });

  it.each(["cancel", "deadline"] as const)("abandons a queued PrintEnd on %s before it reaches GATT", async cause => {
    const wire = await openPrinter("B21_V1");
    const lockOwner = holdWrite();
    wire.onHeartbeat.mockImplementationOnce(() => lockOwner.promise);
    let otherSend: Promise<void> | undefined;
    wire.client.on("packetsent", ({ packet }) => {
      if (packet.command === Tx.PageEnd) {
        // This independent SDK operation claims the actual mutex immediately
        // after PageEnd, ahead of PrintEnd. Its native write is still owned by it.
        otherSend = wire.client.sendRaw(PacketGenerator.heartbeat(HeartbeatType.Basic).toBytes());
      }
    });

    const settled = vi.fn();
    void outcome(single()).then(settled);
    await vi.advanceTimersByTimeAsync(100);
    expect(wire.onHeartbeat).toHaveBeenCalledOnce();
    expect(wire.onEnd).not.toHaveBeenCalled();
    expect(settled).not.toHaveBeenCalled();
    const packets = wire.commands.slice();
    if (cause === "cancel") cancelPrint();
    await vi.advanceTimersByTimeAsync(cause === "cancel" ? 0 : 30_000);
    expect(settled).toHaveBeenCalledWith(expect.objectContaining({
      message: expect.stringMatching(cause === "cancel" ? /cancelled/i : /deadline/i),
    }));
    expectIdle(wire.client);
    await expect(single()).rejects.toThrow(/reconnect/i);

    lockOwner.release();
    await vi.advanceTimersByTimeAsync(60_000);
    await otherSend;
    expect(wire.commands).toEqual(packets);
    expect(wire.onEnd).not.toHaveBeenCalled();
    expect(wire.endReplies).toEqual([]);
    expect(wire.tasks).toHaveBeenCalledOnce();
    expectIdle(wire.client);
  });

  it("abandons the end write during the BLE packet interval before GATT receives it", async () => {
    const wire = await openPrinter("B21_V1");
    wire.client.on("packetsent", ({ packet }) => {
      if (packet.command === Tx.PageEnd) wire.client.setPacketInterval(1000);
    });
    const settled = vi.fn();
    void outcome(single()).then(settled);
    await vi.advanceTimersByTimeAsync(100);
    expect(wire.commands.at(-1)).toBe(Tx.PageEnd);
    expect(wire.onEnd).not.toHaveBeenCalled();

    cancelPrint();
    await vi.advanceTimersByTimeAsync(0);
    expect(settled).toHaveBeenCalledWith(expect.objectContaining({ name: "PrintCancelledError" }));
    await vi.advanceTimersByTimeAsync(30_000);
    expect(wire.commands.at(-1)).toBe(Tx.PageEnd);
    expect(wire.onEnd).not.toHaveBeenCalled();
    expect(wire.endReplies).toEqual([]);
    expectIdle(wire.client);
  });

  it("cancels a written request with no reply and removes its response wait", async () => {
    const wire = await openPrinter("B21_V1");
    const settled = vi.fn();
    void outcome(single()).then(settled);
    await vi.advanceTimersByTimeAsync(100);
    expect(wire.onEnd).toHaveBeenCalledOnce();
    expect(settled).not.toHaveBeenCalled();

    cancelPrint();
    await vi.advanceTimersByTimeAsync(0);
    expect(settled).toHaveBeenCalledWith(expect.objectContaining({ name: "PrintCancelledError" }));
    expectIdle(wire.client);
    expect(vi.getTimerCount()).toBe(0);
    wire.reply(Rx.In_PrintEnd, [1]);
    await vi.advanceTimersByTimeAsync(8100);
    await expect(single()).rejects.toThrow(/reconnect/i);
    expect(wire.onEnd).toHaveBeenCalledOnce();
    expect(wire.tasks).toHaveBeenCalledOnce();
    expect(wire.endReplies).toEqual([1]);
    expectIdle(wire.client);
  });

  it("ignores a stale end reply during the packet interval before this end is written", async () => {
    const wire = await openPrinter("B21_V1");
    wire.onEnd.mockImplementation(() => wire.reply(Rx.In_PrintEnd, [1]));
    wire.client.on("packetsent", ({ packet }) => {
      if (packet.command !== Tx.PageEnd) return;
      wire.client.setPacketInterval(200);
      setTimeout(() => wire.deliver(new NiimbotPacket(Rx.In_PrintEnd, [1])), 50);
    });
    const settled = vi.fn();
    void outcome(single()).then(settled);
    await vi.advanceTimersByTimeAsync(120);
    // The stale f4 arrived during pacing; PrintEnd has not reached GATT yet.
    expect(wire.onEnd).not.toHaveBeenCalled();
    expect(settled).not.toHaveBeenCalled();
    await vi.advanceTimersByTimeAsync(500);
    expect(settled).toHaveBeenCalledWith(undefined);
    expect(wire.onEnd).toHaveBeenCalledOnce();
    expect(wire.endReplies).toEqual([1]);
    expectIdle(wire.client);
  });

  it("polls again after a busy reply and publishes a single confirmation", async () => {
    const wire = await openPrinter("B21_V1");
    wire.onEnd.mockImplementationOnce(() => wire.reply(Rx.In_PrintEnd, [0]));
    wire.onEnd.mockImplementationOnce(() => wire.reply(Rx.In_PrintEnd, [1]));
    const confirmed = vi.fn();
    const restart = vi.spyOn(wire.client, "startHeartbeat");
    wire.client.on("printend", confirmed);
    const job = single();
    await vi.advanceTimersByTimeAsync(100);
    expect(wire.onEnd).toHaveBeenCalledOnce();
    expect(confirmed).not.toHaveBeenCalled();
    await vi.advanceTimersByTimeAsync(300);
    await job;
    expect(wire.endReplies).toEqual([0, 1]);
    expect(wire.onEnd).toHaveBeenCalledTimes(2);
    expect(confirmed).toHaveBeenCalledOnce();
    expect(restart).toHaveBeenCalledOnce();
    expectIdle(wire.client);
  });

  it.each([
    [Rx.In_PrintError, 2, "Print error 2: LackPaper"],
    [Rx.In_NotSupported, 0, "Feature not supported"],
  ] as const)("preserves the device error %i while waiting for the B21 end reply", async (id, code, detail) => {
    const wire = await openPrinter("B21_V1");
    wire.onEnd.mockImplementationOnce(() => wire.reply(id, [code]));
    const result = outcome(single());
    await vi.advanceTimersByTimeAsync(100);
    expect(await result).toMatchObject({ message: expect.stringContaining(detail) });
    expect(get(printError)).toContain(detail);
    expect(wire.onEnd).toHaveBeenCalledOnce();
    expectIdle(wire.client);
  });

  it.each(["cancel", "deadline"] as const)("preserves the earlier page error when cleanup reaches %s", async cause => {
    const wire = await openPrinter("B21_V1");
    vi.spyOn(ImageEncoder, "encodeCanvas").mockImplementationOnce(() => { throw new Error("page encode failed"); });
    const held = holdWrite();
    wire.onEnd.mockImplementationOnce(() => held.promise);
    const settled = vi.fn();
    void outcome(single()).then(settled);
    await vi.advanceTimersByTimeAsync(100);
    expect(wire.onEnd).toHaveBeenCalledOnce();
    expect(wire.commands).not.toContain(Tx.PageStart);
    if (cause === "cancel") cancelPrint();
    await vi.advanceTimersByTimeAsync(cause === "cancel" ? 0 : 30_000);
    expect(settled).toHaveBeenCalledWith(expect.objectContaining({ message: "page encode failed" }));
    expect(get(printError)).toContain("page encode failed");
    expect(get(printError)).toMatch(cause === "cancel" ? /cancelled/i : /deadline/i);
    expect(get(printError)).toMatch(/check the paper/i);
    expect(get(printError)).toMatch(/reconnect/i);
    expectIdle(wire.client);
    const packets = wire.commands.slice();
    const displayed = get(printError);
    held.reject(new Error("late native cleanup failure"));
    wire.reply(Rx.In_PrintEnd, [1]);
    await vi.advanceTimersByTimeAsync(8500);
    expect(get(printError)).toBe(displayed);
    await expect(batch()).rejects.toThrow(/reconnect/i);
    expect(wire.tasks).toHaveBeenCalledOnce();
    expect(wire.commands).toEqual(packets);
    expect(wire.endReplies).toEqual([1]);
  });

  it.each([true, false])("requires the new session's own acknowledgement after a held write (new reply %s)", async acknowledge => {
    const old = await openPrinter("B21_V1", makeBleDevice({ failDisconnectOnce: true }));
    const held = holdWrite();
    old.onEnd.mockImplementationOnce(() => held.promise);
    const restart = vi.spyOn(old.client, "startHeartbeat");
    const first = vi.fn();
    void outcome(single()).then(first);
    await vi.advanceTimersByTimeAsync(100);
    expect(old.onEnd).toHaveBeenCalledOnce();
    cancelPrint();
    await vi.advanceTimersByTimeAsync(0);
    expect(first).toHaveBeenCalledWith(expect.objectContaining({ name: "PrintCancelledError" }));
    expectIdle(old.client);

    await expect(disconnect()).rejects.toThrow("gatt disconnect failed");
    expect(get(connectionState)).toBe("error");
    expect(old.ble.gatt.connected).toBe(true);
    await expect(recoverConnection()).resolves.toBe(true);
    expect(get(connectionState)).toBe("disconnected");
    expect(old.ble.gatt.connected).toBe(false);

    const fresh = await openPrinter("B21_V1");
    const next = vi.fn();
    void outcome(batch()).then(next);
    await vi.advanceTimersByTimeAsync(100);
    expect(fresh.onEnd).toHaveBeenCalledOnce();
    if (acknowledge) held.release();
    else held.reject(new Error("late native write failure"));
    await vi.advanceTimersByTimeAsync(10);
    expect(old.client.listenerCount("packetreceived")).toBe(0);
    old.reply(Rx.In_PrintEnd, [acknowledge ? 0 : 1]);
    await vi.advanceTimersByTimeAsync(100);
    expect(old.client.listenerCount("packetreceived")).toBe(0);
    expect(old.endReplies).toEqual([acknowledge ? 0 : 1]);
    expect(restart).not.toHaveBeenCalled();
    expect(next).not.toHaveBeenCalled();
    expect(get(printState)).toBe("printing");
    expect(get(printError)).toBe("");
    if (acknowledge) fresh.reply(Rx.In_PrintEnd, [1]);
    await vi.advanceTimersByTimeAsync(8000);
    if (acknowledge) expect(next).toHaveBeenCalledWith(undefined);
    else expect(next).toHaveBeenCalledWith(expect.objectContaining({ message: expect.stringMatching(/did not confirm/i) }));
    expect(old.tasks).toHaveBeenCalledOnce();
    expect(old.onEnd).toHaveBeenCalledOnce();
    expect(fresh.tasks).toHaveBeenCalledOnce();
    expect(fresh.onEnd).toHaveBeenCalledOnce();
    expect(fresh.endReplies).toEqual(acknowledge ? [1] : []);
    expectIdle(old.client);
    expectIdle(fresh.client);
  });
});

describe("D11 SDK page ownership and finalization", () => {
  beforeEach(() => { vi.useFakeTimers(); });
  afterEach(() => { vi.useRealTimers(); });

  const pageIndex = (page: number) => new NiimbotPacket(Rx.In_PrinterPageIndex, [page >> 8, page & 0xff]);
  const printRows = (quantities: number[]) => printBatch(canvasJson, labelProps("top"),
    quantities.map((quantity, index) => ({ sourceRow: index + 1, values: {}, times: 1, quantity })));
  const counts = (commands: Tx[]) => [Tx.PageStart, Tx.PageEnd, Tx.PrintEnd]
    .map(command => commands.filter(sent => sent === command).length);
  const openD11 = async (transport: "bluetooth" | "serial" = "bluetooth") => {
    const wire = await openPrinter("D11_V1", makeBleDevice(), transport);
    // Keep timer and byte counts specific to this job.
    vi.spyOn(wire.client, "startHeartbeat").mockImplementation(() => {});
    wire.onEnd.mockImplementation(() => wire.reply(Rx.In_PrintEnd, [1]));
    return wire;
  };
  function expectRecovery() {
    expect(get(printError)).toMatch(/check the paper/i);
    expect(get(printError)).toMatch(/reconnect/i);
  }

  describe.each(["bluetooth", "serial"] as const)("%s PageEnd", transport => {
    it("rejects the previous job's index 100 ms into the next native write's 500 ms pacing delay", async () => {
      const wire = await openD11(transport);
      wire.onPageEnd.mockImplementationOnce(id => {
        setTimeout(() => wire.deliver(new NiimbotPacket(id, [1]), pageIndex(1)), 1);
      });
      const first = outcome(single());
      await vi.advanceTimersByTimeAsync(100);
      expect(await first).toBeUndefined();
      const sdkSendRaw = wire.client.sendRaw;
      let atOldIndex: number[] | undefined;
      vi.spyOn(wire.client, "sendRaw").mockImplementation(function (this: NiimbotAbstractClient, bytes, force) {
        if (PacketParser.parsePacketBundle(bytes)[0].command !== Tx.PageEnd) return sdkSendRaw.call(this, bytes, force);
        wire.client.setPacketInterval(500);
        setTimeout(() => {
          atOldIndex = [wire.nativePageEnd.mock.calls.length, wire.onPageEnd.mock.calls.length];
          wire.deliver(pageIndex(1));
        }, 100);
        return sdkSendRaw.call(this, bytes, force).finally(() => wire.client.setPacketInterval(0));
      });
      const next = outcome(single());
      await vi.advanceTimersByTimeAsync(9000);
      expect(atOldIndex).toEqual([1, 1]);
      expect(await next).toMatchObject({ message: expect.stringMatching(/timeout/i) });
      expect(counts(wire.commands)).toEqual([2, 2, 2]);
      expect(wire.onPageEnd).toHaveBeenCalledTimes(2);
      expectRecovery();
      expectIdle(wire.client);
      expect(vi.getTimerCount()).toBe(0);
    });

    it("ignores a stale PageEnd ACK and page index during the next write's pacing delay", async () => {
      const wire = await openD11(transport);
      wire.onPageEnd.mockImplementation(id => {
        setTimeout(() => wire.deliver(new NiimbotPacket(id, [1]), pageIndex(1)), 1);
      });
      const sdkSendRaw = wire.client.sendRaw;
      let injectedAt: number[] | undefined;
      vi.spyOn(wire.client, "sendRaw").mockImplementation(function (this: NiimbotAbstractClient, bytes, force) {
        if (PacketParser.parsePacketBundle(bytes)[0].command !== Tx.PageEnd) return sdkSendRaw.call(this, bytes, force);
        wire.client.setPacketInterval(300);
        setTimeout(() => {
          injectedAt = [wire.nativePageEnd.mock.calls.length, wire.onPageEnd.mock.calls.length];
          wire.deliver(new NiimbotPacket(Rx.In_PageEnd, [1]), pageIndex(1));
        }, 100);
        return sdkSendRaw.call(this, bytes, force).finally(() => wire.client.setPacketInterval(0));
      });
      const settled = vi.fn();
      void outcome(single()).then(settled);
      await vi.advanceTimersByTimeAsync(200);
      // The stale ACK/index arrived before this row's write reached GATT or
      // the stream, and must not settle or advance the page.
      expect(injectedAt).toEqual([0, 0]);
      expect(settled).not.toHaveBeenCalled();
      await vi.advanceTimersByTimeAsync(500);
      expect(settled).toHaveBeenCalledWith(undefined);
      expect(wire.onPageEnd).toHaveBeenCalledOnce();
      expect(wire.onEnd).toHaveBeenCalledOnce();
      expectIdle(wire.client);
      expect(vi.getTimerCount()).toBe(0);
    });

    it.each(["accepted", "refused", "missing", "write failed", "early ACK"] as const)(
      "requires both the outstanding native write and its matching ACK (%s)", async result => {
        const wire = await openD11(transport);
        const held = holdWrite();
        const ack = vi.fn(() => wire.deliver(new NiimbotPacket(Rx.In_PageEnd, [result === "refused" ? 0 : 1])));
        wire.nativePageEnd.mockImplementationOnce(() => held.promise);
        wire.onPageEnd.mockImplementationOnce(() => {
          if (result === "accepted" || result === "refused") setTimeout(ack, 1);
        });
        const settled = vi.fn();
        void outcome(single()).then(settled);
        await vi.advanceTimersByTimeAsync(100);
        expect(counts(wire.commands)).toEqual([1, 1, 0]);
        expect(wire.onPageEnd).not.toHaveBeenCalled();
        wire.deliver(pageIndex(1));
        if (result === "early ACK" || result === "write failed") ack();
        if (result === "missing") wire.deliver(new NiimbotPacket(Rx.In_PrintEnd, [1]));
        await vi.advanceTimersByTimeAsync(10);
        expect(settled).not.toHaveBeenCalled();
        if (result === "write failed") held.reject(new Error("native write failed"));
        else held.release();
        await vi.advanceTimersByTimeAsync(12_000);
        if (result === "accepted" || result === "early ACK") expect(settled).toHaveBeenCalledWith(undefined);
        else {
          const detail = result === "missing" ? /timeout/i : result === "refused" ? /PageEnd/i : /native write failed/i;
          expect(settled).toHaveBeenCalledWith(expect.objectContaining({ message: expect.stringMatching(detail) }));
          expectRecovery();
          const before = wire.commands.slice();
          await expect(single()).rejects.toThrow(/reconnect/i);
          expect(wire.commands).toEqual(before);
        }
        expect(ack).toHaveBeenCalledTimes(result === "missing" ? 0 : 1);
        // A rejected stream sink errors the Web Serial writer. Its cleanup
        // write rejects before the sink; the GATT characteristic remains usable.
        const endWrites = transport === "serial" && result === "write failed" ? 0 : 1;
        expect(counts(wire.commands)).toEqual([1, 1, endWrites]);
        expectIdle(wire.client);
        expect(vi.getTimerCount()).toBe(0);
      },
    );
  });

  it.each(["cancel", "disconnect"] as const)("discards the held PageEnd and early ACK on %s", async cause => {
    const wire = await openD11();
    const held = holdWrite();
    wire.nativePageEnd.mockImplementationOnce(() => held.promise);
    const settled = vi.fn();
    void outcome(single()).then(settled);
    await vi.advanceTimersByTimeAsync(100);
    expect(counts(wire.commands)).toEqual([1, 1, 0]);
    wire.deliver(new NiimbotPacket(Rx.In_PageEnd, [1]), pageIndex(1));
    if (cause === "cancel") cancelPrint();
    else await disconnect();
    await vi.advanceTimersByTimeAsync(1100);
    expect(settled).toHaveBeenCalledWith(expect.objectContaining({
      name: cause === "cancel" ? "PrintCancelledError" : "PrintDisconnectedError",
    }));
    expectRecovery();
    held.release();
    await vi.advanceTimersByTimeAsync(12_000);
    expect(wire.onPageEnd).not.toHaveBeenCalled();
    expect(counts(wire.commands)).toEqual([1, 1, 0]);
    expectIdle(wire.client);
    expect(vi.getTimerCount()).toBe(0);
  });

  it("rejects a concurrent D11 submission while the first task owns the page and end replies", async () => {
    const wire = await openD11();
    wire.onEnd.mockImplementationOnce(() => {});
    const first = vi.fn();
    void outcome(single()).then(first);
    await vi.advanceTimersByTimeAsync(100);
    const packets = wire.commands.slice();
    const second = vi.fn();
    void outcome(printRows([1, 1])).then(second);
    await vi.advanceTimersByTimeAsync(50);
    expect(second).toHaveBeenCalledWith(expect.any(Error));
    expect(wire.tasks).toHaveBeenCalledOnce();
    expect(wire.commands).toEqual(packets);
    expect(first).not.toHaveBeenCalled();
    expect(get(printState)).toBe("printing");
    expect(get(printError)).toBe("");
    wire.deliver(pageIndex(1));
    await vi.advanceTimersByTimeAsync(10);
    expect(counts(wire.commands)).toEqual([1, 1, 1]);
    expect(first).not.toHaveBeenCalled();
    wire.deliver(new NiimbotPacket(Rx.In_PrintEnd, [1]));
    await vi.advanceTimersByTimeAsync(0);
    expect(first).toHaveBeenCalledWith(undefined);
    expectIdle(wire.client);
    expect(vi.getTimerCount()).toBe(0);
  });

  it.each(["one input block", "separate notifications"])("confirms the last physical page with %s", async delivery => {
    const wire = await openD11();
    const quantities: number[] = [];
    wire.client.on("packetsent", ({ packet }) => {
      if (packet.command === Tx.PrintQuantity) quantities.push(packet.data[0] * 256 + packet.data[1]);
    });
    let page = 0;
    wire.onPageEnd.mockImplementation(id => {
      page += quantities[quantities.length - 1];
      const ack = new NiimbotPacket(id, [1]);
      const index = pageIndex(page);
      if (delivery === "one input block") setTimeout(() => wire.deliver(ack, index), 1);
      else {
        setTimeout(() => wire.deliver(ack), 1);
        setTimeout(() => wire.deliver(index), 20);
      }
    });
    const sentListeners = wire.client.listenerCount("packetsent");
    const job = outcome(printRows([2, 3]));
    await vi.advanceTimersByTimeAsync(200);
    expect(await job).toBeUndefined();
    expect(quantities).toEqual([2, 3]);
    expect(counts(wire.commands)).toEqual([2, 2, 1]);
    expect(get(printError)).toBe("");
    expectIdle(wire.client);
    expect(wire.client.listenerCount("packetsent")).toBe(sentListeners);
    expect(vi.getTimerCount()).toBe(0);
  });

  it.each([
    { rows: 1, command: Tx.PrintClear, at: [1, 1, 1] },
    { rows: 2, command: Tx.PageEnd, at: [3, 3, 1] },
    { rows: 1, command: Tx.SetPageSize, at: [2, 1, 1] },
  ])("drops the previous job's index during command $command of the next $rows-row job", async ({ rows, command, at }) => {
    const wire = await openD11();
    const submit = rows === 1 ? single : () => printRows([1, 1]);
    let firstJob = true;
    let whenInjected: number[] | undefined;
    wire.client.on("packetsent", ({ packet }) => {
      if (firstJob && packet.command === Tx.PageEnd && counts(wire.commands)[1] === rows) {
        wire.reply(Rx.In_PrinterPageIndex, [0, rows], 20);
      } else if (!firstJob && packet.command === command && !whenInjected) {
        whenInjected = counts(wire.commands);
        wire.deliver(pageIndex(rows));
      }
    });
    const sentListeners = wire.client.listenerCount("packetsent");
    const first = outcome(submit());
    await vi.advanceTimersByTimeAsync(100);
    expect(await first).toBeUndefined();
    firstJob = false;
    const next = outcome(submit());
    await vi.advanceTimersByTimeAsync(8500);
    expect(whenInjected).toEqual(at);
    expect(await next).toMatchObject({ message: expect.stringMatching(/timeout/i) });
    expectRecovery();
    expect(counts(wire.commands)).toEqual([rows * 2, rows * 2, 2]);
    const beforeRetry = wire.commands.slice();
    await expect(submit()).rejects.toThrow(/reconnect/i);
    expect(wire.tasks).toHaveBeenCalledTimes(2);
    expect(wire.commands).toEqual(beforeRetry);
    expectIdle(wire.client);
    expect(wire.client.listenerCount("packetsent")).toBe(sentListeners);
    expect(vi.getTimerCount()).toBe(0);
  });

  it.each(["cancel", "disconnect"] as const)("settles a page wait on %s even when cleanup cannot write", async cause => {
    const wire = await openD11();
    const held = holdWrite();
    wire.onEnd.mockImplementationOnce(() => held.promise);
    const settled = vi.fn();
    void outcome(single()).then(settled);
    await vi.advanceTimersByTimeAsync(100);
    expect(counts(wire.commands)).toEqual([1, 1, 0]);
    expect(settled).not.toHaveBeenCalled();
    if (cause === "cancel") cancelPrint();
    else await disconnect();
    wire.deliver(pageIndex(1));
    await vi.advanceTimersByTimeAsync(0);
    expectRecovery();
    expect(get(printError)).toMatch(cause === "cancel" ? /cancelled/i : /disconnect/i);
    await vi.advanceTimersByTimeAsync(1100);
    expect(settled).toHaveBeenCalledWith(expect.objectContaining({
      name: cause === "cancel" ? "PrintCancelledError" : "PrintDisconnectedError",
    }));
    expectRecovery();
    expectIdle(wire.client);
    expect(vi.getTimerCount()).toBe(0);
    const displayed = get(printError);
    const packets = wire.commands.slice();
    expect(counts(packets)).toEqual([1, 1, cause === "cancel" ? 1 : 0]);
    await vi.advanceTimersByTimeAsync(60_000);
    held.release();
    wire.reply(Rx.In_PrintEnd, [1]);
    await vi.advanceTimersByTimeAsync(2000);
    expect(settled).toHaveBeenCalledOnce();
    expect(get(printError)).toBe(displayed);
    await expect(single()).rejects.toThrow(cause === "cancel" ? /reconnect/i : /not connected/i);
    expect(wire.commands).toEqual(packets);
    expect(wire.tasks).toHaveBeenCalledOnce();
    expectIdle(wire.client);
  });

  it.each([
    { stage: "write", cause: "cancel", oldAck: 1 },
    { stage: "write", cause: "disconnect", oldAck: 0 },
    { stage: "reply", cause: "cancel", oldAck: 1 },
  ] as const)("keeps the old $stage from settling a new connection after $cause", async ({ stage, cause, oldAck }) => {
    const old = await openD11();
    old.onPageEnd.mockImplementation(id => {
      setTimeout(() => old.deliver(new NiimbotPacket(id, [1]), pageIndex(1)), 1);
    });
    const held = holdWrite();
    old.onEnd.mockImplementationOnce(() => stage === "write" ? held.promise : undefined);
    const first = vi.fn();
    void outcome(single()).then(first);
    await vi.advanceTimersByTimeAsync(100);
    expect(counts(old.commands)).toEqual([1, 1, 1]);
    expect(first).not.toHaveBeenCalled();
    if (cause === "cancel") cancelPrint();
    else await disconnect();
    await vi.advanceTimersByTimeAsync(0);
    expect(first).toHaveBeenCalledWith(expect.objectContaining({
      name: cause === "cancel" ? "PrintCancelledError" : "PrintDisconnectedError",
    }));
    expectRecovery();
    expectIdle(old.client);
    expect(vi.getTimerCount()).toBe(0);
    const oldPackets = old.commands.slice();
    await expect(single()).rejects.toThrow(cause === "cancel" ? /reconnect/i : /not connected/i);
    if (cause === "cancel") await disconnect();

    const fresh = await openD11();
    fresh.onEnd.mockImplementationOnce(() => {});
    const next = vi.fn();
    void outcome(single()).then(next);
    await vi.advanceTimersByTimeAsync(100);
    if (stage === "write" && cause === "cancel") held.reject(new Error("old native write failed"));
    else held.release();
    old.deliver(pageIndex(1), new NiimbotPacket(Rx.In_PrintEnd, [oldAck]));
    await vi.advanceTimersByTimeAsync(100);
    expect(counts(fresh.commands)).toEqual([1, 1, 0]);
    expect(next).not.toHaveBeenCalled();
    fresh.deliver(pageIndex(1));
    await vi.advanceTimersByTimeAsync(20);
    expect(counts(fresh.commands)).toEqual([1, 1, 1]);
    old.deliver(new NiimbotPacket(Rx.In_PrintEnd, [1]));
    await vi.advanceTimersByTimeAsync(20);
    expect(next).not.toHaveBeenCalled();
    if (stage === "reply") {
      await vi.advanceTimersByTimeAsync(1100);
      expect(next).toHaveBeenCalledWith(expect.objectContaining({ message: expect.stringMatching(/confirm/i) }));
      expectRecovery();
    } else {
      fresh.deliver(new NiimbotPacket(Rx.In_PrintEnd, [1]));
      await vi.advanceTimersByTimeAsync(0);
      expect(next).toHaveBeenCalledWith(undefined);
      expect(get(printError)).toBe("");
    }
    expect(first).toHaveBeenCalledTimes(1);
    expect(old.commands).toEqual(oldPackets);
    expectIdle(fresh.client);
    expect(vi.getTimerCount()).toBe(0);
  });

  it("abandons the cancelled page wait's queued cleanup before the SDK mutex becomes available", async () => {
    const wire = await openD11();
    const settled = vi.fn();
    void outcome(single()).then(settled);
    await vi.advanceTimersByTimeAsync(100);
    const held = holdWrite();
    wire.onHeartbeat.mockImplementationOnce(() => held.promise);
    const owner = wire.client.sendRaw(PacketGenerator.heartbeat(HeartbeatType.Basic).toBytes());
    await vi.advanceTimersByTimeAsync(10);
    expect(wire.onHeartbeat).toHaveBeenCalledOnce();
    cancelPrint();
    const retry = vi.fn();
    void outcome(single()).then(retry);
    await vi.advanceTimersByTimeAsync(1100);
    expect(retry).toHaveBeenCalledWith(expect.objectContaining({ message: expect.stringMatching(/reconnect/i) }));
    expect(settled).toHaveBeenCalledWith(expect.objectContaining({ name: "PrintCancelledError" }));
    expectRecovery();
    expectIdle(wire.client);
    expect(counts(wire.commands)).toEqual([1, 1, 0]);
    const packets = wire.commands.slice();
    await expect(single()).rejects.toThrow(/reconnect/i);
    held.release();
    await vi.advanceTimersByTimeAsync(60_000);
    await owner;
    expect(wire.tasks).toHaveBeenCalledOnce();
    expect(wire.commands).toEqual(packets);
    expect(vi.getTimerCount()).toBe(0);
  });

  it("keeps a dedicated PrintEnd refusal distinct from an unconfirmed D11 page", async () => {
    const wire = await openD11();
    wire.onPageEnd.mockImplementation(id => {
      setTimeout(() => wire.deliver(new NiimbotPacket(id, [1]), pageIndex(1)), 1);
    });
    wire.onEnd.mockImplementationOnce(() => wire.reply(Rx.In_PrintEnd, [0]));
    const refused = outcome(single());
    await vi.advanceTimersByTimeAsync(100);
    expect(await refused).toMatchObject({ message: expect.stringMatching(/printer rejected/i) });
    expect(get(printError)).not.toMatch(/reconnect/i);
    expectIdle(wire.client);
    const next = outcome(single());
    await vi.advanceTimersByTimeAsync(100);
    expect(await next).toBeUndefined();
    expect(counts(wire.commands)).toEqual([2, 2, 2]);
    expect(wire.tasks).toHaveBeenCalledTimes(2);
    expectIdle(wire.client);
    expect(vi.getTimerCount()).toBe(0);
  });

  it("preserves the page send failure when its cleanup write stays pending", async () => {
    const wire = await openD11();
    wire.onPageEnd.mockImplementationOnce(() => {
      setTimeout(() => wire.deliver(new NiimbotPacket(Rx.In_PrintError, [2]), pageIndex(1)), 1);
    });
    const held = holdWrite();
    wire.onEnd.mockImplementationOnce(() => held.promise);
    const result = vi.fn();
    void outcome(single()).then(result);
    await vi.advanceTimersByTimeAsync(60_000);
    expect(result).toHaveBeenCalledWith(expect.objectContaining({ message: expect.stringMatching(/LackPaper/i) }));
    expect(get(printError)).toMatch(/LackPaper/i);
    expectRecovery();
    expect(counts(wire.commands)).toEqual([1, 1, 1]);
    expectIdle(wire.client);
    expect(vi.getTimerCount()).toBe(0);
    held.release();
    await vi.advanceTimersByTimeAsync(100);
    expect(wire.client.listenerCount("packetreceived")).toBe(getClient() === wire.client ? 1 : 0);
    expect(result).toHaveBeenCalledOnce();
  });
});

describe("device settings and advanced device tools", () => {
  it("reads the three settings through the real SDK and proves each value", async () => {
    const wire = await openPrinter("B1", makeBleDevice(), "bluetooth", {
      powerSound: true,
      connectionSound: false,
      autoShutdownTime: AutoShutdownTime.ShutdownTime3,
    });
    const sent: Array<{ command: number; data: number[] }> = [];
    const received: number[] = [];
    wire.client.on("packetreceived", ({ packet }) => received.push(packet.command));
    wire.client.on("packetsent", ({ packet }) => {
      if (packet.command === Tx.SoundSettings || packet.command === Tx.PrinterInfo) {
        sent.push({ command: packet.command, data: [...packet.data] });
      }
    });

    await expect(readDeviceSettings()).resolves.toBe(true);

    expect(get(deviceSettings)).toEqual({
      powerSound: true,
      connectionSound: false,
      autoShutdownTime: AutoShutdownTime.ShutdownTime3,
    });
    expect(get(deviceSettingsAttempted)).toBe(true);
    expect(get(deviceSettingsError)).toBe("");
    // Real SDK packet mapping: read sound state and the auto-shutdown info.
    expect(sent).toEqual([
      { command: Tx.SoundSettings, data: [2, 2, 1] },
      { command: Tx.SoundSettings, data: [2, 1, 1] },
      { command: Tx.PrinterInfo, data: [7] },
    ]);
    expect(received).toEqual([Rx.In_SoundSettings, Rx.In_SoundSettings, 71]);
  });

  it("ignores the other sound item's late reply and still reads the requested one", async () => {
    const wire = await openPrinter("B1", makeBleDevice(), "bluetooth", {
      powerSound: true,
      connectionSound: false,
      autoShutdownTime: AutoShutdownTime.ShutdownTime1,
    }, {
      suppressReply: (packet) =>
        packet.command === Tx.SoundSettings && packet.data[0] === 2 && packet.data[1] === 2,
    });
    let injected = false;
    wire.client.on("packetsent", ({ packet }) => {
      if (injected) return;
      if (packet.command !== Tx.SoundSettings || packet.data[0] !== 2 || packet.data[1] !== 2) return;
      injected = true;
      // The held connection-sound acknowledgement arrives first, then the
      // power-sound answer inside the same read deadline.
      setTimeout(() => wire.deliver(new NiimbotPacket(Rx.In_SoundSettings, [2, 1, 0])), 1);
      setTimeout(() => wire.deliver(new NiimbotPacket(Rx.In_SoundSettings, [2, 2, 1])), 45);
    });

    await expect(readDeviceSettings()).resolves.toBe(true);

    expect(get(deviceSettings)).toEqual({
      powerSound: true,
      connectionSound: false,
      autoShutdownTime: AutoShutdownTime.ShutdownTime1,
    });
    expect(get(deviceSettingsError)).toBe("");
  });

  it("ignores a stale sound reply during the SDK packet interval before the read is written", async () => {
    const wire = await openPrinter("B1", makeBleDevice(), "bluetooth", {
      powerSound: false,
      connectionSound: true,
      autoShutdownTime: AutoShutdownTime.ShutdownTime1,
    });
    wire.client.setPacketInterval(50);
    vi.useFakeTimers();
    try {
      const job = readDeviceSettings();
      setTimeout(() => wire.deliver(new NiimbotPacket(Rx.In_SoundSettings, [2, 2, 1])), 10);
      await vi.advanceTimersByTimeAsync(500);
      await expect(job).resolves.toBe(true);
      // The pre-write stale reply claimed power sound was on; the real reply
      // and the other setting values must still be the device's answers.
      expect(get(deviceSettings)).toEqual({
        powerSound: false,
        connectionSound: true,
        autoShutdownTime: AutoShutdownTime.ShutdownTime1,
      });
      expect(get(deviceSettingsError)).toBe("");
    } finally {
      vi.useRealTimers();
    }
  });

  it("reports a sound read as not proven when only the other item's reply arrives", async () => {
    const wire = await openPrinter("B1", makeBleDevice(), "bluetooth", {
      powerSound: true,
      connectionSound: false,
      autoShutdownTime: AutoShutdownTime.ShutdownTime1,
    }, {
      suppressReply: (packet) =>
        packet.command === Tx.SoundSettings && packet.data[0] === 2 && packet.data[1] === 2,
    });
    let injected = false;
    wire.client.on("packetsent", ({ packet }) => {
      if (injected) return;
      if (packet.command !== Tx.SoundSettings || packet.data[0] !== 2 || packet.data[1] !== 2) return;
      injected = true;
      setTimeout(() => wire.deliver(new NiimbotPacket(Rx.In_SoundSettings, [2, 1, 1])), 1);
    });

    vi.useFakeTimers();
    try {
      const job = readDeviceSettings();
      await vi.advanceTimersByTimeAsync(1500);
      await expect(job).resolves.toBe(false);

      // The connection-sound reply reports "on", which is not the power-sound
      // value; the power item must stay unproven rather than display it.
      expect(get(deviceSettings)?.powerSound).toBeUndefined();
      expect(get(deviceSettings)).toMatchObject({
        connectionSound: false,
        autoShutdownTime: AutoShutdownTime.ShutdownTime1,
      });
      expect(get(deviceSettingsError)).toContain("Timeout waiting response");
    } finally {
      vi.useRealTimers();
    }
  });

  it("keeps proved values when one setting read fails and lets the others stand", async () => {
    const wire = await openPrinter("B1", makeBleDevice(), "bluetooth", {
      powerSound: true,
      connectionSound: false,
      autoShutdownTime: AutoShutdownTime.ShutdownTime2,
    });
    const readSound = vi.spyOn(wire.client, "sendPacketWaitResponse")
      .mockRejectedValueOnce(new Error("SOUND-READ-FAILED"));
    try {
      await expect(readDeviceSettings()).resolves.toBe(false);
      expect(get(deviceSettings)).toEqual({
        connectionSound: false,
        autoShutdownTime: AutoShutdownTime.ShutdownTime2,
      });
      expect(get(deviceSettingsError)).toContain("SOUND-READ-FAILED");
      expect(get(deviceSettingsAttempted)).toBe(true);
    } finally {
      readSound.mockRestore();
    }
  });

  it("treats an unsupported auto shutdown value as not read", async () => {
    await openPrinter("B1", makeBleDevice(), "bluetooth", {
      powerSound: true,
      connectionSound: false,
      autoShutdownTime: 9 as AutoShutdownTime,
    });

    await expect(readDeviceSettings()).resolves.toBe(false);
    expect(get(deviceSettings)).toEqual({ powerSound: true, connectionSound: false });
    expect(get(deviceSettingsError)).toContain("Unexpected auto shutdown value 9");
    expect(get(deviceSettingsAttempted)).toBe(true);
  });

  it("also proves the settings when the shared device refresh runs", async () => {
    const wire = await openPrinter("B1", makeBleDevice(), "bluetooth", {
      powerSound: false,
      connectionSound: true,
      autoShutdownTime: AutoShutdownTime.ShutdownTime4,
    });
    vi.spyOn(wire.client, "fetchPrinterInfo").mockResolvedValue(createPrinterInfo());
    vi.spyOn(wire.client, "fetchRfidInfo").mockResolvedValue({});

    await expect(refreshDeviceInfo()).resolves.toBe(true);

    expect(get(deviceSettings)).toEqual({
      powerSound: false,
      connectionSound: true,
      autoShutdownTime: AutoShutdownTime.ShutdownTime4,
    });
    expect(get(deviceSettingsAttempted)).toBe(true);
  });

  it("writes sounds and auto shutdown through the real SDK commands and only after the reply", async () => {
    const wire = await openPrinter("B1", makeBleDevice(), "bluetooth", {
      powerSound: true,
      connectionSound: false,
      autoShutdownTime: AutoShutdownTime.ShutdownTime2,
    });
    const sent: Array<{ command: number; data: number[] }> = [];
    wire.client.on("packetsent", ({ packet }) => {
      if (packet.command === Tx.SoundSettings || packet.command === Tx.SetAutoShutdownTime) {
        sent.push({ command: packet.command, data: [...packet.data] });
      }
    });

    await expect(setDevicePowerSound(true)).resolves.toBe(true);
    await expect(setDeviceConnectionSound(false)).resolves.toBe(true);
    await expect(setDeviceAutoShutdownTime(AutoShutdownTime.ShutdownTime4)).resolves.toBe(true);

    expect(sent).toEqual([
      { command: Tx.SoundSettings, data: [1, 2, 1] },
      { command: Tx.SoundSettings, data: [1, 1, 0] },
      { command: Tx.SetAutoShutdownTime, data: [AutoShutdownTime.ShutdownTime4] },
    ]);
    expect(get(deviceSettings)).toEqual({
      powerSound: true,
      connectionSound: false,
      autoShutdownTime: AutoShutdownTime.ShutdownTime4,
    });
    expect(get(deviceSettingWrite)).toEqual({ field: "autoShutdownTime", state: "saved" });
  });

  it("keeps waiting for the matching sound acknowledgement after the other item's reply", async () => {
    const wire = await openPrinter("B1", makeBleDevice(), "bluetooth", {
      powerSound: false,
      connectionSound: false,
      autoShutdownTime: AutoShutdownTime.ShutdownTime2,
    }, {
      suppressReply: (packet) =>
        packet.command === Tx.SoundSettings && packet.data[0] === 1 && packet.data[1] === 1,
    });
    const writes: number[][] = [];
    wire.client.on("packetsent", ({ packet }) => {
      if (packet.command !== Tx.SoundSettings || packet.data[0] !== 1) return;
      writes.push([...packet.data]);
      if (packet.data[1] !== 1) return;
      setTimeout(() => wire.deliver(new NiimbotPacket(Rx.In_SoundSettings, [2, 2, 1])), 1);
      setTimeout(() => wire.deliver(new NiimbotPacket(Rx.In_SoundSettings, [2, 1, 1])), 40);
    });

    vi.useFakeTimers();
    try {
      const job = setDeviceConnectionSound(true);
      await vi.advanceTimersByTimeAsync(20);
      // The power-sound reply must not end this write early.
      expect(get(deviceSettingWrite)).toEqual({ field: "connectionSound", state: "running" });

      await vi.advanceTimersByTimeAsync(30);
      await expect(job).resolves.toBe(true);
      expect(get(deviceSettingWrite)).toEqual({ field: "connectionSound", state: "saved" });
      expect(get(deviceSettings).connectionSound).toBe(true);
      expect(writes).toEqual([[1, 1, 1]]);
    } finally {
      vi.useRealTimers();
    }
  });

  it("publishes a confirmed sound write through the SDK's printer-info notification", async () => {
    const wire = await openPrinter("B1", makeBleDevice(), "bluetooth", {
      powerSound: false,
      connectionSound: true,
      autoShutdownTime: AutoShutdownTime.ShutdownTime2,
    });
    const info = wire.client.getPrinterInfo();
    info.settings.connectionSound = true;
    // Keep the store snapshot separate from the client object: only the
    // SDK-style printerinfofetched notification may refresh the dialog's raw
    // printer JSON.
    printerInfo.set({ ...info, settings: { ...info.settings } });
    const fetched = vi.fn();
    wire.client.on("printerinfofetched", fetched);

    await expect(setDeviceConnectionSound(false)).resolves.toBe(true);

    expect(fetched).toHaveBeenCalledTimes(1);
    expect(fetched.mock.calls[0][0].info.settings.connectionSound).toBe(false);
    expect(wire.client.getPrinterInfo().settings.connectionSound).toBe(false);
    expect(get(printerInfo)?.settings.connectionSound).toBe(false);
    expect(get(deviceSettings).connectionSound).toBe(false);
    expect(get(deviceSettingWrite)).toEqual({ field: "connectionSound", state: "saved" });
  });

  it.each<[string, number[]]>([
    ["the other sound item", [2, 2, 1]],
    ["an old value for the same item", [2, 1, 0]],
  ])("does not confirm a sound write from %s", async (_label, staleReply) => {
    const wire = await openPrinter("B1", makeBleDevice(), "bluetooth", {
      powerSound: true,
      connectionSound: false,
      autoShutdownTime: AutoShutdownTime.ShutdownTime2,
    }, {
      suppressReply: (packet) =>
        packet.command === Tx.SoundSettings && packet.data[0] === 1 && packet.data[1] === 1,
    });
    deviceSettings.set({
      powerSound: true,
      connectionSound: false,
      autoShutdownTime: AutoShutdownTime.ShutdownTime2,
    });
    const powerSoundBefore = wire.client.getPrinterInfo().settings.powerSound;
    const connectionSoundBefore = wire.client.getPrinterInfo().settings.connectionSound;
    const fetched = vi.fn();
    wire.client.on("printerinfofetched", fetched);
    let injected = false;
    wire.client.on("packetsent", ({ packet }) => {
      if (injected) return;
      if (packet.command !== Tx.SoundSettings || packet.data[0] !== 1 || packet.data[1] !== 1) return;
      injected = true;
      setTimeout(() => wire.deliver(new NiimbotPacket(Rx.In_SoundSettings, staleReply)), 1);
    });

    vi.useFakeTimers();
    try {
      const job = setDeviceConnectionSound(true);
      await vi.advanceTimersByTimeAsync(1100);
      await expect(job).resolves.toBe(false);
      expect(get(deviceSettingWrite)).toMatchObject({
        field: "connectionSound",
        state: "unconfirmed",
        detail: expect.stringContaining("Timeout waiting response"),
      });
      // The unconfirmed write may have changed the device, so its old value is
      // not presented as current; unrelated proven values stay.
      expect(get(deviceSettings)).toEqual({
        powerSound: true,
        autoShutdownTime: AutoShutdownTime.ShutdownTime2,
      });
      // Neither the snapshot nor the notification path may present this
      // unconfirmed write as a confirmed value.
      expect(fetched).not.toHaveBeenCalled();
      expect(wire.client.getPrinterInfo().settings.powerSound).toBe(powerSoundBefore);
      expect(wire.client.getPrinterInfo().settings.connectionSound).toBe(connectionSoundBefore);
    } finally {
      vi.useRealTimers();
    }
  });

  it("keeps the previous value when the device explicitly refuses a write", async () => {
    const wire = await openPrinter("B1", makeBleDevice(), "bluetooth", {
      powerSound: true,
      connectionSound: false,
      autoShutdownTime: AutoShutdownTime.ShutdownTime2,
    });
    await expect(readDeviceSettings()).resolves.toBe(true);

    const connectionSoundBefore = wire.client.getPrinterInfo().settings.connectionSound;
    const fetched = vi.fn();
    wire.client.on("printerinfofetched", fetched);
    const refused = vi.spyOn(wire.client, "sendPacketWaitResponse")
      .mockRejectedValueOnce(new PrintError("Feature not supported", 0));
    try {
      await expect(setDeviceConnectionSound(true)).resolves.toBe(false);
      expect(get(deviceSettings).connectionSound).toBe(false);
      expect(get(deviceSettingWrite)).toEqual({
        field: "connectionSound",
        state: "failed",
        detail: expect.stringContaining("Feature not supported"),
      });
      // A refusal must not reach the SDK-style notification path either.
      expect(fetched).not.toHaveBeenCalled();
      expect(wire.client.getPrinterInfo().settings.connectionSound).toBe(connectionSoundBefore);
    } finally {
      refused.mockRestore();
    }
  });

  it("classifies the SDK's In_NotSupported reply as an explicit refusal", async () => {
    const wire = await openPrinter("B1", makeBleDevice(), "bluetooth", {
      powerSound: true,
      connectionSound: false,
      autoShutdownTime: AutoShutdownTime.ShutdownTime2,
    }, {
      suppressReply: (packet) => packet.command === Tx.SoundSettings && packet.data[0] === 1,
    });
    await expect(readDeviceSettings()).resolves.toBe(true);

    const job = setDeviceConnectionSound(true);
    await macrotask();
    wire.deliver(new NiimbotPacket(Rx.In_NotSupported, [0]));
    await expect(job).resolves.toBe(false);

    expect(get(deviceSettings).connectionSound).toBe(false);
    expect(get(deviceSettingWrite)).toMatchObject({
      field: "connectionSound",
      state: "failed",
      detail: expect.stringContaining("Feature not supported"),
    });
  });

  it("treats the SDK response timeout as unconfirmed and drops the possibly changed value", async () => {
    const wire = await openPrinter("B1", makeBleDevice(), "bluetooth", {
      powerSound: true,
      connectionSound: false,
      autoShutdownTime: AutoShutdownTime.ShutdownTime2,
    }, {
      suppressReply: (packet) => packet.command === Tx.SoundSettings && packet.data[0] === 1,
    });
    await expect(readDeviceSettings()).resolves.toBe(true);

    vi.useFakeTimers();
    try {
      const job = setDeviceConnectionSound(true);
      await vi.advanceTimersByTimeAsync(1100);
      await expect(job).resolves.toBe(false);

      expect(get(deviceSettingWrite)).toMatchObject({
        field: "connectionSound",
        state: "unconfirmed",
        detail: expect.stringContaining("Timeout waiting response"),
      });
      // The command may have reached the device, so the old value is no longer
      // presented as current, while the other proven settings stay visible.
      expect(get(deviceSettings)).toEqual({
        powerSound: true,
        autoShutdownTime: AutoShutdownTime.ShutdownTime2,
      });
    } finally {
      vi.useRealTimers();
    }

    // A later successful read is the authority again.
    await expect(readDeviceSettings()).resolves.toBe(true);
    expect(get(deviceSettings)).toEqual({
      powerSound: true,
      connectionSound: false,
      autoShutdownTime: AutoShutdownTime.ShutdownTime2,
    });
    expect(get(deviceSettingWrite)).toBeUndefined();
  });

  it("never reports success for a reply that arrives after this session ended", async () => {
    const wire = await openPrinter("B1", makeBleDevice(), "bluetooth");
    const powerSoundBefore = wire.client.getPrinterInfo().settings.powerSound;
    const notified = vi.fn();
    wire.client.on("printerinfofetched", notified);
    let resolveWrite!: (packet: NiimbotPacket) => void;
    const pending = new Promise<NiimbotPacket>((resolve) => { resolveWrite = resolve; });
    const held = vi.spyOn(wire.client, "sendPacketWaitResponse").mockImplementationOnce(() => pending);
    try {
      const job = setDevicePowerSound(true);
      await macrotask();
      expect(get(deviceSettingWrite)?.state).toBe("running");

      await disconnect();
      const next = await openPrinter("B1", makeBleDevice(), "bluetooth");
      expect(next.client).not.toBe(wire.client);

      resolveWrite(new NiimbotPacket(Rx.In_SoundSettings, [1, 2, 1]));
      await expect(job).resolves.toBe(false);

      expect(get(deviceSettings)).toEqual({});
      expect(get(deviceSettingWrite)).toBeUndefined();
      // A retired session must never publish the late result through the
      // normal printer-info notification path either.
      expect(notified).not.toHaveBeenCalled();
      expect(wire.client.getPrinterInfo().settings.powerSound).toBe(powerSoundBefore);
    } finally {
      held.mockRestore();
    }
  });

  it("blocks reads, writes, reset and heartbeat changes while printing", async () => {
    const wire = await openPrinter("B1", makeBleDevice(), "bluetooth");
    const before = wire.commands.length;
    const sentBefore = wire.commands.slice();
    printState.set("printing");
    try {
      await expect(readDeviceSettings()).resolves.toBe(false);
      await expect(setDevicePowerSound(true)).resolves.toBe(false);
      await expect(resetPrinterDevice()).resolves.toBe(false);
      expect(startPrinterHeartbeat()).toBe(false);
      expect(stopPrinterHeartbeat()).toBe(false);
      expect(wire.commands).toEqual(sentBefore);
      expect(wire.commands.length).toBe(before);
      expect(get(deviceSettings)).toEqual({});
    } finally {
      printState.set("idle");
    }
  });

  it("starts and stops the SDK heartbeat timer and exposes its actual state", async () => {
    const wire = await openPrinter("B1", makeBleDevice(), "bluetooth");
    const startTimer = vi.spyOn(wire.client, "startHeartbeat");
    const stopTimer = vi.spyOn(wire.client, "stopHeartbeat");
    // The test helper disables SDK auto-start, so the initial state is stopped.
    expect(get(heartbeatRunning)).toBe(false);

    expect(startPrinterHeartbeat()).toBe(true);
    expect(startTimer).toHaveBeenCalledTimes(1);
    expect(get(heartbeatRunning)).toBe(true);

    expect(stopPrinterHeartbeat()).toBe(true);
    expect(stopTimer).toHaveBeenCalled();
    expect(get(heartbeatRunning)).toBe(false);
  });

  it("sends the reset command, drops the old settings snapshot and keeps failures distinct", async () => {
    const wire = await openPrinter("B1", makeBleDevice(), "bluetooth", {
      powerSound: true,
      connectionSound: false,
      autoShutdownTime: AutoShutdownTime.ShutdownTime2,
    });
    await expect(readDeviceSettings()).resolves.toBe(true);
    expect(get(deviceSettings).powerSound).toBe(true);

    await expect(resetPrinterDevice()).resolves.toBe(true);
    expect(wire.commands).toContain(Tx.PrinterReset);
    expect(get(deviceSettings)).toEqual({});
    expect(get(deviceSettingsAttempted)).toBe(true);
    expect(get(deviceSettingWrite)).toEqual({ field: "reset", state: "saved" });
  });

  it("keeps the settings snapshot when the device explicitly refuses the reset", async () => {
    const wire = await openPrinter("B1", makeBleDevice(), "bluetooth", {
      powerSound: true,
      connectionSound: false,
      autoShutdownTime: AutoShutdownTime.ShutdownTime2,
    });
    await expect(readDeviceSettings()).resolves.toBe(true);

    const refused = vi.spyOn(wire.client.protocol, "printerReset")
      .mockRejectedValueOnce(new PrintError("Feature not supported", 0));
    try {
      await expect(resetPrinterDevice()).resolves.toBe(false);
      expect(get(deviceSettings).powerSound).toBe(true);
      expect(get(deviceSettingWrite)).toEqual({
        field: "reset",
        state: "failed",
        detail: expect.stringContaining("Feature not supported"),
      });
    } finally {
      refused.mockRestore();
    }
  });

  it("drops the settings snapshot when the reset result is unconfirmed", async () => {
    await openPrinter("B1", makeBleDevice(), "bluetooth", {
      powerSound: true,
      connectionSound: false,
      autoShutdownTime: AutoShutdownTime.ShutdownTime2,
    }, {
      suppressReply: (packet) => packet.command === Tx.PrinterReset,
    });
    await expect(readDeviceSettings()).resolves.toBe(true);
    expect(get(deviceSettings).powerSound).toBe(true);

    vi.useFakeTimers();
    try {
      const job = resetPrinterDevice();
      await vi.advanceTimersByTimeAsync(1100);
      await expect(job).resolves.toBe(false);

      // The device may already have cleared these values, so none of them can
      // stay on screen as current.
      expect(get(deviceSettings)).toEqual({});
      expect(get(deviceSettingWrite)).toMatchObject({
        field: "reset",
        state: "unconfirmed",
        detail: expect.stringContaining("Timeout waiting response"),
      });
    } finally {
      vi.useRealTimers();
    }
  });

  it("applies the persisted packet interval to the next client and falls back to the SDK default", async () => {
    setPacketIntervalMs(3);
    try {
      const first = await openPrinter("B1", makeBleDevice(), "bluetooth");
      expect(first.initialPacketInterval).toBe(3);
    } finally {
      setPacketIntervalMs(undefined);
    }
    await disconnect();

    const second = await openPrinter("B1", makeBleDevice(), "bluetooth");
    expect(second.initialPacketInterval).toBe(NIIMBOT_CLIENT_DEFAULTS.packetIntervalMs);
  });

  it("logs sent and received packet bytes for diagnosis", async () => {
    const log = vi.spyOn(console, "log").mockImplementation(() => undefined);
    try {
      const wire = await openPrinter("B1", makeBleDevice(), "bluetooth");
      await expect(readDeviceSettings()).resolves.toBe(true);
      const lines = log.mock.calls
        .map(([line]) => (typeof line === "string" ? line : ""))
        .filter((line) => line.startsWith(">> ") || line.startsWith("<< "));
      expect(lines.some((line) => line.startsWith(">> "))).toBe(true);
      expect(lines.some((line) => line.startsWith("<< "))).toBe(true);
      expect(lines.some((line) => line.includes("SoundSettings"))).toBe(true);
      expect(wire.client.listenerCount("packetsent")).toBeGreaterThan(1);
    } finally {
      log.mockRestore();
    }
  });

  it("leaves the shared refresh unavailable while a settings write is in flight", async () => {
    const wire = await openPrinter("B1", makeBleDevice(), "bluetooth");
    let resolveWrite!: (packet: NiimbotPacket) => void;
    const pending = new Promise<NiimbotPacket>((resolve) => { resolveWrite = resolve; });
    const held = vi.spyOn(wire.client, "sendPacketWaitResponse").mockImplementationOnce(() => pending);
    try {
      const job = setDevicePowerSound(true);
      await macrotask();
      await expect(refreshDeviceInfo()).resolves.toBe(false);
      resolveWrite(new NiimbotPacket(Rx.In_SoundSettings, [1, 2, 1]));
      await expect(job).resolves.toBe(true);
    } finally {
      held.mockRestore();
    }
  });
});

describe("0.50.1 print task head width fallback", () => {
  beforeEach(() => { vi.useFakeTimers(); });
  afterEach(() => { vi.useRealTimers(); });

  const rowParts = async (wire: Awaited<ReturnType<typeof openPrinter>>) => {
    const rows: number[][] = [];
    wire.client.on("packetsent", ({ packet }) => {
      if (packet.command === Tx.PrintBitmapRowIndexed || packet.command === Tx.PrintBitmapRow) {
        rows.push([...packet.data]);
      }
    });
    wire.onEnd.mockImplementation(() => wire.reply(Rx.In_PrintEnd, [1]));
    const job = outcome(single());
    await vi.advanceTimersByTimeAsync(200);
    expect(await job).toBeUndefined();
    expect(rows.length).toBeGreaterThan(0);
    expectIdle(wire.client);
    return rows;
  };

  it("uses the model head width for row count packing when the device reports none", async () => {
    const wire = await openPrinter("B1");
    // createPrinterInfo has no printheadWidth; model id 4096 resolves to B1
    // (384 dots). 0.50.1's task alone would use 0 and switch to total counts.
    wire.client.getPrinterInfo().modelId = 4096;
    const rows = await rowParts(wire);
    expect(rows[0].slice(2, 5)).toEqual([1, 0, 0]);
  });

  it("keeps the old 7424 fallback when no live value exists", async () => {
    const wire = await openPrinter("B1");
    // ID 7424 now resolves to A1, but 0.49.1 resolved it to A1_PRO (296).
    wire.client.getPrinterInfo().modelId = 7424;
    const rows = await rowParts(wire);
    expect(rows[0].slice(2, 5)).toEqual([1, 0, 0]);
  });

  it("lets capabilities override the old 7424 fallback", async () => {
    const wire = await openPrinter("B1");
    wire.client.getPrinterInfo().modelId = 7424;
    wire.client.getPrinterInfo().capabilities = { printheadWidth: 384 };
    const rows = await rowParts(wire);
    expect(rows[0].slice(2, 5)).toEqual([1, 0, 0]);
  });

  it("does not fabricate a width for a truly unknown model id", async () => {
    const wire = await openPrinter("B1");
    wire.client.getPrinterInfo().modelId = 65535;
    const rows = await rowParts(wire);
    // No metadata and no live width: SDK total-count packing remains, not a
    // silent guessed limit.
    expect(rows[0].slice(2, 5)).toEqual([0, 1, 0]);
  });
});

describe("unanswered print status on a connected session", () => {
  beforeEach(() => { vi.useFakeTimers(); });
  afterEach(() => { vi.useRealTimers(); });

  it.each(["bluetooth", "serial"] as const)("requires a new connection and its own status over %s", async transport => {
    const options = { suppressReply: (packet: NiimbotPacket) => packet.command === Tx.PrintStatus };
    const old = await openPrinter("B1", makeBleDevice(), transport, {}, options);
    old.onEnd.mockImplementation(() => old.reply(Rx.In_PrintEnd, [1]));
    const first = outcome(printLabel(canvasJson, labelProps("top"), { quantity: 3 }));
    await vi.advanceTimersByTimeAsync(16_100);
    expect(await first).toMatchObject({ message: expect.stringContaining("Timeout waiting response") });
    expect(old.commands.filter(command => command === Tx.PrintStatus)).toHaveLength(1);
    expect(old.onEnd).toHaveBeenCalledTimes(1);
    expect(get(printError)).toMatch(/check the paper.*reconnect/i);
    const commands = old.commands.slice();
    await expect(single()).rejects.toThrow(PRINT_RECOVERY_MESSAGE);
    expect(old.commands).toEqual(commands);
    expect(old.tasks).toHaveBeenCalledTimes(1);

    await disconnect();
    const fresh = await openPrinter("B1", makeBleDevice(), transport, {}, options);
    fresh.onEnd.mockImplementation(() => fresh.reply(Rx.In_PrintEnd, [1]));
    const settled = vi.fn();
    const second = outcome(single()).then(settled);
    await vi.advanceTimersByTimeAsync(100);
    old.deliver(new NiimbotPacket(Rx.In_PrintStatus, [0, 3, 100, 100]));
    await vi.advanceTimersByTimeAsync(100);
    expect(settled).not.toHaveBeenCalled();
    expect(fresh.commands.filter(command => command === Tx.PrintStatus)).toHaveLength(1);
    // The new job needs its own replies to both its page and final polls.
    fresh.reply(Rx.In_PrintStatus, [0, 1, 100, 100]);
    await vi.advanceTimersByTimeAsync(100);
    expect(fresh.commands.filter(command => command === Tx.PrintStatus)).toHaveLength(2);
    expect(settled).not.toHaveBeenCalled();
    fresh.reply(Rx.In_PrintStatus, [0, 1, 100, 100]);
    await vi.advanceTimersByTimeAsync(100);
    await second;
    expect(settled).toHaveBeenCalledWith(undefined);
    expect(get(printError)).toBe("");
  });

  it("accepts a slow status and allows a new job after an explicit status error", async () => {
    const wire = await openPrinter("B1", makeBleDevice(), "bluetooth", {}, {
      suppressReply: packet => packet.command === Tx.PrintStatus,
    });
    wire.onEnd.mockImplementation(() => wire.reply(Rx.In_PrintEnd, [1]));
    const first = outcome(single());
    await vi.advanceTimersByTimeAsync(9_000);
    expect(wire.commands.filter(command => command === Tx.PrintStatus)).toHaveLength(1);
    // A b3 with a device error has answered the query; no status reply is outstanding.
    wire.reply(Rx.In_PrintStatus, [0, 0, 0, 0, 0, 0, 2, 0, 0, 0]);
    await vi.advanceTimersByTimeAsync(100);
    expect(await first).toBeInstanceOf(PrintError);
    expect(get(printError)).not.toMatch(/reconnect/i);

    const second = outcome(single());
    await vi.advanceTimersByTimeAsync(100);
    wire.reply(Rx.In_PrintStatus, [0, 2, 100, 100]);
    await vi.advanceTimersByTimeAsync(100);
    wire.reply(Rx.In_PrintStatus, [0, 2, 100, 100]);
    await vi.advanceTimersByTimeAsync(100);
    expect(await second).toBeUndefined();
    expect(wire.tasks).toHaveBeenCalledTimes(2);
  });

  it.each(["bluetooth", "serial"] as const)("uses this page's early reply only after a successful %s write", async transport => {
    let rejectWrite = false;
    const wire = await openPrinter("B1", makeBleDevice(), transport, {}, {
      suppressReply: packet => packet.command === Tx.PrintStatus,
      onStatusWrite: async deliver => {
        deliver(new NiimbotPacket(Rx.In_PrintStatus, [0, 1, 100, 100]));
        await new Promise(resolve => setTimeout(resolve, 10));
        if (rejectWrite) throw new Error("Status write failed");
      },
    });
    wire.onEnd.mockImplementation(() => wire.reply(Rx.In_PrintEnd, [1]));
    const first = outcome(single());
    await vi.advanceTimersByTimeAsync(200);
    expect(await first).toBeUndefined();
    rejectWrite = true;
    const failed = outcome(single());
    await vi.advanceTimersByTimeAsync(200);
    expect(await failed).toMatchObject({ message: "Status write failed" });
    await expect(single()).rejects.toThrow(PRINT_RECOVERY_MESSAGE);
    expect(wire.tasks).toHaveBeenCalledTimes(2);
  });

  it("ignores status received during SDK pacing before the query is written", async () => {
    const wire = await openPrinter("B1", makeBleDevice(), "bluetooth", {}, {
      suppressReply: packet => packet.command === Tx.PrintStatus,
    });
    wire.client.setPacketInterval(30);
    wire.onEnd.mockImplementation(() => wire.reply(Rx.In_PrintEnd, [1]));
    wire.client.on("packetsent", ({ packet }) => {
      if (packet.command === Tx.PageEnd) wire.reply(Rx.In_PrintStatus, [0, 1, 100, 100], 15);
    });
    const done = vi.fn();
    const print = outcome(single()).then(done);
    await vi.advanceTimersByTimeAsync(1_000);
    expect(wire.commands.filter(command => command === Tx.PrintStatus)).toHaveLength(1);
    expect(done).not.toHaveBeenCalled();
    wire.reply(Rx.In_PrintStatus, [0, 1, 100, 100]);
    await vi.advanceTimersByTimeAsync(100);
    expect(wire.commands.filter(command => command === Tx.PrintStatus)).toHaveLength(2);
    wire.reply(Rx.In_PrintStatus, [0, 1, 100, 100]);
    await vi.advanceTimersByTimeAsync(200);
    await print;
    expect(done).toHaveBeenCalledWith(undefined);
  });

  it("keeps disposable D110M_V4 preambles separate from the next job's status replies", async () => {
    const wire = await openPrinter("D110M_V4", makeBleDevice(), "serial", {}, {
      suppressReply: packet => packet.command === Tx.PrintStatus || packet.command === Tx.Heartbeat,
    });
    let jobs = 0;
    let pages = 0;
    let preambles = 0;
    const polls: number[] = [];
    wire.client.on("packetsent", ({ packet }) => {
      if (packet.command === Tx.PrintStart) { jobs++; pages = 0; }
      if (packet.command === Tx.PageEnd) pages++;
      if (packet.command === Tx.Heartbeat && packet.oneWay && pages === 0) preambles++;
      if (packet.command !== Tx.PrintStatus) return;
      expect(packet.oneWay).toBe(false);
      polls.push(jobs);
      if (jobs === 1) wire.reply(Rx.In_PrintStatus, [0, pages, 100, 100]);
      // The second job only receives a tardy heartbeat, never its page status.
      else wire.reply(Rx.In_HeartbeatAdvanced1, [0]);
    });
    wire.onEnd.mockImplementation(() => wire.reply(Rx.In_PrintEnd, [1]));
    const first = outcome(printBatch(canvasJson, labelProps("top"),
      [1, 2, 3].map(sourceRow => ({ sourceRow, values: {}, times: 1, quantity: 1 }))));
    await vi.advanceTimersByTimeAsync(500);
    expect(await first).toBeUndefined();
    const second = outcome(single());
    await vi.advanceTimersByTimeAsync(16_500);
    expect(await second).toMatchObject({ message: expect.stringContaining("Timeout waiting response") });
    expect(preambles).toBe(2);
    expect(polls).toEqual([1, 1, 1, 1, 2]);
    expect(wire.endReplies).toEqual([1, 1]);
  });
});


describe("0.50.1 disconnect stops unsent packets", () => {
  beforeEach(() => { vi.useFakeTimers(); });
  afterEach(() => { vi.useRealTimers(); });

  it.each(["bluetooth", "serial"] as const)(
    "stops a B1 print during its %s packet interval when disconnected", async transport => {
      const wire = await openPrinter("B1", makeBleDevice(), transport);
      wire.client.setPacketInterval(50);
      const result = outcome(single());
      await vi.advanceTimersByTimeAsync(280);
      const before = [...wire.commands];
      expect(before).toContain(Tx.SetPageSize);
      const closing = disconnect();
      await vi.advanceTimersByTimeAsync(2500);
      await closing;
      expect(wire.commands).toEqual(before);
      expect(await result).toMatchObject({ name: "PrintDisconnectedError" });
      expect(get(connectionState)).toBe("disconnected");
      expectIdle(wire.client);
      expect(vi.getTimerCount()).toBe(0);
    },
  );

  it.each(["bluetooth", "serial"] as const)(
    "blocks queued and late-resolving %s packets after disconnect", async transport => {
      const wire = await openPrinter("B1", makeBleDevice(), transport);
      const held = holdWrite();
      wire.nativePageEnd.mockImplementationOnce(() => held.promise);
      const result = outcome(single());
      await vi.advanceTimersByTimeAsync(100);
      expect(wire.nativePageEnd).toHaveBeenCalledOnce();
      const before = [...wire.commands];
      const queued = wire.client.protocol
        .send(PacketGenerator.heartbeat(HeartbeatType.Basic))
        .then(() => undefined, error => error);
      await vi.advanceTimersByTimeAsync(0);
      await disconnect();
      held.release();
      wire.reply(Rx.In_PageEnd, [1], 1);
      await vi.advanceTimersByTimeAsync(2500);
      expect(wire.commands).toEqual(before);
      expect(await result).toMatchObject({ name: "PrintDisconnectedError" });
      expect(await queued).toBeInstanceOf(Error);
      expectIdle(wire.client);
      expect(vi.getTimerCount()).toBe(0);
    },
  );
});

describe("AD07 bounded page writes before status polling", () => {
  beforeEach(() => { vi.useFakeTimers(); });
  afterEach(() => { vi.useRealTimers(); });

  const stageResponse: Record<"PrintStart" | "SetPageSize" | "PageEnd", Rx> = {
    PrintStart: Rx.In_PrintStart,
    SetPageSize: Rx.In_SetPageSize,
    PageEnd: Rx.In_PageEnd,
  };

  it.each([
    ["PrintStart", "disconnect"],
    ["PrintStart", "cancel"],
    ["PrintStart", "timeout"],
    ["SetPageSize", "disconnect"],
    ["SetPageSize", "cancel"],
    ["SetPageSize", "timeout"],
    ["PageEnd", "disconnect"],
    ["PageEnd", "cancel"],
    ["PageEnd", "timeout"],
  ] as const)("settles %s on %s and drops its late write", async (stage, cause) => {
    const wire = await openPrinter("B1", makeBleDevice(), "bluetooth");
    const listeners = wire.client.listenerCount("disconnect");
    const held = holdWrite();
    const endEvents = vi.fn();
    wire.client.on("printend", endEvents);
    wire.onEnd.mockImplementation(() => wire.reply(Rx.In_PrintEnd, [1]));
    const hook = stage === "PrintStart"
      ? wire.nativePrintStart
      : stage === "SetPageSize"
        ? wire.nativeSetPageSize
        : wire.nativePageEnd;
    hook.mockImplementationOnce(() => held.promise);

    const settled = vi.fn();
    const task = outcome(single()).then(settled);
    await vi.advanceTimersByTimeAsync(100);
    expect(hook).toHaveBeenCalledOnce();
    expect(wire.commands).toContain(Tx[stage]);
    const before = [...wire.commands];

    if (cause === "disconnect") wire.ble.unplug();
    else if (cause === "cancel") cancelPrint();
    await vi.advanceTimersByTimeAsync(120_000);

    expect(settled).toHaveBeenCalledOnce();
    const error = settled.mock.calls[0][0];
    if (cause === "disconnect") expect(error).toMatchObject({ name: "PrintDisconnectedError" });
    else if (cause === "cancel") expect(error).toMatchObject({ name: "PrintCancelledError" });
    else expect(error.message).toMatch(/timeout/i);
    expect(get(printState)).toBe("idle");
    expect(wire.commands.slice(before.length)).toEqual([]);
    expect(wire.onEnd).not.toHaveBeenCalled();
    expect(endEvents).not.toHaveBeenCalled();
    expect(wire.tasks).toHaveBeenCalledOnce();
    expect(wire.client.listenerCount("disconnect")).toBeLessThanOrEqual(listeners);

    if (cause === "disconnect") {
      expect(get(connectionState)).toBe("disconnected");
    } else {
      expect(get(printError)).toMatch(/check the paper/i);
      expect(get(printError)).toMatch(/reconnect/i);
      await expect(single()).rejects.toThrow(/reconnect/i);
    }
    if (cause === "cancel") {
      const notice = get(printCancelNotice);
      expect(notice).toMatch(/Submitted 0 of 1 copies/);
      if (stage !== "PrintStart") {
        expect(notice).toMatch(/1 more may have reached the printer/);
      }
    }

    held.release();
    wire.reply(stageResponse[stage], [1], 1);
    await vi.advanceTimersByTimeAsync(3_000);
    await task;
    expect(settled).toHaveBeenCalledOnce();
    expect(wire.commands).toEqual(before);
    expect(wire.onEnd).not.toHaveBeenCalled();
    expect(endEvents).not.toHaveBeenCalled();
    expect(get(printState)).toBe("idle");
    expect(wire.tasks).toHaveBeenCalledOnce();
    expect(wire.client.listenerCount("disconnect")).toBeLessThanOrEqual(listeners);
    expectIdle(wire.client);
    expect(vi.getTimerCount()).toBe(0);
  });

  it.each(["B1", "D110", "D110M_V4", "H1S"] as const)(
    "%s frees the UI after an unplug with its PageEnd write still pending",
    async name => {
      const wire = await openPrinter();
      const held = holdWrite();
      wire.nativePageEnd.mockImplementationOnce(() => held.promise);
      const settles = vi.fn();
      const task = outcome(printLabel(canvasJson, labelProps("top"), { printTaskName: name }))
        .then(settles);
      await vi.advanceTimersByTimeAsync(100);
      expect(wire.nativePageEnd).toHaveBeenCalledOnce();
      expect(wire.commands).not.toContain(Tx.PrintStatus);
      const commandsBefore = [...wire.commands];
      wire.ble.unplug();
      await vi.advanceTimersByTimeAsync(120_000);
      const stalled = {
        connection: get(connectionState),
        task: get(printState),
        reconnectCount: wire.ble.connectImpl.mock.calls.length,
        settlements: settles.mock.calls.length,
        extraWire: wire.commands.slice(commandsBefore.length),
      };
      expect(stalled).toEqual({
        connection: "disconnected",
        task: "idle",
        reconnectCount: 1,
        settlements: 1,
        extraWire: [],
      });
      expect(settles.mock.calls[0][0]).toMatchObject({ name: "PrintDisconnectedError" });

      held.release();
      wire.reply(Rx.In_PageEnd, [1], 1);
      await vi.advanceTimersByTimeAsync(3_000);
      await task;
      expect(wire.commands).toEqual(commandsBefore);
      expect(wire.onEnd).not.toHaveBeenCalled();
      expect(settles).toHaveBeenCalledOnce();
      expect(get(printState)).toBe("idle");
    },
  );

  it.each(["disconnect", "cancel", "timeout"] as const)(
    "bounds the D110M_V4 one-way preamble before SetPageSize on %s",
    async cause => {
      const wire = await openPrinter("D110M_V4", makeBleDevice(), "bluetooth");
      const held = holdWrite();
      wire.onHeartbeat.mockImplementationOnce(() => held.promise);
      wire.onEnd.mockImplementationOnce(() => wire.reply(Rx.In_PrintEnd, [1]));
      const settled = vi.fn();
      const task = outcome(single()).then(settled);
      await vi.advanceTimersByTimeAsync(100);
      expect(wire.onHeartbeat).toHaveBeenCalledOnce();
      expect(wire.commands).not.toContain(Tx.SetPageSize);
      expect(wire.commands).not.toContain(Tx.PageEnd);
      const before = [...wire.commands];

      if (cause === "disconnect") wire.ble.unplug();
      else if (cause === "cancel") cancelPrint();
      await vi.advanceTimersByTimeAsync(120_000);
      expect(settled).toHaveBeenCalledOnce();
      const error = settled.mock.calls[0][0];
      if (cause === "disconnect") expect(error).toMatchObject({ name: "PrintDisconnectedError" });
      else if (cause === "cancel") expect(error).toMatchObject({ name: "PrintCancelledError" });
      else expect(error.message).toMatch(/timeout/i);
      expect(get(printState)).toBe("idle");
      expect(wire.commands.slice(before.length)).toEqual([]);
      expect(wire.onEnd).not.toHaveBeenCalled();

      held.release();
      await vi.advanceTimersByTimeAsync(3_000);
      await task;
      expect(wire.commands).toEqual(before);
      expect(wire.onEnd).not.toHaveBeenCalled();
      expect(wire.tasks).toHaveBeenCalledOnce();
      expect(settled).toHaveBeenCalledOnce();
      expectIdle(wire.client);
    },
  );

  it.each(["cancel", "disconnect"] as const)(
    "blocks a queued page packet and cleanup end from writing after %s releases the SDK lock",
    async cause => {
      const wire = await openPrinter("B1", makeBleDevice(), "bluetooth");
      const lockOwner = holdWrite();
      wire.onHeartbeat.mockImplementationOnce(() => lockOwner.promise);
      let otherSend: Promise<void> | undefined;
      wire.onEnd.mockImplementation(() => wire.reply(Rx.In_PrintEnd, [1]));
      wire.client.on("packetsent", ({ packet }) => {
        if (packet.command === Tx.PageStart) {
          // Claim the SDK mutex ahead of the next page packet.
          otherSend = wire.client.sendRaw(PacketGenerator.heartbeat(HeartbeatType.Basic).toBytes());
        }
      });
      const settled = vi.fn();
      const task = outcome(single()).then(settled);
      await vi.advanceTimersByTimeAsync(100);
      expect(wire.onHeartbeat).toHaveBeenCalledOnce();
      expect(wire.commands).toContain(Tx.PageStart);
      expect(wire.commands).not.toContain(Tx.SetPageSize);
      const before = [...wire.commands];

      if (cause === "cancel") cancelPrint();
      else wire.ble.unplug();
      await vi.advanceTimersByTimeAsync(120_000);
      expect(settled).toHaveBeenCalledOnce();
      expect(settled.mock.calls[0][0]).toMatchObject(
        cause === "cancel" ? { name: "PrintCancelledError" } : { name: "PrintDisconnectedError" },
      );
      expect(get(printState)).toBe("idle");
      expect(wire.commands).toEqual(before);

      lockOwner.release();
      await vi.advanceTimersByTimeAsync(60_000);
      await otherSend;
      expect(wire.commands).toEqual(before);
      expect(wire.onEnd).not.toHaveBeenCalled();
      expect(wire.tasks).toHaveBeenCalledOnce();
      expect(settled).toHaveBeenCalledOnce();
      expectIdle(wire.client);
    },
  );

  it("does not cut off a valid slow page whose packets each finish within their own bound", async () => {
    const wire = await openPrinter("B1", makeBleDevice(), "bluetooth");
    wire.onEnd.mockImplementation(() => wire.reply(Rx.In_PrintEnd, [1]));
    wire.client.on("packetsent", ({ packet }) => {
      if (packet.command === Tx.PrintStart) wire.client.setPacketInterval(12_000);
      if (packet.command === Tx.PageEnd) wire.client.setPacketInterval(0);
    });
    const done = vi.fn();
    const job = outcome(single()).then(done);
    await vi.advanceTimersByTimeAsync(80_000);
    expect(done).toHaveBeenCalledWith(undefined);
    expect(wire.commands).toContain(Tx.SetPageSize);
    expect(wire.commands).toContain(Tx.PageEnd);
    expect(wire.onEnd).toHaveBeenCalledOnce();
    expectIdle(wire.client);
  });
});

describe("AD07 D110M_V4 end cleanup keeps the settled PrintEnd fact", () => {
  beforeEach(() => { vi.useFakeTimers(); });
  afterEach(() => { vi.useRealTimers(); });

  it.each([1, 0])(
    "keeps the %i end result and blocks late trailing side effects after the cleanup deadline",
    async value => {
      const wire = await openPrinter("D110M_V4", makeBleDevice(), "bluetooth");
      const held = holdWrite();
      const endEvents = vi.fn();
      const rfid = vi.spyOn(wire.client, "fetchRfidInfo").mockResolvedValue({});
      const heartbeat = vi.spyOn(wire.client, "startHeartbeat");
      wire.client.on("printend", endEvents);
      wire.onEnd.mockImplementationOnce(() => {
        wire.reply(Rx.In_PrintEnd, [value]);
        wire.onHeartbeat.mockImplementationOnce(() => held.promise);
      });
      const observed = vi.fn();
      const task = outcome(single()).then(observed);
      await vi.advanceTimersByTimeAsync(31_000);
      expect(observed).toHaveBeenCalledOnce();
      const diagnostic = observed.mock.calls[0][0];
      expect(get(printState)).toBe("idle");
      if (value === 1) {
        expect(diagnostic.message).toMatch(/confirmed the end.*cleanup failed/i);
      } else {
        expect(diagnostic.message).toMatch(/printer rejected.*cleanup failed/i);
        expect(diagnostic.message).toMatch(/check the paper/i);
      }
      expect(diagnostic.message).not.toMatch(/did not confirm/i);
      expect(get(printError)).toContain(diagnostic.message);
      expect(endEvents).not.toHaveBeenCalled();
      expect(rfid).not.toHaveBeenCalled();
      expect(heartbeat).not.toHaveBeenCalled();
      const retryError = await outcome(single());
      expect(retryError).toBeInstanceOf(Error);
      const retryMessage = retryError instanceof Error ? retryError.message : "";
      expect(retryMessage).toMatch(/reconnect/i);
      expect(retryMessage).not.toMatch(/did not confirm/i);
      expect(wire.tasks).toHaveBeenCalledOnce();
      expect(wire.onEnd).toHaveBeenCalledOnce();
      const afterDeadline = [...wire.commands];

      held.release();
      await vi.advanceTimersByTimeAsync(2_000);
      await task;
      expect(observed).toHaveBeenCalledOnce();
      expect(endEvents).not.toHaveBeenCalled();
      expect(rfid).not.toHaveBeenCalled();
      expect(heartbeat).not.toHaveBeenCalled();
      expect(wire.commands).toEqual(afterDeadline);
      expect(wire.tasks).toHaveBeenCalledOnce();
      expect(wire.onEnd).toHaveBeenCalledOnce();
      expect(get(printState)).toBe("idle");
      expectIdle(wire.client);
      expect(vi.getTimerCount()).toBe(0);
    },
  );

  it("still emits the normal printend event and its RFID read after a confirmed end", async () => {
    const wire = await openPrinter("D110M_V4", makeBleDevice(), "bluetooth");
    const endEvents = vi.fn();
    const rfid = vi.spyOn(wire.client, "fetchRfidInfo").mockResolvedValue({});
    wire.client.on("printend", endEvents);
    wire.onEnd.mockImplementationOnce(() => wire.reply(Rx.In_PrintEnd, [1]));
    const result = outcome(single());
    await vi.advanceTimersByTimeAsync(100);
    expect(await result).toBeUndefined();
    expect(endEvents).toHaveBeenCalledOnce();
    expect(rfid).toHaveBeenCalledOnce();
    expect(get(printError)).toBe("");
    expectIdle(wire.client);
  });
});

describe("0.50.1 SDK exchange timing", () => {
  beforeEach(() => { vi.useFakeTimers(); });
  afterEach(() => { vi.useRealTimers(); });

  it("stale PageEnd success before actual write must not mask refusal", async () => {
    const wire = await openPrinter("B1");
    wire.client.setPacketInterval(50);
    wire.onPageEnd.mockImplementation(id => wire.reply(id, [0]));
    const result = wire.client.protocol.pageEnd().catch(error => error.message);
    wire.reply(Rx.In_PageEnd, [1], 20);
    await vi.advanceTimersByTimeAsync(1100);
    expect(wire.commands).toEqual([Tx.PageEnd]);
    expect(await result).toBe(false);
    expect(vi.getTimerCount()).toBe(0);
  });

  it("500ms pacing must not consume heartbeat timeout", async () => {
    const wire = await openPrinter("B1", makeBleDevice(), "bluetooth", {}, {
      suppressReply: packet => packet.command === Tx.Heartbeat,
    });
    wire.client.setPacketInterval(500);
    wire.onHeartbeat.mockImplementation(() =>
      wire.reply(Rx.In_HeartbeatAdvanced1, [0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 87, 0, 1], 1));
    const result = wire.client.protocol.heartbeat().catch(error => error.message);
    await vi.advanceTimersByTimeAsync(1100);
    expect(wire.commands).toEqual([Tx.Heartbeat]);
    expect(await result).toMatchObject({ batteryPercents: 87 });
    expect(vi.getTimerCount()).toBe(0);
  });

  it("keeps L2B page reply timeout after its packet interval", async () => {
    const wire = await openPrinter("B21_L2B");
    vi.spyOn(wire.client, "startHeartbeat").mockImplementation(() => {});
    wire.onEnd.mockImplementation(() => wire.reply(Rx.In_PrintEnd, [1]));
    wire.client.on("packetsent", ({ packet }) => {
      if (packet.command === Tx.SetPageSize) wire.client.setPacketInterval(1100);
      if (packet.command === Tx.PageEnd) wire.client.setPacketInterval(0);
    });
    const result = outcome(single());
    await vi.advanceTimersByTimeAsync(10_000);
    expect(await result).toBeUndefined();
    expect(wire.commands).toContain(Tx.PageEnd);
    expect(wire.onPageEnd).toHaveBeenCalled();
    expectIdle(wire.client);
    expect(vi.getTimerCount()).toBe(0);
  });

  it("clears an active exchange wait immediately when the session disconnects", async () => {
    const wire = await openPrinter("B1", makeBleDevice(), "bluetooth", {}, {
      suppressReply: packet => packet.command === Tx.Heartbeat,
    });
    wire.client.setPacketInterval(0);
    wire.onHeartbeat.mockImplementation(() => {});
    const result = wire.client.protocol.heartbeat().then(() => undefined, error => error);
    await vi.advanceTimersByTimeAsync(10);
    expect(wire.onHeartbeat).toHaveBeenCalledOnce();
    expect(wire.client.listenerCount("packetreceived")).toBe(2);
    await disconnect();
    await vi.advanceTimersByTimeAsync(0);
    expect(await result).toMatchObject({ name: "PrintDisconnectedError" });
    expect(wire.client.listenerCount("packetreceived")).toBe(0);
    expectIdle(wire.client);
    expect(vi.getTimerCount()).toBe(0);
  });
});

describe("AD07 status task lifecycle on real SDK transports", () => {
  beforeEach(() => { vi.useFakeTimers(); });
  afterEach(() => { vi.useRealTimers(); });

  it.each(["B1", "D110", "D110M_V4", "H1S"] as const)(
    "%s confirms cumulative copies after each row and again before PrintEnd",
    async task => {
      const wire = await openPrinter("B1", makeBleDevice(), "bluetooth", {}, {
        suppressReply: packet => packet.command === Tx.PrintStatus,
      });
      const seen: string[] = [];
      const counts = [1, 3, 4, 6, 5];
      const quantities: number[] = [];
      wire.client.on("packetsent", ({ packet }) => {
        const data = packet.data;
        if (packet.command === Tx.SetPageSize && task !== "D110") quantities.push(data[4] * 256 + data[5]);
        if (packet.command === Tx.PrintQuantity) quantities.push(data[0] * 256 + data[1]);
        if (packet.command === Tx.PageEnd) seen.push("page");
        if (packet.command === Tx.PrintStatus) {
          const page = counts.shift()!;
          seen.push("status:" + page);
          wire.reply(Rx.In_PrintStatus, [0, page, 100, 100]);
        }
        if (packet.command === Tx.PrintEnd) seen.push("end");
      });
      wire.onEnd.mockImplementationOnce(() => wire.reply(Rx.In_PrintEnd, [1]));
      const result = outcome(printBatch(canvasJson, labelProps("top"),
        [2, 0, 3].map((quantity, i) => ({ sourceRow: i + 1, values: {}, times: quantity, quantity })),
        { printTaskName: task }));
      await vi.advanceTimersByTimeAsync(1500);
      expect(await result).toBeUndefined();
      expect(quantities).toEqual([2, 3]);
      expect(seen).toEqual(["page", "status:1", "status:3", "page", "status:4", "status:6", "status:5", "end"]);
      expect(wire.tasks).toHaveBeenCalledTimes(1);
      expect(wire.tasks.mock.calls[0][0]).toBe(task);
      expect(wire.onEnd).toHaveBeenCalledOnce();
      expectIdle(wire.client);
    },
  );

  it("publishes send reset before printing, and 100 only after both polls and the end reply", async () => {
    const wire = await openPrinter("B1", makeBleDevice(), "serial", {}, {
      suppressReply: packet => packet.command === Tx.PrintStatus,
    });
    const updates: string[] = [];
    const detach = [
      printProgress.subscribe(n => updates.push("page:" + n)),
      printSendProgress.subscribe(n => updates.push("send:" + n)),
      printState.subscribe(n => updates.push("state:" + n)),
    ];
    try {
      const result = outcome(single());
      await vi.advanceTimersByTimeAsync(100);
      expect(updates.join(",")).toContain("send:0,state:printing");
      for (const page of [0, 1, 2]) {
        wire.reply(Rx.In_PrintStatus, [0, page, 100, 100]);
        await vi.advanceTimersByTimeAsync(250);
        expect(updates).not.toContain("page:100");
      }
      expect(wire.onEnd).toHaveBeenCalledOnce();
      wire.reply(Rx.In_PrintEnd, [1]);
      await vi.advanceTimersByTimeAsync(50);
      expect(await result).toBeUndefined();
      expect(updates.slice(-3)).toEqual(["page:100", "state:idle", "page:0"]);
      expectIdle(wire.client);
    } finally {
      detach.forEach(unsubscribe => unsubscribe());
    }
  });

  it.each(["timeout", "cancel", "disconnect"] as const)(
    "settles %s during a pending native status write and drops queued work after release",
    async cause => {
      const held = holdWrite();
      const wire = await openPrinter("B1", makeBleDevice(), "bluetooth", {}, {
        suppressReply: packet => packet.command === Tx.PrintStatus,
        onStatusWrite: () => held.promise,
      });
      const listeners = wire.client.listenerCount("disconnect");
      const settled = vi.fn();
      const job = outcome(single()).then(settled);
      await vi.advanceTimersByTimeAsync(100);
      expect(wire.commands.at(-1)).toBe(Tx.PrintStatus);
      if (cause === "cancel") cancelPrint();
      if (cause === "disconnect") wire.ble.unplug();
      await vi.advanceTimersByTimeAsync(67_000);
      expect(settled).toHaveBeenCalledOnce();
      await job;
      const error = settled.mock.calls[0][0];
      if (cause === "timeout") expect(error.message).toMatch(/Timeout waiting print status/);
      else expect(error.name).toBe(cause === "cancel" ? "PrintCancelledError" : "PrintDisconnectedError");
      expectIdle(wire.client);
      expect(wire.client.listenerCount("disconnect")).toBeLessThanOrEqual(listeners);
      if (cause !== "disconnect") {
        await expect(single()).rejects.toThrow(/reconnect/i);
      }
      held.release();
      await vi.advanceTimersByTimeAsync(2_000);
      expect(wire.commands.filter(cmd => cmd === Tx.PrintStatus)).toHaveLength(1);
      expect(wire.commands.filter(cmd => cmd === Tx.PageEnd)).toHaveLength(1);
      expect(wire.onEnd).not.toHaveBeenCalled();
      expect(wire.tasks).toHaveBeenCalledOnce();
    },
  );
});


describe("AD07 Sol combined interruption", () => {
  beforeEach(() => { vi.useFakeTimers(); });
  afterEach(() => { vi.useRealTimers(); });

  it.each(["B1", "D110", "D110M_V4", "H1S"] as const)("retires blocked %s promptly when unplug follows cancel", async name => {
    const a = await openPrinter();
    const held = holdWrite(), done = vi.fn();
    a.nativePageEnd.mockImplementationOnce(() => held.promise);
    void outcome(printLabel(canvasJson, labelProps("top"), {printTaskName:name})).then(done);
    await vi.advanceTimersByTimeAsync(100);
    expect(a.nativePageEnd).toHaveBeenCalledOnce();
    const sent = a.commands.slice();
    cancelPrint();
    expect(get(printCancelNotice)).toMatch(/Submitted 0 of 1 copies.*1 more may have reached/);
    a.ble.unplug();
    await vi.advanceTimersByTimeAsync(1_000);
    const promptly = {state:get(printState), connection:get(connectionState), done:done.mock.calls.length};
    await vi.advanceTimersByTimeAsync(60_000);
    const retired = {state:get(printState), done:done.mock.calls.length, error:done.mock.calls[0]?.[0]?.name};
    expect(retired).toEqual({state:"idle", done:1, error:"PrintCancelledError"});
    expect(get(printCancelNotice)).toMatch(/Submitted 0 of 1 copies.*1 more may have reached/);
    held.release();
    await vi.advanceTimersByTimeAsync(1_000);
    expect(a.commands).toEqual(sent);
    expect(promptly).toMatchObject({state:"idle",connection:"disconnected",done:1});
    expectIdle(a.client);
    expect(vi.getTimerCount()).toBe(0);
  });

  it.each(["B1", "D110M_V4"] as const)("keeps the earlier disconnect reason when cancel follows unplug (%s)", async name => {
    const a = await openPrinter();
    const held = holdWrite(), done = vi.fn();
    a.nativePageEnd.mockImplementationOnce(() => held.promise);
    void outcome(printLabel(canvasJson, labelProps("top"), {printTaskName:name})).then(done);
    await vi.advanceTimersByTimeAsync(100);
    const sent = a.commands.slice();
    a.ble.unplug();
    cancelPrint();
    await vi.advanceTimersByTimeAsync(1_000);
    expect(done).toHaveBeenCalledOnce();
    expect(done.mock.calls[0][0]).toMatchObject({name:"PrintDisconnectedError"});
    expect(get(printState)).toBe("idle");
    expect(get(connectionState)).toBe("disconnected");
    expect(get(printCancelNotice)).toBe("");
    held.release();
    await vi.advanceTimersByTimeAsync(1_000);
    expect(a.commands).toEqual(sent);
    expectIdle(a.client);
  });

  it("retires a cancelled D110M_V4 one-way preamble promptly when unplug follows", async () => {
    const a = await openPrinter("D110M_V4");
    const held = holdWrite(), done = vi.fn();
    a.onHeartbeat.mockImplementationOnce(() => held.promise);
    a.onEnd.mockImplementation(() => a.reply(Rx.In_PrintEnd, [1]));
    void outcome(single()).then(done);
    await vi.advanceTimersByTimeAsync(100);
    expect(a.onHeartbeat).toHaveBeenCalledOnce();
    expect(a.commands).not.toContain(Tx.SetPageSize);
    const sent = a.commands.slice();
    cancelPrint();
    a.ble.unplug();
    await vi.advanceTimersByTimeAsync(1_000);
    expect(done).toHaveBeenCalledOnce();
    expect(done.mock.calls[0][0]).toMatchObject({name:"PrintCancelledError"});
    expect(get(printState)).toBe("idle");
    expect(get(connectionState)).toBe("disconnected");
    expect(get(printCancelNotice)).toMatch(/Submitted 0 of 1 copies.*1 more may have reached/);
    held.release();
    await vi.advanceTimersByTimeAsync(1_000);
    expect(a.commands).toEqual(sent);
    expect(a.onEnd).not.toHaveBeenCalled();
    expectIdle(a.client);
    expect(vi.getTimerCount()).toBe(0);
  });

  it("retires a cancelled cleanup end promptly when unplug follows and keeps the cancellation reason", async () => {
    const a = await openPrinter();
    const held = holdWrite(), done = vi.fn();
    a.onEnd.mockImplementationOnce(() => held.promise);
    void outcome(single()).then(done);
    await vi.advanceTimersByTimeAsync(500);
    expect(a.onEnd).toHaveBeenCalledOnce();
    const sent = a.commands.slice();
    cancelPrint();
    expect(get(printCancelNotice)).toMatch(/Submitted 1 of 1 copies/);
    a.ble.unplug();
    await vi.advanceTimersByTimeAsync(1_000);
    expect(done).toHaveBeenCalledOnce();
    expect(done.mock.calls[0][0]).toMatchObject({name:"PrintCancelledError"});
    expect(get(printState)).toBe("idle");
    expect(get(connectionState)).toBe("disconnected");
    held.release();
    await vi.advanceTimersByTimeAsync(1_000);
    expect(a.commands).toEqual(sent);
    expect(get(printCancelNotice)).toMatch(/Submitted 1 of 1 copies/);
    expectIdle(a.client);
    expect(vi.getTimerCount()).toBe(0);
  });

  it("allows a fresh connection while the cancelled old write is still pending", async () => {
    const old = await openPrinter();
    const held = holdWrite(), done = vi.fn();
    old.nativePageEnd.mockImplementationOnce(() => held.promise);
    void outcome(single()).then(done);
    await vi.advanceTimersByTimeAsync(100);
    cancelPrint();
    old.ble.unplug();
    await vi.advanceTimersByTimeAsync(1_000);
    expect(done).toHaveBeenCalledOnce();
    expect(get(printState)).toBe("idle");
    expect(get(connectionState)).toBe("disconnected");

    const fresh = await openPrinter();
    expect(get(connectionState)).toBe("connected");
    fresh.onEnd.mockImplementationOnce(() => fresh.reply(Rx.In_PrintEnd, [1]));
    const next = outcome(single());
    await vi.advanceTimersByTimeAsync(500);
    expect(await next).toBeUndefined();
    expect(get(printError)).toBe("");
    held.release();
    await vi.advanceTimersByTimeAsync(1_000);
    expect(old.onEnd).not.toHaveBeenCalled();
    expect(fresh.onEnd).toHaveBeenCalledOnce();
    expectIdle(old.client);
    expectIdle(fresh.client);
  });

  it.each([1, 0])("preserves end result %i if unplug interrupts stuck tail", async accepted => {
    const a = await openPrinter("D110M_V4");
    const held = holdWrite(), ended = vi.fn(), done = vi.fn(), entered = vi.fn();
    const rfid = vi.spyOn(a.client, "fetchRfidInfo").mockResolvedValue({});
    a.client.on("printend", ended);
    a.onEnd.mockImplementationOnce(() => {
      a.reply(Rx.In_PrintEnd,[accepted]);
      a.onHeartbeat.mockImplementationOnce(() => {
        entered();
        return held.promise;
      });
    });
    void outcome(single()).then(done);
    await vi.advanceTimersByTimeAsync(100);
    expect(entered).toHaveBeenCalledOnce();
    const sent = a.commands.slice();
    a.ble.unplug();
    await vi.advanceTimersByTimeAsync(1_000);
    expect(done).toHaveBeenCalledOnce();
    const result = done.mock.calls[0][0];
    const message = get(printError);
    const failure = get(printFailure);
    expect(failure).toEqual({
      reason: {
        code: accepted ? "end-confirmed-cleanup" : "end-rejected-cleanup",
        interruption: "disconnected",
      },
    });
    const zh = printFailureText("zh_cn", failure);
    const en = printFailureText("en", failure);
    expect(zh).toContain(accepted ? "打印机已确认打印任务结束" : "打印机拒绝了结束打印任务的请求");
    expect(zh).toContain("打印过程中打印机已断开连接");
    expect(en).toContain(accepted ? "The printer confirmed the end" : "The printer rejected the request");
    expect(en).toContain("Printer disconnected during printing");
    expect(zh).not.toMatch(/The print-end cleanup|Subsequent cleanup failed/);
    held.release();
    await vi.advanceTimersByTimeAsync(1_000);
    expect(ended).not.toHaveBeenCalled();
    expect(rfid).not.toHaveBeenCalled();
    expect(a.commands).toEqual(sent);
    expect(result?.message).toMatch(accepted ? /confirmed the end/i : /rejected the request/i);
    expect(message).not.toMatch(/could not be confirmed|did not confirm the end/i);
    expect(get(printState)).toBe("idle");
    expect(get(connectionState)).toBe("disconnected");
    expectIdle(a.client);
  });

  it.each([1, 0])("keeps end result %i when cancel precedes unplug in stuck tail", async accepted => {
    const a = await openPrinter("D110M_V4");
    const held = holdWrite(), ended = vi.fn(), done = vi.fn(), entered = vi.fn();
    a.client.on("printend", ended);
    a.onEnd.mockImplementationOnce(() => {
      a.reply(Rx.In_PrintEnd, [accepted]);
      a.onHeartbeat.mockImplementationOnce(() => {
        entered();
        return held.promise;
      });
    });
    void outcome(single()).then(done);
    await vi.advanceTimersByTimeAsync(100);
    expect(entered).toHaveBeenCalledOnce();
    const sent = a.commands.slice();
    cancelPrint();
    expect(get(printCancelNotice)).toMatch(/Submitted 1 of 1 copies/);
    a.ble.unplug();
    await vi.advanceTimersByTimeAsync(1_000);
    expect(done).toHaveBeenCalledOnce();
    const result = done.mock.calls[0][0];
    const message = get(printError);
    const failure = get(printFailure);
    expect(failure).toEqual({
      reason: {
        code: accepted ? "end-confirmed-cleanup" : "end-rejected-cleanup",
        interruption: "cancelled",
      },
    });
    expect(printFailureText("zh_cn", failure)).toContain("结束打印后的清理已取消");
    expect(printFailureText("en", failure)).toContain("The print-end cleanup was cancelled");
    held.release();
    await vi.advanceTimersByTimeAsync(1_000);
    expect(ended).not.toHaveBeenCalled();
    expect(a.commands).toEqual(sent);
    expect(result?.message).toMatch(accepted ? /confirmed the end.*cleanup failed/i : /rejected the request.*cleanup failed/i);
    expect(message).not.toMatch(/could not be confirmed|did not confirm the end/i);
    expect(get(printCancelNotice)).toMatch(/Submitted 1 of 1 copies/);
    expectIdle(a.client);
  });

  it.each([1, 0])("keeps end result %i when unplug precedes cancel in stuck tail", async accepted => {
    const a = await openPrinter("D110M_V4");
    const held = holdWrite(), ended = vi.fn(), done = vi.fn(), entered = vi.fn();
    a.client.on("printend", ended);
    a.onEnd.mockImplementationOnce(() => {
      a.reply(Rx.In_PrintEnd, [accepted]);
      a.onHeartbeat.mockImplementationOnce(() => {
        entered();
        return held.promise;
      });
    });
    void outcome(single()).then(done);
    await vi.advanceTimersByTimeAsync(100);
    expect(entered).toHaveBeenCalledOnce();
    const sent = a.commands.slice();
    a.ble.unplug();
    cancelPrint();
    await vi.advanceTimersByTimeAsync(1_000);
    expect(done).toHaveBeenCalledOnce();
    const result = done.mock.calls[0][0];
    const failure = get(printFailure);
    expect(failure).toEqual({
      reason: {
        code: accepted ? "end-confirmed-cleanup" : "end-rejected-cleanup",
        interruption: "disconnected",
      },
    });
    expect(get(printCancelNotice)).toBe("");
    held.release();
    await vi.advanceTimersByTimeAsync(1_000);
    expect(ended).not.toHaveBeenCalled();
    expect(a.commands).toEqual(sent);
    expect(result?.message).toMatch(accepted ? /confirmed the end.*cleanup failed/i : /rejected the request.*cleanup failed/i);
    expectIdle(a.client);
  });

  it.each([1, 0])("keeps end result %i when cancel interrupts a stuck tail that reaches the cleanup deadline", async accepted => {
    const a = await openPrinter("D110M_V4");
    const held = holdWrite(), ended = vi.fn(), done = vi.fn(), entered = vi.fn();
    a.client.on("printend", ended);
    a.onEnd.mockImplementationOnce(() => {
      a.reply(Rx.In_PrintEnd, [accepted]);
      a.onHeartbeat.mockImplementationOnce(() => {
        entered();
        return held.promise;
      });
    });
    void outcome(single()).then(done);
    await vi.advanceTimersByTimeAsync(100);
    expect(entered).toHaveBeenCalledOnce();
    const sent = a.commands.slice();
    cancelPrint();
    await vi.advanceTimersByTimeAsync(31_000);
    expect(done).toHaveBeenCalledOnce();
    const result = done.mock.calls[0][0];
    const failure = get(printFailure);
    expect(failure).toEqual({
      reason: {
        code: accepted ? "end-confirmed-cleanup" : "end-rejected-cleanup",
        interruption: "deadline",
      },
      recovery: "reconnect",
    });
    expect(result?.message).toMatch(accepted ? /confirmed the end.*cleanup failed/i : /rejected the request.*cleanup failed/i);
    expect(get(printError)).not.toMatch(/could not be confirmed|did not confirm the end/i);
    expect(get(printCancelNotice)).toMatch(/Submitted 1 of 1 copies/);
    held.release();
    await vi.advanceTimersByTimeAsync(1_000);
    expect(ended).not.toHaveBeenCalled();
    expect(a.commands).toEqual(sent);
    expectIdle(a.client);
  });
});

describe("AD07 Sol cleanup recovery presentation", () => {
  beforeEach(() => { vi.useFakeTimers(); });
  afterEach(() => { vi.useRealTimers(); });

  it.each([1, 0])("exposes recovery in displayed diagnostics after tail times out (%i)", async accepted => {
    const a = await openPrinter("D110M_V4");
    const held = holdWrite(), done = vi.fn(), ended = vi.fn();
    const rfid = vi.spyOn(a.client, "fetchRfidInfo").mockResolvedValue({});
    a.client.on("printend", ended);
    a.onEnd.mockImplementationOnce(() => {
      a.reply(Rx.In_PrintEnd, [accepted]);
      a.onHeartbeat.mockImplementationOnce(() => held.promise);
    });
    void outcome(single()).then(done);
    await vi.advanceTimersByTimeAsync(31_000);
    expect(done).toHaveBeenCalledOnce();
    const initialFailure = get(printFailure);
    const initialCn = printFailureText("zh_cn", initialFailure);
    const initialEn = printFailureText("en", initialFailure);
    expect(initialFailure).toEqual({
      reason: {
        code: accepted ? "end-confirmed-cleanup" : "end-rejected-cleanup",
        interruption: "deadline",
      },
      recovery: "reconnect",
    });
    const sent = a.commands.slice();
    const retry = await outcome(single());
    const retryFailure = get(printFailure);
    const retryCn = printFailureText("zh_cn", retryFailure);
    const retryEn = printFailureText("en", retryFailure);
    held.release();
    await vi.advanceTimersByTimeAsync(1_000);
    expect(a.commands).toEqual(sent);
    for (const text of [initialCn, retryCn]) {
      expect(text).toMatch(/重连|重新连接/);
      expect(text).toContain("结束打印后的清理未在时限内完成");
      expect(text).not.toMatch(/The print-end cleanup|Subsequent cleanup failed/);
      expect(text.match(/重连/g)).toHaveLength(1);
    }
    for (const text of [initialEn, retryEn]) {
      expect(text).toMatch(/reconnect/i);
      expect(text).toContain("The print-end cleanup did not finish before the deadline.");
      expect(text.match(/Disconnect and reconnect/g)).toHaveLength(1);
    }
    expect(retryCn).toContain(accepted ? "打印机已确认打印任务结束" : "打印机拒绝了结束打印任务的请求");
    expect(retryEn).toContain(accepted ? "The printer confirmed the end" : "The printer rejected the request");
    expect(retry?.message).toMatch(/reconnect/);
    expect(retry?.message).not.toMatch(/did not confirm the end/i);
    expect(ended).not.toHaveBeenCalled();
    expect(rfid).not.toHaveBeenCalled();
    expect(a.onEnd).toHaveBeenCalledOnce();
    expectIdle(a.client);
  });
});

describe("AD07 D110M_V4 multi-fault recovery keeps the known end result", () => {
  beforeEach(() => { vi.useFakeTimers(); });
  afterEach(() => { vi.useRealTimers(); });

  it.each([
    [1, "page-write", "unplug"],
    [0, "page-write", "unplug"],
    [1, "cancel", "unplug"],
    [0, "cancel", "unplug"],
    [1, "page-write", "timeout"],
    [0, "page-write", "timeout"],
  ] as const)("preserves end %i, first error, cleanup interruption and recovery after %s then %s", async (accepted, first, tail) => {
    const wire = await openPrinter("D110M_V4");
    const blockedTail = holdWrite();
    const observedTail = vi.fn();
    const ended = vi.fn();
    const completed = vi.fn();
    wire.client.on("printend", ended);
    wire.nativePageEnd.mockImplementationOnce(() => {
      if (first === "cancel") cancelPrint();
      else throw new Error("Primary page write failed");
    });
    wire.onEnd.mockImplementationOnce(() => {
      wire.reply(Rx.In_PrintEnd, [accepted]);
      wire.onHeartbeat.mockImplementationOnce(() => {
        observedTail();
        return blockedTail.promise;
      });
    });
    void outcome(single()).then(completed);
    await vi.advanceTimersByTimeAsync(100);
    expect(observedTail).toHaveBeenCalledOnce();
    const sent = wire.commands.slice();

    if (tail === "unplug") wire.ble.unplug();
    await vi.advanceTimersByTimeAsync(tail === "unplug" ? 1_000 : 31_000);
    const raw = get(printError);
    const failure = get(printFailure);
    const cn = printFailureText("zh_cn", failure);
    const en = printFailureText("en", failure);
    const interruption = tail === "timeout" ? "deadline" : first === "cancel" ? "cancelled" : "disconnected";
    const cleanupEn = interruption === "deadline"
      ? "The print-end cleanup did not finish before the deadline."
      : interruption === "cancelled"
        ? "The print-end cleanup was cancelled."
        : "Printer disconnected during printing";
    const cleanupCn = interruption === "deadline"
      ? "结束打印后的清理未在时限内完成"
      : interruption === "cancelled"
        ? "结束打印后的清理已取消"
        : "打印过程中打印机已断开连接";
    const endEn = accepted
      ? "The printer confirmed the end of the print task."
      : "The printer rejected the request to end the print task.";
    const endCn = accepted
      ? "打印机已确认打印任务结束"
      : "打印机拒绝了结束打印任务的请求";

    expect(completed).toHaveBeenCalledOnce();
    const returned = completed.mock.calls[0][0];
    if (first === "cancel") {
      expect(returned).toMatchObject({ name: "PrintCancelledError" });
      expect(returned?.message).toMatch(/cancelled/i);
    } else {
      expect(returned?.message).toMatch(/Primary page write failed/);
    }
    expect(failure).toEqual({
      ...(first === "cancel"
        ? { reason: { code: "cancelled" } }
        : { detail: "Primary page write failed" }),
      next: {
        reason: {
          code: accepted ? "end-confirmed-cleanup" : "end-rejected-cleanup",
          interruption,
        },
        recovery: accepted ? "check-paper-reconnect" : "reconnect",
      },
    });
    expect(raw).toContain(first === "cancel" ? "Print cancelled" : "Primary page write failed");
    expect(raw).toContain(endEn);
    expect(raw).toContain(cleanupEn);
    expect(en).toContain(first === "cancel" ? "Print cancelled." : "Primary page write failed");
    expect(cn).toContain(first === "cancel" ? "已取消打印" : "Primary page write failed");
    expect(en).toContain(endEn);
    expect(cn).toContain(endCn);
    expect(en).toContain(cleanupEn);
    expect(cn).toContain(cleanupCn);
    expect(en).not.toMatch(/previous print could not be confirmed/i);
    expect(cn).not.toMatch(/无法确认上一次打印/);
    expect(en).not.toMatch(/did not confirm the end/i);
    expect(cn).not.toMatch(/未确认打印任务结束/);
    expect(en.match(/Check the paper/g)).toHaveLength(1);
    expect(cn.match(/核对纸面/g)).toHaveLength(1);
    expect(en.match(/Disconnect and reconnect the printer/g)).toHaveLength(1);
    expect(cn.match(/断开并重连打印机/g)).toHaveLength(1);
    expect(raw.match(/Check the paper/g)).toHaveLength(1);
    expect(raw.match(/Disconnect and reconnect the printer/g)).toHaveLength(1);
    if (first === "cancel") {
      expect(get(printCancellation)).toEqual({
        submitted: 0,
        total: 1,
        pending: 1,
        checkPaper: true,
        reconnect: false,
      });
      expect(get(printCancelNotice))
        .toMatch(/Submitted 0 of 1 copies.*1 more may have reached the printer.*Check the paper before retrying/);
    }
    expect(get(printState)).toBe("idle");
    expect(wire.commands).toEqual(sent);
    expect(ended).not.toHaveBeenCalled();
    expect(wire.tasks).toHaveBeenCalledOnce();
    expect(wire.onEnd).toHaveBeenCalledOnce();

    if (tail === "timeout") {
      const retry = outcome(single());
      await vi.advanceTimersByTimeAsync(0);
      const retryError = await retry;
      expect(retryError?.message).toMatch(/reconnect/i);
      expect(retryError?.message).not.toMatch(/did not confirm/i);
      const retryEn = printFailureText("en", get(printFailure));
      const retryCn = printFailureText("zh_cn", get(printFailure));
      expect(retryEn).toContain(endEn);
      expect(retryCn).toContain(endCn);
      expect(retryEn).toContain(cleanupEn);
      expect(retryEn.match(/Check the paper/g)).toHaveLength(1);
      expect(retryEn.match(/Disconnect and reconnect the printer/g)).toHaveLength(1);
      expect(retryEn).not.toMatch(/previous print could not be confirmed/i);
      expect(retryCn).toMatch(/核对纸面/);
      expect(retryCn).toMatch(/重连/);
      expect(wire.commands).toEqual(sent);
      expect(wire.tasks).toHaveBeenCalledOnce();
      expect(wire.onEnd).toHaveBeenCalledOnce();
    }

    blockedTail.release();
    await vi.advanceTimersByTimeAsync(1_000);
    expect(completed).toHaveBeenCalledOnce();
    expect(get(printState)).toBe("idle");
    expect(wire.commands).toEqual(sent);
    expect(ended).not.toHaveBeenCalled();
    expect(wire.tasks).toHaveBeenCalledOnce();
    expect(wire.onEnd).toHaveBeenCalledOnce();
  });

  it.each([1, 0])(
    "keeps end %i and first error when the trailing cleanup write throws and leaves the connection retryable",
    async accepted => {
      const wire = await openPrinter("D110M_V4");
      const ended = vi.fn();
      wire.client.on("printend", ended);
      wire.nativePageEnd.mockImplementationOnce(() => {
        throw new Error("Primary page write failed");
      });
      wire.onEnd.mockImplementationOnce(() => {
        wire.reply(Rx.In_PrintEnd, [accepted]);
        wire.onHeartbeat.mockImplementationOnce(() => {
          throw new Error("trailing heartbeat write failed");
        });
      });
      const first = outcome(single());
      await vi.advanceTimersByTimeAsync(100);
      expect((await first)?.message).toMatch(/Primary page write failed/);
      const failure = get(printFailure);
      const raw = get(printError);
      const en = printFailureText("en", failure);
      const cn = printFailureText("zh_cn", failure);
      expect(failure).toEqual({
        detail: "Primary page write failed",
        next: {
          reason: {
            code: accepted ? "end-confirmed-cleanup" : "end-rejected-cleanup",
            detail: "trailing heartbeat write failed",
          },
          ...(accepted ? { recovery: "check-paper" } : {}),
        },
      });
      expect(raw).toContain("The printer " + (accepted ? "confirmed the end" : "rejected the request"));
      expect(raw).toContain("trailing heartbeat write failed");
      expect(en).toContain(accepted ? "The printer confirmed the end" : "The printer rejected the request");
      expect(cn).toContain(accepted ? "已确认打印任务结束" : "拒绝");
      expect(en).toContain("trailing heartbeat write failed");
      expect(en.match(/Check the paper/g)).toHaveLength(1);
      expect(cn.match(/核对纸面/g)).toHaveLength(1);
      expect(en).not.toMatch(/Disconnect and reconnect|reconnect/i);
      expect(cn).not.toMatch(/重连/);
      expect(en).not.toMatch(/previous print could not be confirmed|did not confirm the end/i);
      expect(get(printState)).toBe("idle");
      expect(ended).not.toHaveBeenCalled();
      const sent = wire.commands.slice();
      expect(wire.tasks).toHaveBeenCalledOnce();
      expectIdle(wire.client);

      wire.onEnd.mockImplementationOnce(() => wire.reply(Rx.In_PrintEnd, [1]));
      const next = outcome(single());
      await vi.advanceTimersByTimeAsync(100);
      expect(await next).toBeUndefined();
      expect(get(printError)).toBe("");
      expect(wire.commands.slice(sent.length)).toContain(Tx.PrintEnd);
      expect(wire.tasks).toHaveBeenCalledTimes(2);
      expect(ended).toHaveBeenCalledOnce();
      expectIdle(wire.client);
    },
  );

  it("keeps the unknown end state and its recovery when the cleanup end has no reply", async () => {
    const wire = await openPrinter("D110M_V4");
    const ended = vi.fn();
    wire.client.on("printend", ended);
    wire.nativePageEnd.mockImplementationOnce(() => {
      throw new Error("Primary page write failed");
    });
    wire.onEnd.mockImplementationOnce(() => {});
    const first = outcome(single());
    await vi.advanceTimersByTimeAsync(2_000);
    expect((await first)?.message).toMatch(/Primary page write failed/);
    const failure = get(printFailure);
    const raw = get(printError);
    const en = printFailureText("en", failure);
    const cn = printFailureText("zh_cn", failure);
    expect(failure).toEqual({
      detail: "Primary page write failed",
      next: {
        reason: { code: "end-unconfirmed-cause", detail: expect.any(String) },
        recovery: "check-paper-reconnect",
      },
    });
    expect(raw).toContain("The printer did not confirm the end of this print task");
    expect(raw).toContain("Primary page write failed");
    expect(en).toContain("The printer did not confirm the end of this print task");
    expect(cn).toContain("打印机未确认本次打印任务结束");
    expect(en).not.toMatch(/previous print could not be confirmed/i);
    expect(cn).not.toMatch(/无法确认上一次打印/);
    expect(en).not.toMatch(/confirmed the end of the print task|rejected the request/i);
    expect(en.match(/Check the paper/g)).toHaveLength(1);
    expect(cn.match(/核对纸面/g)).toHaveLength(1);
    expect(en.match(/Disconnect and reconnect the printer/g)).toHaveLength(1);
    expect(cn.match(/断开并重连打印机/g)).toHaveLength(1);
    const sent = wire.commands.slice();
    expect(get(printState)).toBe("idle");
    expect(ended).not.toHaveBeenCalled();
    expect(wire.tasks).toHaveBeenCalledOnce();
    expect(wire.onEnd).toHaveBeenCalledOnce();

    const retry = outcome(single());
    await vi.advanceTimersByTimeAsync(0);
    const retryError = await retry;
    expect(retryError?.message).toMatch(/reconnect/i);
    expect(wire.commands).toEqual(sent);
    expect(wire.tasks).toHaveBeenCalledOnce();
    expect(wire.onEnd).toHaveBeenCalledOnce();
    expectIdle(wire.client);
  });

  it.each([1, 0])("keeps end %i when unplug precedes cancel after the page failure", async accepted => {
    const wire = await openPrinter("D110M_V4");
    const blockedTail = holdWrite();
    const observedTail = vi.fn();
    const ended = vi.fn();
    const completed = vi.fn();
    wire.client.on("printend", ended);
    wire.nativePageEnd.mockImplementationOnce(() => {
      throw new Error("Primary page write failed");
    });
    wire.onEnd.mockImplementationOnce(() => {
      wire.reply(Rx.In_PrintEnd, [accepted]);
      wire.onHeartbeat.mockImplementationOnce(() => {
        observedTail();
        return blockedTail.promise;
      });
    });
    void outcome(single()).then(completed);
    await vi.advanceTimersByTimeAsync(100);
    expect(observedTail).toHaveBeenCalledOnce();
    const sent = wire.commands.slice();
    wire.ble.unplug();
    cancelPrint();
    await vi.advanceTimersByTimeAsync(1_000);
    expect(completed).toHaveBeenCalledOnce();
    expect(completed.mock.calls[0][0]?.message).toMatch(/Primary page write failed/);
    expect(get(printFailure)).toEqual({
      detail: "Primary page write failed",
      next: {
        reason: {
          code: accepted ? "end-confirmed-cleanup" : "end-rejected-cleanup",
          interruption: "disconnected",
        },
        recovery: accepted ? "check-paper-reconnect" : "reconnect",
      },
    });
    expect(get(printCancelNotice)).toBe("");
    const en = printFailureText("en", get(printFailure));
    const cn = printFailureText("zh_cn", get(printFailure));
    expect(en).toContain(accepted ? "The printer confirmed the end" : "The printer rejected the request");
    expect(cn).toContain(accepted ? "已确认打印任务结束" : "拒绝");
    expect(en).toContain("Printer disconnected during printing");
    expect(cn).toContain("打印过程中打印机已断开连接");
    expect(en.match(/Check the paper/g)).toHaveLength(1);
    expect(cn.match(/核对纸面/g)).toHaveLength(1);
    expect(en.match(/Disconnect and reconnect the printer/g)).toHaveLength(1);
    expect(cn.match(/断开并重连打印机/g)).toHaveLength(1);
    expect(get(printState)).toBe("idle");
    expect(wire.commands).toEqual(sent);
    expect(ended).not.toHaveBeenCalled();
    blockedTail.release();
    await vi.advanceTimersByTimeAsync(1_000);
    expect(wire.commands).toEqual(sent);
    expect(ended).not.toHaveBeenCalled();
    expectIdle(wire.client);
  });

  it("allows a fresh connection after the multi-fault session is unplugged", async () => {
    const old = await openPrinter("D110M_V4");
    const blockedTail = holdWrite();
    const observedTail = vi.fn();
    const oldEnded = vi.fn();
    const oldCompleted = vi.fn();
    old.client.on("printend", oldEnded);
    old.nativePageEnd.mockImplementationOnce(() => {
      throw new Error("Primary page write failed");
    });
    old.onEnd.mockImplementationOnce(() => {
      old.reply(Rx.In_PrintEnd, [1]);
      old.onHeartbeat.mockImplementationOnce(() => {
        observedTail();
        return blockedTail.promise;
      });
    });
    void outcome(single()).then(oldCompleted);
    await vi.advanceTimersByTimeAsync(100);
    expect(observedTail).toHaveBeenCalledOnce();
    const oldSent = old.commands.slice();
    old.ble.unplug();
    await vi.advanceTimersByTimeAsync(1_000);
    expect(oldCompleted).toHaveBeenCalledOnce();
    expect(oldCompleted.mock.calls[0][0]?.message).toMatch(/Primary page write failed/);
    expect(old.commands).toEqual(oldSent);
    expect(oldEnded).not.toHaveBeenCalled();

    const fresh = await openPrinter("D110M_V4");
    fresh.onEnd.mockImplementationOnce(() => fresh.reply(Rx.In_PrintEnd, [1]));
    const next = outcome(single());
    await vi.advanceTimersByTimeAsync(100);
    expect(await next).toBeUndefined();
    expect(get(printError)).toBe("");
    expect(old.commands).toEqual(oldSent);
    expect(oldEnded).not.toHaveBeenCalled();
    expect(fresh.tasks).toHaveBeenCalledOnce();
    expect(fresh.onEnd).toHaveBeenCalledOnce();
    blockedTail.release();
    await vi.advanceTimersByTimeAsync(1_000);
    expect(old.commands).toEqual(oldSent);
    expect(oldEnded).not.toHaveBeenCalled();
    expect(get(printState)).toBe("idle");
    expectIdle(fresh.client);
  });
});

describe("AD07 D110M_V4 quarantined status wait keeps the settled PrintEnd fact", () => {
  beforeEach(() => { vi.useFakeTimers(); });
  afterEach(() => { vi.useRealTimers(); });

  it.each([
    ["cancel", 1],
    ["cancel", 0],
    ["timeout", 1],
    ["timeout", 0],
  ] as const)(
    "%s during PrintStatus followed by end %i preserves the end fact, recovery and blocked retries",
    async (primary, value) => {
      const wire = await openPrinter("D110M_V4", makeBleDevice(), "bluetooth", {}, {
        suppressReply: packet => packet.command === Tx.PrintStatus,
      });
      const ended = vi.fn();
      wire.client.on("printend", ended);
      wire.onEnd.mockImplementationOnce(() => {
        wire.reply(Rx.In_PrintEnd, [value]);
        wire.onHeartbeat.mockImplementationOnce(() => { throw new Error("F03 tail"); });
      });
      const first = outcome(single());
      await vi.advanceTimersByTimeAsync(100);
      expect(wire.commands).toContain(Tx.PrintStatus);
      if (primary === "cancel") cancelPrint();
      await vi.advanceTimersByTimeAsync(40_000);
      const firstError = await first;
      expect(firstError).toBeInstanceOf(Error);
      if (!(firstError instanceof Error)) throw new Error("print did not fail");
      if (primary === "cancel") {
        expect(firstError).toMatchObject({ name: "PrintCancelledError" });
        expect(get(printCancellation)).toEqual({
          submitted: 1,
          total: 1,
          pending: 0,
          checkPaper: true,
          reconnect: false,
        });
        expect(get(printCancelNotice))
          .toBe("Print cancelled. Submitted 1 of 1 copies. Check the paper before retrying.");
      }

      const initialRaw = get(printError);
      const initialFailure = get(printFailure);
      const initialCn = printFailureText("zh_cn", initialFailure);
      const initialEn = printFailureText("en", initialFailure);
      const endEn = value
        ? "The printer confirmed the end of the print task."
        : "The printer rejected the request to end the print task.";
      const endCn = value ? "打印机已确认打印任务结束" : "打印机拒绝了结束打印任务的请求";
      const cleanup = {
        reason: {
          code: value ? "end-confirmed-cleanup" : "end-rejected-cleanup",
          detail: "F03 tail",
        },
        recovery: value ? "check-paper-reconnect" : "reconnect",
      };
      if (primary === "cancel") {
        expect(initialFailure).toEqual({ reason: { code: "cancelled" }, next: cleanup });
      } else {
        expect(initialFailure).toEqual({ detail: firstError.message, next: cleanup });
      }
      expect(initialRaw).toContain(firstError.message);
      expect(initialRaw).toContain(endEn);
      expect(initialRaw).toContain("Subsequent cleanup failed: F03 tail.");
      expect(initialRaw.match(/Check the paper/g)).toHaveLength(1);
      expect(initialRaw.match(/Disconnect and reconnect the printer/g)).toHaveLength(1);
      expect(initialRaw).not.toMatch(/previous print's completion could not be confirmed|did not confirm the end/i);
      expect(initialEn).toContain(endEn);
      expect(initialEn).toContain("Subsequent cleanup failed: F03 tail");
      expect(initialEn.match(/Check the paper/g)).toHaveLength(1);
      expect(initialEn.match(/Disconnect and reconnect the printer/g)).toHaveLength(1);
      expect(initialEn).not.toMatch(/previous print could not be confirmed|did not confirm the end/i);
      expect(initialCn).toContain(endCn);
      expect(initialCn).toContain("随后清理失败：F03 tail");
      expect(initialCn.match(/核对纸面/g)).toHaveLength(1);
      expect(initialCn.match(/重连/g)).toHaveLength(1);
      expect(initialCn).not.toMatch(/无法确认上一次打印|未确认打印任务结束/);
      if (primary === "cancel") expect(initialCn).toContain("已取消打印");
      else expect(initialCn).toContain(firstError.message);
      expect(get(connectionState)).toBe("connected");
      expect(ended).not.toHaveBeenCalled();
      expect(get(printState)).toBe("idle");
      expect(wire.tasks).toHaveBeenCalledOnce();
      expect(wire.onEnd).toHaveBeenCalledOnce();

      const sent = wire.commands.slice();
      const cancelNotice = get(printCancelNotice);
      for (let attempt = 0; attempt < 2; attempt++) {
        const second = outcome(single());
        await vi.advanceTimersByTimeAsync(100);
        const next = await second;
        expect(next).toBeInstanceOf(Error);
        const retryFailure = get(printFailure);
        const retryCn = printFailureText("zh_cn", retryFailure);
        const retryEn = printFailureText("en", retryFailure);
        const retryRaw = get(printError);
        expect(next?.message).toMatch(/reconnect/i);
        expect(next?.message).toContain(endEn);
        expect(next?.message).toContain("Subsequent cleanup failed: F03 tail.");
        expect(next?.message.match(/Check the paper/g)).toHaveLength(1);
        expect(next?.message.match(/Disconnect and reconnect the printer/g)).toHaveLength(1);
        expect(next?.message).not.toMatch(/previous print's completion could not be confirmed|did not confirm the end/i);
        expect(retryFailure).toEqual(cleanup);
        expect(retryRaw).toBe(next?.message);
        expect(retryEn).toContain(endEn);
        expect(retryEn).toContain("Subsequent cleanup failed: F03 tail");
        expect(retryEn.match(/Check the paper/g)).toHaveLength(1);
        expect(retryEn.match(/Disconnect and reconnect the printer/g)).toHaveLength(1);
        expect(retryEn).not.toMatch(/previous print could not be confirmed|did not confirm the end/i);
        expect(retryCn).toContain(endCn);
        expect(retryCn).toContain("随后清理失败：F03 tail");
        expect(retryCn.match(/核对纸面/g)).toHaveLength(1);
        expect(retryCn.match(/重连/g)).toHaveLength(1);
        expect(retryCn).not.toMatch(/无法确认上一次打印|未确认打印任务结束/);
        expect(wire.commands).toEqual(sent);
        expect(wire.tasks).toHaveBeenCalledOnce();
        expect(wire.onEnd).toHaveBeenCalledOnce();
        expect(get(printCancelNotice)).toBe(cancelNotice);
        expect(ended).not.toHaveBeenCalled();
        expect(get(connectionState)).toBe("connected");
        expect(get(printState)).toBe("idle");
        expectIdle(wire.client);
      }
    },
  );
});

describe("AD08 B21_V1 single-copy port", () => {
  beforeEach(() => { vi.useFakeTimers(); });
  afterEach(() => { vi.useRealTimers(); });

  it.each(["bluetooth", "serial"] as const)(
    "sends 2/0/3 once and polls only the end on %s",
    async transport => {
      const wire = await openPrinter("B21_V1", makeBleDevice(), transport);
      const ended = vi.fn();
      const times: number[] = [];
      wire.client.on("printend", ended);
      wire.onEnd.mockImplementation(() => {
        times.push(Date.now());
        wire.reply(Rx.In_PrintEnd, [times.length === 3 ? 1 : 0], 20);
      });
      const rows = [2, 0, 3].map((quantity, i) => ({ sourceRow: i + 1, values: {}, quantity, times: quantity }));
      const job = outcome(printBatch(canvasJson, labelProps("left"), rows));
      await vi.advanceTimersByTimeAsync(250);
      expect(get(printProgress)).toBe(99);
      expect(ended).not.toHaveBeenCalled();
      expect(wire.onEnd).toHaveBeenCalledOnce();
      const pages = wire.commands.slice(0, wire.commands.indexOf(Tx.PrintEnd));
      for (const command of [Tx.PageStart, Tx.SetPageSize, Tx.PageEnd]) {
        expect(pages.filter(c => c === command)).toHaveLength(5);
      }
      await vi.advanceTimersByTimeAsync(900);
      expect(await job).toBeUndefined();
      expect(times.map(t => t - times[0])).toEqual([0, 320, 640]);
      expect(wire.commands.slice(pages.length)).toEqual([Tx.PrintEnd, Tx.PrintEnd, Tx.PrintEnd]);
      expect(wire.commands).not.toContain(Tx.PrintStatus);
      expect(ended).toHaveBeenCalledOnce();
      expectIdle(wire.client);
    },
  );

  it.each([2, 255])("never treats non-boolean end byte %i as permission to poll", async value => {
    const wire = await openPrinter("B21_V1");
    wire.onEnd.mockImplementationOnce(() => wire.reply(Rx.In_PrintEnd, [value]));
    wire.onEnd.mockImplementation(() => wire.reply(Rx.In_PrintEnd, [1]));
    const job = outcome(single());
    await vi.advanceTimersByTimeAsync(1000);
    expect((await job)?.message).toMatch(/Invalid B21 PrintEnd/);
    expect(wire.onEnd).toHaveBeenCalledOnce();
    expect(wire.nativePageEnd).toHaveBeenCalledOnce();
    expect(get(printError)).toMatch(/reconnect/i);
    expectIdle(wire.client);
  });

  it.each(["cancel", "disconnect"] as const)("does not issue the next busy poll after %s", async cause => {
    const wire = await openPrinter("B21_V1");
    const ended = vi.fn();
    wire.client.on("printend", ended);
    wire.onEnd.mockImplementation(() => wire.reply(Rx.In_PrintEnd, [0]));
    const job = outcome(single());
    await vi.advanceTimersByTimeAsync(150);
    expect(get(printProgress)).toBe(99);
    const sent = wire.commands.slice();
    if (cause === "cancel") cancelPrint();
    else wire.ble.unplug();
    await vi.advanceTimersByTimeAsync(35_000);
    expect((await job)?.name).toBe(cause === "cancel" ? "PrintCancelledError" : "PrintDisconnectedError");
    expect(wire.commands).toEqual(sent);
    expect(wire.onEnd).toHaveBeenCalledOnce();
    expect(ended).not.toHaveBeenCalled();
    expectIdle(wire.client);
  });

  it.each([0, 1])("keeps the page error and makes only one cleanup exchange (reply %i)", async reply => {
    const wire = await openPrinter("B21_V1");
    const ended = vi.fn();
    wire.client.on("printend", ended);
    wire.nativePageEnd.mockImplementationOnce(() => { throw new Error("B21 page write rejected"); });
    wire.onEnd.mockImplementation(() => wire.reply(Rx.In_PrintEnd, [reply]));
    const result = outcome(batch());
    await vi.advanceTimersByTimeAsync(1500);
    expect((await result)?.message).toContain("B21 page write rejected");
    expect(wire.onEnd).toHaveBeenCalledOnce();
    expect(wire.nativePageEnd).toHaveBeenCalledOnce();
    expect(ended).not.toHaveBeenCalled();
    const cn = printFailureText("zh_cn", get(printFailure));
    expect(cn).toContain("B21 page write rejected");
    expect(cn).toMatch(/纸面/);
    expect(cn.includes("重连")).toBe(reply === 0);
    expectIdle(wire.client);
  });

  for (const stage of ["init", "size", "end"] as const) {
    it.each(["unplug", "timeout", "cancel-unplug", "cancel"] as const)(
      `bounds a pending native ${stage} write on %s and retires its continuation`,
      async cause => {
        const wire = await openPrinter("B21_V1");
        const blocked = holdWrite();
        const stageWrite = stage === "init" ? wire.nativePrintStart :
          stage === "size" ? wire.nativeSetPageSize : wire.nativePageEnd;
        stageWrite.mockImplementationOnce(() => blocked.promise);
        const settled = vi.fn(), ended = vi.fn();
        wire.client.on("printend", ended);
        void outcome(printLabel(canvasJson, labelProps("top"), { quantity: 3 })).then(settled);
        await vi.advanceTimersByTimeAsync(100);
        expect(stageWrite).toHaveBeenCalledOnce();
        const before = wire.commands.slice();
        if (cause.startsWith("cancel")) cancelPrint();
        if (cause.endsWith("unplug")) wire.ble.unplug();
        await vi.advanceTimersByTimeAsync(cause.endsWith("unplug") ? 1000 : 30_100);
        const state = get(printState);
        const count = settled.mock.calls.length;
        blocked.release();
        await vi.advanceTimersByTimeAsync(35_000);
        expect(state).toBe("idle");
        expect(count).toBe(1);
        expect(settled).toHaveBeenCalledOnce();
        const failure = settled.mock.calls[0][0];
        if (cause.startsWith("cancel")) {
          expect(failure.name).toBe("PrintCancelledError");
          expect(get(printCancellation)).toMatchObject({
            submitted: 0, total: 3, pending: stage === "init" ? 0 : 1,
          });
        } else if (cause === "timeout") {
          expect(failure.message).toMatch(/Timeout/);
          expect(printFailureText("zh_cn", get(printFailure))).toMatch(/重连/);
        } else expect(failure.name).toBe("PrintDisconnectedError");
        if (!cause.endsWith("unplug")) await expect(single()).rejects.toThrow(/reconnect/i);
        expect(wire.commands).toEqual(before);
        expect(wire.onEnd).not.toHaveBeenCalled();
        expect(ended).not.toHaveBeenCalled();
        expectIdle(wire.client);
      },
    );
  }

  it("bounds persistent busy replies by a single 30 second deadline", async () => {
    const wire = await openPrinter("B21_V1");
    const ended = vi.fn();
    const attempts: number[] = [];
    wire.client.on("printend", ended);
    wire.onEnd.mockImplementation(() => {
      attempts.push(Date.now());
      wire.reply(Rx.In_PrintEnd, [0]);
    });
    const job = outcome(single());
    await vi.advanceTimersByTimeAsync(29_900);
    expect(get(printState)).toBe("printing");
    expect(get(printProgress)).toBe(99);
    await vi.advanceTimersByTimeAsync(300);
    expect((await job)?.message).toMatch(/deadline/);
    expect(attempts.length).toBeGreaterThan(1);
    expect(attempts.every((t, i) => t - attempts[0] < 30_000 && (!i || t - attempts[i - 1] >= 300))).toBe(true);
    const sent = wire.commands.slice();
    wire.reply(Rx.In_PrintEnd, [1]);
    await vi.advanceTimersByTimeAsync(10_000);
    expect(wire.commands).toEqual(sent);
    expect(wire.nativePageEnd).toHaveBeenCalledOnce();
    expect(ended).not.toHaveBeenCalled();
    expectIdle(wire.client);
  });

  it("retains one submitted and one pending copy when the second page stalls", async () => {
    const wire = await openPrinter("B21_V1");
    const blocked = holdWrite();
    wire.nativePageEnd.mockImplementationOnce(() => {}).mockImplementationOnce(() => blocked.promise);
    const settled = vi.fn();
    void outcome(printLabel(canvasJson, labelProps("top"), { quantity: 3 })).then(settled);
    await vi.advanceTimersByTimeAsync(200);
    expect(wire.nativePageEnd).toHaveBeenCalledTimes(2);
    cancelPrint();
    await vi.advanceTimersByTimeAsync(30_000);
    expect(settled).toHaveBeenCalledExactlyOnceWith(expect.objectContaining({ name: "PrintCancelledError" }));
    expect(get(printCancellation)).toMatchObject({
      submitted: 1, pending: 1, total: 3, checkPaper: true, reconnect: true,
    });
    blocked.release();
    await vi.advanceTimersByTimeAsync(1000);
    expect(wire.nativePageEnd).toHaveBeenCalledTimes(2);
    expect(wire.onEnd).not.toHaveBeenCalled();
    expectIdle(wire.client);
  });

  it("retires a held one-way data write without blocking a replacement session", async () => {
    const old = await openPrinter("B21_V1");
    const blocked = holdWrite(), writing = vi.fn();
    const link = old.ble.characteristic;
    const write = link.writeValueWithoutResponse;
    link.writeValueWithoutResponse = async data => {
      await write(data);
      if (PacketParser.parsePacketBundle(new Uint8Array(data)).some(p => [131, 133].includes(p.command))) {
        writing();
        await blocked.promise;
      }
    };
    const first = outcome(single());
    await vi.advanceTimersByTimeAsync(150);
    expect(writing).toHaveBeenCalledOnce();
    const sent = old.commands.slice();
    old.ble.unplug();
    await vi.advanceTimersByTimeAsync(1000);
    expect(get(printState)).toBe("idle");
    expect((await first)?.name).toBe("PrintDisconnectedError");

    const fresh = await openPrinter("B21_V1");
    const next = vi.fn();
    void outcome(single()).then(next);
    await vi.advanceTimersByTimeAsync(150);
    expect(fresh.onEnd).toHaveBeenCalledOnce();
    blocked.release();
    old.reply(Rx.In_PrintEnd, [1]);
    await vi.advanceTimersByTimeAsync(500);
    expect(old.commands).toEqual(sent);
    expect(old.nativePageEnd).not.toHaveBeenCalled();
    expect(next).not.toHaveBeenCalled();
    fresh.reply(Rx.In_PrintEnd, [1]);
    await vi.advanceTimersByTimeAsync(150);
    expect(next).toHaveBeenCalledExactlyOnceWith(undefined);
    expectIdle(fresh.client);
  });
});

describe("AD09 D11_V1 page and end confirmation", () => {
  beforeEach(() => { vi.useFakeTimers(); });
  afterEach(() => { vi.useRealTimers(); });

  const index = (n: number) => new NiimbotPacket(Rx.In_PrinterPageIndex, [n >> 8, n & 255]);
  const ack = (accepted = 1) => new NiimbotPacket(Rx.In_PageEnd, [accepted]);
  const rows = () => printBatch(canvasJson, labelProps("left"), [2, 0, 3].map((quantity, i) => ({
    sourceRow: i + 1, values: {}, times: quantity, quantity,
  })));
  const start = async (transport: "bluetooth" | "serial") => {
    const wire = await openPrinter("D11_V1", makeBleDevice(), transport);
    const ended = vi.fn();
    const quantities: number[] = [];
    const progress: number[] = [];
    wire.client.on("printend", ended);
    const observe = (event: { page: number }) => { progress.push(event.page); };
    wire.client.on("printprogress", observe);
    wire.client.on("packetsent", ({ packet }) => {
      if (packet.command === Tx.PrintQuantity) quantities.push(packet.data[0] * 256 + packet.data[1]);
    });
    wire.onEnd.mockImplementation(() => wire.reply(Rx.In_PrintEnd, [1]));
    vi.spyOn(wire.client, "startHeartbeat").mockImplementation(() => {});
    const checkIdle = () => {
      wire.client.off("printprogress", observe);
      expectIdle(wire.client);
    };
    return { ...wire, ended, quantities, progress, checkIdle };
  };

  describe.each(["bluetooth", "serial"] as const)("%s", transport => {
    it.each(["index-first", "ack-first"] as const)("holds a combined %s block until the actual row write succeeds", async order => {
      const wire = await start(transport);
      const held = holdWrite(), done = vi.fn();
      const initialListeners = wire.client.listenerCount("packetreceived");
      wire.nativePageEnd.mockImplementationOnce(() => {
        wire.deliver(index(5), index(2), ack());
      }).mockImplementationOnce(() => {
        if (order === "index-first") wire.deliver(index(5), ack());
        else wire.deliver(ack(), index(5));
        return held.promise;
      });
      wire.onPageEnd.mockImplementation(() => {});
      void outcome(rows()).then(done);
      await vi.advanceTimersByTimeAsync(200);
      expect(wire.quantities).toEqual([2, 3]);
      expect(wire.progress).toEqual([2]);
      expect(wire.onEnd).not.toHaveBeenCalled();
      expect(done).not.toHaveBeenCalled();
      held.release();
      await vi.advanceTimersByTimeAsync(100);
      expect(done).toHaveBeenCalledExactlyOnceWith(undefined);
      expect(wire.progress).toEqual([2, 5]);
      expect(wire.ended).toHaveBeenCalledOnce();
      expect(wire.onEnd).toHaveBeenCalledOnce();
      expect(wire.client.listenerCount("packetreceived")).toBe(initialListeners);
      wire.deliver(index(5), ack());
      expect(wire.progress).toEqual([2, 5]);
      wire.checkIdle();
      expect(vi.getTimerCount()).toBe(0);
    });

    it("ignores future, malformed and regressing indexes between unequal rows", async () => {
      const wire = await start(transport);
      const done = vi.fn();
      wire.nativePageEnd.mockImplementationOnce(() => wire.deliver(index(2), ack()));
      wire.onPageEnd.mockImplementation(() => {});
      wire.client.on("packetsent", ({ packet }) => {
        if (packet.command === Tx.PrintQuantity && wire.quantities.length === 2) {
          wire.deliver(index(1), index(5), ack());
        }
      });
      wire.nativePageEnd.mockImplementationOnce(() => {
        wire.deliver(index(6), new NiimbotPacket(Rx.In_PrinterPageIndex, [5]), ack());
      });
      void outcome(rows()).then(done);
      await vi.advanceTimersByTimeAsync(200);
      expect(wire.progress).toEqual([2]);
      expect(wire.onEnd).not.toHaveBeenCalled();
      expect(done).not.toHaveBeenCalled();
      wire.deliver(index(4), index(2));
      await vi.advanceTimersByTimeAsync(0);
      expect(wire.progress).toEqual([2, 4]);
      expect(done).not.toHaveBeenCalled();
      wire.deliver(index(5));
      await vi.advanceTimersByTimeAsync(100);
      expect(done).toHaveBeenCalledExactlyOnceWith(undefined);
      expect(wire.progress).toEqual([2, 4, 5]);
      wire.checkIdle();
    });

    it.each(["refused", "missing", "timeout"] as const)("does not confirm the next row from its index alone (%s)", async failure => {
      const wire = await start(transport);
      wire.onPageEnd.mockImplementation(() => {});
      wire.nativePageEnd.mockImplementationOnce(() => wire.deliver(ack(), index(2)));
      const held = holdWrite();
      wire.nativePageEnd.mockImplementationOnce(() => {
        wire.deliver(index(5));
        if (failure === "refused") wire.deliver(ack(0));
        if (failure === "timeout") {
          wire.deliver(ack());
          return held.promise;
        }
      });
      const done = vi.fn();
      void outcome(rows()).then(done);
      await vi.advanceTimersByTimeAsync(32_000);
      const retired = get(printState);
      const count = done.mock.calls.length;
      const sent = wire.commands.slice();
      const message = get(printError);
      held.release();
      wire.deliver(index(5), ack());
      await vi.advanceTimersByTimeAsync(1500);
      expect(retired).toBe("idle");
      expect(count).toBe(1);
      expect(done.mock.calls[0][0]?.message).toMatch(failure === "refused" ? /PageEnd/ : /timeout/i);
      expect(get(printError)).toBe(message);
      expect(printFailureText("zh_cn", get(printFailure))).toMatch(/纸面.*重连/);
      expect(wire.progress).toEqual([2]);
      expect(wire.ended).not.toHaveBeenCalled();
      await expect(single()).rejects.toThrow(/reconnect/i);
      expect(wire.commands).toEqual(sent);
      expect(wire.nativePageEnd).toHaveBeenCalledTimes(2);
      wire.checkIdle();
      expect(vi.getTimerCount()).toBe(0);
    });

    it("keeps the previous row count and second pending quantity on cancellation", async () => {
      const wire = await start(transport);
      const held = holdWrite();
      wire.nativePageEnd.mockImplementationOnce(() => wire.deliver(index(2), ack()));
      wire.nativePageEnd.mockImplementationOnce(() => held.promise);
      wire.onPageEnd.mockImplementation(() => {});
      const done = vi.fn();
      void outcome(rows()).then(done);
      await vi.advanceTimersByTimeAsync(150);
      expect(wire.quantities).toEqual([2, 3]);
      const sent = wire.commands.slice();
      wire.deliver(ack(), index(5));
      cancelPrint();
      await vi.advanceTimersByTimeAsync(1200);
      expect(get(printCancellation)).toMatchObject({ submitted: 2, pending: 3, total: 5, checkPaper: true });
      expect(done).toHaveBeenCalledExactlyOnceWith(expect.objectContaining({ name: "PrintCancelledError" }));
      held.release();
      await vi.advanceTimersByTimeAsync(10_000);
      expect(wire.commands).toEqual(sent);
      expect(wire.progress).toEqual([2]);
      expect(wire.ended).not.toHaveBeenCalled();
      wire.checkIdle();
    });

    it("does not emit a success event on PrintEnd refusal even with a confirmed page", async () => {
      const wire = await start(transport);
      wire.onPageEnd.mockImplementation(() => wire.deliver(index(1), ack()));
      wire.onEnd.mockImplementationOnce(() => wire.reply(Rx.In_PrintEnd, [0]));
      const result = outcome(single());
      await vi.advanceTimersByTimeAsync(100);
      expect((await result)?.message).toMatch(/rejected/i);
      expect(wire.ended).not.toHaveBeenCalled();
      expect(get(printError)).not.toMatch(/reconnect/i);
      const next = outcome(single());
      await vi.advanceTimersByTimeAsync(100);
      expect(await next).toBeUndefined();
      expect(wire.ended).toHaveBeenCalledOnce();
      wire.checkIdle();
    });
  });

  it.each(["cancel", "unplug", "timeout"] as const)("retires an image write on %s before PageEnd", async cause => {
    const wire = await start("bluetooth");
    const held = holdWrite(), writing = vi.fn(), done = vi.fn();
    const link = wire.ble.characteristic;
    const write = link.writeValueWithoutResponse;
    link.writeValueWithoutResponse = async data => {
      await write(data);
      if (PacketParser.parsePacketBundle(new Uint8Array(data)).some(p => [131, 133].includes(p.command))) {
        writing();
        await held.promise;
      }
    };
    void outcome(rows()).then(done);
    await vi.advanceTimersByTimeAsync(100);
    expect(writing).toHaveBeenCalledOnce();
    const sent = wire.commands.slice();
    if (cause === "cancel") cancelPrint();
    if (cause === "unplug") wire.ble.unplug();
    await vi.advanceTimersByTimeAsync(cause === "timeout" ? 31_000 : 1500);
    const retired = get(printState);
    const settled = done.mock.calls.length;
    const message = get(printError);
    held.release();
    wire.deliver(index(2), ack(), index(5));
    await vi.advanceTimersByTimeAsync(35_000);
    expect(retired).toBe("idle");
    expect(settled).toBe(1);
    expect(done).toHaveBeenCalledOnce();
    expect(message).toMatch(/check the paper.*reconnect/i);
    expect(get(printError)).toBe(message);
    expect(wire.nativePageEnd).not.toHaveBeenCalled();
    expect(wire.commands).toEqual(sent);
    expect(wire.progress).toEqual([]);
    expect(wire.ended).not.toHaveBeenCalled();
    wire.checkIdle();
    expect(vi.getTimerCount()).toBe(0);
  });

  it("keeps the original transport error if PageEnd fails while the link drops", async () => {
    const wire = await start("bluetooth");
    wire.nativePageEnd.mockImplementationOnce(() => {
      wire.deliver(index(1), ack());
      wire.ble.unplug();
      throw new Error("D11 page transport failure");
    });
    const first = outcome(single());
    await vi.advanceTimersByTimeAsync(200);
    expect((await first)?.message).toContain("D11 page transport failure");
    expect(get(printError)).toContain("D11 page transport failure");
    expect(wire.progress).toEqual([]);
    expect(wire.ended).not.toHaveBeenCalled();
    expect(wire.onEnd).not.toHaveBeenCalled();
    wire.checkIdle();
  });

  it.each([2, 255])("does not treat an unknown PrintEnd byte %i as an explicit refusal", async value => {
    const wire = await start("bluetooth");
    wire.onPageEnd.mockImplementationOnce(() => wire.deliver(ack(), index(1)));
    wire.onEnd.mockImplementationOnce(() => wire.reply(Rx.In_PrintEnd, [value]));
    const job = outcome(single());
    await vi.advanceTimersByTimeAsync(150);
    expect((await job)?.message).toMatch(/Invalid D11 PrintEnd/);
    const sent = wire.commands.slice();
    expect(get(printError)).toMatch(/check the paper.*reconnect/i);
    await expect(single()).rejects.toThrow(/reconnect/i);
    expect(wire.commands).toEqual(sent);
    expect(wire.ended).not.toHaveBeenCalled();
    wire.checkIdle();
  });
});

describe("AD10 L2B copy ownership", () => {
  beforeEach(() => { vi.useFakeTimers(); });
  afterEach(() => { vi.useRealTimers(); });
  const three = () => printLabel(canvasJson, labelProps("top"), { quantity: 3 });
  const isRow = (cmd: Tx) => [Tx.PrintEmptyRow, Tx.PrintBitmapRowIndexed, Tx.PrintBitmapRow].includes(cmd);
  const atSecond = async (
    transport: "bluetooth" | "serial", data: boolean, action: () => void | Promise<void>,
  ) => {
    let sizes = 0, triggered = false;
    let port: EventTarget | undefined;
    const wire = await openPrinter("B21_L2B", makeBleDevice(), transport, {}, {
      onSerialPort: target => { port = target; },
      onNativeWrite: command => {
        if (command === Tx.SetPageSize) sizes++;
        if (!triggered && sizes === 2 && (data ? isRow(command) : command === Tx.SetPageSize)) {
          triggered = true;
          return action();
        }
      },
    });
    const ended = vi.fn();
    wire.client.on("printend", ended);
    vi.spyOn(wire.client, "startHeartbeat").mockImplementation(() => {});
    const unplug = () => port ? port.dispatchEvent(new Event("disconnect")) : wire.ble.unplug();
    return { ...wire, ended, unplug };
  };

  describe.each(["bluetooth", "serial"] as const)("%s", transport => {
    it("sends 2/0/3 individual copies and only one extra PageEnd per printed row", async () => {
      const wire = await openPrinter("B21_L2B", makeBleDevice(), transport);
      const ended = vi.fn();
      wire.client.on("printend", ended);
      wire.onEnd.mockImplementationOnce(() => wire.reply(Rx.In_PrintEnd, [1]));
      const job = outcome(printBatch(canvasJson, labelProps("left"), [2, 0, 3].map((quantity, i) =>
        ({ sourceRow: i + 1, values: {}, quantity, times: quantity }))));
      await vi.advanceTimersByTimeAsync(1000);
      expect(await job).toBeUndefined();
      const page = [Tx.PageStart, Tx.SetPageSize, Tx.PageEnd];
      expect(wire.commands.filter(c => [...page, Tx.PrintEnd, Tx.PrintStatus].includes(c))).toEqual([
        ...page, ...page, Tx.PageEnd, ...page, ...page, ...page, Tx.PageEnd, Tx.PrintEnd,
      ]);
      expect(ended).toHaveBeenCalledOnce();
      expectIdle(wire.client);
    });

    it.each([false, true])("does not count setup and lets only the in-flight copy finish (content %s)", async data => {
      const gate = holdWrite();
      const wire = await atSecond(transport, data, () => { cancelPrint(); return gate.promise; });
      wire.onEnd.mockImplementationOnce(() => wire.reply(Rx.In_PrintEnd, [1]));
      const job = outcome(three());
      await vi.advanceTimersByTimeAsync(100);
      expect(get(printCancellation)).toMatchObject({ submitted: 1, pending: data ? 1 : 0, total: 3 });
      gate.release();
      await vi.advanceTimersByTimeAsync(1500);
      expect((await job)?.name).toBe("PrintCancelledError");
      expect(get(printCancellation)).toMatchObject({ submitted: data ? 2 : 1, pending: 0, checkPaper: true });
      expect(wire.nativeSetPageSize).toHaveBeenCalledTimes(2);
      expect(wire.nativePageEnd).toHaveBeenCalledTimes(data ? 2 : 1);
      expect(wire.onEnd).toHaveBeenCalledOnce();
      expect(wire.ended).not.toHaveBeenCalled();
      expect(get(printError)).toBe("");
      expectIdle(wire.client);
    });

    for (const interruption of ["unplug", "timeout"] as const) {
      it.each([false, true])(`keeps the second copy boundary on ${interruption} (content %s)`, async data => {
        const gate = holdWrite();
        const wire = await atSecond(transport, data, () => gate.promise);
        const done = vi.fn();
        void outcome(three()).then(done);
        await vi.advanceTimersByTimeAsync(100);
        const sent = wire.commands.slice();
        if (interruption === "unplug") wire.unplug();
        await vi.advanceTimersByTimeAsync(interruption === "unplug" ? 1000 : 31_000);
        const count = done.mock.calls.length;
        const failure = get(printFailure);
        gate.release();
        await vi.advanceTimersByTimeAsync(35_000);
        expect(count).toBe(1);
        expect(done).toHaveBeenCalledOnce();
        expect(done.mock.calls[0][0]?.message).toMatch(interruption === "unplug" ? /disconnect/i : /timeout/i);
        expect(failure).toMatchObject({ copies: { submitted: 1, pending: data ? 1 : 0, total: 3 } });
        expect(printFailureText("zh_cn", failure)).toMatch(/已提交 1\/3 份.*纸面/);
        expect(printFailureText("en", failure)).toMatch(/Submitted 1 of 3 copies.*paper/i);
        if (interruption === "timeout") await expect(single()).rejects.toThrow(/reconnect/i);
        expect(wire.commands).toEqual(sent);
        expect(wire.ended).not.toHaveBeenCalled();
        expect(wire.onEnd).not.toHaveBeenCalled();
        expectIdle(wire.client);
      });
    }

    it.each([false, true])("keeps the first native error and possible copy when a write rejects (content %s)", async data => {
      const wire = await atSecond(transport, data, () => { throw new Error("native copy write failed"); });
      wire.onEnd.mockImplementationOnce(() => wire.reply(Rx.In_PrintEnd, [1]));
      const job = outcome(three());
      await vi.advanceTimersByTimeAsync(1500);
      expect((await job)?.message).toBe("native copy write failed");
      expect(get(printFailure)).toMatchObject({
        detail: "native copy write failed", copies: { submitted: 1, pending: data ? 1 : 0, total: 3 },
      });
      const en = printFailureText("en", get(printFailure));
      expect(en.includes("more may have reached")).toBe(data);
      expect(en).toMatch(/check the paper/i);
      expect(wire.nativePageEnd).toHaveBeenCalledOnce();
      expect(wire.ended).not.toHaveBeenCalled();
      expectIdle(wire.client);
    });
  });

  it.each(["refusal", "missing", "write", "stuck"] as const)(
    "keeps the first content error alongside cleanup %s, without cancellation", async cleanup => {
      const wire = await atSecond("bluetooth", true, () => { throw new Error("primary data error"); });
      const held = holdWrite();
      wire.onEnd.mockImplementationOnce(() => {
        if (cleanup === "refusal") wire.reply(Rx.In_PrintEnd, [0]);
        if (cleanup === "write") throw new Error("end write rejected");
        if (cleanup === "stuck") return held.promise;
      });
      const done = vi.fn();
      void outcome(three()).then(done);
      await vi.advanceTimersByTimeAsync(31_000);
      const failure = get(printFailure);
      const count = done.mock.calls.length;
      const sent = wire.commands.slice();
      held.release();
      wire.reply(Rx.In_PrintEnd, [1]);
      await vi.advanceTimersByTimeAsync(2000);
      expect(count).toBe(1);
      expect(done.mock.calls[0][0]?.message).toBe("primary data error");
      const en = printFailureText("en", failure);
      const cn = printFailureText("zh_cn", failure);
      expect(en).toMatch(/primary data error.*Submitted 1 of 3 copies.*1 more may have reached/);
      expect(en).toMatch(cleanup === "refusal" ? /rejected.*check the paper/i : /did not confirm.*reconnect/i);
      expect(cn).toMatch(/primary data error.*已提交 1\/3 份.*另有 1 份/);
      if (cleanup === "write") expect(cn).toContain("end write rejected");
      if (cleanup !== "refusal") await expect(single()).rejects.toThrow(/reconnect/i);
      expect(wire.commands).toEqual(sent);
      expect(wire.onEnd).toHaveBeenCalledOnce();
      expect(wire.ended).not.toHaveBeenCalled();
      expectIdle(wire.client);
    },
  );

  it("refreshes a cancelled copy before a disconnect during cleanup", async () => {
    const wire = await atSecond("bluetooth", true, () => { cancelPrint(); });
    const gate = holdWrite();
    wire.onEnd.mockImplementationOnce(() => gate.promise);
    const job = outcome(three());
    await vi.advanceTimersByTimeAsync(100);
    const interim = get(printCancellation);
    wire.unplug();
    await vi.advanceTimersByTimeAsync(100);
    gate.release();
    await vi.advanceTimersByTimeAsync(100);
    expect(interim).toMatchObject({ submitted: 2, pending: 0, total: 3 });
    expect(get(printCancellation)).toMatchObject({ submitted: 2, pending: 0, total: 3 });
    expect((await job)?.name).toBe("PrintCancelledError");
    expect(wire.onEnd).toHaveBeenCalledOnce();
    expect(wire.ended).not.toHaveBeenCalled();
    expectIdle(wire.client);
  });

  it("stops before the first native data write when cancelled during pacing", async () => {
    const wire = await openPrinter("B21_L2B");
    wire.client.on("packetsent", ({ packet }) => {
      if (packet.command === Tx.SetPageSize) wire.client.setPacketInterval(500);
    });
    wire.onEnd.mockImplementationOnce(() => wire.reply(Rx.In_PrintEnd, [1]));
    const job = outcome(three());
    await vi.advanceTimersByTimeAsync(50);
    expect(wire.nativeSetPageSize).toHaveBeenCalledOnce();
    cancelPrint();
    await vi.advanceTimersByTimeAsync(2000);
    expect((await job)?.name).toBe("PrintCancelledError");
    expect(wire.commands.some(isRow)).toBe(false);
    expect(get(printCancelNotice)).toBe("Print cancelled. Submitted 0 of 3 copies.");
    expect(wire.onEnd).toHaveBeenCalledOnce();
    expectIdle(wire.client);
  });

  it.each(["start", "poll"] as const)("keeps a %s I/O error instead of treating it as a busy reply", async phase => {
    const wire = await openPrinter("B21_L2B");
    if (phase === "start") wire.onPageStart.mockImplementationOnce(() => { throw new Error("page transport error"); });
    else wire.nativePageEnd.mockImplementationOnce(() => {}).mockImplementationOnce(() => {
      throw new Error("page transport error");
    });
    wire.onEnd.mockImplementationOnce(() => wire.reply(Rx.In_PrintEnd, [1]));
    const job = outcome(single());
    await vi.advanceTimersByTimeAsync(1500);
    expect((await job)?.message).toBe("page transport error");
    expect(wire.onPageStart).toHaveBeenCalledOnce();
    expect(wire.nativePageEnd).toHaveBeenCalledTimes(phase === "start" ? 0 : 2);
    expect(get(printFailure)).toMatchObject({ copies: { submitted: phase === "start" ? 0 : 1, pending: 0 } });
    expect(wire.onEnd).toHaveBeenCalledOnce();
    expectIdle(wire.client);
  });

  it.each([true, false])("rechecks busy PageEnd without resending data (cancel %s)", async cancel => {
    const wire = await openPrinter("B21_L2B");
    wire.onPageEnd.mockImplementationOnce(id => wire.reply(id, [1])).mockImplementationOnce(id => {
      wire.reply(id, [0]);
      if (cancel) cancelPrint();
    });
    wire.onEnd.mockImplementationOnce(() => wire.reply(Rx.In_PrintEnd, [1]));
    const job = outcome(single());
    await vi.advanceTimersByTimeAsync(2000);
    expect((await job)?.name).toBe(cancel ? "PrintCancelledError" : undefined);
    expect(wire.nativePageEnd).toHaveBeenCalledTimes(cancel ? 2 : 3);
    expect(wire.nativeSetPageSize).toHaveBeenCalledOnce();
    expect(wire.onEnd).toHaveBeenCalledOnce();
    expectIdle(wire.client);
  });

  it.each([[2], [1, 0]])("quarantines an invalid PrintEnd payload starting with %i", async (...payload) => {
    const wire = await openPrinter("B21_L2B");
    wire.onEnd.mockImplementationOnce(() => wire.reply(Rx.In_PrintEnd, payload));
    const job = outcome(single());
    await vi.advanceTimersByTimeAsync(2000);
    expect((await job)?.message).toMatch(/Invalid L2B PrintEnd response/);
    const sent = wire.commands.slice();
    wire.reply(Rx.In_PrintEnd, [1]);
    await vi.advanceTimersByTimeAsync(50);
    await expect(single()).rejects.toThrow(/reconnect/i);
    expect(wire.commands).toEqual(sent);
    expect(get(printFailure)).toMatchObject({ copies: { submitted: 1, pending: 0 } });
    expectIdle(wire.client);
  });

  it.each([true, false])("does not suggest paper was sent for setup alone (refusal %s)", async refused => {
    const wire = await openPrinter("B21_L2B");
    wire.nativeSetPageSize.mockImplementationOnce(() => { cancelPrint(); });
    if (refused) wire.onEnd.mockImplementationOnce(() => wire.reply(Rx.In_PrintEnd, [0]));
    const job = outcome(three());
    await vi.advanceTimersByTimeAsync(1500);
    expect((await job)?.name).toBe("PrintCancelledError");
    expect(get(printCancellation)).toMatchObject({ submitted: 0, pending: 0, checkPaper: false });
    expect(get(printError)).toMatch(refused ? /rejected/i : /reconnect/i);
    expect(get(printError)).not.toMatch(/paper/i);
    expect(printFailureText("zh_cn", get(printFailure))).not.toContain("纸面");
    expect(wire.commands.some(isRow)).toBe(false);
    expectIdle(wire.client);
  });

  it.each([true, false])("reports the timeout of a cancelled write and retires the session (content %s)", async data => {
    const gate = holdWrite();
    const wire = await atSecond("bluetooth", data, () => { cancelPrint(); return gate.promise; });
    const done = vi.fn();
    void outcome(three()).then(done);
    await vi.advanceTimersByTimeAsync(31_000);
    const sent = wire.commands.slice();
    expect(done).toHaveBeenCalledOnce();
    expect(get(printCancellation)).toMatchObject({ submitted: 1, pending: data ? 1 : 0, checkPaper: true });
    expect(get(printError)).toMatch(/Timeout.*reconnect/i);
    await expect(single()).rejects.toThrow(/reconnect/i);
    await disconnect();
    const fresh = await openPrinter("B21_L2B");
    fresh.onEnd.mockImplementationOnce(() => fresh.reply(Rx.In_PrintEnd, [1]));
    const job = outcome(single());
    gate.release();
    await vi.advanceTimersByTimeAsync(1000);
    expect(await job).toBeUndefined();
    expect(get(printError)).toBe("");
    expect(get(printCancelNotice)).toBe("");
    expect(fresh.onEnd).toHaveBeenCalledOnce();
    expect(wire.commands).toEqual(sent);
    expect(wire.ended).not.toHaveBeenCalled();
    expectIdle(fresh.client);
  });
});


describe("AD10 L2B readiness cancellation regressions", () => {
  beforeEach(() => { vi.useFakeTimers(); });
  afterEach(() => { vi.useRealTimers(); });

  const failFinalReadinessPoll = (wire: Awaited<ReturnType<typeof openPrinter>>) => {
    wire.nativePageEnd.mockImplementationOnce(() => {}).mockImplementationOnce(() => {
      const failure = Promise.reject(new Error("readiness poll native rejection"));
      cancelPrint();
      return failure;
    });
  };

  it("keeps a final readiness poll write failure on bluetooth when cancellation follows and cleanup succeeds", async () => {
    const wire = await openPrinter("B21_L2B");
    const endEvent = vi.fn();
    wire.client.on("printend", endEvent);
    failFinalReadinessPoll(wire);
    wire.onEnd.mockImplementationOnce(() => wire.reply(Rx.In_PrintEnd, [1]));
    const job = outcome(single());
    await vi.advanceTimersByTimeAsync(1500);
    const error = await job;
    expect(error?.message).toBe("readiness poll native rejection");
    expect(get(printError)).toContain("readiness poll native rejection");
    expect(get(printError)).toMatch(/check the paper/i);
    expect(get(printError)).not.toMatch(/did not confirm/i);
    expect(get(printFailure)).toMatchObject({
      detail: "readiness poll native rejection",
      recovery: "check-paper",
    });
    expect(get(printCancellation)).toMatchObject({
      submitted: 1, total: 1, pending: 0, checkPaper: true,
    });
    expect(get(printCancelNotice)).toMatch(/Print cancelled\. Submitted 1 of 1 copies\./);
    expect(wire.nativePageEnd).toHaveBeenCalledTimes(2);
    expect(wire.nativeSetPageSize).toHaveBeenCalledOnce();
    expect(wire.commands.filter(c => c === Tx.PageEnd || c === Tx.PrintEnd)).toEqual([
      Tx.PageEnd, Tx.PageEnd, Tx.PrintEnd,
    ]);
    expect(wire.onEnd).toHaveBeenCalledOnce();
    expect(endEvent).not.toHaveBeenCalled();
    expectIdle(wire.client);
  });

  it("keeps the first readiness poll error and an independent bluetooth cleanup failure with cancellation", async () => {
    const wire = await openPrinter("B21_L2B");
    const endEvent = vi.fn();
    wire.client.on("printend", endEvent);
    failFinalReadinessPoll(wire);
    wire.onEnd.mockImplementationOnce(() => { throw new Error("end write rejected"); });
    const job = outcome(single());
    await vi.advanceTimersByTimeAsync(1500);
    const error = await job;
    expect(error?.message).toBe("readiness poll native rejection");
    expect(get(printError)).toMatch(/readiness poll native rejection.*end write rejected.*reconnect/i);
    expect(get(printFailure)).toMatchObject({
      detail: "readiness poll native rejection",
      next: {
        reason: { code: "end-unconfirmed-cause", detail: "end write rejected" },
        recovery: "check-paper-reconnect",
      },
    });
    expect(get(printCancellation)).toMatchObject({
      submitted: 1, total: 1, pending: 0, checkPaper: true,
    });
    expect(wire.nativePageEnd).toHaveBeenCalledTimes(2);
    expect(wire.nativeSetPageSize).toHaveBeenCalledOnce();
    expect(wire.commands.filter(c => c === Tx.PageEnd || c === Tx.PrintEnd)).toEqual([
      Tx.PageEnd, Tx.PageEnd, Tx.PrintEnd,
    ]);
    expect(wire.onEnd).toHaveBeenCalledOnce();
    expect(endEvent).not.toHaveBeenCalled();
    await expect(single()).rejects.toThrow(/reconnect/i);
    expect(wire.nativePageEnd).toHaveBeenCalledTimes(2);
    expect(wire.onEnd).toHaveBeenCalledOnce();
    expectIdle(wire.client);
  });

  it("keeps the first readiness poll error on serial when the errored stream rejects cleanup", async () => {
    const wire = await openPrinter("B21_L2B", makeBleDevice(), "serial");
    const endEvent = vi.fn();
    wire.client.on("printend", endEvent);
    failFinalReadinessPoll(wire);
    wire.onEnd.mockImplementationOnce(() => wire.reply(Rx.In_PrintEnd, [1]));
    const job = outcome(single());
    await vi.advanceTimersByTimeAsync(1500);
    const error = await job;
    expect(error?.message).toBe("readiness poll native rejection");
    expect(get(printError)).toMatch(/readiness poll native rejection/);
    expect(get(printError)).toMatch(/did not confirm the end of this print task/i);
    expect(get(printError)).toMatch(/reconnect/i);
    expect(get(printFailure)).toMatchObject({
      detail: "readiness poll native rejection",
      next: {
        reason: { code: "end-unconfirmed-cause", detail: "readiness poll native rejection" },
        recovery: "check-paper-reconnect",
      },
    });
    expect(get(printCancellation)).toMatchObject({
      submitted: 1, total: 1, pending: 0, checkPaper: true,
    });
    expect(get(printCancelNotice)).toMatch(/Print cancelled\. Submitted 1 of 1 copies\./);
    expect(wire.nativePageEnd).toHaveBeenCalledTimes(2);
    expect(wire.nativeSetPageSize).toHaveBeenCalledOnce();
    expect(wire.commands.filter(c => c === Tx.PageEnd || c === Tx.PrintEnd)).toEqual([
      Tx.PageEnd, Tx.PageEnd,
    ]);
    expect(wire.onEnd).not.toHaveBeenCalled();
    expect(endEvent).not.toHaveBeenCalled();
    await expect(single()).rejects.toThrow(/reconnect/i);
    expect(wire.commands.filter(c => c === Tx.PrintEnd)).toHaveLength(0);
    expectIdle(wire.client);
  });
});
