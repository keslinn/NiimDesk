// @vitest-environment happy-dom
import { afterEach, beforeEach, expect, it, vi } from "vitest";
import { cache, Canvas, Group, Point, Textbox } from "fabric";
import { configureFabric } from "$/defaults";
import { CustomCanvas } from "$/fabric-object/custom_canvas";
import Barcode from "$/fabric-object/barcode";
import type QRCode from "$/fabric-object/qrcode";
import { TextboxExt } from "$/fabric-object/textbox-ext";
import { appendCalendarField, appendColumnField, preprocessString, savedColumnDecisions, rememberTextColumnBindings, rememberCanvasColumnBindings, canvasPreprocess, setFieldExpansion, textFieldParts } from "./canvas_preprocess";
import { readCalendarFields, remapCalendarClone } from "./calendar_fields";
import { encodeBarcode } from "./barcode";
import { renderPrintCanvas } from "$/printer";
import type { FabricJson, LabelProps } from "$/types";
import { rotateFlipCanvas } from "$/utils/label_content_rotation";
import { rotateFlipLabelProps } from "$/utils/label_geometry";
import { InlineColumnHistory } from "./column_binding_history";
import { CanvasUtils } from "./canvas_utils";
import { fabricObjectValidationError, MAX_FABRIC_NESTING } from "./import_safety";
import { FileUtils } from "./file_utils";
import { buildBatchPrintRows, parseBatchCsv, validateBatchForCanvas } from "./batch_data";

const label = { size: { width: 320, height: 160 }, dpmm: 8, printDirection: "top" } as const;
const template = {
  version: "7.4.0",
  objects: [
    { type: "Textbox", text: "{物料号}", width: 100 },
    { type: "Group", left: 160, top: 80, objects: [
      { type: "Textbox", text: "{item}", width: 70, fontAutoSize: true },
      { type: "Group", objects: [
        { type: "Barcode", encoding: "CODE128B", text: "{物料号}", height: 30 },
        { type: "QRCode", text: "{item}/{物料号}", size: 40 },
      ] },
    ] },
  ],
} as unknown as FabricJson;

// Fabric measures at CACHE_FONT_SIZE (400) and scales by fontSize. Before the
// packaged CJK face is available every character occupies the narrow fallback
// width; afterwards a CJK grapheme is one em and a digit is 13.16/23 em, which
// matches the "库温≤25℃" width observed in the browser (118.3 at 23 px).
let faceLoaded = false;
const measureWidth = (text: string) => {
  let width = 0;
  for (const character of text) {
    const cjk = /[\u2e80-\u9fff\u3000-\u303f\uff00-\uffef≤℃]/u.test(character);
    width += !faceLoaded ? 8 : cjk ? 400 : /[0-9]/.test(character) ? 229 : 8;
  }
  return width;
};
const useLoadedMetrics = () => {
  faceLoaded = true;
  cache.charWidthsCache.clear();
};
// A real FontFaceSet only resolves the requested characters once the loaded
// metrics become measurable. Restore whatever happy-dom provided afterwards.
const useLoadedFontFace = () => {
  const previous = Object.getOwnPropertyDescriptor(document, "fonts");
  Object.defineProperty(document, "fonts", {
    configurable: true,
    value: {
      check: () => faceLoaded,
      load: async () => {
        useLoadedMetrics();
        return [];
      },
    },
  });
  return () => {
    if (previous) Object.defineProperty(document, "fonts", previous);
    else Reflect.deleteProperty(document, "fonts");
  };
};

beforeEach(() => {
  faceLoaded = false;
  cache.charWidthsCache.clear();
  configureFabric();
  vi.stubGlobal("ImageData", class {
    constructor(readonly data: Uint8ClampedArray, readonly width: number, readonly height: number) {}
  });
  vi.spyOn(HTMLCanvasElement.prototype, "getContext").mockImplementation(function (this: HTMLCanvasElement) {
    return new Proxy({
      canvas: this,
      measureText: (s: string) => ({ width: measureWidth(s), actualBoundingBoxAscent: 9, actualBoundingBoxDescent: 1 }),
      getImageData: () => new ImageData(new Uint8ClampedArray(this.width * this.height * 4), this.width, this.height),
    }, { get: (context, key) => Reflect.get(context, key) ?? (() => {}) }) as unknown as CanvasRenderingContext2D;
  });
});

afterEach(() => { vi.restoreAllMocks(); vi.unstubAllGlobals(); });

it("preserves vertical grapheme and style offsets across soft wraps, blank columns and a clone", async () => {
  const box = new TextboxExt("资产A12\n\n仓，甲。", { width: 230, fontSize: 24, angle: 30,
    styles: { 0: { 3: { fill: "red" } }, 2: { 1: { fill: "navy" } } } });
  const original = box.toObject();
  box.setVerticalText(true);
  expect(box.textLines).toEqual(["资产A12", "", "仓，甲。"]);
  expect(box.height).toBe(120);
  box.setAutoHeight(false);
  box.set("labelDeskColumnHeight", 72);
  expect(box.textLines).toEqual(["资产A", "12", "", "仓，甲", "。"]);
  expect(box.get2DCursorLocation(3)).toEqual({ lineIndex: 1, charIndex: 0 });
  expect(box.get2DCursorLocation(7)).toEqual({ lineIndex: 3, charIndex: 0 });
  expect(box.get2DCursorLocation(8, true)).toEqual({ lineIndex: 2, charIndex: 1 });
  expect(box.getValueOfPropertyAt(1, 0, "fill")).toBe("red");
  expect(box.getValueOfPropertyAt(3, 1, "fill")).toBe("navy");
  const clone = await box.clone();
  expect(clone.toObject()).toEqual(box.toObject());
  clone.setVerticalText(false);
  expect(clone.toObject()).toEqual({ ...original, labelDeskSavedColumnHeight: 72 });
  clone.setVerticalText(true);
  expect(clone.toObject()).toEqual(box.toObject());
});

it.each([0, 12])("finishes a constrained multi-column fit in one edit after cloning (skew %i)", async skewY => {
  const box = new TextboxExt("资产A12\n仓库B34\n设备C56", {
    width: 150, fontSize: 32, angle: 45, skewY, strokeWidth: 1, strokeUniform: true, lineHeight: 1,
  });
  box.setVerticalText(true);
  box.fitFontToBounds(180, 288);
  expect(box.fontSize).toBeLessThan(32);
  expect(box.scaleY).toBe(1);
  box.setCoords();
  expect(box.getBoundingRect().width).toBeLessThanOrEqual(180 + 1e-6);
  expect(box.textLines.join("")).toBe("资产A12仓库B34设备C56");
  const first = box.toObject();
  box.fitFontToBounds(180, 288);
  expect(box.toObject()).toEqual(first);
  const clone = await box.clone();
  clone.fitFontToBounds(180, 288);
  expect(clone.toObject()).toEqual(first);
});

it("measures each automatic vertical field from its resolved text without sharing the previous row's height", async () => {
  const box = new TextboxExt("组{部门}\nA", { left: 92, top: 14, originY: "top", angle: 30,
    fontSize: 18, width: 118, labelDeskCsvBindings: "+", labelDeskAutoWidth: false, splitByGrapheme: true });
  box.setVerticalText(true);
  const doc = { version: "7.4.0", objects: [box.toObject()] } as unknown as FabricJson;
  const output: unknown[] = [];
  const rasterize = CustomCanvas.prototype.toCanvasElement;
  vi.spyOn(CustomCanvas.prototype, "toCanvasElement").mockImplementation(function (this: CustomCanvas, ...args) {
    const row = this.item(0) as TextboxExt;
    output.push([row.textLines, row.height, row.fontSize, row.top, row.angle, row.autoHeight]);
    return rasterize.apply(this, args);
  });
  for (const 部门 of ["财务部", "财务部档案", "财务部"]) await renderPrintCanvas(doc, label, { variables: { 部门 } });
  expect(output).toEqual([
    [["组财务部", "A"], 72, 18, 14, 30, true],
    [["组财务部档案", "A"], 108, 18, 14, 30, true],
    [["组财务部", "A"], 72, 18, 14, 30, true],
  ]);
  expect(box.text).toBe("组{部门}\nA");
  expect(box.height).toBe(90);
});

it("fits each vertical variable row to its column without carrying size or text to the next row", async () => {
  const doc = { version: "7.4.0", objects: [
    { type: "Textbox", text: "资产{sku}", labelDeskCsvBindings: "+", width: 180, left: 160, top: 80,
      labelDeskColumnHeight: 130, fontSize: 18, fontAutoSize: true },
  ] } as unknown as FabricJson;
  const output: [string[], number, number][] = [];
  const rasterize = CustomCanvas.prototype.toCanvasElement;
  vi.spyOn(CustomCanvas.prototype, "toCanvasElement").mockImplementation(function (this: CustomCanvas, ...args) {
    const box = this.item(0) as TextboxExt;
    output.push([box.textLines, box.fontSize, box.height]);
    return rasterize.apply(this, args);
  });
  for (const sku of ["AB12345678", "M03"]) await renderPrintCanvas(doc, label, { variables: { sku } });
  expect(output).toEqual([[["资产AB12345678"], 10, 130], [["资产M03"], 18, 130]]);
});

it("floors only newly enabled underlines after fitting without changing legacy decorations", () => {
  const ctx = document.createElement("canvas").getContext("2d")!;
  const box = new TextboxExt("资产A", { fontSize: 24, underline: true, textDecorationThickness: 50 });
  const thickness: number[] = [];
  vi.spyOn(Textbox.prototype, "_renderTextDecoration").mockImplementation(function (this: Textbox) {
    thickness.push(this.textDecorationThickness);
  });
  box.set("fontSize", 10);
  box._renderTextDecoration(ctx, "underline");
  expect(box.toObject()).not.toHaveProperty("labelDeskMinUnderline");
  box.set("labelDeskMinUnderline", true);
  box._renderTextDecoration(ctx, "underline");
  box._renderTextDecoration(ctx, "linethrough");
  box.set("fontSize", 36);
  box._renderTextDecoration(ctx, "underline");
  expect(thickness).toEqual([50, 125, 50, 50]);
  expect(box.toObject()).toMatchObject({ textDecorationThickness: 50, labelDeskMinUnderline: true });
});

