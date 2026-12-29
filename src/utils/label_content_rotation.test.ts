// @vitest-environment happy-dom
import { describe, expect, it } from "vitest";
import * as fabric from "fabric";
import { ImageEncoder, PageColorType } from "@mmote/niimbluelib";
import { configureFabric } from "$/defaults";
import { encodePrintPage } from "$/printer-adapter/image";
import { rotateFlipCanvas, turnPaperContent } from "$/utils/label_content_rotation";
import {
  feedEdge, rollSize, paperFacingDown, offsetInPaperFrame, verticalPageMirror,
  flipLabelGeometry,
  rotateFlipAngle,
  rotateFlipLabelProps,
  rotateFlipPoint,
} from "$/utils/label_geometry";
import { CustomCanvas } from "$/fabric-object/custom_canvas";
import { offsetRasterPixels, type RasterPixels } from "$/utils/print_offset";
import type { LabelProps } from "$/types";

configureFabric();

const sheet: LabelProps = {
  printDirection: "top",
  dpmm: 8,
  size: { width: 400, height: 240 },
  shape: "rect",
  split: "vertical",
  splitParts: 2,
  tailPos: "right",
  tailLength: 20,
  mirror: "copy",
  offset: { offsetType: "inner", x: 5, y: -7 },
};

const expectPoint = (actual: fabric.Point, expected: { x: number; y: number }) => {
  expect(actual.x).toBeCloseTo(expected.x, 9);
  expect(actual.y).toBeCloseTo(expected.y, 9);
};

