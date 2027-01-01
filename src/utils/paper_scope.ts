import * as fabric from "fabric";
import { paperRadius } from "./preprint";
import { TextboxExt } from "$/fabric-object/textbox-ext";
import type { FabricJson, LabelProps } from "$/types";
import { effectiveTailLength, resolvedTailPosition } from "$/utils/label_geometry";
import { PDF_PAGE_PROPERTY, parsePdfPageMeta } from "$/utils/pdf_output";

export type PaperRegion = {
  left: number;
  top: number;
  width: number;
  height: number;
  /** 0 is a rectangle; a circle is a square with radius half its side. */
  radius: number;
};

export type PaperRelation = "inside" | "outside" | "partial";

type PaperPoint = { x: number; y: number };
type PaperMatrix = fabric.TMat2D;
type RectBox = { left: number; top: number; width: number; height: number };

type RoundedComponent = RectBox & { radius: number };
type CircleComponent = {
  kind: "circle";
  cx: number;
  cy: number;
  r: number;
  rect: RectBox;
};
type RegionComponent = RoundedComponent & { kind: "region" };

type PaperModel =
  | { kind: "empty" }
  | { kind: "circle"; circle: CircleComponent; region: PaperRegion | null; width: number; height: number }
  | {
      kind: "regions";
      regions: PaperRegion[];
      components: RegionComponent[];
      splitAxis: "vertical" | "horizontal" | "none";
      bounds: RectBox;
      width: number;
      height: number;
    };

// The original renderer folds any stored count. Cap the emitted/enumerated
// segments so a corrupt or huge splitParts can never allocate unbounded lists.
const MAX_PAPER_REGIONS = 512;
const PAPER_RADIUS_SIDES = 64;
const INFLATE_SIDES = 12;

const finite = (value: unknown): value is number =>
  typeof value === "number" && Number.isFinite(value);

const isRecord = (value: unknown): value is Record<string, unknown> =>
  value !== null && typeof value === "object" && !Array.isArray(value);

const hasOwn = (value: object, key: string): boolean =>
  Object.prototype.hasOwnProperty.call(value, key);

const clamp = (value: number, low: number, high: number): number =>
  Math.min(high, Math.max(low, value));

const distance = (a: PaperPoint, b: PaperPoint): number =>
  Math.hypot(a.x - b.x, a.y - b.y);

const pointInPolygon = (point: PaperPoint, polygon: readonly PaperPoint[]): boolean => {
  if (polygon.length < 3) return false;
  let inside = false;
  for (let i = 0, j = polygon.length - 1; i < polygon.length; j = i++) {
    const a = polygon[i];
    const b = polygon[j];
    const crosses = (a.y > point.y) !== (b.y > point.y) &&
      point.x < ((b.x - a.x) * (point.y - a.y)) / (b.y - a.y) + a.x;
    if (crosses) inside = !inside;
  }
  return inside;
};

const polygonArea = (polygon: readonly PaperPoint[]): number => {
  if (polygon.length < 3) return 0;
  let sum = 0;
  for (let i = 0, j = polygon.length - 1; i < polygon.length; j = i++) {
    sum += polygon[j].x * polygon[i].y - polygon[i].x * polygon[j].y;
  }
  return sum / 2;
};

const cross = (o: PaperPoint, a: PaperPoint, b: PaperPoint): number =>
  (a.x - o.x) * (b.y - o.y) - (a.y - o.y) * (b.x - o.x);

const convexHull = (input: readonly PaperPoint[]): PaperPoint[] => {
  const points = input
    .filter(point => finite(point.x) && finite(point.y))
    .map(point => ({ x: point.x, y: point.y }))
    .sort((a, b) => a.x - b.x || a.y - b.y);
  const unique: PaperPoint[] = [];
  for (const point of points) {
    const last = unique[unique.length - 1];
    if (!last || Math.abs(last.x - point.x) > 1e-12 || Math.abs(last.y - point.y) > 1e-12) {
      unique.push(point);
    }
  }
  if (unique.length <= 2) return unique;
  const lower: PaperPoint[] = [];
  for (const point of unique) {
    while (lower.length >= 2 && cross(lower[lower.length - 2], lower[lower.length - 1], point) <= 0) {
      lower.pop();
    }
    lower.push(point);
  }
  const upper: PaperPoint[] = [];
  for (let i = unique.length - 1; i >= 0; i--) {
    const point = unique[i];
    while (upper.length >= 2 && cross(upper[upper.length - 2], upper[upper.length - 1], point) <= 0) {
      upper.pop();
    }
    upper.push(point);
  }
  lower.pop();
  upper.pop();
  return lower.concat(upper);
};

const transformPoint = (matrix: PaperMatrix, point: PaperPoint): PaperPoint => {
  const transformed = fabric.util.transformPoint(point, matrix);
  return { x: transformed.x, y: transformed.y };
};

const transformPolygon = (matrix: PaperMatrix, polygon: readonly PaperPoint[]): PaperPoint[] =>
  polygon.map(point => transformPoint(matrix, point));

const polygonBounds = (polygon: readonly PaperPoint[]): RectBox | null => {
  if (!polygon.length) return null;
  let left = Infinity;
  let top = Infinity;
  let right = -Infinity;
  let bottom = -Infinity;
  for (const point of polygon) {
    left = Math.min(left, point.x);
    top = Math.min(top, point.y);
    right = Math.max(right, point.x);
    bottom = Math.max(bottom, point.y);
  }
  return { left, top, width: right - left, height: bottom - top };
};

const clipPolygonToRect = (polygon: readonly PaperPoint[], rect: RectBox): PaperPoint[] => {
  const right = rect.left + rect.width;
  const bottom = rect.top + rect.height;
  const edges: { inside: (p: PaperPoint) => boolean; at: (a: PaperPoint, b: PaperPoint, aInside: boolean) => PaperPoint }[] = [
    {
      inside: p => p.x >= rect.left,
      at: (a, b) => ({ x: rect.left, y: a.y + ((b.y - a.y) * (rect.left - a.x)) / (b.x - a.x) }),
    },
    {
      inside: p => p.x <= right,
      at: (a, b) => ({ x: right, y: a.y + ((b.y - a.y) * (right - a.x)) / (b.x - a.x) }),
    },
    {
      inside: p => p.y >= rect.top,
      at: (a, b) => ({ x: a.x + ((b.x - a.x) * (rect.top - a.y)) / (b.y - a.y), y: rect.top }),
    },
    {
      inside: p => p.y <= bottom,
      at: (a, b) => ({ x: a.x + ((b.x - a.x) * (bottom - a.y)) / (b.y - a.y), y: bottom }),
    },
  ];
  let current = polygon.map(point => ({ ...point }));
  for (const edge of edges) {
    if (current.length === 0) return [];
    const next: PaperPoint[] = [];
    let previous = current[current.length - 1];
    let previousInside = edge.inside(previous);
    for (const point of current) {
      const inside = edge.inside(point);
      if (inside !== previousInside) next.push(edge.at(previous, point, previousInside));
      if (inside) next.push(point);
      previous = point;
      previousInside = inside;
    }
    current = next;
  }
  return current;
};

const pointToSegmentDistance = (point: PaperPoint, a: PaperPoint, b: PaperPoint): number => {
  const dx = b.x - a.x;
  const dy = b.y - a.y;
  const lengthSq = dx * dx + dy * dy;
  if (lengthSq <= 0) return distance(point, a);
  const t = clamp(((point.x - a.x) * dx + (point.y - a.y) * dy) / lengthSq, 0, 1);
  return Math.hypot(point.x - (a.x + dx * t), point.y - (a.y + dy * t));
};

const pointToPolygonDistance = (point: PaperPoint, polygon: readonly PaperPoint[]): number => {
  if (!polygon.length) return Infinity;
  if (polygon.length === 1) return distance(point, polygon[0]);
  if (polygon.length === 2) return pointToSegmentDistance(point, polygon[0], polygon[1]);
  if (pointInPolygon(point, polygon)) return 0;
  let minimum = Infinity;
  for (let i = 0, j = polygon.length - 1; i < polygon.length; j = i++) {
    minimum = Math.min(minimum, pointToSegmentDistance(point, polygon[j], polygon[i]));
  }
  return minimum;
};

