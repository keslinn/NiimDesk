// @vitest-environment happy-dom
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { flushSync, mount, tick, unmount } from "svelte";
import * as fabric from "fabric";
import App from "./App.svelte";
import { configureFabric } from "./defaults";
import { CustomCanvas } from "./fabric-object/custom_canvas";
import PaperTable from "./fabric-object/paper_table";
import { CanvasUtils } from "./utils/canvas_utils";
import { FileUtils } from "./utils/file_utils";
import { LocalStoragePersistence } from "./utils/persistence";
import { isObjectLocked, setObjectLocked } from "./utils/layer_utils";
import { ExportedLabelTemplateSchema, type ExportedLabelTemplate, type FabricJson } from "./types";
import { paperTableOperationReasonText, paperTableText } from "$/locale/paper_table";
import { paperTableHeaderLocalSize } from "$/utils/table_editor";
import { paperTableMergedMinFontSize, paperTableSplitMinFontSize } from "$/utils/paper_table";
import { pixelsForPoints } from "./utils/font_size_pt";
import { topbarText } from "$/locale/topbar";
import { libraryText } from "$/locale/library";

let app: ReturnType<typeof mount>;
let canvas: CustomCanvas;

async function settle() {
  await tick();
  await new Promise(resolve => setTimeout(resolve, 0));
  await tick();
}

const activeTopbar = () => document.documentElement.lang === "en" ? topbarText.en : topbarText.zh_cn;
const activeLibrary = () => document.documentElement.lang === "en" ? libraryText.en : libraryText.zh_cn;

const click = async (element: HTMLButtonElement | null | undefined) => {
  expect(element).toBeTruthy();
  expect(element!.disabled).toBe(false);
  element!.click();
  await settle();
};

const topButton = (text: string) =>
  [...document.querySelectorAll<HTMLButtonElement>(".topbar button")]
    .find(button => button.textContent!.trim() === text)!;

const toolButton = (kind: string) => document.querySelector<HTMLButtonElement>(`.rail .tool[data-tool="${kind}"]`);
const input = (selector: string) => document.querySelector<HTMLInputElement | HTMLSelectElement>(selector)!;
const buttonByText = (text: string) =>
  [...document.querySelectorAll<HTMLButtonElement>("button")]
    .find(button => button.textContent!.trim() === text)!;
async function exportLibraryJson() {
  await click(document.querySelector<HTMLButtonElement>(".dialog .export-trigger"));
  await click(document.querySelector<HTMLButtonElement>('[data-library-more="export-json"]'));
}
const propsInput = (selector: string) =>
  document.querySelector<HTMLInputElement | HTMLSelectElement>(selector)!;
const undoButton = () => document.querySelector<HTMLButtonElement>(".undo-cluster .icon-btn:first-child")!;
const redoButton = () => document.querySelector<HTMLButtonElement>(".undo-cluster .icon-btn:last-child")!;

const tableObject = () => canvas.getObjects().find((object): object is PaperTable => object instanceof PaperTable);

function changeValue(element: HTMLInputElement | HTMLSelectElement, value: string) {
  element.value = value;
  element.dispatchEvent(new Event("change", { bubbles: true }));
}

const cellScenePoint = (table: PaperTable, row: number, column: number) => {
  const bounds = table.cellBounds(row, column)!;
  return fabric.util.transformPoint(
    new fabric.Point(bounds.left + bounds.width / 2, bounds.top + bounds.height / 2),
    table.calcTransformMatrix(),
  );
};

const tableOuterCorners = (table: PaperTable) => {
  const halfWidth = table.width / 2 + table.strokeWidth / 2;
  const halfHeight = table.height / 2 + table.strokeWidth / 2;
  const matrix = table.calcTransformMatrix();
  return [
    [-halfWidth, -halfHeight],
    [halfWidth, -halfHeight],
    [halfWidth, halfHeight],
    [-halfWidth, halfHeight],
  ].map(([x, y]) => fabric.util.transformPoint(new fabric.Point(x, y), matrix));
};

const roundedRectMargin = (point: fabric.Point, width: number, height: number, radius: number) => {
  const dx = Math.abs(point.x - width / 2);
  const dy = Math.abs(point.y - height / 2);
  if (dx > width / 2 + 1e-6 || dy > height / 2 + 1e-6) return -1;
  const cornerX = Math.max(0, dx - (width / 2 - radius));
  const cornerY = Math.max(0, dy - (height / 2 - radius));
  return radius - Math.hypot(cornerX, cornerY);
};

async function doubleClickCell(row: number, column: number, table = tableObject()) {
  expect(table).toBeTruthy();
  const scene = cellScenePoint(table!, row, column);
  canvas.fire("mouse:dblclick", {
    target: table,
    scenePoint: scene,
    viewportPoint: scene,
    e: new MouseEvent("dblclick", { button: 0, bubbles: true, cancelable: true }),
  });
  await settle();
}

const cellDialog = () => document.querySelector<HTMLElement>(".table-cell-dialog");
const cellTextarea = () => document.querySelector<HTMLTextAreaElement>("#table-cell-input")!;
const cellApply = () => document.querySelector<HTMLButtonElement>(".table-cell-apply")!;
const cellCancel = () => document.querySelector<HTMLButtonElement>(".table-cell-cancel")!;

async function editCell(row: number, column: number, value: string) {
  await doubleClickCell(row, column);
  expect(cellDialog()).toBeTruthy();
  const textarea = cellTextarea();
  textarea.value = value;
  textarea.dispatchEvent(new Event("input", { bubbles: true }));
  await settle();
  await click(cellApply());
}

function templateWith(label: Record<string, unknown>, objects: unknown[], extra: Record<string, unknown> = {}): ExportedLabelTemplate {
  return ExportedLabelTemplateSchema.parse({
    title: extra.title ?? "Paper table fixture",
    label: {
      printDirection: "top",
      dpmm: 8,
      size: { width: 400, height: 240 },
      ...label,
    },
    canvas: { version: "7.4.0", objects },
    ...(extra.csv ? { csv: extra.csv } : {}),
  });
}

async function importTemplate(template: ExportedLabelTemplate, expectedObjects: number) {
  vi.spyOn(FileUtils, "pickAndReadSingleTextFile").mockResolvedValueOnce(JSON.stringify(template));
  await click(topButton(activeTopbar().library));
  const importButton = buttonByText(activeLibrary().importLabel);
  await click(importButton);
  const discard = document.querySelector<HTMLButtonElement>(".replace-dialog .replace-danger");
  if (discard) await click(discard);
  await vi.waitFor(() => expect(canvas.getObjects()).toHaveLength(expectedObjects));
  await settle();
  if (document.querySelector(".dialog")) {
    const close = document.querySelector<HTMLButtonElement>(".dialog .x");
    if (close && !close.closest("[inert]")) await click(close);
  }
}

beforeEach(async () => {
  localStorage.clear();
  window.history.replaceState(null, "", "/");
  configureFabric();
  Object.defineProperty(document, "fonts", { configurable: true, value: { load: async () => [], check: () => true } });
  vi.spyOn(HTMLCanvasElement.prototype, "getContext").mockImplementation(function (this: HTMLCanvasElement) {
    let matrix: fabric.TMat2D = [1, 0, 0, 1, 0, 0];
    const stack: fabric.TMat2D[] = [];
    return new Proxy({
      canvas: this,
      save: () => stack.push(matrix),
      restore: () => { matrix = stack.pop() ?? matrix; },
      transform: (...next: fabric.TMat2D) => { matrix = fabric.util.multiplyTransformMatrices(matrix, next); },
      getTransform: () => ({ a: matrix[0], b: matrix[1], c: matrix[2], d: matrix[3], e: matrix[4], f: matrix[5] }),
      measureText: (text: string) => ({ width: text.length * 8, actualBoundingBoxAscent: 9, actualBoundingBoxDescent: 1 }),
    }, { get: (context, prop) => Reflect.get(context, prop) ?? (() => {}) }) as unknown as CanvasRenderingContext2D;
  });
  const setPadding = CustomCanvas.prototype.setEditorPadding;
  vi.spyOn(CustomCanvas.prototype, "setEditorPadding").mockImplementation(function (this: CustomCanvas, padding) {
    canvas = this;
    return setPadding.call(this, padding);
  });
  app = mount(App, { target: document.body });
  flushSync();
  await settle();
});

afterEach(async () => {
  await unmount(app);
  vi.restoreAllMocks();
  Reflect.deleteProperty(document, "fonts");
  window.history.replaceState(null, "", "/");
});

describe("paper table insertion and properties", () => {
  it("inserts a 3 by 2 table with localized panel, tool and layer entry", async () => {
    await click(toolButton("table"));
    const table = tableObject();
    expect(table).toBeInstanceOf(PaperTable);
    expect(table!.rowCount).toBe(3);
    expect(table!.columnCount).toBe(2);
    expect(table!.cells).toEqual(paperTableText.zh_cn.defaultCells);
    expect(table!.columnWidths).toHaveLength(2);
    expect(table!.rowHeights).toHaveLength(3);
    expect(table!.strokeWidth).toBe(2);
    expect(canvas.getActiveObject()).toBe(table);
    expect(document.querySelector(".table-props")).toBeTruthy();
    expect(document.querySelectorAll(".table-props input[id^='pp-table-row-']")).toHaveLength(3);
    expect(document.querySelectorAll(".table-props input[id^='pp-table-col-']")).toHaveLength(2);
    expect(document.querySelector("#pp-table-fit")!.textContent!.trim()).toBe(paperTableText.zh_cn.fitPaper);

    const serialized = CanvasUtils.serializeCanvas(canvas);
    const node = serialized.objects.find(object => object.type === "PaperTable") as unknown as Record<string, unknown>;
    expect(node).toBeTruthy();
    expect(node.cells).toEqual(paperTableText.zh_cn.defaultCells);
    expect(node.columnWidths).toEqual(table!.columnWidths);
    expect(node.rowHeights).toEqual(table!.rowHeights);
    expect(JSON.stringify(node)).not.toMatch(/activeCell|selection|editing|dialog/);

    expect(document.querySelector(".layers")).toBeNull();
    expect(document.querySelector(".props")!.textContent).toContain(paperTableText.zh_cn.name);
    expect(canvas.getActiveObject()).toBe(tableObject());

    // Switching the interface language updates the tool, panel and open dialog.
    localStorage.setItem("locale", "en");
    window.dispatchEvent(new StorageEvent("storage", { key: "locale", newValue: "en" }));
    await settle();
    expect(document.querySelector(".table-props h3")!.textContent!.trim()).toBe(paperTableText.en.panelTitle);
    expect(document.querySelector("#pp-table-fit")!.textContent!.trim()).toBe(paperTableText.en.fitPaper);
    expect(toolButton("table")!.getAttribute("title")).toBe(paperTableText.en.toolTitle);
    expect(document.querySelector<HTMLButtonElement>("[data-tool='table']"))
      .toBe(toolButton("table"));
  });

  it("does not automatically draw A04 batch data into the paper table", async () => {
    const csv = { data: "AssetID,Model\nCSV-001,CSV-Model" };
    await importTemplate(templateWith({}, [], { title: "CSV label", csv }), 0);
    const before = CanvasUtils.serializeCanvas(canvas);
    await click(toolButton("table"));
    const table = tableObject()!;
    expect(table.cells).toEqual(paperTableText.zh_cn.defaultCells);
    expect(table.cells.flat().join("|")).not.toContain("CSV-001");
    expect(table.cells.flat().join("|")).not.toContain("CSV-Model");
    expect(before.objects).toHaveLength(0);
  });
});

describe("paper table cell editing", () => {
  it("opens the exact transformed cell, applies one undoable edit, and cancels without changing the draft", async () => {
    await click(toolButton("table"));
    let table = tableObject()!;
    table.set({ left: 138, top: 73, scaleX: 1.15, scaleY: 0.82, angle: 24 });
    table.setCoords();
    const before = CanvasUtils.serializeCanvas(canvas);

    await doubleClickCell(1, 1);
    expect(cellDialog()).toBeTruthy();
    expect(cellDialog()!.dataset.row).toBe("2");
    expect(cellDialog()!.dataset.column).toBe("2");
    expect(document.querySelector(".table-cell-location")!.textContent!.trim())
      .toBe(paperTableText.zh_cn.cellLocation(2, 2));
    expect(cellTextarea().value).toBe("");
    expect(document.activeElement).toBe(cellTextarea());
    expect(document.querySelector(".main")!.hasAttribute("inert")).toBe(true);
    expect(document.querySelector(".topbar")!.hasAttribute("inert")).toBe(true);
    // Covered editor shortcuts are ignored while the cell dialog is open.
    window.dispatchEvent(new KeyboardEvent("keydown", { key: "Delete", bubbles: true, cancelable: true }));
    await settle();
    expect(CanvasUtils.serializeCanvas(canvas)).toEqual(before);

    const textarea = cellTextarea();
    textarea.value = "A-100 资产";
    textarea.dispatchEvent(new Event("input", { bubbles: true }));
    await settle();
    await click(cellApply());
    expect(cellDialog()).toBeNull();
    expect(table.cells[1][1]).toBe("A-100 资产");
    expect(document.querySelector(".main")!.hasAttribute("inert")).toBe(false);
    expect(undoButton().disabled).toBe(false);
    expect(redoButton().disabled).toBe(true);

    await click(undoButton());
    await vi.waitFor(() => expect(tableObject()!.cells[1][1]).toBe(""));
    table = tableObject()!;
    expect(table).toBeInstanceOf(PaperTable);
    expect(table.cells).toEqual(paperTableText.zh_cn.defaultCells);
    await click(redoButton());
    await vi.waitFor(() => expect(tableObject()!.cells[1][1]).toBe("A-100 资产"));
    table = tableObject()!;
    expect(table.columnWidths).toHaveLength(2);
    expect(table.rowHeights).toHaveLength(3);

    // A transformed cell still resolves accurately after history replaces the object.
    table.set({ angle: 17, scaleX: 1.1, scaleY: 0.9 });
    table.setCoords();
    const committed = CanvasUtils.serializeCanvas(canvas);
    await doubleClickCell(2, 0);
    expect(cellDialog()!.dataset.row).toBe("3");
    expect(cellDialog()!.dataset.column).toBe("1");
    expect(cellTextarea().value).toBe("资产编号");
    cellTextarea().value = "不应保存";
    cellTextarea().dispatchEvent(new Event("input", { bubbles: true }));
    await settle();
    await click(cellCancel());
    expect(cellDialog()).toBeNull();
    expect(tableObject()!.cells[2][0]).toBe("资产编号");
    expect(CanvasUtils.serializeCanvas(canvas)).toEqual(committed);
    expect(undoButton().disabled).toBe(false);

    // Escape also cancels and returns focus to the editor surface.
    await doubleClickCell(0, 0);
    expect(cellDialog()).toBeTruthy();
    cellDialog()!.dispatchEvent(new KeyboardEvent("keydown", { key: "Escape", bubbles: true, cancelable: true }));
    await settle();
    expect(cellDialog()).toBeNull();
    expect(tableObject()!.cells[0][0]).toBe("资产名称");
    expect(CanvasUtils.serializeCanvas(canvas)).toEqual(committed);
    expect(document.activeElement).toBe(document.querySelector(".canvas-area"));

    // A long press / single press does not open the editor; locked tables ignore double-click.
    canvas.upperCanvasEl.dispatchEvent(new MouseEvent("mousedown", { button: 0, bubbles: true }));
    canvas.upperCanvasEl.dispatchEvent(new MouseEvent("mouseup", { button: 0, bubbles: true }));
    await settle();
    expect(cellDialog()).toBeNull();
    setObjectLocked(tableObject()!, true);
    await doubleClickCell(0, 0);
    expect(cellDialog()).toBeNull();
    expect(isObjectLocked(tableObject()!)).toBe(true);
  });

  it("opens the cell from a native canvas double-click after transform, while a long press does not", async () => {
    await click(toolButton("table"));
    const table = tableObject()!;
    table.set({ left: 120, top: 60, angle: 20, scaleX: 1.2, scaleY: 0.9 });
    table.setCoords();
    vi.spyOn(canvas.upperCanvasEl, "getBoundingClientRect").mockReturnValue({
      left: 0, top: 0, right: canvas.width, bottom: canvas.height,
      width: canvas.width, height: canvas.height, x: 0, y: 0, toJSON: () => ({}),
    } as DOMRect);
    const bounds = table.cellBounds(2, 1)!;
    const scene = fabric.util.transformPoint(
      new fabric.Point(bounds.left + bounds.width / 2, bounds.top + bounds.height / 2),
      table.calcTransformMatrix(),
    );
    const viewport = fabric.util.transformPoint(scene, canvas.viewportTransform);
    const el = canvas.upperCanvasEl;
    const down = () => el.dispatchEvent(new MouseEvent("mousedown", {
      clientX: viewport.x, clientY: viewport.y, button: 0, buttons: 1, bubbles: true,
    }));
    const up = () => el.dispatchEvent(new MouseEvent("mouseup", {
      clientX: viewport.x, clientY: viewport.y, button: 0, buttons: 0, bubbles: true,
    }));
    down();
    await new Promise(resolve => setTimeout(resolve, 20));
    up();
    await settle();
    expect(cellDialog()).toBeNull();

    down();
    up();
    el.dispatchEvent(new MouseEvent("dblclick", {
      clientX: viewport.x, clientY: viewport.y, button: 0, detail: 2, bubbles: true, cancelable: true,
    }));
    await settle();
    expect(cellDialog()).toBeTruthy();
    expect(cellDialog()!.dataset.row).toBe("3");
    expect(cellDialog()!.dataset.column).toBe("2");
    expect(cellTextarea().value).toBe("");

    // Tab wraps inside the dialog and keeps focus away from the editor.
    const apply = cellApply();
    apply.focus();
    apply.dispatchEvent(new KeyboardEvent("keydown", { key: "Tab", bubbles: true, cancelable: true }));
    expect(cellDialog()!.contains(document.activeElement)).toBe(true);
    await click(cellCancel());
    expect(cellDialog()).toBeNull();
  });

  it("updates the open cell dialog for the live interface language without losing the draft", async () => {
    await click(toolButton("table"));
    await doubleClickCell(0, 1);
    const textarea = cellTextarea();
    textarea.value = "保留草稿";
    textarea.dispatchEvent(new Event("input", { bubbles: true }));
    await settle();
    localStorage.setItem("locale", "en");
    window.dispatchEvent(new StorageEvent("storage", { key: "locale", newValue: "en" }));
    await settle();
    expect(cellDialog()!.getAttribute("lang")).toBe("en");
    expect(document.querySelector("#table-cell-title")!.textContent!.trim()).toBe(paperTableText.en.editCellTitle);
    expect(document.querySelector(".table-cell-location")!.textContent!.trim())
      .toBe(paperTableText.en.cellLocation(1, 2));
    expect(cellTextarea().value).toBe("保留草稿");
    expect(document.activeElement).toBe(cellTextarea());
    await click(cellCancel());
    expect(tableObject()!.cells[0][1]).toBe("");
  });

  it("rejects oversized cell input without truncation, keeps the draft and leaves history clean", async () => {
    await click(toolButton("table"));
    await editCell(0, 1, "原稿");
    const long = "A".repeat(4097);

    for (const locale of ["zh_cn", "en"] as const) {
      if (locale === "en") {
        localStorage.setItem("locale", "en");
        window.dispatchEvent(new StorageEvent("storage", { key: "locale", newValue: "en" }));
        await settle();
      }
      const committed = CanvasUtils.serializeCanvas(canvas);
      const undoBefore = undoButton().disabled;
      const redoBefore = redoButton().disabled;

      await doubleClickCell(0, 1);
      const textarea = cellTextarea();
      expect(textarea.hasAttribute("maxlength")).toBe(false);
      expect(textarea.value).toBe("原稿");
      textarea.value = long;
      textarea.dispatchEvent(new Event("input", { bubbles: true }));
      await settle();
      expect(textarea.value).toHaveLength(4097);
      expect(document.querySelector("#table-cell-error")!.textContent)
        .toBe(paperTableText[locale].cellTooLong(4096));
      expect(textarea.getAttribute("aria-invalid")).toBe("true");
      expect(textarea.getAttribute("aria-describedby")).toBe("table-cell-error");
      expect(cellApply().disabled).toBe(true);

      // The apply button and both Ctrl+Enter and Meta+Enter are blocked.
      cellApply().click();
      cellDialog()!.dispatchEvent(new KeyboardEvent("keydown", { key: "Enter", ctrlKey: true, bubbles: true, cancelable: true }));
      cellDialog()!.dispatchEvent(new KeyboardEvent("keydown", { key: "Enter", metaKey: true, bubbles: true, cancelable: true }));
      await settle();
      expect(cellDialog()).toBeTruthy();
      expect(textarea.value).toHaveLength(4097);
      expect(tableObject()!.cells[0][1]).toBe("原稿");
      expect(CanvasUtils.serializeCanvas(canvas)).toEqual(committed);
      expect(undoButton().disabled).toBe(undoBefore);
      expect(redoButton().disabled).toBe(redoBefore);

      // Escape discards the invalid draft; reopening shows the original text.
      cellDialog()!.dispatchEvent(new KeyboardEvent("keydown", { key: "Escape", bubbles: true, cancelable: true }));
      await settle();
      expect(cellDialog()).toBeNull();
      expect(CanvasUtils.serializeCanvas(canvas)).toEqual(committed);
      await doubleClickCell(0, 1);
      expect(cellTextarea().value).toBe("原稿");
      expect(document.querySelector("#table-cell-error")).toBeNull();
      expect(cellApply().disabled).toBe(false);

      // Shortening clears the localized error and lets the edit apply and undo.
      const reopened = cellTextarea();
      reopened.value = long;
      reopened.dispatchEvent(new Event("input", { bubbles: true }));
      await settle();
      expect(document.querySelector("#table-cell-error")!.textContent)
        .toBe(paperTableText[locale].cellTooLong(4096));
      const corrected = locale === "zh_cn" ? "已更正" : "Corrected";
      reopened.value = corrected;
      reopened.dispatchEvent(new Event("input", { bubbles: true }));
      await settle();
      expect(document.querySelector("#table-cell-error")).toBeNull();
      expect(cellApply().disabled).toBe(false);
      await click(cellApply());
      expect(cellDialog()).toBeNull();
      expect(tableObject()!.cells[0][1]).toBe(corrected);
      await click(undoButton());
      await vi.waitFor(() => expect(tableObject()!.cells[0][1]).toBe("原稿"));
      await click(redoButton());
      await vi.waitFor(() => expect(tableObject()!.cells[0][1]).toBe(corrected));
      await click(undoButton());
      await vi.waitFor(() => expect(tableObject()!.cells[0][1]).toBe("原稿"));
    }
  });

  it("cancels from the close button and backdrop and supports keyboard Ctrl+Enter apply", async () => {
    await click(toolButton("table"));
    await doubleClickCell(0, 1);
    cellDialog()!.querySelector<HTMLButtonElement>(".dialog-close")!.click();
    await settle();
    expect(cellDialog()).toBeNull();
    expect(tableObject()!.cells[0][1]).toBe("");

    await doubleClickCell(1, 0);
    cellDialog()!.dispatchEvent(new KeyboardEvent("keydown", { key: "Escape", bubbles: true, cancelable: true }));
    await settle();
    await doubleClickCell(1, 0);
    cellDialog()!.dispatchEvent(new MouseEvent("click", { bubbles: true }));
    cellDialog()!.parentElement!.dispatchEvent(new MouseEvent("click", { bubbles: true }));
    await settle();
    expect(cellDialog()).toBeNull();
    expect(tableObject()!.cells[1][0]).toBe("型号规格");

    await doubleClickCell(1, 1);
    const textarea = cellTextarea();
    textarea.value = "键盘输入";
    textarea.dispatchEvent(new Event("input", { bubbles: true }));
    await settle();
    for (const extras of [{ shiftKey: true }, { altKey: true }, { metaKey: true }, { repeat: true }]) {
      textarea.dispatchEvent(new KeyboardEvent("keydown", {
        key: "Enter", ctrlKey: true, ...extras, bubbles: true, cancelable: true,
      }));
      await settle();
      expect(cellDialog()).toBeTruthy();
      expect(cellTextarea().value).toBe("键盘输入");
      expect(tableObject()!.cells[1][1]).toBe("");
    }
    cellDialog()!.dispatchEvent(new KeyboardEvent("keydown", { key: "Enter", ctrlKey: true, bubbles: true, cancelable: true }));
    await settle();
    expect(cellDialog()).toBeNull();
    expect(tableObject()!.cells[1][1]).toBe("键盘输入");
  });

  it("locates a row and column from the focused properties panel, applies/cancels and restores focus", async () => {
    await click(toolButton("table"));
    const rowSelect = input("#pp-table-cell-row") as HTMLSelectElement;
    const columnSelect = input("#pp-table-cell-column") as HTMLSelectElement;
    expect([...rowSelect.options].map(option => option.textContent!.trim()))
      .toEqual([1, 2, 3].map(row => paperTableText.zh_cn.rowOption(row)));
    expect([...columnSelect.options].map(option => option.textContent!.trim()))
      .toEqual([1, 2].map(column => paperTableText.zh_cn.columnOption(column)));

    changeValue(rowSelect, "3");
    await settle();
    changeValue(columnSelect, "2");
    await settle();
    expect(rowSelect.value).toBe("3");
    expect(columnSelect.value).toBe("2");

    const edit = document.querySelector<HTMLButtonElement>("#pp-table-edit-cell")!;
    expect(edit.getAttribute("aria-label")).toBe(paperTableText.zh_cn.editCellAt(3, 2));
    edit.focus();
    expect(document.activeElement).toBe(edit);
    await click(edit);
    expect(cellDialog()).toBeTruthy();
    expect(cellDialog()!.dataset.row).toBe("3");
    expect(cellDialog()!.dataset.column).toBe("2");
    expect(cellTextarea().value).toBe("");

    // Cancel discards the draft and returns focus to the initiating control.
    cellTextarea().value = "不保存";
    cellTextarea().dispatchEvent(new Event("input", { bubbles: true }));
    await settle();
    cellDialog()!.dispatchEvent(new KeyboardEvent("keydown", { key: "Escape", bubbles: true, cancelable: true }));
    await settle();
    expect(cellDialog()).toBeNull();
    expect(tableObject()!.cells[2][1]).toBe("");
    expect(document.activeElement).toBe(document.querySelector("#pp-table-edit-cell"));

    // Apply is one undoable edit and returns focus to the same control.
    const reopen = document.querySelector<HTMLButtonElement>("#pp-table-edit-cell")!;
    reopen.focus();
    await click(reopen);
    cellTextarea().value = "ZC-001";
    cellTextarea().dispatchEvent(new Event("input", { bubbles: true }));
    await settle();
    await click(cellApply());
    expect(cellDialog()).toBeNull();
    expect(tableObject()!.cells[2][1]).toBe("ZC-001");
    expect(document.activeElement).toBe(document.querySelector("#pp-table-edit-cell"));
    await click(undoButton());
    await vi.waitFor(() => expect(tableObject()!.cells[2][1]).toBe(""));
    await click(redoButton());
    await vi.waitFor(() => expect(tableObject()!.cells[2][1]).toBe("ZC-001"));

    // Live language switches the entry labels without losing the selection.
    localStorage.setItem("locale", "en");
    window.dispatchEvent(new StorageEvent("storage", { key: "locale", newValue: "en" }));
    await settle();
    const englishRow = input("#pp-table-cell-row") as HTMLSelectElement;
    const englishEdit = document.querySelector<HTMLButtonElement>("#pp-table-edit-cell")!;
    expect(englishRow.options[2].textContent!.trim()).toBe(paperTableText.en.rowOption(3));
    expect(englishEdit.getAttribute("aria-label")).toBe(paperTableText.en.editCellAt(3, 2));
    expect(englishEdit.textContent!.trim()).toBe(paperTableText.en.editCell);
    localStorage.setItem("locale", "zh_cn");
    window.dispatchEvent(new StorageEvent("storage", { key: "locale", newValue: "zh_cn" }));
    await settle();

    // Locked tables disable the entry and keep the keyboard path out.
    setObjectLocked(tableObject()!, true);
    canvas.fire("object:modified", { target: tableObject()! });
    await settle();
    const lockedSnapshot = CanvasUtils.serializeCanvas(canvas);
    const lockedEdit = document.querySelector<HTMLButtonElement>("#pp-table-edit-cell")!;
    expect(lockedEdit.disabled).toBe(true);
    expect((input("#pp-table-cell-row") as HTMLSelectElement).disabled).toBe(true);
    expect((input("#pp-table-cell-column") as HTMLSelectElement).disabled).toBe(true);
    lockedEdit.click();
    await settle();
    expect(cellDialog()).toBeNull();
    expect(CanvasUtils.serializeCanvas(canvas)).toEqual(lockedSnapshot);
    expect(tableObject()!.cells[2][1]).toBe("ZC-001");
  });

  it("keeps the draft while an IME is composing and only cancels after composition ends", async () => {
    await click(toolButton("table"));
    const committed = CanvasUtils.serializeCanvas(canvas);
    await doubleClickCell(0, 1);
    const textarea = cellTextarea();
    textarea.value = "待确认文字草稿";
    textarea.dispatchEvent(new Event("input", { bubbles: true }));
    await settle();

    const composingEscape = new KeyboardEvent("keydown", {
      key: "Escape", code: "Escape", keyCode: 229, isComposing: true,
      bubbles: true, cancelable: true,
    });
    expect(cellDialog()!.dispatchEvent(composingEscape)).toBe(true);
    await settle();
    expect(cellDialog()).toBeTruthy();
    expect(textarea.value).toBe("待确认文字草稿");

    const composingApply = new KeyboardEvent("keydown", {
      key: "Enter", code: "Enter", keyCode: 229, isComposing: true, ctrlKey: true,
      bubbles: true, cancelable: true,
    });
    expect(cellDialog()!.dispatchEvent(composingApply)).toBe(true);
    await settle();
    expect(cellDialog()).toBeTruthy();
    expect(tableObject()!.cells[0][1]).toBe("");
    expect(CanvasUtils.serializeCanvas(canvas)).toEqual(committed);

    // Editor shortcuts remain blocked while focus is inside the dialog.
    window.dispatchEvent(new KeyboardEvent("keydown", { key: "Delete", bubbles: true, cancelable: true }));
    await settle();
    expect(CanvasUtils.serializeCanvas(canvas)).toEqual(committed);

    // Once composition ends, Escape keeps the original cancel behaviour.
    cellDialog()!.dispatchEvent(new KeyboardEvent("keydown", {
      key: "Escape", bubbles: true, cancelable: true,
    }));
    await settle();
    expect(cellDialog()).toBeNull();
    expect(tableObject()!.cells[0][1]).toBe("");
    expect(CanvasUtils.serializeCanvas(canvas)).toEqual(committed);
  });
});

