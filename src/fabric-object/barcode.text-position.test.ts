// @vitest-environment happy-dom
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { Canvas } from "fabric";
import { configureFabric } from "$/defaults";
import { CustomCanvas } from "$/fabric-object/custom_canvas";
import Barcode from "$/fabric-object/barcode";
import { codePrintFailure } from "$/utils/batch_data";
import { barcodeText } from "$/locale/barcode";
import { renderPrintCanvas } from "$/printer";
import type { FabricJson, LabelProps } from "$/types";

type Rect = { x: number; y: number; width: number; height: number };
type Text = { text: string; x: number; y: number; baseline: string; font: string };

function recordingContext() {
  const rects: Rect[] = [];
  const texts: Text[] = [];
  const properties: Record<string, unknown> = {};
  let tx = 0;
  let ty = 0;
  const stack: [number, number][] = [];
  const target = {
    save: () => stack.push([tx, ty]),
    restore: () => { [tx, ty] = stack.pop() ?? [0, 0]; },
    translate: (x: number, y: number) => { tx += x; ty += y; },
    fillRect: (x: number, y: number, width: number, height: number) => {
      rects.push({ x: tx + x, y: ty + y, width, height });
    },
    fillText: (text: string, x: number, y: number) => {
      texts.push({ text, x: tx + x, y: ty + y, baseline: String(properties.textBaseline ?? ""),
        font: String(properties.font ?? "") });
    },
    measureText: (text: string) => ({ width: text.length * 8 }),
  };
  const ctx = new Proxy(target, {
    get(object, key) {
      if (key in object) return Reflect.get(object, key);
      const name = typeof key === "string" ? key : String(key);
      if (name in properties) return properties[name];
      return () => {};
    },
    set(_object, key, value) {
      const name = typeof key === "string" ? key : String(key);
      properties[name] = value;
      return true;
    },
  }) as unknown as CanvasRenderingContext2D;
  return { ctx, rects, texts };
}

function render(code: Barcode) {
  const capture = recordingContext();
  code._render(capture.ctx);
  // Normalize the object's internal centre-origin translate to its top-left.
  return {
    rects: capture.rects.map(rect => ({ ...rect, x: rect.x + code.width / 2, y: rect.y + code.height / 2 })),
    texts: capture.texts.map(text => ({ ...text, x: text.x + code.width / 2, y: text.y + code.height / 2 })),
  };
}

function internal(code: Barcode) {
  return code as unknown as { barcodeEncoded: string; displayText: string };
}

const label: LabelProps = { size: { width: 320, height: 160 }, dpmm: 8, printDirection: "top" };

beforeEach(() => {
  configureFabric();
  vi.stubGlobal("ImageData", class {
    constructor(readonly data: Uint8ClampedArray, readonly width: number, readonly height: number) {}
  });
  vi.spyOn(HTMLCanvasElement.prototype, "getContext").mockImplementation(function (this: HTMLCanvasElement) {
    return new Proxy({
      canvas: this,
      measureText: (text: string) => ({ width: text.length * 8, actualBoundingBoxAscent: 9, actualBoundingBoxDescent: 1 }),
      getImageData: () => new ImageData(new Uint8ClampedArray(this.width * this.height * 4), this.width, this.height),
    }, { get: (context, key) => Reflect.get(context, key) ?? (() => {}) }) as unknown as CanvasRenderingContext2D;
  });
  vi.spyOn(CustomCanvas.prototype, "toCanvasElement").mockImplementation(function (
    this: CustomCanvas, _multiplier?: number, crop?: { left?: number; top?: number; width?: number; height?: number },
  ) {
    const width = crop?.width ?? this.width ?? 320;
    const height = crop?.height ?? this.height ?? 160;
    const data = new Uint8ClampedArray(width * height * 4).fill(255);
    const getContext = () => ({
      fillStyle: "", fillRect() {},
      getImageData: () => ({ data, width, height }),
      putImageData() {},
    });
    return { data, width, height, getContext } as unknown as HTMLCanvasElement;
  });
  vi.spyOn(CustomCanvas.prototype, "toPaintCanvasElement").mockImplementation(function (
    crop: { left: number; top: number; width: number; height: number },
  ) {
    const data = new Uint8ClampedArray(crop.width * crop.height * 4);
    const getContext = () => ({
      fillStyle: "", fillRect() {},
      getImageData: () => ({ data, width: crop.width, height: crop.height }),
      putImageData() {},
    });
    return { data, width: crop.width, height: crop.height, getContext } as unknown as HTMLCanvasElement;
  });
});

