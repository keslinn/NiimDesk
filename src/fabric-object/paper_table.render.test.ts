// @vitest-environment happy-dom
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { configureFabric } from "$/defaults";
import PaperTable from "$/fabric-object/paper_table";
import { deletePaperTableColumns, paperTableSplitMinFontSize } from "$/utils/paper_table";
import { renderPrintCanvas } from "$/printer";
import type { FabricJson, LabelProps } from "$/types";
import { canvasPreprocess } from "$/utils/canvas_preprocess";

// A print scene draws text and table lines through Canvas2D. happy-dom has no
// real raster backend here, so record the actual calls made by the production
// paper table during renderPrintCanvas instead of asserting blank pixels.
const drawn: Array<{ cells: string[][]; texts: string[]; strokes: number; fonts: string }> = [];
let activeTexts: string[] = [];
let activeStrokes = 0;

function makeContext(canvas: HTMLCanvasElement) {
  return new Proxy({
    canvas,
    font: "",
    fillStyle: "",
    strokeStyle: "",
    lineWidth: 1,
    textAlign: "left",
    textBaseline: "alphabetic",
    save: () => {},
    restore: () => {},
    beginPath: () => {},
    rect: () => {},
    moveTo: () => {},
    lineTo: () => {},
    stroke: () => { activeStrokes++; },
    clip: () => {},
    fillRect: () => {},
    fillText: (text: string) => { activeTexts.push(text); },
    measureText: (text: string) => ({ width: text.length * 8, actualBoundingBoxAscent: 9, actualBoundingBoxDescent: 1 }),
    getImageData: () => new ImageData(new Uint8ClampedArray(canvas.width * canvas.height * 4), canvas.width, canvas.height),
  }, {
    get: (target, key) => Reflect.get(target, key) ?? (() => {}),
    set: (target, key, value) => { Reflect.set(target, key, value); return true; },
  }) as unknown as CanvasRenderingContext2D;
}

let originalRender: typeof PaperTable.prototype._render;

beforeEach(() => {
  configureFabric();
  drawn.length = 0;
  activeTexts = [];
  activeStrokes = 0;
  vi.stubGlobal("ImageData", class {
    constructor(readonly data: Uint8ClampedArray, readonly width: number, readonly height: number) {}
  });
  vi.spyOn(HTMLCanvasElement.prototype, "getContext").mockImplementation(function (this: HTMLCanvasElement) {
    return makeContext(this);
  });
  originalRender = PaperTable.prototype._render;
  vi.spyOn(PaperTable.prototype, "_render").mockImplementation(function (this: PaperTable, ctx: CanvasRenderingContext2D) {
    const texts: string[] = [];
    activeTexts = texts;
    activeStrokes = 0;
    originalRender.call(this, ctx);
    drawn.push({
      cells: this.cells.map(row => [...row]),
      texts,
      strokes: activeStrokes,
      fonts: String((ctx as unknown as { font: string }).font),
    });
  });
});

afterEach(() => {
  vi.restoreAllMocks();
  vi.unstubAllGlobals();
});

const tableJson = (label: LabelProps): FabricJson => {
  const table = new PaperTable({
    cells: [["资产名称", "Asset A12"], ["型号规格", "Model X-100"], ["资产编号", "ZC-001"]],
    columnWidths: [label.size.width * 0.4, label.size.width * 0.4],
    rowHeights: [label.size.height * 0.26, label.size.height * 0.26, label.size.height * 0.28],
    fontSize: 16,
    fontWeight: "bold",
    textAlign: "center",
    left: label.size.width / 2,
    top: label.size.height / 2,
    originX: "center",
    originY: "center",
  });
  return { version: "7.4.0", objects: [JSON.parse(JSON.stringify(table.toObject()))] };
};

