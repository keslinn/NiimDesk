// @vitest-environment happy-dom
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { flushSync, tick } from "svelte";
import { createClassComponent } from "svelte/legacy";
import { fromStore, get, writable } from "svelte/store";
import { buildBatchPrintPlan, parseBatchCsv } from "$/utils/batch_data";
import DataDialog from "./DataDialog.svelte";
import { dataDialogText } from "$/locale/data_dialog";
import { textFieldLabels } from "$/locale/text_fields";
import { csvData } from "$/stores";
import { FileUtils } from "$/utils/file_utils";
import { ImportFileError, MAX_CSV_TEXT_CHARS } from "$/utils/import_safety";
import type { PendingColumn } from "$/utils/canvas_preprocess";

type DialogLabels = typeof dataDialogText.en | typeof dataDialogText.zh_cn;

type DialogOptions = {
  labels?: DialogLabels;
  fieldLabels?: typeof textFieldLabels.en;
  pendingChoices?: PendingColumn[];
  enabled?: boolean;
};

let mounted: ReturnType<typeof createClassComponent> | undefined;

const settle = async () => {
  await tick();
  await new Promise(resolve => setTimeout(resolve, 0));
  await tick();
};

const mountDialog = ({
  labels = dataDialogText.zh_cn,
  fieldLabels = textFieldLabels.zh_cn,
  pendingChoices = [],
  enabled: initiallyEnabled = true,
}: DialogOptions = {}) => {
  const open = fromStore(writable(true));
  const enabled = fromStore(writable(initiallyEnabled));
  mounted = createClassComponent({
    component: DataDialog,
    target: document.body,
    props: {
      get open() { return open.current; },
      set open(value) { open.current = value; },
      get enabled() { return enabled.current; },
      set enabled(value) { enabled.current = value; },
      revision: 0,
      getCanvasJson: () => ({ version: "7.4.0", objects: [] }),
      getDocumentEpoch: () => 0,
      onAcceptCsv: () => {},
      canAppend: true,
      fieldLabels,
      labels,
      onAddPlaceholder: () => {},
      onChanged: () => {},
      pendingChoices,
    },
  });
  flushSync();
  return { open, enabled };
};

const dialog = () => document.querySelector<HTMLElement>('[role="dialog"]');
const title = () => document.getElementById("data-dialog-title");
const rowCount = () => document.querySelector<HTMLElement>(".dlg-head > div > span");
const closeButton = () => document.querySelector<HTMLButtonElement>(".dlg-head .x")!;
const importButton = () => document.querySelector<HTMLButtonElement>(".toolbar .import")!;
const textarea = () => document.querySelector<HTMLTextAreaElement>("#csv-editor")!;
const errorText = () => document.querySelector<HTMLElement>(".dialog .errors")?.textContent ?? "";
const openSource = () => {
  document.querySelector<HTMLButtonElement>(".manual, .source-view")!.click();
  flushSync();
  return textarea();
};
const batchState = () => document.querySelector<HTMLElement>(".dlg-foot > span")!;
const doneButton = () => document.querySelector<HTMLButtonElement>(".dlg-foot .done")!;

async function clickImport() {
  importButton().click();
  await settle();
}

beforeEach(() => {
  localStorage.clear();
  csvData.set({ data: "" });
  document.body.innerHTML = "";
});

afterEach(() => {
  mounted?.$destroy();
  mounted = undefined;
  vi.restoreAllMocks();
  csvData.set({ data: "" });
  document.body.innerHTML = "";
});

