import * as fabric from "fabric";
import type { CustomCanvas } from "$/fabric-object/custom_canvas";
import { MAX_LABEL_DIMENSION } from "./import_safety";

type ClosedShape = fabric.Rect | fabric.Circle | fabric.Ellipse;
export type VectorShape = ClosedShape | fabric.Line | fabric.Polyline;

export function isVectorShape(object: fabric.FabricObject | null): object is VectorShape {
  return object instanceof fabric.Rect || object instanceof fabric.Circle || object instanceof fabric.Ellipse ||
    object instanceof fabric.Line || (object instanceof fabric.Polyline && !(object instanceof fabric.Polygon));
}

// Fabric stores lengths in the pen's coordinate system. Keep the requested
// paper values separately only when the user authors a dash in the editor.
type DashedShape = VectorShape & { labelDeskDash?: number[] };
export const minDash = 2;
const validDash = (pair: unknown): pair is number[] =>
  Array.isArray(pair) && pair.length === 2 &&
  pair.every(n => Number.isFinite(n) && n >= minDash && n <= MAX_LABEL_DIMENSION);

export function editableDash(shape: DashedShape) {
  const pattern = shape.strokeDashArray;
  if (!Array.isArray(pattern) || pattern.length !== 2 || !pattern.every(Number.isFinite)) return null;
  if (validDash(shape.labelDeskDash)) return shape.labelDeskDash;
  // Read an existing SVG pattern in the same units without rewriting it.
  const scales = dashScales(shape);
  const pair = [pattern[0] * scales.length, (pattern[1] - capExtension(shape)) * scales.gap];
  return validDash(pair) ? pair : null;
}

// Square and round ends each extend half a pen into the blank interval.
const capExtension = (shape: VectorShape) => shape.strokeLineCap === "butt" ? 0 : shape.strokeWidth;

function directionalScale(shape: VectorShape, dx: number, dy: number) {
  const [a, b, c, d] = shape.calcTransformMatrix();
  return Math.hypot(a * dx + c * dy, b * dx + d * dy) / Math.hypot(dx, dy);
}

type PaperExtent = { paper: number; local: number; scale: number };

// Choose a direction when authoring or resizing. Rounded transforms cannot
// reliably reproduce this choice on load; the saved native pattern can.
function samePaperExtent(a: PaperExtent, b: PaperExtent) {
  const half = (10 ** -fabric.config.NUM_FRACTION_DIGITS) / 2;
  const uncertainty = (a.local + a.scale + b.local + b.scale) * half;
  return Math.abs(a.paper - b.paper) <= uncertainty;
}

// On a tie prefer the larger scale: its shorter local solid run is the safer
// choice for a non-uniformly stretched outline.
const longerExtent = (a: PaperExtent, b: PaperExtent) =>
  samePaperExtent(a, b) ? b.scale > a.scale ? b : a : b.paper > a.paper ? b : a;

// Candidate edge or segment directions for a dash, keeping gap at the more
// compressed positive scale.
function dashDirections(shape: VectorShape) {
  if (shape instanceof fabric.Polyline) {
    const extents: PaperExtent[] = [];
    for (let i = 1; i < shape.points.length; i++) {
      const p = shape.points[i - 1], q = shape.points[i];
      const dx = q.x - p.x, dy = q.y - p.y;
      const local = Math.hypot(dx, dy);
      if (!local) continue;
      const scale = directionalScale(shape, dx, dy);
      if (scale > 0) extents.push({ paper: local * scale, local, scale });
    }
    if (extents.length) {
      return { extents, gap: Math.min(...extents.map(extent => extent.scale)) };
    }
  }
  const scaleX = directionalScale(shape, 1, 0), scaleY = directionalScale(shape, 0, 1);
  const positive = [scaleX, scaleY].filter(scale => scale > 0);
  if (!positive.length) return { extents: [], gap: 0 };
  const gap = Math.min(...positive);
  const localX = shape instanceof fabric.Rect ? shape.width
    : shape instanceof fabric.Circle ? shape.radius
    : shape instanceof fabric.Ellipse ? shape.rx : 0;
  const localY = shape instanceof fabric.Rect ? shape.height
    : shape instanceof fabric.Circle ? shape.radius
    : shape instanceof fabric.Ellipse ? shape.ry : 0;
  const x = { paper: localX * scaleX, local: localX, scale: scaleX };
  const y = { paper: localY * scaleY, local: localY, scale: scaleY };
  return { extents: [x, y].filter(extent => extent.paper > 0), gap };
}

