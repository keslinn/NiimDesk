// @vitest-environment happy-dom
import { beforeEach, describe, expect, it } from "vitest";
import * as fabric from "fabric";
import { configureFabric } from "$/defaults";
import { CustomCanvas } from "$/fabric-object/custom_canvas";

beforeEach(() => configureFabric());

type MirrorHost = {
  getObjects(): fabric.FabricObject[];
  getMirroredObjectCoords(): { pos: fabric.Point; flip: boolean }[];
  add(object: fabric.FabricObject): unknown;
};

/** Run the print scene's clone step against one source object without a DOM canvas. */
const mirror = async (
  source: fabric.FabricObject,
  placements: (center: fabric.Point) => { pos: fabric.Point; flip: boolean }[],
) => {
  const added: fabric.FabricObject[] = [];
  const host: MirrorHost = {
    getObjects: () => [source],
    getMirroredObjectCoords: () => placements(source.getCenterPoint()),
    add: (object) => { added.push(object); return host; },
  };
  await CustomCanvas.prototype.createMirroredObjects.call(host as unknown as CustomCanvas);
  return added;
};

const documentCorners = (object: fabric.BaseFabricObject): fabric.Point[] => {
  const matrix = object.calcOwnMatrix();
  return [
    new fabric.Point(-object.width / 2, -object.height / 2),
    new fabric.Point(object.width / 2, -object.height / 2),
    new fabric.Point(object.width / 2, object.height / 2),
    new fabric.Point(-object.width / 2, object.height / 2),
  ].map(point => point.transform(matrix));
};

const expectCorners = (actual: fabric.Point[], expected: fabric.Point[]) => {
  expect(actual).toHaveLength(expected.length);
  actual.forEach((point, index) => {
    expect(point.x).toBeCloseTo(expected[index].x, 6);
    expect(point.y).toBeCloseTo(expected[index].y, 6);
  });
};

const mask = (left: number, top: number, extra: Partial<fabric.Rect> = {}) =>
  new fabric.Rect({
    left, top, width: 10, height: 12, fill: "black",
    originX: "left", originY: "top", strokeWidth: 0, ...extra,
  });

describe("print mirror clones", () => {
  it("moves an absolute mask with a vertical copy and keeps the editor object untouched", async () => {
    const sourceMask = mask(10, 12);
    sourceMask.absolutePositioned = true;
    const source = new fabric.Rect({
      left: 14, top: 14, width: 20, height: 14, fill: "#c83219",
      originX: "left", originY: "top", strokeWidth: 0, clipPath: sourceMask,
    });
    source.setCoords();
    const before = documentCorners(sourceMask);

    const added = await mirror(source, center => [{ pos: new fabric.Point(center.x + 50, center.y), flip: false }]);

    expect(added).toHaveLength(1);
    const clone = added[0];
    expect(clone.clipPath).toBeInstanceOf(fabric.Rect);
    expect(clone.clipPath).not.toBe(sourceMask);
    expect((clone.clipPath as fabric.Rect).absolutePositioned).toBe(true);
    // Copying is a pure translation on the document plane.
    expectCorners(documentCorners(clone.clipPath!), before.map(point => new fabric.Point(point.x + 50, point.y)));
    // The editor's own mask must not move.
    expectCorners(documentCorners(sourceMask), before);
  });

  it("mirrors absolute masks inside a rotated group while leaving relative masks and hidden members alone", async () => {
    const absolute = mask(-4, -1, { fill: "#ee4513" });
    absolute.absolutePositioned = true;
    const relative = mask(0, 0);
    const hidden = new fabric.Rect({
      left: 0, top: 0, width: 16, height: 12, fill: "#ff00ff", visible: false, strokeWidth: 0,
    });
    const groupClip = mask(14, 16);
    groupClip.absolutePositioned = true;
    const group = new fabric.Group([
      new fabric.Rect({ left: -4, top: -1, width: 14, height: 12, fill: "#ee4513", strokeWidth: 0, clipPath: absolute }),
      new fabric.Rect({ left: 7, top: 4, width: 9, height: 8, fill: "#1866cb", strokeWidth: 0, clipPath: relative }),
      hidden,
    ], { left: 6, top: 7, originX: "left", originY: "top", angle: 12, clipPath: groupClip });
    group.setCoords();
    const absoluteBefore = documentCorners(absolute);
    const groupClipBefore = documentCorners(groupClip);
    const relativeBefore = relative.calcOwnMatrix();

    // The saved label is 100x64 with a vertical fold at x=50 and its own
    // horizontal centre. A flipped copy is a 180-degree rotation about the
    // midpoint between the source and copy centres.
    const added = await mirror(group, center => [{
      pos: new fabric.Point(100 - center.x, 64 - center.y), flip: true,
    }]);

    expect(added).toHaveLength(1);
    const clone = added[0] as fabric.Group;
    expect(clone.angle).toBe(192);
    expect(clone.clipPath).toBeInstanceOf(fabric.Rect);
    const mirrored = (point: fabric.Point) => new fabric.Point(100 - point.x, 64 - point.y);
    expectCorners(documentCorners(clone.clipPath!), groupClipBefore.map(mirrored));
    const cloneClips = clone.getObjects().filter(object => object.clipPath);
    expect(cloneClips).toHaveLength(2);
    expectCorners(documentCorners(cloneClips[0].clipPath!), absoluteBefore.map(mirrored));
    expect(cloneClips[0].clipPath!.absolutePositioned).toBe(true);
    // Relative masks stay in their owner's local plane; the mirrored owner
    // transform carries them like ordinary content.
    expect(cloneClips[1].clipPath!.absolutePositioned).toBeFalsy();
    const relativeAfter = cloneClips[1].clipPath!.calcOwnMatrix();
    relativeAfter.forEach((value, index) => expect(value).toBeCloseTo(relativeBefore[index], 6));
    // Non-visible group members remain non-visible copies.
    const hiddenClone = clone.getObjects().find(object => object.fill === "#ff00ff")!;
    expect(hiddenClone.visible).toBe(false);
    // The editor group keeps its own masks.
    expectCorners(documentCorners(absolute), absoluteBefore);
    expectCorners(documentCorners(groupClip), groupClipBefore);
  });
});

