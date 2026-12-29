import { Circle, Point, Rect, util, type BaseFabricObject, type TMat2D } from "fabric";

type Axis = "x" | "y";
type Interval = { low: number; high: number };
type Piece = { a: Point; b: Point; at?: (t: number) => Point };
type Mask = { object: BaseFabricObject; matrix: TMat2D };

export function fullCurve(mask: BaseFabricObject) {
  if (mask instanceof Circle) {
    const sweep = (mask.endAngle - mask.startAngle) * (mask.counterClockwise ? -1 : 1);
    return sweep >= 360 && mask.radius > 0;
  }
  return mask instanceof Rect && mask.rx >= 0 && mask.ry >= 0 && !!(mask.rx || mask.ry);
}

// The endpoints bracket a root. Stop at the resolution of a double.
function crossing(at: (t: number) => number, low: number, high: number) {
  const positive = at(low) > 0;
  for (let step = 0; step < 54; step++) {
    const mid = (low + high) / 2;
    const value = at(mid);
    if (!value || mid === low || mid === high) return mid;
    if ((value > 0) === positive) low = mid;
    else high = mid;
  }
  return (low + high) / 2;
}

// Fabric's rounded Rect uses this cubic handle. Circle uses a canvas arc.
const handle = 0.5522847498;
const cubic = (t: number) => (1 - t) * (1 - t) * (1 + 2 * t) + 3 * handle * (1 - t) * t * t;
const slope = (t: number) => 6 * (handle - 1) * t + (6 - 9 * handle) * t * t;

// Split the contour at its extrema on the scan axis. Each remaining piece
// crosses a scan line at most once (or lies on that line).
function curvePieces({ object, matrix }: Mask, axis: Axis): Piece[] {
  const circle = object instanceof Circle;
  const hx = object.width / 2, hy = object.height / 2;
  const rx = circle ? object.radius : Math.min((object as Rect).rx, hx);
  const ry = circle ? object.radius : Math.min((object as Rect).ry, hy);
  const radial = [new Point(0, -ry), new Point(rx, 0), new Point(0, ry), new Point(-rx, 0)]
    .map(vector => vector.transform(matrix, true));
  const pieces: Piece[] = [];
  for (let i = 0; i < 4; i++) {
    const u = radial[i], v = radial[(i + 1) % 4];
    const center = new Point(i < 2 ? hx - rx : rx - hx, i === 0 || i === 3 ? ry - hy : hy - ry).transform(matrix);
    function point(t: number) {
      if (t === 0) return center.add(u);
      if (t === 1) return center.add(v);
      const angle = t * Math.PI / 2;
      return center.add(u.scalarMultiply(circle ? Math.cos(angle) : cubic(t)))
        .add(v.scalarMultiply(circle ? Math.sin(angle) : cubic(1 - t)));
    }
    if (pieces.length) pieces.push({ a: pieces[pieces.length - 1].b, b: point(0) });
    const a = u[axis], b = v[axis];
    const stops = [0, 1];
    if (a * b > 0) stops.splice(1, 0, circle ? Math.atan(b / a) * 2 / Math.PI :
      crossing(t => a * slope(t) - b * slope(1 - t), 0, 1));
    for (let j = 1; j < stops.length; j++) {
      const lo = stops[j - 1], hi = stops[j];
      pieces.push({ a: point(lo), b: point(hi), at: t => point(lo + t * (hi - lo)) });
    }
  }
  pieces.push({ a: pieces[pieces.length - 1].b, b: pieces[0].a });
  return pieces;
}

function section(pieces: Piece[], axis: Axis, pos: number): Interval {
  const other = axis === "x" ? "y" : "x";
  let low = Infinity, high = -Infinity;
  for (const { a, b, at } of pieces) {
    const from = a[axis], to = b[axis];
    if (pos < Math.min(from, to) || pos > Math.max(from, to)) continue;
    if (from === to) {
      low = Math.min(low, a[other], b[other]);
      high = Math.max(high, a[other], b[other]);
      continue;
    }
    let value: number;
    if (pos === from) value = a[other];
    else if (pos === to) value = b[other];
    else if (at) value = at(crossing(t => at(t)[axis] - pos, 0, 1))[other];
    else value = a[other] + (b[other] - a[other]) * ((pos - from) / (to - from));
    low = Math.min(low, value);
    high = Math.max(high, value);
  }
  return { low, high };
}

