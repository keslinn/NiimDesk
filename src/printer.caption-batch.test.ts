// @vitest-environment happy-dom
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { get } from "svelte/store";
import {
  ConnectResult,
  NiimbotPacket,
  ResponseCommandId,
  type PrinterModelMeta,
} from "@mmote/niimbluelib";
import type { BatchPrintRow, FabricJson, LabelProps } from "$/types";
import { contextFor, transparentSurface, whiteSurface } from "$/test/raster_context";

const h = vi.hoisted(() => ({
  calls: {
    instantiate: [] as string[],
    connect: [] as string[],
    disconnect: [] as string[],
    printTask: [] as { kind: string; name: string; options: Record<string, unknown> }[],
    printPage: [] as { kind: string; image: unknown; quantity?: number }[],
    printEnd: 0,
    stopHeartbeat: 0,
    startHeartbeat: 0,
  },
  created: [] as FakeClientHandle[],
  connected: false,
  queuedPages: 0,
  afterPage: undefined as (() => void) | undefined,
}));

type FakeClientHandle = {
  getModelMetadata(): PrinterModelMeta | undefined;
  connected: boolean;
  emit: (event: string, payload?: unknown) => void;
};

vi.mock("$/printer-adapter/client-factory", async () => {

  class FakeClient implements FakeClientHandle {
    connected = false;
    private readonly listeners = new Map<string, Set<(payload: unknown) => void>>();

    constructor(readonly kind: string) {
      h.created.push(this);
    }

    channel = { writeValueWithoutResponse: async (_bytes: ArrayBuffer) => {} };

    async sendPacketWaitResponse(packet: NiimbotPacket) {
      await this.channel.writeValueWithoutResponse(packet.toBytes().buffer as ArrayBuffer);
      return new NiimbotPacket(ResponseCommandId.In_PageEnd, [1]);
    }

    protocol = {
      send: (packet: NiimbotPacket) => this.sendPacketWaitResponse(packet),
      newPrintTask: (name: string, options: Record<string, unknown>) => {
        h.calls.printTask.push({ kind: this.kind, name, options });
        return {
          printInit: async () => undefined,
          printPage: async (image: unknown, quantity?: number) => {
            h.calls.printPage.push({ kind: this.kind, image, quantity });
            h.queuedPages += quantity ?? 1;
            h.afterPage?.();
          },
          waitForPageFinished: async () => undefined,
          waitForFinished: async () => undefined,
          printEnd: async () => {
            h.calls.printEnd += 1;
            return true;
          },
        };
      },
      printEnd: async () => {
        h.calls.printEnd += 1;
        return true;
      },
      getPrintStatus: async () => ({
        page: h.queuedPages, pagePrintProgress: 100, pageFeedProgress: 100,
      }),
      setPacketTimeout: () => undefined,
      getPacketTimeout: () => 1000,
      setDefaultPacketTimeout: () => undefined,
    };

    on(event: string, callback: (payload: unknown) => void) {
      const handlers = this.listeners.get(event) ?? new Set();
      handlers.add(callback);
      this.listeners.set(event, handlers);
      return this;
    }

    off(event: string, callback: (payload: unknown) => void) {
      this.listeners.get(event)?.delete(callback);
      return this;
    }

    emit(event: string, payload?: unknown) {
      for (const handler of [...(this.listeners.get(event) ?? [])]) handler(payload);
    }

    async connect() {
      h.calls.connect.push(this.kind);
      this.connected = true;
      h.connected = true;
      this.emit("connect", { info: { deviceName: "serial printer", result: ConnectResult.Connected } });
      return { deviceName: "serial printer", result: ConnectResult.Connected };
    }

    async disconnect() {
      h.calls.disconnect.push(this.kind);
      if (!this.connected) return;
      this.connected = false;
      h.connected = false;
      this.emit("disconnect", {});
    }

    stopHeartbeat() {
      h.calls.stopHeartbeat += 1;
    }

    startHeartbeat() {
      h.calls.startHeartbeat += 1;
    }

    isConnected() {
      return this.connected;
    }

    getModelMetadata(): PrinterModelMeta | undefined {
      return { densityDefault: 3 } as PrinterModelMeta;
    }

    getPrinterInfo() {
      return {
        modelId: 1,
        hardwareVersion: "HW",
        softwareVersion: "FW",
        settings: { connectionSound: false, powerSound: false, autoShutdownTime: 1 },
      };
    }

    getRfidInfo() {
      return {
        labelRfidInfo: {
          tagPresent: true, uuid: "u", barCode: "b", serialNumber: "s",
          allPaper: 100, usedPaper: 0, consumablesType: 1,
        },
        paperInfo: { valid: true, paperWidth: 50, paperHeight: 30 },
      };
    }

    getPrintTaskType() {
      return "B1";
    }

    getHeartbeatMaxFails() {
      return 5;
    }

    getServiceUuidFilter() {
      return ["e7810a71-73ae-499d-8c15-faa9aef0c3f2"];
    }

    getType() {
      return this.kind;
    }
  }

  const fakeInstantiate = (type: string) => {
    h.calls.instantiate.push(type);
    return new FakeClient(type);
  };

  return {
    instantiateClient: fakeInstantiate,
  };
});

import {
  connect,
  connectionError,
  connectionFailure,
  connectionState,
  detectTransports,
  disconnect,
  heartbeat,
  printBatch,
  printError,
  printerMeta,
  printerName,
  printFailure,
  printStartRevision,
  printState,
} from "$/printer";
import { CustomCanvas } from "$/fabric-object/custom_canvas";
import { Barcode } from "$/fabric-object/barcode";

const labelProps = (offset?: LabelProps["offset"], overrides: Partial<LabelProps> = {}): LabelProps => ({
  printDirection: "top",
  dpmm: 8, printDpmm: 8,
  size: { width: 240, height: 96 },
  ...overrides,
  ...(offset ? { offset } : {}),
});

const barcodeDoc = (top: number) => ({
  version: "7.4.0",
  objects: [{
    type: "Barcode", name: "Main",
    originX: "center", originY: "center", left: 120, top,
    encoding: "EAN13", text: "{SKU}", scaleFactor: 2, height: 72,
    textPosition: "top", printText: true, fontSize: 12,
    fontFamily: "Noto Sans Variable", labelDeskBarcodeGeometry: "transform",
  }],
}) as unknown as FabricJson;

const rows = (): BatchPrintRow[] => [
  { sourceRow: 2, values: { SKU: "590123412345" }, times: 1, quantity: 2 },
  { sourceRow: 3, values: { SKU: "590123412345" }, times: 1, quantity: 1 },
];

type EncodedRows = {
  rowsData?: Array<{ dataType?: string; repeat?: number; rowNumber?: number; rowDataBlack?: Uint8Array }>;
};

const encodedInkDots = (image: unknown): number => {
  const rowsData = (image as EncodedRows | undefined)?.rowsData ?? [];
  let total = 0;
  for (const row of rowsData) {
    if (row.dataType !== "pixels" || !row.rowDataBlack) continue;
    let rowDots = 0;
    for (const byte of row.rowDataBlack) {
      let bits = byte;
      while (bits) {
        rowDots += bits & 1;
        bits >>= 1;
      }
    }
    total += rowDots * (row.repeat ?? 1);
  }
  return total;
};

const encodedInkAt = (image: unknown, x: number, y: number): boolean => {
  const data = image as EncodedRows | undefined;
  if (!data?.rowsData) return false;
  let rowStart = 0;
  for (const row of data.rowsData) {
    const repeat = row.repeat ?? 1;
    if (row.dataType === "pixels") {
      if (y >= rowStart && y < rowStart + repeat) {
        const byte = row.rowDataBlack?.[Math.floor(x / 8)] ?? 0;
        return (byte & (1 << (7 - (x % 8)))) !== 0;
      }
      rowStart += repeat;
    } else if (row.dataType === "void") {
      if (y >= rowStart && y < rowStart + repeat) return false;
      rowStart += repeat;
    } else if (row.dataType === "check") {
      rowStart = (row.rowNumber ?? rowStart) + 1;
    }
  }
  return false;
};

beforeEach(() => {
  vi.stubGlobal("ImageData", class ImageDataStub {
    constructor(
      readonly data: Uint8ClampedArray,
      readonly width: number,
      readonly height: number,
    ) {}
  });
  vi.spyOn(HTMLCanvasElement.prototype, "getContext").mockImplementation(function (this: HTMLCanvasElement) {
    return contextFor(this);
  });
  vi.spyOn(CustomCanvas.prototype, "toCanvasElement").mockImplementation(function (
    this: CustomCanvas, _multiplier?: number, crop?: { width?: number; height?: number },
  ) {
    return whiteSurface(crop?.width ?? this.width ?? 240, crop?.height ?? this.height ?? 96) as unknown as HTMLCanvasElement;
  });
  vi.spyOn(CustomCanvas.prototype, "toPaintCanvasElement").mockImplementation(function (
    crop: { width: number; height: number },
  ) {
    return transparentSurface(crop.width, crop.height) as unknown as HTMLCanvasElement;
  });

  h.calls.instantiate.length = 0;
  h.calls.connect.length = 0;
  h.calls.disconnect.length = 0;
  h.calls.printTask.length = 0;
  h.calls.printPage.length = 0;
  h.calls.printEnd = 0;
  h.calls.stopHeartbeat = 0;
  h.calls.startHeartbeat = 0;
  h.created.length = 0;
  h.connected = false;
  h.queuedPages = 0;
  h.afterPage = undefined;

  vi.stubGlobal("navigator", {
    bluetooth: undefined,
    serial: {
      requestPort: async () => ({
        open: async () => undefined,
        close: async () => undefined,
        addEventListener: () => undefined,
        removeEventListener: () => undefined,
        getInfo: () => ({ usbVendorId: 1, usbProductId: 2 }),
        readable: null,
        writable: null,
      }),
    },
  });
  connectionState.set("disconnected");
  printerName.set("");
  printerMeta.set(undefined);
  heartbeat.set(undefined);
  printState.set("idle");
  printStartRevision.set(0);
  printError.set("");
  connectionError.set("");
  connectionFailure.set(undefined);
  detectTransports();
});

afterEach(async () => {
  await disconnect();
  vi.restoreAllMocks();
  vi.unstubAllGlobals();
});

