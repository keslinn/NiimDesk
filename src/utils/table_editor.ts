// Geometry shared by the editor-only paper-table header/selection overlay and
// its pointer hit testing. Nothing here is serialized or sent to previews and
// printers; the overlay lives exclusively on the editor upper canvas.

import * as fabric from "fabric";
import type { PaperTableText } from "$/locale/paper_table";
import type PaperTable from "$/fabric-object/paper_table";
import {
  paperTableCellAtPoint,
  paperTableMergeAnchor,
  paperTableSelectionRect,
  type PaperTableCellPosition,
  type PaperTableRect,
  type PaperTableSelectionKind,
} from "$/utils/paper_table";

export const TABLE_OVERLAY_HEADER_PX = 16;

export type PaperTableEditorHit =
  | { kind: "corner" }
  | { kind: "row-header"; index: number }
  | { kind: "column-header"; index: number }
  | { kind: "cell"; row: number; column: number };

export function paperTableHeaderLocalSize(table: PaperTable, virtualZoom: number): number {
  const matrix = table.calcTransformMatrix();
  const determinant = matrix[0] * matrix[3] - matrix[1] * matrix[2];
  const scale = Math.max(1e-6, Math.sqrt(Math.abs(determinant)));
  const zoom = Number.isFinite(virtualZoom) && virtualZoom > 0 ? virtualZoom : 1;
  return TABLE_OVERLAY_HEADER_PX / (scale * zoom);
}

export function paperTableSceneToLocal(
  table: PaperTable,
  sceneX: number,
  sceneY: number,
): { x: number; y: number } | null {
  if (!Number.isFinite(sceneX) || !Number.isFinite(sceneY)) return null;
  const local = fabric.util.transformPoint(
    new fabric.Point(sceneX, sceneY),
    fabric.util.invertTransform(table.calcTransformMatrix()),
  );
  return { x: local.x, y: local.y };
}

function columnAtLocalX(table: PaperTable, localX: number): number | null {
  if (!(table.width > 0)) return null;
  let accumulated = -table.width / 2;
  if (localX < accumulated - 1e-9 || localX > accumulated + table.width + 1e-9) return null;
  for (let column = 0; column < table.columnCount; column++) {
    accumulated += table.columnWidths[column];
    if (localX <= accumulated + 1e-9) return column;
  }
  return table.columnCount - 1;
}

function rowAtLocalY(table: PaperTable, localY: number): number | null {
  if (!(table.height > 0)) return null;
  let accumulated = -table.height / 2;
  if (localY < accumulated - 1e-9 || localY > accumulated + table.height + 1e-9) return null;
  for (let row = 0; row < table.rowCount; row++) {
    accumulated += table.rowHeights[row];
    if (localY <= accumulated + 1e-9) return row;
  }
  return table.rowCount - 1;
}

/** Hit test a scene/document point against the table grid, its row/column
 *  headers and the whole-table corner handle. */
export function paperTableEditorHit(
  table: PaperTable,
  sceneX: number,
  sceneY: number,
  virtualZoom: number,
): PaperTableEditorHit | null {
  const local = paperTableSceneToLocal(table, sceneX, sceneY);
  if (!local) return null;
  const header = paperTableHeaderLocalSize(table, virtualZoom);
  const left = -table.width / 2;
  const top = -table.height / 2;
  const right = table.width / 2;
  const bottom = table.height / 2;
  const inCorner = local.x >= left - header && local.x <= left &&
    local.y >= top - header && local.y <= top;
  if (inCorner) return { kind: "corner" };
  const inColumnHeader = local.y >= top - header && local.y <= top &&
    local.x >= left && local.x <= right;
  if (inColumnHeader) {
    const column = columnAtLocalX(table, local.x);
    return column === null ? null : { kind: "column-header", index: column };
  }
  const inRowHeader = local.x >= left - header && local.x <= left &&
    local.y >= top && local.y <= bottom;
  if (inRowHeader) {
    const row = rowAtLocalY(table, local.y);
    return row === null ? null : { kind: "row-header", index: row };
  }
  const cell = paperTableCellAtPoint(local.x, local.y, table.columnWidths, table.rowHeights);
  if (cell) return { kind: "cell", row: cell.row, column: cell.column };
  return null;
}

/** Extend a header drag along rows or columns even when the pointer leaves
 *  the header strip and crosses the table body. */
