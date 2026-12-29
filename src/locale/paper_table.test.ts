import { describe, expect, it } from "vitest";
import {
  paperTableOperationReasonText,
  paperTableStructureReasonText,
  paperTableText,
} from "./paper_table";
import type { PaperTableOperationProblem, PaperTableStructureProblem } from "$/utils/paper_table";

function leaves(value: unknown, path: string[] = []): Array<[string, string]> {
  if (typeof value === "string") return [[path.join("."), value]];
  if (typeof value === "function") {
    return [[path.join("."), String((value as (...args: unknown[]) => string)("行", "列"))]];
  }
  if (Array.isArray(value)) return value.flatMap((entry, index) => leaves(entry, [...path, String(index)]));
  if (value && typeof value === "object") {
    return Object.entries(value).flatMap(([key, child]) => leaves(child, [...path, key]));
  }
  return [];
}

describe("paper table interface text", () => {
  it.each(["zh_cn", "en"] as const)("provides every control, tooltip and dialog string without empty fallbacks (%s)", locale => {
    const entries = leaves(paperTableText[locale]);
    expect(entries.length).toBeGreaterThan(35);
    for (const [path, text] of entries) {
      if (path.startsWith("defaultCells")) continue;
      expect(text.trim(), `${locale}.${path}`).not.toBe("");
    }
    expect(paperTableText[locale].lang).toBe(locale === "zh_cn" ? "zh-CN" : "en");
    const cells = paperTableText[locale].defaultCells;
    expect(cells).toHaveLength(3);
    for (const row of cells) expect(row).toHaveLength(2);
  });

  it("names the table and tool in both languages", () => {
    expect(paperTableText.zh_cn.name).toBe("表格");
    expect(paperTableText.en.name).toBe("Table");
    expect(paperTableText.zh_cn.fitPaper).toBe("适应纸面");
    expect(paperTableText.en.fitPaper).toBe("Fit to paper");
  });

  it("describes every malformed table problem in both languages with its rows, columns and limits", () => {
    const problems: PaperTableStructureProblem[] = [
      { code: "not-record" },
      { code: "cells-not-array" },
      { code: "too-many-rows", maximum: 100 },
      { code: "row-not-array", row: 2 },
      { code: "row-length-mismatch", row: 2, actual: 1, expected: 2 },
      { code: "too-many-columns", maximum: 32 },
      { code: "cell-not-text", row: 1, column: 2 },
      { code: "cell-too-long", row: 1, column: 1, length: 4097, maximum: 4096 },
      { code: "merges-not-array" },
      { code: "merge-not-record", index: 1 },
      { code: "merge-span-invalid", index: 2 },
      { code: "merge-out-of-bounds", index: 2 },
      { code: "merge-overlap", index: 2 },
      { code: "merge-covered-cell-not-empty", row: 2, column: 1 },
      { code: "fit-cells-not-array" },
      { code: "fit-cell-not-record", index: 1 },
      { code: "fit-cell-out-of-bounds", index: 2 },
      { code: "fit-cell-duplicate", index: 3 },
      { code: "column-widths-count", expected: 2, actual: 1 },
      { code: "column-widths-count", expected: 2 },
      { code: "column-width-not-positive", column: 2 },
      { code: "table-width-range" },
      { code: "row-heights-count", expected: 3, actual: 2 },
      { code: "row-height-not-positive", row: 2 },
      { code: "table-height-range" },
      { code: "line-width-range", maximum: 128 },
      { code: "font-family-invalid", maximum: 256 },
      { code: "font-family-control" },
      { code: "font-size-range", maximum: 512 },
      { code: "font-weight-invalid" },
      { code: "font-style-invalid" },
      { code: "text-align-invalid" },
      { code: "line-height-range", maximum: 10 },
      { code: "underline-invalid" },
      { code: "text-color-invalid" },
      { code: "table-width-mismatch" },
      { code: "table-height-mismatch" },
    ];
    for (const problem of problems) {
      const zh = paperTableStructureReasonText(problem, "zh-CN");
      const en = paperTableStructureReasonText(problem, "en");
      expect(zh.trim(), problem.code).not.toBe("");
      expect(en.trim(), problem.code).not.toBe("");
      expect(zh, problem.code).not.toMatch(/[a-zA-Z]{3,}/);
      expect(en, problem.code).not.toMatch(/[\u3400-\u9fff]/);
    }
    expect(paperTableStructureReasonText({ code: "row-length-mismatch", row: 2, actual: 1, expected: 2 }, "zh-CN"))
      .toBe("第 2 行有 1 个单元格，应为 2 个");
    expect(paperTableStructureReasonText({ code: "row-length-mismatch", row: 2, actual: 1, expected: 2 }, "en"))
      .toBe("row 2 has 1 cell, expected 2");
    expect(paperTableStructureReasonText({ code: "row-length-mismatch", row: 2, actual: 2, expected: 3 }, "en"))
      .toBe("row 2 has 2 cells, expected 3");
    expect(paperTableStructureReasonText({ code: "cell-too-long", row: 1, column: 1, length: 4097, maximum: 4096 }, "zh-CN"))
      .toContain("4097");
    expect(paperTableStructureReasonText({ code: "column-widths-count", expected: 2, actual: 1 }, "zh-CN"))
      .toContain("当前为 1 个");
    expect(paperTableStructureReasonText({ code: "row-height-not-positive", row: 2 }, "zh-CN"))
      .toContain("第 2 行");
    expect(paperTableStructureReasonText({ code: "line-width-range", maximum: 128 }, "zh-CN"))
      .toContain("128");
  });
});


