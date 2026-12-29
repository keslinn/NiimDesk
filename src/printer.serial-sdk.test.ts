import { getClient } from "$/test/current-client";
import { getEventListeners } from "node:events";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { testHandshake } from "$/test/handshake";
import { get } from "svelte/store";
import {
  ConnectEvent,
  ConnectResult,
  DisconnectEvent,
  HeartbeatEvent,
  LabelType,
  PacketParser,
  PrinterInfoFetchedEvent,
  RequestCommandId,
  RfidInfoFetchedEvent,
  createPrinterInfo,
  type NiimbotAbstractClient,
} from "@mmote/niimbluelib";
import {
  connect,
  connectionError,
  connectionFailure,
  connectionState,
  detectTransports,
  deviceInfoError,
  deviceInfoPaperStale,
  deviceInfoRefreshing,
  printRefreshPending,
  disconnect,
  heartbeat,
  PrintDisconnectedError,
  printBatch,
  printError,
  printLabel,
  printerName,
  printState,
  printerInfo,
  recoverConnection,
  refreshDeviceInfo,
  rfidInfo,
  selectConnectionType,
} from "$/printer";
import type { BatchPrintRow, FabricJson, LabelProps } from "$/types";

/**
 * P1-002-F03 real-SDK serial lifecycle.
 *
 * Drives the production connection service against the real NiimbotSerialClient
 * of niimbluelib 0.50.1. Only the browser/device boundary is replaced:
 * navigator.serial.requestPort returns an EventTarget fake port with real
 * ReadableStream/WritableStream locks and a controllable close, and the
 * handshake plus protocol heartbeat methods are stubbed. The SDK's own close,
 * pre-clean, heartbeat timer/threshold and lock release run for real.
 */

type SdkHooks = {
  setHeartbeatAutoStart: (value: boolean) => void;
  setHeartbeatInterval: (ms: number) => void;
  setHeartbeatMaxFails: (count: number) => void;
  connectNegotiate: () => Promise<void>;
  fetchPrinterInfo: () => Promise<unknown>;
  fetchRfidInfo: () => Promise<unknown>;
};

type ProtocolHooks = {
  heartbeat: () => Promise<unknown>;
};

const hookSdk = (client: NiimbotAbstractClient): SdkHooks => client as unknown as SdkHooks;
const hookProtocol = (client: NiimbotAbstractClient): ProtocolHooks =>
  client.protocol as unknown as ProtocolHooks;

type Gate = { promise: Promise<void>; resolve: () => void; reject: (error: unknown) => void };

const h = vi.hoisted(() => ({
  ports: [] as unknown[],
  requested: 0,
  gates: [] as { resolve: () => void }[],
  previewCanvas: null as {
    width: number;
    height: number;
    getContext: () => { getImageData: () => ImageDataLike };
  } | null,
}));

type ImageDataLike = { data: Uint8ClampedArray; width: number; height: number };

const makeGate = (): Gate => {
  let resolve!: () => void;
  let reject!: (error: unknown) => void;
  const promise = new Promise<void>((res, rej) => {
    resolve = res;
    reject = rej;
  });
  const gate = { promise, resolve, reject };
  h.gates.push(gate);
  return gate;
};

class FakeSerialPort extends EventTarget {
  readable: ReadableStream<Uint8Array> | null;
  writable: WritableStream<Uint8Array> | null;
  openCalls = 0;
  closeCalls = 0;
  closeImpl: () => Promise<void>;

  constructor(closeImpl: () => Promise<void> = async () => undefined) {
    super();
    this.closeImpl = closeImpl;
    this.readable = new ReadableStream<Uint8Array>({ start() {} });
    this.writable = new WritableStream<Uint8Array>();
  }

  async open(): Promise<void> {
    this.openCalls += 1;
  }

  async close(): Promise<void> {
    this.closeCalls += 1;
    await this.closeImpl();
  }

  getInfo() {
    return { usbVendorId: 0x1234, usbProductId: 0x5678 };
  }
}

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

class FakeImageData implements ImageDataLike {
  data: Uint8ClampedArray;
  readonly colorSpace = "srgb" as const;
  constructor(data: Uint8ClampedArray, public width: number, public height: number) {
    this.data = data;
  }
}

const macrotask = () => new Promise((resolve) => setTimeout(resolve, 0));
const serialPicker = () =>
  (navigator as unknown as { serial: { requestPort: () => unknown } }).serial.requestPort;
const waitFor = async (predicate: () => boolean): Promise<void> => {
  for (let i = 0; i < 200; i += 1) {
    if (predicate()) return;
    await macrotask();
  }
  throw new Error("condition was not reached");
};

const prepareSdk = (
  client: NiimbotAbstractClient,
  options: { negotiate?: () => Promise<void>; heartbeatAutoStart?: boolean } = {},
): void => {
  const sdk = hookSdk(client);
  sdk.setHeartbeatAutoStart(options.heartbeatAutoStart ?? false);
  sdk.connectNegotiate = async () => {
    await options.negotiate?.();
    client.getPrinterInfo().connectResult = ConnectResult.Connected;
  };
  sdk.fetchPrinterInfo = async () => createPrinterInfo();
  sdk.fetchRfidInfo = async () => ({});
};

const startConnect = (
  closeImpl?: () => Promise<void>,
  options: { negotiate?: () => Promise<void>; heartbeatAutoStart?: boolean } = {},
) => {
  const port = new FakeSerialPort(closeImpl);
  h.ports.push(port);
  const promise = connect();
  const client = getClient();
  if (client === undefined) throw new Error("connect did not create a client");
  prepareSdk(client, options);
  return { promise, client, port };
};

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
  const canvas = {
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
  return canvas;
};

const labelProps = (printDirection: LabelProps["printDirection"]): LabelProps => ({
  printDirection,
  dpmm: 8, printDpmm: 8,
  size: { width: 13, height: 5 },
});
const canvasJson = { version: "test", objects: [] } as unknown as FabricJson;
const printRows = (): BatchPrintRow[] => [{ sourceRow: 1, values: {}, times: 1, quantity: 1 }];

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

beforeEach(() => {
  h.ports.length = 0;
  h.requested = 0;
  h.gates.length = 0;
  h.previewCanvas = {
    width: 13,
    height: 5,
    getContext: () => ({ getImageData: makeLabelImageData }),
  };

  vi.stubGlobal("ImageData", FakeImageData);
  vi.stubGlobal("document", { createElement: () => makeStagingCanvas() });
  Object.defineProperty(globalThis, "localStorage", { configurable: true, value: new MemoryStorage() });
  vi.stubGlobal("navigator", {
    serial: {
      requestPort: async () => {
        h.requested += 1;
        const port = h.ports.shift();
        if (port === undefined) throw new Error("no fake port queued");
        return port;
      },
    },
  });

  connectionState.set("disconnected");
  printerName.set("");
  heartbeat.set(undefined);
  printState.set("idle");
  printError.set("");
  connectionError.set("");

  detectTransports();
});

