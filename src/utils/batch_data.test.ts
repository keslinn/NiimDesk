import { describe, expect, it, vi } from "vitest";
import * as fabric from "fabric";
import type { FabricJson } from "$/types";
import {
  batchQuantityIssue,
  batchRowRangeIssue,
  buildBatchPrintPlan,
  buildBatchPrintRows,
  extractCanvasVariableKeys,
  codePrintFailure,
  codePrintError,
  parseBatchCsv,
  totalBatchLabels,
  validateBatchForCanvas,
  validateBatchRowRange,
} from "$/utils/batch_data";
import { canvasPreprocess, capturePrintTime, columnPlaceholder, initializeTemplateColumns, preprocessString, printContent, rememberCanvasColumnBindings, rememberTextColumnBindings, replayTextContentEdits, savedColumnDecisions, resolveColumnChoice, setFieldExpansion, textFieldParts } from "$/utils/canvas_preprocess";
import { InlineColumnHistory } from "$/utils/column_binding_history";
import { TextboxExt } from "$/fabric-object/textbox-ext";
import QRCode from "$/fabric-object/qrcode";
import Barcode from "$/fabric-object/barcode";
import { printFailureText } from "$/locale/print_failure";
import { pdfFailureLocationFromRow, withPrintFailurePdfLocation } from "$/utils/print_failure";

const canvasWithText = (...texts: string[]): FabricJson => ({
  version: "7.0.0",
  objects: texts.map((text) => ({ type: "Textbox", text }) as never),
});

describe("parseBatchCsv", () => {
  it("parses quoted commas, quoted newlines, and escaped newlines", () => {
    const parsed = parseBatchCsv('name,description\n"A, B","first\nsecond"\nC,line\\nwrapped');

    expect(parsed.valid).toBe(true);
    expect(parsed.rows[0].values).toEqual({ name: "A, B", description: "first\nsecond" });
    expect(parsed.rows[1].values.description).toBe("line\nwrapped");
  });

  it("rejects malformed quotes and preserves a quoted header, multiline field and escaped quote", () => {
    for (const csv of ['part\n"M01', 'part\n"M"01', 'part\nM"01']) {
      expect(parseBatchCsv(csv).valid).toBe(false);
    }
    const parsed = parseBatchCsv('\uFEFF"part",notes\r\n"M01","one\r\ntwo ""quoted"""');
    expect(parsed.valid).toBe(true);
    expect(parsed.rows[0].values).toEqual({ part: "M01", notes: 'one\r\ntwo "quoted"' });
  });

  it("rejects blank and duplicate headers", () => {
    const parsed = parseBatchCsv("name,,name\nA,B,C");

    expect(parsed.valid).toBe(false);
    expect(parsed.errors).toContain("Header 2 is empty.");
    expect(parsed.errors).toContain('Header "name" is duplicated.');
  });

  it("rejects mismatched rows", () => {
    const parsed = parseBatchCsv("a,b\n1\n2,3,4");
    expect(parsed.errors).toEqual([
      "Row 1 has 1 fields; expected 2.",
      "Row 2 has 3 fields; expected 2.",
    ]);
  });

  it("validates $times and accepts zero", () => {
    const valid = parseBatchCsv("name,$times\nA,\nB,0\nC,3");
    expect(valid.rows.map((row) => row.times)).toEqual([1, 0, 3]);
    expect(valid.valid).toBe(true);

    const invalid = parseBatchCsv("name,$times\nA,1.5\nB,-1");
    expect(invalid.valid).toBe(false);
    expect(invalid.errors).toHaveLength(2);
  });

  it("locates same-source paged row anomalies by output position and file in both languages", () => {
    const json = {
      version: "7",
      objects: [{ type: "QRCode", text: "{value}", width: 200, mode: "Kanji", ecl: "Q", qrVersion: 2 }],
    } as unknown as FabricJson;
    const rows = [
      {
        sourceRow: 1, values: { value: "漢字" },
        pdfPageMode: "pages" as const, pdfSourcePage: 1, pdfPageCount: 1, pdfPageFileName: "warehouse-A.pdf",
      },
      {
        sourceRow: 2, values: { value: "A漢" },
        pdfPageMode: "pages" as const, pdfSourcePage: 1, pdfPageCount: 1, pdfPageFileName: "warehouse-B.pdf",
      },
    ];
    const failure = codePrintFailure(json, rows, capturePrintTime());
    expect(failure?.reason).toMatchObject({
      code: "qr",
      row: 2,
      sourcePage: 1,
      outputPosition: 2,
      outputCount: 2,
      sourceFile: "warehouse-B.pdf",
    });
    const zh = printFailureText("zh_cn", failure);
    expect(zh).toContain("第 2 / 2 个输出位置（PDF 第 1 页，warehouse-B.pdf）：");
    expect(zh).not.toContain("第 2 行（PDF 第 1 页）");
    const en = printFailureText("en", failure);
    expect(en).toContain("Output position 2 of 2 (PDF page 1, warehouse-B.pdf):");
    expect(en).not.toContain("Row 2 (PDF page 1)");
  });

  it("locates a paged quantity limit by output position and file in both languages", () => {
    const rows = [
      {
        sourceRow: 1, quantity: 40_000, times: 40_000, values: {},
        pdfPageMode: "pages" as const, pdfPageId: "a", pdfSourcePage: 1, pdfPageCount: 1,
        pdfPageFileName: "warehouse-A.pdf",
      },
      {
        sourceRow: 2, quantity: 30_000, times: 30_000, values: {},
        pdfPageMode: "pages" as const, pdfPageId: "b", pdfSourcePage: 1, pdfPageCount: 1,
        pdfPageFileName: "warehouse-B.pdf",
      },
    ];
    const issue = batchQuantityIssue(rows, "B1");
    expect(issue).toMatchObject({
      code: "quantity-limit",
      row: 2,
      sourcePage: 1,
      outputPosition: 2,
      outputCount: 2,
      sourceFile: "warehouse-B.pdf",
    });
    const zh = printFailureText("zh_cn", { reason: issue! });
    expect(zh).toContain("第 2 / 2 个输出位置（PDF 第 1 页，warehouse-B.pdf）");
    expect(zh).toContain("上限");
    const en = printFailureText("en", { reason: issue! });
    expect(en).toContain("Output position 2 of 2 (PDF page 1, warehouse-B.pdf)");
    expect(en).toContain("limit");
  });

  it("keeps a CSV source row separate from the output order and file for PDF pages", () => {
    const csvRow = {
      sourceRow: 3,
      pdfSourcePage: 2,
      pdfPageMode: "csv" as const,
      pdfPageFileName: "two.pdf",
    };
    expect(pdfFailureLocationFromRow(csvRow, 2)).toEqual({
      sourcePage: 2,
      row: 3,
      sourceFile: "two.pdf",
    });
    // A later selected row stays its CSV source row, never a 1-based position.
    expect(pdfFailureLocationFromRow({ ...csvRow, sourceRow: 5 }, 1)).toEqual({
      sourcePage: 2,
      row: 5,
      sourceFile: "two.pdf",
    });
    // Pages mode keeps its existing output position and count unchanged.
    expect(pdfFailureLocationFromRow({
      sourceRow: 1,
      pdfSourcePage: 1,
      pdfPageMode: "pages",
      pdfPageFileName: "warehouse-A.pdf",
    }, 2)).toEqual({
      sourcePage: 1,
      outputPosition: 1,
      outputCount: 2,
      sourceFile: "warehouse-A.pdf",
    });
    expect(pdfFailureLocationFromRow({ sourceRow: 3 })).toBeUndefined();

    const generic = withPrintFailurePdfLocation(
      { detail: "Simulated transfer interrupted" },
      { sourcePage: 2, row: 3, sourceFile: "two.pdf" },
    );
    expect(generic).toEqual({
      sourcePage: 2,
      row: 3,
      sourceFile: "two.pdf",
      detail: "Simulated transfer interrupted",
    });
    expect(printFailureText("zh_cn", generic))
      .toBe("第 3 行（PDF 第 2 页，two.pdf）：Simulated transfer interrupted");
    expect(printFailureText("en", generic))
      .toBe("Row 3 (PDF page 2, two.pdf): Simulated transfer interrupted");
  });

  it("locates CSV row barcode, quantity and caught failures on the shared PDF page", () => {
    const json = {
      version: "7",
      objects: [{ type: "QRCode", text: "{value}", width: 200, mode: "Kanji", ecl: "Q", qrVersion: 2 }],
    } as unknown as FabricJson;
    const rows = [
      {
        sourceRow: 1, values: { value: "漢字" },
        pdfPageMode: "csv" as const, pdfSourcePage: 2, pdfPageFileName: "two.pdf",
      },
      {
        sourceRow: 3, values: { value: "A漢" },
        pdfPageMode: "csv" as const, pdfSourcePage: 2, pdfPageFileName: "two.pdf",
      },
    ];
    const failure = codePrintFailure(json, rows, capturePrintTime());
    expect(failure?.reason).toMatchObject({
      code: "qr",
      row: 3,
      sourcePage: 2,
      sourceFile: "two.pdf",
    });
    expect(failure?.reason).not.toHaveProperty("outputPosition");
    const zh = printFailureText("zh_cn", failure);
    expect(zh).toContain("第 3 行（PDF 第 2 页，two.pdf）：");
    expect(zh.match(/第 3 行/g)).toHaveLength(1);
    expect(zh.match(/PDF 第 2 页/g)).toHaveLength(1);
    expect(zh).not.toMatch(/个输出位置/);
    const en = printFailureText("en", failure);
    expect(en).toContain("Row 3 (PDF page 2, two.pdf):");
    expect(en.match(/Row 3/g)).toHaveLength(1);
    expect(en.match(/PDF page 2/g)).toHaveLength(1);
    expect(en).not.toMatch(/Output position/);

    const quantityRows = [
      {
        sourceRow: 1, quantity: 40_000, times: 40_000, values: {},
        pdfPageMode: "csv" as const, pdfSourcePage: 2, pdfPageFileName: "two.pdf",
      },
      {
        sourceRow: 3, quantity: 30_000, times: 30_000, values: {},
        pdfPageMode: "csv" as const, pdfSourcePage: 2, pdfPageFileName: "two.pdf",
      },
    ];
    const quantityIssue = batchQuantityIssue(quantityRows, "B1");
    expect(quantityIssue).toMatchObject({
      code: "quantity-limit",
      row: 3,
      sourcePage: 2,
      sourceFile: "two.pdf",
    });
    expect(quantityIssue).not.toHaveProperty("outputPosition");
    expect(printFailureText("zh_cn", { reason: quantityIssue! }))
      .toContain("第 3 行（PDF 第 2 页，two.pdf）将超过");
    expect(printFailureText("en", { reason: quantityIssue! }))
      .toContain("Row 3 (PDF page 2, two.pdf) would exceed");

    const caughtRows = [{
      sourceRow: 5, values: {},
      pdfPageMode: "csv" as const, pdfSourcePage: 2, pdfPageFileName: "two.pdf",
    }];
    const caughtJson = {
      version: "7",
      objects: [{ type: "QRCode", text: "{dt|YYYY}", width: 200, mode: "Byte", ecl: "M", qrVersion: 2 }],
    } as unknown as FabricJson;
    let calls = 0;
    const caught = codePrintFailure(caughtJson, caughtRows, () => {
      calls += 1;
      throw new Error("encoder exploded");
    });
    expect(calls).toBe(1);
    expect(caught).toEqual({
      detail: "encoder exploded",
      sourcePage: 2,
      row: 5,
      sourceFile: "two.pdf",
    });
    expect(printFailureText("zh_cn", caught))
      .toBe("第 5 行（PDF 第 2 页，two.pdf）：encoder exploded");
    expect(printFailureText("en", caught))
      .toBe("Row 5 (PDF page 2, two.pdf): encoder exploded");
  });

  it("keeps caught paged exceptions located once and preserves ordinary row detail", () => {
    const json = {
      version: "7",
      objects: [{ type: "QRCode", text: "{dt|YYYY}", width: 200, mode: "Byte", ecl: "M", qrVersion: 2 }],
    } as unknown as FabricJson;
    const failOnCall = (target: number) => {
      let calls = 0;
      return () => {
        calls += 1;
        if (calls === target) throw new Error("encoder exploded");
        return "2026";
      };
    };
    const rows = [
      {
        sourceRow: 1, values: {},
        pdfPageMode: "pages" as const, pdfSourcePage: 1, pdfPageFileName: "warehouse-A.pdf",
      },
      {
        sourceRow: 2, values: {},
        pdfPageMode: "pages" as const, pdfSourcePage: 1, pdfPageFileName: "warehouse-B.pdf",
      },
    ];
    const failure = codePrintFailure(json, rows, failOnCall(2));
    expect(failure).toEqual({
      detail: "encoder exploded",
      sourcePage: 1,
      outputPosition: 2,
      outputCount: 2,
      sourceFile: "warehouse-B.pdf",
    });
    const zh = printFailureText("zh_cn", failure);
    expect(zh).toBe("PDF 第 1 页（第 2 / 2 个输出位置，warehouse-B.pdf）：encoder exploded");
    expect(zh).not.toMatch(/Row|PDF page/);
    const en = printFailureText("en", failure);
    expect(en).toBe("PDF page 1 (Output position 2 of 2, warehouse-B.pdf): encoder exploded");
    expect(en.match(/PDF page 1/g)).toHaveLength(1);

    // Non-paged rows keep their original English Row prefix and raw detail.
    const plain = codePrintFailure(json, [{ sourceRow: 2, values: {} }], failOnCall(1));
    expect(plain).toEqual({ detail: "Row 2: encoder exploded" });
    expect(printFailureText("en", plain)).toBe("Row 2: encoder exploded");
    expect(codePrintFailure(json, [{}], failOnCall(1))).toEqual({ detail: "encoder exploded" });
  });
});

