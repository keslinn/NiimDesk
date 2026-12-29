import type QRCode from "$/fabric-object/qrcode";
import type Barcode from "$/fabric-object/barcode";
import type ArUcoMarker from "$/fabric-object/aruco";

type PaperPoint = { x: number; y: number };

// Ink geometry shared by print validation and the editor's alignment check.
export function pointsInsideBounds(points: readonly PaperPoint[],
  bounds: { left: number; top: number; right: number; bottom: number }): boolean {
  return points.every(point =>
    point.x >= bounds.left && point.y >= bounds.top &&
    point.x <= bounds.right && point.y <= bounds.bottom);
}

export function qrCodePoints(object: QRCode, count: number): PaperPoint[] {
  const { side, footprint, cos, sin, handedness } = object.geometry;
  const ink = object.printSide ?? (count && footprint === 1 ? Math.floor(side / count) * count : side);
  if (!(ink > 0)) return [];
  const [, , , , cx, cy] = object.calcTransformMatrix();
  if (footprint === 1) {
    const radius = ink / 2;
    const x = Math.floor(cx) - Math.floor(radius);
    const y = Math.floor(cy) - Math.floor(radius);
    return [{ x, y }, { x: x + ink, y }, { x: x + ink, y: y + ink }, { x, y: y + ink }];
  }
  const half = ink / 2;
  const ux = cos * half;
  const uy = sin * half;
  const vx = -handedness * sin * half;
  const vy = handedness * cos * half;
  return [
    { x: cx - ux - vx, y: cy - uy - vy },
    { x: cx + ux - vx, y: cy + uy - vy },
    { x: cx + ux + vx, y: cy + uy + vy },
    { x: cx - ux + vx, y: cy - uy + vy },
  ];
}

export function barcodeBarPoints(object: Barcode): PaperPoint[] {
  const raw = object as unknown as {
    barcodeEncoded?: string;
    scaleFactor?: number;
    barStart?: number;
    barTop?: number;
    shortBarHeight?: number;
  };
  const encoded = raw.barcodeEncoded ?? "";
  const first = encoded.indexOf("1");
  const last = encoded.lastIndexOf("1");
  if (first < 0 || last < 0 || typeof raw.barStart !== "number" ||
      typeof raw.barTop !== "number" || typeof raw.shortBarHeight !== "number") return [];
  const scale = raw.scaleFactor ?? 1;
  const start = raw.barStart + first * scale;
  const end = raw.barStart + (last + 1) * scale;
  const top = raw.barTop;
  const bottom = top + raw.shortBarHeight;
  const [a, b, c, d, x, y] = object.calcTransformMatrix();
  const point = (along: number, across: number) => ({
    x: x + a * along + c * across,
    y: y + b * along + d * across,
  });
  return [point(start, top), point(end, top), point(end, bottom), point(start, bottom)];
}

export function arUcoCodePoints(object: ArUcoMarker): PaperPoint[] {
  const inner = ({ "4x4": 4, "5x5": 5, "6x6": 6 } as const)[object.dictionary as "4x4" | "5x5" | "6x6"];
  if (!inner) return [];
  const total = inner + 2;
  const cell = Math.floor(object.width / total);
  const marker = cell * total;
  if (cell < 1 || marker > object.width) return [];
  const start = -Math.floor(marker / 2) - 0.5;
  const end = start + marker;
  const [a, b, c, d, x, y] = object.calcTransformMatrix();
  const point = (lx: number, ly: number) => ({
    x: x + a * lx + c * ly,
    y: y + b * lx + d * ly,
  });
  return [
    point(start, start),
    point(end, start),
    point(end, end),
    point(start, end),
  ];
}