afterEach(async () => {
  // Never leave a pending close gate behind, even when an assertion failed.
  for (const gate of h.gates) gate.resolve();
  h.gates.length = 0;
  try {
    await disconnect();
  } catch {
    // A failing close leaves the error/recovery state for the next test.
  }
  await macrotask();
  vi.unstubAllGlobals();
});

testHandshake(() => {
  const port = new FakeSerialPort();
  h.ports.push(port);
  return {
    promise: connect(),
    assertReleased: () => {
      expect(port.readable?.locked).toBe(false);
      expect(port.writable?.locked).toBe(false);
      expect(port.closeCalls).toBe(1);
      expect(getEventListeners(port, "disconnect")).toHaveLength(0);
    },
  };
}, () => printLabel(canvasJson, labelProps("top")));

describe("real SDK serial lifecycle", () => {
  it("retires the session on close so late events cannot fill the UI", async () => {
    const { promise, client } = startConnect();
    await promise;
    expect(get(connectionState)).toBe("connected");

    await disconnect();

    expect(get(connectionState)).toBe("disconnected");
    expect(getClient()).toBeUndefined();
    expect(get(printerName)).toBe("");

    client.emit("heartbeat", new HeartbeatEvent({ batteryPercents: 99 }));
    client.emit("connect", new ConnectEvent({ deviceName: "stale serial", result: ConnectResult.Connected }));

    expect(get(connectionState)).toBe("disconnected");
    expect(get(printerName)).toBe("");
    expect(get(heartbeat)).toBeUndefined();
  });

  it("keeps connection B healthy after A closes (same transport)", async () => {
    const a = startConnect();
    await a.promise;
    await disconnect();
    expect(a.port.writable?.locked).toBe(false);

    const b = startConnect();
    await b.promise;

    expect(get(connectionState)).toBe("connected");
    expect(get(printerName)).toBe("Serial (VID:1234 PID:5678)");

    a.client.emit("heartbeat", new HeartbeatEvent({ batteryPercents: 99 }));
    a.client.emit("connect", new ConnectEvent({ deviceName: "stale serial", result: ConnectResult.Connected }));

    expect(get(connectionState)).toBe("connected");
    expect(get(printerName)).toBe("Serial (VID:1234 PID:5678)");
    expect(get(heartbeat)).toBeUndefined();
  });

  it("releases the stream locks after an unplug and allows reconnecting", async () => {
    const a = startConnect();
    await a.promise;
    expect(a.port.readable?.locked).toBe(true);
    expect(a.port.writable?.locked).toBe(true);

    a.port.dispatchEvent(new Event("disconnect"));

    await waitFor(() => get(connectionState) === "disconnected");
    expect(a.port.readable?.locked).toBe(false);
    expect(a.port.writable?.locked).toBe(false);
    expect(getClient()).toBeUndefined();

    const b = startConnect();
    await b.promise;
    expect(get(connectionState)).toBe("connected");
    expect(h.requested).toBe(2);
  });

  it("shares one close between the SDK cleanup and the app when negotiation fails", async () => {
    const gate = makeGate();
    const port = new FakeSerialPort(() => gate.promise);
    h.ports.push(port);
    const promise = connect();
    const client = getClient();
    if (client === undefined) throw new Error("connect did not create a client");
    prepareSdk(client, {
      negotiate: async () => {
        throw new Error("negotiate failed");
      },
    });

    await waitFor(() => port.closeCalls === 1);
    expect(get(connectionState)).toBe("connecting");
    const second = connect();
    expect(getClient()).toBe(client);
    expect(h.requested).toBe(1);

    gate.resolve();
    await expect(promise).rejects.toThrow("negotiate failed");
    await second.catch(() => undefined);

    expect(port.closeCalls).toBe(1);
    expect(port.writable?.locked).toBe(false);
    expect(get(connectionState)).toBe("disconnected");
    expect(get(connectionError)).toContain("negotiate failed");

    const retry = startConnect();
    await retry.promise;
    expect(get(connectionState)).toBe("connected");
  });

  it("enters a recoverable error when the close rejects after releasing the locks", async () => {
    let failClose = true;
    const a = startConnect(async () => {
      if (failClose) throw new Error("port close failed");
    });
    await a.promise;
    const startHeartbeat = vi.spyOn(a.client, "startHeartbeat");

    await expect(disconnect()).rejects.toThrow("port close failed");

    expect(a.port.writable?.locked).toBe(false);
    expect(get(connectionState)).toBe("error");
    expect(get(connectionError)).toContain("port close failed");
    expect(startHeartbeat).not.toHaveBeenCalled();

    await expect(printLabel(canvasJson, labelProps("top"), { quantity: 1 }))
      .rejects.toThrow("Printer not connected");
    await connect();
    expect(getClient()).toBeUndefined();

    failClose = false;
    await expect(recoverConnection()).resolves.toBe(true);
    expect(get(connectionState)).toBe("disconnected");
    expect(a.port.closeCalls).toBe(2);

    const b = startConnect();
    await b.promise;
    expect(get(connectionState)).toBe("connected");
  });

  it("closes only once when disconnect is repeated during a pending close", async () => {
    const gate = makeGate();
    const a = startConnect(() => gate.promise);
    await a.promise;

    const first = disconnect();
    const second = disconnect();

    expect(a.port.closeCalls).toBe(1);
    expect(get(connectionState)).toBe("disconnecting");
    // The session is already terminating: no client is exposed and no new
    // connection or transport switch may start.
    expect(getClient()).toBeUndefined();
    await connect();
    expect(selectConnectionType("serial")).toBe(false);
    expect(h.requested).toBe(1);

    gate.resolve();
    await Promise.all([first, second]);

    expect(a.port.closeCalls).toBe(1);
    expect(get(connectionState)).toBe("disconnected");

    const b = startConnect();
    await b.promise;
    expect(get(connectionState)).toBe("connected");
  });

  it("does not let a late close settle clear a newer connection", async () => {
    const gate = makeGate();
    const a = startConnect(() => gate.promise);
    await a.promise;
    const closing = disconnect();

    gate.resolve();
    await closing;

    const b = startConnect();
    await b.promise;
    const name = get(printerName);

    a.client.emit("disconnect", new DisconnectEvent());
    a.client.emit("heartbeat", new HeartbeatEvent({ batteryPercents: 55 }));

    expect(get(connectionState)).toBe("connected");
    expect(get(printerName)).toBe(name);
    expect(get(heartbeat)).toBeUndefined();
  });
});