const polygonRectDistance = (
  polygon: readonly PaperPoint[],
  rect: RectBox,
  eps: number,
): number => {
  const left = rect.left;
  const right = rect.left + rect.width;
  const top = rect.top;
  const bottom = rect.top + rect.height;
  const corners: PaperPoint[] = [
    { x: left, y: top },
    { x: right, y: top },
    { x: right, y: bottom },
    { x: left, y: bottom },
  ];
  // Positive-area overlap means distance zero.
  const clipped = clipPolygonToRect(polygon, rect);
  if (Math.abs(polygonArea(clipped)) > eps * eps) return 0;
  for (const point of polygon) {
    if (point.x >= left - eps && point.x <= right + eps &&
        point.y >= top - eps && point.y <= bottom + eps) return 0;
  }
  for (const corner of corners) {
    if (pointInPolygon(corner, polygon)) return 0;
  }
  if (polygon.length >= 2) {
    const segments: [PaperPoint, PaperPoint][] = [];
    for (let i = 0, j = polygon.length - 1; i < polygon.length; j = i++) {
      segments.push([polygon[j], polygon[i]]);
    }
    const rectEdges: [PaperPoint, PaperPoint][] = [
      [corners[0], corners[1]], [corners[1], corners[2]],
      [corners[2], corners[3]], [corners[3], corners[0]],
    ];
    for (const [a, b] of segments) {
      for (const [c, d] of rectEdges) {
        if (segmentsIntersect(a, b, c, d, eps)) return 0;
      }
    }
  }
  let minimum = Infinity;
  for (const point of polygon) {
    minimum = Math.min(minimum, pointToRectDistance(point, rect));
  }
  for (const corner of corners) {
    minimum = Math.min(minimum, pointToPolygonDistance(corner, polygon));
  }
  return minimum;
};

const segmentsIntersect = (
  a: PaperPoint, b: PaperPoint, c: PaperPoint, d: PaperPoint, eps: number,
): boolean => {
  const orient = (p: PaperPoint, q: PaperPoint, r: PaperPoint) =>
    (q.x - p.x) * (r.y - p.y) - (q.y - p.y) * (r.x - p.x);
  const o1 = orient(a, b, c);
  const o2 = orient(a, b, d);
  const o3 = orient(c, d, a);
  const o4 = orient(c, d, b);
  const scale = Math.max(1, distance(a, b), distance(c, d), 1);
  const tolerance = eps * scale;
  if ((o1 > tolerance && o2 < -tolerance || o1 < -tolerance && o2 > tolerance) &&
      (o3 > tolerance && o4 < -tolerance || o3 < -tolerance && o4 > tolerance)) return true;
  const onSegment = (p: PaperPoint, q: PaperPoint, r: PaperPoint) =>
    r.x >= Math.min(p.x, q.x) - eps && r.x <= Math.max(p.x, q.x) + eps &&
    r.y >= Math.min(p.y, q.y) - eps && r.y <= Math.max(p.y, q.y) + eps;
  return Math.abs(o1) <= tolerance && onSegment(a, b, c) ||
    Math.abs(o2) <= tolerance && onSegment(a, b, d) ||
    Math.abs(o3) <= tolerance && onSegment(c, d, a) ||
    Math.abs(o4) <= tolerance && onSegment(c, d, b);
};

const pointToRectDistance = (point: PaperPoint, rect: RectBox): number => {
  const dx = Math.max(rect.left - point.x, 0, point.x - (rect.left + rect.width));
  const dy = Math.max(rect.top - point.y, 0, point.y - (rect.top + rect.height));
  return Math.hypot(dx, dy);
};

const pointInRoundedRect = (
  rect: RectBox,
  radius: number,
  point: PaperPoint,
  eps: number,
): boolean => {
  if (!(rect.width > 0) || !(rect.height > 0)) return false;
  const left = rect.left;
  const right = rect.left + rect.width;
  const top = rect.top;
  const bottom = rect.top + rect.height;
  if (point.x < left - eps || point.x > right + eps ||
      point.y < top - eps || point.y > bottom + eps) return false;
  const r = Math.min(Math.max(0, radius), rect.width / 2, rect.height / 2);
  if (!(r > 0)) return true;
  const cx = rect.left + rect.width / 2;
  const cy = rect.top + rect.height / 2;
  const dx = Math.max(0, Math.abs(point.x - cx) - (rect.width / 2 - r));
  const dy = Math.max(0, Math.abs(point.y - cy) - (rect.height / 2 - r));
  return dx * dx + dy * dy <= r * r + eps * Math.max(1, r);
};

const pointInCirclePaper = (circle: CircleComponent, point: PaperPoint, eps: number): boolean => {
  const rect = circle.rect;
  if (point.x < rect.left - eps || point.x > rect.left + rect.width + eps ||
      point.y < rect.top - eps || point.y > rect.top + rect.height + eps) return false;
  return Math.hypot(point.x - circle.cx, point.y - circle.cy) <= circle.r + eps;
};

const polygonInsideComponent = (
  polygon: readonly PaperPoint[],
  component: RoundedComponent,
  eps: number,
): boolean => polygon.every(point =>
  pointInRoundedRect(component, component.radius, point, eps),
);

const polygonOverlapsComponent = (
  polygon: readonly PaperPoint[],
  component: RoundedComponent,
  eps: number,
  areaEps: number,
): boolean => {
  const radius = Math.min(Math.max(0, component.radius), component.width / 2, component.height / 2);
  if (!(radius > 0)) {
    const clipped = clipPolygonToRect(polygon, component);
    return Math.abs(polygonArea(clipped)) > areaEps;
  }
  const inner: RectBox = {
    left: component.left + radius,
    top: component.top + radius,
    width: Math.max(0, component.width - 2 * radius),
    height: Math.max(0, component.height - 2 * radius),
  };
  return polygonRectDistance(polygon, inner, eps) < radius - eps;
};

const polygonOverlapsCircle = (
  polygon: readonly PaperPoint[],
  circle: CircleComponent,
  eps: number,
  areaEps: number,
): boolean => {
  const clipped = clipPolygonToRect(polygon, circle.rect);
  if (Math.abs(polygonArea(clipped)) <= areaEps) return false;
  const center = { x: circle.cx, y: circle.cy };
  return pointToPolygonDistance(center, clipped) < circle.r - eps;
};

const polygonComponentRelation = (
  polygon: readonly PaperPoint[],
  component: RoundedComponent,
  eps: number,
  areaEps: number,
): PaperRelation => {
  if (polygonInsideComponent(polygon, component, eps)) return "inside";
  return polygonOverlapsComponent(polygon, component, eps, areaEps) ? "partial" : "outside";
};

const polygonInsideRegionsUnion = (
  polygon: readonly PaperPoint[],
  model: Extract<PaperModel, { kind: "regions" }>,
  eps: number,
  areaEps: number,
): boolean => {
  const { components, bounds } = model;
  if (components.length === 1) return polygonInsideComponent(polygon, components[0], eps);
  for (const point of polygon) {
    if (point.x < bounds.left - eps || point.x > bounds.left + bounds.width + eps ||
        point.y < bounds.top - eps || point.y > bounds.top + bounds.height + eps) return false;
  }
  for (const component of components) {
    const piece = clipPolygonToRect(polygon, component);
    if (Math.abs(polygonArea(piece)) <= areaEps) continue;
    if (!polygonInsideComponent(piece, component, eps)) return false;
  }
  return true;
};

