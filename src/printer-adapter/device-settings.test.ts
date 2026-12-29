import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import {
  AutoShutdownTime,
  ConnectResult,
  DisconnectEvent,
  NiimbotAbstractClient,
  NiimbotPacket,
  PacketParser,
  RequestCommandId,
  ResponseCommandId,
  SoundSettingsItemType,
  Utils,
  type NiimbotPacket as SdkPacket,
} from "@mmote/niimbluelib";
import type {
  CancelSignal,
  InterruptionKind,
  OperationGuard,
} from "./core";
import {
  publishConfirmedSetting,
  readDeviceSettingsProtocol,
  readSoundEnabled,
  writeDeviceSettingProtocol,
} from "./device-settings";
import { installPrintBridgeHooks } from "./print-bridge";

class SettingsClient extends NiimbotAbstractClient {
  readonly writes: Uint8Array[] = [];
  writer = {
    write: async (data: Uint8Array) => {
      this.writeImpl(data);
    },
  };
  writeImpl: (data: Uint8Array) => void = () => undefined;

  constructor() {
    super();
    this.setHeartbeatAutoStart(false);
    this.setPacketInterval(0);
  }

  async connect() {
    return { result: ConnectResult.Connected };
  }

  async disconnect() {
    this.emit("disconnect", new DisconnectEvent());
  }

  isConnected() {
    return true;
  }

  getType() {
    return "serial";
  }

  async sendRaw(data: Uint8Array, _force?: boolean) {
    const interval = this.getPacketInterval();
    if (interval > 0) await Utils.sleep(interval);
    this.writes.push(data);
    await this.writer.write(data);
  }

  deliver(...packets: SdkPacket[]) {
    this.processRawPacket(Uint8Array.from(packets.flatMap(packet => Array.from(packet.toBytes()))));
  }
}

const guard = (token = "write-1"): OperationGuard => ({
  operation: "setting-write",
  sessionId: "session-1",
  sessionRevision: 1,
  token,
});

const installBridge = (client: SettingsClient, signal = new AbortController().signal) => {
  installPrintBridgeHooks({
    client,
    signal,
    check: () => signal.throwIfAborted(),
  });
};

const soundStateReply = (item: SoundSettingsItemType, value: boolean) =>
  new NiimbotPacket(ResponseCommandId.In_SoundSettings, [2, item, value ? 1 : 0]);

afterEach(() => {
  vi.useRealTimers();
  vi.restoreAllMocks();
});