/** Effective cache-root transform of every clip level, in createClipPathLayer order. */
const clipLayerMatrices = (owner: fabric.BaseFabricObject) => {
  const layers: fabric.TMat2D[] = [];
  let base: fabric.TMat2D = fabric.iMatrix;
  let current: fabric.BaseFabricObject | undefined = owner;
  while (current?.clipPath) {
    const clip: fabric.BaseFabricObject = current.clipPath;
    const pre = clip.absolutePositioned
      ? fabric.util.multiplyTransformMatrices(
        base,
        fabric.util.invertTransform(current.calcTransformMatrix()),
      )
      : base;
    layers.push(fabric.util.multiplyTransformMatrices(pre, clip.calcOwnMatrix()));
    base = fabric.util.multiplyTransformMatrices(base, clip.calcOwnMatrix());
    current = clip;
  }
  return layers;
};

const nestedChain = (absolute: boolean[]) => {
  const sizes = [[20, 14], [12, 10], [8, 7]];
  let mask: fabric.Rect | undefined;
  for (let level = absolute.length - 1; level >= 0; level--) {
    const [width, height] = sizes[level % sizes.length];
    mask = new fabric.Rect({
      left: level === 0 ? (absolute[0] ? 14 : -10) : -8 + level,
      top: level === 0 ? (absolute[0] ? 14 : -7) : -6 + level,
      width, height, fill: "black", strokeWidth: 0, originX: "left", originY: "top",
      absolutePositioned: absolute[level],
      ...(mask ? { clipPath: mask } : {}),
    });
  }
  const source = new fabric.Rect({
    left: 14, top: 14, width: 20, height: 14, fill: "#c83219",
    strokeWidth: 0, originX: "left", originY: "top", clipPath: mask,
  });
  source.setCoords();
  return source;
};

