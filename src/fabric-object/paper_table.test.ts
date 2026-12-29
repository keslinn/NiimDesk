// @vitest-environment happy-dom
import { beforeEach, describe, expect, it, vi } from "vitest";
import * as fabric from "fabric";
import { configureFabric } from "$/defaults";
import PaperTable, { InvalidPaperTableError } from "$/fabric-object/paper_table";
import {
  deletePaperTableColumns,
  deletePaperTableRows,
  insertPaperTableColumn,
  insertPaperTableRow,
  layoutPaperTableCellText,
  mergePaperTableCells,
  paperFitShapeCenter,
  paperFitShapeScale,
  paperTableCellAtPoint,
  paperTableMergedMinFontSize,
  paperTableMergeAnchor,
  paperTableRectUnion,
  paperTableSelectionRect,
  paperTableSplitMinFontSize,
  paperTableStructureIssue,
  paperTableStructureProblem,
  splitPaperTableCells,
  wrapTableCellText,
  type PaperTableCellTextMeasure,
  type PaperTableModel,
} from "$/utils/paper_table";
import { fabricCanvasValidationProblem, fabricObjectValidationError } from "$/utils/import_safety";
import { ExportedLabelTemplateSchema } from "$/types";
import { FileUtils } from "$/utils/file_utils";

function makeTable(overrides: Record<string, unknown> = {}) {
  return new PaperTable({
    cells: [["资产名称", "A12"], ["型号规格", "X-100"], ["资产编号", "ZC-001"]],
    columnWidths: [120, 160],
    rowHeights: [40, 50, 60],
    strokeWidth: 2,
    fontSize: 16,
    textAlign: "left",
    left: 200,
    top: 120,
    ...overrides,
  } as ConstructorParameters<typeof PaperTable>[0]);
}

type Recorded = { method: string; args: unknown[] };

function recordingContext(measureWidth = (text: string) => [...text].length * 8) {
  const calls: Recorded[] = [];
  const ctx = {
    font: "",
    fillStyle: "",
    strokeStyle: "",
    lineWidth: 1,
    textAlign: "left",
    textBaseline: "alphabetic",
    lineCap: "butt",
    lineJoin: "miter",
    save: () => calls.push({ method: "save", args: [] }),
    restore: () => calls.push({ method: "restore", args: [] }),
    beginPath: () => calls.push({ method: "beginPath", args: [] }),
    rect: (...args: unknown[]) => calls.push({ method: "rect", args }),
    moveTo: (...args: unknown[]) => calls.push({ method: "moveTo", args }),
    lineTo: (...args: unknown[]) => calls.push({ method: "lineTo", args }),
    stroke: () => calls.push({ method: "stroke", args: [] }),
    clip: () => calls.push({ method: "clip", args: [] }),
    fillRect: (...args: unknown[]) => calls.push({ method: "fillRect", args }),
    fillText: (...args: unknown[]) => calls.push({ method: "fillText", args }),
    measureText: (text: string) => {
      calls.push({ method: "measureText", args: [text] });
      return { width: measureWidth(text), actualBoundingBoxAscent: 9, actualBoundingBoxDescent: 1 };
    },
  };
  return { ctx: ctx as unknown as CanvasRenderingContext2D, calls };
}

beforeEach(() => {
  configureFabric();
});

describe("PaperTable model and transforms", () => {
  it("creates a 3 by 2 default table with a serializable, valid structure", () => {
    const table = new PaperTable();
    expect((table.constructor as typeof PaperTable).type).toBe("PaperTable");
    expect(table.toObject().type).toBe("PaperTable");
    expect(table.cells).toEqual([["", ""], ["", ""], ["", ""]]);
    expect(table.columnWidths).toEqual([80, 80]);
    expect(table.rowHeights).toEqual([30, 30, 30]);
    expect(table.width).toBe(160);
    expect(table.height).toBe(90);
    expect(fabricObjectValidationError(table.toObject())).toBeNull();
  });

  it("maps double-click scene points to the correct cell after move, scale, rotation and flip", () => {
    const table = makeTable({ left: 140, top: 90, scaleX: 1.35, scaleY: 0.8, angle: 27 });
    const matrix = table.calcTransformMatrix();
    for (let row = 0; row < table.rowCount; row++) {
      for (let column = 0; column < table.columnCount; column++) {
        const bounds = table.cellBounds(row, column)!;
        const local = new fabric.Point(bounds.left + bounds.width / 2, bounds.top + bounds.height / 2);
        const scene = fabric.util.transformPoint(local, matrix);
        expect(table.cellAtScenePoint(scene.x, scene.y), `${row},${column}`)
          .toEqual({ row, column });
      }
    }
    // Points outside the rotated table do not guess a cell.
    const far = fabric.util.transformPoint(new fabric.Point(500, 500), matrix);
    expect(table.cellAtScenePoint(far.x, far.y)).toBeNull();
    expect(table.cellAtScenePoint(Number.NaN, 0)).toBeNull();

    table.set({ left: 200, top: 120, angle: 0, scaleX: -1, scaleY: 1 });
    table.setCoords();
    const flippedMatrix = table.calcTransformMatrix();
    const localFirst = new fabric.Point(-50, -50);
    const sceneFirst = fabric.util.transformPoint(localFirst, flippedMatrix);
    const local = fabric.util.transformPoint(sceneFirst, fabric.util.invertTransform(flippedMatrix));
    expect(paperTableCellAtPoint(local.x, local.y, table.columnWidths, table.rowHeights))
      .toEqual({ row: 0, column: 0 });
  });

  it("hits cell boundaries predictably and rejects points outside the grid", () => {
    const widths = [100, 60];
    const heights = [20, 30];
    expect(paperTableCellAtPoint(-80, -25, widths, heights)).toEqual({ row: 0, column: 0 });
    expect(paperTableCellAtPoint(0, -25, widths, heights)).toEqual({ row: 0, column: 0 });
    expect(paperTableCellAtPoint(20, -25, widths, heights)).toEqual({ row: 0, column: 0 });
    expect(paperTableCellAtPoint(21, -25, widths, heights)).toEqual({ row: 0, column: 1 });
    expect(paperTableCellAtPoint(21, 10, widths, heights)).toEqual({ row: 1, column: 1 });
    expect(paperTableCellAtPoint(0, -26, widths, heights)).toBeNull();
    expect(paperTableCellAtPoint(0, 26, widths, heights)).toBeNull();
    expect(paperTableCellAtPoint(-81, 0, widths, heights)).toBeNull();
  });

  it("keeps structure through clone and JSON-like reconstruction", async () => {
    const table = makeTable({
      textAlign: "center", fontWeight: "bold", fontStyle: "italic", underline: true,
      fontFamily: "Noto Sans Variable", fill: "#000000",
    });
    table.set({ name: "资产表格", labelDeskLocked: false });
    const serialized = JSON.parse(JSON.stringify(table.toObject()));
    expect(fabricObjectValidationError(serialized)).toBeNull();
    const [restored] = await fabric.util.enlivenObjects<PaperTable>([serialized]);
    expect(restored).toBeInstanceOf(PaperTable);
    expect(restored.toObject()).toEqual(table.toObject());
    expect(restored.cells).toEqual(table.cells);
    expect(restored.fontSize).toBe(16);
    expect(restored.textAlign).toBe("center");

    const clone = await table.clone();
    expect(clone).toBeInstanceOf(PaperTable);
    expect(clone.toObject()).toEqual(table.toObject());
    // Serialized arrays are copies; editing them cannot mutate the live table.
    const object = table.toObject();
    object.cells[0][0] = "changed";
    object.columnWidths[0] = 999;
    expect(table.cells[0][0]).toBe("资产名称");
    expect(table.columnWidths[0]).toBe(120);
  });

  it("edits cells and measurements, preserves the top-left anchor, and rejects invalid values", () => {
    const table = makeTable();
    const topLeft = table.getPointByOrigin("left", "top");
    expect(table.setCellText(1, 0, "型号 X")).toBe(true);
    expect(table.cells[1][0]).toBe("型号 X");
    expect(table.setCellText(1, 0, "型号 X")).toBe(false);
    expect(table.setCellText(3, 0, "out")).toBe(false);
    expect(table.setCellText(-1, 0, "out")).toBe(false);
    expect(table.setCellText(0, 0, "x".repeat(4097))).toBe(false);
    expect(table.cells[3]).toBeUndefined();

    expect(table.setRowHeight(1, 70)).toBe(true);
    expect(table.rowHeights).toEqual([40, 70, 60]);
    expect(table.height).toBe(170);
    expect(table.getPointByOrigin("left", "top").x).toBeCloseTo(topLeft.x, 8);
    expect(table.getPointByOrigin("left", "top").y).toBeCloseTo(topLeft.y, 8);

    expect(table.setColumnWidth(0, 90)).toBe(true);
    expect(table.columnWidths).toEqual([90, 160]);
    expect(table.width).toBe(250);
    expect(table.getPointByOrigin("left", "top").x).toBeCloseTo(topLeft.x, 8);
    expect(table.getPointByOrigin("left", "top").y).toBeCloseTo(topLeft.y, 8);

    expect(table.setRowHeight(0, 0)).toBe(false);
    expect(table.setRowHeight(0, Number.NaN)).toBe(false);
    expect(table.setColumnWidth(0, -4)).toBe(false);
    expect(table.setRowHeight(99, 10)).toBe(false);
    expect(table.setLineWidth(0)).toBe(false);
    expect(table.setLineWidth(129)).toBe(false);
    expect(table.setLineWidth(4)).toBe(true);
    expect(table.strokeWidth).toBe(4);
    expect(table.setFontSize(0)).toBe(false);
    expect(table.setFontSize(20)).toBe(true);
    expect(table.fontSize).toBe(20);
    expect(table.setLineHeight(0)).toBe(false);
  });
});

