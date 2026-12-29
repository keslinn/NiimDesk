import * as fabric from "fabric";
import { readInDocumentPlane } from "$/fabric-object/editor_selection";
import { hasPdfPageLayer } from "./pdf_output";
import { visitAbsoluteClips } from "./absolute_clips";
import { isObjectLocked } from "./layer_utils";
import { changesCodeOutput, type AlignmentOutput } from "./code_alignment";
import { ceilPosition, nearestPosition, positionUnits } from "./position_units";

export type SelectionAlignment = "left" | "center-h" | "right" | "top" | "center-v" | "bottom";
export type SelectionDistribution = "horizontal" | "vertical";
export type SelectionStackEdge = "front" | "back";
export type AlignmentBounds = { left: number; top: number; width: number; height: number };

type AlignmentMoves = Map<fabric.FabricObject, { left: number; top: number }>;

// Only absolute clips live outside the owner's transform.
function translateClips(object: fabric.FabricObject, x: number, y: number) {
  visitAbsoluteClips(object, clip => {
    clip.set({ left: clip.left + x, top: clip.top + y });
    clip.setCoords();
  });
}

const moveBy = (object: fabric.FabricObject, x: number, y: number) => {
  if (!x && !y) return;
  translateClips(object, x, y);
  const position = object.getXY();
  object.setXY(new fabric.Point(position.x + x, position.y + y));
  object.setCoords();
};

const horizontalAlignment = (edge: SelectionAlignment) =>
  edge === "left" || edge === "center-h" || edge === "right";

function boundary(box: AlignmentBounds, edge: SelectionAlignment) {
  const horizontal = horizontalAlignment(edge);
  const start = horizontal ? box.left : box.top;
  const length = horizontal ? box.width : box.height;
  if (edge === "left" || edge === "top") return start;
  return start + (edge === "center-h" || edge === "center-v" ? length / 2 : length);
}

export const alignmentOffset = (
  bounds: AlignmentBounds,
  target: AlignmentBounds,
  alignment: SelectionAlignment,
): fabric.Point => {
  const delta = boundary(target, alignment) - boundary(bounds, alignment);
  return horizontalAlignment(alignment) ? new fabric.Point(delta, 0) : new fabric.Point(0, delta);
};

// Older drafts can store the remainder of subtracting two much larger
// positions at an edge near zero. Allow 1e-12 document pixels for that
// cancellation, or the relative error bound if larger.
// Only decide whether to move. Never round the draft or the result.
function needsAlignment(current: number, next: number, reference = 0) {
  const scale = Math.max(Math.abs(current), Math.abs(next), Math.abs(reference));
  return Math.abs(current - next) > Math.max(1e-12, 8 * Number.EPSILON * scale);
}

export const alignObjectToBounds = (
  object: fabric.FabricObject,
  target: AlignmentBounds,
  alignment: SelectionAlignment,
  output?: AlignmentOutput,
) => {
  // Solve for the stored origin once. Adding an offset to the old position
  // can leave a fractional remainder which the next click would "correct".
  const before = object.getXY();
  const plane = object.group?.calcTransformMatrix() ?? fabric.iMatrix;
  const relative = fabric.util.makeBoundingBoxFromPoints(originCorners(object).map(p => p.transform(plane, true)));
  const horizontal = horizontalAlignment(alignment);
  const goal = boundary(target, alignment);
  const origin = goal - boundary(relative, alignment);
  const span = horizontal ? Math.max(relative.width, target.width) : Math.max(relative.height, target.height);
  const next = horizontal ? new fabric.Point(origin, before.y) : new fabric.Point(before.x, origin);
  if (!needsAlignment(horizontal ? before.x : before.y, origin, Math.max(span, Math.abs(goal)))) {
    const local = object.group ? fabric.util.sendPointToPlane(next, undefined, plane) : next;
    if (!changesCodeOutput(object, { left: local.x, top: local.y }, output)) return false;
  }
  if (object.group) object.setXY(next);
  else object.set({ left: next.x, top: next.y });
  const delta = object.getXY().subtract(before);
  if (!delta.x && !delta.y) return false;
  translateClips(object, delta.x, delta.y);
  object.setCoords();
  object.canvas?.renderAll();
  return true;
};