describe("rotating label content with the paper", () => {
  it("rotates centers and angles while preserving scale, skew, flips, groups and locks", () => {
    const rect = new fabric.Rect({
      left: 60, top: 80, width: 21, height: 13,
      originX: "left", originY: "top",
      angle: 33, scaleX: 1.25, scaleY: 0.75, skewX: 5,
      flipX: true, strokeWidth: 0,
    });
    rect.setCoords();
    const childA = new fabric.Rect({
      left: 12, top: 9, width: 10, height: 6, angle: 11, scaleX: 1.1, scaleY: 0.9, strokeWidth: 0,
    });
    const childB = new fabric.Circle({ left: 28, top: 18, radius: 7, angle: 23, strokeWidth: 0 });
    const group = new fabric.Group([childA, childB], {
      left: 170, top: 110, originX: "center", originY: "center",
      angle: 17, scaleX: 1.4, scaleY: 0.8, strokeWidth: 0,
    });
    group.setCoords();
    const locked = new fabric.Rect({
      left: 250, top: 40, width: 18, height: 12,
      originX: "center", originY: "center", angle: 5, strokeWidth: 0,
      visible: false, selectable: false, evented: false,
    });
    (locked as unknown as { labelDeskLocked?: boolean }).labelDeskLocked = true;
    locked.setCoords();

    const objects = [rect, group, locked];
    const childAWorld = childA.getCenterPoint();
    const childBWorld = childB.getCenterPoint();
    const oldCenters = objects.map(object => object.getCenterPoint());
    const oldAngles = objects.map(object => object.angle);
    const oldGeometry = [rect, group, locked].map(object => ({
      originX: object.originX, originY: object.originY,
      scaleX: object.scaleX, scaleY: object.scaleY,
      skewX: object.skewX, skewY: object.skewY,
      flipX: object.flipX, flipY: object.flipY, visible: object.visible,
    }));
    const localChildA = {
      left: childA.left, top: childA.top, angle: childA.angle,
      scaleX: childA.scaleX, scaleY: childA.scaleY,
    };

    rotateFlipCanvas({ getObjects: () => objects }, sheet);

    [rect, group, locked].forEach((object, index) => {
      expectPoint(object.getCenterPoint(), rotateFlipPoint(oldCenters[index], sheet.size, "top"));
      expect(object.angle).toBe(rotateFlipAngle(oldAngles[index], "top"));
      expect({
        originX: object.originX, originY: object.originY,
        scaleX: object.scaleX, scaleY: object.scaleY,
        skewX: object.skewX, skewY: object.skewY,
        flipX: object.flipX, flipY: object.flipY, visible: object.visible,
      }).toEqual(oldGeometry[index]);
    });
    expect((locked as unknown as { labelDeskLocked?: boolean }).labelDeskLocked).toBe(true);
    expect(locked.selectable).toBe(false);
    // Group members keep their local geometry; their world centers turn with the group.
    expect({ left: childA.left, top: childA.top, angle: childA.angle, scaleX: childA.scaleX, scaleY: childA.scaleY })
      .toEqual(localChildA);
    expectPoint(childA.getCenterPoint(), rotateFlipPoint(childAWorld, sheet.size, "top"));
    expectPoint(childB.getCenterPoint(), rotateFlipPoint(childBWorld, sheet.size, "top"));

    const turned = { ...sheet, ...flipLabelGeometry(sheet) };
    rotateFlipCanvas({ getObjects: () => objects }, turned);
    [rect, group, locked].forEach((object, index) => {
      expectPoint(object.getCenterPoint(), oldCenters[index]);
      expect(object.angle).toBeCloseTo(oldAngles[index], 9);
    });
  });

  it("rotates a cropped, flipped and scaled image without changing its crop or filters", () => {
    const element = document.createElement("canvas");
    element.width = 80;
    element.height = 60;
    const image = new fabric.FabricImage(element as unknown as HTMLImageElement, {
      left: 90, top: 70, width: 40, height: 30,
      originX: "left", originY: "top", angle: 21,
      scaleX: 1.3, scaleY: 0.8, flipX: true,
      cropX: 5, cropY: 7, strokeWidth: 0,
    });
    image.setCoords();
    const oldCenter = image.getCenterPoint();
    const old = {
      angle: image.angle, scaleX: image.scaleX, scaleY: image.scaleY,
      flipX: image.flipX, flipY: image.flipY,
      cropX: image.cropX, cropY: image.cropY,
      width: image.width, height: image.height,
    };

    rotateFlipCanvas({ getObjects: () => [image] }, sheet);

    expectPoint(image.getCenterPoint(), rotateFlipPoint(oldCenter, sheet.size, "top"));
    expect(image.angle).toBe(rotateFlipAngle(old.angle, "top"));
    expect({
      scaleX: image.scaleX, scaleY: image.scaleY,
      flipX: image.flipX, flipY: image.flipY,
      cropX: image.cropX, cropY: image.cropY,
      width: image.width, height: image.height,
    }).toEqual({
      scaleX: old.scaleX, scaleY: old.scaleY,
      flipX: old.flipX, flipY: old.flipY,
      cropX: old.cropX, cropY: old.cropY,
      width: old.width, height: old.height,
    });
  });

  it("rotates an absolute mask carried by a group member", () => {
    const memberClip = new fabric.Rect({
      left: 80, top: 90, width: 40, height: 30, originX: "left", originY: "top",
      angle: 12, absolutePositioned: true, strokeWidth: 0,
    });
    const member = new fabric.Rect({
      left: 20, top: 15, width: 45, height: 25, originX: "left", originY: "top",
      angle: 18, strokeWidth: 0, clipPath: memberClip,
    });
    const group = new fabric.Group([member], {
      left: 170, top: 120, originX: "center", originY: "center",
      angle: 9, strokeWidth: 0,
    });
    group.setCoords();
    const oldCenter = memberClip.getCenterPoint();
    const oldAngle = memberClip.angle;
    rotateFlipCanvas({ getObjects: () => [group] }, sheet);
    expectPoint(memberClip.getCenterPoint(), rotateFlipPoint(oldCenter, sheet.size, "top"));
    expect(memberClip.angle).toBe(rotateFlipAngle(oldAngle, "top"));
  });

  it("rotates absolute masks but leaves relative masks in their owner's plane", () => {
    const host = new fabric.Rect({
      left: 50, top: 60, width: 100, height: 80, originX: "left", originY: "top", strokeWidth: 0,
    });
    const absoluteClip = new fabric.Rect({
      left: 30, top: 40, width: 60, height: 40, originX: "left", originY: "top",
      angle: 10, absolutePositioned: true, strokeWidth: 0,
    });
    host.clipPath = absoluteClip;
    host.setCoords();
    const relativeHost = new fabric.Rect({
      left: 120, top: 30, width: 60, height: 40, originX: "left", originY: "top",
      angle: 25, strokeWidth: 0,
    });
    const relativeClip = new fabric.Rect({
      left: 5, top: 7, width: 30, height: 20, originX: "center", originY: "center",
      angle: -12, strokeWidth: 0,
    });
    relativeHost.clipPath = relativeClip;
    relativeHost.setCoords();
    const oldHostCenter = host.getCenterPoint();
    const oldClipCenter = absoluteClip.getCenterPoint();
    const relativeClipState = { left: relativeClip.left, top: relativeClip.top, angle: relativeClip.angle };

    rotateFlipCanvas({ getObjects: () => [host, relativeHost] }, sheet);

    expectPoint(host.getCenterPoint(), rotateFlipPoint(oldHostCenter, sheet.size, "top"));
    expect(host.angle).toBe(rotateFlipAngle(0, "top"));
    expectPoint(absoluteClip.getCenterPoint(), rotateFlipPoint(oldClipCenter, sheet.size, "top"));
    expect(absoluteClip.angle).toBe(rotateFlipAngle(10, "top"));
    expect({
      left: relativeClip.left, top: relativeClip.top, angle: relativeClip.angle,
    }).toEqual(relativeClipState);
  });
});