describe("paper table structure reasons and paper-shape fitting", () => {
  it("keeps the original raw diagnostic while exposing structured details", () => {
    const good = new PaperTable({
      cells: [["a", "b"], ["c", "d"], ["e", "f"]],
      columnWidths: [80, 80],
      rowHeights: [30, 30, 30],
    }).toObject();
    const jagged = { ...good, cells: [["a", "b"], ["c"], ["e", "f"]] };
    expect(paperTableStructureIssue(jagged)).toEqual({
      code: "row-length-mismatch", row: 2, actual: 1, expected: 2,
    });
    expect(paperTableStructureProblem(jagged)).toBe("row 2 has 1 cells, expected 2");
    const fabricProblem = fabricCanvasValidationProblem([jagged]);
    expect(fabricProblem?.message).toBe("Invalid table structure: row 2 has 1 cells, expected 2.");
    expect(fabricProblem?.problem).toEqual({
      code: "table-invalid",
      reason: "row 2 has 1 cells, expected 2",
      problem: { code: "row-length-mismatch", row: 2, actual: 1, expected: 2 },
    });
    expect(paperTableStructureIssue({ ...good, rowHeights: [30, 0, 30] }))
      .toEqual({ code: "row-height-not-positive", row: 2 });
    expect(paperTableStructureIssue({ ...good, columnWidths: [80] }))
      .toEqual({ code: "column-widths-count", expected: 2, actual: 1 });
    expect(paperTableStructureIssue({
      ...good,
      cells: [["x".repeat(4097), "b"], ["c", "d"], ["e", "f"]],
    })).toEqual({ code: "cell-too-long", row: 1, column: 1, length: 4097, maximum: 4096 });
  });

  it("fits the transformed outer corners inside the actual circle, rounded and rectangular paper shapes", () => {
    const corners = (halfWidth: number, halfHeight: number, angle = 0) => {
      const radians = angle * Math.PI / 180;
      const cos = Math.cos(radians);
      const sin = Math.sin(radians);
      return [
        [-halfWidth, -halfHeight],
        [halfWidth, -halfHeight],
        [halfWidth, halfHeight],
        [-halfWidth, halfHeight],
      ].map(([x, y]) => ({ x: x * cos - y * sin, y: x * sin + y * cos }));
    };

    const circle = { kind: "circle" as const, centerX: 120, centerY: 120, radius: 120 };
    expect(paperFitShapeCenter(circle)).toEqual({ x: 120, y: 120 });
    const halfWidth = (192 + 2) / 2;
    const halfHeight = (192 + 2) / 2;
    const circleScale = paperFitShapeScale(circle, corners(halfWidth, halfHeight));
    expect(circleScale).toBeCloseTo(120 / Math.hypot(halfWidth, halfHeight), 12);
    // Rotation keeps every corner at the same radius from the circle centre.
    expect(paperFitShapeScale(circle, corners(halfWidth, halfHeight, 27))).toBeCloseTo(circleScale, 12);

    const nonSquare = { kind: "circle" as const, centerX: 160, centerY: 120, radius: 120 };
    expect(paperFitShapeCenter(nonSquare)).toEqual({ x: 160, y: 120 });
    expect(paperFitShapeScale(nonSquare, corners(129, 97)))
      .toBeCloseTo(120 / Math.hypot(129, 97), 12);

    const rect = { kind: "rect" as const, left: 0, top: 0, width: 400, height: 240 };
    expect(paperFitShapeScale(rect, corners(161, 97))).toBeCloseTo(120 / 97, 12);

    const rounded = {
      kind: "rounded_rect" as const,
      left: 0,
      top: 0,
      width: 400,
      height: 240,
      radius: 10,
    };
    const roundedScale = paperFitShapeScale(rounded, corners(161, 97));
    expect(roundedScale).toBeLessThan(120 / 97);
    expect(roundedScale).toBeGreaterThan(1);
    const dx = roundedScale * 161;
    const dy = roundedScale * 97;
    const cornerX = Math.max(0, dx - (200 - 10));
    const cornerY = Math.max(0, dy - (120 - 10));
    expect(Math.hypot(cornerX, cornerY)).toBeCloseTo(10, 6);

    const rotatedScale = paperFitShapeScale(rounded, corners(161, 97, 31));
    expect(rotatedScale).toBeGreaterThan(0);
    for (const point of corners(161, 97, 31)) {
      const absX = Math.abs(point.x * rotatedScale);
      const absY = Math.abs(point.y * rotatedScale);
      expect(absX).toBeLessThanOrEqual(200 + 1e-6);
      expect(absY).toBeLessThanOrEqual(120 + 1e-6);
      const qx = Math.max(0, absX - 190);
      const qy = Math.max(0, absY - 110);
      expect(Math.hypot(qx, qy)).toBeLessThanOrEqual(10 + 1e-6);
    }
  });

  it("clips a circular portrait label fit to both the circle and the printable label rectangle", () => {
    const corners = (halfWidth: number, halfHeight: number, angle = 0) => {
      const radians = angle * Math.PI / 180;
      const cos = Math.cos(radians);
      const sin = Math.sin(radians);
      return [
        [-halfWidth, -halfHeight],
        [halfWidth, -halfHeight],
        [halfWidth, halfHeight],
        [-halfWidth, halfHeight],
      ].map(([x, y]) => ({ x: x * cos - y * sin, y: x * sin + y * cos }));
    };
    // 30x50 mm circle at 203 dpi: canvas 240x400, circle centre (120, 200)
    // radius 200 extends beyond the canvas sides; usable paper is the
    // intersection of that circle with the 240x400 output rectangle.
    const circle = {
      kind: "circle" as const,
      centerX: 120,
      centerY: 200,
      radius: 200,
      printable: { left: 0, top: 0, width: 240, height: 400 },
    };
    const tableWidth = 192;
    const tableHeight = 320;
    const stroke = 2;
    const halfWidth = (tableWidth + stroke) / 2;
    const halfHeight = (tableHeight + stroke) / 2;
    const circleBound = 200 / Math.hypot(halfWidth, halfHeight);

    // Rotating 90 degrees swaps the outer frame: its local height becomes its
    // horizontal span, so the narrow canvas side is the active boundary.
    const rotated = corners(halfWidth, halfHeight, 90);
    const rotatedScale = paperFitShapeScale(circle, rotated);
    expect(rotatedScale).toBeCloseTo(120 / halfHeight, 12);
    expect(rotatedScale).toBeLessThan(circleBound);
    for (const point of rotated) {
      const x = 120 + point.x * rotatedScale;
      const y = 200 + point.y * rotatedScale;
      expect(Math.hypot(x - 120, y - 200)).toBeLessThanOrEqual(200 + 1e-6);
      expect(x).toBeGreaterThanOrEqual(-1e-6);
      expect(x).toBeLessThanOrEqual(240 + 1e-6);
      expect(y).toBeGreaterThanOrEqual(-1e-6);
      expect(y).toBeLessThanOrEqual(400 + 1e-6);
    }
    expect(Math.max(...rotated.map(point => Math.abs(point.x))) * rotatedScale)
      .toBeCloseTo(120, 10);
    // The line width participates: a thinner stroke could scale larger.
    const unstroked = corners(tableWidth / 2, tableHeight / 2, 90);
    expect(paperFitShapeScale(circle, unstroked)).toBeGreaterThan(rotatedScale);

    // Upright on the same portrait label the circle, not the canvas side, is
    // the active boundary; the printable rectangle still contains the frame.
    const upright = corners(halfWidth, halfHeight, 0);
    const uprightScale = paperFitShapeScale(circle, upright);
    expect(uprightScale).toBeCloseTo(circleBound, 12);
    for (const point of upright) {
      const x = 120 + point.x * uprightScale;
      const y = 200 + point.y * uprightScale;
      expect(Math.hypot(x - 120, y - 200)).toBeCloseTo(200, 6);
      expect(x).toBeGreaterThanOrEqual(-1e-6);
      expect(x).toBeLessThanOrEqual(240 + 1e-6);
      expect(y).toBeGreaterThanOrEqual(-1e-6);
      expect(y).toBeLessThanOrEqual(400 + 1e-6);
    }
  });
});

