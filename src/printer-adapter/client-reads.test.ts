import { describe, expect, it, vi } from "vitest";
import { DisconnectEvent, PrintError, type NiimbotAbstractClient } from "@mmote/niimbluelib";
import { instantiateClient } from "./clients";
import { resolveDevicePrinthead } from "./device-parameters";
import { parseDeviceConsumables } from "./consumables";

const read = (c: NiimbotAbstractClient) => parseDeviceConsumables({
  rfid: c.getRfidInfo(), connected: true, stale: false, sessionRevision: 1,
});

function fakeReads(c: NiimbotAbstractClient) {
  const tag = { tagPresent: true, usedPaper: 0, allPaper: 100, consumablesType: 1 };
  const paper = { valid: true, paperWidth: 50, paperHeight: 30 };
  const head = vi.fn(async (): Promise<object> => ({ printheadWidth: 384, resolutionClass: 2 }));
  const readPaper = vi.fn(async (): Promise<object> => paper);
  Object.assign(c.protocol, {
    getPrinterModel: async () => 2816, getPrinterSerialNumber: async () => "sample",
    getPrinterBluetoothMacAddress: async () => "sample", getBatteryChargeLevel: async () => 100,
    getAutoShutDownTime: async () => 1, isSoundEnabled: async () => false, heartbeatPrinterInfo: head,
    getHardwareVersion: async () => "9.01", getSoftwareVersion: async () => "9.10",
    rfidInfo: async () => tag, getPaperInfo: readPaper, rfidInfo2: async () => ({ tagPresent: false }),
  });
  return { head, readPaper, tag, paper };
}

describe("session device reads", () => {
  it.each(["serial", "bluetooth", "capacitor-ble"] as const)("drops stale width and resolution on %s and accepts the next real reading", async type => {
    const c = instantiateClient(type);
    const { head } = fakeReads(c);
    const old = await c.fetchPrinterInfo();
    expect(old.printheadWidth).toBe(384);
    head.mockRejectedValueOnce(new Error("synthetic timeout"));
    const missing = await c.fetchPrinterInfo();
    expect(missing.printheadWidth).toBeUndefined();
    expect(missing.resolutionClass).toBeUndefined();
    expect(old.printheadWidth).toBe(384);
    expect(resolveDevicePrinthead(missing, c.getModelMetadata()).head).toEqual({ source: "model", pixels: 384 });
    head.mockResolvedValueOnce({ printheadWidth: 416, resolutionClass: 2 });
    expect((await c.fetchPrinterInfo()).printheadWidth).toBe(416);
    expect(missing.printheadWidth).toBeUndefined();
  });

  it("drops superseded capabilities on failure and prefers a fresh capability over the model", async () => {
    const c = instantiateClient("serial");
    const { head } = fakeReads(c);
    c.getPrinterInfo().protocolVersion = 4;
    const caps = vi.fn().mockResolvedValueOnce({ printheadWidth: 448 }).mockResolvedValueOnce({ printheadWidth: 352 })
      .mockRejectedValueOnce(new Error("capabilities timeout"));
    Object.assign(c.protocol, { gePrinterCapabilities: caps });
    await c.fetchPrinterInfo();
    head.mockRejectedValue(new Error("no head"));
    expect(resolveDevicePrinthead(await c.fetchPrinterInfo(), c.getModelMetadata()).head)
      .toEqual({ source: "capabilities", pixels: 352 });
    expect(resolveDevicePrinthead(await c.fetchPrinterInfo(), c.getModelMetadata()).head)
      .toEqual({ source: "model", pixels: 384 });
  });

  it("does not turn a timeout, malformed message or error code zero into unsupported", async () => {
    const c = instantiateClient("serial");
    const { readPaper } = fakeReads(c);
    expect(read(c).paper).toMatchObject({ known: false, reason: "unread" });
    for (const error of [new Error("timeout"), new Error("Feature not supported"), new PrintError("Print error 0", 0)]) {
      readPaper.mockRejectedValueOnce(error);
      await c.fetchRfidInfo();
      expect(read(c).paper).toMatchObject({ known: false, reason: "read-failed" });
      expect(read(c).labelTag).toMatchObject({ known: true, value: { present: true, usedPaper: 0 } });
      expect(read(c).ribbonTag).toMatchObject({ known: true, value: { present: false } });
    }
    await c.fetchRfidInfo();
    expect(read(c).paper).toMatchObject({ known: true, value: { widthMm: 50 } });
  });

  it("publishes only the latest independent read and never republishes after a disconnect", async () => {
    const c = instantiateClient("serial");
    const { readPaper } = fakeReads(c);
    const events = vi.fn();
    c.on("rfidinfofetched", events);
    for (const end of ["new-read", "disconnect"]) {
      let reject!: (error: Error) => void;
      readPaper.mockImplementationOnce(() => new Promise((_, fail) => { reject = fail; }));
      const slow = c.fetchRfidInfo();
      await vi.waitFor(() => expect(reject).toBeTypeOf("function"));
      if (end === "new-read") await c.fetchRfidInfo();
      else c.emit("disconnect", new DisconnectEvent());
      reject(new Error("delayed failure"));
      await slow;
      expect(events).toHaveBeenCalledTimes(1);
      expect(read(c).paper.known).toBe(end === "new-read");
    }
  });
});
