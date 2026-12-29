import { describe, expect, it } from "vitest";
import {
  attachPdfPageToCsvPlan,
  buildPdfPagePrintPlan,
  inspectPdfOutput,
  parsePdfPageMeta,
  PdfOutputError,
  readPdfPageMeta,
  selectPdfPageCanvas,
  type PdfPageMeta,
} from "./pdf_output";
import type { FabricJson } from "$/types";
import type { BatchPrintPlan } from "$/utils/batch_data";

const meta = (pageId: string, sourcePage: number, order: number, extra: Partial<PdfPageMeta> = {}): PdfPageMeta => ({
  version: 1,
  pageId,
  sourcePage,
  sourcePageCount: 2,
  order,
  fileName: "doc.pdf",
  importId: "import-1",
  ...extra,
});

const pageLayer = (id: string, sourcePage: number, order: number, src: string, extra: Record<string, unknown> = {}) => ({
  type: "Image",
  src,
  width: 240,
  height: 96,
  left: 0,
  top: 0,
  scaleX: 1,
  scaleY: 1,
  originX: "left",
  originY: "top",
  labelDeskPdfPage: meta(id, sourcePage, order),
  ...extra,
});

const sharedText = {
  type: "Textbox",
  text: "shared {serial}",
  left: 20,
  top: 10,
  width: 80,
  height: 20,
};

const canvas = (objects: unknown[]): FabricJson => ({ version: "7", objects } as unknown as FabricJson);

const sequence = { config: { prefix: "", start: "01", suffix: "", step: "2", count: "3" } };