const degeneratePolygonRelation = (
  polygon: readonly PaperPoint[],
  model: PaperModel,
  eps: number,
): PaperRelation => {
  if (!polygon.length) return "outside";
  let insideCount = 0;
  for (const point of polygon) {
    if (pointInPaper(model, point, eps)) insideCount++;
  }
  if (insideCount === polygon.length) return "inside";
  if (insideCount === 0) {
    // A zero-area segment crossing the paper still touches its interior.
    if (polygon.length >= 2) {
      const a = polygon[0];
      const b = polygon[polygon.length - 1];
      for (let i = 0; i < 32; i++) {
        const t = i / 31;
        if (pointInPaperInterior(model, { x: a.x + (b.x - a.x) * t, y: a.y + (b.y - a.y) * t }, eps)) {
          return "partial";
        }
      }
    }
    return "outside";
  }
  return "partial";
};

const pointInPaper = (model: PaperModel, point: PaperPoint, eps: number): boolean => {
  if (model.kind === "empty") return false;
  if (model.kind === "circle") return pointInCirclePaper(model.circle, point, eps);
  return model.components.some(component =>
    pointInRoundedRect(component, component.radius, point, eps));
};

const pointInPaperInterior = (model: PaperModel, point: PaperPoint, eps: number): boolean => {
  if (model.kind === "empty") return false;
  const tolerance = eps * 4;
  if (model.kind === "circle") {
    const c = model.circle;
    const insideRect = point.x > c.rect.left + tolerance &&
      point.x < c.rect.left + c.rect.width - tolerance &&
      point.y > c.rect.top + tolerance &&
      point.y < c.rect.top + c.rect.height - tolerance;
    return insideRect && Math.hypot(point.x - c.cx, point.y - c.cy) < c.r - tolerance;
  }
  for (const component of model.components) {
    if (!pointInRoundedRect(component, component.radius, point, eps)) continue;
    const r = Math.min(Math.max(0, component.radius), component.width / 2, component.height / 2);
    if (!(r > 0)) {
      if (point.x > component.left + tolerance && point.x < component.left + component.width - tolerance &&
          point.y > component.top + tolerance && point.y < component.top + component.height - tolerance) return true;
      continue;
    }
    const cx = component.left + component.width / 2;
    const cy = component.top + component.height / 2;
    const dx = Math.max(0, Math.abs(point.x - cx) - (component.width / 2 - r));
    const dy = Math.max(0, Math.abs(point.y - cy) - (component.height / 2 - r));
    if (dx * dx + dy * dy < (r - tolerance) * (r - tolerance)) return true;
  }
  return false;
};

const polygonPaperRelation = (
  polygonInput: readonly PaperPoint[],
  model: PaperModel,
): PaperRelation => {
  if (model.kind === "empty") return "outside";
  if (!polygonInput.length) return "outside";
  if (polygonInput.some(point => !finite(point.x) || !finite(point.y))) return "partial";
  const polygon = convexHull(polygonInput);
  const scale = model.kind === "circle"
    ? Math.max(1, model.width, model.height, model.circle.r)
    : Math.max(1, model.width, model.height,
      ...model.components.map(component => Math.max(component.width, component.height)));
  const eps = 1e-9 * scale;
  const areaEps = eps * eps;
  const area = Math.abs(polygonArea(polygon));
  if (polygon.length < 3 || area <= areaEps) {
    return degeneratePolygonRelation(polygon, model, eps);
  }
  if (model.kind === "circle") {
    const circle = model.circle;
    const inside = polygon.every(point => pointInCirclePaper(circle, point, eps));
    if (inside) return "inside";
    return polygonOverlapsCircle(polygon, circle, eps, areaEps) ? "partial" : "outside";
  }
  if (model.components.length === 1) {
    return polygonComponentRelation(polygon, model.components[0], eps, areaEps);
  }
  let overlap = false;
  for (const component of model.components) {
    if (polygonComponentRelation(polygon, component, eps, areaEps) !== "outside") {
      overlap = true;
      break;
    }
  }
  if (!overlap) return "outside";
  return polygonInsideRegionsUnion(polygon, model, eps, areaEps) ? "inside" : "partial";
};

const labelSize = (label: LabelProps): { width: number; height: number } | null => {
  const size = label?.size as { width?: unknown; height?: unknown } | undefined;
  const width = size?.width;
  const height = size?.height;
  if (!finite(width) || !finite(height) || width <= 0 || height <= 0) return null;
  return { width, height };
};

type LabelBounds = { startX: number; startY: number; endX: number; endY: number; width: number; height: number };

const labelBounds = (
  label: LabelProps,
  width: number,
  height: number,
): LabelBounds => {
  const withSize = {
    ...label,
    size: { width, height },
  };
  const tailLength = effectiveTailLength(withSize);
  const tailPos = resolvedTailPosition(label);
  let startX = 0;
  let startY = 0;
  let endX = width;
  let endY = height;
  if (tailPos === "right") endX -= tailLength;
  else if (tailPos === "bottom") endY -= tailLength;
  else if (tailPos === "left") startX += tailLength;
  else if (tailPos === "top") startY += tailLength;
  return {
    startX,
    startY,
    endX,
    endY,
    width: endX - startX,
    height: endY - startY,
  };
};

const clampRegionToLabel = (
  region: PaperRegion,
  width: number,
  height: number,
): PaperRegion | null => {
  const left = Math.max(0, region.left);
  const top = Math.max(0, region.top);
  const right = Math.min(width, region.left + region.width);
  const bottom = Math.min(height, region.top + region.height);
  const w = right - left;
  const h = bottom - top;
  if (!(w > 0) || !(h > 0)) return null;
  const radius = Math.min(Math.max(0, region.radius), w / 2, h / 2);
  return { left, top, width: w, height: h, radius };
};

const buildPaperModel = (label: LabelProps): PaperModel => {
  const size = labelSize(label);
  if (!size || !isRecord(label)) return { kind: "empty" };
  const { width, height } = size;
  const shape = label.shape ?? "rect";

  if (shape === "circle") {
    const turns = label.paperTurns;
    const radius = ((turns === 1 || turns === 3) ? width : height) / 2;
    if (!(radius > 0)) return { kind: "empty" };
    const circle: CircleComponent = {
      kind: "circle",
      cx: width / 2,
      cy: height / 2,
      r: radius,
      rect: { left: 0, top: 0, width, height },
    };
    const rawBounds: RectBox = {
      left: width / 2 - radius,
      top: height / 2 - radius,
      width: radius * 2,
      height: radius * 2,
    };
    // Intersect with label.size. When the circle is cropped, the bounding
    // region is clipped and its corner radius clamped to the clipped box;
    // paperRelation below keeps the exact disk ∩ canvas test.
    const region = clampRegionToLabel({ ...rawBounds, radius }, width, height);
    return { kind: "circle", circle, region, width, height };
  }

  if (shape === "rounded_rect") {
    const split = label.split === "horizontal" || label.split === "vertical" ? label.split : "none";
    const rawParts = label.splitParts ?? 2;
    const splitParts = finite(rawParts) && rawParts >= 1 ? rawParts : 2;
    const bounds = labelBounds(label, width, height);
    if (!(bounds.width > 0) || !(bounds.height > 0)) return { kind: "empty" };
    let rawRegions: PaperRegion[];
    let splitAxis: "vertical" | "horizontal" | "none" = "none";
    if (label.preprint?.cable) {
      // One sheet, including when the output page contains a blank tail.
      // Rounding the folds separately would punch holes along the center.
      rawRegions = [{ left: bounds.startX, top: bounds.startY, width: bounds.width, height: bounds.height,
        radius: Math.min(paperRadius(label), bounds.width / 2, bounds.height / 2) }];
    } else if (split === "none") {
      const radius = Math.min(paperRadius(label), width / 2, height / 2);
      rawRegions = [{ left: 0, top: 0, width, height, radius }];
    } else {
      const count = Math.max(1, Math.ceil(splitParts));
      splitAxis = split;
      if (count > MAX_PAPER_REGIONS) {
        // A corrupt huge fold count cannot be enumerated; use the bounding
        // rectangle of the fold area (a conservative superset) once.
        rawRegions = [{ left: bounds.startX, top: bounds.startY, width: bounds.width, height: bounds.height, radius: 0 }];
      } else if (split === "vertical") {
        const segmentWidth = bounds.width / splitParts;
        rawRegions = Array.from({ length: count }, (_, index) => ({
          left: bounds.startX + index * segmentWidth,
          top: bounds.startY,
          width: segmentWidth,
          height: bounds.height,
          radius: 0,
        }));
      } else {
        const segmentHeight = bounds.height / splitParts;
        rawRegions = Array.from({ length: count }, (_, index) => ({
          left: bounds.startX,
          top: bounds.startY + index * segmentHeight,
          width: bounds.width,
          height: segmentHeight,
          radius: 0,
        }));
      }
      if (count <= MAX_PAPER_REGIONS) {
        rawRegions = rawRegions.map(region => ({
          ...region,
          radius: Math.min(paperRadius(label), region.width / 2, region.height / 2),
        }));
      }
    }
    const regions: PaperRegion[] = [];
    const components: RegionComponent[] = [];
    for (const raw of rawRegions) {
      const clipped = clampRegionToLabel(raw, width, height);
      if (!clipped) continue;
      regions.push(clipped);
      components.push({ kind: "region", ...clipped });
    }
    if (!components.length) return { kind: "empty" };
    const first = regions[0];
    const envelope = regions.reduce<RectBox>((box, region) => {
      const right = Math.max(box.left + box.width, region.left + region.width);
      const bottom = Math.max(box.top + box.height, region.top + region.height);
      const left = Math.min(box.left, region.left);
      const top = Math.min(box.top, region.top);
      return { left, top, width: right - left, height: bottom - top };
    }, { left: first.left, top: first.top, width: first.width, height: first.height });
    return { kind: "regions", regions, components, splitAxis, bounds: envelope, width, height };
  }

  const bounds = labelBounds(label, width, height);
  const region = clampRegionToLabel(
    { left: bounds.startX, top: bounds.startY, width: bounds.width, height: bounds.height, radius: 0 },
    width,
    height,
  );
  if (!region) return { kind: "empty" };
  return {
    kind: "regions",
    regions: [region],
    components: [{ kind: "region", ...region }],
    splitAxis: "none",
    bounds: { left: region.left, top: region.top, width: region.width, height: region.height },
    width,
    height,
  };
};