it("reverses only the paint pass, even if drawing a styled glyph fails", () => {
  const box = new TextboxExt("资产A", { fill: "red", backgroundColor: "ivory", underline: true,
    styles: { 0: { 1: { fill: "navy", textBackgroundColor: "yellow", fontSize: 18 } } } });
  box.set("labelDeskReverse", true);
  const before = box.toObject();
  const saved = box.styles;
  vi.spyOn(box, "_render").mockImplementation(() => {
    expect(box.backgroundColor).toBe("black");
    expect(box.getCompleteStyleDeclaration(0, 1)).toMatchObject({
      fill: "white", textBackgroundColor: "", textDecorationColor: "white", underline: true, fontSize: 18,
    });
    throw new Error("paint failed");
  });
  const ctx = document.createElement("canvas").getContext("2d")!;
  expect(() => box.drawObject(ctx, false, {})).toThrow("paint failed");
  expect(box.styles).toBe(saved);
  expect(box.toObject()).toEqual(before);
  box.set("labelDeskReverse", false);
  expect(box.getValueOfPropertyAt(0, 1, "fill")).toBe("navy");
  expect(box.toObject()).not.toHaveProperty("labelDeskReverse");
});

it("preserves reversed, underlined CJK text in each print clone without styling its neighbour", async () => {
  const doc = { version: "7.4.0", objects: [
    { type: "Textbox", text: "资产{sku}", labelDeskCsvBindings: "+", width: 180, left: 120, top: 45,
      fontSize: 24, underline: true, labelDeskReverse: true, fill: "red" },
    { type: "Textbox", text: "OK", width: 100, left: 120, top: 120, fontSize: 18 },
  ] } as unknown as FabricJson;
  const output: string[] = [];
  const rasterize = CustomCanvas.prototype.toCanvasElement;
  vi.spyOn(CustomCanvas.prototype, "toCanvasElement").mockImplementation(function (this: CustomCanvas, ...args) {
    const [variable, plain] = this.getObjects() as TextboxExt[];
    expect(variable).toMatchObject({ underline: true, labelDeskReverse: true, fill: "red" });
    expect(plain.underline).toBe(false);
    expect(plain.labelDeskReverse).toBeUndefined();
    output.push(variable.text);
    return rasterize.apply(this, args);
  });
  for (const sku of ["M01", "M03"]) await renderPrintCanvas(doc, label, { variables: { sku } });
  expect(output).toEqual(["资产M01", "资产M03"]);
});

it.each(["left", "center", "right"] as const)("anchors %s CSV text across rows without changing the template", async textAlign => {
  useLoadedMetrics();
  const doc = { version: "7.4.0", objects: [
    { type: "Textbox", text: "{条码}", labelDeskCsvBindings: "+", textAlign,
      originX: textAlign === "center" ? "left" : "center", originY: "center",
      width: 68, fontSize: 24, left: textAlign === "center" ? 126 : 160, top: 80, strokeWidth: 0 },
  ] } as unknown as FabricJson;
  const original = JSON.stringify(doc);
  const rows = ["2000010000012", "01"];
  const seen: string[] = [];
  const rasterize = CustomCanvas.prototype.toCanvasElement;
  vi.spyOn(CustomCanvas.prototype, "toCanvasElement").mockImplementation(function (this: CustomCanvas, ...args) {
    const box = this.item(0) as TextboxExt;
    seen.push(box.text);
    expect(box.textAlign).toBe(textAlign);
    expect(box.getPositionByOrigin(textAlign, "center").x).toBeCloseTo({ left: 126, center: 160, right: 194 }[textAlign]);
    expect(box.width).toBeCloseTo(box.text === rows[0] ? 13 * 229 * 24 / 400 : 68);
    expect(box.fontSize).toBe(24);
    return rasterize.apply(this, args);
  });
  for (const value of rows) await renderPrintCanvas(doc, label, { variables: { 条码: value } });
  expect(seen).toEqual(rows);
  expect(JSON.stringify(doc)).toBe(original);
});

it("renders partial ordinary, date and batch text crossing the paper edge without dropping them", async () => {
  useLoadedMetrics();
  const source = new Canvas();
  let doc: FabricJson;
  try {
    const ordinary = new TextboxExt("1234567890", {
      labelDeskAutoWidth: true, splitByGrapheme: true, textAlign: "left",
      originX: "left", originY: "top", left: 250, top: 20, width: 140, height: 24, fontSize: 24,
    });
    const date = new TextboxExt("", {
      originX: "left", originY: "top", left: 270, top: 50, width: 120, height: 24, fontSize: 24, textAlign: "left",
    });
    appendCalendarField(date, "", "YYYY-MM-DD");
    const field = new TextboxExt("", {
      labelDeskAutoWidth: true, splitByGrapheme: true, textAlign: "left",
      originX: "left", originY: "top", left: 300, top: 80, width: 80, height: 24, fontSize: 24,
    });
    appendColumnField(field, "条码");
    source.add(ordinary, date, field);
    doc = CanvasUtils.serializeCanvas(source);
  } finally {
    await source.dispose();
  }
  let seen: string[] = [];
  const rasterize = CustomCanvas.prototype.toCanvasElement;
  vi.spyOn(CustomCanvas.prototype, "toCanvasElement").mockImplementation(function (this: CustomCanvas, ...args) {
    const boxes = this.getObjects() as TextboxExt[];
    expect(boxes).toHaveLength(3);
    seen = boxes.map(box => box.text);
    const ordinaryRect = boxes[0].getBoundingRect();
    expect(ordinaryRect.left + ordinaryRect.width).toBeGreaterThan(320);
    expect(boxes[1].text).toMatch(/^\d{4}-\d{2}-\d{2}$/);
    expect(boxes[2].text).toBe("M01-2000010000012");
    expect(boxes[2].labelDeskAutoWidth).toBe(true);
    return rasterize.apply(this, args);
  });
  await renderPrintCanvas(doc, label, { variables: { 条码: "M01-2000010000012" } });
  expect(seen[0]).toBe("1234567890");
  expect(seen[1]).toMatch(/^\d{4}-\d{2}-\d{2}$/);
  expect(seen[2]).toBe("M01-2000010000012");
});

it("expands an auto-width CSV field at its authored anchor with rotation and scale", async () => {
  useLoadedMetrics();
  const canvas = new Canvas();
  try {
    const box = new TextboxExt("", {
      labelDeskAutoWidth: true, splitByGrapheme: true, textAlign: "left",
      originX: "center", originY: "top", left: 140, top: 40, angle: 25,
      scaleX: 1.2, scaleY: 0.8, fontSize: 24, strokeWidth: 0,
    });
    appendColumnField(box, "条码");
    canvas.add(box);
    const before = box.getPositionByOrigin("left", "top");
    const sourceWidth = box.width;
    canvasPreprocess(canvas, { 条码: "2000010000012" });
    expect(box.text).toBe("2000010000012");
    expect(box.labelDeskAutoWidth).toBe(true);
    expect(box.width).toBeGreaterThan(sourceWidth);
    expect(box.getPositionByOrigin("left", "top").x).toBeCloseTo(before.x, 6);
    expect(box.getPositionByOrigin("left", "top").y).toBeCloseTo(before.y, 6);
    expect(box.angle).toBe(25);
    expect([box.scaleX, box.scaleY]).toEqual([1.2, 0.8]);
  } finally {
    await canvas.dispose();
  }
});

it("leaves date-only text on its existing origin even when the row contains CSV data", async () => {
  useLoadedMetrics();
  const canvas = new Canvas();
  try {
    const date = new TextboxExt("{dt}", { left: 110, originX: "center", width: 40, textAlign: "left", fontSize: 24 });
    canvas.add(date);
    canvasPreprocess(canvas, { sku: "01" }, () => "20261227");
    expect(date.text).toBe("20261227");
    expect(date.width).toBeGreaterThan(40);
    expect(date.left).toBe(110);
  } finally {
    await canvas.dispose();
  }
});

it("keeps a rotated grouped field against its fixed neighbour, including a horizontal flip", async () => {
  useLoadedMetrics();
  const canvas = new Canvas();
  try {
    const fixed = new TextboxExt("货号", { left: 45, width: 60, fontSize: 24 });
    const field = new TextboxExt("", { left: 135, width: 68, fontSize: 24, textAlign: "right", flipX: true, scaleX: 1.2 });
    appendColumnField(field, "条码");
    canvas.add(new Group([fixed, field], { angle: 30, left: 160, top: 80 }));
    // The parent layout changes the group's local origin. Compare the actual
    // print transform, not the cached corners used by editor controls.
    const rightEdge = () => new Point(field.width / 2, 0).transform(field.calcTransformMatrix());
    const edge = rightEdge();
    const neighbour = fixed.getCenterPoint();
    canvasPreprocess(canvas, { 条码: "2000010000012" });
    expect(field.width).toBeGreaterThan(150);
    expect(rightEdge().distanceFrom(edge)).toBeCloseTo(0);
    expect(fixed.getCenterPoint().distanceFrom(neighbour)).toBeCloseTo(0);
  } finally {
    await canvas.dispose();
  }
});

it("renders each selected row into the loaded text, barcode and QR objects before rasterization", async () => {
  const original = JSON.stringify(template);
  const batch = validateBatchForCanvas(parseBatchCsv("item,物料号\nPen,A1\nBox,B234"), template);
  expect(batch.errors).toEqual([]);
  const output: string[][] = [];
  const rasterize = CustomCanvas.prototype.toCanvasElement;
  vi.spyOn(CustomCanvas.prototype, "toCanvasElement").mockImplementation(function (this: CustomCanvas, ...args) {
    const [top, outer] = this.getObjects() as [TextboxExt, Group];
    const [innerText, inner] = outer.getObjects() as [TextboxExt, Group];
    const [barcode, qr] = inner.getObjects() as [Barcode, QRCode];
    output.push([top.text, innerText.text, barcode.text, qr.text]);
    return rasterize.apply(this, args);
  });
  for (const row of buildBatchPrintRows(batch, 1, 2, 1)) {
    await renderPrintCanvas(template, label, { variables: row.values });
  }
  expect(output).toEqual([["A1", "Pen", "A1", "Pen/A1"], ["B234", "Box", "B234", "Box/B234"]]);
  expect(JSON.stringify(template)).toBe(original);
});

