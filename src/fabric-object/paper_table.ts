import * as fabric from "fabric";
import { fabricFontFamilyCss } from "$/utils/font_family";
import {
  MAX_TABLE_CELL_CHARS,
  MAX_TABLE_EXTENT,
  MAX_TABLE_FONT_SIZE,
  MAX_TABLE_LINE_HEIGHT,
  MAX_TABLE_LINE_WIDTH,
  clonePaperTableModel,
  deletePaperTableColumns,
  deletePaperTableRows,
  insertPaperTableColumn,
  insertPaperTableRow,
  layoutPaperTableCellText,
  mergePaperTableCells,
  paperTableCellAtPoint,
  paperTableMergeAnchor,
  paperTableMergeAt,
  paperTableSplitMinFontSize,
  paperTableStructureIssue,
  paperTableStructureProblemMessage,
  splitPaperTableCells,
  wrapTableCellText,
  type PaperTableCellPosition,
  type PaperTableCellTextMeasure,
  type PaperTableMerge,
  type PaperTableMergeFitOptions,
  type PaperTableModel,
  type PaperTableRect,
  type PaperTableStructureProblem,
} from "$/utils/paper_table";

export type PaperTableAlign = "left" | "center" | "right";
export type PaperTableFontWeight = "normal" | "bold";
export type PaperTableFontStyle = "normal" | "italic";

interface UniquePaperTableProps {
  cells: string[][];
  columnWidths: number[];
  rowHeights: number[];
  merges: PaperTableMerge[];
  autoFitCells: PaperTableCellPosition[];
  fontFamily: string;
  fontSize: number;
  fontWeight: PaperTableFontWeight;
  fontStyle: PaperTableFontStyle;
  underline: boolean;
  textAlign: PaperTableAlign;
  lineHeight: number;
}

export interface PaperTableProps extends fabric.FabricObjectProps, UniquePaperTableProps {}
export interface SerializedPaperTableProps extends fabric.SerializedObjectProps, UniquePaperTableProps {}

/** Canvas font string shared by the editor measurement helper and rendering. */
export function paperTableFontCss(
  table: Pick<PaperTable, "fontFamily" | "fontWeight" | "fontStyle">,
  fontSize: number,
): string {
  const weight = table.fontWeight === "bold" ? "bold" : "normal";
  const style = table.fontStyle === "italic" ? "italic" : "normal";
  return `${style} ${weight} ${fontSize}px ${fabricFontFamilyCss(table.fontFamily)}`;
}

function measureCanvasText(ctx: CanvasRenderingContext2D, text: string): ReturnType<PaperTableCellTextMeasure> {
  const metrics = ctx.measureText(text);
  const width = Number.isFinite(metrics.width) ? metrics.width : 0;
  const left = typeof metrics.actualBoundingBoxLeft === "number" && Number.isFinite(metrics.actualBoundingBoxLeft)
    ? Math.abs(metrics.actualBoundingBoxLeft) : 0;
  const right = typeof metrics.actualBoundingBoxRight === "number" && Number.isFinite(metrics.actualBoundingBoxRight)
    ? Math.abs(metrics.actualBoundingBoxRight) : 0;
  const ascent = typeof metrics.actualBoundingBoxAscent === "number" && Number.isFinite(metrics.actualBoundingBoxAscent)
    ? Math.abs(metrics.actualBoundingBoxAscent) : undefined;
  const descent = typeof metrics.actualBoundingBoxDescent === "number" && Number.isFinite(metrics.actualBoundingBoxDescent)
    ? Math.abs(metrics.actualBoundingBoxDescent) : undefined;
  return {
    width: Math.max(width, left + right),
    ...(ascent === undefined ? {} : { ascent }),
    ...(descent === undefined ? {} : { descent }),
  };
}

const TABLE_PROPS = [
  "cells", "columnWidths", "rowHeights", "merges", "autoFitCells", "fontFamily", "fontSize",
  "fontWeight", "fontStyle", "underline", "textAlign", "lineHeight",
] as const;

export const paperTableDefaultValues: Partial<fabric.TClassProperties<PaperTable>> = {
  cells: [["", ""], ["", ""], ["", ""]],
  columnWidths: [80, 80],
  rowHeights: [30, 30, 30],
  merges: [],
  autoFitCells: [],
  fontFamily: "Noto Sans Variable",
  fontSize: 14,
  fontWeight: "normal",
  fontStyle: "normal",
  underline: false,
  textAlign: "left",
  lineHeight: 1.2,
  fill: "#000000",
  stroke: "#000000",
  strokeWidth: 2,
  originX: "center",
  originY: "center",
};

