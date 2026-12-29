import * as fabric from "fabric";
import { curvedIntersectionBounds, diskOutsideMask, fullCurve, outsideMaskExtrema } from "./curved_clip_frame";
import { roundedStrokeCorners } from "./rounded_stroke_frame";
import { roundedRectBounds, type EdgeRange } from "./rounded_rect_frame";

type Frame = { width?: number; height?: number; x: number; y: number };
// The frame's original center in the current group plane. History snapshots
// carry the same immutable reference without adding fields to exported files.
const frames = new WeakMap<object, Frame>();

export function transferLegacyFrame(source: object, target: object) {
  const frame = frames.get(source);
  if (frame) frames.set(target, frame);
  return !!frame;
}

type Layer = { object: fabric.BaseFabricObject; matrix: fabric.TMat2D };
const { makeBoundingBoxFromPoints: bounds, multiplyTransformMatrices: compose, invertTransform: invert } = fabric.util;

function corners(width: number, height: number, matrix: fabric.TMat2D, left = -width / 2, top = -height / 2) {
  return [new fabric.Point(left, top), new fabric.Point(left + width, top),
    new fabric.Point(left + width, top + height), new fabric.Point(left, top + height)]
    .map(point => point.transform(matrix));
}

// Clip in the mask's own plane. Intersecting two scene-aligned bounding
// boxes loses both the orientation of the artwork and the cut edge.
function clipToRect(points: fabric.Point[], { object, matrix }: Layer) {
  const inverse = invert(matrix);
  let polygon = points.map(point => point.transform(inverse));
  for (const axis of ["x", "y"] as const) {
    const half = (axis === "x" ? object.width : object.height) / 2;
    for (const sign of [-1, 1]) {
      const output: fabric.Point[] = [];
      if (!polygon.length) return output;
      let previous = polygon[polygon.length - 1];
      for (const point of polygon) {
        const a = half - previous[axis] * sign;
        const b = half - point[axis] * sign;
        if ((a < 0) !== (b < 0)) output.push(previous.lerp(point, a / (a - b)));
        if (b >= 0) output.push(point);
        previous = point;
      }
      polygon = output;
    }
  }
  return polygon.map(point => point.transform(matrix));
}

const plainRect = (object: fabric.BaseFabricObject) => object instanceof fabric.Rect && !object.rx && !object.ry;
function painted(paint: fabric.BaseFabricObject["fill"]): boolean {
  if (!paint) return false;
  if (typeof paint === "string") return new fabric.Color(paint).getAlpha() > 0;
  if (paint instanceof fabric.Gradient) return paint.colorStops.some(stop => painted(stop.color));
  return true;
}

// Canvas ignores a nonpositive assignment; Fabric starts each stroke on a
// saved context with the Canvas 2D default miter limit.
const miterLimit = (shape: fabric.BaseFabricObject) => shape.strokeMiterLimit > 0 ? shape.strokeMiterLimit : 10;

// Project in the plane in which Fabric strokes the polyline. Its path is
// offset from the object's origin, and a miter may extend on just one side.
function polylineStroke(shape: fabric.Polyline) {
  const scale = shape.getObjectScaling();
  const openPath = !(shape instanceof fabric.Polygon);
  const vertices = fabric.util.projectStrokeOnPoints(shape.points, {
    scaleX: scale.x, scaleY: scale.y, skewX: 0, skewY: 0,
    strokeWidth: shape.strokeWidth, strokeUniform: shape.strokeUniform,
    strokeLineCap: shape.strokeLineCap, strokeLineJoin: shape.strokeLineJoin, strokeMiterLimit: miterLimit(shape),
  }, openPath).map(vertex => vertex.projectedPoint.subtract(shape.pathOffset));
  // For an open path reduced to one point, Fabric returns just the local
  // diagonal of its square cap. Either of the other corners can be an
  // extremum after the object's transform into the group plane.
  if (openPath && shape.strokeLineCap === "square" && vertices.length === 2) {
    const [a, b] = vertices;
    vertices.push(new fabric.Point(a.x, b.y), new fabric.Point(b.x, a.y));
  }
  return vertices;
}