describe("paper table measurements, style and fit", () => {
  it("adjusts row heights, column widths, line width, text style, alignment and fit to paper", async () => {
    await click(toolButton("table"));
    const table = tableObject()!;
    const topLeft = table.getPointByOrigin("left", "top");

    // Keyboard arrows step an unfocused/focused numeric field and keep focus.
    const firstRow = input("#pp-table-row-1") as HTMLInputElement;
    const beforeArrow = firstRow.valueAsNumber;
    firstRow.focus();
    firstRow.dispatchEvent(new KeyboardEvent("keydown", { key: "ArrowUp", bubbles: true, cancelable: true }));
    await settle();
    expect(table.rowHeights[0] / 8).toBeCloseTo(beforeArrow + 1, 5);
    expect(document.activeElement).toBe(firstRow);
    firstRow.dispatchEvent(new KeyboardEvent("keydown", { key: "ArrowDown", bubbles: true, cancelable: true }));
    await settle();
    expect(table.rowHeights[0] / 8).toBeCloseTo(beforeArrow, 5);
    expect(document.activeElement).toBe(firstRow);

    const rowHeightInput = input("#pp-table-row-2") as HTMLInputElement;
    const originalHeight = parseFloat(rowHeightInput.value);
    changeValue(rowHeightInput, String(originalHeight + 2));
    await settle();
    expect(table.rowHeights[1]).toBeGreaterThan(originalHeight);
    expect(document.querySelector("#pp-table-row-2")).toBe(rowHeightInput);
    expect(table.getPointByOrigin("left", "top").x).toBeCloseTo(topLeft.x, 8);
    expect(table.getPointByOrigin("left", "top").y).toBeCloseTo(topLeft.y, 8);

    const colWidthInput = input("#pp-table-col-1") as HTMLInputElement;
    const originalWidth = parseFloat(colWidthInput.value);
    changeValue(colWidthInput, String(originalWidth + 3));
    await settle();
    expect(table.columnWidths[0]).toBeGreaterThan(originalWidth);

    const beforeInvalid = CanvasUtils.serializeCanvas(canvas);
    const rowInput = input("#pp-table-row-1") as HTMLInputElement;
    changeValue(rowInput, "0");
    await settle();
    expect(CanvasUtils.serializeCanvas(canvas)).toEqual(beforeInvalid);
    expect(rowInput.value).toBe(String(rowInput.value));
    expect(rowInput.valueAsNumber).toBeGreaterThan(0);

    const lineInput = input("#pp-table-line") as HTMLInputElement;
    changeValue(lineInput, "3.5");
    await settle();
    expect(table.strokeWidth).toBe(3.5);
    const beforeBadLine = CanvasUtils.serializeCanvas(canvas);
    changeValue(lineInput, "0");
    await settle();
    expect(CanvasUtils.serializeCanvas(canvas)).toEqual(beforeBadLine);
    expect(table.strokeWidth).toBe(3.5);
    expect(lineInput.value).toBe("3.5");

    const fontInput = input("#pp-table-fs") as HTMLInputElement;
    const tableFontSize = pixelsForPoints(18, 8);
    changeValue(fontInput, "18");
    await settle();
    expect(table.fontSize).toBe(tableFontSize);
    await click(document.querySelector<HTMLButtonElement>("#pp-table-fw"));
    expect(table.fontWeight).toBe("bold");
    await click(document.querySelector<HTMLButtonElement>("#pp-table-italic"));
    expect(table.fontStyle).toBe("italic");
    await click(document.querySelector<HTMLButtonElement>("#pp-table-underline"));
    expect(table.underline).toBe(true);
    await click(document.querySelector<HTMLButtonElement>('[data-table-align="center"]'));
    expect(table.textAlign).toBe("center");
    changeValue(input("#pp-table-fill") as HTMLSelectElement, "red");
    await settle();
    expect(table.fill).toBe("red");
    await click(document.querySelector<HTMLButtonElement>("#pp-table-ff"));
    await click(document.querySelector<HTMLButtonElement>('.font-tools [role=option][value="Arial"]'));
    await settle();
    expect(table.fontFamily).toBe("Arial");

    const styled = CanvasUtils.serializeCanvas(canvas);
    const node = styled.objects.find(object => object.type === "PaperTable") as unknown as Record<string, unknown>;
    expect(node).toMatchObject({
      strokeWidth: 3.5, fontSize: tableFontSize, fontWeight: "bold", fontStyle: "italic",
      underline: true, textAlign: "center", fill: "red", fontFamily: "Arial",
    });
    expect((node.rowHeights as number[])[1]).toBe(table.rowHeights[1]);
    expect((node.columnWidths as number[])[0]).toBe(table.columnWidths[0]);

    // Distort and move the table outside the paper; fit restores an
    // undistorted, centred table inside the printable area.
    table.set({ scaleX: 2.4, scaleY: 0.4, left: -80, top: 400 });
    table.setCoords();
    canvas.fire("object:modified", { target: table });
    await settle();
    const beforeFit = table.toObject();
    await click(document.querySelector<HTMLButtonElement>("#pp-table-fit"));
    const fitted = tableObject()!;
    expect(fitted.scaleX).toBeCloseTo(fitted.scaleY, 8);
    const bounds = canvas.getObjectCenterBounds(fitted);
    const rect = fitted.getBoundingRect();
    expect(rect.left).toBeGreaterThanOrEqual(bounds.startX - 0.01);
    expect(rect.top).toBeGreaterThanOrEqual(bounds.startY - 0.01);
    expect(rect.left + rect.width).toBeLessThanOrEqual(bounds.startX + bounds.width + 0.01);
    expect(rect.top + rect.height).toBeLessThanOrEqual(bounds.startY + bounds.height + 0.01);
    expect(fitted.getCenterPoint().x).toBeCloseTo(bounds.startX + bounds.width / 2, 5);
    expect(fitted.getCenterPoint().y).toBeCloseTo(bounds.startY + bounds.height / 2, 5);
    await click(undoButton());
    await vi.waitFor(() => expect(tableObject()!.scaleY).toBeCloseTo(beforeFit.scaleY, 8));
    expect(tableObject()!.left).toBeCloseTo(beforeFit.left, 8);
  });

  it("repeats line width steps while held and keeps the run as one undo entry", async () => {
    await click(toolButton("table"));
    const line = input("#pp-table-line") as HTMLInputElement;
    expect(line.value).toBe("2");
    const up = line.parentElement!.querySelector<HTMLButtonElement>('button[data-step="1"]')!;
    vi.spyOn(document, "elementFromPoint").mockReturnValue(up);
    up.dispatchEvent(new PointerEvent("pointerdown", { isPrimary: true, button: 0, pointerId: 7, bubbles: true }));
    await new Promise(resolve => setTimeout(resolve, 560));
    window.dispatchEvent(new PointerEvent("pointerup", { pointerId: 7 }));
    await settle();
    const held = tableObject()!.strokeWidth;
    expect(held).toBeGreaterThanOrEqual(3.5);
    expect(Number(line.value)).toBeGreaterThanOrEqual(3.5);
    // All repeated ticks coalesce into one history entry.
    await click(undoButton());
    await vi.waitFor(() => expect(tableObject()!.strokeWidth).toBe(2));
    expect(input("#pp-table-line").value).toBe("2");
    await click(redoButton());
    await vi.waitFor(() => expect(tableObject()!.strokeWidth).toBe(held));
    await click(undoButton());
    await vi.waitFor(() => expect(tableObject()!.strokeWidth).toBe(2));
  });

  it("scales the whole table through the geometry inputs and undoes/redoes fit exactly", async () => {
    await click(toolButton("table"));
    changeValue(input("#pp-table-line") as HTMLInputElement, "4");
    await settle();
    changeValue(input("#pp-width") as HTMLInputElement, "32");
    await settle();
    changeValue(input("#pp-height") as HTMLInputElement, "18");
    await settle();
    const scaled = tableObject()!;
    expect(scaled.scaleX).not.toBe(1);
    expect(scaled.scaleY).not.toBe(1);
    const scaledScaleX = scaled.scaleX;
    const scaledSnapshot = CanvasUtils.serializeCanvas(canvas);
    // The interaction's rendered extent is near 32×18 mm at 8 dpmm.
    expect(scaled.getScaledWidth()).toBeCloseTo(256, 0);
    expect(scaled.getScaledHeight()).toBeCloseTo(144, 0);

    await click(document.querySelector<HTMLButtonElement>("#pp-table-fit"));
    const fitted = tableObject()!;
    const fittedScaleX = fitted.scaleX;
    const fittedSnapshot = CanvasUtils.serializeCanvas(canvas);
    expect(fittedScaleX).not.toBeCloseTo(scaledScaleX, 6);
    const bounds = canvas.getObjectCenterBounds(fitted);
    const rect = fitted.getBoundingRect();
    expect(rect.left).toBeGreaterThanOrEqual(bounds.startX - 0.01);
    expect(rect.top).toBeGreaterThanOrEqual(bounds.startY - 0.01);
    expect(rect.left + rect.width).toBeLessThanOrEqual(bounds.startX + bounds.width + 0.01);
    expect(rect.top + rect.height).toBeLessThanOrEqual(bounds.startY + bounds.height + 0.01);

    await click(undoButton());
    await vi.waitFor(() => expect(tableObject()!.scaleX).toBeCloseTo(scaledScaleX, 8));
    expect(CanvasUtils.serializeCanvas(canvas)).toEqual(scaledSnapshot);
    await click(redoButton());
    await vi.waitFor(() => expect(tableObject()!.scaleX).toBeCloseTo(fittedScaleX, 8));
    expect(CanvasUtils.serializeCanvas(canvas)).toEqual(fittedSnapshot);

    // A reopened fitted table keeps its edited structure and stays editable.
    const reopened = JSON.parse(JSON.stringify(fittedSnapshot));
    await importTemplate(templateWith({ size: { width: 240, height: 96 } }, reopened.objects, { title: "Reopened fit" }), 2);
    expect(CanvasUtils.serializeCanvas(canvas)).toEqual(reopened);
    await doubleClickCell(1, 1);
    expect(cellDialog()).toBeTruthy();
    cellTextarea().value = "重开后编辑";
    cellTextarea().dispatchEvent(new Event("input", { bubbles: true }));
    await settle();
    await click(cellApply());
    expect(tableObject()!.cells[1][1]).toBe("重开后编辑");
  });

  it("fits circular, rounded and rectangular paper shapes with rotation, undo/redo and reopen", async () => {
    const cases = [
      { name: "rect", shape: "rect", width: 400, height: 240, angle: 0 },
      { name: "rounded", shape: "rounded_rect", width: 400, height: 240, angle: 0 },
      { name: "rounded rotated", shape: "rounded_rect", width: 400, height: 240, angle: 31 },
      { name: "circle", shape: "circle", width: 240, height: 240, angle: 0 },
      { name: "circle rotated", shape: "circle", width: 240, height: 240, angle: 27 },
      { name: "non-square circle", shape: "circle", width: 320, height: 240, angle: 0 },
    ] as const;

    for (const item of cases) {
      const label = { size: { width: item.width, height: item.height }, shape: item.shape };
      await importTemplate(templateWith(label, [], { title: `Fit ${item.name}` }), 0);
      await click(toolButton("table"));
      const table = tableObject()!;
      if (item.angle) {
        table.set({ angle: item.angle });
        table.setCoords();
        canvas.fire("object:modified", { target: table });
        await settle();
      }
      const beforeFit = CanvasUtils.serializeCanvas(canvas);
      await click(document.querySelector<HTMLButtonElement>("#pp-table-fit"));
      const fitted = tableObject()!;
      expect(fitted.angle, item.name).toBeCloseTo(item.angle, 6);
      expect(fitted.scaleX, item.name).toBeCloseTo(fitted.scaleY, 8);
      const corners = tableOuterCorners(fitted);
      const center = fitted.getCenterPoint();
      expect(center.x, item.name).toBeCloseTo(item.width / 2, 5);
      expect(center.y, item.name).toBeCloseTo(item.height / 2, 5);
      if (item.shape === "circle") {
        const radius = item.height / 2;
        const farthest = Math.max(...corners.map(point =>
          Math.hypot(point.x - item.width / 2, point.y - item.height / 2)));
        expect(farthest, `${item.name} inside`).toBeLessThanOrEqual(radius + 1e-6);
        expect(farthest, `${item.name} full`).toBeCloseTo(radius, 4);
      } else {
        const margins = corners.map(point => item.shape === "rounded_rect"
          ? roundedRectMargin(point, item.width, item.height, 10)
          : Math.min(point.x, item.width - point.x, point.y, item.height - point.y));
        expect(Math.min(...margins), `${item.name} margin`).toBeGreaterThanOrEqual(-1e-6);
        expect(Math.min(...margins), `${item.name} full`).toBeCloseTo(0, 4);
      }
      const fittedSnapshot = CanvasUtils.serializeCanvas(canvas);
      await click(undoButton());
      await vi.waitFor(() => expect(CanvasUtils.serializeCanvas(canvas), item.name).toEqual(beforeFit));
      await click(redoButton());
      await vi.waitFor(() => expect(CanvasUtils.serializeCanvas(canvas), item.name).toEqual(fittedSnapshot));

      if (item.name === "circle") {
        const reopened = JSON.parse(JSON.stringify(fittedSnapshot));
        await importTemplate(
          templateWith(label, reopened.objects, { title: "Reopened circle fit" }),
          reopened.objects.length,
        );
        expect(CanvasUtils.serializeCanvas(canvas)).toEqual(reopened);
        await doubleClickCell(2, 1);
        expect(cellDialog()!.dataset.row).toBe("3");
        expect(cellDialog()!.dataset.column).toBe("2");
        cellTextarea().value = "重开后单元格";
        cellTextarea().dispatchEvent(new Event("input", { bubbles: true }));
        await settle();
        await click(cellApply());
        expect(tableObject()!.cells[2][1]).toBe("重开后单元格");
      }
    }
  });

  it("fits a rotated table inside both the circle and the narrow portrait label, including line width", async () => {
    const cases = [
      { name: "portrait 203 rotated", width: 240, height: 400, angle: 90, line: 2 },
      { name: "portrait 300 rotated", width: 354, height: 591, angle: 90, line: 2 },
      { name: "portrait rotated thick line", width: 240, height: 400, angle: 90, line: 6 },
      { name: "portrait upright", width: 240, height: 400, angle: 0, line: 2 },
    ] as const;
    const scales = new Map<string, number>();
    for (const item of cases) {
      const label = { size: { width: item.width, height: item.height }, shape: "circle" };
      await importTemplate(templateWith(label, [], { title: `Portrait ${item.name}` }), 0);
      await click(toolButton("table"));
      if (item.line !== 2) {
        changeValue(input("#pp-table-line") as HTMLInputElement, String(item.line));
        await settle();
      }
      const table = tableObject()!;
      table.set({ angle: item.angle });
      table.setCoords();
      canvas.fire("object:modified", { target: table });
      await settle();
      const beforeFit = CanvasUtils.serializeCanvas(canvas);
      await click(document.querySelector<HTMLButtonElement>("#pp-table-fit"));
      const fitted = tableObject()!;
      expect(fitted.angle, item.name).toBeCloseTo(item.angle, 6);
      expect(fitted.scaleX, item.name).toBeCloseTo(fitted.scaleY, 8);
      expect(fitted.strokeWidth, item.name).toBe(item.line);
      scales.set(item.name, fitted.scaleX);
      // The painted circle radius stays height/2; fitting only adds the label
      // canvas as an intersection boundary.
      expect(canvas.getPaperFitShape(fitted), item.name).toEqual({
        kind: "circle",
        centerX: item.width / 2,
        centerY: item.height / 2,
        radius: item.height / 2,
        printable: { left: 0, top: 0, width: item.width, height: item.height },
      });
      const center = fitted.getCenterPoint();
      expect(center.x, item.name).toBeCloseTo(item.width / 2, 5);
      expect(center.y, item.name).toBeCloseTo(item.height / 2, 5);
      const corners = tableOuterCorners(fitted);
      const radius = item.height / 2;
      const canvasMargins = corners.map(point =>
        Math.min(point.x, item.width - point.x, point.y, item.height - point.y));
      const circleMargins = corners.map(point =>
        radius - Math.hypot(point.x - item.width / 2, point.y - item.height / 2));
      expect(Math.min(...canvasMargins), `${item.name} inside label`).toBeGreaterThanOrEqual(-1e-6);
      expect(Math.min(...circleMargins), `${item.name} inside circle`).toBeGreaterThanOrEqual(-1e-6);
      if (item.angle === 90) {
        // The table's local height becomes its horizontal span after the
        // quarter turn, so the narrow canvas sides bound the fit.
        const xs = corners.map(point => point.x);
        expect(Math.min(...xs), `${item.name} left edge`).toBeCloseTo(0, 4);
        expect(Math.max(...xs), `${item.name} right edge`).toBeCloseTo(item.width, 4);
        expect(Math.min(...circleMargins), `${item.name} circle slack`).toBeGreaterThan(0);
        // The outer line width reaches the label edge; the inner frame stops
        // exactly half a scaled stroke short of it.
        const strokeMargin = (fitted.strokeWidth / 2) * fitted.scaleY;
        const innerLeft = center.x - (fitted.height / 2) * fitted.scaleY;
        expect(innerLeft, `${item.name} line width`).toBeCloseTo(strokeMargin, 5);
      } else {
        expect(Math.min(...circleMargins), `${item.name} circle edge`).toBeCloseTo(0, 4);
        expect(Math.min(...canvasMargins), `${item.name} canvas slack`).toBeGreaterThan(0);
      }
      const fittedSnapshot = CanvasUtils.serializeCanvas(canvas);
      await click(undoButton());
      await vi.waitFor(() => expect(CanvasUtils.serializeCanvas(canvas), item.name).toEqual(beforeFit));
      await click(redoButton());
      await vi.waitFor(() => expect(CanvasUtils.serializeCanvas(canvas), item.name).toEqual(fittedSnapshot));
    }
    expect(scales.get("portrait rotated thick line")!).toBeLessThan(scales.get("portrait 203 rotated")!);
  });
});

