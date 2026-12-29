// @vitest-environment happy-dom
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import * as fabric from "fabric";
import { configureFabric, OBJECT_DEFAULTS_TEXT } from "$/defaults";
import { CustomCanvas } from "$/fabric-object/custom_canvas";
import { TextboxExt, TouchTextbox, type TextboxExtProps } from "$/fabric-object/textbox-ext";
import QRCode, { LabelGroup } from "$/fabric-object/qrcode";
import { appendCalendarField, appendSequenceVariable, canvasPreprocess } from "$/utils/canvas_preprocess";
import { CanvasUtils } from "$/utils/canvas_utils";
import { FileUtils } from "$/utils/file_utils";
import { LocalStoragePersistence } from "$/utils/persistence";
import { writeImageToneSettings } from "$/utils/image_edit";
import {
  StoredLabelTemplateSchema,
  type ExportedLabelTemplate,
  type FabricJson,
  type LabelProps,
} from "$/types";
import { applySequence, defaultSequence } from "$/utils/sequence";
import { createEditorDates } from "$/utils/editor_dates";
import { readCalendarFields } from "$/utils/calendar_fields";
import { encodeQr } from "$/utils/qrcode";
import { alignObjectToBounds } from "$/utils/selection_utils";

type Matrix = [number, number, number, number, number, number];
type Call = { op: string; args: unknown[]; fillStyle: string; matrix: Matrix };
type Recording = { canvas: HTMLCanvasElement; calls: Call[]; proxy: CanvasRenderingContext2D };

const identity = (): Matrix => [1, 0, 0, 1, 0, 0];
const multiply = (first: Matrix, second: Matrix): Matrix => {
  const [a, b, c, d, e, f] = first;
  const [a2, b2, c2, d2, e2, f2] = second;
  return [
    a * a2 + c * b2, b * a2 + d * b2,
    a * c2 + c * d2, b * c2 + d * d2,
    a * e2 + c * f2 + e, b * e2 + d * f2 + f,
  ];
};

const recordings = new Map<HTMLCanvasElement, Recording>();
const canvases: CustomCanvas[] = [];
const elements: HTMLCanvasElement[] = [];

const recordingFor = (canvas: HTMLCanvasElement): Recording => {
  const existing = recordings.get(canvas);
  if (existing) return existing;
  let matrix: Matrix = identity();
  const stack: Matrix[] = [];
  const calls: Call[] = [];
  const state: Record<string, unknown> = {};
  const record = (op: string, args: unknown[]) =>
    calls.push({ op, args, fillStyle: String(state.fillStyle ?? ""), matrix: [...matrix] as Matrix });
  const target: Record<string, unknown> = {
    canvas,
    save() { stack.push([...matrix] as Matrix); },
    restore() { matrix = stack.pop() ?? matrix; },
    transform(...next: Matrix) { matrix = multiply(matrix, next); },
    setTransform(...next: Matrix) { matrix = next; },
    translate(x: number, y: number) { matrix = multiply(matrix, [1, 0, 0, 1, x, y]); },
    scale(x: number, y: number) { matrix = multiply(matrix, [x, 0, 0, y, 0, 0]); },
    rotate(angle: number) {
      const cos = Math.cos(angle);
      const sin = Math.sin(angle);
      matrix = multiply(matrix, [cos, sin, -sin, cos, 0, 0]);
    },
    getTransform: () => ({
      a: matrix[0], b: matrix[1], c: matrix[2], d: matrix[3], e: matrix[4], f: matrix[5],
    }),
    measureText: (text: string) => ({
      width: text.length * 8, actualBoundingBoxAscent: 9, actualBoundingBoxDescent: 1,
      fontBoundingBoxAscent: 10, fontBoundingBoxDescent: 2,
    }),
    fillText: (...args: unknown[]) => record("fillText", args),
    strokeText: (...args: unknown[]) => record("strokeText", args),
    drawImage: (...args: unknown[]) => record("drawImage", args),
    fillRect: (...args: unknown[]) => record("fillRect", args),
    fill: (...args: unknown[]) => record("fill", args),
    stroke: (...args: unknown[]) => record("stroke", args),
    clearRect: (...args: unknown[]) => record("clearRect", args),
    beginPath() {},
    closePath() {},
    moveTo() {},
    lineTo() {},
    arc() {},
    rect() {},
    roundRect() {},
    clip() {},
    setLineDash() {},
    getImageData: (_x: number, _y: number, width: number, height: number) =>
      new ImageData(new Uint8ClampedArray(Math.max(0, width * height * 4)), Math.max(1, width), Math.max(1, height)),
    putImageData() {},
    createLinearGradient: () => ({ addColorStop() {} }),
    createPattern: () => null,
  };
  const proxy = new Proxy(target, {
    get: (object, property) => {
      if (property in object) {
        const value = Reflect.get(object, property);
        return typeof value === "function" ? value.bind(object) : value;
      }
      if (typeof property === "string" && property in state) return state[property];
      return () => undefined;
    },
    set: (object, property, value) => {
      if (typeof property === "string") state[property] = value;
      else Reflect.set(object, property, value);
      return true;
    },
  }) as unknown as CanvasRenderingContext2D;
  const recording = { canvas, calls, proxy };
  recordings.set(canvas, recording);
  return recording;
};

const callsOf = (canvas: HTMLCanvasElement): Call[] => recordingFor(canvas).calls;
const clearCalls = () => recordings.forEach(recording => { recording.calls.length = 0; });

const label = (width = 700, height = 560): LabelProps => ({
  printDirection: "left",
  dpmm: 8,
  size: { width, height },
  shape: "rect",
  split: "none",
  splitParts: 2,
  tailPos: "right",
  tailLength: 0,
  mirror: "none",
});