function dashScales(shape: VectorShape, authoredScale?: number) {
  // Fabric cancels object scaling before stroking a uniform pen.
  if (shape.strokeUniform) return { length: 1, gap: 1 };
  // Style edits use the direction encoded by the saved run. Geometry edits
  // omit authoredScale and choose a direction for the new dimensions.
  const choose = authoredScale === undefined ? longerExtent : (a: PaperExtent, b: PaperExtent) =>
    Math.abs(a.scale - authoredScale) <= Math.abs(b.scale - authoredScale) ? a : b;
  const { extents, gap } = dashDirections(shape);
  if (!(gap > 0)) return { length: 0, gap: 0 };
  if (!extents.length) return { length: gap, gap };
  return { length: extents.reduce(choose).scale, gap };
}

// A saved run direction is authoritative only when two paper extents are
// tied within transform rounding. Otherwise a fit switch to the larger axis
// is temporary and must not become the direction for later style edits.
function keepsSavedDirection(shape: VectorShape, authoredScale: number) {
  const { extents } = dashDirections(shape);
  if (extents.length < 2) return false;
  const chosen = extents.reduce(longerExtent);
  const saved = extents.reduce((a, b) =>
    Math.abs(a.scale - authoredScale) <= Math.abs(b.scale - authoredScale) ? a : b);
  const half = (10 ** -fabric.config.NUM_FRACTION_DIGITS) / 2;
  const uncertainty = 2 * (chosen.local + chosen.scale + saved.local + saved.scale) * half;
  return Math.abs(chosen.paper - saved.paper) <= uncertainty;
}

// Migration guard for legacy saved arrays: bound the outline from above so a
// run that covers it cannot leave a gap. Editing uses the tighter lower bound
// below instead of widening what loads are allowed to rewrite.
function coversOutline(shape: VectorShape, run: number) {
  if (shape.strokeUniform || shape.strokeDashOffset !== 0 ||
      shape instanceof fabric.Line || shape instanceof fabric.Polyline) return false;
  const { width, height } = shape;
  if (!(width > 0 && height > 0)) return false;
  if (shape instanceof fabric.Rect) {
    // Bound Fabric's four cubic corners by their control polygons. Replacing
    // the two inner legs at each corner with their diagonal shortens the box.
    const rx = Math.min(shape.rx, width / 2), ry = Math.min(shape.ry, height / 2);
    const handle = 4 / 3 * (Math.SQRT2 - 1);
    const cut = (1 - handle) * (rx + ry - Math.hypot(rx, ry));
    return run >= 2 * (width + height) - 4 * cut;
  }
  // RMS radius gives an upper bound for the circumference of an ellipse.
  return run >= Math.PI * Math.hypot(width, height) / Math.SQRT2;
}

// Lower bound for the path Fabric draws, including rounded rectangle corners.
// Used to keep a long solid run from swallowing the blank interval.
function outlineLength(shape: VectorShape) {
  if (shape.strokeUniform || shape.strokeDashOffset !== 0 ||
      shape instanceof fabric.Line || shape instanceof fabric.Polyline) return 0;
  const { width, height } = shape;
  if (!(width > 0 && height > 0)) return 0;
  if (shape instanceof fabric.Rect) {
    const rx = Math.max(0, Math.min(shape.rx, width / 2));
    const ry = Math.max(0, Math.min(shape.ry, height / 2));
    // Straight sides plus four elliptical corners of at least
    // (pi/4)(rx + ry) each, from RMS >= AM.
    return 2 * (width + height) - (4 - Math.PI) * (rx + ry);
  }
  if (shape instanceof fabric.Circle) return 2 * Math.PI * Math.max(0, shape.radius);
  return Math.PI * (Math.max(0, shape.rx) + Math.max(0, shape.ry));
}

function dashPattern(shape: VectorShape, dash: number[], authoredScale?: number) {
  const scales = dashScales(shape, authoredScale);
  if (!(scales.length > 0 && scales.gap > 0)) return null;
  const cap = capExtension(shape);
  const requestedGap = dash[1] / scales.gap;
  const gap = requestedGap + cap;
  let run = dash[0] / scales.length;
  const outline = outlineLength(shape);
  // On a closed outline the first run starts at the path seam. Blank space
  // remains only after both end caps, and a long gap may overflow the outline
  // naturally. Require that net clearance to cover the shorter of the run and
  // the requested gap; otherwise shorten the run on the larger axis, keeping
  // a short run on its authored direction when it already has room.
  if (outline > 0) {
    const clearance = outline - run - cap;
    const needed = Math.min(run, requestedGap);
    if (clearance < needed) {
      const larger = Math.max(directionalScale(shape, 1, 0), directionalScale(shape, 0, 1));
      if (larger > scales.length) run = dash[0] / larger;
    }
  }
  return [run, gap];
}