describe("batch validation and selection", () => {
  it("checks substituted EANs inside nested group masks while skipping hidden objects and retaining valid Code 128", () => {
    const json: FabricJson = { version: "7.0.0", objects: [
      { type: "Group", objects: [{ type: "Rect", clipPath: { type: "Barcode", visible: false, text: "{sku}" } }] },
      { type: "Group", visible: false, objects: [{ type: "Barcode", text: "" }] },
      { type: "Barcode", opacity: 0, text: "" },
      { type: "Barcode", encoding: "CODE128B", text: "ABC" },
    ] as unknown as FabricJson["objects"] };
    const good = { sourceRow: 2, values: { sku: "012345678901" } };
    const bad = { sourceRow: 5, values: { sku: "0123456789019" } };
    expect(codePrintError(json, [good], capturePrintTime())).toBeUndefined();
    expect(codePrintError(json, [good, bad], capturePrintTime())).toMatch(/第 5 行.*EAN-13 校验位错误/);
  });

  it("checks QR modes after row substitution and reports the first unprintable row", () => {
    const obj = { type: "QRCode", text: "{value}", width: 200, mode: "Kanji", ecl: "Q", qrVersion: 2 };
    const json = { version: "7", objects: [{ type: "Group", objects: [obj] }] } as unknown as FabricJson;
    const check = (...values: string[]) => codePrintError(json, values.map((value, index) => ({
      sourceRow: index + 2, values: { value },
    })), capturePrintTime());
    expect(check("漢字")).toBeUndefined();
    expect(check("漢字", "A漢")).toMatch(/3.*Kanji/);
    Object.assign(obj, { mode: "Byte", qrVersion: 1 });
    expect(check("中文", "hex:00 ff 80")).toBeUndefined();
    expect(check("hex:F")).toMatch(/2.*hex:/);
    expect(check("1234567890".repeat(10))).toMatch(/容量|capacity/);
    Object.assign(obj, { qrVersion: 40, width: 176 });
    expect(check("A")).toMatch(/177/);
  });

  it("checks the transformed QR footprint through groups and absolute masks", () => {
    const qr = { type: "QRCode", text: "ABC", width: 64, height: 64, qrVersion: 40 };
    const group = { type: "Group", scaleX: 3, scaleY: 3, angle: 90, flipX: true };
    const check = (object: unknown) => codePrintError({ version: "7", objects: [object] } as FabricJson,
      [{}], capturePrintTime());
    expect(check({ ...group, objects: [qr] })).toBeUndefined();
    expect(check({ ...group, objects: [{ ...qr, scaleY: 0.2 }] })).toMatch(/177/);
    expect(check({ ...group, objects: [{ type: "Rect", clipPath: { ...qr, absolutePositioned: true } }] })).toMatch(/177/);
    expect(check({ ...qr, angle: 30, qrVersion: 11 })).toMatch(/84/);
    expect(check({ ...qr, width: 177, height: 177, angle: 0.001 })).toBeUndefined();
    expect(check({ ...qr, width: 177, height: 176, angle: 0.001 })).toMatch(/177/);
  });

  it("finds placeholders recursively without changing source JSON", () => {
    const json = canvasWithText("{sku}", "{dt|YYYY}", "https://x/{serial}");
    const before = JSON.stringify(json);

    expect(extractCanvasVariableKeys(json)).toEqual(["sku", "dt", "serial"]);
    expect(JSON.stringify(json)).toBe(before);
  });

  it("blocks missing CSV columns but accepts built-in date variables", () => {
    const parsed = parseBatchCsv("sku\nABC");
    const validated = validateBatchForCanvas(parsed, canvasWithText("{sku} {dt} {serial}"));

    expect(validated.valid).toBe(false);
    expect(validated.errors).toContain("Missing CSV column: serial.");
  });

  it("rejects every invalid inclusive range instead of taking an intersection", () => {
    const parsed = parseBatchCsv("name,$times\nA,1\nB,1");

    for (const [start, end] of [
      [1, 3],
      [3, 3],
      [0, 1],
      [1.5, 2],
      [2, 1],
      [Number.NaN, 1],
    ] as const) {
      expect(validateBatchRowRange(parsed, start, end)).not.toBeNull();
      expect(buildBatchPrintRows(parsed, start, end, 1)).toEqual([]);
    }
    expect(validateBatchRowRange(parsed, 1, 2)).toBeNull();
  });

  it("carries the entered range values with each structured range reason", () => {
    const parsed = parseBatchCsv("name\nA\nB");
    expect(batchRowRangeIssue(parsed, 1, 2)).toBeNull();
    expect(batchRowRangeIssue(parsed, 1, 3)).toEqual({
      code: "end-after-last", startRow: 1, endRow: 3, lastRow: 2,
    });
    expect(batchRowRangeIssue(parsed, 2, 1)).toEqual({
      code: "start-after-end", startRow: 2, endRow: 1,
    });
    expect(batchRowRangeIssue(parsed, 1.5, 2)).toEqual({
      code: "not-whole", startRow: 1.5, endRow: 2,
    });
    expect(batchRowRangeIssue(parsed, 0, 1)).toEqual({
      code: "below-one", startRow: 0, endRow: 1,
    });
    expect(batchRowRangeIssue(parseBatchCsv("name\n"), 1, 1)).toEqual({ code: "no-rows" });

    // Existing callers keep their original English diagnostics.
    expect(validateBatchRowRange(parsed, 1, 3))
      .toBe("To row must be at or before the last data row (2).");
    expect(validateBatchRowRange(parsed, 2, 1))
      .toBe("From row must be less than or equal to To row.");
    expect(validateBatchRowRange(parseBatchCsv("name\n"), 1, 1))
      .toBe("CSV data has no data rows.");
  });

  it("tags a quantity rejection with the row, task and limit it used", () => {
    const rows = buildBatchPrintRows(parseBatchCsv("name,$times\nA,40000\nB,30000"), 1, 2, 1);
    expect(batchQuantityIssue(rows, "B1")).toEqual({
      code: "quantity-limit", row: 2, limit: 65_535, task: "B1",
    });
    expect(batchQuantityIssue(buildBatchPrintRows(parseBatchCsv("name,$times\nA,1"), 1, 1, 1), "B1"))
      .toBeUndefined();
  });

  it("accepts all and single-row inclusive ranges and rejects a shortened CSV range", () => {
    const parsed = parseBatchCsv("name\nA\nB\nC");
    expect(buildBatchPrintRows(parsed, 1, 3, 1).map((row) => row.sourceRow)).toEqual([1, 2, 3]);
    expect(buildBatchPrintRows(parsed, 2, 2, 1).map((row) => row.sourceRow)).toEqual([2]);

    const shortened = parseBatchCsv("name\nA\nB");
    expect(validateBatchRowRange(shortened, 1, 3)).toContain("last data row (2)");
    expect(buildBatchPrintRows(shortened, 1, 3, 1)).toEqual([]);
  });

  it("gives a different batch identity for equal totals with different rows/values", () => {
    const base = parseBatchCsv("name,$times\nA,1\nB,1");
    const plan = buildBatchPrintPlan(base, "range", 1, 2, 1);
    const changedQuantity = buildBatchPrintPlan(
      parseBatchCsv("name,$times\nA,2\nB,0"),
      "range",
      1,
      2,
      1,
    );
    const changedValue = buildBatchPrintPlan(
      parseBatchCsv("name,$times\nX,1\nB,1"),
      "range",
      1,
      2,
      1,
    );

    expect(totalBatchLabels(plan.rows)).toBe(2);
    expect(totalBatchLabels(changedQuantity.rows)).toBe(2);
    expect(changedQuantity.key).not.toBe(plan.key);
    expect(changedValue.key).not.toBe(plan.key);
    expect(buildBatchPrintPlan(base, "range", 1, 2, 2).key).not.toBe(plan.key);
    expect(buildBatchPrintPlan(base, "range", 2, 2, 1).key).not.toBe(plan.key);
    expect(buildBatchPrintPlan(base, "all", 1, 2, 1).key).not.toBe(plan.key);
  });

  it("plans checked source rows in file order, including skipped checks in the confirmation key", () => {
    const parsed = parseBatchCsv("sku,$times\nM01,2\nM02,0\nM03,3");
    const plan = (picked?: number[]) =>
      buildBatchPrintPlan(parsed, "picked", 1, 3, 2, undefined, picked && new Set(picked));
    expect(plan().rows).toEqual([]);
    expect(plan([]).rows).toEqual([]);
    expect(plan([1, 4]).rows).toEqual([]);
    expect(plan([2]).rows).toEqual([]);
    expect(plan([3, 1, 1]).rows.map(row => [row.sourceRow, row.quantity])).toEqual([[1, 4], [3, 6]]);
    expect(plan([3, 1]).key).toBe(plan([1, 3]).key);
    expect(plan([3, 1]).key).not.toBe(plan([1, 2, 3]).key);
    expect(plan([1, 2, 3]).key).not.toBe(buildBatchPrintPlan(parsed, "all", 1, 3, 2).key);
  });

  it("validates selected quantities before filtering zeros without changing the original parse result", () => {
    const parsed = parseBatchCsv("sku,$times\nA,2\nB,-1\nC,0\nD,3\nE,9007199254740993");
    const select = (...ids: number[]) => buildBatchPrintPlan(parsed, "picked", 1, 5, 2, undefined, new Set(ids));
    expect(select(4, 3, 1).rows.map(row => [row.sourceRow, row.quantity])).toEqual([[1, 4], [4, 6]]);
    expect(select(1, 2).rows).toEqual([]);
    expect(select(4, 5).rows).toEqual([]);
    expect(buildBatchPrintRows(parsed, 3, 4, 1).map(row => row.sourceRow)).toEqual([4]);
    expect(buildBatchPrintRows(parsed, 1, 5, 1)).toEqual([]);
    expect(parsed.valid).toBe(false);
    expect(parsed.issues).toEqual([
      { code: "times-invalid", row: 2, value: "-1" },
      { code: "times-unsafe", row: 5, value: "9007199254740993" },
    ]);
  });

  it("keeps missing columns blocking even if every bad quantity is excluded", () => {
    const parsed = validateBatchForCanvas(parseBatchCsv("sku,$times\nA,2\nB,-1"), canvasWithText("{absent}"));
    const plan = buildBatchPrintPlan(parsed, "picked", 1, 2, 1, undefined, new Set([1]));
    expect(plan.issues).toContainEqual({ code: "missing-columns", names: ["absent"] });
    expect(plan.rows).toEqual([]);
  });

  it.each(["sku,sku", "sku,", "sku,$times\nshort", "sku,$times\n\"broken"])(
    "does not exclude a structural issue when picking a row from %s", header => {
      const parsed = parseBatchCsv(header + "\nA,2\nB,-1");
      expect(parsed.valid).toBe(false);
      expect(buildBatchPrintPlan(parsed, "picked", 1, parsed.rows.length, 1, undefined, new Set([1])).rows).toEqual([]);
    },
  );

  it("keeps zero-$times rows skipped and reports no rows when all are zero", () => {
    const mixed = parseBatchCsv("name,$times\nA,0\nB,2\nC,0");
    expect(buildBatchPrintRows(mixed, 1, 3, 1).map((row) => row.sourceRow)).toEqual([2]);

    const allZero = parseBatchCsv("name,$times\nA,0\nB,0");
    expect(buildBatchPrintRows(allZero, 1, 2, 1)).toEqual([]);
  });

  it("applies inclusive ranges, $times, and global copies", () => {
    const parsed = parseBatchCsv("name,$times\nA,2\nB,0\nC,3");
    const rows = buildBatchPrintRows(parsed, 1, 3, 2);

    expect(rows.map((row) => [row.sourceRow, row.quantity])).toEqual([[1, 4], [3, 6]]);
    expect(totalBatchLabels(rows)).toBe(10);
  });
});

