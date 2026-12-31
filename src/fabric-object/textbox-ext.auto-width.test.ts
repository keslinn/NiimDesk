// @vitest-environment happy-dom
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import * as fabric from "fabric";
import { configureFabric, OBJECT_DEFAULTS_TEXT } from "$/defaults";
import { TextboxExt, TouchTextbox } from "$/fabric-object/textbox-ext";
import { appendColumnField, capturePrintTime, printContent } from "$/utils/canvas_preprocess";
import { pixelsForPoints } from "$/utils/font_size_pt";
import { pixelsForMillimetres } from "$/utils/label_resolution";

const makeContext = (canvas: HTMLCanvasElement) => {
  let font = "10px sans-serif";
  const state: Record<string, unknown> = {};
  const target: Record<string, unknown> = {
    canvas,
    save() {},
    restore() {},
    transform() {},
    setTransform() {},
    measureText(text: string) {
      const size = Number(/(\d+(?:\.\d+)?)px/.exec(font)?.[1] ?? 10);
      return { width: text.length * size * 0.5, actualBoundingBoxAscent: size * 0.4, actualBoundingBoxDescent: size * 0.1 };
    },
    fillText() {},
    strokeText() {},
    drawImage() {},
    fillRect() {},
    clearRect() {},
    beginPath() {},
    closePath() {},
    moveTo() {},
    lineTo() {},
    rect() {},
    clip() {},
    setLineDash() {},
    createLinearGradient: () => ({ addColorStop() {} }),
    createPattern: () => null,
  };
  Object.defineProperty(target, "font", {
    get: () => font,
    set: (value: string) => { font = value; },
  });
  return new Proxy(target, {
    get(object, property) {
      if (property in object) {
        const value = Reflect.get(object, property);
        return typeof value === "function" ? value.bind(object) : value;
      }
      if (typeof property === "string" && property in state) return state[property];
      return () => undefined;
    },
    set(object, property, value) {
      if (property in object) return Reflect.set(object, property, value);
      if (typeof property === "string") state[property] = value;
      else Reflect.set(object, property, value);
      return true;
    },
  }) as unknown as CanvasRenderingContext2D;
};

beforeEach(() => {
  configureFabric();
  Object.defineProperty(document, "fonts", {
    configurable: true,
    value: { load: async () => [], check: () => true },
  });
  vi.spyOn(HTMLCanvasElement.prototype, "getContext").mockImplementation(function (this: HTMLCanvasElement) {
    return makeContext(this);
  });
});

afterEach(() => {
  vi.restoreAllMocks();
  Reflect.deleteProperty(document, "fonts");
});


const kernGlyphs = (pairs: readonly string[], amount = 0.2) =>
  vi.spyOn(fabric.FabricText.prototype, "_measureChar").mockImplementation((char, style, previous) => {
    const base = style.fontSize * 0.5;
    const kern = previous && pairs.includes(previous + char) ? style.fontSize * amount : 0;
    return { width: base, kernedWidth: base - kern };
  });

const makeAutoText = (text: string, options: Record<string, unknown> = {}) => new TextboxExt(text, {
  ...OBJECT_DEFAULTS_TEXT,
  fontSize: 20,
  labelDeskAutoWidth: true,
  splitByGrapheme: true,
  left: 100,
  top: 50,
  ...options,
});

