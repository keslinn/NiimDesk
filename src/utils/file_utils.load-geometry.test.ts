// @vitest-environment happy-dom
import { afterEach, beforeEach, expect, it, vi } from "vitest";
import * as fabric from "fabric";
import { configureFabric } from "$/defaults";
import { FileUtils } from "./file_utils";
import { refreshDash, setShapeDash } from "./vector_shape";
import type { FabricJson } from "$/types";

const state = (objects: unknown[]): FabricJson =>
  ({ version: "7.4.0", objects }) as unknown as FabricJson;

/** The saved form of one ungrouped rectangle from the E13 grid sample: the
 *  authored 1.65x1.05 rectangle carries the 1.92 import scale and its 0.35
 *  stroke is still measured in the rectangle's local plane. */
const gridRect = {
  type: "Rect",
  left: 28.152,
  top: 17.872,
  width: 1.65,
  height: 1.05,
  scaleX: 1.92,
  scaleY: 1.92,
  strokeWidth: 0.35,
  strokeUniform: false,
  stroke: "#000000",
  fill: "",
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

it("retains the dash pattern and phase of a legacy line when converting it to a polyline", async () => {
  const canvas = new fabric.StaticCanvas(undefined, { renderOnAddRemove: false });
  const line = new fabric.Line([0, 0, 80, 0], { stroke: "black", strokeDashArray: [9, 4], strokeDashOffset: 2 });
  await FileUtils.loadCanvasState(canvas, state([line.toObject()]));
  expect(canvas.getObjects()[0]).toBeInstanceOf(fabric.Polyline);
  expect(canvas.getObjects()[0]).toMatchObject({ strokeDashArray: [9, 4], strokeDashOffset: 2 });
});

it("reopens a saved rectangle with its authored geometry and stroke plane", async () => {
  const canvas = new fabric.StaticCanvas(undefined, { renderOnAddRemove: false });
  await FileUtils.loadCanvasState(canvas, state([gridRect]));

  const rect = canvas.getObjects()[0] as fabric.Rect;
  expect(rect).toBeInstanceOf(fabric.Rect);
  expect(rect).toMatchObject({
    width: 1.65,
    height: 1.05,
    scaleX: 1.92,
    scaleY: 1.92,
    strokeWidth: 0.35,
  });
  // Effective ink size: the stroke is scaled with the saved object, so folding
  // the scale into rounded integers shrinks both the geometry and the pen.
  expect(rect.getScaledWidth()).toBeCloseTo((1.65 + 0.35) * 1.92, 6);
  expect(rect.getScaledHeight()).toBeCloseTo((1.05 + 0.35) * 1.92, 6);
});

it("keeps nested saved rectangle geometry through the same file load", async () => {
  const canvas = new fabric.StaticCanvas(undefined, { renderOnAddRemove: false });
  await FileUtils.loadCanvasState(canvas, state([{
    type: "Group",
    left: 120,
    top: 64,
    width: 101.225,
    height: 49.45,
    scaleX: 1.92,
    scaleY: 1.92,
    objects: [gridRect],
  }]));

  const group = canvas.getObjects()[0] as fabric.Group;
  const rect = group.getObjects()[0] as fabric.Rect;
  expect(rect).toMatchObject({ width: 1.65, height: 1.05, scaleX: 1.92, strokeWidth: 0.35 });
  expect(rect.calcOwnMatrix()[0]).toBeCloseTo(1.92, 6);
});

it("restores the same authored rectangle through an editor history snapshot", async () => {
  const canvas = new fabric.StaticCanvas(undefined, { renderOnAddRemove: false });
  await FileUtils.loadCanvasState(canvas, state([gridRect]));

  const rect = canvas.getObjects()[0] as fabric.Rect;
  expect(rect).toMatchObject({ width: 1.65, height: 1.05, scaleX: 1.92, strokeWidth: 0.35 });
});

it("recomputes a saved paper dash for a non-uniform outline on reopen", async () => {
  const canvas = new fabric.StaticCanvas(undefined, { renderOnAddRemove: false });
  await FileUtils.loadCanvasState(canvas, state([{
    type: "Rect",
    left: 240,
    top: 160,
    width: 160,
    height: 150,
    rx: 12,
    ry: 12,
    scaleX: 0.9302,
    scaleY: 0.0988,
    strokeWidth: 12,
    strokeUniform: false,
    strokeLineCap: "butt",
    stroke: "black",
    fill: "",
    strokeDashArray: [1012.5, 40.5],
    labelDeskDash: [100, 4],
  }]));

  const rect = canvas.getObjects()[0] as fabric.Rect;
  expect(rect.strokeDashArray![0]).toBeCloseTo(100 / 0.9302, 6);
  expect(rect.strokeDashArray![1]).toBeCloseTo(4 / 0.0988, 6);
  expect(rect.strokeDashArray![0]).toBeLessThan(160 - 2 * 12);
  expect((rect as fabric.Rect & { labelDeskDash?: number[] }).labelDeskDash).toEqual([100, 4]);
});

it.each([
  { name: "350/4", paper: [350, 4], dash: [47.417442845046565, 2.7095681625740897] },
  { name: "default 8/4", paper: [8, 4], dash: [1.083827265029636, 2.7095681625740897] },
])("keeps the saved 13x15 mm F02 native pattern on reopen ($name)", async ({ paper, dash }) => {
  const canvas = new fabric.StaticCanvas(undefined, { renderOnAddRemove: false });
  await FileUtils.loadCanvasState(canvas, state([{
    type: "Rect",
    originX: "center",
    originY: "center",
    left: 240,
    top: 160,
    width: 100,
    height: 20,
    rx: 4,
    ry: 4,
    scaleX: 1.4763,
    scaleY: 7.3813,
    strokeWidth: 4,
    strokeUniform: false,
    strokeLineCap: "butt",
    strokeDashOffset: 0,
    stroke: "black",
    fill: "",
    strokeDashArray: dash,
    labelDeskDash: paper,
  }]));

  const rect = canvas.getObjects()[0] as fabric.Rect;
  expect(rect.strokeDashArray).toEqual(dash);
  expect(rect.strokeDashArray![0]).toBeLessThan(100 - 2 * 4);
  expect((rect as fabric.Rect & { labelDeskDash?: number[] }).labelDeskDash).toEqual(paper);
});

it.each([
  [8, 1.0942486810395362], [100, 13.678108512994203], [350, 47.87337979547971],
])("preserves the saved run across the 12x13 mm rounding boundary (%i px)", async (length, run) => {
  const canvas = new fabric.StaticCanvas(undefined, { renderOnAddRemove: false });
  const rect = new fabric.Rect({
    width: 99, height: 19, rx: 4, ry: 4, strokeWidth: 2, strokeUniform: false,
    scaleX: 12 * 11.81 / 101, scaleY: 13 * 11.81 / 21, stroke: "black", fill: "",
  });
  setShapeDash(rect, [length, 4]);
  const saved = rect.toObject();
  expect(saved).toMatchObject({ scaleX: 1.4032, scaleY: 7.311 });
  expect(saved.strokeDashArray![0]).toBeCloseTo(run, 10);
  await FileUtils.loadCanvasState(canvas, state([saved]));
  expect(canvas.getObjects()[0].strokeDashArray).toEqual(saved.strokeDashArray);
  await FileUtils.loadCanvasState(canvas, state([canvas.getObjects()[0].toObject()]));
  const restored = canvas.getObjects()[0] as fabric.Rect;
  expect(restored.strokeDashArray).toEqual(saved.strokeDashArray);
  // An explicit edit applies the current transform on the original run axis.
  setShapeDash(restored, [length, 5]);
  expect(restored.strokeDashArray).toEqual([length / saved.scaleY, 5 / saved.scaleX]);
  await FileUtils.loadCanvasState(canvas, state([restored.toObject()]));
  expect(canvas.getObjects()[0].strokeDashArray).toEqual(restored.strokeDashArray);
});

it("repairs an F01 min-axis array on a near-square outline instead of keeping a solid run", async () => {
  const canvas = new fabric.StaticCanvas(undefined, { renderOnAddRemove: false });
  await FileUtils.loadCanvasState(canvas, state([{
    type: "Rect",
    left: 240,
    top: 160,
    width: 100,
    height: 20,
    rx: 4,
    ry: 4,
    scaleX: 1.4763,
    scaleY: 7.3813,
    strokeWidth: 4,
    strokeUniform: false,
    strokeLineCap: "butt",
    stroke: "black",
    fill: "",
    strokeDashArray: [237.08721422523286, 2.7095681625740897],
    labelDeskDash: [350, 4],
  }]));

  const rect = canvas.getObjects()[0] as fabric.Rect;
  expect(rect.strokeDashArray![0]).toBeCloseTo(350 / 7.3813, 6);
  expect(rect.strokeDashArray![1]).toBeCloseTo(4 / 1.4763, 6);
  expect(rect.strokeDashArray![0]).toBeLessThan(100 - 2 * 4);
  expect((rect as fabric.Rect & { labelDeskDash?: number[] }).labelDeskDash).toEqual([350, 4]);
});

it.each([0, 5, 7, 9])(
  "keeps an edited rounded outline pattern through repeated JSON and library loads (radius %s)",
  async radius => {
    const scaleX = 12 * 11.81 / 101, scaleY = 12 * 11.81 / 21;
    const rect = new fabric.Rect({
      width: 99, height: 19, rx: 0, ry: 0, strokeWidth: 2, strokeUniform: false,
      strokeLineCap: "butt", stroke: "black", fill: "", scaleX, scaleY,
    });
    setShapeDash(rect, [320, 4]);
    rect.set({ rx: radius, ry: radius });
    refreshDash(rect);
    const expected = rect.strokeDashArray!.slice();
    let saved = rect.toObject();
    for (let pass = 0; pass < 2; pass++) {
      const canvas = new fabric.StaticCanvas(undefined, { renderOnAddRemove: false });
      await FileUtils.loadCanvasState(canvas, state([saved]));
      const restored = canvas.getObjects()[0] as fabric.Rect;
      expect(restored.strokeDashArray).toEqual(expected);
      expect((restored as fabric.Rect & { labelDeskDash?: number[] }).labelDeskDash).toEqual([320, 4]);
      saved = restored.toObject();
    }
  },
);

it("keeps a short rounded run through repeated loads and later gap edits", async () => {
  const scaleX = 12 * 11.81 / 101, scaleY = 12 * 11.81 / 21;
  const rect = new fabric.Rect({
    width: 99, height: 19, rx: 9, ry: 9, strokeWidth: 2, strokeUniform: false,
    strokeLineCap: "butt", stroke: "black", fill: "", scaleX, scaleY,
  });
  setShapeDash(rect, [2, 315]);
  const expected = rect.strokeDashArray!.slice();
  expect(expected[0]).toBeCloseTo(2 / scaleX, 6);
  expect(expected[1]).toBeCloseTo(315 / scaleX, 6);
  let saved = rect.toObject();
  let restored = rect;
  for (let pass = 0; pass < 2; pass++) {
    const canvas = new fabric.StaticCanvas(undefined, { renderOnAddRemove: false });
    await FileUtils.loadCanvasState(canvas, state([saved]));
    restored = canvas.getObjects()[0] as fabric.Rect;
    expect(restored.strokeDashArray).toEqual(expected);
    expect(restored).toMatchObject({ labelDeskDash: [2, 315] });
    saved = restored.toObject();
  }
  setShapeDash(restored, [2, 4]);
  expect(restored.strokeDashArray![0]).toBeCloseTo(2 / restored.scaleX, 6);
  expect(restored.strokeDashArray![1]).toBeCloseTo(4 / restored.scaleX, 6);
  setShapeDash(restored, [2, 315]);
  expect(restored.strokeDashArray![0]).toBeCloseTo(2 / restored.scaleX, 6);
  expect(restored.strokeDashArray![1]).toBeCloseTo(315 / restored.scaleX, 6);
});

it("restores a rounded gap round trip and keeps it through repeated loads", async () => {
  const scaleX = 12 * 11.81 / 101, scaleY = 12 * 11.81 / 21;
  const rect = new fabric.Rect({
    width: 99, height: 19, rx: 2, ry: 2, strokeWidth: 2, strokeUniform: false,
    strokeLineCap: "butt", stroke: "black", fill: "", scaleX, scaleY,
  });
  setShapeDash(rect, [320, 4]);
  const expected = rect.strokeDashArray!.slice();
  expect(expected[0]).toBeCloseTo(320 / scaleX, 6);
  setShapeDash(rect, [320, 8]);
  expect(rect.strokeDashArray![0]).toBeCloseTo(320 / scaleY, 6);
  setShapeDash(rect, [320, 4]);
  expect(rect.strokeDashArray![0]).toBeCloseTo(expected[0], 6);
  expect(rect.strokeDashArray![1]).toBeCloseTo(expected[1], 6);
  let saved = rect.toObject();
  for (let pass = 0; pass < 2; pass++) {
    const canvas = new fabric.StaticCanvas(undefined, { renderOnAddRemove: false });
    await FileUtils.loadCanvasState(canvas, state([saved]));
    const restored = canvas.getObjects()[0] as fabric.Rect;
    expect(restored.strokeDashArray).toEqual(rect.strokeDashArray);
    expect(restored).toMatchObject({ labelDeskDash: [320, 4] });
    saved = restored.toObject();
  }
});

it("repairs a saved rounded outline whose legacy run covered the shrinking perimeter", async () => {
  const canvas = new fabric.StaticCanvas(undefined, { renderOnAddRemove: false });
  await FileUtils.loadCanvasState(canvas, state([{
    type: "Rect",
    left: 240,
    top: 160,
    width: 99,
    height: 19,
    rx: 9,
    ry: 9,
    scaleX: 1.4032,
    scaleY: 6.7486,
    strokeWidth: 2,
    strokeUniform: false,
    strokeLineCap: "butt",
    stroke: "black",
    fill: "",
    strokeDashArray: [228.0553203499859, 2.850691504374824],
    labelDeskDash: [320, 4],
  }]));

  const rect = canvas.getObjects()[0] as fabric.Rect;
  expect(rect.strokeDashArray![0]).toBeCloseTo(320 / 6.7486, 6);
  expect(rect.strokeDashArray![1]).toBeCloseTo(4 / 1.4032, 6);
  expect(rect.strokeDashArray![0] + rect.strokeDashArray![1])
    .toBeLessThanOrEqual(2 * (99 + 19) - (8 - 2 * Math.PI) * 9);
  expect((rect as fabric.Rect & { labelDeskDash?: number[] }).labelDeskDash).toEqual([320, 4]);
});
