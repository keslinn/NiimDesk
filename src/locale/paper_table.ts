// Employee-facing text for the editable paper table on the Fabric canvas.
// Cell contents are employee data and stay verbatim in both languages; only
// controls, dialogs and validation explanations follow the interface locale.

import type { PaperTableOperationProblem, PaperTableStructureProblem } from "$/utils/paper_table";

export type PaperTableText = {
  readonly lang: "zh-CN" | "en";
  readonly name: string;
  readonly tool: string;
  readonly toolTitle: string;
  readonly panelTitle: string;
  readonly layout: string;
  readonly rowHeight: (row: number) => string;
  readonly columnWidth: (column: number) => string;
  readonly lineWidth: string;
  readonly lineWidthHint: string;
  readonly textStyle: string;
  readonly font: string;
  readonly fontSize: string;
  readonly bold: string;
  readonly italic: string;
  readonly underline: string;
  readonly align: string;
  readonly alignOptions: { left: string; center: string; right: string };
  readonly alignAction: (direction: string) => string;
  readonly textColor: string;
  readonly fitPaper: string;
  readonly fitPaperHint: string;
  readonly editHint: string;
  readonly panelEditHint: string;
  readonly selection: string;
  readonly selectionHint: string;
  readonly selectAll: string;
  readonly selectRows: string;
  readonly selectColumns: string;
  readonly selectCells: string;
  readonly selectionKindLabel: string;
  readonly selectionStartRow: string;
  readonly selectionEndRow: string;
  readonly selectionStartColumn: string;
  readonly selectionEndColumn: string;
  readonly selectionAllSummary: (rows: number, columns: number) => string;
  readonly selectionRowsSummary: (top: number, bottom: number, columns: number) => string;
  readonly selectionColumnsSummary: (left: number, right: number, rows: number) => string;
  readonly selectionCellsSummary: (top: number, left: number, bottom: number, right: number) => string;
  readonly actions: string;
  readonly actionsHint: string;
  readonly insertRowLeft: string;
  readonly insertRowRight: string;
  readonly insertColumnAbove: string;
  readonly insertColumnBelow: string;
  readonly insertRowAbove: string;
  readonly insertRowBelow: string;
  readonly insertColumnLeft: string;
  readonly insertColumnRight: string;
  readonly deleteRows: string;
  readonly deleteColumns: string;
  readonly mergeCells: string;
  readonly splitCells: string;
  readonly tableMenu: string;
  readonly rowMenu: string;
  readonly columnMenu: string;
  readonly cellMenu: string;
  readonly mergeConfirmTitle: string;
  readonly mergeConfirmMessage: (count: number) => string;
  readonly mergeConfirmDetail: string;
  readonly deleteRowsConfirmTitle: string;
  readonly deleteColumnsConfirmTitle: string;
  readonly deleteConfirmMessage: (count: number) => string;
  readonly deleteConfirmDetail: string;
  readonly confirmMerge: string;
  readonly confirmDelete: string;
  readonly operationErrorTitle: string;
  readonly editCell: string;
  readonly editCellTitle: string;
  readonly cellTarget: string;
  readonly targetRow: string;
  readonly targetColumn: string;
  readonly rowOption: (row: number) => string;
  readonly columnOption: (column: number) => string;
  readonly editCellAt: (row: number, column: number) => string;
  readonly cellLocation: (row: number, column: number) => string;
  readonly cellContent: string;
  readonly cancel: string;
  readonly apply: string;
  readonly close: string;
  readonly on: string;
  readonly off: string;
  readonly state: (name: string, on: boolean) => string;
  readonly cellTooLong: (maximum: number) => string;
  readonly cellDoesNotFit: string;
  readonly invalid: string;
  readonly defaultCells: string[][];
};

