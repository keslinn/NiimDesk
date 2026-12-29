import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import {
  HeartbeatType, NiimbotPacket, PacketGenerator, PrintError, PrinterInfoType as Info, RequestCommandId as Out,
  ResponseCommandId as In, SoundSettingsItemType as Sound, type NiimbotAbstractClient,
} from "@mmote/niimbluelib";
import { instantiateClient } from "./clients";
import { installPrintBridgeHooks } from "./print-bridge";
import { resolveDevicePrinthead } from "./device-parameters";
import { createPacketExchange, sendPrintStatusPacket, UnsupportedDeviceReply, withRequestGuard } from "./request-exchange";
import { parseDeviceConsumables } from "./consumables";
import { readAutoShutdownTime, readSoundEnabled } from "./device-settings";

type Link = "serial" | "bluetooth" | "capacitor-ble";
const paper = (mm: number) => new NiimbotPacket(In.In_GetPaperInfo,
  [0, 0, 1, 98, 1, 0, 0, 1, 44, 1, 216, (mm * 10) >> 8, (mm * 10) & 255, 0, 0, 0, 0, 0]);
const head = (n: number) => new NiimbotPacket(In.In_HeartbeatBasic, [9, 1, 9, 10, n >> 8, n & 255, 2, 0, 1, 0]);
const cap = (n: number) => new NiimbotPacket(In.In_GetPrinterCapabilities, [4, 2, 0, 203, 10, 2, n >> 8, n & 255]);
const unsupported = new NiimbotPacket(In.In_NotSupported, [0]);
const tag = (id: In, used: number) => new NiimbotPacket(id,
  [...Array(8).fill(0), 8, ...Array(8).fill(65), 15, ...Array(15).fill(66), 0, 100, 0, used, 1, 0, 100]);

// Production client, real packet wait/mutex/parser. Intercept only the last transport step.
function harness(link: Link) {
  const c = instantiateClient(link);
  c.setPacketInterval(0);
  c.setHeartbeatAutoStart(false);
  const stop = new AbortController();
  const sent: number[] = [];
  // The SDK exposes its incoming byte parser to transports as a protected method.
  const input = c as unknown as { processRawPacket(data: Uint8Array): void };
  const packet = (p: NiimbotPacket) => input.processRawPacket(p.toBytes());
  const later = (p: NiimbotPacket, ms: number) => setTimeout(() => packet(p), ms);
  const io = { write: (_command: number) => {} };
  const push = async (bytes: Uint8Array) => {
    const key = bytes[2];
    sent.push(key);
    io.write(key);
  };
  Object.assign(c, {
    writer: { write: push }, channel: { writeValueWithoutResponse: (b: ArrayBuffer) => push(new Uint8Array(b)) },
    characteristicUUID: "mock",
    async sendRaw(this: { writer: { write: typeof push }; channel: { writeValueWithoutResponse: typeof push }; characteristicUUID: string },
      data: Uint8Array) {
      if (link === "serial") return this.writer.write(data);
      if (link === "bluetooth") return this.channel.writeValueWithoutResponse(data);
      if (!this.characteristicUUID) throw Error("missing channel");
      return push(data);
    },
  });
  installPrintBridgeHooks({ client: c, signal: stop.signal, check: () => stop.signal.throwIfAborted() });
  return { c, io, sent, stop, packet, later };
}

const replyOrError = <T>(p: Promise<T>) => p.catch(e => e as Error);
const expire = async (c: NiimbotAbstractClient, request: NiimbotPacket) => {
  const pending = replyOrError(c.protocol.send(request, 100));
  await vi.advanceTimersByTimeAsync(101);
  expect(await pending).toBeInstanceOf(Error);
};
beforeEach(() => { vi.useFakeTimers(); vi.setSystemTime(0); });
afterEach(() => { vi.useRealTimers(); });

