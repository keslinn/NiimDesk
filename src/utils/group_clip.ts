import * as fabric from "fabric";
import { MAX_CANVAS_OBJECTS } from "$/utils/import_safety";

/**
 * The operation would add so many clip masks that the saved document could no
 * longer be reopened. It is thrown before the group is changed, so the
 * current group, its layers, history and saveability stay intact.
 */
export class UngroupCapacityError extends Error {
  constructor(readonly required: number, readonly limit = MAX_CANVAS_OBJECTS) {
    super(`Ungrouping would need ${required} objects, above the ${limit}-object label limit.`);
    this.name = "UngroupCapacityError";
  }
}

const objectTreeCount = (object: fabric.BaseFabricObject): number => {
  if (object.excludeFromExport) return 0;
  let total = 1;
  if (object instanceof fabric.Group) {
    for (const child of object.getObjects()) total += objectTreeCount(child);
  }
  if (object.clipPath) total += objectTreeCount(object.clipPath);
  return total;
};

const documentCount = (objects: readonly fabric.BaseFabricObject[]): number =>
  objects.reduce((total, object) => total + objectTreeCount(object), 0);

const localBox = (width: number, height: number, matrix: fabric.TMat2D): fabric.Point[] => [
  new fabric.Point(-width / 2, -height / 2),
  new fabric.Point(width / 2, -height / 2),
  new fabric.Point(width / 2, height / 2),
  new fabric.Point(-width / 2, height / 2),
].map(point => point.transform(matrix));

// An ordinary rectangular viewport can be tested exactly in its own plane.
// Rounded, inverted or compound masks are left untouched for correctness.
const parentRectTester = (clip: fabric.BaseFabricObject, clipMatrix: fabric.TMat2D) => {
  if (!(clip instanceof fabric.Rect) || clip.rx || clip.ry || clip.inverted || clip.clipPath) return;
  if (!(clip.width > 0) || !(clip.height > 0)) return;
  const toClip = fabric.util.invertTransform(clipMatrix);
  const halfWidth = clip.width / 2;
  const halfHeight = clip.height / 2;
  const margin = 1e-6 * Math.max(1, halfWidth, halfHeight);
  return (point: fabric.Point): boolean => {
    const local = point.transform(toClip);
    return Math.abs(local.x) <= halfWidth + margin && Math.abs(local.y) <= halfHeight + margin;
  };
};

// Canvas starts each stroke with the default miter limit when the saved value
// is not positive.
const miterLimit = (object: fabric.BaseFabricObject): number =>
  object.strokeMiterLimit > 0 ? object.strokeMiterLimit : 10;

// How far stroke paint can reach outside the geometry, relative to half the
// line width. A miter join is bounded by the miter limit. Other joins and caps
// stay within the half width, except a square cap whose corner reaches
// sqrt(2) half widths diagonally.
const strokeExtent = (object: fabric.BaseFabricObject): number => {
  const join = object.strokeLineJoin === "miter" ? miterLimit(object) : 1;
  return Math.max(join, Math.SQRT2);
};

// Upper bound for how far one local unit can reach in the scene plane. The
// Frobenius norm bounds every direction of the linear part. A non-scaling
// stroke keeps its pen size in scene units, so the object's own transforms
// must not shrink that bound.
const sceneScale = (object: fabric.BaseFabricObject): number => {
  const matrix = object.calcTransformMatrix();
  return Math.hypot(matrix[0], matrix[1], matrix[2], matrix[3]);
};

// Fabric's box already contains an ordinary stroke on a plain rectangle:
// `_getNonTransformedDimensions()` adds the whole stroke width to both sides
// before the object transform, and a right-angle miter tip lands exactly on
// the expanded box corner. An affine object or group transform keeps that
// containment. A non-scaling stroke is applied after scaling, so its pen can
// be wider than the scaled box; that case keeps the conservative envelope.
// A rounded rectangle's box omits the rounded corner itself. A square dash cap
// on that curve reaches diagonally past both expanded sides, so only a
// right-angle rectangle is provably contained by its selection box.
const rectBoxCoversPaint = (object: fabric.BaseFabricObject): boolean =>
  object instanceof fabric.Rect &&
  !object.rx && !object.ry &&
  !(object.strokeUniform && !!object.stroke && object.strokeWidth > 0);

const paintMargin = (object: fabric.BaseFabricObject): number => {
  if (!object.stroke || !(object.strokeWidth > 0)) return 0;
  if (rectBoxCoversPaint(object)) return 0;
  const extent = strokeExtent(object) * object.strokeWidth / 2;
  return object.strokeUniform ? extent : extent * sceneScale(object);
};

// A shadow has no finite edge. Keep the parent clip whenever one is visible
// rather than attempting to model blur.
const hasUnboundedPaint = (object: fabric.BaseFabricObject): boolean => {
  if (!object.visible || !object.opacity) return false;
  if (object.shadow) return true;
  return object instanceof fabric.Group &&
    object.getObjects().some(child => hasUnboundedPaint(child));
};