type GridPoint = readonly [number, number];

const rasterCanvas = (width: number, height: number, black: readonly GridPoint[]) => {
  const data = new Uint8ClampedArray(width * height * 4).fill(255);
  for (const [x, y] of black) {
    const offset = (y * width + x) * 4;
    data[offset] = data[offset + 1] = data[offset + 2] = 0;
  }
  return {
    width, height,
    getContext: () => ({
      getImageData: () => ({ data, width, height }),
    }),
  } as unknown as HTMLCanvasElement;
};

const encode = (width: number, height: number, black: readonly GridPoint[], direction: "left" | "top") => {
  const result = ImageEncoder.encodeCanvas(
    rasterCanvas(width, height, black),
    PageColorType.SingleColor,
    direction,
  );
  return {
    cols: result.cols,
    rows: result.rows,
    rowsData: result.rowsData.map(row => ({
      dataType: row.dataType,
      rowNumber: row.rowNumber,
      repeat: row.repeat,
      rowDataBlack: row.rowDataBlack ? Array.from(row.rowDataBlack) : undefined,
    })),
  };
};

describe("actual SDK direction mapping", () => {
  it.each([
    { width: 400, height: 240, label: "203 dpi 50x30" },
    { width: 591, height: 354, label: "300 dpi 50x30" },
    { width: 241, height: 97, label: "non-multiple of 8" },
  ])("keeps device rows identical when $label turns top -> left", ({ width, height }) => {
    const points: GridPoint[] = [[0, 0], [3, 2], [width - 1, height - 1], [Math.floor(width / 2), 7], [11, height - 3]];
    // Pixel centers under the page's counter-clockwise quarter turn.
    const turned = points.map(([x, y]): GridPoint => [y, width - 1 - x]);
    expect(encode(height, width, turned, "left")).toEqual(encode(width, height, points, "top"));
  });

  it.each([
    { width: 240, height: 400, label: "203 dpi 30x50" },
    { width: 354, height: 591, label: "300 dpi 30x50" },
    { width: 97, height: 241, label: "non-multiple of 8" },
  ])("keeps device rows identical when $label turns left -> top", ({ width, height }) => {
    const points: GridPoint[] = [[0, 0], [5, 1], [width - 1, height - 1], [19, height - 4], [width - 3, 23]];
    // Pixel centers under the page's clockwise quarter turn.
    const turned = points.map(([x, y]): GridPoint => [height - 1 - y, x]);
    expect(encode(height, width, turned, "top")).toEqual(encode(width, height, points, "left"));
  });
});


