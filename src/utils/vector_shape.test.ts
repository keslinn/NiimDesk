import * as fabric from "fabric";
import { describe, expect, it } from "vitest";
import { editableDash, refreshDash, resizeShape, restoreDash, selectedPaint, setShapeDash } from "./vector_shape";

describe("paper dash spacing", () => {
  it.each(["square", "round", "butt"] as const)("leaves a clear gap after both %s ends", cap => {
    const rect = new fabric.Rect({ strokeUniform: true, scaleX: 0.2, strokeLineCap: cap, strokeWidth: 6 });
    setShapeDash(rect, [8, 4]);
    expect(rect.strokeDashArray).toEqual([8, cap === "butt" ? 4 : 10]);
    rect.set("strokeWidth", 12);
    refreshDash(rect);
    expect(rect.strokeDashArray).toEqual([8, cap === "butt" ? 4 : 16]);
    expect(editableDash(rect)).toEqual([8, 4]);
    setShapeDash(rect, null);
    refreshDash(rect);
    expect(rect.strokeDashArray).toBeNull();
    expect(rect.strokeLineCap).toBe(cap);
  });

  it("keeps the imported pattern and phase until editing, then accounts for scale and both caps", () => {
    const shape = new fabric.Rect({ strokeUniform: false, scaleX: 0.2, scaleY: 0.2, strokeWidth: 12,
      strokeLineCap: "square", strokeDashArray: [40, 32], strokeDashOffset: 3, rx: 19, ry: 19 });
    const original = shape.toObject();
    expect(editableDash(shape)).toEqual([8, 4]);
    refreshDash(shape);
    expect(shape.toObject()).toEqual(original);
    setShapeDash(shape, [8, 2]);
    expect(shape.strokeDashArray).toEqual([40, 22]);
    shape.set({ scaleX: 0.1, angle: 45 });
    refreshDash(shape);
    expect(shape).toMatchObject({ strokeDashArray: [80, 32], strokeDashOffset: 3, strokeWidth: 12, rx: 19, ry: 19 });
  });

  it("uses the line direction and includes parent scaling without editing other group members", () => {
    const line = new fabric.Polyline([{ x: 0, y: 0 }, { x: 200, y: 0 }], { strokeUniform: false, scaleY: 0.1 });
    const old = new fabric.Rect({ width: 30, height: 18, strokeDashArray: [8, 4, 2, 4] });
    const group = new fabric.Group([line, old]);
    setShapeDash(line, [8, 4]);
    expect(line.strokeDashArray).toEqual([8, 4]);
    group.set("scaleX", 0.25);
    refreshDash(group);
    expect(line.strokeDashArray).toEqual([32, 16]);
    expect(old.strokeDashArray).toEqual([8, 4, 2, 4]);
    expect(editableDash(old)).toBeNull();
  });

  it.each([
    { name: "20x2 mm", width: 160, height: 150, rx: 12, scaleX: 0.9302, scaleY: 0.0988, dash: [100, 4] },
    { name: "1 mm height 44", width: 160, height: 72, rx: 12, scaleX: 1, scaleY: 0.0952, dash: [44, 4] },
    { name: "1 mm height 48", width: 160, height: 72, rx: 12, scaleX: 1, scaleY: 0.0952, dash: [48, 4] },
    { name: "30x2 mm", width: 100, height: 42, rx: 7, scaleX: 2.1429, scaleY: 0.2963, dash: [125, 4] },
    { name: "20x2 mm default", width: 160, height: 150, rx: 12, scaleX: 0.9302, scaleY: 0.0988, dash: [8, 4] },
    { name: "mirrored 20x2 mm", width: 160, height: 150, rx: 12, scaleX: 0.0988, scaleY: 0.9302, dash: [100, 4] },
  ])("keeps a visible gap on the long edge under non-uniform scaling ($name)", testCase => {
    const rect = new fabric.Rect({
      width: testCase.width, height: testCase.height, rx: testCase.rx, ry: testCase.rx,
      strokeUniform: false, strokeWidth: 12, strokeLineCap: "butt",
      scaleX: testCase.scaleX, scaleY: testCase.scaleY,
    });
    const paperX = testCase.width * testCase.scaleX;
    const paperY = testCase.height * testCase.scaleY;
    const longScale = paperX > paperY ? testCase.scaleX : testCase.scaleY;
    const shortScale = Math.min(testCase.scaleX, testCase.scaleY);
    const straightLong = paperX > paperY
      ? testCase.width - 2 * testCase.rx : testCase.height - 2 * testCase.rx;

    setShapeDash(rect, testCase.dash);
    const [length, gap] = rect.strokeDashArray!;
    expect(length).toBeCloseTo(testCase.dash[0] / longScale, 6);
    expect(gap).toBeCloseTo(testCase.dash[1] / shortScale, 6);
    // The first solid segment ends on the long straight side, so its gap renders.
    expect(length).toBeLessThan(straightLong);
    expect(length * longScale).toBeCloseTo(testCase.dash[0], 6);
    expect(gap * shortScale).toBeCloseTo(testCase.dash[1], 6);
    expect(gap * longScale).toBeGreaterThan(testCase.dash[1]);
    expect(editableDash(rect)).toEqual(testCase.dash);
  });

  it.each(["square", "round"] as const)("keeps the paper gap after %s caps on both non-uniform axes", cap => {
    const rect = new fabric.Rect({
      width: 160, height: 150, rx: 12, ry: 12, strokeUniform: false, strokeWidth: 12,
      strokeLineCap: cap, scaleX: 0.9302, scaleY: 0.0988,
    });
    setShapeDash(rect, [100, 4]);
    const [length, gap] = rect.strokeDashArray!;
    expect(length).toBeCloseTo(100 / 0.9302, 6);
    expect(gap).toBeCloseTo(4 / 0.0988 + 12, 6);
    expect((gap - 12) * 0.0988).toBeCloseTo(4, 6);
    expect((gap - 12) * 0.9302).toBeGreaterThan(4);
    expect(editableDash(rect)).toEqual([100, 4]);
  });

  it("follows rotation and group scaling on a non-uniform outline", () => {
    const rotated = new fabric.Rect({
      width: 160, height: 150, rx: 12, ry: 12, strokeUniform: false, strokeWidth: 12,
      strokeLineCap: "butt", scaleX: 0.9302, scaleY: 0.0988, angle: 45,
    });
    setShapeDash(rotated, [100, 4]);
    expect(rotated.strokeDashArray).toEqual([
      expect.closeTo(100 / 0.9302, 6), expect.closeTo(4 / 0.0988, 6),
    ]);

    const child = new fabric.Rect({
      width: 160, height: 150, rx: 12, ry: 12, strokeUniform: false, strokeWidth: 12,
      strokeLineCap: "butt",
    });
    const group = new fabric.Group([child]);
    group.set({ scaleX: 0.5, scaleY: 0.1 });
    setShapeDash(child, [8, 4]);
    expect(child.strokeDashArray).toEqual([16, 40]);
    expect(editableDash(child)).toEqual([8, 4]);
  });

  it("preserves an untouched anisotropic SVG pattern and reads it with per-axis scales", () => {
    const shape = new fabric.Rect({
      width: 160, height: 150, rx: 12, ry: 12, strokeUniform: false, strokeWidth: 12,
      strokeLineCap: "butt", scaleX: 0.9302, scaleY: 0.0988, strokeDashArray: [107.5, 40.5],
    });
    const original = shape.toObject();
    refreshDash(shape);
    restoreDash(shape);
    expect(shape.toObject()).toEqual(original);
    const readable = editableDash(shape)!;
    expect(readable[0]).toBeCloseTo(107.5 * 0.9302, 6);
    expect(readable[1]).toBeCloseTo(40.5 * 0.0988, 6);
  });

  it("retains the original run direction of a bent path when only the gap changes", () => {
    const path = new fabric.Polyline([{ x: 0, y: 0 }, { x: 99, y: 0 }, { x: 99, y: 19 }], {
      strokeUniform: false, scaleX: 12 * 11.81 / 101, scaleY: 13 * 11.81 / 21,
    });
    setShapeDash(path, [8, 4]);
    const saved = path.strokeDashArray!.slice();
    path.set({ scaleX: 1.4032, scaleY: 7.311 });
    restoreDash(path);
    expect(path.strokeDashArray).toEqual(saved);
    setShapeDash(path, [8, 5]);
    expect(path.strokeDashArray).toEqual([8 / path.scaleY, 5 / path.scaleX]);
  });

  it("keeps a visible run after resizing across the direction boundary", () => {
    const rect = new fabric.Rect({ width: 99, height: 19, rx: 4, ry: 4, strokeUniform: false,
      scaleX: 1.4032, scaleY: 7.311, strokeWidth: 2 });
    setShapeDash(rect, [350, 4]);
    expect(rect.strokeDashArray).toEqual([350 / rect.scaleY, 4 / rect.scaleX]);
    rect.set("scaleX", 3);
    refreshDash(rect);
    expect(rect.strokeDashArray).toEqual([350 / 3, 4 / 3]);
  });

  it("fits the run and its gap inside a rounded outline during radius edits", () => {
    const scaleX = 12 * 11.81 / 101, scaleY = 12 * 11.81 / 21;
    const make = (rx = 0) => new fabric.Rect({
      width: 99, height: 19, rx, ry: rx, strokeWidth: 2, strokeUniform: false,
      strokeLineCap: "butt", scaleX, scaleY,
    });
    const perimeter = (radius: number) =>
      2 * (99 + 19) - (8 - 2 * Math.PI) * radius;
    const rect = make();
    setShapeDash(rect, [320, 4]);
    expect(rect.strokeDashArray).toEqual([
      expect.closeTo(320 / scaleX, 6), expect.closeTo(4 / scaleX, 6),
    ]);
    for (const radius of [5, 5.5, 7, 8.5, 9]) {
      rect.set({ rx: radius, ry: radius });
      refreshDash(rect);
      const [run, gap] = rect.strokeDashArray!;
      expect(run).toBeCloseTo(320 / scaleY, 6);
      expect(gap).toBeCloseTo(4 / scaleX, 6);
      expect(run + gap).toBeLessThanOrEqual(perimeter(radius));
    }
    rect.set({ rx: 0, ry: 0 });
    refreshDash(rect);
    expect(rect.strokeDashArray).toEqual([
      expect.closeTo(320 / scaleX, 6), expect.closeTo(4 / scaleX, 6),
    ]);
  });

  it("matches radius-first authoring and keeps the direction through gap edits", () => {
    const scaleX = 12 * 11.81 / 101, scaleY = 12 * 11.81 / 21;
    for (const radius of [5, 7, 9]) {
      const rect = new fabric.Rect({
        width: 99, height: 19, rx: radius, ry: radius, strokeWidth: 2,
        strokeUniform: false, strokeLineCap: "butt", scaleX, scaleY,
      });
      setShapeDash(rect, [8, 4]);
      setShapeDash(rect, [320, 4]);
      expect(rect.strokeDashArray).toEqual([
        expect.closeTo(320 / scaleY, 6), expect.closeTo(4 / scaleX, 6),
      ]);
      setShapeDash(rect, [320, 5]);
      expect(rect.strokeDashArray).toEqual([
        expect.closeTo(320 / scaleY, 6), expect.closeTo(5 / scaleX, 6),
      ]);
    }
  });

  it("uses the rounded perimeter for decimal radii across the fit boundary", () => {
    const scaleX = 12 * 11.81 / 101, scaleY = 12 * 11.81 / 21;
    const rect = new fabric.Rect({
      width: 99, height: 19, rx: 0, ry: 0, strokeWidth: 2,
      strokeUniform: false, strokeLineCap: "butt", scaleX, scaleY,
    });
    setShapeDash(rect, [320, 4]);
    rect.set({ rx: 2.8, ry: 2.8 });
    refreshDash(rect);
    expect(rect.strokeDashArray![0]).toBeCloseTo(320 / scaleX, 6);
    rect.set({ rx: 3, ry: 3 });
    refreshDash(rect);
    const [run, gap] = rect.strokeDashArray!;
    expect(run).toBeCloseTo(320 / scaleY, 6);
    expect(run + gap).toBeLessThanOrEqual(2 * (99 + 19) - (8 - 2 * Math.PI) * 3);
  });

  it.each(["square", "round"] as const)(
    "includes %s cap extension when fitting a gap on a closed outline", cap => {
      const make = (strokeLineCap: "butt" | "square" | "round") => new fabric.Rect({
        width: 99, height: 19, rx: 0, ry: 0, strokeWidth: 2,
        strokeUniform: false, strokeLineCap, scaleX: 1.4032, scaleY: 6.7486,
      });
      const capped = make(cap);
      setShapeDash(capped, [320, 9]);
      expect(capped.strokeDashArray![0]).toBeCloseTo(320 / 6.7486, 6);
      expect(capped.strokeDashArray![1]).toBeCloseTo(9 / 1.4032 + 2, 6);
      const butt = make("butt");
      setShapeDash(butt, [320, 9]);
      expect(butt.strokeDashArray![0]).toBeCloseTo(320 / 1.4032, 6);
      expect(butt.strokeDashArray![1]).toBeCloseTo(9 / 1.4032, 6);
    },
  );

  it.each([
    { name: "300 dpi 2/315", dpmm: 11.81, gap: 315 },
    { name: "300 dpi 2/308", dpmm: 11.81, gap: 308 },
    { name: "203 dpi 2/220", dpmm: 8, gap: 220 },
    { name: "203 dpi 2/208", dpmm: 8, gap: 208 },
  ])("keeps a short solid run visible beside a long gap ($name)", ({ dpmm, gap }) => {
    const scaleX = 12 * dpmm / 101, scaleY = 12 * dpmm / 21;
    const outline = 2 * (99 + 19) - (8 - 2 * Math.PI) * 9;
    const make = (rx: number) => new fabric.Rect({
      width: 99, height: 19, rx, ry: rx, strokeWidth: 2, strokeUniform: false,
      strokeLineCap: "butt", scaleX, scaleY,
    });
    const rounded = make(9);
    // Gap first, then run length.
    setShapeDash(rounded, [8, 4]);
    setShapeDash(rounded, [8, gap]);
    setShapeDash(rounded, [2, gap]);
    expect(rounded.strokeDashArray![0]).toBeCloseTo(2 / scaleX, 6);
    expect(rounded.strokeDashArray![1]).toBeCloseTo(gap / scaleX, 6);
    expect(rounded.strokeDashArray![0]).toBeLessThan(outline);
    expect(rounded).toMatchObject({ labelDeskDash: [2, gap] });
    // Run length and gap first, then edit the radius.
    const square = make(0);
    setShapeDash(square, [2, gap]);
    expect(square.strokeDashArray![0]).toBeCloseTo(2 / scaleX, 6);
    square.set({ rx: 9, ry: 9 });
    refreshDash(square);
    expect(square.strokeDashArray![0]).toBeCloseTo(2 / scaleX, 6);
    expect(square.strokeDashArray![1]).toBeCloseTo(gap / scaleX, 6);
    // Gap edits do not leave the run on the switched axis.
    setShapeDash(rounded, [2, 4]);
    expect(rounded.strokeDashArray![0]).toBeCloseTo(2 / scaleX, 6);
    expect(rounded.strokeDashArray![1]).toBeCloseTo(4 / scaleX, 6);
    setShapeDash(rounded, [2, gap]);
    expect(rounded.strokeDashArray![0]).toBeCloseTo(2 / scaleX, 6);
    expect(rounded.strokeDashArray![1]).toBeCloseTo(gap / scaleX, 6);
  });

  it.each(
    ([
      { dpmm: 8, run: 208, gap: 220 },
      { dpmm: 8, run: 209, gap: 220 },
      { dpmm: 11.81, run: 308, gap: 320 },
      { dpmm: 11.81, run: 309, gap: 320 },
    ] as const).flatMap(test =>
      (["square", "round", "butt"] as const).map(cap => ({
        name: `${cap} ${test.dpmm} ${test.run}/${test.gap}`, ...test, cap,
      }))),
  )("keeps net seam clearance on a rounded box ($name)", ({ dpmm, run, gap, cap }) => {
    const scaleX = 12 * dpmm / 101, scaleY = 12 * dpmm / 21;
    const outline = 2 * (99 + 19) - (8 - 2 * Math.PI) * 9;
    const capExt = cap === "butt" ? 0 : 2;
    const make = (rx: number) => new fabric.Rect({
      width: 99, height: 19, rx, ry: rx, strokeWidth: 2, strokeUniform: false,
      strokeLineCap: cap, scaleX, scaleY,
    });
    const rounded = make(9);
    setShapeDash(rounded, [8, 4]);
    setShapeDash(rounded, [8, gap]);
    setShapeDash(rounded, [run, gap]);
    expect(rounded.strokeDashArray![0]).toBeCloseTo(run / scaleY, 6);
    expect(rounded.strokeDashArray![1]).toBeCloseTo(gap / scaleX + capExt, 6);
    expect(outline - rounded.strokeDashArray![0] - capExt)
      .toBeGreaterThanOrEqual(Math.min(rounded.strokeDashArray![0], gap / scaleX));
    expect(rounded).toMatchObject({ labelDeskDash: [run, gap] });
    expect(editableDash(rounded)).toEqual([run, gap]);
    // Gap and run first, then round the corners.
    const square = make(0);
    setShapeDash(square, [8, gap]);
    setShapeDash(square, [run, gap]);
    square.set({ rx: 9, ry: 9 });
    refreshDash(square);
    expect(square.strokeDashArray![0]).toBeCloseTo(rounded.strokeDashArray![0], 6);
    expect(square.strokeDashArray![1]).toBeCloseTo(rounded.strokeDashArray![1], 6);
    expect(square).toMatchObject({ labelDeskDash: [run, gap] });
    // A regular gap and back restores the seam clearance.
    setShapeDash(rounded, [8, 4]);
    expect(rounded.strokeDashArray![0]).toBeCloseTo(8 / scaleX, 6);
    expect(rounded.strokeDashArray![1]).toBeCloseTo(4 / scaleX + capExt, 6);
    setShapeDash(rounded, [run, gap]);
    expect(rounded.strokeDashArray![0]).toBeCloseTo(square.strokeDashArray![0], 6);
    expect(rounded.strokeDashArray![1]).toBeCloseTo(square.strokeDashArray![1], 6);
  });

  it.each(
    ([[11.81, 315], [8, 220]] as const).flatMap(([dpmm, gap]) =>
      (["butt", "square", "round"] as const).map(cap => ({
        name: `${cap} ${dpmm} ${gap}`, dpmm, gap, cap,
      }))),
  )("keeps a short run beside a long gap on its compressed axis ($name)",
    ({ dpmm, gap, cap }) => {
      const scaleX = 12 * dpmm / 101, scaleY = 12 * dpmm / 21;
      const outline = 2 * (99 + 19) - (8 - 2 * Math.PI) * 9;
      const capExt = cap === "butt" ? 0 : 2;
      const rect = new fabric.Rect({
        width: 99, height: 19, rx: 9, ry: 9, strokeWidth: 2, strokeUniform: false,
        strokeLineCap: cap, scaleX, scaleY,
      });
      setShapeDash(rect, [8, 4]);
      setShapeDash(rect, [2, gap]);
      expect(rect.strokeDashArray![0]).toBeCloseTo(2 / scaleX, 6);
      expect(rect.strokeDashArray![1]).toBeCloseTo(gap / scaleX + capExt, 6);
      expect(outline - rect.strokeDashArray![0] - capExt)
        .toBeGreaterThanOrEqual(Math.min(rect.strokeDashArray![0], gap / scaleX));
      expect(rect).toMatchObject({ labelDeskDash: [2, gap] });
      setShapeDash(rect, [2, 4]);
      expect(rect.strokeDashArray![0]).toBeCloseTo(2 / scaleX, 6);
      expect(rect.strokeDashArray![1]).toBeCloseTo(4 / scaleX + capExt, 6);
      setShapeDash(rect, [2, gap]);
      expect(rect.strokeDashArray![0]).toBeCloseTo(2 / scaleX, 6);
      expect(rect.strokeDashArray![1]).toBeCloseTo(gap / scaleX + capExt, 6);
    });

  it.each([
    { name: "equal scales", scaleX: 1, scaleY: 1 },
    { name: "nearly equal scales", scaleX: 1.003, scaleY: 1.004 },
  ])("keeps a short run on its direction when axis scales are close ($name)",
    ({ scaleX, scaleY }) => {
      const outline = 2 * (100 + 20) - (8 - 2 * Math.PI) * 4;
      const rect = new fabric.Rect({
        width: 100, height: 20, rx: 4, ry: 4, strokeWidth: 4, strokeUniform: false,
        strokeLineCap: "square", scaleX, scaleY,
      });
      setShapeDash(rect, [2, 220]);
      expect(rect.strokeDashArray![0]).toBeCloseTo(2 / scaleX, 6);
      expect(rect.strokeDashArray![1]).toBeCloseTo(220 / scaleX + 4, 6);
      expect(outline - rect.strokeDashArray![0] - 4)
        .toBeGreaterThanOrEqual(Math.min(rect.strokeDashArray![0], 220 / scaleX));
      expect(rect).toMatchObject({ labelDeskDash: [2, 220] });
    });

  it("restores the authored dash direction after a temporary rounded fit switch", () => {
    const scaleX = 12 * 11.81 / 101, scaleY = 12 * 11.81 / 21;
    const rect = new fabric.Rect({
      width: 99, height: 19, rx: 2, ry: 2, strokeWidth: 2,
      strokeUniform: false, strokeLineCap: "butt", scaleX, scaleY,
    });
    setShapeDash(rect, [320, 4]);
    const initial = rect.strokeDashArray!.slice();
    expect(initial[0]).toBeCloseTo(320 / scaleX, 6);
    expect(initial[1]).toBeCloseTo(4 / scaleX, 6);
    setShapeDash(rect, [320, 8]);
    expect(rect.strokeDashArray![0]).toBeCloseTo(320 / scaleY, 6);
    expect(rect.strokeDashArray![1]).toBeCloseTo(8 / scaleX, 6);
    setShapeDash(rect, [320, 4]);
    expect(rect.strokeDashArray![0]).toBeCloseTo(initial[0], 6);
    expect(rect.strokeDashArray![1]).toBeCloseTo(initial[1], 6);
    expect(rect).toMatchObject({ labelDeskDash: [320, 4] });
  });

  it("keeps a short run when a long run is shortened after a fit switch", () => {
    const scaleX = 12 * 11.81 / 101, scaleY = 12 * 11.81 / 21;
    const rect = new fabric.Rect({
      width: 99, height: 19, rx: 9, ry: 9, strokeWidth: 2,
      strokeUniform: false, strokeLineCap: "butt", scaleX, scaleY,
    });
    setShapeDash(rect, [320, 315]);
    expect(rect.strokeDashArray![0]).toBeCloseTo(320 / scaleY, 6);
    setShapeDash(rect, [2, 315]);
    expect(rect.strokeDashArray![0]).toBeCloseTo(2 / scaleX, 6);
    expect(rect.strokeDashArray![1]).toBeCloseTo(315 / scaleX, 6);
    setShapeDash(rect, [2, 320]);
    expect(rect.strokeDashArray![0]).toBeCloseTo(2 / scaleX, 6);
    expect(rect.strokeDashArray![1]).toBeCloseTo(320 / scaleX, 6);
  });

  it("preserves phased outlines and dots with no editor metadata on load", () => {
    const rect = new fabric.Rect({ width: 99, height: 19, strokeUniform: false, scaleX: 1.4, scaleY: 7,
      strokeDashArray: [250, 24], strokeDashOffset: 18 });
    Object.assign(rect, { labelDeskDash: [350, 4] });
    restoreDash(rect);
    expect(rect.strokeDashArray).toEqual([250, 24]);
    const dots = new fabric.Circle({ radius: 16, strokeLineCap: "round", strokeDashArray: [0, 8] });
    restoreDash(dots);
    expect(dots.strokeDashArray).toEqual([0, 8]);
  });

  it("keeps one axis choice near equal paper edges across rotation, groups and gap edits", () => {
    const rect = new fabric.Rect({
      width: 100, height: 20, rx: 4, ry: 4, strokeUniform: false, strokeWidth: 4,
      strokeLineCap: "butt", scaleX: 1.4763, scaleY: 7.3813,
    });
    setShapeDash(rect, [350, 4]);
    const length = 350 / 7.3813;
    expect(rect.strokeDashArray![0]).toBeCloseTo(length, 6);
    expect(rect.strokeDashArray![0]).toBeLessThan(100 - 2 * 4);
    rect.set("angle", 45);
    refreshDash(rect);
    expect(rect.strokeDashArray![0]).toBeCloseTo(length, 6);
    setShapeDash(rect, [350, 5]);
    expect(rect.strokeDashArray![0]).toBeCloseTo(length, 6);
    expect(rect.strokeDashArray![1]).toBeCloseTo(5 / 1.4763, 6);

    const path = new fabric.Polyline(
      [{ x: 0, y: 0 }, { x: 100, y: 0 }, { x: 100, y: 20 }],
      { strokeUniform: false, strokeWidth: 4, strokeLineCap: "butt", scaleX: 1.4763, scaleY: 7.3813 },
    );
    setShapeDash(path, [350, 4]);
    expect(path.strokeDashArray![0]).toBeCloseTo(length, 6);

    const child = new fabric.Rect({
      width: 100, height: 20, rx: 4, ry: 4, strokeUniform: false, strokeWidth: 4,
      strokeLineCap: "butt",
    });
    const saved = [47.417442845046565, 2.7095681625740897];
    const dashed = child as fabric.Rect & { labelDeskDash?: number[] };
    dashed.labelDeskDash = [350, 4];
    child.set("strokeDashArray", saved);
    const group = new fabric.Group([child]);
    group.set({ scaleX: 1.4763, scaleY: 7.3813 });
    restoreDash(group);
    expect(child.strokeDashArray).toEqual(saved);
    setShapeDash(child, [350, 5]);
    expect(child.strokeDashArray![0]).toBeCloseTo(length, 6);
    expect(child.strokeDashArray![1]).toBeCloseTo(5 / 1.4763, 6);
  });
});

describe("vector property values", () => {
  it.each([true, false])("resizes the displayed frame including the pen (uniform: %s)", strokeUniform => {
    const rect = new fabric.Rect({ width: 60, height: 20, strokeWidth: 4, strokeUniform });
    resizeShape(rect, "w", 128, true);
    expect(rect.getScaledWidth()).toBeCloseTo(128);
    expect(rect.getScaledHeight()).toBeCloseTo(48);
    resizeShape(rect, "h", 36, false);
    expect(rect.getScaledWidth()).toBeCloseTo(128);
    expect(rect.getScaledHeight()).toBeCloseTo(36);
  });

  it("recognizes saved palette values without treating other paint as black", () => {
    expect(selectedPaint("#ff0000")).toBe("red");
    expect(selectedPaint("rgba(10,20,30,0)")).toBe("transparent");
    expect(selectedPaint("rgba(0,0,0,0.5)")).toBe("");
    expect(selectedPaint("#16283a")).toBe("");
  });
});
