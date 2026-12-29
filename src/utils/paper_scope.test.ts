import { describe, expect, it } from "vitest";
import type { FabricJson, LabelProps } from "$/types";
import { paperRelation, paperScope, visiblePaperRects } from "$/utils/paper_scope";

const label = (patch: Partial<LabelProps> = {}): LabelProps => ({
  printDirection: "left",
  dpmm: 8,
  size: { width: 100, height: 100 },
  ...patch,
});

const snapshot = (objects: Record<string, unknown>[]): FabricJson =>
  ({ version: "1", objects }) as unknown as FabricJson;

const corners = (left: number, top: number, width: number, height: number) => [
  { x: left, y: top },
  { x: left + width, y: top },
  { x: left + width, y: top + height },
  { x: left, y: top + height },
];

const rect = (left: number, top: number, width: number, height: number, extra: Record<string, unknown> = {}) => ({
  type: "Rect",
  originX: "center",
  originY: "center",
  left,
  top,
  width,
  height,
  ...extra,
});

describe("visiblePaperRects", () => {
  it("uses the white label bounds and excludes the grey tail", () => {
    expect(visiblePaperRects(label())).toEqual([
      { left: 0, top: 0, width: 100, height: 100, radius: 0 },
    ]);
    expect(visiblePaperRects(label({ split: "vertical", splitParts: 2, tailPos: "right", tailLength: 20 }))).toEqual([
      { left: 0, top: 0, width: 80, height: 100, radius: 0 },
    ]);
    expect(visiblePaperRects(label({ split: "horizontal", splitParts: 2, tailPos: "left", tailLength: 15 }))).toEqual([
      { left: 15, top: 0, width: 85, height: 100, radius: 0 },
    ]);
    expect(visiblePaperRects(label({ split: "horizontal", splitParts: 2, tailPos: "bottom", tailLength: 25 }))).toEqual([
      { left: 0, top: 0, width: 100, height: 75, radius: 0 },
    ]);
  });

  it("returns fold segments with radius 10 for split rounded_rect", () => {
    const vertical = visiblePaperRects(label({ shape: "rounded_rect", split: "vertical", splitParts: 2 }));
    expect(vertical).toHaveLength(2);
    expect(vertical[0]).toEqual({ left: 0, top: 0, width: 50, height: 100, radius: 10 });
    expect(vertical[1]).toEqual({ left: 50, top: 0, width: 50, height: 100, radius: 10 });

    const horizontal = visiblePaperRects(label({
      size: { width: 90, height: 60 },
      shape: "rounded_rect",
      split: "horizontal",
      splitParts: 3,
    }));
    expect(horizontal.map(region => region.top)).toEqual([0, 20, 40]);
    expect(horizontal.every(region => region.radius === 10 && region.height === 20)).toBe(true);
    expect(visiblePaperRects(label({ shape: "rounded_rect" }))).toEqual([
      { left: 0, top: 0, width: 100, height: 100, radius: 10 },
    ]);
  });

  it("clamps a rounded corner radius on very small labels and caps huge splitParts", () => {
    const small = visiblePaperRects(label({
      size: { width: 12, height: 6 },
      shape: "rounded_rect",
    }));
    expect(small).toEqual([{ left: 0, top: 0, width: 12, height: 6, radius: 3 }]);

    const huge = visiblePaperRects(label({
      shape: "rounded_rect",
      split: "vertical",
      splitParts: 1_000_000_000,
    }));
    expect(huge.length).toBeGreaterThan(0);
    expect(huge.length).toBeLessThanOrEqual(512);
    for (const region of huge) {
      expect(region.left).toBeGreaterThanOrEqual(0);
      expect(region.top).toBeGreaterThanOrEqual(0);
      expect(region.left + region.width).toBeLessThanOrEqual(100);
      expect(region.top + region.height).toBeLessThanOrEqual(100);
    }
  });

  it("encodes circular paper and intersects it with label.size", () => {
    expect(visiblePaperRects(label({ size: { width: 100, height: 100 }, shape: "circle" }))).toEqual([
      { left: 0, top: 0, width: 100, height: 100, radius: 50 },
    ]);
    // Portrait stock: diameter is the old document height, so the circle is
    // cropped by the left/right label edges.
    const portrait = visiblePaperRects(label({ size: { width: 80, height: 100 }, shape: "circle" }));
    expect(portrait).toHaveLength(1);
    expect(portrait[0].left).toBe(0);
    expect(portrait[0].top).toBe(0);
    expect(portrait[0].width).toBe(80);
    expect(portrait[0].height).toBe(100);
    expect(portrait[0].radius).toBeGreaterThan(0);
    // paperTurns moves the diameter onto the other axis.
    const turned = visiblePaperRects(label({
      size: { width: 100, height: 60 },
      shape: "circle",
      paperTurns: 1,
    }));
    expect(turned).toEqual([{ left: 0, top: 0, width: 100, height: 60, radius: 30 }]);
  });
});