const finish = (selection: fabric.ActiveSelection) => {
  selection.triggerLayout();
  selection.getObjects().forEach((object) => object.setCoords());
  selection.setCoords();
  selection.canvas?.renderAll();
};

// Measure corners relative to the stored origin, independently of its location.
function originCorners(object: fabric.FabricObject) {
  const { left, top } = object;
  try {
    object.set({ left: 0, top: 0 });
    return Object.values(object.calcACoords());
  } finally {
    object.set({ left, top });
  }
}

function topAlignmentMember(object: fabric.FabricObject) {
  const plane = object.parent?.calcTransformMatrix() ?? fabric.iMatrix;
  const top = Math.min(...originCorners(object).map(p => p.transform(plane, true).y));
  const offset = positionUnits(top) + positionUnits(plane[5]);
  const edgeAt = (left: number, top: number) =>
    offset + positionUnits(plane[1] * left) + positionUnits(plane[3] * top);
  return { object, plane, offset, edgeAt, edge: edgeAt(object.left, object.top) };
}

function alignedPosition(member: ReturnType<typeof topAlignmentMember>, target: bigint) {
  const { object, edgeAt, plane } = member;
  let { left, top } = object;
  if (!object.parent) return { left, top: ceilPosition(target - member.offset) };

  // A scene-vertical translation can affect both coordinates inside a group.
  // Accept only representable moves that approach the common edge without
  // crossing it and becoming a new anchor on the next click.
  const vertical = fabric.util.sendVectorToPlane(new fabric.Point(0, 1), undefined, plane);
  // Follow the local axis that contributes most to the vertical move. Once
  // its coordinate cannot advance, moving only the other axis would slide
  // the artwork sideways along the rounding error.
  const followX = Math.abs(plane[1] * vertical.x) > Math.abs(plane[3] * vertical.y);
  let edge = member.edge;
  while (edge > target) {
    let step = ceilPosition(target - edge);
    for (;;) {
      const x = left + step * vertical.x;
      const y = top + step * vertical.y;
      if (followX ? x === left : y === top) return { left, top };
      const next = edgeAt(x, y);
      if (next >= edge) return { left, top };
      if (next >= target) {
        left = x;
        top = y;
        edge = next;
        break;
      }
      step /= 2;
    }
  }
  return { left, top };
}

function alignTop(selection: fabric.ActiveSelection, objects: fabric.FabricObject[], output?: AlignmentOutput) {
  const moves = readInDocumentPlane(selection, () => {
    const members = objects.map(topAlignmentMember);
    const target = members.reduce((min, member) => member.edge < min ? member.edge : min, members[0].edge);
    const moves: AlignmentMoves = new Map();
    for (const member of members) {
      if (member.edge === target) continue;
      const position = alignedPosition(member, target);
      if (needsAlignment(member.object.left, position.left) || needsAlignment(member.object.top, position.top) ||
          changesCodeOutput(member.object, position, output)) {
        moves.set(member.object, position);
      }
    }
    return moves;
  });
  return applyAlignment(selection, moves);
}

function applyAlignment(selection: fabric.ActiveSelection, moves: AlignmentMoves) {
  if (!moves.size) return false;
  for (const [object, position] of moves) {
    selection.exitGroup(object);
    try {
      // Measure the clip's translation outside the temporary selection too.
      const before = object.getXY();
      object.set(position);
      const delta = object.getXY().subtract(before);
      translateClips(object, delta.x, delta.y);
    } finally {
      selection.enterGroup(object, true);
    }
  }
  finish(selection);
  return true;
}

