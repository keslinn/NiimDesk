import { describe, expect, it, vi } from "vitest";
import * as fabric from "fabric";
import {
  applyCropInset, applyCropInsets, applyImageToneToImageData, DEFAULT_IMAGE_TONE, hasImageTone,
  isBinaryImageTone, isDefaultImageTone, normalizeImageToneSettings, readCropInsets,
  readImageToneSettings, resetImageToneSettings, writeImageToneSettings, type ImageToneSettings,
} from "./image_edit";

type MockState = { cropX: number; cropY: number; width: number; height: number; scaleX: number; scaleY: number };

const mockImage = (originalWidth = 100, originalHeight = 50) => {
  const state: MockState = {
    cropX: 0,
    cropY: 0,
    width: originalWidth,
    height: originalHeight,
    scaleX: 2,
    scaleY: 2,
  };
  const image = {
    ...state,
    getOriginalSize: () => ({ width: originalWidth, height: originalHeight }),
    getScaledWidth: () => image.width * image.scaleX,
    getScaledHeight: () => image.height * image.scaleY,
    getCenterPoint: () => new fabric.Point(50, 25),
    set(values: Partial<MockState>) { Object.assign(image, values); return image; },
    setPositionByOrigin: vi.fn(),
    setCoords: vi.fn(),
  };
  return image as unknown as fabric.FabricImage;
};

/** A real Fabric image so the test can inspect the rectangle Fabric actually draws. */
const fabricImage = (width: number, height: number) => {
  const element = {
    naturalWidth: width,
    naturalHeight: height,
    width,
    height,
    src: "data:image/png;base64,AA==",
  } as unknown as HTMLImageElement;
  return new fabric.FabricImage(element, { width, height });
};

const drawImageArgs = (image: fabric.FabricImage) => {
  const calls: unknown[][] = [];
  (image as unknown as { _renderFill(ctx: unknown): void })._renderFill({
    drawImage: (...args: unknown[]) => calls.push(args),
  });
  expect(calls).toHaveLength(1);
  return calls[0] as [HTMLImageElement, number, number, number, number, number, number, number, number];
};

