import { afterEach, describe, expect, it, vi } from "vitest";
import {
  ConnectResult,
  DisconnectEvent,
  FirmwareProgressEvent,
  NiimbotAbstractClient,
  NiimbotCrc32Packet,
  NiimbotPacket,
  PacketGenerator,
  RequestCommandId,
  ResponseCommandId,
  SoundSettingsItemType,
} from "@mmote/niimbluelib";
import {
  createFirmwareRuntime,
  type FirmwareRuntime,
  type FirmwareSession,
} from "./firmware";
import { installPrintBridgeHooks } from "./print-bridge";

class FirmwareTestClient extends NiimbotAbstractClient {
  readonly writes: Uint8Array[] = [];
  writer: { write(data: Uint8Array): Promise<void> };
  writeImpl: (data: Uint8Array) => Promise<void> = async () => undefined;

  constructor() {
    super();
    this.setHeartbeatAutoStart(false);
    this.setPacketInterval(0);
    this.writer = {
      write: (data) => this.writeImpl(data),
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
    return "serial";
  }

  async sendRaw(data: Uint8Array, _force?: boolean) {
    this.writes.push(data);
    await this.writer.write(data);
  }

  deliver(...packets: NiimbotPacket[]) {
    this.processRawPacket(Uint8Array.from(
      packets.flatMap((packet) => Array.from(packet.toBytes())),
    ));
  }
}

type TestSession = FirmwareSession & {
  readonly client: FirmwareTestClient;
  terminating: boolean;
  retired: boolean;
};

const pendingCommands = (client: FirmwareTestClient): number[] => {
  const target = client as unknown as { pendingPackets?: NiimbotPacket[] };
  return (target.pendingPackets ?? []).map((packet) => packet.command);
};

const pushPending = (client: FirmwareTestClient, packet: NiimbotPacket): void => {
  const target = client as unknown as { pushPendingPacket(value: NiimbotPacket): void };
  target.pushPendingPacket(packet);
};

const firmwareReplyPackets = (): NiimbotPacket[] => [
  new NiimbotPacket(ResponseCommandId.In_StartFirmwareUpgrade, [1]),
  new NiimbotCrc32Packet(ResponseCommandId.In_RequestFirmwareCrc, 0, [1]),
  new NiimbotCrc32Packet(ResponseCommandId.In_RequestFirmwareChunk, 1, [1]),
  new NiimbotCrc32Packet(ResponseCommandId.In_FirmwareCheckResult, 0, [0]),
  new NiimbotCrc32Packet(ResponseCommandId.In_FirmwareResult, 0, [0]),
];

const firmwareReplyCommands: number[] = [
  ResponseCommandId.In_StartFirmwareUpgrade,
  ResponseCommandId.In_RequestFirmwareCrc,
  ResponseCommandId.In_RequestFirmwareChunk,
  ResponseCommandId.In_FirmwareCheckResult,
  ResponseCommandId.In_FirmwareResult,
];

const soundReply = () =>
  new NiimbotPacket(ResponseCommandId.In_SoundSettings, [
    2,
    SoundSettingsItemType.PowerSound,
    1,
  ]);

const sleep = (ms: number) => new Promise<void>((resolve) => setTimeout(resolve, ms));

const createHarness = () => {
  let current: FirmwareSession | undefined;
  let connected = true;
  const runtime: FirmwareRuntime = createFirmwareRuntime({
    isConnected: () => connected,
    isCurrentSession: (session) => current === session,
  });

  const addSession = (client = new FirmwareTestClient()) => {
    const session: TestSession = { client, terminating: false, retired: false };
    return session;
  };

  const installBridge = (session: TestSession) => {
    const hooks = runtime.sessionHooks(session);
    installPrintBridgeHooks({
      client: session.client,
      signal: new AbortController().signal,
      check: () => undefined,
      prepareProtocolSend: hooks.prepareProtocolSend,
      queuedSendRejection: hooks.queuedSendRejection,
      interceptRawSend: hooks.interceptRawSend,
    });
    return hooks;
  };

  return {
    runtime,
    addSession,
    installBridge,
    setCurrent: (session: FirmwareSession | undefined) => {
      current = session;
    },
    setConnected: (value: boolean) => {
      connected = value;
    },
  };
};

afterEach(() => {
  vi.restoreAllMocks();
});

describe("printer-adapter firmware runtime protection", () => {
  it("cleans only firmware stale replies at startup and the first write while keeping sound cache and a fast legal reply", async () => {
    const h = createHarness();
    const session = h.addSession();
    const client = session.client;
    h.setCurrent(session);
    const hooks = h.installBridge(session);

    pushPending(client, soundReply());
    for (const packet of firmwareReplyPackets()) pushPending(client, packet);

    const runtimeObserver = vi.fn();
    const run = h.runtime.begin(session, { onProgress: runtimeObserver });
    expect(run).toBeDefined();
    // Startup cleanup drops all five firmware reply classes only.
    expect(pendingCommands(client)).toEqual([ResponseCommandId.In_SoundSettings]);

    // Stale firmware replies can still arrive while the replacement start
    // waits behind the SDK mutex or packet interval.
    for (const packet of firmwareReplyPackets()) pushPending(client, packet);
    expect(hooks.prepareProtocolSend(PacketGenerator.getSoundSettings(
      SoundSettingsItemType.PowerSound,
    ))).toBeUndefined();

    let pendingAtWriteStart: number[] = [];
    client.writeImpl = async () => {
      pendingAtWriteStart = pendingCommands(client);
      // A legitimate fast reply delivered inside this same start write must
      // still settle the exchange.
      client.deliver(new NiimbotPacket(ResponseCommandId.In_StartFirmwareUpgrade, [1]));
    };
    const reply = await client.protocol.send(PacketGenerator.startFirmwareUpgrade("2.22"));
    expect(reply.command).toBe(ResponseCommandId.In_StartFirmwareUpgrade);
    expect(pendingAtWriteStart.filter((command) => firmwareReplyCommands.includes(command))).toEqual([]);
    expect(pendingAtWriteStart).toContain(ResponseCommandId.In_SoundSettings);

    // The fast reply was consumed by its own exchange; sound cache stays.
    expect(pendingCommands(client)).toEqual([ResponseCommandId.In_SoundSettings]);
    expect(runtimeObserver).not.toHaveBeenCalled();
    h.runtime.retireSession(session);
  });

  it("keeps a failed run's queued packet attributed to that run after a replacement starts", async () => {
    const h = createHarness();
    const session = h.addSession();
    const client = session.client;
    h.setCurrent(session);
    const hooks = h.installBridge(session);

    const upload = vi.spyOn(client.protocol, "firmwareUpgrade");
    const progressA = vi.fn();
    const runA = h.runtime.begin(session, { onProgress: progressA });
    expect(runA).toBeDefined();

    const queuedChunkA = PacketGenerator.sendFirmwareChunk(0, Uint8Array.from([7, 8, 9]));
    expect(() => hooks.prepareProtocolSend(queuedChunkA)).not.toThrow();
    const queuedCommitA = PacketGenerator.firmwareCommit();
    expect(() => hooks.prepareProtocolSend(queuedCommitA)).not.toThrow();
    upload.mockRejectedValueOnce(new Error("A rejected"));
    await expect(h.runtime.runUpload(runA!, Uint8Array.from([1, 2, 3]), "2.22"))
      .resolves.toMatchObject({ status: "failed", commit: "not-sent" });
    expect(h.runtime.isRunning()).toBe(false);

    // Sound requests are not firmware-owned and remain unaffected.
    expect(hooks.prepareProtocolSend(PacketGenerator.getSoundSettings(
      SoundSettingsItemType.PowerSound,
    ))).toBeUndefined();
    expect(hooks.queuedSendRejection(PacketGenerator.printStatus())).toBeUndefined();

    // B replaces A on the same connection. A's packet was captured while A
    // owned the queue, so it must not be written for B.
    const progressB = vi.fn();
    const runB = h.runtime.begin(session, { onProgress: progressB });
    expect(runB).toBeDefined();
    expect(hooks.queuedSendRejection(queuedChunkA)).toBeInstanceOf(Error);
    expect(hooks.queuedSendRejection(queuedCommitA)).toBeInstanceOf(Error);
    await expect(client.sendPacket(queuedChunkA))
      .rejects.toThrow("Firmware update stopped before sending to the printer.");
    await expect(client.sendPacket(queuedCommitA))
      .rejects.toThrow("Firmware update stopped before sending to the printer.");
    expect(client.writes).toHaveLength(0);

    const chunkB = PacketGenerator.sendFirmwareChunk(0, Uint8Array.from([42, 43, 44]));
    expect(() => hooks.prepareProtocolSend(chunkB)).not.toThrow();
    expect(hooks.queuedSendRejection(chunkB)).toBeUndefined();
    await client.sendPacket(chunkB);
    expect(client.writes).toHaveLength(1);
    expect(Array.from(client.writes[0])).toEqual(Array.from(chunkB.toBytes()));

    client.emit("firmwareprogress", new FirmwareProgressEvent(2, 4));
    expect(progressA).not.toHaveBeenCalled();
    expect(progressB).toHaveBeenCalledTimes(1);
    expect(progressB).toHaveBeenCalledWith({ currentChunk: 2, totalChunks: 4 });

    upload.mockResolvedValueOnce(undefined);
    await expect(h.runtime.runUpload(runB!, Uint8Array.from([42, 43, 44]), "2.33"))
      .resolves.toMatchObject({ status: "confirmed" });
    expect(h.runtime.isRunning()).toBe(false);
    // Late progress after B settled is ignored.
    client.emit("firmwareprogress", new FirmwareProgressEvent(9, 9));
    expect(progressB).toHaveBeenCalledTimes(1);
  });

  it("invalidates a retired pending run so its late failure or progress cannot affect the replacement", async () => {
    const h = createHarness();
    const sessionA = h.addSession();
    const sessionB = h.addSession();
    h.setCurrent(sessionA);
    const progressA = vi.fn();
    const progressB = vi.fn();
    const runA = h.runtime.begin(sessionA, { onProgress: progressA });
    expect(runA).toBeDefined();

    let rejectA!: (error: Error) => void;
    const uploadA = new Promise<void>((_, reject) => {
      rejectA = reject;
    });
    vi.spyOn(sessionA.client.protocol, "firmwareUpgrade").mockImplementation(() => uploadA);
    const pendingA = h.runtime.runUpload(runA!, Uint8Array.from([7, 8, 9]), "2.22");

    // The session is retired (for example unplugged) before the SDK promise
    // settles and a replacement run starts on the next connection.
    sessionA.retired = true;
    h.setConnected(false);
    expect(h.runtime.retireSession(sessionA)).toBe("not-sent");
    expect(h.runtime.isRunning()).toBe(false);
    sessionA.client.emit("firmwareprogress", new FirmwareProgressEvent(8, 8));
    expect(progressA).not.toHaveBeenCalled();

    h.setCurrent(sessionB);
    h.setConnected(true);
    const runB = h.runtime.begin(sessionB, { onProgress: progressB });
    expect(runB).toBeDefined();
    expect(h.runtime.isRunning()).toBe(true);

    rejectA(new Error("late A failure"));
    await expect(pendingA).resolves.toEqual({ status: "invalidated" });
    expect(h.runtime.isRunning()).toBe(true);
    sessionB.client.emit("firmwareprogress", new FirmwareProgressEvent(1, 3));
    expect(progressB).toHaveBeenCalledWith({ currentChunk: 1, totalChunks: 3 });
    expect(progressA).not.toHaveBeenCalled();
    expect(h.runtime.retireSession(sessionB)).toBe("not-sent");
  });

  it("rechecks ownership after the packet interval and does not write the stale packet", async () => {
    const h = createHarness();
    const session = h.addSession();
    const client = session.client;
    h.setCurrent(session);
    const hooks = h.installBridge(session);
    client.setPacketInterval(25);

    const run = h.runtime.begin(session);
    expect(run).toBeDefined();
    const sendRaw = vi.fn(async () => undefined);
    const pending = hooks.interceptRawSend(
      client,
      PacketGenerator.sendFirmwareChunk(0, Uint8Array.from([1, 2])).toBytes(),
      true,
      sendRaw,
    );
    expect(pending).toBeDefined();
    await sleep(5);
    expect(h.runtime.retireSession(session)).toBe("not-sent");
    await expect(pending).rejects.toThrow("Firmware update stopped before sending to the printer.");
    expect(sendRaw).not.toHaveBeenCalled();
    expect(client.writes).toHaveLength(0);
    expect(client.getPacketInterval()).toBe(25);
  });

  it("restores the packet interval after a failed raw write and keeps a delegated commit unconfirmed", async () => {
    const h = createHarness();
    const session = h.addSession();
    const client = session.client;
    h.setCurrent(session);
    const hooks = h.installBridge(session);
    client.setPacketInterval(15);

    const runA = h.runtime.begin(session);
    expect(runA).toBeDefined();
    let intervalDuringWrite: number | undefined;
    const failingRaw = vi.fn(async () => {
      intervalDuringWrite = client.getPacketInterval();
      throw new Error("native write failed");
    });
    const commitBytes = PacketGenerator.firmwareCommit().toBytes();
    await expect(hooks.interceptRawSend(client, commitBytes, true, failingRaw))
      .rejects.toThrow("native write failed");
    expect(failingRaw).toHaveBeenCalledTimes(1);
    expect(intervalDuringWrite).toBe(0);
    expect(client.getPacketInterval()).toBe(15);

    const upload = vi.spyOn(client.protocol, "firmwareUpgrade");
    upload.mockRejectedValueOnce(new Error("write failed after commit"));
    await expect(h.runtime.runUpload(runA!, Uint8Array.from([7, 8, 9]), "2.22"))
      .resolves.toMatchObject({ status: "failed", commit: "unconfirmed" });
    expect(h.runtime.isRunning()).toBe(false);
    expect(client.getPacketInterval()).toBe(15);

    // A failure before the commit hand-off remains not-sent.
    const runB = h.runtime.begin(session);
    expect(runB).toBeDefined();
    upload.mockRejectedValueOnce(new Error("rejected before commit"));
    await expect(h.runtime.runUpload(runB!, Uint8Array.from([7, 8, 9]), "2.22"))
      .resolves.toMatchObject({ status: "failed", commit: "not-sent" });
    expect(h.runtime.isRunning()).toBe(false);
  });

  it("protects commit hand-off ownership and restores pacing on success", async () => {
    const h = createHarness();
    const session = h.addSession();
    const client = session.client;
    h.setCurrent(session);
    const hooks = h.installBridge(session);
    client.setPacketInterval(12);

    const runA = h.runtime.begin(session);
    expect(runA).toBeDefined();
    // A second start cannot overlap the active run.
    expect(h.runtime.begin(session)).toBeUndefined();
    // Retirement before any commit hand-off is not-sent.
    expect(h.runtime.retireSession(session)).toBe("not-sent");

    const runB = h.runtime.begin(session);
    expect(runB).toBeDefined();
    let intervalDuringWrite: number | undefined;
    const sendRaw = vi.fn(async () => {
      intervalDuringWrite = client.getPacketInterval();
    });
    await hooks.interceptRawSend(
      client,
      PacketGenerator.firmwareCommit().toBytes(),
      true,
      sendRaw,
    );
    expect(sendRaw).toHaveBeenCalledTimes(1);
    expect(intervalDuringWrite).toBe(0);
    expect(client.getPacketInterval()).toBe(12);
    // Once the commit was handed to the transport, retirement cannot claim
    // it was never sent.
    expect(h.runtime.retireSession(session)).toBe("unconfirmed");
    expect(h.runtime.isRunning()).toBe(false);
  });
});
