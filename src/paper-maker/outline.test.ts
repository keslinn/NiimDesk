import { describe, expect, it } from "vitest";
import { measureOutline, radiusMm } from "./outline";

const sample = (width: number, height: number, alpha: (x: number, y: number) => number) => {
  const data = new Uint8ClampedArray(width * height * 4);
  for (let y = 0; y < height; y++) for (let x = 0; x < width; x++) {
    data.set([41, (x + 2 * y) % 255, y % 256, alpha(x, y)], 4 * (x + y * width));
  }
  return { data, width, height };
};
const rounded = (width: number, height: number, r: number) => (x: number, y: number) => {
  const dx = Math.max(0, r - Math.min(x + 0.5, width - x - 0.5));
  const dy = Math.max(0, r - Math.min(y + 0.5, height - y - 0.5));
  return 255 * (r + 0.5 - Math.hypot(dx, dy));
};

describe("outside edge measurement", () => {
  it("does not infer a rounded corner from an internal frame, transparent hole or edge fringe", () => {
    const hole = rounded(188, 96, 20);
    const image = sample(220, 121, (x, y) => {
      const inner = x >= 16 && x < 204 && y >= 12 && y < 108 ? hole(x - 16, y - 12) : 0;
      if (inner > 0) return 0;
      if (y === 0) return 0;
      return (x === 219 ? 0.27 : 1) * (y === 120 ? 129 : 255);
    });
    expect(measureOutline(image)).toMatchObject({ kind: "rectangle", radiusPx: 0, opaque: false });
  });

  it("keeps an opaque rectangle distinct from rounded stock of the same size", () => {
    expect(measureOutline(sample(360, 200, () => 255))).toMatchObject({ radiusPx: 0, opaque: true });
    for (const px of [7, 15.5, 38, 72]) {
      const image = sample(360, 200, rounded(360, 200, px));
      const copy = new Uint8ClampedArray(image.data);
      const edge = measureOutline(image);
      expect(edge.kind).toBe("rectangle");
      expect(radiusMm(edge, 360, 200, 45, 25)).toBeCloseTo(px / 8, 1);
      expect(image.data.every((v, i) => v === copy[i])).toBe(true);
    }
  });

  it("compensates for complete rows and columns without changing the source size", () => {
    const arc = rounded(200, 120, 20);
    const edge = measureOutline(sample(206, 126, (x, y) =>
      x < 3 || y < 3 || x >= 203 || y >= 123 ? 0 : arc(x - 3, y - 3)));
    expect(edge).toMatchObject({ kind: "rectangle", margin: true });
    expect(radiusMm(edge, 206, 126, 20.6, 12.6)).toBeCloseTo(2, 1);
  });

  it("rejects blank, compound, uneven, clipped and circular masks instead of guessing", () => {
    expect(measureOutline(sample(90, 70, () => 0))).toEqual({ kind: "unknown", reason: "empty" });
    expect(measureOutline(sample(90, 140, (_, y) => y === 70 ? 0 : 255))).toEqual({ kind: "unknown", reason: "multiple" });
    expect(measureOutline(sample(100, 100, rounded(100, 100, 50))).kind).toBe("unknown");
    const arc = rounded(140, 100, 24);
    expect(measureOutline(sample(140, 100, (x, y) => x < 50 && y < 50 ? 255 : arc(x, y))).kind).toBe("unknown");
    expect(measureOutline(sample(140, 100, (x, y) =>
      Math.min(x, 139 - x) + Math.min(y, 99 - y) < 16 ? 0 : 255)).kind).toBe("unknown");
    expect(measureOutline(sample(140, 100, (x, y) => x < 12 && y > 40 && y < 60 ? 0 : 255)).kind).toBe("unknown");
  });
});

it("samples the outside corners separately from the center notches and right tail opening", () => {
  const body = rounded(451, 297, 12);
  const image = sample(452, 297, (x, y) => {
    if (Math.abs(y - 148) < 6 && (x < 5 || x > 445)) return 0;
    if (x === 451) return y > 175 && y < 265 ? 255 : 0;
    return body(x, y);
  });
  const original = image.data.slice();
  expect(measureOutline(image).kind).toBe("unknown");
  const exterior = measureOutline(image, true);
  expect(exterior.kind).toBe("rectangle");
  expect(radiusMm(exterior, 452, 297, 38, 25)).toBeCloseTo(1, 1);
  expect(image.data.every((v, i) => v === original[i])).toBe(true);
  expect(measureOutline(sample(50, 24, (_x, y) => y > 12 ? 255 : 0), true).kind).toBe("unknown");
});