describe("batch top caption paper-edge protection", () => {
  it("holds the whole batch before any send and identifies the source row", async () => {
    await connect();
    const doc = barcodeDoc(36);
    const offset = labelProps({ offsetType: "inner", x: 0, y: -12 });
    await expect(printBatch(doc, offset, rows())).rejects.toMatchObject({
      failure: { reason: { code: "barcode-edge", row: 2, overlap: false, caption: true } },
    });
    expect(get(printFailure)).toMatchObject({
      reason: { code: "barcode-edge", row: 2, overlap: false, caption: true },
    });
    expect(get(printError)).toContain("第 2 行：纸边截断了条码上置明文");
    expect(h.calls.printTask).toHaveLength(0);
    expect(h.calls.printPage).toHaveLength(0);

    // Removing the offset and placing the same top caption inside restores the
    // complete batch, including its substituted values and quantities.
    await printBatch(barcodeDoc(36), labelProps(), rows());
    expect(h.calls.printTask).toHaveLength(1);
    expect(h.calls.printTask[0].options.totalPages).toBe(3);
    expect(h.calls.printPage.map(page => page.quantity)).toEqual([2, 1]);
  });

  it("rejects an actually clipped top caption in a selected source row and sends nothing", async () => {
    await connect();
    const doc = barcodeDoc(24);
    await expect(printBatch(doc, labelProps(), rows())).rejects.toMatchObject({
      failure: { reason: { code: "barcode-edge", row: 2, overlap: false, caption: true } },
    });
    expect(h.calls.printTask).toHaveLength(0);
    expect(h.calls.printPage).toHaveLength(0);
  });

  it("accepts a complete B1 grayscale caption while a clipped one still sends nothing", async () => {
    await connect();
    const doc = barcodeDoc(42);
    const options = { postProcess: "grayscale" as const, contrast: 60, brightness: 128 };
    const clipped = labelProps({ offsetType: "inner", x: 0, y: -18 });
    await expect(printBatch(doc, clipped, rows(), options)).rejects.toMatchObject({
      failure: { reason: { code: "barcode-edge", row: 2, overlap: false, caption: true } },
    });
    expect(h.calls.printTask).toHaveLength(0);
    expect(h.calls.printPage).toHaveLength(0);

    await printBatch(doc, labelProps(), rows(), options);
    expect(h.calls.printTask).toHaveLength(1);
    expect(h.calls.printPage.map(page => page.quantity)).toEqual([2, 1]);
  });

  it("keeps a complete B1 Bayer 4 caption batch and sends nothing for a clipped row", async () => {
    await connect();
    const doc = barcodeDoc(42);
    const options = { postProcess: "bayer4" as const };
    const clipped = labelProps({ offsetType: "inner", x: 0, y: -18 });
    await expect(printBatch(doc, clipped, rows(), options)).rejects.toMatchObject({
      failure: { reason: { code: "barcode-edge", row: 2, overlap: false, caption: true } },
    });
    expect(h.calls.printTask).toHaveLength(0);
    expect(h.calls.printPage).toHaveLength(0);

    await printBatch(doc, labelProps(), rows(), options);
    expect(h.calls.printTask).toHaveLength(1);
    expect(h.calls.printPage.map(page => page.quantity)).toEqual([2, 1]);
  });
});

it("rejects stale or mismatched settings and checks even the last plain row before opening a device task", async () => {
  const { printerInfo, outputDevice } = await import("$/printer");
  const { outputPlan } = await import("./utils/print_resolution");
  await connect();
  const report = (dpi: number) => printerInfo.set({
    printheadWidth: 224, capabilities: { printheadDpi: dpi },
  } as import("@mmote/niimbluelib").PrinterInfo);
  const doc = { version: "7.4.0", objects: [] } as unknown as FabricJson;
  const paper = labelProps();
  report(300);
  await expect(printBatch(doc, paper, rows())).rejects.toThrow(/重新预览|new preview/);
  const old = outputPlan(paper, get(outputDevice));
  report(203);
  await expect(printBatch(doc, paper, rows(), { output: old })).rejects.toThrow(/重新预览|new preview/);
  const output = outputPlan(paper, get(outputDevice));
  expect(output).toMatchObject({ blocked: false, window: { x: 8, width: 224 } });
  let n = 0;
  vi.mocked(CustomCanvas.prototype.toCanvasElement).mockImplementation(() => {
    const frame = whiteSurface(240, 96);
    if (++n === 2) frame.data.fill(0, 0, 3);
    return frame as unknown as HTMLCanvasElement;
  });
  await expect(printBatch(doc, paper, rows(), { output })).rejects.toThrow(/可打印范围|printable area/);
  expect(n).toBe(2);
  expect(h.calls.printTask).toHaveLength(0);
  expect(h.calls.printPage).toHaveLength(0);
  await printBatch(doc, paper, rows());
  expect(h.calls.printPage.map(page => page.quantity)).toEqual([2, 1]);
  expect(h.calls.printPage[0].image).toMatchObject({ cols: 224, rows: 96 });
});

it("retains a verification failure after a submitted page as a device result, not an unsent check", async () => {
  const { printerInfo } = await import("$/printer");
  await connect();
  const report = (printheadWidth: number) => printerInfo.set({
    printheadWidth, capabilities: { printheadDpi: 203 },
  } as import("@mmote/niimbluelib").PrinterInfo);
  report(240);
  h.afterPage = () => report(224);
  const origin = { entry: "dialog", scope: "csv", documentIdentity: 1 } as const;
  await expect(printBatch(dotDocument([validRect]), labelProps(), rows(), { origin })).rejects.toMatchObject({
    failure: { reason: { code: "output-range", problem: "verify" } },
  });
  expect(h.calls.printPage.map(page => page.quantity)).toEqual([2]);
  expect(h.calls.printTask).toHaveLength(1);
  expect(get(printFailure)?.reason).toMatchObject({ problem: "verify" });
  expect(get(printFailure)?.preflight).toBeUndefined();
  const original = get(printFailure);
  // A later zero-task rejection must retain the first receipt, even if
  // the same check is repeated and no new page has been submitted.
  for (const attempt of [1, 2]) {
    vi.mocked(CustomCanvas.prototype.toCanvasElement).mockImplementationOnce(() => {
      const frame = whiteSurface(240, 96);
      frame.data.fill(0, 0, 3);
      return frame as unknown as HTMLCanvasElement;
    });
    await expect(printBatch(dotDocument([validRect]), labelProps(), rows(), { origin })).rejects.toMatchObject({
      failure: { reason: { code: "output-range", problem: "range" } },
    });
    const preflight = get(printFailure)?.preflight;
    expect(preflight?.previous?.entry).toBe("dialog");
    expect(preflight?.previous?.failure, String(attempt)).toEqual(original);
    expect(preflight?.previous?.failure?.preflight).toBeUndefined();
    expect(h.calls.printTask).toHaveLength(1);
  }
});

it("also stops inner offset clipping with unknown head width", async () => {
  const { printerInfo } = await import("$/printer");
  await connect();
  const doc = { version: "7.4.0", objects: [] } as unknown as FabricJson;
  const paper = labelProps({ x: 8, y: 0, offsetType: "inner" });
  vi.mocked(CustomCanvas.prototype.toCanvasElement).mockImplementation(() => {
    const frame = whiteSurface(240, 96);
    const location = (20 * 240 + 239) * 4;
    frame.data.fill(0, location, location + 3);
    return frame as unknown as HTMLCanvasElement;
  });
  printerInfo.set({ printheadWidth: 240, capabilities: { printheadDpi: 203 } } as import("@mmote/niimbluelib").PrinterInfo);
  await expect(printBatch(doc, paper, rows().slice(0,1))).rejects.toThrow(/偏移后|offset clips/);
  expect(h.calls.printTask).toHaveLength(0);
  printerInfo.set({ capabilities: { printheadDpi: 203 } } as import("@mmote/niimbluelib").PrinterInfo);
  await expect(printBatch(doc, paper, rows().slice(0,1))).rejects.toThrow(/偏移后|offset clips/);
  expect(h.calls.printPage).toHaveLength(0);
});

it("prints only the in-paper part of a rectangle crossing the paper edge while hardware and offset truncation still block", async () => {
  const { printerInfo } = await import("$/printer");
  await connect();
  const doc = { version: "7.4.0", objects: [{
    type: "Rect", left: 235, top: 20, width: 12, height: 16, strokeWidth: 0,
    originX: "left", originY: "top", fill: "black",
  }] } as unknown as FabricJson;
  printerInfo.set({ printheadWidth: 240, capabilities: { printheadDpi: 203 } } as import("@mmote/niimbluelib").PrinterInfo);
  const paint = vi.mocked(CustomCanvas.prototype.toPaintCanvasElement);
  vi.mocked(CustomCanvas.prototype.toCanvasElement).mockImplementation(function (this: CustomCanvas, _multiplier, crop) {
    const frame = whiteSurface(crop?.width ?? this.width!, crop?.height ?? this.height!);
    const object = this.getObjects()[0];
    expect(frame.width).toBe(240);
    expect(object.getBoundingRect().left + object.getBoundingRect().width).toBe(247);
    for (let y = 20; y < 36; y++) {
      for (let x = 235; x < 240; x++) frame.data.fill(0, (y * 240 + x) * 4, (y * 240 + x) * 4 + 3);
    }
    return frame as unknown as HTMLCanvasElement;
  });
  await printBatch(doc, labelProps(), rows().slice(0, 1));
  expect(paint).not.toHaveBeenCalled();
  expect(h.calls.printTask).toHaveLength(1);
  expect(h.calls.printPage).toHaveLength(1);
  expect(encodedInkDots(h.calls.printPage[0].image)).toBe(16 * 5);

  // Hardware head truncation still rejects in-paper ink that falls outside the head window.
  printerInfo.set({ printheadWidth: 224, capabilities: { printheadDpi: 203 } } as import("@mmote/niimbluelib").PrinterInfo);
  await expect(printBatch(doc, labelProps(), rows().slice(0, 1)))
    .rejects.toThrow(/可打印范围|printable area/);
  expect(h.calls.printTask).toHaveLength(1);
  expect(h.calls.printPage).toHaveLength(1);

  // An inner offset that would clip the same in-paper ink still rejects.
  printerInfo.set({ printheadWidth: 240, capabilities: { printheadDpi: 203 } } as import("@mmote/niimbluelib").PrinterInfo);
  await expect(printBatch(doc, labelProps({ offsetType: "inner", x: 8, y: 0 }), rows().slice(0, 1)))
    .rejects.toThrow(/偏移后|offset clips/);
  expect(h.calls.printTask).toHaveLength(1);
  expect(h.calls.printPage).toHaveLength(1);
});

