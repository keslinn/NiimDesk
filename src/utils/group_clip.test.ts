// @vitest-environment happy-dom
import { describe, expect, it } from "vitest";
import * as fabric from "fabric";
import { splitGroupPreservingClip } from "$/utils/group_clip";
import { MAX_CANVAS_OBJECTS, fabricCanvasValidationError } from "$/utils/import_safety";
import { ExportedLabelTemplateSchema } from "$/types";
import { loadSvgVector } from "$/utils/svg_import";

/** Count exactly what the save validator counts: objects, group children and clips. */
const countObjects = (objects: readonly fabric.FabricObject[]): number => {
  const count = (object: fabric.BaseFabricObject): number => {
    if (object.excludeFromExport) return 0;
    let total = 1;
    if (object instanceof fabric.Group) {
      for (const child of object.getObjects()) total += count(child);
    }
    if (object.clipPath) total += count(object.clipPath);
    return total;
  };
  return objects.reduce((total, object) => total + count(object), 0);
};

const spritesSvg = (total: number, strokeWidth = 0): string => {
  const dots = Array.from({ length: total - 1 }, (_, index) => {
    const stroke = strokeWidth > 0 ? ` stroke="#000" stroke-width="${strokeWidth}"` : "";
    return `<rect x="${13 + (index % 34) * 2}" y="${6 + Math.floor(index / 34) * 2}" width="1" height="1"${stroke}/>`;
  }).join("");
  // Same generator as the independent review's replay sample. The circle
  // crosses the left and bottom viewport edges; every rectangle is inside.
  return `<svg xmlns="http://www.w3.org/2000/svg" width="100" height="50" viewBox="0 0 100 50"><circle cx="5" cy="43" r="12"/>${dots}</svg>`;
};

const childMaskSvg = `<svg xmlns="http://www.w3.org/2000/svg" width="100" height="50" viewBox="0 0 100 50">
  <defs><clipPath id="crop"><rect x="-10" y="13" width="25" height="24"/></clipPath></defs>
  <circle cx="5" cy="25" r="20" clip-path="url(#crop)"/>
  <rect x="80" y="10" width="10" height="30"/>
</svg>`;

// The independent-review sample: the circle crosses the viewport, while the
// selected path box stays inside it although its miter join paints outside.
const miterSvg = `<svg xmlns="http://www.w3.org/2000/svg" width="100" height="50" viewBox="0 0 100 50">
  <circle cx="3" cy="43" r="5"/>
  <path d="M45 20 L12 25 L45 30" fill="none" stroke="#000" stroke-width="12" stroke-linejoin="miter" stroke-miterlimit="10"/>
</svg>`;

const crossingRectsSvg = (total: number): string => {
  const rects = Array.from({ length: total }, (_, index) =>
    `<rect x="-5" y="${index % 45}" width="10" height="1"/>`,
  ).join("");
  return `<svg xmlns="http://www.w3.org/2000/svg" width="100" height="50" viewBox="0 0 100 50">${rects}</svg>`;
};

// The independent review's grid generator: 38 columns of ordinary
// thin-stroked rectangles fit inside the 100x50 viewport, while the first
// circle crosses it. Ungrouping must not add a clip per rectangle.
const edgeGridSvg = (rows: number): string => {
  const columns = 38;
  const width = 1.65;
  const height = 1.05;
  const inset = 0.45;
  const stroke = 0.35;
  const frameWidth = 100;
  const frameHeight = 50;
  const rects = Array.from({ length: rows * columns }, (_, index) => {
    const row = Math.floor(index / columns);
    const column = index % columns;
    const x = inset + column * (frameWidth - 2 * inset - width) / (columns - 1);
    const y = inset + row * (frameHeight - 2 * inset - height) / (rows - 1);
    return `<rect x="${x.toFixed(6)}" y="${y.toFixed(6)}" width="${width}" height="${height}" fill="none" stroke="#000" stroke-width="${stroke}"/>`;
  }).join("");
  return `<svg xmlns="http://www.w3.org/2000/svg" width="100" height="50" viewBox="0 0 100 50"><circle cx="1" cy="24.6" r="2"/>${rects}</svg>`;
};