/**
 * The actual white paper painted by `CustomCanvas.drawLabelPaper`, already
 * intersected with the label canvas (`label.size`). Grey tails, grid lines and
 * separators are excluded; split rounded rectangles yield one region per fold
 * segment, with its corner radius clamped to each segment. Very large
 * `splitParts` values collapse to a single bounded region instead of allocating
 * one entry per fold.
 */
export function visiblePaperRects(label: LabelProps): PaperRegion[] {
  const model = buildPaperModel(label);
  if (model.kind === "empty") return [];
  if (model.kind === "circle") return model.region ? [{ ...model.region }] : [];
  return model.regions.map(region => ({ ...region }));
}

/**
 * Classify a convex polygon (normally the four transformed corners of an
 * object or barcode) against the real white paper shape. A polygon inside the
 * shape is `inside`; one with any positive-area overlap not fully contained is
 * `partial`; touching only the boundary or a rounded/circular cut corner is
 * `outside`. The test is exact for rectangles, rounded corners and circles
 * (including a circle clipped by `label.size`), not just the bounding box.
 */
export function paperRelation(
  points: readonly { x: number; y: number }[],
  label: LabelProps,
): PaperRelation {
  if (!Array.isArray(points) || points.length === 0) return "outside";
  return polygonPaperRelation(points, buildPaperModel(label));
}

type ObjectGeometry = { uncertain: true } | { uncertain: false; shapes: PaperPoint[][] };

const ZERO_MATRIX: PaperMatrix = [1, 0, 0, 1, 0, 0];

const resolveOriginOffset = (value: unknown): number | null => {
  if (value === undefined) return 0; // Fabric's default origin is center.
  if (typeof value === "string") {
    switch (value) {
      case "left":
      case "top": return -0.5;
      case "center": return 0;
      case "right":
      case "bottom": return 0.5;
      default: return null;
    }
  }
  return finite(value) ? value - 0.5 : null;
};

const ownMatrix = (
  node: Record<string, unknown>,
  width: number,
  height: number,
): PaperMatrix | null => {
  const numericKeys = ["left", "top", "scaleX", "scaleY", "angle", "skewX", "skewY", "strokeWidth"] as const;
  for (const key of numericKeys) {
    if (hasOwn(node, key) && node[key] !== undefined && !finite(node[key])) return null;
  }
  const left = hasOwn(node, "left") && node.left !== undefined ? node.left as number : 0;
  const top = hasOwn(node, "top") && node.top !== undefined ? node.top as number : 0;
  const scaleX = hasOwn(node, "scaleX") && node.scaleX !== undefined ? node.scaleX as number : 1;
  const scaleY = hasOwn(node, "scaleY") && node.scaleY !== undefined ? node.scaleY as number : 1;
  const angle = hasOwn(node, "angle") && node.angle !== undefined ? node.angle as number : 0;
  const skewX = hasOwn(node, "skewX") && node.skewX !== undefined ? node.skewX as number : 0;
  const skewY = hasOwn(node, "skewY") && node.skewY !== undefined ? node.skewY as number : 0;
  const strokeWidth = hasOwn(node, "strokeWidth") && node.strokeWidth !== undefined ? node.strokeWidth as number : 1;
  const flipX = node.flipX === true;
  const flipY = node.flipY === true;
  const strokeUniform = node.strokeUniform === true;
  const originX = resolveOriginOffset(node.originX);
  const originY = resolveOriginOffset(node.originY);
  if (originX === null || originY === null || strokeWidth < 0) return null;
  const preScalingStroke = strokeUniform ? 0 : strokeWidth;
  const dimX = width + preScalingStroke;
  const dimY = height + preScalingStroke;
  let transformedX: number;
  let transformedY: number;
  if (skewX === 0 && skewY === 0) {
    transformedX = dimX * scaleX;
    transformedY = dimY * scaleY;
  } else {
    const dimensions = fabric.util.sizeAfterTransform(
      dimX,
      dimY,
      fabric.util.calcDimensionsMatrix({ scaleX, scaleY, flipX, flipY, skewX, skewY }),
    );
    transformedX = dimensions.x;
    transformedY = dimensions.y;
  }
  const postScalingStroke = strokeUniform ? strokeWidth : 0;
  const originWidth = transformedX + postScalingStroke;
  const originHeight = transformedY + postScalingStroke;
  let centerX = left - originX * originWidth;
  let centerY = top - originY * originHeight;
  const centeredOrigin = (node.originX === undefined || node.originX === "center") &&
    (node.originY === undefined || node.originY === "center");
  if (angle && !centeredOrigin) {
    const radians = (angle * Math.PI) / 180;
    const dx = centerX - left;
    const dy = centerY - top;
    const cosine = Math.cos(radians);
    const sine = Math.sin(radians);
    centerX = left + dx * cosine - dy * sine;
    centerY = top + dx * sine + dy * cosine;
  }
  return fabric.util.composeMatrix({
    translateX: centerX,
    translateY: centerY,
    angle,
    scaleX,
    scaleY,
    flipX,
    flipY,
    skewX,
    skewY,
  });
};

const multiply = (parent: PaperMatrix, own: PaperMatrix): PaperMatrix =>
  fabric.util.multiplyTransformMatrices(parent, own);

const inflatePolygon = (polygon: readonly PaperPoint[], margin: number): PaperPoint[] => {
  if (!(margin > 0) || polygon.length === 0) return polygon.map(point => ({ ...point }));
  const radius = margin / Math.cos(Math.PI / INFLATE_SIDES);
  const offsets: PaperPoint[] = [];
  for (let i = 0; i < INFLATE_SIDES; i++) {
    const angle = (2 * Math.PI * i) / INFLATE_SIDES;
    offsets.push({ x: radius * Math.cos(angle), y: radius * Math.sin(angle) });
  }
  const candidates: PaperPoint[] = [];
  for (const point of polygon) {
    for (const offset of offsets) {
      candidates.push({ x: point.x + offset.x, y: point.y + offset.y });
    }
  }
  return convexHull(candidates);
};