describe("image crop helpers", () => {
  it("reads crop insets as percentages", () => {
    const image = mockImage();
    image.cropX = 10;
    image.cropY = 5;
    image.width = 70;
    image.height = 35;
    expect(readCropInsets(image)).toEqual({ left: 10, top: 10, right: 20, bottom: 20 });
  });

  it("preserves the displayed frame while applying crop", () => {
    const image = mockImage();
    applyCropInsets(image, { left: 10, top: 10, right: 10, bottom: 10 });
    expect({ cropX: image.cropX, cropY: image.cropY, width: image.width, height: image.height }).toEqual({
      cropX: 10,
      cropY: 5,
      width: 80,
      height: 40,
    });
    expect(image.scaleX).toBe(2.5);
    expect(image.scaleY).toBe(2.5);
  });

  it("keeps a 25% left crop of a 30x30 image inside the source and fills the frame", () => {
    const image = fabricImage(30, 30);
    applyCropInset(image, "left", 25);
    expect({ cropX: image.cropX, width: image.width }).toEqual({ cropX: 8, width: 22 });
    expect((image.cropX ?? 0) + (image.width ?? 0)).toBeLessThanOrEqual(30);

    // Fabric clips the source to 22 px. The destination must clip by the same
    // amount, otherwise the last 1/23 of the displayed frame stays empty.
    const [, sx, sy, sw, sh, dx, dy, dw, dh] = drawImageArgs(image);
    expect([sx, sy, sw, sh]).toEqual([8, 0, 22, 30]);
    expect([dx, dy, dw, dh]).toEqual([-11, -15, 22, 30]);
    expect(dx).toBe(-(image.width ?? 0) / 2);
    expect(dw).toBe(image.width);
    expect(dw).toBe(sw);

    // The full-inset helper uses the same pixel edges, so its width can no
    // longer round past the source after the left edge was rounded up.
    const full = fabricImage(30, 30);
    applyCropInsets(full, { left: 25, top: 0, right: 0, bottom: 0 });
    expect({ cropX: full.cropX, width: full.width }).toEqual({ cropX: 8, width: 22 });

    // The ordinary 32x32 control keeps the 24 remaining source pixels.
    const control = fabricImage(32, 32);
    applyCropInset(control, "left", 25);
    expect({ cropX: control.cropX, width: control.width }).toEqual({ cropX: 8, width: 24 });

    // The other three sides use the same source-edge boundary.
    const right = fabricImage(30, 30);
    applyCropInset(right, "right", 25);
    expect({ cropX: right.cropX, width: right.width }).toEqual({ cropX: 0, width: 22 });
    const top = fabricImage(30, 30);
    applyCropInset(top, "top", 25);
    expect({ cropY: top.cropY, height: top.height }).toEqual({ cropY: 8, height: 22 });
    const bottom = fabricImage(30, 30);
    applyCropInset(bottom, "bottom", 25);
    expect({ cropY: bottom.cropY, height: bottom.height }).toEqual({ cropY: 0, height: 22 });
  });

  it("changes only the requested side and keeps the other source edges intact", () => {
    const image = fabricImage(64, 64);
    // A saved crop whose percentages are not whole numbers: top 1 px,
    // bottom 26 px, right 29 px. Re-reading it rounds those to 2, 41 and 45.
    image.set({ cropX: 0, cropY: 1, width: 35, height: 37, angle: 30, flipX: true });
    image.setCoords();
    expect(readCropInsets(image)).toEqual({ left: 0, top: 2, right: 45, bottom: 41 });
    const frame = { width: image.getScaledWidth(), height: image.getScaledHeight() };
    const center = image.getCenterPoint();

    applyCropInset(image, "left", 10);
    expect({ cropX: image.cropX, cropY: image.cropY, width: image.width, height: image.height })
      .toEqual({ cropX: 6, cropY: 1, width: 29, height: 37 });
    expect((image.cropX ?? 0) + (image.width ?? 0)).toBe(35);
    expect(image.getScaledWidth()).toBeCloseTo(frame.width, 8);
    expect(image.getScaledHeight()).toBeCloseTo(frame.height, 8);
    expect(image.getCenterPoint().x).toBeCloseTo(center.x, 8);
    expect(image.getCenterPoint().y).toBeCloseTo(center.y, 8);

    // Changing the right inset must not move the left or vertical edges.
    applyCropInset(image, "right", 10);
    expect(image.cropX).toBe(6);
    expect((image.cropX ?? 0) + (image.width ?? 0)).toBe(64 - 6);
    expect(image.cropY).toBe(1);
    expect(image.height).toBe(37);
    expect(image.angle).toBe(30);
    expect(image.flipX).toBe(true);
  });

  it("resets crop to the whole image without changing frame, centre or orientation", () => {
    const image = fabricImage(30, 30);
    image.set({ cropX: 8, cropY: 3, width: 14, height: 19, angle: 30, flipX: true, flipY: true, left: 45, top: 25 });
    image.setCoords();
    const frame = { width: image.getScaledWidth(), height: image.getScaledHeight() };
    const center = image.getCenterPoint();

    applyCropInsets(image, { left: 0, top: 0, right: 0, bottom: 0 });
    expect({ cropX: image.cropX, cropY: image.cropY, width: image.width, height: image.height })
      .toEqual({ cropX: 0, cropY: 0, width: 30, height: 30 });
    expect(image.getScaledWidth()).toBeCloseTo(frame.width, 8);
    expect(image.getScaledHeight()).toBeCloseTo(frame.height, 8);
    expect(image.getCenterPoint().x).toBeCloseTo(center.x, 8);
    expect(image.getCenterPoint().y).toBeCloseTo(center.y, 8);
    expect(image.angle).toBe(30);
    expect(image.flipX).toBe(true);
    expect(image.flipY).toBe(true);
  });
});


const toneImage = (pixels: number[][] | number[] | Uint8ClampedArray, width = 0, height = 1) => {
  if (!width) width = pixels.length;
  const data = new Uint8ClampedArray(width * height * 4);
  if (pixels instanceof Uint8ClampedArray || (Array.isArray(pixels) && typeof pixels[0] === "number")) {
    data.set(pixels as ArrayLike<number>);
  } else {
    (pixels as number[][]).forEach((pixel, index) => data.set(pixel, index * 4));
  }
  return { data, width, height } as unknown as ImageData;
};

const rgba = (r: number, g: number, b: number, a = 255) => [r, g, b, a];
const toneOf = (patch: Partial<ImageToneSettings>): ImageToneSettings => ({
  ...DEFAULT_IMAGE_TONE,
  ...patch,
});