it("waits for the substituted text glyphs before rasterizing the print page", async () => {
  const order: string[] = [];
  const ensure = vi.spyOn(CanvasUtils, "ensureCanvasFonts").mockImplementation(async (canvas, overrides) => {
    const box = canvas.getObjects()[0] as TextboxExt | undefined;
    order.push(`fonts:${box && (overrides?.get(box) ?? box.text)}`);
  });
  const rasterize = CustomCanvas.prototype.toCanvasElement;
  vi.spyOn(CustomCanvas.prototype, "toCanvasElement").mockImplementation(function (this: CustomCanvas, ...args) {
    order.push("raster");
    return rasterize.apply(this, args);
  });
  const textTemplate = {
    version: "7.4.0",
    objects: [{ type: "Textbox", text: "{name}", width: 120, height: 30, fontSize: 20 }],
  } as unknown as FabricJson;
  try {
    await renderPrintCanvas(textTemplate, { ...label, size: { width: 240, height: 96 } },
      { variables: { name: "物料编号库存" } });
  } finally {
    ensure.mockRestore();
  }
  expect(order[0]).toBe("fonts:物料编号库存");
  expect(order[1]).toBe("raster");
});

it("preloads substituted glyphs before the first text layout and fits once", async () => {
  const textTemplate = {
    version: "7.4.0",
    objects: [{
      type: "Textbox", text: "{item}", width: 114, fontSize: 23, fontAutoSize: true,
      fontFamily: "Noto Sans Variable",
    }],
  } as unknown as FabricJson;
  const paper = { ...label, size: { width: 400, height: 112 } };
  const prepared: { text: string; size: number; override?: string; loaded: boolean }[] = [];
  const fits: { text: string; before: number; after: number; loaded: boolean }[] = [];
  const layouts: { text: string; size: number; width: number; height: number; left: number; top: number }[] = [];
  const rasterize = CustomCanvas.prototype.toCanvasElement;
  vi.spyOn(CustomCanvas.prototype, "toCanvasElement").mockImplementation(function (this: CustomCanvas, ...args) {
    const box = this.getObjects()[0] as TextboxExt;
    layouts.push({ text: box.text, size: box.fontSize, width: box.width, height: box.height, left: box.left, top: box.top });
    return rasterize.apply(this, args);
  });
  const ensure = CanvasUtils.ensureCanvasFonts.bind(CanvasUtils);
  vi.spyOn(CanvasUtils, "ensureCanvasFonts").mockImplementation(async (canvas, overrides) => {
    const box = canvas.getObjects()[0] as TextboxExt;
    prepared.push({ text: box.text, size: box.fontSize, override: overrides?.get(box), loaded: faceLoaded });
    return ensure(canvas, overrides);
  });
  const shrink = TextboxExt.prototype.setAndShrinkText;
  vi.spyOn(TextboxExt.prototype, "setAndShrinkText").mockImplementation(function (this: TextboxExt, text, width, maxLines) {
    const loaded = faceLoaded;
    const before = this.fontSize;
    const result = shrink.call(this, text, width, maxLines);
    fits.push({ text, before, after: this.fontSize, loaded });
    return result;
  });
  const restore = useLoadedFontFace();
  try {
    // Cold: the packaged CJK face is not measurable when the scene is created.
    await renderPrintCanvas(textTemplate, paper, { variables: { item: "库温≤25℃" } });
    // Warm control: the same face is already measurable before the scene exists.
    useLoadedMetrics();
    await renderPrintCanvas(textTemplate, paper, { variables: { item: "库温≤25℃" } });
  } finally {
    restore();
  }
  // The row is only a sample for the font request; the source frame keeps its
  // placeholder and authored size until the actual preprocess pass.
  expect(prepared).toEqual([
    { text: "{item}", size: 23, override: "库温≤25℃", loaded: false },
    { text: "{item}", size: 23, override: "库温≤25℃", loaded: true },
  ]);
  // Exactly one fit per scene, and both scenes fit with the real face.
  expect(fits.map(fit => [fit.text, fit.before, fit.after, fit.loaded])).toEqual([
    ["库温≤25℃", 23, 22, true],
    ["库温≤25℃", 23, 22, true],
  ]);
  // The cold scene ends in the same frame as the warm one: no fallback layout
  // leaks into the replacement box, alignment or cached bounds.
  expect(layouts).toHaveLength(2);
  expect(layouts[0]).toEqual(layouts[1]);
});

it("keeps replacement styles and group bounds when the row fits with preloaded metrics", async () => {
  const grouped = {
    version: "7.4.0",
    objects: [{
      type: "Group", left: 8, top: 8, objects: [{
        type: "Textbox", text: "{item}", width: 114, fontSize: 23, fontAutoSize: true,
        styles: { 0: { 0: { fontWeight: "bold" } } },
      }],
    }],
  } as unknown as FabricJson;
  const rasterize = CustomCanvas.prototype.toCanvasElement;
  let snapshot: { text: string; size: number; bold: boolean; groupWidth: number } | undefined;
  vi.spyOn(CustomCanvas.prototype, "toCanvasElement").mockImplementation(function (this: CustomCanvas, ...args) {
    const group = this.getObjects()[0] as Group;
    const box = group.getObjects()[0] as TextboxExt;
    snapshot = { text: box.text, size: box.fontSize,
      bold: box.styles[0]?.[0]?.fontWeight === "bold", groupWidth: group.width };
    return rasterize.apply(this, args);
  });
  const restore = useLoadedFontFace();
  try {
    await renderPrintCanvas(grouped, { ...label, size: { width: 400, height: 112 } },
      { variables: { item: "库温≤25℃" } });
  } finally {
    restore();
  }
  expect(snapshot?.text).toBe("库温≤25℃");
  expect(snapshot?.bold).toBe(true);
  expect(snapshot?.size).toBe(22);
  expect(snapshot?.groupWidth).toBeLessThan(120);
});

it("checks the substituted barcode against the actual paper and inner print offset", async () => {
  const canvas = { version: "7", objects: [{ type: "Barcode", encoding: "ITF", text: "{sku}",
    originX: "left", originY: "top", left: 8, top: 16, height: 64, scaleFactor: 2 }] } as unknown as FabricJson;
  const paper = { ...label, size: { width: 240, height: 96 } };
  const long = { variables: { sku: "12345678901231" } };
  const short = { variables: { sku: "001234" } };
  await expect(renderPrintCanvas(canvas, paper, long)).rejects.toThrow(/纸边|label edge/);
  await renderPrintCanvas(canvas, paper, short);
  await renderPrintCanvas(canvas, { ...paper, size: { width: 704, height: 96 } }, long);
  await expect(renderPrintCanvas(canvas, { ...paper, offset: { offsetType: "inner", x: 132, y: 0 } }, short))
    .rejects.toThrow(/纸边|label edge/);
});

it("requires the full barcode pattern when only part of the final pixel row survives", () => {
  const code = new Barcode({ encoding: "ITF14", text: "1234567890123", height: 64, scaleFactor: 2,
    originX: "left", originY: "top", left: 32, top: 94.8, strokeWidth: 1 });
  const range = code.printScanRange(0, 0, 704, 96)!;
  expect(range.clipped).toBe(true);
  const raster = { width: 704, height: 96, data: new Uint8ClampedArray(704 * 96 * 4).fill(255) };
  const matches = () => code.hasPrintedScan(raster, range.low, range.high, 0, 0, raster, () => false);
  expect(matches()).toBe(false);
  const encoded = encodeBarcode(code.text, code.encoding);
  if (!("bandcode" in encoded)) throw new Error("Invalid ITF14 fixture");
  const bits = encoded.bandcode;
  const row = 95 * raster.width;
  for (let i = 0; i < bits.length; i++) {
    const pixel = (row + 33 + 2 * i) * 4;
    if (bits[i] === "1") raster.data.fill(0, pixel, pixel + 8);
  }
  expect(matches()).toBe(true);
  // Removing a narrow bar leaves plenty of ink but loses part of the payload.
  raster.data.fill(255, (row + 33) * 4, (row + 35) * 4);
  expect(matches()).toBe(false);
});

it.each([
  { center: 340.25, firstPixel: 205, vertical: false },
  { center: 340.25, firstPixel: 205, vertical: true },
  { center: 135.020, firstPixel: 0, vertical: false },
  { center: 135.022, firstPixel: 0, vertical: false },
])("checks the actual tilted ITF14 strip at center $center (vertical: $vertical)", ({ center, firstPixel, vertical }) => {
  // The two paper-corner captures have identical pixels, but their ideal
  // start edges lie on opposite sides of the paper. Only the last row decodes.
  const code = new Barcode({ encoding: "ITF14", text: "1234567890123", height: 64, scaleFactor: 2,
    originX: "center", originY: "center", left: vertical ? 96 - 124.69785373161169 : center,
    top: vertical ? center : 124.69785373161169, angle: vertical ? 89 : -1 });
  const width = vertical ? 96 : 704;
  const height = vertical ? 704 : 96;
  const range = code.printScanRange(0, 0, width, height)!;
  expect(range.clipped).toBe(true);
  const raster = { width, height, data: new Uint8ClampedArray(width * height * 4).fill(255) };
  const encoded = encodeBarcode(code.text, code.encoding);
  if (!("bandcode" in encoded)) throw new Error("Invalid ITF14 fixture");
  const index = (pixel: number) => 4 * (vertical ? pixel * width : 95 * width + pixel);
  for (let pixel = 0; pixel < encoded.bandcode.length * 2; pixel++) {
    if (encoded.bandcode[Math.floor(pixel / 2)] === "1") raster.data[index(firstPixel + pixel)] = 0;
  }
  const uncut = raster.data.slice();
  const uncutInk = (x: number, y: number) => x >= 0 && x < width && y >= 0 && y < height &&
    uncut[(y * width + x) * 4] === 0;
  expect(code.hasPrintedScan(raster, range.low, range.high, 0, 0, raster, uncutInk)).toBe(true);
  raster.data[index(firstPixel)] = 255;
  if (firstPixel === 0) {
    // At a paper corner the half-width terminal bar still has two transitions.
    expect(code.hasPrintedScan(raster, range.low, range.high, 0, 0, raster, uncutInk)).toBe(false);
  }
  raster.data[index(firstPixel + 1)] = 255;
  expect(code.hasPrintedScan(raster, range.low, range.high, 0, 0, raster, uncutInk)).toBe(false);
});

