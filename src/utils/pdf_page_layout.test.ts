import { describe, expect, it } from "vitest";
import { layoutPdfPagesInLabel } from "$/utils/pdf_page_layout";

const rect = (placement: ReturnType<typeof layoutPdfPagesInLabel>[number], width: number, height: number) => ({
  left: placement.left,
  top: placement.top,
  right: placement.left + width * placement.scaleX,
  bottom: placement.top + height * placement.scaleY,
});

describe("multi-page PDF label layout", () => {
  it("keeps a single page at its natural size and position", () => {
    expect(layoutPdfPagesInLabel([{ width: 400, height: 240 }], 400, 240)).toEqual([
      { left: 0, top: 0, scaleX: 1, scaleY: 1 },
    ]);
  });

  it("tiles three pages inside the label with proportional scale, margins and source order", () => {
    const sizes = [
      { width: 400, height: 240 },
      { width: 400, height: 240 },
      { width: 400, height: 240 },
    ];
    const placements = layoutPdfPagesInLabel(sizes, 400, 240);
    expect(placements).toHaveLength(3);
    const boxes = placements.map((placement, index) => rect(placement, sizes[index].width, sizes[index].height));
    for (const [index, placement] of placements.entries()) {
      expect(placement.scaleX).toBeGreaterThan(0);
      expect(placement.scaleX).toBeLessThan(1);
      expect(placement.scaleY).toBe(placement.scaleX);
      const box = boxes[index];
      expect(box.left).toBeGreaterThan(0);
      expect(box.top).toBeGreaterThan(0);
      expect(box.right).toBeLessThan(400);
      expect(box.bottom).toBeLessThan(240);
    }
    for (let right = 0; right < boxes.length; right++) {
      for (let left = 0; left < right; left++) {
        const a = boxes[left];
        const b = boxes[right];
        expect(a.right <= b.left + 1e-6 || b.right <= a.left + 1e-6 || a.bottom <= b.top + 1e-6 || b.bottom <= a.top + 1e-6)
          .toBe(true);
      }
    }
    // Source order is row-major: page 1 before page 2 on the first row, page 3 on the second row.
    expect(boxes[0].top).toBeCloseTo(boxes[1].top, 6);
    expect(boxes[0].left).toBeLessThan(boxes[1].left);
    expect(boxes[2].top).toBeGreaterThan(boxes[0].bottom);
    expect(boxes[2].left).toBeCloseTo(boxes[0].left, 6);
  });

  it("fits mixed page shapes and very small labels without overlap", () => {
    const sizes = [
      { width: 240, height: 144 },
      { width: 240, height: 400 },
      { width: 240, height: 96 },
    ];
    for (const [width, height] of [[240, 96], [40, 24], [20, 20]] as const) {
      const placements = layoutPdfPagesInLabel(sizes, width, height);
      const boxes = placements.map((placement, index) => rect(placement, sizes[index].width, sizes[index].height));
      for (const [index, placement] of placements.entries()) {
        expect(placement.scaleX).toBe(placement.scaleY);
        expect(placement.scaleX).toBeGreaterThan(0);
        expect(boxes[index].left).toBeGreaterThanOrEqual(0);
        expect(boxes[index].top).toBeGreaterThanOrEqual(0);
        expect(boxes[index].right).toBeLessThanOrEqual(width + 1e-6);
        expect(boxes[index].bottom).toBeLessThanOrEqual(height + 1e-6);
      }
      for (let right = 0; right < boxes.length; right++) {
        for (let left = 0; left < right; left++) {
          const a = boxes[left];
          const b = boxes[right];
          expect(a.right <= b.left + 1e-6 || b.right <= a.left + 1e-6 || a.bottom <= b.top + 1e-6 || b.bottom <= a.top + 1e-6)
            .toBe(true);
        }
      }
    }
  });
});