export const paperTableText = {
  zh_cn: {
    lang: "zh-CN",
    name: "表格",
    tool: "表格",
    toolTitle: "插入纸面表格（3 行 2 列）",
    panelTitle: "纸面表格",
    layout: "行列尺寸",
    rowHeight: (row) => `行 ${row} · 高 mm`,
    columnWidth: (column) => `列 ${column} · 宽 mm`,
    lineWidth: "线粗 · px",
    lineWidthHint: "表格边线与内部网格的线宽；随整表缩放。",
    textStyle: "文字样式",
    font: "字体",
    fontSize: "字号 · pt",
    bold: "加粗",
    italic: "斜体",
    underline: "下划线",
    align: "文本对齐",
    alignOptions: { left: "左", center: "居中", right: "右" },
    alignAction: (direction: string) => `表格文字对齐：${direction}`,
    textColor: "文字颜色",
    fitPaper: "适应纸面",
    fitPaperHint: "按比例缩放并居中表格，使其完整放入当前纸面可打印区域。",
    editHint: "双击单元格可编辑文字；表格保持行、列和单元格内容结构。",
    panelEditHint: "双击单元格，或在下方选择行、列后点击“编辑单元格”；表格保持行、列和单元格内容结构。",
    selection: "整表与选区",
    selectionHint: "点击表格边缘的列标或行号，或用下方范围选择整表、行、列和矩形区域。选中后可拖动框选单元格。",
    selectAll: "整表",
    selectRows: "行",
    selectColumns: "列",
    selectCells: "单元格",
    selectionKindLabel: "表格选区类型",
    selectionStartRow: "起始行",
    selectionEndRow: "结束行",
    selectionStartColumn: "起始列",
    selectionEndColumn: "结束列",
    selectionAllSummary: (rows, columns) => `整表 · ${rows} 行 × ${columns} 列`,
    selectionRowsSummary: (top, bottom, columns) => `第 ${top}–${bottom} 行 · ${columns} 列`,
    selectionColumnsSummary: (left, right, rows) => `第 ${left}–${right} 列 · ${rows} 行`,
    selectionCellsSummary: (top, left, bottom, right) => `第 ${top} 行第 ${left} 列 至 第 ${bottom} 行第 ${right} 列`,
    actions: "行列与合并",
    actionsHint: "插入以选区边界为准；多格有文字时会先确认，确认后可用一次撤销恢复。",
    insertRowLeft: "左侧插入行",
    insertRowRight: "右侧插入行",
    insertColumnAbove: "上方插入列",
    insertColumnBelow: "下方插入列",
    insertRowAbove: "上方插入行",
    insertRowBelow: "下方插入行",
    insertColumnLeft: "左侧插入列",
    insertColumnRight: "右侧插入列",
    deleteRows: "删除行",
    deleteColumns: "删除列",
    mergeCells: "合并单元格",
    splitCells: "拆分单元格",
    tableMenu: "整表操作",
    rowMenu: "行操作",
    columnMenu: "列操作",
    cellMenu: "单元格操作",
    mergeConfirmTitle: "合并含文字的单元格",
    mergeConfirmMessage: (count) => `选区内有 ${count} 个单元格包含文字。合并后文字将按行号、列号递增的顺序用换行合并到选区首格，其余单元格清空。`,
    mergeConfirmDetail: "取消不会修改表格；合并后可撤销恢复。",
    deleteRowsConfirmTitle: "删除含文字的行",
    deleteColumnsConfirmTitle: "删除含文字的列",
    deleteConfirmMessage: (count) => `将删除的区域内有 ${count} 个单元格包含文字，继续删除会移除这些文字。`,
    deleteConfirmDetail: "取消不会修改表格；删除后可撤销恢复。",
    confirmMerge: "合并",
    confirmDelete: "删除",
    operationErrorTitle: "无法执行表格操作",
    editCell: "编辑单元格",
    editCellTitle: "编辑单元格",
    cellTarget: "定位要编辑的单元格",
    targetRow: "目标行",
    targetColumn: "目标列",
    rowOption: (row) => `第 ${row} 行`,
    columnOption: (column) => `第 ${column} 列`,
    editCellAt: (row, column) => `编辑第 ${row} 行第 ${column} 列`,
    cellLocation: (row, column) => `第 ${row} 行 · 第 ${column} 列`,
    cellContent: "单元格文字",
    cancel: "取消",
    apply: "应用",
    close: "关闭",
    on: "开",
    off: "关",
    state: (name, on) => `${name}：${on ? "开" : "关"}`,
    cellTooLong: (maximum) => `单元格文字不能超过 ${maximum} 个字符；内容仍保留在输入框中，请缩短后再应用。`,
    cellDoesNotFit: "单元格文字即使缩小字号也无法清晰完整显示；请增大行高或列宽、缩短文字或减少换行后再应用，内容仍保留在输入框中。",
    invalid: "表格对象结构无效。",
    defaultCells: [
      ["资产名称", ""],
      ["型号规格", ""],
      ["资产编号", ""],
    ],
  },
  en: {
    lang: "en",
    name: "Table",
    tool: "Table",
    toolTitle: "Insert paper table (3 rows × 2 columns)",
    panelTitle: "Paper table",
    layout: "Row and column sizes",
    rowHeight: (row) => `Row ${row} · height mm`,
    columnWidth: (column) => `Col ${column} · width mm`,
    lineWidth: "Line width · px",
    lineWidthHint: "Outer border and grid line width; scales with the whole table.",
    textStyle: "Text style",
    font: "Font",
    fontSize: "Size · pt",
    bold: "Bold",
    italic: "Italic",
    underline: "Underline",
    align: "Text alignment",
    alignOptions: { left: "Left", center: "Center", right: "Right" },
    alignAction: (direction: string) => `Table text alignment: ${direction.toLowerCase()}`,
    textColor: "Text color",
    fitPaper: "Fit to paper",
    fitPaperHint: "Scale and centre the table so the whole table fits the current printable paper area.",
    editHint: "Double-click a cell to edit its text; rows, columns and cell contents stay structured.",
    panelEditHint: "Double-click a cell, or choose a row and column below and select Edit cell; rows, columns and cell contents stay structured.",
    selection: "Table and selection",
    selectionHint: "Use the column letters and row numbers along the table edges or the range controls below to select the whole table, rows, columns or a cell rectangle. With a selection active, drag across cells to select a range.",
    selectAll: "Whole table",
    selectRows: "Rows",
    selectColumns: "Columns",
    selectCells: "Cells",
    selectionKindLabel: "Table selection type",
    selectionStartRow: "Start row",
    selectionEndRow: "End row",
    selectionStartColumn: "Start col",
    selectionEndColumn: "End col",
    selectionAllSummary: (rows, columns) => `Whole table · ${rows} ${rows === 1 ? "row" : "rows"} × ${columns} ${columns === 1 ? "column" : "columns"}`,
    selectionRowsSummary: (top, bottom, columns) => `Rows ${top}–${bottom} · ${columns} ${columns === 1 ? "column" : "columns"}`,
    selectionColumnsSummary: (left, right, rows) => `Columns ${left}–${right} · ${rows} ${rows === 1 ? "row" : "rows"}`,
    selectionCellsSummary: (top, left, bottom, right) => `Row ${top}, col ${left} to row ${bottom}, col ${right}`,
    actions: "Rows, columns and merge",
    actionsHint: "Insertions follow the selection edges. If several cells contain text you will be asked first; one undo restores the table.",
    insertRowLeft: "Insert row left",
    insertRowRight: "Insert row right",
    insertColumnAbove: "Insert column above",
    insertColumnBelow: "Insert column below",
    insertRowAbove: "Insert row above",
    insertRowBelow: "Insert row below",
    insertColumnLeft: "Insert column left",
    insertColumnRight: "Insert column right",
    deleteRows: "Delete rows",
    deleteColumns: "Delete columns",
    mergeCells: "Merge cells",
    splitCells: "Split cells",
    tableMenu: "Table actions",
    rowMenu: "Row actions",
    columnMenu: "Column actions",
    cellMenu: "Cell actions",
    mergeConfirmTitle: "Merge cells with text",
    mergeConfirmMessage: (count) => `${count} ${count === 1 ? "cell contains" : "cells contain"} text in the selection. Merging joins their text, in increasing row and column order, with line breaks in the first cell and clears the other cells.`,
    mergeConfirmDetail: "Cancel leaves the table unchanged; merging can be undone in one step.",
    deleteRowsConfirmTitle: "Delete rows containing text",
    deleteColumnsConfirmTitle: "Delete columns containing text",
    deleteConfirmMessage: (count) => `${count} ${count === 1 ? "cell contains" : "cells contain"} text in the area being deleted. Continuing removes that text.`,
    deleteConfirmDetail: "Cancel leaves the table unchanged; deleting can be undone in one step.",
    confirmMerge: "Merge",
    confirmDelete: "Delete",
    operationErrorTitle: "Table action could not be completed",
    editCell: "Edit cell",
    editCellTitle: "Edit cell",
    cellTarget: "Locate the cell to edit",
    targetRow: "Row",
    targetColumn: "Column",
    rowOption: (row) => `Row ${row}`,
    columnOption: (column) => `Col ${column}`,
    editCellAt: (row, column) => `Edit row ${row}, column ${column}`,
    cellLocation: (row, column) => `Row ${row} · column ${column}`,
    cellContent: "Cell text",
    cancel: "Cancel",
    apply: "Apply",
    close: "Close",
    on: "ON",
    off: "OFF",
    state: (name, on) => `${name}: ${on ? "on" : "off"}`,
    cellTooLong: (maximum) => `Cell text cannot exceed ${maximum} characters; your input is still here, shorten it and apply again.`,
    cellDoesNotFit: "This cell text cannot fit completely and legibly even after shrinking the font; increase the row height or column width, shorten the text or reduce line breaks, then apply again. Your input is still here.",
    invalid: "The table object structure is invalid.",
    defaultCells: [
      ["Asset name", ""],
      ["Model", ""],
      ["Asset ID", ""],
    ],
  },
} satisfies Record<"zh_cn" | "en", PaperTableText>;

