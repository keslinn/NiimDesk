// @vitest-environment happy-dom
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { Canvas, Group } from "fabric";
import { configureFabric } from "$/defaults";
import Barcode from "$/fabric-object/barcode";
import { CustomCanvas } from "$/fabric-object/custom_canvas";
import { renderPrintCanvas } from "$/printer";
import { transparentSurface, whiteSurface } from "$/test/raster_context";
import { rotateFlipCanvas } from "$/utils/label_content_rotation";
import { flipLabelGeometry, rotateFlipLabelProps } from "$/utils/label_geometry";
import { FileUtils } from "$/utils/file_utils";
import { canvasPreprocess } from "$/utils/canvas_preprocess";
import type { FabricJson, LabelProps } from "$/types";

type Rect = { x: number; y: number; width: number; height: number };
type Text = { text: string; x: number; y: number };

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
      texts.push({ text, x: tx + x, y: ty + y });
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

const barRects = (code: Barcode): Rect[] => {
  const capture = recordingContext();
  code._render(capture.ctx);
  return capture.rects.filter(rect => rect.width > 0 && rect.height > 0);
};

const stripeInterval = (code: Barcode) => {
  const [a, b, , d, x, y] = code.calcTransformMatrix();
  const vertical = a === 0 && d === 0;
  const scale = vertical ? b : a;
  const origin = vertical ? y : x;
  let min = Infinity;
  let max = -Infinity;
  for (const rect of barRects(code)) {
    const first = origin + scale * rect.x;
    const last = origin + scale * (rect.x + rect.width);
    min = Math.min(min, first, last);
    max = Math.max(max, first, last);
  }
  return { axis: vertical ? "y" : "x", min, max };
};

const inverseAt = (matrix: number[], px: number, py: number) => {
  const [a, b, c, d, x, y] = matrix;
  const determinant = a * d - b * c;
  const dx = px - x;
  const dy = py - y;
  return {
    x: (d * dx - c * dy) / determinant,
    y: (-b * dx + a * dy) / determinant,
  };
};

const insideLocal = (rects: Rect[], lx: number, ly: number) =>
  rects.some(rect => lx >= rect.x && lx < rect.x + rect.width
    && ly >= rect.y && ly < rect.y + rect.height);

function renderedRaster(code: Barcode, width: number, height: number) {
  const data = new Uint8ClampedArray(width * height * 4);
  for (let i = 0; i < data.length; i += 4) {
    data[i] = data[i + 1] = data[i + 2] = 255;
    data[i + 3] = 255;
  }
  const matrix = code.calcTransformMatrix();
  const rects = barRects(code);
  for (let py = 0; py < height; py++) {
    for (let px = 0; px < width; px++) {
      const local = inverseAt(matrix, px + 0.5, py + 0.5);
      if (!insideLocal(rects, local.x, local.y)) continue;
      const index = (py * width + px) * 4;
      data[index] = data[index + 1] = data[index + 2] = 0;
    }
  }
  const uncutInk = (px: number, py: number) => {
    const local = inverseAt(matrix, px + 0.5, py + 0.5);
    return insideLocal(rects, local.x, local.y);
  };
  return { raster: { data, width, height }, uncutInk };
}

const labelFor = (dpmm: number, printDirection: LabelProps["printDirection"] = "top"): LabelProps => ({
  size: { width: Math.round(dpmm * 50), height: Math.round(dpmm * 30) },
  dpmm,
  printDirection,
});

const codeDoc = (left: number, top = 68) => ({
  version: "7.4.0",
  objects: [{
    type: "Barcode", name: "Main", originX: "center", originY: "center", left, top,
    encoding: "CODE128", scaleFactor: 2, height: 64, textPosition: "top",
    labelDeskBarcodeGeometry: "transform", text: "M01", printText: true,
    fontSize: 12, fontFamily: "Noto Sans Variable",
  }],
}) as unknown as FabricJson;

const loadCanvas = async (doc: FabricJson) => {
  const canvas = new Canvas();
  await canvas.loadFromJSON(doc);
  return canvas;
};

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
});

afterEach(() => {
  vi.restoreAllMocks();
  vi.unstubAllGlobals();
});

