import { Group, type FabricObject } from "fabric";
import type QRCode from "$/fabric-object/qrcode";
import type Barcode from "$/fabric-object/barcode";
import type ArUcoMarker from "$/fabric-object/aruco";
import type { LabelProps } from "$/types";
import { arUcoCodePoints, barcodeBarPoints, pointsInsideBounds, qrCodePoints } from "./code_footprint";
import { paperRelation } from "./paper_scope";

export type AlignmentOutput = { paper: LabelProps; ratio: number };
type Position = { left: number; top: number };

// A translation can cross a whole dot when a QR centre or a bar is snapped.
// Use Fabric's own matrix and the printer's ink points on both sides of the
// move. Never apply the trial position or the output scale to the live draft.
export function changesCodeOutput(root: FabricObject, next: Position, output?: AlignmentOutput): boolean {
  if (root.left === next.left && root.top === next.top) return false;
  const ratio = output?.ratio ?? 1;
  const paper = output?.paper;

  function changed(node: FabricObject, parents?: [Group, Group]): boolean {
    if (!node.visible || node.opacity === 0) return false;
    if (!(node instanceof Group) && !node.isType("QRCode", "Barcode", "ArUcoMarker")) return false;

    // Lightweight geometry views inherit the code data and methods. Matrix
    // caches and the projected transform belong to each view. As in
    // projectScene, only the root scales; children inherit that transform.
    function view(position: Position, group?: Group): FabricObject {
      const copy: FabricObject = Object.create(node);
      if (group) copy.group = group;
      else {
        copy.left = position.left * ratio;
        copy.top = position.top * ratio;
        copy.scaleX = node.scaleX * ratio;
        copy.scaleY = node.scaleY * ratio;
      }
      if (node.strokeUniform) copy.strokeWidth = node.strokeWidth * ratio;
      return copy;
    }
    const before = view(node, parents?.[0]);
    const after = view(next, parents?.[1]);
    if (node instanceof Group) {
      return node.getObjects().some(child => changed(child, [before as Group, after as Group]));
    }
    const points = (object: FabricObject) => {
      if (node.isType("Barcode")) return barcodeBarPoints(object as Barcode);
      if (node.isType("ArUcoMarker")) return arUcoCodePoints(object as ArUcoMarker);
      const qr = object as QRCode;
      const count = (node as QRCode).encodingResult.symbol?.getModuleCount() ?? 0;
      if (!count) return [];
      if (ratio !== 1) {
        const { side, footprint } = (node as QRCode).geometry;
        qr.printSide = (footprint === 1 ? Math.floor(side / count) * count : side) * ratio;
      }
      return qrCodePoints(qr, count);
    };
    const a = points(before), b = points(after);
    if (a.length !== b.length) return true;
    // Called only for roundoff-sized deltas. A snapped step is one dot,
    // whereas continuous corners can still differ by a few floating bits.
    if (a.some((p, i) => Math.abs(p.x - b[i].x) > 0.5 || Math.abs(p.y - b[i].y) > 0.5)) return true;
    if (!paper || !a.length) return false;
    if (paperRelation(a, paper) !== paperRelation(b, paper)) return true;
    if (node.isType("Barcode")) return false; // bars use a scan, not a strict corner test
    const bounds = { left: 0, top: 0, right: Math.trunc(paper.size.width), bottom: Math.trunc(paper.size.height) };
    return pointsInsideBounds(a, bounds) !== pointsInsideBounds(b, bounds);
  }
  return changed(root);
}