it.each(["atkinson", "jjn", "floyd_steinberg", "stucki"] as const)(
  "prints the in-paper output of a gray rectangle crossing the paper edge with %s", async postProcess => {
  const { printerInfo } = await import("$/printer");
  const pp = await import("$/utils/post_process");
  await connect();
  const rectangle = {
    type: "Rect", left: 220, top: 20, width: 21, height: 64, strokeWidth: 0,
    originX: "left", originY: "top", fill: "#a9a9a9",
  };
  const doc = { version: "7.4.0", objects: [rectangle] } as unknown as FabricJson;
  const frame = (width: number, height: number, transparent = false) => {
    const result = (transparent ? transparentSurface : whiteSurface)(width, height);
    for (let y = 20; y < 84; y++) {
      for (let x = 220; x < 240; x++) {
        result.data.set([169, 169, 169, 255], 4 * (y * width + x));
      }
    }
    return result;
  };
  vi.mocked(CustomCanvas.prototype.toCanvasElement).mockImplementation(function (this: CustomCanvas) {
    return frame(this.width!, this.height!) as unknown as HTMLCanvasElement;
  });
  const tiles = vi.mocked(CustomCanvas.prototype.toPaintCanvasElement);
  const settings = { threshold: 140, strength: 1, serpentine: true };
  const source = frame(240, 96);
  const input = new ImageData(new Uint8ClampedArray(source.data), 240, 96);
  const expectedImage = postProcess === "atkinson"
    ? pp.atkinson(input, settings)
    : postProcess === "floyd_steinberg"
      ? pp.floydSteinberg(input, settings)
      : postProcess === "jjn"
        ? pp.jarvisJudiceNinke(input, settings)
        : pp.stucki(input, settings);
  let expectedDots = 0;
  for (let i = 0; i < expectedImage.data.length; i += 4) {
    if (expectedImage.data[i] === 0) expectedDots++;
  }
  expect(expectedDots).toBeGreaterThan(0);
  printerInfo.set({ printheadWidth: 240, capabilities: { printheadDpi: 203 } } as import("@mmote/niimbluelib").PrinterInfo);
  await printBatch(doc, labelProps(), rows().slice(1), {
    postProcess, ...settings,
  });
  expect(tiles).not.toHaveBeenCalled();
  expect(h.calls.printTask).toHaveLength(1);
  expect(h.calls.printPage).toHaveLength(1);
  expect(encodedInkDots(h.calls.printPage[0].image)).toBe(expectedDots);
});

it.each([false, true])("checks both M2_H margins before sending a 50 × 30 mm label, reverse=%s", async reverseFeed => {
  const { printerInfo, printLabel, outputDevice, renderPrintCanvas } = await import("$/printer");
  const { outputPlan } = await import("./utils/print_resolution");
  await connect();
  printerInfo.set({ printheadWidth: 576, capabilities: { printheadDpi: 300, printheadPosition: 2 } } as
    import("@mmote/niimbluelib").PrinterInfo);
  const doc = { version: "7.4.0", objects: [] } as unknown as FabricJson;
  const paper: LabelProps = { printDirection: "top", reverseFeed, dpmm: 8, size: { width: 400, height: 240 } };
  const start = reverseFeed ? 8 : 7;
  let marks: number[] = [];
  vi.mocked(CustomCanvas.prototype.toCanvasElement).mockImplementation(function (this: CustomCanvas, _m, crop) {
    const frame = whiteSurface(crop?.width ?? this.width!, crop?.height ?? this.height!);
    expect([frame.width, frame.height]).toEqual([591, 354]);
    for (const x of marks) {
      const i = (177 * frame.width + x) * 4;
      frame.data.fill(0, i, i + 3);
    }
    return frame as unknown as HTMLCanvasElement;
  });
  const output = outputPlan(paper, get(outputDevice));
  const rejected = vi.fn<(frame: ImageData) => void>();
  for (const x of [start - 1, start + 576]) {
    marks = [x];
    await expect(renderPrintCanvas(doc, paper, { output }, undefined, rejected))
      .rejects.toThrow(/可打印范围|printable area/);
    const frame = rejected.mock.lastCall![0];
    expect([frame.width, frame.height]).toEqual([591, 354]);
    expect(frame.data[(177 * 591 + x) * 4]).toBe(0);
    await expect(printLabel(doc, paper)).rejects.toThrow(/可打印范围|printable area/);
  }
  expect(h.calls.printTask).toHaveLength(0);
  expect(h.calls.printPage).toHaveLength(0);
  marks = [start, 295, start + 575];
  const accepted = await renderPrintCanvas(doc, paper, { output }, undefined, rejected);
  expect([accepted.width, accepted.height]).toEqual([576, 354]);
  expect(rejected).toHaveBeenCalledTimes(2);
  await printLabel(doc, paper);
  expect(h.calls.printPage).toHaveLength(1);
  expect(h.calls.printPage[0].image).toMatchObject({ cols: 576, rows: 354 });
  expect(paper.size).toEqual({ width: 400, height: 240 });
});
const dotDocument = (objects: unknown[]) =>
  ({ version: "7.4.0", objects }) as unknown as FabricJson;

const validRect = {
  type: "Rect", left: 20, top: 20, width: 10, height: 10, strokeWidth: 0,
  originX: "left", originY: "top", fill: "black",
};

describe("off-paper staging and printable code protection", () => {
  it("skips off-paper invalid codes, an invalid ArUco and an icon font while printing the in-paper rectangle", async () => {
    await connect();
    const doc = dotDocument([
      { type: "QRCode", text: "not-numeric", mode: "Numeric", width: 64, height: 64,
        left: -120, top: 0, originX: "left", originY: "top" },
      { type: "Barcode", text: "bad", encoding: "UNSUPPORTED", width: 80, height: 40,
        left: -180, top: 0, originX: "left", originY: "top", scaleFactor: 2, printText: false },
      { type: "ArUcoMarker", dictionary: "broken", markerId: 99, width: 48, height: 48,
        left: -240, top: 0, originX: "left", originY: "top" },
      { type: "Textbox", text: "icon", fontFamily: "LabelDesk Icons", width: 40, height: 20,
        left: -320, top: 0, originX: "left", originY: "top" },
      validRect,
    ]);
    vi.mocked(CustomCanvas.prototype.toCanvasElement).mockImplementation(function (this: CustomCanvas) {
      const frame = whiteSurface(this.width!, this.height!);
      for (let y = 20; y < 30; y++) {
        for (let x = 20; x < 30; x++) frame.data.fill(0, (y * frame.width + x) * 4, (y * frame.width + x) * 4 + 3);
      }
      return frame as unknown as HTMLCanvasElement;
    });
    await printBatch(doc, labelProps(), rows().slice(0, 1));
    expect(h.calls.printTask).toHaveLength(1);
    expect(h.calls.printPage).toHaveLength(1);
    expect(encodedInkDots(h.calls.printPage[0].image)).toBe(100);
    expect(encodedInkAt(h.calls.printPage[0].image, 20, 20)).toBe(true);
    expect(encodedInkAt(h.calls.printPage[0].image, 19, 20)).toBe(false);
  });

  it("rejects a QR code that crosses the paper edge", async () => {
    await connect();
    const doc = dotDocument([{
      type: "QRCode", text: "M00", width: 64, height: 64,
      left: 210, top: 16, originX: "left", originY: "top",
    }]);
    await expect(printBatch(doc, labelProps(), rows().slice(0, 1))).rejects.toMatchObject({
      failure: { reason: { code: "output-range", problem: "qr" } },
    });
    expect(h.calls.printTask).toHaveLength(0);
    expect(h.calls.printPage).toHaveLength(0);
  });

  it("rejects a barcode that crosses the paper edge", async () => {
    await connect();
    const doc = dotDocument([{
      type: "Barcode", originX: "left", originY: "top", left: 210, top: 16,
      encoding: "CODE128B", text: "A", scaleFactor: 2, height: 60, printText: false,
      fontFamily: "Noto Sans Variable", labelDeskBarcodeGeometry: "transform",
    }]);
    await expect(printBatch(doc, labelProps(), rows().slice(0, 1))).rejects.toMatchObject({
      failure: { reason: { code: "barcode-edge" } },
    });
    expect(h.calls.printTask).toHaveLength(0);
    expect(h.calls.printPage).toHaveLength(0);
  });

  it("rejects a barcode that crosses a circular paper edge", async () => {
    await connect();
    const paper = labelProps(undefined, { size: { width: 120, height: 120 }, shape: "circle" });
    const doc = dotDocument([{
      type: "Barcode", originX: "left", originY: "top", left: 8, top: 8,
      encoding: "CODE128B", text: "A", scaleFactor: 1, height: 30, printText: false,
      fontFamily: "Noto Sans Variable", labelDeskBarcodeGeometry: "transform",
    }]);
    await expect(printBatch(doc, paper, rows().slice(0, 1))).rejects.toMatchObject({
      failure: { reason: { code: "barcode-edge" } },
    });
    expect(h.calls.printTask).toHaveLength(0);
    expect(h.calls.printPage).toHaveLength(0);
  });

  it("rejects an ArUco marker that crosses the paper edge", async () => {
    await connect();
    const doc = dotDocument([{
      type: "ArUcoMarker", dictionary: "4x4", markerId: 5, width: 48, height: 48,
      left: 216, top: 24, originX: "left", originY: "top",
    }]);
    await expect(printBatch(doc, labelProps(), rows().slice(0, 1))).rejects.toMatchObject({
      failure: { reason: { code: "output-range", problem: "aruco" } },
    });
    expect(h.calls.printTask).toHaveLength(0);
    expect(h.calls.printPage).toHaveLength(0);
  });

  it("keeps the white paper shape for a circle with inverted mirrored output", async () => {
    await connect();
    const paper = labelProps(undefined, { size: { width: 96, height: 96 }, shape: "circle" });
    vi.mocked(CustomCanvas.prototype.toCanvasElement).mockImplementation(function (this: CustomCanvas) {
      return whiteSurface(this.width!, this.height!) as unknown as HTMLCanvasElement;
    });
    await printBatch(dotDocument([]), paper, rows().slice(0, 1), {
      postProcess: "threshold", postProcessInvert: true, postProcessMirror: true,
    });
    const image = h.calls.printPage[0].image;
    let expected = 0;
    for (let y = 0; y < 96; y++) {
      for (let x = 0; x < 96; x++) {
        const dx = x + 0.5 - 48;
        const dy = y + 0.5 - 48;
        if (dx * dx + dy * dy <= 48 * 48 + 1e-9) expected++;
      }
    }
    expect(encodedInkDots(image)).toBe(expected);
    expect(encodedInkAt(image, 0, 0)).toBe(false);
    expect(encodedInkAt(image, 48, 48)).toBe(true);
  });

  it("never inks the gray tail under invert and mirror", async () => {
    await connect();
    const paper = labelProps(undefined, {
      size: { width: 120, height: 48 }, tailPos: "right", tailLength: 24,
    });
    vi.mocked(CustomCanvas.prototype.toCanvasElement).mockImplementation(function (this: CustomCanvas) {
      return whiteSurface(this.width!, this.height!) as unknown as HTMLCanvasElement;
    });
    await printBatch(dotDocument([]), paper, rows().slice(0, 1), {
      postProcess: "threshold", postProcessInvert: true, postProcessMirror: true,
    });
    const image = h.calls.printPage[0].image;
    expect(encodedInkDots(image)).toBe(96 * 48);
    expect(encodedInkAt(image, 10, 24)).toBe(true);
    expect(encodedInkAt(image, 100, 24)).toBe(false);
  });

  it("keeps rounded split paper corners blank under invert", async () => {
    await connect();
    const paper = labelProps(undefined, {
      size: { width: 160, height: 80 }, shape: "rounded_rect",
      split: "horizontal", splitParts: 2,
    });
    vi.mocked(CustomCanvas.prototype.toCanvasElement).mockImplementation(function (this: CustomCanvas) {
      return whiteSurface(this.width!, this.height!) as unknown as HTMLCanvasElement;
    });
    await printBatch(dotDocument([]), paper, rows().slice(0, 1), {
      postProcess: "threshold", postProcessInvert: true,
    });
    const image = h.calls.printPage[0].image;
    const regions = [
      { left: 0, top: 0, width: 160, height: 40, radius: 10 },
      { left: 0, top: 40, width: 160, height: 40, radius: 10 },
    ];
    const inside = (x: number, y: number) => regions.some(region => {
      if (x < region.left || x >= region.left + region.width ||
          y < region.top || y >= region.top + region.height) return false;
      const cx = Math.min(Math.max(x, region.left + region.radius), region.left + region.width - region.radius);
      const cy = Math.min(Math.max(y, region.top + region.radius), region.top + region.height - region.radius);
      return (x - cx) ** 2 + (y - cy) ** 2 <= region.radius ** 2 + 1e-9;
    });
    let expected = 0;
    for (let y = 0; y < 80; y++) {
      for (let x = 0; x < 160; x++) {
        if (inside(x + 0.5, y + 0.5)) expected++;
      }
    }
    expect(encodedInkDots(image)).toBe(expected);
    expect(encodedInkAt(image, 0, 0)).toBe(false);
    expect(encodedInkAt(image, 0, 40)).toBe(false);
    expect(encodedInkAt(image, 80, 40)).toBe(true);
  });
});

