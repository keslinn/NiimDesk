// @vitest-environment happy-dom
import { afterEach, describe, expect, it, vi } from "vitest";
import * as fabric from "fabric";
import { MAX_CANVAS_OBJECTS, MAX_IMAGE_FILE_BYTES, fabricObjectValidationError } from "$/utils/import_safety";
import {
  SvgVectorImportError,
  alignVectorObjectToFrame,
  fitVectorObjectToLabel,
  isSvgFile,
  loadSvgVector,
  loadSvgVectorFile,
  type VectorFrame,
} from "$/utils/svg_import";
import { imageImportText } from "$/locale/image_import";

const shapesSvg = `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 96 48">
  <rect x="0" y="0" width="32" height="48"/>
  <circle cx="56" cy="24" r="12"/>
  <path d="M76 0 L96 24 L76 48 Z"/>
</svg>`;

const paddedSvg = `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 120 80">
  <rect x="12" y="16" width="32" height="48"/>
  <circle cx="76" cy="40" r="12"/>
  <path d="M96 16 L116 40 L96 64 Z"/>
</svg>`;

// The circle is wider than the viewBox on the left. Chromium renders the
// vertical midline with ink only in [0, 25) and [80, 90): ratio 2.5.
const clippedSvg = `<svg xmlns="http://www.w3.org/2000/svg" width="100" height="50" viewBox="0 0 100 50"><circle cx="5" cy="25" r="20"/><rect x="80" y="10" width="10" height="30"/></svg>`;

// P1-072-F01: the file viewport is twice as wide as its square viewBox. The
// viewBox must be aligned inside that viewport exactly as Chromium does.
const wideSvg = `<svg xmlns="http://www.w3.org/2000/svg" width="200" height="100" viewBox="0 0 100 100" preserveAspectRatio="xMinYMid meet">
  <rect x="0" y="20" width="30" height="60" fill="black"/>
  <circle cx="75" cy="50" r="15" fill="black"/>
</svg>`;
const wideDefaultSvg = wideSvg.replace(' preserveAspectRatio="xMinYMid meet"', "");
const wideSliceSvg = wideSvg.replace("xMinYMid meet", "xMidYMid slice");

const svgFile = (name: string, bytes: number): File =>
  ({ name, type: "image/svg+xml", size: bytes }) as File;

const errorCode = async (promise: Promise<unknown>): Promise<string | undefined> => {
  try {
    await promise;
    return undefined;
  } catch (error) {
    expect(error).toBeInstanceOf(SvgVectorImportError);
    return (error as SvgVectorImportError).code;
  }
};

const childTypes = (object: fabric.FabricObject): string[] =>
  object instanceof fabric.Group ? object.getObjects().map(child => child.type) : [object.type];

const worldBounds = (object: fabric.FabricObject): fabric.TBBox => {
  const matrix = object.calcTransformMatrix();
  const halfWidth = object.width / 2;
  const halfHeight = object.height / 2;
  return fabric.util.makeBoundingBoxFromPoints([
    new fabric.Point(-halfWidth, -halfHeight),
    new fabric.Point(halfWidth, -halfHeight),
    new fabric.Point(halfWidth, halfHeight),
    new fabric.Point(-halfWidth, halfHeight),
  ].map(point => point.transform(matrix)));
};

const placeOnLabel = (loaded: { object: fabric.FabricObject; frame: VectorFrame }) => {
  fitVectorObjectToLabel(loaded.object, loaded.frame, 240, 128);
  loaded.object.setXY(new fabric.Point(120, 64), "center", "center");
  loaded.object.setCoords();
  alignVectorObjectToFrame(loaded.object, loaded.frame);
  return loaded.object;
};

afterEach(() => {
  vi.restoreAllMocks();
});

