// @vitest-environment happy-dom
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { configureFabric } from "$/defaults";
import { CustomCanvas } from "$/fabric-object/custom_canvas";
import Barcode from "$/fabric-object/barcode";
import { renderPrintCanvas } from "$/printer";
import { barcodeText } from "$/locale/barcode";
import { printFailureText } from "$/locale/print_failure";
import { adjustableBayer, bayer, grayscale, threshold } from "$/utils/post_process";
import { singleColorInk } from "$/utils/raster_ink";
import type { FabricJson, LabelProps } from "$/types";
import { contextFor, transparentSurface, whiteSurface } from "$/test/raster_context";

const label = (width = 240, height = 96, dpmm = 8): LabelProps =>
  ({ size: { width, height }, dpmm, printDirection: "top" });

function barcodeDoc(options: {
  encoding?: "EAN13" | "CODE128";
  text?: string;
  top: number;
  left?: number;
  textPosition?: "top" | "bottom";
  printText?: boolean;
  height?: number;
  fontSize?: number;
  scaleFactor?: number;
  angle?: number;
  flipX?: boolean;
  flipY?: boolean;
  opacity?: number;
}) {
  return {
    version: "7.4.0",
    objects: [{
      type: "Barcode", name: "Main",
      originX: "center", originY: "center",
      left: options.left ?? 120, top: options.top,
      encoding: options.encoding ?? "EAN13",
      text: options.text ?? (options.encoding === "CODE128" ? "Box-0123" : "590123412345"),
      scaleFactor: options.scaleFactor ?? 2,
      height: options.height ?? 72,
      textPosition: options.textPosition ?? "top",
      printText: options.printText ?? true,
      fontSize: options.fontSize ?? 12,
      fontFamily: "Noto Sans Variable",
      angle: options.angle ?? 0,
      flipX: options.flipX ?? false,
      flipY: options.flipY ?? false,
      opacity: options.opacity ?? 1,
      labelDeskBarcodeGeometry: "transform",
    }],
  } as unknown as FabricJson;
}

async function renderFailure(doc: FabricJson, props: LabelProps, options: Parameters<typeof renderPrintCanvas>[2] = {}) {
  let error: unknown;
  try {
    await renderPrintCanvas(doc, props, options);
  } catch (caught) {
    error = caught;
  }
  expect(error).toBeInstanceOf(Error);
  return error as Error & { failure?: unknown };
}

beforeEach(() => {
  configureFabric();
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
    this: CustomCanvas, _multiplier?: number, crop?: { left?: number; top?: number; width?: number; height?: number },
  ) {
    const width = crop?.width ?? this.width ?? 240;
    const height = crop?.height ?? this.height ?? 96;
    return whiteSurface(width, height) as unknown as HTMLCanvasElement;
  });
  vi.spyOn(CustomCanvas.prototype, "toPaintCanvasElement").mockImplementation(function (
    crop: { width: number; height: number },
  ) {
    return transparentSurface(crop.width, crop.height) as unknown as HTMLCanvasElement;
  });
});

afterEach(() => {
  vi.restoreAllMocks();
  vi.unstubAllGlobals();
});

