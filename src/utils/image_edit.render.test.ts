// @vitest-environment happy-dom
import { afterEach, describe, expect, it, vi } from "vitest";
import * as fabric from "fabric";
import {
  ImageToneRenderError,
  filterFinalBinarySolidMask,
  imageToneMasksFromMarkers,
  imageToneSceneSummary,
  isFinalBinaryPixel,
  mergeToneProcessedPages,
  prepareImageToneForObjects,
  resetImageToneSettings,
  visibleTonedImages,
  withImageToneRenderMode,
  writeImageToneSettings,
} from "./image_edit";

type FakeBuffer = { data: Uint8ClampedArray; width: number; height: number };

class FakeCanvasContext {
  canvas: HTMLCanvasElement;
  globalCompositeOperation = "source-over";
  globalAlpha = 1;
  imageSmoothingEnabled = true;
  fillStyle = "";
  drawCalls: Array<{ smoothing: boolean }> = [];
  private stack: Array<{ composite: string; alpha: number; smoothing: boolean }> = [];
  private buffer?: FakeBuffer;

  constructor(canvas: HTMLCanvasElement) {
    this.canvas = canvas;
  }

  private ensure(): FakeBuffer {
    const width = Math.max(1, this.canvas.width || 1);
    const height = Math.max(1, this.canvas.height || 1);
    if (!this.buffer || this.buffer.width !== width || this.buffer.height !== height) {
      this.buffer = { data: new Uint8ClampedArray(width * height * 4), width, height };
    }
    return this.buffer;
  }

  save() {
    this.stack.push({
      composite: this.globalCompositeOperation, alpha: this.globalAlpha,
      smoothing: this.imageSmoothingEnabled,
    });
  }
  restore() {
    const previous = this.stack.pop();
    if (previous) {
      this.globalCompositeOperation = previous.composite;
      this.globalAlpha = previous.alpha;
      this.imageSmoothingEnabled = previous.smoothing;
    }
  }
  transform() {}
  private parseFill(): [number, number, number] {
    if (this.fillStyle === "#000000" || this.fillStyle === "black") return [0, 0, 0];
    if (this.fillStyle === "#ffffff" || this.fillStyle === "white") return [255, 255, 255];
    return [128, 128, 128];
  }
  fillRect(left: number, top: number, width: number, height: number) {
    const buffer = this.ensure();
    const [r, g, b] = this.parseFill();
    const x0 = Math.max(0, Math.trunc(left));
    const y0 = Math.max(0, Math.trunc(top));
    const x1 = Math.min(buffer.width, Math.trunc(left + width));
    const y1 = Math.min(buffer.height, Math.trunc(top + height));
    for (let y = y0; y < y1; y++) {
      for (let x = x0; x < x1; x++) {
        const offset = (y * buffer.width + x) * 4;
        if (this.globalCompositeOperation === "destination-over") {
          const alpha = buffer.data[offset + 3] / 255;
          const source = Math.max(0, Math.min(1, this.globalAlpha));
          const mix = source * (1 - alpha);
          buffer.data[offset] = Math.round(r * mix + buffer.data[offset] * (1 - mix));
          buffer.data[offset + 1] = Math.round(g * mix + buffer.data[offset + 1] * (1 - mix));
          buffer.data[offset + 2] = Math.round(b * mix + buffer.data[offset + 2] * (1 - mix));
          buffer.data[offset + 3] = Math.round((source * 255) + buffer.data[offset + 3] * (1 - source));
        } else if (this.globalCompositeOperation === "source-in") {
          if (!buffer.data[offset + 3]) continue;
          buffer.data[offset] = r;
          buffer.data[offset + 1] = g;
          buffer.data[offset + 2] = b;
        } else {
          buffer.data.set([r, g, b, 255], offset);
        }
      }
    }
  }
  drawImage(source: CanvasImageSource, _sx: number, _sy: number, _sw: number, _sh: number,
    _dx: number, _dy: number, destWidth: number, destHeight: number) {
    this.drawCalls.push({ smoothing: this.imageSmoothingEnabled });
    const width = Math.max(1, Math.min(this.canvas.width || destWidth, destWidth));
    const height = Math.max(1, Math.min(this.canvas.height || destHeight, destHeight));
    const color = (source as unknown as { __testColor?: number[] }).__testColor ?? [128, 128, 128, 255];
    const buffer = { data: new Uint8ClampedArray(width * height * 4), width, height };
    for (let index = 0; index < width * height; index++) buffer.data.set(color, index * 4);
    this.buffer = buffer;
  }
  getImageData(_x: number, _y: number, width: number, height: number) {
    if (this.buffer && this.buffer.width === width && this.buffer.height === height) {
      return { data: new Uint8ClampedArray(this.buffer.data), width, height };
    }
    return { data: new Uint8ClampedArray(this.ensure().data), width: this.ensure().width, height: this.ensure().height };
  }
  putImageData(imageData: { data: Uint8ClampedArray; width: number; height: number }) {
    this.buffer = {
      data: new Uint8ClampedArray(imageData.data),
      width: imageData.width,
      height: imageData.height,
    };
  }
  paintRect(left: number, top: number, width: number, height: number, alpha = 1) {
    const buffer = this.ensure();
    const source = Math.max(0, Math.min(1, alpha * this.globalAlpha));
    for (let y = Math.max(0, top); y < Math.min(buffer.height, top + height); y++) {
      for (let x = Math.max(0, left); x < Math.min(buffer.width, left + width); x++) {
        const index = (y * buffer.width + x) * 4 + 3;
        if (this.globalCompositeOperation === "destination-out") {
          buffer.data[index] = Math.round(buffer.data[index] * (1 - source));
        } else {
          buffer.data[index] = Math.min(255, Math.round(source * 255 + buffer.data[index] * (1 - source)));
        }
      }
    }
  }
}

