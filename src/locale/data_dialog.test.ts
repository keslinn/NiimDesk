import { describe, expect, it } from "vitest";
import type { BatchIssue } from "$/types";
import { ImportFileError, type ImportFileProblem } from "$/utils/import_safety";
import {
  batchIssueText,
  dataDialogText,
  dataImportFailureFrom,
  type DataImportFailure,
} from "$/locale/data_dialog";

const issues: BatchIssue[] = [
  { code: "quote-in-unquoted" },
  { code: "text-after-quote" },
  { code: "unclosed-quote" },
  { code: "parse", detail: "Unexpected token" },
  { code: "empty" },
  { code: "empty-header", column: 2 },
  { code: "duplicate-header", name: "零件" },
  { code: "field-count", row: 3, actual: 1, expected: 2 },
  { code: "times-invalid", row: 1, value: "abc" },
  { code: "times-unsafe", row: 4, value: "999999999999999999999" },
  { code: "header-without-rows" },
  { code: "missing-columns", names: ["物料 编号", "A|B"] },
];

describe("batch issue text", () => {
  it("keeps the original English diagnostics for existing callers", () => {
    expect(batchIssueText({ code: "quote-in-unquoted" }, "en"))
      .toBe("Unexpected quote in an unquoted CSV field.");
    expect(batchIssueText({ code: "text-after-quote" }, "en"))
      .toBe("Unexpected text after a closing CSV quote.");
    expect(batchIssueText({ code: "unclosed-quote" }, "en"))
      .toBe("CSV contains an unclosed quoted field.");
    expect(batchIssueText({ code: "parse", detail: "Unexpected token" }, "en"))
      .toBe("CSV parse error: Unexpected token");
    expect(batchIssueText({ code: "empty" }, "en")).toBe("CSV data is empty.");
    expect(batchIssueText({ code: "empty-header", column: 2 }, "en"))
      .toBe("Header 2 is empty.");
    expect(batchIssueText({ code: "duplicate-header", name: "name" }, "en"))
      .toBe('Header "name" is duplicated.');
    expect(batchIssueText({ code: "field-count", row: 1, actual: 1, expected: 2 }, "en"))
      .toBe("Row 1 has 1 fields; expected 2.");
    expect(batchIssueText({ code: "times-invalid", row: 1, value: "abc" }, "en"))
      .toBe('Row 1 has invalid $times value "abc".');
    expect(batchIssueText({ code: "times-unsafe", row: 4, value: "999" }, "en"))
      .toBe("Row 4 has an unsafe $times value.");
    expect(batchIssueText({ code: "header-without-rows" }, "en"))
      .toBe("CSV data has a header but no data rows.");
    expect(batchIssueText({ code: "missing-columns", names: ["物料 编号", "A|B"] }, "en"))
      .toBe("Missing CSV columns: 物料 编号, A|B.");
    expect(batchIssueText({ code: "missing-columns", names: ["serial"] }, "en"))
      .toBe("Missing CSV column: serial.");
  });

  it("localizes the surrounding wording and keeps employee text verbatim", () => {
    expect(batchIssueText({ code: "duplicate-header", name: "零件" }, "zh_cn"))
      .toBe("表头“零件”重复。");
    expect(batchIssueText({ code: "times-invalid", row: 1, value: "abc" }, "zh_cn"))
      .toBe("第 1 行的 $times 值“abc”无效。");
    expect(batchIssueText({ code: "missing-columns", names: ["物料 编号", "A|B"] }, "zh_cn"))
      .toBe("缺少 CSV 列：物料 编号、A|B。");
    expect(batchIssueText({ code: "parse", detail: "Unexpected token 5" }, "zh_cn"))
      .toBe("CSV 解析错误：Unexpected token 5");
    expect(batchIssueText({ code: "empty-header", column: 2 }, "zh_cn"))
      .toBe("第 2 列的表头为空。");
    expect(batchIssueText({ code: "field-count", row: 3, actual: 1, expected: 2 }, "zh_cn"))
      .toBe("第 3 行有 1 个字段，应为 2 个。");
    expect(batchIssueText({ code: "times-unsafe", row: 4, value: "999" }, "zh_cn"))
      .toBe("第 4 行的 $times 值超出安全整数范围。");
  });

  it("has a translated sentence for every structured issue in both languages", () => {
    for (const issue of issues) {
      const zh = batchIssueText(issue, "zh_cn");
      const en = batchIssueText(issue, "en");
      expect(zh.length, issue.code).toBeGreaterThan(0);
      expect(en.length, issue.code).toBeGreaterThan(0);
      expect(zh, issue.code).not.toBe(en);
    }
  });

  it("connects the issue formatter to the data dialog language packs", () => {
    expect(dataDialogText.zh_cn.issue({ code: "empty" })).toBe("CSV 数据为空。");
    expect(dataDialogText.en.issue({ code: "empty" })).toBe("CSV data is empty.");
  });
});