describe("DataDialog", () => {
  it.each(["zh_cn", "en"] as const)("only offers to deselect bad copy counts in %s", async lang => {
    const source = "SKU,$times\nA,2\nB,x\nC,3";
    csvData.set({ data: source });
    mountDialog({ labels: dataDialogText[lang] });
    await settle();
    const guidance = lang === "en" ? /deselect/i : /取消选择/;
    expect(errorText()).toMatch(/(第 2 行|Row 2).*\$times/);
    expect(errorText()).toMatch(guidance);
    const plan = (selection: number[]) => buildBatchPrintPlan(
      parseBatchCsv(source), "picked", 1, 3, 1, undefined, new Set(selection),
    );
    expect(plan([1, 2, 3]).issues).toEqual([{ code: "times-invalid", row: 2, value: "x" }]);
    expect(plan([1, 2, 3]).rows).toEqual([]);
    expect(plan([1, 3]).rows.map(row => [row.sourceRow, row.quantity])).toEqual([[1, 2], [3, 3]]);
    for (const csv of ["SKU,SKU,$times\nA,B,-1", source + "\nshort"]) {
      csvData.set({ data: csv });
      await settle();
      expect(errorText()).not.toMatch(guidance);
      expect(errorText()).toContain(dataDialogText[lang].fixBeforePrinting);
    }
  });

  it("keeps missing columns blocking alongside bad copy counts", async () => {
    csvData.set({ data: "SKU,$times\nA,1\nB,9007199254740993" });
    mountDialog();
    await settle();
    expect(errorText()).toMatch(/取消选择.*安全整数/);
    mounted!.$set({ revision: 1, getCanvasJson: () => ({
      version: "7.4.0", objects: [{ type: "Textbox", text: "{absent}" }],
    }) });
    await settle();
    expect(errorText()).toMatch(/打印前请先修正.*安全整数.*absent/);
    expect(errorText()).not.toContain("取消选择");
  });

  it("renders the Simplified Chinese window and its accessible names", async () => {
    const csv = "物料编号,$times\n零件,2";
    csvData.set({ data: csv });
    mountDialog();
    await settle();

    expect(dialog()).toBeTruthy();
    expect(dialog()!.getAttribute("aria-modal")).toBe("true");
    expect(dialog()!.getAttribute("aria-labelledby")).toBe("data-dialog-title");
    expect(dialog()!.getAttribute("lang")).toBe("zh-CN");
    expect(title()?.textContent).toBe(dataDialogText.zh_cn.title);
    expect(rowCount()?.textContent).toBe("1 行");
    expect(document.querySelector("table")).toBeTruthy();
    expect(textarea()).toBeNull();
    openSource();
    expect(document.querySelector('label[for="csv-editor"]')?.textContent).toBe("CSV 文本");
    expect(textarea().value).toBe(csv);
    expect(closeButton().getAttribute("aria-label")).toBe("关闭数据源");
    expect(closeButton().getAttribute("title")).toBeNull();
    expect(closeButton().querySelector('svg[data-hugeicon="close"][aria-hidden="true"]')).toBeTruthy();
    expect(importButton().textContent).toBe("导入 CSV");
    expect(document.querySelector(".toolbar .enable span")?.textContent).toBe("启用批量打印");
    expect(document.querySelector(".section-title")?.textContent).toBe("插入数据字段");
    expect(document.querySelector(".fields button")?.textContent).toBe("物料编号");
    expect(errorText()).toBe("");
    expect(batchState().textContent.trim()).toBe("批量模式已开启 · 1 行");
    expect(doneButton().textContent).toBe("完成");
  });

  it("rejects a line break before native editing only when the selection leaves no room", () => {
    mountDialog({ enabled: false });
    const editor = openSource();
    editor.value = "x".repeat(MAX_CSV_TEXT_CHARS);
    const lineBreak = () => new InputEvent("beforeinput", {
      inputType: "insertLineBreak", bubbles: true, cancelable: true,
    });

    editor.setSelectionRange(3, 3);
    expect(editor.dispatchEvent(lineBreak())).toBe(false);
    editor.setSelectionRange(3, 4);
    expect(editor.dispatchEvent(lineBreak())).toBe(true);
  });

  it("restores the previous CSV when an oversized edit cannot be cancelled before input", async () => {
    const previous = { data: "sku\nM01", bindingMode: "completeLabel" as const };
    csvData.set(previous);
    const { enabled } = mountDialog({ enabled: false });
    const editor = openSource();
    editor.value = "X".repeat(MAX_CSV_TEXT_CHARS + 1);
    editor.dispatchEvent(new Event("input", { bubbles: true }));
    await settle();

    expect(editor.value).toBe(previous.data);
    expect(get(csvData)).toEqual(previous);
    expect(enabled.current).toBe(false);
    expect(errorText()).toContain(dataDialogText.zh_cn.importFailure({ code: "editor-limit" }));
  });

  it("re-renders a displayed validation error in the new language without touching the draft", async () => {
    const csv = "零件,零件\nA,B";
    csvData.set({ data: csv });
    mountDialog();
    await settle();

    expect(errorText()).toContain("表头“零件”重复。");
    expect(batchState()).toBeNull();
    openSource();
    expect(textarea().value).toBe(csv);

    mounted!.$set({ labels: dataDialogText.en, fieldLabels: textFieldLabels.en });
    flushSync();
    await settle();

    expect(dialog()!.getAttribute("lang")).toBe("en");
    expect(errorText()).toContain('Header "零件" is duplicated.');
    expect(errorText()).not.toContain("表头");
    expect(textarea().value).toBe(csv);
    expect(get(csvData)).toEqual({ data: csv });
  });

  it("explains a rejected CSV file and keeps the reason after a language switch", async () => {
    mountDialog();
    await settle();
    vi.spyOn(FileUtils, "pickAndReadSingleTextFile").mockRejectedValueOnce(
      new ImportFileError("Only csv allowed", {
        code: "wrong-extension",
        name: "零件清单.txt",
        expected: ".csv",
      }),
    );
    await clickImport();

    expect(errorText()).toContain("导入失败");
    expect(errorText()).toContain("无法导入 CSV");
    expect(errorText()).toContain("零件清单.txt");
    expect(errorText()).not.toContain("Only csv allowed");

    mounted!.$set({ labels: dataDialogText.en, fieldLabels: textFieldLabels.en });
    flushSync();
    await settle();

    expect(errorText()).toContain("Import failed");
    expect(errorText()).toContain("Could not import CSV");
    expect(errorText()).toContain("零件清单.txt");
  });

  it("keeps a raw DOMException diagnostic after the localized application reason", async () => {
    mountDialog();
    await settle();
    vi.spyOn(FileUtils, "pickAndReadSingleTextFile").mockRejectedValueOnce(
      new DOMException("fixture raw diagnostic", "NotReadableError"),
    );
    await clickImport();

    expect(errorText()).toContain("无法读取 CSV 文件。");
    expect(errorText()).toContain("NotReadableError: fixture raw diagnostic");

    mounted!.$set({ labels: dataDialogText.en, fieldLabels: textFieldLabels.en });
    flushSync();
    await settle();

    expect(errorText()).toContain("Could not read the CSV file.");
    expect(errorText()).toContain("NotReadableError: fixture raw diagnostic");
  });

  it("P1-119-F01 reveals an explicit import failure inside the short window", async () => {
    mountDialog();
    await settle();
    const body = dialog()!.querySelector<HTMLElement>(".body")!;
    // The footer stays outside the scrolling body even after a retry.
    body.scrollTop = 340;
    const pick = vi.spyOn(FileUtils, "pickAndReadSingleTextFile");

    pick.mockRejectedValueOnce(new DOMException("fixture raw diagnostic", "NotReadableError"));
    await clickImport();

    expect(errorText()).toContain("NotReadableError: fixture raw diagnostic");
    expect(document.querySelector(".dlg-foot [role=alert]")).toBeTruthy();
    expect(body.querySelector(".errors")).toBeNull();

    expect(body.scrollTop).toBe(340);
    document.querySelector<HTMLElement>(".dlg-foot .errors")!.scrollTop = 80;
    // A retry after scrolling a long error starts at the new reason.
    body.scrollTop = 0;
    pick.mockRejectedValueOnce(new ImportFileError("Only csv allowed", {
      code: "wrong-extension",
      name: "零件清单.txt",
      expected: ".csv",
    }));
    await clickImport();

    expect(errorText()).toContain("零件清单.txt");
    expect(document.querySelector<HTMLElement>(".dlg-foot .errors")!.scrollTop).toBe(0);
    expect(document.querySelector(".dlg-foot [role=alert]")).toBeTruthy();
    expect(body.querySelector(".errors")).toBeNull();
  });

  it("localizes the legacy punctuation prompt without changing its characters", async () => {
    const prefixChoice = {
      object: { text: "—{零件}" } as unknown as PendingColumn["object"],
      offset: 0,
      source: "—",
      columns: ["零件"],
      date: false,
      innerKeys: [],
      location: "objects[0]",
      edge: "prefix",
    } satisfies PendingColumn;
    mountDialog({ pendingChoices: [prefixChoice] });
    await settle();

    expect(document.querySelector(".section-title")?.textContent).toBe("这段已保存的文字应如何打印？");
    expect(errorText()).toContain(dataDialogText.zh_cn.pending);
    expect(batchState()).toBeNull();
    const location = document.querySelector<HTMLElement>(".legacy-choice > span")!;
    expect(location.textContent).toContain("对象 objects[0] · 位置 1");
    expect(location.textContent).toContain("—");
    const edge = [...document.querySelectorAll<HTMLButtonElement>(".legacy-choice button")]
      .find(button => button.textContent!.trim().startsWith("打印前缀"))!;
    expect(edge).toBeTruthy();
    expect(edge.querySelector("code")?.textContent).toBe("—");

    mounted!.$set({ labels: dataDialogText.en, fieldLabels: textFieldLabels.en });
    flushSync();
    await settle();

    const englishLocation = document.querySelector<HTMLElement>(".legacy-choice > span")!;
    expect(englishLocation.textContent).toContain("Object objects[0] · position 1");
    expect(englishLocation.textContent).toContain("—");
    const englishEdge = [...document.querySelectorAll<HTMLButtonElement>(".legacy-choice button")]
      .find(button => button.textContent!.trim().startsWith("Print prefix"))!;
    expect(englishEdge).toBeTruthy();
    expect(englishEdge.querySelector("code")?.textContent).toBe("—");
  });

  it("localizes the generated mask marker without changing employee text or column names", async () => {
    const maskedChoice = {
      object: { text: "x (mask) {(mask)}" } as unknown as PendingColumn["object"],
      offset: 0,
      source: "x (mask) ",
      columns: ["(mask)"],
      date: false,
      innerKeys: [],
      location: "1 (mask).2 (mask).3",
    } satisfies PendingColumn;
    mountDialog({ pendingChoices: [maskedChoice] });
    await settle();

    const location = document.querySelector<HTMLElement>(".legacy-choice > span")!;
    expect(location.textContent).toContain("对象 1（蒙版）.2（蒙版）.3 · 位置 1");
    expect(location.textContent).not.toContain("(mask).");
    expect(location.querySelector("strong")?.textContent).toBe("x (mask) ");
    expect(document.querySelector(".legacy-choice .columns code")?.textContent).toBe("(mask)");

    mounted!.$set({ labels: dataDialogText.en, fieldLabels: textFieldLabels.en });
    flushSync();
    await settle();

    const englishLocation = document.querySelector<HTMLElement>(".legacy-choice > span")!;
    expect(englishLocation.textContent).toContain("Object 1 (mask).2 (mask).3 · position 1");
    expect(englishLocation.querySelector("strong")?.textContent).toBe("x (mask) ");
  });
});

