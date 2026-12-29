import type { PreviewPropsOffset } from "$/types";
import { rotatePaperOffset } from "$/utils/label_geometry";

/** Default print offset for a new label (design pixels, inner type). */
export const defaultDraftOffset = (): PreviewPropsOffset => ({
  x: 0,
  y: 0,
  offsetType: "inner",
});

export const cloneDraftOffset = (
  offset: PreviewPropsOffset | undefined,
): PreviewPropsOffset | undefined =>
  offset === undefined ? undefined : { ...offset };

/** Resolve an absent label/session offset to the original new-label default. */
export const resolveDraftOffset = (
  offset: PreviewPropsOffset | undefined,
): PreviewPropsOffset => (offset === undefined ? defaultDraftOffset() : { ...offset });

/** Compare two offsets by their effective data, treating absent as zero inner. */
export const sameEffectiveOffset = (
  a: PreviewPropsOffset | undefined,
  b: PreviewPropsOffset | undefined,
): boolean => {
  const left = resolveDraftOffset(a);
  const right = resolveDraftOffset(b);
  return left.x === right.x && left.y === right.y && left.offsetType === right.offsetType;
};

/** Exact stored-object comparison, including an absent offset. */
export const sameStoredOffset = (
  a: PreviewPropsOffset | undefined,
  b: PreviewPropsOffset | undefined,
): boolean => {
  if (a === undefined || b === undefined) return a === b;
  return a.x === b.x && a.y === b.y && a.offsetType === b.offsetType;
};

/** The editor's paper rotation is always a clockwise quarter turn. */
export const rotateDraftOffsetClockwise = (
  offset: PreviewPropsOffset,
): PreviewPropsOffset => rotatePaperOffset(offset, "left");

/** Rotate a draft offset by a number of clockwise quarter turns. */
export const rotateDraftOffsetByTurns = (
  offset: PreviewPropsOffset,
  turns: number,
): PreviewPropsOffset => {
  let result = { ...offset };
  const steps = ((turns % 4) + 4) % 4;
  for (let i = 0; i < steps; i++) result = rotateDraftOffsetClockwise(result);
  return result;
};

/** Convert an offset between two paper turn counts (for example 3 and 0). */
export const rotateDraftOffsetBetweenTurns = (
  offset: PreviewPropsOffset,
  fromTurns: number | undefined,
  toTurns: number | undefined,
): PreviewPropsOffset =>
  rotateDraftOffsetByTurns(offset, (toTurns ?? 0) - (fromTurns ?? 0));
