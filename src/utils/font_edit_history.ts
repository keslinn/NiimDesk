import type { TextStyle } from "fabric";
import type { FontBindingProfile } from "./font_utils";

// History re-enlivens objects while a font request can still be pending.
export type FontIdentity = { completed: Set<string> };
export const fontIdentities = new WeakMap<object, FontIdentity>();
// A font edit belongs to one object/undo entry. File and artwork snapshots
// deliberately omit the local registry that distinguished the choice.
type FontRelease = { sourceKey: string; pin: object | string; savedPin?: object | string };
export type FontChoiceEdit = {
  sourceKey: string;
  // A released binding can be compared to the pin it replaced, including
  // after Undo. A later pick of the same name has its own identity.
  pin?: object;
  release?: FontRelease;
  restoredFrom?: FontRelease;
  implicitAtPin?: object;
  ownersOnLeave?: (string | undefined)[];
  profiles?: ReadonlyMap<string, FontBindingProfile>;
  onLeave?: FontBindingProfile;
};
export const fontChoiceAtEdit = new WeakMap<object, ReadonlyMap<string, FontChoiceEdit>>();
export const fontObjectIdentity = (object: object): object | undefined => fontIdentities.get(object);
export function fontIdentity(object: object) {
  let id = fontIdentities.get(object);
  if (!id) {
    id = { completed: new Set() };
    fontIdentities.set(object, id);
  }
  return id;
}

export function copyFontChoice(source: object, target: object) {
  fontIdentities.set(target, fontIdentity(source));
  const choice = fontChoiceAtEdit.get(source);
  if (choice) fontChoiceAtEdit.set(target, choice);
}

// Native text edits can replace or mutate character declarations. Keep
// independent values in each step and retain their canvas-history identities.
export function copyInlineStyles(styles: TextStyle): TextStyle {
  const copy: TextStyle = {};
  for (const [line, characters] of Object.entries(styles)) {
    const row: TextStyle[number] = {};
    for (const [column, original] of Object.entries(characters)) {
      const style = { ...original };
      if (typeof original.fontFamily === "string") copyFontChoice(original, style);
      row[column] = style;
    }
    copy[line] = row;
  }
  return copy;
}