describe("pre-offset paper masking and moved-in code protection", () => {
  const paint = (frame: ReturnType<typeof whiteSurface>, left: number, top: number, width: number, height: number) => {
    for (let y = top; y < top + height; y++) {
      for (let x = left; x < left + width; x++) {
        const index = (y * frame.width + x) * 4;
        frame.data[index] = 0;
        frame.data[index + 1] = 0;
        frame.data[index + 2] = 0;
      }
    }
  };
  const tailPaper = (offset?: LabelProps["offset"]) => labelProps(offset, {
    size: { width: 400, height: 240 }, split: "vertical", splitParts: 2,
    tailPos: "bottom", tailLength: 120,
  });
  const rectDoc = (top: number, height: number, left = 80, width = 40) => dotDocument([{
    type: "Rect", left, top, width, height, strokeWidth: 0,
    originX: "left", originY: "top", fill: "black",
  }]);

  it("rejects an inner offset that pushes white-paper ink into the gray tail", async () => {
    await connect();
    vi.mocked(CustomCanvas.prototype.toCanvasElement).mockImplementation(() => {
      const frame = whiteSurface(400, 240);
      paint(frame, 80, 94, 40, 20);
      return frame as unknown as HTMLCanvasElement;
    });
    await expect(printBatch(
      rectDoc(94, 20),
      tailPaper({ offsetType: "inner", x: 0, y: 18 }),
      rows().slice(0, 1),
    )).rejects.toMatchObject({
      failure: { reason: { code: "output-range", problem: "offset" } },
    });
    expect(get(printFailure)).toMatchObject({
      reason: { code: "output-range", problem: "offset" },
    });
    expect(h.calls.printTask).toHaveLength(0);
    expect(h.calls.printPage).toHaveLength(0);
  });

  it("discards gray-tail ink before an inner offset can pull it onto the white paper", async () => {
    await connect();
    vi.mocked(CustomCanvas.prototype.toCanvasElement).mockImplementation(() => {
      const frame = whiteSurface(400, 240);
      paint(frame, 80, 100, 40, 60);
      return frame as unknown as HTMLCanvasElement;
    });
    await printBatch(rectDoc(100, 60), tailPaper(), rows().slice(0, 1));
    expect(encodedInkDots(h.calls.printPage[0].image)).toBe(800);
    expect(encodedInkAt(h.calls.printPage[0].image, 100, 119)).toBe(true);
    expect(encodedInkAt(h.calls.printPage[0].image, 100, 120)).toBe(false);

    h.calls.printPage.length = 0;
    await printBatch(
      rectDoc(100, 60),
      tailPaper({ offsetType: "inner", x: 0, y: -12 }),
      rows().slice(0, 1),
    );
    const image = h.calls.printPage[0].image;
    expect(encodedInkDots(image)).toBe(800);
    expect(encodedInkAt(image, 100, 88)).toBe(true);
    expect(encodedInkAt(image, 100, 107)).toBe(true);
    expect(encodedInkAt(image, 100, 108)).toBe(false);
  });

  it("rejects an inner offset that moves rounded-corner ink outside the paper", async () => {
    await connect();
    vi.mocked(CustomCanvas.prototype.toCanvasElement).mockImplementation(() => {
      const frame = whiteSurface(120, 48);
      paint(frame, 3, 3, 3, 3);
      return frame as unknown as HTMLCanvasElement;
    });
    const paper = labelProps(
      { offsetType: "inner", x: -2, y: -2 },
      { size: { width: 120, height: 48 }, shape: "rounded_rect" },
    );
    await expect(printBatch(
      rectDoc(3, 3, 3, 3),
      paper,
      rows().slice(0, 1),
    )).rejects.toMatchObject({
      failure: { reason: { code: "output-range", problem: "offset" } },
    });
    expect(h.calls.printTask).toHaveLength(0);
    expect(h.calls.printPage).toHaveLength(0);
  });

  it("uses the true circle intersected with the paper rectangle and rejects circular offset loss", async () => {
    await connect();
    const doc = rectDoc(92, 8, 2, 8);
    vi.mocked(CustomCanvas.prototype.toCanvasElement).mockImplementation(() => {
      const frame = whiteSurface(400, 240);
      paint(frame, 2, 92, 8, 8);
      return frame as unknown as HTMLCanvasElement;
    });
    const circle = labelProps(undefined, {
      size: { width: 400, height: 240 }, shape: "circle", paperTurns: 1,
    });
    await printBatch(doc, circle, rows().slice(0, 1));
    expect(encodedInkDots(h.calls.printPage[0].image)).toBe(64);
    expect(encodedInkAt(h.calls.printPage[0].image, 2, 92)).toBe(true);

    h.calls.printPage.length = 0;
    const lost = labelProps(
      { offsetType: "inner", x: 0, y: -10 },
      { size: { width: 400, height: 240 }, shape: "circle", paperTurns: 1 },
    );
    await expect(printBatch(doc, lost, rows().slice(0, 1))).rejects.toMatchObject({
      failure: { reason: { code: "output-range", problem: "offset" } },
    });
    expect(h.calls.printTask).toHaveLength(1);
    expect(h.calls.printPage).toHaveLength(0);
  });

  it("rejects a full-rectangle barcode whose bars cross the bottom paper edge", async () => {
    await connect();
    const paper = labelProps(undefined, { size: { width: 400, height: 240 } });
    const doc = dotDocument([{
      type: "Barcode", originX: "left", originY: "top", left: 130, top: 215,
      encoding: "CODE128B", text: "A", scaleFactor: 1, height: 60, printText: false,
      fontFamily: "Noto Sans Variable", labelDeskBarcodeGeometry: "transform",
    }]);
    await expect(printBatch(doc, paper, rows().slice(0, 1))).rejects.toMatchObject({
      failure: { reason: { code: "barcode-edge" } },
    });
    expect(h.calls.printTask).toHaveLength(0);
    expect(h.calls.printPage).toHaveLength(0);
  });

  it("rejects a QR code already crossing into the gray tail before an inner offset moves it in", async () => {
    await connect();
    const doc = dotDocument([{
      type: "QRCode", text: "Test", mode: "Byte", width: 64, height: 64,
      left: 100, top: 74, originX: "left", originY: "top",
    }]);
    await expect(printBatch(
      doc,
      tailPaper({ offsetType: "inner", x: 0, y: -32 }),
      rows().slice(0, 1),
    )).rejects.toMatchObject({
      failure: { reason: { code: "output-range", problem: "qr" } },
    });
    expect(h.calls.printTask).toHaveLength(0);
    expect(h.calls.printPage).toHaveLength(0);
  });
});