describe("paper table print pipeline", () => {
  it.each([
    ["203 dpi", { printDirection: "top" as const, dpmm: 8, size: { width: 400, height: 240 } }],
    ["300 dpi", { printDirection: "top" as const, dpmm: 11.81, size: { width: 591, height: 354 } }],
  ])("draws every cell and grid line at %s without selection guides in the output", async (_name, label) => {
    const json = tableJson(label);
    const output = await renderPrintCanvas(json, label);
    expect(output.width).toBe(label.size.width);
    expect(output.height).toBe(label.size.height);
    // The print scene receives the table structure and paint calls.
    expect(drawn.length).toBeGreaterThan(0);
    const first = drawn[0];
    expect(first.cells).toEqual([["资产名称", "Asset A12"], ["型号规格", "Model X-100"], ["资产编号", "ZC-001"]]);
    expect(first.texts).toEqual(["资产名称", "Asset A12", "型号规格", "Model X-100", "资产编号", "ZC-001"]);
    expect(first.strokes).toBeGreaterThan(0);
    expect(first.fonts).toContain("bold 16px");
    // No editor table metadata or hidden header strings enter the print scene.
    const serialized = JSON.stringify(json);
    expect(serialized).not.toMatch(/selection|activeCell|columnHeader|rowHeader|editing/);
  });

  it("keeps cell text identical between single and batch rendering", async () => {
    const label: LabelProps = { printDirection: "top", dpmm: 8, size: { width: 400, height: 240 } };
    const json = tableJson(label);
    const single = await renderPrintCanvas(json, label);
    const firstRow = drawn.at(-1)!.texts;
    drawn.length = 0;
    const first = await renderPrintCanvas(json, label, { variables: { unused: "x" } });
    const second = await renderPrintCanvas(json, label, { variables: { unused: "y" } });
    expect(first.width).toBe(single.width);
    expect(second.height).toBe(single.height);
    const renders = drawn.map(entry => entry.texts);
    expect(renders.length).toBeGreaterThanOrEqual(2);
    for (const texts of renders) expect(texts).toEqual(firstRow);
    // The table is literal paper content and is not replaced by A04 batch data.
    expect(JSON.stringify(json)).not.toContain('"unused"');
    // canvasPreprocess leaves table cells untouched.
    const live = new PaperTable({
      cells: [["资产名称", "A12"], ["型号规格", "X"], ["资产编号", "1"]],
      columnWidths: [100, 100],
      rowHeights: [30, 30, 30],
    });
    const fakeCanvas = { getObjects: () => [live], forEachObject: (visit: (object: unknown) => void) => visit(live) };
    canvasPreprocess(fakeCanvas as never, { unused: "z" });
    expect(live.cells).toEqual([["资产名称", "A12"], ["型号规格", "X"], ["资产编号", "1"]]);
  });
});