describe("top barcode caption paper-edge protection", () => {
  it.each([
    { name: "EAN13 at 203 dpi", encoding: "EAN13" as const, dpmm: 8, width: 240, height: 96, complete: 36, good: 35, partial: 30, out: 24 },
    { name: "CODE128 at 300 dpi", encoding: "CODE128" as const, dpmm: 11.81, width: 240, height: 96, complete: 36, good: 34, partial: 30, out: 24 },
  ])("accepts complete glyphs and rejects real clipped ink for $name", async ({ encoding, dpmm, width, height, complete, good, partial, out }) => {
    const props = label(width, height, dpmm);
    for (const top of [complete, good]) {
      await expect(renderPrintCanvas(barcodeDoc({ encoding, top }), props)).resolves.toBeDefined();
    }
    for (const top of [partial, out]) {
      const error = await renderFailure(barcodeDoc({ encoding, top }), props);
      expect(error.failure).toMatchObject({
        reason: { code: "barcode-edge", overlap: false, caption: true },
      });
      expect(error.message).toMatch(/纸边截断了条码上置明文/);
    }
    // Returning the complete symbol inside restores preview/print.
    await expect(renderPrintCanvas(barcodeDoc({ encoding, top: complete }), props)).resolves.toBeDefined();
  });

  it("keeps the Y=35 complete glyphs with actual ink while the empty font box extends above paper", () => {
    const canvas = document.createElement("canvas");
    const code = new Barcode({
      encoding: "EAN13", text: "590123412345", printText: true, textPosition: "top",
      scaleFactor: 2, fontSize: 12, height: 72,
      originX: "center", originY: "center", left: 120, top: 35,
    });
    code.refreshFontMetrics(contextFor(canvas));
    code.setCoords();
    const process = (image: ImageData) => threshold(image, 140);
    const paper = { left: 0, top: 0, right: 240, bottom: 96 };
    // The object top-left is above the paper, but real glyph ink is inside.
    expect(code.hasTopCaptionInkOutside(paper, process, singleColorInk)).toBe(false);
    // An empty paper bounds proves the check is not vacuously passing: the
    // same actual glyphs are present and would be outside an empty paper.
    expect(code.hasTopCaptionInkOutside({ left: 0, top: 0, right: 0, bottom: 0 },
      process, singleColorInk)).toBe(true);
    code.set("top", 24);
    code.setCoords();
    expect(code.hasTopCaptionInkOutside(paper, process, singleColorInk)).toBe(true);
  });

  it("keeps both interface languages and reports the source row", async () => {
    expect(barcodeText.zh_cn.captionClipped).toContain("上置明文");
    expect(barcodeText.en.captionClipped).toContain("caption above the bars");
    expect(printFailureText("zh_cn", {
      reason: { code: "barcode-edge", row: 2, overlap: false, caption: true },
    })).toContain("第 2 行：纸边截断了条码上置明文");
    expect(printFailureText("en", {
      reason: { code: "barcode-edge", row: 2, overlap: false, caption: true },
    })).toContain("Row 2: The label edge cuts off the barcode caption above the bars");
  });

  it("checks horizontal glyph ink after the first EAN13 digit is cut at the left edge", async () => {
    const props = label(480, 240, 8);
    const left = 104;
    for (const x of [104, 100, 96, 95]) {
      const doc = barcodeDoc({ encoding: "EAN13", text: "590123412345", left: x, top: 60 });
      if (x === 104) {
        await expect(renderPrintCanvas(doc, props)).resolves.toBeDefined();
      } else {
        const error = await renderFailure(doc, props);
        expect(error.failure).toMatchObject({
          reason: { code: "barcode-edge", caption: true },
        });
      }
    }
    await expect(renderPrintCanvas(barcodeDoc({ encoding: "EAN13", left, top: 60 }), props))
      .resolves.toBeDefined();
  });

  it("uses the surviving bounds of an inner offset and whole-page mirror", async () => {
    const props = label(240, 96, 8);
    // The first digit's ink sits left of the first bar, so a -5 px inner shift
    // cuts the caption while leaving the bars complete.
    const doc = barcodeDoc({ encoding: "EAN13", left: 104, top: 36 });
    const offsetProps = { ...props, offset: { offsetType: "inner" as const, x: -5, y: 0 } };
    const error = await renderFailure(doc, offsetProps);
    expect(error.failure).toMatchObject({ reason: { code: "barcode-edge", caption: true } });
    // Mirroring swaps the surviving edge before the same offset is applied.
    await expect(renderPrintCanvas(doc, offsetProps, { postProcessMirror: true })).resolves.toBeDefined();
    // Without the offset the same complete caption prints.
    await expect(renderPrintCanvas(doc, props)).resolves.toBeDefined();
  });

  it("applies inner vertical offsets to the caption and recovers at zero", async () => {
    const props = label(240, 96, 8);
    const doc = barcodeDoc({ encoding: "EAN13", top: 36 });
    const clipped = { ...props, offset: { offsetType: "inner" as const, x: 0, y: -12 } };
    const error = await renderFailure(doc, clipped);
    expect(error.failure).toMatchObject({ reason: { code: "barcode-edge", caption: true } });
    await expect(renderPrintCanvas(doc, props)).resolves.toBeDefined();
    await expect(renderPrintCanvas(doc, { ...props, offset: { offsetType: "outer", x: 0, y: -12 } }))
      .resolves.toBeDefined();
  });

  it("leaves hidden and bottom captions on the legacy rendering path", async () => {
    const props = label(240, 96, 8);
    await expect(renderPrintCanvas(barcodeDoc({ top: 36, printText: false }), props)).resolves.toBeDefined();
    await expect(renderPrintCanvas(barcodeDoc({ top: 36, textPosition: "bottom" }), props)).resolves.toBeDefined();
    // A clipped bar with a top caption still reports the original bar reason
    // when the bar geometry itself is cut.
    const clippedBar = barcodeDoc({ encoding: "EAN13", top: 36, left: 20 });
    const error = await renderFailure(clippedBar, props);
    expect(error.failure).toMatchObject({ reason: { code: "barcode-edge", overlap: false } });
    expect((error.failure as { reason: Record<string, unknown> }).reason.caption).toBeUndefined();
    expect(error.message).toContain("纸边截断了条码。");
  });

  it("honours transparent/antialiased opacity through the page threshold", async () => {
    const props = label(240, 96, 8);
    // With the caption far above the paper, a faint object becomes white after
    // the normal 140 threshold, while a dark one still becomes ink.
    await expect(renderPrintCanvas(barcodeDoc({ top: 24, opacity: 0.4 }), props)).resolves.toBeDefined();
    const error = await renderFailure(barcodeDoc({ top: 24, opacity: 0.8 }), props);
    expect(error.failure).toMatchObject({ reason: { code: "barcode-edge", caption: true } });
  });

  it("accepts a complete B1 grayscale caption at the reported geometry and rejects clipping", async () => {
    const props = label(480, 240, 8);
    const doc = barcodeDoc({ encoding: "EAN13", text: "590123412345", left: 240, top: 42 });
    const options = { postProcess: "grayscale" as const, contrast: 60, brightness: 128 };
    const preview = await renderPrintCanvas(doc, props, options);
    // The grayscale post-process maps the white paper to 247 (level 0 on a
    // grayscale device, but non-white for the single-color B1 dot rule).
    const pixel = preview.getContext("2d")!.getImageData(0, 0, 1, 1).data;
    expect(Array.from(pixel.slice(0, 3))).toEqual([247, 247, 247]);
    const clipped = { ...props, offset: { offsetType: "inner" as const, x: 0, y: -18 } };
    const error = await renderFailure(doc, clipped, options);
    expect(error.failure).toMatchObject({ reason: { code: "barcode-edge", caption: true } });
    expect(error.message).toContain("纸边截断了条码上置明文");
    await expect(renderPrintCanvas(doc, props, options)).resolves.toBeDefined();
  });

  it.each(["threshold", "bayer", "bayer2", "bayer4", "bayer8", "floyd_steinberg", "grayscale"] as const)(
    "keeps complete, clipped and restored top captions consistent in %s mode", async mode => {
      const props = label(480, 240, 8);
      const doc = barcodeDoc({ encoding: "EAN13", text: "590123412345", left: 240, top: 42 });
      const options = { postProcess: mode, contrast: 60, brightness: 128 };
      await expect(renderPrintCanvas(doc, props, options)).resolves.toBeDefined();
      const clipped = { ...props, offset: { offsetType: "inner" as const, x: 0, y: -18 } };
      const error = await renderFailure(doc, clipped, options);
      expect(error.failure).toMatchObject({ reason: { code: "barcode-edge", caption: true } });
      await expect(renderPrintCanvas(doc, props, options)).resolves.toBeDefined();
    },
  );

  it.each(["bayer", "bayer2", "bayer4", "bayer8"] as const)(
    "passes page coordinates into the %s caption process for negative off-paper tile origins", async mode => {
      const props = label(240, 96, 8);
      const doc = barcodeDoc({ encoding: "EAN13", text: "590123412345", left: 120, top: 36 });
      let captured: ((image: ImageData, originX: number, originY: number) => ImageData) | undefined;
      const spy = vi.spyOn(Barcode.prototype, "hasTopCaptionInkOutside").mockImplementation(
        (_bounds, process) => {
          captured = process;
          return false;
        },
      );
      try {
        await renderPrintCanvas(doc, props, { postProcess: mode, threshold: 140 });
      } finally {
        spy.mockRestore();
      }
      expect(captured).toBeTypeOf("function");
      const originX = -3;
      const originY = -5;
      const pixels = [0, 45, 128, 157, 200, 255, 32, 96, 160, 224, 64, 192]
        .flatMap(gray => [gray, gray, gray, 255]);
      const input = () => new ImageData(new Uint8ClampedArray(pixels), 4, 3);
      const expected = mode === "bayer"
        ? adjustableBayer(input(), 140, originX, originY)
        : bayer(input(), Number(mode.slice("bayer".length)) as 2 | 4 | 8, originX, originY);
      const actual = captured!(input(), originX, originY);
      expect(Array.from(actual.data)).toEqual(Array.from(expected.data));
    },
  );

  it("ignores uncovered paper and a glyph colour that matches the processed paper", () => {
    const canvas = document.createElement("canvas");
    const code = new Barcode({
      encoding: "EAN13", text: "590123412345", printText: true, textPosition: "top",
      scaleFactor: 2, fontSize: 12, height: 72,
      originX: "center", originY: "center", left: 240, top: 42,
    });
    code.refreshFontMetrics(contextFor(canvas));
    code.setCoords();
    const paper = { left: 0, top: 0, right: 480, bottom: 240 };
    const gray = (image: ImageData) => grayscale(image, 60, 128);
    expect(code.hasTopCaptionInkOutside(paper, gray, singleColorInk)).toBe(false);
    expect(code.hasTopCaptionInkOutside({ left: 0, top: 20, right: 480, bottom: 240 },
      gray, singleColorInk)).toBe(true);
    // When the process maps both white paper and the black glyph to the same
    // delivered value, the glyph adds no ink mark even outside the paper.
    const flat = (image: ImageData) => grayscale(image, 0, 0);
    expect(code.hasTopCaptionInkOutside({ left: 0, top: 0, right: 0, bottom: 0 },
      flat, singleColorInk)).toBe(false);
  });

  it("keeps transparent margins out and follows partial coverage through the threshold", () => {
    const canvas = document.createElement("canvas");
    const code = new Barcode({
      encoding: "EAN13", text: "590123412345", printText: true, textPosition: "top",
      scaleFactor: 2, fontSize: 12, height: 72,
      originX: "center", originY: "center", left: 120, top: 24, opacity: 0.4,
    });
    code.refreshFontMetrics(contextFor(canvas));
    code.setCoords();
    const paper = { left: 0, top: 0, right: 240, bottom: 96 };
    const process = (image: ImageData) => threshold(image, 140);
    expect(code.hasTopCaptionInkOutside(paper, process, singleColorInk)).toBe(false);
    code.set("opacity", 0.8);
    code.setCoords();
    expect(code.hasTopCaptionInkOutside(paper, process, singleColorInk)).toBe(true);
  });

  it("follows actual glyph ink after rotation and flipping, not object boxes", () => {
    const code = new Barcode({
      encoding: "CODE128B", text: "ABC123", printText: true, textPosition: "top",
      scaleFactor: 2, fontSize: 12, height: 60,
      originX: "center", originY: "center", left: 120, top: 80,
    });
    const bounds = { left: 0, top: 0, right: 240, bottom: 96 };
    const process = (image: ImageData) => threshold(image, 140);
    expect(code.hasTopCaptionInkOutside(bounds, process, singleColorInk)).toBe(false);
    code.set({ angle: 180 });
    code.setCoords();
    expect(code.hasTopCaptionInkOutside(bounds, process, singleColorInk)).toBe(true);
    code.set({ angle: 0, flipY: true });
    code.setCoords();
    expect(code.hasTopCaptionInkOutside(bounds, process, singleColorInk)).toBe(true);
    code.set({ flipY: false, top: 60 });
    code.setCoords();
    expect(code.hasTopCaptionInkOutside(bounds, process, singleColorInk)).toBe(false);
  });
});
