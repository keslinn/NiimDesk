// @vitest-environment happy-dom
import { readFileSync } from "node:fs";
import { describe, expect, it } from "vitest";
import { cellText, readFormats, richText } from "./xlsx_value";
import { readWorkbook } from "./xlsx";
import { buildBatchPrintPlan, parseBatchCsv, validateBatchForCanvas } from "./batch_data";
import type { FabricJson } from "$/types";

const bytes = (name = "labels.xlsx") => new Uint8Array(readFileSync("src/utils/fixtures/" + name));
const file = (data = bytes(), name = "labels.XLSX") => new File([data], name);

const xml = (source: string) => new DOMParser().parseFromString(source, "application/xml").documentElement;

describe("local Excel data copy", () => {
  it.each([
    ["LOT_X0041_tail", "LOT_X0041_tail"],
    ["LOT_x005F_x0041_tail", "LOT_x0041_tail"],
    ["_X005F_/_x004a_/_x004A_", "_X005F_/J/J"],
  ])("only decodes lowercase x escape prefixes in %s", (source, expected) => {
    expect(richText(xml(`<si><t>${source}</t></si>`))).toBe(expected);
    expect(cellText(xml(`<c t="inlineStr"><is><t>${source}</t></is></c>`), [], [], false, "A2")).toBe(expected);
    expect(cellText(xml(`<c t="str"><v>${source}</v></c>`), [], ["General"], false, "A2")).toBe(expected);
  });

  it("decodes Excel escapes within each shared or inline text run, before joining", () => {
    const runs = "<r><t>asset_x00</t></r><r><t>41_tail</t></r><rPh><t>ignore</t></rPh>" +
      "<r><t>_x0041_</t></r><r><t>_x005F_x0041_</t></r>";
    const expected = "asset_x0041_tailA_x0041_";
    expect(richText(xml(`<si>${runs}</si>`))).toBe(expected);
    expect(cellText(xml(`<c t="inlineStr"><is>${runs}</is></c>`), [], [], false, "A2")).toBe(expected);
  });

  it("prints only the selected date and time fields for serial and ISO values", () => {
    const serial = xml("<c><v>46371.3546412037</v></c>");
    const iso = xml('<c t="d"><v>2026-12-15T08:30:41</v></c>');
    for (const cell of [serial, iso]) {
      for (const [fmt, expected] of [
        ["yyyy-mm-dd", "2026-12-15"], ["hh:mm", "08:30"], ["hh:mm:ss", "08:30:41"],
        ["yyyy-mm-dd hh:mm", "2026-12-15 08:30"], ["yyyy-mm-dd hh:mm:ss", "2026-12-15 08:30:41"],
      ]) expect(cellText(cell, [], [fmt], false, "C3")).toBe(expected);
    }
    const builtin = (id: number) => readFormats(xml(`<styleSheet><cellXfs><xf numFmtId="${id}"/></cellXfs></styleSheet>`));
    expect(cellText(serial, [], builtin(20), false, "C3")).toBe("08:30");
    expect(cellText(serial, [], builtin(21), false, "C3")).toBe("08:30:41");
    expect(cellText(serial, [], builtin(22), false, "C3")).toBe("2026-12-15 08:30");
    expect(cellText(xml("<c><v>0</v></c>"), [], ["yyyy-mm-dd hh:mm:ss"], true, "C3")).toBe("1904-01-01 00:00:00");
    expect(() => cellText(xml("<c><v>60</v></c>"), [], builtin(14), false, "B2")).toThrow();
  });

  it("skips an independent chart but still detects a missing Shipping worksheet", async () => {
    const data = bytes("chart-sheet.xlsx");
    const book = await readWorkbook(file(data));
    expect(book.sheets.map(s => s.name)).toEqual(["Shipping"]);
    expect((await book.preview(0)).csv).toBe("SKU,Qty\nLOT-A001,2\nLOT-B002,3");

    // Rename both ZIP directory entries without altering the workbook relationship.
    const buffer = Buffer.from(data.buffer);
    const path = "xl/worksheets/sheet1.xml";
    for (const offset of [buffer.indexOf(path), buffer.lastIndexOf(path)]) buffer[offset] = 0x79;
    await expect(readWorkbook(file(data))).rejects.toMatchObject({ code: "archive", location: "Shipping" });
  });

  it("keeps Qty separate from copies, checks missing columns and follows the CSV print plan", async () => {
    const book = await readWorkbook(file());
    expect(book.sheets.slice(0, 3).map(s => s.name)).toEqual(["SKU", "数量", "物料明细"]);
    const first = await book.preview(0);
    expect(first).toEqual({ headers: ["SKU", "Qty"], rows: 2, csv: "SKU,Qty\nA001,2\nB002,3" });
    expect(parseBatchCsv(first.csv).rows.map(r => r.times)).toEqual([1, 1]);
    const parsed = parseBatchCsv((await book.preview(1)).csv);
    const plan = buildBatchPrintPlan(parsed, "all", 1, 3, 1);
    expect(plan.rows.map(r => [r.values.SKU, r.quantity])).toEqual([["M01", 2], ["M03", 3]]);
    const canvas = { objects: [{ type: "Textbox", text: "{Qty}", labelDeskCsvBindings: "+{Qty}" }] } as unknown as FabricJson;
    expect(validateBatchForCanvas(parsed, canvas).valid).toBe(false);
  });

  it("preserves shared and inline strings, dates, padding, long text IDs and embedded separators", async () => {
    const book = await readWorkbook(file());
    const result = await book.preview(2);
    expect(parseBatchCsv(result.csv).rows[0].values).toEqual({
      编号: "0012", 长编号: "12345678901234567890", 生产日期: "2028-02-29", 说明: '一,二\n"三"', 空白: "", 文本: "0012",
    });
    expect((await book.preview(14)).csv).toBe("SKU,说明\nA001,\n,空格 ");
    expect((await book.preview(15)).csv).toBe("SKU\nA\nB");
    const mac = await readWorkbook(file(bytes("dates.xlsx")));
    expect(mac.sheets[1].hidden).toBe(true);
    expect((await mac.preview(0)).csv).toBe("编号,日期,时刻,有效\n0012,2026-12-14,2027-01-14 23:15:16,TRUE");
  });

  it("locates failures on the source sheet and can still switch to a valid sheet", async () => {
    const book = await readWorkbook(file());
    for (const [index, code, location] of [
      [3, "duplicate", "B1"], [4, "formula", "B2"], [5, "precision", "A2"], [6, "empty", ""],
      [7, "header", "B1"], [8, "times", "B3"], [9, "limit", "A10002"], [10, "merged", "A2:B2"],
      [11, "escape", "A2"], [13, "value", "A2"], [16, "header", "B1"], [17, "formula", "A2"],
    ] as const) {
      await expect(book.preview(index)).rejects.toMatchObject({ code, location });
    }
    expect((await book.preview(0)).rows).toBe(2);
  });

  it("rejects wrong extensions, encrypted containers, damaged archives and excessive file sizes", async () => {
    await expect(readWorkbook(file(bytes(), "old.xls"))).rejects.toMatchObject({ code: "extension" });
    await expect(readWorkbook(file(bytes().slice(0, 90)))).rejects.toMatchObject({ code: "archive" });
    const encrypted = bytes();
    encrypted.set([0xd0, 0xcf, 0x11, 0xe0]);
    await expect(readWorkbook(file(encrypted))).rejects.toMatchObject({ code: "encrypted" });
    await expect(readWorkbook(file(new Uint8Array(5 * 1024 * 1024 + 1)))).rejects.toMatchObject({ code: "limit" });
    const damaged = bytes();
    damaged[64] ^= 1;
    await expect(readWorkbook(file(damaged))).rejects.toMatchObject({ code: "archive" });
  });
});