describe("white-area prepress mirror with asymmetric tails", () => {
  const paintRect = (
    frame: ReturnType<typeof whiteSurface>,
    left: number, top: number, width: number, height: number,
  ) => {
    for (let y = top; y < top + height; y++) {
      for (let x = left; x < left + width; x++) {
        const index = (y * frame.width + x) * 4;
        frame.data[index] = 0;
        frame.data[index + 1] = 0;
        frame.data[index + 2] = 0;
      }
    }
  };
  const rectDoc = (points: { left: number; top: number; width?: number; height?: number }[]) =>
    dotDocument(points.map(point => ({
      type: "Rect",
      left: point.left, top: point.top,
      width: point.width ?? 10, height: point.height ?? 10,
      strokeWidth: 0, originX: "left", originY: "top", fill: "black",
    })));
  const tailPaper = (
    tailPos: NonNullable<LabelProps["tailPos"]>,
    tailLength: number,
    split: LabelProps["split"] = "none",
    shape: LabelProps["shape"] = "rect",
    paperTurns?: LabelProps["paperTurns"],
  ): LabelProps => labelProps(undefined, {
    size: { width: 400, height: 240 },
    ...(split ? { split } : {}),
    tailPos, tailLength, shape,
    ...(paperTurns === undefined ? {} : { paperTurns }),
  });

  it("mirrors the right-tail white area around its own center and keeps the 400x240 page and gray tail", async () => {
    await connect();
    const paper = tailPaper("right", 160, "vertical");
    vi.mocked(CustomCanvas.prototype.toCanvasElement).mockImplementation(() => {
      const frame = whiteSurface(400, 240);
      paintRect(frame, 20, 40, 10, 10);
      paintRect(frame, 300, 40, 10, 10);
      return frame as unknown as HTMLCanvasElement;
    });
    await printBatch(rectDoc([{ left: 20, top: 40 }, { left: 300, top: 40 }]), paper, rows().slice(0, 1), {
      postProcess: "threshold", postProcessMirror: true,
    });
    const image = h.calls.printPage[0].image;
    expect(image).toMatchObject({ cols: 400, rows: 240 });
    expect(encodedInkDots(image)).toBe(100);
    expect(encodedInkAt(image, 210, 40)).toBe(true);
    expect(encodedInkAt(image, 219, 49)).toBe(true);
    expect(encodedInkAt(image, 220, 49)).toBe(false);
    expect(encodedInkAt(image, 20, 40)).toBe(false);
    expect(encodedInkAt(image, 90, 40)).toBe(false);
    expect(encodedInkAt(image, 300, 40)).toBe(false);
  });

  it("crops ordinary artwork crossing the right tail edge before mirroring", async () => {
    await connect();
    const paper = tailPaper("right", 160, "vertical");
    vi.mocked(CustomCanvas.prototype.toCanvasElement).mockImplementation(() => {
      const frame = whiteSurface(400, 240);
      paintRect(frame, 220, 40, 40, 16);
      return frame as unknown as HTMLCanvasElement;
    });
    await printBatch(rectDoc([{ left: 220, top: 40, width: 40, height: 16 }]), paper, rows().slice(0, 1), {
      postProcess: "threshold", postProcessMirror: true,
    });
    const image = h.calls.printPage[0].image;
    expect(encodedInkDots(image)).toBe(20 * 16);
    expect(encodedInkAt(image, 0, 40)).toBe(true);
    expect(encodedInkAt(image, 19, 55)).toBe(true);
    expect(encodedInkAt(image, 20, 40)).toBe(false);
    expect(encodedInkAt(image, 300, 40)).toBe(false);
  });

  it.each([
    {
      name: "left tail",
      paper: () => tailPaper("left", 160, "vertical"),
      marker: { left: 170, top: 40 },
      tailMarker: { left: 20, top: 40 },
      expected: { left: 380, top: 40 },
      mirror: { postProcessMirror: true },
    },
    {
      name: "bottom tail with vertical mirror",
      paper: () => tailPaper("bottom", 120, "horizontal", "rect", 1),
      marker: { left: 40, top: 20 },
      tailMarker: { left: 40, top: 150 },
      expected: { left: 40, top: 90 },
      mirror: { postProcessMirror: true },
    },
    {
      name: "top tail with vertical mirror",
      paper: () => tailPaper("top", 120, "horizontal", "rect", 1),
      marker: { left: 40, top: 150 },
      tailMarker: { left: 40, top: 20 },
      expected: { left: 40, top: 200 },
      mirror: { postProcessMirror: true },
    },
  ])("mirrors the white stock on its own asymmetric axis for $name", async ({
    paper: makePaper, marker, tailMarker, expected, mirror,
  }) => {
    await connect();
    vi.mocked(CustomCanvas.prototype.toCanvasElement).mockImplementation(() => {
      const frame = whiteSurface(400, 240);
      paintRect(frame, marker.left, marker.top, 10, 10);
      paintRect(frame, tailMarker.left, tailMarker.top, 10, 10);
      return frame as unknown as HTMLCanvasElement;
    });
    await printBatch(
      rectDoc([marker, tailMarker]),
      makePaper(),
      rows().slice(0, 1),
      { postProcess: "threshold", ...mirror },
    );
    const image = h.calls.printPage[0].image;
    expect(encodedInkDots(image)).toBe(100);
    expect(encodedInkAt(image, expected.left, expected.top)).toBe(true);
    expect(encodedInkAt(image, marker.left, marker.top)).toBe(false);
    expect(encodedInkAt(image, tailMarker.left, tailMarker.top)).toBe(false);
  });

  it("drops rounded split corners and gray tail before invert and mirror", async () => {
    await connect();
    const paper = tailPaper("right", 160, "vertical", "rounded_rect");
    vi.mocked(CustomCanvas.prototype.toCanvasElement).mockImplementation(function (this: CustomCanvas) {
      return whiteSurface(this.width!, this.height!) as unknown as HTMLCanvasElement;
    });
    await printBatch(dotDocument([]), paper, rows().slice(0, 1), {
      postProcess: "threshold", postProcessInvert: true, postProcessMirror: true,
    });
    const image = h.calls.printPage[0].image;
    const regions = [
      { left: 0, top: 0, width: 120, height: 240, radius: 10 },
      { left: 120, top: 0, width: 120, height: 240, radius: 10 },
    ];
    const inside = (x: number, y: number) => regions.some(region => {
      if (x < region.left || x >= region.left + region.width ||
          y < region.top || y >= region.top + region.height) return false;
      const cx = Math.min(Math.max(x, region.left + region.radius), region.left + region.width - region.radius);
      const cy = Math.min(Math.max(y, region.top + region.radius), region.top + region.height - region.radius);
      return (x - cx) ** 2 + (y - cy) ** 2 <= region.radius ** 2 + 1e-9;
    });
    let expected = 0;
    for (let y = 0; y < 240; y++) {
      for (let x = 0; x < 400; x++) {
        if (x < 240 && inside(x + 0.5, y + 0.5)) expected++;
      }
    }
    expect(encodedInkDots(image)).toBe(expected);
    expect(encodedInkAt(image, 0, 0)).toBe(false);
    expect(encodedInkAt(image, 0, 239)).toBe(false);
    expect(encodedInkAt(image, 239, 0)).toBe(false);
    expect(encodedInkAt(image, 240, 120)).toBe(false);
    expect(encodedInkAt(image, 300, 120)).toBe(false);
    expect(encodedInkAt(image, 60, 120)).toBe(true);
    expect(encodedInkAt(image, 120, 120)).toBe(true);
    expect(encodedInkAt(image, 180, 120)).toBe(true);
  });

  const barcodeDoc = (left: number) => dotDocument([{
    type: "Rect", left: 190, top: 40, width: 10, height: 10, strokeWidth: 0,
    originX: "left", originY: "top", fill: "#000000",
  }, {
    type: "Barcode", left, top: 80, width: 120, height: 60,
    strokeWidth: 0, originX: "left", originY: "top",
    encoding: "CODE128", text: "UNIT7", scaleFactor: 1, printText: false,
  }]);
  const paintBarcodeRaster = (code: Barcode, width: number, height: number) => {
    const frame = whiteSurface(width, height);
    const raw = code as unknown as {
      barcodeEncoded: string;
      barStart: number;
      barTop: number;
      shortBarHeight: number;
      scaleFactor: number;
    };
    const [a, b, c, d, e, f] = code.calcTransformMatrix();
    const paintLocal = (left: number, top: number, w: number, h: number) => {
      const corners = [
        [left, top], [left + w, top], [left + w, top + h], [left, top + h],
      ].map(([lx, ly]) => [e + a * lx + c * ly, f + b * lx + d * ly]);
      const minX = Math.min(...corners.map(point => point[0]));
      const maxX = Math.max(...corners.map(point => point[0]));
      const minY = Math.min(...corners.map(point => point[1]));
      const maxY = Math.max(...corners.map(point => point[1]));
      // Default threshold 140 turns every cell with more than 45% black
      // coverage black, including the half-covered top/bottom bar rows.
      for (let py = Math.floor(minY); py < Math.ceil(maxY); py++) {
        for (let px = Math.floor(minX); px < Math.ceil(maxX); px++) {
          const overlapX = Math.max(0, Math.min(maxX, px + 1) - Math.max(minX, px));
          const overlapY = Math.max(0, Math.min(maxY, py + 1) - Math.max(minY, py));
          if (overlapX * overlapY <= 115 / 255 || px < 0 || px >= width || py < 0 || py >= height) continue;
          const index = (py * width + px) * 4;
          frame.data[index] = 0;
          frame.data[index + 1] = 0;
          frame.data[index + 2] = 0;
        }
      }
    };
    let runStart = -1;
    for (let index = 0; index <= raw.barcodeEncoded.length; index++) {
      const black = raw.barcodeEncoded[index] === "1";
      if (black && runStart < 0) runStart = index;
      if (!black && runStart >= 0) {
        paintLocal(
          raw.barStart + runStart * raw.scaleFactor,
          raw.barTop,
          (index - runStart) * raw.scaleFactor,
          raw.shortBarHeight,
        );
        runStart = -1;
      }
    }
    return frame;
  };
  const paintBarcodeCanvas = () => {
    vi.mocked(CustomCanvas.prototype.toCanvasElement).mockImplementation(function (this: CustomCanvas) {
      const frame = whiteSurface(this.width!, this.height!);
      const visit = (object: unknown) => {
        if (object instanceof Barcode) {
          const painted = paintBarcodeRaster(object, frame.width, frame.height);
          frame.data.set(painted.data);
        }
      };
      this.getObjects().forEach(visit);
      return frame as unknown as HTMLCanvasElement;
    });
  };

  it.each([20, 105])("keeps all 3172 CODE128 UNIT7 dots inside the right-tail white area at x=%i after mirror", async left => {
    await connect();
    paintBarcodeCanvas();
    await printBatch(
      barcodeDoc(left),
      tailPaper("right", 160, "vertical"),
      rows().slice(0, 1),
      { postProcess: "threshold", postProcessMirror: true },
    );
    const image = h.calls.printPage[0].image;
    expect(image).toMatchObject({ cols: 400, rows: 240 });
    expect(encodedInkDots(image)).toBe(3172);
    let mirrored = 0;
    for (let x = 0; x < 240; x++) {
      for (let y = 0; y <= 60; y++) if (encodedInkAt(image, x, 80 + y)) mirrored++;
    }
    expect(mirrored).toBe(3172);
    for (let x = 240; x < 400; x++) {
      for (let y = 80; y <= 140; y++) expect(encodedInkAt(image, x, y)).toBe(false);
    }
  });

  it.each([false, true])("rejects the x=208 CODE128 UNIT7 crossing the right tail edge with mirror=%s", async mirror => {
    await connect();
    paintBarcodeCanvas();
    await expect(printBatch(
      barcodeDoc(208),
      tailPaper("right", 160, "vertical"),
      rows().slice(0, 1),
      { postProcess: "threshold", postProcessMirror: mirror },
    )).rejects.toMatchObject({ failure: { reason: { code: "barcode-edge" } } });
    expect(h.calls.printTask).toHaveLength(0);
    expect(h.calls.printPage).toHaveLength(0);
  });

  it.each([false, true])("keeps a complete CODE128 touching the right tail edge with mirror=%s", async mirror => {
    await connect();
    paintBarcodeCanvas();
    await printBatch(
      barcodeDoc(149),
      tailPaper("right", 160, "vertical"),
      rows().slice(0, 1),
      { postProcess: "threshold", postProcessMirror: mirror },
    );
    expect(encodedInkDots(h.calls.printPage[0].image)).toBe(3172);
    await connect();
    await expect(printBatch(
      barcodeDoc(150),
      tailPaper("right", 160, "vertical"),
      rows().slice(0, 1),
      { postProcess: "threshold", postProcessMirror: mirror },
    )).rejects.toMatchObject({ failure: { reason: { code: "barcode-edge" } } });
  });

  const codeDoc = (kind: "qr" | "aruco" | "barcode", left: number, top: number) => dotDocument([
    kind === "qr"
      ? { type: "QRCode", text: "M00", width: 64, height: 64, left, top, originX: "left", originY: "top" }
      : kind === "aruco"
        ? { type: "ArUcoMarker", dictionary: "4x4", markerId: 5, width: 48, height: 48, left, top, originX: "left", originY: "top" }
        : {
            type: "Barcode", originX: "left", originY: "top", left, top,
            encoding: "CODE128B", text: "A", scaleFactor: 1, height: 40, printText: false,
            fontFamily: "Noto Sans Variable", labelDeskBarcodeGeometry: "transform",
          },
  ]);
  const tailCases = [
    {
      name: "right tail",
      paper: () => tailPaper("right", 160, "vertical"),
      complete: [
        ["qr", 60, 80], ["aruco", 70, 90], ["barcode", 40, 90],
      ] as const,
      crossing: [
        ["qr", 200, 80], ["aruco", 210, 90], ["barcode", 200, 90],
      ] as const,
    },
    {
      name: "left tail",
      paper: () => tailPaper("left", 160, "vertical"),
      complete: [
        ["qr", 250, 80], ["aruco", 260, 90], ["barcode", 280, 90],
      ] as const,
      crossing: [
        ["qr", 120, 80], ["aruco", 130, 90], ["barcode", 120, 90],
      ] as const,
    },
    {
      name: "bottom tail with vertical mirror",
      paper: () => tailPaper("bottom", 120, "horizontal", "rect", 1),
      complete: [
        ["qr", 80, 20], ["aruco", 90, 30],
      ] as const,
      crossing: [
        ["qr", 80, 80], ["aruco", 90, 90],
      ] as const,
    },
    {
      name: "top tail with vertical mirror",
      paper: () => tailPaper("top", 120, "horizontal", "rect", 1),
      complete: [
        ["qr", 80, 140], ["aruco", 90, 150],
      ] as const,
      crossing: [
        ["qr", 80, 80], ["aruco", 90, 90],
      ] as const,
    },
  ];
  it.each(tailCases)("blocks crossing and keeps complete codes on $name with and without mirror", async ({
    paper, complete, crossing,
  }) => {
    for (const mirror of [false, true]) {
      for (const [kind, left, top] of complete) {
        await connect();
        h.calls.printTask.length = 0;
        h.calls.printPage.length = 0;
        await expect(printBatch(
          codeDoc(kind, left, top),
          paper(),
          rows().slice(0, 1),
          { postProcess: "threshold", postProcessMirror: mirror },
        )).resolves.toBeUndefined();
      }
      for (const [kind, left, top] of crossing) {
        await connect();
        h.calls.printTask.length = 0;
        h.calls.printPage.length = 0;
        await expect(printBatch(
          codeDoc(kind, left, top),
          paper(),
          rows().slice(0, 1),
          { postProcess: "threshold", postProcessMirror: mirror },
        )).rejects.toMatchObject({
          failure: {
            reason: {
              code: kind === "barcode" ? "barcode-edge" : "output-range",
              ...(kind === "barcode" ? {} : { problem: kind }),
            },
          },
        });
        expect(h.calls.printTask).toHaveLength(0);
        expect(h.calls.printPage).toHaveLength(0);
      }
    }
  });

  it.each([
    ["qr", 60, 80, 30, true],
    ["qr", 60, 80, 70, false],
    ["aruco", 80, 80, 60, true],
    ["aruco", 80, 80, 120, false],
    ["barcode", 40, 90, 20, true],
    ["barcode", 40, 90, 60, false],
  ] as const)("checks %s offset survival after the white-area mirror", async (kind, left, top, offsetX, allowed) => {
    await connect();
    const paper = labelProps(
      { offsetType: "inner", x: offsetX, y: 0 },
      {
        size: { width: 400, height: 240 },
        split: "vertical", splitParts: 2,
        tailPos: "right", tailLength: 160,
      },
    );
    const request = printBatch(
      codeDoc(kind, left, top),
      paper,
      rows().slice(0, 1),
      {
        postProcess: "threshold",
        postProcessMirror: true,
      },
    );
    if (allowed) await expect(request).resolves.toBeUndefined();
    else await expect(request).rejects.toBeDefined();
  });

  it("still blocks a code crossing the tail edge even when an inner offset would move it back", async () => {
    await connect();
    const paper = labelProps(
      { offsetType: "inner", x: -60, y: 0 },
      {
        size: { width: 400, height: 240 },
        split: "vertical", splitParts: 2,
        tailPos: "right", tailLength: 160,
      },
    );
    for (const mirror of [false, true]) {
      await expect(printBatch(
        codeDoc("qr", 200, 80),
        paper,
        rows().slice(0, 1),
        { postProcess: "threshold", postProcessMirror: mirror },
      )).rejects.toMatchObject({
        failure: { reason: { code: "output-range", problem: "qr" } },
      });
    }
  });

  it("keeps complete codes with inverted and mirrored prepress and rejects crossed edges", async () => {
    for (const [kind, left, top] of [
      ["qr", 60, 80], ["aruco", 70, 90], ["barcode", 40, 90],
    ] as const) {
      await connect();
      await expect(printBatch(
        codeDoc(kind, left, top),
        tailPaper("right", 160, "vertical"),
        rows().slice(0, 1),
        { postProcess: "threshold", postProcessInvert: true, postProcessMirror: true },
      )).resolves.toBeUndefined();
    }
    await connect();
    await expect(printBatch(
      codeDoc("qr", 200, 80),
      tailPaper("right", 160, "vertical"),
      rows().slice(0, 1),
      { postProcess: "threshold", postProcessInvert: true, postProcessMirror: true },
    )).rejects.toMatchObject({
      failure: { reason: { code: "output-range", problem: "qr" } },
    });
  });

  it("keeps the top caption bounds on the white-area axis under mirror and inner offset", async () => {
    const eanDoc = dotDocument([{
      type: "Barcode", name: "Main",
      originX: "center", originY: "center", left: 104, top: 36,
      encoding: "EAN13", text: "590123412345", scaleFactor: 2, height: 72,
      textPosition: "top", printText: true, fontSize: 12,
      fontFamily: "Noto Sans Variable", labelDeskBarcodeGeometry: "transform",
    }]);
    const paper = (x: number) => labelProps(
      { offsetType: "inner", x, y: 0 },
      {
        size: { width: 400, height: 240 },
        split: "vertical", splitParts: 2,
        tailPos: "right", tailLength: 160,
      },
    );
    await connect();
    await expect(printBatch(eanDoc, paper(-5), rows().slice(0, 1)))
      .rejects.toMatchObject({ failure: { reason: { code: "barcode-edge", caption: true } } });
    expect(h.calls.printTask).toHaveLength(0);
    await connect();
    await expect(printBatch(eanDoc, paper(-5), rows().slice(0, 1), {
      postProcess: "threshold", postProcessMirror: true,
    })).resolves.toBeUndefined();
    await connect();
    await expect(printBatch(eanDoc, paper(10), rows().slice(0, 1), {
      postProcess: "threshold", postProcessMirror: true,
    })).rejects.toMatchObject({ failure: { reason: { code: "barcode-edge", caption: true } } });
  });
});