function localPaintBox(shape: fabric.BaseFabricObject, stroke: number, projections?: fabric.Point[]): fabric.TBBox {
  const scale = stroke && shape.strokeUniform ? shape.getObjectScaling() : undefined;
  // A square dash cap can extend diagonally even between original vertices.
  const cap = shape.strokeDashArray?.length && shape.strokeLineCap === "square" ? Math.SQRT2 : 1;
  const width = shape.width + stroke * cap / (scale?.x ?? 1);
  const height = shape.height + stroke * cap / (scale?.y ?? 1);
  const box = { left: -width / 2, top: -height / 2, width, height };
  if (!projections?.length) return box;
  const extremities = bounds(projections);
  return bounds([new fabric.Point(box.left, box.top), new fabric.Point(-box.left, -box.top),
    new fabric.Point(extremities.left, extremities.top),
    new fabric.Point(extremities.left + extremities.width, extremities.top + extremities.height)]);
}

// The outline of a filled, bevelled rectangle is convex. Its diagonal cut
// also applies when a right-angle miter exceeds the configured limit.
function bevelledRect(shape: fabric.FabricObject, box: fabric.TBBox, matrix: fabric.TMat2D) {
  const x = shape.width / 2, y = shape.height / 2;
  const outerX = box.width / 2, outerY = box.height / 2;
  return [new fabric.Point(-x, -outerY), new fabric.Point(x, -outerY), new fabric.Point(outerX, -y), new fabric.Point(outerX, y),
    new fabric.Point(x, outerY), new fabric.Point(-x, outerY), new fabric.Point(-outerX, y), new fabric.Point(-outerX, -y)]
    .map(point => point.transform(matrix));
}

// A continuous rectangular stroke covers the bands along the four sides.
// Clip each band and join separately, so the empty interior stays empty.
function rectStrokeParts(shape: fabric.Rect, box: fabric.TBBox, matrix: fabric.TMat2D,
  add: (polygon: fabric.Point[], curve?: Layer) => void) {
  const x = shape.width / 2, y = shape.height / 2;
  const dx = box.width / 2 - x, dy = box.height / 2 - y;
  const rx = Math.min(shape.rx, x), ry = Math.min(shape.ry, y);
  for (const sign of [-1, 1]) {
    if (x > rx) add(corners(2 * (x - rx), 2 * dy, matrix, rx - x, sign * y - dy));
    if (y > ry) add(corners(2 * dx, 2 * (y - ry), matrix, sign * x - dx, ry - y));
  }
  if (rx || ry) return; // The curved stroke is measured in pen coordinates below.
  const round = shape.strokeLineJoin === "round";
  const bevel = shape.strokeLineJoin === "bevel" || miterLimit(shape) < Math.SQRT2;
  const disk = round ? new fabric.Circle({ radius: 1, strokeWidth: 0 }) : undefined;
  for (const sx of [-1, 1]) {
    for (const sy of [-1, 1]) {
      const join = compose(matrix, [sx * dx, 0, 0, sy * dy, sx * x, sy * y]);
      if (disk) {
        add(corners(2, 2, join), { object: disk, matrix: join });
      } else {
        const corner = corners(1, 1, join, 0, 0);
        if (bevel) corner.splice(2, 1);
        add(corner);
      }
    }
  }
}