const ellipsePolygon = (rx: number, ry: number, sides = PAPER_RADIUS_SIDES): PaperPoint[] => {
  const outer = 1 / Math.cos(Math.PI / sides);
  const points: PaperPoint[] = [];
  for (let i = 0; i < sides; i++) {
    const angle = (2 * Math.PI * i) / sides;
    points.push({ x: rx * outer * Math.cos(angle), y: ry * outer * Math.sin(angle) });
  }
  return points;
};

const roundedRectPolygon = (
  width: number,
  height: number,
  rxInput: number,
  ryInput: number,
  margin: number,
): PaperPoint[] => {
  const halfWidth = width / 2;
  const halfHeight = height / 2;
  const rxBase = Math.min(Math.max(0, rxInput), halfWidth);
  const ryBase = Math.min(Math.max(0, ryInput), halfHeight);
  if (!(rxBase > 0) && !(ryBase > 0)) {
    const left = -halfWidth - margin;
    const top = -halfHeight - margin;
    const right = halfWidth + margin;
    const bottom = halfHeight + margin;
    return [
      { x: left, y: top }, { x: right, y: top },
      { x: right, y: bottom }, { x: left, y: bottom },
    ];
  }
  const rx = rxBase > 0 ? rxBase + margin : 0;
  const ry = ryBase > 0 ? ryBase + margin : 0;
  const points: PaperPoint[] = [];
  const segments = 8;
  const delta = (Math.PI / 2) / segments;
  const outer = 1 / Math.cos(delta / 2);
  const corners: { cx: number; cy: number; start: number }[] = [
    { cx: halfWidth - rxBase, cy: halfHeight - ryBase, start: 0 },
    { cx: -halfWidth + rxBase, cy: halfHeight - ryBase, start: Math.PI / 2 },
    { cx: -halfWidth + rxBase, cy: -halfHeight + ryBase, start: Math.PI },
    { cx: halfWidth - rxBase, cy: -halfHeight + ryBase, start: (3 * Math.PI) / 2 },
  ];
  for (const corner of corners) {
    for (let i = 0; i <= segments; i++) {
      const angle = corner.start + i * delta;
      const cos = Math.cos(angle);
      const sin = Math.sin(angle);
      let px = corner.cx + Math.sign(cos) * (rxBase > 0 ? rx : 0) * Math.abs(cos) * outer;
      let py = corner.cy + Math.sign(sin) * (ryBase > 0 ? ry : 0) * Math.abs(sin) * outer;
      if (rxBase === 0) px = corner.cx + (corner.cx < 0 ? -1 : 1) * margin * Math.abs(cos);
      if (ryBase === 0) py = corner.cy + (corner.cy < 0 ? -1 : 1) * margin * Math.abs(sin);
      points.push({ x: px, y: py });
    }
  }
  return convexHull(points);
};

const strokeInfo = (
  node: Record<string, unknown>,
): { present: boolean; width: number; uniform: boolean; factor: number; capFactor: number } | null => {
  if (hasOwn(node, "strokeWidth") && node.strokeWidth !== undefined) {
    if (!finite(node.strokeWidth) || node.strokeWidth < 0) return null;
  }
  const strokeWidth = hasOwn(node, "strokeWidth") && node.strokeWidth !== undefined
    ? node.strokeWidth as number
    : 1;
  const stroke = node.stroke;
  const present = stroke !== null && stroke !== undefined && stroke !== "" && stroke !== "none" &&
    strokeWidth > 0;
  const join = typeof node.strokeLineJoin === "string" ? node.strokeLineJoin : "miter";
  const cap = typeof node.strokeLineCap === "string" ? node.strokeLineCap : "butt";
  const rawLimit = node.strokeMiterLimit;
  const limit = finite(rawLimit) && rawLimit > 0 ? rawLimit : 10;
  const factor = join === "miter" ? Math.max(1, limit) : 1;
  const capFactor = cap === "square" ? Math.SQRT2 : 1;
  return {
    present,
    width: strokeWidth,
    uniform: node.strokeUniform === true,
    factor,
    capFactor,
  };
};

const numericDimension = (
  node: Record<string, unknown>,
  key: "width" | "height",
  fallback?: number,
): number | null => {
  if (hasOwn(node, key) && node[key] !== undefined) {
    if (!finite(node[key]) || (node[key] as number) < 0) return null;
    return node[key] as number;
  }
  if (fallback !== undefined && finite(fallback) && fallback >= 0) return fallback;
  return null;
};

type PathGeometry = { samples: PaperPoint[]; bounds: RectBox | null };

const pathGeometry = (node: Record<string, unknown>): PathGeometry | null => {
  const path = node.path;
  if (!Array.isArray(path)) return null;
  const samples: PaperPoint[] = [];
  let minX = Infinity;
  let minY = Infinity;
  let maxX = -Infinity;
  let maxY = -Infinity;
  const include = (point: PaperPoint) => {
    samples.push(point);
    minX = Math.min(minX, point.x);
    minY = Math.min(minY, point.y);
    maxX = Math.max(maxX, point.x);
    maxY = Math.max(maxY, point.y);
  };
  const includeCurve = (x0: number, y0: number, c1x: number, c1y: number, c2x: number, c2y: number, x1: number, y1: number) => {
    samples.push({ x: c1x, y: c1y }, { x: c2x, y: c2y }, { x: x1, y: y1 });
    const bounds = fabric.util.getBoundsOfCurve(x0, y0, c1x, c1y, c2x, c2y, x1, y1);
    for (const point of bounds) include({ x: point.x, y: point.y });
  };
  let x = 0;
  let y = 0;
  let startX = 0;
  let startY = 0;
  for (const raw of path) {
    if (!Array.isArray(raw) || typeof raw[0] !== "string") return null;
    const command = raw[0];
    // Fabric simplifies saved paths to absolute uppercase commands. Keep an
    // unsimplified relative/legacy path conservatively rather than guessing
    // coordinates that could put it on the wrong side of the paper edge.
    if (command !== command.toUpperCase()) return null;
    const args = raw.slice(1);
    if (args.some(value => !finite(value))) return null;
    if (command === "M" || command === "L") {
      for (let i = 0; i + 1 < args.length; i += 2) {
        x = args[i] as number;
        y = args[i + 1] as number;
        if (command === "M" && i === 0) {
          startX = x;
          startY = y;
        }
        include({ x, y });
      }
    } else if (command === "C") {
      for (let i = 0; i + 5 < args.length; i += 6) {
        const c1x = args[i] as number;
        const c1y = args[i + 1] as number;
        const c2x = args[i + 2] as number;
        const c2y = args[i + 3] as number;
        const nextX = args[i + 4] as number;
        const nextY = args[i + 5] as number;
        includeCurve(x, y, c1x, c1y, c2x, c2y, nextX, nextY);
        x = nextX;
        y = nextY;
      }
    } else if (command === "Q") {
      for (let i = 0; i + 3 < args.length; i += 4) {
        const cx = args[i] as number;
        const cy = args[i + 1] as number;
        const nextX = args[i + 2] as number;
        const nextY = args[i + 3] as number;
        includeCurve(x, y, cx, cy, cx, cy, nextX, nextY);
        x = nextX;
        y = nextY;
      }
    } else if (command === "H") {
      for (const value of args) {
        x = value as number;
        include({ x, y });
      }
    } else if (command === "V") {
      for (const value of args) {
        y = value as number;
        include({ x, y });
      }
    } else if (command === "Z") {
      x = startX;
      y = startY;
    } else {
      // Relative commands, smooth curves and arcs are normally simplified by
      // Fabric. Keep an unhandled legacy path conservatively instead of
      // guessing a wrong offset.
      return null;
    }
  }
  if (!samples.length || !Number.isFinite(minX) || !Number.isFinite(minY)) {
    return { samples: [], bounds: null };
  }
  return {
    samples,
    bounds: { left: minX, top: minY, width: maxX - minX, height: maxY - minY },
  };
};

type NodeGeometryResult =
  | { kind: "keep"; node: Record<string, unknown> }
  | { kind: "drop" }
  | { kind: "replaced"; node: Record<string, unknown> };

