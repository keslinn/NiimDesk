// @vitest-environment happy-dom
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import * as fabric from "fabric";
import { configureFabric, DEFAULT_LABEL_PROPS } from "$/defaults";
import { CustomCanvas } from "$/fabric-object/custom_canvas";
import type { LabelProps } from "$/types";

const canvases: CustomCanvas[] = [];
const elements: HTMLCanvasElement[] = [];

beforeEach(() => {
  configureFabric();
  vi.spyOn(HTMLCanvasElement.prototype, "getContext").mockImplementation(function (this: HTMLCanvasElement) {
    let matrix: [number, number, number, number, number, number] = [1, 0, 0, 1, 0, 0];
    const stack: typeof matrix[] = [];
    return new Proxy({
      canvas: this,
      save: () => stack.push(matrix),
      restore: () => { matrix = stack.pop() ?? matrix; },
      transform: () => {},
      getTransform: () => {
        const [a, b, c, d, e, f] = matrix;
        return { a, b, c, d, e, f };
      },
      measureText: (text: string) => ({
        width: text.length * 8,
        actualBoundingBoxAscent: 9,
        actualBoundingBoxDescent: 1,
      }),
    }, { get: (context, prop) => Reflect.get(context, prop) ?? (() => {}) }) as unknown as CanvasRenderingContext2D;
  });
});

afterEach(async () => {
  vi.restoreAllMocks();
  while (canvases.length) await canvases.pop()!.dispose();
  while (elements.length) elements.pop()!.remove();
});

const makeCanvas = (size: { width: number; height: number }, label: Partial<LabelProps> = {}) => {
  const element = document.createElement("canvas");
  document.body.appendChild(element);
  elements.push(element);
  const canvas = new CustomCanvas(element, {
    width: size.width, height: size.height, enableRetinaScaling: false, renderOnAddRemove: false,
  });
  canvases.push(canvas);
  canvas.requestRenderAll = () => {};
  canvas.setLabelProps({ ...DEFAULT_LABEL_PROPS, size: { ...size }, ...label });
  return canvas;
};

const expectBounds = (
  actual: { left: number; top: number; width: number; height: number },
  expected: { left: number; top: number; width: number; height: number },
) => {
  expect(actual.left).toBeCloseTo(expected.left, 6);
  expect(actual.top).toBeCloseTo(expected.top, 6);
  expect(actual.width).toBeCloseTo(expected.width, 6);
  expect(actual.height).toBeCloseTo(expected.height, 6);
};

