import * as fabric from "fabric";
import { describe, expect, it, vi } from "vitest";
import {
  alignActiveSelection,
  alignObjectToBounds,
  alignmentOffset,
  distributeActiveSelection,
  moveSelectionToStackEdge,
  moveSelectionInStack,
  transformSelection,
} from "$/utils/selection_utils";

const box = (left: number, top: number, width = 20, height = 20) =>
  new fabric.Rect({ left, top, width, height, strokeWidth: 0 });

const namedBox = (name: string) => Object.assign(box(0, 0), { name });

const names = (objects: fabric.FabricObject[]) =>
  objects.map((object) => (object as { name?: string }).name);

// Mirrors the stack methods used by fabric's canvas while keeping the order
// observable in a plain array.
const stackCanvas = (objects: fabric.FabricObject[]) => ({
  getObjects: () => objects,
  bringObjectToFront: (object: fabric.FabricObject) => {
    const index = objects.indexOf(object);
    if (index < 0 || index === objects.length - 1) return false;
    objects.splice(index, 1);
    objects.push(object);
    return true;
  },
  sendObjectToBack: (object: fabric.FabricObject) => {
    const index = objects.indexOf(object);
    if (index < 0 || index === 0) return false;
    objects.splice(index, 1);
    objects.unshift(object);
    return true;
  },
}) as unknown as fabric.StaticCanvas;

const closeTo = (values: number[]) => {
  const target = values[0];
  values.forEach((value) => expect(value).toBeCloseTo(target, 5));
};