describe("paper table round trips and failure protection", () => {
  it("keeps structure and continued editing through library save/reopen and JSON export/import", async () => {
    await click(toolButton("table"));
    await editCell(0, 1, "资产 A12");
    await editCell(1, 1, "Keep 原样");
    const table = tableObject()!;
    await click(document.querySelector<HTMLButtonElement>('[data-table-align="right"]'));
    changeValue(input("#pp-table-line") as HTMLInputElement, "3");
    await settle();
    const saved = CanvasUtils.serializeCanvas(canvas);

    const download = vi.spyOn(URL, "createObjectURL").mockReturnValue("blob:paper-table");
    vi.spyOn(HTMLAnchorElement.prototype, "click").mockImplementation(() => {});
    await click(topButton(activeTopbar().save));
    const nameInput = document.querySelector<HTMLInputElement>(".save-dialog input[type=text]")!;
    nameInput.value = "Asset nameplate";
    nameInput.dispatchEvent(new Event("input", { bubbles: true }));
    await click(document.querySelector<HTMLButtonElement>(".save-dialog .submit"));
    await vi.waitFor(() => expect(document.querySelector(".save-dialog")).toBeNull());
    await click(topButton(activeTopbar().library));
    await vi.waitFor(() => expect(document.querySelector(".dialog .card")).toBeTruthy());
    // Export JSON from the library and check the table structure is in it.
    await exportLibraryJson();
    const exported = ExportedLabelTemplateSchema.parse(
      JSON.parse(await (download.mock.lastCall![0] as Blob).text()),
    );
    expect(exported.canvas).toEqual(saved);
    const exportedNode = exported.canvas.objects.find(object => object.type === "PaperTable") as unknown as Record<string, unknown>;
    expect(exportedNode.cells).toEqual([["资产名称", "资产 A12"], ["型号规格", "Keep 原样"], ["资产编号", ""]]);
    expect(exportedNode.textAlign).toBe("right");
    expect(exportedNode.strokeWidth).toBe(3);
    expect(exported.label.dpmm).toBe(8);
    expect(exported.label.size).toEqual({ width: 400, height: 240 });
    await click(document.querySelector<HTMLButtonElement>(".dialog button[aria-label]"));

    // Open a different label and then reopen the saved card.
    const other = templateWith({ size: { width: 240, height: 96 } }, [{ type: "Circle", radius: 14 }], { title: "Other" });
    await importTemplate(other, 1);
    expect(tableObject()).toBeUndefined();
    await click(topButton(activeTopbar().library));
    const card = [...document.querySelectorAll<HTMLElement>(".dialog .card")]
      .find(element => element.textContent?.includes("Asset nameplate"))!;
    expect(card).toBeTruthy();
    await click(card.querySelector<HTMLButtonElement>("button.thumb"));
    const discardCard = document.querySelector<HTMLButtonElement>(".replace-dialog .replace-danger");
    if (discardCard) await click(discardCard);
    await vi.waitFor(() => expect(tableObject()).toBeTruthy());
    await settle();
    const reopened = tableObject()!;
    expect(reopened.cells).toEqual([["资产名称", "资产 A12"], ["型号规格", "Keep 原样"], ["资产编号", ""]]);
    expect(reopened.textAlign).toBe("right");
    expect(reopened.strokeWidth).toBe(3);
    expect(reopened.columnWidths).toHaveLength(2);
    expect(reopened.rowHeights).toHaveLength(3);

    // The reopened table can still be edited through the same cell dialog.
    await editCell(2, 1, "新编号");
    expect(tableObject()!.cells[2][1]).toBe("新编号");
    expect(tableObject()!.cells[1][1]).toBe("Keep 原样");

    // JSON round trip through the import entry also keeps the structure.
    const json = JSON.stringify(exported);
    vi.spyOn(FileUtils, "pickAndReadSingleTextFile").mockResolvedValueOnce(json);
    await click(topButton(activeTopbar().library));
    await click(buttonByText(activeLibrary().importLabel));
    const discardJson = document.querySelector<HTMLButtonElement>(".replace-dialog .replace-danger");
    if (discardJson) await click(discardJson);
    await vi.waitFor(() => expect(tableObject()!.cells[0][1]).toBe("资产 A12"));
    await settle();
    if (document.querySelector(".dialog")) await click(document.querySelector<HTMLButtonElement>(".dialog .x"));
    await editCell(0, 1, "导入后编辑");
    expect(tableObject()!.cells[0][1]).toBe("导入后编辑");
  });

  it("rejects a malformed table file, keeps the current label and its history editable", async () => {
    await click(toolButton("table"));
    await editCell(0, 1, "原稿");
    const before = CanvasUtils.serializeCanvas(canvas);
    const beforeUndo = undoButton().disabled;
    const beforeRedo = redoButton().disabled;
    const invalid = {
      title: "Broken table",
      label: { printDirection: "top", dpmm: 8, size: { width: 400, height: 240 } },
      canvas: {
        version: "7.4.0",
        objects: [{
          type: "PaperTable",
          cells: [["坏", "表"], ["缺列"]],
          columnWidths: [120, 120],
          rowHeights: [60, 60],
          width: 240,
          height: 120,
          fontFamily: "Noto Sans Variable",
          fontSize: 16,
          fontWeight: "normal",
          fontStyle: "normal",
          underline: false,
          textAlign: "left",
          lineHeight: 1.2,
          strokeWidth: 2,
          fill: "#000000",
          stroke: "#000000",
          left: 200,
          top: 120,
        }],
      },
    };

    vi.spyOn(FileUtils, "pickAndReadSingleTextFile").mockResolvedValueOnce(JSON.stringify(invalid));
    await click(topButton(activeTopbar().library));
    await click(buttonByText(activeLibrary().importLabel));
    await vi.waitFor(() => expect(document.querySelector(".dialog .error")).toBeTruthy());
    expect(document.querySelector(".dialog .error")!.textContent).toMatch(/纸面表格对象结构无效|表格对象结构无效/);
    expect(CanvasUtils.serializeCanvas(canvas)).toEqual(before);
    expect(undoButton().disabled).toBe(beforeUndo);
    expect(redoButton().disabled).toBe(beforeRedo);
    await click(document.querySelector<HTMLButtonElement>(".dialog .x"));

    // The original table is still editable after the rejected import.
    await editCell(1, 1, "仍可编辑");
    expect(tableObject()!.cells[1][1]).toBe("仍可编辑");
    expect(tableObject()!.cells[0][1]).toBe("原稿");
  });

  it("explains all malformed table reasons in Chinese and English while keeping the draft and history", async () => {
    await click(toolButton("table"));
    await editCell(0, 1, "原稿");
    const before = CanvasUtils.serializeCanvas(canvas);
    const beforeUndo = undoButton().disabled;
    const beforeRedo = redoButton().disabled;
    const base = JSON.parse(JSON.stringify(templateWith({}, before.objects, { title: "Broken table" })));
    const tableIndex = base.canvas.objects.findIndex((object: { type?: string }) => object.type === "PaperTable");
    expect(tableIndex).toBeGreaterThanOrEqual(0);

    const cases = [
      {
        field: "cells",
        value: [["x", "y"], ["wrong"], ["x", "y"]],
        zh: [/第 2 行/, /1 个单元格/, /应为 2 个/],
        en: /row 2 has 1 cell, expected 2/,
      },
      {
        field: "rowHeights",
        value: [30, 0, 30],
        zh: [/第 2 行/, /行高/, /有限正数/],
        en: /row 2 height must be a finite positive number/,
      },
      {
        field: "columnWidths",
        value: [60],
        zh: [/列宽必须包含 2 个正数/, /当前为 1 个/],
        en: /columnWidths must contain 2 positive numbers \(found 1\)/,
      },
      {
        field: "cells",
        value: [["a".repeat(4097), ""], ["", ""], ["", ""]],
        zh: [/第 1 行第 1 列/, /4097 个字符/, /4096 个字符上限/],
        en: /cell 1,1 exceeds 4096 characters \(found 4097\)/,
      },
      {
        field: "merges",
        value: [
          { row: 0, column: 0, rowSpan: 2, columnSpan: 1 },
          { row: 1, column: 0, rowSpan: 2, columnSpan: 1 },
        ],
        zh: [/第 2 个合并区域/, /重叠/],
        en: /merge 2 overlaps another merged cell/,
      },
      {
        field: "merges",
        value: [{ row: 0, column: 0, rowSpan: 1, columnSpan: 1 }],
        zh: [/第 1 个合并区域/, /至少两个单元格/],
        en: /merge 1 must span at least two cells/,
      },
      {
        field: "merges",
        value: [{ row: 2, column: 1, rowSpan: 2, columnSpan: 1 }],
        zh: [/第 1 个合并区域/, /超出表格的行列范围/],
        en: /merge 1 is outside the table grid/,
      },
      {
        field: "merges",
        value: [{ row: 0, column: 0, rowSpan: 2, columnSpan: 2 }],
        zh: [/第 1 行第 2 列/, /必须保持为空/],
        en: /covered cell 1,2 inside a merged cell must be empty/,
      },
      {
        field: "merges",
        value: "bad",
        zh: [/合并单元格数据必须是数组/],
        en: /merges must be an array/,
      },
    ] as const;

    for (const locale of ["zh_cn", "en"] as const) {
      localStorage.setItem("locale", locale === "en" ? "en" : "zh_cn");
      window.dispatchEvent(new StorageEvent("storage", {
        key: "locale", newValue: locale === "en" ? "en" : "zh_cn",
      }));
      await settle();
      for (const item of cases) {
        const malformed = JSON.parse(JSON.stringify(base));
        malformed.canvas.objects[tableIndex][item.field] = item.value;
        vi.spyOn(FileUtils, "pickAndReadSingleTextFile").mockResolvedValueOnce(JSON.stringify(malformed));
        await click(topButton(activeTopbar().library));
        await click(buttonByText(activeLibrary().importLabel));
        await vi.waitFor(() => expect(document.querySelector(".dialog .error")).toBeTruthy());
        const [message, raw] = document.querySelector(".dialog .error")!.textContent!
          .split(/原始诊断：|Original diagnostic: /);
        if (locale === "zh_cn") {
          expect(message, JSON.stringify(message)).not.toMatch(/[a-zA-Z]{3,}/);
          expect(message).toContain("纸面表格对象结构无效");
          for (const pattern of item.zh) expect(message).toMatch(pattern);
        } else {
          expect(message).toContain("The label file is invalid");
          expect(message).toContain("a paper table object has invalid structure");
          expect(message).toMatch(item.en);
        }
        expect(raw).toContain("Invalid or unsupported Fabric object");
        expect(raw).toContain(`canvas.objects[${tableIndex}]`);
        expect(CanvasUtils.serializeCanvas(canvas)).toEqual(before);
        expect(undoButton().disabled).toBe(beforeUndo);
        expect(redoButton().disabled).toBe(beforeRedo);
        await click(document.querySelector<HTMLButtonElement>(".dialog .x"));
      }
    }

    // History still contains the edit made before the rejected imports.
    await click(undoButton());
    await vi.waitFor(() => expect(tableObject()!.cells[0][1]).toBe(""));
    await click(redoButton());
    await vi.waitFor(() => expect(tableObject()!.cells[0][1]).toBe("原稿"));
    expect(CanvasUtils.serializeCanvas(canvas)).toEqual(before);
  });

  it("keeps old documents without tables unchanged and opens them normally", async () => {
    const old = templateWith({ size: { width: 240, height: 96 } }, [], { title: "Old draft" });
    await importTemplate(old, 0);
    await click(toolButton("rect"));
    const before = CanvasUtils.serializeCanvas(canvas);
    expect(before.objects).toHaveLength(1);
    expect(before.objects[0].type).toBe("Rect");
    expect(tableObject()).toBeUndefined();
    // Saving/reopening through JSON still works with no table metadata added.
    const json = JSON.stringify(templateWith({ size: { width: 240, height: 96 } }, before.objects, { title: "Old draft" }));
    vi.spyOn(FileUtils, "pickAndReadSingleTextFile").mockResolvedValueOnce(json);
    await click(topButton(activeTopbar().library));
    await click(buttonByText(activeLibrary().importLabel));
    const discard = document.querySelector<HTMLButtonElement>(".replace-dialog .replace-danger");
    if (discard) await click(discard);
    await vi.waitFor(() => expect(canvas.getObjects()).toHaveLength(1));
    await settle();
    expect(tableObject()).toBeUndefined();
    const after = CanvasUtils.serializeCanvas(canvas);
    expect(after.objects[0].type).toBe("Rect");
    expect(JSON.stringify(after)).not.toContain("PaperTable");
  });

  it("keeps 50×30 mm asset nameplates at 203 and 300 dpi editable with proportional layout", async () => {
    const nameplate203 = templateWith(
      { size: { width: 400, height: 240 }, dpmm: 8 },
      [],
      { title: "50x30 203" },
    );
    await importTemplate(nameplate203, 0);
    await click(toolButton("table"));
    await editCell(0, 0, "资产名称");
    await editCell(0, 1, "Asset A12");
    await editCell(1, 0, "型号规格");
    await editCell(1, 1, "Model X-100");
    await editCell(2, 0, "资产编号");
    await editCell(2, 1, "ZC-001");
    const table203 = tableObject()!;
    const ratio203 = table203.width / 400;
    expect(ratio203).toBeCloseTo(0.8, 5);
    const export203 = FileUtils.makeExportedLabel(canvas, {
      printDirection: "top", dpmm: 8, size: { width: 400, height: 240 },
    }, false);
    const exported203 = ExportedLabelTemplateSchema.parse(export203);
    const node203 = exported203.canvas.objects.find(object => object.type === "PaperTable") as unknown as Record<string, unknown>;
    expect(node203.cells).toEqual([
      ["资产名称", "Asset A12"], ["型号规格", "Model X-100"], ["资产编号", "ZC-001"],
    ]);

    const nameplate300 = templateWith(
      { size: { width: 591, height: 354 }, dpmm: 11.81 },
      [],
      { title: "50x30 300" },
    );
    await importTemplate(nameplate300, 0);
    await click(toolButton("table"));
    await editCell(0, 0, "资产名称");
    await editCell(0, 1, "Asset A12");
    await editCell(1, 0, "型号规格");
    await editCell(1, 1, "Model X-100");
    await editCell(2, 0, "资产编号");
    await editCell(2, 1, "ZC-001");
    const table300 = tableObject()!;
    const ratio300 = table300.width / 591;
    expect(ratio300).toBeCloseTo(ratio203, 5);
    // Physical type size stays close between the two resolutions.
    expect(table300.fontSize / 11.81).toBeCloseTo(table203.fontSize / 8, 0);
    const export300 = FileUtils.makeExportedLabel(canvas, {
      printDirection: "top", dpmm: 11.81, size: { width: 591, height: 354 },
    }, false);
    const exported300 = ExportedLabelTemplateSchema.parse(export300);
    const node300 = exported300.canvas.objects.find(object => object.type === "PaperTable") as unknown as Record<string, unknown>;
    expect(node300.cells).toEqual(node203.cells);
    // Structure remains editable after both exports were made.
    await editCell(2, 1, "ZC-002");
    expect(tableObject()!.cells[2][1]).toBe("ZC-002");
  });

  it("shows detailed bilingual table reasons on startup when the stored default template is malformed", async () => {
    const malformed = {
      title: "Broken default",
      label: { printDirection: "top", dpmm: 8, size: { width: 400, height: 240 } },
      canvas: {
        version: "7.4.0",
        objects: [{ type: "PaperTable", cells: [["a", "b"], ["wrong"]] }],
      },
    };
    await unmount(app);
    localStorage.setItem("default_template", JSON.stringify(malformed));
    app = mount(App, { target: document.body });
    flushSync();
    await settle();
    await vi.waitFor(() => expect(document.querySelector(".startup-notice-reason")).toBeTruthy());
    const notice = () => document.querySelector(".startup-notice-reason")!.textContent!;
    expect(notice()).toContain("无法加载默认模板");
    expect(notice()).toContain("纸面表格对象结构无效");
    expect(notice()).toContain("第 2 行有 1 个单元格，应为 2 个");
    expect(notice()).toContain("原始校验信息");
    expect(notice()).toContain("Invalid or unsupported Fabric object");

    localStorage.setItem("locale", "en");
    window.dispatchEvent(new StorageEvent("storage", { key: "locale", newValue: "en" }));
    await settle();
    expect(notice()).toContain("The default template could not be loaded");
    expect(notice()).toContain("a paper table object has invalid structure (row 2 has 1 cell, expected 2)");
    expect(notice()).toContain("Original validation");
    expect(notice()).toContain("Invalid or unsupported Fabric object");
  });

  it("explains malformed merged geometry in both languages on startup", async () => {
    const malformed = {
      title: "Broken merge default",
      label: { printDirection: "top", dpmm: 8, size: { width: 400, height: 240 } },
      canvas: {
        version: "7.4.0",
        objects: [{
          type: "PaperTable",
          cells: [["a", "b"], ["", ""], ["c", "d"]],
          columnWidths: [80, 80],
          rowHeights: [30, 30, 30],
          merges: [{ row: 0, column: 0, rowSpan: 2, columnSpan: 2 }],
        }],
      },
    };
    await unmount(app);
    localStorage.setItem("default_template", JSON.stringify(malformed));
    app = mount(App, { target: document.body });
    flushSync();
    await settle();
    await vi.waitFor(() => expect(document.querySelector(".startup-notice-reason")).toBeTruthy());
    const notice = () => document.querySelector(".startup-notice-reason")!.textContent!;
    expect(notice()).toContain("纸面表格对象结构无效");
    expect(notice()).toContain("第 1 行第 2 列位于合并区域内部，必须保持为空");
    expect(notice()).toContain("Invalid or unsupported Fabric object");
    localStorage.setItem("locale", "en");
    window.dispatchEvent(new StorageEvent("storage", { key: "locale", newValue: "en" }));
    await settle();
    expect(notice()).toContain("a paper table object has invalid structure");
    expect(notice()).toContain("covered cell 1,2 inside a merged cell must be empty");
    expect(notice()).toContain("Original validation");
  });
});