it("allows a clear complete scan even when another row has a shared terminal pixel", () => {
  const code = new Barcode({ encoding: "ITF14", text: "1234567890123", printText: false,
    scaleFactor: 2, left: -1, top: -1, originX: "left", originY: "top", height: 64 });
  const width = 704, height = 8;
  const raster = { width, height, data: new Uint8ClampedArray(width * height * 4).fill(255) };
  const encoded = encodeBarcode(code.text, code.encoding);
  if (!("bandcode" in encoded)) throw new Error("Invalid ITF14 fixture");
  for (let y = 0; y < height; y++) {
    for (let x = 0; x < encoded.bandcode.length * 2; x++) {
      if (encoded.bandcode[Math.floor(x / 2)] === "1") raster.data[(y * width + x) * 4] = 0;
    }
  }
  const range = code.printScanRange(0, 0, width, height)!;
  const overlap = vi.fn();
  function check(clearRow: number) {
    return code.hasPrintedScan(raster, range.low, range.high, 0, 0, raster,
      (x, y) => x === -1 && y !== clearRow ? "shared" : false, overlap);
  }
  expect(check(-1)).toBe(false);
  expect(overlap).toHaveBeenCalled();
  expect(check(1)).toBe(true);
});

// Actual black/white scanlines from the two scaled ITF14 print-window captures.
it.each([
  { threshold: 200, height: 96, row: 41, first: 0, left: 154.85, top: 47, angle: -0.5, scaleX: 1.15,
    runs: [3, 1, 3, 2, 8, 1, 3, 6, 3, 2, 3, 2, 7, 6, 8, 2, 7, 2, 3, 6,
      3, 2, 3, 6, 7, 2, 3, 6, 8, 6, 3, 2, 3, 1, 3, 6, 3, 2, 3, 2,
      7, 6, 8, 2, 3, 1, 8, 1, 3, 7, 7, 6, 3, 2, 8, 1, 3, 6, 3, 2,
      3, 2, 7, 6, 8, 6, 8, 1, 3, 2, 3, 2, 3, 6, 7, 2, 3] },
  { threshold: 140, height: 180, row: 70, first: 296, left: 500.30871998655675, top: 90.75, angle: -2, scaleX: 1.51,
    runs: [3, 3, 3, 3, 10, 3, 3, 9, 3, 3, 3, 3, 9, 9, 9, 3, 9, 3, 3, 9,
      3, 3, 3, 9, 9, 3, 3, 9, 10, 9, 3, 3, 3, 3, 3, 9, 3, 3, 3, 3,
      9, 9, 9, 3, 3, 3, 9, 3, 3, 9, 9, 9, 3, 3, 10, 2, 4, 9, 3, 3,
      3, 3, 9, 9, 9, 9, 9, 3, 3, 3, 3, 3, 3, 9, 9, 3, 3] },
])("accepts the complete edge barcode after threshold $threshold", ({ height, row, first, left, top, angle, scaleX, runs }) => {
  const code = new Barcode({ encoding: "ITF14", text: "1234567890123", printText: false,
    height: 64, scaleFactor: 2, originX: "center", originY: "center", left, top, angle, scaleX });
  const width = 704;
  const range = code.printScanRange(0, 0, width, height)!;
  expect(range.clipped).toBe(true);
  const raster = { width, height, data: new Uint8ClampedArray(width * height * 4).fill(255) };
  let offset = (row * width + first) * 4;
  for (const [index, run] of runs.entries()) {
    if (index % 2 === 0) raster.data.fill(0, offset, offset + run * 4);
    offset += run * 4;
  }
  expect(code.hasPrintedScan(raster, range.low, range.high, 0, 0, raster, () => false)).toBe(true);
});

it("blocks missing Chinese columns before selecting rows for output", () => {
  const result = validateBatchForCanvas(parseBatchCsv("item\nPen"), template);
  expect(result.errors).toEqual(["Missing CSV column: 物料号."]);
  expect(buildBatchPrintRows(result, 1, 1, 1)).toEqual([]);
});

it("retains the bound meaning of a verbatim reference through a CSV change and a file round trip", async () => {
  const canvas = new Canvas();
  try {
    const bound = new TextboxExt("{物料 编号} / {A|B}");
    canvas.add(new Group([bound]));
    rememberCanvasColumnBindings(canvas, new Set(["物料 编号", "A|B"]));
    const literal = new TextboxExt("{物料 编号}");
    canvas.add(literal);
    const changed = parseBatchCsv("A,other\nwrong,1");
    rememberCanvasColumnBindings(canvas, new Set(changed.columns));
    const serialized = JSON.stringify(canvas.toJSON());
    await canvas.loadFromJSON(serialized);
    const snapshot = canvas.toJSON() as FabricJson;
    expect(validateBatchForCanvas(changed, snapshot).errors).toEqual(["Missing CSV columns: 物料 编号, A|B."]);
    expect(validateBatchForCanvas(changed, { ...snapshot, objects: snapshot.objects.slice(1) }).valid).toBe(true);
    const row = parseBatchCsv("A,A|B,物料 编号\nother,right,001");
    expect(validateBatchForCanvas(row, snapshot).valid).toBe(true);
    canvasPreprocess(canvas, row.rows[0].values);
    expect(((canvas.item(0) as Group).item(0) as TextboxExt).text).toBe("001 / right");
  } finally {
    await canvas.dispose();
  }
});

it("retains a later binding only in history snapshots of the same surviving reference", async () => {
  const canvas = new Canvas();
  try {
    const source = "{物料 编号}";
    const text = new TextboxExt(source);
    canvas.add(new Group([text]));
    rememberCanvasColumnBindings(canvas, new Set());
    const initial = CanvasUtils.serializeCanvas(canvas, "history");
    const independent = JSON.parse(JSON.stringify(initial)) as FabricJson;

    rememberCanvasColumnBindings(canvas, new Set(["物料 编号"]));
    text.set("text", "ordinary");
    rememberCanvasColumnBindings(canvas, new Set());
    text.set("text", source);
    rememberCanvasColumnBindings(canvas, new Set());
    const retyped = CanvasUtils.serializeCanvas(canvas, "history");

    const csv = parseBatchCsv("other\nB");
    for (const [snapshot, missing] of [[initial, true], [retyped, false], [independent, false]] as const) {
      await FileUtils.loadCanvasState(canvas, snapshot);
      const result = validateBatchForCanvas(csv, CanvasUtils.serializeCanvas(canvas));
      expect(result.errors).toEqual(missing ? ["Missing CSV column: 物料 编号."] : []);
    }
  } finally {
    await canvas.dispose();
  }
});

it.each(["linked", "removed"] as const)("round-trips %s dates at the supported group depth", async mode => {
  const { appendCalendarField, removeCalendarField } = await import("./canvas_preprocess");
  const { calendarPlan, remapCalendarClone } = await import("./calendar_fields");
  const { FabricJsonSchema } = await import("$/types");
  const canvas = new Canvas();
  try {
    const box = new TextboxExt("SKU ");
    const token = appendCalendarField(box)!;
    const base = readCalendarFields(box.labelDeskDates)[token];
    Object.assign(base, { mode: "fixed", date: "2026-12-14", time: "23:59:59", format: "YYYY/MM/DD", prefix: "生产 " });
    if (mode === "linked") {
      const expiry = appendCalendarField(box, base.id)!;
      Object.assign(readCalendarFields(box.labelDeskDates)[expiry], { prefix: " | EXP {dt} ", format: "YYYYMMDD" });
    } else {
      expect(removeCalendarField(box, calendarPlan([box], () => "").entries[0])).toBe(true);
    }
    let root = new Group([box]);
    for (let level = 1; level < MAX_FABRIC_NESTING - 2; level++) root = new Group([root]);
    canvas.add(root);
    const file = JSON.parse(JSON.stringify(CanvasUtils.serializeCanvas(canvas)));
    expect(fabricObjectValidationError(file.objects[0])).toBeNull();
    expect(FabricJsonSchema.safeParse(file).success).toBe(true);
    const tooDeep = { type: "Group", objects: [file.objects[0]] };
    expect(fabricObjectValidationError(tooDeep)).toContain("nested more than");
    const expected = mode === "linked" ? ["生产 2026/12/14", " | EXP {dt} 20270114"] : [];
    const values = (nodes: unknown[]) => calendarPlan(nodes, () => "").entries.map(entry => entry.value);
    expect(values(file.objects)).toEqual(expected);
    await FileUtils.loadCanvasState(canvas, file);
    expect(values(canvas.getObjects())).toEqual(expected);
    const copy = await canvas.item(0).clone();
    remapCalendarClone(copy);
    expect(values([...canvas.getObjects(), copy])).toEqual([...expected, ...expected]);
    const history = CanvasUtils.serializeCanvas(canvas, "history");
    expect(fabricObjectValidationError(history.objects[0])).toBeNull();
    await FileUtils.loadCanvasState(canvas, history);
    expect(values(canvas.getObjects())).toEqual(expected);
    let restored = canvas.item(0);
    while (restored instanceof Group) restored = restored.item(0);
    if (mode === "linked") {
      expect(appendCalendarField(restored, base.id)).toBe("{date:3}");
      expect(values(canvas.getObjects())).toEqual([...expected, "2027-01-14"]);
      expect(fabricObjectValidationError(CanvasUtils.serializeCanvas(canvas).objects[0])).toBeNull();
      await FileUtils.loadCanvasState(canvas, history);
    }
    canvasPreprocess(canvas);
    let leaf = canvas.item(0);
    while (leaf instanceof Group) leaf = leaf.item(0);
    expect((leaf as TextboxExt).text).toBe("SKU " + expected.join(""));
  } finally {
    await canvas.dispose();
  }
});

