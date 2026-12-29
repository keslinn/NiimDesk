import { describe, expect, it } from "vitest";
import {
  NiimbotBluetoothClient, NiimbotPacket, NiimbotSerialClient, ResponseCommandId,
} from "@mmote/niimbluelib";
import observed from "../test/observed-printers.json";
import { instantiateClient } from "./clients";
import { installPrintBridgeHooks } from "./print-bridge";
import { readDeviceSettingsProtocol } from "./device-settings";
import { parseDeviceConsumables } from "./consumables";
import { resolveDevicePrinthead } from "./device-parameters";

// Source: P2-003-SDKQA02/evidence/observations/compact.py. The browser guard
// matched these exact outgoing frames. Only counts were logged for M2 USB,
// so use its BLE order as a synthetic order and compare USB by counts.
const frames: Record<string, string> = {
  connect: "035555c10101c1aaaa", status: "5555a50101a5aaaa", model: "555540010849aaaa",
  serialInfo: "555540010b4aaaaa", addressInfo: "555540010d4caaaa", charge: "555540010a4baaaa",
  readShutdown: "555540010746aaaa", readSound1: "5555580302010159aaaa", readSound2: "555558030202015aaaaa",
  printerInfo: "5555dc0103deaaaa", capabilities: "5555af0101afaaaa", labelInfo: "55551a01011aaaaa",
  paperInfo: "555559010159aaaa", ribbonInfo: "55551c01011caaaa", beat1: "5555dc0101dcaaaa", beat4: "5555dc0104d9aaaa",
};
const bytes = (n: number, v = 0): number[] => Array(n).fill(v);
const word = (n: number) => [n >> 8, n & 255];
const version = (v: string) => v.split(".").map(Number);
const serviceId = "e7810a71-73ae-499d-8c15-faa9aef0c3f2";

// Recreate response shapes with synthetic payloads only. No real serial
// numbers, tag content, addresses, or saved settings are used.
function replies(model: keyof typeof observed): Record<string, number[]> {
  const { modelId, info } = observed[model];
  const b203 = model === "B203";
  const len = b203 ? 29 : 15;
  const tag = [...bytes(8), 8, ...bytes(8, 65), len, ...bytes(len, 66), 0, 100, 0, 7, 1, 0, 100];
  return {
    connect: [3], status: b203 ? bytes(10) : [...bytes(11), 3, 0], model: word(modelId),
    serialInfo: bytes(10, 65), addressInfo: bytes(6), charge: [4], readShutdown: [1],
    readSound1: [2, 1, 0], readSound2: [2, 2, 1],
    printerInfo: [...version(info.hw), ...version(info.fw), ...word(info.head), info.resolution, 0, 1, 0],
    capabilities: [4, 2, 1, 44, 10, 2, 2, 64, 255, 80, ...bytes(80)],
    labelInfo: tag, ribbonInfo: b203 ? [0] : tag,
    paperInfo: b203 ? [0] : [0, 0, 1, 98, 1, 0, 0, 1, 44, 2, 79, 1, 244, 0, 0, 0, 0, 0],
    beat1: [...bytes(9), 0, 4, 0, 1], beat4: [0, 0, 4, 0, 0, 0, 1, 1, 0, 0, 0],
  };
}

const hex = (data: Uint8Array) => Array.from(data, b => b.toString(16).padStart(2, "0")).join("");