// Every visible descendant counts. Fabric's box already contains a plain
// rectangle's ordinary stroke; other paint is expanded by a conservative
// envelope rather than trusting a box that may omit projecting ink.
const objectBoxes = (object: fabric.BaseFabricObject): fabric.Point[][] => {
  if (!object.visible || !object.opacity) return [];
  const coords = object.getCoords();
  const margin = paintMargin(object);
  const boxes: fabric.Point[][] = [coords];
  if (margin > 0) {
    const bounds = fabric.util.makeBoundingBoxFromPoints(coords);
    boxes[0] = [
      new fabric.Point(bounds.left - margin, bounds.top - margin),
      new fabric.Point(bounds.left + bounds.width + margin, bounds.top - margin),
      new fabric.Point(bounds.left + bounds.width + margin, bounds.top + bounds.height + margin),
      new fabric.Point(bounds.left - margin, bounds.top + bounds.height + margin),
    ];
  }
  if (object instanceof fabric.Group) {
    for (const child of object.getObjects()) boxes.push(...objectBoxes(child));
  }
  return boxes;
};

const childClipBoxesInside = (
  child: fabric.BaseFabricObject,
  inside: (point: fabric.Point) => boolean,
): boolean => {
  let ownerMatrix = child.calcTransformMatrix();
  let clip = child.clipPath;
  let found = false;
  while (clip) {
    if (clip.inverted) return false;
    const matrix = clip.absolutePositioned
      ? clip.calcOwnMatrix()
      : fabric.util.multiplyTransformMatrices(ownerMatrix, clip.calcOwnMatrix());
    if (!localBox(clip.width, clip.height, matrix).every(inside)) return false;
    found = true;
    ownerMatrix = matrix;
    clip = clip.clipPath;
  }
  return found;
};

const parentClipRedundant = (
  child: fabric.BaseFabricObject,
  inside: (point: fabric.Point) => boolean,
): boolean => {
  const boxes = objectBoxes(child);
  if (boxes.length === 0) return true;
  // A paint envelope is an inside proof unless the object has unbounded paint.
  if (!hasUnboundedPaint(child) && boxes.every(box => box.every(inside))) return true;
  // The child's own non-inverted masks may keep all visible ink inside the
  // parent frame even when its unclipped box crosses the frame.
  return childClipBoxesInside(child, inside);
};

/**
 * Remove a group's children while keeping the group's own clipPath active on
 * every child that needs it. The imported SVG viewport crop lives on the
 * group, so plain Group.removeAll() would expose ink the source file hides.
 * Each child keeps its own transform and layer order; the parent clip is moved
 * into the child's local plane where it is not already redundant, and an
 * existing child clip is merged so both masks still apply in Fabric's normal
 * relative coordinate space.
 *
 * `canvasObjects` is the complete document so the existing save limit also
 * accounts for other layers. The check runs before any mutation.
 */
export const splitGroupPreservingClip = async (
  group: fabric.Group,
  canvasObjects: readonly fabric.BaseFabricObject[] = group.canvas?.getObjects() ?? [group],
): Promise<fabric.FabricObject[]> => {
  const clip = group.clipPath;
  if (!clip) return group.removeAll();

  const children = group.getObjects().slice();
  if (children.length === 0) return group.removeAll();

  const groupMatrix = group.calcTransformMatrix();
  const clipMatrix = clip.absolutePositioned
    ? clip.calcOwnMatrix()
    : fabric.util.multiplyTransformMatrices(groupMatrix, clip.calcOwnMatrix());
  const inside = parentRectTester(clip, clipMatrix);
  // Only visible rects/clips are safe to omit. Everything else keeps the
  // parent clip exactly as before.
  const needsClip = children.map(child => !inside || !parentClipRedundant(child, inside));
  const clippedChildren = children.filter((_, index) => needsClip[index]);

  const parentClipCost = objectTreeCount(clip);
  const projected = documentCount(canvasObjects.filter(object => object !== group)) +
    children.reduce((total, child) => total + objectTreeCount(child), 0) +
    clippedChildren.reduce((total, child) => total + (child.excludeFromExport
      ? 0
      : parentClipCost + (child.clipPath ? 1 : 0)), 0);
  if (projected > MAX_CANVAS_OBJECTS) throw new UngroupCapacityError(projected);

  const clones = await Promise.all(clippedChildren.map(() => clip.clone()));
  const cloneFor = new Map(clippedChildren.map((child, index) => [child, clones[index]]));

  const removed = group.removeAll();
  removed.forEach((child) => {
    const parentClip = cloneFor.get(child);
    if (!parentClip) return;
    const childMatrix = child.calcTransformMatrix();
    const toChild = fabric.util.invertTransform(childMatrix);
    parentClip.absolutePositioned = false;
    fabric.util.applyTransformToObject(
      parentClip,
      fabric.util.multiplyTransformMatrices(toChild, clipMatrix),
    );

    const existing = child.clipPath;
    if (!existing) {
      child.clipPath = parentClip;
      child.setCoords();
      return;
    }
    if (existing.absolutePositioned) {
      fabric.util.applyTransformToObject(
        existing,
        fabric.util.multiplyTransformMatrices(toChild, existing.calcOwnMatrix()),
      );
      existing.absolutePositioned = false;
    }
    child.clipPath = fabric.util.mergeClipPaths(
      parentClip as unknown as fabric.FabricObject,
      existing as unknown as fabric.FabricObject,
    );
    child.setCoords();
  });
  return removed;
};
