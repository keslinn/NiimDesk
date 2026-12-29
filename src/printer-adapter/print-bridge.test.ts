import { afterEach, describe, expect, it, vi } from "vitest";
import {
  ConnectResult,
  DisconnectEvent,
  NiimbotAbstractClient,
  NiimbotPacket,
  PacketGenerator,
  RequestCommandId,
  ResponseCommandId,
  SoundSettingsItemType,
} from "@mmote/niimbluelib";
import {
  installPrintBridgeHooks,
  type PrintBridgeHooksOptions,
} from "./print-bridge";

class BridgeClient extends NiimbotAbstractClient {
  readonly writes: Uint8Array[] = [];
  writer = {
    write: async (data: Uint8Array) => this.writeImpl(data),
  };
  writeImpl: (data: Uint8Array) => Promise<void> = async () => undefined;

  constructor() {
    super();
    this.setHeartbeatAutoStart(false);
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
    this.writes.push(data);
    await this.writer.write(data);
  }

  deliver(...packets: NiimbotPacket[]) {
    this.processRawPacket(Uint8Array.from(packets.flatMap(packet => Array.from(packet.toBytes()))));
  }
}

const soundReply = () =>
  new NiimbotPacket(ResponseCommandId.In_SoundSettings, [
    2,
    SoundSettingsItemType.PowerSound,
    1,
  ]);

const baseOptions = (client: BridgeClient): PrintBridgeHooksOptions => ({
  client,
  signal: new AbortController().signal,
  check: () => undefined,
});

afterEach(() => {
  vi.restoreAllMocks();
});

