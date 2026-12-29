import { getClient } from "$/test/current-client";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { get } from "svelte/store";
import {
  ConnectResult,
  DisconnectEvent,
  FirmwareProgressEvent,
  createPrinterInfo,
  type NiimbotAbstractClient,
} from "@mmote/niimbluelib";
import {
  connect,
  connectionSessionRevision,
  connectionState,
  detectTransports,
  disconnect,
  firmwareUpdate,
  heartbeatRunning,
  printLabel,
  printerName,
  printState,
  readDeviceSettings,
  refreshDeviceInfo,
  runFirmwareUpgrade,
  startPrinterHeartbeat,
} from "$/printer";
import type { FabricJson, LabelProps } from "$/types";

/**
 * D07 real-SDK firmware upload.
 *
 * Uses the production connection service and the real niimbluelib 0.50.1
 * client with a fake Web Serial port. Only the browser boundary and the
 * handshake reads are replaced; the app's session ownership, heartbeat and
 * disconnect paths run for real. The SDK upload itself is replaced by a spy so
 * the test can inspect the exact image bytes/version the service forwards and
 * release the pending promise at a chosen moment; the SDK's packet, CRC and
 * chunk implementation is untouched production code.
 */

type SdkHooks = {
  setHeartbeatAutoStart: (value: boolean) => void;
  connectNegotiate: () => Promise<void>;
  fetchPrinterInfo: () => Promise<unknown>;
  fetchRfidInfo: () => Promise<unknown>;
};

const hookSdk = (client: NiimbotAbstractClient): SdkHooks => client as unknown as SdkHooks;

const h = vi.hoisted(() => ({
  ports: [] as unknown[],
}));

class FakeSerialPort extends EventTarget {
  readable: ReadableStream<Uint8Array> | null;
  writable: WritableStream<Uint8Array> | null;
  openCalls = 0;
  closeCalls = 0;

  constructor() {
    super();
    this.readable = new ReadableStream<Uint8Array>({ start() {} });
    this.writable = new WritableStream<Uint8Array>();
  }

  async open(): Promise<void> {
    this.openCalls += 1;
  }