describe("merged paper table rendering", () => {
  const mergedTable = (label: LabelProps) => new PaperTable({
    cells: [
      ["asset\nA12\nwarehouse", "Asset A12", "Note"],
      ["", "Model X-100", ""],
      ["", "ZC-001", ""],
      ["", "Dept", ""],
    ],
    columnWidths: [label.size.width * 0.3, label.size.width * 0.4, label.size.width * 0.3],
    rowHeights: [label.size.height * 0.25, label.size.height * 0.25, label.size.height * 0.25, label.size.height * 0.25],
    merges: [{ row: 0, column: 0, rowSpan: 4, columnSpan: 1 }],
    fontSize: 16,
    fontWeight: "bold",
    textAlign: "left",
    strokeWidth: 3,
    left: label.size.width / 2,
    top: label.size.height / 2,
    originX: "center",
    originY: "center",
  });

  it("draws the outer frame and each internal shared boundary once, skipping merged interiors", () => {
    configureFabric();
    const table = mergedTable({ printDirection: "top", dpmm: 8, size: { width: 400, height: 240 } });
    const path: Array<{ method: string; args: unknown[] }> = [];
    let strokeCount = 0;
    let clipRects: Array<unknown[]> = [];
    let lineWidth = 0;
    const ctx = new Proxy({
      font: "",
      fillStyle: "",
      strokeStyle: "",
      lineWidth: 1,
      textAlign: "left",
      textBaseline: "alphabetic",
      lineCap: "butt",
      lineJoin: "miter",
      save: () => {},
      restore: () => {},
      beginPath: () => { path.length = 0; },
      rect: (...args: unknown[]) => path.push({ method: "rect", args }),
      moveTo: (...args: unknown[]) => path.push({ method: "moveTo", args }),
      lineTo: (...args: unknown[]) => path.push({ method: "lineTo", args }),
      stroke: () => {
        strokeCount++;
        if (path.length && path[0].method === "rect") {
          expect(path[0].args[0]).toBe(-table.width / 2);
          expect(path[0].args[1]).toBe(-table.height / 2);
          expect(path[0].args[2]).toBeCloseTo(table.width, 8);
          expect(path[0].args[3]).toBeCloseTo(table.height, 8);
          // Two full vertical boundaries plus one segment per horizontal
          // boundary spanning only the unmerged columns.
          const moves = path.filter(entry => entry.method === "moveTo");
          const lines = path.filter(entry => entry.method === "lineTo");
          expect(moves).toHaveLength(5);
          expect(lines).toHaveLength(5);
          const horizontal = path.filter(entry => entry.method === "moveTo" && entry.args[1] !== -table.height / 2);
          expect(horizontal).toHaveLength(3);
          for (const entry of horizontal) {
            expect(Number(entry.args[0])).toBeCloseTo(-table.width / 2 + table.columnWidths[0], 8);
          }
          // Each shared boundary is emitted once: no duplicate segment.
          const keys = path
            .filter(entry => entry.method === "moveTo")
            .map(entry => `${Math.round(Number(entry.args[0]) * 1000)}:${Math.round(Number(entry.args[1]) * 1000)}`);
          expect(new Set(keys).size).toBe(keys.length);
        }
      },
      clip: () => {},
      fillRect: () => {},
      fillText: () => {},
      measureText: (text: string) => ({ width: [...text].length * 8, actualBoundingBoxAscent: 9, actualBoundingBoxDescent: 1 }),
      _setLineWidth: undefined,
    }, {
      set(target, key, value) {
        if (key === "lineWidth") lineWidth = Number(value);
        Reflect.set(target, key, value);
        return true;
      },
      get(target, key) {
        if (key === "clip") {
          return () => {
            const lastRect = path.at(-1);
            if (lastRect?.method === "rect") clipRects.push(lastRect.args);
          };
        }
        if (key === "__lineWidth") return lineWidth;
        return Reflect.get(target, key) ?? (() => {});
      },
    }) as unknown as CanvasRenderingContext2D;
    table._render(ctx);
    expect(strokeCount).toBe(1);
    expect(lineWidth).toBe(3);
    // The merged cell clipping rectangle is four rows tall, not one row.
    const mergedClip = clipRects.find(rect => Number(rect[2]) === table.columnWidths[0] - 3);
    expect(mergedClip).toBeTruthy();
    expect(Number(mergedClip![3])).toBeCloseTo(table.height - 3, 8);
    expect(table.toObject()).toMatchObject({ merges: [{ row: 0, column: 0, rowSpan: 4, columnSpan: 1 }] });
  });

  it.each([
    ["203 dpi", { printDirection: "top" as const, dpmm: 8, size: { width: 400, height: 240 } }],
    ["300 dpi", { printDirection: "top" as const, dpmm: 11.81, size: { width: 591, height: 354 } }],
  ])("renders merged text across rows at %s without editor headers or selection", async (_name, label) => {
    const table = mergedTable(label);
    const json = { version: "7.4.0", objects: [JSON.parse(JSON.stringify(table.toObject()))] };
    drawn.length = 0;
    const single = await renderPrintCanvas(json, label);
    expect(single.width).toBe(label.size.width);
    expect(drawn.length).toBeGreaterThan(0);
    const first = drawn.at(-1)!;
    expect(first.texts).toEqual([
      "asset", "A12", "warehouse",
      "Asset A12", "Note",
      "Model X-100",
      "ZC-001",
      "Dept",
    ]);
    for (const hidden of ["A", "B", "C", "Row", "列", "行"]) {
      expect(first.texts).not.toContain(hidden);
    }
    expect(first.strokes).toBeGreaterThan(0);
    const serialized = JSON.stringify(json);
    expect(serialized).not.toMatch(/selection|activeCell|columnHeader|rowHeader|editing|tableOverlay/);
    // Batch rendering receives identical merged cells and text.
    drawn.length = 0;
    await renderPrintCanvas(json, label, { variables: { unused: "x" } });
    await renderPrintCanvas(json, label, { variables: { unused: "y" } });
    expect(drawn.length).toBeGreaterThanOrEqual(2);
    for (const entry of drawn) {
      expect(entry.texts).toEqual(first.texts);
      expect(JSON.stringify(entry.cells)).toBe(JSON.stringify(first.cells));
    }
  });
  it.each([
    ["203 dpi", { printDirection: "top" as const, dpmm: 8, size: { width: 400, height: 240 } },
      { columns: [106, 108, 106], rows: [64, 64, 64], fontSize: 27, floor: 13.5 }],
    ["300 dpi", { printDirection: "top" as const, dpmm: 11.81, size: { width: 591, height: 354 } },
      { columns: [157.6, 157.6, 157.6], rows: [94.4, 94.4, 94.4], fontSize: 40, floor: 20 }],
  ])("prints all horizontally merged short fields at %s by adapting only that cell", async (_name, label, spec) => {
    const table = new PaperTable({
      cells: [["AAA\nBBB\nZZZ", "", ""], ["", "", ""], ["", "", ""]],
      columnWidths: spec.columns,
      rowHeights: spec.rows,
      merges: [{ row: 0, column: 0, rowSpan: 1, columnSpan: 3 }],
      fontSize: spec.fontSize,
      lineHeight: 1.2,
      fontWeight: "normal",
      textAlign: "left",
      strokeWidth: 2,
      left: label.size.width / 2,
      top: label.size.height / 2,
      originX: "center",
      originY: "center",
    });
    const json = { version: "7.4.0", objects: [JSON.parse(JSON.stringify(table.toObject()))] };
    drawn.length = 0;
    const output = await renderPrintCanvas(json, label);
    expect(output.width).toBe(label.size.width);
    const entry = drawn.at(-1)!;
    expect(entry.texts).toEqual(["AAA", "BBB", "ZZZ"]);
    expect(entry.strokes).toBeGreaterThan(0);
    const size = Number(/([0-9.]+)px/.exec(entry.fonts)?.[1]);
    expect(size).toBeLessThan(spec.fontSize);
    expect(size).toBeGreaterThanOrEqual(spec.floor);
    // The stored document keeps its original text, merge and style size.
    expect(entry.cells).toEqual([["AAA\nBBB\nZZZ", "", ""], ["", "", ""], ["", "", ""]]);
    const stored = json.objects[0] as unknown as Record<string, unknown>;
    expect(stored.fontSize).toBe(spec.fontSize);
    expect(stored.merges).toEqual([{ row: 0, column: 0, rowSpan: 1, columnSpan: 3 }]);
  });

  it.each([
    ["203 dpi", { printDirection: "left" as const, dpmm: 8, size: { width: 240, height: 400 } }],
    ["300 dpi", { printDirection: "left" as const, dpmm: 11.81, size: { width: 354, height: 591 } }],
  ])("prints a rotated merged table with the same cells after paper and content turn at %s", async (_name, label) => {
    const table = mergedTable({ printDirection: "top", dpmm: label.dpmm, size: { width: label.size.height, height: label.size.width } });
    table.set({
      angle: 90,
      left: label.size.width / 2,
      top: label.size.height / 2,
      scaleX: 0.8,
      scaleY: 0.8,
    });
    table.setCoords();
    const json = { version: "7.4.0", objects: [JSON.parse(JSON.stringify(table.toObject()))] };
    drawn.length = 0;
    const output = await renderPrintCanvas(json, label);
    expect(output.width).toBe(label.size.width);
    expect(output.height).toBe(label.size.height);
    const entry = drawn.at(-1)!;
    expect(entry.texts).toEqual([
      "asset", "A12", "warehouse",
      "Asset A12", "Note",
      "Model X-100",
      "ZC-001",
      "Dept",
    ]);
    expect(entry.cells[0][0]).toBe("asset\nA12\nwarehouse");
    expect(JSON.stringify(json)).not.toMatch(/selection|activeCell|columnHeader|rowHeader|tableOverlay/);
  });

  it.each([
    ["203 dpi", { printDirection: "top" as const, dpmm: 8, size: { width: 400, height: 240 } },
      { columns: [106, 108, 106], rows: [64, 64, 64], fontSize: 27, floor: 13.5 }],
    ["300 dpi", { printDirection: "top" as const, dpmm: 11.81, size: { width: 591, height: 354 } },
      { columns: [157.6, 157.6, 157.6], rows: [94.4, 94.4, 94.4], fontSize: 40, floor: 20 }],
  ])("prints every split anchor line at %s and makes the final field visible in ink", async (_name, label, spec) => {
    const build = (last: string) => new PaperTable({
      cells: [[`AAA\nBBB\n${last}`, "", ""], ["", "", ""], ["", "", ""]],
      columnWidths: spec.columns,
      rowHeights: spec.rows,
      merges: [],
      autoFitCells: [{ row: 0, column: 0 }],
      fontSize: spec.fontSize,
      lineHeight: 1.2,
      fontWeight: "normal",
      textAlign: "left",
      strokeWidth: 2,
      left: label.size.width / 2,
      top: label.size.height / 2,
      originX: "center",
      originY: "center",
    });
    const table = build("ZZZ");
    const json = { version: "7.4.0", objects: [JSON.parse(JSON.stringify(table.toObject()))] };
    const stored = json.objects[0] as unknown as Record<string, unknown>;
    expect(stored.merges).toBeUndefined();
    expect(stored.autoFitCells).toEqual([{ row: 0, column: 0 }]);
    expect(stored.fontSize).toBe(spec.fontSize);
    expect(stored.cells).toEqual([["AAA\nBBB\nZZZ", "", ""], ["", "", ""], ["", "", ""]]);
    drawn.length = 0;
    await renderPrintCanvas(json, label);
    const entry = drawn.at(-1)!;
    expect(entry.texts).toEqual(["AAA", "BBB", "ZZZ"]);
    const size = Number(/([0-9.]+)px/.exec(entry.fonts)?.[1]);
    expect(size).toBeLessThan(spec.fontSize);
    expect(size).toBeGreaterThanOrEqual(spec.floor);

    // A different final source field reaches the actual print draw calls.
    const changed = build("XXX");
    const changedJson = { version: "7.4.0", objects: [JSON.parse(JSON.stringify(changed.toObject()))] };
    drawn.length = 0;
    await renderPrintCanvas(changedJson, label);
    const changedEntry = drawn.at(-1)!;
    expect(changedEntry.texts).toEqual(["AAA", "BBB", "XXX"]);
    expect(changedEntry.texts.join("|")).not.toBe(entry.texts.join("|"));
  });

  it.each([
    ["203 dpi", { printDirection: "top" as const, dpmm: 8, size: { width: 400, height: 240 } },
      { columns: [106, 108, 106], rows: [64, 64, 64], fontSize: 27 }],
    ["300 dpi", { printDirection: "top" as const, dpmm: 11.81, size: { width: 591, height: 354 } },
      { columns: [157.6, 157.6, 157.6], rows: [94.4, 94.4, 94.4], fontSize: 40 }],
  ])("prints every field of a merge collapsed by column deletion at %s", async (_name, label, spec) => {
    const measure = (text: string, fontSize: number) => ({
      width: [...text].length * fontSize * 0.6,
      ascent: fontSize * 0.8,
      descent: fontSize * 0.2,
    });
    const source = new PaperTable({
      cells: [["AAA\nBBB\nZZZ", "", ""], ["", "", ""], ["", "", ""]],
      columnWidths: spec.columns,
      rowHeights: spec.rows,
      merges: [{ row: 0, column: 0, rowSpan: 1, columnSpan: 3 }],
      fontSize: spec.fontSize,
      lineHeight: 1.2,
      strokeWidth: 2,
      left: label.size.width / 2,
      top: label.size.height / 2,
      originX: "center",
      originY: "center",
    });
    const plan = deletePaperTableColumns(source.tableModel(), 1, 2, {
      fontSize: source.fontSize,
      lineHeight: source.lineHeight,
      strokeWidth: source.strokeWidth,
      measure,
    });
    expect(plan.ok).toBe(true);
    if (!plan.ok) return;
    expect(plan.model.merges).toEqual([]);
    expect(plan.model.autoFitCells).toEqual([{ row: 0, column: 0 }]);
    expect(plan.model.cells[0][0]).toBe("AAA\nBBB\nZZZ");
    const printTable = (last: string) => {
      const table = new PaperTable({
        cells: [[`AAA\nBBB\n${last}`, ...plan.model.cells[0].slice(1)], ...plan.model.cells.slice(1)],
        columnWidths: plan.model.columnWidths,
        rowHeights: plan.model.rowHeights,
        autoFitCells: plan.model.autoFitCells,
        fontSize: spec.fontSize,
        lineHeight: 1.2,
        strokeWidth: 2,
        left: label.size.width / 2,
        top: label.size.height / 2,
        originX: "center",
        originY: "center",
      });
      const json = { version: "7.4.0", objects: [JSON.parse(JSON.stringify(table.toObject()))] };
      const stored = json.objects[0] as unknown as Record<string, unknown>;
      expect(stored.merges).toBeUndefined();
      expect(stored.autoFitCells).toEqual([{ row: 0, column: 0 }]);
      return json;
    };
    drawn.length = 0;
    await renderPrintCanvas(printTable("ZZZ"), label);
    const entry = drawn.at(-1)!;
    expect(entry.texts).toEqual(["AAA", "BBB", "ZZZ"]);
    const size = Number(/([0-9.]+)px/.exec(entry.fonts)?.[1]);
    expect(size).toBeLessThan(spec.fontSize);
    expect(size).toBeGreaterThanOrEqual(paperTableSplitMinFontSize(spec.fontSize));
    drawn.length = 0;
    await renderPrintCanvas(printTable("XXX"), label);
    expect(drawn.at(-1)!.texts).toEqual(["AAA", "BBB", "XXX"]);
  });

  it("keeps ordinary unmerged multi-line cells on their original fixed font layout", async () => {
    const label: LabelProps = { printDirection: "top", dpmm: 8, size: { width: 400, height: 240 } };
    const table = new PaperTable({
      cells: [["AAA\nBBB\nZZZ", "R1", ""], ["", "", ""], ["", "", ""]],
      columnWidths: [106, 108, 106],
      rowHeights: [64, 64, 64],
      merges: [],
      fontSize: 27,
      lineHeight: 1.2,
      left: label.size.width / 2,
      top: label.size.height / 2,
      originX: "center",
      originY: "center",
    });
    const json = { version: "7.4.0", objects: [JSON.parse(JSON.stringify(table.toObject()))] };
    const stored = json.objects[0] as unknown as Record<string, unknown>;
    expect(stored.autoFitCells).toBeUndefined();
    expect(stored.merges).toBeUndefined();
    drawn.length = 0;
    await renderPrintCanvas(json, label);
    const entry = drawn.at(-1)!;
    expect(entry.texts).toEqual(["AAA", "BBB", "ZZZ", "R1"]);
    expect(entry.fonts).toContain("27px");
  });

});