// For a convex polygon outside a convex hole, an extremum is attained on a
// polygon edge: any exterior point belongs to a half-plane disjoint from the
// hole. On an edge with one endpoint inside, the crossing is unique. Only
// the bounds of these witnesses may be used, not their filled convex hull.
export function outsideMaskExtrema(polygon: Point[], mask: Mask): Point[] {
  const contour = curvePieces(mask, "x");
  const outside = (p: Point) => {
    const span = section(contour, "x", p.x);
    return p.y < span.low || p.y > span.high;
  };
  const result: Point[] = [];
  let prev = polygon[polygon.length - 1], wasOutside = outside(prev);
  for (const point of polygon) {
    const isOutside = outside(point);
    if (isOutside !== wasOutside) {
      const t = crossing(t => outside(prev.lerp(point, t)) ? 1 : -1, 0, 1);
      result.push(prev.lerp(point, t));
    }
    if (isOutside) result.push(point);
    prev = point;
    wasOutside = isOutside;
  }
  return result;
}

// Split the disk contour wherever the cutout crosses it. In unit-disk
// coordinates a rational Bezier (X/W,Y/W) crosses when X² + Y² - W² = 0.
// Bernstein coefficients bound that polynomial on every subinterval.
function diskCrossings(mask: Mask): number[] {
  const { object, matrix } = mask;
  const circle = object instanceof Circle;
  const hx = object.width / 2, hy = object.height / 2;
  const rx = circle ? hx : Math.min((object as Rect).rx, hx);
  const ry = circle ? hy : Math.min((object as Rect).ry, hy);
  const angles: number[] = [];
  const binomial = [[1], [1, 1], [1, 2, 1], [1, 3, 3, 1], [1, 4, 6, 4, 1],
    [1, 5, 10, 10, 5, 1], [1, 6, 15, 20, 15, 6, 1]];
  function intersect(points: Point[], weights = points.map(() => 1)) {
    const n = points.length - 1;
    const coeff = Array<number>(2 * n + 1).fill(0);
    for (let i = 0; i <= n; i++) for (let j = 0; j <= n; j++) {
      coeff[i + j] += (points[i].x * points[j].x + points[i].y * points[j].y - 1) *
        weights[i] * weights[j] * binomial[n][i] * binomial[n][j] / binomial[2 * n][i + j];
    }
    function angle(t: number) {
      let x = 0, y = 0;
      for (let i = 0; i <= n; i++) {
        const weight = binomial[n][i] * (1 - t) ** (n - i) * t ** i * weights[i];
        x += points[i].x * weight;
        y += points[i].y * weight;
      }
      angles.push(Math.atan2(y, x));
    }
    function isolate(values: number[], lo: number, hi: number) {
      if (values[0] === 0) angle(lo);
      if (values.at(-1) === 0) angle(hi);
      if (values.every(x => x >= 0) || values.every(x => x <= 0)) return;
      const mid = (lo + hi) / 2;
      if (hi - lo < 4 * Number.EPSILON) { angle(mid); return; }
      let row = values;
      const left = [row[0]], right = [row[row.length - 1]];
      while (row.length > 1) {
        row = row.slice(1).map((v, i) => (row[i] + v) / 2);
        left.push(row[0]);
        right.unshift(row[row.length - 1]);
      }
      isolate(left, lo, mid);
      isolate(right, mid, hi);
    }
    isolate(coeff, 0, 1);
  }
  const radial = [new Point(0, -ry), new Point(rx, 0), new Point(0, ry), new Point(-rx, 0)]
    .map(v => v.transform(matrix, true));
  const starts: Point[] = [], ends: Point[] = [];
  for (let i = 0; i < 4; i++) {
    const center = new Point(i < 2 ? hx - rx : rx - hx, i === 0 || i === 3 ? ry - hy : hy - ry).transform(matrix);
    const u = radial[i], v = radial[(i + 1) % 4];
    const a = center.add(u), b = center.add(v);
    starts.push(a);
    ends.push(b);
    if (rx || ry) {
      if (circle) intersect([a, a.add(v), b], [1, Math.SQRT1_2, 1]);
      else intersect([a, a.add(v.scalarMultiply(handle)), b.add(u.scalarMultiply(handle)), b]);
    }
  }
  for (let i = 0; i < 4; i++) intersect([ends[i], starts[(i + 1) % 4]]);
  return angles;
}

