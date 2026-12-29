// @vitest-environment happy-dom
import { describe, expect, it } from "vitest";
import * as fabric from "fabric";
import { CustomCanvas } from "$/fabric-object/custom_canvas";
import { rotateFlipLabelProps } from "$/utils/label_geometry";
import type { LabelProps } from "$/types";

const label = (patch: Partial<LabelProps> = {}): LabelProps => ({
  printDirection: "left",
  dpmm: 8,
  size: { width: 120, height: 60 },
  shape: "rect",
  split: "vertical",
  splitParts: 2,
  tailPos: "right",
  tailLength: 0,
  mirror: "none",
  ...patch,
});

/** Call the label-geometry methods with the fields they read. */
const hostFor = (props: LabelProps) => ({
  labelWidth: props.size.width,
  labelHeight: props.size.height,
  labelProps: props,
  SEPARATOR_LINE_WIDTH: 2,
  GRAY: (CustomCanvas.prototype as unknown as { GRAY: string }).GRAY,
  TAIL_WIDTH: (CustomCanvas.prototype as unknown as { TAIL_WIDTH: number }).TAIL_WIDTH,
  ROUND_RADIUS: (CustomCanvas.prototype as unknown as { ROUND_RADIUS: number }).ROUND_RADIUS,
  getLabelBounds: CustomCanvas.prototype.getLabelBounds,
  getFoldInfo: CustomCanvas.prototype.getFoldInfo,
  getMirroredObjectCoords: CustomCanvas.prototype.getMirroredObjectCoords,
  drawLabelPaper: CustomCanvas.prototype.drawLabelPaper,
}) as unknown as CustomCanvas;

const sourceObject = () => {
  const object = new fabric.Rect({
    left: 20, top: 30, width: 20, height: 10,
    originX: "center", originY: "center", strokeWidth: 0,
  });
  object.setCoords();
  return object;
};