export function paperTableEditorDragIndex(
  table: PaperTable,
  sceneX: number,
  sceneY: number,
  virtualZoom: number,
  headerKind: "row-header" | "column-header",
): number | null {
  const hit = paperTableEditorHit(table, sceneX, sceneY, virtualZoom);
  if (hit?.kind === headerKind) return hit.index;
  if (hit?.kind === "cell") return headerKind === "row-header" ? hit.row : hit.column;
  const local = paperTableSceneToLocal(table, sceneX, sceneY);
  if (!local) return null;
  const header = paperTableHeaderLocalSize(table, virtualZoom);
  const left = -table.width / 2;
  const top = -table.height / 2;
  if (headerKind === "row-header") {
    if (local.x < left - header || local.x > left + table.width) return null;
    return rowAtLocalY(table, Math.min(Math.max(local.y, top), top + table.height));
  }
  if (local.y < top - header || local.y > top + table.height) return null;
  return columnAtLocalX(table, Math.min(Math.max(local.x, left), left + table.width));
}

export type PaperTableSelectionView = {
  kind: PaperTableSelectionKind;
  rect: PaperTableRect;
  /** Anchor/focus endpoints used by the panel and range controls. */
  anchorRow: number;
  anchorColumn: number;
  focusRow: number;
  focusColumn: number;
};

export function paperTableSelectionView(
  table: PaperTable,
  kind: PaperTableSelectionKind,
  anchorRow: number,
  anchorColumn: number,
  focusRow: number,
  focusColumn: number,
): PaperTableSelectionView | null {
  const rect = paperTableSelectionRect(
    kind,
    anchorRow,
    anchorColumn,
    focusRow,
    focusColumn,
    table.rowCount,
    table.columnCount,
  );
  if (!rect) return null;
  const clamp = (value: number, maximum: number) =>
    Math.min(Math.max(0, Math.floor(value) || 0), maximum - 1);
  return {
    kind,
    rect,
    anchorRow: clamp(anchorRow, table.rowCount),
    anchorColumn: clamp(anchorColumn, table.columnCount),
    focusRow: clamp(focusRow, table.rowCount),
    focusColumn: clamp(focusColumn, table.columnCount),
  };
}

/** Resolve a clicked cell to the whole merged region so selection highlights
 *  and split operations refer to one visible cell. */
export function paperTableCellRegionRect(
  table: PaperTable,
  row: number,
  column: number,
): PaperTableRect {
  const merge = table.mergeAt(row, column);
  if (!merge) return { top: row, left: column, bottom: row, right: column };
  return {
    top: merge.row,
    left: merge.column,
    bottom: merge.row + merge.rowSpan - 1,
    right: merge.column + merge.columnSpan - 1,
  };
}

export function paperTableAnchorAt(table: PaperTable, row: number, column: number): PaperTableCellPosition {
  return paperTableMergeAnchor(table.merges, row, column);
}

export type TableAction =
  | "insert-row-above"
  | "insert-row-below"
  | "insert-column-left"
  | "insert-column-right"
  | "delete-rows"
  | "delete-columns"
  | "merge-cells"
  | "split-cells";

export type TableMenuAction = TableAction | "edit-cell";

export type TableMenuKind = "table" | "row" | "column" | "cell";

// Project increasing column and row indices onto their dominant canvas
// axes. Fabric can represent a reflection as a rotation plus the other
// flip flag after ungrouping, so flags alone don't describe screen order.
function insertionAxes(table: PaperTable) {
  const [a, b, c, d] = table.calcTransformMatrix();
  const columnsVertical = Math.abs(b) > Math.abs(a);
  const rowsHorizontal = Math.abs(c) > Math.abs(d);
  return { columnsVertical, rowsHorizontal,
    reverseColumns: (columnsVertical ? b : a) < 0,
    reverseRows: (rowsHorizontal ? c : d) < 0 };
}

export function tableActionInModel(table: PaperTable, action: TableAction): TableAction {
  const { reverseRows, reverseColumns } = insertionAxes(table);
  if (reverseRows && action === "insert-row-above") return "insert-row-below";
  if (reverseRows && action === "insert-row-below") return "insert-row-above";
  if (reverseColumns && action === "insert-column-left") return "insert-column-right";
  if (reverseColumns && action === "insert-column-right") return "insert-column-left";
  return action;
}

export function tableEditorLabels(table: PaperTable | null, labels: PaperTableText): PaperTableText {
  if (!table) return labels;
  const { columnsVertical, rowsHorizontal } = insertionAxes(table);
  return {
    ...labels,
    insertRowAbove: rowsHorizontal ? labels.insertRowLeft : labels.insertRowAbove,
    insertRowBelow: rowsHorizontal ? labels.insertRowRight : labels.insertRowBelow,
    insertColumnLeft: columnsVertical ? labels.insertColumnAbove : labels.insertColumnLeft,
    insertColumnRight: columnsVertical ? labels.insertColumnBelow : labels.insertColumnRight,
  };
}
