// @vitest-environment happy-dom
import { readFileSync } from "node:fs";
import { inflateSync } from "node:zlib";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { Group, type FabricObject, type TToCanvasElementOptions } from "fabric";
import { PageColorType } from "@mmote/niimbluelib";
import { configureFabric } from "$/defaults";
import { CustomCanvas } from "$/fabric-object/custom_canvas";
import Barcode from "$/fabric-object/barcode";
import { renderPrintCanvas } from "$/printer";
import type { FabricJson, LabelProps } from "$/types";
import { encodeBarcode } from "$/utils/barcode";
import { MAX_IMAGE_PIXELS, MAX_LABEL_DIMENSION } from "$/utils/import_safety";
import { offsetRasterPixels, planPrintOffset, type RasterPixels } from "$/utils/print_offset";
import { rasterInk } from "$/utils/raster_ink";

const TEXT = "1234567890123";
const encoded = (() => {
  const result = encodeBarcode(TEXT, "ITF14");
  if (!("bandcode" in result)) throw new Error("Invalid ITF14 fixture");
  return result.bandcode;
})();
const runs: [number, number][] = [];
for (let i = 0; i < encoded.length;) {
  let end = i;
  while (end < encoded.length && encoded[end] === encoded[i]) end++;
  if (encoded[i] === "1") runs.push([i, end]);
  i = end;
}

type Placement = {
  left: number;
  top?: number;
  angle?: number;
  flipX?: boolean;
  scaleX?: number;
};

function symbol({ left, top = 16, angle = 0, flipX = false, scaleX = 1.51 }: Placement) {
  const code = new Barcode({
    encoding: "ITF14", text: TEXT, printText: false, scaleFactor: 2,
    originX: "center", originY: "center", left: 0, top: 0, height: 23, width: 270,
  });
  new Group([code], {
    originX: "center", originY: "center", left, top, width: 271, height: 24,
    scaleX, scaleY: 1, angle, flipX,
  });
  return code;
}

/**
 * The single full-width diagonal scan that handoff/history/P1-070-F14/
 * complete-tilt.json exposes on both the paper and the padded render. Only that
 * row is painted, so the finite sampler can miss it even though the expanded
 * reference has no terminal ink outside the paper.
 */
function tiltedScanLine() {
  const code = symbol({ left: 135.895, angle: -0.1, scaleX: 1.01 });
  const [a, b, c, d, x, y] = code.calcTransformMatrix();
  const determinant = a * d - b * c;
  const barStart = (code as unknown as { barStart: number }).barStart;
  const barTop = 0.5 - code.height / 2;
  const barBottom = barTop + code.height;
  const inBlack = (px: number, py: number) => {
    const dx = px - x;
    const dy = py - y;
    const lx = (d * dx - c * dy) / determinant;
    const ly = (-b * dx + a * dy) / determinant;
    return ly >= barTop && ly <= barBottom
      && runs.some(([first, end]) => lx >= barStart + first * code.scaleFactor
        && lx < barStart + end * code.scaleFactor);
  };
  const width = 704;
  const height = 32;
  const data = new Uint8ClampedArray(width * height * 4).fill(255);
  for (let px = 0; px < width; px++) {
    const py = Math.floor(5.275 + Math.tan(-0.1 * Math.PI / 180) * (px + 0.5));
    if (py < 0 || py >= height || !inBlack(px + 0.5, py + 0.5)) continue;
    const i = (py * width + px) * 4;
    data[i] = data[i + 1] = data[i + 2] = 0;
  }
  return { code, raster: { data, width, height }, uncut: inBlack };
}

describe("barcode terminal checks at the paper edge", () => {
  it("selects the axis terminal exactly on the edge, not the complete counterexample", () => {
    expect(symbol({ left: 203.145 }).printScanRange(0, 0, 704, 32))
      .toMatchObject({ clipped: false, nearEdge: true });
    expect(symbol({ left: 204 }).printScanRange(0, 0, 704, 32))
      .toMatchObject({ clipped: false, nearEdge: false });
  });

  it("finds terminal ink only where the expanded reference overruns the paper", () => {
    const code = symbol({ left: 203.145 });
    expect(code.hasTerminalInkOutside(0, 0, 704, 32, (x, y) => x === -1 && y >= 5 && y <= 27)).toBe(true);
    expect(code.hasTerminalInkOutside(0, 0, 704, 32, () => false)).toBe(false);
  });

  it("checks the effective bounds left by an inner offset", () => {
    const code = symbol({ left: 204 });
    expect(code.printScanRange(1, 0, 704, 32)).toMatchObject({ clipped: false, nearEdge: true });
    expect(code.hasTerminalInkOutside(1, 0, 704, 32, (x, y) => x === 0 && y >= 5 && y <= 27)).toBe(true);
  });

  it("does not veto the complete tilted terminal with no off-paper ink", () => {
    const { code, raster, uncut } = tiltedScanLine();
    const range = code.printScanRange(0, 0, 704, 32)!;
    expect(range).toMatchObject({ clipped: false, nearEdge: true });
    // The finite sampler misses the one readable full-width scan.
    expect(code.hasPrintedScan(raster, range.low, range.high, 0, 0, raster, uncut)).toBe(false);
    expect(code.hasTerminalInkOutside(0, 0, 704, 32, uncut)).toBe(false);
  });

  it.each([
    { name: "a complete right terminal", placement: { left: 499.095 }, nearEdge: true },
    { name: "a right terminal beyond the paper", placement: { left: 500.095 }, nearEdge: false, clipped: true },
    { name: "a vertical terminal at the paper edge", placement: { left: 16, top: 203.145, angle: 90 }, nearEdge: true },
    { name: "the complete vertical counterexample", placement: { left: 16, top: 204, angle: 90 }, nearEdge: false },
    { name: "a mirrored terminal at the paper edge", placement: { left: 500.905, flipX: true }, nearEdge: true },
    { name: "a rotated terminal that partly enters the outer cell", placement: { left: 203.87, top: 48, angle: -1 }, nearEdge: true, height: 96 },
  ])("selects $name", ({ placement, nearEdge, clipped = false, height }) => {
    const vertical = placement.angle === 90;
    const width = vertical ? 32 : 704;
    expect(symbol(placement).printScanRange(0, 0, width, height ?? (vertical ? 704 : 32)))
      .toMatchObject({ clipped, nearEdge });
  });
});