describe("PaperTable drawing and structure validation", () => {
  it("draws borders, internal grid lines and each non-empty cell through canvas text", () => {
    const table = makeTable({ textAlign: "center", underline: true });
    const { ctx, calls } = recordingContext();
    table._render(ctx);

    const rect = calls.find(call => call.method === "rect");
    expect(rect?.args).toEqual([-140, -75, 280, 150]);
    const verticalLines = calls.filter(call => call.method === "moveTo" && call.args[0] !== -140);
    expect(verticalLines.map(call => call.args)).toEqual([[-20, -75]]);
    const horizontalLines = calls.filter(call => call.method === "moveTo" && call.args[0] === -140);
    expect(horizontalLines.map(call => call.args)).toEqual([[-140, -35], [-140, 15]]);
    expect(calls.filter(call => call.method === "stroke")).toHaveLength(1);

    const texts = calls.filter(call => call.method === "fillText").map(call => call.args[0]);
    expect(texts).toEqual(["资产名称", "A12", "型号规格", "X-100", "资产编号", "ZC-001"]);
    // Underlines are drawn for all six non-empty cells.
    expect(calls.filter(call => call.method === "fillRect")).toHaveLength(6);
    // The centered text is placed inside the correct cell width rather than at its left edge.
    const centered = calls.find(call => call.method === "fillText" && call.args[0] === "A12")!;
    expect(Number(centered.args[1])).toBeGreaterThan(0);
    // No row/column headers or selection guides are painted outside the cell text.
    expect(calls.some(call => call.method === "fillText" && /^[A-Z]$/.test(String(call.args[0])))).toBe(false);
  });

  it("wraps long cell text and handles empty cells and transparent text", () => {
    const measure = (text: string) => [...text].length * 10;
    expect(wrapTableCellText("资产名称 A12", 30, measure)).toEqual(["资产名", "称", "A12"]);
    expect(wrapTableCellText("AB CD", 20, measure)).toEqual(["AB", "CD"]);
    expect(wrapTableCellText("第一行\n第二行", 100, measure)).toEqual(["第一行", "第二行"]);
    expect(wrapTableCellText("", 100, measure)).toEqual([""]);

    const table = makeTable({ cells: [["一二三四五", ""], ["", ""], ["", ""]], columnWidths: [40, 40] });
    const { ctx, calls } = recordingContext();
    table._render(ctx);
    const wrapped = calls.filter(call => call.method === "fillText").map(call => call.args[0]);
    expect(wrapped.length).toBeGreaterThan(1);
    expect(wrapped.join("")).toBe("一二三四五");

    const transparent = makeTable({ fill: "transparent" });
    const empty = recordingContext();
    transparent._render(empty.ctx);
    expect(empty.calls.filter(call => call.method === "fillText")).toHaveLength(0);
    expect(empty.calls.filter(call => call.method === "stroke")).toHaveLength(1);
  });

  it("reports every malformed table structure before it can enter a label", () => {
    const good = new PaperTable({
      cells: [["a", "b"], ["c", "d"], ["e", "f"]],
      columnWidths: [80, 80],
      rowHeights: [30, 30, 30],
    }).toObject();
    expect(paperTableStructureProblem(good)).toBeNull();

    const malformed: Array<[string, unknown]> = [
      ["missing cells", { ...good, cells: undefined }],
      ["bad fit cells", { ...good, autoFitCells: "bad" }],
      ["bad fit cell record", { ...good, autoFitCells: [1] }],
      ["fit cell out of bounds", { ...good, autoFitCells: [{ row: 9, column: 0 }] }],
      ["duplicate fit cell", { ...good, autoFitCells: [{ row: 0, column: 0 }, { row: 0, column: 0 }] }],
      ["empty cells", { ...good, cells: [] }],
      ["jagged rows", { ...good, cells: [["a", "b"], ["c"], ["e", "f"]] }],
      ["non-string cell", { ...good, cells: [["a", 2], ["c", "d"], ["e", "f"]] }],
      ["too long cell", { ...good, cells: [["a", "b"], ["x".repeat(4097), "d"], ["e", "f"]] }],
      ["bad column widths", { ...good, columnWidths: [80, 0] }],
      ["wrong column count", { ...good, columnWidths: [80] }],
      ["wrong row count", { ...good, rowHeights: [30, 30] }],
      ["non-finite row", { ...good, rowHeights: [30, Number.NaN, 30] }],
      ["frame mismatch width", { ...good, width: 999 }],
      ["frame mismatch height", { ...good, height: 999 }],
      ["bad line width", { ...good, strokeWidth: 0 }],
      ["bad font size", { ...good, fontSize: -1 }],
      ["bad font weight", { ...good, fontWeight: "heavy" }],
      ["bad alignment", { ...good, textAlign: "justify" }],
      ["bad underline", { ...good, underline: "yes" }],
      ["bad line height", { ...good, lineHeight: 99 }],
      ["bad font family", { ...good, fontFamily: "" }],
    ];
    for (const [name, candidate] of malformed) {
      expect(paperTableStructureProblem(candidate), name).not.toBeNull();
    }

    // The same rejection surfaces through the shared import validator and
    // exposes its structured cause to the library/startup notice.
    const invalid = { ...good, cells: [["a", "b"], ["c"], ["e", "f"]] };
    expect(fabricObjectValidationError(invalid)).toMatch(/Invalid table structure/);
    const canvasProblem = fabricCanvasValidationProblem([invalid]);
    expect(canvasProblem?.problem).toMatchObject({ code: "table-invalid" });
    const parsed = ExportedLabelTemplateSchema.safeParse({
      label: { size: { width: 400, height: 240 }, dpmm: 8, printDirection: "top" },
      canvas: { version: "7.4.0", objects: [invalid] },
    });
    expect(parsed.success).toBe(false);
  });

  it("rejects a malformed table when enlivening canvas state instead of silently dropping it", async () => {
    expect(() => new PaperTable({
      cells: [["a", "b"], ["c"]],
      columnWidths: [80],
      rowHeights: [30, 30],
    } as never)).toThrow(InvalidPaperTableError);
    const state = {
      version: "7.4.0",
      objects: [{
        type: "PaperTable",
        cells: [["a", "b"], ["c"]],
        columnWidths: [80, 80],
        rowHeights: [30, 30],
        width: 160,
        height: 60,
      }],
    } as never;
    await expect(FileUtils.validateCanvasState(state)).rejects.toMatchObject({
      problem: { code: "table-invalid" },
    });
  });

  it("keeps the table style fields when rendering through a print scene", async () => {
    const table = makeTable({ textAlign: "right", fontWeight: "bold", fontStyle: "italic", fontSize: 20 });
    const record = JSON.parse(JSON.stringify(table.toObject()));
    const [restored] = await fabric.util.enlivenObjects<PaperTable>([record]);
    const { ctx, calls } = recordingContext();
    restored._render(ctx);
    const font = (ctx as unknown as { font: string }).font;
    expect(font).toContain("italic bold 20px");
    expect(calls.filter(call => call.method === "fillText").map(call => call.args[0]))
      .toEqual(["资产名称", "A12", "型号规格", "X-100", "资产编号", "ZC-001"]);
  });
});


