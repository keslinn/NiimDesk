import type { WorkbookIssue } from "$/utils/xlsx_archive";

type WorkbookLabels = {
  open: string; sheet: string; hidden: string; reading: string; headers: string;
  hint: string; use: string; cancel: string; errors: Record<WorkbookIssue, string>;
};

export const workbookLabels: Record<"zh-CN" | "en", WorkbookLabels> = {
  "zh-CN": {
    open: "导入 Excel", sheet: "工作表", hidden: "隐藏", reading: "正在读取工作簿…", headers: "首行表头",
    hint: "确认后用工作表副本替换当前数据并启用批量打印。跳过全空行，日期按年-月-日导入。只有 $times 列控制逐行份数。",
    use: "使用此表", cancel: "返回数据源",
    errors: {
      extension: "请选择 .xlsx 工作簿。旧版 .xls 或含宏工作簿请先另存为 .xlsx。",
      encrypted: "无法读取加密或旧版工作簿。请在 Excel 中另存为未加密的 .xlsx。",
      archive: "工作簿损坏或结构不受支持。请在 Excel 中打开并重新另存为 .xlsx。",
      limit: "请拆分工作簿。文件上限 5 MB，解压后共 32 MB，单个部件 8 MB，最多 1024 个部件。每表最多 10000 行数据、256 列、10 万个单元格，转换后最多 5242880 个字符。",
      external: "工作簿包含宏或外部数据引用。请把需要的值复制到新的 .xlsx 工作簿。",
      formula: "此单元格含公式。请在 Excel 中复制并选择“粘贴为值”后再导入。",
      value: "无法确定此单元格的值或格式。请核对内容，转成所需的文本后重试。",
      precision: "长数字可能已丢失精度。请核对原始编号，按文本重新录入。",
      header: "请在第一行给每个有数据的列填写表头。",
      duplicate: "表头重复。请为这一列改用唯一名称。",
      empty: "请选择有首行表头和至少一行数据的工作表。",
      times: "$times 只能留空或填写安全范围内的非负整数。请修改此单元格。",
      merged: "请取消合并单元格，并为每条记录补全数据。",
      escape: "此内容含特殊字符或反斜杠加 n，可能被 CSV 解释为换行。请核对并改用实际换行或普通文本。",
    },
  },
  en: {
    open: "Import Excel", sheet: "Worksheet", hidden: "hidden", reading: "Reading workbook…", headers: "First-row headers",
    hint: "Using this sheet replaces the current data with a local copy and enables batch printing. Empty rows are skipped. Dates use YYYY-MM-DD. Only $times sets copies per row.",
    use: "Use this sheet", cancel: "Back to data source",
    errors: {
      extension: "Choose an .xlsx workbook. Save legacy .xls or macro-enabled files as .xlsx first.",
      encrypted: "Encrypted or legacy workbook. Save an unencrypted .xlsx copy in Excel.",
      archive: "Damaged or unsupported workbook. Open it in Excel and save a new .xlsx copy.",
      limit: "Split the workbook. Limits are 5 MB per file, 32 MB expanded, 8 MB per part and 1024 parts. Use at most 10,000 data rows, 256 columns, 100,000 cells and 5,242,880 converted characters per sheet.",
      external: "This workbook contains macros or external data references. Copy just the values to a new .xlsx file.",
      formula: "This cell contains a formula. Copy and paste as values in Excel before importing.",
      value: "Cannot determine the cell value or format. Check the content and convert it to the intended text.",
      precision: "A long number may have lost precision. Check the original identifier and re-enter it as text.",
      header: "Enter a first-row header for every column that contains data.",
      duplicate: "Duplicate header. Give this column a unique name.",
      empty: "Choose a sheet with first-row headers and at least one data row.",
      times: "Leave $times blank or enter a non-negative safe integer in this cell.",
      merged: "Unmerge the cells and fill in each record.",
      escape: "A special character or a literal backslash followed by n may change in CSV. Use a real line break or plain text.",
    },
  },
};
