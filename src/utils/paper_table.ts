// Pure structure rules and small geometry helpers for the editable paper
// table. The Fabric object, JSON schema validation and tests all use the
// same checks so a damaged table cannot be opened by one route only.

export const MAX_TABLE_ROWS = 100;
export const MAX_TABLE_COLUMNS = 32;
export const MAX_TABLE_CELL_CHARS = 4096;
export const MAX_TABLE_LINE_WIDTH = 128;
export const MAX_TABLE_FONT_SIZE = 512;
export const MAX_TABLE_LINE_HEIGHT = 10;
export const MAX_TABLE_EXTENT = 16_384;
export const MAX_TABLE_FONT_FAMILY_CHARS = 256;

export type PaperTableCellPosition = { row: number; column: number };

/** A merged rectangle anchored at its top-left cell. Covered cells stay in
 *  the grid as empty strings so row/column counts and widths remain stable. */
export type PaperTableMerge = { row: number; column: number; rowSpan: number; columnSpan: number };

/** Inclusive, zero-based rectangle of cells. */
export type PaperTableRect = { top: number; left: number; bottom: number; right: number };

export type PaperTableSelectionKind = "all" | "rows" | "columns" | "cells";

export type PaperTableModel = {
  cells: string[][];
  columnWidths: number[];
  rowHeights: number[];
  merges: PaperTableMerge[];
  /** Cells that came from a split merged anchor and may adapt their font size
   *  so the kept text stays complete inside the narrower single cell. */
  autoFitCells?: PaperTableCellPosition[];
};

/** A safely rejected table operation. None of these mutate the document. */
export type PaperTableOperationProblem =
  | { code: "out-of-range" }
  | { code: "too-many-rows"; maximum: number }
  | { code: "too-many-columns"; maximum: number }
  | { code: "table-height-range" }
  | { code: "table-width-range" }
  | { code: "last-row" }
  | { code: "last-column" }
  | { code: "merge-single-cell" }
  | { code: "merge-partial-overlap" }
  | { code: "merge-noop" }
  | { code: "merge-text-too-long"; length: number; maximum: number }
  | { code: "merge-text-does-not-fit" }
  | { code: "split-text-does-not-fit" }
  | { code: "delete-text-does-not-fit" }
  | { code: "split-no-merge" };

export type PaperTablePlanFailure = { ok: false; problem: PaperTableOperationProblem };
export type PaperTableTextSource = { row: number; column: number; text: string };

export type PaperTableInsertPlan =
  | { ok: true; model: PaperTableModel; index: number }
  | PaperTablePlanFailure;
export type PaperTableDeletePlan =
  | { ok: true; model: PaperTableModel; lost: PaperTableTextSource[] }
  | PaperTablePlanFailure;
export type PaperTableMergePlan =
  | {
      ok: true;
      model: PaperTableModel;
      texts: PaperTableTextSource[];
      requiresConfirm: boolean;
      anchor: { row: number; column: number };
      text: string;
    }
  | PaperTablePlanFailure;
export type PaperTableSplitPlan =
  | { ok: true; model: PaperTableModel; splitCount: number }
  | PaperTablePlanFailure;

/** Structured description of the first table structure rejection. The raw
 *  English message stays available for logs and diagnostics; both interface
 *  languages render these fields with the exact rows, columns and limits. */
export type PaperTableStructureProblem =
  | { code: "not-record" }
  | { code: "cells-not-array" }
  | { code: "too-many-rows"; maximum: number }
  | { code: "row-not-array"; row: number }
  | { code: "row-length-mismatch"; row: number; actual: number; expected: number }
  | { code: "too-many-columns"; maximum: number }
  | { code: "cell-not-text"; row: number; column: number }
  | { code: "cell-too-long"; row: number; column: number; length: number; maximum: number }
  | { code: "merges-not-array" }
  | { code: "merge-not-record"; index: number }
  | { code: "merge-span-invalid"; index: number }
  | { code: "merge-out-of-bounds"; index: number }
  | { code: "merge-overlap"; index: number }
  | { code: "merge-covered-cell-not-empty"; row: number; column: number }
  | { code: "fit-cells-not-array" }
  | { code: "fit-cell-not-record"; index: number }
  | { code: "fit-cell-out-of-bounds"; index: number }
  | { code: "fit-cell-duplicate"; index: number }
  | { code: "column-widths-count"; expected: number; actual?: number }
  | { code: "column-width-not-positive"; column: number }
  | { code: "table-width-range" }
  | { code: "row-heights-count"; expected: number; actual?: number }
  | { code: "row-height-not-positive"; row: number }
  | { code: "table-height-range" }
  | { code: "line-width-range"; maximum: number }
  | { code: "font-family-invalid"; maximum: number }
  | { code: "font-family-control" }
  | { code: "font-size-range"; maximum: number }
  | { code: "font-weight-invalid" }
  | { code: "font-style-invalid" }
  | { code: "text-align-invalid" }
  | { code: "line-height-range"; maximum: number }
  | { code: "underline-invalid" }
  | { code: "text-color-invalid" }
  | { code: "table-width-mismatch" }
  | { code: "table-height-mismatch" };

/** Raw developer diagnostic for a structured table problem. Kept identical
 *  to the previous app-written messages so logs and failure evidence remain
 *  comparable. */
export function paperTableStructureProblemMessage(problem: PaperTableStructureProblem): string {
  switch (problem.code) {
    case "not-record":
      return "the table object is not a record";
    case "cells-not-array":
      return "cells must be a non-empty array";
    case "too-many-rows":
      return `too many rows (maximum ${problem.maximum})`;
    case "row-not-array":
      return `row ${problem.row} must be a non-empty array`;
    case "row-length-mismatch":
      return `row ${problem.row} has ${problem.actual} cells, expected ${problem.expected}`;
    case "too-many-columns":
      return `too many columns (maximum ${problem.maximum})`;
    case "cell-not-text":
      return `cell ${problem.row},${problem.column} is not text`;
    case "cell-too-long":
      return `cell ${problem.row},${problem.column} exceeds ${problem.maximum} characters`;
    case "merges-not-array":
      return "merges must be an array";
    case "merge-not-record":
      return `merge ${problem.index} must be a record`;
    case "merge-span-invalid":
      return `merge ${problem.index} must span at least two cells with positive integer spans`;
    case "merge-out-of-bounds":
      return `merge ${problem.index} is outside the table grid`;
    case "merge-overlap":
      return `merge ${problem.index} overlaps another merged cell`;
    case "merge-covered-cell-not-empty":
      return `covered cell ${problem.row},${problem.column} inside a merged cell must be empty`;
    case "fit-cells-not-array":
      return "autoFitCells must be an array";
    case "fit-cell-not-record":
      return `fit cell ${problem.index} must be a record`;
    case "fit-cell-out-of-bounds":
      return `fit cell ${problem.index} is outside the table grid`;
    case "fit-cell-duplicate":
      return `fit cell ${problem.index} duplicates another fit cell`;
    case "column-widths-count":
      return `columnWidths must contain ${problem.expected} positive numbers`;
    case "column-width-not-positive":
      return "column widths must be finite positive numbers";
    case "table-width-range":
      return "table width is outside the supported range";
    case "row-heights-count":
      return `rowHeights must contain ${problem.expected} positive numbers`;
    case "row-height-not-positive":
      return "row heights must be finite positive numbers";
    case "table-height-range":
      return "table height is outside the supported range";
    case "line-width-range":
      return `line width must be between 0 and ${problem.maximum}`;
    case "font-family-invalid":
      return "font family is missing or too long";
    case "font-family-control":
      return "font family contains control characters";
    case "font-size-range":
      return `font size must be between 0 and ${problem.maximum}`;
    case "font-weight-invalid":
      return "font weight is not normal or bold";
    case "font-style-invalid":
      return "font style is not normal or italic";
    case "text-align-invalid":
      return "text alignment is not left, center or right";
    case "line-height-range":
      return "line height is outside the supported range";
    case "underline-invalid":
      return "underline must be true or false";
    case "text-color-invalid":
      return "text color must be a string";
    case "table-width-mismatch":
      return "table width does not match its column widths";
    case "table-height-mismatch":
      return "table height does not match its row heights";
  }
}

