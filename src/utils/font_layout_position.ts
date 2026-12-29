import { positionUnits } from "./position_units";

// Only an automatic font layout can change these reference points. Keep them
// on live objects and in-memory history nodes, never in the exported format.
export type FontOffset = { x: bigint; y: bigint };
export const fontOffsets = new WeakMap<object, FontOffset>();
type Position = { left: number; top: number };

export function authoredPosition(position: Position, offset = fontOffsets.get(position)): FontOffset {
  return { x: positionUnits(position.left) + (offset?.x ?? 0n), y: positionUnits(position.top) + (offset?.y ?? 0n) };
}

export function preserveAuthoredPosition(object: object, position: Position, authored: FontOffset) {
  const x = authored.x - positionUnits(position.left);
  const y = authored.y - positionUnits(position.top);
  if (x || y) fontOffsets.set(object, { x, y });
  else fontOffsets.delete(object);
}