// Measure on the requested document axis. Keep the origin separate from
// the distance to the edge: even a round trip through the object's center
// can lose a representable difference between two origins.
function alignmentMember(object: fabric.FabricObject, alignment: SelectionAlignment, horizontal: boolean) {
  const plane = object.parent?.calcTransformMatrix() ?? fabric.iMatrix;
  const axis = horizontal ? "x" : "y";
  const offsets = originCorners(object).map(p => p.transform(plane, true)[axis]);
  const start = Math.min(...offsets), end = Math.max(...offsets);
  const origin = object.getXY()[axis];
  const offset = alignment === "left" ? start
    : alignment === "center-h" || alignment === "center-v" ? (start + end) / 2 : end;
  return { object, plane, start, end, origin, offset };
}

type AlignmentMember = ReturnType<typeof alignmentMember>;

function commonOrigin(members: AlignmentMember[], alignment: SelectionAlignment) {
  if (alignment === "left") return Math.min(...members.map(m => m.origin));
  if (alignment !== "center-h" && alignment !== "center-v") return Math.max(...members.map(m => m.origin));

  // Find the midpoint of the outside edges in the common origin frame.
  // Symmetric half extents avoid subtracting two rounded center offsets.
  const spans = members.map(m => {
    const radius = (positionUnits(m.end) - positionUnits(m.start)) / 2n;
    const x = positionUnits(m.origin);
    return { low: x - radius, high: x + radius };
  });
  const low = spans.reduce((a, b) => a.low < b.low ? a : b).low;
  const high = spans.reduce((a, b) => a.high > b.high ? a : b).high;
  return nearestPosition((low + high) / 2n);
}

function selectionTarget(members: AlignmentMember[], alignment: SelectionAlignment) {
  const low = Math.min(...members.map(m => m.origin + m.start));
  const high = Math.max(...members.map(m => m.origin + m.end));
  if (alignment === "left") return low;
  if (alignment !== "center-h" && alignment !== "center-v") return high;

  // The widest (or tallest) member will span the centered selection.
  // Use the center it can actually represent on the next click.
  const anchor = members.reduce((a, b) => a.end - a.start >= b.end - b.start ? a : b);
  return anchor.origin + anchor.start === low && anchor.origin + anchor.end === high
    ? anchor.origin + anchor.offset
    : ((low + high) / 2 - anchor.offset) + anchor.offset;
}

export const alignActiveSelection = (selection: fabric.ActiveSelection, alignment: SelectionAlignment, output?: AlignmentOutput) => {
  const objects = selection.getObjects();
  if (objects.length < 2) return false;
  if (alignment === "top") return alignTop(selection, objects, output);
  // A change in selection-local coordinates can disappear on layout. Compute
  // the final document origin directly, without adding a rounded delta back
  // to the original position. Keep the other axis exactly as authored.
  const horizontal = horizontalAlignment(alignment);
  const moves = readInDocumentPlane(selection, () => {
    const moves: AlignmentMoves = new Map();
    const members = objects.map(object => alignmentMember(object, alignment, horizontal));
    // Equal offsets cancel: compare and place the stored origins directly.
    const shared = members.every(m => m.offset === members[0].offset);

    const center = alignment === "center-h" || alignment === "center-v";
    const target = shared ? commonOrigin(members, alignment) : selectionTarget(members, alignment);
    for (const { object, plane, origin, offset: distance } of members) {
      const offset = shared ? 0 : distance;
      let next = target - offset;
      if (origin === next) continue;
      // As for Top, an edge rounded past the target would change the
      // alignment anchor on the next click. Round only such overshoots inward.
      if (!center && (alignment === "left" ? next + offset < target : next + offset > target)) {
        const exact = positionUnits(target) - positionUnits(offset);
        next = alignment === "left" ? ceilPosition(exact) : -ceilPosition(-exact);
      }
      let { left, top } = object;
      if (object.parent) {
        const delta = horizontal ? new fabric.Point(next - origin, 0) : new fabric.Point(0, next - origin);
        const local = fabric.util.sendVectorToPlane(delta, undefined, plane);
        left += local.x;
        top += local.y;
      } else if (horizontal) left = next;
      else top = next;
      if (left === object.left && top === object.top) continue;
      if (needsAlignment(origin, next, target) || changesCodeOutput(object, { left, top }, output)) {
        moves.set(object, { left, top });
      }
    }
    return moves;
  });
  return applyAlignment(selection, moves);
};

