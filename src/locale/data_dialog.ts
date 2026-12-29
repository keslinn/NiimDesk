// Employee-facing text of the batch data window and its CSV import. Parsing
// and validation carry structured reasons, so only the surrounding wording
// follows the interface language. Header names, cells, $times values,
// delimiters and other employee text stay verbatim; browser diagnostics keep
// their original detail after the localized reason.

import type { BatchIssue } from "$/types";
import { ImportFileError, MAX_CSV_TEXT_CHARS, type ImportFileProblem } from "$/utils/import_safety";
import { localizedLabels, type InterfaceLocale } from "$/locale/interface_language";

/** Locale-specific text placed before and after a verbatim employee value. */
export type TextAround = { before: string; after: string | null };

export type DataImportFailure =
  | { code: "empty-file" }
  | { code: "editor-limit" }
  | { code: "file"; problem: ImportFileProblem }
  | { code: "read"; detail: string };

export type DataDialogLabels = {
  readonly lang: "zh-CN" | "en";
  readonly title: string;
  readonly close: string;
  readonly rowCount: (count: number) => string;
  readonly useCsv: string;
  readonly importCsv: string;
  readonly csvSource: string;
  readonly table: {
    view: string;
    search: string;
    filtered: (count: number) => string;
    header: (column: number) => string;
    cell: (row: number, column: number, name: string) => string;
    row: string;
    previous: string;
    next: string;
    page: string;
    noMatches: string;
  };
  readonly legacyTitle: string;
  readonly legacyObject: string;
  readonly legacyPosition: string;
  readonly legacyLocation: (location: string) => string;
  readonly keepSavedMeaning: TextAround;
  readonly keepSavedAndChoosePunctuation: string;
  readonly useCompleteColumn: TextAround;
  readonly useCurrentDateTime: string;
  readonly useAsDelimiter: TextAround;
  readonly printEdge: (edge: "prefix" | "suffix") => TextAround;
  readonly printAsWritten: string;
  readonly useInnerFields: (keys: string) => string;
  readonly useCsvColumn: TextAround;
  readonly columns: string;
  readonly empty: string;
  readonly emptyHint: string;
  readonly manual: string;
  readonly sourceHint: string;
  readonly help: string;
  readonly pending: string;
  readonly importFailed: string;
  readonly fixBeforePrinting: string;
  readonly fixOrDeselect: string;
  readonly enableCsv: string;
  readonly batchOn: (count: number) => string;
  readonly batchOff: (count: number) => string;
  readonly done: string;
  readonly issue: (issue: BatchIssue) => string;
  readonly importFailure: (failure: DataImportFailure) => string;
};

// A null suffix is intentionally absent in this language.
const around = (before: string, after: string | null = null): TextAround => ({ before, after });

const editorLimitMb = Math.floor(MAX_CSV_TEXT_CHARS / (1024 * 1024));

const issueText = {
  zh_cn: (issue: BatchIssue): string => {
    switch (issue.code) {
      case "quote-in-unquoted":
        return (issue.line ? `CSV 文本第 ${issue.line} 行 · ` : "") + "未加引号的 CSV 字段中出现了意外的引号。";
      case "text-after-quote":
        return (issue.line ? `CSV 文本第 ${issue.line} 行 · ` : "") + "CSV 字段的结束引号后还有文字。";
      case "unclosed-quote":
        return (issue.line ? `CSV 文本第 ${issue.line} 行 · ` : "") + "CSV 中存在未闭合的引号字段。";
      case "parse":
        return `CSV 解析错误：${issue.detail}`;
      case "empty":
        return "CSV 数据为空。";
      case "empty-header":
        return `第 ${issue.column} 列的表头为空。`;
      case "duplicate-header":
        return `表头“${issue.name}”重复。`;
      case "field-count":
        return `第 ${issue.row} 行有 ${issue.actual} 个字段，应为 ${issue.expected} 个。`;
      case "times-invalid":
        return `第 ${issue.row} 行的 $times 值“${issue.value}”无效。`;
      case "times-unsafe":
        return `第 ${issue.row} 行的 $times 值超出安全整数范围。`;
      case "header-without-rows":
        return "CSV 只有表头，没有数据行。";
      case "missing-columns":
        return `缺少 CSV 列：${issue.names.join("、")}。`;
    }
  },
  en: (issue: BatchIssue): string => {
    switch (issue.code) {
      case "quote-in-unquoted":
        return (issue.line ? `CSV line ${issue.line} · ` : "") + "Unexpected quote in an unquoted CSV field.";
      case "text-after-quote":
        return (issue.line ? `CSV line ${issue.line} · ` : "") + "Unexpected text after a closing CSV quote.";
      case "unclosed-quote":
        return (issue.line ? `CSV line ${issue.line} · ` : "") + "CSV contains an unclosed quoted field.";
      case "parse":
        return `CSV parse error: ${issue.detail}`;
      case "empty":
        return "CSV data is empty.";
      case "empty-header":
        return `Header ${issue.column} is empty.`;
      case "duplicate-header":
        return `Header "${issue.name}" is duplicated.`;
      case "field-count":
        return `Row ${issue.row} has ${issue.actual} fields; expected ${issue.expected}.`;
      case "times-invalid":
        return `Row ${issue.row} has invalid $times value "${issue.value}".`;
      case "times-unsafe":
        return `Row ${issue.row} has an unsafe $times value.`;
      case "header-without-rows":
        return "CSV data has a header but no data rows.";
      case "missing-columns":
        return `Missing CSV ${issue.names.length === 1 ? "column" : "columns"}: ${issue.names.join(", ")}.`;
    }
  },
} satisfies Record<InterfaceLocale, (issue: BatchIssue) => string>;