export function refreshDash(object: fabric.FabricObject) {
  if (object instanceof fabric.Group) {
    object.getObjects().forEach(refreshDash);
    return;
  }
  if (!isVectorShape(object)) return;
  const dash = (object as DashedShape).labelDeskDash;
  if (!validDash(dash)) return;
  const pattern = dashPattern(object, dash);
  if (!pattern) return;
  if (object.strokeDashArray?.[0] !== pattern[0] || object.strokeDashArray?.[1] !== pattern[1]) {
    object.set("strokeDashArray", pattern);
  }
}

// Fabric serializes the native dash array at full precision. Disagreement with
// a freshly computed pattern is not evidence of a broken document. Migrate
// only an editor-authored outline whose first run swallows the whole path.
export function restoreDash(object: fabric.FabricObject) {
  if (object instanceof fabric.Group) {
    object.getObjects().forEach(restoreDash);
    return;
  }
  if (!isVectorShape(object)) return;
  const dash = (object as DashedShape).labelDeskDash;
  if (!validDash(dash)) return;
  const saved = object.strokeDashArray;
  if (Array.isArray(saved) && saved.length > 2) return;
  if (!Array.isArray(saved) || saved.length !== 2 || !saved.every(n => Number.isFinite(n) && n > 0)) {
    refreshDash(object);
    return;
  }
  if (!coversOutline(object, saved[0])) return;
  const repaired = dashPattern(object, dash);
  if (repaired && !coversOutline(object, repaired[0])) object.set("strokeDashArray", repaired);
}

export function setShapeDash(shape: DashedShape, dash: number[] | null) {
  if (dash) {
    const previous = shape.labelDeskDash;
    const saved = shape.strokeDashArray;
    const derivedScale = validDash(previous) && saved?.length === 2 && saved[0] > 0
      ? previous[0] / saved[0] : undefined;
    const authoredScale = derivedScale !== undefined && keepsSavedDirection(shape, derivedScale)
      ? derivedScale : undefined;
    const pattern = dashPattern(shape, dash, authoredScale);
    shape.labelDeskDash = dash;
    if (pattern) shape.set("strokeDashArray", pattern);
  } else {
    delete shape.labelDeskDash;
    shape.set("strokeDashArray", null);
  }
}

export const shapeColors = ["black", "white", "red", "transparent"] as const;
export type ShapeColor = (typeof shapeColors)[number];

export function selectedPaint(paint: VectorShape["fill"]): ShapeColor | "" {
  if (!paint) return "transparent";
  if (typeof paint !== "string") return "";
  const color = new fabric.Color(paint);
  if (color.isUnrecognised) return "";
  if (color.getAlpha() === 0) return "transparent";
  if (color.getAlpha() !== 1) return "";
  switch (color.toHex()) {
    case "000000": return "black";
    case "FFFFFF": return "white";
    case "FF0000": return "red";
    default: return "";
  }
}

// A uniform pen stays the same width when the geometry scales. Subtract it
// from both extents before computing the scale; a horizontal line has no
// scalable height, so fitting it uses its length.
function extentFactor(current: number, target: number, pen: number) {
  return current > pen && target > pen ? (target - pen) / (current - pen) : undefined;
}

export function resizeShape(shape: VectorShape, axis: "w" | "h", target: number, proportional: boolean) {
  const width = shape.getScaledWidth();
  const height = shape.getScaledHeight();
  const pen = shape.strokeUniform ? shape.strokeWidth : 0;
  const current = axis === "w" ? width : height;
  if (!extentFactor(current, target, pen)) return;
  const ratio = target / current;
  const x = extentFactor(width, width * ratio, pen);
  const y = extentFactor(height, height * ratio, pen);
  if ((proportional || axis === "w") && x !== undefined) shape.set("scaleX", shape.scaleX * x);
  if ((proportional || axis === "h") && y !== undefined) shape.set("scaleY", shape.scaleY * y);
  shape.setCoords();
}

// Project the silhouette on a paper axis. A rounded rectangle is the sum of
// its straight-sided core and an ellipse; a circle has no straight sides.
function closedShapeProjection(shape: ClosedShape) {
  const rx = shape instanceof fabric.Circle ? shape.radius : Math.min(shape.rx, shape.width / 2);
  const ry = shape instanceof fabric.Circle ? shape.radius : Math.min(shape.ry, shape.height / 2);
  const stroke = selectedPaint(shape.stroke) === "transparent" ? 0 : shape.strokeWidth;

  function body(u: number, v: number) {
    return Math.abs(u) * (shape.width - 2 * rx) + Math.abs(v) * (shape.height - 2 * ry)
      + 2 * Math.hypot(u * rx, v * ry);
  }
  function pen(u: number, v: number) {
    const x = Math.abs(u), y = Math.abs(v);
    if (!rx && !ry && shape.strokeLineJoin !== "round") {
      const miter = shape.strokeLineJoin === "miter" && shape.strokeMiterLimit >= Math.SQRT2;
      return stroke * (miter ? x + y : Math.max(x, y));
    }
    return stroke * Math.hypot(x, y);
  }
  return { body, pen };
}

