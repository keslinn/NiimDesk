import { Group, type FabricObject } from "fabric";
import type Barcode from "$/fabric-object/barcode";
import type { CustomCanvas } from "$/fabric-object/custom_canvas";
import { singleColorInk, type RasterInk } from "$/utils/raster_ink";

/** Compare the processed scene with the same scene without the barcode. A
 * shared inked cell can only be ambiguous where the barcode actually paints.
 * Preserve ancestor transforms, masks and opacity in the coverage render.
 *
 * `ink` must match the page the raster represents: for a normal page it is
 * the device dot rule (grayscale encodes only non-zero levels, while a
 * single-color task prints any non-white pixel); for a whole-page invert it is
 * the pre-invert pure-black bar rule, because those pixels become the
 * delivered white marks.
 */
export function barcodeContribution(canvas: CustomCanvas, object: Barcode,
  window: { left: number; top: number; width: number; height: number },
  process: (image: ImageData, originX: number, originY: number) => ImageData,
  printed?: ImageData, ink: RasterInk = singleColorInk) {
  const snapshot = () => {
    const surface = canvas.toCanvasElement(1, window);
    const ctx = surface.getContext("2d")!;
    ctx.globalCompositeOperation = "destination-over";
    ctx.fillStyle = "white";
    ctx.fillRect(0, 0, window.width, window.height);
    // Rotation-sensitive screens (screentone) need the page coordinate of
    // this crop's first pixel; otherwise the same off-paper pixel gets a
    // different cell depending only on which window inspected it.
    return process(ctx.getImageData(0, 0, window.width, window.height),
      window.left, window.top);
  };
  const full = printed ?? snapshot();
  let without: ImageData | undefined;
  let coverage: ImageData | undefined;
  const barcodeCoverage = () => {
    const ancestors = new Set<Group>();
    for (let group = object.group; group; group = group.group) ancestors.add(group);
    const hidden: FabricObject[] = [];
    const backgrounds = new Map<Group, string>();
    const isolate = (node: FabricObject) => {
      if (node === object || !node.visible) return;
      if (node instanceof Group && ancestors.has(node)) {
        if (node.backgroundColor) {
          backgrounds.set(node, node.backgroundColor);
          node.set("backgroundColor", "");
        }
        node.forEachObject(isolate);
      } else {
        hidden.push(node);
        node.set("visible", false);
      }
    };
    try {
      canvas.forEachObject(isolate);
      const surface = canvas.toPaintCanvasElement(window);
      return surface.getContext("2d")!.getImageData(0, 0, window.width, window.height);
    } finally {
      for (const node of hidden) node.set("visible", true);
      for (const [group, color] of backgrounds) group.set("backgroundColor", color);
    }
  };
  return (pixel: number) => {
    const i = pixel * 4;
    if (!ink(full.data, i)) return false;
    coverage ??= barcodeCoverage();
    if (!coverage.data[i + 3]) return false;
    if (!without) {
      try {
        object.set("visible", false);
        without = snapshot();
      } finally {
        object.set("visible", true);
      }
    }
    return ink(without.data, i) ? "shared" as const : true;
  };
}