describe("paperRelation", () => {
  it("classifies inside, outside, partial and zero-area edge contact", () => {
    const lbl = label();
    expect(paperRelation(corners(10, 10, 20, 20), lbl)).toBe("inside");
    expect(paperRelation(corners(90, 10, 20, 20), lbl)).toBe("partial");
    expect(paperRelation(corners(120, 10, 10, 10), lbl)).toBe("outside");
    expect(paperRelation(corners(100, 10, 10, 10), lbl)).toBe("outside");
    expect(paperRelation(corners(90, 10, 10, 20), lbl)).toBe("inside");
    // Rotated convex polygon crossing the corner with an overlapping AABB.
    const rotated = [
      { x: 100, y: 58 }, { x: 106, y: 50 }, { x: 100, y: 42 }, { x: 94, y: 50 },
    ];
    expect(paperRelation(rotated, lbl)).toBe("partial");
    const rotatedInside = [
      { x: 50, y: 40 }, { x: 60, y: 50 }, { x: 50, y: 60 }, { x: 40, y: 50 },
    ];
    expect(paperRelation(rotatedInside, lbl)).toBe("inside");
  });

  it("uses the white area after the tail and ignores the grey tail", () => {
    const lbl = label({ split: "vertical", splitParts: 2, tailPos: "right", tailLength: 20 });
    expect(paperRelation(corners(85, 40, 5, 10), lbl)).toBe("outside");
    expect(paperRelation(corners(75, 40, 10, 10), lbl)).toBe("partial");
    expect(paperRelation(corners(5, 5, 10, 10), lbl)).toBe("inside");
  });

  it("follows rounded corners and each split segment", () => {
    const rounded = label({ shape: "rounded_rect" });
    expect(paperRelation(corners(0, 0, 2, 2), rounded)).toBe("outside");
    expect(paperRelation(corners(0, 0, 5, 5), rounded)).toBe("partial");
    expect(paperRelation(corners(10, 10, 20, 20), rounded)).toBe("inside");

    const split = label({ shape: "rounded_rect", split: "vertical", splitParts: 2 });
    // The fold creates a small notch at the top/bottom corners.
    expect(paperRelation(corners(47, 0, 6, 2), split)).toBe("outside");
    expect(paperRelation(corners(40, 20, 20, 20), split)).toBe("inside");
    expect(paperRelation(corners(45, 0, 10, 10), split)).toBe("partial");
  });

  it("follows circular paper including a canvas-cropped circle", () => {
    const circle = label({ shape: "circle" });
    expect(paperRelation(corners(0, 0, 5, 5), circle)).toBe("outside");
    expect(paperRelation(corners(30, 40, 20, 20), circle)).toBe("inside");
    expect(paperRelation(corners(0, 0, 30, 5), circle)).toBe("partial");
    expect(paperRelation(corners(95, 95, 5, 5), circle)).toBe("outside");

    const cropped = label({ size: { width: 80, height: 100 }, shape: "circle" });
    expect(paperRelation(corners(0, 45, 5, 10), cropped)).toBe("inside");
    expect(paperRelation(corners(0, 0, 5, 5), cropped)).toBe("outside");
    expect(paperRelation(corners(75, 0, 5, 10), cropped)).toBe("outside");
    expect(paperRelation(corners(0, 0, 10, 15), cropped)).toBe("partial");
  });
});