describe("print path near-edge evidence", () => {
  const label: LabelProps = { size: { width: 704, height: 32 }, dpmm: 8, printDirection: "left" };
  const fixture = (center: number, scaleX = 1.51, angle = 0) => ({
    version: "7.4.0",
    objects: [{
      type: "Group", originX: "center", originY: "center", left: center, top: 16,
      width: 271, height: 24, scaleX, scaleY: 1, angle, flipX: false,
      objects: [{
        type: "Barcode", text: TEXT, encoding: "ITF14", printText: false, scaleFactor: 2,
        originX: "center", originY: "center", left: 0, top: 0, width: 270, height: 23,
        scaleX: 1, scaleY: 1, angle: 0, flipX: false, opacity: 1, visible: true,
      }],
    }],
  }) as unknown as FabricJson;
  const surface = (data: Uint8ClampedArray, width: number, height: number) => ({
    data, width, height,
    getContext: () => ({ fillStyle: "", fillRect() {}, getImageData: () => ({ data, width, height }) }),
  });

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
      this: CustomCanvas, _multiplier?: number, crop?: TToCanvasElementOptions,
    ) {
      const width = crop?.width ?? this.width ?? 704;
      const height = crop?.height ?? this.height ?? 32;
      return surface(new Uint8ClampedArray(width * height * 4).fill(255), width, height) as never;
    });
    vi.spyOn(CustomCanvas.prototype, "toPaintCanvasElement").mockImplementation(function (
      this: CustomCanvas, crop: { left: number; top: number; width: number; height: number },
    ) {
      return surface(new Uint8ClampedArray(crop.width * crop.height * 4), crop.width, crop.height) as never;
    });
  });
  afterEach(() => {
    vi.restoreAllMocks();
    vi.unstubAllGlobals();
  });

  it("prints the complete tilted terminal without consulting the finite scan", async () => {
    const scan = vi.spyOn(Barcode.prototype, "hasPrintedScan").mockReturnValue(false);
    await expect(renderPrintCanvas(fixture(135.895, 1.01, -0.1), label, { threshold: 250 })).resolves.toBeDefined();
    expect(scan).not.toHaveBeenCalled();
  });

  it("keeps adjustable Atkinson on the same barcode edge check", async () => {
    vi.spyOn(Barcode.prototype, "hasTerminalInkOutside").mockReturnValue(true);
    const scan = vi.spyOn(Barcode.prototype, "hasPrintedScan").mockReturnValue(false);
    await expect(renderPrintCanvas(fixture(203.145), label, {
      postProcess: "atkinson",
      threshold: 210,
      strength: 1.5,
      serpentine: false,
    })).rejects.toThrow(/纸边截断了条码/);
    expect(scan).toHaveBeenCalled();
    // Error diffusion still needs the geometrically complete fringe fallback.
    expect(scan.mock.calls[0][8]).toBe(true);
  });

  it("keeps Floyd–Steinberg on the same barcode edge check", async () => {
    vi.spyOn(Barcode.prototype, "hasTerminalInkOutside").mockReturnValue(true);
    const scan = vi.spyOn(Barcode.prototype, "hasPrintedScan").mockReturnValue(false);
    await expect(renderPrintCanvas(fixture(203.145), label, {
      postProcess: "floyd_steinberg",
      threshold: 210,
      strength: 1.5,
      serpentine: false,
    })).rejects.toThrow(/纸边截断了条码/);
    expect(scan).toHaveBeenCalled();
    // Error diffusion still needs the geometrically complete fringe fallback.
    expect(scan.mock.calls[0][8]).toBe(true);
  });

  it("keeps screentone on the same barcode edge check", async () => {
    vi.spyOn(Barcode.prototype, "hasTerminalInkOutside").mockReturnValue(true);
    const scan = vi.spyOn(Barcode.prototype, "hasPrintedScan").mockReturnValue(false);
    await expect(renderPrintCanvas(fixture(203.145), label, {
      postProcess: "screentone",
      threshold: 210,
      screentoneDotSize: 5,
      screentoneAngle: 45,
      contrast: 60,
    })).rejects.toThrow(/纸边截断了条码/);
    expect(scan).toHaveBeenCalled();
    // The ordered screen is not error diffusion, so it needs no fringe fallback.
    expect(scan.mock.calls[0][8]).toBe(true);
  });

  it("keeps red/black on the same paper-edge check", async () => {
    vi.spyOn(Barcode.prototype, "hasTerminalInkOutside").mockReturnValue(true);
    const scan = vi.spyOn(Barcode.prototype, "hasPrintedScan").mockReturnValue(false);
    await expect(renderPrintCanvas(fixture(203.145), label, {
      postProcess: "threshold_rb",
      threshold: 210,
      thresholdRed: 100,
      pageColor: PageColorType.DoubleColor,
    })).rejects.toThrow(/纸边截断了条码/);
    expect(scan).toHaveBeenCalled();
    // The red/black mode is not error diffusion and needs no fringe fallback.
    expect(scan.mock.calls[0][8]).toBe(true);
    // The render path must hand the scan the black plane, not merged planes.
    const ink = scan.mock.calls[0][9]!;
    expect(ink(Uint8ClampedArray.from([0, 0, 0, 255]), 0)).toBe(true);
    expect(ink(Uint8ClampedArray.from([255, 0, 0, 255]), 0)).toBe(false);
  });

  it("prints a complete red/black page whose barcode is clear of the edge", async () => {
    vi.spyOn(Barcode.prototype, "hasTerminalInkOutside").mockReturnValue(false);
    const scan = vi.spyOn(Barcode.prototype, "hasPrintedScan");
    await expect(renderPrintCanvas(fixture(203.145), label, {
      postProcess: "threshold_rb",
      threshold: 210,
      thresholdRed: 100,
      pageColor: PageColorType.DoubleColor,
    })).resolves.toBeDefined();
    expect(scan).not.toHaveBeenCalled();
  });

  it("checks the paper edge that a horizontal mirror swaps before an inner offset", async () => {
    const paper = { ...label, offset: { offsetType: "inner" as const, x: 16, y: 0 } };
    // The unmirrored +16 shift keeps this left-ish symbol; the mirrored page
    // moves its start terminal to the right edge, where the same +16 cuts it.
    await expect(renderPrintCanvas(fixture(210), paper)).resolves.toBeDefined();
    await expect(renderPrintCanvas(fixture(210), paper, { postProcessMirror: true }))
      .rejects.toThrow(/纸边截断了条码/);
    // The unmirrored +16 shift cuts this right-ish symbol; the mirrored page
    // moves it to the left edge, where +16 restores it.
    await expect(renderPrintCanvas(fixture(490), paper)).rejects.toThrow(/纸边截断了条码/);
    await expect(renderPrintCanvas(fixture(490), paper, { postProcessMirror: true })).resolves.toBeDefined();
  });

  it("keeps the inverted paper background out of the barcode ink reference", async () => {
    vi.spyOn(Barcode.prototype, "hasTerminalInkOutside").mockReturnValue(true);
    const scan = vi.spyOn(Barcode.prototype, "hasPrintedScan").mockReturnValue(true);
    await renderPrintCanvas(fixture(499.095), {
      ...label,
      offset: { offsetType: "inner", x: 16, y: 0 },
    }, { postProcessInvert: true, postProcessMirror: true, threshold: 210 });
    expect(scan).toHaveBeenCalled();
    const [raster, , , shiftX, shiftY] = scan.mock.calls[0];
    // The mirrored page clips the opposite end, so the check runs with the
    // negated inner shift on the unmirrored raster.
    expect([shiftX, shiftY]).toEqual([-16, 0]);
    // The mocked page is white and threshold keeps it white. An inverted
    // raster would be black and read the paper background as barcode ink.
    expect(raster.data[0]).toBe(255);
  });

  it("keeps a terminal with reference ink outside the paper on the pixel check", async () => {
    vi.spyOn(Barcode.prototype, "hasTerminalInkOutside").mockReturnValue(true);
    const scan = vi.spyOn(Barcode.prototype, "hasPrintedScan").mockReturnValue(false);
    await expect(renderPrintCanvas(fixture(203.145), label, { threshold: 210 })).rejects.toThrow(/纸边截断了条码/);
    expect(scan).toHaveBeenCalled();
    // The geometrically complete symbol may recover a narrow fringe row.
    expect(scan.mock.calls[0][8]).toBe(true);
  });

  // handoff/history/P1-070-F10/covered-edge.json with the covered width-2
  // marks removed: two 16% base plates and one ITF14 group whose 65 px bar
  // band leaves the 32-row paper. Every in-paper row loses the terminal cell,
  // so this must stay on the pre-existing clipped path.
  const tall = (left = 154.1249905766602, angle = -0.02) => {
    const code = new Barcode({
      encoding: "ITF14", text: TEXT, printText: false, scaleFactor: 2,
      originX: "center", originY: "center", left: 0, top: 0, height: 64, width: 270,
    });
    new Group([code], {
      originX: "center", originY: "center", left, top: 16, width: 271, height: 65,
      scaleX: 1.15, scaleY: 1, angle, flipX: false,
    });
    return code;
  };

  it("routes the tall symbol through the clipped path", () => {
    expect(tall().printScanRange(0, 0, 704, 32))
      .toMatchObject({ clipped: true, nearEdge: false });
  });

  it("keeps the clipped symbol out of the fringe fallback at the print entry", async () => {
    const tallFixture = {
      version: "7.4.0",
      objects: [{
        type: "Group", originX: "center", originY: "center", left: 154.1249905766602, top: 16,
        width: 271, height: 65, scaleX: 1.15, scaleY: 1, angle: -0.02, flipX: false,
        objects: [{
          type: "Barcode", text: TEXT, encoding: "ITF14", printText: false, scaleFactor: 2,
          originX: "center", originY: "center", left: 0, top: 0, width: 270, height: 64,
          scaleX: 1, scaleY: 1, angle: 0, flipX: false, opacity: 1, visible: true,
        }],
      }],
    } as unknown as FabricJson;
    const scan = vi.spyOn(Barcode.prototype, "hasPrintedScan").mockReturnValue(false);
    await expect(renderPrintCanvas(tallFixture, label, { threshold: 85 }))
      .rejects.toThrow(/纸边截断了条码/);
    expect(scan).toHaveBeenCalled();
    // A clipped symbol has already lost whole rows; the fringe fallback is off.
    expect(scan.mock.calls[0][8]).toBe(false);
  });

  it("uses the delivered page for in-paper ownership, not a resampled tile", async () => {
    const paper = pngRaster("src/fabric-object/__fixtures__/p070-f16-ref-012-paper.png");
    vi.spyOn(CustomCanvas.prototype, "toCanvasElement").mockImplementation(function (
      this: CustomCanvas, _multiplier?: number, crop?: TToCanvasElementOptions,
    ) {
      if (!crop) return surface(new Uint8ClampedArray(paper.data), paper.width, paper.height) as never;
      // A local group window can be resampled by up to a cell even though the
      // full page is stable. Returning white here reproduces that mismatch.
      const width = crop.width ?? paper.width;
      const height = crop.height ?? paper.height;
      return surface(new Uint8ClampedArray(width * height * 4).fill(255), width, height) as never;
    });
    vi.spyOn(CustomCanvas.prototype, "toPaintCanvasElement").mockImplementation(function () {
      return surface(new Uint8ClampedArray(paper.data), paper.width, paper.height) as never;
    });
    // Keep the near-edge path, but let the delivered page decide ownership.
    vi.spyOn(Barcode.prototype, "hasTerminalInkOutside").mockReturnValue(true);
    await expect(renderPrintCanvas(fixture(177.5986961374191, 1.32, -0.12), label, { threshold: 235 }))
      .resolves.toBeDefined();
  });

  const f17Fixture = (left: number, top: number, scaleX: number, angle: number) => ({
    version: "7.4.0",
    objects: [{
      type: "Group", originX: "center", originY: "center", left, top,
      width: 271, height: 24, scaleX, scaleY: 1, angle, flipX: false,
      objects: [{
        type: "Barcode", text: TEXT, encoding: "ITF14", printText: false, scaleFactor: 2,
        originX: "center", originY: "center", left: 0, top: 0, width: 270, height: 23,
        scaleX: 1, scaleY: 1, angle: 0, flipX: false, opacity: 1, visible: true,
      }],
    }],
  }) as unknown as FabricJson;
  const barcodeVisible = (canvas: CustomCanvas) => {
    let visible = false;
    const visit = (object: FabricObject) => {
      if (object instanceof Barcode) visible = object.visible;
      else if (object instanceof Group) object.forEachObject(visit);
    };
    canvas.forEachObject(visit);
    return visible;
  };
  const paintCoverage = (crop: { width: number; height: number }) => {
    const data = new Uint8ClampedArray(crop.width * crop.height * 4);
    for (let i = 3; i < data.length; i += 4) data[i] = 255;
    return surface(data, crop.width, crop.height);
  };

  // P1-088-F01: the archived 704x32 ITF14 sample has a complete slanted scan
  // (decoded 12345678901231). The two rasters below are the matching
  // handoff/history/P1-088/replay changed-png.png and changed-uncutRaw.png.
  // The sample also has one gray 119 pixel at paper coordinate
  // (-1,16) in the canonical 752x80 expanded render. At threshold 140, dot
  // size 5, angle 17 and contrast 127 that pixel is white when the screen is
  // anchored to the page, but black when the crop origin (-24,-24) is used as
  // the screen origin. The complete symbol must not be vetoed by the latter;
  // a truly inked pixel outside the paper must still reach the pixel scan.
  it.each([
    { name: "the archived gray fringe pixel", gray: 119, accepted: true },
    { name: "real terminal ink outside the paper", gray: 0, accepted: false },
  ])("uses the page-anchored screen for $name", async ({ gray, accepted }) => {
    const width = 752;
    const height = 80;
    const paper = pngRaster("src/fabric-object/__fixtures__/p088-edge-paper.png");
    const archived = pngRaster("src/fabric-object/__fixtures__/p088-edge-expanded-raw.png");
    const raw = new Uint8ClampedArray(archived.data);
    const i = ((16 + 24) * width + (-1 + 24)) * 4;
    raw[i] = raw[i + 1] = raw[i + 2] = gray;
    vi.spyOn(CustomCanvas.prototype, "toCanvasElement").mockImplementation(function (
      this: CustomCanvas, _multiplier?: number, crop?: TToCanvasElementOptions,
    ) {
      if (!crop) return surface(new Uint8ClampedArray(paper.data), paper.width, paper.height) as never;
      const cropWidth = crop.width ?? 0;
      const cropHeight = crop.height ?? 0;
      const data = new Uint8ClampedArray(cropWidth * cropHeight * 4).fill(255);
      if (crop.left === -24 && crop.top === -24 && cropWidth === width && cropHeight === height &&
          barcodeVisible(this)) {
        data.set(raw);
      }
      return surface(data, cropWidth, cropHeight) as never;
    });
    vi.spyOn(CustomCanvas.prototype, "toPaintCanvasElement").mockImplementation(function (
      this: CustomCanvas, crop: { width: number; height: number },
    ) {
      return paintCoverage(crop) as never;
    });
    const print = renderPrintCanvas(fixture(154.199085526069, 1.15, -0.12), label, {
      postProcess: "screentone",
      threshold: 140,
      screentoneDotSize: 5,
      screentoneAngle: 17,
      contrast: 127,
    });
    if (accepted) await expect(print).resolves.toBeDefined();
    else await expect(print).rejects.toThrow(/纸边截断了条码/);
  });

  // P1-070-F17: the same off-paper page pixel renders one level darker in a
  // smaller local viewport, which flips thresholds 245/250. The print entry
  // must therefore read the fixed expanded-paper render, not a local crop. The
  // mock reproduces both viewports: only the canonical 752x80 sheet is white
  // where the real expanded capture is white.
  it.each([
    {
      name: "scaleX=1.15 angle=-0.19 top=15.32 threshold=245",
      left: 154.72928491861722, top: 15.32, scaleX: 1.15, angle: -0.19, x: -1, y: 27, threshold: 245,
      paper: "src/fabric-object/__fixtures__/p070-f17-0-paper.png",
      expanded: "src/fabric-object/__fixtures__/p070-f17-0-expanded.png",
    },
    {
      name: "scaleX=1.148 angle=-0.264 top=15.93 threshold=250",
      left: 154.45734894427218, top: 15.93, scaleX: 1.148, angle: -0.264, x: -1, y: 28, threshold: 250,
      paper: "src/fabric-object/__fixtures__/p070-f17-1-paper.png",
      expanded: "src/fabric-object/__fixtures__/p070-f17-1-expanded.png",
    },
  ])("reads the expanded-paper product at the print entry for $name", async ({
    left, top, scaleX, angle, x, y, threshold, paper: paperPath, expanded: expandedPath,
  }) => {
    const paper = pngRaster(paperPath);
    const expanded = pngRaster(expandedPath);
    const crops: { left: number; top: number; width: number; height: number }[] = [];
    vi.spyOn(CustomCanvas.prototype, "toCanvasElement").mockImplementation(function (
      this: CustomCanvas, _multiplier?: number, crop?: TToCanvasElementOptions,
    ) {
      if (!crop) return surface(new Uint8ClampedArray(paper.data), paper.width, paper.height) as never;
      const width = crop.width ?? paper.width;
      const height = crop.height ?? paper.height;
      crops.push({ left: crop.left ?? 0, top: crop.top ?? 0, width, height });
      const visible = barcodeVisible(this);
      if (crop.left === -24 && crop.top === -24 && width === 752 && height === 80) {
        const data = visible ? expanded.data : new Uint8ClampedArray(width * height * 4).fill(255);
        return surface(new Uint8ClampedArray(data), width, height) as never;
      }
      // A local viewport: reproduce the one-level-dark fringe that the real
      // capture exposed, so reading this window would reject the print.
      const data = new Uint8ClampedArray(width * height * 4).fill(255);
      const px = x - (crop.left ?? 0);
      const py = y - (crop.top ?? 0);
      if (visible && px >= 0 && px < width && py >= 0 && py < height) {
        const i = (py * width + px) * 4;
        data[i] = data[i + 1] = data[i + 2] = 0;
      }
      return surface(data, width, height) as never;
    });
    vi.spyOn(CustomCanvas.prototype, "toPaintCanvasElement").mockImplementation(function (
      this: CustomCanvas, crop: { left: number; top: number; width: number; height: number },
    ) {
      return paintCoverage(crop) as never;
    });

    await expect(renderPrintCanvas(f17Fixture(left, top, scaleX, angle), label, { threshold }))
      .resolves.toBeDefined();
    expect(crops).toContainEqual({ left: -24, top: -24, width: 752, height: 80 });
    expect(crops.some((crop) => crop.width === 336 && crop.height === 48)).toBe(false);
  });

  // P1-070-F17 boundary case: the same complete trace prints at 16336x32 but
  // was rejected at 16344x32. The two pages differ by eight blank pixels on
  // the far side. A page-level frame must keep the phase-aligned border on the
  // inspected edge and crop the distant paper, instead of falling back to the
  // small local viewport whose sampling flips the threshold.
  it.each([
    {
      name: "the 16336 left page",
      size: { width: 16336, height: 32 },
      center: { x: 154.72928491861722, y: 15.32 },
      angle: -0.19,
      outside: { x: -1, y: 27 },
      expected: { left: -24, top: -24, width: 16384, height: 80 },
    },
    {
      name: "the reported 16344 left page",
      size: { width: 16344, height: 32 },
      center: { x: 154.72928491861722, y: 15.32 },
      angle: -0.19,
      outside: { x: -1, y: 27 },
      expected: { left: -24, top: -24, width: 16368, height: 80 },
    },
    {
      name: "the horizontal dimension limit",
      size: { width: MAX_LABEL_DIMENSION, height: 32 },
      center: { x: 154.72928491861722, y: 15.32 },
      angle: -0.19,
      outside: { x: -1, y: 27 },
      expected: { left: -24, top: -24, width: 16384, height: 80 },
    },
    {
      name: "the right-edge 16344 page",
      size: { width: 16344, height: 32 },
      center: { x: 16344 - 156, y: 16 },
      angle: 0.12,
      outside: { x: 16344, y: 27 },
      expected: { left: 0, top: -24, width: 16368, height: 80 },
    },
    {
      name: "the right-edge dimension limit",
      size: { width: MAX_LABEL_DIMENSION, height: 32 },
      center: { x: MAX_LABEL_DIMENSION - 156, y: 16 },
      angle: 0.12,
      outside: { x: MAX_LABEL_DIMENSION, y: 27 },
      expected: { left: 24, top: -24, width: 16384, height: 80 },
    },
    {
      name: "the vertical 16344 bottom edge",
      size: { width: 32, height: 16344 },
      center: { x: 16, y: 16344 - 156 },
      angle: 90,
      outside: { x: 16, y: 16344 },
      expected: { left: -24, top: 0, width: 80, height: 16368 },
    },
    {
      name: "the vertical dimension limit",
      size: { width: 32, height: MAX_LABEL_DIMENSION },
      center: { x: 16, y: MAX_LABEL_DIMENSION - 156 },
      angle: 90,
      outside: { x: 16, y: MAX_LABEL_DIMENSION },
      expected: { left: -24, top: 24, width: 80, height: 16384 },
    },
  ])("keeps a page-level reference at $name", async ({ size, center, angle, outside, expected }) => {
    const largeLabel: LabelProps = { size, dpmm: 8, printDirection: "left" };
    const crops: { left: number; top: number; width: number; height: number }[] = [];
    vi.spyOn(CustomCanvas.prototype, "toCanvasElement").mockImplementation(function (
      this: CustomCanvas, _multiplier?: number, crop?: TToCanvasElementOptions,
    ) {
      if (!crop) return surface(new Uint8ClampedArray(size.width * size.height * 4).fill(255),
        size.width, size.height) as never;
      const width = crop.width ?? size.width;
      const height = crop.height ?? size.height;
      const left = crop.left ?? 0;
      const top = crop.top ?? 0;
      crops.push({ left, top, width, height });
      const data = new Uint8ClampedArray(width * height * 4).fill(255);
      const pageAligned = left === expected.left && top === expected.top &&
        width === expected.width && height === expected.height;
      if (!pageAligned) {
        // The old local viewport reports the page-edge pixel one gray level
        // darker. With an all-white delivered raster that forces the print to
        // reject, so this only passes when the page-level frame is used.
        const px = outside.x - left;
        const py = outside.y - top;
        if (px >= 0 && px < width && py >= 0 && py < height) {
          const i = (py * width + px) * 4;
          data[i] = data[i + 1] = data[i + 2] = 0;
        }
      }
      return surface(data, width, height) as never;
    });
    vi.spyOn(CustomCanvas.prototype, "toPaintCanvasElement").mockImplementation(function (
      this: CustomCanvas, crop: { left: number; top: number; width: number; height: number },
    ) {
      return paintCoverage(crop) as never;
    });

    await expect(renderPrintCanvas(f17Fixture(center.x, center.y, 1.15, angle), largeLabel,
      { threshold: 245 }))
      .resolves.toBeDefined();
    expect(crops).toContainEqual(expected);
    expect(crops.every((crop) => crop.width <= MAX_LABEL_DIMENSION &&
      crop.height <= MAX_LABEL_DIMENSION && crop.width * crop.height <= MAX_IMAGE_PIXELS)).toBe(true);
  });

  // P1-070-F18: at 16377x32 the barcode's stroke bounding box is within one
  // reference border of both paper ends, so one expanded frame has no room for
  // either border and a query at x=-1 is treated as unknown ink. The delivered
  // symbol is complete (its black range ends 23 px inside the right edge) and
  // the queried terminal sits on the left edge. Each queried side must be read
  // from its own page-aligned window inside the existing size limits.
  const flatFixture = (left: number, top: number, scaleX: number, angle = 0) => ({
    version: "7.4.0",
    objects: [{
      text: TEXT, encoding: "ITF14", printText: false, scaleFactor: 2,
      type: "Barcode", version: "7.4.0", originX: "center", originY: "center",
      left, top, width: 270, height: 23, fill: "rgb(0,0,0)", strokeWidth: 1,
      scaleX, scaleY: 1, angle, flipX: false, opacity: 1, visible: true,
    }],
  }) as unknown as FabricJson;
  const nearLimitRaster = (size: { width: number; height: number },
    outsideInk?: { x: number; y: number }) => {
    const crops: { left: number; top: number; width: number; height: number }[] = [];
    vi.spyOn(CustomCanvas.prototype, "toCanvasElement").mockImplementation(function (
      this: CustomCanvas, _multiplier?: number, crop?: TToCanvasElementOptions,
    ) {
      const width = crop?.width ?? size.width;
      const height = crop?.height ?? size.height;
      const left = crop?.left ?? 0;
      const top = crop?.top ?? 0;
      crops.push({ left, top, width, height });
      const data = new Uint8ClampedArray(width * height * 4).fill(255);
      const px = (outsideInk?.x ?? -1) - left;
      const py = (outsideInk?.y ?? -1) - top;
      if (outsideInk && barcodeVisible(this) && px >= 0 && px < width && py >= 0 && py < height) {
        const i = (py * width + px) * 4;
        data[i] = data[i + 1] = data[i + 2] = 0;
      }
      return surface(data, width, height) as never;
    });
    vi.spyOn(CustomCanvas.prototype, "toPaintCanvasElement").mockImplementation(function (
      this: CustomCanvas, crop: { left: number; top: number; width: number; height: number },
    ) {
      return paintCoverage(crop) as never;
    });
    return crops;
  };

  it("reads a near-limit banner's left terminal from a page-aligned side window", async () => {
    const size = { width: 16377, height: 32 };
    const crops = nearLimitRaster(size);
    const label: LabelProps = { size, dpmm: 8, printDirection: "left" };
    await expect(renderPrintCanvas(flatFixture(134.5 * 60.57, 16, 60.57), label, { threshold: 235 }))
      .resolves.toBeDefined();
    expect(crops).toContainEqual({ left: -24, top: 0, width: 16384, height: 32 });
    expect(crops.every((crop) => crop.width <= MAX_LABEL_DIMENSION &&
      crop.height <= MAX_LABEL_DIMENSION && crop.width * crop.height <= MAX_IMAGE_PIXELS)).toBe(true);
  });

  it("does not let the side window whitelist terminal ink outside the paper", async () => {
    const size = { width: 16377, height: 32 };
    const crops = nearLimitRaster(size, { x: -1, y: 10 });
    const label: LabelProps = { size, dpmm: 8, printDirection: "left" };
    await expect(renderPrintCanvas(flatFixture(134.5 * 60.57, 16, 60.57), label, { threshold: 235 }))
      .rejects.toThrow(/纸边截断了条码/);
    expect(crops).toContainEqual({ left: -24, top: 0, width: 16384, height: 32 });
  });

  it("reads a near-limit right terminal from a page-aligned side window", async () => {
    const size = { width: 16377, height: 32 };
    const crops = nearLimitRaster(size);
    const label: LabelProps = { size, dpmm: 8, printDirection: "left" };
    await expect(renderPrintCanvas(flatFixture(8169.665, 16, 60.57), label, { threshold: 235 }))
      .resolves.toBeDefined();
    expect(crops).toContainEqual({ left: 24, top: 0, width: 16377, height: 32 });
  });

  it("reads a near-limit vertical terminal from a page-aligned side window", async () => {
    const size = { width: 32, height: 16377 };
    const crops = nearLimitRaster(size);
    const label: LabelProps = { size, dpmm: 8, printDirection: "left" };
    await expect(renderPrintCanvas(flatFixture(16, 8169.665, 60.57, 90), label, { threshold: 235 }))
      .resolves.toBeDefined();
    expect(crops).toContainEqual({ left: 0, top: 24, width: 32, height: 16377 });
  });

  it("reads a near-limit corner terminal from both queried side windows", async () => {
    const size = { width: 32, height: 16377 };
    const crops = nearLimitRaster(size);
    const label: LabelProps = { size, dpmm: 8, printDirection: "left" };
    await expect(renderPrintCanvas(flatFixture(12, 8146.665, 60.57, 90), label, { threshold: 235 }))
      .resolves.toBeDefined();
    expect(crops).toContainEqual({ left: -24, top: -24, width: 56, height: 16384 });
  });

  // P1-090-F01: the reviewed employee sample is a 384x32 ITF14 12345678901231
  // centred at (187,11). With an inner offset of (0,-4), grayscale 64/119 and
  // whole-page invert, the delivered page has white bars (pure black after the
  // gray pass becomes white) on a black background. The edge decision must
  // read that bar polarity; the device ink rule belongs to the pre-invert page
  // whose near-white background is already an SDK dot. Both device encodings
  // (SDK grayscale and single-color) see the same 0/255 page.
  const invertFixture = () => ({
    version: "7.4.0",
    objects: [{
      type: "Barcode", text: "1234567890123", encoding: "ITF14", printText: false, scaleFactor: 2,
      originX: "center", originY: "center", left: 187, top: 11, width: 270, height: 23,
      fontSize: 12, fontFamily: "Noto Sans Variable", fill: "rgb(0,0,0)",
      strokeWidth: 1, scaleX: 1, scaleY: 1, angle: 0, flipX: false,
      opacity: 1, visible: true,
    }],
  }) as unknown as FabricJson;
  const invertLabel: LabelProps = {
    size: { width: 384, height: 32 }, dpmm: 8, printDirection: "left",
  };
  const findBarcode = (canvas: CustomCanvas) => {
    let found: Barcode | undefined;
    const visit = (object: FabricObject) => {
      if (object instanceof Barcode) found = object;
      else if (object instanceof Group) object.forEachObject(visit);
    };
    canvas.forEachObject(visit);
    return found;
  };
  const barcodeMask = (code: Barcode, width: number, height: number) => {
    const mask = new Uint8Array(width * height);
    const encoded = code as unknown as { barcodeEncoded: string; barStart: number };
    const [a, , , d, x, y] = code.calcTransformMatrix();
    const first = encoded.barcodeEncoded.indexOf("1");
    if (first < 0) return mask;
    const start = encoded.barStart + first * code.scaleFactor;
    const barTop = 0.5 - code.height / 2;
    const barBottom = barTop + code.height;
    for (let i = 0; i < encoded.barcodeEncoded.length; i++) {
      if (encoded.barcodeEncoded[i] !== "1") continue;
      const from = x + a * (start + (i - first) * code.scaleFactor);
      const to = from + a * code.scaleFactor;
      for (let px = Math.floor(Math.min(from, to)); px < Math.ceil(Math.max(from, to)); px++) {
        for (let py = Math.floor(y + d * barTop); py < Math.ceil(y + d * barBottom); py++) {
          if (px >= 0 && px < width && py >= 0 && py < height) mask[py * width + px] = 1;
        }
      }
    }
    return mask;
  };
  const installInvertRaster = () => {
    const width = 384;
    const height = 32;
    vi.spyOn(CustomCanvas.prototype, "toCanvasElement").mockImplementation(function (
      this: CustomCanvas, _multiplier?: number, region?: TToCanvasElementOptions,
    ) {
      const left = region?.left ?? 0;
      const top = region?.top ?? 0;
      const cropWidth = region?.width ?? width;
      const cropHeight = region?.height ?? height;
      const mask = barcodeMask(findBarcode(this)!, width, height);
      const visible = barcodeVisible(this);
      const data = new Uint8ClampedArray(cropWidth * cropHeight * 4).fill(255);
      for (let y = 0; y < height; y++) {
        for (let x = 0; x < width; x++) {
          if (!visible || !mask[y * width + x]) continue;
          const px = x - left;
          const py = y - top;
          if (px < 0 || px >= cropWidth || py < 0 || py >= cropHeight) continue;
          data.fill(0, (py * cropWidth + px) * 4, (py * cropWidth + px) * 4 + 3);
        }
      }
      return surface(data, cropWidth, cropHeight) as never;
    });
    vi.spyOn(CustomCanvas.prototype, "toPaintCanvasElement").mockImplementation(function (
      this: CustomCanvas, region: { left: number; top: number; width: number; height: number },
    ) {
      const mask = barcodeMask(findBarcode(this)!, width, height);
      const data = new Uint8ClampedArray(region.width * region.height * 4);
      for (let y = 0; y < height; y++) {
        for (let x = 0; x < width; x++) {
          if (!mask[y * width + x]) continue;
          const px = x - region.left;
          const py = y - region.top;
          if (px < 0 || px >= region.width || py < 0 || py >= region.height) continue;
          data[(py * region.width + px) * 4 + 3] = 255;
        }
      }
      return surface(data, region.width, region.height) as never;
    });
  };

  it.each([
    { name: "SDK grayscale", pageColor: PageColorType.Grayscale },
    { name: "single-color", pageColor: PageColorType.SingleColor },
  ])("accepts the complete inverted grayscale ITF14 on a $name page", async ({ pageColor }) => {
    installInvertRaster();
    await expect(renderPrintCanvas(invertFixture(), {
      ...invertLabel, offset: { offsetType: "inner", x: 0, y: -4 },
    }, {
      postProcess: "grayscale", contrast: 64, brightness: 119,
      postProcessInvert: true, pageColor,
    })).resolves.toBeDefined();
  });

  it("still rejects the inverted grayscale ITF14 cut 56 px into the left paper edge", async () => {
    installInvertRaster();
    await expect(renderPrintCanvas(invertFixture(), {
      ...invertLabel, offset: { offsetType: "inner", x: -56, y: 0 },
    }, {
      postProcess: "grayscale", contrast: 64, brightness: 119,
      postProcessInvert: true, pageColor: PageColorType.Grayscale,
    })).rejects.toThrow(/纸边截断了条码/);
  });
});

