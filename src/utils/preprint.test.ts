import { describe, expect, it } from "vitest";
import { ExportedLabelTemplateSchema, StoredLabelTemplateSchema, type LabelProps } from "$/types";
import { FileUtils } from "./file_utils";
import { bodyPixels, inspectPng, matchesPaper, paperRadius, plainPaper, PNG_PREFIX, stockDimensions,
  unfoldedSize, validCableSize, type Preprint } from "./preprint";
import { isPaperFile, portableLabel, readPortableLabel } from "./paper_file";
import { freshBlankLabelFromRoll, rotateFlipLabelProps, rollSize } from "./label_geometry";
import { paperRelation, visiblePaperRects } from "./paper_scope";
import { targetPaper, readOutputDevice, outputPlan, checkBlankMargins } from "./print_resolution";
import { MAX_IMAGE_FILE_BYTES } from "./import_safety";

// Two solid 8 x 6 test rasters. No external artwork or filesystem dependency.
const first = "iVBORw0KGgoAAAANSUhEUgAAAAgAAAAGCAYAAAD+Bd/7AAAAIklEQVR4AWPk8Un6z4AHMDEQAEwMBAATAwHAxEAAMDEQAABUyQHFbgcJ3QAAAABJRU5ErkJggg==";
const second = "iVBORw0KGgoAAAANSUhEUgAAAAgAAAAGCAYAAAD+Bd/7AAAAIklEQVR4AWOs8Un6z4AHMDEQAEwMBAATAwHAxEAAMDEQAACq+QI1wmJSTAAAAABJRU5ErkJggg==";
const bytes = () => Uint8Array.from(atob(first), c => c.charCodeAt(0));
const paper: Preprint = {
  ...inspectPng(bytes()), name: "A", source: "test.png", material: "demo", version: 1,
  widthMm: 32, heightMm: 24, cornerRadiusMm: 3.5, edge: "manual", shape: "rounded_rect",
};
const sheet = { format: "niimdesk-paper", version: 1, paper, png: PNG_PREFIX + first };

