/** A measurement, never a crop. In particular the inside of the sheet is
 *  not a mask: logos, transparent windows and white panels are immaterial. */
export type Outline =
  | { kind: "unknown"; reason: "empty" | "multiple" | "uneven" | "unsupported" }
  | { kind: "rectangle"; radiusPx: number; opaque: boolean; margin: boolean };

const cornerLoss = 1 - Math.PI / 4;

export type Pixels = Pick<ImageData, "width" | "height" | "data">;

export function measureOutline(
  { width: w, height: h, data }: Pixels,
  cableBody = false,
  stride = w,
): Outline {
  const col = new Uint8Array(w), row = new Uint8Array(h);
  let max = 0, opaque = true;
  const alpha = (x: number, y: number) => data[(stride * y + x) * 4 + 3];
  for (let y = 0; y < h; y++) {
    for (let x = 0; x < w; x++) {
      const a = alpha(x, y);
      // In the explicit right-tail layout the connector can protrude from
      // the lower half. Measure the body width on the intact upper face.
      if ((!cableBody || y < h * 0.4) && a > col[x]) col[x] = a;
      if (a > row[y]) row[y] = a;
      if (a > max) max = a;
      if (a < 255) opaque = false;
    }
  }
  if (!max || (cableBody && !col.some(Boolean))) return { kind: "unknown", reason: "empty" };
  if (opaque) return { kind: "rectangle", radiusPx: 0, opaque, margin: false };

  const limits = (profile: Uint8Array) => {
    let from = 0, to = profile.length - 1;
    while (!profile[from]) from++;
    while (!profile[to]) to--;
    return { from, to, size: to - from + 1, separated: profile.subarray(from, to + 1).includes(0) };
  };
  const xs = limits(col), ys = limits(row);
  if (xs.separated || ys.separated) return { kind: "unknown", reason: "multiple" };
  const shortSide = Math.min(xs.size, ys.size);
  if (shortSide < 4 || max < 128) return { kind: "unknown", reason: "uneven" };
  const margin = Math.max(xs.from, w - xs.to - 1, ys.from, h - ys.to - 1) > 1;
  const radii: number[] = [];

  for (const right of [false, true]) for (const bottom of [false, true]) {
    // Read inwards from each outside edge. Stop at solid paper, even when
    // pixels deeper inside are transparent. The maximum coverage profiles
    // account for a fractional alpha fringe along a whole row or column.
    const sample = (vertical: boolean) => {
      const lengths: number[] = [];
      // Leave central fold notches out of the four outer corner samples.
      const across = Math.ceil((vertical ? xs : ys).size * (cableBody ? 0.4 : 0.5));
      const inward = Math.ceil((vertical ? ys : xs).size / 2);
      for (let line = 0; line < across; line++) {
        let length = 0;
        for (let i = 0; i < inward; i++) {
          const dx = vertical ? line : i, dy = vertical ? i : line;
          const x = right ? xs.to - dx : xs.from + dx;
          const y = bottom ? ys.to - dy : ys.from + dy;
          const missing = col[x] * row[y] / max - alpha(x, y);
          if (missing <= 0.5) break;
          length += missing / max;
        }
        lengths.push(length);
      }
      return lengths;
    };
    const rows = sample(false), cols = sample(true);
    const radius = (lines: number[]) => Math.sqrt(lines.reduce((a, b) => a + b, 0) / cornerLoss);
    const r = (radius(rows) + radius(cols)) / 2;
    if (r >= shortSide * 0.49) return { kind: "unknown", reason: "unsupported" };
    // A chamfer or notch can have the same lost area as a circular corner.
    // Compare the full run profile with the inferred quarter circle as well.
    const matches = (lines: number[]) => {
      let difference = 0;
      for (const [i, measured] of lines.entries()) {
        const dy = Math.max(0, r - i - 0.5);
        const expected = r - Math.sqrt(Math.max(0, r * r - dy * dy));
        const miss = Math.abs(measured - expected);
        if (miss > Math.max(1.5, Math.sqrt(r) * (i < 2 ? 0.85 : 0.38))) return false;
        difference += miss;
      }
      // A diagonal cut differs by about 19% of its missing area. Allow
      // antialiasing / whole-dot quantisation on small curved corners.
      return difference <= Math.max(1.5, r * 0.32, r * r * cornerLoss * 0.13);
    };
    if (!matches(rows) || !matches(cols)) return { kind: "unknown", reason: "uneven" };
    radii.push(r);
  }
  const radiusPx = radii.reduce((a, b) => a + b) / 4;
  if (Math.max(...radii) - Math.min(...radii) > Math.max(0.85, radiusPx * 0.06)) {
    return { kind: "unknown", reason: "uneven" };
  }
  return { kind: "rectangle", radiusPx, opaque, margin };
}

export function radiusMm(outline: Outline, width: number, height: number, widthMm: number, heightMm: number) {
  if (outline.kind !== "rectangle") return 0;
  return Number((outline.radiusPx * Math.sqrt(widthMm * heightMm / (width * height))).toFixed(6));
}