describe("Excel staging", () => {
  const choose = () => document.querySelector<HTMLButtonElement>(".excel-import")!.click();
  const use = () => document.querySelector<HTMLButtonElement>(".excel-use")!;
  const initial = { data: "SKU\nkept", bindingMode: "completeLabel" as const };

  it("ignores an old picker after an intervening draft change or close", async () => {
    csvData.set(initial);
    mountDialog({ enabled: false });
    let finish!: (files: FileList) => void;
    vi.spyOn(FileUtils, "pickFileAsync").mockImplementation(() => new Promise(resolve => { finish = resolve; }));
    const files = [new File(["broken"], "old.xlsx")] as unknown as FileList;
    openSource();
    choose();
    textarea().value = "SKU\nfresh";
    textarea().dispatchEvent(new Event("input", { bubbles: true }));
    finish(files);
    await settle();
    expect(textarea().value).toBe("SKU\nfresh");
    expect(document.querySelector<HTMLInputElement>(".toolbar .enable input")!.checked).toBe(true);
    choose();
    closeButton().click();
    finish(files);
    await settle();
    expect(dialog()).toBeNull();
    expect(get(csvData).data).toBe("SKU\nfresh");
  });

  it("discards a late preview, translates errors and commits only the confirmed sheet", async () => {
    csvData.set(initial);
    const { enabled } = mountDialog({ enabled: false });
    const parser = await import("$/utils/xlsx");
    const { WorkbookError } = await import("$/utils/xlsx_archive");
    let finish!: (preview: import("$/utils/xlsx").SheetPreview) => void;
    vi.spyOn(FileUtils, "pickFileAsync").mockResolvedValue([new File([], "test.xlsx")] as unknown as FileList);
    vi.spyOn(parser, "readWorkbook").mockResolvedValue({
      sheets: ["A", "B", "C"].map(name => ({ name, path: name, hidden: false })),
      preview: async i => {
        if (i === 0) return new Promise(resolve => { finish = resolve; });
        if (i === 1) throw new WorkbookError("formula", "B2");
        return { csv: "SKU\nchosen", rows: 1, headers: ["SKU"] };
      },
    });
    choose();
    await settle();
    const select = document.querySelector<HTMLSelectElement>("#excel-sheet")!;
    select.value = "1";
    select.dispatchEvent(new Event("change", { bubbles: true }));
    await settle();
    finish({ csv: "SKU\nlate", rows: 1, headers: ["SKU"] });
    await settle();
    expect(use().disabled).toBe(true);
    expect(errorText()).toContain("公式");
    mounted!.$set({ labels: dataDialogText.en, fieldLabels: textFieldLabels.en });
    await settle();
    expect(errorText()).toContain("formula");
    expect(errorText()).toContain("B2");
    select.value = "2";
    select.dispatchEvent(new Event("change", { bubbles: true }));
    await settle();
    expect(get(csvData)).toEqual(initial);
    expect(enabled.current).toBe(false);
    use().click();
    await settle();
    expect(document.querySelector<HTMLTextAreaElement>("tbody textarea")?.value).toBe("chosen");
    expect(document.activeElement).toBe(document.querySelector(".table-view"));
    expect(get(csvData)).toEqual({ data: "SKU\nchosen" });
    expect(document.querySelector<HTMLInputElement>(".toolbar .enable input")!.checked).toBe(true);
  });
});