const makeEditor = (props: LabelProps = label(), zoom = 2) => {
  const element = document.createElement("canvas");
  document.body.appendChild(element);
  elements.push(element);
  const canvas = new CustomCanvas(element, {
    width: props.size.width,
    height: props.size.height,
    renderOnAddRemove: false,
  });
  canvases.push(canvas);
  canvas.setLabelProps(props);
  canvas.setEditorPadding(16);
  canvas.virtualZoom(zoom);
  clearCalls();
  return canvas;
};

const largeText = (text: string, extra: Partial<TextboxExtProps> = {}) =>
  new TextboxExt(text, {
    ...OBJECT_DEFAULTS_TEXT,
    width: 440,
    fontSize: 400,
    fontAutoSize: false,
    left: 200,
    top: 160,
    ...extra,
  });

const capped = (object: fabric.FabricObject) =>
  object._limitCacheSize(object._getCacheCanvasDimensions()).capped === true;

const observeCaching = (objects: fabric.FabricObject[]) => {
  const seen = new Map<fabric.FabricObject, boolean[]>();
  for (const object of objects) {
    const original = object.drawObject.bind(object);
    object.drawObject = ((...args: Parameters<fabric.FabricObject["drawObject"]>) => {
      const list = seen.get(object) ?? [];
      list.push(object.objectCaching);
      seen.set(object, list);
      return original(...args);
    }) as fabric.FabricObject["drawObject"];
  }
  return seen;
};

const textOf = (calls: Call[]) =>
  calls.filter(call => call.op === "fillText").map(call => String(call.args[0])).join("|");
const imagesOf = (calls: Call[]) =>
  calls.filter(call => call.op === "drawImage").map(call => call.args[0]);

const render = (canvas: CustomCanvas) => {
  clearCalls();
  canvas.renderAll();
};

const template = (canvasJson: FabricJson): ExportedLabelTemplate => ({
  title: "CLARITY",
  label: label(),
  canvas: canvasJson,
  timestamp: 1700000000,
});

const libraryRaw = (canvasJson: FabricJson) => {
  localStorage.clear();
  const parsed = StoredLabelTemplateSchema.parse(template(canvasJson));
  const outcome = LocalStoragePersistence.saveLabels([parsed]);
  expect(outcome).toEqual({ zodErrors: [], otherErrors: [] });
  const keys = Object.keys(localStorage).filter(key => key.startsWith("saved_label_"));
  expect(keys).toHaveLength(1);
  return localStorage.getItem(keys[0])!;
};

beforeEach(() => {
  configureFabric();
  recordings.clear();
  vi.stubGlobal("devicePixelRatio", 2);
  vi.spyOn(HTMLCanvasElement.prototype, "getContext").mockImplementation(function (this: HTMLCanvasElement) {
    return recordingFor(this).proxy;
  });
  localStorage.clear();
});

afterEach(async () => {
  vi.restoreAllMocks();
  vi.unstubAllGlobals();
  localStorage.clear();
  while (canvases.length) {
    const canvas = canvases.pop()!;
    try {
      await canvas.dispose();
    } catch {
      // The happy-dom canvas may already be torn down after a failed case.
    }
  }
  while (elements.length) elements.pop()!.remove();
});