/**
 * The paper and padded frames are the actual binary print rasters captured in
 * handoff/history/P1-070-F14. Decode them here so the terminal rule is checked
 * against real thresholded pixels rather than a redrawn approximation.
 */
function pngRaster(path: string): RasterPixels {
  const bytes = readFileSync(path);
  let offset = 8;
  let width = 0;
  let height = 0;
  const parts: Buffer[] = [];
  while (offset < bytes.length) {
    const length = bytes.readUInt32BE(offset);
    const type = bytes.toString("ascii", offset + 4, offset + 8);
    const chunk = bytes.subarray(offset + 8, offset + 8 + length);
    if (type === "IHDR") {
      width = chunk.readUInt32BE(0);
      height = chunk.readUInt32BE(4);
      expect({ depth: chunk[8], color: chunk[9], interlace: chunk[12] })
        .toEqual({ depth: 8, color: 6, interlace: 0 });
    } else if (type === "IDAT") {
      parts.push(chunk);
    }
    offset += 12 + length;
  }
  const raw = inflateSync(Buffer.concat(parts));
  const stride = width * 4;
  const data = new Uint8ClampedArray(width * height * 4);
  let previous = new Uint8ClampedArray(stride);
  for (let y = 0; y < height; y++) {
    const filter = raw[y * (stride + 1)];
    const line = new Uint8ClampedArray(raw.subarray(y * (stride + 1) + 1, (y + 1) * (stride + 1)));
    for (let x = 0; x < stride; x++) {
      const left = x >= 4 ? line[x - 4] : 0;
      const above = previous[x];
      const upperLeft = x >= 4 ? previous[x - 4] : 0;
      if (filter === 1) line[x] = (line[x] + left) & 255;
      else if (filter === 2) line[x] = (line[x] + above) & 255;
      else if (filter === 3) line[x] = (line[x] + ((left + above) >> 1)) & 255;
      else if (filter === 4) {
        const estimate = left + above - upperLeft;
        const toLeft = Math.abs(estimate - left);
        const toAbove = Math.abs(estimate - above);
        const toUpperLeft = Math.abs(estimate - upperLeft);
        const predictor = toLeft <= toAbove && toLeft <= toUpperLeft ? left : toAbove <= toUpperLeft ? above : upperLeft;
        line[x] = (line[x] + predictor) & 255;
      } else if (filter !== 0) throw new Error(`Unsupported PNG filter ${filter}`);
    }
    data.set(line, y * stride);
    previous = line;
  }
  return { data, width, height };
}