describe("image tone settings", () => {
  it("normalizes defaults, bounds and malformed stored values", () => {
    expect(normalizeImageToneSettings(undefined)).toEqual(DEFAULT_IMAGE_TONE);
    expect(normalizeImageToneSettings(null)).toEqual(DEFAULT_IMAGE_TONE);
    expect(normalizeImageToneSettings({ contrast: 999, threshold: -4, dither: "ordered" }))
      .toEqual({ contrast: 100, threshold: 0, dither: "none" });
    expect(normalizeImageToneSettings({ contrast: -999, threshold: 999, dither: "ordered" }))
      .toEqual({ contrast: -100, threshold: 255, dither: "ordered" });
    expect(normalizeImageToneSettings({ contrast: 12.6, threshold: 128.4, dither: "unknown" }))
      .toEqual({ contrast: 13, threshold: 128, dither: "none" });
    expect(normalizeImageToneSettings({ contrast: Number.NaN, threshold: Number.POSITIVE_INFINITY, dither: "diffusion" }))
      .toEqual(DEFAULT_IMAGE_TONE);
    expect(isDefaultImageTone(DEFAULT_IMAGE_TONE)).toBe(true);
    expect(hasImageTone(toneOf({ contrast: 1 }))).toBe(true);
    expect(isBinaryImageTone(toneOf({ threshold: 1 }))).toBe(true);
    expect(isBinaryImageTone(toneOf({ contrast: 50 }))).toBe(false);
  });

  it("reads, writes, resets and keeps the original element and legacy filters", () => {
    const image = fabricImage(12, 8);
    expect(readImageToneSettings(image)).toEqual(DEFAULT_IMAGE_TONE);
    expect(image.filters).toEqual([]);
    const original = image.getSrc();
    const filter = new fabric.filters.Invert();
    image.filters.push(filter);

    expect(writeImageToneSettings(image, { contrast: 25, threshold: 140, dither: "ordered" }))
      .toEqual({ contrast: 25, threshold: 140, dither: "ordered" });
    expect(readImageToneSettings(image)).toEqual({ contrast: 25, threshold: 140, dither: "ordered" });
    expect(image.labelDeskImageTone).toEqual({ contrast: 25, threshold: 140, dither: "ordered" });
    // Local tone is an independent document property, not a Fabric filter.
    expect(image.filters).toEqual([filter]);
    expect(image.getSrc()).toBe(original);

    // A threshold of zero turns black/white conversion and dither off, but a
    // remaining contrast value is still kept.
    expect(writeImageToneSettings(image, { contrast: 25, threshold: 0, dither: "diffusion" }))
      .toEqual({ contrast: 25, threshold: 0, dither: "none" });
    expect(writeImageToneSettings(image, { contrast: 0, threshold: 0, dither: "none" }))
      .toEqual(DEFAULT_IMAGE_TONE);
    expect(image.labelDeskImageTone).toBeUndefined();
    expect(Object.prototype.hasOwnProperty.call(image.toObject(), "labelDeskImageTone")).toBe(false);

    writeImageToneSettings(image, { contrast: 10, threshold: 128, dither: "none" });
    resetImageToneSettings(image);
    expect(readImageToneSettings(image)).toEqual(DEFAULT_IMAGE_TONE);
    expect(image.labelDeskImageTone).toBeUndefined();
    expect(image.filters).toEqual([filter]);
    expect(image.getSrc()).toBe(original);
  });

  it("applies contrast to RGB while preserving alpha and transparent pixels", () => {
    const source = toneImage([
      rgba(100, 150, 200, 255),
      rgba(40, 60, 80, 128),
      rgba(10, 20, 30, 0),
    ]);
    const original = new Uint8ClampedArray(source.data);
    applyImageToneToImageData(source, toneOf({ contrast: 100 }));
    expect([...source.data.slice(0, 4)]).toEqual([72, 172, 255, 255]);
    expect(source.data[7]).toBe(128);
    expect(source.data[7]).not.toBe(original[7] === undefined ? -1 : 0);
    expect([...source.data.slice(8, 12)]).toEqual([10, 20, 30, 0]);

    const negative = toneImage([rgba(40, 220, 128, 255)]);
    applyImageToneToImageData(negative, toneOf({ contrast: -50 }));
    expect([...negative.data]).toEqual([84, 174, 128, 255]);

    const neutral = toneImage([rgba(17, 91, 203, 77)]);
    const before = new Uint8ClampedArray(neutral.data);
    applyImageToneToImageData(neutral, DEFAULT_IMAGE_TONE);
    expect([...neutral.data]).toEqual([...before]);
  });

  it("applies a plain black/white threshold to the selected raster only", () => {
    const image = toneImage([
      rgba(0, 0, 0, 255),
      rgba(127, 127, 127, 200),
      rgba(224, 224, 224, 255),
      rgba(224, 224, 224, 0),
    ]);
    applyImageToneToImageData(image, toneOf({ threshold: 128 }));
    expect([...image.data.slice(0, 4)]).toEqual([0, 0, 0, 255]);
    // The shared threshold uses luminance < threshold: 127 is black, 224 is
    // white, and the pixel's alpha channel stays untouched.
    expect([...image.data.slice(4, 8)]).toEqual([0, 0, 0, 200]);
    expect([...image.data.slice(8, 12)]).toEqual([255, 255, 255, 255]);
    expect([...image.data.slice(12, 16)]).toEqual([255, 255, 255, 0]);

    const lighter = toneImage([rgba(224, 224, 224, 255)]);
    applyImageToneToImageData(lighter, toneOf({ threshold: 225 }));
    expect([...lighter.data]).toEqual([0, 0, 0, 255]);
  });

  it("keeps transparent cut-out pixels out of local diffusion error", () => {
    const pixels = Array.from({ length: 16 }, (_, index) => {
      if (index === 0) return rgba(0, 0, 0, 0);
      return rgba(index % 2 === 0 ? 96 : 180, 0, 0, 255);
    });
    const source = toneImage(pixels, 4, 4);
    applyImageToneToImageData(source, toneOf({ threshold: 128, dither: "diffusion" }));
    expect([...source.data.slice(0, 4)]).toEqual([0, 0, 0, 0]);
    const opaque = [...source.data].filter((_, index) => index % 4 !== 3 && Math.floor(index / 4) !== 0);
    expect(new Set(opaque)).toEqual(new Set([0, 255]));
  });

  it("dithers locally with ordered and diffusion modes, with no cumulative result", () => {
    const pixels = Array.from({ length: 16 }, (_, index) => rgba(index < 8 ? 96 : 160, 0, 0, index === 15 ? 128 : 255));
    const source = toneImage(pixels, 8, 2);
    const plain = toneImage(pixels, 8, 2);
    applyImageToneToImageData(plain, toneOf({ threshold: 128 }));

    const ordered = toneImage(pixels, 8, 2);
    applyImageToneToImageData(ordered, toneOf({ threshold: 128, dither: "ordered" }));
    const orderedValues = [...ordered.data].filter((_, index) => index % 4 !== 3);
    expect(new Set(orderedValues)).toEqual(new Set([0, 255]));
    expect([...ordered.data].filter((_, index) => index % 4 !== 3))
      .not.toEqual([...plain.data].filter((_, index) => index % 4 !== 3));
    expect(ordered.data[15 * 4 + 3]).toBe(128);

    const darkerOrdered = toneImage(pixels, 8, 2);
    applyImageToneToImageData(darkerOrdered, toneOf({ threshold: 180, dither: "ordered" }));
    const blackCount = (image: ImageData) =>
      [...image.data].filter((value, index) => index % 4 === 0 && value === 0).length;
    expect(blackCount(darkerOrdered)).toBeGreaterThanOrEqual(blackCount(ordered));

    const diffusion = toneImage(pixels, 8, 2);
    applyImageToneToImageData(diffusion, toneOf({ threshold: 128, dither: "diffusion" }));
    const diffusionValues = [...diffusion.data].filter((_, index) => index % 4 !== 3);
    expect(new Set(diffusionValues)).toEqual(new Set([0, 255]));
    expect(diffusion.data[15 * 4 + 3]).toBe(128);

    // The pipeline always recomputes from the source, so editing or resetting
    // cannot accumulate filter output.
    const again = toneImage(pixels, 8, 2);
    applyImageToneToImageData(again, toneOf({ threshold: 128, dither: "ordered" }));
    expect([...again.data]).toEqual([...ordered.data]);
    const reset = toneImage(again.data, 8, 2);
    applyImageToneToImageData(reset, DEFAULT_IMAGE_TONE);
    expect([...reset.data]).toEqual([...again.data]);
  });
});
