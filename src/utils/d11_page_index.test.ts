import { afterEach, describe, expect, it, vi } from "vitest";
import { NiimbotPacket, PacketGenerator, ResponseCommandId } from "@mmote/niimbluelib";
import { createD11PageReceiver } from "$/test/d11_page_index";
import { printFailureFromError } from "$/utils/print_failure";

type Listener = (event: unknown) => void;

const makeClient = () => {
  const listeners = new Set<Listener>();
  let gate: Promise<void> | undefined;
  const client = {
    on: (_event: string, listener: Listener) => {
      listeners.add(listener);
      return client;
    },
    off: (_event: string, listener: Listener) => {
      listeners.delete(listener);
      return client;
    },
    channel: {
      async writeValueWithoutResponse(_bytes: ArrayBuffer) {
        if (gate) await gate;
      },
    },
    async sendPacketWaitResponse(packet: NiimbotPacket) {
      await this.channel.writeValueWithoutResponse(packet.toBytes().buffer as ArrayBuffer);
      return new NiimbotPacket(ResponseCommandId.In_PageEnd, [1]);
    },
    setRawGate: (promise: Promise<void> | undefined) => {
      gate = promise;
    },
    emitPage: (page: number, bytes = 2) => {
      const data = new Uint8Array(bytes);
      if (bytes >= 1) data[0] = (page >> 8) & 0xff;
      if (bytes >= 2) data[1] = page & 0xff;
      for (const listener of [...listeners]) {
        listener({ packet: { command: ResponseCommandId.In_PrinterPageIndex, data } });
      }
    },
    get listenerCount() { return listeners.size; },
  };
  return client;
};

const makeGate = () => {
  let resolve!: () => void;
  const promise = new Promise<void>(r => { resolve = r; });
  return { promise, resolve };
};

describe("createD11PageReceiver", () => {
  afterEach(() => {
    vi.useRealTimers();
  });

  it("holds an index from an outstanding write until the row is acknowledged", async () => {
    const client = makeClient();
    const gate = makeGate();
    client.setRawGate(gate.promise);
    const receiver = createD11PageReceiver(client as never, 1);
    receiver.beginRow(1);
    const sending = receiver.sendPageEnd(PacketGenerator.pageEnd(), 100);
    await Promise.resolve();
    client.emitPage(1);
    const finished = vi.fn();
    const waiting = receiver.wait(100).then(finished);
    await Promise.resolve();
    expect(finished).not.toHaveBeenCalled();
    gate.resolve();
    await sending;
    await waiting;
    expect(finished).toHaveBeenCalledOnce();
    receiver.dispose();
  });

  it("does not accept a page index before this row's PageEnd reaches the write method", async () => {
    const client = makeClient();
    const receiver = createD11PageReceiver(client as never, 1);
    client.emitPage(1);
    receiver.beginRow(1);
    await receiver.sendPageEnd(PacketGenerator.pageEnd(), 100);
    client.emitPage(1);
    await expect(receiver.wait(100)).resolves.toBeUndefined();
    receiver.dispose();
  });

  it("accepts multi-copy/multi-page indexes and ignores early, repeated, over-target and malformed indexes", async () => {
    const client = makeClient();
    const seen: number[] = [];
    const receiver = createD11PageReceiver(client as never, 3, { onPage: page => seen.push(page) });
    receiver.beginRow(2);
    await receiver.sendPageEnd(PacketGenerator.pageEnd(), 100);
    client.emitPage(0);
    client.emitPage(1);
    client.emitPage(1);
    client.emitPage(4);
    client.emitPage(3, 1);
    receiver.beginRow(1);
    await receiver.sendPageEnd(PacketGenerator.pageEnd(), 100);
    const pending = receiver.wait(1000);
    client.emitPage(3);
    await expect(pending).resolves.toBeUndefined();
    expect(seen).toEqual([1, 1, 3]);
    receiver.dispose();
  });

  it("keeps the page window closed when the written PageEnd fails", async () => {
    const client = makeClient();
    const receiver = createD11PageReceiver(client as never, 1);
    const failure = new Error("write failed");
    vi.spyOn(client.channel, "writeValueWithoutResponse").mockImplementationOnce(async () => {
      client.emitPage(1);
      throw failure;
    });
    receiver.beginRow(1);
    await expect(receiver.sendPageEnd(PacketGenerator.pageEnd(), 100)).rejects.toBe(failure);
    client.emitPage(1);
    await expect(receiver.wait(10)).rejects.toThrow("Timeout waiting print status");
    receiver.dispose();
  });

  it("cancels a pending wait and ignores later targets", async () => {
    const client = makeClient();
    const controller = new AbortController();
    const receiver = createD11PageReceiver(client as never, 1, { signal: controller.signal });
    receiver.beginRow(1);
    await receiver.sendPageEnd(PacketGenerator.pageEnd(), 100);
    const pending = receiver.wait(1000);
    const error = new Error("cancelled by test");
    controller.abort(error);
    await expect(pending).rejects.toBe(error);
    client.emitPage(1);
    expect(client.listenerCount).toBe(0);
  });

  it("times out, removes its listener, and cannot be completed by a late page", async () => {
    vi.useFakeTimers({ toFake: ["setTimeout", "Date"] });
    const client = makeClient();
    const receiver = createD11PageReceiver(client as never, 1);
    receiver.beginRow(1);
    await receiver.sendPageEnd(PacketGenerator.pageEnd(), 100);
    const pending = receiver.wait(20);
    const expectation = expect(pending).rejects.toThrow("Timeout waiting print status");
    await vi.advanceTimersByTimeAsync(25);
    await expectation;
    // The English diagnostic stays in the thrown message, while the tagged
    // reason lets the property panel restate this app-owned wait in Chinese.
    const error = await pending.catch((cause: unknown) => cause);
    expect((error as Error).message).toBe("Timeout waiting print status");
    expect(printFailureFromError(error)).toEqual({ reason: { code: "page-status-timeout", expected: 1 } });
    expect(client.listenerCount).toBe(0);
  });

  it("disposes a pending wait and removes the listener", async () => {
    const client = makeClient();
    const receiver = createD11PageReceiver(client as never, 1);
    receiver.beginRow(1);
    await receiver.sendPageEnd(PacketGenerator.pageEnd(), 100);
    const pending = receiver.wait(1000);
    receiver.dispose();
    await expect(pending).rejects.toThrow("D11 page receiver");
    expect(client.listenerCount).toBe(0);
  });
});