  async close(): Promise<void> {
    this.closeCalls += 1;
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

const macrotask = () => new Promise(resolve => setTimeout(resolve, 0));
const waitFor = async (predicate: () => boolean): Promise<void> => {
  for (let i = 0; i < 200; i += 1) {
    if (predicate()) return;
    await macrotask();
  }
  throw new Error("condition was not reached");
};

const prepareSdk = (client: NiimbotAbstractClient): void => {
  const sdk = hookSdk(client);
  sdk.setHeartbeatAutoStart(false);
  sdk.connectNegotiate = async () => {
    client.getPrinterInfo().connectResult = ConnectResult.Connected;
  };
  sdk.fetchPrinterInfo = async () => createPrinterInfo();
  sdk.fetchRfidInfo = async () => ({});
};

const startConnect = () => {
  const port = new FakeSerialPort();
  h.ports.push(port);
  const promise = connect();
  const client = getClient();
  if (client === undefined) throw new Error("connect did not create a client");
  prepareSdk(client);
  return { promise, client, port };
};

const firmwareImage = (length = 450): Uint8Array =>
  Uint8Array.from({ length }, (_, index) => index & 0xff);

const labelProps: LabelProps = {
  printDirection: "top",
  dpmm: 8,
  size: { width: 13, height: 5 },
};
const canvasJson = { version: "test", objects: [] } as unknown as FabricJson;

beforeEach(() => {
  h.ports.length = 0;
  Object.defineProperty(globalThis, "localStorage", {
    configurable: true,
    value: new MemoryStorage(),
  });
  vi.stubGlobal("navigator", {
    serial: {
      requestPort: async () => {
        const port = h.ports.shift();
        if (port === undefined) throw new Error("no fake port queued");
        return port;
      },
    },
  });

  connectionState.set("disconnected");
  printerName.set("");
  printState.set("idle");
  firmwareUpdate.set(undefined);
  heartbeatRunning.set(false);
  detectTransports();
});

afterEach(async () => {
  try {
    await disconnect();
  } catch {
    // A failed close would leave the error/recovery state for the next test.
  }
  await macrotask();
  vi.unstubAllGlobals();
  firmwareUpdate.set(undefined);
});

describe("firmware upload session behaviour", () => {
  it("advances the connection revision when a session starts and is retired", async () => {
    const initial = get(connectionSessionRevision);
    const { promise } = startConnect();
    await promise;
    expect(get(connectionSessionRevision)).toBe(initial + 1);

    await disconnect();
    expect(get(connectionSessionRevision)).toBe(initial + 2);
  });

  it("forwards the complete image and version, reports chunks and disconnects after success", async () => {
    const { promise, client, port } = startConnect();
    await promise;
    const image = firmwareImage();
    let release!: () => void;
    const gate = new Promise<void>(resolve => { release = resolve; });
    let received: { data: Uint8Array; version: string } | undefined;
    const upload = vi.spyOn(client.protocol, "firmwareUpgrade").mockImplementation(
      async (data, version) => {
        received = { data, version };
        client.emit("firmwareprogress", new FirmwareProgressEvent(1, 3));
        await gate;
        client.emit("firmwareprogress", new FirmwareProgressEvent(3, 3));
      },
    );

    const run = runFirmwareUpgrade(image, "1.05");
    await macrotask();

    expect(upload).toHaveBeenCalledTimes(1);
    // The real bytes are passed through unchanged, not a truncated copy.
    expect(received?.data).toBe(image);
    expect(received?.version).toBe("1.05");
    expect(get(firmwareUpdate)).toMatchObject({
      state: "running",
      currentChunk: 1,
      totalChunks: 3,
    });
    expect(get(heartbeatRunning)).toBe(false);

    release();
    await expect(run).resolves.toBe(true);
    expect(get(firmwareUpdate)).toMatchObject({
      state: "succeeded",
      finalizing: false,
      currentChunk: 3,
      totalChunks: 3,
    });
    expect(get(connectionState)).toBe("disconnected");
    expect(getClient()).toBeUndefined();
    expect(port.closeCalls).toBe(1);
    expect(port.writable?.locked).toBe(false);
  });

  it("ignores a double trigger and never starts a second SDK upload", async () => {
    const { promise, client } = startConnect();
    await promise;
    let release!: () => void;
    const upload = vi.spyOn(client.protocol, "firmwareUpgrade").mockImplementation(
      () => new Promise<void>(resolve => { release = resolve; }),
    );

    const first = runFirmwareUpgrade(firmwareImage(), "1.0");
    const second = await runFirmwareUpgrade(firmwareImage(), "1.0");
    expect(second).toBe(false);
    expect(upload).toHaveBeenCalledTimes(1);

    release();
    await expect(first).resolves.toBe(true);
  });

  it("keeps the connection and restores a running heartbeat after a failed upload", async () => {
    const { promise, client } = startConnect();
    await promise;
    expect(startPrinterHeartbeat()).toBe(true);
    expect(get(heartbeatRunning)).toBe(true);
    vi.spyOn(client.protocol, "firmwareUpgrade").mockRejectedValue(
      new Error("Firmware check error (maybe CRC does not match)"),
    );

    await expect(runFirmwareUpgrade(firmwareImage(), "1.05")).resolves.toBe(false);

    expect(get(firmwareUpdate)).toMatchObject({
      state: "failed",
      detail: "Firmware check error (maybe CRC does not match)",
    });
    expect(get(connectionState)).toBe("connected");
    expect(get(heartbeatRunning)).toBe(true);
    // A late progress event from the failed run cannot revive or alter it.
    client.emit("firmwareprogress", new FirmwareProgressEvent(9, 9));
    expect(get(firmwareUpdate)).toMatchObject({ state: "failed" });
    // The retained session and its heartbeat still permit an explicit retry.
    expect(getClient()).toBe(client);
  });

  it("marks an upload interrupted on a disconnect and ignores its late success", async () => {
    const a = startConnect();
    await a.promise;
    let release!: () => void;
    const upload = vi.spyOn(a.client.protocol, "firmwareUpgrade").mockImplementation(
      () => new Promise<void>(resolve => { release = resolve; }),
    );

    const run = runFirmwareUpgrade(firmwareImage(), "1.05");
    await waitFor(() => upload.mock.calls.length === 1);
    await disconnect();
    expect(get(firmwareUpdate)).toEqual({ state: "interrupted", commit: "not-sent" });

    const b = startConnect();
    await b.promise;
    expect(get(firmwareUpdate)).toBeUndefined();
    release();
    await expect(run).resolves.toBe(false);

    // The old promise must not disconnect or otherwise change session B.
    expect(get(connectionState)).toBe("connected");
    expect(getClient()).toBe(b.client);
    expect(get(firmwareUpdate)).toBeUndefined();
  });

  it("rejects empty data and invalid versions before touching the client", async () => {
    const { promise, client } = startConnect();
    await promise;
    const upload = vi.spyOn(client.protocol, "firmwareUpgrade");

    await expect(runFirmwareUpgrade(new Uint8Array(0), "1.0")).resolves.toBe(false);
    await expect(runFirmwareUpgrade(firmwareImage(4), "")).resolves.toBe(false);
    await expect(runFirmwareUpgrade(firmwareImage(4), "1.256")).resolves.toBe(false);
    await expect(runFirmwareUpgrade(firmwareImage(4), "999.1")).resolves.toBe(false);

    expect(upload).not.toHaveBeenCalled();
    expect(get(firmwareUpdate)).toBeUndefined();
    expect(get(connectionState)).toBe("connected");
  });

  it("blocks printing for the whole upload without sending a print task", async () => {
    const { promise, client } = startConnect();
    await promise;
    let release!: () => void;
    const upload = vi.spyOn(client.protocol, "firmwareUpgrade").mockImplementation(
      () => new Promise<void>(resolve => { release = resolve; }),
    );
    const run = runFirmwareUpgrade(firmwareImage(), "1.05");
    await waitFor(() => upload.mock.calls.length === 1);

    await expect(printLabel(canvasJson, labelProps)).rejects.toMatchObject({
      failure: { reason: { code: "firmware-running" } },
    });
    // Reads, refreshes and heartbeat changes share the same device boundary.
    await expect(readDeviceSettings()).resolves.toBe(false);
    await expect(refreshDeviceInfo()).resolves.toBe(false);
    expect(startPrinterHeartbeat()).toBe(false);
    expect(upload).toHaveBeenCalledTimes(1);
    expect(get(printState)).toBe("idle");

    release();
    await expect(run).resolves.toBe(true);
  });

  it("refuses to begin without a connected idle session", async () => {
    await expect(runFirmwareUpgrade(firmwareImage(), "1.0")).resolves.toBe(false);
    expect(get(firmwareUpdate)).toBeUndefined();

    const { promise, client } = startConnect();
    await promise;
    const upload = vi.spyOn(client.protocol, "firmwareUpgrade");
    printState.set("printing");
    await expect(runFirmwareUpgrade(firmwareImage(), "1.0")).resolves.toBe(false);
    expect(upload).not.toHaveBeenCalled();
  });

  it.each([true, false])("AD04 settlement cannot leave a disconnected upload running (success=%s)", async (success) => {
    const { promise, client } = startConnect();
    await promise;
    let finish!: () => void;
    vi.spyOn(client.protocol, "firmwareUpgrade").mockImplementation(() => new Promise<void>((resolve, reject) => {
      finish = () => success ? resolve() : reject(new Error("rejected"));
    }));
    const work = runFirmwareUpgrade(firmwareImage(), "1.0");
    finish();
    queueMicrotask(() => client.emit("disconnect", new DisconnectEvent()));
    await work;
    await macrotask();
    expect(get(connectionState)).not.toBe("connected");
    expect(get(firmwareUpdate)?.state).toBe(success ? "succeeded" : "failed");
  });

  it("AD04 settlement cannot publish A failure over B progress", async () => {
    const { promise, client } = startConnect();
    await promise;
    let fail!: () => void;
    let finishB: (() => void) | undefined;
    vi.spyOn(client.protocol, "firmwareUpgrade")
      .mockImplementationOnce(() => new Promise<void>((_, reject) => { fail = () => reject(new Error("A")); }))
      .mockImplementationOnce(() => new Promise<void>(resolve => { finishB = resolve; }));
    const a = runFirmwareUpgrade(firmwareImage(), "1.0");
    fail();
    let b!: Promise<boolean>;
    queueMicrotask(() => { b = runFirmwareUpgrade(firmwareImage(), "1.1"); });
    await a;
    const actual = get(firmwareUpdate)?.state;
    finishB?.();
    await b;
    expect(actual).toBe(finishB ? "running" : "failed");
  });

  it("AD04 settlement starts the confirmed close before the next upload can enter", async () => {
    const { promise, client } = startConnect();
    await promise;
    let confirm!: () => void;
    const calls = vi.spyOn(client.protocol,"firmwareUpgrade")
      .mockImplementationOnce(() => new Promise<void>(resolve => {confirm=resolve;}))
      .mockImplementationOnce(async () => {throw new Error("B must not start");});
    const a = runFirmwareUpgrade(firmwareImage(), "1.0");
    confirm();
    let b!: Promise<boolean>;
    queueMicrotask(() => {b=runFirmwareUpgrade(firmwareImage(), "1.1");});
    await expect(a).resolves.toBe(true);
    await expect(b).resolves.toBe(false);
    expect(calls).toHaveBeenCalledTimes(1);
    expect(get(firmwareUpdate)).toMatchObject({state:"succeeded",finalizing:false});
  });
});