describe("preprinted stock", () => {
  it("keeps the original in the file and out of the editable objects and preferences", () => {
    const tpl = readPortableLabel(sheet);
    expect(isPaperFile(sheet)).toBe(true);
    expect(tpl.canvas.objects).toEqual([]);
    expect(tpl.title).toBe("A · demo");
    expect(tpl.label.size).toEqual({ width: 256, height: 192 });
    expect(tpl.label.preprint).toEqual(paper);
    expect(JSON.stringify(tpl.label)).not.toContain(first);
    expect(plainPaper(tpl.label)).not.toHaveProperty("preprint");
    expect(freshBlankLabelFromRoll(tpl.label)).not.toHaveProperty("preprint");
    expect(tpl.preprintPng).toBe(sheet.png);
    const exported = JSON.parse(FileUtils.serializeLabelTemplate({ ...tpl, id: "local" }).json);
    expect(exported).not.toHaveProperty("label");
    expect(exported).not.toHaveProperty("canvas");
    expect(exported.document).not.toHaveProperty("id");
    expect(readPortableLabel(exported)).toEqual(tpl);
    expect(readPortableLabel(JSON.parse(JSON.stringify(portableLabel(tpl))))).toEqual(tpl);
    expect(StoredLabelTemplateSchema.parse(tpl)).toEqual(tpl);
  });

  it("keeps legacy labels in their original JSON format and refuses image-less trial sheets", () => {
    const plain = { label: { size: { width: 64, height: 48 }, printDirection: "top", dpmm: 8 },
      canvas: { version: "7", objects: [] } };
    const tpl = readPortableLabel(plain);
    expect(portableLabel(tpl)).toEqual(StoredLabelTemplateSchema.parse(plain));
    expect(portableLabel(tpl)).not.toHaveProperty("format");
    expect(() => readPortableLabel({ ...plain, label: { ...plain.label, trialPaper: "x" } })).toThrow(/legacy/);
    expect(() => readPortableLabel({ ...plain, label: { ...plain.label, trialSheet: true } })).toThrow(/legacy/);
    expect(() => readPortableLabel({ ...plain, format: "niimdesk-future" })).toThrow();
    expect(() => readPortableLabel({ format: "niimdesk-preprinted-label", version: 1, document: plain })).toThrow();
  });

  it("rejects invalid, incompatible or mismatched resources on every storage path", () => {
    const tpl = readPortableLabel(sheet);
    for (const value of [
      { ...sheet, png: "file:///not-an-asset.png" }, { ...sheet, png: PNG_PREFIX + second },
      { ...sheet, png: PNG_PREFIX + first.slice(0, -10) }, { ...sheet, png: undefined },
      { ...sheet, version: 2 }, { ...sheet, canvas: tpl.canvas },
      ...[{ version: 2 }, { cornerRadiusMm: 12 }, { widthMm: 12 }, { widthMm: 0 }, { shape: "circle" },
        { cornerRadiusMm: 0 }, { shape: "rect" }, { pixelWidth: 9 }, { shape: "rect", cornerRadiusMm: -1 },
        { checksum: "00000000" }].map(change => ({ ...sheet, paper: { ...paper, ...change } })),
    ]) expect(() => readPortableLabel(value)).toThrow();
    for (const value of [
      { ...tpl, preprintPng: undefined }, { ...tpl, preprintPng: PNG_PREFIX + second },
      { ...tpl, label: plainPaper(tpl.label) },
      ...[{ dpmm: 11.81 }, { shape: "rect" }, { split: "vertical" }, { mirror: "flip" }, { tailLength: 1 },
        { paperTurns: 1 }, { size: { width: 255, height: 192 } }].map(patch => ({ ...tpl, label: { ...tpl.label, ...patch } })),
    ]) {
      expect(StoredLabelTemplateSchema.safeParse(value).success).toBe(false);
      expect(ExportedLabelTemplateSchema.safeParse(value).success).toBe(false);
    }
  });

  it("uses the original dimensions for fractional-mm output without accumulating design-grid rounding", () => {
    const p = { ...paper, name: "Stock demo", widthMm: 32.16, heightMm: 24.12 };
    const tpl = readPortableLabel({ ...sheet, paper: p });
    expect(tpl.title).toBe("Stock demo");
    expect(tpl.label.size).toEqual({ width: 257, height: 193 });
    expect(targetPaper(tpl.label, 11.81).size).toEqual({ width: 380, height: 285 });
    expect(targetPaper(rotateFlipLabelProps(tpl.label, "cw"), 11.81).size).toEqual({ width: 285, height: 380 });
  });

  it("checks file signature, image limits, PNG chunk lengths, CRC and IEND", () => {
    for (const at of [0, 9, 37, 52, bytes().length - 2]) {
      const corrupt = bytes();
      corrupt[at] ^= 16;
      expect(() => inspectPng(corrupt)).toThrow();
    }
    expect(() => inspectPng(new Uint8Array(MAX_IMAGE_FILE_BYTES + 1))).toThrow(/limits/);
    const size = bytes();
    new DataView(size.buffer).setUint32(16, 20000);
    expect(() => inspectPng(size)).toThrow(/limits/);
    expect(() => inspectPng(bytes().slice(0, -12))).toThrow();
    expect(() => inspectPng(new Uint8Array([...bytes(), 0]))).toThrow();
  });

  it("keeps each radius in mm through turns, scopes and output resolutions, including explicit zero", () => {
    const start = readPortableLabel(sheet).label;
    let turned: LabelProps = start;
    for (let i = 0; i < 4; i++) {
      turned = rotateFlipLabelProps(turned, "cw");
      expect(matchesPaper(turned)).toBe(true);
      expect(turned.preprint).toEqual(paper);
      expect(visiblePaperRects(turned)[0].radius).toBe(28);
      expect(visiblePaperRects(targetPaper(turned, 11.81))[0].radius).toBeCloseTo(3.5 * 11.81);
    }
    expect(turned.size).toEqual(start.size);
    expect(turned.paperTurns).toBeUndefined();
    const square = readPortableLabel({ ...sheet, paper: { ...paper, shape: "rect", cornerRadiusMm: 0 } }).label;
    const inside = [{ x: 5, y: 5 }, { x: 6, y: 5 }, { x: 6, y: 6 }, { x: 5, y: 6 }];
    expect(paperRelation(inside, start)).toBe("outside");
    expect(paperRelation(inside, square)).toBe("inside");
    expect(paperRadius(square)).toBe(0);
    expect(paperRadius(plainPaper(start))).toBe(10);
  });
});