describe("CSV import failure text", () => {
  const wrongExtension: ImportFileProblem = {
    code: "wrong-extension",
    name: "零件清单.txt",
    expected: ".csv",
  };
  const tooLarge: ImportFileProblem = {
    code: "too-large",
    name: "零件清单.csv",
    maximumBytes: 5 * 1024 * 1024,
    maximumMb: 5,
  };

  it("explains the application reason and keeps the file name in both languages", () => {
    const fileFailure = (problem: ImportFileProblem): DataImportFailure =>
      ({ code: "file", problem });

    expect(dataDialogText.zh_cn.importFailure(fileFailure(wrongExtension)))
      .toContain("零件清单.txt");
    expect(dataDialogText.zh_cn.importFailure(fileFailure(wrongExtension)))
      .toContain(".csv");
    expect(dataDialogText.zh_cn.importFailure(fileFailure(wrongExtension)))
      .not.toContain("Only csv allowed");

    expect(dataDialogText.en.importFailure(fileFailure(wrongExtension)))
      .toContain("Could not import CSV");
    expect(dataDialogText.en.importFailure(fileFailure(wrongExtension)))
      .toContain("零件清单.txt");

    expect(dataDialogText.zh_cn.importFailure(fileFailure(tooLarge)))
      .toBe("无法导入 CSV：文件“零件清单.csv”超过 5 MB。");
    expect(dataDialogText.en.importFailure(fileFailure(tooLarge)))
      .toBe('Could not import CSV: "零件清单.csv" is larger than 5 MB.');
  });

  it("keeps the raw browser or file diagnostic after the localized reason", () => {
    const detail = "NotReadableError: The requested file could not be read.";
    const failure: DataImportFailure = { code: "read", detail };

    expect(dataDialogText.zh_cn.importFailure(failure)).toContain("无法读取 CSV 文件。");
    expect(dataDialogText.zh_cn.importFailure(failure)).toContain(detail);
    expect(dataDialogText.en.importFailure(failure)).toContain("Could not read the CSV file.");
    expect(dataDialogText.en.importFailure(failure)).toContain(detail);
    expect(dataDialogText.zh_cn.importFailure({ code: "read", detail: "" }))
      .toBe("无法读取 CSV 文件。");
  });

  it("localizes the editor limit without changing the 5 MB boundary", () => {
    expect(dataDialogText.zh_cn.importFailure({ code: "editor-limit" }))
      .toBe("CSV 数据超过编辑器 5 MB 的上限。");
    expect(dataDialogText.en.importFailure({ code: "editor-limit" }))
      .toBe("CSV data exceeds the 5 MB editor limit.");
  });

  it("classifies file-policy errors without rewriting raw failures", () => {
    const policy = new ImportFileError("Only csv allowed", wrongExtension);
    expect(dataImportFailureFrom(policy)).toEqual({ code: "file", problem: wrongExtension });
    expect(dataImportFailureFrom(new Error("Browser read failed"))).toEqual({
      code: "read",
      detail: "Error: Browser read failed",
    });
    expect(dataImportFailureFrom("Browser read failed")).toEqual({
      code: "read",
      detail: "Browser read failed",
    });
  });

  it("keeps a DOMException's original name and message through classification", () => {
    const failure = dataImportFailureFrom(
      new DOMException("fixture raw diagnostic", "NotReadableError"),
    );
    expect(failure).toEqual({
      code: "read",
      detail: "NotReadableError: fixture raw diagnostic",
    });
    expect(dataDialogText.zh_cn.importFailure(failure))
      .toContain("NotReadableError: fixture raw diagnostic");
    expect(dataDialogText.en.importFailure(failure))
      .toContain("NotReadableError: fixture raw diagnostic");
    // An empty message must not hide the only concrete diagnostic: the name.
    expect(dataImportFailureFrom(new DOMException("", "NotReadableError")))
      .toEqual({ code: "read", detail: "NotReadableError" });
  });
});

describe("legacy object location text", () => {
  it("localizes only the editor's generated mask marker", () => {
    expect(dataDialogText.zh_cn.legacyLocation("2.1 (mask).3")).toBe("2.1（蒙版）.3");
    expect(dataDialogText.zh_cn.legacyLocation("2.1 (mask) (mask).3"))
      .toBe("2.1（蒙版）（蒙版）.3");
    expect(dataDialogText.zh_cn.legacyLocation("1.2")).toBe("1.2");
    expect(dataDialogText.en.legacyLocation("2.1 (mask) (mask).3"))
      .toBe("2.1 (mask) (mask).3");
  });
});