// For curved, inverted or compound masks, use Fabric's own painting and
// clipping rules. Render the leaf separately: the group's old cache would
// already have cut off the very overflow we need to measure.
function paintedIntersection(leaf: Layer, leafBox: fabric.TBBox, masks: Layer[], area: fabric.TBBox, proof = false, fillOnly = false) {
  const scaleFor = (w: number, h: number) => Math.min(4, 1024 / Math.max(1, w, h));
  const surface = (width: number, height: number) => {
    const canvas = fabric.util.createCanvasElement();
    canvas.width = Math.max(1, Math.ceil(width));
    canvas.height = Math.max(1, Math.ceil(height));
    return canvas;
  };
  const region = [new fabric.Point(area.left, area.top), new fabric.Point(area.left + area.width, area.top),
    new fabric.Point(area.left + area.width, area.top + area.height), new fabric.Point(area.left, area.top + area.height)];
  const zoom = scaleFor(area.width, area.height);
  const canvas = surface(area.width * zoom, area.height * zoom);
  const ctx = canvas.getContext("2d", { willReadFrequently: true })!;
  function draw(layer: Layer, mask: boolean) {
    const { object, matrix } = layer;
    const box = mask ? localPaintBox(object, 0) : leafBox;
    const inverse = invert(matrix);
    const crop = bounds(region.map(point => point.transform(inverse)));
    const left = Math.max(box.left, crop.left), top = Math.max(box.top, crop.top);
    const w = Math.min(box.left + box.width, crop.left + crop.width) - left;
    const h = Math.min(box.top + box.height, crop.top + crop.height) - top;
    if (w <= 0 || h <= 0) return;
    const scale = Math.min(scaleFor(w, h), zoom * Math.max(Math.hypot(matrix[0], matrix[1]), Math.hypot(matrix[2], matrix[3])));
    if (!scale) return;
    const image = surface(w * scale + 2, h * scale + 2);
    const local = image.getContext("2d")!;
    const cx = 1 - left * scale, cy = 1 - top * scale;
    local.setTransform(scale, 0, 0, scale, cx, cy);
    object.drawObject(local, mask || fillOnly && layer === leaf, { width: image.width, height: image.height, zoomX: scale, zoomY: scale,
      cacheTranslationX: cx, cacheTranslationY: cy, parentClipPaths: [] });
    ctx.setTransform(zoom, 0, 0, zoom, -area.left * zoom, -area.top * zoom);
    ctx.transform(...matrix);
    ctx.drawImage(image, -cx / scale, -cy / scale, image.width / scale, image.height / scale);
  }
  draw(leaf, false);
  for (const mask of masks) {
    ctx.globalCompositeOperation = mask.object.inverted ? "destination-out" : "destination-in";
    draw(mask, true);
  }
  let pixels: ImageData;
  try {
    pixels = ctx.getImageData(0, 0, canvas.width, canvas.height);
  } catch (error) {
    // Some imported images can be drawn but the browser forbids reading their
    // pixels. Keep the possible painted interval selectable in this case.
    if (!(error instanceof DOMException) || error.name !== "SecurityError") throw error;
    if (proof) return;
    return [new fabric.Point(area.left, area.top), new fabric.Point(area.left + area.width, area.top + area.height)];
  }
  const { data } = pixels;
  let x0 = canvas.width, y0 = canvas.height, x1 = -1, y1 = -1;
  for (let y = 0; y < canvas.height; y++) {
    for (let x = 0; x < canvas.width; x++) {
      if (data[(y * canvas.width + x) * 4 + 3]) {
        x0 = Math.min(x0, x); y0 = Math.min(y0, y);
        x1 = Math.max(x1, x); y1 = Math.max(y1, y);
      }
    }
  }
  // An occupied pixel proves ink somewhere inside it. Its far edge alone
  // cannot prove a subpixel shortage in an already confirmed file frame.
  if (proof) {
    if (x1 <= x0 || y1 <= y0) return;
    x0++;
    y0++;
    x1--;
    y1--;
  }
  if (x1 >= 0) return [
    new fabric.Point(area.left + x0 / zoom, area.top + y0 / zoom),
    new fabric.Point(area.left + Math.min(area.width, (x1 + 1) / zoom), area.top + Math.min(area.height, (y1 + 1) / zoom)),
  ];
}

function hasArea(polygon: fabric.Point[]) {
  if (polygon.length < 3) return false;
  // A shared edge or corner has no paintable area. Work relative to the
  // first vertex so a large document translation does not cancel the area.
  const start = polygon[0];
  return polygon.slice(2).some((point, index) => {
    const a = polygon[index + 1].subtract(start), b = point.subtract(start);
    return Math.abs(a.x * b.y - a.y * b.x) > Number.EPSILON * 16 * Math.hypot(a.x, a.y) * Math.hypot(b.x, b.y);
  });
}

function shapeHasPaint(shape: fabric.FabricObject) {
  if (painted(shape.backgroundColor) || (shape.strokeWidth && painted(shape.stroke))) return true;
  if (shape instanceof fabric.Line) return false;
  if (shape instanceof fabric.FabricText) return painted(shape.fill) || painted(shape.textBackgroundColor) ||
    Object.values(shape.styles).some(line => Object.values(line).some(style =>
      painted(style.fill ?? null) || painted(style.stroke ?? null) || painted(style.textBackgroundColor ?? null)));
  if (shape instanceof fabric.Rect || shape instanceof fabric.Circle || shape instanceof fabric.Ellipse ||
    shape instanceof fabric.Polyline || shape instanceof fabric.Path || shape instanceof fabric.Triangle) return painted(shape.fill);
  return true;
}

