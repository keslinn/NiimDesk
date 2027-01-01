import { describe, expect, it } from "vitest";
import type { CableStock } from "../utils/preprint";
import { checkCableImage } from "./cable";
import { previewSize, type PreviewPlan } from "./preview";

function raster(width: number, height: number, ink: (x: number, y: number) => number) {
  const data = new Uint8ClampedArray(width * height * 4);
  for (let y = 0; y < height; y++) for (let x = 0; x < width; x++) {
    const v = ink(x, y);
    data.set([v, v, v, v < 0 ? 0 : 255], (y * width + x) * 4);
  }
  return { width, height, data };
}
const dashedBody = (x: number, y: number) => Math.abs(y - 100) <= 1 && x % 22 < 14 ? 25 : 253;
const bottom: CableStock = { fold: "horizontal", foldMm: 12.5, tailSide: "bottom", tailMm: 30, printedFold: true, artwork: "body" };

describe("single cable PNG", () => {
  it("separates horizontal and vertical fold marks even on opaque artwork", () => {
    expect(checkCableImage(raster(304, 200, dashedBody))).toMatchObject({ kind: "detected", marked: true });
    expect(checkCableImage(raster(304, 200, () => 70))).toMatchObject({ kind: "detected", marked: false });
    const vertical = raster(600, 100, (x, y) => Math.abs(x - 300) <= 1 && y % 20 < 14 ? 15 : 177);
    expect(checkCableImage(vertical)).toEqual({ kind: "blocked", reason: "vertical" });
  });

  it("permits confirmation of a noisy rounded corner without enabling unrelated outlines", () => {
    const edge = raster(304, 200, (x, y) => {
      const u = Math.min(x, 303 - x), v = Math.min(y, 199 - y);
      if (u < 14 && v < 14 && Math.hypot(13.5 - u, 13.5 - v) > 14) return -1;
      if (v === 0 && u < 15) return -1;
      return dashedBody(x, y);
    });
    const original = edge.data.slice();
    expect(checkCableImage(edge)).toMatchObject({ kind: "confirm", marked: true });
    expect(edge.data).toEqual(original);
    for (const image of [
      raster(120, 80, () => -1),
      raster(120, 80, x => x === 60 ? -1 : 255),
      raster(120, 120, (x, y) => Math.hypot(x - 60, y - 60) <= 59 ? 60 : -1),
      raster(120, 80, (x, y) => Math.abs(x - 60) + Math.abs(y - 40) > 60 ? -1 : 230),
      raster(300, 130, (x, y) => (x < 150 ? y < 95 : y > 35) ? 215 : -1),
    ]) expect(checkCableImage(image).kind).toBe("blocked");
  });

  it.each(["right", "bottom"] as const)("recognizes one attached %s tail and rejects extra pads or empty strips", side => {
    const right = side === "right";
    const source = (extra: boolean, gap: boolean) => raster(right ? 600 : 304, right ? 200 : 440, (x, y) => {
      if (x < 304 && y < 200) return dashedBody(x, y);
      const across = right ? y : x, beyond = right ? x - 304 : y - 200;
      if (gap && beyond < 10) return -1;
      return (across > 14 && across < 68) || (extra && across > 88) ? 190 : -1;
    });
    const sheet = source(false, false);
    expect(checkCableImage(sheet, 304, 200)).toMatchObject({ kind: "detected", marked: true });
    expect(checkCableImage(sheet).kind).toBe("blocked");
    for (const other of [source(true, false), source(false, true), raster(sheet.width, sheet.height, () => 255)]) {
      expect(checkCableImage(other, 304, 200)).toMatchObject({ kind: "blocked", reason: "tail" });
    }
  });
});

describe("paper maker preview", () => {
  it.each(["right", "bottom"] as const)("does not stretch a body PNG into the %s tail", tailSide => {
    const spec: PreviewPlan = { px: 449, py: 296, widthMm: 38, heightMm: 25, cable: { ...bottom, tailSide }, showPage: true };
    for (const zoom of ["fit", "100%", "500%"]) {
      const p = previewSize(spec, zoom, 560, 445);
      expect(p.imageWidth).toBeCloseTo(p.bodyWidth, 6);
      expect(p.imageHeight).toBeCloseTo(p.bodyHeight, 6);
      expect(p.width / p.height).toBeCloseTo(tailSide === "right" ? 68 / 25 : 38 / 55);
      expect(p.bodyWidth / p.bodyHeight).toBeCloseTo(38 / 25);
      if (zoom === "fit") {
        expect(p.width).toBeLessThan(560);
        expect(p.height).toBeLessThan(445);
      }
    }
    const body = previewSize({ ...spec, showPage: false }, "100%", 560, 445);
    expect(body.width).toBe(body.imageWidth);
    expect(body.height).toBeCloseTo(body.imageHeight);
  });

  it("keeps the full PNG at its own scale and exposes one body in the editor view", () => {
    const spec: PreviewPlan = { px: 304, py: 440, widthMm: 38, heightMm: 25,
      cable: { ...bottom, artwork: "unfolded" }, showPage: true };
    expect(previewSize(spec, "100%", 800, 600)).toMatchObject({
      width: 304, height: 440, bodyWidth: 304, bodyHeight: 200, imageWidth: 304, imageHeight: 440,
    });
    expect(previewSize({ ...spec, showPage: false }, "100%", 800, 600)).toMatchObject({
      width: 304, height: 200, imageWidth: 304, imageHeight: 440,
    });
  });
});
