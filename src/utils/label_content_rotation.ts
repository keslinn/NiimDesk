import * as fabric from "fabric";
import { visitAbsoluteClips } from "./absolute_clips";
import type { LabelProps } from "$/types";
import Barcode from "$/fabric-object/barcode";
import { rotateFlipAngle, rotateFlipPoint, type PrintDirection, type LabelFlipChoice } from "$/utils/label_geometry";

type RotationCanvas = { getObjects(): fabric.BaseFabricObject[] };

const rotateObjectTransform = (object: fabric.BaseFabricObject, size: LabelProps["size"], from: PrintDirection): void => {
  const center = object.getCenterPoint();
  const nextCenter = rotateFlipPoint(center, size, from);
  // Fabric rotates around the object's origin point when only `angle` changes.
  // Set the new angle first, then place the center so origin-based objects do
  // not drift.
  object.set("angle", rotateFlipAngle(object.angle, from));
  object.setPositionByOrigin(new fabric.Point(nextCenter.x, nextCenter.y), "center", "center");
  object.setCoords();
};

const rotateTopLevelObject = (object: fabric.BaseFabricObject, size: LabelProps["size"], from: PrintDirection): void => {
  rotateObjectTransform(object, size, from);
  visitAbsoluteClips(object, clip => rotateObjectTransform(clip, size, from));
  notePageTurn(object, from, new Set());
};

/**
 * Tell every barcode in the rotated object tree which page axes reversed.
 * Group members and clips inherit the page turn even when their local
 * transforms do not change, so visit all of them once.
 */
const notePageTurn = (
  object: fabric.BaseFabricObject,
  from: PrintDirection,
  seen: Set<fabric.BaseFabricObject>,
): void => {
  if (seen.has(object)) return;
  seen.add(object);
  if (object instanceof Barcode) object.rotatePageSnap(from);
  if (object instanceof fabric.Group) {
    for (const child of object.getObjects()) notePageTurn(child, from, seen);
  }
  if (object.clipPath) notePageTurn(object.clipPath, from, seen);
};

/** A linked placement is a half turn. Reverse both half-dot tie breaks,
 * including barcodes in a group, without mutating the saved source. */
export function turnLinkedBarEdges(clone: fabric.BaseFabricObject) {
  notePageTurn(clone, "left", new Set());
  notePageTurn(clone, "left", new Set());
}

/**
 * Rotate every canvas object about the label center in the page plane. The
 * object's own center and angle follow the rigid page turn; scale, skew,
 * flips, crop, text and group members keep their local values. Locked and
 * hidden objects are included because they are part of the label content.
 */
export const rotateFlipCanvas = (canvas: RotationCanvas, label: LabelProps): void => {
  for (const object of canvas.getObjects()) {
    rotateTopLevelObject(object, label.size, label.printDirection);
  }
};

// Unlike the legacy alternating swap, a paper turn is always clockwise.
// A stationary design keeps its offsets from the moving page centre.
export function turnPaperContent(canvas: RotationCanvas, { size }: LabelProps, choice: LabelFlipChoice) {
  const dx = (size.height - size.width) / 2;
  const translate = (object: fabric.BaseFabricObject) => {
    object.set({ left: object.left + dx, top: object.top - dx });
    object.setCoords();
  };
  for (const object of canvas.getObjects()) {
    if (choice === "rotate") rotateTopLevelObject(object, size, "left");
    else {
      translate(object);
      visitAbsoluteClips(object, translate);
    }
  }
}