const ITF14_PATTERNS = [
  "00110", "10001", "01001", "11000", "00101",
  "10100", "01100", "00011", "10010", "01010",
];

/** Decode the 77 alternating bar/space widths produced by an ITF14 symbol. */
function decodeItfWidths(widths: number[]): string {
  if (widths.length !== 77) return "";
  const bits = (runs: number[]) => {
    const sorted = Array.from(new Set(runs)).sort((a, b) => a - b);
    let gap = 0;
    let threshold = 0;
    for (let i = 1; i < sorted.length; i++) {
      if (sorted[i] - sorted[i - 1] > gap) {
        gap = sorted[i] - sorted[i - 1];
        threshold = sorted[i];
      }
    }
    if (!gap || threshold < (threshold - gap) * 1.5) return [];
    return runs.map(width => +(width >= threshold));
  };
  const bars = bits(widths.filter((_, i) => !(i % 2)));
  const spaces = bits(widths.filter((_, i) => i % 2));
  if (bars[0] !== 0 || bars[1] !== 0 || spaces[0] !== 0 || spaces[1] !== 0 ||
      bars[37] !== 1 || bars[38] !== 0 || spaces[37] !== 0) return "";
  let digits = "";
  for (let i = 2; i < 37; i += 5) {
    const barDigit = ITF14_PATTERNS.indexOf(bars.slice(i, i + 5).join(""));
    const spaceDigit = ITF14_PATTERNS.indexOf(spaces.slice(i, i + 5).join(""));
    if (barDigit < 0 || spaceDigit < 0) return "";
    digits += `${barDigit}${spaceDigit}`;
  }
  return digits;
}