describe("nested print mirror clips", () => {
  // Every combination of direct/nested absolute masks, including a relative
  // mask under a moved absolute parent, plus deeper chains.
  const chains = [
    [false, true], [true, true], [true, false], [false, false],
    [true, false, true], [false, true, false],
  ];
  for (const absolute of chains) {
    for (const mode of ["copy", "flip"] as const) {
      it(`keeps every cache clip layer for ${absolute.join("/")} (${mode})`, async () => {
        const source = nestedChain(absolute);
        const before = clipLayerMatrices(source);
        expect(before).toHaveLength(absolute.length);
        const added = await mirror(source, center => mode === "copy"
          ? [{ pos: new fabric.Point(center.x + 50, center.y), flip: false }]
          : [{ pos: new fabric.Point(100 - center.x, 64 - center.y), flip: true }]);
        const after = clipLayerMatrices(added[0]);
        expect(after).toHaveLength(before.length);
        after.forEach((matrix, level) => matrix.forEach((value, index) => {
          expect(value, `layer ${level}[${index}]`).toBeCloseTo(before[level][index], 6);
        }));
        // The editor keeps its own mask chain.
        clipLayerMatrices(source).forEach((matrix, level) => matrix.forEach((value, index) => {
          expect(value).toBeCloseTo(before[level][index], 6);
        }));
      });
    }
  }

  for (const mode of ["copy", "flip"] as const) {
    it(`keeps a nested mask chain on a group member (${mode})`, async () => {
      const member = nestedChain([true, false]);
      const group = new fabric.Group([member], {
        left: 6, top: 7, originX: "left", originY: "top", angle: 12, strokeWidth: 0,
      });
      group.setCoords();
      const before = clipLayerMatrices(member);
      const added = await mirror(group, center => mode === "copy"
        ? [{ pos: new fabric.Point(center.x + 50, center.y), flip: false }]
        : [{ pos: new fabric.Point(100 - center.x, 64 - center.y), flip: true }]);
      const clone = added[0] as fabric.Group;
      expect(clone.getObjects()).toHaveLength(1);
      const after = clipLayerMatrices(clone.getObjects()[0]);
      expect(after).toHaveLength(before.length);
      after.forEach((matrix, level) => matrix.forEach((value, index) => {
        expect(value, `layer ${level}[${index}]`).toBeCloseTo(before[level][index], 6);
      }));
    });
  }

  // A group used as an absolute mask is drawn member by member, so its members
  // are ordinary output objects with their own cache roots. A member that
  // carries its own absolute mask must move that mask with the clone too.
  for (const mode of ["copy", "flip"] as const) {
    it(`keeps an absolute mask on a member of a mask group (${mode})`, async () => {
      const memberClip = mask(14, 14, { width: 12, height: 10 });
      memberClip.absolutePositioned = true;
      const member = new fabric.Rect({
        left: 0, top: 0, width: 20, height: 14, fill: "black",
        originX: "center", originY: "center", strokeWidth: 0, clipPath: memberClip,
      });
      const maskGroup = new fabric.Group([member], {
        left: 14, top: 14, originX: "center", originY: "center", strokeWidth: 0,
      });
      maskGroup.absolutePositioned = true;
      const source = new fabric.Rect({
        left: 14, top: 14, width: 20, height: 14, fill: "#c83219",
        originX: "center", originY: "center", strokeWidth: 0, clipPath: maskGroup,
      });
      source.setCoords();
      const before = clipLayerMatrices(member);
      const beforeClip = documentCorners(member.clipPath!);
      expect(before).toHaveLength(1);

      const added = await mirror(source, center => mode === "copy"
        ? [{ pos: new fabric.Point(center.x + 50, center.y), flip: false }]
        : [{ pos: new fabric.Point(100 - center.x, 64 - center.y), flip: true }]);

      const clone = added[0];
      const cloneMaskGroup = clone.clipPath as fabric.Group;
      const cloneMember = cloneMaskGroup.getObjects()[0];
      // The member's absolute mask is part of the copied artwork, so it takes
      // the same translation or point reflection as the object that carries it.
      const followMirror = mode === "copy"
        ? (point: fabric.Point) => new fabric.Point(point.x + 50, point.y)
        : (point: fabric.Point) => new fabric.Point(100 - point.x, 64 - point.y);
      expectCorners(documentCorners(cloneMember.clipPath!), beforeClip.map(followMirror));
      const after = clipLayerMatrices(cloneMember);
      expect(after).toHaveLength(before.length);
      after.forEach((matrix, level) => matrix.forEach((value, index) => {
        expect(value, `layer ${level}[${index}]`).toBeCloseTo(before[level][index], 6);
      }));
      // The editor copy keeps its original member mask.
      clipLayerMatrices(member).forEach((matrix, level) => matrix.forEach((value, index) => {
        expect(value).toBeCloseTo(before[level][index], 6);
      }));
    });
  }
});
