import { describe, expect, it } from "vitest";
import { pdfOutputText } from "$/locale/pdf_output";
import { printDialogText } from "$/locale/print_dialog";

describe("paged PDF interface text", () => {
  it("covers every page-bar label in both languages without empty strings", () => {
    const zh = pdfOutputText.zh_cn;
    const en = pdfOutputText.en;
    expect(Object.keys(en).sort()).toEqual(Object.keys(zh).sort());
    const samples: Record<string, unknown[]> = {
      pageButton: [2, 2, "two.pdf"],
      position: [2, 3],
      editingOffPaper: [2],
      sourcePage: [2],
      sourceFile: ["two.pdf"],
      pageShort: [2],
      countBadge: [3],
      hiddenBase: [2],
      added: [2],
    };
    for (const [locale, labels] of [["zh_cn", zh], ["en", en]] as const) {
      for (const [key, value] of Object.entries(labels)) {
        const text = typeof value === "function"
          ? String((value as (...args: unknown[]) => string)(...(samples[key] ?? [])))
          : value;
        expect(text.trim(), `${locale}.${key}`).not.toBe("");
      }
      expect(labels.pageButton(2, 2, "two.pdf")).toContain("2");
      expect(labels.position(2, 3)).toContain("2");
      expect(labels.editingOffPaper(2)).toContain("2");
      expect(labels.hiddenBase(2)).toContain("2");
      expect(labels.added(2)).toContain("2");
    }
    expect(zh.invalidState).not.toBe(en.invalidState);
    expect(zh.recover).not.toBe(en.recover);
  });

  it("keeps the new paged output print-dialog labels in both languages", () => {
    for (const locale of ["zh_cn", "en"] as const) {
      const labels = printDialogText[locale];
      expect(labels.pdfPagesSummary(2, 2, 4)).toContain("2");
      expect(labels.pdfPagesSummary(2, 2, 4)).toContain("4");
      expect(labels.pdfCsvModeSummary(2, 2, 2)).toContain("2");
      expect(labels.pdfSourcePage(2)).toContain("2");
      expect(labels.pdfRowPosition(2, 1, 2)).toContain("2");
      expect(labels.pdfHiddenBase(2)).toContain("2");
      expect(labels.pdfInvalidState(2)).toContain("2");
      expect(labels.batchCurrentRow(1, 40, 2)).toContain("PDF");
      expect(labels.batchCurrentRow(1, 40, 2)).toContain("2");
      for (const key of ["pdfCsvConflictTitle", "pdfCsvConflictHint", "pdfCsvUsePages",
        "pdfCsvUsePagesHint", "pdfCsvUseCsv", "pdfCsvUseCsvHint"] as const) {
        expect(labels[key].trim(), `${locale}.${key}`).not.toBe("");
      }
    }
    expect(printDialogText.en.batchCurrentRow(1, 40)).toBe("row 1 - 40%");
    expect(printDialogText.en.batchCurrentRow(1, 40, 2)).toBe("row 1 (PDF page 2) - 40%");
    expect(printDialogText.zh_cn.batchCurrentRow(1, 40)).toBe("第 1 行 - 40%");
    expect(printDialogText.zh_cn.batchCurrentRow(1, 40, 2)).toBe("第 1 行（PDF 第 2 页） - 40%");
  });
});