describe("label tail and split geometry", () => {
  it("draws the original circle and fits against its intersection with each rotated page", () => {
    for (const printDirection of ["top", "left"] as const) {
      for (const [width, height] of [[400, 240], [240, 400], [240, 240]]) {
        let props = label({ shape: "circle", printDirection, size: { width, height }, split: "none" });
        for (let turn = 0; turn <= 4; turn++) {
          const canvas = hostFor(props);
          const w = turn % 2 ? height : width;
          const h = turn % 2 ? width : height;
          const arcs: number[][] = [];
          canvas.drawLabelPaper({
            beginPath() {}, fill() {}, arc(...args: number[]) { arcs.push(args); },
          } as unknown as CanvasRenderingContext2D);
          expect(arcs).toEqual([[w / 2, h / 2, height / 2, 0, 2 * Math.PI]]);
          expect(CustomCanvas.prototype.getPaperFitShape.call(canvas)).toEqual({
            kind: "circle", centerX: w / 2, centerY: h / 2, radius: height / 2,
            printable: { left: 0, top: 0, width: w, height: h },
          });
          props = rotateFlipLabelProps(props, "cw");
        }
      }
    }
  });

  it("removes the tail from each of the four paper edges", () => {
    const cases = [
      { tailPos: "right" as const, expected: { startX: 0, startY: 0, endX: 108, endY: 60, width: 108, height: 60 } },
      { tailPos: "bottom" as const, expected: { startX: 0, startY: 0, endX: 120, endY: 48, width: 120, height: 48 } },
      { tailPos: "left" as const, expected: { startX: 12, startY: 0, endX: 120, endY: 60, width: 108, height: 60 } },
      { tailPos: "top" as const, expected: { startX: 0, startY: 12, endX: 120, endY: 60, width: 120, height: 48 } },
    ];
    for (const { tailPos, expected } of cases) {
      const canvas = hostFor(label({ tailLength: 12, tailPos }));
      expect(canvas.getLabelBounds()).toEqual(expected);
    }
  });

  it("keeps the archived circle document's saved fold and copy placement", () => {
    // handoff/history/P1-138/replay/sol/saved-circle.json: a circle saved by
    // the integrated editor with split vertical / 2 parts / copy and tail 0.
    const canvas = hostFor(label({
      size: { width: 120, height: 120 },
      shape: "circle", split: "vertical", splitParts: 2,
      tailPos: "right", tailLength: 0, mirror: "copy",
    }));
    expect(canvas.getFoldInfo()).toEqual({
      axis: "vertical",
      points: [60],
      segments: [{ start: 0, end: 60 }, { start: 60, end: 120 }],
    });
    const object = new fabric.Rect({
      left: 28, top: 50, width: 4, height: 6,
      originX: "center", originY: "center", strokeWidth: 0,
    });
    object.setCoords();
    // The original renderer printed the source plus the second segment copy.
    expect(canvas.getMirroredObjectCoords(object).map(({ pos, flip }) => [pos.x, pos.y, flip]))
      .toEqual([[88, 50, false]]);
  });

  it("starts an older circle's fold line from its legal stored tail", () => {
    const canvas = hostFor(label({
      size: { width: 120, height: 120 },
      shape: "circle", split: "vertical", splitParts: 2,
      tailPos: "right", tailLength: 12, mirror: "copy",
    }));
    // The original getLabelBounds removed the stored tail for every shape, so
    // two 54 px halves start after the 12 px edge, not at x=0.
    expect(canvas.getLabelBounds())
      .toEqual({ startX: 0, startY: 0, endX: 108, endY: 120, width: 108, height: 120 });
    expect(canvas.getFoldInfo().points).toEqual([54]);
  });

  it("keeps an archived three-part flip document unmirrored like the original", () => {
    // handoff/history/P1-138/replay/sol/saved-three-part.json.
    const placements = hostFor(label({
      size: { width: 120, height: 120 },
      shape: "rect", split: "vertical", splitParts: 3,
      tailPos: "right", tailLength: 0, mirror: "flip",
    })).getMirroredObjectCoords(sourceObject());
    expect(placements).toEqual([]);
  });

  it("does not fold a new circle after the panel removes its split", () => {
    const canvas = hostFor(label({ shape: "circle", split: "none", splitParts: 2, tailLength: 0 }));
    expect(canvas.getFoldInfo()).toEqual({ axis: "none", points: [], segments: [] });
    expect(canvas.getMirroredObjectCoords(sourceObject())).toEqual([]);
  });

  it("uses the original right edge when an old document has no tailPos", () => {
    const canvas = hostFor(label({ size: { width: 240, height: 96 }, tailPos: undefined, tailLength: 12, mirror: "copy" }));
    expect(canvas.getLabelBounds())
      .toEqual({ startX: 0, startY: 0, endX: 228, endY: 96, width: 228, height: 96 });
    // A 12 px right tail leaves two 114 px halves, so a two-part copy lands
    // exactly 114 px from the source centre as it does in the saved document.
    const object = new fabric.Rect({
      left: 10, top: 48, width: 20, height: 10,
      originX: "center", originY: "center", strokeWidth: 0,
    });
    object.setCoords();
    const placements = canvas.getMirroredObjectCoords(object);
    expect(placements.map(({ pos, flip }) => [pos.x, pos.y, flip])).toEqual([[124, 48, false]]);
  });

  it("draws the default right tail where getLabelBounds removes it", () => {
    const canvas = hostFor(label({ size: { width: 240, height: 96 }, tailPos: undefined, tailLength: 12 }));
    const rects: number[][] = [];
    const ctx = {
      fillStyle: "",
      beginPath() {},
      fill() {},
      rect(...args: number[]) { rects.push(args); },
    } as unknown as CanvasRenderingContext2D;
    canvas.drawLabelPaper(ctx);
    const tailWidth = (CustomCanvas.prototype as unknown as { TAIL_WIDTH: number }).TAIL_WIDTH;
    expect(rects).toContainEqual([228, 48 - tailWidth / 2, 12, tailWidth]);
  });

  it("never reads a stored tail that is longer than the paper", () => {
    const canvas = hostFor(label({ size: { width: 80, height: 96 }, tailPos: "right", tailLength: 100 }));
    expect(canvas.getLabelBounds())
      .toEqual({ startX: 0, startY: 0, endX: 1, endY: 96, width: 1, height: 96 });
  });

  it("copies into every three-part segment without flipping", () => {
    const canvas = hostFor(label({ splitParts: 3, mirror: "copy" }));
    expect(canvas.getFoldInfo()).toEqual({
      axis: "vertical",
      points: [40, 80],
      segments: [{ start: 0, end: 40 }, { start: 40, end: 80 }, { start: 80, end: 120 }],
    });
    const placements = canvas.getMirroredObjectCoords(sourceObject());
    expect(placements.map(({ pos, flip }) => [pos.x, pos.y, flip])).toEqual([
      [60, 30, false],
      [100, 30, false],
    ]);
  });

  it("flips across the single fold of a two-part label", () => {
    const placements = hostFor(label({ splitParts: 2, mirror: "flip" }))
      .getMirroredObjectCoords(sourceObject());
    expect(placements.map(({ pos, flip }) => [pos.x, pos.y, flip])).toEqual([[100, 30, true]]);
  });

  it("copies and flips on the horizontal fold too", () => {
    const source = new fabric.Rect({
      left: 60, top: 10, width: 20, height: 10,
      originX: "center", originY: "center", strokeWidth: 0,
    });
    source.setCoords();
    const copy = hostFor(label({ split: "horizontal", splitParts: 2, mirror: "copy" }))
      .getMirroredObjectCoords(source);
    expect(copy.map(({ pos, flip }) => [pos.x, pos.y, flip])).toEqual([[60, 40, false]]);
    const flip = hostFor(label({ split: "horizontal", splitParts: 2, mirror: "flip" }))
      .getMirroredObjectCoords(source);
    expect(flip.map(({ pos, flip }) => [pos.x, pos.y, flip])).toEqual([[60, 50, true]]);
  });

  it("uses the same padded centres for all four segments with a 16 px tail", () => {
    const canvas = hostFor(label({
      size: { width: 144, height: 96 },
      split: "vertical", splitParts: 4, tailPos: "right", tailLength: 16, mirror: "copy",
    }));
    expect(canvas.getFoldInfo().points).toEqual([32, 64, 96]);
    const object = new fabric.Rect({
      left: 14, top: 40, width: 8, height: 8,
      originX: "center", originY: "center", strokeWidth: 0,
    });
    object.setCoords();
    expect(canvas.getMirroredObjectCoords(object).map(({ pos, flip }) => [pos.x, pos.y, flip])).toEqual([
      [46, 40, false],
      [78, 40, false],
      [110, 40, false],
    ]);
  });
});