const hasPdfPageProperty = (node: Record<string, unknown>): boolean =>
  hasOwn(node, PDF_PAGE_PROPERTY) && node[PDF_PAGE_PROPERTY] !== undefined;

/** Any PDF page marker below this node (group children or clip path). */
const hasNestedPdfPage = (node: Record<string, unknown>): boolean => {
  if (Array.isArray(node.objects)) {
    for (const child of node.objects) {
      if (isRecord(child) && (hasPdfPageProperty(child) || hasNestedPdfPage(child))) return true;
    }
  }
  const clip = node.clipPath;
  if (isRecord(clip) && (hasPdfPageProperty(clip) || hasNestedPdfPage(clip))) return true;
  return false;
};

const containsPdfPage = (node: Record<string, unknown>): boolean =>
  hasPdfPageProperty(node) || hasNestedPdfPage(node);

/**
 * A top-level PDF page layer can be filtered like an ordinary image only when
 * it is an image with valid, non-nested metadata. Everything else keeps the
 * original conservative path so PDF output validation still reports invalid
 * metadata, nested page layers and non-image legacy data instead of silently
 * dropping them.
 */
const isFilterablePdfPageImage = (
  node: Record<string, unknown>,
  type: string,
): boolean => {
  if (!hasPdfPageProperty(node)) return false;
  if (type !== "image") return false;
  if (hasNestedPdfPage(node)) return false;
  return parsePdfPageMeta(node[PDF_PAGE_PROPERTY]).ok;
};

const paintFactorForBox = (stroke: NonNullable<ReturnType<typeof strokeInfo>>): number => {
  // Rectangular corners with a miter join reach the expanded box corner
  // exactly; other joins stay inside that box too. Generic glyph/outline joins
  // can project further, so use the miter limit there.
  return stroke.factor;
};

const nodeLocalBox = (
  node: Record<string, unknown>,
  type: string,
): { width: number; height: number } | null => {
  const widthField = node.width;
  const heightField = node.height;
  const widthPresent = hasOwn(node, "width") && widthField !== undefined;
  const heightPresent = hasOwn(node, "height") && heightField !== undefined;
  if (type === "circle") {
    const radius = finite(node.radius) && node.radius >= 0
      ? node.radius
      : widthPresent && finite(widthField) && (widthField as number) >= 0
        ? (widthField as number) / 2
        : heightPresent && finite(heightField) && (heightField as number) >= 0
          ? (heightField as number) / 2
          : null;
    if (radius === null) return null;
    const width = widthPresent ? widthField : radius * 2;
    const height = heightPresent ? heightField : radius * 2;
    if (!finite(width) || !finite(height) || width < 0 || height < 0) return null;
    return { width, height };
  }
  if (type === "ellipse") {
    const rx = finite(node.rx) && node.rx >= 0
      ? node.rx
      : widthPresent && finite(widthField) && (widthField as number) >= 0 ? (widthField as number) / 2 : null;
    const ry = finite(node.ry) && node.ry >= 0
      ? node.ry
      : heightPresent && finite(heightField) && (heightField as number) >= 0 ? (heightField as number) / 2 : null;
    if (rx === null || ry === null) return null;
    const width = widthPresent ? widthField : rx * 2;
    const height = heightPresent ? heightField : ry * 2;
    if (!finite(width) || !finite(height) || width < 0 || height < 0) return null;
    return { width, height };
  }
  if (type === "textbox" || type === "text" || type === "itext") {
    if (!widthPresent || !finite(widthField) || (widthField as number) < 0) return null;
    const width = widthField as number;
    let height: number;
    if (heightPresent && finite(heightField) && (heightField as number) > 0) {
      height = heightField as number;
    } else {
      const text = typeof node.text === "string" ? node.text : "";
      const lines = Math.max(1, text.split(/\r?\n/).length);
      const fontSize = finite(node.fontSize) && (node.fontSize as number) > 0 ? node.fontSize as number : 16;
      const lineHeight = finite(node.lineHeight) && (node.lineHeight as number) > 0 ? node.lineHeight as number : 1.16;
      height = Math.max(fontSize * lineHeight * lines * 1.25, fontSize * 1.25);
    }
    return { width, height };
  }
  if (widthPresent && heightPresent) {
    if (!finite(widthField) || !finite(heightField) ||
        (widthField as number) < 0 || (heightField as number) < 0) return null;
    return { width: widthField as number, height: heightField as number };
  }
  // Line/vector/path derive their dimensions from their coordinate lists.
  if (type === "line") {
    const x1 = finite(node.x1) ? node.x1 as number : 0;
    const x2 = finite(node.x2) ? node.x2 as number : x1;
    const y1 = finite(node.y1) ? node.y1 as number : 0;
    const y2 = finite(node.y2) ? node.y2 as number : y1;
    const width = widthPresent && finite(widthField) && (widthField as number) >= 0
      ? widthField as number : Math.abs(x2 - x1);
    const height = heightPresent && finite(heightField) && (heightField as number) >= 0
      ? heightField as number : Math.abs(y2 - y1);
    return { width, height };
  }
  if (type === "polyline" || type === "polygon") {
    if (!Array.isArray(node.points)) return null;
    const points = node.points;
    if (points.some(point => !isRecord(point) || !finite(point.x) || !finite(point.y))) return null;
    const hull = convexHull(points.map(point => ({ x: point.x as number, y: point.y as number })));
    const bounds = polygonBounds(hull);
    if (!bounds) return null;
    const width = widthPresent && finite(widthField) && (widthField as number) >= 0
      ? widthField as number : bounds.width;
    const height = heightPresent && finite(heightField) && (heightField as number) >= 0
      ? heightField as number : bounds.height;
    return { width, height };
  }
  if (type === "path") {
    const geometry = pathGeometry(node);
    if (!geometry || !geometry.bounds) return null;
    const width = widthPresent && finite(widthField) && (widthField as number) >= 0
      ? widthField as number : geometry.bounds.width;
    const height = heightPresent && finite(heightField) && (heightField as number) >= 0
      ? heightField as number : geometry.bounds.height;
    return { width, height };
  }
  return null;
};