describe("paged PDF output model", () => {
  it("recognizes pages, preserves source page order and keeps shared objects on every page", () => {
    const json = canvas([
      pageLayer("p2", 2, 2, "data:image/png;base64,BBBB"),
      sharedText,
      pageLayer("p1", 1, 1, "data:image/png;base64,AAAA"),
      { ...sharedText, text: "second shared" },
    ]);
    const info = inspectPdfOutput(json);
    expect(info.paged).toBe(true);
    expect(info.issues).toEqual([]);
    expect(info.pages.map(page => [page.pageId, page.sourcePage, page.order]))
      .toEqual([["p1", 1, 1], ["p2", 2, 2]]);
    expect(info.pages.every(page => page.visibleBase)).toBe(true);

    const first = selectPdfPageCanvas(json, "p1");
    expect(first.objects.map(node => (node as { labelDeskPdfPage?: { pageId: string } }).labelDeskPdfPage?.pageId ?? "shared"))
      .toEqual(["shared", "p1", "shared"]);
    const second = selectPdfPageCanvas(json, "p2");
    expect(second.objects.map(node => (node as { labelDeskPdfPage?: { pageId: string } }).labelDeskPdfPage?.pageId ?? "shared"))
      .toEqual(["p2", "shared", "shared"]);
    // The source JSON is never mutated.
    expect(json.objects).toHaveLength(4);
  });

  it("keeps a single selected second page with source page 2 and sequence index 0", () => {
    const info = inspectPdfOutput(canvas([
      sharedText,
      pageLayer("only-second", 2, 1, "data:image/png;base64,AAAA"),
    ]));
    expect(info.pages).toHaveLength(1);
    expect(info.pages[0]).toMatchObject({ sourcePage: 2, sourcePageCount: 2, order: 1 });
    const plan = buildPdfPagePrintPlan(info, 1, sequence);
    expect(plan.rows).toHaveLength(1);
    expect(plan.rows[0]).toMatchObject({
      sourceRow: 1,
      sequenceIndex: 0,
      quantity: 1,
      pdfPageMode: "pages",
      pdfPageId: "only-second",
      pdfSourcePage: 2,
    });
  });

  it("builds two logical pages at two copies each with sequence indexes 0 and 1", () => {
    const info = inspectPdfOutput(canvas([
      pageLayer("p1", 1, 1, "data:image/png;base64,AAAA"),
      pageLayer("p2", 2, 2, "data:image/png;base64,BBBB"),
    ]));
    const plan = buildPdfPagePrintPlan(info, 2, sequence);
    expect(plan.rows.map(row => [
      row.sourceRow, row.pdfSourcePage, row.sequenceIndex, row.quantity, row.pdfPageMode,
    ])).toEqual([
      [1, 1, 0, 2, "pages"],
      [2, 2, 1, 2, "pages"],
    ]);
  });

  it("does not use the serial count as the page count and still refuses invalid serial settings", () => {
    const info = inspectPdfOutput(canvas([
      pageLayer("p1", 1, 1, "data:image/png;base64,AAAA"),
      pageLayer("p2", 2, 2, "data:image/png;base64,BBBB"),
    ]));
    expect(buildPdfPagePrintPlan(info, 2, {
      config: { prefix: "", start: "01", suffix: "", step: "2", count: "1" },
    }).rows.map(row => row.sequenceIndex)).toEqual([0, 1]);
    expect(buildPdfPagePrintPlan(info, 2, {
      config: { prefix: "", start: "", suffix: "", step: "2", count: "2" },
      issue: "start",
    }).rows).toEqual([]);
  });

  it("rejects copies outside 1-99 and builds no rows", () => {
    const info = inspectPdfOutput(canvas([pageLayer("p1", 1, 1, "data:image/png;base64,AAAA")]));
    expect(buildPdfPagePrintPlan(info, 0, sequence).rows).toEqual([]);
    expect(buildPdfPagePrintPlan(info, 100, sequence).rows).toEqual([]);
    expect(buildPdfPagePrintPlan(info, 99, sequence).rows[0].quantity).toBe(99);
  });

  it("attaches one chosen page to explicit CSV rows without multiplying pages", () => {
    const info = inspectPdfOutput(canvas([
      pageLayer("p1", 1, 1, "data:image/png;base64,AAAA"),
      pageLayer("p2", 2, 2, "data:image/png;base64,BBBB"),
    ]));
    const base: BatchPrintPlan = {
      rows: [
        { sourceRow: 1, values: { sku: "A" }, times: 2, quantity: 4, sequenceIndex: 0, sequenceCsvCount: 2 },
        { sourceRow: 3, values: { sku: "B" }, times: 1, quantity: 2, sequenceIndex: 1, sequenceCsvCount: 2 },
      ],
      issues: [],
      key: "csv-plan",
    };
    const attached = attachPdfPageToCsvPlan(base, info.pages[1]);
    expect(attached.rows.map(row => [
      row.sourceRow, row.quantity, row.pdfPageMode, row.pdfPageId, row.pdfSourcePage, row.sequenceIndex,
    ])).toEqual([
      [1, 4, "csv", "p2", 2, 0],
      [3, 2, "csv", "p2", 2, 1],
    ]);
    expect(attached.key).not.toBe(base.key);
  });

  it("changes its plan identity when the same source page number gets a different raster", () => {
    const first = inspectPdfOutput(canvas([
      pageLayer("p1", 1, 1, "data:image/png;base64,AAAA"),
      pageLayer("p2", 2, 2, "data:image/png;base64,BBBB"),
    ]));
    const swapped = inspectPdfOutput(canvas([
      pageLayer("p1", 1, 1, "data:image/png;base64,AAAA"),
      pageLayer("p2", 2, 2, "data:image/png;base64,CCCC"),
    ]));
    expect(swapped.pages[1].sourcePage).toBe(2);
    expect(swapped.key).not.toBe(first.key);
    expect(buildPdfPagePrintPlan(swapped, 1, sequence).key)
      .not.toBe(buildPdfPagePrintPlan(first, 1, sequence).key);
  });

  it("keeps hidden background layers in the output and reports them as hidden", () => {
    const info = inspectPdfOutput(canvas([
      pageLayer("p1", 1, 1, "data:image/png;base64,AAAA", { visible: false }),
    ]));
    expect(info.pages[0].visibleBase).toBe(false);
    const selected = selectPdfPageCanvas(canvas([
      pageLayer("p1", 1, 1, "data:image/png;base64,AAAA", { visible: false }),
    ]), "p1");
    expect(selected.objects).toHaveLength(1);
    expect((selected.objects[0] as { visible?: boolean }).visible).toBe(false);
  });

  it("reports malformed, conflicted, duplicate-order and nested metadata and refuses page selection", () => {
    const invalid = inspectPdfOutput(canvas([
      { type: "Image", src: "data:image/png;base64,AAAA", labelDeskPdfPage: { version: 1, sourcePage: 3 } },
    ]));
    expect(invalid.paged).toBe(true);
    expect(invalid.issues[0]).toMatchObject({ code: "invalid-metadata", sourcePage: 3 });
    expect(() => selectPdfPageCanvas(canvas([
      { type: "Image", src: "data:image/png;base64,AAAA", labelDeskPdfPage: { version: 1, sourcePage: 3 } },
    ]), "missing")).toThrow(PdfOutputError);

    const nested = inspectPdfOutput(canvas([{
      type: "Group", objects: [pageLayer("nested", 2, 1, "data:image/png;base64,AAAA")],
    }]));
    expect(nested.paged).toBe(true);
    expect(nested.issues[0]).toMatchObject({ code: "nested-page-layer", sourcePage: 2 });

    const duplicateOrder = inspectPdfOutput(canvas([
      pageLayer("p1", 1, 1, "data:image/png;base64,AAAA"),
      pageLayer("p2", 2, 1, "data:image/png;base64,BBBB"),
    ]));
    expect(duplicateOrder.issues).toContainEqual({ code: "duplicate-order", sourcePage: 2 });

    const conflict = inspectPdfOutput(canvas([
      pageLayer("same", 1, 1, "data:image/png;base64,AAAA"),
      { ...pageLayer("same", 2, 2, "data:image/png;base64,BBBB") },
    ]));
    expect(conflict.issues).toContainEqual({ code: "page-conflict", index: 1, sourcePage: 2 });
  });

  it("reads metadata from live objects and treats ordinary labels as unpaged", () => {
    const live = { type: "Image", labelDeskPdfPage: meta("live", 2, 1) };
    expect(readPdfPageMeta(live)).toEqual(meta("live", 2, 1));
    expect(parsePdfPageMeta({ ...meta("bad", 2, 1), sourcePageCount: 1 }).ok).toBe(false);
    expect(inspectPdfOutput(canvas([{ type: "Rect" }, sharedText]))).toMatchObject({
      paged: false, pages: [], issues: [],
    });
  });
});