/** Attach the same viewport-frame clip the SVG importer builds. */
const clipGroupToViewport = (group: fabric.Group, width = 100, height = 50): void => {
  const inverse = fabric.util.invertTransform(group.calcTransformMatrix());
  const bounds = fabric.util.makeBoundingBoxFromPoints([
    new fabric.Point(0, 0),
    new fabric.Point(width, 0),
    new fabric.Point(width, height),
    new fabric.Point(0, height),
  ].map(point => point.transform(inverse)));
  const clip = new fabric.Rect({
    width: bounds.width,
    height: bounds.height,
    left: bounds.left + bounds.width / 2,
    top: bounds.top + bounds.height / 2,
    originX: "center",
    originY: "center",
    fill: "#000000",
    strokeWidth: 0,
  });
  clip.setCoords();
  group.clipPath = clip;
  group.setCoords();
};

describe("ungrouping an imported SVG viewport", () => {
  it.each([
    [500, 0],
    [501, 0],
    [501, 0.2],
  ])(
    "keeps %i children (stroke %f) inside the saved-object limit and clips only the crossing shape",
    async (total, strokeWidth) => {
      const loaded = await loadSvgVector(spritesSvg(total, strokeWidth), `sprites-${total}.svg`);
      const group = loaded.object as fabric.Group;
      expect(group.getObjects()).toHaveLength(total);
      expect(countObjects([group])).toBe(total + 2);

      const objects = await splitGroupPreservingClip(group);

      expect(objects).toHaveLength(total);
      // The parent viewport clip is copied only where the parent actually
      // removes ink. The far-inside rectangles, stroked or not, are not
      // clipped again.
      expect(objects[0].clipPath).toBeInstanceOf(fabric.Rect);
      expect(objects.slice(1).every(object => !object.clipPath)).toBe(true);
      expect(countObjects(objects)).toBe(total + 1);
      expect(countObjects(objects)).toBeLessThanOrEqual(MAX_CANVAS_OBJECTS);
      const canvas = { version: "7.4.0", objects: objects.map(object => object.toObject()) };
      expect(fabricCanvasValidationError(canvas.objects)).toBeNull();
      expect(() => ExportedLabelTemplateSchema.parse({
        canvas,
        label: { printDirection: "left", size: { width: 240, height: 128 } },
      })).not.toThrow();
    },
  );

  it.each([23, 24, 25])(
    "counts a %i-row grid of ordinary stroked rectangles once, clipping only the crossing circle",
    async (rows) => {
      const rectangles = rows * 38;
      const loaded = await loadSvgVector(edgeGridSvg(rows), `edge-grid-${rows}.svg`);
      const group = loaded.object as fabric.Group;
      expect(group.getObjects()).toHaveLength(rectangles + 1);
      expect(countObjects([group])).toBe(rectangles + 3);

      const objects = await splitGroupPreservingClip(group);

      expect(objects).toHaveLength(rectangles + 1);
      expect(objects[0].clipPath).toBeInstanceOf(fabric.Rect);
      expect(objects.slice(1).every(object => !object.clipPath)).toBe(true);
      expect(countObjects(objects)).toBe(rectangles + 2);
      expect(countObjects(objects)).toBeLessThanOrEqual(MAX_CANVAS_OBJECTS);
      expect(fabricCanvasValidationError(objects.map(object => object.toObject()))).toBeNull();
    },
  );

  it("keeps the viewport clip when a rectangle's stroke crosses although its geometry does not", async () => {
    const svg = `<svg xmlns="http://www.w3.org/2000/svg" width="100" height="50" viewBox="0 0 100 50">
      <rect x="1" y="22" width="6" height="6" fill="none" stroke="#000" stroke-width="4"/>
    </svg>`;
    const loaded = await loadSvgVector(svg, "edge-stroke.svg");
    const group = loaded.object as fabric.Group;
    const [rect] = group.getObjects();
    expect(rect).toBeInstanceOf(fabric.Rect);
    // Fabric's own box already reaches the stroke's outer edge, so the
    // crossing side is visible without an extra paint envelope.
    expect(Math.min(...rect.getCoords().map(point => point.x))).toBeLessThan(0);

    const objects = await splitGroupPreservingClip(group);
    expect(objects).toHaveLength(1);
    expect(objects[0].clipPath).toBeInstanceOf(fabric.Rect);
    expect(countObjects(objects)).toBe(2);
  });

  it("keeps the viewport clip on a transformed rectangle whose painted box crosses", async () => {
    const svg = `<svg xmlns="http://www.w3.org/2000/svg" width="100" height="50" viewBox="0 0 100 50">
      <rect x="3" y="3" width="10" height="10" fill="none" stroke="#000" stroke-width="4" transform="rotate(45 8 8)"/>
    </svg>`;
    const loaded = await loadSvgVector(svg, "rotated.svg");
    const group = loaded.object as fabric.Group;
    const [rect] = group.getObjects();
    expect(rect).toBeInstanceOf(fabric.Rect);

    const objects = await splitGroupPreservingClip(group);
    expect(objects).toHaveLength(1);
    expect(objects[0].clipPath).toBeInstanceOf(fabric.Rect);
    expect(countObjects(objects)).toBe(2);
  });

  it("keeps the viewport clip inside a scaled group for a non-scaling stroke", async () => {
    // The group scale shrinks Fabric's box for the stroke-uniform rectangle,
    // but a non-scaling pen keeps its scene width and paints past the frame.
    const rect = new fabric.Rect({
      left: 0, top: 0, width: 10, height: 10,
      fill: "", stroke: "#000", strokeWidth: 8, strokeUniform: true,
    });
    const group = new fabric.Group([rect], { left: 94, top: 25, scaleX: 0.5, scaleY: 0.5 });
    group.setCoords();
    rect.setCoords();
    clipGroupToViewport(group);
    expect(rect.getCoords().every(point => point.x >= 0 && point.x <= 100)).toBe(true);

    const objects = await splitGroupPreservingClip(group);
    expect(objects).toHaveLength(1);
    expect(objects[0].clipPath).toBeInstanceOf(fabric.Rect);
    expect(countObjects(objects)).toBe(2);
  });

  it("keeps the viewport clip on a stroked path that paints outside its selection box", async () => {
    const loaded = await loadSvgVector(miterSvg, "miter.svg");
    const group = loaded.object as fabric.Group;
    const [circle, path] = group.getObjects();
    expect(group.clipPath).toBeInstanceOf(fabric.Rect);
    expect(circle).toBeInstanceOf(fabric.Circle);
    expect(path).toBeInstanceOf(fabric.Path);
    const circlePose = circle.calcTransformMatrix();
    const pathPose = path.calcTransformMatrix();

    const objects = await splitGroupPreservingClip(group);
    const [splitCircle, splitPath] = objects;

    // The circle crosses the viewport and the path's miter join projects past
    // its selection box. Fabric's box alone cannot prove either one stays in
    // the frame, so both keep the parent viewport clip.
    expect(splitCircle.clipPath).toBeInstanceOf(fabric.Rect);
    expect(splitPath.clipPath).toBeInstanceOf(fabric.Rect);
    expect(splitCircle.calcTransformMatrix()).toEqual(circlePose);
    expect(splitPath.calcTransformMatrix()).toEqual(pathPose);
    expect(countObjects(objects)).toBe(4);
    expect(fabricCanvasValidationError(objects.map(object => object.toObject()))).toBeNull();
  });

  it("keeps the viewport clip on a rounded dashed rectangle whose square cap leaves the box", async () => {
    // The independent review's sample. A square-cap dash end on the rounded
    // corner reaches diagonally past the rectangle's own stroke-expanded box,
    // so that box cannot prove the visible ink stays inside the frame.
    const svg = `<svg xmlns="http://www.w3.org/2000/svg" width="100" height="50" viewBox="0 0 100 50">
      <circle cx="99" cy="34" r="3" fill="black"/>
      <rect x="10.5" y="10.5" width="30" height="28" rx="4" fill="none" stroke="black" stroke-width="20" stroke-linecap="square" stroke-dasharray="106 200"/>
    </svg>`;
    const loaded = await loadSvgVector(svg, "rounded-square-cap.svg");
    const group = loaded.object as fabric.Group;
    const [circle, rect] = group.getObjects();
    expect(group.clipPath).toBeInstanceOf(fabric.Rect);
    expect(circle).toBeInstanceOf(fabric.Circle);
    expect(rect).toBeInstanceOf(fabric.Rect);
    expect((rect as fabric.Rect).rx).toBe(4);
    expect(rect.strokeLineCap).toBe("square");
    expect(rect.strokeDashArray).toEqual([106, 200]);

    const objects = await splitGroupPreservingClip(group);
    expect(objects).toHaveLength(2);
    // The circle crosses the frame; the rounded dashed rectangle's curved end
    // can paint above the frame even though its selection box is inside it.
    expect(objects[0].clipPath).toBeInstanceOf(fabric.Rect);
    expect(objects[1].clipPath).toBeInstanceOf(fabric.Rect);
    expect(countObjects(objects)).toBe(4);
    expect(fabricCanvasValidationError(objects.map(object => object.toObject()))).toBeNull();
  });

  it("still omits the frame clip for an ordinary right-angle dashed rectangle whose cap stays in the box", async () => {
    const svg = `<svg xmlns="http://www.w3.org/2000/svg" width="100" height="50" viewBox="0 0 100 50">
      <circle cx="99" cy="49" r="3"/>
      <rect x="1" y="1" width="30" height="20" fill="none" stroke="#000" stroke-width="2" stroke-linecap="square" stroke-dasharray="6 4"/>
    </svg>`;
    const loaded = await loadSvgVector(svg, "square-dash.svg");
    const group = loaded.object as fabric.Group;
    // The crossing circle keeps the parent frame. The right-angle rectangle's
    // stroke-expanded box already contains its square caps.
    expect(group.clipPath).toBeInstanceOf(fabric.Rect);
    const objects = await splitGroupPreservingClip(group);
    expect(objects).toHaveLength(2);
    expect(objects[0].clipPath).toBeInstanceOf(fabric.Rect);
    expect(objects[1].clipPath).toBeUndefined();
    expect(countObjects(objects)).toBe(3);
  });

  it("keeps an existing child mask together with the parent viewport clip", async () => {
    const loaded = await loadSvgVector(childMaskSvg, "child-mask.svg");
    const group = loaded.object as fabric.Group;
    const [circle, rect] = group.getObjects();
    expect(group.clipPath).toBeInstanceOf(fabric.Rect);
    expect(circle.clipPath).toBeTruthy();
    const parentMatrix = fabric.util.multiplyTransformMatrices(
      group.calcTransformMatrix(),
      group.clipPath!.calcOwnMatrix(),
    );
    const childMatrix = fabric.util.multiplyTransformMatrices(
      circle.calcTransformMatrix(),
      circle.clipPath!.calcOwnMatrix(),
    );
    const circlePose = circle.calcTransformMatrix();
    const rectPose = rect.calcTransformMatrix();

    const objects = await splitGroupPreservingClip(group);
    const [splitCircle, splitRect] = objects;

    expect(splitRect.clipPath).toBeUndefined();
    expect(splitCircle.clipPath).toBeInstanceOf(fabric.Group);
    const merged = splitCircle.clipPath as fabric.Group;
    expect(merged.clipPath).toBeTruthy();
    expect(merged.getObjects()).toHaveLength(1);
    // Both masks keep their original scene planes after merging.
    expect(splitCircle.calcTransformMatrix()).toEqual(circlePose);
    expect(splitRect.calcTransformMatrix()).toEqual(rectPose);
    const mergedParent = fabric.util.multiplyTransformMatrices(
      splitCircle.calcTransformMatrix(),
      merged.calcOwnMatrix(),
    );
    const mergedChild = fabric.util.multiplyTransformMatrices(
      mergedParent,
      merged.clipPath!.calcOwnMatrix(),
    );
    [parentMatrix, childMatrix].forEach((expected, index) => {
      const actual = index === 0 ? mergedParent : mergedChild;
      actual.forEach((value, i) => expect(value).toBeCloseTo(expected[i], 6));
    });
    expect(fabricCanvasValidationError(objects.map(object => object.toObject()))).toBeNull();
  });

  it("refuses before mutating when required clips would exceed the document limit", async () => {
    const loaded = await loadSvgVector(crossingRectsSvg(300), "crossing.svg");
    const group = loaded.object as fabric.Group;
    const existing = Array.from({ length: 500 }, (_, index) =>
      new fabric.Rect({ left: index, top: 0, width: 1, height: 1 }),
    );
    expect(countObjects([group, ...existing])).toBe(802);

    let failure: unknown;
    try {
      await splitGroupPreservingClip(group, existing);
    } catch (error) {
      failure = error;
    }

    // Refusal happens before removeAll: the group, its children, its clip,
    // the other document layers and the saveable state all stay as they were.
    expect(failure).toBeInstanceOf(Error);
    expect(String(failure)).toMatch(/1000/);
    expect(String(failure)).toMatch(/1100/);
    expect(group.getObjects()).toHaveLength(300);
    expect(group.clipPath).toBeInstanceOf(fabric.Rect);
    expect(group.getObjects().every(object => !object.clipPath)).toBe(true);
    expect(existing).toHaveLength(500);
    expect(countObjects([group, ...existing])).toBe(802);
  });

  it("provides employee feedback in both interface languages", async () => {
    const { ungroupText } = await import("$/locale/group_ungroup");
    const en = ungroupText.en.capacity(1100, MAX_CANVAS_OBJECTS);
    const zh = ungroupText.zh_cn.capacity(1100, MAX_CANVAS_OBJECTS);
    expect(en).toContain("1000");
    expect(zh).toContain("1000");
    expect(en).not.toBe(zh);
    expect(ungroupText.en.dismissLabel).not.toBe(ungroupText.zh_cn.dismissLabel);
  });

});
