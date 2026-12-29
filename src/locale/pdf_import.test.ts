import { describe, expect, it } from "vitest";
import { pdfImportText } from "$/locale/pdf_import";
import {
  MAX_PDF_DECOMPRESSED_BYTES,
  MAX_PDF_PAGE_COUNT,
  MAX_PDF_SELECTED_PAGES,
  MAX_PDF_SELECTED_PIXELS,
} from "$/utils/import_safety";

type Leaf = { path: string; text: string };

const samples: Record<string, unknown[]> = {
  range: [2, 5],
  limit: [32],
  pageCount: [2],
  currentPage: [2, 5],
  previewLabel: [2],
  previewing: [2],
  thumbnailLabel: [2],
  thumbnailPage: [2],
  selectPageLabel: [2],
  selectionSummary: ["1-2", 2],
  insert: [2],
};

function collectLeaves(value: unknown, path: string[] = []): Leaf[] {
  if (typeof value === "string") return [{ path: path.join("."), text: value }];
  if (typeof value === "function") {
    const name = path.at(-1) ?? "";
    const args = samples[name] ?? ["file.pdf", 1];
    return [{ path: path.join("."), text: String((value as (...input: unknown[]) => string)(...args)) }];
  }
  if (value !== null && typeof value === "object") {
    return Object.entries(value).flatMap(([key, child]) => collectLeaves(child, [...path, key]));
  }
  return [];
}

describe("PDF import and page dialog text", () => {
  it("covers every control, message and range error in both languages without empty fallbacks", () => {
    const zh = collectLeaves(pdfImportText.zh_cn);
    const en = collectLeaves(pdfImportText.en);
    expect(zh.map(leaf => leaf.path)).toEqual(en.map(leaf => leaf.path));
    for (const leaf of [...zh, ...en]) expect(leaf.text.trim(), leaf.path).not.toBe("");
    expect(pdfImportText.zh_cn.lang).toBe("zh-CN");
    expect(pdfImportText.en.lang).toBe("en");
  });

  it("keeps the quick first-page wording while adding page-numbered failures and safety limits", () => {
    expect(pdfImportText.zh_cn.decode("broken.pdf")).toContain("不是有效的 PDF 文件");
    expect(pdfImportText.zh_cn.decode("broken.pdf")).not.toContain("页已损坏");
    expect(pdfImportText.zh_cn.decode("broken.pdf", 2)).toContain("第 2 页");
    expect(pdfImportText.zh_cn.decode("broken.pdf", 2)).toContain("当前标签未更改");
    expect(pdfImportText.en.decode("broken.pdf")).toContain("not a valid PDF file");
    expect(pdfImportText.en.decode("broken.pdf", 2)).toContain("page 2");
    expect(pdfImportText.en.decode("broken.pdf", 2)).toContain("The label was not changed");

    for (const locale of ["zh_cn", "en"] as const) {
      const labels = pdfImportText[locale];
      expect(labels.expanded("bomb.pdf")).toContain(
        String(Math.floor(MAX_PDF_DECOMPRESSED_BYTES / (1024 * 1024))),
      );
      expect(labels["selection-limit"]("many.pdf")).toContain(String(MAX_PDF_SELECTED_PAGES));
      expect(labels["batch-limit"]("huge.pdf")).toContain(
        MAX_PDF_SELECTED_PIXELS.toLocaleString("en-US"),
      );
      expect(labels["page-limit"]("book.pdf")).toContain(String(MAX_PDF_PAGE_COUNT));
      expect(labels.render("bad.pdf", 3)).toContain(locale === "zh_cn" ? "第 3 页" : "page 3");
      expect(labels.dimensions("big.pdf", 4)).toContain(locale === "zh_cn" ? "第 4 页" : "page 4");
      expect(labels.rangeErrors.range(4, 3)).toContain("4");
      expect(labels.rangeErrors.range(4, 3)).toContain("3");
      expect(labels.limitsHint).toContain(String(MAX_PDF_SELECTED_PAGES));
      expect(labels.stageNote).toContain(locale === "zh_cn" ? "不会重叠" : "non-overlapping");
    }
  });

  it("states the checked decompression scope and keeps employee text free of stage and future wording", () => {
    for (const locale of ["zh_cn", "en"] as const) {
      const labels = pdfImportText[locale];
      const leaves = collectLeaves(labels);
      for (const leaf of leaves) {
        expect(leaf.text, leaf.path).not.toMatch(/[;；]/);
      }
      expect(labels.limitsHint).toContain("Flate");
      expect(labels.limitsHint).toContain(
        String(Math.floor(MAX_PDF_DECOMPRESSED_BYTES / (1024 * 1024))),
      );
      expect(labels.limitsHint).toContain(String(MAX_PDF_PAGE_COUNT));
      expect(labels.limitsHint).toContain(
        locale === "zh_cn" ? "不在检查范围内" : "not checked",
      );
      expect(labels.stageNote).toContain(locale === "zh_cn" ? "同一张标签" : "same label");
      expect(labels.stageNote).not.toMatch(/阶段|后续|stage|planned|later/i);
    }
  });
});