/**
 * Independent pixel proof: enumerate every raster row boundary the slanted bar
 * band crosses, require the delivered paper and the 24 px padded reference to
 * agree on each sampled pixel, then decode the real black/white runs. This does
 * not call the matcher under test.
 */
function readableTrace(paper: RasterPixels, expanded: RasterPixels,
  matrix: number[], top: number) {
  const desired = "12345678901231";
  const slope = matrix[1] / matrix[0];
  const first = -3;
  const last = Math.ceil(270 * Math.abs(matrix[0])) + 4;
  const phaseLow = top - 12.5;
  const phaseHigh = top + 13.5;
  const phases = [phaseLow, phaseHigh];
  for (let major = first; major <= last; major++) {
    const drift = slope * (major + 0.5);
    for (let cell = Math.ceil(phaseLow + drift); cell < phaseHigh + drift; cell++) {
      phases.push(cell - drift);
    }
  }
  phases.sort((a, b) => a - b);
  const read = (raster: RasterPixels, x: number, y: number) =>
    x >= 0 && y >= 0 && x < raster.width && y < raster.height &&
    raster.data[(y * raster.width + x) * 4] === 0;
  for (let i = 1; i < phases.length; i++) {
    if (!(phases[i] > phases[i - 1])) continue;
    const v = (phases[i] + phases[i - 1]) / 2;
    const widths: number[] = [];
    let ink = false;
    let start = 0;
    let bad = false;
    for (let x = first; x <= last; x++) {
      const y = Math.floor(v + slope * (x + 0.5));
      const paperInk = read(paper, x, y);
      if (paperInk !== read(expanded, x + 24, y + 24)) {
        bad = true;
        break;
      }
      if (paperInk !== ink) {
        if (ink || widths.length) widths.push(x - start);
        ink = paperInk;
        start = x;
      }
    }
    if (!bad && !ink && decodeItfWidths(widths) === desired) return { v, widths };
  }
}

