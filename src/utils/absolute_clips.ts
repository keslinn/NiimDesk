import { Group, type BaseFabricObject } from "fabric";

// Relative masks ride with their owner. Absolute masks, even inside groups
// or other masks, need the same document-space transform as the selection.
export function visitAbsoluteClips(object: BaseFabricObject, apply: (clip: BaseFabricObject) => void) {
  const clip = object.clipPath;
  if (clip) {
    if (clip.absolutePositioned) apply(clip);
    visitAbsoluteClips(clip, apply);
  }
  if (object instanceof Group) {
    for (const child of object.getObjects()) visitAbsoluteClips(child, apply);
  }
}