function hasClippedContent(object: fabric.FabricObject): boolean {
  return !!object.clipPath || (object instanceof fabric.Group && object.getObjects().some(hasClippedContent));
}

function fitsFrame(box: fabric.TBBox, frame: Frame) {
  return (!frame.width || (box.left >= frame.x - frame.width / 2 && box.left + box.width <= frame.x + frame.width / 2)) &&
    (!frame.height || (box.top >= frame.y - frame.height / 2 && box.top + box.height <= frame.y + frame.height / 2));
}

function visibleBounds(group: fabric.Group, frame: Frame, { measure, member, savedOutline }: {
  measure?: (objects: fabric.FabricObject[]) => fabric.TBBox | undefined;
  member?: fabric.FabricObject;
  savedOutline?: boolean;
}) {
  const points: fabric.Point[] = [];
  const worldToGroup = invert(group.calcTransformMatrix());
  const poseDependent = member instanceof fabric.Group && member.strokeUniform && member.strokeWidth !== 0;
  function visit(object: fabric.FabricObject, matrix: fabric.TMat2D, ancestors: Layer[]) {
    if (!object.visible || !object.opacity) return;
    const clip = object.clipPath;
    if (poseDependent && clip?.absolutePositioned) return;
    const masks = clip ? [...ancestors, { object: clip, matrix: compose(clip.absolutePositioned ? worldToGroup : matrix, clip.calcOwnMatrix()) }] : ancestors;
    let shape: fabric.FabricObject = object;
    if (object instanceof fabric.Group) {
      const children = object === group && member ? [member] : object.getObjects();
      for (const child of children) visit(child, compose(matrix, child.calcOwnMatrix()), masks);
      if (object === group || !painted(object.backgroundColor)) return;
      shape = new fabric.Rect({ width: object.width, height: object.height, strokeWidth: 0, fill: object.backgroundColor });
    }
    if (!shapeHasPaint(shape)) return;
    if (shape instanceof fabric.Polyline && shape.strokeLineCap === "butt" && !painted(shape.backgroundColor) &&
      shape.points.every(point => point.x === shape.points[0].x && point.y === shape.points[0].y)) return;
    const variablePaint = [shape.fill, shape.stroke].some(paint => paint && typeof paint !== "string");
    const simpleMasks = masks.every(mask => plainRect(mask.object) && !mask.object.inverted && !mask.object.clipPath);
    // Intersect relative nested masks in the same group plane as the artwork.
    // For inversions, compound paths and nested world-space masks use Fabric's renderer.
    const proofMasks: Layer[] = [];
    const checkOutline = savedOutline && masks.length > 0 && shape instanceof fabric.Rect && painted(shape.stroke);
    const geometricMasks = (member || checkOutline) && masks.every(mask => {
      let layer = mask;
      for (;;) {
        const { object, matrix } = layer;
        if (object.inverted || !(plainRect(object) || fullCurve(object))) return false;
        proofMasks.push(layer);
        if (!object.clipPath) return true;
        if (object.clipPath.absolutePositioned) return false;
        layer = { object: object.clipPath, matrix: compose(matrix, object.clipPath.calcOwnMatrix()) };
      }
    });
    function clipPaint(polygon: fabric.Point[], fillCurve?: Layer) {
      const curves: Layer[] = fillCurve ? [fillCurve] : [];
      for (const mask of proofMasks) {
        if (plainRect(mask.object)) polygon = clipToRect(polygon, mask);
        else curves.push(mask);
      }
      return curves.length ? curvedIntersectionBounds(polygon, curves) : polygon;
    }
    if (geometricMasks && painted(shape.backgroundColor)) {
      // Fabric fills the entire local background rectangle, even when the
      // shape's regular fill is transparent or its corners are rounded.
      const area = shape._getNonTransformedDimensions();
      const background = clipPaint(corners(area.x, area.y, matrix));
      if (hasArea(background)) points.push(...background);
    }
    // Uniform stroke thickness in this plane changes when the outer group
    // is resized. Only the stable fill can establish the former local extent.
    const fillOnly = !!poseDependent && shape.strokeUniform && !!shape.strokeWidth && painted(shape.stroke);
    if (fillOnly && !(typeof shape.fill === "string" && painted(shape.fill))) return;
    const stroke = !fillOnly && painted(shape.stroke) ? shape.strokeWidth : 0;
    if (geometricMasks && fullCurve(shape) && typeof shape.fill === "string" && painted(shape.fill)) {
      const fill = clipPaint(corners(shape.width, shape.height, matrix), { object: shape, matrix });
      if (hasArea(fill)) points.push(...fill);
      if (!stroke) return;
    }
    const projections = stroke && shape instanceof fabric.Polyline ? polylineStroke(shape) : undefined;
    const rect = plainRect(shape);
    const solid = !variablePaint && !shape.strokeDashArray?.length;
    if (projections && !masks.length && solid && !painted(shape.backgroundColor) &&
      shape.strokeLineJoin !== "round" && shape.strokeLineCap !== "round") {
      // With solid straight segments the extreme painted coordinates are at
      // the projected joins or caps, even after rotation, mirroring or skew.
      for (const vertex of projections) points.push(vertex.transform(matrix));
      return;
    }
    if (measure && !masks.length && shape === object && !(shape instanceof fabric.FabricImage) && !variablePaint &&
      !projections && !(stroke && (shape.strokeUniform || rect))) {
      const box = measure([object]);
      if (box) points.push(new fabric.Point(box.left, box.top), new fabric.Point(box.left + box.width, box.top + box.height));
      return;
    }
    const box = localPaintBox(shape, stroke, projections);
    const singleHole = masks.length === 1 && masks[0].object.inverted && !masks[0].object.clipPath &&
      (plainRect(masks[0].object) || fullCurve(masks[0].object)) ? masks[0] : undefined;
    if ((geometricMasks || ((member || checkOutline) && singleHole)) && shape instanceof fabric.Rect &&
      stroke && solid && shape.width > 0 && shape.height > 0 &&
      (singleHole || !painted(shape.fill) || !rect || shape.strokeLineJoin === "round")) {
      function clippedPart(part: fabric.Point[], curve?: Layer) {
        let clipped: fabric.Point[];
        if (!singleHole) clipped = clipPaint(part, curve);
        else if (!curve) clipped = outsideMaskExtrema(part, singleHole);
        else clipped = diskOutsideMask(curve.matrix, singleHole);
        return hasArea(clipped) ? clipped : [];
      }
      const outline: fabric.Point[] = [];
      const add = (part: fabric.Point[], curve?: Layer) => outline.push(...clippedPart(part, curve));
      rectStrokeParts(shape, box, matrix, add);
      if (painted(shape.fill) && rect) add(corners(shape.width, shape.height, matrix));
      const complete = rect || roundedStrokeCorners(shape, box, matrix, clippedPart, outline);
      points.push(...outline);
      if (complete && !(singleHole && (painted(shape.backgroundColor) || !rect && painted(shape.fill)))) return;
    }
    const filledRect = rect && painted(shape.fill) && solid && !painted(shape.backgroundColor);
    const bevel = stroke && (shape.strokeLineJoin === "bevel" ||
      (shape.strokeLineJoin === "miter" && miterLimit(shape) < Math.SQRT2));
    let polygon = filledRect && bevel ? bevelledRect(shape, box, matrix) : corners(box.width, box.height, matrix, box.left, box.top);
    const exactPaint = filledRect && (!stroke || shape.strokeLineJoin !== "round");
    if (exactPaint && geometricMasks) polygon = clipPaint(polygon);
    else {
      for (const mask of masks) if (!mask.object.inverted) polygon = clipToRect(polygon, mask);
    }
    if (!hasArea(polygon)) return;
    const area = bounds(polygon);
    const simple = exactPaint && (simpleMasks || geometricMasks);
    if (simple || fitsFrame(area, frame)) points.push(...polygon);
    else {
      // The leaf renderer applies its own clip, including nested clips.
      const paintedPoints = paintedIntersection({ object: shape, matrix }, box, shape === object ? ancestors : masks, area, !!member, fillOnly);
      if (paintedPoints) points.push(...paintedPoints);
    }
  }
  visit(group, fabric.iMatrix, []);
  if (points.length) return bounds(points);
}

