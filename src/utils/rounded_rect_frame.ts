// Fabric stores ordinary dimensions and transforms rounded, while LabelDesk
// writes left/top in full precision. Bound the position of each painted corner
// over the original field ranges before deciding that a saved edge is too short.
import * as fabric from "fabric";

type Range = readonly [number, number];
const add = (a: Range, b: Range): Range => [a[0] + b[0], a[1] + b[1]];
const product = (a: Range, b: Range): Range => {
  const values = [a[0] * b[0], a[0] * b[1], a[1] * b[0], a[1] * b[1]];
  return [Math.min(...values), Math.max(...values)];
};
const negate = (a: Range): Range => [-a[1], -a[0]];
const zero: Range = [0, 0];

function originOffset(origin: fabric.TOriginX | fabric.TOriginY | number) {
  if (typeof origin === "number") return 0.5 - origin;
  return { left: 0.5, top: 0.5, center: 0, right: -0.5, bottom: -0.5 }[origin];
}

// Moving the origin to the center uses |coefficient|, then projecting a
// corner uses the signed coefficient. Keep them coupled at edge origins.
function cornerCoefficient(range: Range, origin: number, corner: number): Range {
  const at = (v: number) => origin * Math.abs(v) + corner * v;
  const values = [at(range[0]), at(range[1])];
  if (range[0] < 0 && range[1] > 0) values.push(0);
  return [Math.min(...values), Math.max(...values)];
}

export type EdgeRange = { left: Range; right: Range; top: Range; bottom: Range };

export function roundedRectBounds(rect: fabric.FabricObject, includeStroke: boolean,
  { initialLayout = false, sideCenters = false, exactTransform = false }:
    { initialLayout?: boolean; sideCenters?: boolean; exactTransform?: boolean } = {}): EdgeRange | undefined {
  const halfUnit = 0.5 * 10 ** -fabric.config.NUM_FRACTION_DIGITS;
  // A previous writer could only have rounded to a representable value.
  // Left/top were already exact, and some legacy transforms were exact too.
  const uncertainty = (v: number) => fabric.util.toFixed(v, fabric.config.NUM_FRACTION_DIGITS) === v ? halfUnit : 0;
  const positive = (v: number): Range => [Math.max(0, v - uncertainty(v)), v + uncertainty(v)];
  const transformError = (v: number) => exactTransform ? 0 : uncertainty(v);
  const scale = (v: number): Range => exactTransform ? [v, v] : positive(v);
  const radians = Math.PI / 180;
  const skew = (v: number): Range => [
    Math.tan((v - transformError(v)) * radians), Math.tan((v + transformError(v)) * radians),
  ];
  const kx = skew(rect.skewX), ky = skew(rect.skewY);
  if (kx[0] > kx[1] || ky[0] > ky[1]) return;
  const sx = rect.flipX ? negate(scale(rect.scaleX)) : scale(rect.scaleX);
  const sy = rect.flipY ? negate(scale(rect.scaleY)) : scale(rect.scaleY);
  // Fabric composes S * skewX * skewY, then rotates about the relative center.
  const a = product(sx, add([1, 1], product(kx, ky)));
  const b = product(sy, ky);
  const c = product(sx, kx);
  const d = sy;
  const angle = rect.angle * radians, delta = transformError(rect.angle) * radians;
  const sin = Math.sin(angle), cos = Math.cos(angle);
  const trigRange = (v: number, derivative: number): Range => {
    const error = Math.abs(derivative) * delta + delta * delta / 2;
    return [Math.max(-1, v - error), Math.min(1, v + error)];
  };
  const sine = trigRange(sin, cos), cosine = trigRange(cos, sin);
  const stroke = positive(rect.strokeWidth);
  const paintStroke = includeStroke && !rect.strokeUniform;
  const w = add(positive(rect.width), paintStroke ? stroke : zero);
  const h = add(positive(rect.height), paintStroke ? stroke : zero);
  const ox = originOffset(rect.originX), oy = originOffset(rect.originY);
  // A noncentral origin uses the stroke even when only the fill is evidence.
  function offset(first: Range, second: Range, origin: number): Range {
    if (rect.strokeUniform) return product([origin, origin], stroke);
    if (paintStroke) return zero;
    return product(add(cornerCoefficient(first, origin, 0), cornerCoefficient(second, origin, 0)), stroke);
  }
  const offsetX = offset(a, c, ox), offsetY = offset(b, d, oy);
  const xs: Range[] = [], ys: Range[] = [];
  // Rounded corners and bevelled outlines still reach the middle of each side.
  const points = sideCenters ? [[-0.5, 0], [0.5, 0], [0, -0.5], [0, 0.5]] :
    [[-0.5, -0.5], [0.5, -0.5], [-0.5, 0.5], [0.5, 0.5]];
  for (const [x, y] of points) {
    const localX = add(offsetX, add(product(cornerCoefficient(a, ox, x), w), product(cornerCoefficient(c, ox, y), h)));
    const localY = add(offsetY, add(product(cornerCoefficient(b, oy, x), w), product(cornerCoefficient(d, oy, y), h)));
    const dx = add(product(cosine, localX), product(negate(sine), localY));
    const dy = add(product(sine, localX), product(cosine, localY));
    xs.push(add([rect.left, rect.left], dx));
    ys.push(add([rect.top, rect.top], dy));
  }
  // FitContentLayout adds a uniform stroke in the group plane. The solid
  // footprint used to prove a shortage excludes this scale-dependent margin.
  const pad = initialLayout && rect.strokeUniform ? product(stroke, [0.5, 0.5]) : zero;
  const min = (points: Range[]): Range => add(negate(pad), [
    Math.min(...points.map(p => p[0])), Math.min(...points.map(p => p[1])),
  ]);
  const max = (points: Range[]): Range => add(pad, [
    Math.max(...points.map(p => p[0])), Math.max(...points.map(p => p[1])),
  ]);
  return { left: min(xs), right: max(xs), top: min(ys), bottom: max(ys) };
}