const contexts = new WeakMap<HTMLCanvasElement, FakeCanvasContext>();

const installCanvasContext = () => {
  vi.spyOn(HTMLCanvasElement.prototype, "getContext").mockImplementation(function (this: HTMLCanvasElement) {
    let context = contexts.get(this);
    if (!context) {
      context = new FakeCanvasContext(this);
      contexts.set(this, context);
    }
    return context as unknown as CanvasRenderingContext2D;
  });
};

const toneImage = (width = 10, height = 5, color = [40, 40, 40, 255], opacity = 1) => {
  const element = {
    src: "data:image/png;base64,AA==", naturalWidth: width, naturalHeight: height,
    width, height, __testColor: color,
  } as unknown as HTMLImageElement & { __testColor: number[] };
  return new fabric.FabricImage(element, { width, height, opacity });
};

const internals = (image: fabric.FabricImage) => image as unknown as {
  _element?: HTMLCanvasElement | HTMLImageElement;
  _originalElement?: HTMLImageElement;
  _filterScalingX?: number;
  _filterScalingY?: number;
};

afterEach(() => vi.restoreAllMocks());

describe("image tone render preparation", () => {
  it("renders local tone at the actual output pixel scale and restores Fabric's element", () => {
    installCanvasContext();
    const image = toneImage(10, 5, [40, 40, 40, 255]);
    image.set({ scaleX: 1.5, scaleY: 1 });
    writeImageToneSettings(image, { contrast: 0, threshold: 128, dither: "none" });
    const original = internals(image)._element;
    const scale = { x: 1, y: 1 };

    const restore = prepareImageToneForObjects([image], 2);
    const prepared = internals(image)._element as HTMLCanvasElement;
    expect(prepared).toBeInstanceOf(HTMLCanvasElement);
    expect({ width: prepared.width, height: prepared.height }).toEqual({ width: 30, height: 10 });
    expect(internals(image)._filterScalingX).toBeCloseTo(3, 8);
    expect(internals(image)._filterScalingY).toBeCloseTo(2, 8);
    const context = contexts.get(prepared)!;
    const pixels = context.getImageData(0, 0, prepared.width, prepared.height);
    expect([...pixels.data.slice(0, 4)]).toEqual([0, 0, 0, 255]);
    restore();
    expect(internals(image)._element).toBe(original);
    expect(internals(image)._filterScalingX).toBe(1);
    expect(internals(image)._filterScalingY).toBe(1);

    // The same settings and output scale reuse the cached toned canvas.
    const restoreAgain = prepareImageToneForObjects([image], 2);
    expect(internals(image)._element).toBe(prepared);
    restoreAgain();
    expect(internals(image)._element).toBe(original);

    // Changing the tone settings rebuilds the toned canvas from the original.
    writeImageToneSettings(image, { contrast: 20, threshold: 128, dither: "ordered" });
    const restoreChanged = prepareImageToneForObjects([image], 2);
    expect(internals(image)._element).not.toBe(prepared);
    restoreChanged();

    // Reset removes the local preparation entirely.
    resetImageToneSettings(image);
    const restoreReset = prepareImageToneForObjects([image], 2);
    expect(internals(image)._element).toBe(original);
    restoreReset();
    expect(image.labelDeskImageTone).toBeUndefined();
    expect(image.filters).toEqual([]);
    expect(scale).toEqual({ x: 1, y: 1 });
  });

  it("keeps the resource budget for oversized output scales", () => {
    installCanvasContext();
    const image = toneImage(20, 10, [40, 40, 40, 255]);
    image.set({ scaleX: 1000, scaleY: 1000 });
    writeImageToneSettings(image, { contrast: 0, threshold: 128, dither: "none" });
    const original = internals(image)._element;
    const restore = prepareImageToneForObjects([image], 1);
    const prepared = internals(image)._element as HTMLCanvasElement;
    // The source is 20x10; the existing 50M pixel budget limits the scale to
    // 500x, so the temporary raster is exactly 10000x5000 instead of 20000x10000.
    expect({ width: prepared.width, height: prepared.height }).toEqual({ width: 10000, height: 5000 });
    expect(internals(image)._filterScalingX).toBe(500);
    expect(internals(image)._filterScalingY).toBe(500);
    restore();
    expect(internals(image)._element).toBe(original);
  });

  it("marks local pixels by visible contribution and keeps unrelated reference pixels", () => {
    const make = (values: number[]) => ({
      data: new Uint8ClampedArray(values),
      width: 2, height: 2,
    }) as unknown as ImageData;
    // Marker black vs white over white: opaque fully visible (255), hidden by an
    // opaque later object (0), and partially visible under transparency (128).
    const black = make([
      0, 0, 0, 255, 100, 100, 100, 255,
      200, 200, 200, 255, 0, 0, 0, 255,
    ]);
    const white = make([
      255, 255, 255, 255, 100, 100, 100, 255,
      200, 200, 200, 255, 128, 128, 128, 255,
    ]);
    const masks = imageToneMasksFromMarkers(black, white);
    expect([...masks.visible!]).toEqual([1, 0, 0, 1]);
    expect([...masks.solid!]).toEqual([1, 0, 0, 0]);

    const reference = make([
      10, 10, 10, 255, 20, 20, 20, 255,
      30, 30, 30, 255, 40, 40, 40, 255,
    ]);
    const local = make([
      1, 1, 1, 255, 2, 2, 2, 255,
      3, 3, 3, 255, 4, 4, 4, 255,
    ]);
    const merged = mergeToneProcessedPages(reference, local, masks.visible);
    expect([...merged.data]).toEqual([
      1, 1, 1, 255, 20, 20, 20, 255,
      30, 30, 30, 255, 4, 4, 4, 255,
    ]);
    expect(mergeToneProcessedPages(reference, local, undefined)).toBe(reference);
  });

  it("keeps only final opaque black/white composite pixels in a marker solid mask", () => {
    const composite = {
      data: new Uint8ClampedArray([
        0, 0, 0, 255,
        255, 255, 255, 255,
        191, 191, 191, 255,
        64, 64, 64, 255,
        0, 0, 0, 0,
        0, 0, 0, 255,
      ]),
    };
    expect([
      isFinalBinaryPixel(composite.data, 0),
      isFinalBinaryPixel(composite.data, 4),
      isFinalBinaryPixel(composite.data, 8),
      isFinalBinaryPixel(composite.data, 12),
      isFinalBinaryPixel(composite.data, 16),
      isFinalBinaryPixel(composite.data, 20),
    ]).toEqual([true, true, false, false, false, true]);
    // All six pixels have opaque marker coverage (diff 255), including the
    // two translucent-overlap grays and the transparent pixel.
    const filtered = filterFinalBinarySolidMask(new Uint8Array([1, 1, 1, 1, 1, 1]), composite);
    expect([...filtered!]).toEqual([1, 1, 0, 0, 0, 1]);
    expect(filterFinalBinarySolidMask(new Uint8Array([0, 0, 0, 0, 0, 0]), composite)).toBeUndefined();
    expect(filterFinalBinarySolidMask(undefined, composite)).toBeUndefined();
  });

  it("keeps binary smoothing off only during the image draw and restores group caching", () => {
    installCanvasContext();
    const image = toneImage(10, 5, [40, 40, 40, 255]);
    writeImageToneSettings(image, { contrast: 0, threshold: 128, dither: "none" });
    const group = new fabric.Group([image]);
    group.objectCaching = true;
    const original = internals(image)._element;
    const restore = prepareImageToneForObjects([image], 1, { strict: true });
    const prepared = internals(image)._element as HTMLCanvasElement;
    expect(prepared).toBeInstanceOf(HTMLCanvasElement);
    expect(image.imageSmoothing).toBe(false);
    expect(group.objectCaching).toBe(false);
    const context = contexts.get(prepared)!;
    image._render(context as unknown as CanvasRenderingContext2D);
    expect(context.drawCalls.at(-1)?.smoothing).toBe(false);
    restore();
    expect(internals(image)._element).toBe(original);
    expect(image.imageSmoothing).toBe(true);
    expect(group.objectCaching).toBe(true);
  });

  it("renders black/white marker canvases preserving alpha and failing strictly", () => {
    installCanvasContext();
    const image = toneImage(10, 5, [40, 40, 40, 255]);
    writeImageToneSettings(image, { contrast: 20, threshold: 0, dither: "none" });
    const original = internals(image)._element;
    const black = withImageToneRenderMode({ kind: "marker", color: 0, binaryOnly: false }, () => {
      const restore = prepareImageToneForObjects([image], 1, { strict: true });
      const canvas = internals(image)._element as HTMLCanvasElement;
      expect(canvas).toBeInstanceOf(HTMLCanvasElement);
      expect({ width: canvas.width, height: canvas.height }).toEqual({ width: 10, height: 5 });
      const pixels = contexts.get(canvas)!.getImageData(0, 0, 10, 5);
      expect([...pixels.data.slice(0, 4)]).toEqual([0, 0, 0, 255]);
      restore();
      return canvas;
    });
    const white = withImageToneRenderMode({ kind: "marker", color: 1, binaryOnly: false }, () => {
      const restore = prepareImageToneForObjects([image], 1, { strict: true });
      const canvas = internals(image)._element as HTMLCanvasElement;
      // Recolored in place from the cached alpha marker.
      expect(canvas).toBe(black);
      const pixels = contexts.get(canvas)!.getImageData(0, 0, 10, 5);
      expect([...pixels.data.slice(0, 4)]).toEqual([255, 255, 255, 255]);
      restore();
      return canvas;
    });
    expect(white).toBe(black);
    expect(internals(image)._element).toBe(original);

    // A strict print/preview render must report a failed tone canvas instead of
    // silently leaving the unprocessed source bitmap in place.
    vi.spyOn(HTMLCanvasElement.prototype, "getContext").mockReturnValue(null);
    expect(() => prepareImageToneForObjects([image], 1, { strict: true }))
      .toThrow(ImageToneRenderError);
    // Non-strict editor rendering keeps the existing fallback path.
    expect(() => prepareImageToneForObjects([image], 1)).not.toThrow();
  });

  it("summarises visible tone images recursively and ignores hidden groups", () => {
    const contrast = toneImage(10, 5, [40, 40, 40, 255]);
    writeImageToneSettings(contrast, { contrast: 25, threshold: 0, dither: "none" });
    const binary = toneImage(10, 5, [40, 40, 40, 255]);
    writeImageToneSettings(binary, { contrast: 0, threshold: 128, dither: "order" as never });
    const hidden = toneImage(10, 5, [40, 40, 40, 255]);
    writeImageToneSettings(hidden, { contrast: 0, threshold: 128, dither: "none" });
    const group = new fabric.Group([contrast, binary]);
    expect(imageToneSceneSummary([group])).toEqual({ any: true, binary: true, contrast: true });
    group.visible = false;
    expect(imageToneSceneSummary([group])).toEqual({ any: false, binary: false, contrast: false });
    expect(imageToneSceneSummary([hidden])).toEqual({ any: true, binary: true, contrast: false });
  });

  it("lists visible toned images in paint order, including grouped children", () => {
    const first = toneImage(10, 5, [40, 40, 40, 255]);
    writeImageToneSettings(first, { contrast: 20, threshold: 0, dither: "none" });
    const plain = toneImage(10, 5, [40, 40, 40, 255]);
    const second = toneImage(10, 5, [40, 40, 40, 255]);
    writeImageToneSettings(second, { contrast: 0, threshold: 128, dither: "none" });
    const hidden = toneImage(10, 5, [40, 40, 40, 255]);
    writeImageToneSettings(hidden, { contrast: 20, threshold: 0, dither: "none" });
    hidden.visible = false;
    const group = new fabric.Group([second, plain]);
    const transparentGroup = new fabric.Group([plain]);
    transparentGroup.opacity = 0;
    const result = visibleTonedImages([first, group, hidden, transparentGroup]);
    expect(result).toEqual([first, second]);
    group.visible = false;
    expect(visibleTonedImages([first, group, hidden])).toEqual([first]);
  });

  it("isolates selected toned image combinations while suppressing all peers", () => {
    installCanvasContext();
    const target = toneImage(6, 4, [40, 40, 40, 255]);
    writeImageToneSettings(target, { contrast: 20, threshold: 0, dither: "none" });
    const peer = toneImage(6, 4, [40, 40, 40, 255]);
    writeImageToneSettings(peer, { contrast: 60, threshold: 128, dither: "ordered" });
    const other = toneImage(6, 4, [40, 40, 40, 255]);
    writeImageToneSettings(other, { contrast: 0, threshold: 128, dither: "none" });
    const targetOriginal = internals(target)._element;
    const peerOriginal = internals(peer)._element;
    const otherOriginal = internals(other)._element;

    withImageToneRenderMode({ kind: "normal", only: new Set([target]) }, () => {
      const restore = prepareImageToneForObjects([target, peer, other], 1, { strict: true });
      expect(internals(target)._element).toBeInstanceOf(HTMLCanvasElement);
      expect(internals(target)._element).not.toBe(targetOriginal);
      expect(internals(peer)._element).toBe(peerOriginal);
      expect(internals(other)._element).toBe(otherOriginal);
      restore();
    });
    expect(internals(target)._element).toBe(targetOriginal);

    withImageToneRenderMode({ kind: "normal", only: new Set([target, peer]) }, () => {
      const restore = prepareImageToneForObjects([target, peer, other], 1, { strict: true });
      expect(internals(target)._element).toBeInstanceOf(HTMLCanvasElement);
      expect(internals(peer)._element).toBeInstanceOf(HTMLCanvasElement);
      expect(internals(peer)._element).not.toBe(peerOriginal);
      expect(internals(other)._element).toBe(otherOriginal);
      restore();
    });
    expect(internals(target)._element).toBe(targetOriginal);
    expect(internals(peer)._element).toBe(peerOriginal);

    withImageToneRenderMode({ kind: "marker", color: 0, binaryOnly: false, only: new Set([peer]) }, () => {
      const restore = prepareImageToneForObjects([target, peer, other], 1, { strict: true });
      expect(internals(target)._element).toBe(targetOriginal);
      expect(internals(other)._element).toBe(otherOriginal);
      expect(internals(peer)._element).toBeInstanceOf(HTMLCanvasElement);
      expect(internals(peer)._element).not.toBe(peerOriginal);
      restore();
    });
    expect(internals(target)._element).toBe(targetOriginal);
    expect(internals(peer)._element).toBe(peerOriginal);
    expect(internals(other)._element).toBe(otherOriginal);
  });

  it("prepares marker and suppress passes recursively for grouped images and dirties the group", () => {
    installCanvasContext();
    const image = toneImage(10, 5, [40, 40, 40, 255]);
    writeImageToneSettings(image, { contrast: 0, threshold: 128, dither: "ordered" });
    const group = new fabric.Group([image]);
    const original = internals(image)._element;
    group.dirty = false;
    withImageToneRenderMode({ kind: "marker", color: 0, binaryOnly: true }, () => {
      const restore = prepareImageToneForObjects([group], 1, { strict: true });
      expect(internals(image)._element).toBeInstanceOf(HTMLCanvasElement);
      expect(group.dirty).toBe(true);
      restore();
    });
    expect(internals(image)._element).toBe(original);
    group.dirty = false;
    withImageToneRenderMode({ kind: "suppress" }, () => {
      const restore = prepareImageToneForObjects([group], 1, { strict: true });
      expect(internals(image)._element).toBe(original);
      expect(group.dirty).toBe(true);
      restore();
    });
    expect(internals(image)._element).toBe(original);
  });
});