// Document pixels. Ignore only arithmetic noise from Fabric's group transforms.
const epsilon = 1e-7;
const axes = (direction: SelectionDistribution) => direction === "horizontal"
  ? { pos: "left", length: "width", cross: "top", breadth: "height" } as const
  : { pos: "top", length: "height", cross: "left", breadth: "width" } as const;

const measure = (selection: fabric.ActiveSelection) =>
  selection.getObjects().map(object => ({ object, bounds: object.getBoundingRect() }));

// Stable first and last by leading edge, identical for enablement and execution.
function gapSize(entries: ReturnType<typeof measure>, direction: SelectionDistribution) {
  if (entries.length < 3) return null;
  const { pos, length } = axes(direction);
  let first = entries[0].bounds, last = first, used = 0;
  for (const { bounds } of entries) {
    if (bounds[pos] < first[pos]) first = bounds;
    if (bounds[pos] >= last[pos]) last = bounds;
    used += bounds[length];
  }
  const free = last[pos] + last[length] - first[pos] - used;
  return free < -epsilon ? null : Math.max(0, free) / (entries.length - 1);
}

export function distributionAvailability(selection: fabric.ActiveSelection) {
  const entries = measure(selection);
  return {
    horizontal: gapSize(entries, "horizontal") !== null,
    vertical: gapSize(entries, "vertical") !== null,
  };
}

function translateMember(object: fabric.FabricObject, direction: SelectionDistribution, along: number, across = 0) {
  const a = Math.abs(along) <= epsilon ? 0 : along;
  const b = Math.abs(across) <= epsilon ? 0 : across;
  if (!a && !b) return false;
  if (direction === "horizontal") moveBy(object, a, b);
  else moveBy(object, b, a);
  return true;
}

export function distributeActiveSelection(selection: fabric.ActiveSelection, direction: SelectionDistribution) {
  const entries = measure(selection);
  const gap = gapSize(entries, direction);
  if (gap === null || containsLockedObject(selection)) return false;
  const { pos, length } = axes(direction);
  entries.sort((a, b) => a.bounds[pos] - b.bounds[pos]);
  const first = entries[0].bounds;
  let cursor = first[pos] + first[length] + gap;
  let changed = false;
  for (const { object, bounds } of entries.slice(1, -1)) {
    if (translateMember(object, direction, cursor - bounds[pos])) changed = true;
    cursor += bounds[length] + gap;
  }
  if (changed) finish(selection);
  return changed;
}

export function quickArrange(
  selection: fabric.ActiveSelection, direction: SelectionDistribution, area: AlignmentBounds,
): "unchanged" | "moved" | "overflow" {
  if (selection.size() < 2 || containsLockedObject(selection)) return "unchanged";
  const entries = measure(selection);
  const { pos, length, cross, breadth } = axes(direction);
  const free = area[length] - entries.reduce((sum, { bounds }) => sum + bounds[length], 0);
  if (free <= epsilon || entries.some(({ bounds }) => bounds[breadth] > area[breadth] + epsilon)) {
    return "overflow";
  }

  // Sort the measurements only. The perpendicular centre preserves reading
  // order when switching between a row and a column.
  const stack = new Map(selection.canvas?.getObjects().map((object, index) => [object, index]));
  const center = (pos: number, size: number) => Math.round((pos + size / 2) / epsilon);
  const ordered = entries.map(({ object, bounds }, index) => ({
    object, bounds, layer: stack.get(object) ?? index,
    major: center(bounds[pos], bounds[length]), minor: center(bounds[cross], bounds[breadth]),
  })).sort((a, b) => a.major - b.major || a.minor - b.minor || a.layer - b.layer);

  const gap = free / (ordered.length + 1);
  let cursor = area[pos] + gap;
  let changed = false;
  for (const { object, bounds } of ordered) {
    const delta = area[cross] + (area[breadth] - bounds[breadth]) / 2 - bounds[cross];
    if (translateMember(object, direction, cursor - bounds[pos], delta)) changed = true;
    cursor += bounds[length] + gap;
  }
  if (changed) finish(selection);
  return changed ? "moved" : "unchanged";
}

