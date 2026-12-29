import { nearestPosition, positionUnits } from "./position_units";

// Width and height belong to an authored frame. For coordinates, a nudge
// and automatic reflow can both move the same frame before its next commit.
const fields = ["left", "top", "width", "height"] as const;
type Geometry = Record<typeof fields[number], number>;
type Measurement = { origin: object; value: number; authoredDelta: bigint };
const measurements = new WeakMap<object, Measurement[]>();

function readGeometry(object: Geometry): Measurement[] {
  const previous = measurements.get(object);
  return fields.map((field, index) => {
    const prior = previous?.[index];
    const value = object[field];
    if (prior?.value === value) return prior;
    const position = field === "left" || field === "top";
    const delta = prior ? positionUnits(value) - positionUnits(prior.value) : 0n;
    return {
      origin: position && prior ? prior.origin : {},
      value,
      authoredDelta: (prior?.authoredDelta ?? 0n) + delta,
    };
  });
}

// Same-text edits can move or resize a frame. Font layout may change these
// same fields between inputs, while height follows the wrapping of the text.
export function trackInlineBounds(object: Geometry): () => boolean {
  const start = readGeometry(object);
  measurements.set(object, start);
  return () => readGeometry(object).some((current, index) =>
    fields[index] !== "height" && current.authoredDelta !== start[index].authoredDelta);
}

export function captureLayoutHistory(object: Geometry, entry: Geometry): void {
  const current = readGeometry(object);
  measurements.set(object, current);
  measurements.set(entry, current);
}

// Undoing a real resize restores the last measured width of the old frame.
// Keep that entry's measurement in sync without changing its origin or
// mutating the measurements it originally shared with the live object.
export function setMeasuredHistoryWidth(entry: Geometry, width: number): void {
  entry.width = width;
  const prior = measurements.get(entry);
  if (prior) measurements.set(entry, fields.map((field, index) =>
    field === "width" ? { ...prior[index], value: width } : prior[index]));
}

export function measureLayoutHistory(object: Geometry, entry?: Geometry): () => void {
  const before = (entry && measurements.get(entry)) ?? readGeometry(object);
  return () => {
    measurements.set(object, fields.map((field, index) => {
      const prior = before[index];
      return prior.value === object[field] ? prior : { ...prior, value: object[field] };
    }));
  };
}

export function acceptLayoutHistory(object: Geometry, entry: Geometry): void {
  const current = measurements.get(object);
  const prior = measurements.get(entry);
  if (!current || !prior) return;
  measurements.set(entry, fields.map((field, index) => {
    const measured = current[index];
    const saved = prior[index];
    if (measured.origin !== saved.origin || entry[field] !== saved.value) return saved;
    // Keep the entry's own translation while adopting the last measured
    // geometry. Subsequent saves during this gesture must be idempotent.
    let value = measured.value;
    if (measured.authoredDelta !== saved.authoredDelta) {
      const movement = measured.authoredDelta - saved.authoredDelta;
      value = nearestPosition(positionUnits(value) - movement);
    }
    if (value === saved.value) return saved;
    entry[field] = value;
    return { ...saved, value };
  }));
}