/** Filtered/finite region used by "Fit to paper" for the actual paper shape
 *  painted by CustomCanvas.drawLabelPaper. The object is centred in this
 *  shape and every outer border corner (including the transformed line
 *  width) must stay inside it. A circle is additionally clipped by the
 *  printable label rectangle because a portrait label's canvas is narrower
 *  than the circle painted by drawLabelPaper. */
export type PaperFitRect = { left: number; top: number; width: number; height: number };

export type PaperFitShape =
  | { kind: "rect"; left: number; top: number; width: number; height: number }
  | { kind: "rounded_rect"; left: number; top: number; width: number; height: number; radius: number }
  | {
      kind: "circle";
      centerX: number;
      centerY: number;
      radius: number;
      printable?: PaperFitRect;
    };

export type PaperFitPoint = { x: number; y: number };

export const paperFitShapeCenter = (shape: PaperFitShape): PaperFitPoint => {
  if (shape.kind === "circle") return { x: shape.centerX, y: shape.centerY };
  return { x: shape.left + shape.width / 2, y: shape.top + shape.height / 2 };
};

export const paperFitPointInside = (
  shape: PaperFitShape,
  x: number,
  y: number,
): boolean => {
  if (shape.kind === "circle") {
    if (!(shape.radius > 0)) return false;
    if (Math.hypot(x - shape.centerX, y - shape.centerY) > shape.radius + 1e-9) return false;
    if (!shape.printable) return true;
    const bounds = shape.printable;
    if (!(bounds.width > 0) || !(bounds.height > 0)) return false;
    return x >= bounds.left - 1e-9 && x <= bounds.left + bounds.width + 1e-9 &&
      y >= bounds.top - 1e-9 && y <= bounds.top + bounds.height + 1e-9;
  }
  if (!(shape.width > 0) || !(shape.height > 0)) return false;
  const center = paperFitShapeCenter(shape);
  const dx = Math.abs(x - center.x);
  const dy = Math.abs(y - center.y);
  const halfWidth = shape.width / 2;
  const halfHeight = shape.height / 2;
  if (dx > halfWidth + 1e-9 || dy > halfHeight + 1e-9) return false;
  if (shape.kind === "rect") return true;
  const radius = Math.max(0, Math.min(shape.radius, halfWidth, halfHeight));
  if (!(radius > 0)) return true;
  const cornerX = Math.max(0, dx - (halfWidth - radius));
  const cornerY = Math.max(0, dy - (halfHeight - radius));
  return cornerX * cornerX + cornerY * cornerY <= radius * radius + 1e-7;
};

/**
 * Largest uniform scale that keeps every outer corner (given relative to the
 * shape centre at scale 1) inside the actual paper shape. A centred convex
 * shape's containment is monotonic in scale, so rectangles and rounded
 * rectangles use an exact linear bound combined with a bisection for the
 * rounded corner arc. A circle uses the farthest corner radius directly and,
 * when supplied, also keeps the transformed corners inside its printable
 * label rectangle (the intersection of circle and label canvas).
 */
export function paperFitShapeScale(
  shape: PaperFitShape,
  corners: readonly PaperFitPoint[],
): number {
  if (corners.length === 0) return 0;
  if (corners.some(point => !Number.isFinite(point.x) || !Number.isFinite(point.y))) return 0;
  if (shape.kind === "circle") {
    if (!(shape.radius > 0)) return 0;
    const farthest = Math.max(...corners.map(point => Math.hypot(point.x, point.y)));
    if (!(farthest > 0)) return 0;
    let upper = shape.radius / farthest;
    if (!shape.printable) return upper;
    const bounds = shape.printable;
    if (!(bounds.width > 0) || !(bounds.height > 0)) return 0;
    const center = paperFitShapeCenter(shape);
    const boundsCenterX = bounds.left + bounds.width / 2;
    const boundsCenterY = bounds.top + bounds.height / 2;
    if (Math.abs(boundsCenterX - center.x) <= 1e-9 && Math.abs(boundsCenterY - center.y) <= 1e-9) {
      const halfWidth = bounds.width / 2;
      const halfHeight = bounds.height / 2;
      for (const point of corners) {
        if (Math.abs(point.x) > 1e-12) upper = Math.min(upper, halfWidth / Math.abs(point.x));
        if (Math.abs(point.y) > 1e-12) upper = Math.min(upper, halfHeight / Math.abs(point.y));
      }
      return upper;
    }
    const inside = (scale: number) => corners.every(point => paperFitPointInside(
      shape,
      center.x + scale * point.x,
      center.y + scale * point.y,
    ));
    if (inside(upper)) return upper;
    let lower = 0;
    let high = upper;
    for (let index = 0; index < 64; index++) {
      const middle = (lower + high) / 2;
      if (inside(middle)) lower = middle;
      else high = middle;
    }
    return lower;
  }
  if (!(shape.width > 0) || !(shape.height > 0)) return 0;
  const halfWidth = shape.width / 2;
  const halfHeight = shape.height / 2;
  let upper = Infinity;
  for (const point of corners) {
    if (Math.abs(point.x) > 1e-12) upper = Math.min(upper, halfWidth / Math.abs(point.x));
    if (Math.abs(point.y) > 1e-12) upper = Math.min(upper, halfHeight / Math.abs(point.y));
  }
  if (!(upper > 0) || !Number.isFinite(upper)) return 0;
  const radius = shape.kind === "rounded_rect"
    ? Math.max(0, Math.min(shape.radius, halfWidth, halfHeight))
    : 0;
  if (!(radius > 0)) return upper;
  const center = paperFitShapeCenter(shape);
  const inside = (scale: number) => corners.every(point => paperFitPointInside(
    shape,
    center.x + scale * point.x,
    center.y + scale * point.y,
  ));
  if (inside(upper)) return upper;
  let lower = 0;
  let high = upper;
  for (let index = 0; index < 64; index++) {
    const middle = (lower + high) / 2;
    if (inside(middle)) lower = middle;
    else high = middle;
  }
  return lower;
}

const isFinitePositive = (value: unknown): value is number =>
  typeof value === "number" && Number.isFinite(value) && value > 0;

const isRecord = (value: unknown): value is Record<string, unknown> =>
  value !== null && typeof value === "object" && !Array.isArray(value);

/**
 * Validate the serialized/structural part of a paper table and return its
 * structured first rejection.
 * `checkFrame` is false only while a live PaperTable constructor derives its
 * own width/height from the row and column arrays.
 */