/** Render one structured reason in the requested interface language. */
export const batchIssueText = (issue: BatchIssue, locale: InterfaceLocale): string =>
  localizedLabels(issueText, locale)(issue);

const importFileProblem = (
  problem: ImportFileProblem,
  english: boolean,
): string => {
  if (problem.code === "wrong-extension") {
    return english
      ? `Could not import CSV: "${problem.name}" is not a ${problem.expected} file. Choose a file with the ${problem.expected} extension.`
      : `无法导入 CSV：文件“${problem.name}”不是 ${problem.expected} 文件。请选择扩展名为 ${problem.expected} 的 CSV 文件。`;
  }
  return english
    ? `Could not import CSV: "${problem.name}" is larger than ${problem.maximumMb} MB.`
    : `无法导入 CSV：文件“${problem.name}”超过 ${problem.maximumMb} MB。`;
};

const importFailureText = (
  failure: DataImportFailure,
  english: boolean,
): string => {
  switch (failure.code) {
    case "empty-file":
      return english ? "The CSV file is empty. Choose a file with data." : "CSV 文件为空，请选择有数据的文件。";
    case "editor-limit":
      return english
        ? `CSV data exceeds the ${editorLimitMb} MB editor limit.`
        : `CSV 数据超过编辑器 ${editorLimitMb} MB 的上限。`;
    case "file":
      return importFileProblem(failure.problem, english);
    case "read":
      if (!failure.detail) {
        return english ? "Could not read the CSV file." : "无法读取 CSV 文件。";
      }
      return english
        ? `Could not read the CSV file. Original error: ${failure.detail}`
        : `无法读取 CSV 文件。原始错误：${failure.detail}`;
  }
};

/** Classify a failed import without rewriting a browser or file diagnostic.
 * Application checks stay typed; an unknown underlying error keeps its original
 * name and message, so a DOMException such as NotReadableError is not reduced
 * to its message (or lost entirely when that message is empty). */
export const dataImportFailureFrom = (error: unknown): DataImportFailure =>
  error instanceof ImportFileError
    ? { code: "file", problem: error.problem }
    : { code: "read", detail: String(error) };

// Object paths are generated by the editor ("2.1 (mask).3"). Only the mask
// marker follows the interface language, including nested masks; indexes and
// separators keep their stored form and employee text is rendered elsewhere.
const legacyLocationText = (location: string, english: boolean): string =>
  english ? location : location.replaceAll(" (mask)", "（蒙版）");