describe("paper table rows, columns and merge integration", () => {
  const selectMode = (kind: string) =>
    document.querySelector<HTMLButtonElement>(`[data-table-select-mode="${kind}"]`)!;
  const actionButton = (action: string) =>
    document.querySelector<HTMLButtonElement>(`[data-paper-table-arrange] [data-table-action="${action}"]`)!;
  const tableMenuRoot = () => document.querySelector<HTMLElement>("[data-table-menu]");
  const tableMenuAction = (action: string) =>
    document.querySelector<HTMLButtonElement>(`[data-table-menu] [data-table-action="${action}"]`)!;
  const confirmDialog = () => document.querySelector<HTMLElement>("[data-table-confirm-dialog]");
  const confirmApply = () => document.querySelector<HTMLButtonElement>(".table-confirm-apply")!;
  const confirmCancel = () => document.querySelector<HTMLButtonElement>(".table-confirm-cancel")!;
  const selectionSummary = () => document.querySelector("[data-table-selection-summary]")!.textContent!.trim();
  const changeSelect = async (selector: string, value: string) => {
    const element = input(selector) as HTMLSelectElement;
    changeValue(element, value);
    await settle();
  };

  it("builds 4×3, merges the first column with confirmation, splits and undoes each step", async () => {
    await click(toolButton("table"));
    let table = tableObject()!;
    expect(table.rowCount).toBe(3);
    expect(table.columnCount).toBe(2);
    expect(selectionSummary()).toBe(paperTableText.zh_cn.selectionAllSummary(3, 2));

    // Whole-table selection: inserts append below the last row and right of
    // the last column, copying the reference row/column size.
    const beforeWidths = [...table.columnWidths];
    const beforeHeights = [...table.rowHeights];
    await click(actionButton("insert-row-below"));
    table = tableObject()!;
    expect(table.rowCount).toBe(4);
    expect(table.rowHeights[3]).toBeCloseTo(beforeHeights[2], 8);
    await click(actionButton("insert-column-right"));
    table = tableObject()!;
    expect(table.columnCount).toBe(3);
    expect(table.columnWidths[2]).toBeCloseTo(beforeWidths[1], 8);

    await editCell(0, 1, "Asset A12");
    await editCell(1, 1, "Model X-100");
    await editCell(2, 1, "ZC-001");
    await editCell(3, 0, "部门");
    expect(tableObject()!.cells).toEqual([
      ["资产名称", "Asset A12", ""],
      ["型号规格", "Model X-100", ""],
      ["资产编号", "ZC-001", ""],
      ["部门", "", ""],
    ]);

    await click(selectMode("cells"));
    expect(selectionSummary()).toBe(paperTableText.zh_cn.selectionCellsSummary(1, 1, 1, 1));
    await changeSelect("#pp-table-sel-row-end", "4");
    await changeSelect("#pp-table-sel-col-end", "1");
    expect(selectionSummary()).toBe(paperTableText.zh_cn.selectionCellsSummary(1, 1, 4, 1));

    const beforeMerge = CanvasUtils.serializeCanvas(canvas);
    const undoBefore = undoButton().disabled;
    const redoBefore = redoButton().disabled;
    const mergeButton = actionButton("merge-cells");
    await click(mergeButton);
    expect(confirmDialog()).toBeTruthy();
    expect(confirmDialog()!.dataset.tableConfirmKind).toBe("merge");
    expect(confirmDialog()!.querySelector("#table-confirm-title")!.textContent)
      .toBe(paperTableText.zh_cn.mergeConfirmTitle);
    expect(confirmDialog()!.querySelector("#table-confirm-message")!.textContent)
      .toContain("4");
    const items = [...confirmDialog()!.querySelectorAll(".items li")].map(element => element.textContent);
    expect(items).toHaveLength(4);
    expect(items.join("|")).toContain("资产名称");
    expect(items.join("|")).toContain("部门");
    expect(document.querySelector(".main")!.hasAttribute("inert")).toBe(true);
    expect(document.activeElement).toBe(confirmCancel());
    // Covered editor shortcuts cannot act while the confirmation is open.
    window.dispatchEvent(new KeyboardEvent("keydown", { key: "Delete", bubbles: true, cancelable: true }));
    await settle();
    expect(CanvasUtils.serializeCanvas(canvas)).toEqual(beforeMerge);

    // Cancel leaves the table, history and focus unchanged.
    await click(confirmCancel());
    expect(confirmDialog()).toBeNull();
    expect(CanvasUtils.serializeCanvas(canvas)).toEqual(beforeMerge);
    expect(undoButton().disabled).toBe(undoBefore);
    expect(redoButton().disabled).toBe(redoBefore);
    expect(document.activeElement).toBe(mergeButton);
    expect(document.querySelector(".main")!.hasAttribute("inert")).toBe(false);

    // Confirming combines all four first-column texts in reading order.
    await click(mergeButton);
    await click(confirmApply());
    expect(confirmDialog()).toBeNull();
    table = tableObject()!;
    expect(table.merges).toEqual([{ row: 0, column: 0, rowSpan: 4, columnSpan: 1 }]);
    expect(table.cells[0][0]).toBe("资产名称\n型号规格\n资产编号\n部门");
    expect(table.cells[1][0]).toBe("");
    expect(table.cells[2][0]).toBe("");
    expect(table.cells[3][0]).toBe("");
    expect(table.cells[0][1]).toBe("Asset A12");
    expect(document.activeElement).toBe(mergeButton);
    const mergedSnapshot = CanvasUtils.serializeCanvas(canvas);
    const mergedNode = mergedSnapshot.objects.find(object => object.type === "PaperTable") as unknown as Record<string, unknown>;
    expect(mergedNode.merges).toEqual([{ row: 0, column: 0, rowSpan: 4, columnSpan: 1 }]);
    expect(JSON.stringify(mergedSnapshot)).not.toMatch(/selection|columnHeader|rowHeader|tableOverlay|activeCell/);

    // Double-clicking any covered cell resolves to the merged anchor.
    await doubleClickCell(2, 0);
    expect(cellDialog()!.dataset.row).toBe("1");
    expect(cellDialog()!.dataset.column).toBe("1");
    expect(cellTextarea().value).toBe("资产名称\n型号规格\n资产编号\n部门");
    await click(cellCancel());
    expect(CanvasUtils.serializeCanvas(canvas)).toEqual(mergedSnapshot);

    // Keyboard/property targeting of a covered row/column resolves to the
    // same anchor; cancelling leaves covered cells empty and structure valid.
    changeValue(input("#pp-table-cell-row") as HTMLSelectElement, "3");
    await settle();
    changeValue(input("#pp-table-cell-column") as HTMLSelectElement, "1");
    await settle();
    await click(document.querySelector<HTMLButtonElement>("#pp-table-edit-cell"));
    expect(cellDialog()!.dataset.row).toBe("1");
    expect(cellDialog()!.dataset.column).toBe("1");
    expect(cellTextarea().value).toBe("资产名称\n型号规格\n资产编号\n部门");
    await click(cellCancel());
    expect(CanvasUtils.serializeCanvas(canvas)).toEqual(mergedSnapshot);

    // Splitting keeps the anchor text, restores separate empty cells and is
    // one undoable step.
    await click(actionButton("split-cells"));
    table = tableObject()!;
    expect(table.merges).toEqual([]);
    expect(table.cells[0][0]).toBe("资产名称\n型号规格\n资产编号\n部门");
    expect(table.cells[1][0]).toBe("");
    const splitSnapshot = CanvasUtils.serializeCanvas(canvas);
    expect("merges" in (
      splitSnapshot.objects.find(object => object.type === "PaperTable") as unknown as Record<string, unknown>
    )).toBe(false);
    await click(undoButton());
    await vi.waitFor(() => expect(tableObject()!.merges).toEqual([{ row: 0, column: 0, rowSpan: 4, columnSpan: 1 }]));
    expect(tableObject()!.cells[0][0]).toBe("资产名称\n型号规格\n资产编号\n部门");
    await click(redoButton());
    await vi.waitFor(() => expect(CanvasUtils.serializeCanvas(canvas)).toEqual(splitSnapshot));
    // Undoing the split and merge returns the four original texts.
    await click(undoButton());
    await vi.waitFor(() => expect(tableObject()!.merges).toEqual([{ row: 0, column: 0, rowSpan: 4, columnSpan: 1 }]));
    await click(undoButton());
    await vi.waitFor(() => expect(tableObject()!.merges).toEqual([]));
    table = tableObject()!;
    expect(table.cells[0][0]).toBe("资产名称");
    expect(table.cells[1][0]).toBe("型号规格");
    expect(table.cells[2][0]).toBe("资产编号");
    expect(table.cells[3][0]).toBe("部门");
    await click(redoButton());
    await vi.waitFor(() => expect(tableObject()!.merges).toEqual([{ row: 0, column: 0, rowSpan: 4, columnSpan: 1 }]));
  });

  it("inserts and deletes through a merge, protects content, rejects overlap/last row/col and respects locking", async () => {
    await click(toolButton("table"));
    await click(actionButton("insert-row-below"));
    for (const [row, column, value] of [
      [0, 1, "Asset A12"], [1, 1, "Model X-100"], [2, 1, "ZC-001"], [3, 1, "Dept"],
    ] as const) await editCell(row, column, value);
    await editCell(3, 0, "部门");
    await click(selectMode("cells"));
    await changeSelect("#pp-table-sel-row-end", "4");
    await changeSelect("#pp-table-sel-col-end", "1");
    await click(actionButton("merge-cells"));
    await click(confirmApply());
    let table = tableObject()!;
    expect(table.merges).toEqual([{ row: 0, column: 0, rowSpan: 4, columnSpan: 1 }]);
    expect(table.cells[0][0]).toBe("资产名称\n型号规格\n资产编号\n部门");

    // Insert a row strictly inside the merged column: the merge expands so
    // the new grid row cannot split the region into invalid geometry.
    await click(selectMode("rows"));
    await changeSelect("#pp-table-sel-row-start", "2");
    await changeSelect("#pp-table-sel-row-end", "2");
    expect(selectionSummary()).toBe(paperTableText.zh_cn.selectionRowsSummary(2, 2, 2));
    await click(actionButton("insert-row-above"));
    table = tableObject()!;
    expect(table.rowCount).toBe(5);
    expect(table.merges).toEqual([{ row: 0, column: 0, rowSpan: 5, columnSpan: 1 }]);
    expect(table.cells[1]).toEqual(["", ""]);
    const insertedSnapshot = CanvasUtils.serializeCanvas(canvas);
    expect(paperTableText.zh_cn.selectionRowsSummary(2, 2, 2)).toBe(selectionSummary());
    await click(undoButton());
    await vi.waitFor(() => expect(tableObject()!.rowCount).toBe(4));
    expect(tableObject()!.merges).toEqual([{ row: 0, column: 0, rowSpan: 4, columnSpan: 1 }]);
    await click(redoButton());
    await vi.waitFor(() => expect(CanvasUtils.serializeCanvas(canvas)).toEqual(insertedSnapshot));
    await click(undoButton());
    await vi.waitFor(() => expect(tableObject()!.rowCount).toBe(4));

    // Deleting a row through the merge asks before removing its non-empty
    // second-column cell; the surviving merge keeps its anchor text.
    await click(selectMode("rows"));
    await changeSelect("#pp-table-sel-row-start", "2");
    await changeSelect("#pp-table-sel-row-end", "2");
    const beforeDelete = CanvasUtils.serializeCanvas(canvas);
    const deleteRowButton = actionButton("delete-rows");
    await click(deleteRowButton);
    expect(confirmDialog()).toBeTruthy();
    expect(confirmDialog()!.dataset.tableConfirmKind).toBe("delete-rows");
    expect(confirmDialog()!.querySelector("#table-confirm-message")!.textContent).toContain("1");
    expect(confirmDialog()!.querySelector(".items")!.textContent).toContain("Model X-100");
    await click(confirmCancel());
    expect(CanvasUtils.serializeCanvas(canvas)).toEqual(beforeDelete);
    await click(deleteRowButton);
    await click(confirmApply());
    table = tableObject()!;
    expect(table.rowCount).toBe(3);
    expect(table.merges).toEqual([{ row: 0, column: 0, rowSpan: 3, columnSpan: 1 }]);
    expect(table.cells[0][0]).toBe("资产名称\n型号规格\n资产编号\n部门");
    expect(table.cells[0][1]).toBe("Asset A12");
    expect(table.cells[1][1]).toBe("ZC-001");
    expect(table.cells[2][1]).toBe("Dept");
    expect(table.cells.flat()).not.toContain("Model X-100");
    await click(undoButton());
    await vi.waitFor(() => expect(tableObject()!.rowCount).toBe(4));
    expect(tableObject()!.merges).toEqual([{ row: 0, column: 0, rowSpan: 4, columnSpan: 1 }]);
    expect(tableObject()!.cells[1][1]).toBe("Model X-100");
    await click(redoButton());
    await vi.waitFor(() => expect(tableObject()!.rowCount).toBe(3));
    await click(undoButton());
    await vi.waitFor(() => expect(tableObject()!.rowCount).toBe(4));

    // Column deletion through the same merge also confirms lost text.
    await click(selectMode("columns"));
    await changeSelect("#pp-table-sel-col-start", "2");
    await changeSelect("#pp-table-sel-col-end", "2");
    const deleteColButton = actionButton("delete-columns");
    await click(deleteColButton);
    expect(confirmDialog()!.dataset.tableConfirmKind).toBe("delete-cols");
    expect(confirmDialog()!.querySelector("#table-confirm-message")!.textContent).toContain("4");
    await click(confirmCancel());
    await click(deleteColButton);
    await click(confirmApply());
    table = tableObject()!;
    expect(table.columnCount).toBe(1);
    expect(table.columnWidths).toHaveLength(1);
    expect(table.merges).toEqual([{ row: 0, column: 0, rowSpan: 4, columnSpan: 1 }]);
    expect(table.cells[0][0]).toBe("资产名称\n型号规格\n资产编号\n部门");
    expect(table.cells.flat().filter(Boolean)).toEqual(["资产名称\n型号规格\n资产编号\n部门"]);
    await click(undoButton());
    await vi.waitFor(() => expect(tableObject()!.columnCount).toBe(2));

    // Partial overlap with an existing merge is rejected with a bilingual
    // error dialog and leaves the document/history untouched.
    await click(selectMode("cells"));
    await changeSelect("#pp-table-sel-row-start", "2");
    await changeSelect("#pp-table-sel-row-end", "3");
    await changeSelect("#pp-table-sel-col-start", "1");
    await changeSelect("#pp-table-sel-col-end", "2");
    const beforeOverlap = CanvasUtils.serializeCanvas(canvas);
    const undoBeforeOverlap = undoButton().disabled;
    await click(actionButton("merge-cells"));
    expect(confirmDialog()).toBeTruthy();
    expect(confirmDialog()!.dataset.tableConfirmKind).toBe("error");
    expect(confirmDialog()!.querySelector("#table-confirm-message")!.textContent)
      .toBe(paperTableOperationReasonText({ code: "merge-partial-overlap" }, "zh-CN"));
    expect(CanvasUtils.serializeCanvas(canvas)).toEqual(beforeOverlap);
    expect(undoButton().disabled).toBe(undoBeforeOverlap);
    localStorage.setItem("locale", "en");
    window.dispatchEvent(new StorageEvent("storage", { key: "locale", newValue: "en" }));
    await settle();
    expect(confirmDialog()!.querySelector("#table-confirm-message")!.textContent)
      .toContain("partly overlaps");
    await click(confirmCancel());
    expect(confirmDialog()).toBeNull();
    localStorage.setItem("locale", "zh_cn");
    window.dispatchEvent(new StorageEvent("storage", { key: "locale", newValue: "zh_cn" }));
    await settle();

    // Delete-all-last-row and last-column are refused with explicit reasons.
    await click(selectMode("rows"));
    await changeSelect("#pp-table-sel-row-start", "1");
    await changeSelect("#pp-table-sel-row-end", "4");
    await click(actionButton("delete-rows"));
    expect(confirmDialog()!.dataset.tableConfirmKind).toBe("error");
    expect(confirmDialog()!.querySelector("#table-confirm-message")!.textContent)
      .toBe(paperTableOperationReasonText({ code: "last-row" }, "zh-CN"));
    await click(confirmCancel());
    await click(selectMode("columns"));
    await changeSelect("#pp-table-sel-col-start", "1");
    await changeSelect("#pp-table-sel-col-end", "2");
    await click(actionButton("delete-columns"));
    expect(confirmDialog()!.querySelector("#table-confirm-message")!.textContent)
      .toBe(paperTableOperationReasonText({ code: "last-column" }, "zh-CN"));
    await click(confirmCancel());
    expect(CanvasUtils.serializeCanvas(canvas)).toEqual(beforeOverlap);
    expect(tableObject()!.rowCount).toBe(4);
    expect(tableObject()!.columnCount).toBe(2);

    // Locked tables disable every arrange control and reject operations.
    setObjectLocked(tableObject()!, true);
    canvas.fire("object:modified", { target: tableObject()! });
    await settle();
    const lockedSnapshot = CanvasUtils.serializeCanvas(canvas);
    for (const action of [
      "insert-row-above", "insert-row-below", "insert-column-left", "insert-column-right",
      "delete-rows", "delete-columns", "merge-cells", "split-cells",
    ]) {
      expect(actionButton(action).disabled, action).toBe(true);
    }
    for (const kind of ["all", "rows", "columns", "cells"]) {
      expect(selectMode(kind).disabled, kind).toBe(true);
    }
    expect(CanvasUtils.serializeCanvas(canvas)).toEqual(lockedSnapshot);
    expect(tableObject()!.cells[0][0]).toBe("资产名称\n型号规格\n资产编号\n部门");
  });

  const mockCanvasRect = () => {
    vi.spyOn(canvas.upperCanvasEl, "getBoundingClientRect").mockReturnValue({
      left: 0, top: 0, right: canvas.width, bottom: canvas.height,
      width: canvas.width, height: canvas.height, x: 0, y: 0, toJSON: () => ({}),
    } as DOMRect);
  };
  const clientForScene = (scene: fabric.Point) => {
    const viewport = fabric.util.transformPoint(scene, canvas.viewportTransform);
    return { clientX: viewport.x, clientY: viewport.y };
  };
  const localClient = (table: PaperTable, x: number, y: number) =>
    clientForScene(fabric.util.transformPoint(new fabric.Point(x, y), table.calcTransformMatrix()));
  const cellClient = (table: PaperTable, row: number, column: number) => {
    const bounds = table.cellRegionBounds(row, column)!;
    return localClient(table, bounds.left + bounds.width / 2, bounds.top + bounds.height / 2);
  };
  const headerClient = (
    table: PaperTable,
    kind: "corner" | "row-header" | "column-header",
    index = 0,
  ) => {
    const header = paperTableHeaderLocalSize(table, canvas.getVirtualZoom());
    const left = -table.width / 2;
    const top = -table.height / 2;
    if (kind === "corner") return localClient(table, left - header / 2, top - header / 2);
    if (kind === "row-header") {
      let y = top;
      for (let row = 0; row < index; row++) y += table.rowHeights[row];
      return localClient(table, left - header / 2, y + table.rowHeights[index] / 2);
    }
    let x = left;
    for (let column = 0; column < index; column++) x += table.columnWidths[column];
    return localClient(table, x + table.columnWidths[index] / 2, top - header / 2);
  };
  const rightClick = async (client: { clientX: number; clientY: number }) => {
    canvas.upperCanvasEl.dispatchEvent(new MouseEvent("contextmenu", {
      clientX: client.clientX, clientY: client.clientY,
      button: 2, bubbles: true, cancelable: true,
    }));
    await settle();
  };
  const pointerDown = (client: { clientX: number; clientY: number }, pointerId = 11) => {
    canvas.upperCanvasEl.dispatchEvent(new PointerEvent("pointerdown", {
      clientX: client.clientX, clientY: client.clientY,
      button: 0, buttons: 1, pointerId, bubbles: true, cancelable: true,
    }));
  };
  const pointerMove = (client: { clientX: number; clientY: number }, pointerId = 11) => {
    window.dispatchEvent(new PointerEvent("pointermove", {
      clientX: client.clientX, clientY: client.clientY,
      button: 0, buttons: 1, pointerId, bubbles: true, cancelable: true,
    }));
  };
  const pointerUp = (client: { clientX: number; clientY: number }, pointerId = 11) => {
    window.dispatchEvent(new PointerEvent("pointerup", {
      clientX: client.clientX, clientY: client.clientY,
      button: 0, buttons: 0, pointerId, bubbles: true, cancelable: true,
    }));
  };

  it.each([
    ["horizontal", "column-header", "insert-column-left", "左侧插入列", false],
    ["vertical", "row-header", "insert-row-above", "上方插入行", true],
    ["half", "row-header", "insert-row-above", "上方插入行", false],
    ["cw", "row-header", "insert-row-above", "左侧插入行", true],
    ["ccw", "column-header", "insert-column-left", "上方插入列", false],
  ] as const)("uses the displayed side after %s for panel and canvas actions", async (transform, header, action, label, panel) => {
    await click(toolButton("table"));
    mockCanvasRect();
    const mirror = transform === "horizontal" || transform === "vertical";
    await click(document.querySelector<HTMLButtonElement>(`[data-edit="${mirror ? "mirror" : "rotate"}"]`));
    await click(document.querySelector<HTMLButtonElement>(`[data-transform="${transform}"]`));
    const table = tableObject()!;
    const initial = table.tableModel();
    await rightClick(headerClient(table, header));
    expect(tableMenuAction(action).textContent!.trim()).toBe(label);
    expect(actionButton(action).textContent!.trim()).toBe(label);
    if (panel) {
      tableMenuRoot()!.dispatchEvent(new KeyboardEvent("keydown", { key: "Escape", bubbles: true }));
      await settle();
    }
    await click(panel ? actionButton(action) : tableMenuAction(action));
    const inserted = tableObject()!;
    expect(inserted.cells[0][0]).toBe(initial.cells[0][0]);
    if (header === "column-header") {
      expect(inserted.cells).toEqual(initial.cells.map(row => [row[0], "", row[1]]));
    } else {
      expect(inserted.cells).toEqual([initial.cells[0], ["", ""], ...initial.cells.slice(1)]);
    }
    await click(undoButton());
    await vi.waitFor(() => expect(tableObject()!.tableModel()).toEqual(initial));
  });

  it.each([0.5, 1, 2])("keeps slight jitter on a lock but clears its focus on an empty marquee at zoom %s", async zoom => {
    await click(toolButton("table"));
    canvas.virtualZoom(zoom);
    // Match the displayed CSS box at the current virtual zoom.
    const width = canvas.width * zoom;
    const height = canvas.height * zoom;
    vi.spyOn(canvas.upperCanvasEl, "getBoundingClientRect").mockReturnValue(new DOMRect(0, 0, width, height));
    const table = tableObject()!;
    const center = table.getCenterPoint();
    const background = new fabric.Rect({
      left: center.x, top: center.y, originX: "center", originY: "center",
      width: table.width + 160, height: table.height + 160,
    });
    setObjectLocked(background, true);
    canvas.insertAt(0, background);
    const before = CanvasUtils.serializeCanvas(canvas);
    const start = localClient(table, -table.width / 2 - 60, -table.height / 2 - 60);
    const from = { clientX: start.clientX * zoom, clientY: start.clientY * zoom };
    const release = async (delta: number) => {
      const to = { clientX: from.clientX + delta, clientY: from.clientY + 1 };
      pointerDown(from);
      canvas.upperCanvasEl.dispatchEvent(new MouseEvent("mousedown", { ...from, buttons: 1, bubbles: true }));
      document.dispatchEvent(new MouseEvent("mousemove", { ...to, buttons: 1, bubbles: true }));
      pointerUp(to);
      document.dispatchEvent(new MouseEvent("mouseup", { ...to, bubbles: true }));
      await settle();
      expect(canvas.getActiveObject()).toBeFalsy();
      expect(isObjectLocked(background)).toBe(true);
      expect(CanvasUtils.serializeCanvas(canvas)).toEqual(before);
    };
    const lock = () => document.querySelector<HTMLButtonElement>('[data-edit="lock"]')!;
    await release(2);
    expect(lock().disabled).toBe(false);
    expect(lock().querySelector('[data-hugeicon="unlock"]')).toBeTruthy();
    await release(24);
    expect(lock().disabled).toBe(true);
    expect(lock().querySelector('[data-hugeicon="unlock"]')).toBeNull();
  });

  it("keeps visible headers and Escape marquee recovery ahead of a locked background", async () => {
    await click(toolButton("table"));
    mockCanvasRect();
    const table = tableObject()!;
    const center = table.getCenterPoint();
    const background = new fabric.Rect({
      left: center.x, top: center.y, originX: "center", originY: "center",
      width: table.width + 160, height: table.height + 160,
    });
    setObjectLocked(background, true);
    canvas.insertAt(0, background);
    const row = headerClient(table, "row-header");
    pointerDown(row);
    pointerUp(row);
    await settle();
    expect(selectionSummary()).toBe(paperTableText.zh_cn.selectionRowsSummary(1, 1, 2));

    const from = localClient(table, -table.width / 2 - 48, -table.height / 2 - 48);
    const to = localClient(table, -table.width / 2 - 32, table.height / 2 + 32);
    pointerDown(from);
    canvas.upperCanvasEl.dispatchEvent(new MouseEvent("mousedown", { ...from, buttons: 1, bubbles: true }));
    document.dispatchEvent(new MouseEvent("mousemove", { ...to, buttons: 1, bubbles: true }));
    await settle();
    expect(canvas.getActiveObject()).toBeFalsy();
    window.dispatchEvent(new KeyboardEvent("keydown", { key: "Escape", bubbles: true }));
    document.dispatchEvent(new MouseEvent("mouseup", { ...to, bubbles: true }));
    await settle();
    expect(canvas.getActiveObject()).toBe(table);
    expect(isObjectLocked(background)).toBe(true);
  });

  it("distinguishes whole-table, row/column and cell menus, header selection, pointer range and long press", async () => {
    await click(toolButton("table"));
    mockCanvasRect();
    let table = tableObject()!;
    const canvasArea = document.querySelector<HTMLElement>(".canvas-area")!;
    canvasArea.focus();

    // Whole-table menu from the corner handle, with keyboard focus/Escape.
    await rightClick(headerClient(table, "corner"));
    expect(tableMenuRoot()).toBeTruthy();
    expect(tableMenuRoot()!.dataset.tableMenuKind).toBe("table");
    expect(tableMenuRoot()!.getAttribute("aria-label")).toBe(paperTableText.zh_cn.tableMenu);
    expect([...tableMenuRoot()!.querySelectorAll<HTMLButtonElement>("button")].map(button => button.dataset.tableAction))
      .toEqual([
        "insert-row-above", "insert-row-below", "insert-column-left", "insert-column-right",
        "merge-cells", "split-cells",
      ]);
    expect(document.activeElement).toBe(tableMenuRoot()!.querySelector("button"));
    tableMenuRoot()!.dispatchEvent(new KeyboardEvent("keydown", { key: "ArrowDown", bubbles: true, cancelable: true }));
    expect(document.activeElement).toBe(tableMenuRoot()!.querySelectorAll("button")[1]);
    tableMenuRoot()!.dispatchEvent(new KeyboardEvent("keydown", { key: "Escape", bubbles: true, cancelable: true }));
    await settle();
    expect(tableMenuRoot()).toBeNull();
    expect(document.activeElement).toBe(canvasArea);

    await rightClick(headerClient(table, "corner"));
    await click(tableMenuAction("insert-row-below"));
    expect(tableMenuRoot()).toBeNull();
    expect(tableObject()!.rowCount).toBe(4);
    await click(undoButton());
    await vi.waitFor(() => expect(tableObject()!.rowCount).toBe(3));
    table = tableObject()!;

    // Row header selects a row and opens the row menu.
    await rightClick(headerClient(table, "row-header", 1));
    expect(tableMenuRoot()!.dataset.tableMenuKind).toBe("row");
    expect(tableMenuRoot()!.getAttribute("aria-label")).toBe(paperTableText.zh_cn.rowMenu);
    expect([...tableMenuRoot()!.querySelectorAll<HTMLButtonElement>("button")].map(button => button.dataset.tableAction))
      .toEqual(["insert-row-above", "insert-row-below", "delete-rows", "merge-cells", "split-cells"]);
    expect(selectionSummary()).toBe(paperTableText.zh_cn.selectionRowsSummary(2, 2, 2));
    await click(tableMenuAction("insert-row-above"));
    table = tableObject()!;
    expect(table.rowCount).toBe(4);
    expect(table.cells[1]).toEqual(["", ""]);
    await click(undoButton());
    await vi.waitFor(() => expect(tableObject()!.rowCount).toBe(3));
    table = tableObject()!;

    // Column header selects the column and opens the column menu.
    await rightClick(headerClient(table, "column-header", 1));
    expect(tableMenuRoot()!.dataset.tableMenuKind).toBe("column");
    expect(tableMenuRoot()!.getAttribute("aria-label")).toBe(paperTableText.zh_cn.columnMenu);
    expect([...tableMenuRoot()!.querySelectorAll<HTMLButtonElement>("button")].map(button => button.dataset.tableAction))
      .toEqual(["insert-column-left", "insert-column-right", "delete-columns", "merge-cells", "split-cells"]);
    expect(selectionSummary()).toBe(paperTableText.zh_cn.selectionColumnsSummary(2, 2, 3));
    await click(tableMenuAction("delete-columns"));
    expect(tableObject()!.columnCount).toBe(1);
    await click(undoButton());
    await vi.waitFor(() => expect(tableObject()!.columnCount).toBe(2));
    table = tableObject()!;

    // Cell menu opens on the exact cell, with edit and all four inserts.
    await rightClick(cellClient(table, 1, 0));
    expect(tableMenuRoot()!.dataset.tableMenuKind).toBe("cell");
    expect(tableMenuRoot()!.getAttribute("aria-label")).toBe(paperTableText.zh_cn.cellMenu);
    const cellActions = [...tableMenuRoot()!.querySelectorAll<HTMLButtonElement>("button")]
      .map(button => button.dataset.tableAction);
    expect(cellActions).toEqual([
      "edit-cell", "insert-row-above", "insert-row-below",
      "insert-column-left", "insert-column-right",
      "delete-rows", "delete-columns", "merge-cells", "split-cells",
    ]);
    expect(selectionSummary()).toBe(paperTableText.zh_cn.selectionCellsSummary(2, 1, 2, 1));
    await click(tableMenuAction("edit-cell"));
    expect(cellDialog()).toBeTruthy();
    expect(cellDialog()!.dataset.row).toBe("2");
    expect(cellDialog()!.dataset.column).toBe("1");
    expect(cellTextarea().value).toBe("型号规格");
    await click(cellCancel());
    table = tableObject()!;

    // Header drag selects multiple rows; corner handle selects the whole table.
    pointerDown(headerClient(table, "row-header", 0));
    pointerMove(headerClient(table, "row-header", 2));
    pointerUp(headerClient(table, "row-header", 2));
    await settle();
    expect(selectionSummary()).toBe(paperTableText.zh_cn.selectionRowsSummary(1, 3, 2));
    pointerDown(headerClient(table, "corner"));
    pointerUp(headerClient(table, "corner"));
    await settle();
    expect(selectionSummary()).toBe(paperTableText.zh_cn.selectionAllSummary(3, 2));

    // Merged cell hit testing stays exact after move, scale and rotation.
    table.set({ left: 170, top: 95, scaleX: 1.12, scaleY: 0.84, angle: 24 });
    table.setCoords();
    canvas.fire("object:modified", { target: table });
    await settle();
    table = tableObject()!;
    await rightClick(cellClient(table, 1, 0));
    expect(tableMenuRoot()!.dataset.tableMenuKind).toBe("cell");
    expect(cellDialog()).toBeNull();
    tableMenuRoot()!.dispatchEvent(new KeyboardEvent("keydown", { key: "Escape", bubbles: true, cancelable: true }));
    await settle();
    await rightClick(headerClient(table, "row-header", 0));
    expect(tableMenuRoot()!.dataset.tableMenuKind).toBe("row");
    expect(selectionSummary()).toBe(paperTableText.zh_cn.selectionRowsSummary(1, 1, 2));
    tableMenuRoot()!.dispatchEvent(new KeyboardEvent("keydown", { key: "Escape", bubbles: true, cancelable: true }));
    await settle();

    // Cell rectangle drag after choosing cells mode.
    await click(selectMode("cells"));
    pointerDown(cellClient(table, 0, 0));
    pointerMove(cellClient(table, 1, 1));
    pointerUp(cellClient(table, 1, 1));
    await settle();
    expect(selectionSummary()).toBe(paperTableText.zh_cn.selectionCellsSummary(1, 1, 2, 2));
    // Escape first returns to whole-table selection, then clears the object.
    window.dispatchEvent(new KeyboardEvent("keydown", { key: "Escape", bubbles: true, cancelable: true }));
    await settle();
    expect(selectionSummary()).toBe(paperTableText.zh_cn.selectionAllSummary(3, 2));
    expect(canvas.getActiveObject()).toBe(tableObject());

    // Long press on a cell opens the cell menu without starting cell editing.
    const longCell = cellClient(table, 1, 1);
    pointerDown(longCell, 22);
    await new Promise(resolve => setTimeout(resolve, 620));
    await settle();
    expect(tableMenuRoot()).toBeTruthy();
    expect(tableMenuRoot()!.dataset.tableMenuKind).toBe("cell");
    expect(selectionSummary()).toBe(paperTableText.zh_cn.selectionCellsSummary(2, 2, 2, 2));
    expect(cellDialog()).toBeNull();
    pointerUp(longCell, 22);
    await settle();
    expect(cellDialog()).toBeNull();
    tableMenuRoot()!.dispatchEvent(new KeyboardEvent("keydown", { key: "Escape", bubbles: true, cancelable: true }));
    await settle();
    expect(tableMenuRoot()).toBeNull();
  });
  const buildMergedTable = async () => {
    await click(toolButton("table"));
    await click(actionButton("insert-row-below"));
    for (const [row, column, value] of [
      [0, 1, "Asset A12"], [1, 1, "Model X-100"], [2, 1, "ZC-001"], [3, 1, "Dept"],
    ] as const) await editCell(row, column, value);
    await editCell(3, 0, "部门");
    await click(selectMode("cells"));
    await changeSelect("#pp-table-sel-row-end", "4");
    await changeSelect("#pp-table-sel-col-end", "1");
    await click(actionButton("merge-cells"));
    await click(confirmApply());
    return tableObject()!;
  };
  const selectTableOnCanvas = async () => {
    canvas.setActiveObject(tableObject()!);
    await settle();
  };
  const wait = (ms: number) => new Promise(resolve => setTimeout(resolve, ms));
  const paintTableLines = (table: PaperTable) => {
    const drawn: Array<{ text: string; font: string; y: number }> = [];
    let currentFont = "";
    const ctx = new Proxy({
      font: "",
      fillStyle: "",
      strokeStyle: "",
      lineWidth: 1,
      textAlign: "left",
      textBaseline: "alphabetic",
      lineCap: "butt",
      lineJoin: "miter",
      save: () => {},
      restore: () => {},
      beginPath: () => {},
      rect: () => {},
      moveTo: () => {},
      lineTo: () => {},
      stroke: () => {},
      clip: () => {},
      fillRect: () => {},
      fillText: (text: string, _x: number, y: number) => {
        drawn.push({ text, font: currentFont, y });
      },
      measureText: (text: string) => {
        const size = Number(/([0-9.]+)px/.exec(currentFont)?.[1] ?? 27);
        return {
          width: Array.from(text).length * size * 0.6,
          actualBoundingBoxAscent: size * 0.8,
          actualBoundingBoxDescent: size * 0.2,
        };
      },
    }, {
      set(target, key, value) {
        if (key === "font") currentFont = String(value);
        Reflect.set(target, key, value);
        return true;
      },
      get(target, key) {
        return Reflect.get(target, key) ?? (() => {});
      },
    }) as unknown as CanvasRenderingContext2D;
    table._render(ctx);
    return drawn;
  };

  it("keeps complete merged start and focus regions during reverse cell drags and allows further merge", async () => {
    await click(toolButton("table"));
    mockCanvasRect();
    let table = tableObject()!;
    const drag = async (
      fromRow: number, fromColumn: number, toRow: number, toColumn: number, pointerId: number,
    ) => {
      pointerDown(cellClient(table, fromRow, fromColumn), pointerId);
      pointerMove(cellClient(table, toRow, toColumn), pointerId);
      pointerUp(cellClient(table, toRow, toColumn), pointerId);
      await settle();
    };
    const setCells = async (rowStart: string, rowEnd: string, columnStart: string, columnEnd: string) => {
      await changeSelect("#pp-table-sel-row-start", rowStart);
      await changeSelect("#pp-table-sel-row-end", rowEnd);
      await changeSelect("#pp-table-sel-col-start", columnStart);
      await changeSelect("#pp-table-sel-col-end", columnEnd);
    };

    await click(selectMode("cells"));
    // Horizontal right-to-left drag selects both columns.
    await drag(0, 1, 0, 0, 41);
    expect(selectionSummary()).toBe(paperTableText.zh_cn.selectionCellsSummary(1, 1, 1, 2));
    expect(await Promise.all(["row-start", "row-end", "col-start", "col-end"]
      .map(field => input(`[data-table-range="${field}"]`).value))).toEqual(["1", "1", "1", "2"]);

    // Merge rows 2-3 of the first column, then drag upward from its lower
    // covered cell to R1C2 and back in the opposite direction.
    await setCells("2", "3", "1", "1");
    await click(actionButton("merge-cells"));
    expect(confirmDialog()!.dataset.tableConfirmKind).toBe("merge");
    await click(confirmApply());
    table = tableObject()!;
    expect(table.merges).toEqual([{ row: 1, column: 0, rowSpan: 2, columnSpan: 1 }]);

    await drag(2, 0, 0, 1, 42);
    expect(selectionSummary()).toBe(paperTableText.zh_cn.selectionCellsSummary(1, 1, 3, 2));
    expect(await Promise.all(["row-start", "row-end", "col-start", "col-end"]
      .map(field => input(`[data-table-range="${field}"]`).value))).toEqual(["1", "3", "1", "2"]);
    await click(actionButton("merge-cells"));
    expect(confirmDialog()!.dataset.tableConfirmKind).toBe("merge");
    expect([...confirmDialog()!.querySelectorAll(".items li")].map(element => element.textContent).join("|"))
      .toContain("资产名称");
    await click(confirmApply());
    table = tableObject()!;
    expect(table.merges).toEqual([{ row: 0, column: 0, rowSpan: 3, columnSpan: 2 }]);
    expect(table.cells[0][0]).toBe("资产名称\n型号规格\n资产编号");

    await click(undoButton());
    await vi.waitFor(() => expect(tableObject()!.merges)
      .toEqual([{ row: 1, column: 0, rowSpan: 2, columnSpan: 1 }]));
    table = tableObject()!;
    await click(selectMode("cells"));
    await drag(0, 1, 2, 0, 43);
    expect(selectionSummary()).toBe(paperTableText.zh_cn.selectionCellsSummary(1, 1, 3, 2));
    expect(await Promise.all(["row-start", "row-end", "col-start", "col-end"]
      .map(field => input(`[data-table-range="${field}"]`).value))).toEqual(["1", "3", "1", "2"]);
    await click(actionButton("merge-cells"));
    expect(confirmDialog()!.dataset.tableConfirmKind).toBe("merge");
    await click(confirmApply());
    expect(tableObject()!.merges).toEqual([{ row: 0, column: 0, rowSpan: 3, columnSpan: 2 }]);
  });

  it("keeps the selected range when a long press starts inside it and collapses it when outside", async () => {
    await click(toolButton("table"));
    mockCanvasRect();
    let table = tableObject()!;
    const canvasArea = document.querySelector<HTMLElement>(".canvas-area")!;
    canvasArea.focus();
    const selectRows = async (top: number, bottom: number) => {
      await click(selectMode("rows"));
      await changeSelect("#pp-table-sel-row-start", String(top));
      await changeSelect("#pp-table-sel-row-end", String(bottom));
      expect(selectionSummary()).toBe(paperTableText.zh_cn.selectionRowsSummary(top, bottom, 2));
    };
    const hold = async (client: { clientX: number; clientY: number }, pointerId: number) => {
      pointerDown(client, pointerId);
      await wait(620);
      await settle();
    };
    const closeMenuWithEscape = async () => {
      const menu = tableMenuRoot()!;
      menu.dispatchEvent(new KeyboardEvent("keydown", { key: "Escape", bubbles: true, cancelable: true }));
      await settle();
      expect(tableMenuRoot()).toBeNull();
    };

    // Right click inside the row selection keeps both rows and lists both texts.
    await selectRows(1, 2);
    await rightClick(headerClient(table, "row-header", 1));
    expect(tableMenuRoot()!.dataset.tableMenuKind).toBe("row");
    expect(selectionSummary()).toBe(paperTableText.zh_cn.selectionRowsSummary(1, 2, 2));
    await click(tableMenuAction("delete-rows"));
    expect(confirmDialog()!.dataset.tableConfirmKind).toBe("delete-rows");
    const rightItems = [...confirmDialog()!.querySelectorAll(".items li")].map(element => element.textContent);
    expect(rightItems).toHaveLength(2);
    expect(confirmDialog()!.querySelector("#table-confirm-message")!.textContent).toContain("2");
    await click(confirmCancel());

    // Simulated single-pointer hold on row 2 header must match the right click.
    await selectRows(1, 2);
    const rowTwo = headerClient(table, "row-header", 1);
    await hold(rowTwo, 51);
    expect(tableMenuRoot()).toBeTruthy();
    expect(tableMenuRoot()!.dataset.tableMenuKind).toBe("row");
    expect(selectionSummary()).toBe(paperTableText.zh_cn.selectionRowsSummary(1, 2, 2));
    expect(document.activeElement).toBe(tableMenuRoot()!.querySelector("button"));
    pointerUp(rowTwo, 51);
    await settle();
    await click(tableMenuAction("delete-rows"));
    expect(confirmDialog()!.dataset.tableConfirmKind).toBe("delete-rows");
    const heldItems = [...confirmDialog()!.querySelectorAll(".items li")].map(element => element.textContent);
    expect(heldItems).toEqual(rightItems);
    expect(heldItems.join("|")).toContain("资产名称");
    expect(heldItems.join("|")).toContain("型号规格");
    await click(confirmCancel());

    // Long press outside the selected rows collapses to the pressed row.
    await selectRows(1, 2);
    const rowThree = headerClient(table, "row-header", 2);
    await hold(rowThree, 52);
    expect(tableMenuRoot()!.dataset.tableMenuKind).toBe("row");
    expect(selectionSummary()).toBe(paperTableText.zh_cn.selectionRowsSummary(3, 3, 2));
    pointerUp(rowThree, 52);
    await settle();
    await closeMenuWithEscape();
    expect(document.activeElement).toBe(canvasArea);

    // A short press selects only the pressed row and never opens the menu.
    await selectRows(1, 2);
    pointerDown(rowTwo, 53);
    pointerUp(rowTwo, 53);
    await settle();
    expect(tableMenuRoot()).toBeNull();
    expect(selectionSummary()).toBe(paperTableText.zh_cn.selectionRowsSummary(2, 2, 2));
    await wait(600);
    await settle();
    expect(tableMenuRoot()).toBeNull();

    // Dragging the header selects a range and cancels the hold timer.
    const rowOne = headerClient(table, "row-header", 0);
    pointerDown(rowOne, 54);
    pointerMove(rowThree, 54);
    pointerUp(rowThree, 54);
    await settle();
    expect(tableMenuRoot()).toBeNull();
    expect(selectionSummary()).toBe(paperTableText.zh_cn.selectionRowsSummary(1, 3, 2));
    await wait(600);
    await settle();
    expect(tableMenuRoot()).toBeNull();

    // Pointer cancellation keeps the existing selection and opens no menu.
    await selectRows(1, 2);
    pointerDown(rowTwo, 55);
    window.dispatchEvent(new PointerEvent("pointercancel", {
      clientX: rowTwo.clientX, clientY: rowTwo.clientY, pointerId: 55, bubbles: true, cancelable: true,
    }));
    await settle();
    await wait(600);
    await settle();
    expect(tableMenuRoot()).toBeNull();
    expect(selectionSummary()).toBe(paperTableText.zh_cn.selectionRowsSummary(1, 2, 2));

    // A cell hold while rows are selected opens the cell menu for that cell.
    await selectRows(1, 2);
    const cellHold = cellClient(table, 1, 0);
    await hold(cellHold, 56);
    expect(tableMenuRoot()!.dataset.tableMenuKind).toBe("cell");
    expect(selectionSummary()).toBe(paperTableText.zh_cn.selectionCellsSummary(2, 1, 2, 1));
    pointerUp(cellHold, 56);
    await settle();
    await closeMenuWithEscape();

    // Insert a third column to check both inside and outside column holds.
    await click(selectMode("all"));
    await click(actionButton("insert-column-right"));
    table = tableObject()!;
    expect(table.columnCount).toBe(3);
    await click(selectMode("columns"));
    await changeSelect("#pp-table-sel-col-start", "1");
    await changeSelect("#pp-table-sel-col-end", "2");
    expect(selectionSummary()).toBe(paperTableText.zh_cn.selectionColumnsSummary(1, 2, 3));
    const secondColumn = headerClient(table, "column-header", 1);
    await hold(secondColumn, 57);
    expect(tableMenuRoot()!.dataset.tableMenuKind).toBe("column");
    expect(selectionSummary()).toBe(paperTableText.zh_cn.selectionColumnsSummary(1, 2, 3));
    pointerUp(secondColumn, 57);
    await settle();
    await closeMenuWithEscape();
    const thirdColumn = headerClient(table, "column-header", 2);
    await hold(thirdColumn, 58);
    expect(tableMenuRoot()!.dataset.tableMenuKind).toBe("column");
    expect(selectionSummary()).toBe(paperTableText.zh_cn.selectionColumnsSummary(3, 3, 3));
    pointerUp(thirdColumn, 58);
    await settle();
    await closeMenuWithEscape();

    // Cell selection keeps the range when held inside and collapses outside.
    await click(selectMode("cells"));
    await changeSelect("#pp-table-sel-row-start", "1");
    await changeSelect("#pp-table-sel-row-end", "2");
    await changeSelect("#pp-table-sel-col-start", "1");
    await changeSelect("#pp-table-sel-col-end", "2");
    const insideCell = cellClient(table, 1, 1);
    await hold(insideCell, 59);
    expect(tableMenuRoot()!.dataset.tableMenuKind).toBe("cell");
    expect(selectionSummary()).toBe(paperTableText.zh_cn.selectionCellsSummary(1, 1, 2, 2));
    pointerUp(insideCell, 59);
    await settle();
    await closeMenuWithEscape();
    const outsideCell = cellClient(table, 2, 2);
    await hold(outsideCell, 60);
    expect(tableMenuRoot()!.dataset.tableMenuKind).toBe("cell");
    expect(selectionSummary()).toBe(paperTableText.zh_cn.selectionCellsSummary(3, 3, 3, 3));
    pointerUp(outsideCell, 60);
    await settle();
    await closeMenuWithEscape();

    // Locking the table rejects the hold gesture without opening a menu.
    setObjectLocked(tableObject()!, true);
    canvas.fire("object:modified", { target: tableObject()! });
    await settle();
    pointerDown(rowOne, 61);
    await wait(620);
    await settle();
    expect(tableMenuRoot()).toBeNull();
    pointerUp(rowOne, 61);
    await settle();
  }, 20000);

  it("merges three short fields, proves every line renders, and rejects unreadable merged text before history changes", async () => {
    const sampleTable = new PaperTable({
      cells: [["AAA", "BBB", "ZZZ"], ["", "", ""], ["", "", ""]],
      columnWidths: [106, 108, 106],
      rowHeights: [64, 64, 64],
      fontSize: 27,
      lineHeight: 1.2,
      strokeWidth: 2,
      left: 40,
      top: 24,
      originX: "left",
      originY: "top",
    }).toObject();
    await importTemplate(templateWith(
      { size: { width: 400, height: 240 }, dpmm: 8 },
      [sampleTable],
      { title: "Merge fields ink" },
    ), 1);
    await settle();
    await selectTableOnCanvas();
    await click(selectMode("cells"));
    await changeSelect("#pp-table-sel-row-start", "1");
    await changeSelect("#pp-table-sel-row-end", "1");
    await changeSelect("#pp-table-sel-col-start", "1");
    await changeSelect("#pp-table-sel-col-end", "3");
    expect(selectionSummary()).toBe(paperTableText.zh_cn.selectionCellsSummary(1, 1, 1, 3));
    await click(actionButton("merge-cells"));
    expect(confirmDialog()!.dataset.tableConfirmKind).toBe("merge");
    expect([...confirmDialog()!.querySelectorAll(".items li")].map(element => element.textContent).join("|"))
      .toContain("ZZZ");
    await click(confirmApply());
    let table = tableObject()!;
    expect(table.cells[0][0]).toBe("AAA\nBBB\nZZZ");
    expect(table.merges).toEqual([{ row: 0, column: 0, rowSpan: 1, columnSpan: 3 }]);
    expect(table.fontSize).toBe(27);
    const mergedSnapshot = CanvasUtils.serializeCanvas(canvas);
    const mergedNode = mergedSnapshot.objects.find(object => object.type === "PaperTable") as unknown as Record<string, unknown>;
    expect(mergedNode.fontSize).toBe(27);
    expect(mergedNode.cells).toEqual([["AAA\nBBB\nZZZ", "", ""], ["", "", ""], ["", "", ""]]);
    expect(mergedNode.merges).toEqual([{ row: 0, column: 0, rowSpan: 1, columnSpan: 3 }]);

    const painted = paintTableLines(table).filter(entry => ["AAA", "BBB", "ZZZ"].includes(entry.text));
    expect(painted.map(entry => entry.text)).toEqual(["AAA", "BBB", "ZZZ"]);
    const fittedSize = Number(/([0-9.]+)px/.exec(painted[0].font)![1]);
    expect(fittedSize).toBeLessThan(27);
    expect(fittedSize).toBeGreaterThanOrEqual(13.5);
    expect(Math.max(...painted.map(entry => entry.y)) - Math.min(...painted.map(entry => entry.y))).toBeLessThan(64);

    // Undo restores the three source cells, redo restores the fitted draft.
    await click(undoButton());
    await vi.waitFor(() => expect(tableObject()!.merges).toEqual([]));
    expect(tableObject()!.cells[0]).toEqual(["AAA", "BBB", "ZZZ"]);
    await click(redoButton());
    await vi.waitFor(() => expect(CanvasUtils.serializeCanvas(canvas)).toEqual(mergedSnapshot));
    table = tableObject()!;
    expect(paintTableLines(table).filter(entry => ["AAA", "BBB", "ZZZ"].includes(entry.text)))
      .toHaveLength(3);

    // Splitting keeps the full joined text in the anchor cell.
    await click(selectMode("cells"));
    await changeSelect("#pp-table-sel-row-start", "1");
    await changeSelect("#pp-table-sel-row-end", "1");
    await changeSelect("#pp-table-sel-col-start", "1");
    await changeSelect("#pp-table-sel-col-end", "3");
    await click(actionButton("split-cells"));
    table = tableObject()!;
    expect(table.merges).toEqual([]);
    expect(table.autoFitCells).toEqual([{ row: 0, column: 0 }]);
    expect(table.cells[0]).toEqual(["AAA\nBBB\nZZZ", "", ""]);
    const splitSnapshot = CanvasUtils.serializeCanvas(canvas);
    const splitNode = splitSnapshot.objects.find(object => object.type === "PaperTable") as unknown as Record<string, unknown>;
    expect(splitNode.merges).toBeUndefined();
    expect(splitNode.autoFitCells).toEqual([{ row: 0, column: 0 }]);
    expect(splitNode.cells).toEqual([["AAA\nBBB\nZZZ", "", ""], ["", "", ""], ["", "", ""]]);
    expect(splitNode.fontSize).toBe(27);
    expect(splitNode.columnWidths).toEqual([106, 108, 106]);
    expect(splitNode.rowHeights).toEqual([64, 64, 64]);
    const splitPainted = paintTableLines(table).filter(entry => ["AAA", "BBB", "ZZZ"].includes(entry.text));
    expect(splitPainted.map(entry => entry.text)).toEqual(["AAA", "BBB", "ZZZ"]);
    const splitSize = Number(/([0-9.]+)px/.exec(splitPainted[0].font)![1]);
    expect(splitSize).toBeLessThan(27);
    expect(splitSize).toBeGreaterThanOrEqual(13.5);
    expect(Math.max(...splitPainted.map(entry => entry.y)) - Math.min(...splitPainted.map(entry => entry.y)))
      .toBeLessThan(64);
    const splitReopened = new PaperTable(JSON.parse(JSON.stringify(splitNode)) as never);
    expect(splitReopened.autoFitCells).toEqual([{ row: 0, column: 0 }]);
    expect(paintTableLines(splitReopened)
      .filter(entry => ["AAA", "BBB", "ZZZ"].includes(entry.text))
      .map(entry => entry.text)).toEqual(["AAA", "BBB", "ZZZ"]);
    const alternateSplit = JSON.parse(JSON.stringify(splitSnapshot));
    alternateSplit.objects.find((object: { type?: string }) => object.type === "PaperTable").cells[0][0] = "AAA\nBBB\nXXX";
    const alternateTable = new PaperTable(alternateSplit.objects.find((object: { type?: string }) => object.type === "PaperTable") as never);
    const alternatePainted = paintTableLines(alternateTable)
      .filter(entry => ["AAA", "BBB", "XXX", "ZZZ"].includes(entry.text));
    expect(alternatePainted.map(entry => entry.text)).toEqual(["AAA", "BBB", "XXX"]);
    await click(undoButton());
    await vi.waitFor(() => expect(tableObject()!.merges)
      .toEqual([{ row: 0, column: 0, rowSpan: 1, columnSpan: 3 }]));

    // Reopening the stored draft keeps the structure and still paints all lines.
    const reopened = new PaperTable(JSON.parse(JSON.stringify(tableObject()!.toObject())) as never);
    expect(reopened.fontSize).toBe(27);
    expect(reopened.cells[0][0]).toBe("AAA\nBBB\nZZZ");
    expect(reopened.merges).toEqual([{ row: 0, column: 0, rowSpan: 1, columnSpan: 3 }]);
    const reopenedLines = paintTableLines(reopened)
      .filter(entry => ["AAA", "BBB", "ZZZ"].includes(entry.text));
    expect(reopenedLines.map(entry => entry.text)).toEqual(["AAA", "BBB", "ZZZ"]);

    // A merge whose joined text cannot stay readable is rejected in both
    // languages before the document, history or merge confirmation changes.
    const crowdedTable = new PaperTable({
      cells: [["A\nB", "C\nD", ""], ["", "", ""], ["", "", ""]],
      columnWidths: [106, 108, 106],
      rowHeights: [64, 64, 64],
      fontSize: 27,
      lineHeight: 1.2,
      strokeWidth: 2,
      left: 40,
      top: 24,
      originX: "left",
      originY: "top",
    }).toObject();
    await importTemplate(templateWith(
      { size: { width: 400, height: 240 }, dpmm: 8 },
      [crowdedTable],
      { title: "Crowded merge" },
    ), 1);
    await settle();
    await selectTableOnCanvas();
    await click(selectMode("cells"));
    await changeSelect("#pp-table-sel-row-start", "1");
    await changeSelect("#pp-table-sel-row-end", "1");
    await changeSelect("#pp-table-sel-col-start", "1");
    await changeSelect("#pp-table-sel-col-end", "2");
    const before = CanvasUtils.serializeCanvas(canvas);
    const undoBefore = undoButton().disabled;
    const redoBefore = redoButton().disabled;
    const mergeButton = actionButton("merge-cells");
    mergeButton.focus();
    await click(mergeButton);
    expect(confirmDialog()!.dataset.tableConfirmKind).toBe("error");
    expect(confirmDialog()!.querySelector("#table-confirm-title")!.textContent)
      .toBe(paperTableText.zh_cn.operationErrorTitle);
    expect(confirmDialog()!.querySelector("#table-confirm-message")!.textContent)
      .toBe(paperTableOperationReasonText({ code: "merge-text-does-not-fit" }, "zh-CN"));
    expect(confirmDialog()!.querySelector(".table-confirm-apply")).toBeNull();
    expect(CanvasUtils.serializeCanvas(canvas)).toEqual(before);
    expect(undoButton().disabled).toBe(undoBefore);
    expect(redoButton().disabled).toBe(redoBefore);
    localStorage.setItem("locale", "en");
    window.dispatchEvent(new StorageEvent("storage", { key: "locale", newValue: "en" }));
    await settle();
    expect(confirmDialog()!.querySelector("#table-confirm-message")!.textContent)
      .toBe(paperTableOperationReasonText({ code: "merge-text-does-not-fit" }, "en"));
    await click(confirmCancel());
    expect(confirmDialog()).toBeNull();
    expect(tableObject()!.merges).toEqual([]);
    expect(tableObject()!.cells).toEqual([["A\nB", "C\nD", ""], ["", "", ""], ["", "", ""]]);
    expect(document.activeElement).toBe(mergeButton);
    localStorage.setItem("locale", "zh_cn");
    window.dispatchEvent(new StorageEvent("storage", { key: "locale", newValue: "zh_cn" }));
    await settle();
  });

  it("rejects a split whose kept text cannot stay legible, then moves fit cells through inserts, deletes and re-merge", async () => {
    const crowded = new PaperTable({
      cells: [
        [Array.from({ length: 8 }, (_, index) => `L${index + 1}`).join("\n"), "asset"],
        ["", ""],
        ["", ""],
        ["", ""],
      ],
      columnWidths: [106, 160],
      rowHeights: [50, 50, 50, 50],
      merges: [{ row: 0, column: 0, rowSpan: 4, columnSpan: 1 }],
      fontSize: 27,
      lineHeight: 1.2,
      strokeWidth: 2,
      left: 40,
      top: 20,
      originX: "left",
      originY: "top",
    });
    await importTemplate(templateWith(
      { size: { width: 400, height: 240 }, dpmm: 8 },
      [JSON.parse(JSON.stringify(crowded.toObject()))],
      { title: "Unsafe split" },
    ), 1);
    await settle();
    await selectTableOnCanvas();
    const beforeSplit = CanvasUtils.serializeCanvas(canvas);
    const undoBeforeSplit = undoButton().disabled;
    const redoBeforeSplit = redoButton().disabled;
    const splitButton = actionButton("split-cells");
    splitButton.focus();
    await click(splitButton);
    expect(confirmDialog()!.dataset.tableConfirmKind).toBe("error");
    expect(confirmDialog()!.querySelector("#table-confirm-message")!.textContent)
      .toBe(paperTableOperationReasonText({ code: "split-text-does-not-fit" }, "zh-CN"));
    expect(confirmDialog()!.querySelector(".table-confirm-apply")).toBeNull();
    expect(CanvasUtils.serializeCanvas(canvas)).toEqual(beforeSplit);
    expect(undoButton().disabled).toBe(undoBeforeSplit);
    expect(redoButton().disabled).toBe(redoBeforeSplit);
    localStorage.setItem("locale", "en");
    window.dispatchEvent(new StorageEvent("storage", { key: "locale", newValue: "en" }));
    await settle();
    expect(confirmDialog()!.querySelector("#table-confirm-message")!.textContent)
      .toBe(paperTableOperationReasonText({ code: "split-text-does-not-fit" }, "en"));
    await click(confirmCancel());
    expect(confirmDialog()).toBeNull();
    expect(document.activeElement).toBe(splitButton);
    expect(tableObject()!.merges).toEqual([{ row: 0, column: 0, rowSpan: 4, columnSpan: 1 }]);
    localStorage.setItem("locale", "zh_cn");
    window.dispatchEvent(new StorageEvent("storage", { key: "locale", newValue: "zh_cn" }));
    await settle();

    // Split three short fields, shift the source cell with two inserts, reopen
    // it from JSON and restore the original grid by deleting those cells.
    const sample = new PaperTable({
      cells: [["AAA", "BBB", "ZZZ"], ["", "", ""], ["", "", ""]],
      columnWidths: [106, 108, 106],
      rowHeights: [64, 64, 64],
      fontSize: 27,
      lineHeight: 1.2,
      strokeWidth: 2,
      left: 40,
      top: 24,
      originX: "left",
      originY: "top",
    });
    await importTemplate(templateWith(
      { size: { width: 400, height: 240 }, dpmm: 8 },
      [JSON.parse(JSON.stringify(sample.toObject()))],
      { title: "Moved split" },
    ), 1);
    await settle();
    await selectTableOnCanvas();
    await click(selectMode("cells"));
    await changeSelect("#pp-table-sel-row-start", "1");
    await changeSelect("#pp-table-sel-row-end", "1");
    await changeSelect("#pp-table-sel-col-start", "1");
    await changeSelect("#pp-table-sel-col-end", "3");
    await click(actionButton("merge-cells"));
    expect(confirmDialog()!.dataset.tableConfirmKind).toBe("merge");
    await click(confirmApply());
    await click(actionButton("split-cells"));
    let table = tableObject()!;
    expect(table.autoFitCells).toEqual([{ row: 0, column: 0 }]);
    const splitPainted = paintTableLines(table).filter(entry => ["AAA", "BBB", "ZZZ"].includes(entry.text));
    expect(splitPainted.map(entry => entry.text)).toEqual(["AAA", "BBB", "ZZZ"]);
    expect(Number(/([0-9.]+)px/.exec(splitPainted[0].font)![1])).toBeGreaterThanOrEqual(13.5);

    await click(selectMode("rows"));
    await changeSelect("#pp-table-sel-row-start", "1");
    await changeSelect("#pp-table-sel-row-end", "1");
    await click(actionButton("insert-row-above"));
    table = tableObject()!;
    expect(table.autoFitCells).toEqual([{ row: 1, column: 0 }]);
    expect(table.cells[1][0]).toBe("AAA\nBBB\nZZZ");
    await click(selectMode("columns"));
    await changeSelect("#pp-table-sel-col-start", "1");
    await changeSelect("#pp-table-sel-col-end", "1");
    await click(actionButton("insert-column-left"));
    table = tableObject()!;
    expect(table.autoFitCells).toEqual([{ row: 1, column: 1 }]);
    expect(table.cells[1][1]).toBe("AAA\nBBB\nZZZ");
    expect(table.columnWidths).toEqual([106, 106, 108, 106]);
    expect(table.rowHeights).toEqual([64, 64, 64, 64]);
    expect(paintTableLines(table).filter(entry => ["AAA", "BBB", "ZZZ"].includes(entry.text))
      .map(entry => entry.text)).toEqual(["AAA", "BBB", "ZZZ"]);
    const shiftedSnapshot = CanvasUtils.serializeCanvas(canvas);
    const shiftedNode = shiftedSnapshot.objects.find(object => object.type === "PaperTable") as unknown as Record<string, unknown>;
    expect(shiftedNode.autoFitCells).toEqual([{ row: 1, column: 1 }]);
    const shiftedReopened = new PaperTable(JSON.parse(JSON.stringify(shiftedNode)) as never);
    expect(shiftedReopened.autoFitCells).toEqual([{ row: 1, column: 1 }]);
    expect(paintTableLines(shiftedReopened).filter(entry => ["AAA", "BBB", "ZZZ"].includes(entry.text))
      .map(entry => entry.text)).toEqual(["AAA", "BBB", "ZZZ"]);

    await click(selectMode("columns"));
    await changeSelect("#pp-table-sel-col-start", "1");
    await changeSelect("#pp-table-sel-col-end", "1");
    await click(actionButton("delete-columns"));
    await click(selectMode("rows"));
    await changeSelect("#pp-table-sel-row-start", "1");
    await changeSelect("#pp-table-sel-row-end", "1");
    await click(actionButton("delete-rows"));
    table = tableObject()!;
    expect(table.autoFitCells).toEqual([{ row: 0, column: 0 }]);
    expect(table.cells[0]).toEqual(["AAA\nBBB\nZZZ", "", ""]);
    expect(table.columnWidths).toEqual([106, 108, 106]);
    expect(table.rowHeights).toEqual([64, 64, 64]);

    // Re-merging uses the merged-cell path and clears the per-cell marker.
    await click(selectMode("cells"));
    await changeSelect("#pp-table-sel-row-start", "1");
    await changeSelect("#pp-table-sel-row-end", "1");
    await changeSelect("#pp-table-sel-col-start", "1");
    await changeSelect("#pp-table-sel-col-end", "3");
    await click(actionButton("merge-cells"));
    table = tableObject()!;
    expect(table.merges).toEqual([{ row: 0, column: 0, rowSpan: 1, columnSpan: 3 }]);
    expect(table.autoFitCells).toEqual([]);
    expect(table.cells[0][0]).toBe("AAA\nBBB\nZZZ");
    const mergedPainted = paintTableLines(table).filter(entry => ["AAA", "BBB", "ZZZ"].includes(entry.text));
    expect(mergedPainted.map(entry => entry.text)).toEqual(["AAA", "BBB", "ZZZ"]);
    expect(Number(/([0-9.]+)px/.exec(mergedPainted[0].font)![1])).toBeGreaterThanOrEqual(13.5);
  });

  it("rejects unreadable edits to merged and split-origin cells with a localized prompt while keeping plain cells unchanged", async () => {
    const mergedSample = new PaperTable({
      cells: [["AAA\nBBB\nZZZ", "", ""], ["", "", ""], ["", "", ""]],
      columnWidths: [106, 108, 106],
      rowHeights: [64, 64, 64],
      merges: [{ row: 0, column: 0, rowSpan: 1, columnSpan: 3 }],
      fontSize: 27,
      lineHeight: 1.2,
      strokeWidth: 2,
      left: 40,
      top: 24,
      originX: "left",
      originY: "top",
    });
    await importTemplate(templateWith(
      { size: { width: 400, height: 240 }, dpmm: 8 },
      [JSON.parse(JSON.stringify(mergedSample.toObject()))],
      { title: "Merged edit fit" },
    ), 1);
    await settle();
    await selectTableOnCanvas();
    const beforeEdit = CanvasUtils.serializeCanvas(canvas);
    const undoBeforeEdit = undoButton().disabled;
    const redoBeforeEdit = redoButton().disabled;
    await doubleClickCell(0, 0);
    const tooCrowded = Array.from({ length: 12 }, (_, index) => `L${index + 1}`).join("\n");
    cellTextarea().value = tooCrowded;
    cellTextarea().dispatchEvent(new Event("input", { bubbles: true }));
    await settle();
    expect(document.querySelector("#table-cell-error")!.textContent)
      .toBe(paperTableText.zh_cn.cellDoesNotFit);
    expect(cellApply().disabled).toBe(true);
    cellDialog()!.dispatchEvent(new KeyboardEvent("keydown", {
      key: "Enter", ctrlKey: true, bubbles: true, cancelable: true,
    }));
    await settle();
    expect(cellDialog()).toBeTruthy();
    expect(cellTextarea().value).toBe(tooCrowded);
    expect(CanvasUtils.serializeCanvas(canvas)).toEqual(beforeEdit);
    expect(undoButton().disabled).toBe(undoBeforeEdit);
    expect(redoButton().disabled).toBe(redoBeforeEdit);
    localStorage.setItem("locale", "en");
    window.dispatchEvent(new StorageEvent("storage", { key: "locale", newValue: "en" }));
    await settle();
    expect(document.querySelector("#table-cell-error")!.textContent)
      .toBe(paperTableText.en.cellDoesNotFit);
    cellDialog()!.dispatchEvent(new KeyboardEvent("keydown", { key: "Escape", bubbles: true, cancelable: true }));
    await settle();
    expect(cellDialog()).toBeNull();
    expect(CanvasUtils.serializeCanvas(canvas)).toEqual(beforeEdit);
    localStorage.setItem("locale", "zh_cn");
    window.dispatchEvent(new StorageEvent("storage", { key: "locale", newValue: "zh_cn" }));
    await settle();
    expect(tableObject()!.cells[0][0]).toBe("AAA\nBBB\nZZZ");

    // A shorter edit still fits at a readable size and remains undoable.
    await editCell(0, 0, "AAA\nBBB");
    expect(tableObject()!.cells[0][0]).toBe("AAA\nBBB");
    await click(undoButton());
    await vi.waitFor(() => expect(tableObject()!.cells[0][0]).toBe("AAA\nBBB\nZZZ"));

    // The same check guards a split-origin auto-fit cell after reopening.
    const splitSample = new PaperTable({
      cells: [["AAA\nBBB\nZZZ", "", ""], ["", "", ""], ["", "", ""]],
      columnWidths: [106, 108, 106],
      rowHeights: [64, 64, 64],
      autoFitCells: [{ row: 0, column: 0 }],
      fontSize: 27,
      lineHeight: 1.2,
      strokeWidth: 2,
      left: 40,
      top: 24,
      originX: "left",
      originY: "top",
    });
    await importTemplate(templateWith(
      { size: { width: 400, height: 240 }, dpmm: 8 },
      [JSON.parse(JSON.stringify(splitSample.toObject()))],
      { title: "Split edit fit" },
    ), 1);
    await settle();
    await selectTableOnCanvas();
    const splitBefore = CanvasUtils.serializeCanvas(canvas);
    await doubleClickCell(0, 0);
    cellTextarea().value = Array.from({ length: 20 }, (_, index) => `S${index + 1}`).join("\n");
    cellTextarea().dispatchEvent(new Event("input", { bubbles: true }));
    await settle();
    expect(document.querySelector("#table-cell-error")!.textContent)
      .toBe(paperTableText.zh_cn.cellDoesNotFit);
    expect(cellApply().disabled).toBe(true);
    cellDialog()!.dispatchEvent(new KeyboardEvent("keydown", { key: "Escape", bubbles: true, cancelable: true }));
    await settle();
    expect(CanvasUtils.serializeCanvas(canvas)).toEqual(splitBefore);

    // Plain unmerged cells keep the original fixed-layout behaviour and do not
    // gain a new rejection path for long text.
    const plainSample = new PaperTable({
      cells: [["plain", "", ""], ["", "", ""], ["", "", ""]],
      columnWidths: [106, 108, 106],
      rowHeights: [64, 64, 64],
      fontSize: 27,
      lineHeight: 1.2,
      strokeWidth: 2,
      left: 40,
      top: 24,
      originX: "left",
      originY: "top",
    });
    await importTemplate(templateWith(
      { size: { width: 400, height: 240 }, dpmm: 8 },
      [JSON.parse(JSON.stringify(plainSample.toObject()))],
      { title: "Plain edit" },
    ), 1);
    await settle();
    await selectTableOnCanvas();
    await editCell(0, 0, tooCrowded);
    expect(tableObject()!.cells[0][0]).toBe(tooCrowded);
    expect(tableObject()!.autoFitCells).toEqual([]);
  });

  const mergedFixture = (width: number, height: number) => new PaperTable({
    cells: [
      ["资产名称\n型号规格\n资产编号\n部门", "Asset A12", "Note"],
      ["", "Model X-100", ""],
      ["", "ZC-001", ""],
      ["", "Dept", ""],
    ],
    columnWidths: [width * 0.3, width * 0.4, width * 0.3],
    rowHeights: [height / 4, height / 4, height / 4, height / 4],
    merges: [{ row: 0, column: 0, rowSpan: 4, columnSpan: 1 }],
    fontSize: Math.round((height / 4) * 0.42),
    fontWeight: "bold",
    textAlign: "left",
    strokeWidth: 2,
    left: -60,
    top: -40,
    scaleX: 1.7,
    scaleY: 0.6,
    angle: 17,
    originX: "center",
    originY: "center",
  }).toObject();

  it("reopens a merged draft from library and JSON, keeps it splittable, and preserves old A05-01 tables", async () => {
    const merged = await buildMergedTable();
    const savedCanvas = CanvasUtils.serializeCanvas(canvas);
    const download = vi.spyOn(URL, "createObjectURL").mockReturnValue("blob:merged-table");
    vi.spyOn(HTMLAnchorElement.prototype, "click").mockImplementation(() => {});
    await click(topButton(activeTopbar().save));
    const nameInput = document.querySelector<HTMLInputElement>(".save-dialog input[type=text]")!;
    nameInput.value = "Merged nameplate";
    nameInput.dispatchEvent(new Event("input", { bubbles: true }));
    await click(document.querySelector<HTMLButtonElement>(".save-dialog .submit")!);
    await vi.waitFor(() => expect(document.querySelector(".save-dialog")).toBeNull());
    await click(topButton(activeTopbar().library));
    await vi.waitFor(() => expect(document.querySelector(".dialog .card")).toBeTruthy());
    await exportLibraryJson();
    const exported = ExportedLabelTemplateSchema.parse(
      JSON.parse(await (download.mock.lastCall![0] as Blob).text()),
    );
    expect(exported.canvas).toEqual(savedCanvas);
    const exportedNode = exported.canvas.objects.find(object => object.type === "PaperTable") as unknown as Record<string, unknown>;
    expect(exportedNode.merges).toEqual([{ row: 0, column: 0, rowSpan: 4, columnSpan: 1 }]);
    expect(exportedNode.cells).toEqual(merged.cells);
    expect(JSON.stringify(exported)).not.toMatch(/selection|columnHeader|rowHeader|tableOverlay/);
    await click(document.querySelector<HTMLButtonElement>(".dialog button[aria-label]"));

    const other = templateWith({ size: { width: 240, height: 96 } }, [{ type: "Circle", radius: 14 }], { title: "Other" });
    await importTemplate(other, 1);
    expect(tableObject()).toBeUndefined();
    await click(topButton(activeTopbar().library));
    const card = [...document.querySelectorAll<HTMLElement>(".dialog .card")]
      .find(element => element.textContent?.includes("Merged nameplate"))!;
    expect(card).toBeTruthy();
    await click(card.querySelector<HTMLButtonElement>("button.thumb")!);
    const discardCard = document.querySelector<HTMLButtonElement>(".replace-dialog .replace-danger");
    if (discardCard) await click(discardCard);
    await vi.waitFor(() => expect(tableObject()).toBeTruthy());
    await settle();
    let reopened = tableObject()!;
    expect(reopened.merges).toEqual([{ row: 0, column: 0, rowSpan: 4, columnSpan: 1 }]);
    expect(reopened.cells).toEqual(merged.cells);
    expect(reopened.cells[0][0]).toBe("资产名称\n型号规格\n资产编号\n部门");
    await selectTableOnCanvas();
    await click(actionButton("split-cells"));
    reopened = tableObject()!;
    expect(reopened.merges).toEqual([]);
    expect(reopened.cells[0][0]).toBe("资产名称\n型号规格\n资产编号\n部门");
    expect(reopened.cells[1][0]).toBe("");
    await click(undoButton());
    await vi.waitFor(() => expect(tableObject()!.merges).toEqual([{ row: 0, column: 0, rowSpan: 4, columnSpan: 1 }]));

    // JSON import of the same merged draft retains geometry and can split.
    await importTemplate(exported, exported.canvas.objects.length);
    await settle();
    let jsonTable = tableObject()!;
    expect(jsonTable.merges).toEqual([{ row: 0, column: 0, rowSpan: 4, columnSpan: 1 }]);
    expect(jsonTable.cells).toEqual(merged.cells);
    await selectTableOnCanvas();
    await click(actionButton("split-cells"));
    expect(tableObject()!.merges).toEqual([]);
    expect(tableObject()!.cells[0][0]).toBe("资产名称\n型号规格\n资产编号\n部门");
    await click(undoButton());
    await vi.waitFor(() => expect(tableObject()!.merges).toEqual([{ row: 0, column: 0, rowSpan: 4, columnSpan: 1 }]));

    // An old A05-01 table has no merges key, opens unchanged and can now merge.
    const oldTable = new PaperTable({
      cells: [["资产名称", "A12"], ["型号规格", ""], ["资产编号", ""]],
      columnWidths: [160, 120],
      rowHeights: [40, 40, 40],
      fontSize: 16,
      left: 200,
      top: 120,
      originX: "center",
      originY: "center",
    });
    const old = templateWith({ size: { width: 400, height: 240 } }, [oldTable.toObject()], { title: "A05-01 old" });
    await importTemplate(old, 1);
    await settle();
    const oldLive = tableObject()!;
    expect(oldLive.merges).toEqual([]);
    const oldSerialized = CanvasUtils.serializeCanvas(canvas);
    const oldNode = oldSerialized.objects.find(object => object.type === "PaperTable") as unknown as Record<string, unknown>;
    expect("merges" in oldNode).toBe(false);
    expect(oldNode.cells).toEqual([["资产名称", "A12"], ["型号规格", ""], ["资产编号", ""]]);
    await selectTableOnCanvas();
    await click(selectMode("cells"));
    await changeSelect("#pp-table-sel-row-end", "3");
    await changeSelect("#pp-table-sel-col-end", "1");
    await click(actionButton("merge-cells"));
    await click(confirmApply());
    expect(tableObject()!.merges).toEqual([{ row: 0, column: 0, rowSpan: 3, columnSpan: 1 }]);
    expect(tableObject()!.cells[0][0]).toBe("资产名称\n型号规格\n资产编号");
  });

  it("keeps a merged 4×3 nameplate fitted and aligned with A09 content rotation at both resolutions", async () => {
    const cases = [
      { dpmm: 8, width: 400, height: 240 },
      { dpmm: 11.81, width: 591, height: 354 },
    ] as const;
    for (const item of cases) {
      const template = templateWith(
        { size: { width: item.width, height: item.height }, dpmm: item.dpmm },
        [mergedFixture(item.width, item.height)],
        { title: `Merged fit ${item.dpmm}` },
      );
      await importTemplate(template, 1);
      await settle();
      let table = tableObject()!;
      expect(table.merges).toEqual([{ row: 0, column: 0, rowSpan: 4, columnSpan: 1 }]);
      const initialAngle = table.angle;
      const initialCells = table.cells;
      await selectTableOnCanvas();
      const fitButton = document.querySelector<HTMLButtonElement>("#pp-table-fit")!;
      await click(fitButton);
      table = tableObject()!;
      expect(table.scaleX).toBeCloseTo(table.scaleY, 8);
      const bounds = canvas.getObjectCenterBounds(table);
      const rect = table.getBoundingRect();
      expect(rect.left).toBeGreaterThanOrEqual(bounds.startX - 0.01);
      expect(rect.top).toBeGreaterThanOrEqual(bounds.startY - 0.01);
      expect(rect.left + rect.width).toBeLessThanOrEqual(bounds.startX + bounds.width + 0.01);
      expect(rect.top + rect.height).toBeLessThanOrEqual(bounds.startY + bounds.height + 0.01);
      expect(table.getCenterPoint().x).toBeCloseTo(bounds.startX + bounds.width / 2, 5);
      expect(table.getCenterPoint().y).toBeCloseTo(bounds.startY + bounds.height / 2, 5);
      expect(table.merges).toEqual([{ row: 0, column: 0, rowSpan: 4, columnSpan: 1 }]);
      expect(table.cells).toEqual(initialCells);
      const fittedSnapshot = CanvasUtils.serializeCanvas(canvas);
      const fittedNode = fittedSnapshot.objects.find(object => object.type === "PaperTable") as unknown as Record<string, unknown>;
      expect(fittedNode.merges).toBeTruthy();
      expect(JSON.stringify(fittedSnapshot)).not.toMatch(/selection|columnHeader|rowHeader|tableOverlay/);
      await click(undoButton());
      await vi.waitFor(() => expect(tableObject()!.scaleX).toBeCloseTo(1.7, 8));
      await click(redoButton());
      await vi.waitFor(() => expect(CanvasUtils.serializeCanvas(canvas)).toEqual(fittedSnapshot));

      // A09: rotate paper and content together; local merge geometry follows.
      table = tableObject()!;
      const angleBeforeRotate = table.angle;
      const centerBeforeRotate = table.getCenterPoint();
      // The paper swap control lives in the paper properties shown when no
      // object is selected; Escape deselects without touching the draft.
      if (canvas.getActiveObject()) {
        const area = document.querySelector<HTMLElement>(".canvas-area")!;
        area.focus();
        area.dispatchEvent(new KeyboardEvent("keydown", { key: "Escape", bubbles: true, cancelable: true }));
        await settle();
      }
      expect(canvas.getActiveObject()).toBeFalsy();
      const swap = document.querySelector<HTMLButtonElement>(".rotate-paper")!;
      await click(swap);
      await vi.waitFor(() => expect(document.querySelector('[role="dialog"]')).toBeTruthy());
      await settle();
      const choices = [...document.querySelectorAll<HTMLButtonElement>('[role="dialog"] .choice')];
      expect(choices).toHaveLength(2);
      await click(choices[1]);
      await settle();
      table = tableObject()!;
      const normalized = ((table.angle - angleBeforeRotate) % 360 + 360) % 360;
      expect(Math.abs(normalized - 90) < 1e-6).toBe(true);
      expect(table.merges).toEqual([{ row: 0, column: 0, rowSpan: 4, columnSpan: 1 }]);
      expect(table.cells).toEqual(initialCells);
      expect(propsInput("#pp-lw").value).toBe("30.0");
      expect(propsInput("#pp-lh").value).toBe("50.0");
      const rotatedNode = CanvasUtils.serializeCanvas(canvas).objects
        .find(object => object.type === "PaperTable") as unknown as Record<string, unknown>;
      expect(rotatedNode.merges).toEqual([{ row: 0, column: 0, rowSpan: 4, columnSpan: 1 }]);
      expect(JSON.stringify(rotatedNode)).not.toMatch(/selection|columnHeader|rowHeader|tableOverlay/);
      const rotatedCenter = table.getCenterPoint();
      expect(rotatedCenter.x).toBeGreaterThanOrEqual(0);
      expect(rotatedCenter.y).toBeGreaterThanOrEqual(0);
      expect(Number.isFinite(rotatedCenter.x) && Number.isFinite(rotatedCenter.y)).toBe(true);
      expect(Number.isFinite(centerBeforeRotate.x)).toBe(true);
      // Rotating is one undoable step and restores the original paper/table.
      await click(undoButton());
      await vi.waitFor(() => expect(tableObject()!.angle).toBeCloseTo(initialAngle, 5));
      expect(propsInput("#pp-lw").value).toBe("50.0");
      expect(tableObject()!.merges).toEqual([{ row: 0, column: 0, rowSpan: 4, columnSpan: 1 }]);
      await click(redoButton());
      await vi.waitFor(() => expect(propsInput("#pp-lw").value).toBe("30.0"));
      // Fit still keeps the rotated merged table inside the rotated paper.
      if (!(canvas.getActiveObject() instanceof PaperTable)) {
        await selectTableOnCanvas();
      }
      await click(document.querySelector<HTMLButtonElement>("#pp-table-fit")!);
      table = tableObject()!;
      expect(table.scaleX).toBeCloseTo(table.scaleY, 8);
      expect(table.merges).toEqual([{ row: 0, column: 0, rowSpan: 4, columnSpan: 1 }]);
      expect(table.cells).toEqual(initialCells);
      const fittedRotation = ((table.angle - angleBeforeRotate) % 360 + 360) % 360;
      expect(Math.abs(fittedRotation - normalized) < 1e-6).toBe(true);
    }
  });

  it("updates the open merge confirmation in English, traps focus and keeps keyboard controls reachable", async () => {
    await click(toolButton("table"));
    await click(selectMode("cells"));
    await changeSelect("#pp-table-sel-row-end", "2");
    await changeSelect("#pp-table-sel-col-end", "2");
    const mergeButton = actionButton("merge-cells");
    mergeButton.focus();
    await click(mergeButton);
    expect(confirmDialog()).toBeTruthy();
    localStorage.setItem("locale", "en");
    window.dispatchEvent(new StorageEvent("storage", { key: "locale", newValue: "en" }));
    await settle();
    expect(confirmDialog()!.getAttribute("lang")).toBe("en");
    expect(confirmDialog()!.querySelector("#table-confirm-title")!.textContent)
      .toBe(paperTableText.en.mergeConfirmTitle);
    expect(confirmDialog()!.querySelector("#table-confirm-message")!.textContent)
      .toBe(paperTableText.en.mergeConfirmMessage(2));
    expect(confirmDialog()!.querySelector(".table-confirm-apply")!.textContent!.trim())
      .toBe(paperTableText.en.confirmMerge);
    expect(confirmDialog()!.querySelector(".table-confirm-cancel")!.textContent!.trim())
      .toBe(paperTableText.en.cancel);
    expect(confirmDialog()!.querySelector(".items .location")!.textContent)
      .toContain(paperTableText.en.cellLocation(1, 1));
    expect(document.querySelector("[data-table-select-mode='all']")!.textContent!.trim())
      .toBe(paperTableText.en.selectAll);
    expect(document.querySelector("[data-table-select-mode='cells']")!.textContent!.trim())
      .toBe(paperTableText.en.selectCells);
    expect(actionButton("insert-row-above").textContent!.trim()).toBe(paperTableText.en.insertRowAbove);
    expect(actionButton("merge-cells").textContent!.trim()).toBe(paperTableText.en.mergeCells);
    expect(document.querySelector("[data-paper-table-arrange]")!.getAttribute("aria-label"))
      .toBeNull();
    expect(document.querySelector("[data-paper-table-arrange] .table-actions")!.getAttribute("aria-label"))
      .toBe(paperTableText.en.actions);
    // Tab cycles inside the confirmation and Escape cancels back to the opener.
    const dialog = confirmDialog()!;
    const focusable = [...dialog.querySelectorAll<HTMLButtonElement>("button")];
    expect(focusable.every(button => button.tabIndex >= 0)).toBe(true);
    dialog.dispatchEvent(new KeyboardEvent("keydown", { key: "Tab", bubbles: true, cancelable: true }));
    expect(dialog.contains(document.activeElement)).toBe(true);
    dialog.dispatchEvent(new KeyboardEvent("keydown", { key: "Escape", bubbles: true, cancelable: true }));
    await settle();
    expect(confirmDialog()).toBeNull();
    expect(document.activeElement).toBe(mergeButton);
    expect(tableObject()!.merges).toEqual([]);

    // All arrange buttons and range controls are keyboard-focusable buttons/selects.
    const controls = [...document.querySelectorAll<HTMLElement>("[data-paper-table-arrange] button, [data-paper-table-arrange] select")];
    expect(controls.length).toBeGreaterThanOrEqual(12);
    for (const control of controls) {
      expect(control.tabIndex, control.id || control.textContent || "").toBeGreaterThanOrEqual(0);
      expect(control.tagName === "BUTTON" || control.tagName === "SELECT").toBe(true);
    }
    changeSelect("#pp-table-sel-col-end", "2");
    expect(document.querySelector("[data-paper-table-arrange] select")!.getAttribute("aria-label")).toBeNull();
    // Language switch back updates the panel copy without losing selection.
    localStorage.setItem("locale", "zh_cn");
    window.dispatchEvent(new StorageEvent("storage", { key: "locale", newValue: "zh_cn" }));
    await settle();
    expect(actionButton("insert-row-above").textContent!.trim()).toBe(paperTableText.zh_cn.insertRowAbove);
    expect(selectionSummary()).toBe(paperTableText.zh_cn.selectionCellsSummary(1, 1, 2, 2));
  });


  it("preserves merged text and adds fit markers when deleting rows or columns collapses or shrinks merges", async () => {
    const sampleTable = (overrides: Record<string, unknown> = {}) => new PaperTable({
      cells: [["AAA\nBBB\nZZZ", "", ""], ["", "", ""], ["", "", ""]],
      columnWidths: [106, 108, 106],
      rowHeights: [64, 64, 64],
      fontSize: 27,
      lineHeight: 1.2,
      strokeWidth: 2,
      left: 40,
      top: 24,
      originX: "left",
      originY: "top",
      merges: [{ row: 0, column: 0, rowSpan: 1, columnSpan: 3 }],
      ...overrides,
    }).toObject();
    const importTable = async (table: Record<string, unknown>, title: string) => {
      await importTemplate(templateWith(
        { size: { width: 400, height: 240 }, dpmm: 8 },
        [JSON.parse(JSON.stringify(table))],
        { title },
      ), 1);
      await settle();
      await selectTableOnCanvas();
    };
    const paintedLines = (table: PaperTable) => paintTableLines(table)
      .filter(entry => /^(AAA|BBB|ZZZ|XXX)$/.test(entry.text));
    const paintedSize = (painted: Array<{ font: string }>) =>
      Number(/([0-9.]+)px/.exec(painted[0].font)![1]);

    // Horizontal merge: deleting columns 2-3 keeps the anchor text and marks
    // the collapsed single cell for split-style adaptive fit.
    await importTable(sampleTable(), "Collapse columns keep anchor");
    await click(selectMode("columns"));
    await changeSelect("#pp-table-sel-col-start", "2");
    await changeSelect("#pp-table-sel-col-end", "3");
    await click(actionButton("delete-columns"));
    expect(confirmDialog()).toBeNull();
    let table = tableObject()!;
    expect(table.columnWidths).toEqual([106]);
    expect(table.merges).toEqual([]);
    expect(table.cells[0][0]).toBe("AAA\nBBB\nZZZ");
    expect(table.autoFitCells).toEqual([{ row: 0, column: 0 }]);
    let painted = paintedLines(table);
    expect(painted.map(entry => entry.text)).toEqual(["AAA", "BBB", "ZZZ"]);
    expect(paintedSize(painted)).toBeGreaterThanOrEqual(paperTableSplitMinFontSize(27));
    expect(paintedSize(painted)).toBeLessThan(27);
    const collapsedSnapshot = CanvasUtils.serializeCanvas(canvas);
    const collapsedNode = collapsedSnapshot.objects
      .find(object => object.type === "PaperTable") as unknown as Record<string, unknown>;
    expect(collapsedNode.merges).toBeUndefined();
    expect(collapsedNode.autoFitCells).toEqual([{ row: 0, column: 0 }]);
    expect(collapsedNode.cells).toEqual([["AAA\nBBB\nZZZ"], [""], [""]]);
    const reopened = new PaperTable(JSON.parse(JSON.stringify(collapsedNode)) as never);
    expect(paintedLines(reopened).map(entry => entry.text)).toEqual(["AAA", "BBB", "ZZZ"]);
    const alternate = JSON.parse(JSON.stringify(collapsedNode));
    alternate.cells[0][0] = "AAA\nBBB\nXXX";
    const alternateTable = new PaperTable(alternate as never);
    expect(paintedLines(alternateTable).map(entry => entry.text)).toEqual(["AAA", "BBB", "XXX"]);
    await click(undoButton());
    await vi.waitFor(() => expect(tableObject()!.merges)
      .toEqual([{ row: 0, column: 0, rowSpan: 1, columnSpan: 3 }]));
    await click(redoButton());
    await vi.waitFor(() => expect(CanvasUtils.serializeCanvas(canvas)).toEqual(collapsedSnapshot));

    // Moving the anchor by deleting columns 1-2 preserves the same text.
    await importTable(sampleTable(), "Collapse columns move anchor");
    await click(selectMode("columns"));
    await changeSelect("#pp-table-sel-col-start", "1");
    await changeSelect("#pp-table-sel-col-end", "2");
    await click(actionButton("delete-columns"));
    expect(confirmDialog()).toBeNull();
    table = tableObject()!;
    expect(table.columnWidths).toEqual([106]);
    expect(table.merges).toEqual([]);
    expect(table.cells[0][0]).toBe("AAA\nBBB\nZZZ");
    expect(table.autoFitCells).toEqual([{ row: 0, column: 0 }]);
    expect(paintedLines(table).map(entry => entry.text)).toEqual(["AAA", "BBB", "ZZZ"]);

    // A merge that survives with fewer columns stays merged and uses the
    // merged readability floor without an unnecessary per-cell marker.
    await importTable(sampleTable(), "Shrink horizontal merge");
    await click(selectMode("columns"));
    await changeSelect("#pp-table-sel-col-start", "2");
    await changeSelect("#pp-table-sel-col-end", "2");
    await click(actionButton("delete-columns"));
    expect(confirmDialog()).toBeNull();
    table = tableObject()!;
    expect(table.columnWidths).toEqual([106, 106]);
    expect(table.merges).toEqual([{ row: 0, column: 0, rowSpan: 1, columnSpan: 2 }]);
    expect(table.cells[0][0]).toBe("AAA\nBBB\nZZZ");
    expect(table.autoFitCells).toEqual([]);
    painted = paintedLines(table);
    expect(painted.map(entry => entry.text)).toEqual(["AAA", "BBB", "ZZZ"]);
    expect(paintedSize(painted)).toBeGreaterThanOrEqual(paperTableMergedMinFontSize(27));
    expect(paintedSize(painted)).toBeLessThan(27);

    // Vertical merge: deleting rows 2-3 or rows 1-2 collapses to one cell
    // with the same split-origin fit protection and preserved anchor text.
    for (const [title, start, end] of [
      ["Collapse rows keep anchor", "2", "3"],
      ["Collapse rows move anchor", "1", "2"],
    ] as const) {
      await importTable(sampleTable({
        cells: [["AAA\nBBB\nZZZ", "", ""], ["", "", ""], ["", "", ""]],
        merges: [{ row: 0, column: 0, rowSpan: 3, columnSpan: 1 }],
      }), title);
      await click(selectMode("rows"));
      await changeSelect("#pp-table-sel-row-start", start);
      await changeSelect("#pp-table-sel-row-end", end);
      await click(actionButton("delete-rows"));
      expect(confirmDialog()).toBeNull();
      table = tableObject()!;
      expect(table.rowHeights).toEqual([64]);
      expect(table.merges).toEqual([]);
      expect(table.cells[0][0]).toBe("AAA\nBBB\nZZZ");
      expect(table.autoFitCells).toEqual([{ row: 0, column: 0 }]);
      painted = paintedLines(table);
      expect(painted.map(entry => entry.text)).toEqual(["AAA", "BBB", "ZZZ"]);
      expect(paintedSize(painted)).toBeGreaterThanOrEqual(paperTableSplitMinFontSize(27));
      expect(paintedSize(painted)).toBeLessThan(27);
    }
  });

  it("confirms only truly discarded merge text and rejects unreadable delete shrink in both languages", async () => {
    const sampleTable = new PaperTable({
      cells: [
        ["AAA\nBBB\nZZZ", "", ""],
        ["DROP\nME", "", ""],
        ["", "", "TAIL"],
      ],
      columnWidths: [106, 108, 106],
      rowHeights: [64, 64, 64],
      fontSize: 27,
      lineHeight: 1.2,
      strokeWidth: 2,
      left: 40,
      top: 24,
      originX: "left",
      originY: "top",
      merges: [
        { row: 0, column: 0, rowSpan: 1, columnSpan: 3 },
        { row: 1, column: 0, rowSpan: 1, columnSpan: 2 },
      ],
    }).toObject();
    await importTemplate(templateWith(
      { size: { width: 400, height: 240 }, dpmm: 8 },
      [JSON.parse(JSON.stringify(sampleTable))],
      { title: "Wholly deleted merge" },
    ), 1);
    await settle();
    await selectTableOnCanvas();
    await click(selectMode("columns"));
    await changeSelect("#pp-table-sel-col-start", "1");
    await changeSelect("#pp-table-sel-col-end", "2");
    const beforeDelete = CanvasUtils.serializeCanvas(canvas);
    const undoBefore = undoButton().disabled;
    const redoBefore = redoButton().disabled;
    const deleteButton = actionButton("delete-columns");
    deleteButton.focus();
    await click(deleteButton);
    expect(confirmDialog()!.dataset.tableConfirmKind).toBe("delete-cols");
    expect(confirmDialog()!.querySelector("#table-confirm-message")!.textContent).toContain("1");
    const items = [...confirmDialog()!.querySelectorAll(".items li")].map(element => element.textContent).join("|");
    expect(items).toContain("DROP");
    expect(items).toContain("ME");
    expect(items).not.toContain("AAA");
    expect(items).not.toContain("ZZZ");
    await click(confirmCancel());
    expect(CanvasUtils.serializeCanvas(canvas)).toEqual(beforeDelete);
    expect(undoButton().disabled).toBe(undoBefore);
    expect(redoButton().disabled).toBe(redoBefore);
    expect(document.activeElement).toBe(deleteButton);
    await click(deleteButton);
    await click(confirmApply());
    let table = tableObject()!;
    expect(table.columnCount).toBe(1);
    expect(table.merges).toEqual([]);
    expect(table.autoFitCells).toEqual([{ row: 0, column: 0 }]);
    expect(table.cells).toEqual([["AAA\nBBB\nZZZ"], [""], ["TAIL"]]);
    expect(paintTableLines(table).filter(entry => /^(AAA|BBB|ZZZ)$/.test(entry.text))
      .map(entry => entry.text)).toEqual(["AAA", "BBB", "ZZZ"]);
    await click(undoButton());
    await vi.waitFor(() => expect(tableObject()!.merges).toHaveLength(2));
    expect(tableObject()!.cells[1][0]).toBe("DROP\nME");
    expect(tableObject()!.cells[2][2]).toBe("TAIL");
    await click(redoButton());
    await vi.waitFor(() => expect(tableObject()!.columnCount).toBe(1));

    // A legacy merged draft whose text cannot stay readable after shrinking
    // is rejected before any dialog confirmation, draft or history change.
    const crowdedLines = Array.from({ length: 12 }, (_, index) => `L${index + 1}`).join("\n");
    const crowdedTable = new PaperTable({
      cells: [[crowdedLines, "", ""], ["", "", ""], ["", "", ""]],
      columnWidths: [106, 106, 106],
      rowHeights: [56, 56, 56],
      merges: [{ row: 0, column: 0, rowSpan: 1, columnSpan: 3 }],
      fontSize: 27,
      lineHeight: 1.2,
      strokeWidth: 2,
      left: 40,
      top: 24,
      originX: "left",
      originY: "top",
    }).toObject();
    await importTemplate(templateWith(
      { size: { width: 400, height: 240 }, dpmm: 8 },
      [JSON.parse(JSON.stringify(crowdedTable))],
      { title: "Unreadable delete shrink" },
    ), 1);
    await settle();
    await selectTableOnCanvas();
    const beforeReject = CanvasUtils.serializeCanvas(canvas);
    const undoBeforeReject = undoButton().disabled;
    const redoBeforeReject = redoButton().disabled;
    for (const [title, start, end] of [
      ["shrunk merge", "2", "2"],
      ["collapsed merge", "2", "3"],
    ] as const) {
      await click(selectMode("columns"));
      await changeSelect("#pp-table-sel-col-start", start);
      await changeSelect("#pp-table-sel-col-end", end);
      const rejectButton = actionButton("delete-columns");
      rejectButton.focus();
      await click(rejectButton);
      expect(confirmDialog()!.dataset.tableConfirmKind, title).toBe("error");
      expect(confirmDialog()!.querySelector("#table-confirm-title")!.textContent, title)
        .toBe(paperTableText.zh_cn.operationErrorTitle);
      expect(confirmDialog()!.querySelector("#table-confirm-message")!.textContent, title)
        .toBe(paperTableOperationReasonText({ code: "delete-text-does-not-fit" }, "zh-CN"));
      expect(confirmDialog()!.querySelector(".table-confirm-apply")).toBeNull();
      expect(CanvasUtils.serializeCanvas(canvas), title).toEqual(beforeReject);
      expect(undoButton().disabled, title).toBe(undoBeforeReject);
      expect(redoButton().disabled, title).toBe(redoBeforeReject);
      localStorage.setItem("locale", "en");
      window.dispatchEvent(new StorageEvent("storage", { key: "locale", newValue: "en" }));
      await settle();
      expect(confirmDialog()!.querySelector("#table-confirm-message")!.textContent, title)
        .toBe(paperTableOperationReasonText({ code: "delete-text-does-not-fit" }, "en"));
      await click(confirmCancel());
      expect(confirmDialog()).toBeNull();
      expect(document.activeElement, title).toBe(rejectButton);
      expect(CanvasUtils.serializeCanvas(canvas), title).toEqual(beforeReject);
      localStorage.setItem("locale", "zh_cn");
      window.dispatchEvent(new StorageEvent("storage", { key: "locale", newValue: "zh_cn" }));
      await settle();
    }
  });
});

