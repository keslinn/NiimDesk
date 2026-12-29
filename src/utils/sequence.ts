import { Group, type FabricObject } from "fabric";
import { TextboxExt } from "$/fabric-object/textbox-ext";
import { readColumnHistory, serialToken, templateTokens } from "./column_binding_format";

declare module "fabric" {
  interface FabricObject {
    labelDeskInlineSequence?: Sequence;
  }
}

// Keep drafts (including an empty field) in document history. An invalid
// edit must block output, never fall back to the previous valid number.
export interface Sequence {
  prefix: string;
  start: string;
  suffix: string;
  step: string;
  count: string;
}

export const defaultSequence: Sequence = { prefix: "", start: "0001", suffix: "", step: "1", count: "1" };
export const maxSequenceCount = 65535;
export type SequenceIssue = "start" | "step" | "count" | "conflict";

export function sequenceIssue(value: Sequence, fromCsv = false): SequenceIssue | undefined {
  if (!value || typeof value.prefix !== "string" || typeof value.suffix !== "string") return "conflict";
  if (typeof value.start !== "string" || !/^\d+$/.test(value.start)) return "start";
  if (typeof value.step !== "string" || !/^\d+$/.test(value.step) || !/[1-9]/.test(value.step)) return "step";
  if (fromCsv) return;
  if (typeof value.count !== "string" || !/^\d+$/.test(value.count) ||
    Number(value.count) < 1 || Number(value.count) > maxSequenceCount) return "count";
}

// Index logical labels, never physical copies or preview visits.
export function sequenceValue(value: Sequence, index: number): string {
  // Hidden layers still participate in Fabric layout, even with an invalid draft.
  if (sequenceIssue(value, true)) return "—";
  const number = BigInt(value.start) + BigInt(index) * BigInt(value.step);
  return value.prefix + number.toString().padStart(value.start.length, "0") + value.suffix;
}

// A retained setting alone is inert after the last token is removed. Only
// explicit occurrences participate, even alongside a CSV column named serial.
export function hasInlineSequence(object: { text?: unknown; labelDeskCsvBindings?: unknown; labelDeskCsvFragments?: unknown }) {
  const { text, labelDeskCsvBindings, labelDeskCsvFragments } = object;
  if (typeof text !== "string" || !text.includes(serialToken)) return false;
  const { occurrences, fragments } = readColumnHistory(text, labelDeskCsvBindings, labelDeskCsvFragments);
  for (const token of templateTokens(text, occurrences, fragments)) {
    if ((token.fragment ?? occurrences.get(token.offset))?.decision === "sequence") return true;
  }
  return false;
}

export function objectSequence(object: FabricObject) {
  if (object instanceof TextboxExt && object.labelDeskSequence !== undefined) return object.labelDeskSequence;
  return hasInlineSequence(object) ? object.labelDeskInlineSequence : undefined;
}

export function* sequenceObjects(objects: FabricObject[], visibleOnly = false): Generator<FabricObject> {
  for (const object of objects) {
    if (visibleOnly && (!object.visible || object.opacity === 0)) continue;
    if ((object instanceof TextboxExt && object.labelDeskSequence !== undefined) || hasInlineSequence(object)) yield object;
    if (object instanceof Group) yield* sequenceObjects(object.getObjects(), visibleOnly);
  }
}

export function sharedSequence(objects: FabricObject[]) {
  for (const object of sequenceObjects(objects)) {
    const config = objectSequence(object);
    if (config) return config;
  }
}

// All occurrences share the document's numbering, including grouped copies
// and copies pasted after their original settings have changed.
export function applySequence(objects: FabricObject[], value: Sequence) {
  const text = sequenceValue(value, 0);
  for (const box of sequenceObjects(objects)) {
    if (!(box instanceof TextboxExt && box.labelDeskSequence !== undefined)) {
      box.labelDeskInlineSequence = { ...value };
      continue;
    }
    box.labelDeskSequence = { ...value };
    if (box.text === text) continue;
    if (box.fontAutoSize) box.setAndShrinkText(text, box.width, 1);
    else {
      box.set("text", text);
      box.syncTextDirection();
    }
    box.setCoords();
    box.group?.triggerLayout();
  }
}
