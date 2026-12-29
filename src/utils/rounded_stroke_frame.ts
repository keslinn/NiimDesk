import { Circle, Point, util, type Rect, type TBBox, type TMat2D } from "fabric";

type Clip = (polygon: Point[], disk?: { object: Circle; matrix: TMat2D }) => Point[];

// In pen coordinates a continuous stroke is a unit disk swept along the
// Fabric path. A cubic and its endpoint chord differ by at most the largest
// difference of corresponding Bezier controls (the convex hull property).
// Capsules about the chord with radii 1 ± that error therefore bound the
// painted strip from within and without, including very wide strokes.
export function roundedStrokeCorners(shape: Rect, box: TBBox, matrix: TMat2D, clip: Clip,
  vertices: Point[]) {
  const hx = shape.width / 2, hy = shape.height / 2;
  const dx = box.width / 2 - hx, dy = box.height / 2 - hy;
  const rx = Math.min(shape.rx, hx), ry = Math.min(shape.ry, hy);
  if (!(dx > 0 && dy > 0 && rx > 0 && ry > 0)) return false;
  const disk = new Circle({ radius: 1, strokeWidth: 0 });
  const pen = util.multiplyTransformMatrices(matrix, [dx, 0, 0, dy, 0, 0]);
  const reach = vertices.length ? util.makeBoundingBoxFromPoints(vertices) : undefined;
  let left = reach?.left ?? Infinity, top = reach?.top ?? Infinity;
  let right = reach ? left + reach.width : -Infinity, bottom = reach ? top + reach.height : -Infinity;
  const scale = Math.max(1, Math.hypot(pen[0], pen[1]) * hx / dx, Math.hypot(pen[2], pen[3]) * hy / dy);
  const tolerance = scale * 1e-10;
  function capsule(a: Point, b: Point, radius: number) {
    const delta = b.subtract(a), length = Math.hypot(delta.x, delta.y);
    const normal = new Point(-delta.y, delta.x).scalarMultiply(length ? radius / length : 0);
    const polygon = [a.add(normal), b.add(normal), b.subtract(normal), a.subtract(normal)];
    const points = clip(polygon.map(p => p.transform(pen)));
    for (const center of [a, b]) {
      const m = util.multiplyTransformMatrices(pen, [radius, 0, 0, radius, center.x, center.y]);
      points.push(...clip([new Point(-1, -1), new Point(1, -1), new Point(1, 1), new Point(-1, 1)]
        .map(p => p.transform(m)), { object: disk, matrix: m }));
    }
    return points;
  }
  function covered(points: Point[]) {
    return points.every(p => p.x >= left - tolerance && p.x <= right + tolerance &&
      p.y >= top - tolerance && p.y <= bottom + tolerance);
  }
  function visit(a: Point, b: Point, c: Point, d: Point) {
    const error = Math.max(b.distanceFrom(a.lerp(d, 1 / 3)), c.distanceFrom(a.lerp(d, 2 / 3)));
    if (error < 1) {
      const inner = capsule(a, d, 1 - error);
      for (const p of inner) {
        if (p.x < left || p.x > right || p.y < top || p.y > bottom) vertices.push(p);
        left = Math.min(left, p.x);
        right = Math.max(right, p.x);
        top = Math.min(top, p.y);
        bottom = Math.max(bottom, p.y);
      }
    }
    if (covered(capsule(a, d, 1 + error)) || error * Math.max(dx, dy) <= Number.EPSILON * scale) return;
    const ab = a.midPointFrom(b), bc = b.midPointFrom(c), cd = c.midPointFrom(d);
    const abc = ab.midPointFrom(bc), bcd = bc.midPointFrom(cd), mid = abc.midPointFrom(bcd);
    visit(a, ab, abc, mid);
    visit(mid, bcd, cd, d);
  }
  // Reflect the top-right cubic into all four corners. The same transform
  // maps a circular pen to Fabric's anisotropic uniform stroke when needed.
  for (const sx of [-1, 1]) for (const sy of [-1, 1]) {
    const p = (x: number, y: number) => new Point(sx * x / dx, sy * y / dy);
    const k = 1 - 0.5522847498;
    visit(p(hx - rx, hy), p(hx - k * rx, hy), p(hx, hy - k * ry), p(hx, hy - ry));
  }
  return true;
}