describe("horizontal auto width", () => {
  it("tightens to the longest authored line, keeps spaces and never wraps at label width", () => {
    const box = makeAutoText("ab cd\nefg");
    expect(box.width).toBeCloseTo(50, 6);
    expect(box.textLines).toEqual(["ab cd", "efg"]);
    expect(box.height).toBeGreaterThan(20);
    // Internal spaces count; even a narrow label is ignored.
    box.set("text", "a  b");
    expect(box.width).toBeCloseTo(40, 6);
    expect(box.textLines).toEqual(["a  b"]);
    // Deleting tightens the frame again.
    box.set("text", "a");
    expect(box.width).toBeCloseTo(10, 6);
  });

  it("keeps the aligned horizontal edge and chosen vertical fixed point while dimensions change", () => {
    for (const align of ["left", "center", "right"] as const) {
      for (const originY of ["top", "center", "bottom"] as const) {
        const box = makeAutoText("abcd", { textAlign: align, originX: "center", originY });
        const anchorX = align === "center" ? "center" : align === "left" ? "left" : "right";
        const before = box.getPositionByOrigin(anchorX, originY);
        box.set("text", "abcdefgh\nab");
        const after = box.getPositionByOrigin(anchorX, originY);
        expect(after.x, `${align}/${originY} x`).toBeCloseTo(before.x, 8);
        expect(after.y, `${align}/${originY} y`).toBeCloseTo(before.y, 8);
        expect(box.width).toBeCloseTo(80, 6);
        expect(box.textLines).toEqual(["abcdefgh", "ab"]);
      }
    }
  });

  it("keeps rotation, scale and authored style while the box grows and shrinks", () => {
    const box = makeAutoText("abc", {
      textAlign: "left", originX: "center", originY: "top",
      left: 120, top: 40, angle: 28, scaleX: 1.4, scaleY: 0.8,
      charSpacing: 120, styles: { 0: { 2: { fill: "red", fontSize: 30 } } },
    });
    const before = box.getPositionByOrigin("left", "top");
    box.set("text", "abcdefgh");
    const after = box.getPositionByOrigin("left", "top");
    expect(after.x).toBeCloseTo(before.x, 7);
    expect(after.y).toBeCloseTo(before.y, 7);
    expect(box.angle).toBe(28);
    expect([box.scaleX, box.scaleY]).toEqual([1.4, 0.8]);
    expect(box.charSpacing).toBe(120);
    expect(box.styles[0][2].fontSize).toBe(30);
  });

  it("toggles to fixed width without fitting to the label, wraps by grapheme, and re-enables by content", () => {
    const box = makeAutoText("ab cd", { textAlign: "left", originX: "center", originY: "center", fontAutoSize: true });
    expect(box.fontAutoSize).toBe(false);
    const fixedWidth = box.width;
    expect(box.setAutoWidth(false)).toBe(true);
    expect(box.labelDeskAutoWidth).toBe(false);
    expect(box.width).toBe(fixedWidth);
    expect(box.splitByGrapheme).toBe(true);
    const anchor = box.getPositionByOrigin("left", "center");
    // A long unbroken line wraps at the fixed width by grapheme, growing height only.
    box.set("text", "ABCDEFGHIJKLMN");
    expect(box.width).toBe(fixedWidth);
    expect(box.textLines.length).toBeGreaterThan(1);
    expect(box.getPositionByOrigin("left", "center").x).toBeCloseTo(anchor.x, 8);
    expect(box.getPositionByOrigin("left", "center").y).toBeCloseTo(anchor.y, 8);
    // Manual newlines stay and re-enabling expands to the longest authored line.
    box.set("text", "AB\nCDEF");
    const editedSize = box.fontSize;
    expect(box.setAutoWidth(true)).toBe(true);
    expect(box.labelDeskAutoWidth).toBe(true);
    expect(box.textLines).toEqual(["AB", "CDEF"]);
    expect(box.width).toBeCloseTo(40, 6);
    expect(box.fontSize).toBe(editedSize);
    expect(box.fontAutoSize).toBe(false);
  });

  it("clears auto-shrink when auto width is re-enabled without changing font size", () => {
    const box = new TextboxExt("long text", {
      ...OBJECT_DEFAULTS_TEXT, fontSize: 20, width: 30, labelDeskAutoWidth: false,
      splitByGrapheme: true, fontAutoSize: true, textAlign: "center", originY: "center",
    });
    box.setAutoWidth(true);
    expect(box.labelDeskAutoWidth).toBe(true);
    expect(box.fontAutoSize).toBe(false);
    expect(box.fontSize).toBe(20);
  });

  it("serializes the mode only when known, preserves legacy widths and round-trips layout", () => {
    const legacy = new TextboxExt("ab cd", {
      ...OBJECT_DEFAULTS_TEXT, fontSize: 20, width: 160, textAlign: "left",
    });
    expect(legacy.width).toBe(160);
    expect(legacy.labelDeskAutoWidth).toBeUndefined();
    expect(legacy.toObject()).not.toHaveProperty("labelDeskAutoWidth");

    const auto = makeAutoText("ab cd\nefg", { textAlign: "left", originY: "top", left: 120, top: 40 });
    const saved = auto.toObject();
    expect(saved.labelDeskAutoWidth).toBe(true);
    const options = (value: object) => {
      const copy = { ...(value as Record<string, unknown>) };
      delete copy.type;
      delete copy.version;
      return copy;
    };
    const savedText = (saved as unknown as { text: string }).text;
    const reopened = new TextboxExt(savedText, options(saved));
    expect(reopened.labelDeskAutoWidth).toBe(true);
    expect(reopened.width).toBeCloseTo(auto.width, 6);
    expect(reopened.height).toBeCloseTo(auto.height, 6);
    expect(reopened.left).toBeCloseTo(auto.left, 6);
    expect(reopened.top).toBeCloseTo(auto.top, 6);

    auto.setAutoWidth(false);
    expect(auto.toObject().labelDeskAutoWidth).toBe(false);
    const fixed = new TextboxExt(auto.text, options(auto.toObject()));
    expect(fixed.labelDeskAutoWidth).toBe(false);
    expect(fixed.width).toBeCloseTo(auto.width, 6);
  });


  it("keeps a kerned and spaced line whole and keeps the frame width when fixed width returns", () => {
    const glyphs = kernGlyphs(["PA", "AS"]);
    try {
      const box = makeAutoText("LOT 26 PASS", { textAlign: "left", originX: "center", originY: "top" });
      expect(box.textLines).toEqual(["LOT 26 PASS"]);
      expect(box.width).toBeCloseTo(102, 6);
      const anchor = box.getPositionByOrigin("left", "top");

      // Letter spacing counts inside the authored line and never causes a wrap.
      box.set("charSpacing", 500);
      expect(box.textLines).toEqual(["LOT 26 PASS"]);
      expect(box.width).toBeCloseTo(202, 6);
      box.set("charSpacing", 0);
      expect(box.width).toBeCloseTo(102, 6);

      // Closing auto width keeps the frame and the authored line unchanged.
      expect(box.setAutoWidth(false)).toBe(true);
      expect(box.labelDeskAutoWidth).toBe(false);
      expect(box.textLines).toEqual(["LOT 26 PASS"]);
      expect(box.width).toBeCloseTo(102, 6);
      expect(box.getPositionByOrigin("left", "top").x).toBeCloseTo(anchor.x, 7);
      expect(box.getPositionByOrigin("left", "top").y).toBeCloseTo(anchor.y, 7);

      // Long content in the fixed frame still wraps by grapheme without widening.
      box.set("text", "LOT 26 PASS LOT 26 PASS");
      expect(box.width).toBeCloseTo(102, 6);
      expect(box.textLines.length).toBeGreaterThan(1);
      expect(box.textLines.join("")).toBe("LOT 26 PASS LOT 26 PASS");
      expect(box.getPositionByOrigin("left", "top").x).toBeCloseTo(anchor.x, 7);
      expect(box.getPositionByOrigin("left", "top").y).toBeCloseTo(anchor.y, 7);
      box.set("text", "LOT 26 PASS");
      expect(box.textLines).toEqual(["LOT 26 PASS"]);
      expect(box.width).toBeCloseTo(102, 6);

      expect(box.setAutoWidth(true)).toBe(true);
      expect(box.textLines).toEqual(["LOT 26 PASS"]);
      expect(box.width).toBeCloseTo(102, 6);
      expect(box.getPositionByOrigin("left", "top").x).toBeCloseTo(anchor.x, 7);
      expect(box.getPositionByOrigin("left", "top").y).toBeCloseTo(anchor.y, 7);
    } finally {
      glyphs.mockRestore();
    }
  });

  it("keeps a rotated three-line CSV field at exactly three tight manual lines", () => {
    const glyphs = kernGlyphs(["PA", "AS"]);
    try {
      const fontSize = pixelsForPoints(14, 8);
      const box = new TextboxExt("", {
        ...OBJECT_DEFAULTS_TEXT, fontSize, labelDeskAutoWidth: true, splitByGrapheme: true,
        textAlign: "left", originX: "center", originY: "top", left: 200, top: 96,
        angle: 20, width: 100, strokeWidth: 0,
      });
      appendColumnField(box, "批次说明");
      const bindings = box.labelDeskCsvBindings;
      const anchor = box.getPositionByOrigin("left", "top");
      const cell = "质检合格\nLOT 26 PASS\n货位 A03";
      const evaluated = printContent(box, box.text, { 批次说明: cell }, capturePrintTime(), 0, undefined, undefined);
      expect(evaluated).toBe(cell);

      box.set({ text: evaluated });
      expect(box.textLines).toEqual(["质检合格", "LOT 26 PASS", "货位 A03"]);
      const precision = 10 ** fabric.config.NUM_FRACTION_DIGITS;
      const expected = Math.max(box.cursorWidth || 2,
        Math.ceil((5.1 * fontSize) * precision - 1e-9) / precision);
      expect(box.width).toBeCloseTo(expected, 6);
      expect(box.labelDeskCsvBindings).toEqual(bindings);
      expect(box.angle).toBe(20);
      expect(box.fontSize).toBe(fontSize);
      expect(box.textAlign).toBe("left");
      expect(box.originY).toBe("top");
      expect(box.getPositionByOrigin("left", "top").x).toBeCloseTo(anchor.x, 7);
      expect(box.getPositionByOrigin("left", "top").y).toBeCloseTo(anchor.y, 7);
      expect((box.toObject() as unknown as { text: string }).text).toBe(cell);
    } finally {
      glyphs.mockRestore();
    }
  });

  it("switches to fixed width on a real side-handle drag and restores an untouched press", () => {
    const box = makeAutoText("ab cd", { textAlign: "left", originX: "center", originY: "top" });
    const originalWidth = box.width;
    const restore = box.beginWidthDrag();
    expect(restore).toBeDefined();
    expect(box.labelDeskAutoWidth).toBe(false);
    expect(box.splitByGrapheme).toBe(true);
    restore!();
    expect(box.labelDeskAutoWidth).toBe(true);
    expect(box.width).toBeCloseTo(originalWidth, 6);
    // A real width change updates grapheme wrapping after the mode switch.
    box.beginWidthDrag();
    box.set("width", 25);
    expect(box.labelDeskAutoWidth).toBe(false);
    expect(box.width).toBe(25);
    expect(box.textLines.length).toBeGreaterThan(1);
    // The corner-scaling path does not touch the mode.
    const corner = makeAutoText("scale me");
    expect(corner.labelDeskAutoWidth).toBe(true);
    corner.set({ scaleX: 1.5, scaleY: 1.5 });
    expect(corner.labelDeskAutoWidth).toBe(true);
  });

  it("keeps an explicit fixed frame narrower than a wide grapheme and keeps its cache room", () => {
    const glyphs = vi.spyOn(fabric.FabricText.prototype, "_measureChar").mockImplementation((char, style) => {
      const width = char === "字" ? style.fontSize : style.fontSize * 0.2;
      return { width, kernedWidth: width };
    });
    try {
      const box = new TextboxExt("I", {
        ...OBJECT_DEFAULTS_TEXT, fontSize: 16, width: 4, labelDeskAutoWidth: false,
        splitByGrapheme: true, textAlign: "left", left: 80, top: 40,
      });
      const anchor = box.getPositionByOrigin("left", "center");
      expect(box.width).toBeCloseTo(4, 6);
      expect(box.textLines).toEqual(["I"]);

      box.set("text", "字");
      expect(box.labelDeskAutoWidth).toBe(false);
      expect(box.width).toBeCloseTo(4, 6);
      expect(box.textLines).toEqual(["字"]);
      expect(box.getPositionByOrigin("left", "center").x).toBeCloseTo(anchor.x, 8);
      expect(box.getPositionByOrigin("left", "center").y).toBeCloseTo(anchor.y, 8);
      const oneLineHeight = box.height;
      const lineWidth = box.getLineWidth(0);
      expect(lineWidth).toBeGreaterThan(box.width);
      const dims = (box as unknown as {
        _getCacheCanvasDimensions(): { width: number };
      })._getCacheCanvasDimensions();
      expect(dims.width).toBeGreaterThanOrEqual(2 * lineWidth + box.width);

      box.set("text", "字字");
      expect(box.width).toBeCloseTo(4, 6);
      expect(box.textLines).toEqual(["字", "字"]);
      expect(box.height).toBeGreaterThan(oneLineHeight);
      expect(box.getPositionByOrigin("left", "center").x).toBeCloseTo(anchor.x, 8);
      expect(box.getPositionByOrigin("left", "center").y).toBeCloseTo(anchor.y, 8);

      const saved = box.toObject();
      const options = { ...(saved as unknown as Record<string, unknown>) };
      delete options.type;
      delete options.version;
      const reopened = new TextboxExt((saved as unknown as { text: string }).text, options);
      expect(reopened.labelDeskAutoWidth).toBe(false);
      expect(reopened.width).toBeCloseTo(4, 6);
      expect(reopened.textLines).toEqual(["字", "字"]);

      box.set("text", "I");
      expect(box.width).toBeCloseTo(4, 6);
      expect(box.textLines).toEqual(["I"]);
      expect(box.height).toBeCloseTo(oneLineHeight, 6);

      const auto = makeAutoText("字", { fontSize: 16 });
      expect(auto.width).toBeCloseTo(16, 6);
      expect(auto.textLines).toEqual(["字"]);
    } finally {
      glyphs.mockRestore();
    }
  });

  it("scales fixed-frame overflow cache room by the actual draw zoom for an enlarged narrow frame", () => {
    type CacheDims = { width: number; height: number; x: number; y: number; zoomX: number; zoomY: number };
    const fontSize = pixelsForPoints(18, 8);
    const frame = pixelsForMillimetres(1.1, 8);
    const glyphs = vi.spyOn(fabric.FabricText.prototype, "_measureChar").mockImplementation((char, style) => {
      const width = char === "字" ? style.fontSize : style.fontSize * 0.1;
      return { width, kernedWidth: width };
    });
    const canvas = new fabric.StaticCanvas(undefined, {
      width: 400, height: 240, enableRetinaScaling: false, renderOnAddRemove: false,
    });
    try {
      canvas.setZoom(1.5);
      const box = new TextboxExt("I", {
        ...OBJECT_DEFAULTS_TEXT, fontSize, width: frame, labelDeskAutoWidth: false,
        splitByGrapheme: true, textAlign: "left", originX: "left", originY: "top",
        left: 120, top: 80, scaleX: 3, scaleY: 3,
      });
      canvas.add(box);
      const cacheDims = (target: TextboxExt): CacheDims =>
        (target as unknown as { _getCacheCanvasDimensions(): CacheDims })._getCacheCanvasDimensions();
      const baseCacheDims = (target: TextboxExt): CacheDims =>
        (fabric.Textbox.prototype as unknown as {
          _getCacheCanvasDimensions(this: TextboxExt): CacheDims;
        })._getCacheCanvasDimensions.call(target);

      box.set("text", "字");
      expect(box.labelDeskAutoWidth).toBe(false);
      expect(box.width).toBeCloseTo(frame, 6);
      expect(box.textLines).toEqual(["字"]);
      const lineWidth = box.getLineWidth(0);
      expect(lineWidth).toBeGreaterThan(box.width);
      const overflow = lineWidth - box.width;
      const dims = cacheDims(box);
      const base = baseCacheDims(box);
      expect(dims.zoomX).toBeCloseTo(4.5, 6);
      expect(dims.width).toBe(base.width + 2 * Math.ceil(overflow * dims.zoomX));
      // The centered cache covers the overflowing ink on the aligned side.
      expect(dims.width / dims.zoomX / 2).toBeGreaterThanOrEqual(lineWidth - box.width / 2);
      // Keep the center mapping and Fabric's scaling datums untouched.
      expect(dims.x).toBeCloseTo(base.x, 8);
      expect(dims.y).toBeCloseTo(base.y, 8);
      expect(dims.zoomX).toBeCloseTo(base.zoomX, 8);
      expect(dims.zoomY).toBeCloseTo(base.zoomY, 8);
      expect(dims.height).toBeCloseTo(base.height, 8);

      box.set("text", "I");
      expect(box.labelDeskAutoWidth).toBe(false);
      expect(box.width).toBeCloseTo(frame, 6);
      expect(box.textLines).toEqual(["I"]);
      expect(box.getLineWidth(0)).toBeLessThanOrEqual(box.width);
      const fitted = cacheDims(box);
      const fittedBase = baseCacheDims(box);
      expect(fitted.width).toBe(fittedBase.width);
      expect(fitted.x).toBeCloseTo(fittedBase.x, 8);
      expect(fitted.y).toBeCloseTo(fittedBase.y, 8);
      expect(fitted.zoomX).toBeCloseTo(fittedBase.zoomX, 8);
      expect(fitted.zoomY).toBeCloseTo(fittedBase.zoomY, 8);
      expect(fitted.height).toBeCloseTo(fittedBase.height, 8);
    } finally {
      canvas.destroy();
      glyphs.mockRestore();
    }
  });

  it("wraps mixed fixed-width grapheme text at the real frame width without letting a wide glyph widen other lines", () => {
    const fontSize = pixelsForPoints(8.5, 8);
    const frame = pixelsForMillimetres(1.1, 8);
    const glyphs = vi.spyOn(fabric.FabricText.prototype, "_measureChar").mockImplementation((char, style) => {
      const width = char === "字" ? style.fontSize * 0.875
        : char === "I" ? style.fontSize * 0.25
          : style.fontSize * 0.5;
      return { width, kernedWidth: width };
    });
    try {
      const box = new TextboxExt("I", {
        ...OBJECT_DEFAULTS_TEXT, fontSize, width: frame, labelDeskAutoWidth: false,
        splitByGrapheme: true, textAlign: "left", originX: "center", originY: "center",
        left: 120, top: 80,
      });
      const anchor = box.getPositionByOrigin("left", "center");
      expect(box.width).toBeCloseTo(frame, 6);
      expect(box.textLines).toEqual(["I"]);

      box.set("text", "字");
      expect(box.width).toBeCloseTo(frame, 6);
      expect(box.textLines).toEqual(["字"]);
      const oneLineHeight = box.height;
      box.set("text", "字字");
      expect(box.width).toBeCloseTo(frame, 6);
      expect(box.textLines).toEqual(["字", "字"]);
      const twoLineHeight = box.height;
      box.set("text", "I");
      expect(box.width).toBeCloseTo(frame, 6);
      expect(box.textLines).toEqual(["I"]);
      expect(box.height).toBeCloseTo(oneLineHeight, 6);

      box.set("text", "字\nI\nI");
      const manualHeight = box.height;
      expect(box.textLines).toEqual(["字", "I", "I"]);
      expect(manualHeight).toBeCloseTo(twoLineHeight + (twoLineHeight - oneLineHeight), 6);
      box.set("text", "字\nII");
      expect(box.width).toBeCloseTo(frame, 6);
      expect(box.textLines).toEqual(["字", "I", "I"]);
      expect(box.height).toBeCloseTo(manualHeight, 6);
      expect(box.getPositionByOrigin("left", "center").x).toBeCloseTo(anchor.x, 7);
      expect(box.getPositionByOrigin("left", "center").y).toBeCloseTo(anchor.y, 7);

      box.set("text", "字II");
      expect(box.width).toBeCloseTo(frame, 6);
      expect(box.textLines).toEqual(["字", "I", "I"]);
      expect(box.height).toBeCloseTo(manualHeight, 6);
      const saved = box.toObject() as unknown as Record<string, unknown>;
      expect(saved).toMatchObject({ text: "字II", labelDeskAutoWidth: false });
      expect(saved.width).toBeCloseTo(frame, 6);
    } finally {
      glyphs.mockRestore();
    }
  });

  it("shrinks a single wide glyph in a fixed frame only when auto shrink is enabled", () => {
    const fontSize = pixelsForPoints(8.5, 8);
    const frame = pixelsForMillimetres(1.1, 8);
    const glyphs = vi.spyOn(fabric.FabricText.prototype, "_measureChar").mockImplementation((char, style) => {
      const width = char === "字" ? style.fontSize * 0.875
        : char === "I" ? style.fontSize * 0.25
          : style.fontSize * 0.5;
      return { width, kernedWidth: width };
    });
    try {
      const shrink = new TextboxExt("I", {
        ...OBJECT_DEFAULTS_TEXT, fontSize, width: frame, labelDeskAutoWidth: false,
        splitByGrapheme: true, fontAutoSize: true, textAlign: "left",
        originX: "center", originY: "center", left: 120, top: 80,
      });
      // One wide glyph exceeds the fixed frame even though it occupies one line.
      shrink.set("text", "字");
      shrink.shrinkText(frame);
      expect(shrink.fontAutoSize).toBe(true);
      expect(shrink.labelDeskAutoWidth).toBe(false);
      expect(shrink.width).toBeCloseTo(frame, 6);
      expect(shrink.textLines).toEqual(["字"]);
      expect(shrink.fontSize).toBeLessThan(fontSize);
      expect(shrink.fontSize).toBeGreaterThanOrEqual(2);
      expect(shrink.getLineWidth(0)).toBeLessThanOrEqual(frame + 1e-6);

      const saved = shrink.toObject() as unknown as Record<string, unknown>;
      expect(saved).toMatchObject({ text: "字", labelDeskAutoWidth: false, fontAutoSize: true });
      const options = { ...saved };
      delete options.type;
      delete options.version;
      const reopened = new TextboxExt(String(saved.text), options);
      expect(reopened.labelDeskAutoWidth).toBe(false);
      expect(reopened.fontAutoSize).toBe(true);
      expect(reopened.width).toBeCloseTo(frame, 6);
      expect(reopened.fontSize).toBeCloseTo(shrink.fontSize, 6);
      expect(reopened.textLines).toEqual(["字"]);

      // The same overflowing text must keep the authored size when the switch is off.
      const fixed = new TextboxExt("I", {
        ...OBJECT_DEFAULTS_TEXT, fontSize, width: frame, labelDeskAutoWidth: false,
        splitByGrapheme: true, fontAutoSize: false, textAlign: "left",
        originX: "center", originY: "center", left: 120, top: 80,
      });
      fixed.set("text", "字");
      expect(fixed.fontAutoSize).toBe(false);
      expect(fixed.fontSize).toBe(fontSize);
      expect(fixed.width).toBeCloseTo(frame, 6);
      expect(fixed.textLines).toEqual(["字"]);
      expect(fixed.getLineWidth(0)).toBeGreaterThan(frame);
    } finally {
      glyphs.mockRestore();
    }
  });

  it("renders fixed-frame overflowing glyphs through Fabric's offscreen gate but skips ordinary offscreen text", () => {
    const fontSize = pixelsForPoints(8.5, 8);
    const frame = pixelsForMillimetres(1.1, 8);
    const glyphs = vi.spyOn(fabric.FabricText.prototype, "_measureChar").mockImplementation((char, style) => {
      const width = char === "字" ? style.fontSize * 0.875
        : char === "I" ? style.fontSize * 0.25
          : style.fontSize * 0.5;
      return { width, kernedWidth: width };
    });
    const canvas = new fabric.StaticCanvas(undefined, {
      width: 400, height: 240, enableRetinaScaling: false, renderOnAddRemove: false,
    });
    try {
      expect(canvas.skipOffscreen).toBe(true);
      const options = {
        ...OBJECT_DEFAULTS_TEXT, fontSize, width: frame, labelDeskAutoWidth: false,
        splitByGrapheme: true, textAlign: "left" as const, left: -6.4, top: 120,
      };
      const overflowing = new TextboxExt("I", options);
      overflowing.set("text", "字");
      const fitted = new TextboxExt("I", { ...options, top: 60 });
      for (const box of [overflowing, fitted]) {
        box.setCoords();
        // The authored frame is completely left of the label-size preview
        // canvas; only the overflowing glyph ink crosses onto the paper.
        expect(box.getCoords().every(point => point.x < canvas.vptCoords.tl.x)).toBe(true);
      }
      expect(overflowing.getLineWidth(0)).toBeGreaterThan(overflowing.width);
      expect(fitted.getLineWidth(0)).toBeLessThanOrEqual(fitted.width);

      const overflowDraw = vi.spyOn(overflowing, "drawObject");
      const fittedDraw = vi.spyOn(fitted, "drawObject");
      canvas.add(overflowing, fitted);
      canvas.renderAll();

      expect(overflowDraw).toHaveBeenCalled();
      expect(fittedDraw).not.toHaveBeenCalled();
    } finally {
      canvas.destroy();
      glyphs.mockRestore();
    }
  });

  it("keeps vertical auto shrink through serialization and clears it on auto-width horizontal return", () => {
    const vertical = new TextboxExt("ID:", {
      ...OBJECT_DEFAULTS_TEXT, fontSize: 16, labelDeskAutoWidth: true, splitByGrapheme: true,
      labelDeskColumnHeight: 48, labelDeskHorizontalWidth: 32, fontAutoSize: true,
    });
    expect(vertical.verticalText).toBe(true);
    expect(vertical.fontAutoSize).toBe(true);
    expect(vertical.labelDeskAutoWidth).toBe(true);
    const saved = vertical.toObject() as unknown as Record<string, unknown>;
    expect(saved).toMatchObject({
      fontAutoSize: true, labelDeskAutoWidth: true, labelDeskColumnHeight: 48,
    });
    const options = { ...saved };
    delete options.type;
    delete options.version;
    const reopened = new TextboxExt(String(saved.text), options);
    expect(reopened.verticalText).toBe(true);
    expect(reopened.fontAutoSize).toBe(true);
    expect(reopened.labelDeskAutoWidth).toBe(true);
    expect(reopened.labelDeskColumnHeight).toBeCloseTo(48, 6);
    expect(reopened.height).toBeCloseTo(48, 6);

    reopened.setVerticalText(false);
    expect(reopened.verticalText).toBe(false);
    expect(reopened.labelDeskAutoWidth).toBe(true);
    expect(reopened.fontAutoSize).toBe(false);
    expect((reopened.toObject() as unknown as { fontAutoSize?: boolean }).fontAutoSize).toBe(false);

    const fixed = new TextboxExt("ID:", {
      ...OBJECT_DEFAULTS_TEXT, fontSize: 16, width: 40, labelDeskAutoWidth: false,
      splitByGrapheme: true, fontAutoSize: true,
    });
    expect(fixed.fontAutoSize).toBe(true);
    const fixedSaved = fixed.toObject() as unknown as Record<string, unknown>;
    const fixedOptions = { ...fixedSaved };
    delete fixedOptions.type;
    delete fixedOptions.version;
    const fixedReopened = new TextboxExt(String(fixedSaved.text), fixedOptions);
    expect(fixedReopened.verticalText).toBe(false);
    expect(fixedReopened.fontAutoSize).toBe(true);
    expect(fixedReopened.labelDeskAutoWidth).toBe(false);
  });

  it("supports legacy textbox auto width without rewriting untracked legacy records", () => {
    const legacy = new TouchTextbox("one two", {
      ...OBJECT_DEFAULTS_TEXT, fontSize: 20, width: 180, textAlign: "left",
    });
    expect(legacy.width).toBe(180);
    expect(legacy.labelDeskAutoWidth).toBeUndefined();
    expect(legacy.toObject()).not.toHaveProperty("labelDeskAutoWidth");
    expect(legacy.setAutoWidth(true)).toBe(true);
    expect(legacy.labelDeskAutoWidth).toBe(true);
    expect(legacy.width).toBeCloseTo(70, 6);
    expect((legacy.toObject() as unknown as { labelDeskAutoWidth?: boolean }).labelDeskAutoWidth).toBe(true);
  });
});