describe("SDK heartbeat-triggered termination (A)", () => {
  it("stops business operations as soon as the SDK starts closing and surfaces a failed close", async () => {
    const gate = makeGate();
    let failClose = true;
    const port = new FakeSerialPort(async () => {
      await gate.promise;
      if (failClose) throw new Error("port close failed");
    });
    h.ports.push(port);
    const promise = connect();
    const client = getClient();
    if (client === undefined) throw new Error("connect did not create a client");
    prepareSdk(client, { heartbeatAutoStart: true });
    const sdk = hookSdk(client);
    sdk.setHeartbeatInterval(5);
    sdk.setHeartbeatMaxFails(1);
    hookProtocol(client).heartbeat = async () => {
      throw new Error("heartbeat failed");
    };
    const newPrintTask = vi.spyOn(client.protocol, "newPrintTask");
    await promise;
    expect(get(connectionState)).toBe("connected");

    // The real SDK timer reaches its failure threshold and calls disconnect().
    await waitFor(() => get(connectionState) === "disconnecting");
    expect(port.closeCalls).toBe(1);
    expect(getClient()).toBeUndefined();

    await expect(printLabel(canvasJson, labelProps("top"), { quantity: 1 }))
      .rejects.toThrow("Printer not connected");
    expect(newPrintTask).not.toHaveBeenCalled();
    await connect();
    expect(selectConnectionType("serial")).toBe(false);
    expect(h.requested).toBe(1);

    gate.resolve();
    await waitFor(() => get(connectionState) === "error");
    expect(get(connectionError)).toContain("port close failed");

    // Still no business operation after the failed close.
    await expect(printLabel(canvasJson, labelProps("top"), { quantity: 1 }))
      .rejects.toThrow("Printer not connected");
    expect(newPrintTask).not.toHaveBeenCalled();

    failClose = false;
    await expect(recoverConnection()).resolves.toBe(true);
    expect(get(connectionState)).toBe("disconnected");
    expect(port.closeCalls).toBe(2);

    const retry = startConnect();
    await retry.promise;
    expect(get(connectionState)).toBe("connected");
  });
});

describe("print cleanup during termination (B)", () => {
  const mockProtocolEnd = (client: NiimbotAbstractClient) =>
    vi.spyOn(client.protocol, "printEnd").mockResolvedValue(true);

  const fakeTask = () => {
    const task = {
      printInit: vi.fn<() => Promise<void>>(),
      printPage: vi.fn(async () => undefined),
      waitForPageFinished: vi.fn(async () => undefined),
      waitForFinished: vi.fn(async () => undefined),
      printEnd: vi.fn(async () => true),
    };
    return task;
  };

  it("settles a B21 print while the serial write and port close are pending, then requires close recovery", async () => {
    const writeGate = makeGate();
    const closeGate = makeGate();
    const port = new FakeSerialPort(() => closeGate.promise);
    const commands: number[] = [];
    port.writable = new WritableStream({
      write(bytes) {
        commands.push(...PacketParser.parsePacketBundle(bytes).map(packet => packet.command));
        return writeGate.promise;
      },
    });
    h.ports.push(port);
    const opening = connect();
    const client = getClient();
    if (!client) throw new Error("connect did not create a client");
    prepareSdk(client);
    await opening;
    vi.spyOn(client, "getPrintTaskType").mockReturnValue("B21_V1");
    // Isolate the final exchange. PrintEnd itself runs through the SDK's
    // real packet encoder, mutex, pacing and WritableStream writer.
    vi.spyOn(client.protocol, "newPrintTask").mockReturnValue(fakeTask() as never);
    const heartbeatStart = vi.spyOn(client, "startHeartbeat");
    const printing = printLabel(canvasJson, labelProps("top")).catch((error: Error) => error);
    await waitFor(() => commands.length === 1);
    const closing = disconnect();
    await macrotask();

    expect(get(printState)).toBe("idle");
    expect(await printing).toBeInstanceOf(PrintDisconnectedError);
    expect(get(connectionState)).toBe("disconnecting");
    expect(port.readable?.locked).toBe(false);
    expect(port.writable.locked).toBe(false);
    expect(port.closeCalls).toBe(1);
    await connect();
    expect(h.requested).toBe(1);

    closeGate.reject(new Error("port close failed"));
    await expect(closing).rejects.toThrow("port close failed");
    await connect();
    expect(get(connectionState)).toBe("error");
    expect(h.requested).toBe(1);
    port.closeImpl = async () => undefined;
    expect(await recoverConnection()).toBe(true);
    expect(port.closeCalls).toBe(2);

    const fresh = startConnect();
    await fresh.promise;
    writeGate.reject(new Error("old serial write failed"));
    await macrotask();
    expect(getClient()).toBe(fresh.client);
    expect(get(connectionState)).toBe("connected");
    expect(commands).toEqual([RequestCommandId.PrintEnd]);
    expect(heartbeatStart).not.toHaveBeenCalled();
    expect(client.listenerCount("packetreceived")).toBe(0);
  });

  it("keeps the init failure without sending cleanup or restarting the old heartbeat during close", async () => {
    const gate = makeGate();
    let failClose = true;
    const a = startConnect(async () => {
      await gate.promise;
      if (failClose) throw new Error("port close failed");
    });
    await a.promise;

    vi.spyOn(a.client, "getPrintTaskType").mockReturnValue("B21_V1");
    const task = fakeTask();
    const initGate = makeGate();
    task.printInit.mockReturnValue(initGate.promise);
    vi.spyOn(a.client.protocol, "newPrintTask").mockReturnValue(task as never);
    const protocolEnd = mockProtocolEnd(a.client);
    const startHeartbeat = vi.spyOn(a.client, "startHeartbeat");

    const printing = printLabel(canvasJson, labelProps("top"), { quantity: 1 });
    await waitFor(() => task.printInit.mock.calls.length === 1);

    const closing = disconnect();
    await waitFor(() => get(connectionState) === "disconnecting");
    expect(a.port.writable?.locked).toBe(false);

    initGate.reject(new Error("print init failed"));
    await expect(printing).rejects.toThrow("print init failed");
    expect(startHeartbeat).not.toHaveBeenCalled();
    expect(get(printState)).toBe("idle");

    failClose = true;
    gate.resolve();
    await expect(closing).rejects.toThrow("port close failed");
    expect(get(connectionState)).toBe("error");
    expect(protocolEnd).not.toHaveBeenCalled();
    expect(startHeartbeat).not.toHaveBeenCalled();
  });

  it("still checks a changed printhead after printInit before writing a page", async () => {
    const a = startConnect();
    await a.promise;
    const gate = makeGate();
    const task = fakeTask();
    task.printInit.mockReturnValue(gate.promise);
    vi.spyOn(a.client, "getPrintTaskType").mockReturnValue("B21_V1");
    vi.spyOn(a.client.protocol, "newPrintTask").mockReturnValue(task as never);
    mockProtocolEnd(a.client);
    const printing = printLabel(canvasJson, labelProps("top"), { quantity: 1 });
    await waitFor(() => task.printInit.mock.calls.length === 1);
    a.client.emit("printerinfofetched", new PrinterInfoFetchedEvent({
      ...createPrinterInfo(), printheadWidth: 224,
    }));
    gate.resolve();
    await expect(printing).rejects.toThrow(/重新预览|new preview/);
    expect(task.printPage).not.toHaveBeenCalled();
    expect(get(printState)).toBe("idle");
  });

  it("restores the heartbeat after a healthy print completes", async () => {
    const a = startConnect();
    await a.promise;

    vi.spyOn(a.client, "getPrintTaskType").mockReturnValue("B21_V1");
    const task = fakeTask();
    task.printInit.mockResolvedValue(undefined);
    vi.spyOn(a.client.protocol, "newPrintTask").mockReturnValue(task as never);
    const protocolEnd = mockProtocolEnd(a.client);
    const startHeartbeat = vi.spyOn(a.client, "startHeartbeat");

    await printBatch(canvasJson, labelProps("top"), printRows());

    expect(protocolEnd).toHaveBeenCalledTimes(1);
    expect(startHeartbeat).toHaveBeenCalledTimes(1);
    expect(get(connectionState)).toBe("connected");
  });
});

