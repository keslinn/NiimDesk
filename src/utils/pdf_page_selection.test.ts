import { describe, expect, it } from "vitest";
import { MAX_PDF_SELECTED_PAGES } from "$/utils/import_safety";
import { formatPdfPageRange, parsePdfPageRange } from "$/utils/pdf_page_selection";

describe("PDF page range text", () => {
  it("parses single pages, several pages and ranges into unique source order", () => {
    expect(parsePdfPageRange("", 5)).toEqual({ ok: true, pages: [] });
    expect(parsePdfPageRange("   ", 5)).toEqual({ ok: true, pages: [] });
    expect(parsePdfPageRange("2", 5)).toEqual({ ok: true, pages: [2] });
    expect(parsePdfPageRange("1-3,5", 5)).toEqual({ ok: true, pages: [1, 2, 3, 5] });
    expect(parsePdfPageRange("3,1,2", 5)).toEqual({ ok: true, pages: [1, 2, 3] });
    expect(parsePdfPageRange("5,3-4,3", 5)).toEqual({ ok: true, pages: [3, 4, 5] });
    expect(parsePdfPageRange("1，3", 5)).toEqual({ ok: true, pages: [1, 3] });
    expect(parsePdfPageRange(" 2 – 3 , 1 ", 5)).toEqual({ ok: true, pages: [1, 2, 3] });
    expect(parsePdfPageRange("1-1", 5)).toEqual({ ok: true, pages: [1] });
  });

  it("reports malformed, reversed and out-of-range text instead of dropping pages", () => {
    expect(parsePdfPageRange("abc", 5)).toEqual({ ok: false, error: { code: "format" } });
    expect(parsePdfPageRange("1,,2", 5)).toEqual({ ok: false, error: { code: "format" } });
    expect(parsePdfPageRange("1-", 5)).toEqual({ ok: false, error: { code: "format" } });
    expect(parsePdfPageRange("-1", 5)).toEqual({ ok: false, error: { code: "format" } });
    expect(parsePdfPageRange("0", 5)).toEqual({ ok: false, error: { code: "range", page: 0 } });
    expect(parsePdfPageRange("6", 5)).toEqual({ ok: false, error: { code: "range", page: 6 } });
    expect(parsePdfPageRange("1-6", 5)).toEqual({ ok: false, error: { code: "range", page: 6 } });
    expect(parsePdfPageRange("3-2", 5)).toEqual({ ok: false, error: { code: "order" } });
    expect(parsePdfPageRange("1-3,".repeat(40), 5)).toEqual({ ok: false, error: { code: "format" } });
  });

  it("rejects a range that selects more than the per-insertion page limit", () => {
    const over = MAX_PDF_SELECTED_PAGES + 1;
    expect(parsePdfPageRange(`1-${over}`, over + 5)).toEqual({
      ok: false,
      error: { code: "limit", maximum: MAX_PDF_SELECTED_PAGES },
    });
    expect(parsePdfPageRange(`1-${MAX_PDF_SELECTED_PAGES}`, over + 5)).toMatchObject({ ok: true });
  });

  it("formats sorted selections compactly for the range field", () => {
    expect(formatPdfPageRange([])).toBe("");
    expect(formatPdfPageRange([2])).toBe("2");
    expect(formatPdfPageRange([3, 1, 2, 5])).toBe("1-3,5");
    expect(formatPdfPageRange([5, 6, 9, 10, 11, 2])).toBe("2,5-6,9-11");
  });
});
