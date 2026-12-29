import { describe, expect, it } from "vitest";
import {
  constrainLabelOptions,
  effectiveTailLength,
  flipContentAngleDelta,
  flipContentRotation,
  flipLabelGeometry,
  labelOptionInputChanged,
  labelTailAxis,
  maxAxisTailLength,
  maxLabelTailLength,
  normalizeFlipAngle,
  oppositePrintDirection,
  resolvedTailPosition,
  rotateFlipAngle,
  rotateFlipLabelProps,
  rotateFlipPoint,
  withTailWithinAxis,
} from "$/utils/label_geometry";
import type { LabelProps } from "$/types";

const label: LabelProps = {
  printDirection: "left",
  dpmm: 8,
  size: { width: 240, height: 128 },
  shape: "rect",
  split: "none",
  splitParts: 2,
  tailPos: "right",
  tailLength: 0,
  mirror: "none",
};

describe("label direction and flip", () => {
  it("flips 300 dpi 472x136 left to top 136x472 without rounding", () => {
    expect(flipLabelGeometry({ printDirection: "left", size: { width: 472, height: 136 } })).toEqual({
      printDirection: "top",
      size: { width: 136, height: 472 },
    });
  });

  it("keeps arbitrary integer pixels on a 203 dpi non-8 multiple", () => {
    const flipped = flipLabelGeometry({ printDirection: "left", size: { width: 241, height: 97 } });
    expect(flipped).toEqual({
      printDirection: "top",
      size: { width: 97, height: 241 },
    });
    expect(flipped.size.width % 8).toBe(1);
    expect(flipped.size.height % 8).toBe(1);
  });

  it("changes only direction for a square document", () => {
    expect(flipLabelGeometry({ printDirection: "left", size: { width: 100, height: 100 } })).toEqual({
      printDirection: "top",
      size: { width: 100, height: 100 },
    });
  });

  it("restores the original geometry after two flips", () => {
    const original = { printDirection: "top" as const, size: { width: 120, height: 240 } };
    const once = flipLabelGeometry(original);
    expect(flipLabelGeometry(once)).toEqual(original);
  });

  it("maps directions independently", () => {
    expect(oppositePrintDirection("left")).toBe("top");
    expect(oppositePrintDirection("top")).toBe("left");
  });
});

describe("original label option limits", () => {
  it("forces a circle to have no split and no tail", () => {
    expect(constrainLabelOptions(
      { ...label, split: "vertical", splitParts: 3, tailLength: 12, mirror: "copy" },
      { shape: "circle" },
    )).toEqual({ shape: "circle", split: "none", tailLength: 0 });
  });

  it("zeroes the tail when the employee removes the split", () => {
    expect(constrainLabelOptions(
      { ...label, split: "vertical", tailLength: 18 },
      { split: "none" },
    )).toEqual({ split: "none", tailLength: 0 });
    expect(constrainLabelOptions(
      { ...label, split: "none", tailLength: 0 },
      { tailLength: 18 },
    )).toEqual({ tailLength: 0 });
  });

  it("keeps a tail while split remains active, including a single part", () => {
    expect(constrainLabelOptions(
      { ...label, split: "horizontal", splitParts: 1, tailLength: 18 },
      { tailLength: 24 },
    )).toEqual({ tailLength: 24 });
    expect(constrainLabelOptions(label, { split: "horizontal", splitParts: 1 }))
      .toEqual({ split: "horizontal", splitParts: 1 });
  });

  it("changes flip to copy whenever the fold has other than two parts", () => {
    expect(constrainLabelOptions({ ...label, split: "vertical", splitParts: 2 }, { mirror: "flip" }))
      .toEqual({ mirror: "flip" });
    expect(constrainLabelOptions(
      { ...label, split: "vertical", splitParts: 2, mirror: "flip" },
      { splitParts: 3 },
    )).toEqual({ splitParts: 3, mirror: "copy" });
    expect(constrainLabelOptions(
      { ...label, split: "vertical", splitParts: 3, mirror: "flip" },
      { tailPos: "bottom" },
    )).toEqual({ tailPos: "bottom", mirror: "copy" });
  });

  it("does not add options the edit did not need to change", () => {
    expect(constrainLabelOptions(
      { ...label, split: "vertical", splitParts: 2, mirror: "copy" },
      { tailPos: "bottom" },
    )).toEqual({ tailPos: "bottom" });
  });

  it("reports the tail axis and the largest whole-pixel length", () => {
    expect(labelTailAxis({ ...label, tailPos: "left" })).toBe("width");
    expect(labelTailAxis({ ...label, tailPos: "top" })).toBe("height");
    expect(maxLabelTailLength({ ...label, split: "vertical", tailPos: "right" })).toBe(239);
    expect(maxLabelTailLength({ ...label, split: "vertical", tailPos: "bottom" })).toBe(127);
    expect(maxLabelTailLength({ ...label, split: "none", tailPos: "bottom" })).toBe(0);
    expect(maxLabelTailLength({ ...label, shape: "circle", split: "vertical", tailPos: "bottom" })).toBe(0);
  });

  it("returns the normalized value when the requested option cannot change", () => {
    expect(constrainLabelOptions(
      { ...label, split: "vertical", splitParts: 3, mirror: "copy" },
      { mirror: "flip" },
    )).toEqual({ mirror: "copy" });
  });
});