describe("5188 device observations through the current SDK and adapter", () => {
  for (const model of ["M2", "B203"] as const) for (const link of ["serial", "bluetooth"] as const) {
    it.each([false, true])(`${model} ${link} checks requested bytes and optional replies with split=%s`, async split => {
      const record = observed[model];
      const ordered = link === "bluetooth" || record.usbHasSequence;
      const bodies = replies(model);
      const client = instantiateClient(link);
      const close = new AbortController();
      installPrintBridgeHooks({ client, signal: close.signal, check: () => close.signal.throwIfAborted() });
      client.setHeartbeatAutoStart(false);
      client.setPacketInterval(0);
      const tx: Record<string, number> = {}, rx: Record<number, number> = {};
      let writes = 0, closed = 0;
      function exchange(data: Uint8Array, deliver: (packet: Uint8Array) => void) {
        const key = Object.keys(frames).find(name => frames[name] === hex(data));
        if (!key) throw Error("Unexpected request");
        const pair = ordered ? record.pairs[writes] : record.pairs.find(row => row[0] === key);
        if (!pair || pair[0] !== key || pair[1] !== data.length || typeof pair[2] !== "number" ||
            pair[3] !== bodies[key].length) throw Error("Request or reply shape changed for " + key);
        const id = pair[2];
        const unsupported = model === "B203" && (key === "paperInfo" || key === "ribbonInfo");
        expect(id === ResponseCommandId.In_NotSupported).toBe(unsupported);
        const response = new NiimbotPacket(id, bodies[key]).toBytes();
        writes++;
        tx[key] = (tx[key] ?? 0) + 1;
        rx[id] = (rx[id] ?? 0) + 1;
        if (split) deliver(response.slice(0, 3));
        deliver(split ? response.slice(3) : response);
      }
      let verifyRelease: () => void;
      if (client instanceof NiimbotSerialClient) {
        let input!: ReadableStreamDefaultController<Uint8Array>;
        const mock = Object.assign(new EventTarget(), {
          open: async (options: { baudRate: number }) => { expect(options.baudRate).toBe(115200); },
          getInfo: () => ({ usbVendorId: 0x3513, usbProductId: 2 }),
          readable: new ReadableStream<Uint8Array>({ start(c) { input = c; } }),
          writable: new WritableStream<Uint8Array>({ write(data) { exchange(data, b => input.enqueue(b)); } }),
          close: async () => { input.close(); closed++; },
        });
        type PortOption = NonNullable<Parameters<NiimbotSerialClient["connect"]>[0]>;
        await client.connect({ authorizedPort: mock } as unknown as PortOption);
        verifyRelease = () => expect(mock.readable.locked || mock.writable.locked).toBe(false);
      } else if (client instanceof NiimbotBluetoothClient) {
        const device = Object.assign(new EventTarget(), { name: model + "_TEST" });
        let listening = false;
        const channel = Object.assign(new EventTarget(), {
          uuid: "simulated", properties: { notify: true, writeWithoutResponse: true },
          value: new DataView(new ArrayBuffer(0)),
          async startNotifications() { listening = true; return this; },
          async writeValueWithoutResponse(buffer: ArrayBuffer) {
            expect(listening && gatt.connected).toBe(true);
            exchange(new Uint8Array(buffer), b => {
              this.value = new DataView(b.slice().buffer);
              channel.dispatchEvent(new Event("characteristicvaluechanged"));
            });
          },
        });
        const gatt = {
          connected: false,
          async connect() { this.connected = true; return this; },
          async getPrimaryServices() { return [{ uuid: serviceId, getCharacteristics: async () => [channel] }]; },
          disconnect() { this.connected = false; closed++; device.dispatchEvent(new Event("gattserverdisconnected")); },
        };
        expect(client.getServiceUuidFilter()).toContain(serviceId);
        await client.connect({ authorizedDevice: Object.assign(device, { gatt }) as unknown as BluetoothDevice });
        verifyRelease = () => expect(gatt.connected).toBe(false);
      } else throw Error("Wrong client");
      try {
        const info = client.getPrinterInfo();
        expect(info).toMatchObject({ modelId: record.modelId, hardwareVersion: record.info.hw,
          softwareVersion: record.info.fw, resolutionClass: record.info.resolution });
        expect(client.getModelMetadata()?.model).toBe(record.model);
        const width = resolveDevicePrinthead(info, client.getModelMetadata());
        expect(width.head).toEqual({ source: "device", pixels: record.info.head });
        expect(width.conflictDetails).toEqual([]);
        const rfid = client.getRfidInfo();
        const result = parseDeviceConsumables({ connected: true, stale: false, sessionRevision: 1, rfid });
        expect(result.labelTag).toMatchObject({ known: true, value: { present: true, usedPaper: 7 } });
        if (model === "B203") {
          expect(info.capabilities).toBeUndefined();
          expect(result.paper).toMatchObject({ known: false, reason: "unsupported" });
          expect(result.ribbonTag).toMatchObject({ known: false, reason: "unsupported" });
          expect(JSON.stringify(rfid)).not.toContain("readIssues");
        } else {
          expect(info.capabilities).toMatchObject({ printheadDpi: 300, printheadWidth: 576 });
          expect(result.paper).toMatchObject({ known: true, value: { widthMm: 50, heightMm: 30 } });
          expect(result.ribbonTag.known).toBe(true);
        }
        const settings = await readDeviceSettingsProtocol(client, {
          canContinue: () => true, onValue: () => {}, onError: e => { throw e; },
        });
        expect(settings).toEqual({ readAny: true, failed: false });
        for (let i = 0; i < 2; i++) {
          expect(await client.fetchHeartbeatData()).toMatchObject({ batteryPercents: 100, lidClosed: true, paperInserted: true });
        }
        expect(writes).toBe(model === "M2" ? 19 : 18);
        expect(tx).toEqual(record.tx);
        expect(rx).toEqual(record.rx);
      } finally {
        await client.disconnect();
      }
      expect(closed).toBe(1);
      expect(client.isConnected()).toBe(false);
      verifyRelease();
    });
  }
});
