import { authoredPosition, fontOffsets, preserveAuthoredPosition, type FontOffset } from "$/utils/font_layout_position";
import { ActiveSelection, type ActiveSelectionOptions, controlsUtils, Point, type Transform, type FabricObject, type TMat2D, util } from "fabric";

type ObjectTransform = ReturnType<typeof util.saveObjectTransform>;
type SelectionEntry = {
  original: ObjectTransform;
  dx: number;
  dy: number;
  memberKey: number[];
  plane: TMat2D;
  // Before the first recentering, this was the anchor used to calculate an
  // edit. Keep translating it alongside the anchor used to draw the group.
  beforeFontLayout?: { left: number; top: number; dx: number; dy: number; offset?: FontOffset };
};

const entries = new WeakMap<FabricObject, SelectionEntry>();

// During a drag the pointer supplies a more accurate displacement than the
// difference between two (possibly much larger) selection center positions.
type PointerDrag = { dx: number; dy: number; left: number; top: number; startLeft: number; startTop: number };
const pointerDrags = new WeakMap<ActiveSelection, PointerDrag>();

function dragDisplacement(selection: ActiveSelection, drag: PointerDrag) {
  // Moving listeners can snap the selection after the pointer handler runs.
  return new Point(
    selection.left === drag.left ? drag.dx : selection.left - drag.startLeft,
    selection.top === drag.top ? drag.dy : selection.top - drag.startTop,
  );
}

// A translation changes only the last two components of the selection matrix.
// Apply that displacement to the authored position, including on deselection.
function selectionPlane(selection: ActiveSelection, object: FabricObject): TMat2D {
  const plane = selection.calcTransformMatrix();
  const relative = object.parent ? util.calcPlaneChangeMatrix(plane, object.parent.calcTransformMatrix()) : plane;
  const drag = pointerDrags.get(selection);
  if (!drag) return relative;
  const move = dragDisplacement(selection, drag);
  const delta = object.parent ? util.sendVectorToPlane(move, undefined, object.parent.calcTransformMatrix()) : move;
  return [relative[0], relative[1], relative[2], relative[3], delta.x, delta.y];
}

function translation(object: FabricObject, selection: ActiveSelection, entry: SelectionEntry) {
  if (!object.transformMatrixKey(true).every((value, i) => value === entry.memberKey[i])) return;
  const plane = selectionPlane(selection, object);
  if (!plane.slice(0, 4).every((value, i) => value === entry.plane[i])) return;
  return { dx: entry.dx + (plane[4] - entry.plane[4]), dy: entry.dy + (plane[5] - entry.plane[5]) };
}

function translatedTransform(object: FabricObject, selection: ActiveSelection): ObjectTransform | undefined {
  const entry = entries.get(object);
  const move = entry && translation(object, selection, entry);
  if (entry && move) {
    const position = { left: entry.original.left + move.dx, top: entry.original.top + move.dy };
    const before = entry.beforeFontLayout;
    if (before) {
      const original = { left: before.left + (before.dx + move.dx), top: before.top + (before.dy + move.dy) };
      preserveAuthoredPosition(object, position, authoredPosition(original, before.offset));
    }
    return { ...entry.original, ...position };
  }
}

export class EditorSelection extends ActiveSelection {
  private pendingFontLayout = false;

  constructor(objects: FabricObject[] = [], options: Partial<ActiveSelectionOptions> = {}) {
    super(objects, options);
    this.rememberLayout();
    this.on("layout:before", () => this.rememberDisplacement());
    this.on("layout:after", () => this.rememberLayout());
  }

  beginPointerDrag(transform: Transform) {
    if (transform.actionHandler !== controlsUtils.dragHandler) return;
    this.rememberDisplacement();
    const drag = { dx: 0, dy: 0, left: this.left, top: this.top, startLeft: this.left, startTop: this.top };
    pointerDrags.set(this, drag);
    this.rememberLayout();
    transform.actionHandler = controlsUtils.wrapWithFireEvent("moving", (_event, { ex, ey, original }, x, y) => {
      const dx = this.lockMovementX ? 0 : x - ex;
      const dy = this.lockMovementY ? 0 : y - ey;
      const left = original.left + dx;
      const top = original.top + dy;
      if (drag.dx === dx && drag.dy === dy && this.left === left && this.top === top) return false;
      Object.assign(drag, { dx, dy, left, top });
      this.set({ left, top });
      return true;
    });
  }

  finishPointerDrag() {
    if (!pointerDrags.has(this)) return;
    this.rememberDisplacement();
    pointerDrags.delete(this);
    this.rememberLayout();
  }

  refitAfterMeasurement(gestureActive: boolean) {
    this.pendingFontLayout = gestureActive;
    if (!gestureActive) this.triggerLayout();
  }

  finishFontLayout() {
    if (this.pendingFontLayout) this.refitAfterMeasurement(false);
  }

