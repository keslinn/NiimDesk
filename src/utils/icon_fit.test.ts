// @vitest-environment happy-dom
import { expect, it } from "vitest";
import { Point } from "fabric";
import { drawings } from "$/icons/catalog";
import { alignVectorObjectToFrame, fitVectorObjectToLabel, loadSvgVector } from "./svg_import";

it("keeps converted artwork inside wide, narrow and folded paper without font metrics", async () => {
  for (const icon of drawings.filter(item => item.change === "outline")) {
    const { object, frame } = await loadSvgVector(icon.data, icon.id);
    try {
      expect(frame, icon.id).toMatchObject({ width: 512, height: 512 });
      for (const [width, height] of [[240, 96], [80, 240], [120, 48]]) {
        fitVectorObjectToLabel(object, frame, width, height);
        object.setPositionByOrigin(new Point(width / 2, height / 2), "center", "center");
        object.setCoords(); // Match CustomCanvas.centerObjectInBounds before reading bounds.
        alignVectorObjectToFrame(object, frame);
        const bounds = object.getBoundingRect();
        expect(object.scaleX, icon.id).toBeCloseTo(object.scaleY, 6);
        expect(Math.min(bounds.width, bounds.height), icon.id).toBeGreaterThan(0);
        expect(bounds.left, icon.id).toBeGreaterThanOrEqual(0);
        expect(bounds.top, icon.id).toBeGreaterThanOrEqual(0);
        expect(bounds.left + bounds.width, icon.id).toBeLessThanOrEqual(width);
        expect(bounds.top + bounds.height, icon.id).toBeLessThanOrEqual(height);
      }
    } finally {
      object.dispose();
    }
  }
});