describe("paper table row, column and merge labels", () => {
  it.each(["zh_cn", "en"] as const)("provides selection, action, menu and confirmation text (%s)", locale => {
    const labels = paperTableText[locale];
    for (const key of [
      "selection", "selectionHint", "selectAll", "selectRows", "selectColumns", "selectCells",
      "selectionKindLabel", "selectionStartRow", "selectionEndRow", "selectionStartColumn",
      "selectionEndColumn", "actions", "actionsHint", "insertRowAbove", "insertRowBelow",
      "insertColumnLeft", "insertColumnRight", "deleteRows", "deleteColumns", "mergeCells",
      "splitCells", "tableMenu", "rowMenu", "columnMenu", "cellMenu", "mergeConfirmTitle",
      "mergeConfirmDetail", "deleteRowsConfirmTitle", "deleteColumnsConfirmTitle",
      "deleteConfirmDetail", "confirmMerge", "confirmDelete", "operationErrorTitle",
    ] as const) {
      expect(labels[key].trim(), `${locale}.${key}`).not.toBe("");
    }
    expect(labels.selectionAllSummary(3, 2)).not.toBe("");
    expect(labels.selectionRowsSummary(1, 2, 3)).not.toBe("");
    expect(labels.selectionColumnsSummary(1, 2, 3)).not.toBe("");
    expect(labels.selectionCellsSummary(1, 1, 4, 3)).not.toBe("");
    expect(labels.mergeConfirmMessage(4)).toContain("4");
    expect(labels.deleteConfirmMessage(3)).toContain("3");
  });

  it("explains every rejected table operation in both languages", () => {
    const problems: PaperTableOperationProblem[] = [
      { code: "out-of-range" },
      { code: "too-many-rows", maximum: 100 },
      { code: "too-many-columns", maximum: 32 },
      { code: "table-height-range" },
      { code: "table-width-range" },
      { code: "last-row" },
      { code: "last-column" },
      { code: "merge-single-cell" },
      { code: "merge-partial-overlap" },
      { code: "merge-noop" },
      { code: "merge-text-too-long", length: 4200, maximum: 4096 },
      { code: "merge-text-does-not-fit" },
      { code: "split-text-does-not-fit" },
      { code: "delete-text-does-not-fit" },
      { code: "split-no-merge" },
    ];
    for (const problem of problems) {
      const zh = paperTableOperationReasonText(problem, "zh-CN");
      const en = paperTableOperationReasonText(problem, "en");
      expect(zh.trim(), problem.code).not.toBe("");
      expect(en.trim(), problem.code).not.toBe("");
      expect(zh, problem.code).not.toMatch(/[a-zA-Z]{3,}/);
      expect(en, problem.code).not.toMatch(/[\u3400-\u9fff]/);
    }
    expect(paperTableOperationReasonText({ code: "merge-partial-overlap" }, "zh-CN")).toContain("部分重叠");
    expect(paperTableOperationReasonText({ code: "merge-partial-overlap" }, "en")).toContain("partly overlaps");
    expect(paperTableOperationReasonText({ code: "merge-text-too-long", length: 4200, maximum: 4096 }, "zh-CN"))
      .toContain("4200");
    expect(paperTableOperationReasonText({ code: "merge-text-too-long", length: 4200, maximum: 4096 }, "en"))
      .toContain("4096");
    expect(paperTableOperationReasonText({ code: "last-row" }, "zh-CN")).toContain("最后一行");
    expect(paperTableOperationReasonText({ code: "last-column" }, "en")).toContain("last column");
    expect(paperTableOperationReasonText({ code: "merge-text-does-not-fit" }, "zh-CN")).toContain("无法");
    expect(paperTableOperationReasonText({ code: "merge-text-does-not-fit" }, "en")).toContain("cannot fit");
    expect(paperTableOperationReasonText({ code: "split-text-does-not-fit" }, "zh-CN")).toContain("拆分后");
    expect(paperTableOperationReasonText({ code: "split-text-does-not-fit" }, "en")).toContain("split");
    expect(paperTableOperationReasonText({ code: "delete-text-does-not-fit" }, "zh-CN")).toContain("删除后");
    expect(paperTableOperationReasonText({ code: "delete-text-does-not-fit" }, "en")).toContain("delete");
    for (const locale of ["zh_cn", "en"] as const) {
      expect(paperTableText[locale].cellDoesNotFit.trim()).not.toBe("");
    }
    expect(paperTableText.zh_cn.cellDoesNotFit).toContain("无法");
    expect(paperTableText.en.cellDoesNotFit).toMatch(/legibly/i);
  });
});