describe("folded cable stock", () => {
  const cable = { fold: "horizontal", foldMm: 12, tailMm: 37, tailSide: "right", printedFold: true };
  const stock = { ...sheet, version: 2, paper: { ...paper, version: 2, cable } };
  const bottom = { ...sheet, version: 3, paper: { ...paper, version: 3,
    cable: { ...cable, tailSide: "bottom", artwork: "body", tailMm: 30 } } };

  it("keeps a native bottom tail independent from the fold across rotation, backup and output", () => {
    const doc = readPortableLabel(bottom);
    let label = doc.label;
    for (const [i, side] of ["bottom", "left", "top", "right"].entries()) {
      const odd = !!(i % 2);
      expect(label.tailPos).toBe(side);
      expect(label.split).toBe(odd ? "vertical" : "horizontal");
      expect(stockDimensions(label.preprint!, label.paperTurns, true)).toBe(odd ? "54 × 32 mm" : "32 × 54 mm");
      expect(rollSize(label)).toEqual({ width: 256, height: 432 });
      expect(matchesPaper(label)).toBe(true);
      const saved = StoredLabelTemplateSchema.parse({ ...doc, label });
      expect(readPortableLabel(JSON.parse(JSON.stringify(portableLabel(saved)))).label).toEqual(label);
      const target = targetPaper(label, 8);
      expect(target.size).toEqual(odd ? { width: 432, height: 256 } : { width: 256, height: 432 });
      expect(targetPaper(target, 8)).toEqual(target);
      expect(visiblePaperRects(target)).toEqual([{
        left: side === "left" ? 240 : 0, top: side === "top" ? 240 : 0, ...label.size, radius: 28,
      }]);
      const hires = targetPaper(label, 11.81);
      expect(hires.size).toEqual(odd ? { width: 637, height: 378 } : { width: 378, height: 637 });
      label = rotateFlipLabelProps(label, "cw");
    }
    expect(label.size).toEqual(doc.label.size);
    expect(label.preprint).toEqual(bottom.paper);
    expect(plainPaper(label).tailPos).toBeUndefined();
  });

  it("checks the PNG against its declared extent, without adding a second tail", () => {
    for (const tailSide of ["right", "bottom"] as const) {
      const right = tailSide === "right";
      const widthMm = right ? 16 : 32, heightMm = right ? 24 : 12;
      const c = { ...bottom.paper.cable, tailSide, tailMm: right ? 16 : 12, foldMm: heightMm / 2, artwork: "unfolded" };
      const stock = { ...bottom, paper: { ...bottom.paper, widthMm, heightMm, cable: c } };
      const doc = readPortableLabel(stock);
      const p = doc.label.preprint!;
      expect(doc.preprintPng).toBe(sheet.png);
      expect(bodyPixels(8, 6, widthMm, heightMm, p.cable)).toEqual(right
        ? { width: 4, height: 6 } : { width: 8, height: 3 });
      expect(doc.label.size).toEqual({ width: widthMm * 8, height: heightMm * 8 });
      expect(targetPaper(doc.label, 8).size).toEqual({ width: 256, height: 192 });
      expect(readPortableLabel(portableLabel(doc))).toEqual(doc);
      expect(() => readPortableLabel({ ...stock, paper: { ...stock.paper, cable: { ...c, artwork: "body" } } })).toThrow();
    }
  });

  it("rejects a missing side or extent, double expansion and incompatible revisions", () => {
    const tpl = readPortableLabel(bottom);
    for (const change of [{ artwork: undefined }, { artwork: "unfolded" }, { artwork: "other" },
      { tailSide: "left" }, { tailSide: "top" }, { tailSide: undefined }, { fold: "vertical" },
      { foldMm: 11 }, { tailMm: 0 }, { tailMm: 0.001 }, { tailMm: 2030 }]) {
      expect(() => readPortableLabel({ ...bottom, paper: { ...bottom.paper, cable: { ...bottom.paper.cable, ...change } } })).toThrow();
    }
    expect(() => readPortableLabel({ ...bottom, version: 2, paper: { ...bottom.paper, version: 2 } })).toThrow();
    expect(() => readPortableLabel({ ...stock, paper: { ...stock.paper, cable: { ...cable, tailSide: "bottom" } } })).toThrow();
    for (const change of [{ tailLength: 240 }, { tailPos: "right" }, { tailPos: undefined },
      { paperTurns: 1 }, { split: "vertical" }, { size: { width: 256, height: 432 } }]) {
      expect(StoredLabelTemplateSchema.safeParse({ ...tpl, label: { ...tpl.label, ...change } }).success).toBe(false);
    }
  });

  it("applies limits to the expanded axis and preserves fractional tails", () => {
    expect(validCableSize(2020, 10, "right", 36)).toBe(false);
    expect(validCableSize(2020, 10, "bottom", 36)).toBe(true);
    expect(validCableSize(10, 2020, "right", 36)).toBe(true);
    expect(validCableSize(10, 2020, "bottom", 36)).toBe(false);
    expect(unfoldedSize(38, 25, "bottom", 30.25)).toEqual({ width: 38, height: 55.25 });
    expect(unfoldedSize(45, 30, "bottom", 40)).toEqual({ width: 45, height: 70 });
    expect(unfoldedSize(45, 30, "right", 50)).toEqual({ width: 95, height: 30 });
  });

  it("stores the body separately, expands once and keeps a single outer corner at every turn", () => {
    const tpl = readPortableLabel(stock);
    expect(readPortableLabel(JSON.parse(JSON.stringify(portableLabel(tpl))))).toEqual(tpl);
    expect(tpl.preprintPng).toBe(sheet.png);
    const start = tpl.label;
    expect(plainPaper(start)).not.toHaveProperty("split");
    expect(plainPaper(start)).not.toHaveProperty("mirror");
    expect(rollSize(start)).toEqual({ width: 552, height: 192 });
    expect(targetPaper({ ...start, preprint: { ...start.preprint!, cable: { ...start.preprint!.cable!, tailMm: 0.25 } } }, 1)
      .size.width).toBe(0);
    let current = start;
    for (const [i, side] of ["right", "bottom", "left", "top"].entries()) {
      expect(matchesPaper(current)).toBe(true);
      expect(current.tailPos).toBe(side);
      expect(current.split).toBe(i % 2 ? "vertical" : "horizontal");
      expect(current.size).toEqual(i % 2 ? { width: 192, height: 256 } : { width: 256, height: 192 });
      expect(current.tailLength ?? 0).toBe(0);
      expect(visiblePaperRects(current)).toHaveLength(1);
      const target = targetPaper(current, 8);
      expect(target.tailLength).toBe(296);
      expect(target.size).toEqual(i % 2 ? { width: 192, height: 552 } : { width: 552, height: 192 });
      expect(visiblePaperRects(target)).toEqual([{
        left: side === "left" ? 296 : 0, top: side === "top" ? 296 : 0, ...current.size, radius: 28,
      }]);
      expect(targetPaper(target, 8)).toEqual(target);
      expect(targetPaper(current, 11.81).tailLength).toBe(437);
      current = rotateFlipLabelProps(current, "cw");
    }
    expect(start.size.width).toBe(256);
    expect(current.size).toEqual(start.size);
  });

  it("rejects forged layout combinations and a repeated tail before opening or saving", () => {
    const tpl = readPortableLabel(stock);
    for (const invalid of [
      { ...stock, version: 1 }, { ...stock, paper: { ...stock.paper, version: 1 } },
      ...[{ tailMm: 0 }, { tailMm: 40000 }, { foldMm: 13 }, { tailSide: "left" }, { printedFold: "false" }].map(patch =>
        ({ ...stock, paper: { ...stock.paper, cable: { ...cable, ...patch } } })),
    ]) expect(() => readPortableLabel(invalid)).toThrow();
    for (const patch of [{ tailLength: 296 }, { tailPos: "bottom" }, { split: "vertical" }, { splitParts: 3 },
      { size: { width: 552, height: 192 } }]) {
      expect(StoredLabelTemplateSchema.safeParse({ ...tpl, label: { ...tpl.label, ...patch } }).success).toBe(false);
    }
    const canvas = { ...tpl.canvas, objects: [{ type: "Rect", labelDeskCablePair: true }] };
    expect(StoredLabelTemplateSchema.safeParse({ ...tpl, canvas }).success).toBe(true);
    for (const value of [
      { ...tpl, label: { ...tpl.label, mirror: "flip" }, canvas },
      { ...readPortableLabel(sheet), canvas },
      { ...tpl, canvas: { ...canvas, objects: [{ type: "Rect", labelDeskCablePair: "yes" }] } },
      { ...tpl, canvas: { ...canvas, objects: [{ type: "Group", objects: canvas.objects }] } },
    ]) expect(StoredLabelTemplateSchema.safeParse(value).success).toBe(false);
  });

  it("uses a real head limit and the roll edge for cable output without changing ordinary documents", () => {
    const label = readPortableLabel(stock).label;
    const body: LabelProps = {
      ...label, size: { width: 304, height: 200 },
      preprint: { ...label.preprint!, pixelWidth: 452, pixelHeight: 297, widthMm: 38, heightMm: 25,
        cable: { ...label.preprint!.cable!, foldMm: 12.5 } },
    };
    const device = (id: number) => readOutputDevice(true, false, 8,
      { modelId: id, printheadWidth: 576, capabilities: { printheadDpi: 203 } } as Parameters<typeof readOutputDevice>[3]);
    expect(targetPaper(body, 8).size).toEqual({ width: 600, height: 200 });
    expect(targetPaper(body, 11.81).size).toEqual({ width: 886, height: 295 });
    const orig = outputPlan(body, device(256)).window!;
    const centered = outputPlan(body, device(272)).window!;
    expect(orig).toMatchObject({ x: 0, width: 576, excess: 24 });
    expect(centered).toMatchObject({ x: 12, width: 576, excess: 24 });
    expect(outputPlan(rotateFlipLabelProps(body, "cw"), device(256)).window).toMatchObject({ y: 0, height: 576 });
    expect(outputPlan({ ...body, reverseFeed: true }, device(256)).window).toMatchObject({ x: 24 });
    expect(outputPlan({ ...plainPaper(body), size: { width: 600, height: 200 } }, device(256)).window)
      .toMatchObject({ x: 12, width: 576 });
    const image = { width: 600, height: 200, data: new Uint8ClampedArray(600 * 200 * 4).fill(255) };
    expect(checkBlankMargins(image, orig)).toBe(true);
    image.data.fill(0, 32, 35);
    expect(checkBlankMargins(image, orig)).toBe(true);
    expect(checkBlankMargins(image, centered)).toBe(false);
  });
});