export function paperTableStructureIssue(
  value: unknown,
  checkFrame = true,
): PaperTableStructureProblem | null {
  if (!isRecord(value)) return { code: "not-record" };

  const cells = value.cells;
  if (!Array.isArray(cells) || cells.length === 0) return { code: "cells-not-array" };
  if (cells.length > MAX_TABLE_ROWS) return { code: "too-many-rows", maximum: MAX_TABLE_ROWS };
  let columns = -1;
  for (let row = 0; row < cells.length; row++) {
    const line = cells[row];
    if (!Array.isArray(line) || line.length === 0) return { code: "row-not-array", row: row + 1 };
    if (columns === -1) columns = line.length;
    else if (line.length !== columns) {
      return { code: "row-length-mismatch", row: row + 1, actual: line.length, expected: columns };
    }
    if (columns > MAX_TABLE_COLUMNS) return { code: "too-many-columns", maximum: MAX_TABLE_COLUMNS };
    for (let column = 0; column < line.length; column++) {
      const cell = line[column];
      if (typeof cell !== "string") return { code: "cell-not-text", row: row + 1, column: column + 1 };
      if (cell.length > MAX_TABLE_CELL_CHARS) {
        return {
          code: "cell-too-long",
          row: row + 1,
          column: column + 1,
          length: cell.length,
          maximum: MAX_TABLE_CELL_CHARS,
        };
      }
    }
  }

  if (value.merges !== undefined) {
    if (!Array.isArray(value.merges)) return { code: "merges-not-array" };
    const rows = cells.length;
    const columns = cells[0].length;
    const occupied = new Map<string, number>();
    const seen: PaperTableMerge[] = [];
    for (let index = 0; index < value.merges.length; index++) {
      const merge = value.merges[index];
      if (!isRecord(merge)) return { code: "merge-not-record", index: index + 1 };
      const row = merge.row;
      const column = merge.column;
      const rowSpan = merge.rowSpan;
      const columnSpan = merge.columnSpan;
      if (
        !Number.isInteger(row) || !Number.isInteger(column) ||
        !Number.isInteger(rowSpan) || !Number.isInteger(columnSpan) ||
        (row as number) < 0 || (column as number) < 0 ||
        (rowSpan as number) < 1 || (columnSpan as number) < 1 ||
        (rowSpan as number) * (columnSpan as number) < 2
      ) {
        return { code: "merge-span-invalid", index: index + 1 };
      }
      const entry: PaperTableMerge = {
        row: row as number,
        column: column as number,
        rowSpan: rowSpan as number,
        columnSpan: columnSpan as number,
      };
      if (
        entry.row + entry.rowSpan > rows ||
        entry.column + entry.columnSpan > columns
      ) {
        return { code: "merge-out-of-bounds", index: index + 1 };
      }
      for (let r = entry.row; r < entry.row + entry.rowSpan; r++) {
        for (let c = entry.column; c < entry.column + entry.columnSpan; c++) {
          const key = `${r},${c}`;
          if (occupied.has(key)) return { code: "merge-overlap", index: index + 1 };
          occupied.set(key, index);
        }
      }
      seen.push(entry);
    }
    for (const entry of seen) {
      for (let r = entry.row; r < entry.row + entry.rowSpan; r++) {
        for (let c = entry.column; c < entry.column + entry.columnSpan; c++) {
          if (r === entry.row && c === entry.column) continue;
          if (cells[r][c] !== "") {
            return { code: "merge-covered-cell-not-empty", row: r + 1, column: c + 1 };
          }
        }
      }
    }
  }

  if (value.autoFitCells !== undefined) {
    if (!Array.isArray(value.autoFitCells)) return { code: "fit-cells-not-array" };
    const seen = new Set<string>();
    for (let index = 0; index < value.autoFitCells.length; index++) {
      const entry = value.autoFitCells[index];
      if (!isRecord(entry)) return { code: "fit-cell-not-record", index: index + 1 };
      const row = entry.row;
      const column = entry.column;
      if (
        !Number.isInteger(row) || !Number.isInteger(column) ||
        (row as number) < 0 || (row as number) >= cells.length ||
        (column as number) < 0 || (column as number) >= columns
      ) {
        return { code: "fit-cell-out-of-bounds", index: index + 1 };
      }
      const key = `${row},${column}`;
      if (seen.has(key)) return { code: "fit-cell-duplicate", index: index + 1 };
      seen.add(key);
    }
  }

  const columnWidths = value.columnWidths;
  if (!Array.isArray(columnWidths) || columnWidths.length !== columns) {
    return {
      code: "column-widths-count",
      expected: columns,
      ...(Array.isArray(columnWidths) ? { actual: columnWidths.length } : {}),
    };
  }
  let width = 0;
  for (let column = 0; column < columnWidths.length; column++) {
    const entry = columnWidths[column];
    if (!isFinitePositive(entry)) return { code: "column-width-not-positive", column: column + 1 };
    width += entry;
  }
  if (!(width > 0) || width > MAX_TABLE_EXTENT) return { code: "table-width-range" };

  const rowHeights = value.rowHeights;
  if (!Array.isArray(rowHeights) || rowHeights.length !== cells.length) {
    return {
      code: "row-heights-count",
      expected: cells.length,
      ...(Array.isArray(rowHeights) ? { actual: rowHeights.length } : {}),
    };
  }
  let height = 0;
  for (let row = 0; row < rowHeights.length; row++) {
    const entry = rowHeights[row];
    if (!isFinitePositive(entry)) return { code: "row-height-not-positive", row: row + 1 };
    height += entry;
  }
  if (!(height > 0) || height > MAX_TABLE_EXTENT) return { code: "table-height-range" };

  if (value.strokeWidth !== undefined) {
    if (!isFinitePositive(value.strokeWidth) || value.strokeWidth > MAX_TABLE_LINE_WIDTH) {
      return { code: "line-width-range", maximum: MAX_TABLE_LINE_WIDTH };
    }
  }
  if (value.fontFamily !== undefined) {
    if (
      typeof value.fontFamily !== "string" ||
      !value.fontFamily.trim() ||
      value.fontFamily.length > MAX_TABLE_FONT_FAMILY_CHARS
    ) {
      return { code: "font-family-invalid", maximum: MAX_TABLE_FONT_FAMILY_CHARS };
    }
    if (/[\u0000-\u001f\u007f]/.test(value.fontFamily)) return { code: "font-family-control" };
  }
  if (value.fontSize !== undefined) {
    if (!isFinitePositive(value.fontSize) || value.fontSize > MAX_TABLE_FONT_SIZE) {
      return { code: "font-size-range", maximum: MAX_TABLE_FONT_SIZE };
    }
  }
  if (value.fontWeight !== undefined && value.fontWeight !== "normal" && value.fontWeight !== "bold") {
    return { code: "font-weight-invalid" };
  }
  if (value.fontStyle !== undefined && value.fontStyle !== "normal" && value.fontStyle !== "italic") {
    return { code: "font-style-invalid" };
  }
  if (value.textAlign !== undefined && !["left", "center", "right"].includes(String(value.textAlign))) {
    return { code: "text-align-invalid" };
  }
  if (value.lineHeight !== undefined) {
    if (!isFinitePositive(value.lineHeight) || value.lineHeight > MAX_TABLE_LINE_HEIGHT) {
      return { code: "line-height-range", maximum: MAX_TABLE_LINE_HEIGHT };
    }
  }
  if (value.underline !== undefined && typeof value.underline !== "boolean") {
    return { code: "underline-invalid" };
  }
  if (value.fill !== undefined && typeof value.fill !== "string") {
    return { code: "text-color-invalid" };
  }

  if (checkFrame) {
    if (!isFinitePositive(value.width) || Math.abs(value.width - width) > 0.05) {
      return { code: "table-width-mismatch" };
    }
    if (!isFinitePositive(value.height) || Math.abs(value.height - height) > 0.05) {
      return { code: "table-height-mismatch" };
    }
  }
  return null;
}

