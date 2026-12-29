import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import {
  ConnectResult,
  DisconnectEvent,
  NiimbotAbstractClient,
  NiimbotPacket,
  PacketGenerator,
  ResponseCommandId,
  SoundSettingsItemType,
  Utils,
} from "@mmote/niimbluelib";
import {
  createPacketExchange,
  sendPrintEndPacket,
  sendPrintStatusPacket,
} from "./request-exchange";

type TransportKind = "writer" | "channel" | "characteristic";

class ExchangeClient extends NiimbotAbstractClient {
  readonly writes: Uint8Array[] = [];
  writer?: { write(data: Uint8Array): Promise<void> };
  channel?: { writeValueWithoutResponse(data: ArrayBuffer): Promise<void> };
  characteristicUUID?: string;
  writeImpl: (data: Uint8Array) => Promise<void> = async () => undefined;

  constructor(readonly transport: TransportKind) {
    super();
    this.setHeartbeatAutoStart(false);
    this.setPacketInterval(0);
    if (transport === "writer") {
      this.writer = { write: data => this.writeImpl(data) };
    } else if (transport === "channel") {
      this.channel = {
        writeValueWithoutResponse: data => this.writeImpl(new Uint8Array(data)),
      };
    } else {
      this.characteristicUUID = "characteristic-1";
    }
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
    if (this.transport === "writer") {
      await this.writer!.write(data);
    } else if (this.transport === "channel") {
      await this.channel!.writeValueWithoutResponse(
        data.buffer.slice(data.byteOffset, data.byteOffset + data.byteLength) as ArrayBuffer,
      );
    } else {
      // The native client reads characteristicUUID immediately before its call.
      if (!this.characteristicUUID) throw new Error("Channel is closed");
      await this.writeImpl(data);
    }
  }

  deliver(...packets: NiimbotPacket[]) {
    this.processRawPacket(Uint8Array.from(packets.flatMap(packet => Array.from(packet.toBytes()))));
  }
}

const soundReply = (item: SoundSettingsItemType, value: boolean) =>
  new NiimbotPacket(ResponseCommandId.In_SoundSettings, [2, item, value ? 1 : 0]);

const pageEndReply = (accepted: boolean) =>
  new NiimbotPacket(ResponseCommandId.In_PageEnd, [accepted ? 1 : 0]);

beforeEach(() => {
  vi.useFakeTimers();
  vi.setSystemTime(0);
});

afterEach(() => {
  vi.useRealTimers();
  vi.restoreAllMocks();
});