describe("paperScope", () => {
  it("removes only fully outside objects and returns the original snapshot when unchanged", () => {
    const inside = rect(50, 50, 20, 20);
    const crossing = rect(95, 50, 20, 20);
    const source = snapshot([inside, crossing]);
    expect(paperScope(source, label())).toBe(source);

    const outside = rect(130, 50, 10, 10);
    const mixed = snapshot([inside, outside, crossing]);
    const frozen = JSON.stringify(mixed);
    const result = paperScope(mixed, label());
    expect(result).not.toBe(mixed);
    expect(result.objects).toEqual([inside, crossing]);
    expect(result.objects[0]).toBe(inside);
    expect(JSON.stringify(mixed)).toBe(frozen);
  });

  it("treats edge-only contact as outside and painted strokes as overlap", () => {
    expect(paperScope(snapshot([rect(105, 40, 10, 10)]), label()).objects).toEqual([]);
    expect(paperScope(snapshot([rect(107, 40, 10, 10, { stroke: "#000", strokeWidth: 4 })]), label()).objects).toEqual([]);
    expect(paperScope(snapshot([rect(107, 40, 10, 10, { stroke: "#000", strokeWidth: 6 })]), label()).objects).toHaveLength(1);
    expect(paperScope(snapshot([rect(50, 50, 10, 10, { fill: "transparent", opacity: 0, visible: false, labelDeskLocked: true })]), label()).objects).toHaveLength(1);
  });

  it("uses transform rotation, scale, flip, skew and group matrices", () => {
    // Rotated square whose AABB overlaps the paper corner but whose area is
    // entirely beyond x + y = 200.
    const corner = rect(101.5, 101.5, 4, 4, { angle: 45 });
    expect(paperScope(snapshot([corner]), label()).objects).toEqual([]);

    const scaled = rect(105, 50, 10, 10, { scaleX: 4 });
    expect(paperScope(snapshot([scaled]), label()).objects).toHaveLength(1);

    const skewed = rect(105, 50, 10, 10, { skewX: 45 });
    expect(paperScope(snapshot([skewed]), label()).objects).toHaveLength(1);

    const flippedGroup = {
      type: "Group", originX: "center", originY: "center", left: 80, top: 50, width: 200, height: 100,
      scaleX: 1, scaleY: 1, angle: 0, skewX: 0, skewY: 0, strokeWidth: 0, flipX: true,
      objects: [rect(60, 0, 10, 10)],
    };
    expect(paperScope(snapshot([flippedGroup]), label()).objects).toHaveLength(1);

    const rotatedGroup = {
      type: "Group", originX: "center", originY: "center", left: 90, top: 50, width: 200, height: 120,
      scaleX: 1, scaleY: 1, angle: 90, skewX: 0, skewY: 0, strokeWidth: 0,
      objects: [rect(0, -40, 10, 10)],
    };
    expect(paperScope(snapshot([rotatedGroup]), label()).objects).toEqual([]);
  });

  it("detects circles and ellipses separated from circled/rounded corners", () => {
    const circlePaper = label({ shape: "circle" });
    const dot = { type: "Circle", originX: "center", originY: "center", left: 5, top: 5, radius: 3, width: 6, height: 6 };
    expect(paperScope(snapshot([dot]), circlePaper).objects).toEqual([]);
    const ellipse = { type: "Ellipse", originX: "center", originY: "center", left: 5, top: 5, rx: 3, ry: 2, width: 6, height: 4 };
    expect(paperScope(snapshot([ellipse]), circlePaper).objects).toEqual([]);
    const inside = { ...dot, left: 50, top: 40, radius: 10, width: 20, height: 20 };
    expect(paperScope(snapshot([inside]), circlePaper).objects).toHaveLength(1);

    const rounded = label({ shape: "rounded_rect" });
    const cornerDot = { ...dot, left: 2, top: 2, radius: 1, width: 2, height: 2 };
    expect(paperScope(snapshot([cornerDot]), rounded).objects).toEqual([]);
    const overlapDot = { ...dot, left: 3, top: 3, radius: 2, width: 4, height: 4 };
    expect(paperScope(snapshot([overlapDot]), rounded).objects).toHaveLength(1);
  });

  it("filters mixed group children while preserving group structure, world coordinates, clipPath and metadata", () => {
    const insideChild = rect(0, 0, 20, 20, { labelDeskCsvBindings: { keep: true } });
    const outsideChild = rect(80, 0, 20, 20);
    const clipPath = { type: "Rect", width: 100, height: 100, left: 0, top: 0 };
    const group = {
      type: "Group", originX: "center", originY: "center", left: 50, top: 50, width: 100, height: 100,
      scaleX: 1, scaleY: 1, angle: 0, skewX: 0, skewY: 0, strokeWidth: 0,
      clipPath,
      labelDeskLocked: true,
      name: "mixed",
      objects: [insideChild, outsideChild],
    };
    const source = snapshot([group]);
    const unchanged = JSON.stringify(source);
    const result = paperScope(source, label());
    const keptGroup = result.objects[0] as unknown as Record<string, unknown>;
    expect(keptGroup).not.toBe(group);
    expect(keptGroup.objects).toEqual([insideChild]);
    expect(keptGroup.left).toBe(50);
    expect(keptGroup.top).toBe(50);
    expect(keptGroup.width).toBe(100);
    expect(keptGroup.height).toBe(100);
    expect(keptGroup.clipPath).toEqual(clipPath);
    expect(keptGroup.labelDeskLocked).toBe(true);
    expect(keptGroup.name).toBe("mixed");
    expect((keptGroup.objects as Record<string, unknown>[])[0].labelDeskCsvBindings).toEqual({ keep: true });
    expect(JSON.stringify(source)).toBe(unchanged);
    // A group with no surviving children and no clip/paint is removed.
    expect(paperScope(snapshot([{ ...group, clipPath: undefined, objects: [outsideChild] }]), label()).objects).toEqual([]);
  });

  it("filters valid PDF page images by paper and preserves PDF safety validation states", () => {
    const meta = (pageId = "p1", sourcePage = 1, order = 1) => ({
      version: 1, pageId, sourcePage, sourcePageCount: 2, order, fileName: "a.pdf", importId: "i",
    });
    const pdfImage = (
      left: number,
      top: number,
      extra: Record<string, unknown> = {},
    ) => ({
      type: "Image", left, top, width: 10, height: 10, originX: "center", originY: "center",
      src: "data:image/png;base64,AAAA",
      labelDeskPdfPage: meta(),
      ...extra,
    });

    // Inside and crossing page images are kept complete and unchanged.
    const inside = pdfImage(50, 50);
    const crossing = pdfImage(95, 50, {
      labelDeskPdfPage: meta("p2", 2, 2),
      src: "data:image/png;base64,BBBB",
    });
    const keptSource = snapshot([inside, crossing]);
    const keptResult = paperScope(keptSource, label());
    expect(keptResult).toBe(keptSource);
    expect(keptResult.objects).toEqual([inside, crossing]);
    expect(keptResult.objects[0]).toBe(inside);

    // A completely outside page image is excluded with its large PNG and
    // page metadata, just like an ordinary image.
    const outside = pdfImage(150, 50, {
      labelDeskPdfPage: meta("outside", 2, 2),
      src: "data:image/png;base64,CCCC",
    });
    const mixed = snapshot([inside, outside, crossing]);
    const frozen = JSON.stringify(mixed);
    const mixedResult = paperScope(mixed, label());
    expect(mixedResult).not.toBe(mixed);
    expect(mixedResult.objects).toEqual([inside, crossing]);
    expect(JSON.stringify(mixedResult)).not.toContain("data:image/png;base64,CCCC");
    expect(JSON.stringify(mixedResult)).not.toContain("outside");
    expect(JSON.stringify(mixed)).toBe(frozen);

    // Outside page image follows the exact paper shape (a right tail is not paper).
    const tailedImage = pdfImage(85, 40, { width: 5, height: 10 });
    expect(paperScope(
      snapshot([tailedImage]),
      label({ split: "vertical", splitParts: 2, tailPos: "right", tailLength: 20 }),
    ).objects).toEqual([]);

    // Invalid metadata keeps the original validation path instead of dropping.
    const invalidMeta = snapshot([pdfImage(150, 50, {
      labelDeskPdfPage: { version: 1, sourcePage: 1 },
    })]);
    expect(paperScope(invalidMeta, label())).toBe(invalidMeta);

    // Nested metadata (group child or clipPath) stays for nested-page-layer validation.
    const nestedGroup = snapshot([{
      type: "Group", originX: "center", originY: "center", left: 150, top: 50,
      width: 10, height: 10, scaleX: 1, scaleY: 1, angle: 0, skewX: 0, skewY: 0,
      objects: [pdfImage(150, 50)],
    }]);
    expect(paperScope(nestedGroup, label())).toBe(nestedGroup);
    const clipMeta = snapshot([pdfImage(150, 50, {
      labelDeskPdfPage: undefined,
      clipPath: { type: "Rect", left: 0, top: 0, width: 5, height: 5, labelDeskPdfPage: meta("clip") },
    })]);
    expect(paperScope(clipMeta, label())).toBe(clipMeta);

    // Non-image legacy page markers and missing geometry are kept conservatively.
    const nonImage = snapshot([{ ...rect(150, 50, 10, 10), labelDeskPdfPage: meta("rect") }]);
    expect(paperScope(nonImage, label())).toBe(nonImage);
    const missingGeometry = snapshot([{
      type: "Image", left: 150, top: 50, src: "data:image/png;base64,AAAA",
      labelDeskPdfPage: meta("no-size"),
    }]);
    expect(paperScope(missingGeometry, label())).toBe(missingGeometry);

    const legacyGroup = {
      type: "Group", left: 50, top: 50,
      objects: [rect(200, 200, 10, 10)],
      labelDeskLocked: true,
    };
    const legacy = snapshot([legacyGroup]);
    expect(paperScope(legacy, label())).toBe(legacy);

    const missingSize = snapshot([{ type: "Rect", left: 500, top: 500 }]);
    expect(paperScope(missingSize, label())).toBe(missingSize);

    const textbox = {
      type: "Textbox", left: 50, top: 50, width: 40, height: 0, text: "hello", fontSize: 16,
      originX: "center", originY: "center",
    };
    expect(paperScope(snapshot([textbox]), label()).objects).toHaveLength(1);
  });

  it("keeps partial ordinary, auto-width, date and batch text complete while removing fully off-paper text", () => {
    const text = (left: number, extra: Record<string, unknown> = {}) => ({
      type: "Textbox", text: "HELLO", left, top: 50, width: 40, height: 20,
      originX: "center", originY: "center", fontSize: 16, ...extra,
    });
    const partial = text(90);
    const autoPartial = text(90, {
      labelDeskAutoWidth: true, splitByGrapheme: true, textAlign: "left",
      labelDeskCsvBindings: "+", text: "{sku}",
    });
    const datePartial = text(90, {
      text: "{date:1}", labelDeskDates: { "{date:1}": { format: "YYYY-MM-DD", mode: "current" } },
    });
    const batchPartial = text(90, {
      text: "Item {sku}", labelDeskCsvBindings: "+", labelDeskCsvFragments: "0,0,0,0,0{sku}",
    });
    const outside = text(240);
    const source = snapshot([partial, autoPartial, datePartial, batchPartial, outside]);
    const frozen = JSON.stringify(source);
    const result = paperScope(source, label());
    expect(result.objects).toEqual([partial, autoPartial, datePartial, batchPartial]);
    expect(result.objects[1]).toBe(autoPartial);
    expect(result.objects[2]).toBe(datePartial);
    expect(result.objects[3]).toBe(batchPartial);
    expect(JSON.stringify(source)).toBe(frozen);
  });

  it("handles nested groups, non-center origins and split-paper notches", () => {
    const nested = {
      type: "Group", originX: "center", originY: "center", left: 50, top: 50, width: 120, height: 120,
      scaleX: 1, scaleY: 1, angle: 0, skewX: 0, skewY: 0, strokeWidth: 0,
      objects: [
        {
          type: "Group", originX: "center", originY: "center", left: 0, top: 0, width: 100, height: 40,
          scaleX: 1, scaleY: 1, angle: 0, skewX: 0, skewY: 0, strokeWidth: 0,
          objects: [rect(-5, 0, 10, 10), rect(-70, 0, 10, 10)],
        },
        rect(80, 0, 10, 10),
      ],
    };
    const result = paperScope(snapshot([nested]), label());
    const outer = result.objects[0] as unknown as Record<string, unknown>;
    expect((outer.objects as unknown[])).toHaveLength(1);
    const inner = (outer.objects as unknown as Record<string, unknown>[])[0];
    expect((inner.objects as unknown[])).toHaveLength(1);
    expect((inner.objects as unknown as Record<string, unknown>[])[0]).toEqual(rect(-5, 0, 10, 10));

    // Non-center origin with rotation matches Fabric's center-and-rotate rule.
    const leftOrigin = rect(100, 20, 20, 10, { originX: "left", originY: "top", angle: 180 });
    // Rotating the (10,5) offset around (100,20) puts the center at (90,15),
    // whose box is entirely inside.
    expect(paperScope(snapshot([leftOrigin]), label()).objects).toHaveLength(1);
    const leftOriginOutside = rect(130, 20, 20, 10, { originX: "left", originY: "top", angle: 180 });
    expect(paperScope(snapshot([leftOriginOutside]), label()).objects).toEqual([]);

    const split = label({ shape: "rounded_rect", split: "vertical", splitParts: 2 });
    expect(paperScope(snapshot([rect(50, 1, 6, 2)]), split).objects).toEqual([]);
    expect(paperScope(snapshot([rect(50, 30, 6, 2)]), split).objects).toHaveLength(1);
  });

  it("preserves all fields of an unchanged kept object and keeps PDF groups intact", () => {
    const custom = rect(50, 50, 10, 10, {
      clipPath: { type: "Rect", left: 0, top: 0, width: 5, height: 5 },
      labelDeskCsvBindings: { a: 1 },
      labelDeskDash: [2, 2],
      fill: "transparent",
    });
    const source = snapshot([custom]);
    expect(paperScope(source, label())).toBe(source);

    const pdfGroup = {
      type: "Group", originX: "center", originY: "center", left: 50, top: 50, width: 100, height: 100,
      scaleX: 1, scaleY: 1, angle: 0, skewX: 0, skewY: 0, strokeWidth: 0,
      objects: [{
        type: "Image", originX: "center", originY: "center", left: 80, top: 0, width: 10, height: 10,
        labelDeskPdfPage: { version: 1, pageId: "p", sourcePage: 1, sourcePageCount: 1, order: 1, fileName: "f", importId: "i" },
      }, rect(80, 0, 10, 10)],
    };
    const pdfSource = snapshot([pdfGroup]);
    const pdfResult = paperScope(pdfSource, label());
    expect(pdfResult).toBe(pdfSource);
    expect(pdfResult.objects[0]).toBe(pdfGroup);
  });

  it("keeps objects for unknown paper dimensions instead of deleting them", () => {
    const source = snapshot([rect(500, 500, 10, 10)]);
    const broken = { printDirection: "left", dpmm: 8, size: { width: 0, height: 100 } } as unknown as LabelProps;
    expect(visiblePaperRects(broken)).toEqual([]);
    expect(paperRelation(corners(0, 0, 10, 10), broken)).toBe("outside");
    expect(paperScope(source, broken)).toBe(source);
  });
});