/** English diagnostic text for the first structural rejection. */
export function paperTableStructureProblem(value: unknown, checkFrame = true): string | null {
  const issue = paperTableStructureIssue(value, checkFrame);
  return issue ? paperTableStructureProblemMessage(issue) : null;
}

/** Map a point in the table's own local coordinates (origin at its centre) to
 *  a cell. The inverse Fabric transform is applied by the caller, so moved,
 *  scaled, flipped or rotated tables resolve the same cell underneath the
 *  pointer. */
export function paperTableCellAtPoint(
  localX: number,
  localY: number,
  columnWidths: readonly number[],
  rowHeights: readonly number[],
): PaperTableCellPosition | null {
  if (!Number.isFinite(localX) || !Number.isFinite(localY) || !columnWidths.length || !rowHeights.length) {
    return null;
  }
  const width = columnWidths.reduce((sum, entry) => sum + entry, 0);
  const height = rowHeights.reduce((sum, entry) => sum + entry, 0);
  if (!(width > 0) || !(height > 0)) return null;
  const x = localX + width / 2;
  const y = localY + height / 2;
  if (x < 0 || x > width || y < 0 || y > height) return null;
  let column = 0;
  let accumulated = 0;
  for (; column < columnWidths.length - 1; column++) {
    accumulated += columnWidths[column];
    if (x <= accumulated) break;
  }
  let row = 0;
  accumulated = 0;
  for (; row < rowHeights.length - 1; row++) {
    accumulated += rowHeights[row];
    if (y <= accumulated) break;
  }
  return { row, column };
}

/** Break text into lines that fit a cell width. Explicit newlines are kept;
 *  Latin text preferably wraps at spaces while unbroken runs (for example
 *  Chinese or product codes) wrap per grapheme. */
export function wrapTableCellText(
  text: string,
  maxWidth: number,
  measure: (text: string) => number,
): string[] {
  const normalized = text.replace(/\r\n?/g, "\n");
  const lines: string[] = [];
  for (const paragraph of normalized.split("\n")) {
    if (!paragraph) {
      lines.push("");
      continue;
    }
    if (!(maxWidth > 0)) {
      lines.push(paragraph);
      continue;
    }
    let current = "";
    for (const char of Array.from(paragraph)) {
      if (!current) {
        current = char;
        continue;
      }
      const candidate = current + char;
      if (measure(candidate) <= maxWidth) {
        current = candidate;
        continue;
      }
      if (char === " ") {
        lines.push(current);
        current = "";
        continue;
      }
      const lastSpace = current.lastIndexOf(" ");
      if (lastSpace > 0) {
        lines.push(current.slice(0, lastSpace));
        current = (current.slice(lastSpace + 1) + char).replace(/^ +/, "");
      } else {
        lines.push(current);
        current = char;
      }
    }
    lines.push(current);
  }
  return lines.length ? lines : [""];
}

export type PaperTableCellTextMetrics = {
  width: number;
  ascent?: number;
  descent?: number;
};

/** Measures a single line of table text as it will be painted at a candidate
 *  font size. The returned width includes any ink overhang so wrapping and fit
 *  checks keep strokes inside the cell's content box. */
export type PaperTableCellTextMeasure = (text: string, fontSize: number) => PaperTableCellTextMetrics;

/** A merged cell may adapt its own font size so joined cell text stays fully
 *  visible, but never below half the table size or 8 document pixels. Larger
 *  content is rejected before a merge changes the document. */
export const MIN_MERGED_CELL_FONT_SIZE = 8;
export const MIN_MERGED_CELL_FONT_SCALE = 0.5;

export function paperTableMergedMinFontSize(fontSize: number): number {
  if (!Number.isFinite(fontSize) || fontSize <= 0) return 0.1;
  return Math.min(fontSize, Math.max(MIN_MERGED_CELL_FONT_SIZE, fontSize * MIN_MERGED_CELL_FONT_SCALE));
}

/** A split anchor keeps the merged text in a single cell. For normal label
 *  text its adaptive font never shrinks below the shared absolute 8 px
 *  readability floor; content that cannot fit there must be rejected before
 *  the table changes. The already tiny 240×96 default table (an 11 px base
 *  font) keeps a proportional floor so its existing four-line drafts remain
 *  splittable. */
export function paperTableSplitMinFontSize(fontSize: number): number {
  const base = Number.isFinite(fontSize) && fontSize > 0 ? fontSize : 0.1;
  if (base < MIN_MERGED_CELL_FONT_SIZE * 1.5) {
    return Math.max(0.1, Math.min(base, base * 0.25));
  }
  return Math.min(base, MIN_MERGED_CELL_FONT_SIZE);
}

export type PaperTableCellTextLayout = {
  fontSize: number;
  lineHeight: number;
  padding: number;
  contentWidth: number;
  contentHeight: number;
  innerWidth: number;
  lines: string[];
  lineWidths: number[];
  totalHeight: number;
  fits: boolean;
};

export type PaperTableCellTextLayoutOptions = {
  text: string;
  cellWidth: number;
  cellHeight: number;
  lineWidth: number;
  fontSize: number;
  lineHeightFactor: number;
  measure: PaperTableCellTextMeasure;
  /** Optional lower bound for adapting the font size. When omitted the base
   *  font size is used unchanged. */
  minFontSize?: number;
};

const tableTextPadding = (cellWidth: number, cellHeight: number, fontSize: number) =>
  Math.max(1, Math.min(6, Math.min(cellWidth, cellHeight) * 0.12, fontSize * 0.35));