describe("printer-adapter SDK hook installation", () => {
  it("installs once per client and keeps the first delegate reachable", async () => {
    const client = new BridgeClient();
    const first = {
      route: 0,
      prepare: 0,
      queued: 0,
      raw: 0,
      intercept: 0,
    };
    const second = {
      route: 0,
      prepare: 0,
      queued: 0,
      raw: 0,
      intercept: 0,
    };
    client.writeImpl = async () => client.deliver(soundReply());

    const controller = installPrintBridgeHooks({
      ...baseOptions(client),
      routeProtocolSend: () => { first.route += 1; return undefined; },
      prepareProtocolSend: () => { first.prepare += 1; return {}; },
      queuedSendRejection: () => { first.queued += 1; return undefined; },
      rawSendRejection: () => { first.raw += 1; return undefined; },
      interceptRawSend: () => { first.intercept += 1; return undefined; },
    });
    const wrappedSend = client.protocol.send;
    const wrappedPrintEnd = client.protocol.printEnd;
    const wrappedSendPacket = client.sendPacket;
    const wrappedSendRaw = client.sendRaw;

    const secondController = installPrintBridgeHooks({
      ...baseOptions(client),
      routeProtocolSend: () => { second.route += 1; return undefined; },
      prepareProtocolSend: () => { second.prepare += 1; return {}; },
      queuedSendRejection: () => { second.queued += 1; return undefined; },
      rawSendRejection: () => { second.raw += 1; return undefined; },
      interceptRawSend: () => { second.intercept += 1; return undefined; },
    });

    expect(secondController).toBe(controller);
    expect(client.protocol.send).toBe(wrappedSend);
    expect(client.protocol.printEnd).toBe(wrappedPrintEnd);
    expect(client.sendPacket).toBe(wrappedSendPacket);
    expect(client.sendRaw).toBe(wrappedSendRaw);

    const reply = await client.protocol.send(
      PacketGenerator.getSoundSettings(SoundSettingsItemType.PowerSound),
    );
    expect(Array.from(reply.data)).toEqual([2, SoundSettingsItemType.PowerSound, 1]);
    expect(client.writes).toHaveLength(1);
    expect(first).toEqual({ route: 1, prepare: 1, queued: 1, raw: 1, intercept: 1 });
    expect(second).toEqual({ route: 0, prepare: 0, queued: 0, raw: 0, intercept: 0 });
  });

  it("records the parsed ordinary PrintEnd reply and runs the PrintEnd wait check", async () => {
    const client = new BridgeClient();
    client.writeImpl = async () => {
      client.deliver(new NiimbotPacket(ResponseCommandId.In_PrintEnd, [1]));
    };
    const controller = installPrintBridgeHooks(baseOptions(client));
    const checked = vi.fn();
    controller.ordinaryEndReply = {};
    controller.printEndWait = {
      signal: new AbortController().signal,
      check: checked,
    };

    await expect(client.protocol.printEnd()).resolves.toBe(true);
    expect(controller.ordinaryEndReply.accepted).toBe(true);
    expect(checked).toHaveBeenCalled();
    expect(client.writes).toHaveLength(1);
  });

  it("routes special protocol sends before the generic exchange and preserves SDK send helpers", async () => {
    const client = new BridgeClient();
    const order: string[] = [];
    client.writeImpl = async () => {
      order.push("write");
    };
    const routed = new NiimbotPacket(ResponseCommandId.In_PrintStatus, [0, 1, 100, 100]);
    let sdkTimeout: number | undefined;
    const controller = installPrintBridgeHooks({
      ...baseOptions(client),
      routeProtocolSend: (packet, timeoutMs, helpers) => {
        if (packet.command === RequestCommandId.PrintStatus) {
          order.push(`route:${timeoutMs}:${helpers.getPacketTimeout()}`);
          return Promise.resolve(routed);
        }
        if (packet.command === RequestCommandId.Heartbeat) {
          order.push("sdk-send");
          sdkTimeout = timeoutMs;
          return helpers.sdkSend(packet, timeoutMs);
        }
        return undefined;
      },
    });
    expect(controller).toBeDefined();
    client.protocol.setPacketTimeout(321);

    const first = await client.protocol.send(PacketGenerator.printStatus(), 77);
    expect(first).toBe(routed);
    expect(order[0]).toBe("route:77:321");
    expect(client.writes).toHaveLength(0);

    client.writeImpl = async () => {
      client.deliver(new NiimbotPacket(ResponseCommandId.In_HeartbeatAdvanced1, [
        0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 87, 0, 1,
      ]));
    };
    const heartbeat = await client.protocol.heartbeat();
    expect(heartbeat.batteryPercents).toBe(87);
    expect(sdkTimeout).toBe(500);
    expect(client.writes).toHaveLength(1);
  });

  it("runs business preparation before the write and lets onWriteStart run at the transport boundary", async () => {
    const client = new BridgeClient();
    const order: string[] = [];
    client.writeImpl = async () => {
      order.push("write");
      client.deliver(soundReply());
    };
    installPrintBridgeHooks({
      ...baseOptions(client),
      prepareProtocolSend: () => {
        order.push("prepare");
        return { onWriteStart: () => order.push("write-start") };
      },
    });
    await client.protocol.send(
      PacketGenerator.getSoundSettings(SoundSettingsItemType.PowerSound),
    );
    expect(order).toEqual(["prepare", "write-start", "write"]);

    const blocked = new BridgeClient();
    const rejection = new Error("firmware run rejected before write");
    installPrintBridgeHooks({
      ...baseOptions(blocked),
      prepareProtocolSend: () => { throw rejection; },
    });
    await expect(blocked.protocol.send(PacketGenerator.printEnd())).rejects.toBe(rejection);
    expect(blocked.writes).toHaveLength(0);
  });

  it("exposes queued, raw and intercepted transport guards to the business hooks", async () => {
    const client = new BridgeClient();
    let blockRaw = false;
    let rawTarget: NiimbotAbstractClient | undefined;
    let interceptedData: Uint8Array | undefined;
    let interceptedForce: boolean | undefined;

    installPrintBridgeHooks({
      ...baseOptions(client),
      queuedSendRejection: (packet) =>
        packet.command === RequestCommandId.PrintStatus ? new Error("queued firmware blocked") : undefined,
      rawSendRejection: () => blockRaw ? new Error("raw retired session blocked") : undefined,
      interceptRawSend: (target, data, force, sendRaw) => {
        if (data.byteLength !== 2) return undefined;
        rawTarget = target;
        interceptedData = data;
        interceptedForce = force;
        return sendRaw(target, data, force);
      },
    });

    await expect(client.sendPacket(PacketGenerator.printStatus()))
      .rejects.toThrow("queued firmware blocked");
    expect(client.writes).toHaveLength(0);

    blockRaw = true;
    await expect(client.sendRaw(new Uint8Array([1]))).rejects.toThrow("raw retired session blocked");
    expect(client.writes).toHaveLength(0);

    blockRaw = false;
    await client.sendRaw(new Uint8Array([1, 2]), true);
    expect(rawTarget).toBe(client);
    expect(interceptedData).toEqual(new Uint8Array([1, 2]));
    expect(interceptedForce).toBe(true);
    expect(client.writes).toHaveLength(1);

    await client.sendRaw(new Uint8Array([1, 2, 3]));
    expect(client.writes).toHaveLength(2);
    expect(rawTarget).toBe(client);
  });
});