describe("tail defaults and geometry edits", () => {
  it("treats a document that never stored a direction as a right tail", () => {
    const bare = {
      ...label,
      size: { width: 240, height: 96 },
      split: "vertical" as const,
      tailPos: undefined,
    };
    expect(resolvedTailPosition({ tailPos: undefined })).toBe("right");
    expect(labelTailAxis({ tailPos: undefined })).toBe("width");
    expect(maxAxisTailLength(bare)).toBe(239);
    expect(maxLabelTailLength(bare)).toBe(239);
    expect(effectiveTailLength({ ...bare, tailLength: 12 })).toBe(12);
  });

  it("reads a legal stored tail on an older circle instead of dropping it", () => {
    const circle = {
      ...label,
      size: { width: 120, height: 120 },
      shape: "circle" as const,
      split: "vertical" as const,
      tailLength: 12,
    };
    // The original renderer applied a saved tail to every shape; the panel
    // still refuses to create a new circle tail (maxLabelTailLength is 0).
    expect(effectiveTailLength(circle)).toBe(12);
    expect(maxLabelTailLength(circle)).toBe(0);
  });

  it("clips a stored tail only on the reading side when it exceeds the axis", () => {
    const stored = { ...label, size: { width: 80, height: 96 }, split: "vertical" as const, tailLength: 100 };
    expect(effectiveTailLength(stored)).toBe(79);
    expect(withTailWithinAxis(stored)).toEqual({ ...stored, tailLength: 79 });
    const fits = { ...label, size: { width: 80, height: 96 }, tailLength: 12 };
    expect(withTailWithinAxis(fits)).toBe(fits);
  });

  it("clamps a geometry edit on whichever axis the tail uses", () => {
    const resized = withTailWithinAxis({
      ...label,
      size: { width: 80, height: 60 },
      tailPos: "bottom",
      tailLength: 100,
    });
    expect(resized.tailLength).toBe(59);
  });
});

describe("panel input identity", () => {
  it("treats shown values and missing-field defaults as unchanged input", () => {
    expect(labelOptionInputChanged(label, {
      shape: "rect", split: "none", splitParts: 2,
      tailPos: "right", tailLength: 0, mirror: "none",
    })).toBe(false);
    const bare = {
      ...label,
      shape: undefined, split: undefined, splitParts: undefined,
      tailPos: undefined, tailLength: undefined, mirror: undefined,
    };
    expect(labelOptionInputChanged(bare, {
      shape: "rect", split: "none", splitParts: 2,
      tailPos: "right", tailLength: 0, mirror: "none",
    })).toBe(false);
    expect(labelOptionInputChanged(label, { tailPos: "bottom" })).toBe(true);
  });

  it("treats reselecting a stored legacy combination as unchanged input", () => {
    const circle = {
      ...label, shape: "circle" as const, split: "vertical" as const,
      splitParts: 3, tailLength: 0, mirror: "copy" as const,
    };
    expect(labelOptionInputChanged(circle, { shape: "circle" })).toBe(false);
    const threePartFlip = {
      ...label, split: "vertical" as const, splitParts: 3,
      tailPos: "right" as const, tailLength: 0, mirror: "flip" as const,
    };
    expect(labelOptionInputChanged(threePartFlip, { tailPos: "right" })).toBe(false);
    expect(labelOptionInputChanged(threePartFlip, {
      split: "vertical", splitParts: 3, mirror: "flip",
    })).toBe(false);
    expect(labelOptionInputChanged(threePartFlip, { tailPos: "bottom" })).toBe(true);
  });
});


