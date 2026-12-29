// @vitest-environment happy-dom
import { expect, it, vi } from "vitest";
import { Group, Rect } from "fabric";
import { PageColorType } from "@mmote/niimbluelib";
import Barcode from "$/fabric-object/barcode";
import type { CustomCanvas } from "$/fabric-object/custom_canvas";
import { barcodeContribution } from "$/utils/barcode_edge";
import { screentone } from "$/utils/post_process";
import { rasterInk } from "$/utils/raster_ink";

it("classifies final ink using the painted barcode and the unchanged surrounding stack", () => {
  const code = new Barcode();
  const cover = new Rect();
  const hidden = new Rect({ visible: false });
  const group = new Group([code, cover, hidden], { backgroundColor: "red", opacity: 0.5 });
  const crop = { left: -1, top: 0, width: 4, height: 1 };
  const surface = (bytes: number[]) => ({
    getContext: () => ({ fillRect() {}, getImageData: () => ({ data: Uint8ClampedArray.from(bytes) }) }),
  });
  const pixels = (grays: number[]) => grays.flatMap(gray => [gray, gray, gray, 255]);
  const scene = {
    forEachObject: (visit: (obj: Group) => void) => visit(group),
    toCanvasElement: vi.fn(() => {
      expect(cover.visible).toBe(true);
      expect(group.backgroundColor).toBe("red");
      return surface(pixels(code.visible ? [255, 0, 0, 0] : [255, 0, 255, 0]));
    }),
    toPaintCanvasElement: vi.fn(() => {
      expect(cover.visible).toBe(false);
      expect(hidden.visible).toBe(false);
      expect(group.backgroundColor).toBe("");
      expect(group.opacity).toBe(0.5);
      return surface([0,0,0,0, 0,0,0,0, 0,0,0,153, 0,0,0,153]);
    }),
  };
  const ink = barcodeContribution(scene as unknown as CustomCanvas, code, crop, image => image);
  // White, decoration only, barcode-dependent black, and shared black.
  expect([0, 1, 2, 3].map(ink)).toEqual([false, false, true, "shared"]);
  expect(ink(3)).toBe("shared");
  expect(scene.toCanvasElement).toHaveBeenCalledTimes(2);
  expect(scene.toPaintCanvasElement).toHaveBeenCalledTimes(1);
  expect(code.visible && cover.visible).toBe(true);
  expect(hidden.visible).toBe(false);
  expect(group.backgroundColor).toBe("red");
});

it("keeps a different colour plane from sharing the black barcode bars", () => {
  const code = new Barcode();
  const crop = { left: 0, top: 0, width: 3, height: 1 };
  const surface = (bytes: number[]) => ({
    getContext: () => ({ fillRect() {}, getImageData: () => ({ data: Uint8ClampedArray.from(bytes) }) }),
  });
  // The full page carries a black bar in every column. Without the barcode
  // those columns are, in order, white paper, the red second plane, and a
  // same-plane black fill.
  const without = [255, 255, 255, 255, 255, 0, 0, 255, 0, 0, 0, 255];
  const coverage = [0, 0, 0, 255, 0, 0, 0, 255, 0, 0, 0, 255];
  const scene = {
    forEachObject: () => undefined,
    toCanvasElement: vi.fn(() => surface(without)),
    toPaintCanvasElement: vi.fn(() => surface(coverage)),
  };
  const full = { data: Uint8ClampedArray.from([0, 0, 0, 255, 0, 0, 0, 255, 0, 0, 0, 255]),
    width: 3, height: 1 } as ImageData;
  const ink = barcodeContribution(scene as unknown as CustomCanvas, code, crop, image => image,
    full, rasterInk(PageColorType.DoubleColor));
  // A red second plane cannot make a black bar ambiguous; only the same black
  // plane keeps the existing attribution pause.
  expect([0, 1, 2].map(ink)).toEqual([true, true, "shared"]);
});

it("classifies grayscale ink by the SDK level rather than any non-white pixel", () => {
  const code = new Barcode();
  const crop = { left: 0, top: 0, width: 4, height: 1 };
  const surface = (bytes: number[]) => ({
    getContext: () => ({
      fillRect() {},
      getImageData: () => ({ data: Uint8ClampedArray.from(bytes) }),
    }),
  });
  // Full page: white, near-white level 0, barcode black, shared black.
  const full = Uint8ClampedArray.from([
    255, 255, 255, 255, 247, 247, 247, 255, 0, 0, 0, 255, 0, 0, 0, 255,
  ]);
  const without = [255, 255, 255, 255, 247, 247, 247, 255, 255, 255, 255, 255, 0, 0, 0, 255];
  const coverage = [0, 0, 0, 255, 0, 0, 0, 255, 0, 0, 0, 255, 0, 0, 0, 255];
  const scene = {
    forEachObject: () => undefined,
    toCanvasElement: vi.fn(() => surface(without)),
    toPaintCanvasElement: vi.fn(() => surface(coverage)),
  };
  const paper = { data: full, width: 4, height: 1 } as ImageData;
  const ink = barcodeContribution(scene as unknown as CustomCanvas, code, crop, image => image,
    paper, rasterInk(PageColorType.Grayscale));
  // 247 is level 0, so it is blank even though a single-color task prints it.
  expect([0, 1, 2, 3].map(ink)).toEqual([false, false, true, "shared"]);
});

it("anchors a rotation-based screen to page coordinates in every reference window", () => {
  const code = new Barcode();
  const group = new Group([code]);
  const target = { x: -1, y: 16 };
  const surface = (bytes: number[], width: number, height: number) => ({
    getContext: () => ({
      fillRect() {},
      getImageData: () => ({ data: Uint8ClampedArray.from(bytes), width, height }),
    }),
  });
  const scene = {
    forEachObject: (visit: (obj: Group) => void) => visit(group),
    toCanvasElement: vi.fn((_multiplier?: number, crop?: { left: number; top: number; width: number; height: number }) => {
      if (!crop) return surface([], 0, 0);
      const data = new Uint8ClampedArray(crop.width * crop.height * 4).fill(255);
      if (code.visible) {
        const x = target.x - crop.left;
        const y = target.y - crop.top;
        if (x >= 0 && x < crop.width && y >= 0 && y < crop.height) {
          const i = (y * crop.width + x) * 4;
          data[i] = data[i + 1] = data[i + 2] = 119;
        }
      }
      return surface([...data], crop.width, crop.height);
    }),
    toPaintCanvasElement: vi.fn((crop: { width: number; height: number }) => {
      const data = new Uint8ClampedArray(crop.width * crop.height * 4);
      for (let i = 3; i < data.length; i += 4) data[i] = 255;
      return surface([...data], crop.width, crop.height);
    }),
  };
  // The same page pixel must get the same screen cell whether the reference
  // window starts at the canonical -24 border or at another crop origin.
  const process = (image: ImageData, originX: number, originY: number) =>
    screentone(image, 140, 5, 17, 127, originX, originY);
  for (const window of [
    { left: -24, top: -24, width: 752, height: 80 },
    { left: -8, top: -8, width: 720, height: 48 },
  ]) {
    const ink = barcodeContribution(scene as unknown as CustomCanvas, code, window, process);
    const pixel = (target.y - window.top) * window.width + target.x - window.left;
    expect(ink(pixel), JSON.stringify(window)).toBe(false);
  }
});