describe.each(["serial", "bluetooth", "capacitor-ble"] as const)("printer info replies on %s", link => {
  it.each([
    { name: "B203 two bytes", data: [11, 0], model: 2816 },
    { name: "B203 one byte", data: [11], model: 2816 },
    { name: "A8 one byte", data: [1], model: 256 },
  ])("keeps the actual model after a delayed shutdown reply: $name", async ({ data, model }) => {
    const { c, io, sent, later } = harness(link);
    const shutdown = replyOrError(readAutoShutdownTime(c));
    await vi.advanceTimersByTimeAsync(c.protocol.getPacketTimeout() + 1);
    expect(await shutdown).toMatchObject({ message: expect.stringContaining("Timeout") });
    io.write = () => {
      later(new NiimbotPacket(In.In_PrinterInfoAutoShutDownTime, [model === 256 ? 2 : 1]), 25);
      later(new NiimbotPacket(In.In_PrinterInfoPrinterCode, data), 101);
    };
    const pending = c.protocol.getPrinterModel();
    await vi.advanceTimersByTimeAsync(130);
    const modelId = await pending;
    expect(modelId).toBe(model);
    if (model === 2816) {
      expect(resolveDevicePrinthead({ modelId, printheadWidth: 0 }).head).toEqual({ source: "model", pixels: 384 });
    }
    expect(sent).toEqual([Out.PrinterInfo, Out.PrinterInfo]);
    expect(vi.getTimerCount()).toBe(0);
  });

  it("separates all 13 queries from every sibling reply in a bundle", async () => {
    const { c, sent, io } = harness(link);
    const items = [1, 2, 3, 6, 7, 8, 9, 10, 11, 12, 13, 14, 15];
    const ids = items.map(item => 64 + item);
    const raw = c as unknown as { processRawPacket(data: Uint8Array): void };
    for (const item of items) {
      const request = PacketGenerator.getPrinterInfo(item);
      const expected = 64 + item;
      expect([...request.validResponseIds].sort((a, b) => a - b)).toEqual(ids);
      for (const other of ids.filter(id => id !== expected)) {
        const stale = new NiimbotPacket(other, [1]).toBytes();
        const current = new NiimbotPacket(expected, [2]).toBytes();
        io.write = () => raw.processRawPacket(Uint8Array.from([...stale, ...current]));
        const result = await c.protocol.send(request);
        expect(result.command).toBe(expected);
        expect([...result.data]).toEqual([2]);
      }
    }
    expect(sent).toHaveLength(13 * 12);
    expect(vi.getTimerCount()).toBe(0);
  });

  it("ignores a stream of wrong items without extending the original timeout or caching them", async () => {
    const { c, io, sent, later } = harness(link);
    const old = new NiimbotPacket(In.In_PrinterInfoAutoShutDownTime, [1]);
    io.write = () => { later(old, 3); later(old, 99); };
    const read = replyOrError(c.protocol.send(PacketGenerator.getPrinterInfo(Info.PrinterModelId), 100));
    await vi.advanceTimersByTimeAsync(100);
    expect(await read).toMatchObject({ message: expect.stringContaining("Timeout") });
    const stale = replyOrError(c.waitForPacket([In.In_PrinterInfoAutoShutDownTime], true, 10));
    await vi.advanceTimersByTimeAsync(11);
    expect(await stale).toBeInstanceOf(Error);
    expect(sent).toEqual([Out.PrinterInfo]);
    expect(vi.getTimerCount()).toBe(0);
  });

  it.each([In.In_NotSupported, In.In_PrintError])("preserves the device error %s after a wrong item", async code => {
    const { c, io, sent, later } = harness(link);
    io.write = () => {
      later(new NiimbotPacket(In.In_PrinterInfoChargeLevel, [1]), 3);
      later(new NiimbotPacket(code, [0]), 6);
    };
    const read = replyOrError(c.protocol.getPrinterModel());
    await vi.advanceTimersByTimeAsync(10);
    const error = await read;
    expect(error).toBeInstanceOf(PrintError);
    expect(error instanceof UnsupportedDeviceReply).toBe(code === In.In_NotSupported);
    expect(sent).toEqual([Out.PrinterInfo]);
    expect(vi.getTimerCount()).toBe(0);
  });

  it("never proves a shutdown time from an area reply alone", async () => {
    const { c, io, sent, later } = harness(link);
    // This is the previous mock response: the first member of the SDK
    // group, with a payload that looks like an allowed shutdown value.
    io.write = () => later(new NiimbotPacket(In.In_PrinterInfoArea, [1]), 1);
    const result = replyOrError(readAutoShutdownTime(c));
    await vi.advanceTimersByTimeAsync(c.protocol.getPacketTimeout() + 1);
    expect(await result).toMatchObject({ message: expect.stringContaining("Timeout") });
    expect(sent).toEqual([Out.PrinterInfo]);
    expect(vi.getTimerCount()).toBe(0);
  });

  it("composes a direct exchange filter with the requested item and accepts fragmented input", async () => {
    const { c, io, sent, packet } = harness(link);
    const raw = c as unknown as { processRawPacket(data: Uint8Array): void };
    const exchange = createPacketExchange(c, { accepts: reply => reply.data[0] !== 3 });
    try {
      io.write = () => {
        packet(new NiimbotPacket(In.In_PrinterInfoPrinterCode, [11]));
        packet(new NiimbotPacket(In.In_PrinterInfoAutoShutDownTime, [3]));
        const data = new NiimbotPacket(In.In_PrinterInfoAutoShutDownTime, [2]).toBytes();
        raw.processRawPacket(data.slice(0, 3));
        raw.processRawPacket(data.slice(3));
      };
      const result = await exchange.proxy.sendPacketWaitResponse(PacketGenerator.getPrinterInfo(Info.AutoShutdownTime));
      expect([result.command, ...result.data]).toEqual([In.In_PrinterInfoAutoShutDownTime, 2]);
      expect(sent).toEqual([Out.PrinterInfo]);
    } finally {
      exchange.dispose();
    }
    expect(vi.getTimerCount()).toBe(0);
  });

  it("still cancels a filtered model query and resumes with the next valid read", async () => {
    const { c, io, sent, later } = harness(link);
    const guard = new AbortController();
    io.write = () => {
      later(new NiimbotPacket(In.In_PrinterInfoSoftWareVersion, [9, 10]), 2);
      setTimeout(() => guard.abort(Error("closed panel")), 10);
    };
    const read = replyOrError(withRequestGuard(c, { signal: guard.signal }, () => c.protocol.getPrinterModel()));
    await vi.advanceTimersByTimeAsync(20);
    expect(await read).toMatchObject({ message: "closed panel" });
    io.write = () => later(new NiimbotPacket(In.In_PrinterInfoPrinterCode, [11, 0]), 1);
    const next = c.protocol.getPrinterModel();
    await vi.advanceTimersByTimeAsync(20);
    expect(await next).toBe(2816);
    expect(sent).toEqual([Out.PrinterInfo, Out.PrinterInfo]);
    expect(vi.getTimerCount()).toBe(0);
  });
});