// Missing axes fit the layout strategy. Each authored axis keeps its original
// interval, extending just the side that the current content actually crosses.
function restoredAxis(saved: number | undefined, anchor: number, box: fabric.TBBox | undefined, axis: "x" | "y", margin: number) {
  const size = (axis === "x" ? box?.width : box?.height) ?? 0;
  const start = (axis === "x" ? box?.left : box?.top) ?? 0;
  if (!saved) return { size, shift: start + size / 2 };
  const low = anchor - saved / 2, high = anchor + saved / 2;
  if (!box || (start >= low - margin && start + size <= high + margin)) return { size: saved, shift: anchor };
  const min = Math.min(low, start), max = Math.max(high, start + size);
  return { size: max - min, shift: (min + max) / 2 };
}

type Snapshot = { width?: number; height?: number };
export type MarkerPrecision = "exact" | "rounded" | "rounded-size";
type MarkerGeometry = (child: fabric.FabricObject, index: number) => { precision: MarkerPrecision; retagged: boolean } | undefined;

// When a selection is grouped, Fabric fits the children before the new
// group has a transform. A later group resize preserves that local frame:
// an unscaled stroke contributes its original width in this plane.
function initialGroupFrame(
  group: fabric.Group, frame: Snapshot, markerGeometry: MarkerGeometry, mayHaveRoundedFrame: boolean,
) {
  if (!frame.width || !frame.height || !(group.layoutManager.strategy instanceof fabric.FitContentLayout)) return;
  const points: fabric.Point[] = [];
  const ranges: EdgeRange[] = [];
  let width = frame.width, height = frame.height;
  // F01 rounded the group itself, even around a full-precision scaled marker.
  // A unit-scale transform marker in an unmarked frame identifies a later writer.
  const outside = (lower: number, saved: number) =>
    !(mayHaveRoundedFrame && fabric.util.toFixed(lower, fabric.config.NUM_FRACTION_DIGITS) === saved) &&
    lower - saved > 32 * Number.EPSILON * Math.max(1, saved, lower);
  for (const [index, child] of group.getObjects().entries()) {
    // Exact-bounds polylines already include the stroke in their dimensions.
    const stroke = child instanceof fabric.Polyline && child.exactBoundingBox ? 0 : child.strokeWidth;
    const scaledStroke = child.strokeUniform ? 0 : stroke;
    const size = fabric.util.sizeAfterTransform(child.width + scaledStroke, child.height + scaledStroke, child.calcOwnMatrix());
    const half = size.scalarAdd(child.strokeUniform ? stroke : 0).scalarDivide(2);
    const center = child.getRelativeCenterPoint();
    const low = center.subtract(half), high = center.add(half);
    points.push(low, high);
    const geometry = markerGeometry(child, index);
    const bounded = geometry?.precision === "rounded" || geometry?.precision === "rounded-size";
    const exactTransform = geometry?.precision === "rounded-size";
    const rounded = child instanceof fabric.Rect || bounded ? roundedRectBounds(child, true, {initialLayout: true, exactTransform}) : undefined;
    ranges.push(rounded ?? { left: [low.x, low.x], right: [high.x, high.x], top: [low.y, low.y], bottom: [high.y, high.y] });
    if (!child.visible || !child.opacity) continue;
    // A tag added to a rounded F01 unit marker can explain an F01-rounded
    // parent dimension. A later missing-axis fit is checked separately.
    const exactAt = (saved: number) => geometry?.precision === "exact" || (geometry?.retagged &&
      (!mayHaveRoundedFrame || fabric.util.toFixed(saved, fabric.config.NUM_FRACTION_DIGITS) !== saved));
    const rect = child instanceof fabric.Rect ? child : undefined;
    const background = !!rect && painted(rect.backgroundColor);
    const solidStroke = !!rect && typeof rect.stroke === "string" && painted(rect.stroke) && !rect.strokeDashArray?.length;
    const fill = !!rect && typeof rect.fill === "string" && painted(rect.fill);
    if (!geometry && !(rect && (solidStroke || fill || background))) continue;
    // A uniform stroke can have been fitted at another scene scale. Its
    // scale-dependent extension alone cannot disprove the confirmed frame.
    const footprint = geometry || solidStroke ? size :
      fabric.util.sizeAfterTransform(child.width, child.height, child.calcOwnMatrix());
    const nominalWidth = 2 * Math.abs(center.x) + footprint.x;
    const nominalHeight = 2 * Math.abs(center.y) + footprint.y;
    const squareStroke = solidStroke && rect.strokeLineJoin === "miter" && miterLimit(rect) >= Math.SQRT2;
    const sideCenters = !!rect && (!plainRect(rect) || (solidStroke && !squareStroke));
    const edges = bounded ? roundedRectBounds(child, true, {exactTransform}) :
      rect && roundedRectBounds(rect, solidStroke, {sideCenters: sideCenters && (!background || solidStroke)});
    const minWidth = exactAt(frame.width) ? nominalWidth : edges && 2 * Math.max(-edges.left[1], edges.right[0]);
    const minHeight = exactAt(frame.height) ? nominalHeight : edges && 2 * Math.max(-edges.top[1], edges.bottom[0]);
    const shortX = minWidth !== undefined && outside(minWidth, frame.width);
    const shortY = minHeight !== undefined && outside(minHeight, frame.height);
    if (!shortX && !shortY) continue;

    // A mask can hide the part of a child that exceeds the saved frame.
    // A subgroup with uniform stroke could also have been fitted in a
    // different parent pose. Its empty layout box cannot prove ink overflow.
    let reachX = nominalWidth, reachY = nominalHeight;
    if (group.clipPath || hasClippedContent(child) || (child instanceof fabric.Group && child.strokeUniform && stroke)) {
      const ink = visibleBounds(group, { ...frame, x: 0, y: 0 }, { member: child });
      if (!ink) continue;
      reachX = Math.min(reachX, 2 * Math.max(-ink.left, ink.left + ink.width));
      reachY = Math.min(reachY, 2 * Math.max(-ink.top, ink.top + ink.height));
    }
    if (shortX && outside(reachX, frame.width)) width = Math.max(width, reachX);
    if (shortY && outside(reachY, frame.height)) height = Math.max(height, reachY);
  }
  if (!points.length) return;
  const box = bounds(points);
  // Ordinary child dimensions and transforms could be rounded in F02.
  const precision = 10 ** -fabric.config.NUM_FRACTION_DIGITS;
  const matches = (start: number, size: number, saved: number) => {
    const tolerance = precision * Math.max(1, size);
    return Math.abs(start + saved / 2) <= tolerance && Math.abs(start + size - saved / 2) <= tolerance;
  };
  // A large object at a small scale can lose more than the nominal group
  // tolerance on export. Test the stored edges against the actual field ranges.
  const possible = (side: keyof EdgeRange, value: number, minimum: boolean) => {
    const extremum = minimum ? Math.min : Math.max;
    let low = minimum ? Infinity : -Infinity, high = low;
    for (const range of ranges) {
      low = extremum(low, range[side][0]);
      high = extremum(high, range[side][1]);
    }
    const noise = 32 * Number.EPSILON * Math.max(1, Math.abs(value));
    return value >= low - noise && value <= high + noise;
  };
  const matchesX = matches(box.left, box.width, frame.width) ||
    (possible("left", -frame.width / 2, true) && possible("right", frame.width / 2, false));
  const matchesY = matches(box.top, box.height, frame.height) ||
    (possible("top", -frame.height / 2, true) && possible("bottom", frame.height / 2, false));
  return { width, height, matchesX, matchesY };
}