describe("mirror highlight rendering", () => {
  it("keeps every four-part guide in the editor's padded label plane", () => {
    const host = {
      ...hostFor(label({
        size: { width: 144, height: 96 },
        split: "vertical", splitParts: 4, tailPos: "right", tailLength: 16, mirror: "copy",
      })),
      highlightMirror: true,
      getActiveObjects: () => [],
      MIRROR_GHOST_COLOR: (CustomCanvas.prototype as unknown as { MIRROR_GHOST_COLOR: string })
        .MIRROR_GHOST_COLOR,
    } as unknown as CustomCanvas;
    const object = {
      render() {},
      getCenterPoint: () => new fabric.Point(14, 40),
      getBoundingRect: () => ({ width: 8, height: 8 }),
    } as unknown as fabric.FabricObject;

    const stack: number[] = [];
    let translationX = 48;
    const fills: number[] = [];
    const ctx = {
      save() { stack.push(translationX); },
      restore() { translationX = stack.pop() ?? 0; },
      fillRect(x: number) { fills.push(x + translationX); },
      set fillStyle(_value: string) {},
    } as unknown as CanvasRenderingContext2D;

    // Fabric.Canvas.renderCanvas saves the untransformed state, then applies
    // the 48 px editor margin before calling _renderObjects.
    stack.push(0);
    CustomCanvas.prototype._renderObjects.call(host, ctx, [object]);

    // An 8 px guide is filled from its left edge, so subtract half its width
    // before adding the editor margin.
    expect(fills).toEqual([46, 78, 110].map(x => x - 4 + 48));
    // Only renderCanvas's own state remains on the stack.
    expect(stack).toEqual([0]);
  });
});