it("keeps a rejected serial raster located by number before opening a task", async () => {
  const { configureFabric } = await import("./defaults");
  configureFabric();
  const { printFailureText } = await import("./locale/print_failure");
  const { sequencePlan } = await import("./utils/batch_data");
  await connect();
  const config = { prefix: "", start: "0001", suffix: "", step: "1", count: "3" };
  const doc = dotDocument([{
    type: "Textbox", text: "0001", left: 120, top: 48, width: 100, fontSize: 16,
    originX: "center", originY: "center", labelDeskSequence: config,
  }]);
  const seen: string[] = [];
  vi.mocked(CustomCanvas.prototype.toCanvasElement).mockImplementation(function (this: CustomCanvas, _, crop) {
    const frame = whiteSurface(crop?.width ?? this.width!, crop?.height ?? this.height!);
    const serial = (this.getObjects()[0] as { text?: string }).text!;
    seen.push(serial);
    const x = serial === "0002" ? frame.width - 1 : 120;
    const i = (frame.width * 48 + x) * 4;
    frame.data.fill(0, i, i + 3);
    return frame as unknown as HTMLCanvasElement;
  });
  const paper = labelProps({ offsetType: "inner", x: 8, y: 0 });
  await expect(printBatch(doc, paper, sequencePlan({ config }, 1).rows)).rejects.toMatchObject({
    failure: { reason: { problem: "offset", row: 2, serial: true } },
  });
  expect(seen).toEqual(["0001", "0002"]);
  expect(printFailureText("zh_cn", get(printFailure))).toMatch(/^编号 2：/);
  expect(printFailureText("en", get(printFailure))).toMatch(/^Number 2: /);
  expect(h.calls.printTask).toHaveLength(0);
});