describe("double-color bar evidence", () => {
  // The red/black process leaves a pure-red page plane behind the black bars,
  // exactly like the reported B1 sample: a centred ITF14 over a full-paper red
  // rectangle at 384 × 32. The barcode renderer paints the stripes black, so
  // only black-plane dots are bar evidence; the red rectangle is the other
  // plane the SDK encoder receives.
  const page = (offset: { x: number; y: number }) => {
    const code = new Barcode({
      encoding: "ITF14", text: TEXT, printText: false, scaleFactor: 2,
      originX: "center", originY: "center", left: 187, top: 11, height: 23, width: 270,
    });
    const width = 384;
    const height = 32;
    const source = new Uint8ClampedArray(width * height * 4);
    for (let i = 0; i < source.length; i += 4) {
      source[i] = 255;
      source[i + 3] = 255;
    }
    const [a, b, c, d, x, y] = code.calcTransformMatrix();
    const determinant = a * d - b * c;
    const barStart = (code as unknown as { barStart: number }).barStart;
    const barTop = 0.5 - code.height / 2;
    const barBottom = barTop + code.height;
    const inBar = (px: number, py: number) => {
      const dx = px - x;
      const dy = py - y;
      const lx = (d * dx - c * dy) / determinant;
      const ly = (-b * dx + a * dy) / determinant;
      return ly >= barTop && ly <= barBottom
        && runs.some(([first, end]) => lx >= barStart + first * code.scaleFactor
          && lx < barStart + end * code.scaleFactor);
    };
    for (let py = 0; py < height; py++) {
      for (let px = 0; px < width; px++) {
        if (!inBar(px + 0.5, py + 0.5)) continue;
        const i = (py * width + px) * 4;
        source[i] = source[i + 1] = source[i + 2] = 0;
      }
    }
    const plan = planPrintOffset(width, height, { offsetType: "inner", ...offset });
    if (!plan.ok) throw new Error(plan.reason);
    const paper = { data: source, width, height };
    const shifted = offsetRasterPixels(paper, { offsetType: "inner", ...offset });
    const bounds = {
      left: Math.max(0, -plan.plan.x),
      top: Math.max(0, -plan.plan.y),
      right: Math.min(width, width - plan.plan.x),
      bottom: Math.min(height, height - plan.plan.y),
    };
    const range = code.printScanRange(bounds.left, bounds.top, bounds.right, bounds.bottom);
    return { code, paper, shifted, plan: plan.plan, range, inBar };
  };

  it("keeps complete bars under an in-paper vertical offset", () => {
    const { code, paper, shifted, plan, range, inBar } = page({ x: 0, y: -4 });
    // The surviving rows still cross every module; only the top of the symbol
    // is clipped, so the left and right terminal bars are intact.
    expect(range).toBeDefined();
    expect(range!.clipped).toBe(true);
    const uncut = (x: number, y: number) => inBar(x + 0.5, y + 0.5);
    // Merging both SDK planes sees the red background as a solid black bar.
    expect(code.hasPrintedScan(shifted, range!.low, range!.high, plan.x, plan.y, paper,
      uncut, undefined, range!.nearEdge, rasterInk(PageColorType.SingleColor))).toBe(false);
    expect(code.hasPrintedScan(shifted, range!.low, range!.high, plan.x, plan.y, paper,
      uncut, undefined, range!.nearEdge, rasterInk(PageColorType.DoubleColor))).toBe(true);
  });

  it("still rejects the terminal column an inner horizontal offset cuts off", () => {
    const { code, paper, shifted, plan, range, inBar } = page({ x: -56, y: 0 });
    // The first terminal bar is beyond the shifted paper, so there is no
    // in-paper scan to examine at all: the geometry check must keep rejecting
    // it regardless of which SDK plane carries the bars.
    expect(range).toBeUndefined();
    expect(code.hasPrintedScan(shifted, -11, 12, plan.x, plan.y, paper,
      (x, y) => inBar(x + 0.5, y + 0.5), undefined, false,
      rasterInk(PageColorType.DoubleColor))).toBe(false);
  });
});