const layoutPaperTableCellAt = (
  options: PaperTableCellTextLayoutOptions,
  fontSize: number,
): PaperTableCellTextLayout => {
  const safeSize = Math.max(0.1, Number.isFinite(fontSize) ? fontSize : options.fontSize);
  const lineWidth = Number.isFinite(options.lineWidth) && options.lineWidth > 0
    ? options.lineWidth : 2;
  const factor = Number.isFinite(options.lineHeightFactor) && options.lineHeightFactor > 0
    ? options.lineHeightFactor : 1.2;
  const contentWidth = options.cellWidth - lineWidth;
  const contentHeight = options.cellHeight - lineWidth;
  const padding = tableTextPadding(options.cellWidth, options.cellHeight, safeSize);
  const innerWidth = contentWidth - padding * 2;
  const horizontalMargin = Math.max(1, safeSize * 0.06);
  const verticalMargin = Math.max(1, safeSize * 0.04);
  const wrapWidth = innerWidth - horizontalMargin * 2;
  const lineHeight = Math.max(0.1, safeSize * factor);
  if (!(contentWidth > 0) || !(contentHeight > 0) || !(wrapWidth > 0)) {
    let lines: string[] = [""];
    if (options.text) {
      try {
        lines = wrapTableCellText(options.text, Math.max(0.01, wrapWidth), line => Math.max(0, options.measure(line, safeSize).width || 0));
      } catch {
        lines = [options.text];
      }
    }
    return {
      fontSize: safeSize,
      lineHeight,
      padding,
      contentWidth: Math.max(0, contentWidth),
      contentHeight: Math.max(0, contentHeight),
      innerWidth: Math.max(0, innerWidth),
      lines,
      lineWidths: lines.map(() => Infinity),
      totalHeight: Infinity,
      fits: false,
    };
  }
  const measureWidth = (line: string) => {
    const width = options.measure(line, safeSize).width;
    return Number.isFinite(width) && width > 0 ? width : 0;
  };
  const lines = options.text ? wrapTableCellText(options.text, wrapWidth, measureWidth) : [""];
  const lineWidths = lines.map(line => line ? measureWidth(line) : 0);
  let inkHeight = 0;
  for (const line of lines) {
    if (!line) continue;
    const metrics = options.measure(line, safeSize);
    const ascent = typeof metrics.ascent === "number" && Number.isFinite(metrics.ascent)
      ? Math.abs(metrics.ascent) : safeSize * 0.8;
    const descent = typeof metrics.descent === "number" && Number.isFinite(metrics.descent)
      ? Math.abs(metrics.descent) : safeSize * 0.2;
    inkHeight = Math.max(inkHeight, ascent + descent);
  }
  if (!(inkHeight > 0)) inkHeight = safeSize * 0.8;
  const count = Math.max(1, lines.length);
  const totalHeight = Math.max(count * lineHeight, (count - 1) * lineHeight + inkHeight);
  const widthFits = lineWidths.every(width => width <= wrapWidth + 1e-6);
  const heightFits = totalHeight <= contentHeight - 2 * verticalMargin + 1e-6;
  return {
    fontSize: safeSize,
    lineHeight,
    padding,
    contentWidth,
    contentHeight,
    innerWidth,
    lines,
    lineWidths,
    totalHeight,
    fits: widthFits && heightFits,
  };
};

/**
 * Lay out one cell's text. Without `minFontSize` the base size is kept even
 * when the text overflows, preserving the legacy single-cell clipping rule.
 * With a smaller minimum the largest fitting font size is selected between
 * the bounds; when nothing fits the result reports `fits: false`.
 */
export function layoutPaperTableCellText(options: PaperTableCellTextLayoutOptions): PaperTableCellTextLayout {
  const baseSize = Number.isFinite(options.fontSize) && options.fontSize > 0
    ? options.fontSize : 0.1;
  const requestedMin = options.minFontSize === undefined
    ? baseSize
    : (Number.isFinite(options.minFontSize) && options.minFontSize > 0
      ? Math.min(options.minFontSize, baseSize) : baseSize);
  const base = layoutPaperTableCellAt(options, baseSize);
  if (base.fits || !(requestedMin < baseSize)) return base;
  const minimum = layoutPaperTableCellAt(options, requestedMin);
  if (!minimum.fits) return minimum;
  let low = requestedMin;
  let high = baseSize;
  for (let index = 0; index < 24; index++) {
    const middle = (low + high) / 2;
    if (layoutPaperTableCellAt(options, middle).fits) low = middle;
    else high = middle;
  }
  const rounded = Math.max(requestedMin, Math.floor(low * 100) / 100);
  const roundedLayout = layoutPaperTableCellAt(options, rounded);
  return roundedLayout.fits ? roundedLayout : layoutPaperTableCellAt(options, low);
}

const paperTableCellLayoutOptions = (
  text: string,
  cellWidth: number,
  cellHeight: number,
  fit: PaperTableMergeFitOptions,
) => ({
  text,
  cellWidth,
  cellHeight,
  lineWidth: fit.strokeWidth,
  fontSize: fit.fontSize,
  lineHeightFactor: fit.lineHeight,
  measure: fit.measure,
});

const paperTableMergedTextFits = (
  text: string,
  cellWidth: number,
  cellHeight: number,
  fit: PaperTableMergeFitOptions,
): boolean => layoutPaperTableCellText({
  ...paperTableCellLayoutOptions(text, cellWidth, cellHeight, fit),
  minFontSize: paperTableMergedMinFontSize(fit.fontSize),
}).fits;

const paperTableSplitAnchorFit = (
  text: string,
  cellWidth: number,
  cellHeight: number,
  fit?: PaperTableMergeFitOptions,
): { ok: true; needsFit: boolean } | { ok: false } => {
  if (!text) return { ok: true, needsFit: false };
  if (!fit) return { ok: true, needsFit: true };
  const options = paperTableCellLayoutOptions(text, cellWidth, cellHeight, fit);
  if (layoutPaperTableCellText(options).fits) return { ok: true, needsFit: false };
  const fitted = layoutPaperTableCellText({
    ...options,
    minFontSize: paperTableSplitMinFontSize(fit.fontSize),
  });
  return fitted.fits ? { ok: true, needsFit: true } : { ok: false };
};

const paperTableCellRegionSize = (
  model: PaperTableModel,
  row: number,
  column: number,
  rowSpan: number,
  columnSpan: number,
): { width: number; height: number } => {
  let width = 0;
  for (let index = column; index < column + columnSpan; index++) width += model.columnWidths[index];
  let height = 0;
  for (let index = row; index < row + rowSpan; index++) height += model.rowHeights[index];
  return { width, height };
};

/** Union of two inclusive cell rectangles, used by both directions of a
 *  pointer drag so complete start and focus regions stay selected. */
export function paperTableRectUnion(first: PaperTableRect, second: PaperTableRect): PaperTableRect {
  return {
    top: Math.min(first.top, second.top),
    left: Math.min(first.left, second.left),
    bottom: Math.max(first.bottom, second.bottom),
    right: Math.max(first.right, second.right),
  };
}

/** Copy a validated table model so callers can plan operations without
 *  sharing arrays with the live Fabric object. */
export function clonePaperTableModel(model: PaperTableModel): PaperTableModel {
  return {
    cells: model.cells.map(row => [...row]),
    columnWidths: [...model.columnWidths],
    rowHeights: [...model.rowHeights],
    merges: model.merges.map(merge => ({ ...merge })),
    ...(model.autoFitCells
      ? { autoFitCells: model.autoFitCells.map(entry => ({ ...entry })) }
      : {}),
  };
}

const sortAutoFitCells = (entries: readonly PaperTableCellPosition[]): PaperTableCellPosition[] =>
  entries.map(entry => ({ row: entry.row, column: entry.column }))
    .sort((a, b) => a.row - b.row || a.column - b.column);

const setAutoFitCells = (model: PaperTableModel, entries: readonly PaperTableCellPosition[]) => {
  if (entries.length) model.autoFitCells = sortAutoFitCells(entries);
  else delete model.autoFitCells;
};

const positionInsideRect = (row: number, column: number, rect: PaperTableRect): boolean =>
  row >= rect.top && row <= rect.bottom && column >= rect.left && column <= rect.right;

const sortMerges = (merges: readonly PaperTableMerge[]): PaperTableMerge[] =>
  merges.map(merge => ({ ...merge }))
    .sort((a, b) => a.row - b.row || a.column - b.column || a.rowSpan - b.rowSpan || a.columnSpan - b.columnSpan);

export function paperTableMergeAt(
  merges: readonly PaperTableMerge[],
  row: number,
  column: number,
): PaperTableMerge | null {
  for (const merge of merges) {
    if (
      row >= merge.row && row < merge.row + merge.rowSpan &&
      column >= merge.column && column < merge.column + merge.columnSpan
    ) return merge;
  }
  return null;
}