const sum = (values: readonly number[]) => values.reduce((total, value) => total + value, 0);

export class InvalidPaperTableError extends Error {
  readonly reason: string;
  readonly problem?: PaperTableStructureProblem;

  constructor(problem: PaperTableStructureProblem | string = "invalid structure") {
    const reason = typeof problem === "string"
      ? problem
      : paperTableStructureProblemMessage(problem);
    super(`Invalid table structure: ${reason}`);
    this.name = "InvalidPaperTableError";
    this.reason = reason;
    if (typeof problem !== "string") this.problem = problem;
  }
}

/**
 * Editable paper table on the same Fabric canvas. The model keeps rows,
 * columns and cell strings separate from the rendered pixels, so scaling or
 * rotating the whole object never loses the structure, and every edit still
 * draws through the shared Canvas2D text and line pipeline used by previews
 * and printing. Selection outlines and cell-editing state belong to the
 * editor UI, never to this object's paint method.
 */
export class PaperTable<
    Props extends fabric.TOptions<PaperTableProps> = Partial<PaperTableProps>,
    SProps extends SerializedPaperTableProps = SerializedPaperTableProps,
    EventSpec extends fabric.ObjectEvents = fabric.ObjectEvents,
  >
  extends fabric.FabricObject<Props, SProps, EventSpec>
  implements PaperTableProps
{
  static override readonly type = "PaperTable";

  declare cells: string[][];
  declare columnWidths: number[];
  declare rowHeights: number[];
  declare merges: PaperTableMerge[];
  declare autoFitCells: PaperTableCellPosition[];
  declare fontFamily: string;
  declare fontSize: number;
  declare fontWeight: PaperTableFontWeight;
  declare fontStyle: PaperTableFontStyle;
  declare underline: boolean;
  declare textAlign: PaperTableAlign;
  declare lineHeight: number;

  constructor(options?: Props) {
    super();
    Object.assign(this, paperTableDefaultValues);
    this.setOptions(options);
    const problem = paperTableStructureIssue(this, false);
    if (problem) throw new InvalidPaperTableError(problem);
    // Every instance owns its arrays: defaults and serialized options may be
    // shared or reused by callers.
    this.cells = this.cells.map(row => [...row]);
    this.columnWidths = [...this.columnWidths];
    this.rowHeights = [...this.rowHeights];
    this.merges = this.merges.map(merge => ({ ...merge }));
    this.autoFitCells = (this.autoFitCells ?? []).map(entry => ({ ...entry }));
    this.width = sum(this.columnWidths);
    this.height = sum(this.rowHeights);
    this.objectCaching = false;
    this.lockScalingFlip = true;
    this.setCoords();
  }

  get rowCount() {
    return this.cells.length;
  }

  get columnCount() {
    return this.cells[0]?.length ?? 0;
  }

  override _set(key: string, value: any): this {
    super._set(key, value);
    if ((TABLE_PROPS as readonly string[]).includes(key) || key === "strokeWidth") {
      this.dirty = true;
    }
    return this;
  }

  private assignModel(patch: Partial<Pick<PaperTable,
    "cells" | "columnWidths" | "rowHeights" | "merges" | "autoFitCells" | "fontFamily" | "fontSize"
    | "fontWeight" | "fontStyle" | "underline" | "textAlign" | "lineHeight" | "strokeWidth">>) {
    Object.assign(this, patch);
    this.dirty = true;
  }

  /** Change one cell's text. Out-of-range positions and non-text values leave
   *  the table untouched and return false. */
  setCellText(row: number, column: number, text: string): boolean {
    if (!Number.isInteger(row) || !Number.isInteger(column) || typeof text !== "string") return false;
    if (row < 0 || row >= this.rowCount || column < 0 || column >= this.columnCount) return false;
    if (text.length > MAX_TABLE_CELL_CHARS) return false;
    if (this.cells[row][column] === text) return false;
    const cells = this.cells.map(line => [...line]);
    cells[row][column] = text;
    this.assignModel({ cells });
    return true;
  }

  setColumnWidth(index: number, value: number): boolean {
    if (!Number.isInteger(index) || index < 0 || index >= this.columnCount ||
        !Number.isFinite(value) || value <= 0 || value > MAX_TABLE_EXTENT) return false;
    if (this.columnWidths[index] === value) return false;
    const next = [...this.columnWidths];
    next[index] = value;
    if (sum(next) > MAX_TABLE_EXTENT) return false;
    const topLeft = this.getPointByOrigin("left", "top");
    this.assignModel({ columnWidths: next });
    this.width = sum(next);
    this.setPositionByOrigin(topLeft, "left", "top");
    this.setCoords();
    return true;
  }

  setRowHeight(index: number, value: number): boolean {
    if (!Number.isInteger(index) || index < 0 || index >= this.rowCount ||
        !Number.isFinite(value) || value <= 0 || value > MAX_TABLE_EXTENT) return false;
    if (this.rowHeights[index] === value) return false;
    const next = [...this.rowHeights];
    next[index] = value;
    if (sum(next) > MAX_TABLE_EXTENT) return false;
    const topLeft = this.getPointByOrigin("left", "top");
    this.assignModel({ rowHeights: next });
    this.height = sum(next);
    this.setPositionByOrigin(topLeft, "left", "top");
    this.setCoords();
    return true;
  }

  setLineWidth(value: number): boolean {
    if (!Number.isFinite(value) || value <= 0 || value > MAX_TABLE_LINE_WIDTH) return false;
    if (this.strokeWidth === value) return false;
    this.assignModel({ strokeWidth: value });
    this.setCoords();
    return true;
  }

  setFontSize(value: number): boolean {
    if (!Number.isFinite(value) || value <= 0 || value > MAX_TABLE_FONT_SIZE) return false;
    if (this.fontSize === value) return false;
    this.assignModel({ fontSize: value });
    return true;
  }

  setLineHeight(value: number): boolean {
    if (!Number.isFinite(value) || value <= 0 || value > MAX_TABLE_LINE_HEIGHT) return false;
    if (this.lineHeight === value) return false;
    this.assignModel({ lineHeight: value });
    return true;
  }

  tableModel(): PaperTableModel {
    return clonePaperTableModel({
      cells: this.cells,
      columnWidths: this.columnWidths,
      rowHeights: this.rowHeights,
      merges: this.merges,
      ...(this.autoFitCells.length ? { autoFitCells: this.autoFitCells } : {}),
    });
  }

  isAutoFitCell(row: number, column: number): boolean {
    return this.autoFitCells.some(entry => entry.row === row && entry.column === column);
  }

  mergeAt(row: number, column: number): PaperTableMerge | null {
    return paperTableMergeAt(this.merges, row, column);
  }

  /** Resolve a covered cell to the anchor that owns its text and geometry. */
  resolveCell(row: number, column: number): PaperTableCellPosition {
    return paperTableMergeAnchor(this.merges, row, column);
  }

  isCoveredCell(row: number, column: number): boolean {
    const merge = this.mergeAt(row, column);
    return Boolean(merge && (merge.row !== row || merge.column !== column));
  }

  /** Replace the structural model as one validated operation while keeping
   *  the table's top-left anchor fixed. Returns false and leaves the object
   *  unchanged when the next model would be invalid. */
  applyTableModel(model: PaperTableModel): boolean {
    const rows = model.cells.length;
    const columns = model.cells[0]?.length ?? 0;
    if (rows < 1 || columns < 1) return false;
    const width = sum(model.columnWidths);
    const height = sum(model.rowHeights);
    const candidate = {
      cells: model.cells.map(row => [...row]),
      columnWidths: [...model.columnWidths],
      rowHeights: [...model.rowHeights],
      merges: model.merges.map(merge => ({ ...merge })),
      autoFitCells: (model.autoFitCells ?? []).map(entry => ({ ...entry })),
      width,
      height,
    };
    if (paperTableStructureIssue(candidate, true)) return false;
    const topLeft = this.getPointByOrigin("left", "top");
    this.assignModel({
      cells: candidate.cells,
      columnWidths: candidate.columnWidths,
      rowHeights: candidate.rowHeights,
      merges: candidate.merges,
      autoFitCells: candidate.autoFitCells,
    });
    this.width = width;
    this.height = height;
    this.setPositionByOrigin(topLeft, "left", "top");
    this.setCoords();
    return true;
  }

  insertRowAt(at: number, referenceRow?: number): boolean {
    const plan = insertPaperTableRow(this.tableModel(), at, referenceRow);
    return plan.ok ? this.applyTableModel(plan.model) : false;
  }

  insertColumnAt(at: number, referenceColumn?: number): boolean {
    const plan = insertPaperTableColumn(this.tableModel(), at, referenceColumn);
    return plan.ok ? this.applyTableModel(plan.model) : false;
  }

  deleteRows(top: number, bottom: number = top, fit?: PaperTableMergeFitOptions): boolean {
    const plan = deletePaperTableRows(this.tableModel(), top, bottom, fit);
    return plan.ok ? this.applyTableModel(plan.model) : false;
  }

  deleteColumns(left: number, right: number = left, fit?: PaperTableMergeFitOptions): boolean {
    const plan = deletePaperTableColumns(this.tableModel(), left, right, fit);
    return plan.ok ? this.applyTableModel(plan.model) : false;
  }

  mergeCells(rect: PaperTableRect, fit?: PaperTableMergeFitOptions): boolean {
    const plan = mergePaperTableCells(this.tableModel(), rect, fit);
    return plan.ok ? this.applyTableModel(plan.model) : false;
  }

  splitCells(rect: PaperTableRect): boolean {
    const plan = splitPaperTableCells(this.tableModel(), rect);
    return plan.ok ? this.applyTableModel(plan.model) : false;
  }

  /** Local rectangle of a cell in document units relative to the table centre. */
  cellBounds(row: number, column: number) {
    if (!Number.isInteger(row) || !Number.isInteger(column) || row < 0 || column < 0 ||
        row >= this.rowCount || column >= this.columnCount) return null;
    let x = -this.width / 2;
    for (let index = 0; index < column; index++) x += this.columnWidths[index];
    let y = -this.height / 2;
    for (let index = 0; index < row; index++) y += this.rowHeights[index];
    return { left: x, top: y, width: this.columnWidths[column], height: this.rowHeights[row] };
  }

  /** Local rectangle of the merged region containing a cell, or the single
   *  cell when it is not merged. */
  cellRegionBounds(row: number, column: number) {
    if (!Number.isInteger(row) || !Number.isInteger(column) || row < 0 || column < 0 ||
        row >= this.rowCount || column >= this.columnCount) return null;
    const merge = this.mergeAt(row, column);
    if (!merge) return this.cellBounds(row, column);
    let x = -this.width / 2;
    for (let index = 0; index < merge.column; index++) x += this.columnWidths[index];
    let y = -this.height / 2;
    for (let index = 0; index < merge.row; index++) y += this.rowHeights[index];
    let width = 0;
    for (let index = merge.column; index < merge.column + merge.columnSpan; index++) {
      width += this.columnWidths[index];
    }
    let height = 0;
    for (let index = merge.row; index < merge.row + merge.rowSpan; index++) {
      height += this.rowHeights[index];
    }
    return { left: x, top: y, width, height };
  }

  /** Resolve the cell under a scene/document point after any Fabric transform. */
  cellAtScenePoint(sceneX: number, sceneY: number): PaperTableCellPosition | null {
    if (!Number.isFinite(sceneX) || !Number.isFinite(sceneY)) return null;
    const local = fabric.util.transformPoint(
      new fabric.Point(sceneX, sceneY),
      fabric.util.invertTransform(this.calcTransformMatrix()),
    );
    const cell = paperTableCellAtPoint(local.x, local.y, this.columnWidths, this.rowHeights);
    return cell ? this.resolveCell(cell.row, cell.column) : null;
  }

  override shouldCache() {
    return (this.ownCaching = false);
  }

  override _render(ctx: CanvasRenderingContext2D): void {
    const width = this.width;
    const height = this.height;
    if (!(width > 0) || !(height > 0)) return;
    const left = -width / 2;
    const top = -height / 2;
    const lineWidth = Math.max(0.01, Number.isFinite(this.strokeWidth) ? this.strokeWidth : 2);
    const strokeColor = typeof this.stroke === "string" && this.stroke && this.stroke !== "transparent"
      ? this.stroke : "#000000";
    const textColor = typeof this.fill === "string" && this.fill && this.fill !== "transparent"
      ? this.fill : "#000000";
    const rowTops = [top];
    for (const rowHeight of this.rowHeights) rowTops.push(rowTops[rowTops.length - 1] + rowHeight);
    const columnLefts = [left];
    for (const columnWidth of this.columnWidths) {
      columnLefts.push(columnLefts[columnLefts.length - 1] + columnWidth);
    }

    ctx.save();
    try {
      // Grid lines: outer frame plus each internal boundary segment once.
      // Segments inside a merged region are omitted; shared boundaries stay
      // a single stroke so merged and unmerged tables print the same width.
      ctx.strokeStyle = strokeColor;
      ctx.lineWidth = lineWidth;
      ctx.lineCap = "butt";
      ctx.lineJoin = "miter";
      ctx.beginPath();
      ctx.rect(left, top, width, height);
      for (let boundary = 1; boundary < this.columnCount; boundary++) {
        const x = columnLefts[boundary];
        let segmentStart: number | null = null;
        for (let row = 0; row < this.rowCount; row++) {
          const blocked = this.merges.some(merge =>
            merge.column < boundary && boundary < merge.column + merge.columnSpan &&
            row >= merge.row && row < merge.row + merge.rowSpan);
          if (blocked) {
            if (segmentStart !== null) {
              ctx.moveTo(x, segmentStart);
              ctx.lineTo(x, rowTops[row]);
              segmentStart = null;
            }
          } else if (segmentStart === null) {
            segmentStart = rowTops[row];
          }
        }
        if (segmentStart !== null) {
          ctx.moveTo(x, segmentStart);
          ctx.lineTo(x, rowTops[this.rowCount]);
        }
      }
      for (let boundary = 1; boundary < this.rowCount; boundary++) {
        const y = rowTops[boundary];
        let segmentStart: number | null = null;
        for (let column = 0; column < this.columnCount; column++) {
          const blocked = this.merges.some(merge =>
            merge.row < boundary && boundary < merge.row + merge.rowSpan &&
            column >= merge.column && column < merge.column + merge.columnSpan);
          if (blocked) {
            if (segmentStart !== null) {
              ctx.moveTo(segmentStart, y);
              ctx.lineTo(columnLefts[column], y);
              segmentStart = null;
            }
          } else if (segmentStart === null) {
            segmentStart = columnLefts[column];
          }
        }
        if (segmentStart !== null) {
          ctx.moveTo(segmentStart, y);
          ctx.lineTo(columnLefts[this.columnCount], y);
        }
      }
      ctx.stroke();

      if (this.fill !== "transparent") {
        const fontAt = (size: number) => paperTableFontCss(this, size);
        const lineHeightFactor = Number.isFinite(this.lineHeight) && this.lineHeight > 0
          ? this.lineHeight : 1.2;
        const baseLineHeight = Math.max(0.1, this.fontSize * lineHeightFactor);
        ctx.font = fontAt(this.fontSize);
        ctx.fillStyle = textColor;
        ctx.textBaseline = "middle";
        ctx.textAlign = "left";

        for (let row = 0; row < this.rowCount; row++) {
          for (let column = 0; column < this.columnCount; column++) {
            if (this.isCoveredCell(row, column)) continue;
            const merge = this.mergeAt(row, column);
            const cellLeft = merge ? columnLefts[merge.column] : columnLefts[column];
            const cellTop = merge ? rowTops[merge.row] : rowTops[row];
            let cellWidth = 0;
            if (merge) {
              for (let index = merge.column; index < merge.column + merge.columnSpan; index++) {
                cellWidth += this.columnWidths[index];
              }
            } else {
              cellWidth = this.columnWidths[column];
            }
            let cellHeight = 0;
            if (merge) {
              for (let index = merge.row; index < merge.row + merge.rowSpan; index++) {
                cellHeight += this.rowHeights[index];
              }
            } else {
              cellHeight = this.rowHeights[row];
            }
            const text = this.cells[row][column];
            const padding = Math.max(
              1,
              Math.min(6, Math.min(cellWidth, cellHeight) * 0.12, this.fontSize * 0.35),
            );
            const innerWidth = cellWidth - padding * 2;
            const innerHeight = cellHeight - lineWidth;
            if (!text || !(innerWidth > 0) || !(innerHeight > 0)) continue;

            let lines: string[];
            let lineHeight = baseLineHeight;
            let drawPadding = padding;
            let drawFontSize = this.fontSize;
            let contentLeft = cellLeft;
            let contentWidth = cellWidth;
            let measured: (line: string) => number;
            const fitCell = Boolean(merge) || this.isAutoFitCell(row, column);
            if (fitCell) {
              if (!(cellWidth - lineWidth > 0) || !(cellHeight - lineWidth > 0)) continue;
              const layout = layoutPaperTableCellText({
                text,
                cellWidth,
                cellHeight,
                lineWidth,
                fontSize: this.fontSize,
                lineHeightFactor,
                measure: (candidate, fontSize) => {
                  ctx.font = fontAt(fontSize);
                  return measureCanvasText(ctx, candidate);
                },
                // Merged drafts saved before fit checks existed may carry
                // more text than a new merge allows; shrink them instead of
                // silently clipping another line. Split-origin cells never
                // shrink below the shared readable floor.
                minFontSize: merge ? 0.1 : paperTableSplitMinFontSize(this.fontSize),
              });
              ctx.font = fontAt(layout.fontSize);
              lines = layout.lines;
              lineHeight = layout.lineHeight;
              drawPadding = layout.padding;
              drawFontSize = layout.fontSize;
              if (merge) {
                contentLeft = cellLeft + lineWidth / 2;
                contentWidth = cellWidth - lineWidth;
              }
              measured = line => ctx.measureText(line).width;
            } else {
              ctx.font = fontAt(this.fontSize);
              lines = wrapTableCellText(text, innerWidth, candidate => ctx.measureText(candidate).width);
              measured = line => ctx.measureText(line).width;
            }
            const totalHeight = lines.length * lineHeight;
            const firstCenter = totalHeight <= innerHeight
              ? cellTop + cellHeight / 2 - totalHeight / 2 + lineHeight / 2
              : cellTop + drawPadding + lineHeight / 2;
            ctx.save();
            ctx.beginPath();
            ctx.rect(cellLeft + lineWidth / 2, cellTop + lineWidth / 2,
              Math.max(0, cellWidth - lineWidth), Math.max(0, cellHeight - lineWidth));
            ctx.clip();
            for (let index = 0; index < lines.length; index++) {
              const line = lines[index];
              const centerY = firstCenter + index * lineHeight;
              const lineWidthValue = measured(line);
              let textX = contentLeft + drawPadding;
              if (this.textAlign === "center") {
                textX = cellLeft + cellWidth / 2 - lineWidthValue / 2;
                ctx.textAlign = "left";
              } else if (this.textAlign === "right") {
                textX = contentLeft + contentWidth - drawPadding - lineWidthValue;
                ctx.textAlign = "left";
              } else {
                ctx.textAlign = "left";
              }
              if (line) ctx.fillText(line, textX, centerY);
              if (this.underline && line) {
                const thickness = Math.max(1, drawFontSize * 0.06);
                ctx.fillRect(textX, centerY + drawFontSize * 0.36, lineWidthValue, thickness);
              }
            }
            ctx.restore();
          }
        }
      }
    } finally {
      ctx.restore();
    }
  }

  override toObject(propertiesToInclude: any[] = []) {
    const node = super.toObject([...TABLE_PROPS, ...propertiesToInclude]) as Record<string, unknown>;
    const { merges: _serializedMerges, autoFitCells: _serializedFitCells, ...rest } = node;
    return {
      ...rest,
      type: PaperTable.type,
      cells: this.cells.map(line => [...line]),
      columnWidths: [...this.columnWidths],
      rowHeights: [...this.rowHeights],
      ...(this.merges.length ? { merges: this.merges.map(merge => ({ ...merge })) } : {}),
      ...(this.autoFitCells.length
        ? { autoFitCells: this.autoFitCells.map(entry => ({ ...entry })) }
        : {}),
      fontFamily: this.fontFamily,
      fontSize: this.fontSize,
      fontWeight: this.fontWeight,
      fontStyle: this.fontStyle,
      underline: this.underline,
      textAlign: this.textAlign,
      lineHeight: this.lineHeight,
      labelDeskTableGeometry: "transform" as const,
      width: this.width,
      height: this.height,
      scaleX: this.scaleX,
      scaleY: this.scaleY,
      angle: this.angle,
      skewX: this.skewX,
      skewY: this.skewY,
      left: this.left,
      top: this.top,
      strokeWidth: this.strokeWidth,
    };
  }
}

fabric.classRegistry.setClass(PaperTable, "PaperTable");

export default PaperTable;