/** Detailed employee-facing reason for a structured table validation failure.
 *  The raw English diagnostic is printed separately by the calling window. */
export function paperTableStructureReasonText(
  problem: PaperTableStructureProblem,
  language: "zh-CN" | "en",
): string {
  const zh = language === "zh-CN";
  switch (problem.code) {
    case "not-record":
      return zh ? "表格对象不是有效的记录" : "the table object is not a record";
    case "cells-not-array":
      return zh ? "单元格数据必须是非空数组" : "cells must be a non-empty array";
    case "too-many-rows":
      return zh
        ? `行数超过 ${problem.maximum} 行的上限`
        : `too many rows (maximum ${problem.maximum})`;
    case "row-not-array":
      return zh
        ? `第 ${problem.row} 行必须是非空数组`
        : `row ${problem.row} must be a non-empty array`;
    case "row-length-mismatch":
      return zh
        ? `第 ${problem.row} 行有 ${problem.actual} 个单元格，应为 ${problem.expected} 个`
        : `row ${problem.row} has ${problem.actual} ${problem.actual === 1 ? "cell" : "cells"}, expected ${problem.expected}`;
    case "too-many-columns":
      return zh
        ? `列数超过 ${problem.maximum} 列的上限`
        : `too many columns (maximum ${problem.maximum})`;
    case "cell-not-text":
      return zh
        ? `第 ${problem.row} 行第 ${problem.column} 列单元格不是文本`
        : `cell ${problem.row},${problem.column} is not text`;
    case "cell-too-long":
      return zh
        ? `第 ${problem.row} 行第 ${problem.column} 列单元格有 ${problem.length} 个字符，超过 ${problem.maximum} 个字符上限`
        : `cell ${problem.row},${problem.column} exceeds ${problem.maximum} characters (found ${problem.length})`;
    case "merges-not-array":
      return zh ? "合并单元格数据必须是数组" : "merges must be an array";
    case "merge-not-record":
      return zh
        ? `第 ${problem.index} 个合并区域不是有效的记录`
        : `merge ${problem.index} must be a record`;
    case "merge-span-invalid":
      return zh
        ? `第 ${problem.index} 个合并区域范围无效，必须覆盖至少两个单元格且行列跨度为正整数`
        : `merge ${problem.index} must span at least two cells with positive integer spans`;
    case "merge-out-of-bounds":
      return zh
        ? `第 ${problem.index} 个合并区域超出表格的行列范围`
        : `merge ${problem.index} is outside the table grid`;
    case "merge-overlap":
      return zh
        ? `第 ${problem.index} 个合并区域与其他合并区域重叠`
        : `merge ${problem.index} overlaps another merged cell`;
    case "merge-covered-cell-not-empty":
      return zh
        ? `第 ${problem.row} 行第 ${problem.column} 列位于合并区域内部，必须保持为空`
        : `covered cell ${problem.row},${problem.column} inside a merged cell must be empty`;
    case "fit-cells-not-array":
      return zh ? "拆分适配信息必须是数组" : "autoFitCells must be an array";
    case "fit-cell-not-record":
      return zh
        ? `第 ${problem.index} 个拆分适配格不是有效的记录`
        : `fit cell ${problem.index} must be a record`;
    case "fit-cell-out-of-bounds":
      return zh
        ? `第 ${problem.index} 个拆分适配格超出表格的行列范围`
        : `fit cell ${problem.index} is outside the table grid`;
    case "fit-cell-duplicate":
      return zh
        ? `第 ${problem.index} 个拆分适配格与其他适配格重复`
        : `fit cell ${problem.index} duplicates another fit cell`;
    case "column-widths-count":
      return zh
        ? `列宽必须包含 ${problem.expected} 个正数${problem.actual === undefined ? "" : `，当前为 ${problem.actual} 个`}`
        : `columnWidths must contain ${problem.expected} positive numbers${problem.actual === undefined ? "" : ` (found ${problem.actual})`}`;
    case "column-width-not-positive":
      return zh
        ? `第 ${problem.column} 列列宽必须是有限正数`
        : `column ${problem.column} width must be a finite positive number`;
    case "table-width-range":
      return zh ? "表格总宽度超出支持范围" : "table width is outside the supported range";
    case "row-heights-count":
      return zh
        ? `行高必须包含 ${problem.expected} 个正数${problem.actual === undefined ? "" : `，当前为 ${problem.actual} 个`}`
        : `rowHeights must contain ${problem.expected} positive numbers${problem.actual === undefined ? "" : ` (found ${problem.actual})`}`;
    case "row-height-not-positive":
      return zh
        ? `第 ${problem.row} 行行高必须是有限正数`
        : `row ${problem.row} height must be a finite positive number`;
    case "table-height-range":
      return zh ? "表格总高度超出支持范围" : "table height is outside the supported range";
    case "line-width-range":
      return zh
        ? `线宽必须在 0 到 ${problem.maximum} 之间`
        : `line width must be between 0 and ${problem.maximum}`;
    case "font-family-invalid":
      return zh
        ? `字体名称缺失或超过 ${problem.maximum} 个字符`
        : `font family is missing or longer than ${problem.maximum} characters`;
    case "font-family-control":
      return zh ? "字体名称包含控制字符" : "font family contains control characters";
    case "font-size-range":
      return zh
        ? `字号必须在 0 到 ${problem.maximum} 之间`
        : `font size must be between 0 and ${problem.maximum}`;
    case "font-weight-invalid":
      return zh ? "字体粗细必须为常规或加粗" : "font weight is not normal or bold";
    case "font-style-invalid":
      return zh ? "字体样式必须为常规或斜体" : "font style is not normal or italic";
    case "text-align-invalid":
      return zh ? "文本对齐必须为左对齐、居中或右对齐" : "text alignment is not left, center or right";
    case "line-height-range":
      return zh
        ? `行高必须在 0 到 ${problem.maximum} 之间`
        : `line height must be between 0 and ${problem.maximum}`;
    case "underline-invalid":
      return zh ? "下划线设置必须是布尔值" : "underline must be true or false";
    case "text-color-invalid":
      return zh ? "文字颜色必须是字符串" : "text color must be a string";
    case "table-width-mismatch":
      return zh ? "表格宽度与各列列宽之和不一致" : "table width does not match its column widths";
    case "table-height-mismatch":
      return zh ? "表格高度与各行行高之和不一致" : "table height does not match its row heights";
  }
}