it("round-trips both legacy column choices near the group depth limit", async () => {
  const canvas = new Canvas();
  try {
    const content = "{A|B}/{ Item }/{literal text}";
    let root = new Group([new TextboxExt(content)]);
    for (let level = 1; level < MAX_FABRIC_NESTING - 2; level++) root = new Group([root]);
    canvas.add(root);
    rememberCanvasColumnBindings(canvas, new Set(["A|B", "Item"]));
    const json = CanvasUtils.serializeCanvas(canvas);
    expect(fabricObjectValidationError(json.objects[0])).toBeNull();
    await FileUtils.loadCanvasState(canvas, json);

    const missing = parseBatchCsv("A, Item \nwrong,also wrong");
    expect(validateBatchForCanvas(missing, CanvasUtils.serializeCanvas(canvas)).errors)
      .toEqual(["Missing CSV columns: A|B, Item."]);
    canvasPreprocess(canvas, { A: "wrong", "A|B": "one", Item: "two", " Item ": "wrong" });
    let leaf = canvas.item(0);
    while (leaf instanceof Group) leaf = leaf.item(0);
    expect((leaf as TextboxExt).text).toBe("one/two/{literal text}");

    let tooDeep: object = json.objects[0];
    for (let level = 0; level < 3; level++) tooDeep = { type: "Group", objects: [tooDeep] };
    expect(fabricObjectValidationError(tooDeep)).toContain("nested more than");
  } finally {
    await canvas.dispose();
  }
});

it("still requires CSV after trimming two line endings around a field and its literal peer", async () => {
  const first = "{编号}  \n";
  const box = new TextboxExt(first);
  rememberTextColumnBindings(box, new Set(), undefined, { typedRange: { start: 0, newEnd: first.length } });
  appendColumnField(box, "编号");
  box.set("text", box.text + "  \n尾");
  rememberTextColumnBindings(box, new Set());
  box.exitEditing();
  rememberTextColumnBindings(box, new Set());
  expect(box.text).toBe("{编号}\n{编号}\n尾");
  expect(preprocessString(box.text, { 编号: "M01" }, box.labelDeskCsvBindings)).toBe("{编号}\nM01\n尾");
  const canvas = new Canvas();
  try {
    await canvas.loadFromJSON({ objects: [box.toObject()] });
    expect(savedColumnDecisions(canvas).requiresCsv).toBe(true);
  } finally {
    await canvas.dispose();
  }
});

it.each([150, 700])("keeps the auto-fit frame through append, reopen and rendering a %i-character CSV field", async length => {
  const canvas = new Canvas();
  try {
    const column = "A".repeat(length);
    const box = new TextboxExt("x", { width: 20, fontSize: 40, fontAutoSize: true, textAlign: "right" });
    canvas.add(box);
    const before = box.getCoords()[1].x;
    appendColumnField(box, column);
    expect(box.width).toBe(20);
    expect(box.getCoords()[1].x).toBeCloseTo(before);
    if (length === 700) {
      expect(box.fontSize).toBe(2);
      expect(box.textLines.length).toBeGreaterThan(1);
      expect(box.missingNewlineOffset(0)).toBe(0);
    }
    const source = canvas.toJSON();
    await canvas.loadFromJSON(source);
    const restored = canvas.item(0) as TextboxExt;
    expect(restored.width).toBe(20);
    expect(restored.textLines).toEqual(box.textLines);
    expect(restored.splitByGrapheme).toBe(false);
    expect(savedColumnDecisions(canvas).requiresCsv).toBe(true);
    canvasPreprocess(canvas, { [column]: "M01" });
    expect(restored.text).toBe("xM01");
    expect(restored.width).toBe(20);
    expect(restored.getCoords()[1].x).toBeCloseTo(before);
    expect(restored.textLines).toEqual(["xM01"]);
  } finally {
    await canvas.dispose();
  }
});

it.each(["disable auto-fit", "replace with literal"])("releases the temporary field wrap on %s before saving", async change => {
  const column = "WarrantyReference".repeat(35);
  const box = new TextboxExt("x", { width: 20, fontSize: 40, fontAutoSize: true });
  appendColumnField(box, column);
  expect(box.textLines.length).toBeGreaterThan(1);
  if (change === "disable auto-fit") {
    box.set("fontAutoSize", false);
  } else {
    const end = box.text.length;
    rememberTextColumnBindings(box, new Set([column]), undefined, {
      caret: end, selection: [1, end], typedRange: { start: 1, newEnd: end },
    });
  }
  expect(box.splitByGrapheme).toBe(false);
  expect(box.width).toBeGreaterThan(20);
  expect(box.textLines).toEqual([box.text]);
  const restored = await box.clone();
  expect(restored.width).toBe(box.width);
  expect(restored.getCoords()).toEqual(box.getCoords());
  expect(preprocessString(box.text, { [column]: "M01" }, box.labelDeskCsvBindings))
    .toBe(change === "disable auto-fit" ? "xM01" : box.text);
});

it("traverses a native line-end cleanup only at its own grouped input boundary", () => {
  const host = document.createElement("div");
  const box = new TextboxExt("Item {SKU}", { fontSize: 24, width: 180 });
  box.labelDeskCsvBindings = "+{SKU}";
  const history = InlineColumnHistory.forInput(box, host);
  delete box.labelDeskCsvBindings;
  for (const [text, start, end] of [["Item A", 5, 10], ["Item AB", 6, 6], ["Item AB ", 7, 7]] as const) {
    box.set("text", text);
    history.append(box, [start, end], [text.length, text.length]);
  }
  box.set("text", "Item AB");
  InlineColumnHistory.commitTrim(host, box, "Item AB ", true);
  box.set("fontSize", 25);
  expect(InlineColumnHistory.forInput(box, host)).toBe(history);
  const cleanup = (kind: "historyUndo" | "historyRedo") => InlineColumnHistory.isNativeTrim(host, "Item AB ", kind);
  expect(cleanup("historyUndo")).toBe(true);
  expect(InlineColumnHistory.isNativeTrim(host, "Item AB", "historyUndo")).toBe(false);

  // Chromium groups the last two keystrokes. Replacing the selection
  // belongs to an earlier transaction with its own binding decision.
  box.set("text", "Item A");
  expect(history.restore(box, "historyUndo", [6, 6])).toBe(true);
  expect(cleanup("historyUndo")).toBe(false);
  box.set("text", "Item {SKU}");
  expect(history.restore(box, "historyUndo", [5, 10])).toBe(true);
  expect(preprocessString(box.text, { SKU: "M01" }, box.labelDeskCsvBindings)).toBe("Item M01");
  expect(box.fontSize).toBe(25);
  expect(cleanup("historyRedo")).toBe(false);
  box.set("text", "Item A");
  expect(history.restore(box, "historyRedo", [6, 6])).toBe(true);
  expect(cleanup("historyRedo")).toBe(true);
  box.set("text", "Item AB");
  expect(history.restore(box, "historyRedo", [7, 7])).toBe(true);
  expect(box.labelDeskCsvBindings).toBeUndefined();
  expect(box.fontSize).toBe(25);
});

it("replays only undone text groups after trimming mid-history and keeps their ranges and binding decisions", () => {
  const host = document.createElement("div");
  const box = new TextboxExt("{SKU}", { fontSize: 24 });
  box.labelDeskCsvBindings = "+{SKU}";
  const history = InlineColumnHistory.forInput(box, host);
  delete box.labelDeskCsvBindings;
  for (const [text, start, end] of [["A ", 0, 5], ["XA ", 0, 0], ["XYA ", 1, 1], ["ZXYA ", 0, 0]] as const) {
    box.set("text", text);
    history.append(box, [start, end], [start + 1, start + 1]);
  }
  const trim = (before: string) => {
    box.set("text", before.trimEnd());
    InlineColumnHistory.commitTrim(host, box, before, true);
    box.set("fontSize", box.fontSize + 1);
    expect(InlineColumnHistory.forInput(box, host)).toBe(history);
  };
  const restore = (text: string, kind: "historyUndo" | "historyRedo") => {
    box.set("text", text);
    expect(history.restore(box, kind)).toBe(true);
  };
  trim("ZXYA ");
  restore("XYA ", "historyUndo");
  restore("A ", "historyUndo");
  const values: string[] = [];
  InlineColumnHistory.replayRedo(host, box.text, value => !!values.push(value));
  expect(values).toEqual(["XYA ", "ZXYA"]);
  trim("A ");
  restore("{SKU}", "historyUndo");
  expect(preprocessString(box.text, { SKU: "M01" }, box.labelDeskCsvBindings)).toBe("M01");
  restore("A", "historyRedo");
  expect(InlineColumnHistory.replaySelection(host, "historyRedo")).toEqual([2, 2]);
  restore("XYA ", "historyRedo");
  expect(InlineColumnHistory.isNativeTrim(host, "ZXYA ", "historyRedo")).toBe(false);
  restore("ZXYA", "historyRedo");
  restore("XYA ", "historyUndo");
  expect(InlineColumnHistory.replaySelection(host, "historyUndo")).toEqual([0, 0]);
  restore("A", "historyUndo");
  expect(box.fontSize).toBe(26);
  expect(box.labelDeskCsvBindings).toBeUndefined();
});

it.each([true, false])("restores adjacent character font sources across native undo and redo (auto-size: %s)", auto => {
  const family = '"Archivo"';
  const first = { fontFamily: family, labelDeskFontSources: [family, family] };
  const second = { fontFamily: family, labelDeskFontSources: [family, "'Archivo'"] };
  const original = { 0: { 0: first, 1: second } };
  const box = new TextboxExt("ABCD", { fontAutoSize: auto, styles: structuredClone(original) });
  const history = new InlineColumnHistory(box);
  box.removeChars(1, 2);
  box.insertChars("X", undefined, 1);
  const edited = structuredClone(box.styles);
  history.append(box, [1, 2], [2, 2]);

  // The browser restores the text before the editing history restores its styles.
  box.set("text", "ABCD");
  expect(history.restore(box, "historyUndo", [1, 2])).toBe(true);
  expect(box.styles).toEqual(original);
  box.set("text", "AXCD");
  expect(history.restore(box, "historyRedo", [2, 2])).toBe(true);
  expect(box.styles).toEqual(edited);
  box.set("text", "ABCD");
  expect(history.restore(box, "historyUndo", [1, 2])).toBe(true);
  expect(box.styles).toEqual(original);
});

