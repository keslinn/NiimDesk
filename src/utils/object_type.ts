import * as fabric from "fabric";
import { TextboxExt } from "$/fabric-object/textbox-ext";
import Barcode from "$/fabric-object/barcode";
import ArUcoMarker from "$/fabric-object/aruco";
import QRCode from "$/fabric-object/qrcode";
import PaperTable from "$/fabric-object/paper_table";
import type { LayerTypeNames } from "$/locale/layers";

/** A Layers-pack type key, or the Fabric multi-object selection, which is not
 *  a document object and therefore has no entry of its own. */
export type ObjectTypeKey = keyof LayerTypeNames | "selection";

/**
 * Resolve the type an employee sees for a selected Fabric object. The order is
 * significant: Fabric's ActiveSelection extends Group, so it must be checked
 * before the generic group branch. The editor's own objects extend
 * FabricObject directly today, but they stay ahead of the generic shapes so a
 * future subclass cannot be reported as a Group, line or rectangle.
 */
export const objectTypeKey = (object: fabric.FabricObject): ObjectTypeKey => {
  if (object instanceof fabric.ActiveSelection) return "selection";
  if (object instanceof TextboxExt) return "text";
  if (object instanceof Barcode) return "barcode";
  if (object instanceof ArUcoMarker) return "arUco";
  if (object instanceof QRCode) return "qrCode";
  if (object instanceof PaperTable) return "table";
  if (object instanceof fabric.FabricImage) return "image";
  if (object instanceof fabric.Group) return "group";
  if (object instanceof fabric.Circle) return "circle";
  if (object instanceof fabric.Ellipse) return "ellipse";
  if (object instanceof fabric.Polyline) return "line";
  if (object instanceof fabric.Rect) return "rectangle";
  return "object";
};