const mirrorHost = (props: LabelProps) => ({
  labelWidth: props.size.width,
  labelHeight: props.size.height,
  labelProps: props,
  SEPARATOR_LINE_WIDTH: 2,
  getLabelBounds: CustomCanvas.prototype.getLabelBounds,
  getFoldInfo: CustomCanvas.prototype.getFoldInfo,
  getMirroredObjectCoords: CustomCanvas.prototype.getMirroredObjectCoords,
}) as unknown as CustomCanvas;

describe("fold mirrors after a quarter turn", () => {
  it("keeps copy placements in the corresponding mapped fold segments", () => {
    const source = new fabric.Rect({
      left: 60, top: 80, width: 20, height: 10,
      originX: "center", originY: "center", strokeWidth: 0,
    });
    source.setCoords();
    const oldLabel: LabelProps = {
      printDirection: "top",
      dpmm: 8,
      size: { width: 400, height: 240 },
      split: "vertical",
      splitParts: 2,
      tailPos: "right",
      tailLength: 20,
      mirror: "copy",
    };
    const oldPlacements = mirrorHost(oldLabel).getMirroredObjectCoords(source)
      .map(({ pos, flip }) => [pos.x, pos.y, flip]);
    expect(oldPlacements).toEqual([[250, 80, false]]);

    rotateFlipCanvas({ getObjects: () => [source] }, oldLabel);
    const newLabel = rotateFlipLabelProps(oldLabel);
    const newPlacements = mirrorHost(newLabel).getMirroredObjectCoords(source)
      .map(({ pos, flip }) => [pos.x, pos.y, flip]);
    const mappedOldCopy = rotateFlipPoint({ x: 250, y: 80 }, oldLabel.size, "top");
    expect(newPlacements).toEqual([[mappedOldCopy.x, mappedOldCopy.y, false]]);
    // The copy now lies in the other horizontal fold segment, not off-paper.
    expect(newLabel.split).toBe("horizontal");
    expect(mirrorHost(newLabel).getFoldInfo().segments).toHaveLength(2);
    expect(newPlacements[0][0]).toBe(80);
    expect(newPlacements[0][1]).toBe(150);

    rotateFlipCanvas({ getObjects: () => [source] }, newLabel);
    expect(mirrorHost(rotateFlipLabelProps(newLabel)).getMirroredObjectCoords(source)
      .map(({ pos, flip }) => [pos.x, pos.y, flip])).toEqual(oldPlacements);
  });

  it("keeps flip placements and the 180-degree clone angle covariant", () => {
    const source = new fabric.Rect({
      left: 60, top: 80, width: 20, height: 10,
      originX: "center", originY: "center", angle: 30, strokeWidth: 0,
    });
    source.setCoords();
    const oldLabel: LabelProps = {
      printDirection: "top",
      dpmm: 8,
      size: { width: 400, height: 240 },
      split: "vertical",
      splitParts: 2,
      tailPos: "right",
      tailLength: 20,
      mirror: "flip",
    };
    const oldPlacements = mirrorHost(oldLabel).getMirroredObjectCoords(source)
      .map(({ pos, flip }) => [pos.x, pos.y, flip]);
    expect(oldPlacements).toEqual([[320, 160, true]]);

    rotateFlipCanvas({ getObjects: () => [source] }, oldLabel);
    const newLabel = rotateFlipLabelProps(oldLabel);
    const newPlacements = mirrorHost(newLabel).getMirroredObjectCoords(source)
      .map(({ pos, flip }) => [pos.x, pos.y, flip]);
    const mappedOldCopy = rotateFlipPoint({ x: 320, y: 160 }, oldLabel.size, "top");
    expect(newPlacements).toEqual([[mappedOldCopy.x, mappedOldCopy.y, true]]);
    // Source angle 30 -> 300; its flipped clone adds 180, which equals the
    // old clone angle (210) turned by the same -90 page rotation.
    expect(source.angle).toBe(300);
    expect((source.angle + 180) % 360).toBe(rotateFlipAngle((30 + 180) % 360, "top"));
  });

  it("keeps the original forward copy placement for old documents", () => {
    const source = new fabric.Rect({
      left: 250, top: 80, width: 20, height: 10,
      originX: "center", originY: "center", strokeWidth: 0,
    });
    source.setCoords();
    const label: LabelProps = {
      printDirection: "top",
      dpmm: 8,
      size: { width: 400, height: 240 },
      split: "vertical",
      splitParts: 2,
      tailPos: "right",
      tailLength: 20,
      mirror: "copy",
    };
    // Older documents always repeated forward, even when the source sat in
    // a later segment and its copy fell outside the paper.
    expect(mirrorHost(label).getMirroredObjectCoords(source)
      .map(({ pos, flip }) => [pos.x, pos.y, flip])).toEqual([[440, 80, false]]);
    expect(mirrorHost({ ...label, mirrorCopyReversed: true }).getMirroredObjectCoords(source)
      .map(({ pos, flip }) => [pos.x, pos.y, flip])).toEqual([[60, 80, false]]);
  });

  it("preserves old visible and off-paper copies across a top -> left turn", () => {
    const first = new fabric.Rect({
      left: 40, top: 40, width: 32, height: 20,
      originX: "center", originY: "center", strokeWidth: 0,
    });
    const end = new fabric.Rect({
      left: 320, top: 160, width: 32, height: 24,
      originX: "center", originY: "center", strokeWidth: 0,
    });
    first.setCoords();
    end.setCoords();
    const oldLabel: LabelProps = {
      printDirection: "top", dpmm: 8, size: { width: 400, height: 240 },
      split: "vertical", splitParts: 2, mirror: "copy",
    };
    expect(mirrorHost(oldLabel).getMirroredObjectCoords(first)
      .map(({ pos }) => [pos.x, pos.y])).toEqual([[240, 40]]);
    expect(mirrorHost(oldLabel).getMirroredObjectCoords(end)
      .map(({ pos }) => [pos.x, pos.y])).toEqual([[520, 160]]);

    const objects = [first, end];
    rotateFlipCanvas({ getObjects: () => objects }, oldLabel);
    const newLabel = rotateFlipLabelProps(oldLabel);
    expect(mirrorHost(newLabel).getMirroredObjectCoords(first)
      .map(({ pos }) => [pos.x, pos.y])).toEqual([[40, 160]]);
    // The mapped old off-paper copy stays off-paper instead of appearing
    // inside the new fold segment.
    expect(mirrorHost(newLabel).getMirroredObjectCoords(end)
      .map(({ pos }) => [pos.x, pos.y])).toEqual([[160, -120]]);
  });
});