describe("barcode positioning across synchronized paper turns", () => {
  it.each([8, 11.81])("keeps a complete left-edge CODE128 printable at %s dpmm", async (dpmm) => {
    const oldLabel = labelFor(dpmm);
    const canvas = await loadCanvas(codeDoc(67));
    try {
      const code = canvas.item(0) as Barcode;
      const before = stripeInterval(code);
      expect(before).toEqual({ axis: "x", min: 0, max: 136 });
      expect(code.printScanRange(0, 0, oldLabel.size.width, oldLabel.size.height))
        .toMatchObject({ clipped: false });
      expect(code.toObject()).not.toHaveProperty("labelDeskBarSnapReversed");

      rotateFlipCanvas(canvas, oldLabel);
      const nextLabel = rotateFlipLabelProps(oldLabel);
      expect(code.toObject().labelDeskBarSnapReversed).toBe("y");
      const after = stripeInterval(code);
      // top -> left counter-clockwise maps old x to new y = oldWidth - x.
      expect(after).toEqual({
        axis: "y",
        min: oldLabel.size.width - before.max,
        max: oldLabel.size.width - before.min,
      });
      const range = code.printScanRange(0, 0, nextLabel.size.width, nextLabel.size.height);
      expect(range).toMatchObject({ clipped: false });
      const { raster, uncutInk } = renderedRaster(code, nextLabel.size.width, nextLabel.size.height);
      expect(code.hasTerminalInkOutside(0, 0, nextLabel.size.width, nextLabel.size.height, uncutInk))
        .toBe(false);
      expect(code.hasPrintedScan(raster, range!.low, range!.high, 0, 0, raster, uncutInk,
        undefined, range!.nearEdge)).toBe(true);
    } finally {
      await canvas.dispose();
    }
  });

  it.each([8, 11.81])("keeps the right-edge boundary decision at %s dpmm", async (dpmm) => {
    const oldLabel = labelFor(dpmm);
    const width = oldLabel.size.width;
    const cases = [
      { x: width - 69, clipped: false },
      { x: width - 68, clipped: true },
    ];
    for (const entry of cases) {
      const canvas = await loadCanvas(codeDoc(entry.x));
      try {
        const code = canvas.item(0) as Barcode;
        const before = stripeInterval(code);
        expect(code.printScanRange(0, 0, width, oldLabel.size.height)?.clipped ?? true)
          .toBe(entry.clipped);
        if (!entry.clipped) {
          const beforeRange = code.printScanRange(0, 0, width, oldLabel.size.height)!;
          const { raster, uncutInk } = renderedRaster(code, width, oldLabel.size.height);
          expect(code.hasPrintedScan(raster, beforeRange.low, beforeRange.high, 0, 0, raster, uncutInk,
            undefined, beforeRange.nearEdge)).toBe(true);
        }
        rotateFlipCanvas(canvas, oldLabel);
        const nextLabel = rotateFlipLabelProps(oldLabel);
        const after = stripeInterval(code);
        expect(after).toEqual({
          axis: "y",
          min: oldLabel.size.width - before.max,
          max: oldLabel.size.width - before.min,
        });
        expect(code.printScanRange(0, 0, nextLabel.size.width, nextLabel.size.height)?.clipped ?? true)
          .toBe(entry.clipped);
      } finally {
        await canvas.dispose();
      }
    }
  });

  it.each([8, 11.81])("keeps the adjacent X=68 position and left->top decisions at %s dpmm", async (dpmm) => {
    const oldLabel = labelFor(dpmm);
    const canvas = await loadCanvas(codeDoc(68));
    try {
      const code = canvas.item(0) as Barcode;
      const before = stripeInterval(code);
      expect(before).toEqual({ axis: "x", min: 1, max: 137 });
      rotateFlipCanvas(canvas, oldLabel);
      const nextLabel = rotateFlipLabelProps(oldLabel);
      const after = stripeInterval(code);
      expect(after).toEqual({
        axis: "y",
        min: oldLabel.size.width - before.max,
        max: oldLabel.size.width - before.min,
      });
      expect(code.printScanRange(0, 0, nextLabel.size.width, nextLabel.size.height))
        .toMatchObject({ clipped: false });
    } finally {
      await canvas.dispose();
    }
    for (const x of [67, 68, oldLabel.size.width - 69, oldLabel.size.width - 68]) {
      const leftDoc = codeDoc(x);
      const leftLabel = labelFor(dpmm, "left");
      const leftCanvas = await loadCanvas(leftDoc);
      try {
        const code = leftCanvas.item(0) as Barcode;
        const before = stripeInterval(code);
        const beforeClipped = code.printScanRange(0, 0, leftLabel.size.width, leftLabel.size.height)?.clipped ?? true;
        rotateFlipCanvas(leftCanvas, leftLabel);
        const next = rotateFlipLabelProps(leftLabel);
        expect(stripeInterval(code)).toEqual({ axis: "y", min: before.min, max: before.max });
        expect(code.toObject().labelDeskBarSnapReversed).toBe("x");
        expect(code.printScanRange(0, 0, next.size.width, next.size.height)?.clipped ?? true)
          .toBe(beforeClipped);
      } finally {
        await leftCanvas.dispose();
      }
    }
  });

  it("preserves stripe positions for every original right-angle orientation and flip", async () => {
    for (const from of ["top", "left"] as const) {
      const oldLabel = labelFor(11.81, from);
      for (const angle of [0, 90, 180, 270]) {
        for (const [flipX, flipY] of [[false, false], [true, false], [false, true], [true, true]] as const) {
          const doc = {
            version: "7.4.0",
            objects: [{
              ...codeDoc(67).objects[0],
              left: 200, top: 180, angle, flipX, flipY,
            }],
          } as unknown as FabricJson;
          const canvas = await loadCanvas(doc);
          try {
            const code = canvas.item(0) as Barcode;
            const before = stripeInterval(code);
            const beforeClipped = code.printScanRange(0, 0, oldLabel.size.width, oldLabel.size.height)?.clipped ?? true;
            rotateFlipCanvas(canvas, oldLabel);
            const nextLabel = rotateFlipLabelProps(oldLabel);
            const after = stripeInterval(code);
            const expected = from === "top"
              ? before.axis === "x"
                ? {
                  axis: "y",
                  min: oldLabel.size.width - before.max,
                  max: oldLabel.size.width - before.min,
                }
                : { axis: "x", min: before.min, max: before.max }
              : before.axis === "x"
                ? { axis: "y", min: before.min, max: before.max }
                : {
                  axis: "x",
                  min: oldLabel.size.height - before.max,
                  max: oldLabel.size.height - before.min,
                };
            expect(after).toEqual(expected);
            expect(code.toObject().labelDeskBarSnapReversed).toBe(from === "top" ? "y" : "x");
            expect(code.printScanRange(0, 0, nextLabel.size.width, nextLabel.size.height)?.clipped ?? true)
              .toBe(beforeClipped);
          } finally {
            await canvas.dispose();
          }
        }
      }
    }
  });

  it("rotates a barcode inside a group and restores serialization on turn back", async () => {
    const oldLabel = labelFor(11.81);
    const doc = {
      version: "7.4.0",
      objects: [{
        type: "Group", name: "pair", originX: "center", originY: "center",
        left: 120, top: 100, width: 140, height: 70, scaleX: 1, scaleY: 1, angle: 0,
        objects: [{
          type: "Barcode", name: "Main", originX: "center", originY: "center",
          left: 0, top: 0, encoding: "CODE128", scaleFactor: 2, height: 64,
          textPosition: "top", labelDeskBarcodeGeometry: "transform", text: "M01",
          printText: true, fontSize: 12, fontFamily: "Noto Sans Variable",
        }],
      }],
    } as unknown as FabricJson;
    const canvas = await loadCanvas(doc);
    try {
      const group = canvas.item(0) as Group;
      const code = group.getObjects()[0] as Barcode;
      const before = stripeInterval(code);
      rotateFlipCanvas(canvas, oldLabel);
      expect(code.toObject().labelDeskBarSnapReversed).toBe("y");
      const groupJson = canvas.toJSON() as unknown as {
        objects: [{ objects: [{ labelDeskBarSnapReversed?: string }] }];
      };
      expect(groupJson.objects[0].objects[0].labelDeskBarSnapReversed).toBe("y");
      const after = stripeInterval(code);
      expect(after).toEqual({
        axis: "y",
        min: oldLabel.size.width - before.max,
        max: oldLabel.size.width - before.min,
      });
      const firstLabel = rotateFlipLabelProps(oldLabel);
      rotateFlipCanvas(canvas, firstLabel);
      expect(code.toObject()).not.toHaveProperty("labelDeskBarSnapReversed");
      expect(stripeInterval(code)).toEqual(before);
      expect(code.calcTransformMatrix().slice(0, 4)).toEqual([1, 0, 0, 1]);
    } finally {
      await canvas.dispose();
    }
  });

  it("survives JSON, library history restore, clone and CSV text rebuild", async () => {
    const oldLabel = labelFor(11.81);
    const canvas = await loadCanvas({
      version: "7.4.0",
      objects: [{ ...codeDoc(67).objects[0], text: "{sku}" }],
    } as unknown as FabricJson);
    try {
      const code = canvas.item(0) as Barcode;
      const original = stripeInterval(code);
      rotateFlipCanvas(canvas, oldLabel);
      const nextLabel = rotateFlipLabelProps(oldLabel);
      const rotated = stripeInterval(code);
      expect(rotated).toEqual({
        axis: "y",
        min: oldLabel.size.width - original.max,
        max: oldLabel.size.width - original.min,
      });
      const saved = JSON.parse(JSON.stringify(canvas.toJSON())) as FabricJson;
      expect((saved.objects[0] as { labelDeskBarSnapReversed?: string }).labelDeskBarSnapReversed).toBe("y");
      await expect(FileUtils.validateCanvasState(saved)).resolves.toBeUndefined();
      const reloaded = new Canvas();
      try {
        await FileUtils.loadCanvasState(reloaded, saved);
        const loaded = reloaded.item(0) as Barcode;
        expect(loaded.toObject().labelDeskBarSnapReversed).toBe("y");
        expect(stripeInterval(loaded)).toEqual(rotated);
        // Rebuilding the variable text during print preprocessing keeps the
        // page-turn record and locates the resized symbol on the same edge.
        canvasPreprocess(reloaded, { sku: "M01" });
        expect(loaded.text).toBe("M01");
        expect(loaded.toObject().labelDeskBarSnapReversed).toBe("y");
        expect(stripeInterval(loaded)).toEqual({ axis: "y", min: oldLabel.size.width - 136, max: oldLabel.size.width });
        expect(loaded.printScanRange(0, 0, nextLabel.size.width, nextLabel.size.height))
          .toMatchObject({ clipped: false });
        loaded.set({ text: "M03" });
        expect(loaded.text).toBe("M03");
        expect(loaded.toObject().labelDeskBarSnapReversed).toBe("y");
        expect(stripeInterval(loaded)).toEqual({ axis: "y", min: oldLabel.size.width - 136, max: oldLabel.size.width });
        const clone = await loaded.clone();
        expect(clone.toObject().labelDeskBarSnapReversed).toBe("y");
        expect(stripeInterval(clone)).toEqual(stripeInterval(loaded));
      } finally {
        await reloaded.dispose();
      }
    } finally {
      await canvas.dispose();
    }
  });

  it.each([8, 11.81])("keeps the print path decision after serializing rotated paper at %s dpmm", async (dpmm) => {
    const oldLabel = labelFor(dpmm);
    const complete = await loadCanvas(codeDoc(67));
    const clipped = await loadCanvas(codeDoc(oldLabel.size.width - 68));
    try {
      rotateFlipCanvas(complete, oldLabel);
      rotateFlipCanvas(clipped, oldLabel);
      const nextLabel = rotateFlipLabelProps(oldLabel);
      const completeDoc = JSON.parse(JSON.stringify(complete.toJSON())) as FabricJson;
      const clippedDoc = JSON.parse(JSON.stringify(clipped.toJSON())) as FabricJson;
      vi.spyOn(CustomCanvas.prototype, "toCanvasElement").mockImplementation(function (
        this: CustomCanvas, _multiplier?: number, crop?: { width?: number; height?: number },
      ) {
        return whiteSurface(crop?.width ?? this.width ?? nextLabel.size.width,
          crop?.height ?? this.height ?? nextLabel.size.height) as unknown as HTMLCanvasElement;
      });
      vi.spyOn(CustomCanvas.prototype, "toPaintCanvasElement").mockImplementation(function (
        crop: { width: number; height: number },
      ) {
        return transparentSurface(crop.width, crop.height) as unknown as HTMLCanvasElement;
      });
      await expect(renderPrintCanvas(completeDoc, nextLabel)).resolves.toBeDefined();
      await expect(renderPrintCanvas(clippedDoc, nextLabel)).rejects.toMatchObject({
        failure: { reason: { code: "barcode-edge" } },
      });
    } finally {
      await complete.dispose();
      await clipped.dispose();
    }
  });

  it("leaves legacy drafts, non-quarter angles, paper-only flips and invalid states unchanged", async () => {
    const legacyCases = [
      { left: 203.5, top: 180, angle: 0, scaleX: 1.51, flipX: false, flipY: false },
      { left: 203.5, top: 180, angle: 0, scaleX: 1.51, flipX: true, flipY: false },
      { left: 203.5, top: 180, angle: 90, scaleX: 1, flipX: false, flipY: false },
      { left: 203.5, top: 180, angle: 180, scaleX: 1, flipX: false, flipY: false },
      { left: 203.5, top: 180, angle: 270, scaleX: 1, flipX: false, flipY: true },
    ];
    for (const placement of legacyCases) {
      const legacyDoc = {
        version: "7.4.0",
        objects: [{ ...codeDoc(200).objects[0], ...placement }],
      } as unknown as FabricJson;
      const canvas = await loadCanvas(legacyDoc);
      try {
        const code = canvas.item(0) as Barcode;
        const start = (code as unknown as { sideMargin: number }).sideMargin + 0.5 - code.width / 2;
        const [a, b, c, d, x, y] = code.calcTransformMatrix();
        const horizontal = b === 0 && c === 0;
        const vertical = a === 0 && d === 0;
        expect(horizontal || vertical).toBe(true);
        const scale = horizontal ? a : b;
        const origin = horizontal ? x : y;
        const edge = origin + scale * start;
        const legacyStart = start + (Math.round(edge) - edge) / scale;
        expect((code as unknown as { barStart: number }).barStart).toBe(legacyStart);
        expect(code.toObject()).not.toHaveProperty("labelDeskBarSnapReversed");
      } finally {
        await canvas.dispose();
      }
    }
    const canvas = await loadCanvas({
      version: "7.4.0",
      objects: [{ ...codeDoc(67).objects[0], angle: 30 }],
    } as unknown as FabricJson);
    try {
      const code = canvas.item(0) as Barcode;
      const start = (code as unknown as { sideMargin: number }).sideMargin + 0.5 - code.width / 2;
      expect((code as unknown as { barStart: number }).barStart).toBe(start);
      code.set({ angle: 30.000001 });
      expect((code as unknown as { barStart: number }).barStart).toBe(start);
      await canvas.loadFromJSON({
        version: "7.4.0",
        objects: [{ ...codeDoc(67).objects[0], labelDeskBarSnapReversed: "z" }],
      });
      expect((canvas.item(0) as Barcode).toObject()).not.toHaveProperty("labelDeskBarSnapReversed");
    } finally {
      await canvas.dispose();
    }
    const paperCanvas = await loadCanvas(codeDoc(67));
    try {
      const code = paperCanvas.item(0) as Barcode;
      const before = stripeInterval(code);
      // Paper-only swaps label geometry without touching the objects or their
      // page-axis rounding state.
      const paperOnly = flipLabelGeometry(labelFor(11.81));
      expect(paperOnly).toEqual({ printDirection: "left", size: { width: 354, height: 591 } });
      expect((code as unknown as { barStart: number }).barStart).toBe(-67);
      expect(stripeInterval(code)).toEqual(before);
      expect(code.toObject()).not.toHaveProperty("labelDeskBarSnapReversed");
    } finally {
      await paperCanvas.dispose();
    }
  });
});