describe("active selection layout", () => {
  it("calculates offsets to every edge and center of a target", () => {
    const bounds = { left: 30, top: 40, width: 20, height: 10 };
    const target = { left: 0, top: 0, width: 100, height: 80 };

    expect(alignmentOffset(bounds, target, "left")).toEqual(new fabric.Point(-30, 0));
    expect(alignmentOffset(bounds, target, "center-h")).toEqual(new fabric.Point(10, 0));
    expect(alignmentOffset(bounds, target, "right")).toEqual(new fabric.Point(50, 0));
    expect(alignmentOffset(bounds, target, "top")).toEqual(new fabric.Point(0, -40));
    expect(alignmentOffset(bounds, target, "center-v")).toEqual(new fabric.Point(0, -5));
    expect(alignmentOffset(bounds, target, "bottom")).toEqual(new fabric.Point(0, 30));
  });

  it.each(["left", "center-h", "right", "top", "center-v", "bottom"] as const)(
    "avoids layout and preserves a real subpixel move for %s", edge => {
      const horizontal = edge === "left" || edge === "right" || edge === "center-h";
      const delta = 2 ** -30;
      const first = box(40, 40);
      const second = horizontal ? box(40 + delta, 90) : box(90, 40 + delta);
      const selection = new fabric.ActiveSelection([first, second]);
      const layout = vi.spyOn(selection, "triggerLayout");
      expect(alignActiveSelection(selection, edge)).toBe(true);
      const axis = horizontal ? "x" : "y";
      expect(first.getXY()[axis]).toBe(second.getXY()[axis]);
      const aligned = selection.getObjects().map(o => o.getXY());
      expect(alignActiveSelection(selection, edge)).toBe(false);
      expect(selection.getObjects().map(o => o.getXY())).toEqual(aligned);
      expect(layout).toHaveBeenCalledTimes(1);
    },
  );

  it.each(["left", "center-h", "right", "top", "center-v", "bottom"] as const)(
    "settles fractional single-object %s alignment in one step", edge => {
      for (const area of [{ left: 8, top: 8, width: 384, height: 224 }, { left: 0, top: 0, width: 200, height: 240 }]) {
        const rect = box(90.1, 99.1, 23.9, 13.9);
        expect(alignObjectToBounds(rect, area, edge)).toBe(true);
        const aligned = rect.getXY();
        expect(alignObjectToBounds(rect, area, edge)).toBe(false);
        expect(rect.getXY()).toEqual(aligned);
      }
    },
  );

  it("keeps the original position of a rotated object already on the safe edge", () => {
    const rect = new fabric.Rect({ left: 322.8, top: 7.999999999999972, originX: "left", originY: "top",
      width: 209.5, height: 68.8, strokeWidth: 0, angle: 90, scaleX: 0.9, scaleY: 0.9 });
    const area = { left: 8, top: 8, width: 384, height: 224 };
    expect(rect.getBoundingRect().top).toBe(8);
    expect(alignObjectToBounds(rect, area, "top")).toBe(false);
    expect(rect.top).toBe(7.999999999999972);
    rect.set("top", rect.top + 0.8);
    expect(alignObjectToBounds(rect, area, "top")).toBe(true);
    expect(rect.top).toBeCloseTo(8, 12);
  });

  it("does not move a rotated group's absolute clip again when its edge is aligned", () => {
    const member = box(20, 40);
    const clip = box(22, 41).set("absolutePositioned", true);
    member.clipPath = clip;
    const group = new fabric.Group([member]);
    group.rotate(90);
    const target = { left: 8, top: 8, width: 384, height: 224 };
    const delta = target.left - group.getBoundingRect().left;
    expect(alignObjectToBounds(group, target, "left")).toBe(true);
    expect(clip.left).toBe(22 + delta);
    expect(alignObjectToBounds(group, target, "left")).toBe(false);
    expect(clip.left).toBe(22 + delta);
  });

  it("aligns a rotated object by its visible bounding box", () => {
    const object = box(30, 20, 40, 10);
    object.rotate(30);

    alignObjectToBounds(object, { left: 0, top: 0, width: 120, height: 80 }, "right");

    const bounds = object.getBoundingRect();
    expect(bounds.left + bounds.width).toBeCloseTo(120, 5);
  });

  it("aligns object bounding boxes without changing their sizes", () => {
    const objects = [box(10, 10, 20, 10), box(70, 35, 40, 20), box(150, 60, 30, 30)];
    const selection = new fabric.ActiveSelection(objects);
    const widths = objects.map((object) => object.getBoundingRect().width);

    alignActiveSelection(selection, "center-h");

    closeTo(objects.map((object) => {
      const bounds = object.getBoundingRect();
      return bounds.left + bounds.width / 2;
    }));
    expect(objects.map((object) => object.getBoundingRect().width)).toEqual(widths);
  });

  it("distributes three objects with equal horizontal gaps", () => {
    const objects = [box(0, 0, 20), box(60, 0, 40), box(180, 0, 20)];
    const selection = new fabric.ActiveSelection(objects);

    distributeActiveSelection(selection, "horizontal");

    const bounds = objects.map((object) => object.getBoundingRect()).sort((a, b) => a.left - b.left);
    const gaps = [
      bounds[1].left - (bounds[0].left + bounds[0].width),
      bounds[2].left - (bounds[1].left + bounds[1].width),
    ];
    expect(gaps[0]).toBeCloseTo(gaps[1], 5);
  });

  it("leaves a two-object selection unchanged when distributing", () => {
    const objects = [box(0, 0), box(80, 0)];
    const selection = new fabric.ActiveSelection(objects);
    const before = objects.map((object) => object.getXY());

    distributeActiveSelection(selection, "horizontal");

    expect(objects.map((object) => object.getXY())).toEqual(before);
  });
});

describe("selection stack order", () => {
  it("brings the selected members to the front in document order", () => {
    const [a, b, c] = [namedBox("A"), namedBox("B"), namedBox("C")];
    const objects = [a, b, c];
    const selection = new fabric.ActiveSelection([c, a]);

    expect(moveSelectionToStackEdge(stackCanvas(objects), selection, "front")).toBe(true);

    expect(names(objects)).toEqual(["B", "A", "C"]);
    expect(objects).not.toContain(selection);
    expect(selection.getObjects()).toEqual([c, a]);
  });

  it("sends the selected members to the back in document order", () => {
    const [a, b, c] = [namedBox("A"), namedBox("B"), namedBox("C")];
    const objects = [a, b, c];
    const selection = new fabric.ActiveSelection([c, a]);

    expect(moveSelectionToStackEdge(stackCanvas(objects), selection, "back")).toBe(true);

    expect(names(objects)).toEqual(["A", "C", "B"]);
    expect(objects).not.toContain(selection);
  });

  it("does not record a change when the selection already is at the edge", () => {
    const [a, b, c] = [namedBox("A"), namedBox("B"), namedBox("C")];
    const objects = [a, b, c];
    const selection = new fabric.ActiveSelection([b, c]);

    expect(moveSelectionToStackEdge(stackCanvas(objects), selection, "front")).toBe(false);
    expect(names(objects)).toEqual(["A", "B", "C"]);
    expect(objects).not.toContain(selection);
  });

  it("keeps single-object order and does not add a selection to the canvas", () => {
    const [a, b, c] = [namedBox("A"), namedBox("B"), namedBox("C")];
    const objects = [a, b, c];

    expect(moveSelectionToStackEdge(stackCanvas(objects), b, "front")).toBe(true);
    expect(names(objects)).toEqual(["A", "C", "B"]);
    expect(moveSelectionToStackEdge(stackCanvas(objects), b, "back")).toBe(true);
    expect(names(objects)).toEqual(["B", "A", "C"]);
    expect(objects).toHaveLength(3);
  });

  it("moves a group as one object without changing its members", () => {
    const group = new fabric.Group([namedBox("G1"), namedBox("G2")]);
    Object.assign(group, { name: "G" });
    const x = namedBox("X");
    const y = namedBox("Y");
    const objects = [x, group, y];
    const selection = new fabric.ActiveSelection([group, x]);

    expect(moveSelectionToStackEdge(stackCanvas(objects), selection, "front")).toBe(true);

    expect(names(objects)).toEqual(["Y", "X", "G"]);
    expect(names(group.getObjects())).toEqual(["G1", "G2"]);
    expect(group.getObjects()).toHaveLength(2);
  });
});