describe("vertical auto height", () => {
  it.each(["top", "center", "bottom"] as const)("holds the %s anchor after moves and size edits", originY => {
    const box = makeAutoText("财务部", { originY, angle: 30, scaleY: 1.5, textAlign: "left" });
    box.setVerticalText(true);
    expect(box.height).toBe(60);
    expect(box.autoHeight).toBe(true);
    box.set({ left: 77, top: 35 });
    const at = box.getPositionByOrigin("center", originY);
    box.set("text", "财务部档案");
    expect(box.height).toBe(100);
    expect(box.textLines).toEqual(["财务部档案"]);
    box.set("text", "设备\n\n维修中");
    expect(box.textLines).toEqual(["设备", "", "维修中"]);
    expect(box.height).toBe(60);
    box.set("charSpacing", 100);
    expect(box.height).toBe(64);
    const width = box.width;
    box.set("lineHeight", 1.5);
    expect(box.width).toBeGreaterThan(width);
    expect(box.height).toBe(64);
    box.set({ fontSize: 15, fontFamily: "Georgia" });
    expect(box.height).toBe(48);
    box.set("text", "财务");
    expect(box.height).toBe(31.5);
    expect(box.getPositionByOrigin("center", originY).distanceFrom(at)).toBeCloseTo(0, 7);
    expect(box).toMatchObject({ angle: 30, scaleY: 1.5, left: 77, top: 35, fontAutoSize: false });
  });

  it("measures styled graphemes and hard breaks, preserves caret positions and clears shrink on release", async () => {
    const box = makeAutoText("A😀B\n字\n", { styles: { 0: { 1: { fontSize: 30, fill: "red" } } },
      charSpacing: 50, textAlign: "right" });
    box.setVerticalText(true);
    expect(box.textLines).toEqual(["A😀B", "字", ""]);
    expect(box.height).toBe(72);
    expect(box._getLineLeftOffset(1)).toBe(52);
    expect(box.get2DCursorLocation(3)).toEqual({ lineIndex: 0, charIndex: 3 });
    expect(box.get2DCursorLocation(4)).toEqual({ lineIndex: 1, charIndex: 0 });
    expect(box.getValueOfPropertyAt(0, 1, "fill")).toBe("red");
    const before = box.toObject();
    const copy = await box.clone();
    expect(copy.toObject()).toEqual(before);
    copy.setAutoHeight(false);
    expect(copy.textLines).toEqual(box.textLines);
    expect(copy.height).toBe(72);
    copy.set({ labelDeskColumnHeight: 51, fontAutoSize: true });
    expect(copy.textLines).toEqual(["A😀", "B", "字", ""]);
    expect(copy.get2DCursorLocation(2)).toEqual({ lineIndex: 1, charIndex: 0 });
    copy.setAutoHeight(true);
    expect(copy.toObject()).toEqual(before);
    expect(copy.fontAutoSize).toBe(false);
  });

  it("keeps the two fixed frames and their shrink choices separate on switches and reopen", async () => {
    const box = makeAutoText("ABCD", { scaleX: 1.25, scaleY: 1.5 });
    box.setAutoWidth(false);
    box.set("fontAutoSize", true);
    const width = box.width;
    box.setVerticalText(true);
    expect(box.autoHeight).toBe(true);
    expect(box.fontAutoSize).toBe(false);
    box.setAutoHeight(false);
    box.set("labelDeskColumnHeight", 41);
    expect(box.textLines).toEqual(["AB", "CD"]);
    box.setVerticalText(false);
    expect(box.labelDeskAutoWidth).toBe(false);
    expect(box.width).toBe(width);
    expect(box.fontAutoSize).toBe(true);
    const reopened = await box.clone();
    reopened.setVerticalText(true);
    expect(reopened.autoHeight).toBe(false);
    expect(reopened.height * reopened.scaleY).toBe(61.5);
    expect(reopened.fontAutoSize).toBe(false);
    reopened.setAutoHeight(true);
    reopened.setVerticalText(false);
    expect(reopened.width).toBe(width);
    expect(reopened.fontAutoSize).toBe(true);
    expect(reopened.toObject()).not.toHaveProperty("labelDeskSavedColumnHeight");
  });
});