describe("handshake cleanup result reuse (C)", () => {
  it("reuses a fast failed cleanup close and only closes again on explicit recovery", async () => {
    let attempts = 0;
    const fastFail = async () => {
      attempts += 1;
      if (attempts === 1) throw new Error("close failed once");
    };
    const a = startConnect(fastFail, {
      negotiate: async () => {
        throw new Error("negotiate failed");
      },
    });

    await expect(a.promise).rejects.toThrow("negotiate failed");

    expect(a.port.closeCalls).toBe(1);
    expect(get(connectionState)).toBe("error");
    expect(get(connectionError)).toContain("negotiate failed");
    expect(get(connectionError)).toContain("close failed once");
    // The primary cause is vendor/SDK text, so it stays untagged and raw.
    expect(get(connectionFailure)?.reason).toBeUndefined();
    expect(get(connectionFailure)?.detail).toContain("negotiate failed");
    expect(get(connectionFailure)?.closeError).toContain("close failed once");

    await expect(printLabel(canvasJson, labelProps("top"), { quantity: 1 }))
      .rejects.toThrow("Printer not connected");
    await connect();
    expect(h.requested).toBe(1);

    await expect(recoverConnection()).resolves.toBe(true);
    expect(a.port.closeCalls).toBe(2);
    expect(get(connectionState)).toBe("disconnected");

    const b = startConnect();
    await b.promise;
    expect(get(connectionState)).toBe("connected");
  });

  it("reuses a fast successful cleanup close without retrying it", async () => {
    const a = startConnect(undefined, {
      negotiate: async () => {
        throw new Error("negotiate failed");
      },
    });

    await expect(a.promise).rejects.toThrow("negotiate failed");

    expect(a.port.closeCalls).toBe(1);
    expect(get(connectionState)).toBe("disconnected");
    expect(get(connectionError)).toContain("negotiate failed");

    const b = startConnect();
    await b.promise;
    expect(get(connectionState)).toBe("connected");
  });

  it("does not treat the connect pre-clean as a termination close", async () => {
    const a = startConnect();
    await a.promise;

    await disconnect();

    expect(a.port.closeCalls).toBe(1);
    expect(get(connectionState)).toBe("disconnected");
    expect(get(connectionError)).toBe("");

    const b = startConnect();
    await b.promise;
    expect(get(connectionState)).toBe("connected");
  });
});

describe("handshake exit paths release acquired resources (D)", () => {
  it("releases both stream locks when an unplug happens before the handshake resumes", async () => {
    const negotiateGate = makeGate();
    const a = startConnect(undefined, { negotiate: () => negotiateGate.promise });
    const startHeartbeat = vi.spyOn(a.client, "startHeartbeat");

    await waitFor(() => a.port.readable?.locked === true && a.port.writable?.locked === true);
    a.port.dispatchEvent(new Event("disconnect"));
    negotiateGate.resolve();

    await a.promise;
    await waitFor(() => get(connectionState) === "disconnected");

    expect(a.port.readable?.locked).toBe(false);
    expect(a.port.writable?.locked).toBe(false);
    expect(a.port.closeCalls).toBe(0);
    expect(startHeartbeat).not.toHaveBeenCalled();
    expect(getClient()).toBeUndefined();
    expect(get(connectionError)).toContain("lost during setup");
    expect(get(connectionFailure)).toEqual({ reason: { code: "lost-during-setup" } });

    const b = startConnect();
    await b.promise;
    expect(get(connectionState)).toBe("connected");
  });

  it("releases the writer and closes the port once when getReader fails after it", async () => {
    const port = new FakeSerialPort();
    const preReader = port.readable!.getReader();
    h.ports.push(port);
    const promise = connect();
    const client = getClient();
    if (client === undefined) throw new Error("connect did not create a client");
    prepareSdk(client);

    await expect(promise).rejects.toThrow();

    expect(port.closeCalls).toBe(1);
    expect(port.writable?.locked).toBe(false);
    expect(get(connectionState)).toBe("disconnected");

    preReader.releaseLock();
    const b = startConnect();
    await b.promise;
    expect(get(connectionState)).toBe("connected");
  });

  it("closes once when fetchRfidInfo fails outside the SDK cleanup", async () => {
    const a = startConnect();
    hookSdk(a.client).fetchRfidInfo = async () => {
      throw new Error("rfid failed");
    };

    await expect(a.promise).rejects.toThrow("rfid failed");

    expect(a.port.closeCalls).toBe(1);
    expect(a.port.writable?.locked).toBe(false);
    expect(get(connectionState)).toBe("disconnected");

    const b = startConnect();
    await b.promise;
    expect(get(connectionState)).toBe("connected");
  });

  it.each([
    new DOMException("Access denied", "SecurityError"),
    new DOMException("Port unavailable", "NotFoundError"),
    new Error("NotFoundError: user cancelled"),
  ])("retains actual serial picker failures: %s", async error => {
    vi.stubGlobal("navigator", { serial: { requestPort: async () => { throw error; } } });
    detectTransports();
    await expect(connect()).rejects.toBe(error);
    expect(get(connectionError)).toContain(error.message);
    expect(get(connectionState)).toBe("disconnected");
  });

  it("preserves NotFoundError after the serial port has already been chosen", async () => {
    const error = new DOMException("No port selected by the user.", "NotFoundError");
    const attempt = startConnect(undefined, { negotiate: async () => { throw error; } });
    await expect(attempt.promise).rejects.toThrow(error.message);
    expect(attempt.port.openCalls).toBe(1);
    expect(attempt.port.closeCalls).toBe(1);
    expect(get(connectionState)).toBe("disconnected");
    expect(get(connectionError)).toContain(error.message);
  });

  it("retries after the user cancels the port chooser", async () => {
    let requests = 0;
    vi.stubGlobal("navigator", {
      serial: {
        requestPort: async () => {
          requests += 1;
          if (requests === 1) throw new DOMException(
            "Failed to execute 'requestPort' on 'Serial': No port selected by the user.", "NotFoundError",
          );
          const port = h.ports.shift();
          if (port === undefined) throw new Error("no fake port queued");
          return port;
        },
      },
    });

    detectTransports();
    const first = connect();
    const client = getClient();
    if (client === undefined) throw new Error("connect did not create a client");
    prepareSdk(client);

    await expect(first).resolves.toBeUndefined();
    expect(get(connectionState)).toBe("disconnected");
    expect(get(connectionError)).toBe("");
    expect(get(connectionFailure)).toBeUndefined();
    expect(getClient()).toBeUndefined();

    const retry = startConnect();
    await retry.promise;
    expect(requests).toBe(2);
    expect(get(connectionState)).toBe("connected");
  });
});