describe("capturePrintTime", () => {
  it.each([
    [-15, "+00:15 +0015"],
    [15, "-00:15 -0015"],
    [1, "+00:00 +0000"],
  ] as const)("retains local fields and the original offset format for getTimezoneOffset() = %i", (minutes, expected) => {
    // A local hour different from UTC also detects an unintended conversion
    // when Day.js rounds a small historical offset to zero.
    vi.spyOn(Date, "now").mockReturnValue(Date.UTC(1900, 0, 1, 12));
    vi.spyOn(Date.prototype, "getHours").mockReturnValue(11);
    const offset = vi.spyOn(Date.prototype, "getTimezoneOffset").mockReturnValue(minutes);
    try {
      const format = capturePrintTime();
      offset.mockReturnValue(-480);
      expect(format("HH [Z] Z ZZ")).toBe("11 Z " + expected);
      expect(capturePrintTime()("Z")).toBe("+08:00");
    } finally {
      vi.restoreAllMocks();
    }
  });
});

describe("preprocessString", () => {
  it("substitutes variables while keeping unknown placeholders", () => {
    expect(preprocessString("SKU {sku} / {missing}", { sku: "ABC" })).toBe("SKU ABC / {missing}");
  });

  it("finds inner references inside literal brace text and preserves braces in existing date filters", () => {
    const input = "包装 {batch note|{sku}} {备注|{sku}} {dt|[a{]YYYY}";
    expect(extractCanvasVariableKeys(canvasWithText(input))).toEqual(["sku", "dt"]);
    expect(preprocessString(input, { sku: "ABC1", 备注: "other" })).toBe(
      "包装 {batch note|ABC1} {备注|ABC1} a{" + new Date().getFullYear(),
    );
    expect(validateBatchForCanvas(parseBatchCsv("item\nPen"), canvasWithText(input)).valid).toBe(false);
  });

  it("requires the declared sku while quoted and stored references retain their exact padded key", () => {
    const values = { " sku ": "padded" };
    const headers = new Set(Object.keys(values));
    const source = "{ sku }";
    expect(extractCanvasVariableKeys(canvasWithText(source), headers)).toEqual(["sku"]);
    expect(preprocessString(source, values)).toBe(source);
    expect(preprocessString(source, { ...values, sku: "regular" })).toBe("regular");
    expect(preprocessString(columnPlaceholder(" sku "), values)).toBe("padded");
    expect(preprocessString(source, values, [[source, " sku "]])).toBe("padded");
  });

  it("keeps the CSV column dt distinct from the built-in date in validation and output", () => {
    const field = columnPlaceholder("dt");
    const source = `{dt|YYYY}/${field}`;
    const missing = parseBatchCsv("other\nvalue");
    expect(validateBatchForCanvas(missing, canvasWithText(source)).errors).toEqual(["Missing CSV column: dt."]);
    expect(validateBatchForCanvas(missing, canvasWithText("{dt|YYYY}")).valid).toBe(true);
    expect(preprocessString(source, { dt: "my row" })).toBe(`${new Date().getFullYear()}/my row`);
    expect(preprocessString(field, {})).toBe(field);
  });

  it("validates and renders legacy fields in the original quoted text without interpreting row values", () => {
    const token = '{["{ sku } {qty}"]}';
    const json = canvasWithText(token);
    json.objects[0].labelDeskCsvBindings = "&" + token;
    expect(validateBatchForCanvas(parseBatchCsv("sku\nA"), json).errors).toEqual(["Missing CSV column: qty."]);
    expect(preprocessString(token, { sku: "{qty}", qty: "2" }, "&" + token)).toBe('{["{qty} 2"]}');
    expect(preprocessString(token, { sku: "A", qty: "2" }, "!" + token)).toBe(token);
  });

  it("restores only the edited nested layout among equal literal, exact-column and modern tokens", () => {
    const token = '{["{sku}"]}';
    const prefix = [token, token, token, ""].join("/");
    const box = Object.assign(Object.create(fabric.FabricText.prototype), {
      text: prefix + token,
      labelDeskCsvBindings: "!+-&" + token + "+{sku}",
    }) as fabric.FabricText;
    const headers = new Set<string>();
    rememberTextColumnBindings(box, headers);
    box.text = prefix + '{"{sku}"]}';
    rememberTextColumnBindings(box, headers, undefined, prefix.length + 1);
    box.text = prefix + token;
    rememberTextColumnBindings(box, headers, undefined, prefix.length + 2);
    const row = { sku: "inner", "{sku}": "decoded", '["{sku}"]': "raw" };
    expect(preprocessString(box.text, row, box.labelDeskCsvBindings)).toBe(token + '/raw/decoded/{["inner"]}');
  });

  it.each(["!", "+", "*", ":"])("restores the %s outer choice at its own repaired brackets after reopening", mode => {
    const token = '{["{sku}"]}';
    const prefix = "📦 " + token + "/";
    const text = prefix + token;
    const makeBox = (props: Partial<fabric.FabricText>) =>
      Object.assign(Object.create(fabric.FabricText.prototype), props) as fabric.FabricText;
    const box = makeBox({ text, labelDeskCsvBindings: "-" + mode + token });
    const headers = new Set<string>();
    rememberTextColumnBindings(box, headers);
    box.text = prefix + '{"{sku}"]}';
    rememberTextColumnBindings(box, headers, undefined, prefix.length + 1);
    const reopened = makeBox({
      text: box.text, labelDeskCsvBindings: box.labelDeskCsvBindings, labelDeskCsvFragments: box.labelDeskCsvFragments,
    });
    rememberTextColumnBindings(reopened, headers);
    reopened.text = text;
    rememberTextColumnBindings(reopened, headers, undefined, prefix.length + 2);
    expect(reopened.labelDeskCsvBindings).toBe("-" + mode + token);
    expect(reopened.labelDeskCsvFragments).toBeUndefined();
  });

  it("reads F10 interrupted fields and keeps the separate decision on an identical neighbour", () => {
    const token = '{["{sku}"]}';
    const text = '{"{sku}"]}/{sku}';
    const json = canvasWithText(text);
    const object = json.objects[0];
    object.labelDeskCsvFragments = "2+" + token;
    object.labelDeskCsvBindings = "-!{sku}";
    expect(validateBatchForCanvas(parseBatchCsv("sku\nwrong"), json).errors).toEqual(['Missing CSV column: ["{sku}"].']);
    const box = Object.assign(Object.create(fabric.FabricText.prototype), object);
    const canvas = { getObjects: () => [box] } as unknown as fabric.Canvas;
    const choices = savedColumnDecisions(canvas).pending;
    expect(choices.map(choice => choice.source)).toEqual(['{"', '"]}']);
    for (const choice of choices) expect(resolveColumnChoice(choice, { affix: "" })).toBe(true);
    expect(savedColumnDecisions(canvas).pending).toEqual([]);
    const row = { sku: "wrong", '["{sku}"]': "right" };
    expect(preprocessString(text, row, box.labelDeskCsvBindings, box.labelDeskCsvFragments)).toBe("right/{sku}");
  });

  it("keeps each equal complete key and its saved neighbours independent after migration", () => {
    const outer = '{["{sku}}"]}';
    const old = '{["{sku}"]}';
    const text = [outer, outer, outer].join("/");
    const box = Object.assign(Object.create(fabric.FabricText.prototype), {
      text, labelDeskCsvFragments: "3+" + old + (outer.length + 4) + "*" + old,
      labelDeskCsvBindings: "--!" + outer,
    });
    const canvas = { getObjects: () => [box] } as unknown as fabric.Canvas;
    const [first, second] = savedColumnDecisions(canvas).pending;
    expect(resolveColumnChoice(second, { enclosure: "new" })).toBe(true);
    expect(resolveColumnChoice(first, { enclosure: "separate" })).toBe(true);
    expect(savedColumnDecisions(canvas).pending).toEqual([]);
    const row = { '["{sku}"]': "raw", "{sku}}": "new" };
    expect(preprocessString(text, row, box.labelDeskCsvBindings, box.labelDeskCsvFragments))
      .toBe('{["raw}"]}/new/' + outer);
  });

  it.each(["{sku}", "{xskuY}", "{货sku号}", "{$sku}", "{part sku}"])(
    "requires a choice for the complete field %s only at the archived position", source => {
      const key = source.slice(1, -1);
      const text = source + "/" + source;
      const old = '{["sku"]}';
      const box = Object.assign(Object.create(fabric.FabricText.prototype), {
        text, labelDeskCsvFragments: text.indexOf("sku") + "+" + old, labelDeskCsvBindings: "-!" + source,
      });
      const canvas = { getObjects: () => [box] } as unknown as fabric.Canvas;
      const pending = savedColumnDecisions(canvas).pending;
      expect(pending.map(p => [p.offset, p.columns])).toEqual([[0, [key]]]);
      expect(resolveColumnChoice(pending[0], { enclosure: "new", column: key })).toBe(true);
      expect(preprocessString(text, { [key]: "NEW", '["sku"]': "OLD" }, box.labelDeskCsvBindings, box.labelDeskCsvFragments))
        .toBe("NEW/" + source);
    },
  );

  it("keeps the old column and surrounding characters after choosing against the complete field", () => {
    const text = "{xskuY}";
    const box = Object.assign(Object.create(fabric.FabricText.prototype), { text, labelDeskCsvFragments: '2+{["sku"]}' });
    const canvas = { getObjects: () => [box] } as unknown as fabric.Canvas;
    const [choice] = savedColumnDecisions(canvas).pending;
    expect(resolveColumnChoice(choice, { enclosure: "separate" })).toBe(true);
    expect(savedColumnDecisions(canvas).pending).toEqual([]);
    expect(preprocessString(text, { '["sku"]': "OLD", xskuY: "NEW" }, box.labelDeskCsvBindings, box.labelDeskCsvFragments))
      .toBe("{xOLDY}");
  });

  it.each(["padded", "trimmed", "clock"])("round-trips the %s meaning of a complete ordinary field", mode => {
    const text = mode === "clock" ? "{dt|[sku]}" : "{ x sku y }";
    const box = Object.assign(Object.create(fabric.FabricText.prototype), {
      text, labelDeskCsvFragments: text.indexOf("sku") + '+{["sku"]}',
    });
    const canvas = { getObjects: () => [box] } as unknown as fabric.Canvas;
    const [choice] = savedColumnDecisions(canvas).pending;
    if (mode === "clock") {
      expect(choice.date).toBe(true);
      expect(resolveColumnChoice(choice, { enclosure: "date" })).toBe(true);
    } else {
      expect(choice.columns).toEqual(["x sku y", " x sku y "]);
      expect(resolveColumnChoice(choice, { enclosure: "new", column: mode === "padded" ? " x sku y " : "x sku y" })).toBe(true);
    }
    const row = { dt: "DATA", "x sku y": "TRIM", " x sku y ": "EXACT" };
    expect(preprocessString(text, row, box.labelDeskCsvBindings, box.labelDeskCsvFragments))
      .toBe(mode === "clock" ? "sku" : mode === "padded" ? "EXACT" : "TRIM");
  });

  it.each([
    ["qty", "OUTER}"],
    ["XskuY", "{qty|INNER}"],
  ])("uses the exact text range of the overlapping complete field %s", (column, expected) => {
    const text = '{qty|{["XskuY"]}}';
    const box = Object.assign(Object.create(fabric.FabricText.prototype), {
      text, labelDeskCsvFragments: '9+{["sku"]}',
    });
    const canvas = { getObjects: () => [box] } as unknown as fabric.Canvas;
    const choice = savedColumnDecisions(canvas).pending.find(item => item.columns.includes(column))!;
    expect(resolveColumnChoice(choice, { enclosure: "new", column })).toBe(true);
    expect(preprocessString(text, { qty: "OUTER", XskuY: "INNER" }, box.labelDeskCsvBindings, box.labelDeskCsvFragments)).toBe(expected);
  });

  it("allows an independent ordinary field after a saved body that starts an incomplete filter", () => {
    const text = "{a| / {xskuY}";
    const box = Object.assign(Object.create(fabric.FabricText.prototype), {
      text, labelDeskCsvFragments: '0+{["{a|"]}8+{["sku"]}',
    });
    const canvas = { getObjects: () => [box] } as unknown as fabric.Canvas;
    const choice = savedColumnDecisions(canvas).pending.find(item => item.columns.includes("xskuY"))!;
    expect(resolveColumnChoice(choice, { enclosure: "new", column: "xskuY" })).toBe(true);
    expect(savedColumnDecisions(canvas).pending).toEqual([]);
    expect(preprocessString(text, { '["{a|"]': "LEFT", xskuY: "RIGHT" }, box.labelDeskCsvBindings, box.labelDeskCsvFragments))
      .toBe("LEFT / RIGHT");
  });

  it("honours the archived parse boundary on the far side of an unfinished filter", () => {
    const text = "{wrong| / {xskuY|tag}";
    const box = Object.assign(Object.create(fabric.FabricText.prototype), {
      text, labelDeskCsvFragments: '12+{["sku"]}', labelDeskCsvBindings: "~{xskuY|tag}#10",
    });
    const canvas = { getObjects: () => [box] } as unknown as fabric.Canvas;
    expect(savedColumnDecisions(canvas).pending.map(item => item.source)).toEqual(["{xskuY|tag}"]);
    rememberTextColumnBindings(box, new Set());
    expect(box.labelDeskCsvBindings).toBe("#10");
    const copy = Object.assign(Object.create(fabric.FabricText.prototype), {
      text, labelDeskCsvFragments: box.labelDeskCsvFragments, labelDeskCsvBindings: box.labelDeskCsvBindings,
    });
    rememberTextColumnBindings(copy, new Set());
    copy.text = "📦" + text;
    rememberTextColumnBindings(copy, new Set(), undefined, 2);
    const reopened = { getObjects: () => [copy] } as unknown as fabric.Canvas;
    expect(copy.labelDeskCsvBindings).toBe("#12");
    expect(savedColumnDecisions(reopened).pending.map(item => item.columns)).toEqual([["xskuY", "xskuY|tag"]]);
  });

  it("persists a partially printed prefix on reopening an ambiguous F11 saved field", () => {
    const text = '{[{sku}"]}';
    const token = '{["{sku}"]}';
    const load = (fragments: string) => {
      const box = Object.assign(Object.create(fabric.FabricText.prototype), { text, labelDeskCsvFragments: fragments });
      const canvas = { getObjects: () => [box] } as unknown as fabric.Canvas;
      return { box, canvas };
    };
    const legacy = load("2,0,3+" + token);
    const [choice] = savedColumnDecisions(legacy.canvas).pending;
    expect(choice.source).toBe("{[");
    expect(resolveColumnChoice(choice, { affix: "{" })).toBe(true);
    const reopened = load(legacy.box.labelDeskCsvFragments);
    expect(savedColumnDecisions(reopened.canvas).pending).toEqual([]);
    expect(preprocessString(text, { '["{sku}"]': "A" }, undefined, reopened.box.labelDeskCsvFragments)).toBe("{A");
  });

  it("discards the interrupted choice when the selected header contents are replaced", () => {
    const token = '{["{sku}"]}';
    const box = Object.assign(Object.create(fabric.FabricText.prototype), {
      text: token, labelDeskCsvBindings: "!" + token,
    }) as fabric.FabricText;
    const headers = new Set<string>();
    rememberTextColumnBindings(box, headers);
    box.text = '{"{sku}"]}';
    rememberTextColumnBindings(box, headers, undefined, 1);
    box.text = '{"other"]}';
    rememberTextColumnBindings(box, headers, undefined, { caret: 7, selection: [2, 7] });
    expect(box.labelDeskCsvFragments).toBeUndefined();
    box.text = '{["other"]}';
    rememberTextColumnBindings(box, headers, undefined, 2);
    expect(preprocessString(box.text, { other: "NEW" }, box.labelDeskCsvBindings)).toBe("NEW");
  });

  it("restores each inline step even when an identical paste changes only the second occurrence", () => {
    const token = "{dt|YYYY}";
    const text = token + "/" + token;
    const box = Object.assign(Object.create(fabric.FabricText.prototype), {
      text, labelDeskCsvBindings: "-*" + token,
    }) as fabric.FabricText;
    const headers = new Set<string>();
    rememberTextColumnBindings(box, headers);
    const history = new InlineColumnHistory(box);
    rememberTextColumnBindings(box, headers, undefined, { caret: text.length, selection: [token.length + 1, text.length] });
    history.append(box);
    expect(box.labelDeskCsvBindings).toBeUndefined();
    expect(history.restore(box, "historyUndo")).toBe(true);
    const year = new Date().getFullYear();
    expect(preprocessString(text, { dt: "ROW" }, box.labelDeskCsvBindings)).toBe(year + "/ROW");
    expect(history.restore(box, "historyRedo")).toBe(true);
    expect(preprocessString(text, { dt: "ROW" }, box.labelDeskCsvBindings)).toBe(year + "/" + year);
    expect(history.restore(box, "historyUndo")).toBe(true);
    box.text += ".";
    rememberTextColumnBindings(box, headers, undefined, box.text.length);
    history.append(box);
    expect(history.restore(box, "historyRedo")).toBe(false);
    expect(preprocessString(box.text, { dt: "ROW" }, box.labelDeskCsvBindings)).toBe(year + "/ROW.");
  });

  it("keeps an untouched peer while a partial filter in the preceding occurrence crosses its opening brace", () => {
    const token = '{["{sku}"]}';
    const prefix = token + " | ";
    const suffix = " | " + token;
    let box = Object.assign(Object.create(fabric.FabricText.prototype), {
      text: prefix + token + suffix, labelDeskCsvBindings: "!&+" + token + "+{sku}",
    }) as fabric.FabricText;
    const headers = new Set<string>();
    rememberTextColumnBindings(box, headers);
    for (let n = 1; n <= token.length; n++) {
      const start = prefix.length + n - 1;
      box.text = prefix + token.slice(0, n) + suffix;
      rememberTextColumnBindings(box, headers, undefined, { caret: start + 1, selection: [start, n === 1 ? start + token.length : start] });
      if (n === 5) {
        const value = preprocessString(box.text, { '["{sku}"]': "RAW" }, box.labelDeskCsvBindings);
        expect(value).toBe(prefix + token.slice(0, n) + " | RAW");
        box = Object.assign(Object.create(fabric.FabricText.prototype), { text: box.text, labelDeskCsvBindings: box.labelDeskCsvBindings });
        rememberTextColumnBindings(box, headers);
      }
    }
    expect(box.labelDeskCsvBindings).toBe("!-+" + token);
  });

  it("uses the restored selection when a native transaction skips an identical intermediate value", () => {
    const text = "{dt|YYYY}";
    const box = Object.assign(Object.create(fabric.FabricText.prototype), {
      text, labelDeskCsvBindings: "*" + text,
    }) as fabric.FabricText;
    const history = new InlineColumnHistory(box);
    delete box.labelDeskCsvBindings;
    box.text = "{";
    history.append(box, [0, text.length], [1, 1]);
    box.text = text;
    history.append(box, [1, 1], [text.length, text.length]);
    box.text += "x";
    history.append(box, [text.length, text.length], [box.text.length, box.text.length]);
    box.text = text;
    expect(history.restore(box, "historyUndo", [0, text.length])).toBe(true);
    expect(box.labelDeskCsvBindings).toBe("*" + text);
    box.text += "x";
    expect(history.restore(box, "historyRedo", [box.text.length, box.text.length])).toBe(true);
    expect(box.labelDeskCsvBindings).toBeUndefined();
  });

  it("round-trips inserted headers exactly and reports them if the CSV is replaced", () => {
    const columns = ["物料号", "$times", "批 次-1", " 货号 ", "A|B", '箱{"号"}', "toString", "__proto__"];
    const inserted = columns.map(columnPlaceholder).join("/");
    const csv = columns.map(name => '"' + name.replaceAll('"', '""') + '"').join(",");
    const parsed = parseBatchCsv(csv + "\nA,2,C,D,E,F,G,H");
    expect(validateBatchForCanvas(parsed, canvasWithText(inserted)).errors).toEqual([]);
    expect(preprocessString(inserted, parsed.rows[0].values)).toBe("A/2/C/D/E/F/G/H");
    expect(extractCanvasVariableKeys(canvasWithText(inserted))).toEqual(columns);
    expect(validateBatchForCanvas(parseBatchCsv("item\n1"), canvasWithText(inserted)).valid).toBe(false);
    expect(preprocessString("{toString} / {free form}", {})).toBe("{toString} / {free form}");
    expect(preprocessString("{批 次-1}:{ 货号 }:{A|B}", parsed.rows[0].values)).toBe("C:D:E");
  });

  it("checks rendered object fields and clipping masks without treating metadata as label text", () => {
    const json = { objects: [{ type: "Group", objects: [{
      type: "Rect", text: "{nonrendered}", metadata: { text: "{note}" },
      clipPath: { type: "Group", objects: [{ type: "Textbox", text: "{蒙版}" }] },
    }] }] } as unknown as FabricJson;
    expect(extractCanvasVariableKeys(json)).toEqual(["蒙版"]);
  });

  it("substitutes text, QR, and barcode objects on a temporary canvas", () => {
    // Use class prototypes without invoking Fabric constructors, which require a browser document.
    const text = Object.assign(Object.create(TextboxExt.prototype), { text: "{name}", fontAutoSize: false }) as TextboxExt;
    const qr = Object.assign(Object.create(QRCode.prototype), { text: "https://example.com/{id}" }) as QRCode;
    const barcode = Object.assign(Object.create(Barcode.prototype), { text: "{code}" }) as Barcode;
    const objects: fabric.FabricObject[] = [text, qr, barcode];
    const canvas = {
      forEachObject(callback: (object: fabric.FabricObject) => void) {
        objects.forEach(callback);
      },
    } as unknown as fabric.Canvas;

    canvasPreprocess(canvas, { name: "Widget", id: "42", code: "ABC123" });

    expect(text.text).toBe("Widget");
    expect(qr.text).toBe("https://example.com/42");
    expect(barcode.text).toBe("ABC123");
  });
});