afterEach(() => {
  vi.restoreAllMocks();
  vi.unstubAllGlobals();
});

describe("barcode caption position", () => {
  it("defaults to bottom and keeps legacy files hidden or bottom without rewriting the code", async () => {
    const legacyBottom = { type: "Barcode", encoding: "CODE128B", text: "ABC123", height: 60, scaleFactor: 2 };
    const legacyHidden = { type: "Barcode", encoding: "EAN13", text: "5901234123457", printText: false, height: 60 };
    const canvas = new Canvas();
    try {
      await canvas.loadFromJSON({ version: "7.4.0", objects: [legacyBottom, legacyHidden] });
      const [bottom, hidden] = canvas.getObjects() as Barcode[];
      expect(bottom).toMatchObject({ printText: true, textPosition: "bottom", displayText: "ABC123" });
      expect(hidden).toMatchObject({ printText: false, textPosition: "bottom", displayText: "5901234123457" });
      const encoded = internal(bottom).barcodeEncoded;
      expect(bottom.text).toBe("ABC123");
      expect(encoded.length).toBeGreaterThan(0);

      bottom.set("textPosition", "top");
      expect(bottom).toMatchObject({ text: "ABC123", encoding: "CODE128B", textPosition: "top" });
      expect(internal(bottom).barcodeEncoded).toBe(encoded);
      expect(internal(bottom).displayText).toBe("ABC123");

      const saved = bottom.toObject();
      expect(saved.textPosition).toBe("top");
      const clone = await bottom.clone();
      expect(clone).toMatchObject({ textPosition: "top", text: "ABC123", encoding: "CODE128B" });
      expect(internal(clone).barcodeEncoded).toBe(encoded);

      const reopened = new Canvas();
      try {
        await reopened.loadFromJSON({ version: "7.4.0", objects: [saved] });
        const restored = reopened.item(0) as Barcode;
        expect(restored).toMatchObject({ textPosition: "top", printText: true, text: "ABC123" });
        expect(internal(restored).barcodeEncoded).toBe(encoded);
      } finally {
        await reopened.dispose();
      }

      bottom.set("printText", false);
      expect(bottom.textPosition).toBe("top");
      expect(internal(bottom).barcodeEncoded).toBe(encoded);
      expect(bottom.toObject()).toMatchObject({ printText: false, textPosition: "top" });
      bottom.set("printText", true);
      expect(bottom).toMatchObject({ textPosition: "top", text: "ABC123" });
      expect(internal(bottom).barcodeEncoded).toBe(encoded);

      bottom.set("textPosition", "unknown" as never);
      expect(bottom.textPosition).toBe("bottom");
    } finally {
      await canvas.dispose();
    }
  });

  it("keeps the old bottom and hidden rendering and moves only the caption for top", () => {
    const code = new Barcode({ encoding: "CODE128B", text: "ABC123", height: 60, fontSize: 12,
      scaleFactor: 2, textPosition: "bottom" });
    const band = code.fontSize * 1.2;
    const bottom = render(code);
    expect(bottom.texts.every(text => text.baseline === "bottom")).toBe(true);
    expect(bottom.texts[0].y).toBeCloseTo(code.height + 0.5, 6);
    expect(Math.min(...bottom.rects.map(rect => rect.y))).toBeCloseTo(0.5, 6);
    expect(Math.max(...bottom.rects.map(rect => rect.y + rect.height))).toBeCloseTo(code.height - band + 0.5, 6);
    // The bottom baseline sits below the common bar band with glyph room.
    expect(bottom.texts[0].y - (code.height - band + 0.5)).toBeGreaterThanOrEqual(code.fontSize);

    code.set("textPosition", "top");
    const top = render(code);
    expect(top.texts.every(text => text.baseline === "top")).toBe(true);
    const firstTextY = top.texts[0].y;
    expect(firstTextY).toBeCloseTo(0.5, 6);
    expect(Math.min(...top.rects.map(rect => rect.y))).toBeCloseTo(band + 0.5, 6);
    expect(Math.max(...top.rects.map(rect => rect.y + rect.height))).toBeCloseTo(code.height + 0.5, 6);
    expect(Math.min(...top.rects.map(rect => rect.y)) - firstTextY).toBeGreaterThanOrEqual(code.fontSize);
    expect(top.texts.map(text => text.text).join("")).toBe(bottom.texts.map(text => text.text).join(""));

    code.set("printText", false);
    const hidden = render(code);
    expect(hidden.texts).toEqual([]);
    expect(Math.min(...hidden.rects.map(rect => rect.y))).toBeCloseTo(0.5, 6);
    expect(Math.max(...hidden.rects.map(rect => rect.y + rect.height))).toBeCloseTo(code.height + 0.5, 6);
  });

  it("keeps EAN-13 digits, guards and bars in separate zones for top and preserves the old bottom layout", () => {
    const code = new Barcode({ encoding: "EAN13", text: "5901234123457", height: 60,
      fontSize: 12, scaleFactor: 1, textPosition: "bottom" });
    code.refreshFontMetrics(recordingContext().ctx);
    const band = code.fontSize * 1.2;
    const bottom = render(code);
    const bottomShort = bottom.rects.filter(rect => rect.height < code.height);
    const bottomLong = bottom.rects.filter(rect => rect.height === code.height);
    expect(bottomShort.length).toBeGreaterThan(0);
    expect(bottomLong.length).toBeGreaterThan(0);
    expect(bottomShort.every(rect => rect.y === 0.5 && rect.y + rect.height === code.height - band + 0.5)).toBe(true);
    expect(bottomLong.every(rect => rect.y === 0.5 && rect.y + rect.height === code.height + 0.5)).toBe(true);
    expect(bottom.texts.every(text => text.baseline === "bottom" && text.y === code.height + 0.5)).toBe(true);

    code.set("textPosition", "top");
    const top = render(code);
    const texts = top.texts.map(text => text.text).join("");
    expect(texts).toContain("5");
    expect(texts).toContain("901234");
    expect(texts).toContain("123457");
    expect(texts).toContain(">");
    expect(top.texts.every(text => text.baseline === "top" && text.y === 0.5)).toBe(true);
    expect(Math.min(...top.rects.map(rect => rect.y))).toBeCloseTo(band + 0.5, 6);
    expect(Math.max(...top.rects.map(rect => rect.y + rect.height))).toBeCloseTo(code.height + 0.5, 6);
    expect(top.rects.every(rect => rect.y >= band + 0.5)).toBe(true);
    for (const text of top.texts) {
      expect(text.x).toBeGreaterThanOrEqual(0);
      expect(text.x).toBeLessThanOrEqual(code.width);
    }
    expect(top.texts.find(text => text.text === "5")!.x).toBeCloseTo(0.5, 6);
    expect(top.texts.find(text => text.text === ">")!.x).toBeCloseTo(code.width - 8 + 0.5, 6);

    code.set("printText", false);
    const hidden = render(code);
    expect(hidden.texts).toEqual([]);
    const hiddenShort = hidden.rects.filter(rect => rect.height < code.height);
    const hiddenLong = hidden.rects.filter(rect => rect.height === code.height);
    expect(hiddenShort.every(rect => rect.y === 0.5 && rect.height === Math.max(1, code.height - 8))).toBe(true);
    expect(hiddenLong.every(rect => rect.y === 0.5 && rect.y + rect.height === code.height + 0.5)).toBe(true);
  });

  it("provides both caption position labels in both interface languages", () => {
    for (const labels of [barcodeText.zh_cn, barcodeText.en]) {
      expect(labels.position.trim()).not.toBe("");
      expect(labels.positions.top.trim()).not.toBe("");
      expect(labels.positions.bottom.trim()).not.toBe("");
    }
    expect(barcodeText.zh_cn.positions).toEqual({ top: "上置", bottom: "下置" });
    expect(barcodeText.en.positions).toEqual({ top: "Above", bottom: "Below" });
  });

  it("keeps a large top caption upright and complete with valid bar height until height is insufficient", () => {
    const code = new Barcode({ encoding: "CODE128B", text: "ABC123", height: 60, fontSize: 24,
      scaleFactor: 2, textPosition: "top" });
    const view = render(code);
    const band = code.fontSize * 1.2;
    expect(view.texts.every(text => text.baseline === "top" && text.y === 0.5)).toBe(true);
    expect(Math.min(...view.rects.map(rect => rect.y))).toBeCloseTo(band + 0.5, 6);
    expect(Math.max(...view.rects.map(rect => rect.y + rect.height))).toBeCloseTo(code.height + 0.5, 6);
    expect(view.texts.every(text => text.x >= 0 && text.x <= code.width + 0.5)).toBe(true);
    const last = view.texts[view.texts.length - 1];
    expect(last.x + 8).toBeLessThanOrEqual(code.width + 0.5);

    code.set("height", 20);
    const failure = codePrintFailure({ version: "7.4.0", objects: [code.toObject()] } as unknown as FabricJson,
      [{}], () => "");
    expect(failure?.reason).toMatchObject({ code: "barcode", issue: "height" });
    code.set("height", 60);
    expect(codePrintFailure({ version: "7.4.0", objects: [code.toObject()] } as unknown as FabricJson,
      [{}], () => "")).toBeUndefined();
  });

  it("scans the actual top bar band and keeps the original edge rejections", async () => {
    const code = new Barcode({ encoding: "ITF14", text: "1234567890123", printText: true, textPosition: "top",
      scaleFactor: 2, fontSize: 12, height: 40, originX: "center", originY: "center", left: 0, top: 48 });
    code.set({ left: code.width / 2 - 0.145 });
    code.setCoords();
    const range = code.printScanRange(0, 0, 704, 96)!;
    const band = 12 * 1.2;
    expect(range.clipped).toBe(false);
    expect(range.low).toBeCloseTo(0.5 - 20 + band, 6);
    expect(range.high).toBeCloseTo(0.5 - 20 + band + (40 - band), 6);
    // Ink in the top caption band outside the paper is not terminal bar ink.
    expect(code.hasTerminalInkOutside(0, 0, 704, 96, (x, y) => x === -1 && y === 30)).toBe(false);
    expect(code.hasTerminalInkOutside(0, 0, 704, 96, (x, y) => x === -1 && y === 50)).toBe(true);

    // The object may extend above the paper while its actual bars remain fully
    // inside; a bottom caption of the same geometry would also be accepted,
    // but the top band must not be counted as clipped bars.
    const lifting = new Barcode({ encoding: "CODE128B", text: "ABC123", textPosition: "top",
      printText: true, scaleFactor: 2, fontSize: 12, height: 60,
      originX: "left", originY: "top", left: 40, top: -14 });
    const lifted = lifting.printScanRange(0, 0, 320, 100)!;
    expect(lifted.clipped).toBe(false);
    expect(lifted.low).toBeCloseTo(0.5 - 30 + band, 6);
    expect(lifted.high).toBeCloseTo(0.5 + 30, 6);

    const doc = (top: number, height: number, text = "ABC123", encoding = "CODE128B") => ({
      version: "7.4.0", objects: [{ type: "Barcode", encoding, text, textPosition: "top",
        printText: true, scaleFactor: 2, fontSize: 12, height,
        originX: "left", originY: "top", left: 40, top }],
    }) as unknown as FabricJson;

    await expect(renderPrintCanvas(doc(-14, 60), { ...label, size: { width: 320, height: 100 } })).resolves.toBeDefined();

    const clipped = new Barcode({ encoding: "CODE128B", text: "ABC123", textPosition: "top",
      printText: true, scaleFactor: 2, fontSize: 12, height: 60,
      originX: "left", originY: "top", left: 40, top: 70 });
    const outside = clipped.printScanRange(0, 0, 320, 100)!;
    expect(outside.clipped).toBe(true);
    await expect(renderPrintCanvas(doc(70, 60), { ...label, size: { width: 320, height: 100 } }))
      .rejects.toThrow(/纸边|label edge/);
    clipped.set("top", 30);
    expect(clipped.printScanRange(0, 0, 320, 100)!.clipped).toBe(false);
    await expect(renderPrintCanvas(doc(30, 60), { ...label, size: { width: 320, height: 100 } })).resolves.toBeDefined();

    // Illegal code values are still refused and recover after correction.
    const errorDoc = (text: string) => ({
      version: "7.4.0", objects: [{ type: "Barcode", encoding: "CODE128C", text, textPosition: "top",
        printText: true, scaleFactor: 2, fontSize: 12, height: 60,
        originX: "left", originY: "top", left: 40, top: 30 }],
    }) as unknown as FabricJson;
    expect(codePrintFailure(errorDoc("AB"), [{}], () => "")?.reason)
      .toMatchObject({ code: "barcode", issue: "data" });
    expect(codePrintFailure(errorDoc("1234"), [{}], () => "")).toBeUndefined();
  });
});