it("restores font sources first pasted into a plain fixed-size editing session", () => {
  const box = new TextboxExt("AB", { fontAutoSize: false });
  const history = new InlineColumnHistory(box);
  const source = { fontFamily: '"Archivo"', labelDeskFontSources: ['"Archivo"', "'Archivo'"] };
  box.insertChars("X", [source], 1);
  const pasted = structuredClone(box.styles);
  history.append(box, [1, 1], [2, 2]);
  box.removeChars(1, 2);
  expect(history.restore(box, "historyUndo", [1, 1])).toBe(true);
  expect(Object.values(box.styles).flatMap(line => Object.values(line))).toHaveLength(0);
  box.insertChars("X", undefined, 1);
  expect(history.restore(box, "historyRedo", [2, 2])).toBe(true);
  expect(box.styles).toEqual(pasted);
});

it("preserves mixed occurrences and an interrupted field across textarea history and file reload", async () => {
  const text = '📦{sku}\r\n{sku}\n{sku}\r\n{"{sku}"]}';
  const box = new TextboxExt(text);
  box.labelDeskCsvBindings = "+!+{sku}";
  const fragment = '{["{sku}"]}';
  box.labelDeskCsvFragments = (text.lastIndexOf("{sku}")) + ",2,3,0,0+" + fragment;
  const native = text.replaceAll("\r\n", "\n");
  const selection = [native.lastIndexOf("\n{sku}") + 1, native.lastIndexOf("\n{sku}") + 6] as const;
  const history = new InlineColumnHistory(box);
  const row = { sku: "A001", '["{sku}"]': "OLD" };
  const renderCopy = async () => {
    const reopened = await box.clone();
    return preprocessString(reopened.text, row, reopened.labelDeskCsvBindings, reopened.labelDeskCsvFragments);
  };
  const original = "📦A001\r\n{sku}\nA001\r\nOLD";
  expect(await renderCopy()).toBe(original);
  box.set("text", native);
  const edit = history.editFromTextarea(box, { caret: selection[1], selection });
  rememberTextColumnBindings(box, new Set(), undefined, edit);
  history.append(box, selection, [selection[1], selection[1]]);
  const after = "📦A001\n{sku}\n{sku}\nOLD";
  expect(await renderCopy()).toBe(after);
  expect(history.restore(box, "historyUndo", selection)).toBe(true);
  expect(await renderCopy()).toBe(original);
  box.set("text", native);
  expect(history.restore(box, "historyRedo", [selection[1], selection[1]])).toBe(true);
  expect(await renderCopy()).toBe(after);
});

it("keeps CRLF field positions when leaving the restored step with spaces at multiple line ends", () => {
  const box = new TextboxExt("x  \r\n{sku} \r\n{sku} ");
  box.labelDeskCsvBindings = "+!{sku}#5,13";
  box.exitEditing();
  expect(box.text).toBe("x\r\n{sku}\r\n{sku}");
  expect(preprocessString(box.text, { sku: "A001" }, box.labelDeskCsvBindings)).toBe("x\r\nA001\r\n{sku}");
});

it("keeps a newline inside an explicitly bound CSV name through an unrelated line insertion", () => {
  const key = "stock\r\ncode";
  const text = "📦\r\n{" + key + "}";
  const box = new TextboxExt(text);
  box.labelDeskCsvBindings = "+{" + key + "}#4";
  const history = new InlineColumnHistory(box);
  box.set("text", "\n" + text.replaceAll("\r\n", "\n"));
  const before = [0, 0] as const;
  const edit = history.editFromTextarea(box, { caret: 1, selection: before });
  rememberTextColumnBindings(box, new Set(), undefined, edit);
  history.append(box, before, [1, 1]);
  expect(preprocessString(box.text, { [key]: "A001" }, box.labelDeskCsvBindings)).toBe("\n📦\r\nA001");
  box.set("text", text.replaceAll("\r\n", "\n"));
  expect(history.restore(box, "historyUndo", before)).toBe(true);
  expect(box.text).toBe(text);
  expect(box.labelDeskCsvBindings).toBe("+{" + key + "}#4");
});

it("appends to a CRLF draft without moving equal peers, a saved fragment, or the final character style", async () => {
  const text = '📦{sku}\r\n{sku}\n{"{sku}"]}尾';
  const box = new TextboxExt(text);
  box.labelDeskCsvBindings = "!+{sku}#9";
  box.labelDeskCsvFragments = text.lastIndexOf("{sku}") + ',2,3,0,0+{["{sku}"]}';
  const tail = { fontSize: 32, fill: "navy" };
  box.setSelectionStyles(tail, box._text.length - 1, box._text.length);
  appendColumnField(box, "bin");
  const reopened = await box.clone();
  expect(reopened.text).toBe(text + "{bin}");
  expect(reopened.styles[2][10]).toMatchObject(tail);
  expect(preprocessString(reopened.text, { sku: "A", '["{sku}"]': "OLD", bin: "C" },
    reopened.labelDeskCsvBindings, reopened.labelDeskCsvFragments)).toBe("📦{sku}\r\nA\nOLD尾C");
});

it("keeps a styled suffix on its own grapheme across file reload and each row's field expansion", async () => {
  const canvas = new Canvas();
  try {
    const style = { fontSize: 32, fill: "navy" };
    const box = new TextboxExt("x\r\n{sku}尾", { styles: { 1: { 5: style } } });
    box.labelDeskCsvBindings = "+{sku}#3";
    canvas.add(box);
    const file = canvas.toJSON();
    expect(file.objects[0].styles).toEqual([{ start: 6, end: 7, style }]);
    for (const [value, line, index] of [["📦", 1, 1], ["A\r\n123456", 2, 6], ["", 1, 0]] as const) {
      await canvas.loadFromJSON(file);
      const clone = canvas.item(0) as TextboxExt;
      expect(clone.styles).toEqual({ 1: { 5: style } });
      canvasPreprocess(canvas, { sku: value });
      expect(clone.text).toBe("x\r\n" + value + "尾");
      expect(clone.styles).toEqual({ [line]: { [index]: style } });
    }
  } finally {
    await canvas.dispose();
  }
});

it("keeps one equal field's expand choice through save, reopen and switching it back", async () => {
  const canvas = new Canvas();
  try {
    const box = new TextboxExt("");
    canvas.add(box);
    appendColumnField(box, "sku");
    appendColumnField(box, "sku");
    expect(box.text).toBe("{sku}{sku}");
    expect(box.labelDeskCsvBindings).toBe("++{sku}#5");
    const row = { sku: "B2-{code}", code: "M01" };
    const render = (object: TextboxExt) =>
      preprocessString(object.text, row, object.labelDeskCsvBindings, object.labelDeskCsvFragments);
    // Newly inserted fields default to the raw cell text.
    expect(render(box)).toBe("B2-{code}B2-{code}");
    expect(textFieldParts(box).filter(part => part.column).map(part => part.expanded)).toEqual([false, false]);

    setFieldExpansion(box, box.text.indexOf("{sku}", 1), true);
    expect(box.labelDeskCsvBindings).toBe("+>{sku}#5");
    expect(render(box)).toBe("B2-{code}B2-M01");

    await canvas.loadFromJSON(canvas.toJSON());
    const restored = canvas.item(0) as TextboxExt;
    expect(restored.labelDeskCsvBindings).toBe("+>{sku}#5");
    expect(render(restored)).toBe("B2-{code}B2-M01");
    const parts = textFieldParts(restored).filter(part => part.column);
    expect(parts.map(part => part.expanded)).toEqual([false, true]);

    setFieldExpansion(restored, parts[1].fieldOffset!, false);
    expect(restored.labelDeskCsvBindings).toBe("++{sku}#5");
    await canvas.loadFromJSON(canvas.toJSON());
    const reopened = canvas.item(0) as TextboxExt;
    expect(reopened.labelDeskCsvBindings).toBe("++{sku}#5");
    expect(render(reopened)).toBe("B2-{code}B2-{code}");
  } finally {
    await canvas.dispose();
  }
});

it("expands an opted-in grouped field before auto-fitting its row value", async () => {
  const canvas = new Canvas();
  try {
    const leaf = new TextboxExt("{sku}", { fontAutoSize: true, width: 40, fontSize: 40 });
    const group = new Group([leaf]);
    canvas.add(group);
    leaf.labelDeskCsvBindings = ">{sku}";
    const shrink = vi.spyOn(TextboxExt.prototype, "setAndShrinkText");
    canvasPreprocess(canvas, { sku: "B2-{code}", code: "M01" });
    expect(leaf.text).toBe("B2-M01");
    expect(shrink.mock.calls.at(-1)?.[0]).toBe("B2-M01");
    expect(leaf.textLines.join("\n")).toContain("B2-M01");
  } finally {
    await canvas.dispose();
  }
});