describe("CSV field reference expansion", () => {
  it("expands only the occurrence the employee opted in and keeps the equal peer raw", () => {
    const row = { sku: "B2-{code}", code: "M01" };
    const text = "{sku} | {sku}";
    expect(preprocessString(text, row)).toBe("B2-{code} | B2-{code}");
    expect(preprocessString(text, row, "+{sku}")).toBe("B2-{code} | B2-{code}");
    expect(preprocessString(text, row, "+>{sku}")).toBe("B2-{code} | B2-M01");
    expect(preprocessString(text, row, ">+{sku}")).toBe("B2-M01 | B2-{code}");

    // Each row uses its own values. A raw field is not reinterpreted even
    // when its cell text looks like the neighbouring row reference.
    expect(preprocessString("{sku}{sku}", row, ">+{sku}")).toBe("B2-M01B2-{code}");
    expect(preprocessString("{sku}{sku}", { sku: "B2-{code}", code: "M02" }, ">+{sku}")).toBe("B2-M02B2-{code}");
  });

  it("resolves several levels, the insertable column syntax and the original date rules", () => {
    const formatDate = (_format?: string, offset?: { value: number }) => offset ? "2028-02-01" : "2028-01-31";
    const cell = "B2-{编号}/{code}/" + columnPlaceholder("A|B") + "/{dt|YYYY}";
    const row = { cell, 编号: "M01", code: "C2", "A|B": "E", dt: "ROW-DT" };
    // A row column named dt keeps its original precedence inside a cell.
    expect(preprocessString("{cell}", row, ">{cell}", undefined, formatDate)).toBe("B2-M01/C2/E/ROW-DT");
    expect(preprocessString("{cell}", { cell: "{dt|YYYY} {dt+1d|YYYY-MM-DD}" }, ">{cell}", undefined, formatDate))
      .toBe("2028-01-31 2028-02-01");
  });

  it("stops at ten replacement passes and keeps unknown, self and mutual references", () => {
    const chain = (length: number) => {
      const row: Record<string, string> = {};
      for (let i = 1; i < length; i++) row["k" + i] = "{k" + (i + 1) + "}";
      row["k" + length] = "END";
      return row;
    };
    expect(preprocessString("{k1}", chain(10), ">{k1}")).toBe("END");
    expect(preprocessString("{k1}", chain(12), ">{k1}")).toBe("{k12}");
    expect(preprocessString("{a}", { a: "x{missing}y" }, ">{a}")).toBe("x{missing}y");
    expect(preprocessString("{a}", { a: "{a}" }, ">{a}")).toBe("{a}");
    expect(preprocessString("{a}", { a: "{a}{a}" }, ">{a}")).toBe("{a}{a}");
    expect(preprocessString("{a}", { a: "{b}", b: "{a}" }, ">{a}")).toBe("{a}");
    expect(preprocessString("{a}", { a: "{b}{b}", b: "{a}{a}" }, ">{a}")).toBe("{a}{a}{a}{a}");
  });

  it("applies the same ten-substitution limit to dates and row references in a cell", () => {
    const row: Record<string, string> = {};
    for (let i = 0; i < 10; i++) row["k" + i] = "{k" + (i + 1) + "}";
    row.k10 = "{dt|YYYY} / {v}";
    row.v = "M01";
    const formatDate = () => "2028";
    // Ten links from k1 still resolve the date and the ordinary reference.
    expect(preprocessString("{k1}", row, ">{k1}", undefined, formatDate)).toBe("2028 / M01");
    // One more link reaches them after the tenth substitution; both stay written.
    expect(preprocessString("{k0}", row, ">{k0}", undefined, formatDate)).toBe("{dt|YYYY} / {v}");
  });

  it("does not let the fan-out budget or empty replacements alter short fields", () => {
    const row: Record<string, string> = {};
    for (let i = 0; i < 5; i++) row["a" + i] = "{a" + (i + 1) + "}-{a" + (i + 1) + "}";
    row.a5 = "X";
    expect(preprocessString("{a0}", row, ">{a0}")).toBe(Array(32).fill("X").join("-"));
    expect(preprocessString("{a}", { a: "" }, ">{a}")).toBe("");
    expect(preprocessString("{a}", { a: "{b}", b: "" }, ">{a}")).toBe("");
    expect(preprocessString("{a}", { a: "{b}{b}", b: "" }, ">{a}")).toBe("");
  });

  it("shows unmarked canonical fields from version 2 files with raw output by default", () => {
    const key = "code name";
    const load = (text: string) => {
      const box = Object.assign(Object.create(TextboxExt.prototype), { text, fontAutoSize: false }) as TextboxExt;
      const canvas = { getObjects: () => [box] } as unknown as Parameters<typeof initializeTemplateColumns>[0];
      initializeTemplateColumns(canvas, 2, false);
      rememberCanvasColumnBindings(canvas, new Set([key, "code", "part"]));
      return box;
    };
    const cases: { text: string; column: string; row: Record<string, string>; raw: string }[] = [
      { text: columnPlaceholder(key), column: key, row: { [key]: "B2-{code}", code: "M01" }, raw: "B2-{code}" },
      { text: "{code}", column: "code", row: { code: "B2-{part}", part: "M01" }, raw: "B2-{part}" },
    ];
    for (const item of cases) {
      const box = load(item.text);
      const [field] = textFieldParts(box).filter(part => part.column !== undefined);
      expect(field?.column).toBe(item.column);
      expect(field?.expanded).toBe(false);
      expect(preprocessString(box.text, item.row, box.labelDeskCsvBindings)).toBe(item.raw);
      expect(setFieldExpansion(box, field.fieldOffset!, true)).toBe(true);
      expect(preprocessString(box.text, item.row, box.labelDeskCsvBindings, box.labelDeskCsvFragments)).toBe("B2-M01");
    }
    // The print path resolves the same inferred field from the row.
    const printed = load(columnPlaceholder(key));
    canvasPreprocess({
      getObjects: () => [printed],
      forEachObject: (fn: (object: TextboxExt) => void) => fn(printed),
    } as unknown as fabric.Canvas, { [key]: "B2-{code}", code: "M01" });
    expect(printed.text).toBe("B2-{code}");
  });

  it("offers an inferred field on barcode and QR text as well", () => {
    const qr = Object.assign(Object.create(QRCode.prototype), { text: columnPlaceholder("code") }) as QRCode;
    const barcode = Object.assign(Object.create(Barcode.prototype), { text: columnPlaceholder("code") }) as Barcode;
    const canvas = { getObjects: () => [qr, barcode] } as unknown as Parameters<typeof initializeTemplateColumns>[0];
    initializeTemplateColumns(canvas, 2, false);
    rememberCanvasColumnBindings(canvas, new Set(["code", "part"]));
    for (const object of [qr, barcode]) {
      const [field] = textFieldParts(object).filter(part => part.column !== undefined);
      expect(field?.column).toBe("code");
      expect(setFieldExpansion(object, field.fieldOffset!, true)).toBe(true);
      expect(preprocessString(object.text, { code: "B2-{part}", part: "M01" }, object.labelDeskCsvBindings))
        .toBe("B2-M01");
    }
  });

  it("infers every unmarked canonical peer but lets each field opt in alone", () => {
    const box = Object.assign(Object.create(TextboxExt.prototype), { text: "{code}/{code}" }) as TextboxExt;
    const canvas = { getObjects: () => [box] } as unknown as Parameters<typeof initializeTemplateColumns>[0];
    initializeTemplateColumns(canvas, 2, false);
    rememberCanvasColumnBindings(canvas, new Set(["code", "part"]));
    const fields = textFieldParts(box).filter(part => part.column !== undefined);
    expect(fields).toHaveLength(2);
    setFieldExpansion(box, fields[1].fieldOffset!, true);
    expect(box.labelDeskCsvBindings).toBe("=>{code}");
    expect(preprocessString(box.text, { code: "B2-{part}", part: "M01" }, box.labelDeskCsvBindings))
      .toBe("B2-{part}/B2-M01");
  });

  it("toggles an old unmarked peer independently of the later marked field", () => {
    const box = Object.assign(Object.create(TextboxExt.prototype), {
      text: "{code}/{code}", labelDeskCsvBindings: "-+{code}",
    }) as TextboxExt;
    const canvas = { getObjects: () => [box] } as unknown as Parameters<typeof initializeTemplateColumns>[0];
    initializeTemplateColumns(canvas, 2, false);
    rememberCanvasColumnBindings(canvas, new Set(["code", "part"]));
    const fields = () => textFieldParts(box).filter(part => part.column !== undefined);
    const row = { code: "B2-{part}", part: "M01" };
    const render = () => preprocessString(box.text, row, box.labelDeskCsvBindings);
    // Both positions already take the row value. The older unmarked one is
    // recognized as a field too and still defaults to the raw cell.
    expect(fields().map(part => [part.text, part.fieldOffset, part.expanded]))
      .toEqual([["{code}", 0, false], ["{code}", 7, false]]);
    expect(box.labelDeskCsvBindings).toBe("=+{code}");
    expect(render()).toBe("B2-{part}/B2-{part}");

    // Each occurrence keeps its own mode without moving the equal peer.
    setFieldExpansion(box, fields()[1].fieldOffset!, true);
    expect(box.labelDeskCsvBindings).toBe("=>{code}");
    expect(render()).toBe("B2-{part}/B2-M01");
    setFieldExpansion(box, fields()[1].fieldOffset!, false);
    expect(box.labelDeskCsvBindings).toBe("=+{code}");
    expect(render()).toBe("B2-{part}/B2-{part}");
    setFieldExpansion(box, fields()[0].fieldOffset!, true);
    expect(box.labelDeskCsvBindings).toBe(">+{code}");
    expect(render()).toBe("B2-M01/B2-{part}");
    setFieldExpansion(box, fields()[0].fieldOffset!, false);
    expect(box.labelDeskCsvBindings).toBe("++{code}");
    expect(render()).toBe("B2-{part}/B2-{part}");
  });

  it("keeps a pending canonical token ambiguous instead of inferring a field", () => {
    const box = Object.assign(Object.create(TextboxExt.prototype), {
      text: "{code}", labelDeskCsvBindings: "?{code}",
    }) as TextboxExt;
    const canvas = { getObjects: () => [box] } as unknown as Parameters<typeof initializeTemplateColumns>[0];
    initializeTemplateColumns(canvas, 2, false);
    rememberCanvasColumnBindings(canvas, new Set(["code", "part"]));
    expect(textFieldParts(box).filter(part => part.column !== undefined)).toEqual([]);
    expect(box.labelDeskCsvBindings).toBe("?{code}");
  });

  it("keeps an explicit literal while an unmarked equal peer can opt in alone", () => {
    const text = "{code}/{code}";
    const box = Object.assign(Object.create(TextboxExt.prototype), { text, labelDeskCsvBindings: "!{code}" }) as TextboxExt;
    const canvas = { getObjects: () => [box] } as unknown as Parameters<typeof initializeTemplateColumns>[0];
    initializeTemplateColumns(canvas, 2, false);
    rememberCanvasColumnBindings(canvas, new Set(["code", "part"]));
    const fields = () => textFieldParts(box).filter(part => part.column !== undefined);
    const row = { code: "B2-{part}", part: "M01" };
    const render = () => preprocessString(box.text, row, box.labelDeskCsvBindings);
    // The explicit literal stays literal and unselectable; the untouched peer
    // still takes the row value and can opt in on its own.
    expect(fields().map(part => [part.text, part.fieldOffset, part.expanded]))
      .toEqual([["{code}", 7, false]]);
    expect(box.labelDeskCsvBindings).toBe("!={code}");
    expect(render()).toBe("{code}/B2-{part}");
    expect(setFieldExpansion(box, 0, true)).toBe(false);
    setFieldExpansion(box, fields()[0].fieldOffset!, true);
    expect(box.labelDeskCsvBindings).toBe("!>{code}");
    expect(render()).toBe("{code}/B2-M01");
    expect(fields().map(part => part.text)).toEqual(["{code}"]);
  });

  it("stores the opt-in per occurrence and toggles it without touching the peer", () => {
    const box = Object.assign(Object.create(TextboxExt.prototype), { text: "{sku} | {sku}" }) as TextboxExt;
    box.labelDeskCsvBindings = "++{sku}";
    const parts = () => textFieldParts(box).filter(part => part.column !== undefined);
    expect(parts().map(part => [part.column, part.expanded])).toEqual([["sku", false], ["sku", false]]);
    setFieldExpansion(box, parts()[1].fieldOffset!, true);
    expect(box.labelDeskCsvBindings).toBe("+>{sku}");
    expect(parts().map(part => part.expanded)).toEqual([false, true]);
    expect(preprocessString(box.text, { sku: "B2-{code}", code: "M01" }, box.labelDeskCsvBindings))
      .toBe("B2-{code} | B2-M01");
    setFieldExpansion(box, parts()[0].fieldOffset!, true);
    expect(box.labelDeskCsvBindings).toBe(">>{sku}");
    setFieldExpansion(box, parts()[1].fieldOffset!, false);
    expect(box.labelDeskCsvBindings).toBe(">+{sku}");
    expect(parts().map(part => part.expanded)).toEqual([true, false]);
  });

  it("shows old confirmed pairs as fields that default to raw and can opt in individually", () => {
    const box = Object.assign(Object.create(TextboxExt.prototype), { text: "{sku}" }) as TextboxExt;
    box.labelDeskCsvBindings = [["{sku}", "sku"]];
    const [field] = textFieldParts(box);
    expect(field.column).toBe("sku");
    expect(field.expanded).toBe(false);
    expect(preprocessString(box.text, { sku: "B2-{code}", code: "M01" }, box.labelDeskCsvBindings)).toBe("B2-{code}");
    expect(setFieldExpansion(box, field.fieldOffset!, true)).toBe(true);
    expect(preprocessString(box.text, { sku: "B2-{code}", code: "M01" }, box.labelDeskCsvBindings)).toBe("B2-M01");
  });

  it("keeps the choice on a repaired fragment-bound field without rewriting its delimiters", () => {
    const token = '{["{sku}"]}';
    const text = '{"{sku}"]}/{sku}';
    const box = Object.assign(Object.create(TextboxExt.prototype), {
      text, labelDeskCsvFragments: "2+" + token, labelDeskCsvBindings: "-!{sku}",
    }) as TextboxExt;
    const canvas = { getObjects: () => [box] } as unknown as Parameters<typeof savedColumnDecisions>[0];
    for (const choice of savedColumnDecisions(canvas).pending) expect(resolveColumnChoice(choice, { affix: "" })).toBe(true);
    const [field] = textFieldParts(box).filter(part => part.column !== undefined);
    expect(field.expanded).toBe(false);
    expect(setFieldExpansion(box, field.fieldOffset!, true)).toBe(true);
    expect(box.labelDeskCsvFragments).toContain('>{["{sku}"]}');
    expect(textFieldParts(box).find(part => part.column !== undefined)?.expanded).toBe(true);
    expect(preprocessString(box.text, { '["{sku}"]': "{code}", code: "M01" },
      box.labelDeskCsvBindings, box.labelDeskCsvFragments)).toBe("M01/{sku}");
    expect(setFieldExpansion(box, field.fieldOffset!, false)).toBe(true);
    expect(preprocessString(box.text, { '["{sku}"]': "{code}", code: "M01" },
      box.labelDeskCsvBindings, box.labelDeskCsvFragments)).toBe("{code}/{sku}");
  });

  it("still pauses when the expanded field's own source column is missing", () => {
    const json = { version: "7.0.0", objects: [{
      type: "Textbox", text: "{sku}", labelDeskCsvBindings: ">{sku}",
    }] } as unknown as FabricJson;
    // The nested {code} is row data, not a new paper requirement; the bound
    // source column remains the one the existing validation must find.
    expect(validateBatchForCanvas(parseBatchCsv("code\nM01"), json).errors)
      .toEqual(["Missing CSV column: sku."]);
  });

  it("validates the real QR row with the same expanded value the canvas prints", () => {
    const json = { version: "7.0.0", objects: [{
      type: "QRCode", text: "{sku}", mode: "Numeric", ecl: "Q", qrVersion: 2, width: 200,
      labelDeskCsvBindings: ">{sku}",
    }] } as unknown as FabricJson;
    const row = { sourceRow: 2, values: { sku: "{code}", code: "123456" } };
    expect(codePrintError(json, [row], capturePrintTime())).toBeUndefined();
    delete (json.objects[0] as { labelDeskCsvBindings?: string }).labelDeskCsvBindings;
    expect(codePrintError(json, [row], capturePrintTime())).toMatch(/第 2 行/);
  });

  it("expands the opted-in value the same way on text, QR and barcode objects", () => {
    const text = Object.assign(Object.create(TextboxExt.prototype), {
      text: "{name}", fontAutoSize: false, labelDeskCsvBindings: ">{name}",
    }) as TextboxExt;
    const qr = Object.assign(Object.create(QRCode.prototype), {
      text: "{id}", labelDeskCsvBindings: ">{id}",
    }) as QRCode;
    const barcode = Object.assign(Object.create(Barcode.prototype), {
      text: "{code}", labelDeskCsvBindings: ">{code}",
    }) as Barcode;
    const objects: fabric.FabricObject[] = [text, qr, barcode];
    const canvas = {
      forEachObject(callback: (object: fabric.FabricObject) => void) {
        objects.forEach(callback);
      },
    } as unknown as fabric.Canvas;

    canvasPreprocess(canvas, { name: "{prefix}-{n}", prefix: "P", n: "1", id: "{code}/{n}", code: "C", sku: "unused" });

    expect(text.text).toBe("P-1");
    expect(qr.text).toBe("C/1");
    expect(barcode.text).toBe("C");
  });

  it("keeps a QR field's expand choice when its interrupted braces are repaired", () => {
    const token = '{["label name"]}';
    const row = { "label name": "B2-{code}", code: "M01" };
    const render = (object: { text: string; labelDeskCsvBindings?: unknown; labelDeskCsvFragments?: string }) =>
      preprocessString(object.text, row, object.labelDeskCsvBindings, object.labelDeskCsvFragments);
    const makeQr = (text: string, props: Partial<QRCode> = {}) =>
      Object.assign(Object.create(QRCode.prototype), { text, ...props }) as QRCode;
    const qr = makeQr(token, { labelDeskCsvBindings: "<" + token });
    rememberTextColumnBindings(qr, new Set(["label name", "code"]));
    expect(render(qr)).toBe("B2-M01");

    // Delete the leading brace and leave the field, then focus and re-add it.
    expect(replayTextContentEdits(qr, [
      { text: token.slice(1), edit: { selection: [0, 0], caret: 0 } },
    ])).toBe(true);
    expect(qr.text).toBe(token.slice(1));
    expect(render(qr)).toBe("B2-M01");
    const applied = replayTextContentEdits(qr, [
      { text: token, edit: { selection: [0, 0], caret: 1 } },
    ]);
    expect(applied).toBe(true);

    // The same reference recovered its stored expansion; no user confirmation
    // may silently change the printed row.
    expect(qr.text).toBe(token);
    expect(qr.labelDeskCsvBindings).toBe("<" + token);
    expect(textFieldParts(qr).find(part => part.column === "label name")?.expanded).toBe(true);
    expect(render(qr)).toBe("B2-M01");
    const reopened = makeQr(qr.text, {
      labelDeskCsvBindings: qr.labelDeskCsvBindings, labelDeskCsvFragments: qr.labelDeskCsvFragments,
    });
    // Reopen through the same file reconciliation the editor uses.
    const reopenedCanvas = { getObjects: () => [reopened] } as unknown as Parameters<typeof initializeTemplateColumns>[0];
    initializeTemplateColumns(reopenedCanvas, "unversioned", false);
    rememberCanvasColumnBindings(reopenedCanvas, new Set(["label name", "code"]));
    expect(textFieldParts(reopened).find(part => part.column === "label name")?.expanded).toBe(true);
    expect(render(reopened)).toBe("B2-M01");
  });

  it("does not inherit expand when the repaired field changes its column", () => {
    const token = '{["label name"]}';
    const makeQr = (text: string, props: Partial<QRCode> = {}) =>
      Object.assign(Object.create(QRCode.prototype), { text, ...props }) as QRCode;
    const qr = makeQr(token, { labelDeskCsvBindings: "<" + token });
    rememberTextColumnBindings(qr, new Set(["label name", "other", "code"]));
    expect(replayTextContentEdits(qr, [
      { text: token.slice(1), edit: { selection: [0, 0], caret: 0 } },
    ])).toBe(true);

    const start = qr.text.indexOf('"label name"');
    const storedKey = '"label name"';
    const newKey = '"other"';
    const edited = qr.text.slice(0, start) + newKey + qr.text.slice(start + storedKey.length);
    expect(replayTextContentEdits(qr, [
      { text: edited, edit: { selection: [start, start + storedKey.length], caret: start + newKey.length } },
    ])).toBe(true);
    expect(replayTextContentEdits(qr, [
      { text: token.replace("label name", "other"), edit: { selection: [0, 0], caret: 1 } },
    ])).toBe(true);

    expect(qr.text).toBe('{["other"]}');
    // The editor's commit reconciles the new token against the table.
    rememberCanvasColumnBindings({ getObjects: () => [qr] } as unknown as Parameters<typeof initializeTemplateColumns>[0],
      new Set(["label name", "other", "code"]));
    expect(textFieldParts(qr).find(part => part.column === "other")?.expanded).toBe(false);
    const row = { "label name": "B2-{code}", other: "B2-{code}", code: "M01" };
    expect(preprocessString(qr.text, row, qr.labelDeskCsvBindings, qr.labelDeskCsvFragments)).toBe("B2-{code}");
  });

  it("offers an expand choice on an old implicit peer beside the later explicit field", () => {
    // This is the bindings an exported label has when the Data panel inserted
    // {label} before per-field metadata and a later version appended the same
    // column. Both positions already take the row value.
    const box = Object.assign(Object.create(TextboxExt.prototype), {
      text: "{label}{label}", labelDeskCsvBindings: "-+{label}#7",
    }) as TextboxExt;
    const canvas = { getObjects: () => [box] } as unknown as Parameters<typeof initializeTemplateColumns>[0];
    initializeTemplateColumns(canvas, "unversioned", false);
    rememberCanvasColumnBindings(canvas, new Set(["label", "code"]));
    const row = { label: "B2-{code}", code: "M01" };
    const fields = (object: TextboxExt) => textFieldParts(object).filter(part => part.column !== undefined);
    expect(fields(box).map(part => [part.column, part.expanded])).toEqual([["label", false], ["label", false]]);
    expect(preprocessString(box.text, row, box.labelDeskCsvBindings)).toBe("B2-{code}B2-{code}");

    // Each position keeps its own choice. Only the first is expanded here.
    expect(setFieldExpansion(box, fields(box)[0].fieldOffset!, true)).toBe(true);
    expect(box.labelDeskCsvBindings).toBe(">+{label}#7");
    expect(preprocessString(box.text, row, box.labelDeskCsvBindings)).toBe("B2-M01B2-{code}");
    const reopened = Object.assign(Object.create(TextboxExt.prototype), {
      text: box.text, labelDeskCsvBindings: box.labelDeskCsvBindings, labelDeskCsvFragments: box.labelDeskCsvFragments,
    }) as TextboxExt;
    const reopenedCanvas = { getObjects: () => [reopened] } as unknown as Parameters<typeof initializeTemplateColumns>[0];
    initializeTemplateColumns(reopenedCanvas, "unversioned", false);
    rememberCanvasColumnBindings(reopenedCanvas, new Set(["label", "code"]));
    expect(reopened.labelDeskCsvBindings).toBe(">+{label}#7");
    expect(fields(reopened).map(part => part.expanded)).toEqual([true, false]);
    expect(preprocessString(reopened.text, row, reopened.labelDeskCsvBindings, reopened.labelDeskCsvFragments))
      .toBe("B2-M01B2-{code}");

    // Toggling the second does not move the first position's choice.
    expect(setFieldExpansion(reopened, fields(reopened)[1].fieldOffset!, true)).toBe(true);
    expect(reopened.labelDeskCsvBindings).toBe(">>{label}#7");
    expect(preprocessString(reopened.text, row, reopened.labelDeskCsvBindings)).toBe("B2-M01B2-M01");
    expect(setFieldExpansion(reopened, fields(reopened)[0].fieldOffset!, false)).toBe(true);
    expect(reopened.labelDeskCsvBindings).toBe("+>{label}#7");
    expect(preprocessString(reopened.text, row, reopened.labelDeskCsvBindings)).toBe("B2-{code}B2-M01");
  });

});