// Restore a provable size about the saved origin before converting between
// local and parent coordinates. A separate legacy refit may still be needed
// on an unmatched axis, for instance for a projecting uniform stroke.
export function restoreFileGroupFrame(
  group: fabric.Group, snapshot: Snapshot & { labelDeskArUcoFrame?: true },
  markerGeometry: MarkerGeometry | undefined, mayHaveRoundedFrame: boolean,
) {
  const fit = markerGeometry && initialGroupFrame(group, group, markerGeometry, mayHaveRoundedFrame);
  if (fit && snapshot.labelDeskArUcoFrame) {
    // F03 could save the same marked file by normally fitting a missing axis.
    // Replay that layout in its saved coordinate system before overriding it.
    for (const axis of ["width", "height"] as const) {
      if (fit[axis] === group[axis]) continue;
      const predicted = measureLegacyFrame(group, {
        width: group.width, height: group.height, [axis]: undefined, x: 0, y: 0,
      });
      const edge = axis === "width" ? predicted.x : predicted.y;
      const noise = 32 * Number.EPSILON * Math.max(1, group[axis]);
      if (Math.abs(edge.size - group[axis]) <= noise && Math.abs(edge.shift) <= noise) fit[axis] = group[axis];
    }
  }
  const resized = !!fit && (fit.width !== group.width || fit.height !== group.height);
  if (fit && resized) {
    group.set({ width: fit.width, height: fit.height });
    group.setCoords();
  }
  const legacyFrame = !snapshot.labelDeskArUcoFrame && !(fit?.matchesX && fit.matchesY) &&
    restoreGroupFrame(group, fit ?? snapshot, false, true, fit);
  // Fabric can retain the old subpixel offset when bitmap dimensions round
  // to the same integers after correcting a small shortage.
  if (markerGeometry && (legacyFrame || resized)) group._removeCacheCanvas();
  return { legacyFrame, redraw: legacyFrame || resized };
}