// The settings panel uses a filtered exchange directly. Its generic errors
// have the same wire IDs as errors from protocol.send.
async function missSound(c: NiimbotAbstractClient, item = Sound.PowerSound) {
  const result = replyOrError(readSoundEnabled(c, item));
  await vi.advanceTimersByTimeAsync(c.protocol.getPacketTimeout() + 1);
  expect(await result).toMatchObject({ message: expect.stringContaining("Timeout") });
}

describe.each(["serial", "bluetooth", "capacitor-ble"] as const)("shared exchange history on %s", link => {
  it.each([In.In_NotSupported, In.In_PrintError])("protects 384 dots after a delayed settings error %s", async code => {
    const { c, io, sent, later } = harness(link);
    await missSound(c);
    io.write = () => {
      if (sent.length === 2) later(new NiimbotPacket(code, [0]), 5);
      later(head(400), 90);
    };
    const first = replyOrError(c.protocol.heartbeatPrinterInfo());
    const next = first.then(() => {
      io.write = () => later(head(0), 130);
      return c.protocol.heartbeatPrinterInfo();
    });
    await vi.advanceTimersByTimeAsync(4000);
    if (code === In.In_PrintError) {
      expect(await first).toBeInstanceOf(PrintError);
      expect(await first).not.toBeInstanceOf(UnsupportedDeviceReply);
    }
    const info = await next;
    expect(info.printheadWidth).toBe(0);
    expect(resolveDevicePrinthead({ ...info, modelId: 2816 }).head).toEqual({ source: "model", pixels: 384 });
    expect(sent.filter(x => x === Out.SoundSettings)).toHaveLength(1);
    expect(vi.getTimerCount()).toBe(0);
  });

  it("keeps valid zero ribbon usage after the panel times out on the other sound item", async () => {
    const { c, io, sent, later } = harness(link);
    await missSound(c, Sound.BluetoothConnectionSound);
    io.write = id => {
      if (id === Out.RfidInfo) later(tag(In.In_RfidInfo, 1), 2);
      if (id === Out.GetPaperInfo) later(paper(30), 2);
      if (id === Out.RfidInfo2) {
        if (sent.length === 4) later(unsupported, 5);
        later(tag(In.In_RfidInfo2, 0), 55);
      }
    };
    const run = c.fetchRfidInfo();
    await vi.advanceTimersByTimeAsync(7000);
    const data = parseDeviceConsumables({ connected: true, stale: false, sessionRevision: 1, rfid: await run });
    expect(data.labelTag).toMatchObject({ known: true, value: { usedPaper: 1 } });
    expect(data.ribbonTag).toMatchObject({ known: true, value: { usedPaper: 0 } });
    expect(sent.filter(x => x === Out.SoundSettings)).toHaveLength(1);
  });

  it("does not offer 40 mm for a 30 mm refresh after a filtered read aborts in flight", async () => {
    const { c, io, sent, later } = harness(link);
    const guard = new AbortController();
    io.write = () => setTimeout(() => guard.abort(Error("panel closed")), 4);
    const closed = replyOrError(readSoundEnabled(c, Sound.PowerSound, { signal: guard.signal }));
    await vi.advanceTimersByTimeAsync(10);
    expect(await closed).toMatchObject({ message: "panel closed" });
    io.write = () => {
      if (sent.length === 2) later(unsupported, 5);
      later(paper(40), 90);
    };
    const next = replyOrError(c.protocol.getPaperInfo()).then(() => {
      io.write = () => later(paper(30), 130);
      return c.protocol.getPaperInfo();
    });
    await vi.advanceTimersByTimeAsync(4000);
    expect((await next).paperWidth).toBe(30);
    expect(sent.filter(x => x === Out.SoundSettings)).toHaveLength(1);
  });

  it("counts both missing sound items without treating two old errors as current", async () => {
    const { c, io, sent, later } = harness(link);
    await missSound(c);
    await missSound(c, Sound.BluetoothConnectionSound);
    io.write = () => {
      if (sent.length <= 4) later(unsupported, 5);
      later(tag(In.In_RfidInfo, 9), 60);
    };
    const run = replyOrError(c.protocol.rfidInfo());
    await vi.advanceTimersByTimeAsync(7000);
    expect(await run).toMatchObject({ usedPaper: 9 });
    expect(sent).toEqual([Out.SoundSettings, Out.SoundSettings, ...Array(5).fill(Out.RfidInfo)]);
  });
});