it("replaces only the selected serial in a reopened code beside CSV, date and literal peers", () => {
  const text = "Q\r\n{serial}{serial}{dt}{serial}{serial}";
  const qr = Object.assign(Object.create(QRCode.prototype), {
    text, labelDeskCsvBindings: "+S!S{serial}%{dt}",
    labelDeskInlineSequence: { prefix: "", start: "01", step: "2", count: "2", suffix: "" },
  }) as QRCode;
  const shown = text.replace("\r\n", "\n");
  const render = () => printContent(qr, qr.text, { serial: "CSV" }, () => "DATE", 1);
  expect(render()).toBe("Q\r\nCSV03DATE{serial}03");
  const selection = [10, 18] as const;
  const caret = [18, 18] as const;
  const edit = { selection, caret: 18 };
  expect(replayTextContentEdits(qr, [
    { text: shown, edit, inputType: "insertFromPaste", after: caret },
  ])).toBe(true);
  expect(qr.text).toBe(text);
  expect(render()).toBe("Q\r\nCSV{serial}DATE{serial}03");
  expect(replayTextContentEdits(qr, [
    { text: shown, edit, inputType: "historyUndo", after: selection },
  ])).toBe(true);
  expect(render()).toBe("Q\r\nCSV03DATE{serial}03");
  expect(replayTextContentEdits(qr, [
    { text: shown, edit, inputType: "historyRedo", after: caret },
  ])).toBe(true);
  expect(render()).toBe("Q\r\nCSV{serial}DATE{serial}03");
});

describe("serial number validation", () => {
  it.each([
    ["start", ""], ["start", "-1"], ["start", "12a"], ["step", "0"], ["step", ""], ["step", "-1"],
    ["step", "1.5"], ["count", ""], ["count", "0"], ["count", "1.5"], ["count", "65536"],
  ])("blocks %s=%s before allocating any rows", async (field, value) => {
    const { printSequence, sequencePlan } = await import("./batch_data");
    const config = { prefix: "", suffix: "", start: "0099", count: "2", step: "1", [field]: value };
    const doc = { version: "7", objects: [{ type: "Textbox", labelDeskSequence: config }] } as unknown as FabricJson;
    const sequence = printSequence(doc)!;
    expect(sequence.issue).toBe(field);
    expect(sequencePlan(sequence, 1).rows).toEqual([]);
  });
});