describe("CSV table and source", () => {
  const table = () => document.querySelector<HTMLButtonElement>(".table-view")!;
  const source = () => document.querySelector<HTMLButtonElement>(".source-view")!;
  const search = () => document.querySelector<HTMLInputElement>('.body input[type="search"]')!;
  const cell = (row: number, column: number) => document.querySelectorAll<HTMLTextAreaElement>(
    row ? 'tr[data-row="' + row + '"] textarea' : "thead textarea",
  )[column];
  const type = (field: HTMLInputElement | HTMLTextAreaElement, text: string) => {
    field.value = text;
    field.dispatchEvent(new Event("input", { bubbles: true }));
    flushSync();
  };

  it("reserves a compact column only for the recognized $times header and follows live edits", async () => {
    const csv = '物料编号,物料名称,规格型号,$times\n0001,垫片,M8,2\n0002,螺栓,M12,3';
    csvData.set({ data: csv });
    mountDialog();
    await settle();
    const widths = () => Array.from(document.querySelectorAll("thead textarea"), input => input.parentElement!.style.width);
    const minimum = () => document.querySelector("table")!.style.minWidth;
    expect(widths()).toEqual(["", "", "", "90px"]);
    expect(minimum()).toBe("540px");
    expect(get(csvData).data).toBe(csv);
    type(cell(0, 3), "$Times");
    expect(widths()).toEqual(["", "", "", ""]);
    expect(minimum()).toBe("648px");
    type(cell(0, 1), "$times");
    expect(widths()).toEqual(["", "90px", "", ""]);
    expect(errorText()).toContain("垫片");
    type(cell(1, 1), "0");
    type(cell(2, 1), "3");
    expect(errorText()).toBe("");
    expect(cell(1, 3).value).toBe("2");
    expect(buildBatchPrintPlan(parseBatchCsv(get(csvData).data), "all", 1, 2, 1).rows.map(r => r.quantity)).toEqual([3]);
  });

  it("opens empty without editing, then keeps source focus through malformed and repaired quotes", async () => {
    const { enabled } = mountDialog({ enabled: false });
    const changed = vi.fn();
    const accepted = vi.fn();
    mounted!.$set({ onChanged: changed, onAcceptCsv: accepted, canAppend: false });
    await settle();
    expect(rowCount()).toBeNull();
    expect(document.querySelector(".fields, .append, .errors")).toBeNull();
    expect(document.querySelector("details")!.open).toBe(false);
    expect([...document.querySelectorAll(".imports button")].map(el => el.textContent)).toEqual(["导入 Excel", "导入 CSV"]);
    const editor = openSource();
    await settle();
    expect(document.activeElement).toBe(editor);
    expect(editor.value).toBe("");
    expect(changed).not.toHaveBeenCalled();
    expect(enabled.current).toBe(false);
    type(editor, 'A,B\n1,"x\ny');
    expect(errorText()).toContain("第 2 行");
    expect(table().disabled).toBe(true);
    type(editor, 'A,B\n1,"x\ny"');
    expect(errorText()).toBe("");
    expect(textarea()).toBe(editor);
    expect(document.activeElement).toBe(editor);
    expect(document.querySelector(".append")).toBeNull();
    expect(accepted).not.toHaveBeenCalled();
    expect(document.querySelector<HTMLInputElement>(".toolbar .enable input")!.checked).toBe(true);
    doneButton().click();
    expect(accepted).toHaveBeenCalledOnce();
  });

  it("does not widen or reduce the batch when searching and switching views", async () => {
    const csv = '编号,名称,备注,$times\n0001,甲,"白色,小号",2\n0002,乙,,0\n0003,丙,备用,3';
    mountDialog({ enabled: false });
    vi.spyOn(FileUtils, "pickAndReadSingleTextFile").mockResolvedValueOnce(csv);
    openSource();
    await clickImport();
    expect(document.querySelector<HTMLInputElement>(".toolbar .enable input")!.checked).toBe(true);
    expect(cell(1, 0).value).toBe("0001");
    expect(cell(1, 2).value).toBe("白色,小号");
    expect(cell(2, 2).value).toBe("");
    type(search(), "乙");
    expect(document.querySelectorAll("tbody tr")).toHaveLength(1);
    expect(cell(2, 0).value).toBe("0002");
    const plan = buildBatchPrintPlan(parseBatchCsv(get(csvData).data), "all", 1, 3, 1);
    expect(plan.rows.map(r => [r.sourceRow, r.values.编号, r.quantity])).toEqual([[1, "0001", 2], [3, "0003", 3]]);
    expect(plan.rows.reduce((total, r) => total + r.quantity, 0)).toBe(5);
    expect(batchState().textContent).toContain("3 行");
    search().dispatchEvent(new KeyboardEvent("keydown", { key: "Escape", bubbles: true, cancelable: true }));
    await tick();
    expect(search().value).toBe("");
    expect(openSource().value).toBe(csv);
    table().click();
    await tick();
    expect(get(csvData).data).toBe(csv);
  });

  it("keeps real former sample data paused while browsing and across a failed CSV import", async () => {
    const data = "var1,var2\n123,456\n777,888";
    csvData.set({ data });
    const { enabled } = mountDialog({ enabled: false });
    const changed = vi.fn();
    mounted!.$set({ onChanged: changed });
    await settle();
    expect(batchState().textContent).toContain("已有 2 行数据");
    expect(document.querySelector(".dlg-foot .active")).toBeNull();
    type(search(), "777");
    openSource();
    table().click();
    document.querySelector("summary")!.click();
    await tick();
    expect(changed).not.toHaveBeenCalled();
    const pick = vi.spyOn(FileUtils, "pickAndReadSingleTextFile");
    for (const result of [null, ""]) {
      pick.mockResolvedValueOnce(result);
      await clickImport();
      expect(get(csvData)).toEqual({ data });
      expect(enabled.current).toBe(false);
    }
    expect(errorText()).toContain("文件为空");
    expect(cell(2, 1).value).toBe("888");
    pick.mockResolvedValueOnce("SKU,Qty\nA");
    await clickImport();
    expect(textarea().value).toBe("SKU,Qty\nA");
    expect(errorText()).toContain("第 1 条数据");
    expect(batchState()).toBeNull();
  });

  it("does not re-enable paused data on a no-op, and does not silently switch to single printing on a clear", async () => {
    const data = "ID\r\n0001";
    csvData.set({ data });
    mountDialog({ enabled: false });
    const field = openSource();
    const toggle = document.querySelector<HTMLInputElement>(".toolbar .enable input")!;
    type(field, "ID\n0001");
    expect(toggle.checked).toBe(false);
    expect(get(csvData)).toEqual({ data });
    type(field, "ID\n0002");
    expect(toggle.checked).toBe(true);
    type(field, "");
    expect(toggle.checked).toBe(true);
    expect(textarea()).toBe(field);
    expect(document.querySelector(".dlg-foot .active")).toBeNull();
    expect(batchState().textContent.trim()).toBe("暂无数据");
  });

  it("keeps positions, quoted values, empty cells and the live language across views", async () => {
    const csv = '\uFEFF"SKU","说明",$times\r\n0012,"一,二\n""三""",2\r\n12345678901234567890,,0\r\nM03,Find,3\r\n';
    csvData.set({ data: csv });
    const { enabled } = mountDialog({ enabled: false });
    table().click();
    await tick();
    expect(cell(1, 1).value).toBe('一,二\n"三"');
    expect(cell(2, 1).value).toBe("");
    type(search(), "find");
    expect(cell(1, 0)).toBeUndefined();
    expect(enabled.current).toBe(false);
    expect(get(csvData)).toEqual({ data: csv });
    const active = cell(3, 1);
    active.focus();
    type(active, "新");
    expect(cell(3, 1)).toBe(active);
    type(active, '新"值,\n0012');
    const expected = csv.replace("Find", '"新""值,\n0012"');
    expect(get(csvData)).toEqual({ data: expected, bindingMode: "completeLabel" });
    expect(document.querySelector<HTMLInputElement>(".toolbar .enable input")!.checked).toBe(true);
    search().focus();
    type(search(), "0012");
    mounted!.$set({ labels: dataDialogText.en, fieldLabels: textFieldLabels.en });
    await settle();
    expect(search().value).toBe("0012");
    expect(search().getAttribute("aria-label")).toBe("Search all columns");
    expect(cell(3, 1).value).toBe('新"值,\n0012');
    source().click();
    await tick();
    expect(get(csvData).data).toBe(expected);
    expect(textarea().value.replace(/\r\n/g, "\n")).toBe(expected.replace(/\r\n/g, "\n"));
    type(textarea(), "SKU\n0007");
    table().click();
    await tick();
    expect(cell(1, 0).value).toBe("0007");
    type(cell(1, 0), "");
    expect(get(csvData).data).toBe('SKU\n""');
    expect(cell(1, 0).value).toBe("");
  });

  it("does not merge duplicate or empty headers or remove invalid quantities while fixing them", async () => {
    csvData.set({ data: "SKU,SKU,$times\nA,B,-1" });
    mountDialog();
    table().click();
    await tick();
    expect(errorText()).toContain("重复");
    type(cell(0, 1), "");
    expect(errorText()).toContain("为空");
    type(cell(1, 1), 'C,"D"');
    type(cell(0, 1), "中文,列");
    expect(errorText()).toContain("$times");
    type(cell(1, 2), "2");
    expect(errorText()).toBe("");
    expect(get(csvData).data).toBe('SKU,"中文,列",$times\nA,"C,""D""",2');
  });

  it.each(['A,B\n"open', "A,B\n1", ""])("leaves structurally invalid CSV intact for source repair: %s", async data => {
    csvData.set({ data });
    mountDialog();
    expect(document.querySelector("table")).toBeNull();
    if (data) {
      expect(table().disabled).toBe(true);
      expect(errorText()).toBeTruthy();
      expect(source().getAttribute("aria-pressed")).toBe("true");
    } else {
      expect(errorText()).toBe("");
      expect(document.querySelector(".empty")?.textContent).toContain("暂无数据");
      openSource();
    }
    expect(textarea().value).toBe(data);
  });

  it("checks the encoded header and cell before native editing, preserving the selection and batch switch", async () => {
    const base = 'SKU,Desc\nA,ABCDE\nB,';
    const original = { data: base.padEnd(MAX_CSV_TEXT_CHARS, "p") };
    csvData.set(original);
    mountDialog({ enabled: false });
    table().click();
    await tick();
    const before = (field: HTMLTextAreaElement, inputType: string, data: string | null) =>
      field.dispatchEvent(new InputEvent("beforeinput", { inputType, data, cancelable: true, bubbles: true }));

    for (const field of [cell(0, 1), cell(1, 1)]) {
      field.focus();
      field.setSelectionRange(2, 2);
      expect(before(field, "insertText", "X")).toBe(false);
      expect(before(field, "insertLineBreak", null)).toBe(false);
      field.setSelectionRange(1, 3, "backward");
      expect(before(field, "insertFromPaste", "123")).toBe(false);
      expect(before(field, "insertText", '"')).toBe(false);
      expect(before(field, "insertText", ",")).toBe(false);
      expect(before(field, "insertFromPaste", "中文")).toBe(true);
      expect([field.selectionStart, field.selectionEnd, field.selectionDirection]).toEqual([1, 3, "backward"]);
      expect(document.activeElement).toBe(field);
    }
    await tick();
    expect(errorText()).toContain(dataDialogText.zh_cn.importFailure({ code: "editor-limit" }));
    expect(get(csvData)).toEqual(original);
    expect(document.querySelector<HTMLInputElement>(".toolbar .enable input")!.checked).toBe(false);
    const desc = cell(1, 1);
    desc.setSelectionRange(0, 3);
    expect(before(desc, "insertFromPaste", "\r\n")).toBe(true);
    expect(before(desc, "insertParagraph", null)).toBe(true);
    expect(before(desc, "insertText", '"')).toBe(false);
    desc.setSelectionRange(0, 4);
    expect(before(desc, "insertText", '"')).toBe(true);
  });

  it("prevents deleting a one-character row only when its empty CSV encoding would overflow", async () => {
    csvData.set({ data: 'SKU\nA\n"B"\n'.padEnd(MAX_CSV_TEXT_CHARS, "p") });
    mountDialog();
    table().click();
    await tick();
    for (const row of [1, 2]) {
      const field = cell(row, 0);
      field.setSelectionRange(1, 1);
      const backspace = new InputEvent("beforeinput", { inputType: "deleteContentBackward", cancelable: true, bubbles: true });
      expect(field.dispatchEvent(backspace)).toBe(row === 2);
    }
  });

  it("commits the final IME value only, never a partial phonetic draft", async () => {
    const previous = { data: "SKU\nABCDE\n".padEnd(MAX_CSV_TEXT_CHARS, "p") };
    csvData.set(previous);
    mountDialog({ enabled: false });
    table().click();
    await tick();
    const field = cell(1, 0);
    field.focus();
    for (const final of ["中国", "中"]) {
      field.setSelectionRange(2, 3, "backward");
      field.dispatchEvent(new Event("compositionstart", { bubbles: true }));
      for (const draft of ["z", "zhong", final]) {
        field.dispatchEvent(new InputEvent("beforeinput", { inputType: "insertCompositionText", bubbles: true }));
        type(field, "AB" + draft + "DE");
        expect(get(csvData)).toBe(previous);
      }
      field.dispatchEvent(new Event("compositionend", { bubbles: true }));
      await tick();
      if (final === "中国") {
        expect(get(csvData)).toBe(previous);
        expect(field.value).toBe("ABCDE");
        expect([field.selectionStart, field.selectionEnd]).toEqual([2, 3]);
        expect(document.querySelector<HTMLInputElement>(".toolbar .enable input")!.checked).toBe(false);
      }
    }
    expect(get(csvData).data).toBe(previous.data.replace("ABCDE", "AB中DE"));
    expect(errorText()).toBe("");
  });

  it("ignores unchanged history events after rejection, including quoted fields with CRLF", async () => {
    const original = { data: '"SKU"\r\n"AB\r\nQDE"\r\n'.padEnd(MAX_CSV_TEXT_CHARS, "p") };
    csvData.set(original);
    mountDialog({ enabled: false });
    table().click();
    await tick();
    for (const field of [cell(0, 0), cell(1, 0)]) {
      field.focus();
      field.setSelectionRange(1, 2, "backward");
      field.dispatchEvent(new Event("compositionstart", { bubbles: true }));
      type(field, field.value + "中国大陆");
      field.dispatchEvent(new Event("compositionend", { bubbles: true }));
      await tick();
      expect(errorText()).toContain(dataDialogText.zh_cn.importFailure({ code: "editor-limit" }));
      for (const inputType of ["historyUndo", "historyRedo"]) {
        field.dispatchEvent(new InputEvent("input", { bubbles: true, inputType }));
        await tick();
        expect(get(csvData)).toBe(original);
        expect(document.querySelector<HTMLInputElement>(".toolbar .enable input")!.checked).toBe(false);
        expect(errorText()).toContain(dataDialogText.zh_cn.importFailure({ code: "editor-limit" }));
        expect([field.selectionStart, field.selectionEnd, field.selectionDirection]).toEqual([1, 2, "backward"]);
      }
    }
    const field = cell(1, 0);
    field.value = "AB\nCDE";
    field.dispatchEvent(new InputEvent("input", { bubbles: true, inputType: "historyUndo" }));
    await tick();
    expect(get(csvData).data).toBe(original.data.replace("AB\r\nQDE", "AB\nCDE"));
    expect(document.querySelector<HTMLInputElement>(".toolbar .enable input")!.checked).toBe(true);
    expect(errorText()).toBe("");
  });

  it("restores the pre-edit range after a non-cancelable over-limit input", async () => {
    csvData.set({ data: "SKU\nABCDE" });
    mountDialog({ enabled: false });
    table().click();
    await tick();
    const field = cell(1, 0);
    field.focus();
    field.setSelectionRange(1, 3, "backward");
    field.dispatchEvent(new InputEvent("beforeinput", { inputType: "insertCompositionText", bubbles: true }));
    type(field, "p".repeat(MAX_CSV_TEXT_CHARS));
    expect(field.value).toBe("ABCDE");
    expect([field.selectionStart, field.selectionEnd, field.selectionDirection]).toEqual([1, 3, "backward"]);
    expect(get(csvData).data).toBe("SKU\nABCDE");
    expect(errorText()).toContain(dataDialogText.zh_cn.importFailure({ code: "editor-limit" }));
  });

  it("rejects the entire edit when CSV quoting would exceed the text limit", async () => {
    const previous = { data: "SKU\n0012" };
    csvData.set(previous);
    const { enabled } = mountDialog({ enabled: false });
    table().click();
    await tick();
    type(cell(1, 0), '"'.repeat(MAX_CSV_TEXT_CHARS / 2));
    expect(errorText()).toContain(dataDialogText.zh_cn.importFailure({ code: "editor-limit" }));
    expect(cell(1, 0).value).toBe("0012");
    expect(get(csvData)).toEqual(previous);
    expect(enabled.current).toBe(false);
  });

  it("does not let an old CSV picker replace a newer table edit, including on another page", async () => {
    csvData.set({ data: ["SKU", ...Array.from({ length: 30 }, (_, i) => "A" + i)].join("\n") });
    let finish!: (csv: string) => void;
    vi.spyOn(FileUtils, "pickAndReadSingleTextFile").mockImplementation(() => new Promise(resolve => { finish = resolve; }));
    mountDialog();
    table().click();
    await tick();
    importButton().click();
    document.querySelector<HTMLButtonElement>(".pages button:last-child")!.click();
    await tick();
    expect(cell(26, 0).value).toBe("A25");
    type(cell(26, 0), "new");
    finish("SKU\nstale");
    await settle();
    expect(get(csvData).data.split("\n")[26]).toBe("new");
    expect(cell(26, 0).value).toBe("new");
  });
});