describe("paper table rows, columns and merged cells", () => {
  const model = (): PaperTableModel => ({
    cells: [
      ["资产名称", "Asset A12", "备注"],
      ["型号规格", "Model X-100", ""],
      ["资产编号", "ZC-001", ""],
      ["部门", "研发", ""],
    ],
    columnWidths: [80, 80, 40],
    rowHeights: [30, 30, 30, 30],
    merges: [],
  });

  const mergedFirstColumn = (): PaperTable => makeTable({
    cells: [
      ["资产名称\n型号规格\n资产编号\n部门", "Asset A12"],
      ["", "Model X-100"],
      ["", "ZC-001"],
      ["", "研发"],
    ],
    columnWidths: [80, 80],
    rowHeights: [30, 30, 30, 30],
    merges: [{ row: 0, column: 0, rowSpan: 4, columnSpan: 1 }],
  });

  it("keeps old tables without merges byte-compatible and round-trips merged geometry", async () => {
    const plain = makeTable();
    const plainObject = plain.toObject();
    expect(plain.merges).toEqual([]);
    expect("merges" in plainObject).toBe(false);
    expect(plain.toObject()).toEqual(new PaperTable(plainObject as never).toObject());

    const table = mergedFirstColumn();
    expect(table.merges).toEqual([{ row: 0, column: 0, rowSpan: 4, columnSpan: 1 }]);
    expect(table.toObject().merges).toEqual(table.merges);
    const point = fabric.util.transformPoint(new fabric.Point(0, 20), table.calcTransformMatrix());
    expect(table.cellAtScenePoint(point.x, point.y)).toEqual({ row: 0, column: 0 });
    const bounds = table.cellRegionBounds(0, 0)!;
    expect(bounds.height).toBe(120);
    expect(table.cellRegionBounds(2, 0)).toEqual(bounds);
    expect(table.cellRegionBounds(3, 1)!.height).toBe(30);

    const serialized = JSON.parse(JSON.stringify(table.toObject()));
    const [restored] = await fabric.util.enlivenObjects<PaperTable>([serialized]);
    expect(restored.merges).toEqual(table.merges);
    expect(restored.toObject()).toEqual(table.toObject());
    expect(fabricObjectValidationError(serialized)).toBeNull();
    const copy = restored.toObject() as unknown as { merges: Array<{ rowSpan: number }> };
    copy.merges[0].rowSpan = 99;
    expect(table.merges[0].rowSpan).toBe(4);
    const clone = await table.clone();
    expect(clone.merges).toEqual(table.merges);
  });

  it("validates merged geometry, overlap, bounds and hidden covered text", () => {
    const base = mergedFirstColumn().toObject() as unknown as Record<string, unknown>;
    expect(paperTableStructureIssue(base)).toBeNull();
    const issue = (patch: Record<string, unknown>, checkFrame = true) =>
      paperTableStructureIssue({ ...base, ...patch }, checkFrame);
    expect(issue({ merges: "bad" })).toEqual({ code: "merges-not-array" });
    expect(issue({ merges: [1] })).toEqual({ code: "merge-not-record", index: 1 });
    expect(issue({ merges: [{ row: 0, column: 0, rowSpan: 0, columnSpan: 2 }] }))
      .toEqual({ code: "merge-span-invalid", index: 1 });
    expect(issue({ merges: [{ row: 0, column: 0, rowSpan: 1, columnSpan: 1 }] }))
      .toEqual({ code: "merge-span-invalid", index: 1 });
    expect(issue({ merges: [{ row: 3, column: 0, rowSpan: 2, columnSpan: 1 }] }))
      .toEqual({ code: "merge-out-of-bounds", index: 1 });
    expect(issue({
      merges: [
        { row: 0, column: 0, rowSpan: 2, columnSpan: 1 },
        { row: 1, column: 0, rowSpan: 2, columnSpan: 1 },
      ],
    })).toEqual({ code: "merge-overlap", index: 2 });
    const hidden = {
      ...base,
      cells: [
        ["资产名称", "Asset A12"],
        ["Hidden text", "Model X-100"],
        ["资产编号", "ZC-001"],
        ["部门", "研发"],
      ],
    };
    expect(paperTableStructureIssue(hidden))
      .toEqual({ code: "merge-covered-cell-not-empty", row: 2, column: 1 });
  });

  it("inserts rows and columns at four edges, copies reference size and keeps merges valid", () => {
    const table = mergedFirstColumn();
    const topLeft = table.getPointByOrigin("left", "top");
    expect(table.insertRowAt(0, 0)).toBe(true);
    expect(table.rowCount).toBe(5);
    expect(table.rowHeights).toEqual([30, 30, 30, 30, 30]);
    expect(table.merges).toEqual([{ row: 1, column: 0, rowSpan: 4, columnSpan: 1 }]);
    expect(table.cells[0]).toEqual(["", ""]);
    expect(table.getPointByOrigin("left", "top").x).toBeCloseTo(topLeft.x, 8);
    expect(table.getPointByOrigin("left", "top").y).toBeCloseTo(topLeft.y, 8);

    expect(table.insertRowAt(3, 2)).toBe(true);
    expect(table.merges).toEqual([{ row: 1, column: 0, rowSpan: 5, columnSpan: 1 }]);
    expect(table.cells[3][0]).toBe("");
    expect(paperTableStructureIssue(table.toObject())).toBeNull();

    const twoByTwo = makeTable({
      cells: [["a", "", "c"], ["", "", "f"], ["g", "h", "i"]],
      columnWidths: [70, 70, 50],
      rowHeights: [20, 30, 40],
      merges: [{ row: 0, column: 0, rowSpan: 2, columnSpan: 2 }],
    });
    expect(twoByTwo.insertRowAt(1, 0)).toBe(true);
    expect(twoByTwo.merges).toEqual([{ row: 0, column: 0, rowSpan: 3, columnSpan: 2 }]);
    expect(twoByTwo.insertColumnAt(1, 1)).toBe(true);
    expect(twoByTwo.columnWidths).toEqual([70, 70, 70, 50]);
    expect(twoByTwo.merges).toEqual([{ row: 0, column: 0, rowSpan: 3, columnSpan: 3 }]);
    expect(twoByTwo.cells.flat().filter(Boolean)).toEqual(["a", "c", "f", "g", "h", "i"]);
    expect(paperTableStructureIssue(twoByTwo.toObject())).toBeNull();

    expect(twoByTwo.insertRowAt(4, 3)).toBe(true);
    expect(twoByTwo.merges).toEqual([{ row: 0, column: 0, rowSpan: 3, columnSpan: 3 }]);
    expect(twoByTwo.insertColumnAt(4, 3)).toBe(true);
    expect(twoByTwo.columnWidths[4]).toBe(50);
    expect(paperTableStructureIssue(twoByTwo.toObject())).toBeNull();
  });

  it("deletes rows and columns safely, preserves surviving merge anchors and reports lost text", () => {
    const table = mergedFirstColumn();
    const plan = deletePaperTableRows(table.tableModel(), 0, 0);
    expect(plan.ok).toBe(true);
    if (!plan.ok) return;
    expect(plan.lost).toEqual([{ row: 0, column: 1, text: "Asset A12" }]);
    expect(plan.model.merges).toEqual([{ row: 0, column: 0, rowSpan: 3, columnSpan: 1 }]);
    expect(plan.model.cells[0][0]).toBe("资产名称\n型号规格\n资产编号\n部门");
    expect(paperTableStructureIssue({ ...plan.model, width: 160, height: 90 })).toBeNull();

    const middle = deletePaperTableRows(table.tableModel(), 1, 1);
    expect(middle.ok).toBe(true);
    if (!middle.ok) return;
    expect(middle.lost).toEqual([{ row: 1, column: 1, text: "Model X-100" }]);
    expect(middle.model.merges).toEqual([{ row: 0, column: 0, rowSpan: 3, columnSpan: 1 }]);
    expect(middle.model.cells[0][0]).toBe("资产名称\n型号规格\n资产编号\n部门");
    expect(paperTableStructureIssue({ ...middle.model, width: 160, height: 90 })).toBeNull();

    const withText = deletePaperTableRows(table.tableModel(), 3, 3);
    expect(withText.ok).toBe(true);
    if (withText.ok) expect(withText.lost).toEqual([{ row: 3, column: 1, text: "研发" }]);
    expect(deletePaperTableRows(table.tableModel(), 0, 3))
      .toEqual({ ok: false, problem: { code: "last-row" } });
    expect(deletePaperTableRows(table.tableModel(), 4, 4))
      .toEqual({ ok: false, problem: { code: "out-of-range" } });

    const columns = deletePaperTableColumns(table.tableModel(), 1, 1);
    expect(columns.ok).toBe(true);
    if (columns.ok) {
      expect(columns.model.cells[0]).toEqual(["资产名称\n型号规格\n资产编号\n部门"]);
      expect(columns.model.columnWidths).toEqual([80]);
      expect(columns.model.merges).toEqual([{ row: 0, column: 0, rowSpan: 4, columnSpan: 1 }]);
      expect(columns.lost.map(entry => entry.text)).toEqual(["Asset A12", "Model X-100", "ZC-001", "研发"]);
      expect(paperTableStructureIssue({ ...columns.model, width: 80, height: 120 })).toBeNull();
    }
    const mergedCols = makeTable({
      cells: [["A", "", "", "D"], ["", "", "", "H"]],
      columnWidths: [20, 30, 40, 50],
      rowHeights: [30, 30],
      merges: [{ row: 0, column: 0, rowSpan: 2, columnSpan: 3 }],
    });
    expect(mergedCols.deleteColumns(0, 0)).toBe(true);
    expect(mergedCols.merges).toEqual([{ row: 0, column: 0, rowSpan: 2, columnSpan: 2 }]);
    expect(mergedCols.cells[0][0]).toBe("A");
    expect(mergedCols.cells[1][0]).toBe("");
    expect(paperTableStructureIssue(mergedCols.toObject())).toBeNull();
    expect(mergedCols.deleteColumns(0, 2)).toBe(false);
    expect(mergedCols.columnCount).toBe(3);
  });

  it("merges a rectangle with explicit text sources, rejects partial overlap and splits whole regions", () => {
    const source = model();
    const rect = { top: 0, left: 0, bottom: 3, right: 0 };
    const plan = mergePaperTableCells(source, rect);
    expect(plan.ok).toBe(true);
    if (!plan.ok) return;
    expect(plan.requiresConfirm).toBe(true);
    expect(plan.texts.map(entry => entry.text)).toEqual(["资产名称", "型号规格", "资产编号", "部门"]);
    expect(plan.anchor).toEqual({ row: 0, column: 0 });
    expect(plan.text).toBe("资产名称\n型号规格\n资产编号\n部门");
    expect(plan.model.cells[0][0]).toBe("资产名称\n型号规格\n资产编号\n部门");
    for (let row = 1; row <= 3; row++) expect(plan.model.cells[row][0]).toBe("");
    expect(plan.model.merges).toEqual([{ row: 0, column: 0, rowSpan: 4, columnSpan: 1 }]);
    expect(paperTableStructureIssue({ ...plan.model, width: 200, height: 120 })).toBeNull();
    expect(source.cells[1][0]).toBe("型号规格");
    expect(source.merges).toEqual([]);

    const single = model();
    single.cells = [["", "B"], ["", ""]];
    single.columnWidths = [80, 80];
    single.rowHeights = [30, 30];
    const singlePlan = mergePaperTableCells(single, { top: 0, left: 0, bottom: 1, right: 1 });
    expect(singlePlan.ok).toBe(true);
    if (singlePlan.ok) {
      expect(singlePlan.requiresConfirm).toBe(false);
      expect(singlePlan.text).toBe("B");
      expect(singlePlan.model.cells[0][0]).toBe("B");
      expect(singlePlan.model.cells[0][1]).toBe("");
    }

    const existing = mergedFirstColumn().tableModel();
    expect(mergePaperTableCells(existing, { top: 0, left: 0, bottom: 3, right: 0 }))
      .toEqual({ ok: false, problem: { code: "merge-noop" } });
    expect(mergePaperTableCells(existing, { top: 1, left: 0, bottom: 2, right: 1 }))
      .toEqual({ ok: false, problem: { code: "merge-partial-overlap" } });
    expect(mergePaperTableCells(existing, { top: 0, left: 0, bottom: 0, right: 0 }))
      .toEqual({ ok: false, problem: { code: "merge-single-cell" } });
    const contained = mergePaperTableCells(existing, { top: 0, left: 0, bottom: 3, right: 1 });
    expect(contained.ok).toBe(true);
    if (contained.ok) {
      expect(contained.requiresConfirm).toBe(true);
      expect(contained.model.merges).toEqual([{ row: 0, column: 0, rowSpan: 4, columnSpan: 2 }]);
      expect(contained.model.cells[0][0]).toBe(
        "资产名称\n型号规格\n资产编号\n部门\nAsset A12\nModel X-100\nZC-001\n研发",
      );
    }

    const long = model();
    long.cells[0][0] = "A".repeat(3000);
    long.cells[1][0] = "B".repeat(2000);
    const tooLong = mergePaperTableCells(long, rect);
    expect(tooLong).toMatchObject({
      ok: false,
      problem: { code: "merge-text-too-long", length: 5009, maximum: 4096 },
    });

    const split = splitPaperTableCells(existing, { top: 2, left: 0, bottom: 2, right: 0 });
    expect(split.ok).toBe(true);
    if (split.ok) {
      expect(split.splitCount).toBe(1);
      expect(split.model.merges).toEqual([]);
      expect(split.model.cells[0][0]).toBe("资产名称\n型号规格\n资产编号\n部门");
      expect(split.model.cells[2][0]).toBe("");
    }
    const plain = model();
    expect(splitPaperTableCells(plain, rect))
      .toEqual({ ok: false, problem: { code: "split-no-merge" } });
    expect(splitPaperTableCells(plain, { top: 9, left: 0, bottom: 9, right: 0 }))
      .toEqual({ ok: false, problem: { code: "out-of-range" } });
  });

  it("enforces row, column and extent limits on insertion", () => {
    const rows = makeTable({
      cells: Array.from({ length: 100 }, () => ["a", "b"]),
      rowHeights: Array.from({ length: 100 }, () => 20),
      columnWidths: [80, 80],
    });
    expect(rows.insertRowAt(0)).toBe(false);
    expect(rows.rowCount).toBe(100);
    expect(insertPaperTableRow(rows.tableModel(), 0))
      .toEqual({ ok: false, problem: { code: "too-many-rows", maximum: 100 } });

    const columns = makeTable({
      cells: [Array.from({ length: 32 }, () => "a"), Array.from({ length: 32 }, () => "b"), Array.from({ length: 32 }, () => "c")],
      columnWidths: Array.from({ length: 32 }, () => 20),
      rowHeights: [20, 20, 20],
    });
    expect(columns.insertColumnAt(0)).toBe(false);
    expect(insertPaperTableColumn(columns.tableModel(), 0))
      .toEqual({ ok: false, problem: { code: "too-many-columns", maximum: 32 } });

    const tall = makeTable({
      rowHeights: [8192, 8192],
      cells: [["a"], ["b"]],
      columnWidths: [80],
    });
    expect(tall.insertRowAt(0)).toBe(false);
    expect(insertPaperTableRow(tall.tableModel(), 0, 0))
      .toEqual({ ok: false, problem: { code: "table-height-range" } });
    const wide = makeTable({
      cells: [["a", "b"]],
      columnWidths: [8192, 8192],
      rowHeights: [30],
    });
    expect(wide.insertColumnAt(0)).toBe(false);
    expect(insertPaperTableColumn(wide.tableModel(), 0, 0))
      .toEqual({ ok: false, problem: { code: "table-width-range" } });
  });

  it("applies merge and split to a live table and preserves selection rectangles", () => {
    const table = makeTable({
      cells: [["a", ""], ["b", ""], ["c", ""]],
      columnWidths: [80, 80],
      rowHeights: [30, 30, 30],
    });
    const topLeft = table.getPointByOrigin("left", "top");
    expect(table.mergeCells({ top: 0, left: 0, bottom: 2, right: 0 })).toBe(true);
    expect(table.cells[0][0]).toBe("a\nb\nc");
    expect(table.merges).toEqual([{ row: 0, column: 0, rowSpan: 3, columnSpan: 1 }]);
    expect(table.getPointByOrigin("left", "top").x).toBeCloseTo(topLeft.x, 8);
    expect(table.getPointByOrigin("left", "top").y).toBeCloseTo(topLeft.y, 8);
    const before = table.toObject();
    expect(table.mergeCells({ top: 0, left: 0, bottom: 1, right: 0 })).toBe(false);
    expect(table.deleteRows(0, 2)).toBe(false);
    expect(table.toObject()).toEqual(before);
    expect(table.splitCells({ top: 1, left: 0, bottom: 1, right: 0 })).toBe(true);
    expect(table.merges).toEqual([]);
    expect(table.cells[0][0]).toBe("a\nb\nc");

    expect(paperTableSelectionRect("cells", 2, 1, 0, 0, 3, 2))
      .toEqual({ top: 0, left: 0, bottom: 2, right: 1 });
    expect(paperTableSelectionRect("rows", 1, 0, 2, 0, 3, 2))
      .toEqual({ top: 1, left: 0, bottom: 2, right: 1 });
    expect(paperTableSelectionRect("columns", 0, 1, 0, 1, 3, 2))
      .toEqual({ top: 0, left: 1, bottom: 2, right: 1 });
    expect(paperTableSelectionRect("all", 0, 0, 0, 0, 3, 2))
      .toEqual({ top: 0, left: 0, bottom: 2, right: 1 });
    expect(paperTableSelectionRect("cells", 99, 99, -1, -1, 3, 2))
      .toEqual({ top: 0, left: 0, bottom: 2, right: 1 });
    expect(paperTableSelectionRect("cells", 0, 0, 0, 0, 0, 2)).toBeNull();
    expect(paperTableMergeAnchor([{ row: 0, column: 0, rowSpan: 2, columnSpan: 1 }], 1, 0))
      .toEqual({ row: 0, column: 0 });
  });
});