/** Top-left cell that owns the content and geometry of a (possibly merged) cell. */
export function paperTableMergeAnchor(
  merges: readonly PaperTableMerge[],
  row: number,
  column: number,
): PaperTableCellPosition {
  const merge = paperTableMergeAt(merges, row, column);
  return merge ? { row: merge.row, column: merge.column } : { row, column };
}

export function paperTableMergeIntersectsRect(merge: PaperTableMerge, rect: PaperTableRect): boolean {
  return merge.row <= rect.bottom && merge.row + merge.rowSpan - 1 >= rect.top &&
    merge.column <= rect.right && merge.column + merge.columnSpan - 1 >= rect.left;
}

export function paperTableMergeInsideRect(merge: PaperTableMerge, rect: PaperTableRect): boolean {
  return merge.row >= rect.top && merge.row + merge.rowSpan - 1 <= rect.bottom &&
    merge.column >= rect.left && merge.column + merge.columnSpan - 1 <= rect.right;
}

export function paperTableMergesIntersectingRect(
  merges: readonly PaperTableMerge[],
  rect: PaperTableRect,
): PaperTableMerge[] {
  return merges.filter(merge => paperTableMergeIntersectsRect(merge, rect));
}

/** Normalize an anchor/focus selection into an inclusive cell rectangle. */
export function paperTableSelectionRect(
  kind: PaperTableSelectionKind,
  anchorRow: number,
  anchorColumn: number,
  focusRow: number,
  focusColumn: number,
  rowCount: number,
  columnCount: number,
): PaperTableRect | null {
  if (!Number.isInteger(rowCount) || !Number.isInteger(columnCount) ||
      rowCount < 1 || columnCount < 1) return null;
  const clamp = (value: number, maximum: number) =>
    Number.isFinite(value) ? Math.min(Math.max(0, Math.floor(value)), maximum - 1) : 0;
  const rowA = clamp(anchorRow, rowCount);
  const rowB = clamp(focusRow, rowCount);
  const columnA = clamp(anchorColumn, columnCount);
  const columnB = clamp(focusColumn, columnCount);
  if (kind === "all") {
    return { top: 0, left: 0, bottom: rowCount - 1, right: columnCount - 1 };
  }
  if (kind === "rows") {
    return {
      top: Math.min(rowA, rowB),
      bottom: Math.max(rowA, rowB),
      left: 0,
      right: columnCount - 1,
    };
  }
  if (kind === "columns") {
    return {
      top: 0,
      bottom: rowCount - 1,
      left: Math.min(columnA, columnB),
      right: Math.max(columnA, columnB),
    };
  }
  return {
    top: Math.min(rowA, rowB),
    bottom: Math.max(rowA, rowB),
    left: Math.min(columnA, columnB),
    right: Math.max(columnA, columnB),
  };
}

const validRect = (
  rect: PaperTableRect,
  rowCount: number,
  columnCount: number,
): boolean =>
  Number.isInteger(rect.top) && Number.isInteger(rect.left) &&
  Number.isInteger(rect.bottom) && Number.isInteger(rect.right) &&
  rect.top >= 0 && rect.left >= 0 &&
  rect.bottom >= rect.top && rect.right >= rect.left &&
  rect.bottom < rowCount && rect.right < columnCount;

const modelWidth = (model: PaperTableModel) =>
  model.columnWidths.reduce((total, value) => total + value, 0);
const modelHeight = (model: PaperTableModel) =>
  model.rowHeights.reduce((total, value) => total + value, 0);

/** Insert one empty row before `at` (0..rowCount). The new row copies the
 *  reference row's height. Insertions at a boundary inside an existing merge
 *  expand that merge instead of leaving an illegal partial structure. */
export function insertPaperTableRow(
  model: PaperTableModel,
  at: number,
  referenceRow?: number,
): PaperTableInsertPlan {
  const rows = model.cells.length;
  const columns = model.cells[0]?.length ?? 0;
  if (!Number.isInteger(at) || at < 0 || at > rows || columns < 1) {
    return { ok: false, problem: { code: "out-of-range" } };
  }
  if (rows >= MAX_TABLE_ROWS) {
    return { ok: false, problem: { code: "too-many-rows", maximum: MAX_TABLE_ROWS } };
  }
  const reference = referenceRow !== undefined && Number.isInteger(referenceRow) &&
    referenceRow >= 0 && referenceRow < rows
    ? referenceRow
    : Math.min(Math.max(at, 0), rows - 1);
  const height = model.rowHeights[reference];
  const safeHeight = Number.isFinite(height) && height > 0 ? height : modelHeight(model) / rows;
  if (!(safeHeight > 0) || modelHeight(model) + safeHeight > MAX_TABLE_EXTENT) {
    return { ok: false, problem: { code: "table-height-range" } };
  }
  const next = clonePaperTableModel(model);
  next.cells.splice(at, 0, Array.from({ length: columns }, () => ""));
  next.rowHeights.splice(at, 0, safeHeight);
  next.merges = sortMerges(model.merges.map(merge => {
    if (at <= merge.row) return { ...merge, row: merge.row + 1 };
    if (at < merge.row + merge.rowSpan) return { ...merge, rowSpan: merge.rowSpan + 1 };
    return { ...merge };
  }));
  if (model.autoFitCells?.length) {
    setAutoFitCells(next, model.autoFitCells.map(entry =>
      at <= entry.row ? { row: entry.row + 1, column: entry.column } : { ...entry }));
  }
  return { ok: true, model: next, index: at };
}

/** Insert one empty column before `at` (0..columnCount). The new column
 *  copies the reference column's width. */
export function insertPaperTableColumn(
  model: PaperTableModel,
  at: number,
  referenceColumn?: number,
): PaperTableInsertPlan {
  const rows = model.cells.length;
  const columns = model.cells[0]?.length ?? 0;
  if (!Number.isInteger(at) || at < 0 || at > columns || rows < 1) {
    return { ok: false, problem: { code: "out-of-range" } };
  }
  if (columns >= MAX_TABLE_COLUMNS) {
    return { ok: false, problem: { code: "too-many-columns", maximum: MAX_TABLE_COLUMNS } };
  }
  const reference = referenceColumn !== undefined && Number.isInteger(referenceColumn) &&
    referenceColumn >= 0 && referenceColumn < columns
    ? referenceColumn
    : Math.min(Math.max(at, 0), columns - 1);
  const width = model.columnWidths[reference];
  const safeWidth = Number.isFinite(width) && width > 0 ? width : modelWidth(model) / columns;
  if (!(safeWidth > 0) || modelWidth(model) + safeWidth > MAX_TABLE_EXTENT) {
    return { ok: false, problem: { code: "table-width-range" } };
  }
  const next = clonePaperTableModel(model);
  next.cells = next.cells.map(row => {
    const copy = [...row];
    copy.splice(at, 0, "");
    return copy;
  });
  next.columnWidths.splice(at, 0, safeWidth);
  next.merges = sortMerges(model.merges.map(merge => {
    if (at <= merge.column) return { ...merge, column: merge.column + 1 };
    if (at < merge.column + merge.columnSpan) return { ...merge, columnSpan: merge.columnSpan + 1 };
    return { ...merge };
  }));
  if (model.autoFitCells?.length) {
    setAutoFitCells(next, model.autoFitCells.map(entry =>
      at <= entry.column ? { row: entry.row, column: entry.column + 1 } : { ...entry }));
  }
  return { ok: true, model: next, index: at };
}