describe("numeric QR examples in the live editor", () => {
  const createSerial = (canvas: CustomCanvas) => {
    const qr = new QRCode({ text: "", mode: "Numeric", width: 84, height: 84, strokeWidth: 0,
      originX: "center", originY: "center", left: 160, top: 96 });
    canvas.add(qr);
    expect(appendSequenceVariable(qr)).toBe(true);
    applySequence([qr], { ...defaultSequence, count: "100" });
    return qr;
  };
  const drawn = (canvas: CustomCanvas) => {
    render(canvas);
    const calls = callsOf(canvas.lowerCanvasEl!);
    const bitmap = imagesOf(calls)[0] as HTMLCanvasElement | undefined;
    if (!bitmap) expect(textOf(calls)).toContain("ERR");
    return bitmap;
  };
  const expectSymbol = (bitmap: HTMLCanvasElement | undefined, text: string, code: QRCode) => {
    expect(bitmap).toBeDefined();
    const expected = encodeQr(text, code.mode, code.ecl, code.qrVersion).symbol!;
    const n = expected.getModuleCount();
    expect([bitmap!.width, bitmap!.height]).toEqual([n, n]);
    const cells = callsOf(bitmap!).filter(c => c.op === "fillRect");
    expect(cells.map(c => c.fillStyle)).toEqual(Array.from({ length: n * n }, (_, i) =>
      expected.isDark(Math.floor(i / n), i % n) ? "black" : "white"));
  };

  it("renders the same modules as a static date and keeps display values out of alignment, JSON and output", () => {
    const canvas = makeEditor();
    const sample = createEditorDates();
    const code = new QRCode({ text: "1001", mode: "Numeric", width: 84, height: 84, strokeWidth: 0,
      originX: "center", originY: "center", left: 160, top: 96 });
    canvas.add(code);
    const token = appendCalendarField(code, "", "YYYYMMDD")!;
    const fixed = readCalendarFields(code.labelDeskDates)[token];
    Object.assign(fixed, { date: "2027-01-01", time: "00:00:01" });
    const second = appendCalendarField(code, fixed.id, "YYYYMMDD")!;
    const expiry = readCalendarFields(code.labelDeskDates)[second];
    expiry.unit = "year";
    const update = () => {
      canvas.editorQrDates = sample(canvas, 0).qrDates;
      return drawn(canvas);
    };
    const initial = CanvasUtils.serializeCanvas(canvas);
    const raw = code.encodingResult;
    const first = update();
    expectSymbol(first, "10012027010120280101", code);
    expect(update()).toBe(first);
    expect(code.encodingResult).toBe(raw);
    expect(raw.issue).toBe("numeric");
    expect(CanvasUtils.serializeCanvas(canvas)).toEqual(initial);
    expect(textOf(callsOf(canvas.toCanvasElement(1)))).toContain("ERR");
    const scope = { left: 0, top: 0, width: 320, height: 192 };
    const output = { paper: label(320, 192), ratio: 1 };
    expect(alignObjectToBounds(code, scope, "right", output)).toBe(true);
    expect(update()).toBe(first);
    expect(alignObjectToBounds(code, scope, "right", output)).toBe(false);
    fixed.date = "2028-02-29";
    expectSymbol(update(), "10012028022920290228", code);
    for (const patch of [{ date: "2027-02-29" }, { prefix: "X" }, { format: "YYYY-MM-DD" }]) {
      const prior = { ...fixed };
      Object.assign(fixed, patch);
      expect(update()).toBeUndefined();
      Object.assign(fixed, prior);
      expectSymbol(update(), "10012028022920290228", code);
    }
    expiry.baseId = "gone";
    expect(update()).toBeUndefined();
    expiry.baseId = fixed.id;
    code.set({ qrVersion: 1, ecl: "H" });
    expect(update()).toBeUndefined();
    code.set({ qrVersion: 0, width: 12 });
    expect(update()).toBeUndefined();
    code.set({ width: 84 });
    expectSymbol(update(), "10012028022920290228", code);
    canvasPreprocess(canvas);
    expect(code.text).toBe("10012028022920290228");
    expect(code.encodingResult.symbol?.createDataURL()).toBe(encodeQr(code.text, "Numeric", "H").symbol!.createDataURL());
  });

  it("uses confirmed expressions and linked automatic fields, without guessing a CSV row or changing mixed variables", () => {
    const clock = vi.spyOn(Date, "now").mockReturnValue(new Date(2026, 11, 29, 14, 5, 8).getTime());
    const canvas = makeEditor();
    const sample = createEditorDates();
    const code = new QRCode({ text: "{dt|HHmmss}", mode: "Numeric", width: 84, height: 84, strokeWidth: 0,
      originX: "center", originY: "center", left: 160, top: 96 });
    code.labelDeskCsvBindings = "%" + code.text;
    canvas.add(code);
    const update = (doc = 0) => {
      canvas.editorQrDates = sample(canvas, doc).qrDates;
      return drawn(canvas);
    };
    const original = update();
    expectSymbol(original, "140508", code);
    clock.mockReturnValue(new Date(2026, 11, 31, 23, 59, 59).getTime());
    code.set("angle", 90);
    canvas.virtualZoom(0.5);
    expect(update()).toBe(original);
    expectSymbol(update(1), "235959", code);
    for (const decision of ["!", "+", "*", ":"]) {
      code.labelDeskCsvBindings = decision + code.text;
      expect(update()).toBeUndefined();
    }
    code.labelDeskCsvBindings = "%{dt|HHmmss}+{sku}";
    code.set("text", "{dt|HHmmss}{sku}");
    expect(update()).toBeUndefined();
    code.set("text", "");
    code.labelDeskCsvBindings = undefined;
    const source = largeText("", { visible: false });
    canvas.add(source);
    const token = appendCalendarField(source)!;
    const base = readCalendarFields(source.labelDeskDates)[token];
    base.mode = "current";
    const marker = appendCalendarField(code, base.id, "YYYYMMDDHHmmss")!;
    readCalendarFields(code.labelDeskDates)[marker].unit = "second";
    const midnight = update();
    expectSymbol(midnight, "20270101000000", code);
    clock.mockReturnValue(new Date(2027, 0, 1, 7, 8, 9).getTime());
    source.set("text", "lot " + token);
    expect(update()).toBe(midnight);
    base.offset = "-1";
    base.unit = "hour";
    expectSymbol(update(), "20270101060810", code);
    appendSequenceVariable(code);
    expect(update()).toBeUndefined();
  });

  it("draws the first value, caches it separately and does not change the template or a subsequent row", () => {
    const canvas = makeEditor();
    const code = createSerial(canvas);
    const initial = CanvasUtils.serializeCanvas(canvas);
    const raw = code.encodingResult;
    expect(raw.issue).toBe("numeric");
    const first = drawn(canvas);
    expectSymbol(first, "0001", code);
    expect(drawn(canvas)).toBe(first);
    canvas.virtualZoom(0.75);
    expect(drawn(canvas)).toBe(first);
    expect(code.encodingResult).toBe(raw);
    expect(CanvasUtils.serializeCanvas(canvas)).toEqual(initial);
    // Rendering to a different context must never substitute an editing sample.
    clearCalls();
    const exportCanvas = canvas.toCanvasElement(1);
    expect(textOf(callsOf(exportCanvas))).toContain("ERR");
    expect(drawn(canvas)).toBe(first);
    applySequence([code], { ...defaultSequence, start: "1001", step: "2", count: "100" });
    expectSymbol(drawn(canvas), "1001", code);
    code.set("ecl", "H");
    expectSymbol(drawn(canvas), "1001", code);
    code.set("qrVersion", 3);
    expectSymbol(drawn(canvas), "1001", code);
    expect(code.text).toBe("{serial}");
    canvasPreprocess(canvas, {}, undefined, 1);
    expect(code.text).toBe("1003");
    expectSymbol(drawn(canvas), "1003", code);
    expect(code.encodingResult.symbol?.createDataURL()).toBe(encodeQr("1003", "Numeric", "H", 3).symbol!.createDataURL());
  });

  it("requires a pure explicit serial and keeps genuine invalid content and insufficient space in error", () => {
    const canvas = makeEditor();
    const code = createSerial(canvas);
    const first = drawn(canvas);
    expectSymbol(first, "0001", code);
    for (const binding of ["!{serial}", "+{serial}", undefined]) {
      code.labelDeskCsvBindings = binding;
      expect(drawn(canvas)).toBeUndefined();
    }
    code.labelDeskCsvBindings = "S{serial}";
    code.set("text", "{serial}{item}");
    expect(drawn(canvas)).toBeUndefined();
    code.set("text", "{serial}");
    code.set("mode", "Byte");
    expectSymbol(drawn(canvas), "{serial}", code);
    code.set("mode", "Numeric");
    code.set("qrVersion", 1);
    for (const values of [{ start: "" }, { step: "0" }, { prefix: "ABC" }, { suffix: "x" }, { start: "1".repeat(100) }]) {
      applySequence([code], { ...defaultSequence, ...values });
      expect(drawn(canvas)).toBeUndefined();
    }
    applySequence([code], { ...defaultSequence, prefix: "00", suffix: "99" });
    code.set({ width: 12, height: 12 });
    expect(drawn(canvas)).toBeUndefined();
    code.set({ width: 84, height: 84 });
    expect(drawn(canvas)).toBeDefined();
    code.set("text", "0300");
    expectSymbol(drawn(canvas), "0300", code);
  });

  it("does not turn an alignment residue into a document edit when the sample has been painted", () => {
    const canvas = makeEditor();
    const code = createSerial(canvas);
    const boundary = { left: 0, top: 0, width: 320, height: 192 };
    const output = { paper: label(320, 192), ratio: 1 };
    code.set({ originX: "left", left: -(2 ** -47) });
    code.setCoords();
    const original = code.toObject();
    expect(alignObjectToBounds(code, boundary, "left", output)).toBe(false);
    expectSymbol(drawn(canvas), "0001", code);
    expect(alignObjectToBounds(code, boundary, "left", output)).toBe(false);
    expect(code.toObject()).toEqual(original);
  });

  it("isolates clipped groups and restores the display boundary after a failed draw", () => {
    const canvas = makeEditor();
    const qr = createSerial(canvas);
    canvas.remove(qr);
    const group = new LabelGroup([qr], { left: 100, top: 95,
      clipPath: new fabric.Rect({ width: 88, height: 88, originX: "center", originY: "center" }) });
    canvas.add(group);
    render(canvas);
    expect(Array.from(recordings.values()).some(({ canvas: bitmap, calls }) =>
      bitmap.width === 21 && bitmap.height === 21 && calls.filter(call => call.op === "fillRect").length === 441)).toBe(true);
    expect(canvas.isPaintingEditor).toBe(false);
    vi.spyOn(qr, "_render").mockImplementationOnce(() => { throw new Error("failed draw"); });
    expect(() => render(canvas)).toThrow("failed draw");
    expect(canvas.isPaintingEditor).toBe(false);
    expect(qr.encodingResult.issue).toBe("numeric");
  });

  it("survives grouping and cloning without changing alignment or creating an effective extra move", async () => {
    const canvas = makeEditor();
    const qr = createSerial(canvas);
    const clone = await qr.clone();
    canvas.remove(qr);
    canvas.add(new LabelGroup([clone], { left: 100, top: 95 }));
    expectSymbol(drawn(canvas), "0001", clone);
    applySequence(canvas.getObjects(), { ...defaultSequence, start: "0099" });
    expectSymbol(drawn(canvas), "0099", clone);
    expect(clone.encodingResult.issue).toBe("numeric");
    expect(qr.labelDeskInlineSequence?.start).toBe("0001");
    const paper = label();
    const bounds = { left: 4, top: 4, width: 672, height: 520 };
    for (const edge of ["left", "center-h", "right", "top", "center-v", "bottom"] as const) {
      const target = canvas.getObjects()[0];
      expect(alignObjectToBounds(target, bounds, edge, { paper, ratio: 1 })).toBe(true);
      const saved = CanvasUtils.serializeCanvas(canvas);
      expect(alignObjectToBounds(target, bounds, edge, { paper, ratio: 1 })).toBe(false);
      expect(CanvasUtils.serializeCanvas(canvas)).toEqual(saved);
    }
  });
});