export const dataDialogText: Record<InterfaceLocale, DataDialogLabels> = {
  zh_cn: {
    lang: "zh-CN",
    title: "数据源",
    close: "关闭数据源",
    rowCount: (count) => `${count} 行`,
    useCsv: "启用批量打印",
    importCsv: "导入 CSV",
    csvSource: "CSV 文本",
    table: {
      view: "表格", search: "搜索所有列", filtered: n => "匹配 " + n + " 行，仅筛选显示",
      header: c => "第 " + c + " 列表头",
      cell: (r, c, name) => "第 " + r + " 行，第 " + c + " 列 " + name,
      row: "行号", previous: "上一页", next: "下一页", page: "页码",
      noMatches: "未找到匹配行，请更换或清空搜索词。",
    },
    legacyTitle: "这段已保存的文字应如何打印？",
    legacyObject: "对象",
    legacyPosition: "位置",
    legacyLocation: (location) => legacyLocationText(location, false),
    keepSavedMeaning: around("保留 ", " 的原有含义并打印周围文字"),
    keepSavedAndChoosePunctuation: "保留原有含义并选择打印哪些标点",
    useCompleteColumn: around("使用完整 CSV 列："),
    useCurrentDateTime: "使用当前日期和时间",
    useAsDelimiter: around("用作 ", " 的分隔符"),
    printEdge: (edge) => around(`打印${edge === "prefix" ? "前缀" : "后缀"} `),
    printAsWritten: "按原文打印",
    useInnerFields: (keys) => `使用文本内的字段：${keys}`,
    useCsvColumn: around("使用 CSV 列："),
    columns: "插入数据字段",
    empty: "暂无数据",
    emptyHint: "导入 Excel 或 CSV 文件开始使用",
    manual: "手动输入 CSV",
    sourceHint: "第一行为列名，每行代表一条数据",
    help: "数据使用说明",
    pending: "请确认旧标签中的文字应如何打印",
    importFailed: "导入失败",
    fixBeforePrinting: "打印前请先修正",
    fixOrDeselect: "请修正份数，或在打印时取消选择以下行。",
    enableCsv: "请启用批量打印以使用数据字段",
    batchOn: count => `批量模式已开启 · ${count} 行`,
    batchOff: count => `已有 ${count} 行数据，批量模式未开启`,
    done: "完成",
    issue: issue => {
      if (issue.code === "field-count") return `第 ${issue.row} 条数据有 ${issue.actual} 列，应为 ${issue.expected} 列。请在「CSV 文本」中修正。`;
      if (issue.code === "header-without-rows") return "只有表头，请在「CSV 文本」中补录数据行。";
      if (issue.code === "missing-columns") return `缺少数据列「${issue.names.join("」、「")}」。`;
      return issueText.zh_cn(issue);
    },
    importFailure: (failure) => importFailureText(failure, false),
  },
  en: {
    lang: "en",
    title: "Data source",
    close: "Close data source",
    rowCount: (count) => `${count} ${count === 1 ? "row" : "rows"}`,
    useCsv: "Enable batch printing",
    importCsv: "Import CSV",
    csvSource: "CSV text",
    table: {
      view: "Table", search: "Search all columns", filtered: n => n + " matching rows · display only",
      header: c => "Column " + c + " header",
      cell: (r, c, name) => "Row " + r + ", column " + c + " " + name,
      row: "Row", previous: "Previous", next: "Next", page: "Page",
      noMatches: "No matching rows. Change or clear the search.",
    },
    legacyTitle: "How should this saved text print?",
    legacyObject: "Object",
    legacyPosition: "position",
    legacyLocation: (location) => legacyLocationText(location, true),
    keepSavedMeaning: around("Keep saved meaning for ", " and print surrounding text"),
    keepSavedAndChoosePunctuation: "Keep saved meaning and choose which punctuation prints",
    useCompleteColumn: around("Use complete CSV column: "),
    useCurrentDateTime: "Use current date and time",
    useAsDelimiter: around("Use as delimiter for "),
    printEdge: (edge) => around(`Print ${edge} `),
    printAsWritten: "Print as written",
    useInnerFields: (keys) => `Use fields inside the text: ${keys}`,
    useCsvColumn: around("Use CSV column: "),
    columns: "Insert data field",
    empty: "No data",
    emptyHint: "Import an Excel or CSV file to get started",
    manual: "Enter CSV manually",
    sourceHint: "Enter column names on the first line, then one record per line",
    help: "Using data",
    pending: "Confirm how to print the text in this older label",
    importFailed: "Import failed",
    fixBeforePrinting: "Fix before printing",
    fixOrDeselect: "Correct the copy counts or deselect these rows when printing.",
    enableCsv: "Enable batch printing to use data fields",
    batchOn: count => `Batch printing on · ${count} ${count === 1 ? "row" : "rows"}`,
    batchOff: count => `${count} ${count === 1 ? "row" : "rows"} · Batch printing off`,
    done: "Done",
    issue: issue => {
      if (issue.code === "field-count") return `Data row ${issue.row} has ${issue.actual} ${issue.actual === 1 ? "field" : "fields"}. Expected ${issue.expected}. Edit CSV text to correct it.`;
      if (issue.code === "header-without-rows") return "Only the header is present. Add data rows in CSV text.";
      if (issue.code === "missing-columns") return `Missing data ${issue.names.length === 1 ? "column" : "columns"}: ${issue.names.join(", ")}.`;
      return issueText.en(issue);
    },
    importFailure: (failure) => importFailureText(failure, true),
  },
};
