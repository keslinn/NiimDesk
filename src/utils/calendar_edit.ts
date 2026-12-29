import { Group, Textbox, type FabricObject } from "fabric";
import { TextboxExt } from "$/fabric-object/textbox-ext";
import { OBJECT_DEFAULTS_TEXT } from "$/defaults";
import type { CustomCanvas } from "$/fabric-object/custom_canvas";
import type { LabelProps } from "$/types";
import { appendCalendarField, calendarTextBounds, capturePrintTime } from "./canvas_preprocess";
import { affectedCalendarCount, calendarEntries, calendarPlan, readCalendarFields, type CalendarEntry } from "./calendar_fields";
import { snapshotColumnHistory, restoreColumnHistory } from "./column_binding_history";
import { copyInlineStyles } from "./font_edit_history";
import { isObjectLocked } from "./layer_utils";
import { paperRelation } from "./paper_scope";

type Editable = FabricObject & { text: string };

function checkpoint(target: Editable) {
  const history = snapshotColumnHistory(target);
  const frame = target instanceof Textbox ? {
    left: target.left, top: target.top, width: target.width, fontSize: target.fontSize,
    direction: target.direction, styles: copyInlineStyles(target.styles),
  } : undefined;
  return () => {
    restoreColumnHistory(target, history);
    if (frame && target instanceof Textbox) target.set(frame);
    target.setCoords();
    target.dirty = true;
  };
}

/** The textarea and Fabric own the input session. Only inspect the final
 * bindings once, before committing. While awaiting consent the canvas and
 * history must still represent the original text, styles and geometry. */
export function guardCalendarEdit(target: Editable) {
  if (!target.labelDeskDates || !target.canvas) return;
  const entries = calendarEntries(target.canvas.getObjects());
  const own = entries.filter(entry => entry.owner === target);
  if (!own.length || !entries.some(entry => entry.config?.mode === "linked")) return;
  const restore = checkpoint(target);
  return () => {
    const kept = new Set(calendarEntries([target]).map(entry => entry.config?.id));
    const affected = affectedCalendarCount(entries, own.filter(entry => !kept.has(entry.config?.id)));
    if (!affected) return;
    const apply = checkpoint(target);
    restore();
    return { affected, apply };
  };
}

export function companionLocked(box: TextboxExt) {
  for (let layer: FabricObject | undefined = box; layer; layer = layer.group) {
    if (isObjectLocked(layer)) return true;
  }
  return false;
}

export function removeCompanion(canvas: CustomCanvas, box: TextboxExt) {
  if (companionLocked(box)) return;
  let layer: FabricObject = box;
  while (layer.group && layer.group.size() === 1) layer = layer.group;
  if (layer.group instanceof Group) {
    const group = layer.group;
    group.remove(layer);
    // The group changes origin during relayout. Refresh the child hit
    // rectangles as well as the parent box after it moves.
    for (let current: Group | undefined = group; current; current = current.group) {
      current.forEachObject(item => item.setCoords());
    }
  } else canvas.remove(layer);
}

/** Use the resolved output for placement, not the short token on the editor.
 * Prefer below, then above, then the closest available position on this fold. */
export function createCompanion(canvas: CustomCanvas, label: LabelProps, base: CalendarEntry, prefix: string) {
  const source = base.owner;
  if (!(source instanceof TextboxExt) || !base.config || base.issue || isObjectLocked(source) ||
      source.labelDeskDatePrimary !== base.config.id || paperRelation(source.getCoords(), label) === "outside") return;
  const bounds = canvas.getObjectCenterBounds(source);
  const box = new TextboxExt("", {
    ...OBJECT_DEFAULTS_TEXT, fontFamily: source.fontFamily, fontSize: source.fontSize,
    fontWeight: source.fontWeight, fontStyle: source.fontStyle, underline: source.underline,
    labelDeskAutoWidth: true, splitByGrapheme: true,
  });
  const token = appendCalendarField(box, base.config.id, base.config.format);
  if (!token) return;
  const field = readCalendarFields(box.labelDeskDates)[token];
  field.prefix = prefix;
  const formatDate = capturePrintTime();
  const plan = calendarPlan([...canvas.getObjects(), box], formatDate);
  const value = plan.values.get(box)?.get(token);
  if (!value) return;
  const sample = new TextboxExt(value, { ...OBJECT_DEFAULTS_TEXT, fontFamily: box.fontFamily,
    fontSize: box.fontSize, fontWeight: box.fontWeight, fontStyle: box.fontStyle, labelDeskAutoWidth: true });
  const width = Math.max(sample.getScaledWidth(), box.getScaledWidth());
  const height = Math.max(sample.getScaledHeight(), box.getScaledHeight());
  const rect = source.getBoundingRect();
  const resolved = calendarTextBounds(source, formatDate, plan.values.get(source));
  const bottom = Math.max(rect.top + rect.height, resolved.top + resolved.height);
  const top = Math.min(rect.top, resolved.top);
  const below = bottom + 4 + height / 2;
  const above = top - 4 - height / 2;
  const clamp = (v: number, start: number, size: number, span: number) =>
    span > size ? start + size / 2 : Math.max(start + span / 2, Math.min(v, start + size - span / 2));
  const x = clamp(source.getCenterPoint().x, bounds.startX, bounds.width, width);
  const y = clamp(below + height / 2 <= bounds.startY + bounds.height ? below : above,
    bounds.startY, bounds.height, height);
  box.set({ left: x, top: y });
  box.setCoords();
  if (paperRelation(box.getCoords(), label) === "outside") canvas.centerObjectInBounds(box, bounds);
  sample.set({ left: box.left, top: box.top });
  sample.setCoords();
  const fit = paperRelation(sample.getCoords(), label);
  sample.dispose();
  if (fit === "outside" || paperRelation(box.getCoords(), label) === "outside") return;
  source.labelDeskDateCompanion = field.id;
  canvas.add(box);
  return { box, tight: fit !== "inside" || (box.top - height / 2 < bottom && box.top + height / 2 > top) };
}