export function diskOutsideMask(matrix: TMat2D, hole: Mask): Point[] {
  const mask = { object: hole.object, matrix: util.multiplyTransformMatrices(util.invertTransform(matrix), hole.matrix) };
  // When a circular cutout coincides with the join, the two curves have
  // infinitely many common points. Test containment before isolating roots.
  if (mask.object instanceof Circle) {
    const [a, b, c, d, x, y] = mask.matrix;
    const major = (Math.hypot(a + d, b - c) + Math.hypot(a - d, b + c)) / 2;
    const inradius = major && Math.abs(a * d - b * c) / major * mask.object.radius;
    if (inradius >= 1 + Math.hypot(x, y)) return [];
  }
  const contour = curvePieces(mask, "x");
  const stops = [-Math.PI, Math.PI, ...diskCrossings(mask)];
  for (const i of [0, 1]) {
    stops.push(Math.atan2(matrix[i + 2], matrix[i]), Math.atan2(-matrix[i + 2], -matrix[i]));
  }
  stops.sort((a, b) => a - b);
  const point = (t: number) => new Point(Math.cos(t), Math.sin(t));
  const result: Point[] = [];
  for (let i = 1; i < stops.length; i++) {
    const lo = stops[i - 1], hi = stops[i];
    if (hi === lo) continue;
    const p = point((lo + hi) / 2);
    const span = section(contour, "x", p.x);
    if (p.y < span.low || p.y > span.high) {
      result.push(point(lo).transform(matrix), p.transform(matrix), point(hi).transform(matrix));
    }
  }
  return result;
}

function projection(polygon: Point[], masks: Mask[], axis: Axis): Interval | undefined {
  const contours = [polygon.map((a, i) => ({ a, b: polygon[(i + 1) % polygon.length] })),
    ...masks.map(mask => curvePieces(mask, axis))];
  const low = Math.max(...contours.map(c => Math.min(...c.map(piece => piece.a[axis]))));
  const high = Math.min(...contours.map(c => Math.max(...c.map(piece => piece.a[axis]))));
  if (low >= high) return;
  // Sections of convex shapes are intervals. Their common length (signed
  // when separated) is concave, including when two curved boundaries meet.
  function overlap(pos: number) {
    const spans = contours.map(c => section(c, axis, pos));
    return Math.min(...spans.map(s => s.high)) - Math.max(...spans.map(s => s.low));
  }
  let a = low, b = high, inside = (a + b) / 2;
  for (let step = 0; overlap(inside) <= 0; step++) {
    if (step >= 90 || inside === a || inside === b) return;
    const left = (2 * a + b) / 3, right = (a + 2 * b) / 3;
    if (overlap(left) < overlap(right)) a = left;
    else b = right;
    inside = (a + b) / 2;
  }
  return { low: overlap(low) >= 0 ? low : crossing(overlap, low, inside),
    high: overlap(high) >= 0 ? high : crossing(overlap, inside, high) };
}

// The caller only consumes extrema. Keep all coordinates in the group's
// plane, so rotation, mirroring and anisotropic scaling apply to each mask.
export function curvedIntersectionBounds(polygon: Point[], masks: Mask[]): Point[] {
  if (polygon.length < 3) return [];
  const x = projection(polygon, masks, "x");
  const y = x && projection(polygon, masks, "y");
  if (!x || !y) return [];
  return [new Point(x.low, y.low), new Point(x.high, y.low), new Point(x.high, y.high), new Point(x.low, y.high)];
}