describe("single-label stock from the two App print entries", () => {
  const button = (selector: string) => document.querySelector<HTMLButtonElement>(selector)!;
  const field = (selector: string) => document.querySelector<HTMLInputElement>(selector)!;
  const stock = () => document.querySelector<HTMLSelectElement>("#pd-label-type")!;
  const open = async () => {
    button(".btn-print").click();
    await vi.waitFor(() => expect(button(".foot-btns .primary")?.disabled).toBe(false));
  };
  const quick = async () => {
    button(".quick-trigger").click();
    await vi.waitFor(() => expect(document.querySelector<HTMLElement>(".quick-menu")?.hidden).toBe(false));
    expect(button(".quick-menu button.quick").disabled).toBe(false);
    button(".quick-menu button.quick").click();
  };
  const set = (el: HTMLInputElement | HTMLSelectElement, value: number) => {
    el.value = String(value);
    el.dispatchEvent(new Event("input", { bubbles: true }));
    el.dispatchEvent(new Event("change", { bubbles: true }));
  };
  const reportTag = (client: FakeClientHandle, code?: number) => {
    client.emit("rfidinfofetched", { info: code === undefined ? {} :
      { labelRfidInfo: { tagPresent: true, consumablesType: code } } });
  };

  // Real App, print dialog, output plan, encoder and task host. Only the
  // existing raster context and SDK client above are doubles.
  const connectB1 = async () => {
    const { modelsLibrary } = await import("@mmote/niimbluelib");
    await connect();
    const client = h.created.at(-1)!;
    const model = modelsLibrary.find(m => m.model === "B1")!;
    vi.spyOn(client, "getModelMetadata").mockReturnValue(model);
    client.emit("printerinfofetched", {
      info: { modelId: model.id[0], printheadWidth: 384, capabilities: { printheadDpi: 203 } },
    });
    return client;
  };

  beforeEach(async () => {
    const { mount, unmount } = await import("svelte");
    const { default: App } = await import("./App.svelte");
    const { configureFabric } = await import("./defaults");
    configureFabric();
    localStorage.clear();
    localStorage.setItem("default_template", JSON.stringify({
      title: "Stock sample", label: labelProps(),
      canvas: dotDocument([{ type: "Rect", left: 70, top: 40, width: 16, height: 12, fill: "black" }]),
    }));
    const app = mount(App, { target: document.body });
    await vi.waitFor(() => expect(document.body.textContent).toContain("Stock sample"));
    await connectB1();
    return async () => {
      await unmount(app);
      localStorage.clear();
    };
  });

  it.each([
    { media: "black", reported: 2, expected: 2 },
    { media: "gap", reported: 1, expected: 1 },
    { media: "unread", reported: undefined, expected: 1 },
  ])("sends the automatic stock and one page for $media", async ({ reported, expected }) => {
    const printer = await import("./printer");
    const entry = vi.spyOn(printer, "printLabel");
    reportTag(h.created[0], reported);
    expect(get(printer.outputDevice)).toMatchObject({ connected: true, dpmm: 8, head: { pixels: 384 } });
    await open();
    const selected = stock().value;
    expect(selected).toBe(String(expected));
    button(".foot-btns .primary").click();
    await vi.waitFor(() => expect(h.calls.printEnd).toBe(1));
    await vi.waitFor(() => expect(stock()).toBeNull());
    await quick();
    await vi.waitFor(() => expect(h.calls.printEnd).toBe(2));
    expect(h.calls.printTask.map(t => t.options.labelType)).toEqual([expected, expected]);
    expect(h.calls.printTask.map(t => t.options.totalPages)).toEqual([1, 1]);
    expect(h.calls.printPage.map(page => page.quantity)).toEqual([1, 1]);
    expect(entry).toHaveBeenCalledTimes(2);
    for (const [, props, options] of entry.mock.calls) {
      expect(props.offset).toEqual({ x: 0, y: 0, offsetType: "inner" });
      expect(options).toMatchObject({ labelType: expected, quantity: 1 });
    }
  });

  async function chooseManualSettings() {
    reportTag(h.created[0], 2);
    await open();
    set(stock(), 5);
    set(field("#pd-copies"), 4);
    set(field("#pd-offset-x"), 1.5);
    button(".density-stepper button:last-child").click();
    button('[aria-controls="pd-prepress"]').click();
    button(".dither-toggles button:first-child").click();
    set(field("#pd-threshold"), 100);
    button(".dither-toggles button:last-child").click();
    await vi.waitFor(() => expect(button(".dither-toggles button:last-child").getAttribute("aria-pressed")).toBe("true"));
    button(".dialog-close").click();
    await vi.waitFor(() => expect(stock()).toBeNull());
  }

  it("keeps only the current offset when direct printing after manual settings", async () => {
    const printer = await import("./printer");
    const entry = vi.spyOn(printer, "printLabel");
    await chooseManualSettings();
    await quick();
    await vi.waitFor(() => expect(h.calls.printEnd).toBe(1));
    const [, props, options] = entry.mock.calls[0];
    expect(props.offset).toEqual({ x: 12, y: 0, offsetType: "inner" });
    expect(options).toMatchObject({ ...printer.DEFAULT_PRINT_OPTIONS, labelType: 2 });
    expect(h.calls.printTask[0].options).toMatchObject({ labelType: 2, totalPages: 1, density: 3, speed: 1 });
    // The retained inversion with an inner offset may itself block sending.
    button(".btn-print").click();
    await vi.waitFor(() => expect(stock()?.value).toBe("5"));
    expect(field("#pd-copies").value).toBe("4");
    expect(field("#pd-threshold").value).toBe("100");
    expect(button("#pd-density").textContent).toBe("4");
    expect(button(".dither-toggles button:first-child").getAttribute("aria-pressed")).toBe("true");
    expect(button(".dither-toggles button:last-child").getAttribute("aria-pressed")).toBe("true");
  });

  it("requires confirmation of a single automatic label on a resolution mismatch", async () => {
    await chooseManualSettings();
    const dpi = [...document.querySelectorAll<HTMLButtonElement>(".props button")].find(b => b.textContent.trim() === "300 DPI");
    expect(dpi).toBeTruthy();
    dpi!.click();
    await quick();
    await vi.waitFor(() => expect(stock()).toBeTruthy());
    expect(h.calls.printTask).toHaveLength(0);
    expect(button(".foot-btns .primary").disabled).toBe(true);
    expect(stock().value).toBe("2");
    expect(field("#pd-copies").value).toBe("1");
    expect(button(".dither-toggles button:last-child").getAttribute("aria-pressed")).toBe("false");
    expect(field("#pd-offset-x").value).toBe("1.5");
    expect(button("#pd-density").textContent).toBe("3");
    expect(field("#pd-threshold").value).toBe("140");
    expect(document.querySelectorAll('[data-i7-dialog="print"]')).toHaveLength(1);
    const useDevice = [...document.querySelectorAll<HTMLButtonElement>(".preview-pane button")]
      .find(b => /使用打印机分辨率|Use printer resolution/.test(b.textContent));
    expect(useDevice).toBeTruthy();
    useDevice!.click();
    await vi.waitFor(() => expect(button(".foot-btns .primary").disabled).toBe(false));
    expect(h.calls.printTask).toHaveLength(0);
    button(".foot-btns .primary").click();
    await vi.waitFor(() => expect(h.calls.printEnd).toBe(1));
    expect(h.calls.printTask[0].options).toMatchObject({ labelType: 2, totalPages: 1 });
    await vi.waitFor(() => expect(stock()).toBeNull());
    button(".btn-print").click();
    await vi.waitFor(() => expect(stock()?.value).toBe("5"));
    expect(field("#pd-copies").value).toBe("4");
  });

  it("holds a same-printer stock change for confirmation until the SDK publishes the replacement", async () => {
    const client = h.created[0];
    reportTag(client, 2);
    client.emit("heartbeat", { data: { paperInserted: true, paperRfidSuccess: true } });
    // SDK 0.50.1 starts the reread, emits heartbeat, then publishes all three
    // consumable reads together. The previous tag is still visible in between.
    client.emit("heartbeat", { data: { paperInserted: true, paperRfidSuccess: false } });
    await quick();
    await vi.waitFor(() => expect(!!stock() || h.calls.printTask.length > 0).toBe(true));
    expect(h.calls.printTask).toHaveLength(0);
    expect(button(".foot-btns .primary").disabled).toBe(true);
    expect(document.querySelector(".preview-pane")?.textContent).toMatch(/正在识别|reading label/i);
    reportTag(client);
    await vi.waitFor(() => expect(button(".foot-btns .primary").disabled).toBe(false));
    expect(stock().value).toBe("1");
    expect(h.calls.printTask).toHaveLength(0);
    button(".foot-btns .primary").click();
    await vi.waitFor(() => expect(h.calls.printEnd).toBe(1));
    expect(h.calls.printTask[0].options).toMatchObject({ labelType: 1, totalPages: 1 });
    await vi.waitFor(() => expect(stock()).toBeNull());

    await open();
    client.emit("heartbeat", { data: { paperInserted: true, paperRfidSuccess: true } });
    await vi.waitFor(() => expect(button(".foot-btns .primary").disabled).toBe(true));
    reportTag(client, 2);
    await vi.waitFor(() => expect(button(".foot-btns .primary").disabled).toBe(false));
    expect(stock().value).toBe("2");
    expect(h.calls.printTask).toHaveLength(1);
  });

  it.each(["quick", "dialog"] as const)("separates the %s zero-submit stock check from a newly verified preview", async entry => {
    const printer = await import("./printer");
    const client = h.created[0];
    reportTag(client, 2);
    const real = printer.printLabel;
    const spy = vi.spyOn(printer, "printLabel").mockImplementationOnce((...args) => {
      const pending = real(...args);
      reportTag(client, 5);
      return pending;
    });
    const error = () => document.querySelector(".dlg-body > .error");
    const quickError = () => document.querySelector(".quick-menu .error");
    if (entry === "quick") await quick();
    else {
      await open();
      button(".foot-btns .primary").click();
    }
    await vi.waitFor(() => expect(spy).toHaveBeenCalledTimes(1));
    await vi.waitFor(() => expect((entry === "quick" ? quickError() : error())?.textContent).toMatch(/纸型已变化|label type has changed/));
    expect(h.calls.printTask).toHaveLength(0);
    if (entry === "dialog") {
      expect(quickError()).toBeNull();
      button(".foot-btns .ghost").click();
      await vi.waitFor(() => expect(stock()).toBeNull());
    }
    await open();
    expect(stock().value).toBe("5");
    expect(error()).toBeNull();
    expect(quickError()).toBeNull();
    expect(button(".quick-trigger").classList.contains("attention")).toBe(false);
    expect(h.calls.printTask).toHaveLength(0);
    button(".foot-btns .ghost").click();
    await vi.waitFor(() => expect(stock()).toBeNull());
    // An identical second failure must remain visible until its own check.
    reportTag(client, 2);
    spy.mockImplementationOnce((...args) => {
      const pending = real(...args);
      reportTag(client, 5);
      return pending;
    });
    await quick();
    await vi.waitFor(() => expect(quickError()?.textContent).toMatch(/纸型已变化|label type has changed/));
    expect(spy).toHaveBeenCalledTimes(2);
    expect(h.calls.printTask).toHaveLength(0);
    await open();
    expect(error()).toBeNull();
    expect(quickError()).toBeNull();
    button(".foot-btns .primary").click();
    await vi.waitFor(() => expect(h.calls.printEnd).toBe(1));
    expect(h.calls.printPage.map(p => p.quantity)).toEqual([1]);
    expect(h.calls.printTask.map(t => t.options.labelType)).toEqual([5]);
  });

  it.each(["move", "new"] as const)("isolates an ordinary quick range rejection after %s", async recovery => {
    const { FileUtils } = await import("./utils/file_utils");
    vi.spyOn(FileUtils, "pickAndReadSingleTextFile").mockResolvedValueOnce(JSON.stringify({
      title: "Edge sample", label: labelProps(undefined, { size: { width: 400, height: 240 } }),
      canvas: dotDocument([{ ...validRect, left: 2, width: 4 }]),
    }));
    button(".topbar-menu > button:nth-child(2)").click();
    await vi.waitFor(() => expect(button(".library-modal .io-row button")).toBeTruthy());
    button(".library-modal .io-row button").click();
    await vi.waitFor(() => expect(document.querySelector(".doc-name")?.textContent).toContain("Edge sample"));
    vi.mocked(CustomCanvas.prototype.toCanvasElement).mockImplementation(function (this: CustomCanvas, _, crop) {
      const frame = whiteSurface(crop?.width ?? this.width!, crop?.height ?? this.height!);
      const object = this.getObjects()[0];
      const x = Math.round(object?.left ?? 0);
      if (object) frame.data.fill(0, x * 4, x * 4 + 3);
      return frame as unknown as HTMLCanvasElement;
    });
    await quick();
    const quickError = () => document.querySelector(".quick-menu .error");
    await vi.waitFor(() => expect(quickError()?.textContent).toMatch(/可打印范围|printable area/));
    expect(h.calls.printTask).toHaveLength(0);
    button(".btn-print").click();
    await vi.waitFor(() => expect(document.querySelector(".preview-pane [role=alert]")?.textContent).toMatch(/可打印范围|printable area/));
    expect(button(".foot-btns .primary").disabled).toBe(true);
    expect(document.querySelector(".dlg-body > .error")).toBeNull();
    button(".foot-btns .ghost").click();
    await vi.waitFor(() => expect(stock()).toBeNull());
    if (recovery === "new") {
      button(".topbar-menu > button").click();
      await vi.waitFor(() => expect(button("[data-create-label]")).toBeTruthy());
      button("[data-create-label]").click();
      await vi.waitFor(() => expect(quickError()).toBeNull());
    } else {
      const launcher = button(".btn-print");
      expect(document.activeElement).toBe(launcher);
      // While the launcher owns focus the same keys cannot repair a range
      // error by silently moving artwork behind it.
      for (const init of [{ key: "a", ctrlKey: true }, { key: "ArrowRight", shiftKey: true }]) {
        const event = new KeyboardEvent("keydown", { ...init, bubbles: true, cancelable: true });
        launcher.dispatchEvent(event);
        expect(event.defaultPrevented).toBe(false);
      }
      expect(h.calls.printTask).toHaveLength(0);
      const area = document.querySelector<HTMLElement>(".canvas-area")!;
      area.focus();
      expect(document.activeElement).toBe(area);
      area.dispatchEvent(new KeyboardEvent("keydown", { key: "a", ctrlKey: true, bubbles: true }));
      area.dispatchEvent(new KeyboardEvent("keydown", { key: "ArrowRight", shiftKey: true, bubbles: true }));
      area.dispatchEvent(new KeyboardEvent("keyup", { key: "ArrowRight", bubbles: true }));
    }
    await open();
    expect(document.querySelector(".dlg-body > .error")).toBeNull();
    expect(quickError()).toBeNull();
    expect(h.calls.printTask).toHaveLength(0);
  });

  it("rechecks automatic stock if the replacement arrives during single-page raster preparation", async () => {
    const printer = await import("./printer");
    const client = h.created[0];
    reportTag(client, 2);
    const print = printer.printLabel;
    const entry = vi.spyOn(printer, "printLabel").mockImplementationOnce((...args) => {
      const pending = print(...args);
      reportTag(client, 5);
      return pending;
    });
    await quick();
    await vi.waitFor(() => expect(entry).toHaveBeenCalledTimes(1));
    await expect(entry.mock.results[0].value).rejects.toMatchObject({
      failure: { reason: { code: "output-range", problem: "verify" } },
    });
    expect(h.calls.printTask).toHaveLength(0);
    const { printFailureText } = await import("./locale/print_failure");
    expect(printFailureText("zh_cn", get(printFailure))).toMatch(/纸型已变化.*重新预览/);
    expect(printFailureText("en", get(printFailure))).toMatch(/label type has changed.*preview/i);
  });

  it.each(["missing", "reading", "resolution", "range", "manual"] as const)(
    "distinguishes %s during single-page raster preparation", async kind => {
      const printer = await import("./printer");
      const { printFailureText } = await import("./locale/print_failure");
      const client = h.created[0];
      reportTag(client, 2);
      if (kind === "reading") client.emit("heartbeat", { data: { paperInserted: true, paperRfidSuccess: true } });
      const pending = printer.printLabel(dotDocument([validRect]), labelProps(), {
        singleStock: kind === "manual" ? "manual" : "automatic", labelType: 2,
      });
      if (kind === "manual") {
        reportTag(client, 5);
        await pending;
        expect(h.calls.printTask).toHaveLength(1);
        expect(h.calls.printTask[0].options.labelType).toBe(2);
        return;
      }
      if (kind === "missing") client.emit("heartbeat", { data: { paperInserted: false } });
      else if (kind === "reading") client.emit("heartbeat", { data: { paperInserted: true, paperRfidSuccess: false } });
      else client.emit("printerinfofetched", {
        info: { ...get(printer.printerInfo), ...(kind === "range"
          ? { printheadWidth: 320 } : { capabilities: { printheadDpi: 300 } }) },
      });
      await expect(pending).rejects.toMatchObject({ failure: { reason: { problem: "verify" } } });
      expect(h.calls.printTask).toHaveLength(0);
      const msg = printFailureText("zh_cn", get(printFailure));
      expect(msg).toMatch(kind === "missing" ? /缺纸/ : kind === "reading" ? /正在读取纸张/ : /分辨率和打印范围/);
      expect(msg).not.toContain("纸型已变化");
    },
  );

  it.each([
    { initial: 2, replacement: undefined, empty: false },
    { initial: 2, replacement: undefined, empty: true },
    { initial: undefined, replacement: 2, empty: false },
  ])("resolves a conflicting initial tag once (initial $initial, empty $empty)", async ({ initial, replacement, empty }) => {
    const client = h.created[0];
    if (initial === undefined) client.emit("rfidinfofetched", { info: { labelRfidInfo: { tagPresent: false } } });
    else reportTag(client, initial);
    const read = vi.fn(async () => {
      reportTag(client, replacement);
    });
    Object.assign(client, { fetchRfidInfo: read });
    const beat = (paperInserted: boolean) => client.emit("heartbeat", { data: {
      paperInserted, paperRfidSuccess: replacement !== undefined, lidClosed: true,
    } });
    if (empty) {
      beat(false);
      await quick();
      await vi.waitFor(() => expect(!!stock()).toBe(true));
      expect(button(".foot-btns .primary").disabled).toBe(true);
      expect(read).not.toHaveBeenCalled();
    }
    beat(true);
    beat(true);
    if (empty) {
      await vi.waitFor(() => expect(button(".foot-btns .primary").disabled).toBe(false));
      expect(h.calls.printTask).toHaveLength(0);
      button(".foot-btns .primary").click();
    } else await quick();
    await vi.waitFor(() => expect(h.calls.printEnd).toBe(1));
    expect(h.calls.printTask.map(t => t.options.labelType)).toEqual([replacement ?? 1]);
    expect(read).toHaveBeenCalledTimes(1);
  });

  it("does not treat an explicit no-paper heartbeat as untagged stock", async () => {
    const client = h.created[0];
    reportTag(client);
    client.emit("heartbeat", { data: { paperInserted: false } });
    expect(get(heartbeat)?.paperInserted).toBe(false);
    await quick();
    await vi.waitFor(() => expect(!!stock() || h.calls.printTask.length > 0).toBe(true));
    expect(h.calls.printTask).toHaveLength(0);
    expect(button(".foot-btns .primary").disabled).toBe(true);
    expect(document.querySelector(".preview-pane")?.textContent).toMatch(/缺纸|out of paper/i);
    client.emit("heartbeat", { data: { paperInserted: true } });
    reportTag(client, 2);
    await vi.waitFor(() => expect(button(".foot-btns .primary").disabled).toBe(false));
    expect(stock().value).toBe("2");
    expect(h.calls.printTask).toHaveLength(0);
    button(".dialog-close").click();
    await vi.waitFor(() => expect(stock()).toBeNull());
    expect(h.calls.printPage).toHaveLength(0);
  });

  it("does not reuse stock after a failed refresh or an old client's late RFID event", async () => {
    const printer = await import("./printer");
    const old = h.created[0];
    reportTag(old, 2);
    Object.assign(old, { fetchPrinterInfo: async () => { throw new Error("simulated read failure"); } });
    expect(await printer.refreshDeviceInfo()).toBe(false);
    expect(get(printer.outputDevice).stale).toBe(true);
    await quick();
    await vi.waitFor(() => expect(stock()?.value).toBe("1"));
    expect(h.calls.printTask).toHaveLength(0);
    button(".dialog-close").click();
    await vi.waitFor(() => expect(stock()).toBeNull());
    await disconnect();
    await vi.waitFor(() => expect(button(".quick-menu button.quick").disabled).toBe(true));
    expect(get(printer.rfidInfo)).toBeUndefined();
    const replacement = await connectB1();
    reportTag(replacement, 5);
    reportTag(old, 2);
    expect(get(printer.outputDevice).stale).toBe(false);
    await quick();
    await vi.waitFor(() => expect(h.calls.printEnd).toBe(1));
    expect(h.calls.printTask.map(t => t.options.labelType)).toEqual([5]);
  });
});