describe("editor text cache clarity", () => {
  it("draws capped text, time and sequence natively on the editor canvas and restores caching", () => {
    const canvas = makeEditor();
    const text = largeText("NiimDesk", { left: 200, top: 150 });
    const time = largeText("", { left: 200, top: 280 });
    appendCalendarField(time, "", "HH:mm:ss");
    const sequence = largeText("0001", {
      left: 200, top: 410, labelDeskSequence: { ...defaultSequence },
    });
    const objects = [text, time, sequence];
    canvas.add(...objects);

    expect(objects.map(capped)).toEqual([true, true, true]);
    const cachingSeen = observeCaching(objects);
    render(canvas);

    const mainCalls = callsOf(canvas.lowerCanvasEl!);
    expect(mainCalls.some(call => call.op === "fillText")).toBe(true);
    expect(imagesOf(mainCalls)).toHaveLength(0);
    const drawn = textOf(mainCalls);
    expect(drawn).toContain("NiimDesk");
    expect(drawn).toContain(time.text);
    expect(drawn).toContain("0001");
    for (const object of objects) {
      expect(cachingSeen.get(object)).toEqual([false]);
      expect(object.objectCaching).toBe(true);
      expect((object as unknown as { _cacheCanvas?: HTMLCanvasElement })._cacheCanvas).toBeUndefined();
    }
  });

  it("draws capped legacy textbox labels natively without changing their cache state", () => {
    const canvas = makeEditor();
    const legacy = new TouchTextbox("Legacy", {
      ...OBJECT_DEFAULTS_TEXT, width: 440, fontSize: 400, left: 200, top: 160,
    });
    canvas.add(legacy);
    expect(capped(legacy)).toBe(true);
    render(canvas);

    const mainCalls = callsOf(canvas.lowerCanvasEl!);
    expect(textOf(mainCalls)).toContain("Legacy");
    expect(imagesOf(mainCalls)).toHaveLength(0);
    expect(legacy.objectCaching).toBe(true);
    expect((legacy as unknown as { _cacheCanvas?: HTMLCanvasElement })._cacheCanvas).toBeUndefined();
  });

  it("keeps the normal cache path below the Fabric limit and restores it as zoom changes", () => {
    const canvas = makeEditor(label(), 0.5);
    const text = largeText("NiimDesk");
    canvas.add(text);

    expect(capped(text)).toBe(false);
    render(canvas);
    const lowCalls = callsOf(canvas.lowerCanvasEl!);
    expect(imagesOf(lowCalls).length).toBeGreaterThan(0);
    expect(lowCalls.some(call => call.op === "fillText")).toBe(false);
    expect(text.objectCaching).toBe(true);
    expect((text as unknown as { _cacheCanvas?: HTMLCanvasElement })._cacheCanvas).toBeTruthy();

    clearCalls();
    canvas.virtualZoom(2);
    expect(capped(text)).toBe(true);
    const highCalls = callsOf(canvas.lowerCanvasEl!);
    expect(highCalls.some(call => call.op === "fillText")).toBe(true);
    expect(imagesOf(highCalls)).toHaveLength(0);
    expect(text.objectCaching).toBe(true);

    clearCalls();
    canvas.virtualZoom(0.5);
    expect(capped(text)).toBe(false);
    const restoredCalls = callsOf(canvas.lowerCanvasEl!);
    expect(imagesOf(restoredCalls).length).toBeGreaterThan(0);
    expect(text.objectCaching).toBe(true);
  });

  it("keeps Fabric's cache path for exports, pending-object thumbnails and detached print scenes", () => {
    const canvas = makeEditor();
    const text = largeText("NiimDesk");
    canvas.add(text);
    render(canvas);

    clearCalls();
    const exported = canvas.toCanvasElement(3);
    const exportCalls = callsOf(exported);
    expect(exportCalls.some(call => call.op === "fillText")).toBe(false);
    expect(imagesOf(exportCalls).length).toBeGreaterThan(0);
    expect(text.objectCaching).toBe(true);
    expect((text as unknown as { _cacheCanvas?: HTMLCanvasElement })._cacheCanvas).toBeTruthy();

    clearCalls();
    const thumbnail = canvas.toCanvasElementWithObjects(3, canvas.getLabelCrop(), []);
    const thumbnailCalls = callsOf(thumbnail);
    expect(thumbnailCalls.some(call => call.op === "fillText")).toBe(false);
    expect(imagesOf(thumbnailCalls).length).toBeGreaterThan(0);
    expect(text.objectCaching).toBe(true);

    const print = new CustomCanvas(undefined, {
      width: label().size.width, height: label().size.height,
      enableRetinaScaling: false, renderOnAddRemove: false,
    });
    canvases.push(print);
    print.setLabelProps(label());
    const printText = largeText("NiimDesk");
    print.add(printText);
    print.setViewportTransform([3, 0, 0, 3, 0, 0]);
    expect(capped(printText)).toBe(true);
    clearCalls();
    print.renderAll();
    const printCalls = callsOf(print.lowerCanvasEl!);
    expect(printCalls.some(call => call.op === "fillText")).toBe(false);
    expect(imagesOf(printCalls).length).toBeGreaterThan(0);
    expect(printText.objectCaching).toBe(true);
    expect((printText as unknown as { _cacheCanvas?: HTMLCanvasElement })._cacheCanvas).toBeTruthy();
  });

  it("keeps required clipPath caches and does not draw clipped text directly", () => {
    const canvas = makeEditor();
    const text = largeText("NiimDesk");
    const clip = new fabric.Rect({
      width: 200, height: 200, left: 0, top: 0,
      originX: "center", originY: "center", fill: "#000000", strokeWidth: 0,
    });
    text.clipPath = clip;
    text.setCoords();
    canvas.add(text);

    expect(text.needsItsOwnCache()).toBe(true);
    expect(capped(text)).toBe(true);
    render(canvas);

    const mainCalls = callsOf(canvas.lowerCanvasEl!);
    expect(imagesOf(mainCalls).length).toBeGreaterThan(0);
    expect(mainCalls.some(call => call.op === "fillText")).toBe(false);
    expect(text.objectCaching).toBe(true);
    expect(text.clipPath).toBe(clip);
    expect((text as unknown as { _cacheCanvas?: HTMLCanvasElement })._cacheCanvas).toBeTruthy();
  });

  it("keeps a capped mixed group's original cache path and leaves all children untouched", () => {
    const canvas = makeEditor();
    const text = largeText("A");
    const rect = new fabric.Rect({
      left: 0, top: 0, width: 60, height: 40,
      originX: "center", originY: "center", fill: "#c83219", strokeWidth: 0,
    });
    const group = new LabelGroup([text, rect], {
      left: 350, top: 280, originX: "center", originY: "center",
    });
    canvas.add(group);

    expect(capped(group)).toBe(true);
    expect(capped(text)).toBe(true);
    const cachingSeen = observeCaching([group, text, rect]);
    render(canvas);

    const mainCalls = callsOf(canvas.lowerCanvasEl!);
    const groupCache = (group as unknown as { _cacheCanvas?: HTMLCanvasElement })._cacheCanvas;
    expect(groupCache).toBeTruthy();
    expect(imagesOf(mainCalls)).toContain(groupCache);
    expect(mainCalls.some(call => call.op === "fillText")).toBe(false);
    expect(callsOf(groupCache!).some(call => call.op === "fillText")).toBe(true);
    expect(callsOf(groupCache!).some(call => call.op === "fill" || call.op === "fillRect")).toBe(true);
    const rectCache = (rect as unknown as { _cacheCanvas?: HTMLCanvasElement })._cacheCanvas;
    expect(rectCache).toBeUndefined();
    expect((text as unknown as { _cacheCanvas?: HTMLCanvasElement })._cacheCanvas).toBeUndefined();
    expect(cachingSeen.get(group)).toEqual([true]);
    expect(cachingSeen.get(text)).toEqual([true]);
    expect(cachingSeen.get(rect)).toEqual([true]);
    expect(group.objectCaching).toBe(true);
    expect(text.objectCaching).toBe(true);
    expect(rect.objectCaching).toBe(true);
  });

  it("keeps a nested mixed group's whole cache path and leaves descendants untouched", () => {
    const canvas = makeEditor();
    const innerText = largeText("Inner");
    const rect = new fabric.Rect({
      left: 0, top: 0, width: 60, height: 40,
      originX: "center", originY: "center", fill: "#c83219", strokeWidth: 0,
    });
    const inner = new LabelGroup([innerText, rect], {
      left: 0, top: 0, originX: "center", originY: "center",
    });
    const outerText = largeText("Outer");
    const outer = new LabelGroup([inner, outerText], {
      left: 350, top: 280, originX: "center", originY: "center",
    });
    canvas.add(outer);

    expect(capped(outer)).toBe(true);
    const cachingSeen = observeCaching([outer, inner, innerText, outerText, rect]);
    render(canvas);

    const mainCalls = callsOf(canvas.lowerCanvasEl!);
    const outerCache = (outer as unknown as { _cacheCanvas?: HTMLCanvasElement })._cacheCanvas;
    expect(outerCache).toBeTruthy();
    expect(imagesOf(mainCalls)).toContain(outerCache);
    expect(mainCalls.some(call => call.op === "fillText")).toBe(false);
    expect(callsOf(outerCache!).some(call => call.op === "fillText")).toBe(true);
    expect(callsOf(outerCache!).some(call => call.op === "fill" || call.op === "fillRect")).toBe(true);
    for (const object of [inner, innerText, outerText, rect]) {
      expect((object as unknown as { _cacheCanvas?: HTMLCanvasElement })._cacheCanvas).toBeUndefined();
      expect(object.objectCaching).toBe(true);
      expect(cachingSeen.get(object)).toEqual([true]);
    }
    expect(outer.objectCaching).toBe(true);
  });

  it("draws capped pure text groups and nested pure text groups natively, then restores caching", () => {
    const canvas = makeEditor();
    const first = largeText("First");
    const second = largeText("Second", { left: 100, top: 100 });
    const inner = new LabelGroup([first], {
      left: 0, top: 0, originX: "center", originY: "center",
    });
    const outer = new LabelGroup([inner, second], {
      left: 350, top: 280, originX: "center", originY: "center",
    });
    canvas.add(outer);

    expect(capped(outer)).toBe(true);
    expect(capped(inner)).toBe(true);
    expect(capped(first)).toBe(true);
    expect(capped(second)).toBe(true);
    const cachingSeen = observeCaching([outer, inner, first, second]);
    render(canvas);

    const mainCalls = callsOf(canvas.lowerCanvasEl!);
    expect(imagesOf(mainCalls)).toHaveLength(0);
    const drawn = textOf(mainCalls);
    expect(drawn).toContain("First");
    expect(drawn).toContain("Second");
    for (const object of [outer, inner, first, second]) {
      expect(cachingSeen.get(object)).toEqual([false]);
      expect(object.objectCaching).toBe(true);
      expect((object as unknown as { _cacheCanvas?: HTMLCanvasElement })._cacheCanvas).toBeUndefined();
    }
  });

  it("keeps a capped pure text group's original cache path when the group adds a composite effect", () => {
    const canvas = makeEditor();
    const text = largeText("Fade");
    const group = new LabelGroup([text], {
      left: 350, top: 280, originX: "center", originY: "center", opacity: 0.5,
    });
    canvas.add(group);

    expect(capped(group)).toBe(true);
    render(canvas);

    const mainCalls = callsOf(canvas.lowerCanvasEl!);
    const groupCache = (group as unknown as { _cacheCanvas?: HTMLCanvasElement })._cacheCanvas;
    expect(groupCache).toBeTruthy();
    expect(imagesOf(mainCalls)).toContain(groupCache);
    expect(mainCalls.some(call => call.op === "fillText")).toBe(false);
    expect((text as unknown as { _cacheCanvas?: HTMLCanvasElement })._cacheCanvas).toBeUndefined();
    expect(group.objectCaching).toBe(true);
    expect(text.objectCaching).toBe(true);
  });

  it("keeps a capped pure text group's original cache path when a descendant uses destination-out", () => {
    const canvas = makeEditor();
    const rect = new fabric.Rect({
      left: 530, top: 230, width: 285, height: 300,
      originX: "center", originY: "center", fill: "black", strokeWidth: 0,
    });
    const first = largeText("大", { left: -170, top: 0 });
    const second = largeText("字", { left: 170, top: 0, globalCompositeOperation: "destination-out" });
    const group = new LabelGroup([first, second], {
      left: 360, top: 230, originX: "center", originY: "center",
    });
    canvas.add(rect, group);

    expect(capped(group)).toBe(true);
    const cachingSeen = observeCaching([group, first, second, rect]);
    render(canvas);

    const mainCalls = callsOf(canvas.lowerCanvasEl!);
    const groupCache = (group as unknown as { _cacheCanvas?: HTMLCanvasElement })._cacheCanvas;
    expect(groupCache).toBeTruthy();
    expect(imagesOf(mainCalls)).toContain(groupCache);
    expect(mainCalls.some(call => call.op === "fillText")).toBe(false);
    const cachedText = textOf(callsOf(groupCache!));
    expect(cachedText).toContain("大");
    expect(cachedText).toContain("字");
    for (const object of [group, first, second, rect]) {
      expect(cachingSeen.get(object)).toEqual([true]);
      expect(object.objectCaching).toBe(true);
    }
    expect((first as unknown as { _cacheCanvas?: HTMLCanvasElement })._cacheCanvas).toBeUndefined();
    expect((second as unknown as { _cacheCanvas?: HTMLCanvasElement })._cacheCanvas).toBeUndefined();
  });

  it("keeps a nested pure text group's whole original path when a deep leaf has special compositing", () => {
    const canvas = makeEditor();
    const deep = largeText("Deep", {
      left: 100, top: 100, globalCompositeOperation: "source-atop",
    });
    const inner = new LabelGroup([deep], {
      left: 0, top: 0, originX: "center", originY: "center",
    });
    const sibling = largeText("Sibling", { left: 100, top: 100 });
    const outer = new LabelGroup([inner, sibling], {
      left: 350, top: 280, originX: "center", originY: "center",
    });
    canvas.add(outer);

    expect(capped(outer)).toBe(true);
    expect(capped(inner)).toBe(true);
    expect(capped(deep)).toBe(true);
    expect(capped(sibling)).toBe(true);
    render(canvas);

    const mainCalls = callsOf(canvas.lowerCanvasEl!);
    const outerCache = (outer as unknown as { _cacheCanvas?: HTMLCanvasElement })._cacheCanvas;
    expect(outerCache).toBeTruthy();
    expect(imagesOf(mainCalls)).toContain(outerCache);
    expect(mainCalls.some(call => call.op === "fillText")).toBe(false);
    const cachedText = textOf(callsOf(outerCache!));
    expect(cachedText).toContain("Deep");
    expect(cachedText).toContain("Sibling");
    for (const object of [outer, inner, deep, sibling]) {
      expect(object.objectCaching).toBe(true);
      if (object !== outer) {
        expect((object as unknown as { _cacheCanvas?: HTMLCanvasElement })._cacheCanvas).toBeUndefined();
      }
    }
  });

  it("keeps an outer pure text group's path when a nested group has special compositing", () => {
    const canvas = makeEditor();
    const leaf = largeText("Leaf", { left: 100, top: 100 });
    const inner = new LabelGroup([leaf], {
      left: 0, top: 0, originX: "center", originY: "center",
      globalCompositeOperation: "xor",
    });
    const sibling = largeText("Sibling", { left: 100, top: 100 });
    const outer = new LabelGroup([inner, sibling], {
      left: 350, top: 280, originX: "center", originY: "center",
    });
    canvas.add(outer);

    expect(capped(outer)).toBe(true);
    render(canvas);

    const mainCalls = callsOf(canvas.lowerCanvasEl!);
    const outerCache = (outer as unknown as { _cacheCanvas?: HTMLCanvasElement })._cacheCanvas;
    expect(outerCache).toBeTruthy();
    expect(imagesOf(mainCalls)).toContain(outerCache);
    expect(mainCalls.some(call => call.op === "fillText")).toBe(false);
    const cachedText = textOf(callsOf(outerCache!));
    expect(cachedText).toContain("Leaf");
    expect(cachedText).toContain("Sibling");
    for (const object of [outer, inner, leaf, sibling]) {
      expect(object.objectCaching).toBe(true);
    }
    expect((inner as unknown as { _cacheCanvas?: HTMLCanvasElement })._cacheCanvas).toBeUndefined();
    expect((leaf as unknown as { _cacheCanvas?: HTMLCanvasElement })._cacheCanvas).toBeUndefined();
    expect((sibling as unknown as { _cacheCanvas?: HTMLCanvasElement })._cacheCanvas).toBeUndefined();
  });

  it("keeps standalone capped text on its original cache path for special compositing state", () => {
    const variants: Array<[string, (text: TextboxExt) => void]> = [
      ["composite", text => { text.globalCompositeOperation = "multiply"; }],
      ["opacity", text => { text.opacity = 0.5; }],
      ["shadow", text => { text.shadow = new fabric.Shadow({ color: "black", blur: 4, offsetX: 2, offsetY: 2 }); }],
    ];
    for (const [name, apply] of variants) {
      const canvas = makeEditor();
      const text = largeText(`Keep ${name}`);
      apply(text);
      canvas.add(text);

      expect(capped(text)).toBe(true);
      render(canvas);

      const mainCalls = callsOf(canvas.lowerCanvasEl!);
      const cache = (text as unknown as { _cacheCanvas?: HTMLCanvasElement })._cacheCanvas;
      expect(cache, name).toBeTruthy();
      expect(imagesOf(mainCalls)).toContain(cache);
      expect(mainCalls.some(call => call.op === "fillText")).toBe(false);
      expect(text.objectCaching).toBe(true);
    }
  });

  it("keeps a clipped group's required parent cache", () => {
    const canvas = makeEditor();
    const text = largeText("A");
    const clip = new fabric.Rect({
      width: 300, height: 300, left: 0, top: 0,
      originX: "center", originY: "center", fill: "#000000", strokeWidth: 0,
    });
    const group = new LabelGroup([text], {
      left: 350, top: 280, originX: "center", originY: "center", clipPath: clip,
    });
    canvas.add(group);

    expect(group.needsItsOwnCache()).toBe(true);
    expect(capped(group)).toBe(true);
    render(canvas);

    const mainCalls = callsOf(canvas.lowerCanvasEl!);
    expect(imagesOf(mainCalls).length).toBeGreaterThan(0);
    expect(mainCalls.some(call => call.op === "fillText")).toBe(false);
    expect(group.objectCaching).toBe(true);
    expect(text.objectCaching).toBe(true);
    expect(group.clipPath).toBe(clip);
    expect((group as unknown as { _cacheCanvas?: HTMLCanvasElement })._cacheCanvas).toBeTruthy();
  });

  it("keeps reverse, rotation, fill and editability state while drawing text directly", () => {
    const canvas = makeEditor();
    const text = largeText("NiimDesk", { angle: 30, labelDeskReverse: true });
    canvas.add(text);
    expect(capped(text)).toBe(true);
    render(canvas);

    const fills = callsOf(canvas.lowerCanvasEl!).filter(call => call.op === "fillText");
    expect(fills.length).toBeGreaterThan(0);
    expect(fills.every(call => call.fillStyle === "white")).toBe(true);
    expect(Math.abs(fills[0].matrix[1])).toBeGreaterThan(0.1);
    expect(text.angle).toBe(30);
    expect(text.labelDeskReverse).toBe(true);
    expect(text.fill).toBe("black");
    expect(text.editable).toBe(true);
    expect(text.text).toBe("NiimDesk");
    expect(text.objectCaching).toBe(true);
  });

  it("keeps saved JSON and library bytes byte-for-byte identical after high-DPI display", () => {
    const canvas = makeEditor();
    const text = largeText("NiimDesk", { left: 200, top: 130, angle: 12, labelDeskReverse: true });
    const time = largeText("", { left: 200, top: 270 });
    appendCalendarField(time, "", "HH:mm:ss");
    const sequence = largeText("0001", {
      left: 200, top: 410, labelDeskSequence: { ...defaultSequence },
    });
    const objects = [text, time, sequence];
    canvas.add(...objects);
    expect(objects.map(capped)).toEqual([true, true, true]);

    const beforeCanvas = CanvasUtils.serializeCanvas(canvas);
    const beforeFile = FileUtils.serializeLabelTemplate(template(beforeCanvas));
    const beforeBytes = new TextEncoder().encode(beforeFile.json);
    const beforeLibrary = libraryRaw(beforeCanvas);
    expect(beforeBytes.length).toBe(beforeFile.file.size);
    expect(FileUtils.assertExportedLabelWithinFileLimit(template(beforeCanvas))).toBe(beforeFile.file.size);

    render(canvas);
    const mainCalls = callsOf(canvas.lowerCanvasEl!);
    expect(mainCalls.some(call => call.op === "fillText")).toBe(true);
    expect(imagesOf(mainCalls)).toHaveLength(0);

    const afterCanvas = CanvasUtils.serializeCanvas(canvas);
    const afterFile = FileUtils.serializeLabelTemplate(template(afterCanvas));
    const afterBytes = new TextEncoder().encode(afterFile.json);
    const afterLibrary = libraryRaw(afterCanvas);

    expect(afterFile.json).toBe(beforeFile.json);
    expect(afterFile.file.size).toBe(beforeFile.file.size);
    expect(Array.from(afterBytes)).toEqual(Array.from(beforeBytes));
    expect(afterLibrary).toBe(beforeLibrary);
    expect(Array.from(new TextEncoder().encode(afterLibrary)))
      .toEqual(Array.from(new TextEncoder().encode(beforeLibrary)));
    expect(JSON.parse(afterFile.json).canvas.objects).toHaveLength(3);
    for (const forbidden of [
      "data:image", "_cacheCanvas", "objectCaching", "ownCaching", "zoomX", "zoomY",
      "cacheTranslation", "dirty", "isEditing", "selectionStart", "selectionEnd",
    ]) {
      expect(afterLibrary).not.toContain(forbidden);
      expect(afterFile.json).not.toContain(forbidden);
    }
  });

  it("restores both text caching and image tone state when cache measurement throws", () => {
    const canvas = makeEditor();
    const element = {
      src: "data:image/png;base64,AA==", naturalWidth: 10, naturalHeight: 5,
      width: 10, height: 5,
    } as unknown as HTMLImageElement;
    const image = new fabric.FabricImage(element, { width: 10, height: 5, left: 40, top: 40 });
    writeImageToneSettings(image, { contrast: 0, threshold: 128, dither: "none" });
    const internals = image as unknown as {
      _element?: unknown;
      _filterScalingX?: number;
      _filterScalingY?: number;
    };
    const originalElement = internals._element;
    const originalScalingX = internals._filterScalingX;
    const originalScalingY = internals._filterScalingY;
    const first = largeText("First");
    const failing = largeText("Failing");
    canvas.add(image, first, failing);
    expect(capped(first)).toBe(true);
    vi.spyOn(failing, "_getCacheCanvasDimensions").mockImplementation(() => {
      throw new Error("cache measurement failed");
    });

    expect(() => render(canvas)).toThrow("cache measurement failed");
    expect(first.objectCaching).toBe(true);
    expect(failing.objectCaching).toBe(true);
    expect((first as unknown as { _cacheCanvas?: HTMLCanvasElement })._cacheCanvas).toBeUndefined();
    expect(internals._element).toBe(originalElement);
    expect(internals._filterScalingX).toBe(originalScalingX);
    expect(internals._filterScalingY).toBe(originalScalingY);
  });
});