it("keeps one serial configuration across a cloned group, JSON and repeated rendering", async () => {
  const { applySequence, sequenceObjects, sequenceValue } = await import("./sequence");
  const { printSequence, sequencePlan } = await import("./batch_data");
  const config = { start: "0001", count: "3", prefix: "ZC-", suffix: "-A", step: "2" };
  const source = new Canvas();
  const box = new TextboxExt("0001", { width: 140, labelDeskSequence: config });
  const clone = await box.clone();
  source.add(box, new Group([clone]));
  applySequence(source.getObjects(), config);
  const json = JSON.parse(JSON.stringify(source.toJSON()));
  expect(fabricObjectValidationError(json.objects[0])).toBeNull();
  const plan = sequencePlan(printSequence(json)!, 2);
  const output: string[][] = [];
  const rasterize = CustomCanvas.prototype.toCanvasElement;
  vi.spyOn(CustomCanvas.prototype, "toCanvasElement").mockImplementation(function (this: CustomCanvas, ...args) {
    const boxes = [...sequenceObjects(this.getObjects())] as TextboxExt[];
    expect(boxes.every(b => !b.editable)).toBe(true);
    output.push(boxes.map(b => b.text));
    return rasterize.apply(this, args);
  });
  for (const row of plan.rows) await renderPrintCanvas(json, label, { sequenceIndex: row.sequenceIndex });
  expect(output).toEqual(["ZC-0001-A", "ZC-0003-A", "ZC-0005-A"].map(s => [s, s]));
  expect(output.flatMap(([text], i) => Array(plan.rows[i].quantity).fill(text))).toEqual([
    "ZC-0001-A", "ZC-0001-A", "ZC-0003-A", "ZC-0003-A", "ZC-0005-A", "ZC-0005-A",
  ]);
  expect(json.objects[0].text).toBe("ZC-0001-A");
  expect(sequenceValue({ ...config, start: "0099", step: "1" }, 1)).toBe("ZC-0100-A");
  expect(sequenceValue({ ...config, start: "9007199254740993" }, 1)).toBe("ZC-9007199254740995-A");
  applySequence(source.getObjects(), { ...config, prefix: "{dt}-{sku}" });
  rememberCanvasColumnBindings(source, new Set(["sku"]));
  expect(savedColumnDecisions(source).requiresCsv).toBe(false);
  canvasPreprocess(source, { sku: "replacement" }, undefined, 1);
  expect(box.text).toBe("{dt}-{sku}0003-A");
  await source.dispose();
});

it("preserves the original M00 single and M01/M03 CSV values, skips the zero row", async () => {
  const source = new Canvas();
  const code = { type: "QRCode", text: "M00", size: 84, left: 60, top: 60 };
  await source.loadFromJSON({ objects: [code] });
  const output: string[][] = [];
  const rasterize = CustomCanvas.prototype.toCanvasElement;
  vi.spyOn(CustomCanvas.prototype, "toCanvasElement").mockImplementation(function (this: CustomCanvas, ...args) {
    output.push(this.getObjects().map(obj => (obj as QRCode | TextboxExt).text));
    return rasterize.apply(this, args);
  });
  await renderPrintCanvas(source.toJSON() as FabricJson, label);
  const box = new TextboxExt("", { width: 120 });
  appendColumnField(box, "物料编号");
  source.add(box);
  const json = source.toJSON() as FabricJson;
  const parsed = validateBatchForCanvas(parseBatchCsv("物料编号,说明,$times\nM01,首件,2\nM02,跳过,0\nM03,末件,3"), json);
  const rows = buildBatchPrintRows(parsed, 1, 3, 1);
  for (const row of rows) await renderPrintCanvas(json, label, { variables: row.values });
  expect(output).toEqual([["M00"], ["M00", "M01"], ["M00", "M03"]]);
  expect(rows.map(row => row.quantity)).toEqual([2, 3]);
  await source.dispose();
});

it("keeps literal, CSV, calendar date and repeated shared numbers distinct through cloning and JSON", async () => {
  const { appendCalendarField, appendSequenceVariable } = await import("./canvas_preprocess");
  const { applySequence } = await import("./sequence");
  const { printSequence } = await import("./batch_data");
  const canvas = new Canvas();
  const box = new TextboxExt("{serial}", { width: 180 });
  canvas.add(box);
  rememberTextColumnBindings(box, new Set(["serial"]), undefined, { typedRange: { start: 0, newEnd: 8 } });
  appendSequenceVariable(box);
  appendColumnField(box, "serial");
  const dateToken = appendCalendarField(box, "", "YYYY-MM-DD")!;
  const dates = readCalendarFields(box.labelDeskDates);
  box.labelDeskDates = {
    ...dates,
    [dateToken]: { ...dates[dateToken], mode: "fixed", date: "2026-12-14", time: "00:00:00" },
  };
  appendSequenceVariable(box);
  const copy = await box.clone();
  remapCalendarClone(copy);
  canvas.add(new Group([copy]));
  const config = { start: "01", step: "9007199254740993", count: "2", prefix: "{dt}", suffix: "" };
  applySequence(canvas.getObjects(), config);
  rememberCanvasColumnBindings(canvas, new Set(["serial"]));
  const json = JSON.parse(JSON.stringify(canvas.toJSON()));
  expect(printSequence(json)).toEqual({ config });
  expect(textFieldParts(box).filter(p => p.sequence)).toHaveLength(2);
  expect(validateBatchForCanvas(parseBatchCsv("wrong\nM01"), json).valid).toBe(false);
  const restored = new Canvas();
  await FileUtils.loadCanvasState(restored, json);
  canvasPreprocess(restored, { serial: "M01" }, () => "DATE", 1);
  const [first, group] = restored.getObjects() as [TextboxExt, Group];
  expect([first.text, (group.item(0) as TextboxExt).text]).toEqual(
    Array(2).fill("{serial}{dt}9007199254740994M012026-12-14{dt}9007199254740994"));
  await restored.dispose();
  await canvas.dispose();
});

it("renders shared text, CODE128 data and caption, and numeric QR for each effective record", async () => {
  const { appendSequenceVariable } = await import("./canvas_preprocess");
  const { applySequence } = await import("./sequence");
  const { buildBatchPrintPlan, printSequence, codePrintFailure } = await import("./batch_data");
  const { encodeQr } = await import("./qrcode");
  const source = new Canvas();
  await source.loadFromJSON({ objects: [
    { type: "Textbox", text: "", width: 160 },
    { type: "Barcode", text: "", encoding: "CODE128", height: 64, printText: true, left: 160, top: 80 },
    { type: "QRCode", text: "", mode: "Numeric", size: 84, left: 60, top: 60 },
  ] });
  for (const obj of source.getObjects()) expect(appendSequenceVariable(obj)).toBe(true);
  const config = { prefix: "", start: "01", step: "2", suffix: "", count: "77" };
  applySequence(source.getObjects(), config);
  const json = JSON.parse(JSON.stringify(source.toJSON()));
  expect(savedColumnDecisions(source)).toEqual({ pending: [], requiresCsv: false });
  const batch = validateBatchForCanvas(parseBatchCsv("物料编号,说明,$times\nM01,首件,2\nM02,跳过,0\nM03,末件,3"), json);
  const plan = buildBatchPrintPlan(batch, "all", 1, 3, 1, printSequence(json, true));
  expect(plan.rows.map(r => [r.sourceRow, r.sequenceIndex, r.quantity])).toEqual([[1, 0, 2], [3, 1, 3]]);
  expect(codePrintFailure(json, plan.rows, () => "")).toBeUndefined();
  const output: string[] = [];
  const rasterize = CustomCanvas.prototype.toCanvasElement;
  vi.spyOn(CustomCanvas.prototype, "toCanvasElement").mockImplementation(function (this: CustomCanvas, ...args) {
    const [box, barcode, qr] = this.getObjects() as [TextboxExt, Barcode, QRCode];
    const encoded = encodeBarcode(box.text, "CODE128");
    if (!("bandcode" in encoded)) throw new Error("Invalid CODE128 fixture");
    expect(barcode).toMatchObject({ text: box.text, displayText: box.text, barcodeEncoded: encoded.bandcode });
    expect(qr.text).toBe(box.text);
    expect(qr.encodingResult.symbol?.createDataURL()).toBe(encodeQr(box.text, "Numeric", qr.ecl, qr.qrVersion).symbol!.createDataURL());
    output.push(box.text);
    return rasterize.apply(this, args);
  });
  for (const row of plan.rows) await renderPrintCanvas(json, label, { variables: row.values, sequenceIndex: row.sequenceIndex });
  expect(output.flatMap((text, i) => Array(plan.rows[i].quantity).fill(text))).toEqual(["01", "01", "03", "03", "03"]);
  expect(json.objects.every((o: TextboxExt) => o.text === "{serial}")).toBe(true);
  json.objects[2].width = 5;
  expect(codePrintFailure(json, plan.rows, () => "")?.reason).toMatchObject({ code: "qr", issue: "small", row: 1 });
  await source.dispose();
});

it("checks the longer later serial against the paper edge and ignores deleted bindings", async () => {
  const { appendSequenceVariable } = await import("./canvas_preprocess");
  const { applySequence } = await import("./sequence");
  const { printSequence } = await import("./batch_data");
  const canvas = new Canvas();
  const code = new Barcode({ encoding: "CODE128B", text: "", height: 64, scaleFactor: 2,
    originX: "left", originY: "top", left: 8, top: 16 });
  canvas.add(code);
  appendSequenceVariable(code);
  applySequence([code], { start: "99", step: "1", count: "2", prefix: "", suffix: "" });
  const json = canvas.toJSON() as FabricJson;
  const paper = { ...label, size: { width: 132, height: 96 } };
  await renderPrintCanvas(json, paper, { sequenceIndex: 0 });
  await expect(renderPrintCanvas(json, paper, { sequenceIndex: 1 })).rejects.toThrow(/纸边|label edge/);
  code.set("text", "");
  rememberTextColumnBindings(code, new Set());
  code.set("text", "{serial}");
  rememberTextColumnBindings(code, new Set(), undefined, { typedRange: { start: 0, newEnd: 8 } });
  expect(printSequence(canvas.toJSON() as FabricJson)).toBeUndefined();
  canvasPreprocess(canvas, { serial: "wrong" });
  expect(code.text).toBe("{serial}");
  await canvas.dispose();
});