describe.each(["writer", "channel", "characteristic"] as const)(
  "printer-adapter request exchange over the %s write boundary",
  (transport) => {
    it("ignores a stale reply before the actual write and starts its timeout at the write", async () => {
      const client = new ExchangeClient(transport);
      client.setPacketInterval(100);
      const packet = PacketGenerator.getSoundSettings(SoundSettingsItemType.PowerSound);
      const exchange = createPacketExchange(client, {});
      let resolved: NiimbotPacket | undefined;
      let rejected: unknown;
      void exchange.proxy.sendPacketWaitResponse(packet, 50).then(
        (reply) => { resolved = reply; },
        (error) => { rejected = error; },
      );

      // A matching reply arrives while the SDK packet interval still delays
      // the request. It must not settle this exchange or consume the timer.
      await vi.advanceTimersByTimeAsync(20);
      client.deliver(soundReply(SoundSettingsItemType.PowerSound, true));
      await vi.advanceTimersByTimeAsync(60);
      expect(client.writes).toHaveLength(0);
      expect(resolved).toBeUndefined();
      expect(rejected).toBeUndefined();

      // The real write begins at 100ms and replies synchronously inside it.
      client.writeImpl = async () => {
        client.deliver(soundReply(SoundSettingsItemType.PowerSound, false));
      };
      await vi.advanceTimersByTimeAsync(20);
      expect(client.writes).toHaveLength(1);
      await vi.advanceTimersByTimeAsync(0);
      expect(rejected).toBeUndefined();
      expect(resolved && Array.from(resolved.data)).toEqual([
        2,
        SoundSettingsItemType.PowerSound,
        0,
      ]);
      exchange.dispose();
      expect(client.listenerCount("packetreceived")).toBe(0);
      expect(vi.getTimerCount()).toBe(0);
    });

    it("accepts a reply delivered synchronously inside the write and lets a write failure win", async () => {
      const client = new ExchangeClient(transport);
      client.writeImpl = async () => {
        client.deliver(soundReply(SoundSettingsItemType.PowerSound, true));
      };
      const exchange = createPacketExchange(client, {});
      const reply = await exchange.proxy.sendPacketWaitResponse(
        PacketGenerator.getSoundSettings(SoundSettingsItemType.PowerSound),
        200,
      );
      expect(Array.from(reply.data)).toEqual([2, SoundSettingsItemType.PowerSound, 1]);
      exchange.dispose();
      expect(client.listenerCount("packetreceived")).toBe(0);
      expect(vi.getTimerCount()).toBe(0);

      const failing = new ExchangeClient(transport);
      failing.writeImpl = async () => {
        failing.deliver(soundReply(SoundSettingsItemType.PowerSound, true));
        throw new Error("native write failed");
      };
      const failedExchange = createPacketExchange(failing, {});
      await expect(failedExchange.proxy.sendPacketWaitResponse(
        PacketGenerator.getSoundSettings(SoundSettingsItemType.PowerSound),
        200,
      )).rejects.toThrow("native write failed");
      failedExchange.dispose();
      expect(failing.listenerCount("packetreceived")).toBe(0);
      expect(vi.getTimerCount()).toBe(0);
    });

    it("does not let a pre-write stale success mask a later write rejection", async () => {
      const client = new ExchangeClient(transport);
      client.setPacketInterval(50);
      client.writeImpl = async () => {
        throw new Error("native PageEnd rejected");
      };
      const exchange = createPacketExchange(client, {});
      const job = exchange.proxy.sendPacketWaitResponse(
        PacketGenerator.pageEnd(),
        500,
      ).then(() => "resolved", error => error as Error);

      await vi.advanceTimersByTimeAsync(10);
      client.deliver(pageEndReply(true));
      await vi.advanceTimersByTimeAsync(100);
      const error = await job;
      expect(error).toBeInstanceOf(Error);
      expect((error as Error).message).toBe("native PageEnd rejected");
      exchange.dispose();
      expect(client.listenerCount("packetreceived")).toBe(0);
      expect(vi.getTimerCount()).toBe(0);
    });
  },
);