describe("printer-adapter device settings protocol", () => {
  it("reads the three settings through the real SDK commands and reports partial failure", async () => {
    const client = new SettingsClient();
    const sent: Array<{ command: number; data: number[] }> = [];
    client.writeImpl = (data) => {
      for (const packet of PacketParser.parsePacketBundle(data)) {
        sent.push({ command: packet.command, data: [...packet.data] });
        if (packet.command === RequestCommandId.SoundSettings && packet.data[0] === 2) {
          const item = packet.data[1] as SoundSettingsItemType;
          const value = item === SoundSettingsItemType.PowerSound ? true : false;
          client.deliver(soundStateReply(item, value));
        } else if (packet.command === RequestCommandId.PrinterInfo && packet.data[0] === 7) {
          client.deliver(new NiimbotPacket(
            ResponseCommandId.In_PrinterInfoAutoShutDownTime,
            [AutoShutdownTime.ShutdownTime3],
          ));
        }
      }
    };
    installBridge(client);
    const values = new Map<string, boolean | AutoShutdownTime>();
    const errors: unknown[] = [];
    const summary = await readDeviceSettingsProtocol(client, {
      canContinue: () => true,
      onValue: (field, value) => values.set(field, value),
      onError: (error) => errors.push(error),
    });

    expect(summary).toEqual({ readAny: true, failed: false });
    expect(errors).toEqual([]);
    expect(Object.fromEntries(values)).toEqual({
      powerSound: true,
      connectionSound: false,
      autoShutdownTime: AutoShutdownTime.ShutdownTime3,
    });
    expect(sent).toEqual([
      { command: RequestCommandId.SoundSettings, data: [2, SoundSettingsItemType.PowerSound, 1] },
      { command: RequestCommandId.SoundSettings, data: [2, SoundSettingsItemType.BluetoothConnectionSound, 1] },
      { command: RequestCommandId.PrinterInfo, data: [7] },
    ]);
  });

  it("keeps the other values when one read fails and rejects unsupported auto shutdown values", async () => {
    vi.useFakeTimers();
    const client = new SettingsClient();
    client.writeImpl = (data) => {
      for (const packet of PacketParser.parsePacketBundle(data)) {
        if (packet.command === RequestCommandId.SoundSettings && packet.data[0] === 2) {
          const item = packet.data[1] as SoundSettingsItemType;
          // Suppress the power-sound reply so that read reaches its timeout.
          if (item === SoundSettingsItemType.BluetoothConnectionSound) {
            client.deliver(soundStateReply(item, false));
          }
        } else if (packet.command === RequestCommandId.PrinterInfo && packet.data[0] === 7) {
          client.deliver(new NiimbotPacket(
            ResponseCommandId.In_PrinterInfoAutoShutDownTime,
            [AutoShutdownTime.ShutdownTime2],
          ));
        }
      }
    };
    installBridge(client);
    const values = new Map<string, boolean | AutoShutdownTime>();
    const errors: unknown[] = [];
    const job = readDeviceSettingsProtocol(client, {
      canContinue: () => true,
      onValue: (field, value) => values.set(field, value),
      onError: (error) => errors.push(error),
    });
    await vi.advanceTimersByTimeAsync(1_100);
    const summary = await job;

    expect(summary).toEqual({ readAny: true, failed: true });
    expect(Object.fromEntries(values)).toEqual({
      connectionSound: false,
      autoShutdownTime: AutoShutdownTime.ShutdownTime2,
    });
    expect(`${errors[0]}`).toContain("Timeout waiting response");
    expect(client.listenerCount("packetreceived")).toBe(0);
    expect(vi.getTimerCount()).toBe(0);

    vi.useRealTimers();
    const unsupported = new SettingsClient();
    unsupported.writeImpl = (data) => {
      for (const packet of PacketParser.parsePacketBundle(data)) {
        if (packet.command === RequestCommandId.SoundSettings && packet.data[0] === 2) {
          const item = packet.data[1] as SoundSettingsItemType;
          unsupported.deliver(soundStateReply(item, item === SoundSettingsItemType.PowerSound));
        } else if (packet.command === RequestCommandId.PrinterInfo && packet.data[0] === 7) {
          unsupported.deliver(new NiimbotPacket(
            ResponseCommandId.In_PrinterInfoAutoShutDownTime,
            [9],
          ));
        }
      }
    };
    installBridge(unsupported);
    const unsupportedValues = new Map<string, boolean | AutoShutdownTime>();
    const unsupportedErrors: unknown[] = [];
    await expect(readDeviceSettingsProtocol(unsupported, {
      canContinue: () => true,
      onValue: (field, value) => unsupportedValues.set(field, value),
      onError: (error) => unsupportedErrors.push(error),
    })).resolves.toEqual({ readAny: true, failed: true });
    expect(unsupportedValues.has("autoShutdownTime")).toBe(false);
    expect(`${unsupportedErrors[0]}`).toContain("Unexpected auto shutdown value 9");
  });

  it("ignores a stale sound reply during pacing before the read write", async () => {
    vi.useFakeTimers();
    const client = new SettingsClient();
    client.setPacketInterval(50);
    const controller = new AbortController();
    let checks = 0;
    installBridge(client, controller.signal);
    client.writeImpl = (data) => {
      for (const packet of PacketParser.parsePacketBundle(data)) {
        if (packet.command === RequestCommandId.SoundSettings) {
          client.deliver(soundStateReply(SoundSettingsItemType.PowerSound, false));
        }
      }
    };
    const job = readSoundEnabled(client, SoundSettingsItemType.PowerSound, {
      signal: controller.signal,
      check: () => {
        checks += 1;
        controller.signal.throwIfAborted();
      },
    });
    await vi.advanceTimersByTimeAsync(10);
    client.deliver(soundStateReply(SoundSettingsItemType.PowerSound, true));
    await vi.advanceTimersByTimeAsync(60);
    await expect(job).resolves.toBe(false);
    expect(checks).toBeGreaterThan(0);
    expect(client.listenerCount("packetreceived")).toBe(0);
    expect(vi.getTimerCount()).toBe(0);
  });

  it("filters the other sound item and old value on write, accepts opaque ACK and publishes only confirmed changes", async () => {
    const client = new SettingsClient();
    const sent: number[][] = [];
    client.writeImpl = (data) => {
      for (const packet of PacketParser.parsePacketBundle(data)) {
        if (packet.command !== RequestCommandId.SoundSettings || packet.data[0] !== 1) continue;
        sent.push([...packet.data]);
        if (packet.data[1] === SoundSettingsItemType.BluetoothConnectionSound) {
          client.deliver(
            soundStateReply(SoundSettingsItemType.PowerSound, true),
            new NiimbotPacket(ResponseCommandId.In_SoundSettings, [
              2,
              SoundSettingsItemType.BluetoothConnectionSound,
              0,
            ]),
            new NiimbotPacket(ResponseCommandId.In_SoundSettings, [
              2,
              SoundSettingsItemType.BluetoothConnectionSound,
              1,
            ]),
          );
        } else {
          // Opaque acknowledgement for the other field.
          client.deliver(new NiimbotPacket(ResponseCommandId.In_SoundSettings, [1]));
        }
      }
    };
    installBridge(client);
    const emitted = vi.fn();
    client.on("printerinfofetched", emitted);

    const connection = await writeDeviceSettingProtocol(client, {
      field: "connectionSound",
      value: true,
      guard: guard(),
    }, { resolveGuard: () => undefined });
    expect(connection).toMatchObject({
      field: "connectionSound",
      status: "confirmed",
      value: true,
    });
    expect(emitted).not.toHaveBeenCalled();
    publishConfirmedSetting(client, "connectionSound", true);
    expect(emitted).toHaveBeenCalledTimes(1);
    expect(client.getPrinterInfo().settings.connectionSound).toBe(true);

    const power = await writeDeviceSettingProtocol(client, {
      field: "powerSound",
      value: false,
      guard: guard("write-2"),
    });
    expect(power).toMatchObject({
      field: "powerSound",
      status: "confirmed",
      value: false,
    });
    publishConfirmedSetting(client, "powerSound", false);
    expect(emitted).toHaveBeenCalledTimes(2);
    expect(client.getPrinterInfo().settings.powerSound).toBe(false);
    expect(sent).toEqual([
      [1, SoundSettingsItemType.BluetoothConnectionSound, 1],
      [1, SoundSettingsItemType.PowerSound, 0],
    ]);
  });

  it("classifies explicit refusal and unconfirmed write separately and applies the confirmed auto-shutdown/reset publication rules", async () => {
    const refused = new SettingsClient();
    refused.writeImpl = () => {
      refused.deliver(new NiimbotPacket(ResponseCommandId.In_NotSupported, [0]));
    };
    installBridge(refused);
    const refusal = await writeDeviceSettingProtocol(refused, {
      field: "connectionSound",
      value: true,
      guard: guard(),
    });
    expect(refusal).toMatchObject({
      field: "connectionSound",
      status: "explicitly-rejected",
      error: {
        kind: "explicit-rejection",
        detail: expect.stringContaining("Feature not supported"),
      },
    });

    vi.useFakeTimers();
    const silent = new SettingsClient();
    installBridge(silent);
    const job = writeDeviceSettingProtocol(silent, {
      field: "powerSound",
      value: true,
      guard: guard("write-3"),
    });
    await vi.advanceTimersByTimeAsync(1_100);
    const unconfirmed = await job;
    expect(unconfirmed).toMatchObject({
      field: "powerSound",
      status: "unconfirmed",
      error: {
        kind: "timeout",
        detail: expect.stringContaining("Timeout waiting response"),
      },
    });
    expect(silent.listenerCount("packetreceived")).toBe(0);
    expect(vi.getTimerCount()).toBe(0);
    vi.useRealTimers();

    const writing = new SettingsClient();
    const sent: Array<{ command: number; data: number[] }> = [];
    writing.writeImpl = (data) => {
      for (const packet of PacketParser.parsePacketBundle(data)) {
        sent.push({ command: packet.command, data: [...packet.data] });
        if (packet.command === RequestCommandId.SetAutoShutdownTime) {
          writing.deliver(new NiimbotPacket(ResponseCommandId.In_SetAutoShutdownTime, [1]));
        } else if (packet.command === RequestCommandId.PrinterReset) {
          writing.deliver(new NiimbotPacket(ResponseCommandId.In_PrinterReset, [1]));
        }
      }
    };
    installBridge(writing);
    const notified = vi.fn();
    writing.on("printerinfofetched", notified);
    const shutdown = await writeDeviceSettingProtocol(writing, {
      field: "autoShutdownTime",
      value: "45-or-60-minutes",
      guard: guard("write-4"),
    });
    expect(shutdown).toMatchObject({
      field: "autoShutdownTime",
      status: "confirmed",
      value: "45-or-60-minutes",
    });
    // The SDK auto-shutdown setter already publishes one notification.
    expect(notified).toHaveBeenCalledTimes(1);
    expect(writing.getPrinterInfo().settings.autoShutdownTime).toBe(AutoShutdownTime.ShutdownTime3);
    publishConfirmedSetting(writing, "autoShutdownTime", "45-or-60-minutes");
    expect(notified).toHaveBeenCalledTimes(1);

    const reset = await writeDeviceSettingProtocol(writing, {
      field: "reset",
      guard: guard("write-5"),
    });
    expect(reset).toMatchObject({ field: "reset", status: "confirmed" });
    publishConfirmedSetting(writing, "reset");
    expect(notified).toHaveBeenCalledTimes(1);
    expect(sent).toEqual([
      { command: RequestCommandId.SetAutoShutdownTime, data: [AutoShutdownTime.ShutdownTime3] },
      { command: RequestCommandId.PrinterReset, data: [1] },
    ]);

    const cancelled = new AbortController();
    cancelled.abort(new Error("cancelled-before-write"));
    const abortedClient = new SettingsClient();
    const aborted = await writeDeviceSettingProtocol(abortedClient, {
      field: "powerSound",
      value: true,
      guard: guard("write-6"),
    }, {
      resolveGuard: () => ({
        signal: cancelled.signal,
        check: () => cancelled.signal.throwIfAborted(),
      }),
    });
    // Corrected against the real write boundary: a signal already aborted
    // before the exchange started never hands bytes to the transport, so it
    // must be not-submitted (not unconfirmed / write-started) with
    // error.writeStarted=false.
    expect(aborted).toMatchObject({
      status: "not-submitted",
      boundary: "not-submitted",
      error: {
        kind: "cancelled",
        detail: "Error: cancelled-before-write",
        writeStarted: false,
      },
    });
    expect(abortedClient.writes).toHaveLength(0);
  });
});