const baseRaster = (width: number, height: number, black: readonly GridPoint[]): RasterPixels => {
  const data = new Uint8ClampedArray(width * height * 4).fill(255);
  for (const [x, y] of black) {
    const offset = (y * width + x) * 4;
    data[offset] = data[offset + 1] = data[offset + 2] = 0;
  }
  return { data, width, height };
};

const rotateRasterCcw = (source: RasterPixels): RasterPixels => {
  const width = source.height;
  const height = source.width;
  const data = new Uint8ClampedArray(width * height * 4).fill(255);
  for (let y = 0; y < source.height; y++) {
    for (let x = 0; x < source.width; x++) {
      const from = (y * source.width + x) * 4;
      const to = ((source.width - 1 - x) * width + y) * 4;
      data.set(source.data.subarray(from, from + 4), to);
    }
  }
  return { data, width, height };
};

describe("print offset after content rotation", () => {
  it.each([
    { offsetType: "inner" as const, x: 2, y: -1 },
    { offsetType: "outer" as const, x: 2, y: 1 },
    { offsetType: "outer" as const, x: -2, y: -1 },
    { offsetType: "inner" as const, x: -3, y: 2 },
  ])("keeps the shifted raster for $offsetType x=$x y=$y", ({ offsetType, x, y }) => {
    const width = 16;
    const height = 8;
    const points: GridPoint[] = [[2, 1], [11, 2], [14, 6], [5, 5]];
    const oldOffset = { offsetType, x, y };
    const oldShifted = offsetRasterPixels(baseRaster(width, height, points), oldOffset);
    const expected = rotateRasterCcw(oldShifted);
    const newBase = baseRaster(height, width, points.map(([px, py]): GridPoint => [py, width - 1 - px]));
    const rotated = rotateFlipLabelProps({
      printDirection: "top",
      dpmm: 8,
      size: { width, height },
      offset: oldOffset,
    });
    const actual = offsetRasterPixels(newBase, rotated.offset);
    expect({ width: actual.width, height: actual.height }).toEqual({ width: expected.width, height: expected.height });
    expect(Array.from(actual.data)).toEqual(Array.from(expected.data));
  });
});