it("enforces the declared archive ceiling and stops an actual stream at its member limit", async () => {
  for (const size of [32 * 1024 * 1024 + 1, 8 * 1024 * 1024 + 1, 32]) {
    const data = bytes();
    const view = new DataView(data.buffer);
    const central = view.getUint32(data.length - 22 + 16, true);
    const local = view.getUint32(central + 42, true);
    view.setUint32(central + 24, size, true);
    view.setUint32(local + 22, size, true);
    await expect(readWorkbook(file(data))).rejects.toMatchObject({ code: "limit" });
  }
});

it("rejects external workbook references and macro parts without reading them", async () => {
  for (const name of ["xl/externalLinks/a.xml", "xl/vbaProject.bin"]) {
    const data = bytes();
    const view = new DataView(data.buffer);
    let central = view.getUint32(data.length - 22 + 16, true);
    while (view.getUint16(central + 28, true) < name.length) {
      central += 46 + view.getUint16(central + 28, true) + view.getUint16(central + 30, true) + view.getUint16(central + 32, true);
    }
    const local = view.getUint32(central + 42, true);
    const length = view.getUint16(central + 28, true);
    const replacement = new TextEncoder().encode(name.replace(/[^/]+$/, tail => "a".repeat(length - name.length) + tail));
    data.set(replacement, central + 46);
    data.set(replacement, local + 30);
    await expect(readWorkbook(file(data))).rejects.toMatchObject({ code: "external" });
  }
});
