import { getClient } from "$/test/current-client";
import { get } from "svelte/store";
import { describe, expect, it, vi } from "vitest";
import {
  ConnectEvent,
  ConnectResult,
  DisconnectEvent,
  NiimbotPacket,
  RequestCommandId,
  ResponseCommandId,
  createPrinterInfo,
} from "@mmote/niimbluelib";
import { connectionError, connectionFailure, connectionState, disconnect, printerName } from "$/printer";

type Attempt = { promise: Promise<void>; assertReleased: () => void };

export function testHandshake(start: () => Attempt, print: () => Promise<void>) {
  function reply(code: number) {
    const attempt = start();
    const client = getClient();
    if (!client) throw new Error("No client for handshake");
    client.setHeartbeatAutoStart(false);
    vi.spyOn(client, "sendPacketWaitResponse").mockImplementation(async packet => {
      if (packet.command === RequestCommandId.Connect) {
        return new NiimbotPacket(ResponseCommandId.In_Connect, [code]);
      }
      if (packet.command === RequestCommandId.PrinterStatusData) {
        return new NiimbotPacket(ResponseCommandId.In_PrinterStatusData, [...Array(10).fill(0), 1, 2, 4]);
      }
      throw new Error("Unexpected handshake command " + packet.command);
    });
    vi.spyOn(client, "fetchPrinterInfo").mockResolvedValue(createPrinterInfo());
    vi.spyOn(client, "fetchRfidInfo").mockResolvedValue({});
    return { ...attempt, client };
  }

  describe("SDK handshake results", () => {
    it.each([[1, 0], [2, 1], [3, 3]])("accepts reply %i with protocol version %i", async (code, version) => {
      const attempt = reply(code);
      await attempt.promise;
      expect(get(connectionState)).toBe("connected");
      expect(attempt.client.getPrinterInfo()).toMatchObject({ connectResult: code, protocolVersion: version });
      expect(get(connectionError)).toBe("");
      await disconnect();
      attempt.assertReleased();
    });

    it.each([
      [0, /断开/, "handshake-disconnect"],
      [90, /固件/, "handshake-firmware"],
      [17, /未知/, "handshake-unknown"],
    ] as const)(
      "keeps reply %i out of the printable state and permits a fresh handshake",
      async (code, reason, reasonCode) => {
        const states: string[] = [];
        const unsubscribe = connectionState.subscribe(state => states.push(state));
        const failed = reply(code);
        try {
          await expect(failed.promise).rejects.toThrow(reason);
          expect(get(connectionError)).toContain(String(code));
          expect(get(connectionFailure)).toEqual({
            reason: { code: reasonCode, handshakeCode: code },
          });
          expect(states).not.toContain("connected");
          expect(get(connectionState)).toBe("disconnected");
          failed.assertReleased();
          expect(failed.client.fetchPrinterInfo).not.toHaveBeenCalled();
          expect(failed.client.fetchRfidInfo).not.toHaveBeenCalled();
          failed.client.emit("connect", new ConnectEvent({ result: ConnectResult.Connected, deviceName: "old" }));
          expect(getClient()).toBeUndefined();
          await expect(print()).rejects.toThrow("Printer not connected");
        } finally {
          unsubscribe();
        }

        const retry = reply(1);
        await retry.promise;
        const name = get(printerName);
        failed.client.emit("connect", new ConnectEvent({ result: ConnectResult.Connected, deviceName: "old" }));
        failed.client.emit("disconnect", new DisconnectEvent());
        expect(get(connectionState)).toBe("connected");
        expect(get(printerName)).toBe(name);
        expect(getClient()).toBe(retry.client);
        expect(get(connectionError)).toBe("");
        await disconnect();
        retry.assertReleased();
      },
    );
  });
}