describe("paper and content rotation mapping", () => {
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

  it("turns top -> left counter-clockwise and left -> top clockwise", () => {
    expect(flipContentRotation("top")).toBe("ccw");
    expect(flipContentRotation("left")).toBe("cw");
    expect(flipContentAngleDelta("top")).toBe(-90);
    expect(flipContentAngleDelta("left")).toBe(90);
    expect(normalizeFlipAngle(-90)).toBe(270);
    expect(normalizeFlipAngle(360)).toBe(0);
    expect(normalizeFlipAngle(-0)).toBe(0);
    expect(rotateFlipAngle(30, "top")).toBe(300);
    expect(rotateFlipAngle(300, "left")).toBe(30);
    expect(rotateFlipAngle(0, "top")).toBe(270);
    expect(rotateFlipAngle(270, "left")).toBe(0);
  });

  it("maps points around the label center with the old integer dimensions", () => {
    expect(rotateFlipPoint({ x: 10, y: 20 }, { width: 400, height: 240 }, "top"))
      .toEqual({ x: 20, y: 390 });
    expect(rotateFlipPoint({ x: 20, y: 390 }, { width: 240, height: 400 }, "left"))
      .toEqual({ x: 10, y: 20 });
    // 241x97 stays an odd pixel size without any 8-dot or millimetre rounding.
    expect(rotateFlipPoint({ x: 240, y: 96 }, { width: 241, height: 97 }, "top"))
      .toEqual({ x: 96, y: 1 });
    expect(rotateFlipPoint({ x: 96, y: 1 }, { width: 97, height: 241 }, "left"))
      .toEqual({ x: 240, y: 96 });
  });

  it("rotates tail, split, mirror and offset with the content", () => {
    const rotated = rotateFlipLabelProps(sheet);
    expect(rotated).toEqual({
      ...sheet,
      printDirection: "left",
      size: { width: 240, height: 400 },
      tailPos: "top",
      split: "horizontal",
      mirrorCopyReversed: true,
      offset: { offsetType: "inner", x: -7, y: -5 },
    });
    expect(rotateFlipLabelProps(rotated)).toEqual(sheet);
  });

  it.each([
    ["right", "top", "bottom"],
    ["top", "left", "right"],
    ["left", "bottom", "top"],
    ["bottom", "right", "left"],
  ] as const)("maps the %s tail from top and left", (fromPosition, fromTop, fromLeft) => {
    const top = rotateFlipLabelProps({ ...sheet, tailPos: fromPosition });
    expect(top.tailPos).toBe(fromTop);
    const left = rotateFlipLabelProps({
      ...sheet,
      printDirection: "left",
      size: { width: 240, height: 400 },
      tailPos: fromPosition,
    });
    expect(left.tailPos).toBe(fromLeft);
  });

  it("rotates offsets in both directions and keeps zero clean", () => {
    expect(rotateFlipLabelProps({
      ...sheet,
      offset: { offsetType: "outer", x: 0, y: 5 },
    }).offset).toEqual({ offsetType: "outer", x: 5, y: 0 });
    const left = rotateFlipLabelProps({ ...sheet, offset: { offsetType: "outer", x: 4, y: -6 } });
    expect(left.offset).toEqual({ offsetType: "outer", x: -6, y: -4 });
    expect(rotateFlipLabelProps(left).offset).toEqual({ offsetType: "outer", x: 4, y: -6 });
    expect(Object.is(rotateFlipLabelProps({
      ...sheet,
      offset: { offsetType: "inner", x: 0, y: 5 },
    }).offset!.y, -0)).toBe(false);
  });

  it("preserves square dimensions, direction swap and minimal old fields", () => {
    const minimal: LabelProps = {
      printDirection: "top",
      dpmm: 8,
      size: { width: 100, height: 100 },
    };
    expect(rotateFlipLabelProps(minimal)).toEqual({
      printDirection: "left",
      dpmm: 8,
      size: { width: 100, height: 100 },
    });
  });

  it("materializes the effective tail direction when a real tail needs it", () => {
    const legacy: LabelProps = {
      printDirection: "top",
      dpmm: 8,
      size: { width: 400, height: 240 },
      split: "vertical",
      tailLength: 12,
    };
    expect(rotateFlipLabelProps(legacy)).toMatchObject({
      size: { width: 240, height: 400 },
      printDirection: "left",
      split: "horizontal",
      tailPos: "top",
      tailLength: 12,
    });
  });
});


describe("mirror-copy direction after a quarter turn", () => {
  it("reverses only when the segment axis maps to the negative new page axis", () => {
    const base: LabelProps = {
      printDirection: "top", dpmm: 8, size: { width: 400, height: 240 },
      split: "vertical", mirror: "copy",
    };
    const turned = rotateFlipLabelProps(base);
    expect(turned).toMatchObject({
      printDirection: "left", split: "horizontal", mirrorCopyReversed: true,
    });
    expect(rotateFlipLabelProps(turned)).not.toHaveProperty("mirrorCopyReversed");

    const horizontal: LabelProps = { ...base, split: "horizontal" };
    const cw = rotateFlipLabelProps(horizontal);
    expect(cw).toMatchObject({ printDirection: "left", split: "vertical" });
    expect(cw).not.toHaveProperty("mirrorCopyReversed");
    expect(rotateFlipLabelProps(cw)).not.toHaveProperty("mirrorCopyReversed");

    const fromLeft: LabelProps = {
      printDirection: "left", dpmm: 8, size: { width: 400, height: 240 },
      split: "horizontal", mirror: "copy",
    };
    const leftHorizontal = rotateFlipLabelProps(fromLeft);
    expect(leftHorizontal).toMatchObject({
      printDirection: "top", split: "vertical", mirrorCopyReversed: true,
    });
    expect(rotateFlipLabelProps(leftHorizontal)).not.toHaveProperty("mirrorCopyReversed");
  });

  it("drops the internal direction when the label has no active copy mirror", () => {
    const legacy: LabelProps = {
      printDirection: "top", dpmm: 8, size: { width: 400, height: 240 },
      split: "vertical", mirror: "copy", mirrorCopyReversed: true,
    };
    expect(rotateFlipLabelProps({ ...legacy, mirror: "flip" })).not.toHaveProperty("mirrorCopyReversed");
    expect(rotateFlipLabelProps({ ...legacy, split: "none" })).not.toHaveProperty("mirrorCopyReversed");
  });
});