describe("printer-adapter request exchange filtering and cleanup", () => {
  it("filters same-command sound replies, removes rejected matches and keeps unrelated notifications", async () => {
    const client = new ExchangeClient("writer");
    const unrelated = new NiimbotPacket(ResponseCommandId.In_HeartbeatAdvanced1, [0]);
    client.writeImpl = async () => {
      client.deliver(
        soundReply(SoundSettingsItemType.BluetoothConnectionSound, false),
        unrelated,
        soundReply(SoundSettingsItemType.PowerSound, true),
      );
    };
    const exchange = createPacketExchange(client, {
      accepts: (reply) => reply.data[1] === SoundSettingsItemType.PowerSound,
    });
    const reply = await exchange.proxy.sendPacketWaitResponse(
      PacketGenerator.getSoundSettings(SoundSettingsItemType.PowerSound),
      200,
    );
    expect(Array.from(reply.data)).toEqual([2, SoundSettingsItemType.PowerSound, 1]);
    exchange.dispose();

    // The rejected other-item reply was dropped from the SDK pending cache; an
    // explicit wait must not adopt it, while the unrelated notification stays.
    const bufferedUnrelated = await client.waitForPacket(
      [ResponseCommandId.In_HeartbeatAdvanced1],
      true,
      10,
    );
    expect(Array.from(bufferedUnrelated.data)).toEqual([0]);
    const droppedSound = client.waitForPacket(
      [ResponseCommandId.In_SoundSettings],
      true,
      10,
    ).then(() => "resolved", () => "timeout");
    await vi.advanceTimersByTimeAsync(20);
    expect(await droppedSound).toBe("timeout");
    expect(client.listenerCount("packetreceived")).toBe(0);
    expect(vi.getTimerCount()).toBe(0);
  });

  it("still rejects device error packets even when accepts rejects the command payload", async () => {
    const client = new ExchangeClient("writer");
    client.writeImpl = async () => {
      client.deliver(new NiimbotPacket(ResponseCommandId.In_NotSupported, [0]));
    };
    const exchange = createPacketExchange(client, { accepts: () => false });
    await expect(exchange.proxy.sendPacketWaitResponse(
      PacketGenerator.getSoundSettings(SoundSettingsItemType.PowerSound),
      200,
    )).rejects.toThrow("Feature not supported");
    exchange.dispose();
    expect(client.listenerCount("packetreceived")).toBe(0);
    expect(vi.getTimerCount()).toBe(0);
  });

  it("cancels an active wait on abort, disconnect and dispose without leaking listeners or timers", async () => {
    // Abort while the write is pending.
    const abortClient = new ExchangeClient("writer");
    let releaseWrite!: () => void;
    abortClient.writeImpl = () => new Promise<void>((resolve) => { releaseWrite = resolve; });
    const abortController = new AbortController();
    const abortExchange = createPacketExchange(abortClient, { signal: abortController.signal });
    const aborted = abortExchange.proxy.sendPacketWaitResponse(
      PacketGenerator.getSoundSettings(SoundSettingsItemType.PowerSound),
      5_000,
    ).then(() => "resolved", error => error as Error);
    await vi.advanceTimersByTimeAsync(0);
    expect(abortClient.writes).toHaveLength(1);
    abortController.abort(new Error("cancelled by test"));
    expect(abortClient.listenerCount("packetreceived")).toBe(0);
    expect(vi.getTimerCount()).toBe(0);
    releaseWrite();
    await vi.advanceTimersByTimeAsync(0);
    const abortError = await aborted;
    expect((abortError as Error).message).toBe("cancelled by test");
    abortExchange.dispose();
    expect(() => abortExchange.proxy.isConnected()).toThrow("Packet exchange is closed");
    expect(abortClient.listenerCount("packetreceived")).toBe(0);
    expect(vi.getTimerCount()).toBe(0);

    // Disconnect while waiting for a reply.
    const disconnectClient = new ExchangeClient("writer");
    disconnectClient.writeImpl = async () => undefined;
    const disconnectExchange = createPacketExchange(disconnectClient, {});
    const disconnected = disconnectExchange.proxy.sendPacketWaitResponse(
      PacketGenerator.getSoundSettings(SoundSettingsItemType.PowerSound),
      5_000,
    ).then(() => "resolved", error => error as Error);
    await vi.advanceTimersByTimeAsync(0);
    disconnectClient.emit("disconnect", new DisconnectEvent());
    const disconnectError = await disconnected;
    expect((disconnectError as Error).name).toBe("ConnectionClosedError");
    disconnectExchange.dispose();
    expect(disconnectClient.listenerCount("packetreceived")).toBe(0);
    expect(vi.getTimerCount()).toBe(0);

    // Dispose rejects the outstanding wait and removes its listener/timer.
    const disposeClient = new ExchangeClient("writer");
    disposeClient.writeImpl = async () => undefined;
    const disposeExchange = createPacketExchange(disposeClient, {});
    const disposed = disposeExchange.proxy.sendPacketWaitResponse(
      PacketGenerator.getSoundSettings(SoundSettingsItemType.PowerSound),
      5_000,
    ).then(() => "resolved", error => error as Error);
    await vi.advanceTimersByTimeAsync(0);
    disposeExchange.dispose();
    const disposeError = await disposed;
    expect((disposeError as Error).message).toBe("Packet exchange closed");
    expect(disposeClient.listenerCount("packetreceived")).toBe(0);
    expect(vi.getTimerCount()).toBe(0);
  });

  it("keeps the status and PrintEnd wrapper boundaries on write failure and cancellation", async () => {
    const statusClient = new ExchangeClient("writer");
    statusClient.writeImpl = async () => {
      statusClient.deliver(new NiimbotPacket(ResponseCommandId.In_PrintStatus, [0, 1, 100, 100]));
      throw new Error("status write failed");
    };
    const statusAbort = new AbortController();
    await expect(sendPrintStatusPacket(
      statusClient,
      PacketGenerator.printStatus(),
      200,
      statusAbort.signal,
    )).rejects.toThrow("status write failed");
    expect(statusClient.listenerCount("packetreceived")).toBe(0);
    expect(vi.getTimerCount()).toBe(0);

    const endClient = new ExchangeClient("writer");
    let releaseEnd!: () => void;
    endClient.writeImpl = () => new Promise<void>((resolve) => { releaseEnd = resolve; });
    const endAbort = new AbortController();
    const wait = { signal: endAbort.signal, check: () => endAbort.signal.throwIfAborted() };
    const ended = sendPrintEndPacket(endClient, PacketGenerator.printEnd(), 5_000, wait)
      .then(() => "resolved", error => error as Error);
    await vi.advanceTimersByTimeAsync(0);
    endAbort.abort(new Error("end cancelled"));
    expect(endClient.listenerCount("packetreceived")).toBe(0);
    expect(vi.getTimerCount()).toBe(0);
    releaseEnd();
    await vi.advanceTimersByTimeAsync(0);
    const endError = await ended;
    expect((endError as Error).message).toBe("end cancelled");
    expect(endClient.listenerCount("packetreceived")).toBe(0);
    expect(vi.getTimerCount()).toBe(0);
  });
});