/** Delete rows `top..bottom` (inclusive). The last remaining row cannot be
 *  deleted. Merges shrink, move or are removed as needed; when a surviving
 *  merge loses its anchor row, the anchor text follows to the new top-left
 *  cell instead of emitting a partially covered anchor. When fit options are
 *  supplied, every affected surviving merge is checked against the post-delete
 *  position and size: still-merged regions keep the merged readability floor,
 *  collapsed single cells use the split-origin fit marker and floor, and
 *  unreadable results are rejected before the document changes. */
export function deletePaperTableRows(
  model: PaperTableModel,
  top: number,
  bottom: number = top,
  fit?: PaperTableMergeFitOptions,
): PaperTableDeletePlan {
  const rows = model.cells.length;
  const columns = model.cells[0]?.length ?? 0;
  if (!Number.isInteger(top) || !Number.isInteger(bottom) || top < 0 || bottom < top || bottom >= rows ||
      columns < 1) {
    return { ok: false, problem: { code: "out-of-range" } };
  }
  const count = bottom - top + 1;
  if (count >= rows) return { ok: false, problem: { code: "last-row" } };

  const remainingRows: number[] = [];
  const newRowOfOld = new Map<number, number>();
  for (let row = 0; row < rows; row++) {
    if (row >= top && row <= bottom) continue;
    newRowOfOld.set(row, remainingRows.length);
    remainingRows.push(row);
  }
  const next: PaperTableModel = {
    cells: remainingRows.map(row => [...model.cells[row]]),
    columnWidths: [...model.columnWidths],
    rowHeights: remainingRows.map(row => model.rowHeights[row]),
    merges: [],
  };
  const preserved = new Set<string>();
  const affected: PaperTableMerge[] = [];
  for (const merge of model.merges) {
    const start = merge.row;
    const end = merge.row + merge.rowSpan - 1;
    const overlapStart = Math.max(start, top);
    const overlapEnd = Math.min(end, bottom);
    const overlap = Math.max(0, overlapEnd - overlapStart + 1);
    if (overlap === 0) {
      const row = start < top ? start : start - count;
      next.merges.push({ ...merge, row });
      continue;
    }
    if (overlap === merge.rowSpan) continue;
    const survivingRows: number[] = [];
    for (let row = start; row <= end; row++) {
      if (row < top || row > bottom) survivingRows.push(row);
    }
    const newRow = newRowOfOld.get(survivingRows[0])!;
    const rowSpan = survivingRows.length;
    const anchorDeleted = start >= top && start <= bottom;
    if (anchorDeleted) {
      preserved.add(`${start},${merge.column}`);
      next.cells[newRow][merge.column] = model.cells[start][merge.column];
    }
    if (rowSpan > 1 || merge.columnSpan > 1) {
      next.merges.push({ row: newRow, column: merge.column, rowSpan, columnSpan: merge.columnSpan });
    }
    affected.push({ row: newRow, column: merge.column, rowSpan, columnSpan: merge.columnSpan });
  }
  next.merges = sortMerges(next.merges);
  const fitPositions = new Map<string, PaperTableCellPosition>();
  if (model.autoFitCells?.length) {
    for (const entry of model.autoFitCells) {
      const row = newRowOfOld.get(entry.row);
      if (row !== undefined) {
        fitPositions.set(`${row},${entry.column}`, { row, column: entry.column });
      }
    }
  }
  for (const region of affected) {
    const text = next.cells[region.row][region.column];
    if (!text) continue;
    const size = paperTableCellRegionSize(
      next, region.row, region.column, region.rowSpan, region.columnSpan,
    );
    if (region.rowSpan > 1 || region.columnSpan > 1) {
      if (fit && !paperTableMergedTextFits(text, size.width, size.height, fit)) {
        return { ok: false, problem: { code: "delete-text-does-not-fit" } };
      }
    } else {
      const check = paperTableSplitAnchorFit(text, size.width, size.height, fit);
      if (!check.ok) return { ok: false, problem: { code: "delete-text-does-not-fit" } };
      if (check.needsFit) {
        fitPositions.set(`${region.row},${region.column}`, { row: region.row, column: region.column });
      }
    }
  }
  if (model.autoFitCells?.length || fitPositions.size) {
    setAutoFitCells(next, [...fitPositions.values()]);
  }
  const lost: PaperTableTextSource[] = [];
  for (let row = top; row <= bottom; row++) {
    for (let column = 0; column < columns; column++) {
      const text = model.cells[row][column];
      if (!text || preserved.has(`${row},${column}`)) continue;
      lost.push({ row, column, text });
    }
  }
  return { ok: true, model: next, lost };
}

/** Delete columns `left..right` (inclusive), preserving a surviving merge's
 *  anchor text and refusing to remove the last remaining column. Fit checks
 *  and collapsed-cell markers follow the same rules as row deletion. */
export function deletePaperTableColumns(
  model: PaperTableModel,
  left: number,
  right: number = left,
  fit?: PaperTableMergeFitOptions,
): PaperTableDeletePlan {
  const rows = model.cells.length;
  const columns = model.cells[0]?.length ?? 0;
  if (!Number.isInteger(left) || !Number.isInteger(right) || left < 0 || right < left || right >= columns ||
      rows < 1) {
    return { ok: false, problem: { code: "out-of-range" } };
  }
  const count = right - left + 1;
  if (count >= columns) return { ok: false, problem: { code: "last-column" } };

  const remainingColumns: number[] = [];
  const newColumnOfOld = new Map<number, number>();
  for (let column = 0; column < columns; column++) {
    if (column >= left && column <= right) continue;
    newColumnOfOld.set(column, remainingColumns.length);
    remainingColumns.push(column);
  }
  const next: PaperTableModel = {
    cells: model.cells.map(row => remainingColumns.map(column => row[column])),
    columnWidths: remainingColumns.map(column => model.columnWidths[column]),
    rowHeights: [...model.rowHeights],
    merges: [],
  };
  const preserved = new Set<string>();
  const affected: PaperTableMerge[] = [];
  for (const merge of model.merges) {
    const start = merge.column;
    const end = merge.column + merge.columnSpan - 1;
    const overlapStart = Math.max(start, left);
    const overlapEnd = Math.min(end, right);
    const overlap = Math.max(0, overlapEnd - overlapStart + 1);
    if (overlap === 0) {
      const column = start < left ? start : start - count;
      next.merges.push({ ...merge, column });
      continue;
    }
    if (overlap === merge.columnSpan) continue;
    const survivingColumns: number[] = [];
    for (let column = start; column <= end; column++) {
      if (column < left || column > right) survivingColumns.push(column);
    }
    const newColumn = newColumnOfOld.get(survivingColumns[0])!;
    const columnSpan = survivingColumns.length;
    const anchorDeleted = start >= left && start <= right;
    if (anchorDeleted) {
      preserved.add(`${merge.row},${start}`);
      next.cells[merge.row][newColumn] = model.cells[merge.row][start];
    }
    if (merge.rowSpan > 1 || columnSpan > 1) {
      next.merges.push({ row: merge.row, column: newColumn, rowSpan: merge.rowSpan, columnSpan });
    }
    affected.push({ row: merge.row, column: newColumn, rowSpan: merge.rowSpan, columnSpan });
  }
  next.merges = sortMerges(next.merges);
  const fitPositions = new Map<string, PaperTableCellPosition>();
  if (model.autoFitCells?.length) {
    for (const entry of model.autoFitCells) {
      const column = newColumnOfOld.get(entry.column);
      if (column !== undefined) {
        fitPositions.set(`${entry.row},${column}`, { row: entry.row, column });
      }
    }
  }
  for (const region of affected) {
    const text = next.cells[region.row][region.column];
    if (!text) continue;
    const size = paperTableCellRegionSize(
      next, region.row, region.column, region.rowSpan, region.columnSpan,
    );
    if (region.rowSpan > 1 || region.columnSpan > 1) {
      if (fit && !paperTableMergedTextFits(text, size.width, size.height, fit)) {
        return { ok: false, problem: { code: "delete-text-does-not-fit" } };
      }
    } else {
      const check = paperTableSplitAnchorFit(text, size.width, size.height, fit);
      if (!check.ok) return { ok: false, problem: { code: "delete-text-does-not-fit" } };
      if (check.needsFit) {
        fitPositions.set(`${region.row},${region.column}`, { row: region.row, column: region.column });
      }
    }
  }
  if (model.autoFitCells?.length || fitPositions.size) {
    setAutoFitCells(next, [...fitPositions.values()]);
  }
  const lost: PaperTableTextSource[] = [];
  for (let row = 0; row < rows; row++) {
    for (let column = left; column <= right; column++) {
      const text = model.cells[row][column];
      if (!text || preserved.has(`${row},${column}`)) continue;
      lost.push({ row, column, text });
    }
  }
  return { ok: true, model: next, lost };
}