export function hasLegacyFrame(object: object) {
  return frames.has(object);
}

function measureLegacyFrame(group: fabric.Group, frame: Frame, checkSavedFrame = false,
  fit?: { matchesX: boolean; matchesY: boolean }) {
  const strategy = new fabric.FitContentLayout();
  function measure(objects: fabric.FabricObject[]) {
    const fit = strategy.calcBoundingBox(objects, {
      type: "initialization", target: group, targets: objects, strategy, bubbles: false,
      stopPropagation() { this.bubbles = false; },
    });
    if (!fit) return;
    const { center, size } = fit;
    return { left: center.x - size.x / 2, top: center.y - size.y / 2, width: size.x, height: size.y };
  }
  let fitted: fabric.TBBox | undefined;
  if (!frame.width || !frame.height) {
    const clip = group.clipPath;
    if (group.layoutManager.strategy instanceof fabric.ClipPathLayout && clip && !clip.inverted) {
      fitted = clip.absolutePositioned ? bounds(corners(clip.width + clip.strokeWidth, clip.height + clip.strokeWidth,
        compose(invert(group.calcTransformMatrix()), clip.calcOwnMatrix()))) : measure([clip as fabric.FabricObject]);
    } else fitted = measure(group.getObjects());
  }
  // A fit computed by Fabric can itself omit a projecting join. Use each
  // fitted interval as the starting frame for its missing axis as well.
  const base = {
    width: frame.width || fitted?.width, x: !frame.width && fitted ? fitted.left + fitted.width / 2 : frame.x,
    height: frame.height || fitted?.height, y: !frame.height && fitted ? fitted.top + fitted.height / 2 : frame.y,
  };
  // Rechecking unmatched axes of a saved marker group must use the same
  // outline as the initial proof. Keep historical missing-axis fitting intact.
  const visible = visibleBounds(group, base, { measure, savedOutline: checkSavedFrame && !!fit });
  const margin = checkSavedFrame && visible ? 10 ** -fabric.config.NUM_FRACTION_DIGITS *
    Math.max(1, visible.width, visible.height, Math.abs(visible.left), Math.abs(visible.top)) : 0;
  const x = restoredAxis(base.width, base.x, fit?.matchesX ? undefined : visible, "x", margin);
  const y = restoredAxis(base.height, base.y, fit?.matchesY ? undefined : visible, "y", margin);
  return { x, y };
}

export function restoreGroupFrame(group: fabric.Group, node: Snapshot, retain: boolean, checkSavedFrame = false,
  fit?: { matchesX: boolean; matchesY: boolean }): boolean {
  const frame = frames.get(node) ?? frames.get(group) ?? { width: node.width, height: node.height, x: 0, y: 0 };
  const { x, y } = measureLegacyFrame(group, frame, checkSavedFrame, fit);
  if (retain) frames.set(group, { ...frame, x: frame.x - x.shift, y: frame.y - y.shift });
  if (x.size === group.width && y.size === group.height && !x.shift && !y.shift) return false;
  const center = new fabric.Point(x.shift, y.shift).transform(group.calcOwnMatrix());
  group.set({ width: x.size, height: y.size });
  group.setPositionByOrigin(center, "center", "center");
  const translate = (object: fabric.BaseFabricObject) => {
    object.set({ left: object.left - x.shift, top: object.top - y.shift });
    object.setCoords();
  };
  group.getObjects().forEach(translate);
  if (group.clipPath && !group.clipPath.absolutePositioned) translate(group.clipPath);
  group.setCoords();
  return true;
}