describe("request accounting at the shared write boundary", () => {
  it("does not double-count a direct or a protocol timeout or charge an unsent request", async () => {
    const { c, io, sent, later } = harness("bluetooth");
    const guard = new AbortController();
    guard.abort(Error("never submitted"));
    await expect(readSoundEnabled(c, Sound.PowerSound, { signal: guard.signal })).rejects.toThrow("never submitted");
    await missSound(c);
    await expire(c, PacketGenerator.getPaperInfo());
    io.write = () => later(unsupported, 4);
    const run = replyOrError(c.protocol.rfidInfo2());
    await vi.advanceTimersByTimeAsync(100);
    expect(await run).toBeInstanceOf(UnsupportedDeviceReply);
    expect(sent).toEqual([Out.SoundSettings, Out.GetPaperInfo, ...Array(3).fill(Out.RfidInfo2)]);
  });

  it("tracks the actual field of a direct exchange despite a failed transport write", async () => {
    const { c, io, sent, later } = harness("serial");
    io.write = () => { later(paper(40), 10); throw Error("write uncertain"); };
    const direct = createPacketExchange(c);
    try {
      await expect(direct.proxy.sendPacketWaitResponse(PacketGenerator.getPaperInfo())).rejects.toThrow("write uncertain");
    } finally {
      direct.dispose();
    }
    io.write = () => later(paper(30), 90);
    const run = c.protocol.getPaperInfo();
    await vi.advanceTimersByTimeAsync(1500);
    expect((await run).paperWidth).toBe(30);
    expect(sent).toHaveLength(4);
  });

  it("does not repeat status polls or leak a missing status to another client", async () => {
    const { c, io, sent, later, stop } = harness("serial");
    const status = replyOrError(sendPrintStatusPacket(c, PacketGenerator.printStatus(), 40, stop.signal));
    await vi.advanceTimersByTimeAsync(41);
    expect(await status).toBeInstanceOf(Error);
    io.write = () => later(unsupported, 4);
    const clean = harness("serial");
    clean.io.write = () => clean.later(unsupported, 4);
    const result = replyOrError(c.protocol.getPaperInfo());
    const other = replyOrError(clean.c.protocol.getPaperInfo());
    await vi.advanceTimersByTimeAsync(100);
    expect(await result).toBeInstanceOf(UnsupportedDeviceReply);
    expect(await other).toBeInstanceOf(UnsupportedDeviceReply);
    expect(sent).toEqual([Out.PrintStatus, Out.GetPaperInfo, Out.GetPaperInfo]);
    expect(clean.sent).toEqual([Out.GetPaperInfo]);
  });
});