export type PaperTableMergeFitOptions = {
  fontSize: number;
  lineHeight: number;
  strokeWidth: number;
  measure: PaperTableCellTextMeasure;
};

/**
 * Plan merging the exact rectangular selection into one cell anchored at its
 * top-left. The selection must either contain whole existing merges or avoid
 * them; a partial overlap is rejected instead of producing invalid geometry.
 * Text from every non-empty cell is joined in reading order with newlines.
 * When fit options are supplied, the joined text must also fit the resulting
 * merged cell at a readable font size before the document can change.
 */
export function mergePaperTableCells(
  model: PaperTableModel,
  rect: PaperTableRect,
  fit?: PaperTableMergeFitOptions,
): PaperTableMergePlan {
  const rows = model.cells.length;
  const columns = model.cells[0]?.length ?? 0;
  if (!validRect(rect, rows, columns)) {
    return { ok: false, problem: { code: "out-of-range" } };
  }
  const rowSpan = rect.bottom - rect.top + 1;
  const columnSpan = rect.right - rect.left + 1;
  if (rowSpan * columnSpan < 2) {
    return { ok: false, problem: { code: "merge-single-cell" } };
  }
  let exactExisting = false;
  const kept: PaperTableMerge[] = [];
  for (const merge of model.merges) {
    if (paperTableMergeInsideRect(merge, rect)) {
      if (
        merge.row === rect.top && merge.column === rect.left &&
        merge.rowSpan === rowSpan && merge.columnSpan === columnSpan
      ) exactExisting = true;
      continue;
    }
    if (paperTableMergeIntersectsRect(merge, rect)) {
      return { ok: false, problem: { code: "merge-partial-overlap" } };
    }
    kept.push({ ...merge });
  }
  if (exactExisting && kept.length === model.merges.length - 1) {
    return { ok: false, problem: { code: "merge-noop" } };
  }
  const texts: PaperTableTextSource[] = [];
  for (let row = rect.top; row <= rect.bottom; row++) {
    for (let column = rect.left; column <= rect.right; column++) {
      const text = model.cells[row][column];
      if (text) texts.push({ row, column, text });
    }
  }
  const text = texts.map(entry => entry.text).join("\n");
  if (text.length > MAX_TABLE_CELL_CHARS) {
    return {
      ok: false,
      problem: { code: "merge-text-too-long", length: text.length, maximum: MAX_TABLE_CELL_CHARS },
    };
  }
  if (fit && text) {
    let cellWidth = 0;
    for (let column = rect.left; column <= rect.right; column++) cellWidth += model.columnWidths[column];
    let cellHeight = 0;
    for (let row = rect.top; row <= rect.bottom; row++) cellHeight += model.rowHeights[row];
    if (!paperTableMergedTextFits(text, cellWidth, cellHeight, fit)) {
      return { ok: false, problem: { code: "merge-text-does-not-fit" } };
    }
  }
  const next = clonePaperTableModel(model);
  for (let row = rect.top; row <= rect.bottom; row++) {
    for (let column = rect.left; column <= rect.right; column++) {
      next.cells[row][column] = "";
    }
  }
  next.cells[rect.top][rect.left] = text;
  next.merges = sortMerges([
    ...kept,
    { row: rect.top, column: rect.left, rowSpan, columnSpan },
  ]);
  if (model.autoFitCells?.length) {
    setAutoFitCells(next, model.autoFitCells.filter(entry =>
      !positionInsideRect(entry.row, entry.column, rect)));
  }
  const anchor = { row: rect.top, column: rect.left };
  const requiresConfirm = texts.length > 1;
  return { ok: true, model: next, texts, requiresConfirm, anchor, text };
}

/** Split every merged region touching the selected rectangle. Anchor text
 *  stays on its anchor cell; newly exposed cells begin empty. When fit
 *  options are supplied, the kept anchor text must remain completely legible
 *  in the narrower single cell; otherwise the split is rejected before the
 *  document changes. */
export function splitPaperTableCells(
  model: PaperTableModel,
  rect: PaperTableRect,
  fit?: PaperTableMergeFitOptions,
): PaperTableSplitPlan {
  const rows = model.cells.length;
  const columns = model.cells[0]?.length ?? 0;
  if (!validRect(rect, rows, columns)) {
    return { ok: false, problem: { code: "out-of-range" } };
  }
  const removed = model.merges.filter(merge => paperTableMergeIntersectsRect(merge, rect));
  if (removed.length === 0) return { ok: false, problem: { code: "split-no-merge" } };
  const removedSet = new Set<PaperTableMerge>(removed);
  const next = clonePaperTableModel(model);
  next.merges = sortMerges(model.merges.filter(merge => !removedSet.has(merge)));

  const insideRemoved = (row: number, column: number) =>
    removed.some(merge =>
      row >= merge.row && row < merge.row + merge.rowSpan &&
      column >= merge.column && column < merge.column + merge.columnSpan);
  const keptFitCells = (model.autoFitCells ?? []).filter(entry =>
    !insideRemoved(entry.row, entry.column));
  const newFitCells: PaperTableCellPosition[] = [];
  for (const merge of removed) {
    const row = merge.row;
    const column = merge.column;
    const text = next.cells[row][column];
    if (!text) continue;
    const check = paperTableSplitAnchorFit(
      text, model.columnWidths[column], model.rowHeights[row], fit,
    );
    if (!check.ok) return { ok: false, problem: { code: "split-text-does-not-fit" } };
    if (check.needsFit) newFitCells.push({ row, column });
  }
  setAutoFitCells(next, [...keptFitCells, ...newFitCells]);
  return { ok: true, model: next, splitCount: removed.length };
}