  private rememberDisplacement(dx = 0, dy = 0) {
    for (const member of this.getObjects()) {
      const entry = entries.get(member);
      const move = entry && translation(member, this, entry);
      const delta = member.parent
        ? util.sendVectorToPlane(new Point(dx, dy), undefined, member.parent.calcTransformMatrix())
        : { x: dx, y: dy };
      if (entry && move) {
        entry.dx = move.dx + delta.x;
        entry.dy = move.dy + delta.y;
      } else {
        // A prior rotation, resize or member edit starts a new translation
        // baseline in the member's document plane.
        const local = util.saveObjectTransform(member);
        try {
          util.sendObjectToPlane(member, this.calcTransformMatrix(), member.parent?.calcTransformMatrix());
          entries.set(member, {
            original: util.saveObjectTransform(member),
            dx: delta.x, dy: delta.y, memberKey: [], plane: selectionPlane(this, member),
          });
        } finally {
          member.set(local);
        }
      }
    }
  }

  nudge(dx: number, dy: number) {
    // The center of a selection can cross a floating-point exponent boundary
    // on a one-pixel step. The keyboard command already knows the exact delta.
    this.rememberDisplacement(dx, dy);
    this.set({ left: this.left + dx, top: this.top + dy });
    this.rememberLayout();
  }

  private rememberLayout() {
    for (const member of this.getObjects()) {
      const entry = entries.get(member);
      if (entry) {
        entry.memberKey = member.transformMatrixKey(true);
        entry.plane = selectionPlane(this, member);
      }
    }
  }

  override enterGroup(object: FabricObject, removeParentTransform?: boolean) {
    // Deserialized clipboard members are already in the selection plane.
    const original = object.canvas && object.group === object.parent ? util.saveObjectTransform(object) : undefined;
    super.enterGroup(object, removeParentTransform);
    if (original) {
      entries.set(object, {
        original, dx: 0, dy: 0, memberKey: object.transformMatrixKey(true), plane: selectionPlane(this, object),
      });
    }
  }

  override exitGroup(object: FabricObject, removeParentTransform?: boolean) {
    const transform = !removeParentTransform && translatedTransform(object, this);
    super.exitGroup(object, removeParentTransform);
    if (transform) {
      object.set(transform);
      object.setCoords();
    }
    entries.delete(object);
  }
}

// Project the canvas members for a synchronous snapshot without deselecting,
// finalizing a pointer gesture or emitting modification events.
export function readInDocumentPlane<T>(selection: ActiveSelection, read: () => T): T {
  const locals = new Map<FabricObject, ObjectTransform>();
  try {
    for (const member of selection.getObjects()) {
      if (member.group !== selection) continue;
      locals.set(member, util.saveObjectTransform(member));
      const exact = translatedTransform(member, selection);
      if (exact) member.set(exact);
      else util.sendObjectToPlane(member, selection.calcTransformMatrix(), member.parent?.calcTransformMatrix());
      member.group = member.parent;
    }
    return read();
  } finally {
    for (const [member, local] of locals) {
      member.set(local);
      member.group = selection;
    }
  }
}

// A font layout may resize or recenter members. Measure in their document
// planes while the selection remains the pointer target. Keep the original
// coordinate on any axis whose authored position survived the remeasurement.
export function measureInDocumentPlane<T>(selection: ActiveSelection, members: FabricObject[], measure: () => T): T {
  const drag = pointerDrags.get(selection);
  if (!drag) return measureMembers(selection, members, measure);

  // Lay out at the same document coordinates as a font arriving at mouse-down.
  // Measuring after adding the current pointer displacement would bake its
  // rounding into both the group's new anchor and its authored font offset.
  const current = { left: selection.left, top: selection.top };
  const origin = { left: drag.startLeft, top: drag.startTop };
  selection.set(origin);
  pointerDrags.set(selection, { ...drag, ...origin, dx: 0, dy: 0 });
  try {
    return measureMembers(selection, members, measure);
  } finally {
    pointerDrags.set(selection, drag);
    selection.set(current);
  }
}

function measureMembers<T>(selection: ActiveSelection, members: FabricObject[], measure: () => T): T {
  const detached = members.map(member => {
    const entry = entries.get(member);
    const move = entry && translation(member, selection, entry);
    return { member, entry, move, offset: fontOffsets.get(member), left: member.left, top: member.top };
  });
  try {
    for (const state of detached) {
      selection.exitGroup(state.member);
      state.left = state.member.left;
      state.top = state.member.top;
    }
    return measure();
  } finally {
    for (const { member, entry, move, left, top, offset } of detached) {
      if (member.group === selection) continue;
      const sameX = left === member.left;
      const sameY = top === member.top;
      selection.enterGroup(member, true);
      const next = entries.get(member);
      if (next && entry && move) {
        // A measured member can rejoin halfway through a drag. Keep its
        // original displacement reference on axes the measurement preserved.
        // The matrix used outside a drag may be cached by Fabric.
        const dragging = pointerDrags.has(selection);
        if (entry.beforeFontLayout || ((!sameX || !sameY) && (offset || fontOffsets.has(member)))) {
          const before = entry.beforeFontLayout ?? { left: entry.original.left, top: entry.original.top, dx: 0, dy: 0, offset };
          next.beforeFontLayout = {
            ...before,
            dx: sameX ? before.dx : before.dx + move.dx,
            dy: sameY ? before.dy : before.dy + move.dy,
          };
        }
        if (sameX) {
          next.original.left = entry.original.left;
          next.dx = dragging ? entry.dx : move.dx;
          if (dragging) next.plane[4] = entry.plane[4];
        }
        if (sameY) {
          next.original.top = entry.original.top;
          next.dy = dragging ? entry.dy : move.dy;
          if (dragging) next.plane[5] = entry.plane[5];
        }
      }
    }
  }
}