describe.each(["serial", "bluetooth", "capacitor-ble"] as const)("device reads after timeout on %s", link => {
  it("cannot expand a B203 window with a 400-dot reply from a previous refresh", async () => {
    const { c, io, later, sent } = harness(link);
    await expire(c, PacketGenerator.heartbeat(HeartbeatType.PrinterInfo));
    io.write = () => {
      if (sent.length === 2) later(head(400), 150);
      later(head(0), 800);
    };
    const next = c.protocol.heartbeatPrinterInfo();
    await vi.advanceTimersByTimeAsync(4000);
    const info = await next;
    expect(info.printheadWidth).toBe(0);
    expect(resolveDevicePrinthead({ ...info, modelId: 2816 }).head).toEqual({ source: "model", pixels: 384 });
    expect(sent.every(n => n === Out.Heartbeat)).toBe(true);
  });

  it("discards generic late paper rejection and preserves real ribbon usage", async () => {
    const { c, io, later } = harness(link);
    io.write = id => {
      if (id === Out.RfidInfo) later(tag(In.In_RfidInfo, 0), 2);
      if (id === Out.GetPaperInfo) later(unsupported, 1140);
      if (id === Out.RfidInfo2) later(tag(In.In_RfidInfo2, 7), 280);
    };
    const run = c.fetchRfidInfo();
    await vi.advanceTimersByTimeAsync(4000);
    const parsed = parseDeviceConsumables({ connected: true, stale: false, sessionRevision: 1, rfid: await run });
    expect(parsed.labelTag).toMatchObject({ known: true, value: { usedPaper: 0 } });
    expect(parsed.paper).toMatchObject({ known: false, reason: "read-failed" });
    expect(parsed.ribbonTag).toMatchObject({ known: true, value: { usedPaper: 7 } });
  });

  it.each(["before", "old-first", "fresh-first", "lost"] as const)("uses 30 mm after 40 mm times out (%s)", async timing => {
    const { c, io, later, sent, packet } = harness(link);
    await expire(c, PacketGenerator.getPaperInfo());
    if (timing === "before") packet(paper(40));
    io.write = command => {
      expect(command).toBe(Out.GetPaperInfo);
      if (sent.length === 2 && timing === "old-first") later(paper(40), 40);
      if (sent.length === 2 && timing === "fresh-first") later(paper(40), 140);
      later(paper(30), 100);
    };
    const run = c.protocol.getPaperInfo();
    await vi.advanceTimersByTimeAsync(4000);
    expect((await run).paperWidth).toBe(30);
    expect(vi.getTimerCount()).toBe(0);
  });
});

