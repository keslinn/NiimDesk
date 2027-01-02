// @vitest-environment happy-dom
import { readFileSync } from "node:fs";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { flushSync, mount, tick, unmount } from "svelte";
import * as fabric from "fabric";
import App from "./App.svelte";
import { configureFabric } from "./defaults";
import { CustomCanvas } from "./fabric-object/custom_canvas";
import { TextboxExt } from "./fabric-object/textbox-ext";
import PaperTable from "./fabric-object/paper_table";
import Barcode from "./fabric-object/barcode";
import { CanvasUtils } from "./utils/canvas_utils";
import { FileUtils } from "./utils/file_utils";
import { EditorSelection } from "./fabric-object/editor_selection";
import { ExportedLabelTemplateSchema, type ExportedLabelTemplate } from "./types";
import { topbarText } from "$/locale/topbar";
import { libraryText } from "$/locale/library";
import { propsPanelText } from "$/locale/props_panel";
import { barcodeText } from "$/locale/barcode";
import { paperTableText } from "$/locale/paper_table";
import {
  FONT_SIZE_PRESETS_PT,
  formatFontSizePt,
  pixelsForPoints,
  pointsForPixels,
} from "./utils/font_size_pt";

let app: ReturnType<typeof mount> | undefined;
let canvas: CustomCanvas;

async function settle() {
  await tick();
  await new Promise(resolve => setTimeout(resolve, 0));
  await tick();
}

async function remountApp(setup: () => void = () => {}) {
  if (app) await unmount(app);
  app = undefined;
  document.body.replaceChildren();
  localStorage.clear();
  window.history.replaceState(null, "", "/");
  setup();
  app = mount(App, { target: document.body });
  flushSync();
  await settle();
}

const activeTopbar = () => document.documentElement.lang === "en" ? topbarText.en : topbarText.zh_cn;
const activeLibrary = () => document.documentElement.lang === "en" ? libraryText.en : libraryText.zh_cn;
const toolButton = (kind: string) => document.querySelector<HTMLButtonElement>(`.rail .tool[data-tool="${kind}"]`)!;
const propsInput = (selector: string) => document.querySelector<HTMLInputElement>(`.props ${selector}`)!;
const undoButton = () => document.querySelector<HTMLButtonElement>(".undo-cluster .icon-btn:first-child")!;
const redoButton = () => document.querySelector<HTMLButtonElement>(".undo-cluster .icon-btn:last-child")!;
const topButton = (text: string) =>
  [...document.querySelectorAll<HTMLButtonElement>(".topbar button")]
    .find(button => button.textContent!.trim() === text)!;
const buttonByText = (text: string) =>
  [...document.querySelectorAll<HTMLButtonElement>("button")]
    .find(button => button.textContent!.trim() === text)!;

const click = async (element: HTMLButtonElement | null | undefined) => {
  expect(element).toBeTruthy();
  expect(element!.disabled).toBe(false);
  element!.click();
  await settle();
};

const changeValue = async (element: HTMLInputElement | HTMLSelectElement, value: string) => {
  element.focus();
  element.value = value;
  element.dispatchEvent(new Event("change", { bubbles: true }));
  await settle();
};

const draftSize = (input: HTMLInputElement, value: string) => {
  input.focus();
  input.value = value;
  input.dispatchEvent(new Event("input", { bubbles: true }));
};

const fieldFor = (id: string) => document.querySelector<HTMLDivElement>(`#${id}`)!.closest(".font-size-field")!;
const stepButton = (id: string, selector: ".decrement" | ".increment" | ".dropdown") =>
  fieldFor(id).querySelector<HTMLButtonElement>(selector)!;

const addedTexts = () => canvas.getObjects()
  .filter((object): object is TextboxExt => object instanceof TextboxExt && object.text === "Text");
const activeText = () => canvas.getActiveObject() as TextboxExt;
async function addText() {
  toolButton("text").click();
  await settle();
  return canvas.getObjects().at(-1) as TextboxExt;
}
async function selectObjects(objects: fabric.FabricObject[]) {
  canvas.discardActiveObject();
  canvas.setActiveObject(new EditorSelection(objects, { canvas }));
  await settle();
}
async function selectObject(object: fabric.FabricObject) {
  canvas.discardActiveObject();
  canvas.setActiveObject(object);
  await settle();
}
async function changeLocale(value: "zh_cn" | "en") {
  localStorage.setItem("locale", value);
  window.dispatchEvent(new StorageEvent("storage", { key: "locale", newValue: value }));
  await settle();
}

function templateWith(label: Record<string, unknown>, objects: unknown[], title = "Font size fixture"): ExportedLabelTemplate {
  return ExportedLabelTemplateSchema.parse({
    title,
    label: {
      printDirection: "top",
      dpmm: 8,
      size: { width: 400, height: 240 },
      ...label,
    },
    canvas: { version: "7.4.0", objects },
  });
}

