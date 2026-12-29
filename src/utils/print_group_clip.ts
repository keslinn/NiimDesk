import * as fabric from "fabric";

/**
 * A saved SVG viewport is a rectangular Fabric clipPath on the imported group.
 * Fabric must cache a group with a clipPath (its clip is composited into the
 * object cache), and that cache is then drawn through a second sampling pass.
 * On the print scene the second pass can wash out sub-pixel strokes even
 * though the source ink is complete. For a group whose rectangle clip and
 * flat, fully opaque children are provably equivalent to an ordinary direct
 * draw, paint the children at the print device coordinates and reproduce the
 * frame with a canvas clip. The patch is installed on that throwaway print
 * scene only; the editor document and saved JSON are never touched.
 */

const SOURCE_OVER = "source-over";
const installed = new WeakSet<fabric.FabricObject>();

export type DirectPrintClip = {
  /** The rectangular frame's corners in scene coordinates, clockwise. */
  corners: fabric.Point[];
};

const opaqueRectClip = (clip: fabric.BaseFabricObject | undefined): clip is fabric.Rect => {
  if (!(clip instanceof fabric.Rect)) return false;
  if (clip.rx || clip.ry || clip.inverted || clip.clipPath || clip.shadow) return false;
  if (!clip.visible || clip.opacity !== 1) return false;
  if (clip.stroke && clip.strokeWidth > 0) return false;
  if (!(clip.width > 0) || !(clip.height > 0)) return false;
  if (typeof clip.fill !== "string" || !clip.fill.trim()) return false;
  try {
    return new fabric.Color(clip.fill).getAlpha() === 1;
  } catch {
    return false;
  }
};

/** A leaf can be painted without the parent group cache. Nested cache-forcing
 *  paint (masks, symbols with their own print checks) keeps the normal path. */
const directLeafSafe = (object: fabric.FabricObject): boolean => {
  if (object instanceof fabric.Group || object instanceof fabric.ActiveSelection) return false;
  if (object.clipPath || object.shadow) return false;
  if (object.opacity !== 1) return false;
  if ((object.globalCompositeOperation ?? SOURCE_OVER) !== SOURCE_OVER) return false;
  if (object.isType("Barcode", "QRCode", "ArUcoMarker")) return false;
  return true;
};

const clipCorners = (group: fabric.Group, clip: fabric.FabricObject): fabric.Point[] => {
  const matrix = clip.absolutePositioned
    ? clip.calcOwnMatrix()
    : fabric.util.multiplyTransformMatrices(group.calcTransformMatrix(), clip.calcOwnMatrix());
  const halfWidth = clip.width / 2;
  const halfHeight = clip.height / 2;
  return [
    new fabric.Point(-halfWidth, -halfHeight),
    new fabric.Point(halfWidth, -halfHeight),
    new fabric.Point(halfWidth, halfHeight),
    new fabric.Point(-halfWidth, halfHeight),
  ].map(point => point.transform(matrix));
};

/**
 * Describe the direct-draw clip for a safe group, or return undefined when the
 * group must keep Fabric's ordinary cached rendering.
 */
export const directPrintGroupClip = (group: fabric.FabricObject): DirectPrintClip | undefined => {
  if (!(group instanceof fabric.Group) || group instanceof fabric.ActiveSelection) return undefined;
  if (group.group) return undefined;
  if (!group.visible || group.opacity !== 1 || group.shadow) return undefined;
  if (group.backgroundColor) return undefined;
  if ((group.globalCompositeOperation ?? SOURCE_OVER) !== SOURCE_OVER) return undefined;
  const clip = group.clipPath;
  if (!opaqueRectClip(clip)) return undefined;
  const children = group.getObjects();
  if (children.length === 0 || !children.every(directLeafSafe)) return undefined;
  return { corners: clipCorners(group, clip) };
};

const finiteMatrix = (matrix: DOMMatrix): boolean =>
  [matrix.a, matrix.b, matrix.c, matrix.d, matrix.e, matrix.f].every(value => Number.isFinite(value));

/**
 * Replace one safe group's render with a direct draw under a device-space
 * frame clip. Coordinates are recomputed from the live context transform on
 * every call, so crops (`toCanvasElement`) and print offsets stay correct.
 */
export const installDirectPrintClip = (
  group: fabric.Group,
  clip: DirectPrintClip,
): void => {
  if (installed.has(group)) return;
  installed.add(group);
  const originalRender = group.render;
  group.render = function (this: fabric.Group, ctx: CanvasRenderingContext2D) {
    const clipPath = this.clipPath;
    if (
      !clipPath ||
      typeof ctx.getTransform !== "function" ||
      typeof ctx.setTransform !== "function" ||
      typeof ctx.beginPath !== "function" ||
      typeof ctx.clip !== "function"
    ) {
      return originalRender.call(this, ctx);
    }
    const matrix = ctx.getTransform();
    if (!matrix || !finiteMatrix(matrix)) return originalRender.call(this, ctx);
    const points = clip.corners.map(point => ({
      x: matrix.a * point.x + matrix.c * point.y + matrix.e,
      y: matrix.b * point.x + matrix.d * point.y + matrix.f,
    }));

    ctx.save();
    ctx.setTransform(1, 0, 0, 1, 0, 0);
    ctx.beginPath();
    ctx.moveTo(points[0].x, points[0].y);
    for (let index = 1; index < points.length; index += 1) {
      ctx.lineTo(points[index].x, points[index].y);
    }
    ctx.closePath();
    ctx.clip();
    ctx.setTransform(matrix.a, matrix.b, matrix.c, matrix.d, matrix.e, matrix.f);

    // The clip below belongs to the parent group, so the children must not
    // start their own caches while this direct draw is in progress.
    const caching: [fabric.FabricObject, boolean][] = [];
    const disableCaching = (node: fabric.FabricObject) => {
      caching.push([node, node.objectCaching]);
      node.objectCaching = false;
      if (node instanceof fabric.Group) node.getObjects().forEach(disableCaching);
    };
    disableCaching(this);
    this.clipPath = undefined;
    try {
      return originalRender.call(this, ctx);
    } finally {
      this.clipPath = clipPath;
      for (const [node, value] of caching) node.objectCaching = value;
      ctx.restore();
    }
  };
};

/** Install the print-only direct draw on every safe top-level group. */
export const prepareDirectPrintGroups = (canvas: fabric.StaticCanvas): number => {
  // The print scene is always a real canvas; a test seam can replace it with a
  // minimal host that never renders objects.
  if (typeof canvas?.getObjects !== "function") return 0;
  let prepared = 0;
  for (const object of canvas.getObjects()) {
    const clip = directPrintGroupClip(object);
    if (!clip) continue;
    installDirectPrintClip(object as fabric.Group, clip);
    prepared += 1;
  }
  return prepared;
};