function fitClosedShape(shape: ClosedShape, width: number, height: number,
  mode: "stretch" | "contain" | "cover") {
  const [a, b, c, d] = shape.calcOwnMatrix();
  const { body, pen } = closedShapeProjection(shape);
  const bodyWidth = body(a, c), bodyHeight = body(b, d);
  if (!bodyWidth || !bodyHeight) return;
  // Fabric paints a uniform pen with the object's two scales divided out.
  const fixedWidth = shape.strokeUniform ? pen(a / shape.scaleX, c / shape.scaleY) : 0;
  const fixedHeight = shape.strokeUniform ? pen(b / shape.scaleX, d / shape.scaleY) : 0;
  const sx = (width - fixedWidth) / (shape.strokeUniform ? bodyWidth : bodyWidth + pen(a, c));
  const sy = (height - fixedHeight) / (shape.strokeUniform ? bodyHeight : bodyHeight + pen(b, d));
  if (mode !== "stretch" || Math.abs(sx - sy) < 1e-10) {
    const factor = mode === "cover" ? Math.max(sx, sy) : Math.min(sx, sy);
    if (factor > 0) shape.set({ scaleX: shape.scaleX * factor, scaleY: shape.scaleY * factor });
    return;
  }
  if (!fixedWidth || (!b && !c)) {
    if (sx > 0 && sy > 0) fabric.util.addTransformToObject(shape, [sx, 0, 0, sy, 0, 0]);
    return;
  }

  // Under a paper-axis stretch, Fabric decomposes the result before drawing
  // a uniform stroke. Its new projected width depends on the stretch ratio,
  // but stays fixed under further proportional scaling. Find the ratio at
  // which both axes need the same final magnification.
  const determinant = Math.abs(a * d - b * c);
  let low = 0, high = 1;
  let scaleX = 0, scaleY = 0;
  for (let i = 0; i < 40; i++) {
    const x = (low + high) / 2, y = 1 - x;
    const fabricX = Math.hypot(x * a, y * b);
    const fabricY = x * y * determinant / fabricX;
    const fixedWidth = pen(x * a / fabricX, x * c / fabricY);
    const fixedHeight = pen(y * b / fabricX, y * d / fabricY);
    const fitX = (width - fixedWidth) / bodyWidth;
    const fitY = (height - fixedHeight) / bodyHeight;
    if (fitX > 0 && fitY > 0) {
      scaleX = fitX;
      scaleY = fitY;
      if (Math.abs(x * fitY / y - fitX) * bodyWidth < 0.0001) break;
    }
    if (y * fitX > x * fitY) low = x;
    else high = x;
  }
  if (scaleX > 0 && scaleY > 0) fabric.util.addTransformToObject(shape, [scaleX, 0, 0, scaleY, 0, 0]);
}

export function fitShape(canvas: CustomCanvas, shape: VectorShape, mode: "stretch" | "contain" | "cover") {
  const area = canvas.getObjectCenterBounds(shape);
  if (area.width <= 0 || area.height <= 0) return;
  if (shape instanceof fabric.Rect || shape instanceof fabric.Circle || shape instanceof fabric.Ellipse) {
    fitClosedShape(shape, area.width, area.height, mode);
    canvas.centerObjectInBounds(shape, area);
    return;
  }
  const bounds = shape.getBoundingRect();
  const radians = fabric.util.degreesToRadians(shape.angle);
  const pen = shape.strokeUniform ? shape.strokeWidth * (Math.abs(Math.cos(radians)) + Math.abs(Math.sin(radians))) : 0;
  const x = extentFactor(bounds.width, area.width, pen);
  const y = extentFactor(bounds.height, area.height, pen);
  if (x === undefined && y === undefined) return;
  const sx = x ?? y!;
  const sy = y ?? x!;
  if (mode === "stretch" && sx !== sy) {
    fabric.util.addTransformToObject(shape, [sx, 0, 0, sy, 0, 0]);
  } else {
    const factor = mode === "cover" ? Math.max(sx, sy) : Math.min(sx, sy);
    shape.set({ scaleX: shape.scaleX * factor, scaleY: shape.scaleY * factor });
  }
  canvas.centerObjectInBounds(shape, area);
}