it("renders linked calendar fields with CSV and serials in text, CODE128 and QR after a grouped JSON round trip", async () => {
  const { appendCalendarField, appendSequenceVariable, removeCalendarField } = await import("./canvas_preprocess");
  const { calendarPlan, remapCalendarClone } = await import("./calendar_fields");
  const { buildBatchPrintPlan, printSequence } = await import("./batch_data");
  const source = new Canvas();
  await source.loadFromJSON({ objects: [
    { type: "Textbox", text: "", width: 230 },
    { type: "Barcode", text: "", encoding: "CODE128", height: 64, printText: true, left: 160, top: 80 },
    { type: "QRCode", text: "", mode: "Numeric", size: 84 },
  ] });
  const [box, barcode, qr] = source.getObjects() as [TextboxExt, Barcode, QRCode];
  appendColumnField(box, "sku");
  const marker = appendCalendarField(box)!;
  const base = readCalendarFields(box.labelDeskDates)[marker];
  Object.assign(base, { mode: "fixed", date: "2026-12-14", format: "YYYYMMDD" });
  appendSequenceVariable(box);
  for (const obj of [barcode, qr]) {
    const expiry = appendCalendarField(obj, base.id)!;
    readCalendarFields(obj.labelDeskDates)[expiry].format = "YYYYMMDD";
    appendSequenceVariable(obj);
  }
  const copy = await qr.clone();
  remapCalendarClone(copy);
  expect(readCalendarFields(copy.labelDeskDates)[marker].baseId).toBe(base.id);
  source.remove(barcode, qr);
  source.add(new Group([barcode, qr], { left: 160, top: 80 }));
  const doc = JSON.parse(JSON.stringify(source.toJSON()));
  const csv = validateBatchForCanvas(parseBatchCsv("sku,$times\nM01,2\nM02,0\nM03,3"), doc);
  const plan = buildBatchPrintPlan(csv, "all", 1, 3, 1, printSequence(doc, true));
  const output: string[][] = [];
  const rasterize = CustomCanvas.prototype.toCanvasElement;
  vi.spyOn(CustomCanvas.prototype, "toCanvasElement").mockImplementation(function (this: CustomCanvas, ...args) {
    const [top, group] = this.getObjects() as [TextboxExt, Group];
    const [bars, symbol] = group.getObjects() as [Barcode, QRCode];
    expect(bars).toMatchObject({ displayText: bars.text });
    expect(symbol.encodingResult.issue).toBeUndefined();
    output.push([top.text, bars.text, symbol.text]);
    return rasterize.apply(this, args);
  });
  for (const row of plan.rows) await renderPrintCanvas(doc, label, { variables: row.values, sequenceIndex: row.sequenceIndex });
  expect(output).toEqual([
    ["M01202612140001", "202701140001", "202701140001"],
    ["M03202612140002", "202701140002", "202701140002"],
  ]);
  const entry = calendarPlan(source.getObjects(), () => "").entries[0];
  expect(removeCalendarField(box, entry)).toBe(true);
  expect(box.text).toBe("{sku}{serial}");
  await expect(renderPrintCanvas(source.toJSON() as FabricJson, label)).rejects.toMatchObject({
    failure: { reason: { code: "calendar", issue: "link" } },
  });
  await source.dispose();
});

it("keeps a top barcode caption and its substituted code through the print path", async () => {
  const doc = {
    version: "7.4.0",
    objects: [{
      type: "Barcode", encoding: "CODE128B", text: "{sku}", textPosition: "top", printText: true,
      height: 60, fontSize: 12, scaleFactor: 2, originX: "left", originY: "top", left: 24, top: 24,
    }],
  } as unknown as FabricJson;
  const original = JSON.stringify(doc);
  const output: { text: string; displayText: string; position: string; encoding: string }[] = [];
  const rasterize = CustomCanvas.prototype.toCanvasElement;
  vi.spyOn(CustomCanvas.prototype, "toCanvasElement").mockImplementation(function (this: CustomCanvas, ...args) {
    const code = this.item(0) as Barcode;
    output.push({ text: code.text, displayText: (code as unknown as { displayText: string }).displayText,
      position: code.textPosition, encoding: code.encoding });
    return rasterize.apply(this, args);
  });
  await renderPrintCanvas(doc, { size: { width: 320, height: 160 }, dpmm: 8, printDirection: "top" },
    { variables: { sku: "ABC123" } });
  expect(output).toEqual([{ text: "ABC123", displayText: "ABC123", position: "top", encoding: "CODE128B" }]);
  expect(JSON.stringify(doc)).toBe(original);
});


it("keeps barcode paper-edge rejection and recovery after rotating paper and content", async () => {
  const source = new Canvas();
  await source.loadFromJSON({ version: "7.4.0", objects: [{
    type: "Barcode", encoding: "ITF", text: "{sku}",
    originX: "left", originY: "top", left: 8, top: 16, height: 64, scaleFactor: 2,
  }] });
  const oldLabel: LabelProps = { size: { width: 240, height: 96 }, dpmm: 8, printDirection: "top" };
  const oldDoc = JSON.parse(JSON.stringify(source.toJSON())) as FabricJson;
  const long = { variables: { sku: "12345678901231" } };
  const short = { variables: { sku: "001234" } };
  await expect(renderPrintCanvas(oldDoc, oldLabel, long)).rejects.toMatchObject({
    failure: { reason: { code: "barcode-edge" } },
  });
  await renderPrintCanvas(oldDoc, oldLabel, short);

  rotateFlipCanvas(source, oldLabel);
  const newLabel = rotateFlipLabelProps(oldLabel);
  const newDoc = JSON.parse(JSON.stringify(source.toJSON())) as FabricJson;
  expect(newLabel).toMatchObject({
    printDirection: "left",
    size: { width: 96, height: 240 },
  });
  await expect(renderPrintCanvas(newDoc, newLabel, long)).rejects.toMatchObject({
    failure: { reason: { code: "barcode-edge" } },
  });
  await renderPrintCanvas(newDoc, newLabel, short);
  // A rotated inner offset still triggers the same shifted paper edge.
  await expect(renderPrintCanvas(oldDoc, {
    ...oldLabel, offset: { offsetType: "inner", x: 132, y: 0 },
  }, short)).rejects.toMatchObject({ failure: { reason: { code: "barcode-edge" } } });
  await expect(renderPrintCanvas(newDoc, {
    ...newLabel, offset: { offsetType: "inner", x: 0, y: -132 },
  }, short)).rejects.toMatchObject({ failure: { reason: { code: "barcode-edge" } } });
  await source.dispose();
});

it("projects grouped text and a regenerated QR symbol on the temporary grid without changing the source", async () => {
  const canvas = new Canvas();
  await canvas.loadFromJSON({ objects: [
    { type: "QRCode", text: "M00", size: 100, left: 70, top: 80 },
    { type: "Textbox", text: "F12", width: 80, fontSize: 18, left: 200, top: 80 },
  ] });
  const [qr, text] = canvas.getObjects();
  const nominal = (qr as QRCode).geometry.side;
  const count = (qr as QRCode).encodingResult.symbol!.getModuleCount();
  canvas.remove(text);
  canvas.add(new Group([text], { left: 200, top: 80, lockMovementX: true }));
  const doc = canvas.toJSON() as FabricJson;
  const original = JSON.stringify(doc);
  const draw = CustomCanvas.prototype.toCanvasElement;
  const widths: number[] = [];
  vi.spyOn(CustomCanvas.prototype, "toCanvasElement").mockImplementation(function (this: CustomCanvas, ...args) {
    const [symbol, group] = this.getObjects() as [QRCode, Group];
    widths.push(group.getObjects()[0].getBoundingRect().width);
    if (symbol.printSide !== undefined) {
      expect(symbol.printSide).toBeCloseTo(Math.floor(nominal / count) * count * 11.81 / 8);
      expect(symbol.text).toBe("M00");
    }
    return draw.apply(this, args);
  });
  await renderPrintCanvas(doc, label);
  const fine = await renderPrintCanvas(doc, { ...label, printDpmm: 11.81 });
  expect([fine.width, fine.height]).toEqual([472, 236]);
  expect(widths[1] / widths[0]).toBeCloseTo(11.81 / 8);
  expect(JSON.stringify(doc)).toBe(original);
  expect(qr.left).toBe(70);
  await expect(renderPrintCanvas(doc, { ...label, printDpmm: 1000 })).rejects.toThrow();
  expect(JSON.stringify(doc)).toBe(original);
  await canvas.dispose();
});

it.each([
  ["YYYY-MM-DD HH:mm:ss", "", 180],
  ["YYYY-MM-DD", "Manufactured ", 180],
  ["YYYY-MM-DD HH:mm:ss", "", 310],
] as const)("places a new date companion clear of wrapped output for %s with %s at %i", async (format, prefix, top) => {
  const { createCompanion } = await import("./calendar_edit");
  const { calendarPlan } = await import("./calendar_fields");
  useLoadedMetrics();
  const paper: LabelProps = { size: { width: 640, height: 360 }, dpmm: 8, printDirection: "top" };
  const scene = new CustomCanvas(undefined, { width: 640, height: 360, renderOnAddRemove: false });
  scene.setLabelProps(paper);
  try {
    const box = new TextboxExt("", { left: 320, top, width: 88, fontSize: 24,
      originX: "center", originY: "center", textAlign: "center", splitByGrapheme: false });
    scene.add(box);
    const marker = appendCalendarField(box, "", format)!;
    const config = readCalendarFields(box.labelDeskDates)[marker];
    Object.assign(config, { prefix, date: "2027-01-01", time: "17:00:00" });
    box.labelDeskDatePrimary = config.id;
    box.setCoords();
    const original = { left: box.left, top: box.top, width: box.width, text: box.text };
    const entry = calendarPlan(scene.getObjects(), () => "").entries[0];
    const companion = createCompanion(scene, paper, entry, "有效期至")!;
    expect(companion.tight).toBe(false);
    expect(box).toMatchObject(original);
    canvasPreprocess(scene);
    const source = box.getBoundingRect();
    const expiry = companion.box.getBoundingRect();
    expect(box.textLines.length).toBeGreaterThan(1);
    if (top === 180) expect(expiry.top - (source.top + source.height)).toBeGreaterThanOrEqual(3.99);
    else expect(source.top - (expiry.top + expiry.height)).toBeGreaterThanOrEqual(3.99);
    expect(expiry.top).toBeGreaterThanOrEqual(0);
    expect(expiry.top + expiry.height).toBeLessThanOrEqual(paper.size.height);
  } finally {
    scene.cancelRequestedRender();
    await scene.dispose();
  }
});
