// Loaded by both the browser bundle and the Node modelHeadWidth inspection.
import { modelsLibrary } from "@mmote/niimbluelib";

export function firstKnownModel(id, widths) {
  return modelsLibrary.find(entry => entry.id.includes(id) && Object.hasOwn(widths, entry.model))?.model;
}