describe("printer-adapter request exchange cancellation guards", () => {
  it.each(["writer", "channel", "characteristic"] as const)(
    "blocks a signal-only %s write when cancelled during pacing",
    async (transport) => {
      const client = new ExchangeClient(transport);
      client.setPacketInterval(100);
      const native = vi.fn(async () => undefined);
      client.writeImpl = native;
      const controller = new AbortController();
      const reason = new Error("exchange cancelled");
      const exchange = createPacketExchange(client, { signal: controller.signal });
      const job = exchange.proxy.sendPacketWaitResponse(
        PacketGenerator.getSoundSettings(SoundSettingsItemType.PowerSound),
        500,
      ).then(() => "resolved", error => error);
      await vi.advanceTimersByTimeAsync(20);
      controller.abort(reason);
      await vi.advanceTimersByTimeAsync(100);
      expect(await job).toBe(reason);
      expect(native).not.toHaveBeenCalled();
      expect(client.listenerCount("packetreceived")).toBe(0);
      expect(vi.getTimerCount()).toBe(0);
      exchange.dispose();
      expect(client.listenerCount("disconnect")).toBe(1);
    },
  );

  it("rejects an already-aborted signal-only exchange with its original reason before writing", async () => {
    const client = new ExchangeClient("writer");
    const native = vi.fn(async () => undefined);
    client.writeImpl = native;
    const controller = new AbortController();
    const reason = new Error("pre-cancelled");
    controller.abort(reason);
    const exchange = createPacketExchange(client, { signal: controller.signal });
    await expect(exchange.proxy.sendPacketWaitResponse(
      PacketGenerator.getSoundSettings(SoundSettingsItemType.PowerSound),
      500,
    )).rejects.toBe(reason);
    expect(native).not.toHaveBeenCalled();
    expect(client.listenerCount("packetreceived")).toBe(0);
    expect(vi.getTimerCount()).toBe(0);
    exchange.dispose();
    expect(client.listenerCount("disconnect")).toBe(1);
  });

  it("uses a check-only guard before writing and during pacing", async () => {
    const preClient = new ExchangeClient("writer");
    const preNative = vi.fn(async () => undefined);
    preClient.writeImpl = preNative;
    const preReason = new Error("pre-write guard rejected");
    const preExchange = createPacketExchange(preClient, {
      check: (): void => { throw preReason; },
    });
    await expect(preExchange.proxy.sendPacketWaitResponse(
      PacketGenerator.getSoundSettings(SoundSettingsItemType.PowerSound),
      500,
    )).rejects.toBe(preReason);
    expect(preNative).not.toHaveBeenCalled();
    expect(vi.getTimerCount()).toBe(0);
    preExchange.dispose();
    expect(preClient.listenerCount("disconnect")).toBe(1);

    const pacedClient = new ExchangeClient("writer");
    pacedClient.setPacketInterval(100);
    const pacedNative = vi.fn(async () => undefined);
    pacedClient.writeImpl = pacedNative;
    let retired = false;
    const pacedReason = new Error("pacing guard rejected");
    const pacedExchange = createPacketExchange(pacedClient, {
      check: () => {
        if (retired) throw pacedReason;
      },
    });
    const job = pacedExchange.proxy.sendPacketWaitResponse(
      PacketGenerator.getSoundSettings(SoundSettingsItemType.PowerSound),
      500,
    ).then(() => "resolved", error => error);
    await vi.advanceTimersByTimeAsync(20);
    retired = true;
    await vi.advanceTimersByTimeAsync(100);
    expect(await job).toBe(pacedReason);
    expect(pacedNative).not.toHaveBeenCalled();
    expect(pacedClient.listenerCount("packetreceived")).toBe(0);
    expect(vi.getTimerCount()).toBe(0);
    pacedExchange.dispose();
    expect(pacedClient.listenerCount("disconnect")).toBe(1);
  });

  it("rejects a synchronous reply when the signal aborts after delivery", async () => {
    const client = new ExchangeClient("writer");
    const controller = new AbortController();
    const reason = new Error("post-reply cancel");
    client.writeImpl = async () => {
      client.deliver(soundReply(SoundSettingsItemType.PowerSound, true));
      controller.abort(reason);
    };
    const exchange = createPacketExchange(client, { signal: controller.signal });
    await expect(exchange.proxy.sendPacketWaitResponse(
      PacketGenerator.getSoundSettings(SoundSettingsItemType.PowerSound),
      500,
    )).rejects.toBe(reason);
    expect(client.writes).toHaveLength(1);
    expect(client.listenerCount("packetreceived")).toBe(0);
    expect(vi.getTimerCount()).toBe(0);
    exchange.dispose();
    expect(client.listenerCount("disconnect")).toBe(1);
  });

  it("rejects a synchronous reply when a check-only guard rejects after delivery", async () => {
    const client = new ExchangeClient("channel");
    let retired = false;
    const reason = new Error("post-reply guard rejected");
    client.writeImpl = async () => {
      client.deliver(soundReply(SoundSettingsItemType.PowerSound, true));
      retired = true;
    };
    const exchange = createPacketExchange(client, {
      check: () => {
        if (retired) throw reason;
      },
    });
    await expect(exchange.proxy.sendPacketWaitResponse(
      PacketGenerator.getSoundSettings(SoundSettingsItemType.PowerSound),
      500,
    )).rejects.toBe(reason);
    expect(client.writes).toHaveLength(1);
    expect(client.listenerCount("packetreceived")).toBe(0);
    expect(vi.getTimerCount()).toBe(0);
    exchange.dispose();
    expect(client.listenerCount("disconnect")).toBe(1);
  });

  it("keeps a later write failure authoritative over an earlier abort during that write", async () => {
    const client = new ExchangeClient("writer");
    let rejectWrite!: (error: unknown) => void;
    let started = false;
    const native = vi.fn(() => {
      started = true;
      return new Promise<void>((_resolve, reject) => { rejectWrite = reject; });
    });
    client.writeImpl = native;
    const controller = new AbortController();
    const exchange = createPacketExchange(client, { signal: controller.signal });
    const job = exchange.proxy.sendPacketWaitResponse(
      PacketGenerator.getSoundSettings(SoundSettingsItemType.PowerSound),
      5_000,
    ).then(() => "resolved", error => error);
    await vi.advanceTimersByTimeAsync(0);
    expect(started).toBe(true);
    controller.abort(new Error("cancelled during write"));
    rejectWrite(new Error("native write failed"));
    const error = await job;
    expect(error).toBeInstanceOf(Error);
    expect((error as Error).message).toBe("native write failed");
    expect(client.listenerCount("packetreceived")).toBe(0);
    expect(vi.getTimerCount()).toBe(0);
    exchange.dispose();
    expect(client.listenerCount("disconnect")).toBe(1);
  });
});