describe("actual partial-edge print evidence", () => {
  const paper = pngRaster("src/fabric-object/__fixtures__/p070-f14-paper.png");
  const expanded = pngRaster("src/fabric-object/__fixtures__/p070-f14-expanded.png");
  // The padded capture moved the group and the paper by 24 px, so scene
  // coordinates map back onto the expanded frame by that same offset.
  const referenceInk = (x: number, y: number) => {
    const px = x + 24;
    const py = y + 24;
    return px >= 0 && px < expanded.width && py >= 0 && py < expanded.height &&
      expanded.data[(py * expanded.width + px) * 4] === 0;
  };
  const partialEdge = (left = 154.699085526069, top = 16, angle = -0.12,
    flipX = false, scaleX = 1.15) => {
    const code = new Barcode({
      encoding: "ITF14", text: TEXT, printText: false, scaleFactor: 2,
      originX: "center", originY: "center", left: 0, top: 0, height: 23, width: 270,
    });
    new Group([code], {
      originX: "center", originY: "center", left, top, width: 271, height: 24,
      scaleX, scaleY: 1, angle, flipX,
    });
    return code;
  };
  const mirrored = (raster: RasterPixels): RasterPixels => {
    const data = new Uint8ClampedArray(raster.data.length);
    for (let y = 0; y < raster.height; y++) {
      for (let x = 0; x < raster.width; x++) {
        data.set(raster.data.subarray((y * raster.width + raster.width - 1 - x) * 4,
          (y * raster.width + raster.width - x) * 4), (y * raster.width + x) * 4);
      }
    }
    return { data, width: raster.width, height: raster.height };
  };

  it("accepts the valid slanted trajectory while an intact fringe row survives", () => {
    const code = partialEdge();
    const range = code.printScanRange(0, 0, 704, 32)!;
    expect(range).toMatchObject({ low: -11, high: 12, clipped: false, nearEdge: true });
    // The full rows lose their outer cell at x=-1, so the reference has ink
    // there and the finite raster becomes the deciding evidence.
    expect(code.hasTerminalInkOutside(0, 0, 704, 32, referenceInk)).toBe(true);
    expect(code.hasPrintedScan(paper, range.low, range.high, 0, 0, paper, referenceInk,
      undefined, range.nearEdge)).toBe(true);

    // Clearing row 28 leaves a complete trajectory on row 27; the line just
    // outside the left edge samples the now-white row 28. This is a positive
    // case from the real capture, not a clipped symbol.
    const cleared = {
      data: new Uint8ClampedArray(paper.data),
      width: paper.width,
      height: paper.height,
    };
    for (let x = 0; x < paper.width; x++) {
      const pixel = (28 * paper.width + x) * 4;
      cleared.data.fill(255, pixel, pixel + 3);
    }
    expect(code.hasPrintedScan(cleared, range.low, range.high, 0, 0, paper, referenceInk,
      undefined, range.nearEdge)).toBe(true);
    expect(readableTrace(cleared, expanded, code.calcTransformMatrix(), 16)).toBeDefined();
  });

  it("judges a grayscale paper by the SDK ink levels, not by single-color ink", () => {
    const code = partialEdge();
    const range = code.printScanRange(0, 0, 704, 32)!;
    // The grayscale dialog default maps the white background to 247, which
    // the SDK encodes as level 0 (no dot). A single-color task prints every
    // non-white pixel, so the same page becomes a solid ink field.
    const grayPaper: RasterPixels = {
      data: new Uint8ClampedArray(paper.data),
      width: paper.width,
      height: paper.height,
    };
    for (let i = 0; i < grayPaper.data.length; i += 4) {
      if (grayPaper.data[i] === 255 && grayPaper.data[i + 1] === 255 && grayPaper.data[i + 2] === 255) {
        grayPaper.data[i] = 247;
        grayPaper.data[i + 1] = 247;
        grayPaper.data[i + 2] = 247;
      }
    }
    expect(code.hasPrintedScan(grayPaper, range.low, range.high, 0, 0, paper, referenceInk,
      undefined, range.nearEdge, rasterInk(PageColorType.Grayscale))).toBe(true);
    expect(code.hasPrintedScan(grayPaper, range.low, range.high, 0, 0, paper, referenceInk,
      undefined, range.nearEdge, rasterInk(PageColorType.SingleColor))).toBe(false);
  });

  it("rejects a missing terminal column in the same capture", () => {
    const code = partialEdge();
    const range = code.printScanRange(0, 0, 704, 32)!;
    // A genuine F13 loss removes a terminal column that still exists in the
    // reference: the delivered column 0 is white while the expanded capture
    // keeps ink there, so no complete scan may bridge it.
    const clipped = {
      data: new Uint8ClampedArray(paper.data),
      width: paper.width,
      height: paper.height,
    };
    for (let y = 0; y < paper.height; y++) {
      const pixel = (y * paper.width) * 4;
      clipped.data.fill(255, pixel, pixel + 3);
    }
    expect(code.hasPrintedScan(clipped, range.low, range.high, 0, 0, paper, referenceInk,
      undefined, range.nearEdge)).toBe(false);
  });

  it("keeps the trajectory across an inner offset and the mirrored right edge", () => {
    const code = partialEdge();
    const range = code.printScanRange(0, 0, 704, 32)!;
    const shifted = offsetRasterPixels(paper, { offsetType: "inner", x: 24, y: 0 });
    expect(code.hasPrintedScan(shifted, range.low, range.high, 24, 0, paper, referenceInk,
      undefined, range.nearEdge)).toBe(true);

    const right = partialEdge(704 - 154.699085526069, 16, 0.12, true);
    const rightRange = right.printScanRange(0, 0, 704, 32)!;
    const mirroredInk = (x: number, y: number) => referenceInk(703 - x, y);
    expect(rightRange).toMatchObject({ clipped: false, nearEdge: true });
    expect(right.hasTerminalInkOutside(0, 0, 704, 32, mirroredInk)).toBe(true);
    expect(right.hasPrintedScan(mirrored(paper), rightRange.low, rightRange.high, 0, 0, paper, mirroredInk,
      undefined, rightRange.nearEdge)).toBe(true);
  });

  // P1-070-F15 moved the same group from top=16 to 15.6. The paper is 32
  // rows high (rows 0..31). The printed front bar ink ends at row 27; row 28
  // is the first white raster row. The complete scan runs on row 27, while
  // the line just outside the left edge samples row 28, which is white in the
  // expanded reference. Keep the actual capture as the regression evidence.
  const shiftedPaper = pngRaster("src/fabric-object/__fixtures__/p070-f15-paper.png");
  const shiftedExpanded = pngRaster("src/fabric-object/__fixtures__/p070-f15-expanded.png");
  const shiftedReferenceInk = (x: number, y: number) => {
    const px = x + 24;
    const py = y + 24;
    return px >= 0 && px < shiftedExpanded.width && py >= 0 && py < shiftedExpanded.height &&
      shiftedExpanded.data[(py * shiftedExpanded.width + px) * 4] === 0;
  };

  it("accepts the complete trajectory on the last inked row beyond the geometric band", () => {
    const code = partialEdge(154.699085526069, 15.6);
    const range = code.printScanRange(0, 0, 704, 32)!;
    expect(range).toMatchObject({ low: -11, high: 12, clipped: false, nearEdge: true });
    expect(code.hasTerminalInkOutside(0, 0, 704, 32, shiftedReferenceInk)).toBe(true);
    expect(code.hasPrintedScan(shiftedPaper, range.low, range.high, 0, 0, shiftedPaper,
      shiftedReferenceInk, undefined, range.nearEdge)).toBe(true);

    const right = partialEdge(704 - 154.699085526069, 15.6, 0.12, true);
    const rightRange = right.printScanRange(0, 0, 704, 32)!;
    const mirroredInk = (x: number, y: number) => shiftedReferenceInk(703 - x, y);
    expect(rightRange).toMatchObject({ clipped: false, nearEdge: true });
    expect(right.hasTerminalInkOutside(0, 0, 704, 32, mirroredInk)).toBe(true);
    expect(right.hasPrintedScan(mirrored(shiftedPaper), rightRange.low, rightRange.high,
      0, 0, shiftedPaper, mirroredInk, undefined, rightRange.nearEdge)).toBe(true);
  });

  // P1-070-F16 captures are the actual thresholded paper/full rasters for
  // the cases the previous fixed-fraction sampler missed. The paper is 32
  // rows high; the printed bar band ends at row 27 and row 28 is white. The
  // complete trace runs on row 27, and only the pixel just outside the left
  // edge samples the white row 28. Extending the surviving intercept range to
  // the next raster cell moved every old fraction onto row 28, so these
  // captures only pass when candidates come from the actual floor() cells.
  const referenceFrom = (expanded: RasterPixels) => (x: number, y: number) => {
    const px = x + 24;
    const py = y + 24;
    return px >= 0 && px < expanded.width && py >= 0 && py < expanded.height &&
      expanded.data[(py * expanded.width + px) * 4] === 0;
  };
  const f16 = [
    {
      name: "top=15.7 scaleX=1.15 threshold=235",
      left: 154.6987462859573, top: 15.7, scaleX: 1.15,
      paper: pngRaster("src/fabric-object/__fixtures__/p070-f16-15.7-paper.png"),
      expanded: pngRaster("src/fabric-object/__fixtures__/p070-f16-15.7-expanded.png"),
    },
    {
      name: "top=15.65 scaleX=1.32 threshold=235",
      left: 177.5636961374191, top: 15.65, scaleX: 1.32,
      paper: pngRaster("src/fabric-object/__fixtures__/p070-f16-scale132-235-paper.png"),
      expanded: pngRaster("src/fabric-object/__fixtures__/p070-f16-scale132-235-expanded.png"),
    },
    {
      name: "top=15.65 scaleX=1.32 threshold=215",
      left: 177.5636961374191, top: 15.65, scaleX: 1.32,
      paper: pngRaster("src/fabric-object/__fixtures__/p070-f16-scale132-215-paper.png"),
      expanded: pngRaster("src/fabric-object/__fixtures__/p070-f16-scale132-215-expanded.png"),
    },
    {
      name: "top=15.65 scaleX=1.32 threshold=235 phase=0.035",
      left: 177.5986961374191, top: 15.65, scaleX: 1.32,
      paper: pngRaster("src/fabric-object/__fixtures__/p070-f16-scale132-phase035-paper.png"),
      expanded: pngRaster("src/fabric-object/__fixtures__/p070-f16-scale132-phase035-expanded.png"),
    },
  ];

  it.each(f16)("accepts the real $name fringe capture", ({ left, top, scaleX, paper, expanded }) => {
    const code = partialEdge(left, top, -0.12, false, scaleX);
    const range = code.printScanRange(0, 0, 704, 32)!;
    expect(range).toMatchObject({ low: -11, high: 12, clipped: false, nearEdge: true });
    const referenceInk = referenceFrom(expanded);
    expect(code.hasTerminalInkOutside(0, 0, 704, 32, referenceInk)).toBe(true);
    // Independent proof from the actual pixels, not the matcher under test.
    const trace = readableTrace(paper, expanded, code.calcTransformMatrix(), top);
    expect(trace).toBeDefined();
    expect(trace!.widths).toHaveLength(77);
    expect(code.hasPrintedScan(paper, range.low, range.high, 0, 0, paper, referenceInk,
      undefined, range.nearEdge)).toBe(true);
  });

  // P1-070-F16 second diagnosis: the effective intercept is already inside
  // the surviving range, but a re-rendered group tile reports white at an
  // in-paper pixel that the delivered page and the expanded page both render
  // black. With the real full reference the matcher accepts both captures.
  const f16Reference = [
    {
      name: "angle=-0.12 top=16 threshold=235",
      left: 177.5986961374191, top: 16, scaleX: 1.32, angle: -0.12,
      paper: pngRaster("src/fabric-object/__fixtures__/p070-f16-ref-012-paper.png"),
      expanded: pngRaster("src/fabric-object/__fixtures__/p070-f16-ref-012-expanded.png"),
    },
    {
      name: "angle=-0.06 top=15.8 threshold=215",
      left: 177.55194542244854, top: 15.8, scaleX: 1.32, angle: -0.06,
      paper: pngRaster("src/fabric-object/__fixtures__/p070-f16-ref-006-paper.png"),
      expanded: pngRaster("src/fabric-object/__fixtures__/p070-f16-ref-006-expanded.png"),
    },
  ];

  it.each(f16Reference)("matches the real $name full reference", ({ left, top, scaleX, angle, paper, expanded }) => {
    const code = partialEdge(left, top, angle, false, scaleX);
    const range = code.printScanRange(0, 0, 704, 32)!;
    const referenceInk = referenceFrom(expanded);
    expect(range).toMatchObject({ low: -11, high: 12, clipped: false, nearEdge: true });
    expect(code.hasTerminalInkOutside(0, 0, 704, 32, referenceInk)).toBe(true);
    expect(code.hasPrintedScan(paper, range.low, range.high, 0, 0, paper, referenceInk,
      undefined, range.nearEdge)).toBe(true);
    expect(readableTrace(paper, expanded, code.calcTransformMatrix(), top)).toBeDefined();
  });

  // P1-070-F17: three real complete captures. The terminal-adjacent column
  // x=-1 is white on the actually expanded sheet, but a smaller local window
  // can land one gray level darker at the same page pixel and report ink at
  // threshold 245/250. The fix therefore reads the expanded-paper product, not
  // a re-backgrounded local crop: both the feasibility filter and the forced
  // trace see white there. The third capture also stalls the intercept walk
  // when its next cell boundary rounds to the current value.
  const f17 = [
    {
      name: "scaleX=1.15 angle=-0.19 top=15.32 threshold=245",
      left: 154.72928491861722, top: 15.32, scaleX: 1.15, angle: -0.19,
      paper: pngRaster("src/fabric-object/__fixtures__/p070-f17-0-paper.png"),
      expanded: pngRaster("src/fabric-object/__fixtures__/p070-f17-0-expanded.png"),
    },
    {
      name: "scaleX=1.148 angle=-0.264 top=15.93 threshold=250",
      left: 154.45734894427218, top: 15.93, scaleX: 1.148, angle: -0.264,
      paper: pngRaster("src/fabric-object/__fixtures__/p070-f17-1-paper.png"),
      expanded: pngRaster("src/fabric-object/__fixtures__/p070-f17-1-expanded.png"),
    },
    {
      name: "scaleX=1.31 angle=-0.227 top=16.09 threshold=245",
      left: 176.27917886878603, top: 16.09, scaleX: 1.31, angle: -0.227,
      paper: pngRaster("src/fabric-object/__fixtures__/p070-f17-2-paper.png"),
      expanded: pngRaster("src/fabric-object/__fixtures__/p070-f17-2-expanded.png"),
    },
  ];

  it.each(f17)("accepts the real F17 $name capture", ({ left, top, scaleX, angle, paper, expanded }) => {
    const code = partialEdge(left, top, angle, false, scaleX);
    const range = code.printScanRange(0, 0, 704, 32)!;
    expect(range).toMatchObject({ low: -11, high: 12, clipped: false, nearEdge: true });
    const referenceInk = referenceFrom(expanded);
    expect(code.hasTerminalInkOutside(0, 0, 704, 32, referenceInk)).toBe(true);
    // Independent proof from the actual pixels, not the matcher under test.
    const trace = readableTrace(paper, expanded, code.calcTransformMatrix(), top);
    expect(trace).toBeDefined();
    expect(trace!.widths).toHaveLength(77);
    expect(code.hasPrintedScan(paper, range.low, range.high, 0, 0, paper, referenceInk,
      undefined, range.nearEdge)).toBe(true);
  });

  it("still rejects the second F17 capture with its terminal bar removed", () => {
    const { left, top, scaleX, angle, paper, expanded } = f17[1];
    const code = partialEdge(left, top, angle, false, scaleX);
    const range = code.printScanRange(0, 0, 704, 32)!;
    const referenceInk = referenceFrom(expanded);
    const clipped = {
      data: new Uint8ClampedArray(paper.data),
      width: paper.width,
      height: paper.height,
    };
    // The left terminal run is the first three delivered columns here.
    for (let y = 0; y < paper.height; y++) {
      for (let x = 0; x < 3; x++) {
        const pixel = (y * paper.width + x) * 4;
        clipped.data.fill(255, pixel, pixel + 3);
      }
    }
    expect(code.hasPrintedScan(clipped, range.low, range.high, 0, 0, paper,
      referenceInk, undefined, range.nearEdge)).toBe(false);
    expect(readableTrace(clipped, expanded, code.calcTransformMatrix(), top)).toBeUndefined();
  });

  it("keeps the mirrored top=15.7 fringe capture readable", () => {
    const { left, top, scaleX, paper, expanded } = f16[0];
    const code = partialEdge(704 - left, top, 0.12, true, scaleX);
    const range = code.printScanRange(0, 0, 704, 32)!;
    const mirroredInk = (x: number, y: number) => referenceFrom(expanded)(703 - x, y);
    expect(range).toMatchObject({ clipped: false, nearEdge: true });
    expect(code.hasTerminalInkOutside(0, 0, 704, 32, mirroredInk)).toBe(true);
    expect(code.hasPrintedScan(mirrored(paper), range.low, range.high, 0, 0, paper,
      mirroredInk, undefined, range.nearEdge)).toBe(true);
  });

  it("rejects a real top=15.7 capture with the terminal bar removed", () => {
    const { left, top, scaleX, paper, expanded } = f16[0];
    const code = partialEdge(left, top, -0.12, false, scaleX);
    const range = code.printScanRange(0, 0, 704, 32)!;
    const referenceInk = referenceFrom(expanded);
    const clipped = {
      data: new Uint8ClampedArray(paper.data),
      width: paper.width,
      height: paper.height,
    };
    // The terminal bar is 2.3 raster columns wide here; removing that whole
    // run leaves ink in the expanded reference but none in the delivery.
    for (let y = 0; y < paper.height; y++) {
      for (let x = 0; x < 3; x++) {
        const pixel = (y * paper.width + x) * 4;
        clipped.data.fill(255, pixel, pixel + 3);
      }
    }
    expect(code.hasPrintedScan(clipped, range.low, range.high, 0, 0, paper,
      referenceInk, undefined, range.nearEdge)).toBe(false);
    expect(readableTrace(clipped, expanded, code.calcTransformMatrix(), top)).toBeUndefined();
  });

  it("does not treat the padded symbol as an edge scan", () => {
    const code = partialEdge(154.699085526069 + 24, 16 + 24);
    expect(code.printScanRange(0, 0, 752, 80)).toMatchObject({ clipped: false, nearEdge: false });
  });
});