const localShapePolygons = (
  node: Record<string, unknown>,
  type: string,
  width: number,
  height: number,
): { local: PaperPoint[][]; worldMargin: number } | null => {
  const stroke = strokeInfo(node);
  if (!stroke) return null;
  const halfWidth = width / 2;
  const halfHeight = height / 2;

  if (type === "rect") {
    const rawRx = finite(node.rx) ? node.rx as number : 0;
    const rawRy = finite(node.ry) ? node.ry as number : rawRx;
    let rx = rawRx;
    let ry = rawRy;
    if (rx && !ry) ry = rx;
    else if (ry && !rx) rx = ry;
    const localMargin = stroke.present && !stroke.uniform ? (stroke.width / 2) : 0;
    const polygon = roundedRectPolygon(
      width,
      height,
      rx,
      ry,
      localMargin,
    );
    return {
      local: [polygon],
      worldMargin: stroke.present && stroke.uniform ? (stroke.width / 2) * Math.SQRT2 : 0,
    };
  }

  if (type === "circle" || type === "ellipse") {
    let rx: number;
    let ry: number;
    if (type === "circle") {
      const radius = finite(node.radius) && (node.radius as number) >= 0
        ? node.radius as number : Math.min(width, height) / 2;
      rx = radius;
      ry = radius;
    } else {
      rx = finite(node.rx) && (node.rx as number) >= 0 ? node.rx as number : width / 2;
      ry = finite(node.ry) && (node.ry as number) >= 0 ? node.ry as number : height / 2;
    }
    if (!(rx > 0) || !(ry > 0)) {
      return { local: [[{ x: 0, y: 0 }]], worldMargin: 0 };
    }
    const localMargin = stroke.present && !stroke.uniform ? stroke.width / 2 : 0;
    const polygon = ellipsePolygon(rx + localMargin, ry + localMargin);
    return {
      local: [polygon],
      worldMargin: stroke.present && stroke.uniform ? (stroke.width / 2) * stroke.capFactor : 0,
    };
  }

  if (type === "line" || type === "polyline" || type === "polygon" || type === "path") {
    let localPoints: PaperPoint[] = [];
    if (type === "line") {
      const x1 = finite(node.x1) ? node.x1 as number : 0;
      const x2 = finite(node.x2) ? node.x2 as number : x1;
      const y1 = finite(node.y1) ? node.y1 as number : 0;
      const y2 = finite(node.y2) ? node.y2 as number : y1;
      const xMult = x1 <= x2 ? -0.5 : 0.5;
      const yMult = y1 <= y2 ? -0.5 : 0.5;
      localPoints = [
        { x: xMult * width, y: yMult * height },
        { x: -xMult * width, y: -yMult * height },
      ];
    } else if (type === "polyline" || type === "polygon") {
      const points = Array.isArray(node.points) ? node.points : [];
      if (!points.every(point => isRecord(point) && finite(point.x) && finite(point.y))) return null;
      const raw = points.map(point => ({ x: point.x as number, y: point.y as number }));
      const bounds = polygonBounds(raw);
      if (!bounds) return null;
      const offsetX = bounds.left + bounds.width / 2;
      const offsetY = bounds.top + bounds.height / 2;
      localPoints = raw.map(point => ({ x: point.x - offsetX, y: point.y - offsetY }));
    } else {
      const geometry = pathGeometry(node);
      if (!geometry || !geometry.bounds) return null;
      const offsetX = geometry.bounds.left + geometry.bounds.width / 2;
      const offsetY = geometry.bounds.top + geometry.bounds.height / 2;
      localPoints = geometry.samples.map(point => ({
        x: point.x - offsetX,
        y: point.y - offsetY,
      }));
    }
    const hull = convexHull(localPoints);
    if (!hull.length) return { local: [], worldMargin: 0 };
    const joinFactor = hull.length > 2 ? stroke.factor : 1;
    const localMargin = stroke.present && !stroke.uniform
      ? (stroke.width / 2) * Math.max(joinFactor, stroke.capFactor)
      : 0;
    const worldMargin = stroke.present && stroke.uniform
      ? (stroke.width / 2) * Math.max(joinFactor, stroke.capFactor)
      : 0;
    const base = hull.length >= 3 ? hull : hull.map(point => ({ ...point }));
    return {
      local: [localMargin > 0 ? inflatePolygon(base, localMargin) : base],
      worldMargin,
    };
  }

  // Images, text, codes and tables have a rectangular footprint. Text glyph
  // ink can slightly exceed Fabric's font box; use the conservative miter
  // envelope for a painted outline.
  const margin = stroke.present
    ? (stroke.uniform ? 0 : (stroke.width / 2) * paintFactorForBox(stroke))
    : 0;
  const left = -halfWidth - margin;
  const top = -halfHeight - margin;
  const right = halfWidth + margin;
  const bottom = halfHeight + margin;
  return {
    local: [[
      { x: left, y: top }, { x: right, y: top },
      { x: right, y: bottom }, { x: left, y: bottom },
    ]],
    worldMargin: stroke.present && stroke.uniform
      ? (stroke.width / 2) * paintFactorForBox(stroke)
      : 0,
  };
};

const knownType = (type: string): boolean =>
  type === "rect" || type === "circle" || type === "ellipse" || type === "line" ||
  type === "polyline" || type === "polygon" || type === "path" || type === "image" ||
  type === "textbox" || type === "text" || type === "itext" ||
  type === "barcode" || type === "qrcode" || type === "arucomarker" || type === "papertable";

const objectShapes = (
  node: Record<string, unknown>,
  parentMatrix: PaperMatrix,
  type: string,
): ObjectGeometry => {
  if (!knownType(type)) return { uncertain: true };
  const dimensions = nodeLocalBox(node, type);
  if (!dimensions) return { uncertain: true };
  const { width, height } = dimensions;
  const transform = ownMatrix(node, width, height);
  if (!transform) return { uncertain: true };
  const world = multiply(parentMatrix, transform);
  const local = localShapePolygons(node, type, width, height);
  if (!local) return { uncertain: true };
  const shapes: PaperPoint[][] = [];
  for (const polygon of local.local) {
    if (!polygon.length) continue;
    const transformed = transformPolygon(world, polygon);
    const expanded = local.worldMargin > 0 ? inflatePolygon(transformed, local.worldMargin) : transformed;
    if (expanded.length) shapes.push(expanded);
  }
  return { uncertain: false, shapes };
};

const geometryIntersectsPaper = (geometry: ObjectGeometry, model: PaperModel): boolean => {
  if (geometry.uncertain) return true;
  if (model.kind === "empty") return true; // Never drop when paper is unknown.
  for (const shape of geometry.shapes) {
    const bounds = polygonBounds(shape);
    const paperBounds = model.kind === "circle"
      ? model.circle.rect
      : model.bounds;
    if (bounds) {
      const scale = Math.max(1, paperBounds.width, paperBounds.height);
      const eps = 1e-9 * scale;
      // Use a strict separation test so degenerate points/segments inside the
      // paper are not skipped by a zero-height/width bounding box.
      if (bounds.left + bounds.width < paperBounds.left - eps ||
          bounds.left > paperBounds.left + paperBounds.width + eps ||
          bounds.top + bounds.height < paperBounds.top - eps ||
          bounds.top > paperBounds.top + paperBounds.height + eps) continue;
    }
    if (polygonPaperRelation(shape, model) !== "outside") return true;
  }
  return false;
};

/**
 * Explicit fixed horizontal grapheme frames keep their authored width even
 * when a single glyph is wider, so painted ink can reach past the frame. Only
 * when the normal frame footprint is already outside the paper do we rebuild
 * the real wrapped lines from the snapshot and check that extended footprint.
 * Legacy, auto-width and vertical text keep their existing footprint rules.
 */
const explicitFixedHorizontalText = (
  node: Record<string, unknown>,
  type: string,
  width: number,
  height: number,
): boolean => {
  if (type !== "textbox") return false;
  if (node.labelDeskAutoWidth !== false || node.splitByGrapheme !== true) return false;
  if (node.labelDeskColumnHeight !== undefined &&
      finite(node.labelDeskColumnHeight) && node.labelDeskColumnHeight > 0) return false;
  return width > 0 && height > 0;
};

type TextHorizontalSpan = { minX: number; maxX: number; height: number };

/**
 * Recompute wrapped line widths from the serialized text rather than from
 * transient editor state. Returns null whenever the object does not actually
 * extend beyond its fixed frame or cannot be measured reliably.
 */
const fixedTextHorizontalSpan = (
  node: Record<string, unknown>,
  width: number,
  height: number,
): TextHorizontalSpan | null => {
  if (typeof document === "undefined") return null;
  const text = node.text;
  if (typeof text !== "string" || !/\S/.test(text)) return null;
  if (node.path !== undefined) return null;
  try {
    const styles = Array.isArray(node.styles)
      ? fabric.util.stylesFromArray(node.styles as fabric.util.TextStyleArray, text)
      : node.styles;
    const options: Record<string, unknown> = {
      width,
      splitByGrapheme: true,
      labelDeskAutoWidth: false,
    };
    if (finite(node.fontSize) && node.fontSize > 0) options.fontSize = node.fontSize;
    if (typeof node.fontFamily === "string") options.fontFamily = node.fontFamily;
    if (typeof node.fontWeight === "string" || finite(node.fontWeight)) options.fontWeight = node.fontWeight;
    if (typeof node.fontStyle === "string") options.fontStyle = node.fontStyle;
    if (finite(node.charSpacing)) options.charSpacing = node.charSpacing;
    if (finite(node.lineHeight) && node.lineHeight > 0) options.lineHeight = node.lineHeight;
    if (typeof node.textAlign === "string") options.textAlign = node.textAlign;
    if (typeof node.direction === "string") options.direction = node.direction;
    if (styles !== undefined) options.styles = styles;
    const box = new TextboxExt(text, options as Partial<fabric.TextboxProps> & { labelDeskAutoWidth?: boolean });
    const lines = box.textLines;
    if (!lines.length) return null;
    const halfWidth = width / 2;
    let minX = -halfWidth;
    let maxX = halfWidth;
    const align = box.textAlign;
    const rtl = box.direction === "rtl";
    for (let index = 0; index < lines.length; index++) {
      const lineWidth = box.getLineWidth(index);
      if (!finite(lineWidth) || lineWidth < 0) return null;
      if (!(lineWidth > 0)) continue;
      let left = -halfWidth;
      let right = left + lineWidth;
      if (align === "center" || align === "justify-center") {
        left = -lineWidth / 2;
        right = lineWidth / 2;
      } else if (align === "right" || align === "justify-right") {
        right = halfWidth;
        left = right - lineWidth;
      } else if (align === "justify" && rtl) {
        right = halfWidth;
        left = right - lineWidth;
      }
      minX = Math.min(minX, left);
      maxX = Math.max(maxX, right);
    }
    if (minX >= -halfWidth && maxX <= halfWidth) return null;
    return { minX, maxX, height: Math.max(height, box.height) };
  } catch {
    // Measurement is an additional safety net; keep the existing frame rule.
    return null;
  }
};