describe("session-scoped state publishes (E)", () => {
  it("keeps connection B intact when an old session's heartbeat closes late", async () => {
    const a = startConnect();
    await a.promise;
    const heartbeatGate = makeGate();
    hookSdk(a.client).setHeartbeatMaxFails(1);
    hookProtocol(a.client).heartbeat = () => heartbeatGate.promise;
    const lateHeartbeat = a.client.fetchHeartbeatData();
    await macrotask();

    await disconnect();
    expect(get(connectionState)).toBe("disconnected");

    const b = startConnect();
    await b.promise;
    b.client.emit("heartbeat", new HeartbeatEvent({ batteryPercents: 63 }));
    b.client.emit("printerinfofetched", new PrinterInfoFetchedEvent(createPrinterInfo()));
    const bName = get(printerName);
    expect(get(heartbeat)?.batteryPercents).toBe(63);

    vi.spyOn(b.client, "getPrintTaskType").mockReturnValue("B21_V1");
    const aFactory = vi.spyOn(a.client.protocol, "newPrintTask");
    const bFactory = vi.spyOn(b.client.protocol, "newPrintTask");
    const task = {
      printInit: vi.fn(async () => undefined),
      printPage: vi.fn(async () => undefined),
      waitForPageFinished: vi.fn(async () => undefined),
      waitForFinished: vi.fn(async () => undefined),
      printEnd: vi.fn(async () => true),
    };
    bFactory.mockReturnValue(task as never);
    vi.spyOn(b.client.protocol, "printEnd").mockResolvedValue(true);

    heartbeatGate.reject(new Error("heartbeat failed"));
    await lateHeartbeat.catch(() => undefined);
    await macrotask();

    expect(get(connectionState)).toBe("connected");
    expect(get(printerName)).toBe(bName);
    expect(get(heartbeat)?.batteryPercents).toBe(63);
    expect(get(connectionError)).toBe("");
    expect(getClient()).toBe(b.client);

    await printLabel(canvasJson, labelProps("top"), { quantity: 1 });
    expect(bFactory).toHaveBeenCalledTimes(1);
    expect(aFactory).not.toHaveBeenCalled();
    expect(task.printInit).toHaveBeenCalledTimes(1);
    expect(get(connectionState)).toBe("connected");
  });
});

describe("explicit recovery boundary (F)", () => {
  it("does not close again from a second in-flight heartbeat and keeps the error", async () => {
    const gate1 = makeGate();
    const gate2 = makeGate();
    let failClose = true;
    const port = new FakeSerialPort(async () => {
      if (failClose) throw new Error("port close failed");
    });
    h.ports.push(port);
    const promise = connect();
    const client = getClient();
    if (client === undefined) throw new Error("connect did not create a client");
    prepareSdk(client);
    hookSdk(client).setHeartbeatMaxFails(1);
    let calls = 0;
    hookProtocol(client).heartbeat = () => {
      calls += 1;
      return calls === 1 ? gate1.promise : gate2.promise;
    };
    await promise;

    const first = client.fetchHeartbeatData();
    const second = client.fetchHeartbeatData();
    await macrotask();

    gate1.reject(new Error("heartbeat 1 failed"));
    await first.catch(() => undefined);
    await waitFor(() => get(connectionState) === "error");
    expect(port.closeCalls).toBe(1);
    expect(get(connectionError)).toContain("port close failed");

    gate2.reject(new Error("heartbeat 2 failed"));
    await second.catch(() => undefined);
    await macrotask();

    // The second SDK-triggered close must not run without explicit recovery.
    expect(get(connectionState)).toBe("error");
    expect(port.closeCalls).toBe(1);
    expect(get(connectionError)).toContain("port close failed");

    failClose = false;
    await expect(recoverConnection()).resolves.toBe(true);
    expect(port.closeCalls).toBe(2);
    expect(getEventListeners(port, "disconnect")).toHaveLength(0);
    expect(get(connectionState)).toBe("disconnected");

    const b = startConnect();
    await b.promise;
    expect(get(connectionState)).toBe("connected");
  });
});

describe("transport initialization failures (P1-003)", () => {
  it("closes the port once when the readable stream is missing after open", async () => {
    const port = new FakeSerialPort();
    port.readable = null;
    h.ports.push(port);
    const promise = connect();
    const client = getClient();
    if (client === undefined) throw new Error("connect did not create a client");
    prepareSdk(client);

    await expect(promise).rejects.toThrow("Port is not readable");
    await macrotask();

    expect(port.closeCalls).toBe(1);
    expect(get(connectionState)).toBe("disconnected");
    expect(get(connectionError)).toContain("not readable");
  });

  it("closes the port once when the writable stream is missing after open", async () => {
    const port = new FakeSerialPort();
    port.writable = null;
    h.ports.push(port);
    const promise = connect();
    const client = getClient();
    if (client === undefined) throw new Error("connect did not create a client");
    prepareSdk(client);

    await expect(promise).rejects.toThrow("Port is not writable");
    await macrotask();

    expect(port.closeCalls).toBe(1);
    expect(get(connectionState)).toBe("disconnected");
    expect(get(connectionError)).toContain("not writable");
  });

  it("does not close a port that never opened", async () => {
    const port = new FakeSerialPort();
    port.open = vi.fn(async () => {
      throw new Error("open failed");
    });
    h.ports.push(port);
    const promise = connect();
    const client = getClient();
    if (client === undefined) throw new Error("connect did not create a client");
    prepareSdk(client);

    await expect(promise).rejects.toThrow("open failed");
    await macrotask();

    expect(port.closeCalls).toBe(0);
    expect(get(connectionState)).toBe("disconnected");
  });

  it("keeps both errors when the early cleanup close fails and recovers on user action", async () => {
    const port = new FakeSerialPort();
    port.readable = null;
    let failClose = true;
    const closeMock = vi.fn(async () => {
      if (failClose) throw new Error("early close failed");
    });
    port.close = closeMock;
    h.ports.push(port);
    const promise = connect();
    const client = getClient();
    if (client === undefined) throw new Error("connect did not create a client");
    prepareSdk(client);

    await expect(promise).rejects.toThrow("not readable");
    await macrotask();

    expect(closeMock).toHaveBeenCalledTimes(1);
    expect(get(connectionState)).toBe("error");
    expect(get(connectionError)).toContain("not readable");
    expect(get(connectionError)).toContain("early close failed");
    await expect(printLabel(canvasJson, labelProps("top"), { quantity: 1 }))
      .rejects.toThrow("Printer not connected");

    failClose = false;
    await expect(recoverConnection()).resolves.toBe(true);
    expect(closeMock).toHaveBeenCalledTimes(2);
    expect(get(connectionState)).toBe("disconnected");

    const b = startConnect();
    await b.promise;
    expect(get(connectionState)).toBe("connected");
  });
});