describe("local SVG vector import", () => {
  it("recognizes an SVG by MIME type or file name", () => {
    expect(isSvgFile({ name: "shapes.svg", type: "" })).toBe(true);
    expect(isSvgFile({ name: "shapes", type: "image/svg+xml" })).toBe(true);
    expect(isSvgFile({ name: "shapes.png", type: "image/png" })).toBe(false);
  });

  it("converts rect, circle and path elements into a real Fabric group", async () => {
    const loaded = await loadSvgVector(shapesSvg, "shapes.svg");
    expect(loaded.object).toBeInstanceOf(fabric.Group);
    expect(childTypes(loaded.object)).toEqual(["rect", "circle", "path"]);

    // The 96 x 48 viewBox is kept as the fit frame; its center matches the
    // drawing's center because these shapes span the full viewBox.
    expect(loaded.frame.width).toBeCloseTo(96, 6);
    expect(loaded.frame.height).toBeCloseTo(48, 6);
    expect(loaded.frame.offsetX).toBeCloseTo(0, 6);
    expect(loaded.frame.offsetY).toBeCloseTo(0, 6);

    const [rect, circle, path] = (loaded.object as fabric.Group).getObjects();
    // The spacing between the original shapes is preserved in group space.
    expect((circle.left ?? 0) - (circle.width / 2) - ((rect.left ?? 0) + rect.width / 2)).toBeCloseTo(12, 6);
    expect((path.left ?? 0) - (path.width / 2) - ((circle.left ?? 0) + circle.width / 2)).toBeCloseTo(8, 6);
  });

  it("keeps transparent viewBox padding as an offset from the ink frame", async () => {
    const loaded = await loadSvgVector(paddedSvg, "padded.svg");
    expect(loaded.frame.width).toBeCloseTo(120, 6);
    expect(loaded.frame.height).toBeCloseTo(80, 6);
    // Ink center x=64, viewBox center x=60: the frame is 4 SVG units left of
    // the ink, so placing the frame at the label center keeps the intended
    // right-side padding from being trimmed away.
    expect(loaded.frame.offsetX).toBeCloseTo(-4, 6);
    expect(loaded.frame.offsetY).toBeCloseTo(0, 6);
  });

  it("fits the declared viewport when its ratio differs from the viewBox", async () => {
    const cases = [
      { name: "wide.svg", source: wideSvg, offsetX: 55, rectLeft: 24, circleLeft: 81.6, width: 28.8 },
      { name: "wide-default.svg", source: wideDefaultSvg, offsetX: 5, rectLeft: 72, circleLeft: 129.6, width: 28.8 },
      { name: "wide-slice.svg", source: wideSliceSvg, offsetX: 10, rectLeft: 24, circleLeft: 139.2, width: 57.6 },
    ];
    for (const example of cases) {
      const loaded = await loadSvgVector(example.source, example.name);
      // Chromium decodes the file as a 200 x 100 image; the label fits that
      // image at 80%, so the group's own transform is 0.96, not 1.024.
      expect(loaded.frame.width).toBeCloseTo(200, 6);
      expect(loaded.frame.height).toBeCloseTo(100, 6);
      expect(loaded.frame.offsetX).toBeCloseTo(example.offsetX, 6);
      expect(loaded.frame.offsetY).toBeCloseTo(0, 6);

      const group = placeOnLabel(loaded) as fabric.Group;
      expect(group.scaleX).toBeCloseTo(0.96, 6);
      expect(group.scaleY).toBeCloseTo(0.96, 6);
      const [rect, circle] = group.getObjects();
      expect(worldBounds(rect)).toMatchObject({
        left: expect.closeTo(example.rectLeft, 6),
        width: expect.closeTo(example.width, 6),
      });
      expect(worldBounds(circle)).toMatchObject({
        left: expect.closeTo(example.circleLeft, 6),
        width: expect.closeTo(example.width, 6),
      });

      if (example.name === "wide-slice.svg") {
        const clip = group.clipPath as fabric.Rect;
        expect(clip).toBeInstanceOf(fabric.Rect);
        const clipMatrix = fabric.util.multiplyTransformMatrices(
          group.calcTransformMatrix(),
          clip.calcOwnMatrix(),
        );
        const clipBounds = fabric.util.makeBoundingBoxFromPoints([
          new fabric.Point(-clip.width / 2, -clip.height / 2),
          new fabric.Point(clip.width / 2, -clip.height / 2),
          new fabric.Point(clip.width / 2, clip.height / 2),
          new fabric.Point(-clip.width / 2, clip.height / 2),
        ].map(point => point.transform(clipMatrix)));
        // The slice viewport covers the full 200 x 100 image on the label.
        expect(clipBounds).toMatchObject({
          left: expect.closeTo(24, 6),
          top: expect.closeTo(16, 6),
          width: expect.closeTo(192, 6),
          height: expect.closeTo(96, 6),
        });
      } else {
        expect(group.clipPath).toBeUndefined();
      }
    }
  });

  it("clips out-of-viewport ink to the root SVG viewport and keeps the remaining layout", async () => {
    const loaded = await loadSvgVector(clippedSvg, "clipped.svg");
    const group = loaded.object as fabric.Group;
    expect(group.clipPath).toBeInstanceOf(fabric.Rect);

    // The viewport is 100 x 50 in the parsed coordinate plane and remains
    // centered where the viewBox was, even though the ink frame is wider.
    const clip = group.clipPath as fabric.Rect;
    expect(clip.width).toBeCloseTo(100, 6);
    expect(clip.height).toBeCloseTo(50, 6);
    const clipCenter = clip.getRelativeCenterPoint().transform(group.calcTransformMatrix());
    expect(clipCenter.x).toBeCloseTo(50, 6);
    expect(clipCenter.y).toBeCloseTo(25, 6);
    expect(loaded.frame.width).toBeCloseTo(100, 6);
    expect(loaded.frame.height).toBeCloseTo(50, 6);

    const [circle, rect] = group.getObjects();
    expect(circle.getCenterPoint().x).toBeCloseTo(5, 6);
    expect(rect.getCenterPoint().x).toBeCloseTo(85, 6);
    // The circle really crosses the viewport on the left; the rectangle is
    // well inside it. Without the viewport clip the circle adds 15 units of
    // ink that the source file never shows.
    expect(circle.getBoundingRect().left).toBeLessThan(0);
    expect(rect.getBoundingRect().left).toBeGreaterThan(0);
    expect(rect.getBoundingRect().left + rect.getBoundingRect().width).toBeLessThan(100);

    // The visible midline ink must match Chromium's rendering of the file:
    // circle [0, 25) and rectangle [80, 90), a width ratio of 2.5. The
    // unclipped group would report 40 : 10 (4.0).
    const clipLeft = (clip.left ?? 0) - clip.width / 2;
    const clipRight = (clip.left ?? 0) + clip.width / 2;
    const visibleWidth = (object: fabric.FabricObject) => {
      const left = (object.left ?? 0) - object.width / 2;
      const right = (object.left ?? 0) + object.width / 2;
      return Math.max(0, Math.min(clipRight, right) - Math.max(clipLeft, left));
    };
    expect(visibleWidth(circle)).toBeCloseTo(25, 6);
    expect(visibleWidth(rect)).toBeCloseTo(10, 6);
    expect(visibleWidth(circle) / visibleWidth(rect)).toBeCloseTo(2.5, 6);

    // The clip is ordinary Fabric data, so the label save path keeps it.
    expect(fabricObjectValidationError(group.toObject())).toBeNull();
  });

  it("does not add a viewport clip when the painted ink already fits the viewBox", async () => {
    const loaded = await loadSvgVector(shapesSvg, "shapes.svg");
    // Fabric's bounding box adds a phantom stroke width even for fill-only
    // shapes; that must not be mistaken for a real overflow.
    expect(loaded.object.clipPath).toBeUndefined();
  });

  it("fits the viewBox frame and centers it on the label without stretching", async () => {
    const loaded = await loadSvgVector(paddedSvg, "padded.svg");
    fitVectorObjectToLabel(loaded.object, loaded.frame, 240, 128);
    expect(loaded.object.scaleX).toBeCloseTo(1.28, 6);
    expect(loaded.object.scaleY).toBeCloseTo(1.28, 6);

    // Simulate the app's centerObject followed by the frame alignment.
    loaded.object.set({ left: 120, top: 64 });
    loaded.object.setCoords();
    alignVectorObjectToFrame(loaded.object, loaded.frame);
    expect(loaded.object.left).toBeCloseTo(125.12, 6);
    expect(loaded.object.top).toBeCloseTo(64, 6);
  });

  it("resolves same-document use references without fetching anything", async () => {
    const useSvg = `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 100 100">
      <defs><rect id="shape" x="0" y="0" width="40" height="20"/></defs>
      <use href="#shape" x="10" y="10"/>
    </svg>`;
    const loaded = await loadSvgVector(useSvg, "use.svg");
    expect(childTypes(loaded.object)).toEqual(["rect"]);
    expect(loaded.frame.width).toBeCloseTo(100, 6);
    expect(loaded.frame.height).toBeCloseTo(100, 6);
    expect(loaded.frame.offsetX).toBeCloseTo(20, 6);
    expect(loaded.frame.offsetY).toBeCloseTo(30, 6);
  });

  it("imports common local vector primitives and validates their JSON shape", async () => {
    const primitives = `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 100 100">
      <polygon points="10,10 30,10 20,30"/>
      <polyline points="40,10 60,10 50,30"/>
      <ellipse cx="75" cy="20" rx="15" ry="10"/>
      <line x1="10" y1="50" x2="90" y2="50"/>
    </svg>`;
    const loaded = await loadSvgVector(primitives, "primitives.svg");
    expect(childTypes(loaded.object)).toEqual(["polygon", "polyline", "ellipse", "line"]);
    expect(fabricObjectValidationError(loaded.object.toObject())).toBeNull();
  });

  it("allows same-document gradient and clip-path references", async () => {
    const referenced = `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 100 100">
      <defs>
        <linearGradient id="paint"><stop offset="0" stop-color="red"/><stop offset="1" stop-color="blue"/></linearGradient>
        <clipPath id="window"><rect x="10" y="10" width="30" height="30"/></clipPath>
      </defs>
      <rect x="10" y="10" width="50" height="50" fill="url(#paint)" clip-path="url(#window)"/>
    </svg>`;
    const loaded = await loadSvgVector(referenced, "gradient.svg");
    const group = loaded.object as fabric.Group;
    const [rect] = group.getObjects();
    expect(rect.clipPath).toBeInstanceOf(fabric.Rect);
    expect(fabricObjectValidationError(group.toObject())).toBeNull();
  });

  it("refuses external resources before Fabric can load them", async () => {
    const fromUrl = vi.spyOn(fabric.FabricImage, "fromURL");
    const externalImage = `<svg xmlns="http://www.w3.org/2000/svg" xmlns:xlink="http://www.w3.org/1999/xlink" viewBox="0 0 10 10">
      <image href="https://example.test/pixel.png" width="10" height="10"/>
      <rect width="4" height="4"/>
    </svg>`;
    expect(await errorCode(loadSvgVector(externalImage, "remote.svg"))).toBe("svg-external");
    expect(fromUrl).not.toHaveBeenCalled();

    const externalUse = `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 10 10">
      <use href="other.svg#shape"/>
    </svg>`;
    expect(await errorCode(loadSvgVector(externalUse, "remote-use.svg"))).toBe("svg-external");

    const fragmentImage = `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 10 10">
      <defs><rect id="shape" width="4" height="4"/></defs>
      <image href="#shape" width="10" height="10"/>
    </svg>`;
    expect(await errorCode(loadSvgVector(fragmentImage, "fragment-image.svg"))).toBe("svg-external");
    expect(fromUrl).not.toHaveBeenCalled();

    const externalCss = `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 10 10">
      <style>@import "https://example.test/style.css"; rect { fill: url(https://example.test/p.svg); }</style>
      <rect width="4" height="4"/>
    </svg>`;
    expect(await errorCode(loadSvgVector(externalCss, "remote-css.svg"))).toBe("svg-external");
  });

  it("reports malformed, scripted, entity and empty SVG files with distinct codes", async () => {
    expect(await errorCode(loadSvgVector("<svg><rect", "broken.svg"))).toBe("svg-decode");
    expect(await errorCode(loadSvgVector("<html><body>not svg</body></html>", "wrong.svg"))).toBe("svg-decode");
    expect(await errorCode(loadSvgVector(
      `<svg xmlns="http://www.w3.org/2000/svg"><script>alert(1)</script><rect width="4" height="4"/></svg>`,
      "script.svg",
    ))).toBe("svg-unsafe");
    expect(await errorCode(loadSvgVector(
      `<!DOCTYPE svg [<!ENTITY x "boom">]><svg xmlns="http://www.w3.org/2000/svg"><rect width="4" height="4"/></svg>`,
      "entity.svg",
    ))).toBe("svg-unsafe");
    expect(await errorCode(loadSvgVector(
      `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 10 10"><defs><rect id="r" width="4" height="4"/></defs></svg>`,
      "empty.svg",
    ))).toBe("svg-empty");
    expect(await errorCode(loadSvgVector(
      `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 10 10"><image width="10" height="10"/><rect width="4" height="4"/></svg>`,
      "missing-image-source.svg",
    ))).toBe("svg-decode");
  });

  it("reuses the canvas object limit for SVG shapes", async () => {
    const many = `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 1000 1000">${
      "<rect width=\"1\" height=\"1\"/>".repeat(MAX_CANVAS_OBJECTS + 1)
    }</svg>`;
    expect(await errorCode(loadSvgVector(many, "many.svg"))).toBe("svg-complex");
  });

  it("applies the persisted document limit to the outer group and viewport clip", async () => {
    const grid = (count: number) => `<svg xmlns="http://www.w3.org/2000/svg" width="82" height="54" viewBox="0 0 82 54">${
      Array.from({ length: count }, (_, index) =>
        `<rect x="${1 + (index % 40) * 2}" y="${1 + Math.floor(index / 40) * 2}" width="1" height="1"/>`).join("")
    }</svg>`;
    const clipped = (rectangles: number) => `<svg xmlns="http://www.w3.org/2000/svg" width="82" height="54" viewBox="0 0 82 54">
      <circle cx="5" cy="25" r="20"/>${grid(rectangles).replace(/^<svg[^>]*>|<\/svg>$/g, "")}
    </svg>`;

    const justFits = await loadSvgVector(grid(MAX_CANVAS_OBJECTS - 1), "just-fits.svg");
    expect(fabricObjectValidationError(justFits.object.toObject())).toBeNull();
    expect(await errorCode(loadSvgVector(grid(MAX_CANVAS_OBJECTS), "full.svg"))).toBe("svg-complex");

    const clippedFits = await loadSvgVector(clipped(MAX_CANVAS_OBJECTS - 3), "clipped-fits.svg");
    expect(fabricObjectValidationError(clippedFits.object.toObject())).toBeNull();
    expect(await errorCode(loadSvgVector(clipped(MAX_CANVAS_OBJECTS - 2), "clipped-full.svg"))).toBe("svg-complex");
  });

  it("rejects an oversized local SVG before reading it", async () => {
    const text = vi.fn();
    const file = { ...svgFile("huge.svg", MAX_IMAGE_FILE_BYTES + 1), text } as unknown as File;
    expect(await errorCode(loadSvgVectorFile(file))).toBe("svg-too-large");
    expect(text).not.toHaveBeenCalled();
  });

  it("provides complete employee messages in both interface languages", () => {
    for (const code of [
      "svg-too-large", "svg-decode", "svg-external", "svg-empty", "svg-complex", "svg-unsafe",
    ] as const) {
      expect(imageImportText.en[code]("shapes.svg")).toContain("shapes.svg");
      expect(imageImportText.zh_cn[code]("shapes.svg")).toContain("shapes.svg");
      expect(imageImportText.en[code]("shapes.svg")).not.toBe(imageImportText.zh_cn[code]("shapes.svg"));
    }
  });
});