const fixedTextExtendsOntoPaper = (
  node: Record<string, unknown>,
  parentMatrix: PaperMatrix,
  type: string,
  model: PaperModel,
): boolean => {
  const dimensions = nodeLocalBox(node, type);
  if (!dimensions ||
      !explicitFixedHorizontalText(node, type, dimensions.width, dimensions.height)) return false;
  const span = fixedTextHorizontalSpan(node, dimensions.width, dimensions.height);
  if (!span) return false;
  const transform = ownMatrix(node, dimensions.width, dimensions.height);
  if (!transform) return false;
  const stroke = strokeInfo(node);
  if (!stroke) return false;
  const halfHeight = span.height / 2;
  const margin = stroke.present && !stroke.uniform
    ? (stroke.width / 2) * paintFactorForBox(stroke)
    : 0;
  const polygon: PaperPoint[] = [
    { x: span.minX - margin, y: -halfHeight - margin },
    { x: span.maxX + margin, y: -halfHeight - margin },
    { x: span.maxX + margin, y: halfHeight + margin },
    { x: span.minX - margin, y: halfHeight + margin },
  ];
  const world = multiply(parentMatrix, transform);
  let transformed = transformPolygon(world, polygon);
  const worldMargin = stroke.present && stroke.uniform
    ? (stroke.width / 2) * paintFactorForBox(stroke)
    : 0;
  if (worldMargin > 0) transformed = inflatePolygon(transformed, worldMargin);
  return geometryIntersectsPaper({ uncertain: false, shapes: [transformed] }, model);
};

const groupOwnGeometry = (
  node: Record<string, unknown>,
  worldMatrix: PaperMatrix,
  model: PaperModel,
): boolean => {
  const background = node.backgroundColor;
  if (!background) return false;
  const widthRaw = node.width;
  const heightRaw = node.height;
  if (!finite(widthRaw) || !finite(heightRaw)) return true;
  const strokeWidth = finite(node.strokeWidth) ? node.strokeWidth as number : 1;
  const dimX = widthRaw + (node.strokeUniform === true ? 0 : strokeWidth);
  const dimY = heightRaw + (node.strokeUniform === true ? 0 : strokeWidth);
  const halfX = dimX / 2;
  const halfY = dimY / 2;
  const polygon: PaperPoint[] = transformPolygon(worldMatrix, [
    { x: -halfX, y: -halfY }, { x: halfX, y: -halfY },
    { x: halfX, y: halfY }, { x: -halfX, y: halfY },
  ]);
  return geometryIntersectsPaper({ uncertain: false, shapes: [polygon] }, model);
};

type FilteredNode = { keep: boolean; node: Record<string, unknown> | null; changed: boolean };

const filterGroup = (
  node: Record<string, unknown>,
  parentMatrix: PaperMatrix,
  model: PaperModel,
  depth: number,
): FilteredNode => {
  if (depth > 64) return { keep: true, node: null, changed: false };
  if (containsPdfPage(node)) return { keep: true, node: null, changed: false };
  const width = finite(node.width) ? node.width as number : null;
  const height = finite(node.height) ? node.height as number : null;
  if (width === null || height === null || width < 0 || height < 0 ||
      !(width > 0) || !(height > 0)) {
    // Legacy groups may omit width/height; their child plane is not reliable.
    return { keep: true, node: null, changed: false };
  }
  const transform = ownMatrix(node, width, height);
  if (!transform) return { keep: true, node: null, changed: false };
  const world = multiply(parentMatrix, transform);
  const children = node.objects;
  if (!Array.isArray(children)) return { keep: true, node: null, changed: false };
  const kept: unknown[] = [];
  let changed = false;
  for (const child of children) {
    if (!isRecord(child)) {
      kept.push(child);
      continue;
    }
    const childType = typeof child.type === "string" ? child.type.toLowerCase() : "";
    if (childType === "group") {
      const result = filterGroup(child, world, model, depth + 1);
      if (result.keep) {
        kept.push(result.changed && result.node ? result.node : child);
        if (result.changed) changed = true;
      } else {
        changed = true;
      }
      continue;
    }
    if (containsPdfPage(child)) {
      kept.push(child);
      continue;
    }
    const geometry = objectShapes(child, world, childType);
    if (geometryIntersectsPaper(geometry, model) ||
        fixedTextExtendsOntoPaper(child, world, childType, model)) {
      kept.push(child);
    } else {
      changed = true;
    }
  }
  const ownPaint = groupOwnGeometry(node, world, model);
  const keepGroup = kept.length > 0 || ownPaint || !!node.clipPath;
  if (!keepGroup) return { keep: false, node: null, changed: true };
  if (!changed) return { keep: true, node: null, changed: false };
  return { keep: true, node: { ...node, objects: kept }, changed: true };
};

/**
 * Remove only top-level objects that are completely outside the actual white
 * paper. Objects crossing the paper (including stroke ink) and objects fully
 * inside are kept unchanged; groups keep their structure, transforms, clip
 * paths, metadata and the original relative coordinates of surviving children.
 * The input snapshot is never mutated. When nothing is removed the original
 * snapshot reference is returned. Valid top-level PDF page images follow the
 * same paper intersection rule as ordinary images, so a temporary page moved
 * completely outside the paper is excluded from saved templates, previews and
 * printing without touching the live editor. Missing or unreliable legacy
 * geometry, non-image page layers, and invalid or nested page metadata are
 * kept conservatively for the existing PDF output validation.
 */
export function paperScope(snapshot: FabricJson, label: LabelProps): FabricJson {
  if (!snapshot || !Array.isArray(snapshot.objects)) return snapshot;
  const model = buildPaperModel(label);
  if (model.kind === "empty") return snapshot;
  const kept: unknown[] = [];
  let changed = false;
  for (const object of snapshot.objects) {
    if (!isRecord(object)) {
      kept.push(object);
      continue;
    }
    const type = typeof object.type === "string" ? object.type.toLowerCase() : "";
    if (hasNestedPdfPage(object)) {
      kept.push(object);
      continue;
    }
    if (hasPdfPageProperty(object) && !isFilterablePdfPageImage(object, type)) {
      kept.push(object);
      continue;
    }
    if (type === "group") {
      const result = filterGroup(object, ZERO_MATRIX, model, 0);
      if (result.keep) {
        kept.push(result.changed && result.node ? result.node : object);
        if (result.changed) changed = true;
      } else {
        changed = true;
      }
      continue;
    }
    const geometry = objectShapes(object, ZERO_MATRIX, type);
    if (geometryIntersectsPaper(geometry, model) ||
        fixedTextExtendsOntoPaper(object, ZERO_MATRIX, type, model)) {
      kept.push(object);
    } else {
      changed = true;
    }
  }
  if (!changed) return snapshot;
  return { ...snapshot, objects: kept as FabricJson["objects"] };
}