describe("session-scoped selection and unplug recovery (G/H/J)", () => {
  it("works with a frozen picker object and keeps method identity", async () => {
    const port = new FakeSerialPort();
    const serial = Object.freeze({ requestPort: async () => port });
    vi.stubGlobal("navigator", Object.freeze({ serial }));
    detectTransports();
    const picker = serialPicker();

    const promise = connect();
    const client = getClient();
    if (client === undefined) throw new Error("connect did not create a client");
    prepareSdk(client);
    await promise;

    expect(get(connectionState)).toBe("connected");
    expect(serialPicker()).toBe(picker);
    expect(port.open).toBe(FakeSerialPort.prototype.open);
    expect(port.close).toBe(FakeSerialPort.prototype.close);
  });

  it("reuses the same port object without retaining listeners from earlier connections", async () => {
    const port = new FakeSerialPort();
    const thirdParty = vi.fn();
    port.addEventListener("disconnect", thirdParty);
    const picker = async () => port;
    vi.stubGlobal("navigator", { serial: { requestPort: picker } });
    detectTransports();
    const openRef = port.open;
    const closeRef = port.close;

    const first = connect();
    const firstClient = getClient();
    if (firstClient === undefined) throw new Error("connect did not create a client");
    prepareSdk(firstClient);
    await first;
    expect(getEventListeners(port, "disconnect")).toHaveLength(3);
    await disconnect();
    expect(getEventListeners(port, "disconnect")).toEqual([thirdParty]);

    const lateDisconnect = vi.fn();
    firstClient.on("disconnect", lateDisconnect);
    const second = connect();
    const secondClient = getClient();
    if (secondClient === undefined) throw new Error("connect did not create a client");
    prepareSdk(secondClient);
    await second;
    expect(getEventListeners(port, "disconnect")).toHaveLength(3);
    await disconnect();

    expect(port.openCalls).toBe(2);
    expect(port.closeCalls).toBe(2);
    expect(port.open).toBe(openRef);
    expect(port.close).toBe(closeRef);
    expect(serialPicker()).toBe(picker);
    expect(getEventListeners(port, "disconnect")).toEqual([thirdParty]);
    port.dispatchEvent(new Event("disconnect"));
    expect(thirdParty).toHaveBeenCalledOnce();
    expect(lateDisconnect).not.toHaveBeenCalled();
  });

  it("rejects a port lost before the SDK attaches its disconnect listener", async () => {
    const port = new FakeSerialPort();
    const add = port.addEventListener.bind(port);
    vi.spyOn(port, "addEventListener").mockImplementationOnce((type, callback, options) => {
      add(type, callback, options);
      queueMicrotask(() => port.dispatchEvent(new Event("disconnect")));
    });
    h.ports.push(port);
    const opening = connect();
    const client = getClient();
    if (!client) throw new Error("connect did not create a client");
    prepareSdk(client);
    await expect(opening).rejects.toThrow("lost during setup");
    expect(port.openCalls).toBe(0);

    expect(get(connectionState)).toBe("disconnected");
    expect(get(connectionError)).toContain("lost during setup");
    expect(get(connectionFailure)).toEqual({ reason: { code: "lost-during-setup" } });
    expect(getEventListeners(port, "disconnect")).toHaveLength(0);
    expect(port.writable?.locked).toBe(false);
    await expect(printLabel(canvasJson, labelProps("top"))).rejects.toThrow("Printer not connected");
  });

  it("retains unplug detection after an SDK close fails and releases it on physical removal", async () => {
    const port = new FakeSerialPort(async () => { throw new Error("port busy"); });
    const thirdParty = vi.fn();
    port.addEventListener("disconnect", thirdParty);
    h.ports.push(port);
    const opening = connect();
    const client = getClient();
    if (!client) throw new Error("connect did not create a client");
    prepareSdk(client);
    await opening;
    await expect(disconnect()).rejects.toThrow("port busy");
    expect(get(connectionState)).toBe("error");

    port.dispatchEvent(new Event("disconnect"));
    await macrotask();
    expect(getEventListeners(port, "disconnect")).toEqual([thirdParty]);
    expect(thirdParty).toHaveBeenCalledOnce();
    expect(await recoverConnection()).toBe(true);
    expect(port.closeCalls).toBe(1);
    expect(get(connectionState)).toBe("disconnected");
  });

  it("ends the error state after an unplug without closing the old port again", async () => {
    const port = new FakeSerialPort();
    port.readable = null;
    let failClose = true;
    const closeMock = vi.fn(async () => {
      if (failClose) throw new Error("early close failed");
    });
    port.close = closeMock;
    h.ports.push(port);
    const promise = connect();
    const client = getClient();
    if (client === undefined) throw new Error("connect did not create a client");
    prepareSdk(client);

    await expect(promise).rejects.toThrow("not readable");
    await macrotask();
    expect(get(connectionState)).toBe("error");
    expect(closeMock).toHaveBeenCalledTimes(1);

    port.dispatchEvent(new Event("disconnect"));
    failClose = false;
    await expect(recoverConnection()).resolves.toBe(true);

    expect(get(connectionState)).toBe("disconnected");
    expect(closeMock).toHaveBeenCalledTimes(1);

    const next = new FakeSerialPort();
    h.ports.push(next);
    const retry = startConnect();
    await retry.promise;
    expect(get(connectionState)).toBe("connected");
  });

  it("keeps retrying the early close without an unplug and only recovers when it succeeds", async () => {
    const port = new FakeSerialPort();
    port.readable = null;
    const closeMock = vi.fn(async () => {
      const call = closeMock.mock.calls.length;
      if (call <= 2) throw new Error(`early close failed ${call}`);
    });
    port.close = closeMock;
    h.ports.push(port);
    const promise = connect();
    const client = getClient();
    if (client === undefined) throw new Error("connect did not create a client");
    prepareSdk(client);

    await expect(promise).rejects.toThrow("not readable");
    await macrotask();
    expect(closeMock).toHaveBeenCalledTimes(1);
    expect(get(connectionState)).toBe("error");

    await expect(recoverConnection()).resolves.toBe(false);
    expect(closeMock).toHaveBeenCalledTimes(2);
    expect(get(connectionState)).toBe("error");
    expect(get(connectionError)).toContain("early close failed 2");

    await expect(recoverConnection()).resolves.toBe(true);
    expect(closeMock).toHaveBeenCalledTimes(3);
    expect(get(connectionState)).toBe("disconnected");

    const next = new FakeSerialPort();
    h.ports.push(next);
    const retry = startConnect();
    await retry.promise;
    expect(get(connectionState)).toBe("connected");
  });
});