describe("R12 clockwise feed", () => {
  it.each([PageColorType.SingleColor, PageColorType.DoubleColor, PageColorType.Grayscale])(
    "keeps SDK rows identical through four turns, including padding, mode %s", color => {
      let label: LabelProps = { ...sheet, size: { width: 41, height: 23 }, reverseFeed: true };
      let points: GridPoint[] = [[0, 0], [14, 2], [40, 22], [5, 11], [34, 8]];
      const expected = ImageEncoder.encodeCanvas(
        rasterCanvas(41, 23, points.map(([x, y]) => [40 - x, 22 - y])), color, "top",
      );
      for (const edge of ["bottom", "left", "top", "right", "bottom"]) {
        const { width, height } = label.size;
        expect(feedEdge(label)).toBe(edge);
        expect(rollSize(label)).toEqual({ width: 41, height: 23 });
        expect(encodePrintPage(rasterCanvas(width, height, points), color, label)).toEqual(expected);
        points = points.map(([x, y]) => [height - 1 - y, x]);
        label = rotateFlipLabelProps(label, "cw");
      }
    });

  it.each(["circle", "rect", "rounded_rect"] as const)("restores %s paper, folds and offsets", shape => {
    const start: LabelProps = { ...sheet, shape, reverseFeed: true,
      ...(shape === "circle" ? { size: { width: 240, height: 240 }, tailLength: 0 } : {}) };
    let label = start;
    for (const edge of ["left", "top", "right", "bottom"]) {
      label = rotateFlipLabelProps(label, "cw");
      expect(feedEdge(label)).toBe(edge);
      expect(paperFacingDown(label)).toEqual(start);
    }
    expect(label).toEqual(start);
  });

  it.each(["top", "left"] as const)("maps locked offsets and mirror axes back to the original %s document", printDirection => {
    let label: LabelProps = { ...sheet, printDirection };
    for (const [x, y, vertical] of [[5, -7, false], [7, 5, true], [-5, 7, false], [-7, -5, true]] as const) {
      const current = offsetInPaperFrame(sheet.offset!, label.paperTurns);
      expect(current).toEqual({ offsetType: "inner", x, y });
      expect(current).toEqual(label.offset);
      expect(offsetInPaperFrame(current, label.paperTurns, true)).toEqual(sheet.offset);
      expect(verticalPageMirror(label)).toBe(vertical);
      label = rotateFlipLabelProps(label, "cw");
    }
    expect(label).toEqual({ ...sheet, printDirection });
  });

  it("preserves paper-centred offsets including nested absolute masks and leaves relative masks local", () => {
    const mask = new fabric.Rect({ left: 211, top: 107, width: 12, height: 12, absolutePositioned: true });
    const local = new fabric.Rect({ left: 3, top: 4, width: 20, height: 20, clipPath: mask });
    const source = new fabric.Polygon([{ x: 0, y: 8 }, { x: 4, y: 0 }, { x: 8, y: 8 }], {
      left: 240, top: 104, originX: "center", originY: "center", clipPath: local,
    });
    turnPaperContent({ getObjects: () => [source] }, sheet, "paper");
    expectPoint(source.getCenterPoint(), { x: 160, y: 184 });
    expect(mask).toMatchObject({ left: 131, top: 187, angle: 0 });
    expect(local).toMatchObject({ left: 3, top: 4 });
  });
});