type SettingWriteField = "powerSound" | "connectionSound" | "autoShutdownTime" | "reset";

const writeRequest = (
  field: SettingWriteField,
  guard: OperationGuard,
  signal?: CancelSignal,
): Parameters<typeof writeDeviceSettingProtocol>[1] => {
  switch (field) {
    case "powerSound":
      return { field, value: true, guard, signal };
    case "connectionSound":
      return { field, value: false, guard, signal };
    case "autoShutdownTime":
      return { field, value: "30-minutes", guard, signal };
    case "reset":
      return { field, guard, signal };
  }
};

class WebBleSettingsClient extends NiimbotAbstractClient {
  readonly writes: Uint8Array[] = [];
  channel?: { writeValueWithoutResponse(data: ArrayBuffer): Promise<void> };
  onTransportWrite?: (data: Uint8Array) => void;

  constructor(packetIntervalMs = 0) {
    super();
    this.setHeartbeatAutoStart(false);
    this.setPacketInterval(packetIntervalMs);
    // Web BLE sends through the GATT characteristic after the SDK interval.
    this.channel = {
      writeValueWithoutResponse: async (data: ArrayBuffer) => {
        const bytes = new Uint8Array(data);
        this.writes.push(bytes);
        this.onTransportWrite?.(bytes);
      },
    };
  }

  async connect() {
    return { result: ConnectResult.Connected };
  }

  async disconnect() {
    this.emit("disconnect", new DisconnectEvent());
  }

  isConnected() {
    return true;
  }

  getType() {
    return "bluetooth";
  }

  async sendRaw(data: Uint8Array, force?: boolean) {
    const send = async () => {
      if (this.channel === undefined) throw new Error("Channel is closed");
      await Utils.sleep(this.getPacketInterval());
      await this.channel.writeValueWithoutResponse(
        data.buffer.slice(data.byteOffset, data.byteOffset + data.byteLength) as ArrayBuffer,
      );
    };
    const mutex = (this as unknown as {
      mutex: { runExclusive<T>(fn: () => Promise<T>): Promise<T> };
    }).mutex;
    if (force) await send();
    else await mutex.runExclusive(send);
  }