/** Employee-facing reason for a rejected row/column/merge operation. */
export function paperTableOperationReasonText(
  problem: PaperTableOperationProblem,
  language: "zh-CN" | "en",
): string {
  const zh = language === "zh-CN";
  switch (problem.code) {
    case "out-of-range":
      return zh
        ? "选中的行、列或单元格超出表格范围"
        : "The selected rows, columns or cells are outside the table";
    case "too-many-rows":
      return zh
        ? `行数不能超过 ${problem.maximum} 行`
        : `A table can have at most ${problem.maximum} rows`;
    case "too-many-columns":
      return zh
        ? `列数不能超过 ${problem.maximum} 列`
        : `A table can have at most ${problem.maximum} columns`;
    case "table-height-range":
      return zh
        ? "表格总高度超出支持范围，无法继续插入行"
        : "The table height would exceed the supported range";
    case "table-width-range":
      return zh
        ? "表格总宽度超出支持范围，无法继续插入列"
        : "The table width would exceed the supported range";
    case "last-row":
      return zh
        ? "不能删除最后一行；表格至少保留一行"
        : "The last row cannot be deleted; a table keeps at least one row";
    case "last-column":
      return zh
        ? "不能删除最后一列；表格至少保留一列"
        : "The last column cannot be deleted; a table keeps at least one column";
    case "merge-single-cell":
      return zh
        ? "请选择至少两个单元格后再合并"
        : "Select at least two cells before merging";
    case "merge-partial-overlap":
      return zh
        ? "选区与已有合并单元格部分重叠；请选中完整合并区域和要合并的单元格，或先拆分"
        : "The selection only partly overlaps an existing merged cell; select whole merged cells or split them first";
    case "merge-noop":
      return zh
        ? "选中的单元格已合并为一个整体"
        : "The selected cells are already one merged cell";
    case "merge-text-too-long":
      return zh
        ? `合并后的文字约有 ${problem.length} 个字符，超过 ${problem.maximum} 个字符上限；请缩短后再合并`
        : `Merged text would have ${problem.length} characters, exceeding the ${problem.maximum}-character limit; shorten the text first`;
    case "merge-text-does-not-fit":
      return zh
        ? "合并后的文字即使缩小字号也无法在合并区域内清晰完整显示；请增大行高或列宽、缩短文字或减少换行后再合并，表格未作修改"
        : "The merged text cannot fit completely and legibly inside the merged cell even after shrinking the font; increase the row height or column width, shorten the text or reduce line breaks, then merge again. The table was not changed.";
    case "split-text-does-not-fit":
      return zh
        ? "拆分后首格保留的文字即使缩小字号也无法清晰完整显示；请增大行高或列宽、缩短文字或减少换行后再拆分，表格未作修改"
        : "The text kept in the first cell after splitting cannot fit completely and legibly even after shrinking the font; increase the row height or column width, shorten the text or reduce line breaks, then split again. The table was not changed.";
    case "delete-text-does-not-fit":
      return zh
        ? "删除后受影响的合并单元格文字即使缩小字号也无法在剩余单元格内清晰完整显示；请先调整文字、合并区域或行高列宽后再删除，表格未作修改"
        : "After deleting, the affected merged text cannot fit completely and legibly in the remaining cells even after shrinking the font; adjust the text, merged area or row height or column width, then delete again. The table was not changed.";
    case "split-no-merge":
      return zh
        ? "选区内没有可拆分的合并单元格"
        : "The selection has no merged cell to split";
  }
}