describe("device info snapshots and refresh (P1-004)", () => {
  it("publishes the info and RFID snapshots reported by the session", async () => {
    const a = startConnect();
    await a.promise;

    a.client.emit(
      "printerinfofetched",
      new PrinterInfoFetchedEvent({
        ...createPrinterInfo(),
        modelId: 7,
        hardwareVersion: "HW-1",
        softwareVersion: "FW-2",
      }),
    );
    a.client.emit(
      "rfidinfofetched",
      new RfidInfoFetchedEvent({
        labelRfidInfo: {
          tagPresent: true,
          uuid: "u",
          barCode: "b",
          serialNumber: "s",
          allPaper: 5000,
          usedPaper: 0,
          consumablesType: LabelType.WithGaps,
        },
        paperInfo: { valid: true, paperWidth: 50, paperHeight: 30, paperType: LabelType.WithGaps },
        ribbonRfidInfo: {
          tagPresent: false,
          uuid: "r",
          barCode: "r",
          serialNumber: "r",
          allPaper: 0,
          usedPaper: 0,
          consumablesType: LabelType.Continuous,
        },
      }),
    );

    expect(get(printerInfo)?.modelId).toBe(7);
    expect(get(printerInfo)?.hardwareVersion).toBe("HW-1");
    expect(get(printerInfo)?.softwareVersion).toBe("FW-2");
    expect(get(rfidInfo)?.labelRfidInfo?.tagPresent).toBe(true);
    expect(get(rfidInfo)?.labelRfidInfo?.usedPaper).toBe(0);
    expect(get(rfidInfo)?.paperInfo?.paperWidth).toBe(50);
    expect(get(rfidInfo)?.ribbonRfidInfo?.tagPresent).toBe(false);
  });

  it("shares one refresh, blocks during printing and never starts a print task", async () => {
    const a = startConnect();
    await a.promise;
    const gate = makeGate();
    const fetchPrinter = vi.spyOn(a.client, "fetchPrinterInfo").mockImplementation(async () => {
      await gate.promise;
      return createPrinterInfo();
    });
    const fetchRfid = vi.spyOn(a.client, "fetchRfidInfo").mockResolvedValue({});
    const taskFactory = vi.spyOn(a.client.protocol, "newPrintTask");

    const first = refreshDeviceInfo();
    const second = refreshDeviceInfo();
    expect(fetchPrinter).toHaveBeenCalledTimes(1);
    expect(get(deviceInfoRefreshing)).toBe(true);

    printState.set("printing");
    await expect(refreshDeviceInfo()).resolves.toBe(false);
    expect(fetchPrinter).toHaveBeenCalledTimes(1);
    printState.set("idle");

    gate.resolve();
    await expect(first).resolves.toBe(true);
    await expect(second).resolves.toBe(true);
    expect(fetchRfid).toHaveBeenCalledTimes(1);
    expect(taskFactory).not.toHaveBeenCalled();
    expect(get(deviceInfoRefreshing)).toBe(false);
  });

  it("surfaces a refresh failure and clears it on retry", async () => {
    const a = startConnect();
    await a.promise;
    const fetchPrinter = vi.spyOn(a.client, "fetchPrinterInfo");
    const fetchRfid = vi.spyOn(a.client, "fetchRfidInfo").mockResolvedValue({});
    a.client.emit(
      "rfidinfofetched",
      new RfidInfoFetchedEvent({ paperInfo: { valid: true, paperWidth: 40, paperHeight: 12 } }),
    );
    const previousRfid = get(rfidInfo);

    fetchPrinter.mockRejectedValueOnce(new Error("read failed"));
    await expect(refreshDeviceInfo()).resolves.toBe(false);
    expect(get(deviceInfoError)).toContain("read failed");
    expect(get(printRefreshPending)).toBe(false);
    expect(get(deviceInfoRefreshing)).toBe(false);
    expect(get(deviceInfoPaperStale)).toBe(true);
    // The failed read keeps the previous snapshot for display, but no new data.
    expect(get(rfidInfo)).toBe(previousRfid);
    expect(fetchRfid).not.toHaveBeenCalled();

    fetchPrinter.mockResolvedValue(createPrinterInfo());
    await expect(refreshDeviceInfo()).resolves.toBe(true);
    expect(get(deviceInfoError)).toBe("");
    expect(get(deviceInfoPaperStale)).toBe(false);
  });


  it("keeps the paper snapshot stale when a retry ends before the RFID read", async () => {
    const a = startConnect();
    await a.promise;
    a.client.emit(
      "rfidinfofetched",
      new RfidInfoFetchedEvent({ paperInfo: { valid: true, paperWidth: 40, paperHeight: 12 } }),
    );
    const fetchPrinter = vi.spyOn(a.client, "fetchPrinterInfo");
    const fetchRfid = vi.spyOn(a.client, "fetchRfidInfo").mockResolvedValue({});

    fetchPrinter.mockRejectedValueOnce(new Error("first read failed"));
    await expect(refreshDeviceInfo()).resolves.toBe(false);
    expect(get(deviceInfoError)).toContain("first read failed");
    expect(get(deviceInfoPaperStale)).toBe(true);

    // Retry: the printer info read is in flight when printing starts; the
    // service must stop before fetchRfidInfo and keep the snapshot stale.
    const gate = makeGate();
    fetchPrinter.mockImplementation(async () => {
      await gate.promise;
      return createPrinterInfo();
    });
    const retry = refreshDeviceInfo();
    expect(get(printRefreshPending)).toBe(false);

    vi.spyOn(a.client, "getPrintTaskType").mockReturnValue("B21_V1");
    const task = {
      printInit: vi.fn<() => Promise<void>>(),
      printPage: vi.fn(async () => undefined),
      waitForPageFinished: vi.fn(async () => undefined),
      waitForFinished: vi.fn(async () => undefined),
      printEnd: vi.fn(async () => true),
    };
    const initGate = makeGate();
    task.printInit.mockReturnValue(initGate.promise);
    vi.spyOn(a.client.protocol, "newPrintTask").mockReturnValue(task as never);
    vi.spyOn(a.client.protocol, "printEnd").mockResolvedValue(true);
    const printing = printLabel(canvasJson, labelProps("top"), { quantity: 1 });
    await waitFor(() => task.printInit.mock.calls.length === 1);
    expect(get(printState)).toBe("sending");

    gate.resolve();
    await expect(retry).resolves.toBe(false);
    expect(fetchRfid).not.toHaveBeenCalled();
    expect(get(deviceInfoError)).toBe("");
    expect(get(deviceInfoPaperStale)).toBe(true);

    initGate.resolve();
    await printing;
    expect(get(printState)).toBe("idle");
    expect(get(deviceInfoPaperStale)).toBe(true);

    fetchPrinter.mockResolvedValue(createPrinterInfo());
    await expect(refreshDeviceInfo()).resolves.toBe(true);
    expect(get(deviceInfoPaperStale)).toBe(false);
    // One fetch from the confirmed printend event and one from this explicit
    // refresh; the event must be emitted only once.
    expect(fetchRfid).toHaveBeenCalledTimes(2);
  });

  it("clears the stale paper state on disconnect and does not leak it to a new session", async () => {
    const a = startConnect();
    await a.promise;
    const fetchPrinter = vi.spyOn(a.client, "fetchPrinterInfo");
    vi.spyOn(a.client, "fetchRfidInfo").mockResolvedValue({});
    fetchPrinter.mockRejectedValueOnce(new Error("read failed"));
    await expect(refreshDeviceInfo()).resolves.toBe(false);
    expect(get(deviceInfoPaperStale)).toBe(true);

    await disconnect();
    expect(get(deviceInfoPaperStale)).toBe(false);

    const b = startConnect();
    await b.promise;
    expect(get(deviceInfoPaperStale)).toBe(false);
    expect(get(deviceInfoError)).toBe("");
  });

  it("ignores a refresh and events from a previous session", async () => {
    const a = startConnect();
    await a.promise;
    const gate = makeGate();
    vi.spyOn(a.client, "fetchPrinterInfo").mockImplementation(async () => {
      await gate.promise;
      return createPrinterInfo();
    });
    vi.spyOn(a.client, "fetchRfidInfo").mockResolvedValue({});
    const pending = refreshDeviceInfo();

    await disconnect();
    expect(get(printRefreshPending)).toBe(false);
    expect(get(deviceInfoRefreshing)).toBe(false);

    const b = startConnect();
    await b.promise;
    b.client.emit(
      "printerinfofetched",
      new PrinterInfoFetchedEvent({ ...createPrinterInfo(), hardwareVersion: "B-HW" }),
    );
    expect(get(printerInfo)?.hardwareVersion).toBe("B-HW");

    gate.resolve();
    await expect(pending).resolves.toBe(false);
    a.client.emit(
      "printerinfofetched",
      new PrinterInfoFetchedEvent({ ...createPrinterInfo(), hardwareVersion: "A-HW" }),
    );

    expect(get(printerInfo)?.hardwareVersion).toBe("B-HW");
    expect(get(connectionState)).toBe("connected");
    expect(get(deviceInfoError)).toBe("");
  });

  it.each(["printer", "rfid"])("holds valid-snapshot submissions before printInit during %s reads", async phase => {
    const a = startConnect();
    await a.promise;
    const gate = makeGate();
    const fetchPrinter = vi.spyOn(a.client, "fetchPrinterInfo").mockImplementation(async () => {
      if (phase === "printer") await gate.promise;
      return createPrinterInfo();
    });
    const fetchRfid = vi.spyOn(a.client, "fetchRfidInfo").mockImplementation(async () => {
      if (phase === "rfid") await gate.promise;
      return {};
    });
    const task = {
      printInit: vi.fn<() => Promise<void>>(),
      printPage: vi.fn(async () => undefined),
      waitForPageFinished: vi.fn(async () => undefined),
      waitForFinished: vi.fn(async () => undefined),
      printEnd: vi.fn(async () => true),
    };
    const initGate = makeGate();
    task.printInit.mockReturnValue(initGate.promise);
    vi.spyOn(a.client, "getPrintTaskType").mockReturnValue("B21_V1");
    const createTask = vi.spyOn(a.client.protocol, "newPrintTask").mockReturnValue(task as never);
    vi.spyOn(a.client.protocol, "printEnd").mockResolvedValue(true);
    const rows = ["AX", "BY"].map((sku, i) => ({ ...printRows()[0], sourceRow: i + 1, values: { sku } }));
    expect(get(deviceInfoPaperStale)).toBe(false);
    const pending = refreshDeviceInfo();
    if (phase === "rfid") await waitFor(() => fetchRfid.mock.calls.length === 1);
    expect(get(printRefreshPending)).toBe(true);
    const busy = { failure: { reason: { code: "device-refresh" } } };
    await expect(printLabel(canvasJson, labelProps("top"))).rejects.toMatchObject(busy);
    await expect(printBatch(canvasJson, labelProps("top"), rows)).rejects.toMatchObject(busy);
    expect(get(printState)).toBe("idle");
    expect(fetchRfid).toHaveBeenCalledTimes(phase === "printer" ? 0 : 1);
    gate.resolve();
    await expect(pending).resolves.toBe(true);
    expect(get(printRefreshPending)).toBe(false);
    expect(get(deviceInfoRefreshing)).toBe(false);
    expect(get(deviceInfoPaperStale)).toBe(false);
    expect(createTask).not.toHaveBeenCalled();
    expect(task.printPage).not.toHaveBeenCalled();

    const printing = printBatch(canvasJson, labelProps("top"), rows);
    await waitFor(() => task.printInit.mock.calls.length === 1);
    expect(get(printState)).toBe("sending");
    await expect(refreshDeviceInfo()).resolves.toBe(false);
    expect(fetchPrinter).toHaveBeenCalledTimes(1);
    expect(fetchRfid).toHaveBeenCalledTimes(1);
    initGate.resolve();
    await printing;
    expect(createTask).toHaveBeenCalledTimes(1);
    expect(task.printPage).toHaveBeenCalledTimes(2);
    expect(get(printState)).toBe("idle");
  });

  it("does not continue an old refresh after a newer session starts", async () => {
    const a = startConnect();
    await a.promise;
    const gate = makeGate();
    vi.spyOn(a.client, "fetchPrinterInfo").mockImplementation(async () => {
      await gate.promise;
      return createPrinterInfo();
    });
    const fetchRfid = vi.spyOn(a.client, "fetchRfidInfo").mockResolvedValue({});
    const pending = refreshDeviceInfo();

    await disconnect();
    const b = startConnect();
    await b.promise;
    b.client.emit(
      "printerinfofetched",
      new PrinterInfoFetchedEvent({ ...createPrinterInfo(), hardwareVersion: "B-HW" }),
    );

    gate.resolve();
    await expect(pending).resolves.toBe(false);
    expect(fetchRfid).not.toHaveBeenCalled();
    expect(get(connectionState)).toBe("connected");
    expect(get(printerInfo)?.hardwareVersion).toBe("B-HW");
    expect(get(deviceInfoRefreshing)).toBe(false);
    expect(get(deviceInfoError)).toBe("");
  });

});
