import { ActiveSelection, Group, Rect, type Canvas } from "fabric";
import { describe, expect, it } from "vitest";
import { distributionAvailability, distributeActiveSelection, quickArrange } from "./selection_utils";
import { setObjectLocked } from "./layer_utils";
import { EditorSelection } from "$/fabric-object/editor_selection";

const rect = (left: number, top: number, width = 10, height = 10) =>
  new Rect({ originX: "left", originY: "top", left, top, width, height, strokeWidth: 0 });
function select(objects: Rect[]) {
  const s = new EditorSelection(objects);
  s.setCoords(); // Same setup as canvas.setActiveObject.
  return s;
}
const area = { left: 3, top: 4, width: 54, height: 60 };
const bounds = (s: ActiveSelection) => s.getObjects().map(object => object.getBoundingRect());

describe("R11 layout with fixed anchors", () => {
  it.each(["horizontal", "vertical"] as const)("guards the %s span at zero and below", direction => {
    const h = direction === "horizontal";
    const make = (end: number) => select([
      rect(0, 0), rect(h ? 6 : 0, h ? 0 : 6), rect(h ? end : 0, h ? 0 : end),
    ]);
    const selection = make(20);
    expect(distributionAvailability(selection)).toEqual({ horizontal: h, vertical: !h });
    const before = bounds(selection);
    expect(distributeActiveSelection(selection, direction)).toBe(true);
    const after = bounds(selection);
    expect(after[0]).toEqual(before[0]);
    expect(after[2]).toEqual(before[2]);
    expect(after[1]).toEqual({ ...before[1], [h ? "left" : "top"]: 10 });
    const short = make(20 - 1e-5);
    const initial = bounds(short);
    expect(distributionAvailability(short)).toEqual({ horizontal: false, vertical: false });
    expect(distributeActiveSelection(short, direction)).toBe(false);
    expect(bounds(short)).toEqual(initial);
  });

  it("uses edge gaps for unequal sizes while preserving the perpendicular coordinates", () => {
    const s = select([rect(50, 40, 7), rect(0, 0, 9), rect(16, 20, 11)]);
    expect(distributionAvailability(s)).toEqual({ horizontal: true, vertical: true });
    expect(distributeActiveSelection(s, "horizontal")).toBe(true);
    expect(bounds(s).map(b => [b.left, b.top])).toEqual([[50, 40], [0, 0], [24, 20]]);
    expect(distributeActiveSelection(s, "vertical")).toBe(false);
  });

  it("retains a five-object column with 9.50 mm width after repeated spacing commands", () => {
    const s = select([80, 94, 114, 69, 75].map((width, i) => rect(420, 10 + i * 20, width, 27 + i)));
    const right = { left: 378, top: 24, width: 324, height: 384 };
    expect(quickArrange(s, "vertical", right)).toBe("moved");
    expect(distributionAvailability(s)).toEqual({ horizontal: false, vertical: true });
    const original = bounds(s);
    expect(s.getBoundingRect().width / 12).toBeCloseTo(9.5);
    for (let i = 0; i < 20; i++) {
      expect(distributeActiveSelection(s, "horizontal")).toBe(false);
      expect(distributeActiveSelection(s, "vertical")).toBe(false);
    }
    expect(bounds(s)).toEqual(original);
  });

  it("sorts by centers, keeps 213 then 312 through row/column switches, and spaces the margins", () => {
    const a = rect(0, 0, 20), b = rect(5, 12, 5), c = rect(17, 16);
    const s = select([a, b, c]);
    expect(quickArrange(s, "horizontal", area)).toBe("moved");
    expect(bounds(s).map(o => o.left)).toEqual([17.5, 7.75, 42.25]);
    expect(bounds(s).map(o => o.top)).toEqual([29, 29, 29]);
    expect(distributionAvailability(s)).toEqual({ horizontal: true, vertical: false });
    expect(quickArrange(s, "vertical", area)).toBe("moved");
    expect(bounds(s).map(o => o.top)).toEqual([29, 11.5, 46.5]);
    c.setY(6);
    b.setY(47);
    c.setCoords();
    b.setCoords();
    s.triggerLayout();
    expect(quickArrange(s, "vertical", area)).toBe("moved");
    for (let i = 0; i < 3; ++i) {
      quickArrange(s, "horizontal", area);
      expect(bounds(s).map(o => o.left)).toEqual([22.5, 47.25, 7.75]);
      quickArrange(s, "vertical", area);
      expect(bounds(s).map(o => o.top)).toEqual([29, 46.5, 11.5]);
    }
    expect(s.getObjects()).toEqual([a, b, c]);
  });

  it("breaks coincident centers by actual layer order and preserves rotated group geometry and masks", () => {
    const a = rect(0, 0), b = new Group([rect(0, 0), rect(2, 3)]);
    b.rotate(27);
    b.setPositionByOrigin(a.getCenterPoint(), "center", "center");
    const clip = rect(2, 1);
    clip.absolutePositioned = true;
    b.set({ clipPath: clip });
    const s = new EditorSelection([b, a]);
    s.setCoords();
    const board = { getObjects: () => [a, b], renderAll() {}, fire() {}, getZoom: () => 1 } as unknown as Canvas;
    s.canvas = board;
    const offset = clip.getCenterPoint().subtract(b.getCenterPoint());
    const size = b.getBoundingRect();
    expect(quickArrange(s, "horizontal", area)).toBe("moved");
    expect(a.getCenterPoint().x).toBeLessThan(b.getCenterPoint().x);
    expect(board.getObjects()).toEqual([a, b]);
    expect(b.getBoundingRect().width).toBeCloseTo(size.width);
    expect(b.angle).toBe(27);
    expect(clip.getCenterPoint().subtract(b.getCenterPoint()).x).toBeCloseTo(offset.x);
    expect(clip.getCenterPoint().subtract(b.getCenterPoint()).y).toBeCloseTo(offset.y);
    setObjectLocked(b.item(0), true);
    const before = bounds(s);
    expect(quickArrange(s, "vertical", area)).toBe("unchanged");
    expect(bounds(s)).toEqual(before);
  });

  it("rejects zero outer margin and cross-axis overflow before moving anything", () => {
    const s = new ActiveSelection([rect(3, 4), rect(15, 7)]);
    const before = bounds(s);
    for (const size of [{ width: 20 }, { height: 9 }]) {
      expect(quickArrange(s, "horizontal", { ...area, ...size })).toBe("overflow");
      expect(bounds(s)).toEqual(before);
    }
  });
});