describe("safe area geometry", () => {
  it("caps the 50 × 30 mm 8 dpmm label at 1 mm per side using design dpmm", () => {
    const canvas = makeCanvas({ width: 400, height: 240 }, { dpmm: 8, printDpmm: 11.81 });
    const safe = canvas.getSafeAreaBounds();
    expectBounds(safe, { left: 8, top: 8, width: 384, height: 224 });
    expect(safe.left + safe.width).toBeCloseTo(392, 6);
    expect(safe.top + safe.height).toBeCloseTo(232, 6);
  });

  it.each([
    { name: "40 × 20 mm", size: { width: 320, height: 160 }, expected: { left: 8, top: 8, width: 304, height: 144 } },
    { name: "80 × 50 mm", size: { width: 640, height: 400 }, expected: { left: 8, top: 8, width: 624, height: 384 } },
    { name: "30 × 12 mm", size: { width: 240, height: 96 }, expected: { left: 8, top: 4.8, width: 224, height: 86.4 } },
    { name: "10 × 50 mm", size: { width: 80, height: 400 }, expected: { left: 4, top: 8, width: 72, height: 384 } },
    { name: "20 × 20 mm threshold", size: { width: 160, height: 160 }, expected: { left: 8, top: 8, width: 144, height: 144 } },
    { name: "19 × 19 mm below threshold", size: { width: 152, height: 152 }, expected: { left: 7.6, top: 7.6, width: 136.8, height: 136.8 } },
    { name: "21 × 21 mm above threshold", size: { width: 168, height: 168 }, expected: { left: 8, top: 8, width: 152, height: 152 } },
  ])("caps $name at 8 dpmm", ({ size, expected }) => {
    const canvas = makeCanvas(size, { dpmm: 8 });
    expectBounds(canvas.getSafeAreaBounds(), expected);
  });

  it.each([
    {
      name: "300 dpi design grid",
      size: { width: 591, height: 354 },
      dpmm: 11.81,
      printDpmm: 8,
      expected: { left: 11.81, top: 11.81, width: 567.38, height: 330.38 },
    },
    {
      name: "custom decimal grid",
      size: { width: 290, height: 145 },
      dpmm: 7.25,
      printDpmm: 11.81,
      expected: { left: 7.25, top: 7.25, width: 275.5, height: 130.5 },
    },
    {
      name: "custom grid above the 20 mm threshold",
      size: { width: 400, height: 240 },
      dpmm: 9.5,
      printDpmm: 8,
      expected: { left: 9.5, top: 9.5, width: 381, height: 221 },
    },
  ])("uses the design dpmm for $name even with a different printDpmm", ({ size, dpmm, printDpmm, expected }) => {
    const canvas = makeCanvas(size, { dpmm, printDpmm });
    expectBounds(canvas.getSafeAreaBounds(), expected);
  });

  it.each([
    { tailPos: "right" as const, tailLength: 80, expected: { left: 8, top: 8, width: 304, height: 224 } },
    { tailPos: "left" as const, tailLength: 80, expected: { left: 88, top: 8, width: 304, height: 224 } },
    { tailPos: "bottom" as const, tailLength: 80, expected: { left: 8, top: 8, width: 384, height: 144 } },
    { tailPos: "top" as const, tailLength: 80, expected: { left: 8, top: 88, width: 384, height: 144 } },
    { tailPos: "right" as const, tailLength: 280, expected: { left: 6, top: 8, width: 108, height: 224 } },
  ])("insets the effective label region after a $tailPos tail of $tailLength px", ({ tailPos, tailLength, expected }) => {
    const canvas = makeCanvas({ width: 400, height: 240 }, { dpmm: 8, tailPos, tailLength });
    expectBounds(canvas.getSafeAreaBounds(), expected);
  });

  it("keeps raw vertical fold bounds while capping the fold segment safe area", () => {
    const canvas = makeCanvas({ width: 480, height: 288 }, { dpmm: 8, split: "vertical", splitParts: 2 });
    const object = new fabric.Rect({
      left: 80, top: 120, width: 24, height: 26, originX: "center", originY: "center", strokeWidth: 0,
    });
    object.setCoords();
    const fold = canvas.getAlignmentFold([object]);
    expect(fold).toMatchObject({ mixed: false, index: 0, count: 2 });
    if (!fold || fold.mixed) throw new Error("Expected a fold segment");
    expect(fold.bounds).toEqual({ left: 0, top: 0, width: 240, height: 288 });
    expectBounds(fold.safe, { left: 8, top: 8, width: 224, height: 272 });
  });

  it("caps each horizontal fold segment on its own height and flags mixed segments", () => {
    const canvas = makeCanvas({ width: 400, height: 240 }, { dpmm: 8, split: "horizontal", splitParts: 2 });
    const top = new fabric.Rect({
      left: 100, top: 40, width: 24, height: 20, originX: "center", originY: "center", strokeWidth: 0,
    });
    const bottom = new fabric.Rect({
      left: 100, top: 180, width: 24, height: 20, originX: "center", originY: "center", strokeWidth: 0,
    });
    top.setCoords();
    bottom.setCoords();
    const topFold = canvas.getAlignmentFold([top]);
    expect(topFold).toMatchObject({ mixed: false, index: 0, count: 2 });
    if (!topFold || topFold.mixed) throw new Error("Expected the top fold segment");
    expect(topFold.bounds).toEqual({ left: 0, top: 0, width: 400, height: 120 });
    expectBounds(topFold.safe, { left: 8, top: 6, width: 384, height: 108 });

    const bottomFold = canvas.getAlignmentFold([bottom]);
    expect(bottomFold).toMatchObject({ mixed: false, index: 1, count: 2 });
    if (!bottomFold || bottomFold.mixed) throw new Error("Expected the bottom fold segment");
    expect(bottomFold.bounds).toEqual({ left: 0, top: 120, width: 400, height: 120 });
    expectBounds(bottomFold.safe, { left: 8, top: 126, width: 384, height: 108 });

    expect(canvas.getAlignmentFold([top, bottom])).toEqual({ mixed: true });
  });

  it("insets fold segments from their tail-adjusted effective lengths", () => {
    const canvas = makeCanvas({ width: 480, height: 320 }, {
      dpmm: 8, split: "vertical", splitParts: 2, tailPos: "left", tailLength: 80,
    });
    const first = new fabric.Rect({
      left: 140, top: 100, width: 20, height: 20, originX: "center", originY: "center", strokeWidth: 0,
    });
    const second = new fabric.Rect({
      left: 340, top: 100, width: 20, height: 20, originX: "center", originY: "center", strokeWidth: 0,
    });
    first.setCoords();
    second.setCoords();
    const firstFold = canvas.getAlignmentFold([first]);
    expect(firstFold).toMatchObject({ mixed: false, index: 0, count: 2 });
    if (!firstFold || firstFold.mixed) throw new Error("Expected the first fold segment");
    expect(firstFold.bounds).toEqual({ left: 80, top: 0, width: 200, height: 320 });
    expectBounds(firstFold.safe, { left: 88, top: 8, width: 184, height: 304 });

    const secondFold = canvas.getAlignmentFold([second]);
    expect(secondFold).toMatchObject({ mixed: false, index: 1, count: 2 });
    if (!secondFold || secondFold.mixed) throw new Error("Expected the second fold segment");
    expect(secondFold.bounds).toEqual({ left: 280, top: 0, width: 200, height: 320 });
    expectBounds(secondFold.safe, { left: 288, top: 8, width: 184, height: 304 });
  });

  it("snaps to the capped safe edge using design dpmm", () => {
    const canvas = makeCanvas({ width: 400, height: 240 }, { dpmm: 8, printDpmm: 11.81 });
    const moving = new fabric.Rect({
      left: 379, top: 100, width: 20, height: 20, originX: "center", originY: "center",
      strokeWidth: 0, fill: "#222222",
    });
    canvas.add(moving);
    moving.setCoords();
    canvas.setSmartSnap(true);
    canvas.fire("object:moving", { target: moving } as never);
    expect(moving.getBoundingRect().left + moving.getBoundingRect().width).toBeCloseTo(392, 6);
    expect((canvas as unknown as { smartGuideX?: number }).smartGuideX).toBeCloseTo(392, 6);
  });
});