describe("paper table collapsible row and column sizes", () => {
  it("starts collapsed and expands to edit every row, column and line value in both languages", async () => {
    await click(toolButton("table"));
    const table = tableObject()!;
    const details = () => document.querySelector<HTMLDetailsElement>('[data-section="table-layout"]')!;
    expect(details()).toBeTruthy();
    expect(details().open).toBe(false);
    const summary = details().querySelector<HTMLElement>("summary")!;
    expect(summary.textContent?.trim()).toBe(paperTableText.zh_cn.layout);
    const tableSec = () => document.querySelector<HTMLElement>(".table-props")!;
    expect(tableSec().querySelector(":scope > h3")?.textContent?.trim())
      .toBe(paperTableText.zh_cn.panelTitle);
    // Existing hints and all controls stay available; only the size group folds.
    expect(tableSec().querySelector(":scope > p.hint")?.textContent).toBe(paperTableText.zh_cn.panelEditHint);
    expect(details().querySelectorAll("input[id^='pp-table-row-']")).toHaveLength(table.rowCount);
    expect(details().querySelectorAll("input[id^='pp-table-col-']")).toHaveLength(table.columnCount);
    const valueOf = (id: string) => details().querySelector<HTMLInputElement>(id)!.value;
    const ids = [
      ...Array.from({ length: table.rowCount }, (_, index) => `#pp-table-row-${index + 1}`),
      ...Array.from({ length: table.columnCount }, (_, index) => `#pp-table-col-${index + 1}`),
      "#pp-table-line",
    ];
    expect(ids.every(id => Number(valueOf(id)) > 0)).toBe(true);
    const before = ids.map(valueOf);

    summary.focus();
    expect(document.activeElement).toBe(summary);
    summary.click();
    await settle();
    if (!details().open) {
      details().open = true;
      details().dispatchEvent(new Event("toggle"));
      await settle();
    }
    expect(details().open).toBe(true);

    const rowInput = details().querySelector<HTMLInputElement>("#pp-table-row-2")!;
    const previousHeight = table.rowHeights[1];
    changeValue(rowInput, String(Number(rowInput.value) + 2));
    await settle();
    expect(table.rowHeights[1]).toBeGreaterThan(previousHeight);
    expect(details().querySelector("#pp-table-row-2")).toBe(rowInput);

    const colInput = details().querySelector<HTMLInputElement>("#pp-table-col-1")!;
    const previousWidth = table.columnWidths[0];
    changeValue(colInput, String(Number(colInput.value) + 3));
    await settle();
    expect(table.columnWidths[0]).toBeGreaterThan(previousWidth);

    const lineInput = details().querySelector<HTMLInputElement>("#pp-table-line")!;
    changeValue(lineInput, "3.5");
    await settle();
    expect(table.strokeWidth).toBe(3.5);

    const edited = ids.map(valueOf);
    expect(edited[0]).toBe(before[0]);
    expect(edited[1]).not.toBe(before[1]);
    expect(edited[3]).not.toBe(before[3]);
    expect(edited[5]).toBe("3.5");

    localStorage.setItem("locale", "en");
    window.dispatchEvent(new StorageEvent("storage", { key: "locale", newValue: "en" }));
    await settle();
    expect(details().open).toBe(true);
    expect(summary.textContent?.trim()).toBe(paperTableText.en.layout);
    expect(tableSec().querySelector(":scope > p.hint")?.textContent).toBe(paperTableText.en.panelEditHint);
    expect(ids.map(valueOf)).toEqual(edited);

    // Collapsing keeps every control and the edited values in place.
    details().open = false;
    details().dispatchEvent(new Event("toggle"));
    await settle();
    expect(details().open).toBe(false);
    expect(ids.map(valueOf)).toEqual(edited);
    expect(tableObject()!.rowHeights[1]).toBe(table.rowHeights[1]);
    expect(tableObject()!.strokeWidth).toBe(3.5);
  });
});
