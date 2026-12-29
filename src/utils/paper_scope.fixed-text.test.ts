// @vitest-environment happy-dom
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import * as fabric from "fabric";
import { configureFabric } from "$/defaults";
import type { FabricJson, LabelProps } from "$/types";
import { paperScope } from "$/utils/paper_scope";

const label = (patch: Partial<LabelProps> = {}): LabelProps => ({
  printDirection: "left",
  dpmm: 8,
  size: { width: 400, height: 240 },
  ...patch,
});

const snapshot = (objects: Record<string, unknown>[]): FabricJson =>
  ({ version: "1", objects }) as unknown as FabricJson;

const fixedText = (left: number, extra: Record<string, unknown> = {}) => ({
  type: "Textbox",
  text: "字",
  left,
  top: 120,
  width: 9,
  height: 24,
  fontSize: 24,
  fontFamily: "Noto Sans Variable",
  lineHeight: 1,
  charSpacing: 0,
  textAlign: "left",
  direction: "ltr",
  originX: "center",
  originY: "center",
  strokeWidth: 0,
  angle: 0,
  scaleX: 1,
  scaleY: 1,
  skewX: 0,
  skewY: 0,
  labelDeskAutoWidth: false,
  splitByGrapheme: true,
  ...extra,
});

const insideRect = {
  type: "Rect",
  originX: "center",
  originY: "center",
  left: 50,
  top: 50,
  width: 20,
  height: 20,
};

let glyphs: ReturnType<typeof vi.spyOn>;

beforeEach(() => {
  configureFabric();
  glyphs = vi.spyOn(fabric.FabricText.prototype, "_measureChar").mockImplementation((char, style) => {
    const width = char === "字" ? 21 : char === "I" ? 6 : style.fontSize * 0.5;
    return { width, kernedWidth: width };
  });
});

afterEach(() => {
  glyphs.mockRestore();
  vi.restoreAllMocks();
});

describe("paperScope explicit fixed horizontal text", () => {
  it("keeps a narrow fixed glyph crossing the white paper and drops the same object fully outside", () => {
    const near = fixedText(-6.4);
    const far = fixedText(-32);
    const source = snapshot([insideRect, near, far]);
    const frozen = JSON.stringify(source);
    const result = paperScope(source, label());
    expect(result).not.toBe(source);
    expect(result.objects).toEqual([insideRect, near]);
    expect(result.objects[1]).toBe(near);
    expect(JSON.stringify(source)).toBe(frozen);

    const keptOnly = snapshot([near]);
    expect(paperScope(keptOnly, label())).toBe(keptOnly);
    expect(paperScope(snapshot([far]), label()).objects).toEqual([]);
  });

  it("measures short text and aligned glyph overflow instead of keeping every narrow frame", () => {
    // Short text in the same fixed frame stays completely left of paper.
    expect(paperScope(snapshot([fixedText(-6.4, { text: "I" })]), label()).objects).toEqual([]);
    // Left-aligned glyph extends right across the left paper edge; right-aligned
    // glyph extends left and stays off-paper at the same centre.
    expect(paperScope(snapshot([fixedText(-6.4, { textAlign: "left" })]), label()).objects).toHaveLength(1);
    expect(paperScope(snapshot([fixedText(-6.4, { textAlign: "center" })]), label()).objects).toHaveLength(1);
    expect(paperScope(snapshot([fixedText(-6.4, { textAlign: "right" })]), label()).objects).toEqual([]);
    // Mirror at the right paper edge: only right/center alignment reaches inward.
    expect(paperScope(snapshot([fixedText(406.4, { textAlign: "right" })]), label()).objects).toHaveLength(1);
    expect(paperScope(snapshot([fixedText(406.4, { textAlign: "center" })]), label()).objects).toHaveLength(1);
    expect(paperScope(snapshot([fixedText(406.4, { textAlign: "left" })]), label()).objects).toEqual([]);
  });

  it("uses the real scale, rotation, transform and white paper shape for the extended ink", () => {
    // Unscaled at this position the frame and the glyph are fully outside; a
    // wider object scale brings the overflowing glyph onto the paper.
    expect(paperScope(snapshot([fixedText(-20, { textAlign: "left" })]), label()).objects).toEqual([]);
    expect(paperScope(snapshot([fixedText(-20, { textAlign: "left", scaleX: 2 })]), label()).objects).toHaveLength(1);

    // Rotated 270 degrees, the frame sits just below the paper while the
    // right-extending glyph reaches upward onto white paper.
    const rotated = fixedText(100, { top: 245.5, angle: 270 });
    expect(paperScope(snapshot([rotated]), label()).objects).toHaveLength(1);
    expect(paperScope(snapshot([{ ...rotated, textAlign: "left", text: "I" }]), label()).objects).toEqual([]);

    // A right-extending glyph in the grey right tail does not cross white
    // paper, while a right-aligned glyph extends back over the fold.
    const tailed = label({ split: "vertical", splitParts: 2, tailPos: "right", tailLength: 80 });
    expect(paperScope(snapshot([fixedText(329.2, { textAlign: "left" })]), tailed).objects).toEqual([]);
    expect(paperScope(snapshot([fixedText(329.2, { textAlign: "right" })]), tailed).objects).toHaveLength(1);
  });

  it("leaves legacy, auto-width and vertical text on their existing frame-only rule", () => {
    const legacy = fixedText(-6.4, { labelDeskAutoWidth: undefined, splitByGrapheme: undefined });
    const auto = fixedText(-6.4, { labelDeskAutoWidth: true });
    const vertical = fixedText(-6.4, {
      labelDeskColumnHeight: 24, labelDeskHorizontalWidth: 9,
    });
    expect(paperScope(snapshot([legacy]), label()).objects).toEqual([]);
    expect(paperScope(snapshot([auto]), label()).objects).toEqual([]);
    expect(paperScope(snapshot([vertical]), label()).objects).toEqual([]);
  });
});