describe("merged cell adaptive text fit", () => {
  const proportional: PaperTableCellTextMeasure = (text, fontSize) => {
    const units = Array.from(text).length;
    return {
      width: units * fontSize * 0.6,
      ascent: fontSize * 0.8,
      descent: fontSize * 0.2,
    };
  };
  const sample = {
    text: "AAA\nBBB\nZZZ",
    cellWidth: 320,
    cellHeight: 64,
    lineWidth: 2,
    fontSize: 27,
    lineHeightFactor: 1.2,
    measure: proportional,
  };

  it("shrinks joined short fields into the merged cell at a readable size without dropping a line", () => {
    const floor = paperTableMergedMinFontSize(27);
    expect(floor).toBe(13.5);
    const layout = layoutPaperTableCellText({ ...sample, minFontSize: floor });
    expect(layout.fits).toBe(true);
    expect(layout.fontSize).toBeLessThan(27);
    expect(layout.fontSize).toBeGreaterThanOrEqual(floor);
    expect(layout.lines).toEqual(["AAA", "BBB", "ZZZ"]);
    expect(layout.lineWidths.every(width => width > 0)).toBe(true);
    expect(layout.totalHeight).toBeLessThanOrEqual(
      layout.contentHeight - 2 * Math.max(1, layout.fontSize * 0.04) + 1e-6,
    );

    // The same text at the legacy base size would be reported as overflowing,
    // proving the sample actually exercises the adaptive path.
    const base = layoutPaperTableCellText(sample);
    expect(base.fits).toBe(false);
    expect(base.fontSize).toBe(27);
  });

  it("keeps the base size for content that already fits and wraps narrow merged cells", () => {
    const single = layoutPaperTableCellText({ ...sample, text: "AAA", minFontSize: 13.5 });
    expect(single.fits).toBe(true);
    expect(single.fontSize).toBe(27);
    expect(single.lines).toEqual(["AAA"]);

    const narrow = layoutPaperTableCellText({
      ...sample,
      text: "AAABBBZZZ",
      cellWidth: 38,
      minFontSize: 13.5,
    });
    expect(narrow.fits).toBe(true);
    expect(narrow.fontSize).toBeGreaterThanOrEqual(13.5);
    expect(narrow.lines.join("")).toBe("AAABBBZZZ");
    expect(narrow.lines.length).toBeGreaterThan(1);
    for (const width of narrow.lineWidths) {
      expect(width).toBeLessThanOrEqual(narrow.contentWidth - narrow.padding * 2);
    }

    const wrapped = layoutPaperTableCellText({
      ...sample,
      text: "资产名称型号规格",
      cellWidth: 46,
      cellHeight: 64,
      minFontSize: 13.5,
    });
    expect(wrapped.fits).toBe(true);
    expect(wrapped.lines.join("")).toBe("资产名称型号规格");
  });

  it("accounts for thick borders and rejects content that cannot remain readable", () => {
    const floor = paperTableMergedMinFontSize(27);
    const thin = layoutPaperTableCellText({ ...sample, minFontSize: floor });
    const thick = layoutPaperTableCellText({ ...sample, lineWidth: 10, minFontSize: floor });
    expect(thick.fits).toBe(true);
    expect(thick.fontSize).toBeGreaterThanOrEqual(floor);
    expect(thick.fontSize).toBeLessThan(thin.fontSize);
    expect(thick.contentHeight).toBe(54);

    const manyLines = Array.from({ length: 12 }, (_, index) => `L${index + 1}`).join("\n");
    const blocked = layoutPaperTableCellText({ ...sample, text: manyLines, minFontSize: floor });
    expect(blocked.fits).toBe(false);
    expect(blocked.fontSize).toBe(floor);
    expect(blocked.lines).toHaveLength(12);

    const wideGlyph: PaperTableCellTextMeasure = (text, fontSize) => ({
      width: Array.from(text).length * fontSize * 1.4,
      ascent: fontSize * 0.8,
      descent: fontSize * 0.2,
    });
    const tooWide = layoutPaperTableCellText({
      ...sample,
      text: "WWWW",
      cellWidth: 30,
      measure: wideGlyph,
      minFontSize: floor,
    });
    expect(tooWide.fits).toBe(false);
  });

  it("rejects an unsafe merge before changing the model while allowing a fitting merge", () => {
    const small: PaperTableModel = {
      cells: [
        ["一行文字", "二行文字", "三行文字"],
        ["四行文字", "", ""],
      ],
      columnWidths: [30, 30, 30],
      rowHeights: [20, 20],
      merges: [],
    };
    const before = JSON.stringify(small);
    const fit = { fontSize: 27, lineHeight: 1.2, strokeWidth: 2, measure: proportional };
    const blocked = mergePaperTableCells(small, { top: 0, left: 0, bottom: 1, right: 2 }, fit);
    expect(blocked).toEqual({ ok: false, problem: { code: "merge-text-does-not-fit" } });
    expect(JSON.stringify(small)).toBe(before);

    const ample: PaperTableModel = {
      cells: [
        ["AAA", "BBB", "ZZZ"],
        ["", "", ""],
      ],
      columnWidths: [106, 108, 106],
      rowHeights: [64, 64],
      merges: [],
    };
    const allowed = mergePaperTableCells(ample, { top: 0, left: 0, bottom: 0, right: 2 }, fit);
    expect(allowed.ok).toBe(true);
    if (allowed.ok) {
      expect(allowed.requiresConfirm).toBe(true);
      expect(allowed.texts.map(entry => entry.text)).toEqual(["AAA", "BBB", "ZZZ"]);
      expect(allowed.model.cells[0][0]).toBe("AAA\nBBB\nZZZ");
      expect(allowed.model.merges).toEqual([{ row: 0, column: 0, rowSpan: 1, columnSpan: 3 }]);
    }
    const live = makeTable({
      cells: [["AAA", "BBB", "ZZZ"], ["", "", ""]],
      columnWidths: [106, 108, 106],
      rowHeights: [64, 64],
      merges: [],
      fontSize: 27,
      strokeWidth: 2,
    });
    expect(live.mergeCells({ top: 0, left: 0, bottom: 0, right: 2 }, fit)).toBe(true);
    expect(live.cells[0]).toEqual(["AAA\nBBB\nZZZ", "", ""]);
    expect(live.fontSize).toBe(27);
    expect(live.toObject().fontSize).toBe(27);
  });

  it("unions both complete drag regions and keeps partial overlaps rejected", () => {
    expect(paperTableRectUnion(
      { top: 1, left: 0, bottom: 2, right: 0 },
      { top: 0, left: 1, bottom: 0, right: 1 },
    )).toEqual({ top: 0, left: 0, bottom: 2, right: 1 });
    expect(paperTableRectUnion(
      { top: 0, left: 1, bottom: 0, right: 2 },
      { top: 1, left: 0, bottom: 2, right: 0 },
    )).toEqual({ top: 0, left: 0, bottom: 2, right: 2 });
    const existing: PaperTableModel = {
      cells: [["a", "b"], ["", "c"], ["", "d"]],
      columnWidths: [80, 80],
      rowHeights: [30, 30, 30],
      merges: [{ row: 1, column: 0, rowSpan: 2, columnSpan: 1 }],
    };
    expect(mergePaperTableCells(existing, { top: 0, left: 0, bottom: 1, right: 1 }))
      .toEqual({ ok: false, problem: { code: "merge-partial-overlap" } });
  });

  it("draws every joined line and resets the font for neighbouring cells", () => {
    const table = makeTable({
      cells: [["AAA\nBBB\nZZZ", "", ""], ["", "R1", "R2"]],
      columnWidths: [106, 108, 106],
      rowHeights: [64, 64],
      merges: [{ row: 0, column: 0, rowSpan: 1, columnSpan: 3 }],
      fontSize: 27,
      strokeWidth: 2,
      lineHeight: 1.2,
    });
    const drawn: Array<{ text: string; font: string; y: number }> = [];
    let currentFont = "";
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
      beginPath: () => {},
      rect: () => {},
      moveTo: () => {},
      lineTo: () => {},
      stroke: () => {},
      clip: () => {},
      fillRect: () => {},
      fillText: (text: string, _x: number, y: number) => {
        drawn.push({ text, font: currentFont, y });
      },
      measureText: (text: string) => {
        const size = Number(/([0-9.]+)px/.exec(currentFont)?.[1] ?? 27);
        const units = Array.from(text).length;
        return {
          width: units * size * 0.6,
          actualBoundingBoxAscent: size * 0.8,
          actualBoundingBoxDescent: size * 0.2,
        };
      },
    }, {
      set(target, key, value) {
        if (key === "font") currentFont = String(value);
        Reflect.set(target, key, value);
        return true;
      },
      get(target, key) {
        return Reflect.get(target, key) ?? (() => {});
      },
    }) as unknown as CanvasRenderingContext2D;
    table._render(ctx);
    const mergedLines = drawn.filter(entry => ["AAA", "BBB", "ZZZ"].includes(entry.text));
    expect(mergedLines.map(entry => entry.text)).toEqual(["AAA", "BBB", "ZZZ"]);
    const fittedSize = Number(/([0-9.]+)px/.exec(mergedLines[0].font)![1]);
    expect(fittedSize).toBeLessThan(27);
    expect(fittedSize).toBeGreaterThanOrEqual(13.5);
    // All three lines stay inside the clipped 64px high row.
    const ys = mergedLines.map(entry => entry.y);
    expect(Math.max(...ys) - Math.min(...ys)).toBeLessThan(64);
    // Unmerged neighbouring text still uses the table's own size.
    const neighbor = drawn.find(entry => entry.text === "R1");
    expect(neighbor?.font).toContain("27px");
    expect(table.toObject()).toMatchObject({
      fontSize: 27,
      cells: [["AAA\nBBB\nZZZ", "", ""], ["", "R1", "R2"]],
      merges: [{ row: 0, column: 0, rowSpan: 1, columnSpan: 3 }],
    });
  });

  it("marks split anchors that need adaptive fit, rejects unreadable splits and preserves the model on failure", () => {
    const fit = { fontSize: 27, lineHeight: 1.2, strokeWidth: 2, measure: proportional };
    const model: PaperTableModel = {
      cells: [["AAA\nBBB\nZZZ", "", ""], ["", "R1", "R2"], ["", "", ""]],
      columnWidths: [106, 108, 106],
      rowHeights: [64, 64, 64],
      merges: [{ row: 0, column: 0, rowSpan: 1, columnSpan: 3 }],
    };
    const before = JSON.stringify(model);
    const split = splitPaperTableCells(model, { top: 0, left: 0, bottom: 0, right: 2 }, fit);
    expect(split.ok).toBe(true);
    if (!split.ok) return;
    expect(split.splitCount).toBe(1);
    expect(split.model.merges).toEqual([]);
    expect(split.model.cells).toEqual([["AAA\nBBB\nZZZ", "", ""], ["", "R1", "R2"], ["", "", ""]]);
    expect(split.model.columnWidths).toEqual([106, 108, 106]);
    expect(split.model.rowHeights).toEqual([64, 64, 64]);
    expect(split.model.autoFitCells).toEqual([{ row: 0, column: 0 }]);
    expect(paperTableStructureIssue({ ...split.model, width: 320, height: 192 })).toBeNull();
    const layout = layoutPaperTableCellText({
      text: "AAA\nBBB\nZZZ",
      cellWidth: 106,
      cellHeight: 64,
      lineWidth: 2,
      fontSize: 27,
      lineHeightFactor: 1.2,
      measure: proportional,
      minFontSize: paperTableSplitMinFontSize(27),
    });
    expect(layout.fits).toBe(true);
    expect(layout.lines).toEqual(["AAA", "BBB", "ZZZ"]);
    expect(layout.fontSize).toBeGreaterThanOrEqual(paperTableMergedMinFontSize(27));
    expect(layout.fontSize).toBeLessThan(27);
    expect(JSON.stringify(model)).toBe(before);

    // A short single line already fits the ordinary cell with no extra marker.
    const simple: PaperTableModel = {
      cells: [["AAAA", ""], ["", ""]],
      columnWidths: [160, 160],
      rowHeights: [64, 64],
      merges: [{ row: 0, column: 0, rowSpan: 1, columnSpan: 2 }],
    };
    const simpleSplit = splitPaperTableCells(simple, { top: 0, left: 0, bottom: 0, right: 1 }, fit);
    expect(simpleSplit.ok).toBe(true);
    if (simpleSplit.ok) expect(simpleSplit.model.autoFitCells).toBeUndefined();

    // Eight lines fit the tall merged region but cannot fit the single split cell.
    const crowded: PaperTableModel = {
      cells: [
        [Array.from({ length: 8 }, (_, index) => `L${index + 1}`).join("\n"), "asset"],
        ["", ""],
        ["", ""],
        ["", ""],
      ],
      columnWidths: [106, 160],
      rowHeights: [64, 64, 64, 64],
      merges: [{ row: 0, column: 0, rowSpan: 4, columnSpan: 1 }],
    };
    const crowdedBefore = JSON.stringify(crowded);
    expect(splitPaperTableCells(crowded, { top: 0, left: 0, bottom: 0, right: 0 }, fit))
      .toEqual({ ok: false, problem: { code: "split-text-does-not-fit" } });
    expect(JSON.stringify(crowded)).toBe(crowdedBefore);
  });

  it("pins and moves split auto-fit markers through inserts, deletes and re-merging", () => {
    const base: PaperTableModel = {
      cells: [["AAA\nBBB\nZZZ", "", ""], ["", "", ""], ["", "", ""]],
      columnWidths: [106, 108, 106],
      rowHeights: [64, 64, 64],
      merges: [],
      autoFitCells: [{ row: 0, column: 0 }],
    };
    const rowInsert = insertPaperTableRow(base, 0, 0);
    expect(rowInsert.ok).toBe(true);
    if (!rowInsert.ok) return;
    expect(rowInsert.model.autoFitCells).toEqual([{ row: 1, column: 0 }]);
    expect(rowInsert.model.cells[1][0]).toBe("AAA\nBBB\nZZZ");

    const colInsert = insertPaperTableColumn(rowInsert.model, 0, 0);
    expect(colInsert.ok).toBe(true);
    if (!colInsert.ok) return;
    expect(colInsert.model.autoFitCells).toEqual([{ row: 1, column: 1 }]);
    expect(colInsert.model.cells[1][1]).toBe("AAA\nBBB\nZZZ");
    expect(colInsert.model.columnWidths).toEqual([106, 106, 108, 106]);

    const colDelete = deletePaperTableColumns(colInsert.model, 0, 0);
    expect(colDelete.ok).toBe(true);
    if (!colDelete.ok) return;
    expect(colDelete.model.autoFitCells).toEqual([{ row: 1, column: 0 }]);
    const rowDelete = deletePaperTableRows(colDelete.model, 0, 0);
    expect(rowDelete.ok).toBe(true);
    if (!rowDelete.ok) return;
    expect(rowDelete.model.autoFitCells).toEqual([{ row: 0, column: 0 }]);
    expect(rowDelete.model.cells[0][0]).toBe("AAA\nBBB\nZZZ");
    expect(paperTableStructureIssue({ ...rowDelete.model, width: 320, height: 192 })).toBeNull();

    const dropped = deletePaperTableRows(base, 0, 0);
    expect(dropped.ok).toBe(true);
    if (dropped.ok) expect(dropped.model.autoFitCells).toBeUndefined();

    // Re-merging uses the merged-cell fit path and removes the per-cell marker.
    const fit = { fontSize: 27, lineHeight: 1.2, strokeWidth: 2, measure: proportional };
    const merged = mergePaperTableCells(base, { top: 0, left: 0, bottom: 0, right: 2 }, fit);
    expect(merged.ok).toBe(true);
    if (!merged.ok) return;
    expect(merged.model.autoFitCells).toBeUndefined();
    expect(merged.model.cells[0][0]).toBe("AAA\nBBB\nZZZ");
    expect(merged.model.merges).toEqual([{ row: 0, column: 0, rowSpan: 1, columnSpan: 3 }]);
    const resplit = splitPaperTableCells(merged.model, { top: 0, left: 0, bottom: 0, right: 2 }, fit);
    expect(resplit.ok).toBe(true);
    if (resplit.ok) expect(resplit.model.autoFitCells).toEqual([{ row: 0, column: 0 }]);
  });

  it("protects horizontal and vertical merged text when deleting rows or columns collapses or shrinks a merge", () => {
    const fit = { fontSize: 27, lineHeight: 1.2, strokeWidth: 2, measure: proportional };
    const horizontal: PaperTableModel = {
      cells: [["AAA\nBBB\nZZZ", "", ""], ["", "", ""], ["", "", ""]],
      columnWidths: [106, 108, 106],
      rowHeights: [64, 64, 64],
      merges: [{ row: 0, column: 0, rowSpan: 1, columnSpan: 3 }],
    };
    const before = JSON.stringify(horizontal);
    const assertCollapsed = (plan: ReturnType<typeof deletePaperTableColumns>, width: number) => {
      expect(plan.ok).toBe(true);
      if (!plan.ok) return;
      expect(plan.lost).toEqual([]);
      expect(plan.model.merges).toEqual([]);
      expect(plan.model.autoFitCells).toEqual([{ row: 0, column: 0 }]);
      expect(plan.model.cells[0][0]).toBe("AAA\nBBB\nZZZ");
      expect(plan.model.columnWidths).toEqual([width]);
      expect(paperTableStructureIssue({ ...plan.model, width, height: 192 })).toBeNull();
      const layout = layoutPaperTableCellText({
        text: plan.model.cells[0][0],
        cellWidth: width,
        cellHeight: 64,
        lineWidth: 2,
        fontSize: 27,
        lineHeightFactor: 1.2,
        measure: proportional,
        minFontSize: paperTableSplitMinFontSize(27),
      });
      expect(layout.fits).toBe(true);
      expect(layout.lines).toEqual(["AAA", "BBB", "ZZZ"]);
      expect(layout.fontSize).toBeGreaterThanOrEqual(paperTableMergedMinFontSize(27));
      expect(layout.fontSize).toBeLessThan(27);
    };
    assertCollapsed(deletePaperTableColumns(horizontal, 1, 2, fit), 106);
    assertCollapsed(deletePaperTableColumns(horizontal, 0, 1, fit), 106);
    expect(JSON.stringify(horizontal)).toBe(before);

    const shrinkKeepAnchor = deletePaperTableColumns(horizontal, 1, 1, fit);
    expect(shrinkKeepAnchor.ok).toBe(true);
    if (shrinkKeepAnchor.ok) {
      expect(shrinkKeepAnchor.lost).toEqual([]);
      expect(shrinkKeepAnchor.model.merges).toEqual([{ row: 0, column: 0, rowSpan: 1, columnSpan: 2 }]);
      expect(shrinkKeepAnchor.model.autoFitCells).toBeUndefined();
      expect(shrinkKeepAnchor.model.cells[0][0]).toBe("AAA\nBBB\nZZZ");
      expect(shrinkKeepAnchor.model.columnWidths).toEqual([106, 106]);
      expect(paperTableStructureIssue({ ...shrinkKeepAnchor.model, width: 212, height: 192 })).toBeNull();
    }
    const shrinkMoveAnchor = deletePaperTableColumns(horizontal, 0, 0, fit);
    expect(shrinkMoveAnchor.ok).toBe(true);
    if (shrinkMoveAnchor.ok) {
      expect(shrinkMoveAnchor.lost).toEqual([]);
      expect(shrinkMoveAnchor.model.merges).toEqual([{ row: 0, column: 0, rowSpan: 1, columnSpan: 2 }]);
      expect(shrinkMoveAnchor.model.cells[0][0]).toBe("AAA\nBBB\nZZZ");
      expect(shrinkMoveAnchor.model.columnWidths).toEqual([108, 106]);
      expect(paperTableStructureIssue({ ...shrinkMoveAnchor.model, width: 214, height: 192 })).toBeNull();
    }

    const vertical: PaperTableModel = {
      cells: [["AAA\nBBB\nZZZ", "", ""], ["", "", ""], ["", "", ""]],
      columnWidths: [106, 108, 106],
      rowHeights: [64, 64, 64],
      merges: [{ row: 0, column: 0, rowSpan: 3, columnSpan: 1 }],
    };
    const verticalBefore = JSON.stringify(vertical);
    for (const [top, bottom, height] of [[1, 2, 64], [0, 1, 64]] as const) {
      const plan = deletePaperTableRows(vertical, top, bottom, fit);
      expect(plan.ok).toBe(true);
      if (!plan.ok) continue;
      expect(plan.lost).toEqual([]);
      expect(plan.model.merges).toEqual([]);
      expect(plan.model.autoFitCells).toEqual([{ row: 0, column: 0 }]);
      expect(plan.model.cells[0][0]).toBe("AAA\nBBB\nZZZ");
      expect(plan.model.rowHeights).toEqual([height]);
      expect(paperTableStructureIssue({ ...plan.model, width: 320, height })).toBeNull();
    }
    const verticalShrink = deletePaperTableRows(vertical, 0, 0, fit);
    expect(verticalShrink.ok).toBe(true);
    if (verticalShrink.ok) {
      expect(verticalShrink.lost).toEqual([]);
      expect(verticalShrink.model.merges).toEqual([{ row: 0, column: 0, rowSpan: 2, columnSpan: 1 }]);
      expect(verticalShrink.model.cells[0][0]).toBe("AAA\nBBB\nZZZ");
      expect(verticalShrink.model.rowHeights).toEqual([64, 64]);
      expect(verticalShrink.model.autoFitCells).toBeUndefined();
      expect(paperTableStructureIssue({ ...verticalShrink.model, width: 320, height: 128 })).toBeNull();
    }
    expect(JSON.stringify(vertical)).toBe(verticalBefore);
  });

  it("updates every merge affected by one deletion and preserves other auto-fit cell positions", () => {
    const fit = { fontSize: 27, lineHeight: 1.2, strokeWidth: 2, measure: proportional };
    const multiple: PaperTableModel = {
      cells: [
        ["AAA\nBBB\nZZZ", "", ""],
        ["PPP\nQQQ\nRRR", "", ""],
        ["X\nY\nZ", "", ""],
      ],
      columnWidths: [106, 108, 106],
      rowHeights: [64, 64, 64],
      merges: [
        { row: 0, column: 0, rowSpan: 1, columnSpan: 3 },
        { row: 1, column: 0, rowSpan: 1, columnSpan: 3 },
      ],
      autoFitCells: [{ row: 2, column: 0 }],
    };
    const plan = deletePaperTableColumns(multiple, 1, 2, fit);
    expect(plan.ok).toBe(true);
    if (!plan.ok) return;
    expect(plan.lost).toEqual([]);
    expect(plan.model.merges).toEqual([]);
    expect(plan.model.cells.map(row => row[0])).toEqual([
      "AAA\nBBB\nZZZ", "PPP\nQQQ\nRRR", "X\nY\nZ",
    ]);
    expect(plan.model.autoFitCells).toEqual([
      { row: 0, column: 0 }, { row: 1, column: 0 }, { row: 2, column: 0 },
    ]);
    expect(paperTableStructureIssue({ ...plan.model, width: 106, height: 192 })).toBeNull();

    const rowsAndColumns: PaperTableModel = {
      cells: [
        ["AAA\nBBB\nZZZ", "", "", ""],
        ["", "CCC\nDDD\nEEE", "", ""],
        ["", "", "", ""],
      ],
      columnWidths: [106, 106, 106, 106],
      rowHeights: [64, 64, 64],
      merges: [
        { row: 0, column: 0, rowSpan: 1, columnSpan: 3 },
        { row: 1, column: 1, rowSpan: 1, columnSpan: 3 },
      ],
    };
    const shrunk = deletePaperTableColumns(rowsAndColumns, 1, 1, fit);
    expect(shrunk.ok).toBe(true);
    if (!shrunk.ok) return;
    expect(shrunk.lost).toEqual([]);
    expect(shrunk.model.merges).toEqual([
      { row: 0, column: 0, rowSpan: 1, columnSpan: 2 },
      { row: 1, column: 1, rowSpan: 1, columnSpan: 2 },
    ]);
    expect(shrunk.model.cells[0][0]).toBe("AAA\nBBB\nZZZ");
    expect(shrunk.model.cells[1][1]).toBe("CCC\nDDD\nEEE");
    expect(shrunk.model.autoFitCells).toBeUndefined();
    expect(shrunk.model.columnWidths).toEqual([106, 106, 106]);
    expect(paperTableStructureIssue({ ...shrunk.model, width: 318, height: 192 })).toBeNull();
    for (const [row, column, text] of [
      [0, 0, "AAA\nBBB\nZZZ"],
      [1, 1, "CCC\nDDD\nEEE"],
    ] as const) {
      const layout = layoutPaperTableCellText({
        text,
        cellWidth: 212,
        cellHeight: 64,
        lineWidth: 2,
        fontSize: 27,
        lineHeightFactor: 1.2,
        measure: proportional,
        minFontSize: paperTableMergedMinFontSize(27),
      });
      expect(layout.fits).toBe(true);
      expect(layout.lines).toEqual(text.split("\n"));
      expect(shrunk.model.cells[row][column]).toBe(text);
    }
  });

  it("rejects an affected merge or collapsed anchor that cannot stay readable without changing the model", () => {
    const fit = { fontSize: 27, lineHeight: 1.2, strokeWidth: 2, measure: proportional };
    const crowdedLines = Array.from({ length: 3 }, () => "W".repeat(35)).join("\n");
    const original: PaperTableModel = {
      cells: [[crowdedLines, "", ""], ["", "", ""]],
      columnWidths: [106, 106, 106],
      rowHeights: [56, 56],
      merges: [{ row: 0, column: 0, rowSpan: 1, columnSpan: 3 }],
    };
    expect(layoutPaperTableCellText({
      text: crowdedLines,
      cellWidth: 318,
      cellHeight: 56,
      lineWidth: 2,
      fontSize: 27,
      lineHeightFactor: 1.2,
      measure: proportional,
      minFontSize: paperTableMergedMinFontSize(27),
    }).fits).toBe(true);
    const before = JSON.stringify(original);
    expect(deletePaperTableColumns(original, 0, 1, fit))
      .toEqual({ ok: false, problem: { code: "delete-text-does-not-fit" } });
    expect(deletePaperTableColumns(original, 1, 1, fit))
      .toEqual({ ok: false, problem: { code: "delete-text-does-not-fit" } });
    expect(JSON.stringify(original)).toBe(before);

    const verticalText = Array.from({ length: 6 }, (_, index) => `L${index + 1}`).join("\n");
    const vertical: PaperTableModel = {
      cells: [[verticalText, ""], ["", ""], ["", ""]],
      columnWidths: [106, 106],
      rowHeights: [56, 56, 56],
      merges: [{ row: 0, column: 0, rowSpan: 3, columnSpan: 1 }],
    };
    expect(layoutPaperTableCellText({
      text: verticalText,
      cellWidth: 106,
      cellHeight: 168,
      lineWidth: 2,
      fontSize: 27,
      lineHeightFactor: 1.2,
      measure: proportional,
      minFontSize: paperTableMergedMinFontSize(27),
    }).fits).toBe(true);
    const verticalBefore = JSON.stringify(vertical);
    expect(deletePaperTableRows(vertical, 0, 1, fit))
      .toEqual({ ok: false, problem: { code: "delete-text-does-not-fit" } });
    expect(deletePaperTableRows(vertical, 1, 2, fit))
      .toEqual({ ok: false, problem: { code: "delete-text-does-not-fit" } });
    expect(JSON.stringify(vertical)).toBe(verticalBefore);
  });
});