  deliver(...packets: SdkPacket[]) {
    this.processRawPacket(Uint8Array.from(packets.flatMap(packet => Array.from(packet.toBytes()))));
  }
}

const holdSdkMutex = async (client: NiimbotAbstractClient): Promise<() => void> => {
  const mutex = (client as unknown as {
    mutex: { acquire(): Promise<() => void> };
  }).mutex;
  return mutex.acquire();
};

const trackedCancelSignal = () => {
  let aborted = false;
  let reason: InterruptionKind | undefined;
  const listeners = new Set<() => void>();
  const signal: CancelSignal = {
    get aborted() {
      return aborted;
    },
    get reason() {
      return reason;
    },
    subscribe(listener) {
      if (aborted) {
        listener();
        return () => undefined;
      }
      listeners.add(listener);
      return () => {
        listeners.delete(listener);
      };
    },
  };
  return {
    signal,
    listenerCount: () => listeners.size,
    cancel(next: InterruptionKind = "cancelled") {
      if (aborted) return;
      aborted = true;
      reason = next;
      for (const listener of [...listeners]) listener();
    },
  };
};

const writeFields: SettingWriteField[] = [
  "powerSound",
  "connectionSound",
  "autoShutdownTime",
  "reset",
];

describe.each(writeFields)("printer-adapter setting write boundary: %s", (field) => {
  beforeEach(() => {
    vi.useFakeTimers();
  });

  it("does not send when the request signal is already aborted", async () => {
    const client = new WebBleSettingsClient();
    let subscribed = 0;
    const abortedSignal: CancelSignal = {
      aborted: true,
      reason: "cancelled",
      subscribe(listener) {
        subscribed += 1;
        listener();
        return () => undefined;
      },
    };
    const outcome = await writeDeviceSettingProtocol(
      client,
      writeRequest(field, guard(), abortedSignal),
      {},
    );
    expect(outcome).toMatchObject({
      field,
      status: "not-submitted",
      boundary: "not-submitted",
      error: {
        kind: "cancelled",
        writeStarted: false,
      },
    });
    expect(client.writes).toHaveLength(0);
    expect(subscribed).toBe(0);
    expect(client.listenerCount("packetreceived")).toBe(0);
    expect(vi.getTimerCount()).toBe(0);
  });

  it("does not send when cancelled while queued behind the SDK mutex and releases its signal listener", async () => {
    const client = new WebBleSettingsClient();
    const tracked = trackedCancelSignal();
    const release = await holdSdkMutex(client);
    const job = writeDeviceSettingProtocol(
      client,
      writeRequest(field, guard(), tracked.signal),
      {},
    );
    expect(tracked.listenerCount()).toBe(1);
    tracked.cancel();
    expect(tracked.listenerCount()).toBe(0);
    release();
    await vi.advanceTimersByTimeAsync(0);
    const outcome = await job;
    expect(outcome).toMatchObject({
      field,
      status: "not-submitted",
      boundary: "not-submitted",
      error: { writeStarted: false },
    });
    expect(client.writes).toHaveLength(0);
    expect(tracked.listenerCount()).toBe(0);
    expect(client.listenerCount("packetreceived")).toBe(0);
    expect(vi.getTimerCount()).toBe(0);
  });

  it("does not send when cancelled during the SDK packet interval and releases its signal listener", async () => {
    const client = new WebBleSettingsClient(40);
    const tracked = trackedCancelSignal();
    const job = writeDeviceSettingProtocol(
      client,
      writeRequest(field, guard(), tracked.signal),
      {},
    );
    expect(tracked.listenerCount()).toBe(1);
    await vi.advanceTimersByTimeAsync(15);
    expect(client.writes).toHaveLength(0);
    tracked.cancel();
    expect(tracked.listenerCount()).toBe(0);
    await vi.advanceTimersByTimeAsync(50);
    const outcome = await job;
    expect(outcome).toMatchObject({
      field,
      status: "not-submitted",
      boundary: "not-submitted",
      error: { writeStarted: false },
    });
    expect(client.writes).toHaveLength(0);
    expect(tracked.listenerCount()).toBe(0);
    expect(client.listenerCount("packetreceived")).toBe(0);
    expect(vi.getTimerCount()).toBe(0);
  });

  it("does not send when the guard rejects before the write", async () => {
    const client = new WebBleSettingsClient();
    const outcome = await writeDeviceSettingProtocol(
      client,
      writeRequest(field, guard()),
      {
        resolveGuard: () => ({
          check: () => { throw new Error("session retired"); },
        }),
      },
    );
    expect(outcome).toMatchObject({
      field,
      status: "not-submitted",
      boundary: "not-submitted",
      error: {
        detail: expect.stringContaining("session retired"),
        writeStarted: false,
      },
    });
    expect(client.writes).toHaveLength(0);
    expect(client.listenerCount("packetreceived")).toBe(0);
    expect(vi.getTimerCount()).toBe(0);
  });

  it("keeps an already-written cancel unconfirmed, writes once and cleans up its wait", async () => {
    const client = new WebBleSettingsClient(0);
    const tracked = trackedCancelSignal();
    const job = writeDeviceSettingProtocol(
      client,
      writeRequest(field, guard(), tracked.signal),
      {},
    );
    await vi.advanceTimersByTimeAsync(0);
    expect(client.writes).toHaveLength(1);
    expect(tracked.listenerCount()).toBe(1);
    tracked.cancel();
    expect(tracked.listenerCount()).toBe(0);
    const outcome = await job;
    expect(outcome).toMatchObject({
      field,
      status: "unconfirmed",
      boundary: "write-started",
      error: {
        kind: "cancelled",
        writeStarted: true,
      },
    });
    expect(client.writes).toHaveLength(1);
    expect(tracked.listenerCount()).toBe(0);
    expect(client.listenerCount("packetreceived")).toBe(0);
    expect(vi.getTimerCount()).toBe(0);
  });

  it("confirms the real reply, writes once and releases its signal listener on success", async () => {
    const client = new WebBleSettingsClient(0);
    const tracked = trackedCancelSignal();
    client.onTransportWrite = (data) => {
      for (const packet of PacketParser.parsePacketBundle(data)) {
        if (packet.command === RequestCommandId.SoundSettings) {
          client.deliver(new NiimbotPacket(ResponseCommandId.In_SoundSettings, [1]));
        } else if (packet.command === RequestCommandId.SetAutoShutdownTime) {
          client.deliver(new NiimbotPacket(ResponseCommandId.In_SetAutoShutdownTime, [1]));
        } else if (packet.command === RequestCommandId.PrinterReset) {
          client.deliver(new NiimbotPacket(ResponseCommandId.In_PrinterReset, [1]));
        }
      }
    };
    const job = writeDeviceSettingProtocol(
      client,
      writeRequest(field, guard(), tracked.signal),
      {},
    );
    await vi.advanceTimersByTimeAsync(0);
    const outcome = await job;
    expect(outcome).toMatchObject({
      field,
      status: "confirmed",
      boundary: "write-started",
    });
    expect(client.writes).toHaveLength(1);
    expect(tracked.listenerCount()).toBe(0);
    expect(client.listenerCount("packetreceived")).toBe(0);
    expect(vi.getTimerCount()).toBe(0);
  });

  it("keeps a written timeout unconfirmed, writes once and cleans up its wait", async () => {
    const client = new WebBleSettingsClient(0);
    const tracked = trackedCancelSignal();
    const job = writeDeviceSettingProtocol(
      client,
      writeRequest(field, guard(), tracked.signal),
      {},
    );
    await vi.advanceTimersByTimeAsync(1_100);
    const outcome = await job;
    expect(outcome).toMatchObject({
      field,
      status: "unconfirmed",
      boundary: "write-started",
      error: {
        kind: "timeout",
        code: "packet-timeout",
        writeStarted: true,
      },
    });
    expect(client.writes).toHaveLength(1);
    expect(tracked.listenerCount()).toBe(0);
    expect(client.listenerCount("packetreceived")).toBe(0);
    expect(vi.getTimerCount()).toBe(0);
  });

  it("keeps an explicit device refusal classified with its written boundary", async () => {
    const client = new WebBleSettingsClient(0);
    client.onTransportWrite = () => {
      client.deliver(new NiimbotPacket(ResponseCommandId.In_NotSupported, [0]));
    };
    const outcome = await writeDeviceSettingProtocol(
      client,
      writeRequest(field, guard()),
      {},
    );
    expect(outcome).toMatchObject({
      field,
      status: "explicitly-rejected",
      boundary: "write-started",
      error: {
        kind: "explicit-rejection",
        writeStarted: true,
      },
    });
    expect(client.writes).toHaveLength(1);
    expect(client.listenerCount("packetreceived")).toBe(0);
    expect(vi.getTimerCount()).toBe(0);
  });
});

