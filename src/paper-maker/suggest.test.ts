import { describe, expect, it } from "vitest";
import { bodyPixels, type TailSide } from "../utils/preprint";
import { checkCableImage } from "./cable";
import { detectTail, estimateTailMm } from "./suggest";

function png(width: number, height: number, sample: (x: number, y: number) => number) {
  const data = new Uint8ClampedArray(width * height * 4);
  for (let y = 0; y < height; y++) for (let x = 0; x < width; x++) {
    const value = sample(x, y);
    const i = (width * y + x) * 4;
    data[i] = value;
    data[i + 1] = 130;
    data[i + 2] = 87;
    data[i + 3] = value < 0 ? 0 : 255;
  }
  return { data, width, height };
}

function sheet(side: TailSide, length: number, marks = true) {
  const right = side === "right";
  return png(304 + (right ? length : 0), 200 + (right ? 0 : length), (x, y) => {
    if (x < 304 && y < 200) return marks && y === 100 && x % 20 < 12 ? 150 : 0;
    const s = right ? y : x;
    return s >= 20 && s < 68 ? 240 : -1;
  });
}

describe("paper maker · single tail suggestions", () => {
  it("uses the measured shoulder, not the length of the whole PNG as the body", () => {
    const image = png(600, 193, (x, y) => {
      if (x >= 292) return y >= 22 && y < 76 ? 16 : -1;
      const u = Math.min(x, 291 - x), v = Math.min(y, 192 - y);
      if (u < 9 && v < 9 && Math.hypot(8.5 - u, 8.5 - v) > 9) return -1;
      return y === 96 && x % 20 < 12 ? 220 : 19;
    });
    const reading = detectTail(image)!;
    expect(reading).toMatchObject({ side: "right", bodyWidth: 292, bodyHeight: 193, check: { marked: true } });
    const radius = reading.check.kind === "confirm" ? reading.check.radiusPx : reading.check.outline.radiusPx;
    expect(radius).toBeGreaterThan(7);
    expect(estimateTailMm(reading, 38, 25, 600, 193)).toBe(40);
    expect(estimateTailMm(reading, 78, 25, 600, 193)).toBeUndefined();
    expect(estimateTailMm(reading, 25, 38, 600, 193)).toBeUndefined();
  });

  it.each([
    ["right", 296, 37, true], ["bottom", 240, 30, false],
    ["right", 298, 37.25, false], ["bottom", 241, 30.125, true],
  ] as const)("reads %s from the image and keeps a %s-pixel strip", (side, length, expected, marked) => {
    const image = sheet(side, length, marked);
    const before = image.data.slice();
    const reading = detectTail(image)!;
    expect(reading).toMatchObject({ side, bodyWidth: 304, bodyHeight: 200, check: { marked } });
    const estimate = estimateTailMm(reading, 38, 25, image.width, image.height)!;
    expect(estimate).toBe(expected);
    expect(bodyPixels(image.width, image.height, 38, 25, {
      fold: "horizontal", foldMm: 12.5, printedFold: marked, tailSide: side, tailMm: estimate, artwork: "unfolded",
    })).toEqual({ width: 304, height: 200 });
    expect(estimateTailMm(reading, 76, 50, image.width, image.height)).toBe(expected * 2);
    expect(estimateTailMm(reading, 38, 25, image.height, image.width)).toBeUndefined();
    expect(estimateTailMm(reading, 38, 0, image.width, image.height)).toBeUndefined();
    expect(image.data.every((v, i) => before[i] === v)).toBe(true);
  });

  it("does not round a precise fraction to a different pixel boundary", () => {
    const reading = detectTail(sheet("right", 297))!;
    expect(estimateTailMm(reading, 38, 25, 601, 200)).toBe(37.125);
  });

  it("keeps manual entry available for a valid strip too short to suggest", () => {
    const image = sheet("bottom", 4);
    expect(detectTail(image)).toBeUndefined();
    expect(checkCableImage(image, 304, 200)).toMatchObject({ kind: "detected", marked: true });
  });

  it("leaves body-only art, mismatched panels, transparent gutters and vertical folds unassigned", () => {
    const body = (x: number, y: number) => y === 96 && x % 20 < 12 ? 60 : 250;
    for (const image of [
      png(292, 193, body),
      png(600, 193, (x, y) => x < 292 || (y >= 22 && y < 76) ? 12 : 255),
      png(600, 193, (x, y) => x < 292 ? body(x, y) : -1),
      png(600, 193, (x, y) => x < 292 ? body(x, y) : y > 21 ? 20 : -1),
      png(600, 193, (x, y) => x < 292 ? body(x, y) : y > 21 && (y < 76 || y > 80) ? 40 : -1),
      png(600, 193, (x, y) => x < 292 ? body(x, y) : x > 305 && y >= 22 && y < 76 ? 40 : -1),
      png(600, 193, (x, y) => x < 292 ? body(x, y) : y >= 22 && y < 76 && x !== 405 ? 40 : -1),
      png(600, 193, (x, y) => x < 292 ? body(x, y) : y > 22 && y < (x > 405 ? 105 : 76) ? 40 : -1),
      png(600, 193, (x, y) => x < 292 ? (x === 146 && y % 14 < 8 ? 80 : 240) : y >= 22 && y < 76 ? 60 : -1),
      png(100, 100, (x, y) => (x < 50 && y < 75) || (x >= 50 && y > 25) ? 220 : -1),
      png(90, 90, (x, y) => Math.hypot(x - 45, y - 45) > 45 ? -1 : 150),
      png(1, 1, () => 10),
    ]) expect(detectTail(image)).toBeUndefined();
  });
});