describe("ambiguous optional device replies", () => {
  it("carries a per-call abort guard through every confirming exchange", async () => {
    const { c, io, sent, later } = harness("serial");
    await expire(c, PacketGenerator.getPaperInfo());
    const guard = new AbortController();
    io.write = () => {
      if (sent.length === 2) later(paper(40), 10);
      if (sent.length === 3) {
        setTimeout(() => guard.abort(new Error("call retired")), 5);
        later(paper(40), 30);
      }
    };
    const run = replyOrError(withRequestGuard(c, { signal: guard.signal }, () => c.protocol.getPaperInfo()));
    await vi.advanceTimersByTimeAsync(1100);
    expect(await run).toMatchObject({ message: "call retired" });
    expect(sent.length).toBe(3);
    expect(vi.getTimerCount()).toBe(0);
  });

  it("protects the next read after a timeout from the caller during an in-flight query", async () => {
    const { c, io, sent, later } = harness("serial");
    const guard = new AbortController();
    io.write = () => {
      if (sent.length === 1) {
        setTimeout(() => guard.abort(new Error("caller timeout")), 10);
        later(paper(40), 70);
      } else later(paper(30), 150);
    };
    const first = replyOrError(withRequestGuard(c, { signal: guard.signal }, () => c.protocol.getPaperInfo()));
    await vi.advanceTimersByTimeAsync(15);
    expect(await first).toMatchObject({ message: "caller timeout" });
    const run = c.protocol.getPaperInfo();
    await vi.advanceTimersByTimeAsync(1100);
    expect((await run).paperWidth).toBe(30);
  });

  it("does not let an unconfirmed transport write release a late answer into a new query", async () => {
    const { c, io, sent, later } = harness("bluetooth");
    io.write = () => {
      if (sent.length === 1) {
        later(head(400), 150);
        throw Error("transport timeout");
      }
      later(head(384), 210);
    };
    await expect(c.protocol.heartbeatPrinterInfo()).rejects.toThrow("transport timeout");
    const run = c.protocol.heartbeatPrinterInfo();
    await vi.advanceTimersByTimeAsync(1500);
    expect((await run).printheadWidth).toBe(384);
  });

  it("does not mislabel a lone reject as unsupported after another item times out", async () => {
    const { c, io, sent, later } = harness("serial");
    await expire(c, PacketGenerator.getPaperInfo());
    io.write = () => { if (sent.length === 2) later(unsupported, 5); };
    const run = replyOrError(c.protocol.rfidInfo2());
    await vi.advanceTimersByTimeAsync(7000);
    const error = await run;
    expect(error).toBeInstanceOf(Error);
    expect(error).not.toBeInstanceOf(UnsupportedDeviceReply);
    expect(sent).toHaveLength(3);
    expect(vi.getTimerCount()).toBe(0);
  });

  it("accepts confirmed unsupported and later device widths larger or smaller than the fallback", async () => {
    const { c, io, later } = harness("serial");
    await expire(c, PacketGenerator.heartbeat(HeartbeatType.PrinterInfo));
    io.write = () => later(unsupported, 15);
    const run = replyOrError(c.protocol.getPaperInfo());
    await vi.advanceTimersByTimeAsync(100);
    expect(await run).toBeInstanceOf(UnsupportedDeviceReply);
    for (const width of [416, 320]) {
      io.write = () => later(head(width), 15);
      const read = c.protocol.heartbeatPrinterInfo();
      await vi.advanceTimersByTimeAsync(100);
      expect((await read).printheadWidth).toBe(width);
    }
  });

  it("limits conflicting readings to a bounded check, and allows a subsequent stable refresh", async () => {
    const { c, io, sent, later } = harness("serial");
    await expire(c, PacketGenerator.getPaperInfo());
    io.write = () => later(paper(30 + sent.length), 5);
    const uncertain = replyOrError(c.protocol.getPaperInfo());
    await vi.advanceTimersByTimeAsync(4000);
    expect(await uncertain).toBeInstanceOf(Error);
    expect(sent).toHaveLength(4);
    io.write = () => later(paper(28), 5);
    const next = c.protocol.getPaperInfo();
    await vi.advanceTimersByTimeAsync(100);
    expect((await next).paperWidth).toBe(28);
  });

  it.each([Out.RfidInfo, Out.RfidInfo2])("does not revive obsolete usage for tag query %s", async id => {
    const { c, io, sent, later } = harness("serial");
    const label = id === Out.RfidInfo;
    await expire(c, label ? PacketGenerator.rfidInfo() : PacketGenerator.rfidInfo2());
    const command = label ? In.In_RfidInfo : In.In_RfidInfo2;
    io.write = () => {
      if (sent.length === 2) later(tag(command, 18), 25);
      later(tag(command, 0), 70);
    };
    const value = label ? c.protocol.rfidInfo() : c.protocol.rfidInfo2();
    await vi.advanceTimersByTimeAsync(500);
    expect((await value).usedPaper).toBe(0);
  });

  it("does not trust a lone overdue answer if the current query never replies", async () => {
    const { c, io, sent, later } = harness("serial");
    await expire(c, PacketGenerator.getPaperInfo());
    io.write = () => { if (sent.length === 2) later(paper(40), 30); };
    const run = replyOrError(c.protocol.getPaperInfo());
    await vi.advanceTimersByTimeAsync(4000);
    expect(await run).toBeInstanceOf(Error);
    expect(sent.length).toBeLessThanOrEqual(3);
    expect(vi.getTimerCount()).toBe(0);
  });

  it("requires enough matching current reads after two independent timeouts", async () => {
    const { c, io, sent, later } = harness("serial");
    await expire(c, PacketGenerator.getPaperInfo());
    await expire(c, PacketGenerator.getPaperInfo());
    io.write = () => {
      if (sent.length === 3) { later(paper(40), 25); later(paper(40), 50); }
      later(paper(30), 100);
    };
    const run = c.protocol.getPaperInfo();
    await vi.advanceTimersByTimeAsync(4000);
    expect((await run).paperWidth).toBe(30);
    expect(sent.length).toBeLessThanOrEqual(7);
  });

  it("does not accept an older capability width or advance the wrong heartbeat type", async () => {
    const { c, io, sent, later } = harness("bluetooth");
    await expire(c, PacketGenerator.getPrinterCapabilities());
    io.write = id => {
      if (id === Out.GetPrinterCapabilities) {
        if (sent.length === 2) later(cap(440), 20);
        later(cap(352), 60);
      } else {
        later(new NiimbotPacket(In.In_HeartbeatAdvanced1, [9, 1, 9, 10, 1, 144, 2, 0, 1, 0]), 3);
        later(head(384), 10);
      }
    };
    const first = c.protocol.gePrinterCapabilities();
    await vi.advanceTimersByTimeAsync(1000);
    expect((await first).printheadWidth).toBe(352);
    const next = c.protocol.heartbeatPrinterInfo();
    await vi.advanceTimersByTimeAsync(1000);
    expect((await next).printheadWidth).toBe(384);
  });

  it("never repeats a write or periodic heartbeat and does not leak state to a new client", async () => {
    const { c, io, later, sent } = harness("serial");
    await expire(c, PacketGenerator.getPaperInfo());
    io.write = () => later(unsupported, 1);
    for (const request of [new NiimbotPacket(Out.PrintEnd, [1], [In.In_PrintEnd]),
      PacketGenerator.heartbeat(HeartbeatType.Advanced1), new NiimbotPacket(Out.SoundSettings, [1, 1, 1], [In.In_SoundSettings])]) {
      const result = replyOrError(c.protocol.send(request));
      await vi.advanceTimersByTimeAsync(50);
      expect(await result).toBeInstanceOf(PrintError);
    }
    expect(sent).toHaveLength(4);
    const clean = harness("serial");
    clean.io.write = () => clean.later(unsupported, 2);
    const result = replyOrError(clean.c.protocol.getPaperInfo());
    await vi.advanceTimersByTimeAsync(30);
    expect(await result).toBeInstanceOf(UnsupportedDeviceReply);
    expect(clean.sent).toEqual([Out.GetPaperInfo]);
  });

  it("stops when the session is retired during confirmation", async () => {
    const { c, io, stop, later, sent } = harness("bluetooth");
    await expire(c, PacketGenerator.getPaperInfo());
    io.write = () => {
      if (sent.length === 2) later(paper(40), 30);
      if (sent.length === 3) stop.abort(new Error("retired"));
    };
    const run = replyOrError(c.protocol.getPaperInfo());
    await vi.advanceTimersByTimeAsync(2500);
    expect(await run).toBeInstanceOf(Error);
    expect(sent.length).toBe(3);
    expect(vi.getTimerCount()).toBe(0);
  });
});