/**
 * Move the real objects of a selection to the front or back of the canvas
 * stack in one document change. Fabric's stack methods accept a single object
 * from the canvas list; an ActiveSelection is a temporary editing object that
 * is not part of that list, so it must be expanded to its members first.
 * Members follow their document order for the front and the reverse document
 * order for the back, which keeps their relative layering.
 */
export const moveSelectionToStackEdge = (
  canvas: fabric.StaticCanvas,
  selection: fabric.FabricObject,
  edge: SelectionStackEdge,
): boolean => {
  const members = new Set(
    selection instanceof fabric.ActiveSelection ? selection.getObjects() : [selection],
  );
  const before = canvas.getObjects().slice();
  const ordered = before.filter((object) => members.has(object));
  const offset = edge === "front" ? before.length - ordered.length : 0;
  if (ordered.every((object, i) => before[offset + i] === object)) return false;
  if (edge === "front") ordered.forEach((object) => canvas.bringObjectToFront(object));
  else [...ordered].reverse().forEach((object) => canvas.sendObjectToBack(object));
  const after = canvas.getObjects();
  return after.length !== before.length || before.some((object, index) => after[index] !== object);
};

export type StackMove = SelectionStackEdge | "up" | "down";

export function containsLockedObject(object: fabric.FabricObject): boolean {
  return isObjectLocked(object) || (object instanceof fabric.Group && object.getObjects().some(containsLockedObject));
}

export function moveSelectionInStack(canvas: fabric.StaticCanvas, selection: fabric.FabricObject, move: StackMove) {
  if (containsLockedObject(selection)) return false;
  if (move === "front" || move === "back") return moveSelectionToStackEdge(canvas, selection, move);

  const members = new Set(selection instanceof fabric.ActiveSelection ? selection.getObjects() : [selection]);
  // Scan from the destination edge. Each selected run crosses just the
  // first unselected neighbour, even if the selection was made backwards.
  const stack = canvas.getObjects();
  const step = move === "up" ? 1 : -1;
  let changed = false;
  for (let i = step > 0 ? stack.length - 2 : 1; i >= 0 && i < stack.length; i -= step) {
    const item = stack[i], neighbour = stack[i + step];
    if (members.has(item) && !members.has(neighbour)) {
      canvas.moveObjectTo(item, i + step);
      stack[i] = neighbour;
      stack[i + step] = item;
      changed = true;
    }
  }
  return changed;
}

export type SelectionTransform = "cw" | "ccw" | "half" | "reset" | "horizontal" | "vertical";

export function transformSelection(selection: fabric.FabricObject, action: SelectionTransform) {
  if (containsLockedObject(selection) || (action === "reset" && selection.angle === 0)) return false;
  const pivot = selection.getCenterPoint();
  const mirror = action === "horizontal" || action === "vertical";
  if (mirror && hasPdfPageLayer(selection)) return false;
  const delta = action === "reset" ? -selection.angle : action === "cw" ? 90 : action === "ccw" ? -90 : 180;

  function apply(object: fabric.BaseFabricObject) {
    const center = object.getCenterPoint();
    // Reflect in the canvas axes, including an already rotated selection.
    // F R(angle) = R(-angle) F. Keep skew, scaling and local crops intact.
    if (mirror) {
      const axis = action === "horizontal" ? "flipX" : "flipY";
      object.set(axis, !object[axis]);
      object.set("angle", -object.angle || 0);
      if (axis === "flipX") center.x = 2 * pivot.x - center.x;
      else center.y = 2 * pivot.y - center.y;
    } else {
      const angle = (object.angle + delta) % 360;
      object.set("angle", angle < 0 ? angle + 360 : angle || 0);
    }
    const next = mirror ? center : center.rotate(fabric.util.degreesToRadians(delta), pivot);
    object.setPositionByOrigin(next, "center", "center");
    object.setCoords();
  }

  apply(selection);
  visitAbsoluteClips(selection, apply);
  return true;
}