describe("canvas-axis selection transforms", () => {
  const expectMatrix = (object: fabric.FabricObject, matrix: fabric.TMat2D) =>
    object.calcTransformMatrix().forEach((value, i) => expect(value).toBeCloseTo(matrix[i], 8));

  it.each(["horizontal", "vertical"] as const)("mirrors a skewed group with an offset mask twice (%s)", axis => {
    const child = box(13, 35);
    const mask = new fabric.Rect({ left: 42, top: 32, width: 17, height: 25, absolutePositioned: true, angle: 27 });
    child.clipPath = mask;
    const group = new fabric.Group([child, box(62, 48)], {
      left: 80, top: 20, angle: 33, originX: "left", originY: "top", skewX: 17, scaleX: 1.25,
    });
    const pivot = group.getCenterPoint();
    const initial = [child, mask].map(o => o.calcTransformMatrix());
    const reflection: fabric.TMat2D = axis === "horizontal"
      ? [-1, 0, 0, 1, 2 * pivot.x, 0] : [1, 0, 0, -1, 0, 2 * pivot.y];
    expect(transformSelection(group, axis)).toBe(true);
    [child, mask].forEach((o, i) => expectMatrix(o, fabric.util.multiplyTransformMatrices(reflection, initial[i])));
    transformSelection(group, axis);
    [child, mask].forEach((o, i) => expectMatrix(o, initial[i]));
  });

  it("turns an off-centre multi-selection around its centre and resets its angle once", () => {
    const a = box(10, 15), b = box(72, 48, 34, 12);
    a.rotate(33);
    const selection = new fabric.ActiveSelection([a, b]);
    const start = a.calcTransformMatrix(), point = a.getCenterPoint(), pivot = selection.getCenterPoint();
    transformSelection(selection, "cw");
    const next = a.getCenterPoint();
    expect(next.x).toBeCloseTo(pivot.x + pivot.y - point.y);
    expect(next.y).toBeCloseTo(pivot.y + point.x - pivot.x);
    transformSelection(selection, "ccw");
    expectMatrix(a, start);
    transformSelection(selection, "half");
    expect(transformSelection(selection, "reset")).toBe(true);
    expectMatrix(a, start);
    expect(transformSelection(selection, "reset")).toBe(false);
  });

  it("protects nested locked members and rejects whole-selection PDF mirrors", () => {
    const a = namedBox("A"), b = namedBox("B");
    const group = new fabric.Group([a, b]);
    const others = [group, namedBox("C")];
    const selection = new fabric.ActiveSelection(others);
    const start = a.calcTransformMatrix();
    Object.assign(a, { labelDeskLocked: true });
    expect(moveSelectionInStack(stackCanvas(others), group, "front")).toBe(false);
    expect(transformSelection(selection, "cw")).toBe(false);
    expect(transformSelection(selection, "horizontal")).toBe(false);
    Object.assign(a, { labelDeskLocked: false, labelDeskPdfPage: {} });
    expect(transformSelection(selection, "vertical")).toBe(false);
    expectMatrix(a, start);
    expect(transformSelection(selection, "cw")).toBe(true);
  });
});