const writeCommands = (client: WebBleSettingsClient): number[] =>
  client.writes.flatMap(data => PacketParser.parsePacketBundle(data).map(packet => packet.command));

describe("printer-adapter read cancellation boundary", () => {
  it("blocks the auto-shutdown query when the per-read signal expires during pacing and keeps bridge hooks", async () => {
    vi.useFakeTimers();
    const client = new WebBleSettingsClient(40);
    const session = new AbortController();
    installPrintBridgeHooks({
      client,
      signal: session.signal,
      check: () => session.signal.throwIfAborted(),
    });
    const wrappedSend = client.protocol.send;
    const read = new AbortController();
    const fields: string[] = [];
    const errors: unknown[] = [];
    client.onTransportWrite = (data) => {
      for (const packet of PacketParser.parsePacketBundle(data)) {
        if (packet.command === RequestCommandId.SoundSettings) {
          client.deliver(new NiimbotPacket(ResponseCommandId.In_SoundSettings, [2, packet.data[1], 1]));
        } else {
          client.deliver(new NiimbotPacket(ResponseCommandId.In_PrinterInfoAutoShutDownTime, [2]));
        }
      }
    };
    const task = readDeviceSettingsProtocol(client, {
      canContinue: () => true,
      resolveGuard: () => ({ signal: read.signal, check: () => read.signal.throwIfAborted() }),
      onValue: (field) => fields.push(field),
      onError: (error) => errors.push(error),
    });
    await vi.advanceTimersByTimeAsync(95);
    expect(fields).toEqual(["powerSound", "connectionSound"]);
    expect(client.writes).toHaveLength(2);
    const reason = new Error("read deadline");
    read.abort(reason);
    await vi.advanceTimersByTimeAsync(1200);
    const summary = await task;

    expect({
      requests: writeCommands(client),
      fields,
      errors,
      summary,
      listeners: client.listenerCount("packetreceived"),
      disconnectListeners: client.listenerCount("disconnect"),
      timers: vi.getTimerCount(),
    }).toEqual({
      requests: [RequestCommandId.SoundSettings, RequestCommandId.SoundSettings],
      fields: ["powerSound", "connectionSound"],
      errors: [reason],
      summary: { readAny: true, failed: true },
      listeners: 0,
      disconnectListeners: 1,
      timers: 0,
    });
    expect(client.protocol.send).toBe(wrappedSend);
  });

  it("does not hand a signal-only sound read to the transport when cancelled during SDK pacing", async () => {
    vi.useFakeTimers();
    const client = new WebBleSettingsClient(40);
    const read = new AbortController();
    const job = readSoundEnabled(client, SoundSettingsItemType.PowerSound, {
      signal: read.signal,
    }).catch(error => error);
    await vi.advanceTimersByTimeAsync(15);
    expect(client.writes).toHaveLength(0);
    const reason = new Error("read cancelled");
    read.abort(reason);
    await vi.advanceTimersByTimeAsync(100);
    expect(await job).toBe(reason);
    expect(writeCommands(client)).toEqual([]);
    expect(client.listenerCount("packetreceived")).toBe(0);
    expect(client.listenerCount("disconnect")).toBe(1);
    expect(vi.getTimerCount()).toBe(0);
  });

  it("rejects an already-cancelled signal-only read before any exchange state is created", async () => {
    vi.useFakeTimers();
    const client = new WebBleSettingsClient(40);
    const read = new AbortController();
    const reason = new Error("already cancelled");
    read.abort(reason);
    const error = await readSoundEnabled(client, SoundSettingsItemType.PowerSound, {
      signal: read.signal,
    }).catch(reasonOrError => reasonOrError);
    expect(error).toBe(reason);
    expect(client.writes).toHaveLength(0);
    expect(client.listenerCount("packetreceived")).toBe(0);
    expect(client.listenerCount("disconnect")).toBe(1);
    expect(vi.getTimerCount()).toBe(0);
  });

  it("does not send a signal-only sound read cancelled while queued behind the SDK mutex", async () => {
    vi.useFakeTimers();
    const client = new WebBleSettingsClient(0);
    const read = new AbortController();
    const release = await holdSdkMutex(client);
    const job = readSoundEnabled(client, SoundSettingsItemType.PowerSound, {
      signal: read.signal,
    }).catch(error => error);
    const reason = new Error("queued read cancelled");
    read.abort(reason);
    release();
    await vi.advanceTimersByTimeAsync(0);
    expect(await job).toBe(reason);
    expect(client.writes).toHaveLength(0);
    expect(client.listenerCount("packetreceived")).toBe(0);
    expect(client.listenerCount("disconnect")).toBe(1);
    expect(vi.getTimerCount()).toBe(0);
  });

  it("rejects a written signal-only read cancelled while waiting and cleans up", async () => {
    vi.useFakeTimers();
    const client = new WebBleSettingsClient(0);
    const read = new AbortController();
    const reason = new Error("wait cancelled");
    const job = readSoundEnabled(client, SoundSettingsItemType.PowerSound, {
      signal: read.signal,
    }).catch(error => error);
    await vi.advanceTimersByTimeAsync(0);
    expect(client.writes).toHaveLength(1);
    read.abort(reason);
    expect(await job).toBe(reason);
    expect(client.writes).toHaveLength(1);
    expect(client.listenerCount("packetreceived")).toBe(0);
    expect(client.listenerCount("disconnect")).toBe(1);
    expect(vi.getTimerCount()).toBe(0);
  });

  it("does not resolve a synchronous sound reply after the read signal was aborted", async () => {
    vi.useFakeTimers();
    const client = new WebBleSettingsClient(0);
    const read = new AbortController();
    const reason = new Error("post-reply cancel");
    client.onTransportWrite = (data) => {
      for (const packet of PacketParser.parsePacketBundle(data)) {
        if (packet.command === RequestCommandId.SoundSettings && packet.data[0] === 2) {
          client.deliver(soundStateReply(packet.data[1] as SoundSettingsItemType, true));
        }
      }
      read.abort(reason);
    };
    const error = await readSoundEnabled(client, SoundSettingsItemType.PowerSound, {
      signal: read.signal,
    }).catch(errorOrReason => errorOrReason);
    expect(error).toBe(reason);
    expect(writeCommands(client)).toEqual([RequestCommandId.SoundSettings]);
    expect(client.listenerCount("packetreceived")).toBe(0);
    expect(client.listenerCount("disconnect")).toBe(1);
    expect(vi.getTimerCount()).toBe(0);
  });

  it("does not publish a read value whose reply raced with cancellation and stops later steps", async () => {
    vi.useFakeTimers();
    const client = new WebBleSettingsClient(0);
    const read = new AbortController();
    const reason = new Error("post-reply deadline");
    const fields: string[] = [];
    const errors: unknown[] = [];
    let aborted = false;
    client.onTransportWrite = (data) => {
      for (const packet of PacketParser.parsePacketBundle(data)) {
        if (packet.command === RequestCommandId.SoundSettings && packet.data[0] === 2) {
          client.deliver(soundStateReply(packet.data[1] as SoundSettingsItemType, true));
        }
      }
      if (!aborted) {
        aborted = true;
        read.abort(reason);
      }
    };
    const task = readDeviceSettingsProtocol(client, {
      canContinue: () => true,
      resolveGuard: () => ({ signal: read.signal }),
      onValue: (field) => fields.push(field),
      onError: (error) => errors.push(error),
    });
    await vi.advanceTimersByTimeAsync(10);
    const summary = await task;

    expect(fields).toEqual([]);
    expect(errors).toEqual([reason]);
    expect(summary).toEqual({ readAny: true, failed: true });
    expect(writeCommands(client)).toEqual([RequestCommandId.SoundSettings]);
    expect(client.listenerCount("packetreceived")).toBe(0);
    expect(client.listenerCount("disconnect")).toBe(1);
    expect(vi.getTimerCount()).toBe(0);
  });

  it.each([15, 55, 95])(
    "stops the remaining settings reads and reports the original reason once when cancelled at %i ms",
    async (stopMs) => {
      vi.useFakeTimers();
      const client = new WebBleSettingsClient(40);
      const session = new AbortController();
      installPrintBridgeHooks({
        client,
        signal: session.signal,
        check: () => session.signal.throwIfAborted(),
      });
      const read = new AbortController();
      const reason = new Error("AD03 read cancelled");
      const fields: string[] = [];
      const errors: unknown[] = [];
      client.onTransportWrite = (data) => {
        for (const packet of PacketParser.parsePacketBundle(data)) {
          if (packet.command === RequestCommandId.SoundSettings) {
            const item = packet.data[1] as SoundSettingsItemType;
            client.deliver(soundStateReply(item, item === SoundSettingsItemType.PowerSound));
          } else if (packet.command === RequestCommandId.PrinterInfo) {
            client.deliver(new NiimbotPacket(
              ResponseCommandId.In_PrinterInfoAutoShutDownTime,
              [AutoShutdownTime.ShutdownTime2],
            ));
          }
        }
      };
      const task = readDeviceSettingsProtocol(client, {
        canContinue: () => true,
        resolveGuard: () => ({ signal: read.signal }),
        onValue: (field) => fields.push(field),
        onError: (error) => errors.push(error),
      });
      await vi.advanceTimersByTimeAsync(stopMs);
      read.abort(reason);
      await vi.advanceTimersByTimeAsync(1200);
      const summary = await task;
      const completed = Math.floor(stopMs / 40);

      expect(writeCommands(client)).toEqual(
        [RequestCommandId.SoundSettings, RequestCommandId.SoundSettings].slice(0, completed),
      );
      expect(fields).toEqual(["powerSound", "connectionSound"].slice(0, completed));
      expect(summary.failed).toBe(true);
      expect(errors).toEqual([reason]);
      expect(client.listenerCount("packetreceived")).toBe(0);
      expect(client.listenerCount("disconnect")).toBe(1);
      expect(vi.getTimerCount()).toBe(0);
    },
  );

  it("uses a check-only guard to block a read before transport and after a synchronous reply", async () => {
    vi.useFakeTimers();
    const paced = new WebBleSettingsClient(40);
    let retired = false;
    const reason = new Error("session retired");
    const pacedJob = readSoundEnabled(paced, SoundSettingsItemType.PowerSound, {
      check: () => {
        if (retired) throw reason;
      },
    }).catch(error => error);
    await vi.advanceTimersByTimeAsync(15);
    retired = true;
    await vi.advanceTimersByTimeAsync(100);
    expect(await pacedJob).toBe(reason);
    expect(paced.writes).toHaveLength(0);
    expect(paced.listenerCount("packetreceived")).toBe(0);
    expect(vi.getTimerCount()).toBe(0);

    const replied = new WebBleSettingsClient(0);
    let replaced = false;
    const replacedReason = new Error("session replaced");
    replied.onTransportWrite = (data) => {
      for (const packet of PacketParser.parsePacketBundle(data)) {
        if (packet.command === RequestCommandId.SoundSettings && packet.data[0] === 2) {
          replied.deliver(soundStateReply(packet.data[1] as SoundSettingsItemType, true));
        }
      }
      replaced = true;
    };
    const error = await readSoundEnabled(replied, SoundSettingsItemType.PowerSound, {
      check: () => {
        if (replaced) throw replacedReason;
      },
    }).catch(errorOrReason => errorOrReason);
    expect(error).toBe(replacedReason);
    expect(writeCommands(replied)).toEqual([RequestCommandId.SoundSettings]);
    expect(replied.listenerCount("packetreceived")).toBe(0);
    expect(replied.listenerCount("disconnect")).toBe(1);
    expect(vi.getTimerCount()).toBe(0);
  });

  it("stops later settings steps after a check-only guard rejects during a published read", async () => {
    vi.useFakeTimers();
    const client = new WebBleSettingsClient(0);
    let replaced = false;
    const reason = new Error("session replaced");
    const fields: string[] = [];
    const errors: unknown[] = [];
    client.onTransportWrite = (data) => {
      for (const packet of PacketParser.parsePacketBundle(data)) {
        if (packet.command === RequestCommandId.SoundSettings && packet.data[0] === 2) {
          client.deliver(soundStateReply(packet.data[1] as SoundSettingsItemType, true));
        }
      }
    };
    const task = readDeviceSettingsProtocol(client, {
      canContinue: () => true,
      resolveGuard: () => ({
        check: () => {
          if (replaced) throw reason;
        },
      }),
      onValue: (field) => {
        fields.push(field);
        if (field === "powerSound") replaced = true;
      },
      onError: (error) => errors.push(error),
    });
    await vi.advanceTimersByTimeAsync(10);
    const summary = await task;

    expect(fields).toEqual(["powerSound"]);
    expect(errors).toEqual([reason]);
    expect(summary).toEqual({ readAny: true, failed: true });
    expect(writeCommands(client)).toEqual([RequestCommandId.SoundSettings]);
    expect(client.listenerCount("packetreceived")).toBe(0);
    expect(vi.getTimerCount()).toBe(0);
  });

  it("does not publish an old reply after the session is replaced while waiting", async () => {
    vi.useFakeTimers();
    const client = new WebBleSettingsClient(0);
    let replaced = false;
    const reason = new Error("session replaced");
    const fields: string[] = [];
    const errors: unknown[] = [];
    const task = readDeviceSettingsProtocol(client, {
      canContinue: () => true,
      resolveGuard: () => ({
        check: () => {
          if (replaced) throw reason;
        },
      }),
      onValue: (field) => fields.push(field),
      onError: (error) => errors.push(error),
    });
    await vi.advanceTimersByTimeAsync(0);
    expect(client.writes).toHaveLength(1);
    replaced = true;
    client.deliver(soundStateReply(SoundSettingsItemType.PowerSound, true));
    const summary = await task;

    expect(fields).toEqual([]);
    expect(errors).toEqual([reason]);
    expect(summary).toEqual({ readAny: true, failed: true });
    expect(writeCommands(client)).toEqual([RequestCommandId.SoundSettings]);
    expect(client.listenerCount("packetreceived")).toBe(0);
    expect(client.listenerCount("disconnect")).toBe(1);
    expect(vi.getTimerCount()).toBe(0);
  });

  it("keeps partial success when a settings read is explicitly refused instead of cancelling", async () => {
    vi.useFakeTimers();
    const client = new WebBleSettingsClient(0);
    const read = new AbortController();
    const fields: string[] = [];
    const errors: unknown[] = [];
    client.onTransportWrite = (data) => {
      for (const packet of PacketParser.parsePacketBundle(data)) {
        if (packet.command === RequestCommandId.SoundSettings && packet.data[0] === 2) {
          const item = packet.data[1] as SoundSettingsItemType;
          if (item === SoundSettingsItemType.PowerSound) {
            client.deliver(new NiimbotPacket(ResponseCommandId.In_NotSupported, [0]));
          } else {
            client.deliver(soundStateReply(item, false));
          }
        } else if (packet.command === RequestCommandId.PrinterInfo && packet.data[0] === 7) {
          client.deliver(new NiimbotPacket(
            ResponseCommandId.In_PrinterInfoAutoShutDownTime,
            [AutoShutdownTime.ShutdownTime2],
          ));
        }
      }
    };
    const task = readDeviceSettingsProtocol(client, {
      canContinue: () => true,
      resolveGuard: () => ({
        signal: read.signal,
        check: () => read.signal.throwIfAborted(),
      }),
      onValue: (field) => fields.push(field),
      onError: (error) => errors.push(error),
    });
    await vi.advanceTimersByTimeAsync(20);
    const summary = await task;

    expect(fields).toEqual(["connectionSound", "autoShutdownTime"]);
    expect(errors).toHaveLength(1);
    expect(`${errors[0]}`).toContain("Feature not supported");
    expect(summary).toEqual({ readAny: true, failed: true });
    expect(writeCommands(client)).toEqual([
      RequestCommandId.SoundSettings,
      RequestCommandId.SoundSettings,
      RequestCommandId.PrinterInfo,
    ]);
    expect(client.listenerCount("packetreceived")).toBe(0);
    expect(client.listenerCount("disconnect")).toBe(1);
    expect(vi.getTimerCount()).toBe(0);
  });

  it("keeps the installed session interruption guard when a per-read guard is also provided", async () => {
    vi.useFakeTimers();
    const client = new WebBleSettingsClient(40);
    const session = new AbortController();
    installPrintBridgeHooks({
      client,
      signal: session.signal,
      check: () => session.signal.throwIfAborted(),
    });
    const wrappedSend = client.protocol.send;
    const read = new AbortController();
    const fields: string[] = [];
    const errors: unknown[] = [];
    client.onTransportWrite = (data) => {
      for (const packet of PacketParser.parsePacketBundle(data)) {
        if (packet.command === RequestCommandId.SoundSettings) {
          client.deliver(soundStateReply(packet.data[1] as SoundSettingsItemType, true));
        } else {
          client.deliver(new NiimbotPacket(
            ResponseCommandId.In_PrinterInfoAutoShutDownTime,
            [AutoShutdownTime.ShutdownTime2],
          ));
        }
      }
    };
    const task = readDeviceSettingsProtocol(client, {
      canContinue: () => true,
      resolveGuard: () => ({ signal: read.signal }),
      onValue: (field) => fields.push(field),
      onError: (error) => errors.push(error),
    });
    await vi.advanceTimersByTimeAsync(95);
    expect(fields).toEqual(["powerSound", "connectionSound"]);
    expect(client.writes).toHaveLength(2);
    const sessionReason = new Error("session closed");
    session.abort(sessionReason);
    await vi.advanceTimersByTimeAsync(1200);
    const summary = await task;

    expect(writeCommands(client)).toEqual([
      RequestCommandId.SoundSettings,
      RequestCommandId.SoundSettings,
    ]);
    expect(fields).toEqual(["powerSound", "connectionSound"]);
    expect(errors).toEqual([sessionReason]);
    expect(summary).toEqual({ readAny: true, failed: true });
    expect(client.listenerCount("packetreceived")).toBe(0);
    expect(client.listenerCount("disconnect")).toBe(1);
    expect(vi.getTimerCount()).toBe(0);
    expect(client.protocol.send).toBe(wrappedSend);
  });

  it("sends nothing when resolveGuard returns an already-aborted old signal", async () => {
    vi.useFakeTimers();
    const client = new WebBleSettingsClient(40);
    const oldRead = new AbortController();
    const reason = new Error("old session cancelled");
    oldRead.abort(reason);
    const fields: string[] = [];
    const errors: unknown[] = [];
    const summary = await readDeviceSettingsProtocol(client, {
      canContinue: () => true,
      resolveGuard: () => ({ signal: oldRead.signal }),
      onValue: (field) => fields.push(field),
      onError: (error) => errors.push(error),
    });

    expect(writeCommands(client)).toEqual([]);
    expect(fields).toEqual([]);
    expect(errors).toEqual([reason]);
    expect(summary).toEqual({ readAny: true, failed: true });
    expect(client.listenerCount("packetreceived")).toBe(0);
    expect(client.listenerCount("disconnect")).toBe(1);
    expect(vi.getTimerCount()).toBe(0);
  });
});