async function importTemplate(template: ExportedLabelTemplate, expectedObjects: number) {
  vi.spyOn(FileUtils, "pickAndReadSingleTextFile").mockResolvedValueOnce(JSON.stringify(template));
  await click(topButton(activeTopbar().library));
  await click(buttonByText(activeLibrary().importLabel));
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
  if (app) await unmount(app);
  app = undefined;
  vi.restoreAllMocks();
  Reflect.deleteProperty(document, "fonts");
  window.history.replaceState(null, "", "/");
});

describe("font size in points across the property panel", () => {
  it("opens the built-in NiimDesk starter at 12 pt for the default paper and keeps inserted text defaults", async () => {
    const starter = canvas.getObjects()[0] as TextboxExt;
    expect(canvas.getObjects()).toHaveLength(1);
    expect(starter.text).toBe("NiimDesk");
    expect(starter.fontSize).toBe(pixelsForPoints(12, 8));
    expect(starter.fontSize).not.toBe(32);
    expect(starter.getCenterPoint().x).toBeCloseTo(400 / 2, 6);
    expect(starter.getCenterPoint().y).toBeCloseTo(240 / 2, 6);
    await selectObject(starter);
    expect(propsInput("#pp-fs").value).toBe("12");

    const inserted = await addText();
    expect(inserted.fontSize).toBe(24);
    expect(propsInput("#pp-fs").value).toBe(formatFontSizePt(pointsForPixels(24, 8)));
  });

  it("sets the starter to 12 pt on an 11.81 dpmm default paper without changing its center", async () => {
    await remountApp(() => {
      localStorage.setItem("last_label_props", JSON.stringify({
        printDirection: "top",
        dpmm: 11.81,
        size: { width: 591, height: 354 },
      }));
    });
    const starter = canvas.getObjects()[0] as TextboxExt;
    expect(starter.text).toBe("NiimDesk");
    expect(starter.fontSize).toBe(pixelsForPoints(12, 11.81));
    expect(starter.fontSize).not.toBe(32);
    expect(starter.getCenterPoint().x).toBeCloseTo(591 / 2, 6);
    expect(starter.getCenterPoint().y).toBeCloseTo(354 / 2, 6);
    await selectObject(starter);
    expect(propsInput("#pp-fs").value).toBe("12");
  });

  it("leaves a saved NiimDesk draft at its original 32 px and 11.34 pt value on import", async () => {
    const old = templateWith(
      { dpmm: 8, size: { width: 400, height: 240 } },
      [{ type: "Textbox", text: "NiimDesk", fontFamily: "Noto Sans Variable", fontSize: 32, width: 160, left: 100, top: 80 }],
    );
    await importTemplate(old, 1);
    const text = canvas.getObjects()[0] as TextboxExt;
    expect(text.text).toBe("NiimDesk");
    expect(text.fontSize).toBe(32);
    await selectObject(text);
    expect(propsInput("#pp-fs").value).toBe("11.34");
    expect(CanvasUtils.serializeCanvas(canvas).objects[0]).toMatchObject({ text: "NiimDesk", fontSize: 32 });
  });

  it("keeps a custom default template's NiimDesk text untouched instead of applying the starter size", async () => {
    const custom = templateWith(
      { dpmm: 8, size: { width: 400, height: 240 } },
      [{ type: "Textbox", text: "NiimDesk", fontFamily: "Noto Sans Variable", fontSize: 32, width: 160, left: 100, top: 80 }],
      "Custom NiimDesk default",
    );
    await remountApp(() => {
      localStorage.setItem("default_template", JSON.stringify(custom));
    });
    await vi.waitFor(() => {
      const objects = canvas.getObjects();
      expect(objects).toHaveLength(1);
      expect((objects[0] as TextboxExt).fontSize).toBe(32);
    });
    await settle();
    const text = canvas.getObjects()[0] as TextboxExt;
    expect(text.text).toBe("NiimDesk");
    expect(text.fontSize).toBe(32);
    await selectObject(text);
    expect(propsInput("#pp-fs").value).toBe("11.34");
  });

  it("scopes the wider 13px title and 14px value row to single and bulk text size only", async () => {
    const propsSource = readFileSync("src/components/PropsPanel.svelte", "utf8");
    const propsStyle = propsSource.slice(propsSource.indexOf("<style>"), propsSource.indexOf("</style>"));
    expect((propsSource.match(/class="size-row"/g) ?? [])).toHaveLength(2);
    expect(propsStyle).toMatch(
      /\.size-row \.field\s*\{[^}]*display:\s*grid;[^}]*grid-template-columns:\s*63px minmax\(0,\s*1fr\);[^}]*column-gap:\s*6px;[^}]*align-items:\s*center;[^}]*--fs-value-font-size:\s*14px;[^}]*\}/s,
    );
    expect(propsStyle).toMatch(/\.size-row \.field label\s*\{[^}]*font:\s*600 13px var\(--font-ui\);/s);
    expect(propsStyle).toMatch(/\.typography \.field label\s*\{[^}]*font:\s*600 12px var\(--font-ui\);/s);
    expect(propsStyle).toMatch(/\.typography > \.size-row > \.field\s*\{\s*display:\s*block;\s*\}/s);
    expect(propsStyle).toMatch(/\.size-actions\s*\{[^}]*display:\s*flex;[^}]*flex-wrap:\s*nowrap;/s);
    expect(propsStyle).toMatch(/\.anchor-field\s*\{\s*grid-column:\s*1 \/ -1;\s*\}/s);
    expect(propsStyle).toMatch(/\.auto-width-field\s*\{[^}]*display:\s*flex;[^}]*justify-content:\s*space-between;/s);
    // Ordinary text labels match both equal-specificity rules, so the 13px size-row
    // title must be declared after the 12px typography title to win the cascade.
    const typographyRuleAt = propsStyle.indexOf(".typography .field label");
    const sizeRowRuleAt = propsStyle.indexOf(".size-row .field label");
    expect(sizeRowRuleAt).toBeGreaterThan(-1);
    expect(sizeRowRuleAt).toBeGreaterThan(typographyRuleAt);
    const sizeRowFont = propsStyle.slice(
      propsStyle.indexOf("{", sizeRowRuleAt) + 1,
      propsStyle.indexOf("}", sizeRowRuleAt),
    );
    expect(sizeRowFont).toMatch(/font:\s*600 13px var\(--font-ui\);/);

    const text = await addText();
    expect(fieldFor("pp-fs").closest(".size-row")).toBeTruthy();
    expect(fieldFor("pp-fs").closest(".typography")).toBeTruthy();
    expect(document.querySelector('label[for="pp-fs"]')!.closest(".size-row")).toBeTruthy();
    expect(document.querySelector('label[for="pp-fs"]')!.closest(".typography")).toBeTruthy();
    const title = document.querySelector('label[for="pp-fs"]')!;
    expect(title.closest(".size-actions")).toBeNull();
    const actions = title.closest(".size-row")!.querySelector(".size-actions")!;
    expect(actions.querySelector("#pp-fs")?.closest(".font-size-field")).toBeTruthy();
    expect(actions.querySelector("#pp-fill-label")).toBeTruthy();
    const second = await addText();
    second.set({ fontSize: 32 });
    second.setCoords();
    await selectObjects([text, second]);
    expect(fieldFor("pp-bulk-fs").closest(".size-row")).toBeTruthy();
    expect(fieldFor("pp-bulk-fs").closest(".typography")).toBeNull();
    expect(fieldFor("pp-bulk-fs").closest(".size-actions")).toBeNull();

    await click(toolButton("barcode"));
    expect(fieldFor("pp-bsize").closest(".size-row")).toBeNull();
    expect(fieldFor("pp-bsize").closest(".size-actions")).toBeNull();
    await click(toolButton("table"));
    expect(fieldFor("pp-table-fs").closest(".size-row")).toBeNull();
    expect(fieldFor("pp-table-fs").closest(".size-actions")).toBeNull();
  });

  it("shows pt with retained ids and zh/en controls in all four places, leaving other number fields alone", async () => {
    const text = await addText();
    const textField = propsInput("#pp-fs");
    expect(document.querySelector('label[for="pp-fs"]')!.textContent!.trim()).toBe(propsPanelText.zh_cn.text.size);
    expect(propsPanelText.zh_cn.text.size).toBe("字号 · pt");
    expect(textField.value).toBe(formatFontSizePt(pointsForPixels(text.fontSize, 8)));
    expect(textField.getAttribute("type")).toBe("number");
    expect(textField.getAttribute("min")).toBe(String(pointsForPixels(1, 8)));
    expect(textField.getAttribute("max")).toBe(String(pointsForPixels(999, 8)));
    expect(stepButton("pp-fs", ".decrement").getAttribute("aria-label"))
      .toBe(propsPanelText.zh_cn.text.fontSizeDecrease);
    expect(stepButton("pp-fs", ".increment").getAttribute("aria-label"))
      .toBe(propsPanelText.zh_cn.text.fontSizeIncrease);
    expect(stepButton("pp-fs", ".dropdown").getAttribute("aria-label"))
      .toBe(propsPanelText.zh_cn.text.fontSizePresets);

    // Other numeric fields keep the existing vertical NumberField control.
    const lineHeight = propsInput("#pp-lineheight");
    const lineField = lineHeight.closest(".number-field")!;
    expect(lineField.querySelectorAll('button[data-step]')).toHaveLength(2);
    expect(lineField.querySelector(".dropdown")).toBeNull();
    expect(lineHeight.value).toBe("1");
    await changeValue(lineHeight, "1.5");
    expect(activeText().lineHeight).toBe(1.5);
    await changeValue(lineHeight, "1");

    await click(toolButton("barcode"));
    const code = canvas.getActiveObject() as Barcode;
    expect(code).toBeInstanceOf(Barcode);
    expect(document.querySelector('label[for="pp-bsize"]')!.textContent!.trim()).toBe(barcodeText.zh_cn.size);
    expect(barcodeText.zh_cn.size).toBe("明文字号（pt）");
    expect(propsInput("#pp-bsize").value).toBe(formatFontSizePt(pointsForPixels(12, 8)));
    expect(fieldFor("pp-bsize").querySelector(".dropdown")).toBeTruthy();

    await click(toolButton("table"));
    const table = canvas.getActiveObject() as PaperTable;
    expect(table).toBeInstanceOf(PaperTable);
    expect(document.querySelector('label[for="pp-table-fs"]')!.textContent!.trim()).toBe(paperTableText.zh_cn.fontSize);
    expect(paperTableText.zh_cn.fontSize).toBe("字号 · pt");
    expect(propsInput("#pp-table-fs").value).toBe(formatFontSizePt(pointsForPixels(table.fontSize, 8)));
    expect(fieldFor("pp-table-fs").querySelector(".dropdown")).toBeTruthy();

    const first = await addText();
    const second = await addText();
    second.set({ fontSize: 32 });
    second.setCoords();
    await selectObjects([first, second]);
    expect(document.querySelector('label[for="pp-bulk-fs"]')!.textContent!.trim()).toBe(propsPanelText.zh_cn.text.size);
    expect(propsInput("#pp-bulk-fs").value).toBe("");
    expect(propsInput("#pp-bulk-fs").placeholder).toBe(propsPanelText.zh_cn.text.sizeMixed);
    expect(fieldFor("pp-bulk-fs").querySelector(".dropdown")).toBeTruthy();

    await changeLocale("en");
    expect(document.querySelector('label[for="pp-bulk-fs"]')!.textContent!.trim()).toBe(propsPanelText.en.text.size);
    expect(propsPanelText.en.text.size).toBe("Size · pt");
    expect(stepButton("pp-bulk-fs", ".dropdown").getAttribute("aria-label"))
      .toBe(propsPanelText.en.text.fontSizePresets);
  });

  it("uses the document design dpmm and never rewrites old pixels on open, blur, same display, language or selection changes", async () => {
    const old = templateWith(
      { dpmm: 8, printDpmm: 11.81, size: { width: 400, height: 240 } },
      [{ type: "Textbox", text: "Old px", fontFamily: "Noto Sans Variable", fontSize: 32, width: 160, left: 100, top: 80 }],
    );
    await importTemplate(old, 1);
    const text = canvas.getObjects()[0] as TextboxExt;
    expect(text.fontSize).toBe(32);
    await selectObject(text);
    const input = propsInput("#pp-fs");
    expect(input.value).toBe("11.34");
    expect(input.value).not.toBe(formatFontSizePt(pointsForPixels(32, 11.81)));
    const snapshot = CanvasUtils.serializeCanvas(canvas);

    // Opening and closing the dropdown only previews presets.
    stepButton("pp-fs", ".dropdown").click();
    await settle();
    expect(document.querySelector('[role="listbox"]')).toBeTruthy();
    document.querySelector<HTMLElement>('[role="listbox"]')!
      .dispatchEvent(new KeyboardEvent("keydown", { key: "Escape", bubbles: true, cancelable: true }));
    await settle();
    expect(document.querySelector('[role="listbox"]')).toBeNull();
    expect(CanvasUtils.serializeCanvas(canvas)).toEqual(snapshot);

    // Unchanged blur and a same-display submit leave the draft and history alone.
    input.focus();
    input.blur();
    await settle();
    await changeValue(input, "11.34");
    expect(text.fontSize).toBe(32);
    expect(CanvasUtils.serializeCanvas(canvas)).toEqual(snapshot);

    await changeLocale("en");
    expect(input.value).toBe("11.34");
    expect(document.querySelector('label[for="pp-fs"]')!.textContent!.trim()).toBe("Size · pt");
    expect(text.fontSize).toBe(32);
    expect(CanvasUtils.serializeCanvas(canvas)).toEqual(snapshot);

    // Changing selection discards an uncommitted draft instead of writing it.
    input.focus();
    input.value = "31";
    input.dispatchEvent(new Event("input", { bubbles: true }));
    await settle();
    const other = await addText();
    expect(text.fontSize).toBe(32);
    expect(other.fontSize).toBe(24);
    await selectObject(text);
    expect(propsInput("#pp-fs").value).toBe("11.34");
    expect(text.fontSize).toBe(32);
    const beforeEdit = CanvasUtils.serializeCanvas(canvas);

    // A real edit is one undo step; undo returns to the untouched old draft.
    await changeValue(propsInput("#pp-fs"), "50");
    expect(activeText().fontSize).toBe(pixelsForPoints(50, 8));
    await click(undoButton());
    expect(activeText().fontSize).toBe(32);
    await settle();
    expect(propsInput("#pp-fs").value).toBe("11.34");
    expect(CanvasUtils.serializeCanvas(canvas)).toEqual(beforeEdit);
    await click(redoButton());
    expect(activeText().fontSize).toBe(pixelsForPoints(50, 8));
    expect(propsInput("#pp-fs").value).toBe("50");
  });

  it("keeps design-dpmm points through an output resolution switch and discards another selection's draft", async () => {
    const old = templateWith(
      { dpmm: 8, size: { width: 400, height: 240 } },
      [{ type: "Textbox", text: "Old px", fontFamily: "Noto Sans Variable", fontSize: 32, width: 160, left: 100, top: 80 }],
    );
    await importTemplate(old, 1);
    const text = canvas.getObjects()[0] as TextboxExt;
    await selectObject(text);
    expect(propsInput("#pp-fs").value).toBe("11.34");

    // A draft typed before changing selection or resolution must not be written.
    const draft = propsInput("#pp-fs");
    draft.focus();
    draft.value = "31";
    draft.dispatchEvent(new Event("input", { bubbles: true }));
    await settle();
    canvas.discardActiveObject();
    canvas.renderAll();
    await settle();
    expect(text.fontSize).toBe(32);

    const resolution = document.querySelector<HTMLElement>('.props [role="group"][aria-label="打印分辨率"]')!;
    const buttons = [...resolution.querySelectorAll<HTMLButtonElement>("button")];
    expect(buttons.map(button => button.textContent!.trim())).toEqual(["自动", "203 DPI", "300 DPI"]);
    await click(buttons[2]);
    expect(buttons[2].getAttribute("aria-pressed")).toBe("true");
    await selectObject(text);
    expect(text.fontSize).toBe(32);
    expect(propsInput("#pp-fs").value).toBe("11.34");
  });

  it("handles manual decimals, strict adjacent steps, keyboard, dropdown selection and one-step long-press undo", async () => {
    const text = await addText();
    const originalSize = text.fontSize;
    const input = propsInput("#pp-fs");

    await changeValue(input, "50.5");
    expect(text.fontSize).toBe(pixelsForPoints(50.5, 8));
    expect(input.value).toBe("50.5");
    await click(undoButton());
    expect(activeText().fontSize).toBe(originalSize);
    await click(redoButton());
    expect(activeText().fontSize).toBe(pixelsForPoints(50.5, 8));
    await selectObject(activeText());
    expect(propsInput("#pp-fs").value).toBe("50.5");

    // Non-preset 50 steps up to 51 and down to 48 with buttons and arrows.
    await changeValue(propsInput("#pp-fs"), "50");
    await click(stepButton("pp-fs", ".increment"));
    expect(activeText().fontSize).toBe(pixelsForPoints(51, 8));
    expect(propsInput("#pp-fs").value).toBe("51");
    await changeValue(propsInput("#pp-fs"), "50");
    await click(stepButton("pp-fs", ".decrement"));
    expect(activeText().fontSize).toBe(pixelsForPoints(48, 8));
    expect(propsInput("#pp-fs").value).toBe("48");

    const keyboard = propsInput("#pp-fs");
    await changeValue(propsInput("#pp-fs"), "50");
    keyboard.focus();
    keyboard.dispatchEvent(new KeyboardEvent("keydown", { key: "ArrowUp", bubbles: true, cancelable: true }));
    await settle();
    expect(activeText().fontSize).toBe(pixelsForPoints(51, 8));
    await changeValue(propsInput("#pp-fs"), "50");
    propsInput("#pp-fs").focus();
    propsInput("#pp-fs").dispatchEvent(new KeyboardEvent("keydown", { key: "ArrowDown", bubbles: true, cancelable: true }));
    await settle();
    expect(activeText().fontSize).toBe(pixelsForPoints(48, 8));

    // Preset endpoints stop.
    await changeValue(propsInput("#pp-fs"), "4");
    expect(stepButton("pp-fs", ".decrement").disabled).toBe(true);
    await click(stepButton("pp-fs", ".increment"));
    expect(activeText().fontSize).toBe(pixelsForPoints(4.5, 8));
    await changeValue(propsInput("#pp-fs"), "130");
    expect(stepButton("pp-fs", ".increment").disabled).toBe(true);
    propsInput("#pp-fs").focus();
    propsInput("#pp-fs").dispatchEvent(new KeyboardEvent("keydown", { key: "ArrowUp", bubbles: true, cancelable: true }));
    await settle();
    expect(activeText().fontSize).toBe(pixelsForPoints(130, 8));

    // Dropdown has 68 non-140 entries, highlights the current preset and selects.
    stepButton("pp-fs", ".dropdown").click();
    await settle();
    const menu = document.querySelector<HTMLDivElement>('[role="listbox"]')!;
    const options = [...menu.querySelectorAll<HTMLButtonElement>('[role="option"]')];
    expect(options).toHaveLength(68);
    expect(FONT_SIZE_PRESETS_PT).not.toContain(140);
    expect(options.find(option => option.getAttribute("aria-selected") === "true")!.textContent)
      .toBe("130 pt");
    options.find(option => option.dataset.fontSizePreset === "48")!.click();
    await settle();
    expect(activeText().fontSize).toBe(pixelsForPoints(48, 8));
    expect(document.querySelector('[role="listbox"]')).toBeNull();
    expect(propsInput("#pp-fs").value).toBe("48");

    // Holding + repeats through adjacent presets, all undone as one entry.
    await changeValue(propsInput("#pp-fs"), "4");
    const beforeHold = activeText().fontSize;
    const plus = stepButton("pp-fs", ".increment");
    vi.spyOn(document, "elementFromPoint").mockReturnValue(plus);
    plus.dispatchEvent(new PointerEvent("pointerdown", { isPrimary: true, button: 0, pointerId: 11, bubbles: true }));
    await new Promise(resolve => setTimeout(resolve, 560));
    window.dispatchEvent(new PointerEvent("pointerup", { pointerId: 11 }));
    await settle();
    const held = activeText().fontSize;
    expect(held).toBeGreaterThan(beforeHold);
    expect(held).toBeGreaterThanOrEqual(pixelsForPoints(5, 8));
    await click(undoButton());
    expect(activeText().fontSize).toBe(beforeHold);
    expect(propsInput("#pp-fs").value).toBe("4");
  });

  it("steps barcode caption and table font size in pt and keeps the table 512 px limit", async () => {
    await click(toolButton("barcode"));
    const code = canvas.getActiveObject() as Barcode;
    const caption = propsInput("#pp-bsize");
    expect(caption.value).toBe(formatFontSizePt(pointsForPixels(12, 8)));
    await changeValue(caption, "10");
    expect(code.fontSize).toBe(pixelsForPoints(10, 8));
    expect(caption.value).toBe("10");

    await click(toolButton("table"));
    const table = canvas.getActiveObject() as PaperTable;
    const tableSize = propsInput("#pp-table-fs");
    expect(tableSize.value).toBe(formatFontSizePt(pointsForPixels(table.fontSize, 8)));
    await changeValue(tableSize, "18");
    expect(table.fontSize).toBe(pixelsForPoints(18, 8));
    expect(tableSize.value).toBe("18");

    // At 300 dpi the 130 pt preset and manual 130 pt exceed 512 px.
    await importTemplate(templateWith({ dpmm: 11.81 }, []), 0);
    await click(toolButton("table"));
    const dense = canvas.getActiveObject() as PaperTable;
    const denseInput = propsInput("#pp-table-fs");
    const denseInitial = dense.fontSize;
    expect(denseInput.value).toBe(formatFontSizePt(pointsForPixels(denseInitial, 11.81)));
    expect(pixelsForPoints(130, 11.81)).toBeGreaterThan(512);
    const denseSnapshot = CanvasUtils.serializeCanvas(canvas);
    stepButton("pp-table-fs", ".dropdown").click();
    await settle();
    const option130 = document.querySelector<HTMLButtonElement>('[data-font-size-preset="130"]')!;
    expect(option130.disabled).toBe(true);
    expect(document.querySelector<HTMLButtonElement>('[data-font-size-preset="120"]')!.disabled).toBe(false);
    option130.click();
    await settle();
    expect(dense.fontSize).toBe(denseInitial);
    expect(denseInput.value).toBe(formatFontSizePt(pointsForPixels(denseInitial, 11.81)));
    await changeValue(denseInput, "130");
    expect(dense.fontSize).toBe(denseInitial);
    expect(denseInput.value).toBe(formatFontSizePt(pointsForPixels(denseInitial, 11.81)));
    expect(CanvasUtils.serializeCanvas(canvas)).toEqual(denseSnapshot);
    await changeValue(denseInput, "100");
    expect(dense.fontSize).toBe(pixelsForPoints(100, 11.81));
    expect(dense.fontSize).toBeLessThanOrEqual(512);
  });

  it("applies bulk mixed values from a preset, manual input or blank placeholder without accidental writes", async () => {
    const first = await addText();
    const second = await addText();
    second.set({ fontSize: 32 });
    second.setCoords();
    await selectObjects([first, second]);
    expect(propsInput("#pp-bulk-fs").value).toBe("");
    expect(stepButton("pp-bulk-fs", ".decrement").disabled).toBe(true);
    expect(stepButton("pp-bulk-fs", ".increment").disabled).toBe(true);
    const mixedSnapshot = CanvasUtils.serializeCanvas(canvas);

    await changeValue(propsInput("#pp-bulk-fs"), "");
    expect(CanvasUtils.serializeCanvas(canvas)).toEqual(mixedSnapshot);

    stepButton("pp-bulk-fs", ".dropdown").click();
    await settle();
    document.querySelector<HTMLButtonElement>('[data-font-size-preset="10"]')!.click();
    await settle();
    expect(addedTexts().map(object => object.fontSize))
      .toEqual([pixelsForPoints(10, 8), pixelsForPoints(10, 8)]);
    expect(propsInput("#pp-bulk-fs").value).toBe("10");

    await click(undoButton());
    expect(addedTexts().map(object => object.fontSize)).toEqual([24, 32]);
    await click(redoButton());
    expect(addedTexts().map(object => object.fontSize))
      .toEqual([pixelsForPoints(10, 8), pixelsForPoints(10, 8)]);

    await changeValue(propsInput("#pp-bulk-fs"), "30.5");
    expect(addedTexts().map(object => object.fontSize))
      .toEqual([pixelsForPoints(30.5, 8), pixelsForPoints(30.5, 8)]);
    expect(propsInput("#pp-bulk-fs").value).toBe("30.5");
  });

  it("writes explicit non-display decimals with pixel precision and exact presets without rewriting old pixels", async () => {
    const old = templateWith(
      { dpmm: 8, size: { width: 400, height: 240 } },
      [{ type: "Textbox", text: "Old px", fontFamily: "Noto Sans Variable", fontSize: 32, width: 160, left: 100, top: 80 }],
    );
    await importTemplate(old, 1);
    const text = canvas.getObjects()[0] as TextboxExt;
    await selectObject(text);
    expect(propsInput("#pp-fs").value).toBe("11.34");
    const before = CanvasUtils.serializeCanvas(canvas);
    const currentText = () => canvas.getObjects()[0] as TextboxExt;

    await changeValue(propsInput("#pp-fs"), "11.34");
    expect(text.fontSize).toBe(32);
    expect(CanvasUtils.serializeCanvas(canvas)).toEqual(before);

    await changeValue(propsInput("#pp-fs"), "11.341");
    expect(text.fontSize).toBe(pixelsForPoints(11.341, 8));
    expect(text.fontSize).not.toBe(32);
    expect(propsInput("#pp-fs").value).toBe("11.34");
    await click(undoButton());
    expect(currentText().fontSize).toBe(32);
    expect(propsInput("#pp-fs").value).toBe("11.34");
    expect(CanvasUtils.serializeCanvas(canvas)).toEqual(before);
    await click(redoButton());
    expect(currentText().fontSize).toBe(pixelsForPoints(11.341, 8));

    // Repeating the same explicit value does not add another history entry.
    await changeValue(propsInput("#pp-fs"), "11.341");
    await click(undoButton());
    expect(currentText().fontSize).toBe(32);
    await click(redoButton());
    expect(currentText().fontSize).toBe(pixelsForPoints(11.341, 8));

    await changeValue(propsInput("#pp-fs"), "4.004");
    expect(currentText().fontSize).toBe(pixelsForPoints(4.004, 8));
    expect(propsInput("#pp-fs").value).toBe("4");
    stepButton("pp-fs", ".dropdown").click();
    await settle();
    expect(document.querySelector('[role="listbox"] [aria-selected="true"]')?.textContent).toBe("4 pt");
    document.querySelector<HTMLButtonElement>('[data-font-size-preset="4"]')!.click();
    await settle();
    expect(currentText().fontSize).toBe(pixelsForPoints(4, 8));
    expect(propsInput("#pp-fs").value).toBe("4");
    await click(undoButton());
    expect(currentText().fontSize).toBe(pixelsForPoints(4.004, 8));
  });

  it("discards a draft when single-object selection changes synchronously before render", async () => {
    const addKind = async (kind: "text" | "table" | "barcode") => {
      if (kind === "text") return addText();
      await click(toolButton(kind));
      return canvas.getActiveObject() as fabric.FabricObject;
    };
    const setSize = (object: fabric.FabricObject, size: number) => {
      if (object instanceof PaperTable) object.setFontSize(size);
      else object.set({ fontSize: size });
      object.setCoords();
    };
    const sizeOf = (object: fabric.FabricObject) => (object as TextboxExt | PaperTable | Barcode).fontSize;
    const cases: Array<{
      kind: "text" | "table" | "barcode";
      id: string;
      left: number;
      right: number;
    }> = [
      { kind: "text", id: "pp-fs", left: 32, right: 32 },
      { kind: "text", id: "pp-fs", left: 32, right: 18 },
      { kind: "table", id: "pp-table-fs", left: 36, right: 36 },
      { kind: "table", id: "pp-table-fs", left: 36, right: 18 },
      { kind: "barcode", id: "pp-bsize", left: 12, right: 12 },
    ];
    for (const entry of cases) {
      const left = await addKind(entry.kind);
      const right = await addKind(entry.kind);
      setSize(left, entry.left);
      setSize(right, entry.right);
      await selectObject(left);
      const input = propsInput("#" + entry.id);
      const snapshot = CanvasUtils.serializeCanvas(canvas);
      draftSize(input, "7");
      // Fabric selects the next object during the same pointer gesture, before
      // Svelte renders the new selection and while this input is still connected.
      canvas.discardActiveObject();
      canvas.setActiveObject(right);
      expect(input.isConnected).toBe(true);
      input.dispatchEvent(new Event("change", { bubbles: true }));
      expect(sizeOf(left)).toBe(entry.left);
      expect(sizeOf(right)).toBe(entry.right);
      await settle();
      expect(sizeOf(left)).toBe(entry.left);
      expect(sizeOf(right)).toBe(entry.right);
      expect(CanvasUtils.serializeCanvas(canvas)).toEqual(snapshot);
    }
  });

  it("resets a reused barcode field on same-value switch and ignores late changes", async () => {
    await click(toolButton("barcode"));
    const left = canvas.getActiveObject() as Barcode;
    await click(toolButton("barcode"));
    const right = canvas.getActiveObject() as Barcode;
    left.set({ fontSize: 12 });
    right.set({ fontSize: 12 });
    left.setCoords();
    right.setCoords();
    await selectObject(left);
    const input = propsInput("#pp-bsize");
    expect(input.value).toBe("4.25");
    const snapshot = CanvasUtils.serializeCanvas(canvas);
    draftSize(input, "7");
    canvas.discardActiveObject();
    canvas.setActiveObject(right);
    await settle();
    expect(propsInput("#pp-bsize")).toBe(input);
    expect(input.value).toBe("4.25");
    expect(left.fontSize).toBe(12);
    expect(right.fontSize).toBe(12);
    expect(CanvasUtils.serializeCanvas(canvas)).toEqual(snapshot);

    input.value = "7";
    input.dispatchEvent(new Event("change", { bubbles: true }));
    await settle();
    expect(left.fontSize).toBe(12);
    expect(right.fontSize).toBe(12);
    expect(input.value).toBe("4.25");
    expect(CanvasUtils.serializeCanvas(canvas)).toEqual(snapshot);

    draftSize(input, "10");
    input.dispatchEvent(new Event("change", { bubbles: true }));
    await settle();
    expect(left.fontSize).toBe(12);
    expect(right.fontSize).toBe(pixelsForPoints(10, 8));
    expect(input.value).toBe("10");
    await click(undoButton());
    expect(canvas.getObjects()
      .filter((object): object is Barcode => object instanceof Barcode)
      .map(object => object.fontSize)).toEqual([12, 12]);
  });

  it("discards bulk drafts when members change in place before or after render", async () => {
    const importThree = async (sizes: number[]) => {
      const doc = templateWith(
        { dpmm: 8, size: { width: 560, height: 320 } },
        sizes.map((fontSize, index) => ({
          type: "Textbox", text: ["LEFT", "MID", "RIGHT"][index],
          fontFamily: "Noto Sans Variable", fontSize, width: 120,
          left: 110 + index * 170, top: 160,
        })),
      );
      await importTemplate(doc, 3);
      return canvas.getObjects().filter((object): object is TextboxExt => object instanceof TextboxExt);
    };
    const pointOf = (object: fabric.FabricObject) =>
      object.getCenterPoint().transform(canvas.viewportTransform).scalarMultiply(canvas.getRetinaScaling());
    const shiftClick = (object: fabric.FabricObject) => {
      const point = pointOf(object);
      const init = { clientX: point.x, clientY: point.y, buttons: 1, bubbles: true, shiftKey: true };
      canvas.upperCanvasEl.dispatchEvent(new MouseEvent("mousedown", init));
      document.dispatchEvent(new MouseEvent("mouseup", { ...init, buttons: 0 }));
    };
    const currentSizes = () => canvas.getObjects()
      .filter((object): object is TextboxExt => object instanceof TextboxExt)
      .map(object => object.fontSize);

    for (const sizes of [[32, 32, 32], [32, 24, 32]]) {
      const [a, b, c] = await importThree(sizes);
      await selectObjects([a, b]);
      const input = propsInput("#pp-bulk-fs");
      draftSize(input, "20");
      shiftClick(c);
      expect((canvas.getActiveObject() as fabric.ActiveSelection).size()).toBe(3);
      input.dispatchEvent(new Event("change", { bubbles: true }));
      expect([a, b, c].map(object => object.fontSize)).toEqual(sizes);
      await settle();
      expect([a, b, c].map(object => object.fontSize)).toEqual(sizes);
      expect(propsInput("#pp-bulk-fs")).toBe(input);
      expect(input.value).toBe(sizes.every(size => size === sizes[0]) ? formatFontSizePt(pointsForPixels(sizes[0], 8)) : "");
      input.value = "20";
      input.dispatchEvent(new Event("change", { bubbles: true }));
      await settle();
      expect([a, b, c].map(object => object.fontSize)).toEqual(sizes);
      expect(input.value).toBe(sizes.every(size => size === sizes[0]) ? formatFontSizePt(pointsForPixels(sizes[0], 8)) : "");

      draftSize(input, "20");
      input.dispatchEvent(new Event("change", { bubbles: true }));
      await settle();
      expect([a, b, c].map(object => object.fontSize))
        .toEqual([pixelsForPoints(20, 8), pixelsForPoints(20, 8), pixelsForPoints(20, 8)]);
      await click(undoButton());
      expect(currentSizes()).toEqual(sizes);
    }

    const [left, right, removed] = await importThree([32, 24, 32]);
    await selectObjects([left, right, removed]);
    const bulkInput = propsInput("#pp-bulk-fs");
    draftSize(bulkInput, "20");
    shiftClick(removed);
    expect((canvas.getActiveObject() as fabric.ActiveSelection).size()).toBe(2);
    bulkInput.dispatchEvent(new Event("change", { bubbles: true }));
    expect([left, right, removed].map(object => object.fontSize)).toEqual([32, 24, 32]);
    await settle();
    expect([left, right, removed].map(object => object.fontSize)).toEqual([32, 24, 32]);
    draftSize(bulkInput, "20");
    bulkInput.dispatchEvent(new Event("change", { bubbles: true }));
    await settle();
    expect([left, right, removed].map(object => object.fontSize))
      .toEqual([pixelsForPoints(20, 8), pixelsForPoints(20, 8), 32]);
  });
});
