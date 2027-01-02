// @vitest-environment happy-dom
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { flushSync, mount, tick, unmount } from "svelte";
import { get } from "svelte/store";
import { ActiveSelection, FabricImage, FabricText, Group, Point, StaticCanvas, util, type FabricObject } from "fabric";
import { modelsLibrary } from "@mmote/niimbluelib";
import { Capacitor } from "@capacitor/core";
import App from "./App.svelte";
import { configureFabric, DEFAULT_LABEL_PROPS } from "./defaults";
import { CustomCanvas } from "./fabric-object/custom_canvas";
import { CanvasUtils } from "./utils/canvas_utils";
import { TextboxExt } from "./fabric-object/textbox-ext";
import { appendColumnField } from "./utils/canvas_preprocess";
import { connectionState, printerMeta, printState } from "./printer";
import { csvData } from "./stores";
import { toolRailText } from "$/locale/tool_rail";
import { canvasMenuText } from "$/locale/canvas_menu";
import { fontsDialogText } from "$/locale/fonts_dialog";
import { dataDialogText } from "$/locale/data_dialog";
import { clipboardText } from "$/locale/clipboard";
import { propsPanelText } from "$/locale/props_panel";
import { quickPrintText } from "$/locale/quick_print";
import { fontPickerText } from "$/locale/font_picker";
import { textFieldLabels } from "$/locale/text_fields";
import { labelPresetsText } from "$/locale/label_presets";
import { fileExportMessage } from "$/locale/file_export";
import { topbarText } from "$/locale/topbar";
import { aboutText } from "$/locale/about";
import { editorStatusText } from "$/locale/editor_status";
import { printerStatusText } from "$/locale/printer_status";
import { EditorSelection } from "$/fabric-object/editor_selection";
import { LocalStoragePersistence } from "./utils/persistence";
import { millimetresForPixels } from "./utils/label_resolution";
import { pixelsForPoints } from "./utils/font_size_pt";
import { FileUtils } from "./utils/file_utils";
import { MAX_IMAGE_PIXELS, MAX_LABEL_DIMENSION } from "./utils/import_safety";
import { ExportedLabelTemplateSchema } from "./types";
import { interfaceLanguageText, languageNames } from "$/locale/interface_language";
import { dateTimeMenuLabels } from "$/utils/date_time_options";

let app: ReturnType<typeof mount> | undefined;
let canvas: CustomCanvas;

async function settle() {
  await tick();
  await new Promise(resolve => setTimeout(resolve, 0));
  await tick();
}

async function mountApp() {
  app = mount(App, { target: document.body });
  flushSync();
  await settle();
}

async function unmountApp() {
  if (!app) return;
  await unmount(app);
  app = undefined;
}

const moreTrigger = () => document.querySelector<HTMLButtonElement>(".topbar .menu-btn.more")!;
const languageTrigger = () =>
  document.querySelector<HTMLButtonElement>(".topbar-menu > .menu-btn.locale-trigger")!;
const languageOption = (value: string) =>
  document.querySelector<HTMLButtonElement>(`[data-language-option="${value}"]`)!;
async function openMoreMenu() {
  const trigger = moreTrigger();
  if (trigger.getAttribute("aria-expanded") !== "true") {
    trigger.click();
    await settle();
  }
  return trigger;
}
async function closeMoreMenu() {
  window.dispatchEvent(new KeyboardEvent("keydown", { key: "Escape", bubbles: true, cancelable: true }));
  await settle();
}
async function openLanguageOptions() {
  const language = languageTrigger();
  if (language.getAttribute("aria-expanded") !== "true") {
    language.click();
    await settle();
  }
  return language;
}
async function closeLanguageMenu() {
  const language = languageTrigger();
  if (language.getAttribute("aria-expanded") === "true") {
    const option = document.querySelector<HTMLButtonElement>('.language-menu [role="menuitemradio"]');
    option!.dispatchEvent(new KeyboardEvent("keydown", { key: "Escape", bubbles: true, cancelable: true }));
    await settle();
  }
}
const connectionDescription = () => document.querySelector("#connection-state")!.textContent;
const footerStatus = () => document.querySelector(".status .doc-dpi")!.textContent!.replace(/\s+/g, " ").trim();
const documentState = () => document.querySelector<HTMLElement>(".status .doc-state")!;
const documentStateText = () => documentState().textContent!.replace(/\s+/g, " ").trim();
const editorButton = (selector: string) => {
  const element = document.querySelector<HTMLButtonElement>(selector);
  expect(element, selector).toBeTruthy();
  return element!;
};
const zoomValue = () => document.querySelector(".zoom-cluster .z")!.textContent!.replace(/\s+/g, " ").trim();
const quickPrintButton = () => document.querySelector<HTMLButtonElement>(".quick-menu button.quick")!;
const emptySelectionHint = () => document.querySelector<HTMLElement>(".props > .empty-hint");
// The visible quick actions stay the same controls in both languages.
const undoButton = () => document.querySelector<HTMLButtonElement>(".undo-cluster .icon-btn:first-child")!;
const redoButton = () => document.querySelector<HTMLButtonElement>(".undo-cluster .icon-btn:last-child")!;
const toolTitle = (kind: string) => document.querySelector<HTMLButtonElement>(`.tool[data-tool="${kind}"]`)!.getAttribute("aria-label");

const activeCanvasMenu = () => document.documentElement.lang === "en" ? canvasMenuText.en : canvasMenuText.zh_cn;
const activeClipboard = () => document.documentElement.lang === "en" ? clipboardText.en : clipboardText.zh_cn;
const canvasMenu = () => document.querySelector<HTMLElement>('[role="menu"]')!;
const menuIsOpen = () => document.querySelector('[role="menu"]') !== null;
const menuItemText = (button: HTMLButtonElement) => button.textContent!.replace(/\s+/g, " ").trim();
const menuKey = (key: string) => new KeyboardEvent("keydown", { key, bubbles: true, cancelable: true });

type Box = { left: number; top: number; width: number; height: number };
const boxRect = ({ left, top, width, height }: Box): DOMRect => ({
  x: left, y: top, left, top, width, height,
  right: left + width, bottom: top + height,
  toJSON: () => ({}),
} as DOMRect);
const boxesOverlap = (a: Box, b: Box) =>
  Math.min(a.left + a.width, b.left + b.width) > Math.max(a.left, b.left) &&
  Math.min(a.top + a.height, b.top + b.height) > Math.max(a.top, b.top);

function setViewportSize(width: number, height: number) {
  const widthDescriptor = Object.getOwnPropertyDescriptor(window, "innerWidth");
  const heightDescriptor = Object.getOwnPropertyDescriptor(window, "innerHeight");
  Object.defineProperty(window, "innerWidth", { configurable: true, value: width });
  Object.defineProperty(window, "innerHeight", { configurable: true, value: height });
  return () => {
    if (widthDescriptor) Object.defineProperty(window, "innerWidth", widthDescriptor);
    else Reflect.deleteProperty(window, "innerWidth");
    if (heightDescriptor) Object.defineProperty(window, "innerHeight", heightDescriptor);
    else Reflect.deleteProperty(window, "innerHeight");
  };
}

let restoreMatchMedia: (() => void) | undefined;

// happy-dom's window.matchMedia keeps using the BrowserWindow's original
// viewport when a test overrides window.innerWidth. Keep the same media-query
// behavior as a browser so the real Svelte MediaQuery sees test viewports.
function installViewportMatchMedia() {
  const original = window.matchMedia;
  const bound = original.bind(window);
  const queries = new Set<{ list: MediaQueryList; query: string; last: boolean }>();
  const matches = (query: string) => {
    const width = window.innerWidth;
    const min = /\(min-width:\s*(\d+(?:\.\d+)?)px\)/.exec(query);
    const max = /\(max-width:\s*(\d+(?:\.\d+)?)px\)/.exec(query);
    if (min && !max) return width >= Number(min[1]);
    if (max && !min) return width <= Number(max[1]);
    return bound(query).matches;
  };
  class ViewportMediaQueryList extends EventTarget {
    onchange: ((event: MediaQueryListEvent) => void) | null = null;
    readonly media: string;
    constructor(query: string) {
      super();
      this.media = query;
    }
    get matches() {
      return matches(this.media);
    }
    addListener(callback: ((event: MediaQueryListEvent) => void) | null) {
      if (callback) this.addEventListener("change", callback as EventListener);
    }
    removeListener(callback: ((event: MediaQueryListEvent) => void) | null) {
      if (callback) this.removeEventListener("change", callback as EventListener);
    }
  }
  window.matchMedia = ((query: string) => {
    const list = new ViewportMediaQueryList(query) as unknown as MediaQueryList;
    queries.add({ list, query, last: matches(query) });
    return list;
  }) as typeof window.matchMedia;
  const onResize = () => {
    for (const entry of [...queries]) {
      const next = matches(entry.query);
      if (next === entry.last) continue;
      entry.last = next;
      const target = entry.list as unknown as ViewportMediaQueryList;
      const event = new Event("change");
      Object.defineProperties(event, { matches: { value: next }, media: { value: entry.query } });
      target.dispatchEvent(event);
      target.onchange?.(event as MediaQueryListEvent);
    }
  };
  window.addEventListener("resize", onResize);
  return () => {
    window.removeEventListener("resize", onResize);
    window.matchMedia = original;
  };
}

function sizeMoreMenu(width: number, height: number) {
  const menu = document.querySelector<HTMLElement>(".document-menu");
  expect(menu).toBeTruthy();
  Object.defineProperty(menu!, "offsetWidth", { configurable: true, value: width });
  Object.defineProperty(menu!, "offsetHeight", { configurable: true, value: height });
  return menu!;
}

function mockMoreTrigger(rect: Box) {
  const trigger = moreTrigger();
  vi.spyOn(trigger, "getBoundingClientRect").mockImplementation(() => boxRect(rect));
  return trigger;
}

const canvasMenuButton = (label: string) =>
  [...document.querySelectorAll<HTMLButtonElement>('[role="menu"] button')]
    .find(button => menuItemText(button).startsWith(label))!;
async function openCanvasMenu() {
  canvas.upperCanvasEl.dispatchEvent(new MouseEvent("contextmenu", {
    bubbles: true, cancelable: true, clientX: 20, clientY: 20,
  }));
  await settle();
}

// happy-dom has no layout. Give the canvas a real on-screen box so the
// context-menu event goes through Fabric's public viewport conversion with
// the same display size and editor padding as the production canvas.
function placeCanvasOnScreen() {
  const upper = canvas.upperCanvasEl;
  const rect = {
    x: 120, y: 80, left: 120, top: 80,
    width: upper.width, height: upper.height,
    right: 120 + upper.width, bottom: 80 + upper.height,
    toJSON: () => ({}),
  } as DOMRect;
  vi.spyOn(upper, "getBoundingClientRect").mockReturnValue(rect);
  vi.spyOn(canvas.lowerCanvasEl, "getBoundingClientRect").mockReturnValue(rect);
  canvas.calcOffset();
}

function clientPointForScene(x: number, y: number) {
  const rect = canvas.upperCanvasEl.getBoundingClientRect();
  const viewport = util.sendPointToPlane(new Point(x, y), canvas.viewportTransform, undefined);
  const retina = canvas.getRetinaScaling();
  return {
    clientX: rect.left + viewport.x * retina / (canvas.upperCanvasEl.width / rect.width),
    clientY: rect.top + viewport.y * retina / (canvas.upperCanvasEl.height / rect.height),
  };
}

// Control coordinates (`oCoords`) live in the same viewport plane that
// Fabric's `getViewportPoint` returns, so they need no extra scene inversion.
function clientPointForViewport(point: Point) {
  const rect = canvas.upperCanvasEl.getBoundingClientRect();
  const retina = canvas.getRetinaScaling();
  return {
    clientX: rect.left + point.x * retina / (canvas.upperCanvasEl.width / rect.width),
    clientY: rect.top + point.y * retina / (canvas.upperCanvasEl.height / rect.height),
  };
}

async function openCanvasMenuAt(x: number, y: number) {
  canvas.upperCanvasEl.dispatchEvent(new MouseEvent("contextmenu", {
    bubbles: true, cancelable: true, ...clientPointForScene(x, y),
  }));
  await settle();
}

async function openCanvasMenuAtViewport(point: Point) {
  canvas.upperCanvasEl.dispatchEvent(new MouseEvent("contextmenu", {
    bubbles: true, cancelable: true, ...clientPointForViewport(point),
  }));
  await settle();
}

async function closeCanvasMenu() {
  canvasMenu().dispatchEvent(menuKey("Escape"));
  await settle();
}

let savedDevicePixelRatio: PropertyDescriptor | undefined;
let retinaDisplayChanged = false;

// The production failure only appears when the backing store is larger than
// the displayed canvas. Keep the same device-pixel ratio in the regression
// so the context-menu event reaches Fabric as a real retina event.
function useRetinaDisplay() {
  savedDevicePixelRatio = Object.getOwnPropertyDescriptor(globalThis, "devicePixelRatio");
  retinaDisplayChanged = true;
  Object.defineProperty(globalThis, "devicePixelRatio", { configurable: true, value: 2 });
}

async function addRects(count: number) {
  for (let index = 0; index < count; index++) {
    document.querySelector<HTMLButtonElement>('[data-tool="rect"]')!.click();
    await settle();
  }
  return canvas.getObjects().slice(-count);
}

function placeRect(object: FabricObject, left: number, top: number, width = 24, height = 24) {
  object.set({ left, top, width, height, originX: "left", originY: "top", strokeWidth: 0 });
  object.setCoords();
}

async function changeLocale(value: "zh_cn" | "en") {
  await openLanguageOptions();
  languageOption(value).click();
  await settle();
}

async function expectLocaleChrome(locale: "zh_cn" | "en") {
  const language = languageTrigger();
  expect(language.textContent?.trim()).toBe(languageNames[locale]);
  expect(language.getAttribute("aria-label"))
    .toBe(`${interfaceLanguageText[locale].label} · ${languageNames[locale]}`);
  expect(language.querySelector('svg[data-hugeicon="language"]')).toBeTruthy();
  expect(language.querySelector('svg[data-hugeicon="down"]')).toBeTruthy();
  await openLanguageOptions();
  const options = [...document.querySelectorAll<HTMLButtonElement>('.language-menu [role="menuitemradio"]')];
  expect(options.map(option => option.dataset.languageOption)).toEqual(["zh_cn", "en"]);
  expect(options.find(option => option.getAttribute("aria-checked") === "true")?.dataset.languageOption)
    .toBe(locale);
  await closeLanguageMenu();
  expect(document.activeElement).toBe(language);

  const more = await openMoreMenu();
  expect(more.textContent?.trim()).toBe(topbarText[locale].more);
  expect(more.querySelector('svg[data-hugeicon="more"]')?.getAttribute("width")).toBe("18");
  expect(more.querySelector('svg[data-hugeicon="down"]')?.getAttribute("width")).toBe("14");
  const about = document.querySelector<HTMLButtonElement>('.document-menu [data-more="about"]')!;
  expect(about.textContent?.trim()).toBe(aboutText[locale].menuLabel);
  expect(about.getAttribute("aria-label")).toBe(aboutText[locale].menuLabel);
  expect(about.querySelector('svg[data-hugeicon="about"]')).toBeTruthy();
  expect(document.querySelector('[data-more="language"]')).toBeNull();
  await closeMoreMenu();
  expect(document.activeElement).toBe(more);
}

// The storage event is what the other editor tab receives when one tab uses
// the language selector.
async function changeLocaleInOtherTab(value: "en" | "zh_cn") {
  localStorage.setItem("locale", value);
  window.dispatchEvent(new StorageEvent("storage", { key: "locale", newValue: value }));
  await settle();
}

beforeEach(async () => {
  localStorage.clear();
  csvData.set({ data: "name,sku\nA,1" });
  configureFabric();
  restoreMatchMedia = installViewportMatchMedia();
  Object.defineProperty(document, "fonts", {
    configurable: true,
    value: { load: async () => [], check: () => true },
  });
  // The switch must not touch the document or history; drawing is not needed.
  vi.spyOn(HTMLCanvasElement.prototype, "getContext").mockImplementation(function (this: HTMLCanvasElement) {
    let matrix: [number, number, number, number, number, number] = [1, 0, 0, 1, 0, 0];
    const stack: typeof matrix[] = [];
    return new Proxy({
      canvas: this,
      save: () => stack.push(matrix),
      restore: () => { matrix = stack.pop() ?? matrix; },
      transform: () => {},
      getTransform: () => {
        const [a, b, c, d, e, f] = matrix;
        return { a, b, c, d, e, f };
      },
      measureText: (text: string) => ({
        width: text.length * 8,
        actualBoundingBoxAscent: 9,
        actualBoundingBoxDescent: 1,
      }),
    }, { get: (context, prop) => Reflect.get(context, prop) ?? (() => {}) }) as unknown as CanvasRenderingContext2D;
  });
  const setPadding = CustomCanvas.prototype.setEditorPadding;
  vi.spyOn(CustomCanvas.prototype, "setEditorPadding").mockImplementation(function (this: CustomCanvas, padding) {
    canvas = this;
    return setPadding.call(this, padding);
  });
});

afterEach(async () => {
  await unmountApp();
  restoreMatchMedia?.();
  restoreMatchMedia = undefined;
  vi.restoreAllMocks();
  Reflect.deleteProperty(document, "fonts");
  if (retinaDisplayChanged) {
    if (savedDevicePixelRatio) Object.defineProperty(globalThis, "devicePixelRatio", savedDevicePixelRatio);
    else Reflect.deleteProperty(globalThis, "devicePixelRatio");
    savedDevicePixelRatio = undefined;
    retinaDisplayChanged = false;
  }
});

describe("employee interface language switch", () => {
  it("opens a clean English browser profile in Simplified Chinese and exposes both options", async () => {
    await mountApp();

    expect(document.documentElement.lang).toBe("zh-CN");
    expect(localStorage.getItem("locale")).toBeNull();

    // The topbar owns one language selector beside the grouped More menu;
    // the retired rail and footer entries are gone rather than hidden duplicates.
    const trigger = await openMoreMenu();
    expect(trigger).toBeTruthy();
    expect(trigger.closest(".topbar")).not.toBeNull();
    expect(document.querySelector(".rail .aux")).toBeNull();
    expect(document.querySelector(".rail [data-aux]")).toBeNull();
    expect(document.querySelector(".footer-language")).toBeNull();
    expect(document.querySelector("footer.status .locale-trigger")).toBeNull();
    expect(document.querySelector(".topbar-menu > .about-entry")).toBeNull();
    expect(document.querySelectorAll(".locale-trigger")).toHaveLength(1);

    // More holds only Clear, the separator and About NiimDesk.
    expect([...document.querySelectorAll<HTMLButtonElement>(".document-menu [role=menuitem]")]
      .map(item => item.dataset.more)).toEqual(["clear", "about"]);
    expect(document.querySelector(".document-menu .menu-sep")).toBeTruthy();
    expect(document.querySelector('[data-more="language"]')).toBeNull();
    const about = document.querySelector<HTMLButtonElement>('.document-menu [data-more="about"]')!;
    expect(about.textContent?.trim()).toBe("关于 NiimDesk");
    expect(about.getAttribute("aria-label")).toBe("关于 NiimDesk");
    expect(about.querySelector('svg[data-hugeicon="about"]')).toBeTruthy();
    await closeMoreMenu();
    expect(document.activeElement).toBe(trigger);

    const language = languageTrigger();
    expect(language.previousElementSibling?.classList.contains("locale-sep")).toBe(true);
    expect(language.previousElementSibling?.getAttribute("aria-hidden")).toBe("true");
    expect(language.getAttribute("aria-haspopup")).toBe("menu");
    expect(language.getAttribute("aria-expanded")).toBe("false");
    expect(language.textContent?.trim()).toBe("简体中文");
    expect(language.getAttribute("aria-label")).toBe("语言 · 简体中文");
    const globe = language.querySelector<SVGSVGElement>('svg[data-hugeicon="language"]')!;
    expect(globe.getAttribute("width")).toBe("16");
    expect(globe.getAttribute("height")).toBe("16");
    const caret = language.querySelector<SVGSVGElement>('svg[data-hugeicon="down"]')!;
    expect(caret.getAttribute("width")).toBe("12");
    expect(caret.getAttribute("height")).toBe("12");
    language.click();
    await settle();
    expect(language.getAttribute("aria-expanded")).toBe("true");
    expect(document.querySelector(".document-menu")).toBeNull();
    expect(trigger.getAttribute("aria-expanded")).toBe("false");
    const menu = document.querySelector<HTMLElement>(".language-menu")!;
    expect(menu.id).toBe("topbar-locale-list");
    expect(menu.getAttribute("role")).toBe("menu");
    expect(menu.getAttribute("aria-label")).toBe("语言");

    // The real expansion offers both self-named options and marks exactly one
    // as the current interface language.
    const options = [...menu.querySelectorAll<HTMLButtonElement>('[role="menuitemradio"]')];
    expect(options.map(option => [option.dataset.languageOption, option.textContent?.trim()]))
      .toEqual([["zh_cn", "简体中文"], ["en", "English"]]);
    expect(options.map(option => option.getAttribute("aria-checked"))).toEqual(["true", "false"]);
    expect(options.every(option => option.querySelector("svg") === null)).toBe(true);
    expect(document.activeElement).toBe(options[0]);

    // The existing bilingual About and status resources follow the default.
    expect(connectionDescription()).toContain("打印机未连接");
    expect(quickPrintButton().textContent?.trim()).toBe(quickPrintText.zh_cn.noPrinter);
    expect(quickPrintButton().title).toBe(quickPrintText.zh_cn.noPrinterTitle);
    // A starter document has content, so the blank-label hint is hidden.
    expect(emptySelectionHint()).toBeNull();

    // The editor tool rail follows the same live locale, including the tools
    // that used to keep their English names in Simplified Chinese.
    expect(toolTitle("text")).toBe(toolRailText.zh_cn.text);
    expect(toolTitle("rect")).toBe(toolRailText.zh_cn.rect);
    expect(toolTitle("circle")).toBe(toolRailText.zh_cn.circle);
    expect(toolTitle("line")).toBe(toolRailText.zh_cn.line);
    expect(toolTitle("image")).toBe(toolRailText.zh_cn.image);

    // Escape closes the options and returns focus to the language selector.
    options[0].dispatchEvent(new KeyboardEvent("keydown", { key: "Escape", bubbles: true, cancelable: true }));
    await settle();
    expect(document.querySelector('[role="menuitemradio"]')).toBeNull();
    expect(language.getAttribute("aria-expanded")).toBe("false");
    expect(document.activeElement).toBe(language);

    // Outside pointer dismissal closes More without changing the language.
    trigger.click();
    await settle();
    expect(document.querySelector(".document-menu")).toBeTruthy();
    document.body.dispatchEvent(new Event("pointerdown", { bubbles: true }));
    await settle();
    expect(document.querySelector(".document-menu")).toBeNull();
    expect(document.activeElement).toBe(trigger);
  });

  it("anchors the More menu to its trigger and clamps it inside the desktop viewport", async () => {
    const restoreViewport = setViewportSize(1630, 947);
    try {
      await mountApp();
      const trigger = mockMoreTrigger({ left: 760, top: 80, width: 120, height: 35 });
      trigger.click();
      await settle();
      const menu = sizeMoreMenu(226, 300);
      window.dispatchEvent(new Event("resize"));
      await settle();
      expect(Number.parseFloat(menu.style.left)).toBe(760);
      expect(Number.parseFloat(menu.style.top)).toBe(119);

      // Near the right edge the menu shifts left instead of overflowing.
      vi.mocked(trigger.getBoundingClientRect).mockReturnValue(boxRect({ left: 1500, top: 800, width: 120, height: 35 }));
      window.dispatchEvent(new Event("resize"));
      await settle();
      expect(Number.parseFloat(menu.style.left)).toBe(1630 - 226 - 6);
      expect(Number.parseFloat(menu.style.top)).toBe(947 - 300 - 6);
      expect(Number.parseFloat(menu.style.left) + 226).toBeLessThanOrEqual(1630 - 6);
      expect(Number.parseFloat(menu.style.top) + 300).toBeLessThanOrEqual(947 - 6);
    } finally {
      restoreViewport();
    }
  });

  it("keeps the More and language menus inside a short window and follows resize and scroll", async () => {
    const restoreViewport = setViewportSize(1100, 800);
    try {
      await mountApp();
      const trigger = mockMoreTrigger({ left: 300, top: 60, width: 120, height: 35 });
      trigger.click();
      await settle();
      const menu = sizeMoreMenu(226, 260);
      expect(Number.parseFloat(menu.style.left)).toBe(300);
      expect(Number.parseFloat(menu.style.top)).toBe(99);

      Object.defineProperty(window, "innerHeight", { configurable: true, value: 220 });
      Object.defineProperty(menu, "offsetHeight", { configurable: true, value: 208 });
      window.dispatchEvent(new Event("resize"));
      await settle();
      const top = Number.parseFloat(menu.style.top);
      const left = Number.parseFloat(menu.style.left);
      expect(top).toBe(6);
      expect(left).toBe(300);
      expect(top + 208).toBeLessThanOrEqual(220 - 6);
      expect(left + 226).toBeLessThanOrEqual(1100 - 6);

      // Scrolling repositions the fixed menu against the viewport instead of
      // letting it drift away from its trigger.
      vi.mocked(trigger.getBoundingClientRect).mockReturnValue(boxRect({ left: 320, top: 40, width: 120, height: 35 }));
      document.dispatchEvent(new Event("scroll"));
      await settle();
      expect(Number.parseFloat(menu.style.left)).toBe(320);
      expect(document.querySelector(".document-menu")?.getAttribute("aria-label")).toBe(topbarText.zh_cn.more);
      await closeMoreMenu();
      expect(trigger.getAttribute("aria-expanded")).toBe("false");

      // The language menu is anchored directly below its own trigger and
      // follows resize and scroll inside the same short window.
      const language = languageTrigger();
      vi.spyOn(language, "getBoundingClientRect").mockReturnValue(
        boxRect({ left: 300, top: 60, width: 108, height: 35 }),
      );
      language.click();
      await settle();
      const languageMenuEl = document.querySelector<HTMLElement>(".language-menu")!;
      Object.defineProperty(languageMenuEl, "offsetHeight", { configurable: true, value: 72 });
      window.dispatchEvent(new Event("resize"));
      await settle();
      expect(languageMenuEl.style.width).toBe("108px");
      expect(Number.parseFloat(languageMenuEl.style.left)).toBe(300);
      expect(Number.parseFloat(languageMenuEl.style.top)).toBe(99);
      Object.defineProperty(languageMenuEl, "offsetHeight", { configurable: true, value: 208 });
      vi.mocked(language.getBoundingClientRect).mockReturnValue(
        boxRect({ left: 320, top: 40, width: 108, height: 35 }),
      );
      document.dispatchEvent(new Event("scroll"));
      await settle();
      expect(Number.parseFloat(languageMenuEl.style.left)).toBe(320);
      expect(Number.parseFloat(languageMenuEl.style.top)).toBe(6);
      expect(Number.parseFloat(languageMenuEl.style.top) + 208).toBeLessThanOrEqual(220 - 6);
      expect(language.getAttribute("aria-expanded")).toBe("true");
      expect(document.querySelector('[role="menuitemradio"][aria-checked="true"]')).toBeTruthy();
      await closeLanguageMenu();
      expect(language.getAttribute("aria-expanded")).toBe("false");
    } finally {
      restoreViewport();
    }
  });

  it("keeps the More and language controls keyboard reachable in a narrow viewport", async () => {
    const restoreViewport = setViewportSize(390, 844);
    try {
      await mountApp();
      const trigger = mockMoreTrigger({ left: 350, top: 60, width: 40, height: 35 });
      trigger.focus();
      trigger.dispatchEvent(new KeyboardEvent("keydown", { key: "ArrowDown", bubbles: true, cancelable: true }));
      await settle();
      const sized = sizeMoreMenu(226, 360);
      window.dispatchEvent(new Event("resize"));
      await settle();
      expect(Number.parseFloat(sized.style.left)).toBe(390 - 226 - 6);
      expect(document.activeElement?.getAttribute("data-more")).toBe("clear");
      document.activeElement!.dispatchEvent(menuKey("ArrowDown"));
      expect(document.activeElement?.getAttribute("data-more")).toBe("about");
      document.activeElement!.dispatchEvent(menuKey("ArrowDown"));
      expect(document.activeElement?.getAttribute("data-more")).toBe("clear");
      document.activeElement!.dispatchEvent(menuKey("End"));
      expect(document.activeElement?.getAttribute("data-more")).toBe("about");
      document.activeElement!.dispatchEvent(menuKey("Home"));
      expect(document.activeElement).toBe(document.querySelector(".document-menu [role=menuitem]"));
      document.activeElement!.dispatchEvent(new KeyboardEvent("keydown", { key: "Tab", bubbles: true, cancelable: true }));
      await settle();
      expect(document.querySelector(".document-menu")).toBeNull();
      expect(document.activeElement).toBe(trigger);

      // The topbar language trigger opens its own menu clamped inside the narrow window.
      const language = languageTrigger();
      vi.spyOn(language, "getBoundingClientRect").mockReturnValue(
        boxRect({ left: 300, top: 60, width: 108, height: 35 }),
      );
      language.focus();
      language.dispatchEvent(new KeyboardEvent("keydown", { key: "ArrowDown", bubbles: true, cancelable: true }));
      await settle();
      const menu = document.querySelector<HTMLElement>(".language-menu")!;
      Object.defineProperty(menu, "offsetWidth", { configurable: true, value: 108 });
      Object.defineProperty(menu, "offsetHeight", { configurable: true, value: 72 });
      window.dispatchEvent(new Event("resize"));
      await settle();
      expect(menu.style.width).toBe("108px");
      expect(Number.parseFloat(menu.style.left)).toBe(390 - 108 - 6);
      expect(Number.parseFloat(menu.style.top)).toBe(99);
      const options = [...menu.querySelectorAll<HTMLButtonElement>('[role="menuitemradio"]')];
      expect(document.activeElement).toBe(options[0]);
      options[0].dispatchEvent(new KeyboardEvent("keydown", { key: "ArrowUp", bubbles: true, cancelable: true }));
      expect(document.activeElement).toBe(options[1]);
      options[1].dispatchEvent(new KeyboardEvent("keydown", { key: "ArrowDown", bubbles: true, cancelable: true }));
      expect(document.activeElement).toBe(options[0]);
      options[0].dispatchEvent(new KeyboardEvent("keydown", { key: "End", bubbles: true, cancelable: true }));
      expect(document.activeElement).toBe(options[1]);
      options[1].dispatchEvent(new KeyboardEvent("keydown", { key: "Home", bubbles: true, cancelable: true }));
      expect(document.activeElement).toBe(options[0]);
      // Tab closes back to the trigger.
      options[0].dispatchEvent(new KeyboardEvent("keydown", { key: "Tab", bubbles: true, cancelable: true }));
      await settle();
      expect(document.querySelector(".language-menu")).toBeNull();
      expect(document.activeElement).toBe(language);
    } finally {
      restoreViewport();
    }
  });

  it("switches the live editor, remembers the choice and keeps the draft, selection and history", async () => {
    localStorage.setItem("unrelated_preference", "keep-me");
    await mountApp();
    const initialObjects = canvas.getObjects().length;
    const boundBox = canvas.getObjects().find(object => object instanceof TextboxExt) as TextboxExt;
    appendColumnField(boundBox, "sku");
    document.querySelector<HTMLButtonElement>('[data-tool="rect"]')!.click();
    await settle();

    const rect = canvas.getObjects().at(-1)!;
    expect(rect).toBeDefined();
    const serialized = CanvasUtils.serializeCanvas(canvas);
    const active = canvas.getActiveObject();
    const chip = document.querySelector(".doc-chip")!.textContent!;
    const undoWasEnabled = !undoButton().disabled;
    const redoWasEnabled = !redoButton().disabled;
    const connection = get(connectionState);
    const printing = get(printState);
    const csv = get(csvData);
    expect(JSON.stringify(serialized)).toContain("sku");

    await changeLocale("en");

    expect(localStorage.getItem("locale")).toBe("en");
    expect(localStorage.getItem("unrelated_preference")).toBe("keep-me");
    expect(document.documentElement.lang).toBe("en");
    await expectLocaleChrome("en");
    expect(connectionDescription()).toContain("NO PRINTER");
    expect(quickPrintButton().textContent?.trim()).toBe(quickPrintText.en.noPrinter);
    expect(quickPrintButton().title).toBe(quickPrintText.en.noPrinterTitle);
    expect(toolTitle("text")).toBe(toolRailText.en.text);
    expect(toolTitle("rect")).toBe(toolRailText.en.rect);
    expect(toolTitle("circle")).toBe(toolRailText.en.circle);
    expect(toolTitle("line")).toBe(toolRailText.en.line);
    expect(toolTitle("image")).toBe(toolRailText.en.image);

    // Language is presentation only: the draft, CSV data, selection, history
    // controls and connection state are unchanged.
    expect(CanvasUtils.serializeCanvas(canvas)).toEqual(serialized);
    expect(canvas.getActiveObject()).toBe(active);
    // Only the app-generated placeholder and unit follow the interface
    // language; every other chip character is unchanged.
    expect(document.querySelector(".doc-chip")!.textContent).toBe(
      chip.replace("自动 · 未连接", "Auto · Not connected").replace("未命名", "Untitled").replace("毫米", "mm"),
    );
    expect(undoButton().disabled).toBe(!undoWasEnabled);
    expect(redoButton().disabled).toBe(!redoWasEnabled);
    expect(get(csvData)).toEqual(csv);
    expect(get(connectionState)).toBe(connection);
    expect(get(printState)).toBe(printing);

    // The history still works after switching both ways.
    await changeLocale("zh_cn");
    expect(localStorage.getItem("locale")).toBe("zh_cn");
    expect(document.documentElement.lang).toBe("zh-CN");
    await expectLocaleChrome("zh_cn");
    expect(connectionDescription()).toContain("打印机未连接");
    expect(quickPrintButton().textContent?.trim()).toBe(quickPrintText.zh_cn.noPrinter);
    expect(toolTitle("text")).toBe(toolRailText.zh_cn.text);
    expect(toolTitle("image")).toBe(toolRailText.zh_cn.image);
    expect(CanvasUtils.serializeCanvas(canvas)).toEqual(serialized);

    undoButton().click();
    await settle();
    expect(canvas.getObjects()).toHaveLength(initialObjects);
  });

  it("reopens with the saved English choice and switches back to Chinese", async () => {
    localStorage.setItem("locale", "en");
    await mountApp();

    expect(document.documentElement.lang).toBe("en");
    await expectLocaleChrome("en");
    expect(connectionDescription()).toContain("NO PRINTER");

    await changeLocale("zh_cn");
    expect(localStorage.getItem("locale")).toBe("zh_cn");
    expect(document.documentElement.lang).toBe("zh-CN");

    await unmountApp();
    await mountApp();
    expect(document.documentElement.lang).toBe("zh-CN");
    await expectLocaleChrome("zh_cn");
  });

  it("uses the measured split desktop viewport without deducting wide-screen margins twice", async () => {
    const restore = setViewportSize(820, 560);
    try {
      await mountApp();
      const area = document.querySelector<HTMLElement>(".canvas-area")!;
      Object.defineProperties(area, { clientWidth: { value: 217 }, clientHeight: { value: 281 } });
      const fit = vi.spyOn(canvas, "fitVirtualZoom");
      editorButton('[data-zoom="fit"]').click();
      await settle();
      const [width, height] = fit.mock.calls.at(-1)!;
      expect(width).toBe(217);
      expect(height).toBeGreaterThan(240);
      expect(height).toBeLessThanOrEqual(281);
    } finally {
      restore();
    }
  });

  it("localizes the zoom cluster and status toggles while keeping the values and mouse actions", async () => {
    await mountApp();
    const zh = editorStatusText.zh_cn;
    const historyIcons = document.querySelectorAll('.undo-cluster svg[aria-hidden="true"]');
    expect([...historyIcons].map(el => el.getAttribute("data-hugeicon"))).toEqual(["undo", "redo"]);

    // The visible symbols and 100% value stay technical; every operation name,
    // hint and accessible name follows the default Simplified Chinese UI.
    expect(editorButton('[data-zoom="out"]').querySelector('svg[aria-hidden="true"]')?.getAttribute("data-hugeicon")).toBe("minus");
    expect(editorButton('[data-zoom="out"]').getAttribute("aria-label")).toBe(zh.zoomOut);
    expect(editorButton('[data-zoom="out"]').title).toBe(zh.zoomOutTitle);
    expect(editorButton('[data-zoom="in"]').querySelector('svg[aria-hidden="true"]')?.getAttribute("data-hugeicon")).toBe("plus");
    expect(editorButton('[data-zoom="in"]').getAttribute("aria-label")).toBe(zh.zoomIn);
    expect(editorButton('[data-zoom="in"]').title).toBe(zh.zoomInTitle);
    expect(editorButton('[data-zoom="fit"]').textContent!.trim()).toBe(zh.zoomToFit);
    expect(editorButton('[data-zoom="fit"]').getAttribute("aria-label")).toBe(zh.zoomToFitTitle);
    expect(editorButton('[data-zoom="fit"]').title).toBe(zh.zoomToFitTitle);
    expect(editorButton('[data-zoom="actual"]').textContent!.trim()).toBe(zh.actualSize);
    expect(editorButton('[data-zoom="actual"]').getAttribute("aria-label")).toBe(zh.actualSizeTitle);
    expect(editorButton('[data-zoom="actual"]').title).toBe(zh.actualSizeTitle);

    // The three real toggles start from their existing states, expose the
    // state both visibly and through aria-pressed, and explain the operation.
    const description = (control: HTMLElement) => document.getElementById(control.getAttribute("aria-describedby")!)?.textContent;
    expect([...document.querySelectorAll<HTMLElement>(".assist [data-snap]")].map(el => el.dataset.snap))
      .toEqual(["grid", "smart", "safe"]);
    const grid = () => editorButton('[data-snap="grid"]');
    const safe = () => editorButton('[data-snap="safe"]');
    const smart = () => editorButton('[data-snap="smart"]');
    expect(grid().textContent!.trim()).toBe(zh.gridCaption);
    expect(description(grid())).toBe(zh.gridSnap(false));
    expect(grid().getAttribute("aria-label")).toBe(zh.gridSnapName);
    expect(grid().getAttribute("aria-pressed")).toBe("false");
    expect(grid().title).toBe(zh.gridSnapTitle);
    expect(safe().textContent!.trim()).toBe(zh.safeAreaName);
    expect(description(safe())).toBe(zh.safeArea(false));
    expect(safe().getAttribute("aria-label")).toBe(zh.safeAreaName);
    expect(safe().getAttribute("aria-pressed")).toBe("false");
    expect(safe().title).toBe(zh.safeAreaTitle);
    expect(smart().textContent!.trim()).toBe(zh.smartSnapName);
    expect(description(smart())).toBe(zh.smartSnap(true));
    expect(smart().getAttribute("aria-label")).toBe(zh.smartSnapName);
    expect(smart().getAttribute("aria-pressed")).toBe("true");
    expect(smart().title).toBe(zh.smartSnapTitle);

    // The localized controls still drive the same canvas and document state.
    const initialZoom = zoomValue();
    editorButton('[data-zoom="out"]').click();
    await settle();
    expect(zoomValue()).not.toBe(initialZoom);
    editorButton('[data-zoom="actual"]').click();
    await settle();
    expect(zoomValue()).toBe("100%");
    editorButton('[data-zoom="in"]').click();
    await settle();
    expect(zoomValue()).toBe("105%");

    for (const key of ["0", "1"]) {
      for (const modifier of [{ ctrlKey: true }, { metaKey: true }]) {
        const event = new KeyboardEvent("keydown", { key, ...modifier, bubbles: true, cancelable: true });
        window.dispatchEvent(event);
        await settle();
        expect(event.defaultPrevented).toBe(false);
        expect(zoomValue()).toBe("105%");
      }
    }

    grid().click();
    await settle();
    expect(grid().textContent!.trim()).toBe(zh.gridCaption);
    expect(description(grid())).toBe(zh.gridSnap(true));
    expect(grid().getAttribute("aria-label")).toBe(zh.gridSnapName);
    expect(grid().getAttribute("aria-pressed")).toBe("true");
    safe().click();
    smart().click();
    await settle();
    expect(safe().textContent!.trim()).toBe(zh.safeAreaName);
    expect(description(safe())).toBe(zh.safeArea(true));
    expect(safe().getAttribute("aria-label")).toBe(zh.safeAreaName);
    expect(safe().getAttribute("aria-pressed")).toBe("true");
    expect(smart().textContent!.trim()).toBe(zh.smartSnapName);
    expect(description(smart())).toBe(zh.smartSnap(false));
    expect(smart().getAttribute("aria-label")).toBe(zh.smartSnapName);
    expect(smart().getAttribute("aria-pressed")).toBe("false");

    // The document state and the existing bilingual connection/document DPI
    // line remain real values rather than translated placeholders.
    expect(documentStateText()).toBe(zh.documentState.clean);
    expect(document.querySelector(".status .doc-chip")!.getAttribute("aria-label")).toBe(printerStatusText.zh_cn.document);
    expect(footerStatus()).toContain("自动 · 未连接");
    document.querySelector<HTMLButtonElement>('[data-tool="rect"]')!.click();
    await settle();
    expect(documentStateText()).toBe(zh.documentState.dirty);

    const zoomBeforeSwitch = zoomValue();
    await changeLocale("en");
    const en = editorStatusText.en;
    expect(editorButton('[data-zoom="out"]').getAttribute("aria-label")).toBe(en.zoomOut);
    expect(editorButton('[data-zoom="in"]').getAttribute("aria-label")).toBe(en.zoomIn);
    expect(editorButton('[data-zoom="fit"]').textContent!.trim()).toBe(en.zoomToFit);
    expect(editorButton('[data-zoom="fit"]').title).toBe(en.zoomToFitTitle);
    expect(editorButton('[data-zoom="actual"]').textContent!.trim()).toBe(en.actualSize);
    expect(editorButton('[data-zoom="actual"]').title).toBe(en.actualSizeTitle);
    // A language switch is presentation only: the current zoom, the toggle
    // states and the unsaved document survive unchanged.
    expect(zoomValue()).toBe(zoomBeforeSwitch);
    expect(grid().textContent!.trim()).toBe(en.gridCaption);
    expect(description(grid())).toBe(en.gridSnap(true));
    expect(grid().getAttribute("aria-label")).toBe(en.gridSnapName);
    expect(grid().getAttribute("aria-pressed")).toBe("true");
    expect(safe().textContent!.trim()).toBe(en.safeAreaName);
    expect(description(safe())).toBe(en.safeArea(true));
    expect(safe().getAttribute("aria-label")).toBe(en.safeAreaName);
    expect(safe().getAttribute("aria-pressed")).toBe("true");
    safe().click();
    await settle();
    expect(safe().textContent!.trim()).toBe(en.safeAreaName);
    expect(description(safe())).toBe(en.safeArea(false));
    expect(safe().getAttribute("aria-pressed")).toBe("false");
    expect(smart().textContent!.trim()).toBe(en.smartSnapName);
    expect(description(smart())).toBe(en.smartSnap(false));
    expect(smart().getAttribute("aria-label")).toBe(en.smartSnapName);
    expect(documentStateText()).toBe(en.documentState.dirty);
    expect(document.querySelector(".status .doc-chip")!.getAttribute("aria-label")).toBe(printerStatusText.en.document);
    expect(footerStatus()).toContain("Auto · Not connected");
  });

  it("shows starting and default-template loading states in the live language", async () => {
    const zh = editorStatusText.zh_cn;

    // The first render happens before the asynchronous starter document is
    // ready, so the status bar names the starting editor rather than the
    // later clean state.
    app = mount(App, { target: document.body });
    flushSync();
    expect(documentStateText()).toBe(zh.documentState.starting);
    await vi.waitFor(() => expect(documentStateText()).toBe(zh.documentState.clean));
    await unmountApp();

    // A stored default template keeps the startup preparing, and the status
    // bar distinguishes that load from an ordinary editor start.
    localStorage.setItem("default_template", JSON.stringify(ExportedLabelTemplateSchema.parse({
      title: "Startup default",
      label: { size: { width: 320, height: 168 }, dpmm: 8, printDirection: "left" },
      canvas: { version: "7.4.0", objects: [{ type: "Circle", radius: 14 }] },
    })));
    app = mount(App, { target: document.body });
    flushSync();
    expect(documentStateText()).toBe(zh.documentState.loadingDefault);

    // Switching during the load updates only the presentation; the stored
    // template is still read once and the finished document becomes clean.
    const loadDefault = vi.spyOn(LocalStoragePersistence, "loadDefaultTemplateDetailed");
    languageTrigger().click();
    flushSync();
    languageOption("en").click();
    flushSync();
    expect(documentStateText()).toBe(editorStatusText.en.documentState.loadingDefault);
    await vi.waitFor(() => expect(documentStateText()).toBe(editorStatusText.en.documentState.clean));
    expect(canvas.getObjects()).toHaveLength(1);
    expect(loadDefault).toHaveBeenCalledTimes(1);
  });

  it("re-renders a real quick print failure in the live interface language", async () => {
    await mountApp();
    printerMeta.set(modelsLibrary.find(m => m.model === "B1"));
    connectionState.set("connected");
    await settle();

    const button = quickPrintButton();
    expect(button.textContent?.trim()).toBe(quickPrintText.zh_cn.quickPrint);
    expect(button.disabled).toBe(false);
    button.click();
    await settle();

    // The real App quickPrint calls the printer layer. With no device session
    // it reports the app-owned "Printer not connected" failure without
    // creating a task.
    const failure = () => document.querySelector(".quick-menu .error")!;
    expect(failure().getAttribute("role")).toBe("alert");
    expect(failure().textContent).toContain("打印机未连接");

    await changeLocale("en");
    expect(failure().textContent).toContain("Printer not connected");
    expect(failure().textContent).not.toContain("打印机未连接");
    // Switching language must not start a second attempt.
    expect(failure().textContent).not.toContain("Sending");

    connectionState.set("disconnected");
    printerMeta.set(undefined);
    await settle();
  });

  it("keeps a language chosen in another tab reachable through storage events", async () => {
    await mountApp();
    await expectLocaleChrome("zh_cn");

    localStorage.setItem("locale", "en");
    window.dispatchEvent(new StorageEvent("storage", { key: "locale", newValue: "en" }));
    await settle();
    expect(document.documentElement.lang).toBe("en");
    await expectLocaleChrome("en");

    localStorage.removeItem("locale");
    window.dispatchEvent(new StorageEvent("storage", { key: null, newValue: null }));
    await settle();
    expect(document.documentElement.lang).toBe("zh-CN");
    await expectLocaleChrome("zh_cn");
  });

  it("keeps the only language entry in the top bar and opens its menu directly below", async () => {
    const restoreViewport = setViewportSize(1280, 800);
    try {
      await mountApp();
      const footer = document.querySelector<HTMLElement>("footer.status")!;
      expect([...footer.children].map(child => child.classList[0])).toEqual([
        "assist", "document-status",
      ]);
      expect(document.querySelectorAll(".locale-trigger")).toHaveLength(1);
      const more = moreTrigger();
      const language = document.querySelector<HTMLButtonElement>(".topbar-menu > .locale-trigger")!;
      expect(language.textContent?.trim()).toBe("简体中文");
      expect(language.getAttribute("aria-label")).toBe("语言 · 简体中文");
      expect(language.getAttribute("aria-haspopup")).toBe("menu");
      expect(language.getAttribute("aria-expanded")).toBe("false");
      const globe = language.querySelector<SVGSVGElement>('svg[data-hugeicon="language"]')!;
      expect(globe.getAttribute("width")).toBe("16");
      expect(globe.getAttribute("height")).toBe("16");
      const caret = language.querySelector<SVGSVGElement>('svg[data-hugeicon="down"]')!;
      expect(caret.getAttribute("width")).toBe("12");
      expect(caret.getAttribute("height")).toBe("12");
      expect(language.previousElementSibling?.classList.contains("locale-sep")).toBe(true);
      expect(language.previousElementSibling?.getAttribute("aria-hidden")).toBe("true");
      const topbarButtons = [...document.querySelectorAll<HTMLButtonElement>(".topbar-menu > .menu-btn")];
      expect(topbarButtons.slice(-2)).toEqual([more, language]);
      expect(more.querySelector('svg[data-hugeicon="more"]')?.getAttribute("width")).toBe("18");
      expect(more.querySelector('svg[data-hugeicon="more"]')?.getAttribute("height")).toBe("18");
      expect(more.querySelector('svg[data-hugeicon="down"]')?.getAttribute("width")).toBe("14");
      expect(more.querySelector('svg[data-hugeicon="down"]')?.getAttribute("height")).toBe("14");

      await openMoreMenu();
      expect([...document.querySelectorAll<HTMLButtonElement>(".document-menu [role=menuitem]")]
        .map(item => item.dataset.more)).toEqual(["clear", "about"]);
      expect(document.querySelector(".document-menu .menu-sep")).toBeTruthy();
      expect(document.querySelector('.document-menu [data-more="language"]')).toBeNull();
      const about = document.querySelector<HTMLButtonElement>('.document-menu [data-more="about"]')!;
      expect(about.textContent?.trim()).toBe("关于 NiimDesk");
      expect(about.getAttribute("aria-label")).toBe("关于 NiimDesk");
      expect(about.querySelector('svg[data-hugeicon="about"]')).toBeTruthy();
      await closeMoreMenu();
      expect(document.activeElement).toBe(more);
      expect(document.querySelectorAll(".locale-trigger")).toHaveLength(1);
      expect(document.querySelector(".topbar-menu > .locale-trigger")).toBe(language);
      expect(document.querySelector(".footer-language")).toBeNull();

      vi.spyOn(language, "getBoundingClientRect").mockReturnValue(
        boxRect({ left: 300, top: 60, width: 108, height: 32 }),
      );
      language.click();
      await settle();
      const menu = document.querySelector<HTMLElement>(".language-menu")!;
      expect(menu).toBeTruthy();
      expect(menu.id).toBe("topbar-locale-list");
      expect(menu.classList.contains("locale-menu")).toBe(true);
      expect(menu.getAttribute("role")).toBe("menu");
      expect(menu.getAttribute("aria-label")).toBe("语言");
      expect(language.getAttribute("aria-expanded")).toBe("true");
      expect(language.getAttribute("aria-controls")).toBe("topbar-locale-list");
      Object.defineProperty(menu, "offsetWidth", { configurable: true, value: 108 });
      Object.defineProperty(menu, "offsetHeight", { configurable: true, value: 72 });
      window.dispatchEvent(new Event("resize"));
      await settle();
      expect(menu.style.width).toBe("108px");
      expect(menu.style.left).toBe("300px");
      expect(menu.style.top).toBe(`${60 + 32 + 4}px`);

      const options = [...menu.querySelectorAll<HTMLButtonElement>('[role="menuitemradio"]')];
      expect(options.map(option => [
        option.dataset.languageOption, option.textContent?.trim(), option.getAttribute("aria-checked"),
      ])).toEqual([
        ["zh_cn", "简体中文", "true"],
        ["en", "English", "false"],
      ]);
      expect(options.every(option => option.tabIndex === -1)).toBe(true);
      expect(options.every(option => option.querySelector("svg") === null)).toBe(true);
      expect(document.activeElement).toBe(options[0]);

      const press = async (target: HTMLElement, key: string) => {
        const event = new KeyboardEvent("keydown", { key, bubbles: true, cancelable: true });
        target.dispatchEvent(event);
        await settle();
        return event;
      };
      await press(options[0], "ArrowDown");
      expect(document.activeElement).toBe(options[1]);
      await press(options[1], "ArrowUp");
      expect(document.activeElement).toBe(options[0]);
      await press(options[0], "End");
      expect(document.activeElement).toBe(options[1]);
      await press(options[1], "Home");
      expect(document.activeElement).toBe(options[0]);
      const composing = new KeyboardEvent("keydown", {
        key: "Escape", isComposing: true, bubbles: true, cancelable: true,
      });
      options[0].dispatchEvent(composing);
      await settle();
      expect(composing.defaultPrevented).toBe(false);
      expect(document.querySelector(".language-menu")).toBeTruthy();
      const escape = await press(options[0], "Escape");
      expect(escape.defaultPrevented).toBe(true);
      expect(document.querySelector(".language-menu")).toBeNull();
      expect(document.activeElement).toBe(language);
      expect(localStorage.getItem("locale")).toBeNull();

      language.focus();
      const openKey = await press(language, "ArrowDown");
      expect(openKey.defaultPrevented).toBe(true);
      expect(document.activeElement?.getAttribute("data-language-option")).toBe("zh_cn");
      document.body.dispatchEvent(new Event("pointerdown", { bubbles: true }));
      await settle();
      expect(document.querySelector(".language-menu")).toBeNull();
      expect(language.getAttribute("aria-expanded")).toBe("false");
      expect(document.activeElement).toBe(language);
      expect(localStorage.getItem("locale")).toBeNull();
    } finally {
      restoreViewport();
    }
  });

  it("restores focus to the topbar language trigger after an outside blank click so Delete keeps the selection", async () => {
    const restoreViewport = setViewportSize(1366, 768);
    try {
      await mountApp();
      document.querySelector<HTMLButtonElement>('[data-tool="line"]')!.click();
      await settle();
      const selected = canvas.getActiveObject();
      expect(selected).toBeTruthy();
      const count = canvas.getObjects().length;
      const language = languageTrigger();

      for (const target of [
        document.querySelector<HTMLElement>(".topbar")!,
        document.querySelector<HTMLElement>("footer.status")!,
      ]) {
        language.click();
        await settle();
        expect(document.querySelector(".language-menu")).toBeTruthy();
        expect(document.querySelector(".language-menu")!.contains(document.activeElement))
          .toBe(true);
        // The outside press closes the menu on pointerdown; the browser's
        // mousedown default moves focus to body only after the microtasks.
        target.dispatchEvent(new Event("pointerdown", { bubbles: true }));
        await tick();
        if (document.activeElement instanceof HTMLElement) document.activeElement.blur();
        await settle();
        expect(document.querySelector(".language-menu")).toBeNull();
        expect(document.activeElement).toBe(language);
        const deleteKey = new KeyboardEvent("keydown", {
          key: "Delete", bubbles: true, cancelable: true,
        });
        document.activeElement!.dispatchEvent(deleteKey);
        await settle();
        expect(deleteKey.defaultPrevented).toBe(false);
        expect(canvas.getObjects()).toHaveLength(count);
        expect(canvas.getActiveObject()).toBe(selected);
      }
    } finally {
      restoreViewport();
    }
  });

  it("leaves focus on outside controls, inputs, canvas and dialogs when the topbar language menu closes", async () => {
    const restoreViewport = setViewportSize(1366, 768);
    try {
      await mountApp();
      document.querySelector<HTMLButtonElement>('[data-tool="rect"]')!.click();
      await settle();
      const language = languageTrigger();
      const press = async (target: HTMLElement, focusAfterPress: () => void) => {
        language.click();
        await settle();
        expect(document.querySelector(".language-menu")).toBeTruthy();
        target.dispatchEvent(new Event("pointerdown", { bubbles: true }));
        await tick();
        focusAfterPress();
        await settle();
        expect(document.querySelector(".language-menu")).toBeNull();
      };

      const grid = document.querySelector<HTMLButtonElement>('.assist [data-snap="grid"]')!;
      await press(grid, () => grid.focus());
      expect(document.activeElement).toBe(grid);

      const input = document.querySelector<HTMLInputElement>(".props .wh input")!;
      expect(input).toBeTruthy();
      await press(input, () => input.focus());
      expect(document.activeElement).toBe(input);

      const area = document.querySelector<HTMLElement>(".canvas-area")!;
      await press(area, () => area.focus({ preventScroll: true }));
      expect(document.activeElement).toBe(area);

      const fonts = document.querySelector<HTMLButtonElement>(".topbar-menu > .fonts-entry")!;
      await press(fonts, () => {
        fonts.focus();
        fonts.click();
      });
      expect(document.querySelector('[role="dialog"][aria-labelledby="fonts-dialog-title"]')).toBeTruthy();
      expect(document.activeElement).not.toBe(language);
      window.dispatchEvent(new KeyboardEvent("keydown", { key: "Escape", bubbles: true, cancelable: true }));
      await settle();
      expect(document.querySelector('[role="dialog"][aria-labelledby="fonts-dialog-title"]')).toBeNull();
      expect(document.activeElement).toBe(fonts);

      const more = moreTrigger();
      await press(more, () => {
        more.focus();
        more.click();
      });
      expect(document.querySelector(".document-menu")).toBeTruthy();
      expect(document.querySelector(".document-menu")!.contains(document.activeElement)).toBe(true);
      expect(document.activeElement).not.toBe(language);
      await closeMoreMenu();
      expect(document.activeElement).toBe(more);

      // More and the language menu are mutually exclusive: opening one closes
      // the other and leaves focus in the newly opened menu.
      more.click();
      await settle();
      expect(document.querySelector(".document-menu")).toBeTruthy();
      language.click();
      await settle();
      expect(document.querySelector(".document-menu")).toBeNull();
      expect(document.querySelector(".language-menu")).toBeTruthy();
      expect(document.activeElement?.getAttribute("data-language-option")).toBe("zh_cn");
      more.click();
      await settle();
      expect(document.querySelector(".language-menu")).toBeNull();
      expect(document.querySelector(".document-menu")).toBeTruthy();
      expect(document.querySelector(".document-menu")!.contains(document.activeElement)).toBe(true);
      await closeMoreMenu();
      expect(document.activeElement).toBe(more);
    } finally {
      restoreViewport();
    }
  });

  it("switches the live editor from the topbar language menu and keeps selection, history and data", async () => {
    const restoreViewport = setViewportSize(1366, 768);
    try {
      localStorage.setItem("unrelated_preference", "keep-me");
      await mountApp();
      document.querySelector<HTMLButtonElement>('[data-tool="rect"]')!.click();
      await settle();
      const rect = canvas.getObjects().at(-1)!;
      const serialized = CanvasUtils.serializeCanvas(canvas);
      const active = canvas.getActiveObject();
      const chip = document.querySelector(".doc-chip")!.textContent!;
      const undoWasEnabled = !undoButton().disabled;
      const redoWasEnabled = !redoButton().disabled;
      const zoom = zoomValue();
      const language = languageTrigger();
      expect(active).toBe(rect);
      const position = [rect.left, rect.top];

      language.focus();
      language.click();
      await settle();
      const arrow = new KeyboardEvent("keydown", { key: "ArrowDown", bubbles: true, cancelable: true });
      document.activeElement!.dispatchEvent(arrow);
      await settle();
      expect(arrow.defaultPrevented).toBe(true);
      expect(document.activeElement?.getAttribute("data-language-option")).toBe("en");
      expect([rect.left, rect.top]).toEqual(position);
      expect(canvas.getActiveObject()).toBe(active);
      document.querySelector<HTMLButtonElement>('.language-menu [data-language-option="en"]')!.click();
      await settle();

      expect(localStorage.getItem("locale")).toBe("en");
      expect(localStorage.getItem("unrelated_preference")).toBe("keep-me");
      expect(document.documentElement.lang).toBe("en");
      expect(language.textContent?.trim()).toBe("English");
      expect(language.getAttribute("aria-label")).toBe("Language · English");
      expect(language.getAttribute("aria-expanded")).toBe("false");
      expect(document.querySelector(".language-menu")).toBeNull();
      expect(document.activeElement).toBe(language);
      expect(document.querySelector(".topbar-menu > .about-entry")).toBeNull();
      await openMoreMenu();
      const aboutEn = document.querySelector<HTMLButtonElement>('.document-menu [data-more="about"]')!;
      expect(aboutEn.textContent?.trim()).toBe("About NiimDesk");
      expect(aboutEn.getAttribute("aria-label")).toBe("About NiimDesk");
      await closeMoreMenu();
      expect(document.activeElement).toBe(moreTrigger());
      expect(connectionDescription()).toContain("NO PRINTER");
      expect(toolTitle("text")).toBe(toolRailText.en.text);
      expect(zoomValue()).toBe(zoom);
      expect(CanvasUtils.serializeCanvas(canvas)).toEqual(serialized);
      expect(canvas.getActiveObject()).toBe(active);
      expect(document.querySelector(".doc-chip")!.textContent).toBe(
        chip.replace("自动 · 未连接", "Auto · Not connected").replace("未命名", "Untitled").replace("毫米", "mm"),
      );
      expect(undoButton().disabled).toBe(!undoWasEnabled);
      expect(redoButton().disabled).toBe(!redoWasEnabled);

      language.click();
      await settle();
      const options = [...document.querySelectorAll<HTMLButtonElement>(
        '.language-menu [role="menuitemradio"]',
      )];
      expect(options.map(option => [option.dataset.languageOption, option.getAttribute("aria-checked")]))
        .toEqual([["zh_cn", "false"], ["en", "true"]]);
      expect(document.activeElement).toBe(options[1]);
      options[0].click();
      await settle();
      expect(localStorage.getItem("locale")).toBe("zh_cn");
      expect(document.documentElement.lang).toBe("zh-CN");
      expect(language.textContent?.trim()).toBe("简体中文");
      expect(language.getAttribute("aria-label")).toBe("语言 · 简体中文");
      expect(document.activeElement).toBe(language);
      expect(CanvasUtils.serializeCanvas(canvas)).toEqual(serialized);
      expect(canvas.getActiveObject()).toBe(active);
      expect(zoomValue()).toBe(zoom);
    } finally {
      restoreViewport();
    }
  });

  it("keeps the More menu to Clear and About with its disabled state and confirmation", async () => {
    await mountApp();
    const more = moreTrigger();
    await openMoreMenu();
    expect([...document.querySelectorAll<HTMLButtonElement>(".document-menu [role=menuitem]")]
      .map(item => item.dataset.more)).toEqual(["clear", "about"]);
    expect(document.querySelector(".document-menu .menu-sep")).toBeTruthy();
    const clear = document.querySelector<HTMLButtonElement>('[data-more="clear"]')!;
    expect(clear.disabled).toBe(false);
    expect(clear.classList.contains("danger")).toBe(true);
    const objectsBefore = canvas.getObjects().length;
    clear.click();
    await settle();
    expect(document.querySelector(".replace-dialog")).toBeTruthy();
    document.querySelector<HTMLButtonElement>(".replace-secondary")!.click();
    await settle();
    expect(canvas.getObjects()).toHaveLength(objectsBefore);
    expect(document.querySelector(".replace-dialog")).toBeNull();
    expect(document.activeElement).toBe(more);

    await openMoreMenu();
    document.querySelector<HTMLButtonElement>('[data-more="clear"]')!.click();
    await settle();
    document.querySelector<HTMLButtonElement>(".replace-danger")!.click();
    await settle();
    expect(canvas.getObjects()).toHaveLength(0);
    expect(document.activeElement).toBe(more);

    await openMoreMenu();
    const disabled = document.querySelector<HTMLButtonElement>('[data-more="clear"]')!;
    expect(disabled.disabled).toBe(true);
    expect([...document.querySelectorAll<HTMLButtonElement>(".document-menu [role=menuitem]")]
      .map(item => item.dataset.more)).toEqual(["clear", "about"]);
    expect(document.querySelector(".document-menu .menu-sep")).toBeTruthy();
    expect(document.activeElement).toBe(document.querySelector('[data-more="about"]'));
    disabled.click();
    expect(document.querySelector(".replace-dialog")).toBeNull();
    expect(document.activeElement?.getAttribute("data-more")).toBe("about");
    window.dispatchEvent(new KeyboardEvent("keydown", { key: "Escape", bubbles: true, cancelable: true }));
    await settle();
    expect(document.querySelector(".document-menu")).toBeNull();
    expect(document.activeElement).toBe(more);
  });

  it("keeps a single topbar language entry and its open options across viewport widths", async () => {
    const restoreViewport = setViewportSize(1024, 800);
    try {
      await mountApp();
      const language = languageTrigger();
      expect(document.querySelectorAll(".locale-trigger")).toHaveLength(1);
      expect(document.querySelector(".footer-language")).toBeNull();
      expect(document.querySelector(".topbar-menu > .locale-trigger")).toBe(language);
      await openMoreMenu();
      expect(document.querySelector('.document-menu [data-more="language"]')).toBeNull();
      expect(document.querySelector('.document-menu [data-more="about"]')).toBeTruthy();
      expect(document.querySelector(".document-menu .menu-sep")).toBeTruthy();
      await closeMoreMenu();

      language.click();
      await settle();
      const options = [...document.querySelectorAll<HTMLButtonElement>(
        '.language-menu [role="menuitemradio"]',
      )];
      expect(options.map(option => option.dataset.languageOption)).toEqual(["zh_cn", "en"]);
      expect(document.activeElement).toBe(options[0]);

      for (const width of [1199, 1200, 1280, 390]) {
        Object.defineProperty(window, "innerWidth", { configurable: true, value: width });
        window.dispatchEvent(new Event("resize"));
        await settle();
        expect(document.querySelectorAll(".locale-trigger")).toHaveLength(1);
        expect(document.querySelector(".topbar-menu > .locale-trigger")).toBe(language);
        expect(document.querySelector(".footer-language")).toBeNull();
        expect(document.querySelector(".language-menu")).toBeTruthy();
        expect(document.activeElement).toBe(options[0]);
      }
      options[1].click();
      await settle();
      expect(localStorage.getItem("locale")).toBe("en");
      expect(document.documentElement.lang).toBe("en");
      expect(document.activeElement).toBe(language);
      expect(document.querySelector(".language-menu")).toBeNull();
    } finally {
      restoreViewport();
    }
  });

  it("opens About from More, closes it with focus returning to More, and shows it only there", async () => {
    const restoreViewport = setViewportSize(1280, 800);
    try {
      await mountApp();
      const more = moreTrigger();
      expect(document.querySelector(".topbar-menu > .about-entry")).toBeNull();
      expect(document.querySelector(".document-menu")).toBeNull();
      const buttons = [...document.querySelectorAll<HTMLButtonElement>(".topbar-menu > .menu-btn")];
      expect(buttons.slice(-2)).toEqual([more, languageTrigger()]);
      const openAbout = async () => {
        await openMoreMenu();
        const about = document.querySelector<HTMLButtonElement>('.document-menu [data-more="about"]')!;
        expect(about.textContent?.trim()).toBe("关于 NiimDesk");
        expect(about.getAttribute("aria-label")).toBe("关于 NiimDesk");
        expect(about.querySelector('svg[data-hugeicon="about"]')).toBeTruthy();
        expect(about.getAttribute("type")).toBe("button");
        expect(about.getAttribute("role")).toBe("menuitem");
        about.click();
        await settle();
        expect(document.querySelector(".document-menu")).toBeNull();
        expect(more.getAttribute("aria-expanded")).toBe("false");
        expect(document.querySelector('[role="dialog"][aria-labelledby="about-title"]')).toBeTruthy();
        expect(document.activeElement).toBe(document.querySelector(".dialog-close"));
      };

      await openAbout();
      window.dispatchEvent(new KeyboardEvent("keydown", { key: "Escape", bubbles: true, cancelable: true }));
      await settle();
      expect(document.querySelector('[role="dialog"]')).toBeNull();
      expect(document.activeElement).toBe(more);

      await openAbout();
      document.querySelector<HTMLButtonElement>(".dialog-close")!.click();
      await settle();
      expect(document.querySelector('[role="dialog"]')).toBeNull();
      expect(document.activeElement).toBe(more);
      expect(document.querySelector('[data-more="about"]')).toBeNull();
      expect(document.querySelector('[data-more="language"]')).toBeNull();
    } finally {
      restoreViewport();
    }
  });

  it("opens the empty canvas menu with plain localized labels and keyboard focus", async () => {
    await mountApp();
    canvas.discardActiveObject();
    await settle();

    // The menu opens from the canvas but puts keyboard focus on its first
    // enabled item, and closing returns that focus to the previous control.
    const opener = moreTrigger();
    opener.focus();
    await openCanvasMenu();

    const menu = canvasMenu();
    const zh = canvasMenuText.zh_cn;
    expect(menu).toBeTruthy();
    expect(menu.getAttribute("aria-label")).toBe(zh.menuLabel);

    const copy = canvasMenuButton(zh.copy);
    expect(menuItemText(copy)).toBe(zh.copy);
    expect(copy.getAttribute("aria-label")).toBe(zh.copy);
    for (const label of [zh.copy, zh.cut, zh.duplicate, zh.front, zh.back, zh.lock, zh.delete]) {
      expect(canvasMenuButton(label).disabled, label).toBe(true);
    }
    for (const label of [zh.group, zh.ungroup]) {
      expect(canvasMenuButton(label).disabled, label).toBe(true);
    }
    const paste = canvasMenuButton(zh.paste);
    expect(paste.disabled).toBe(false);
    expect(canvasMenuButton("键盘快捷键")).toBeUndefined();
    expect(document.activeElement).toBe(paste);
    // No editor object is on the internal clipboard in a fresh profile.
    expect(canvasMenuButton(activeClipboard().menuPasteInternal)).toBeUndefined();

    for (const key of ["ArrowDown", "Home", "End", "Tab"]) {
      paste.dispatchEvent(menuKey(key));
      expect(document.activeElement).toBe(paste);
    }

    // The open menu follows the interface language without closing or
    // changing the empty selection and history state. A modal context menu
    // covers the rail, so the live switch arrives from another editor tab.
    const undoWasEnabled = !undoButton().disabled;
    await changeLocaleInOtherTab("en");
    const en = canvasMenuText.en;
    expect(canvasMenu().getAttribute("aria-label")).toBe(en.menuLabel);
    expect(canvasMenuButton(en.copy).getAttribute("aria-label")).toBe(en.copy);
    expect(menuItemText(canvasMenuButton(en.paste))).toBe(en.paste);
    expect(undoButton().disabled).toBe(!undoWasEnabled);

    canvasMenuButton(en.paste).dispatchEvent(menuKey("Escape"));
    await settle();
    expect(menuIsOpen()).toBe(false);
    expect(document.activeElement).toBe(opener);
  });

  it("keeps a single and a real group selected while the canvas menu follows the language", async () => {
    await mountApp();
    document.querySelector<HTMLButtonElement>('[data-tool="rect"]')!.click();
    await settle();
    document.querySelector<HTMLButtonElement>('[data-tool="circle"]')!.click();
    await settle();
    const rect = canvas.getObjects().at(-2)!;
    const circle = canvas.getObjects().at(-1)!;

    await selectObject(rect);
    await openCanvasMenu();
    const zh = canvasMenuText.zh_cn;
    expect(canvasMenuButton(zh.copy).disabled).toBe(false);
    expect(canvasMenuButton(zh.group).disabled).toBe(true);
    expect(canvasMenuButton(zh.ungroup).disabled).toBe(true);
    expect(canvasMenuButton(zh.front).disabled).toBe(false);
    expect(canvasMenuButton(zh.lock).disabled).toBe(false);

    // Switch while the menu is open. The artwork serialization and the
    // selected object must stay exactly as they were.
    const serialized = CanvasUtils.serializeCanvas(canvas);
    const active = canvas.getActiveObject();
    await changeLocale("en");
    const en = canvasMenuText.en;
    expect(canvasMenuButton(en.copy).getAttribute("aria-label")).toBe(en.copy);
    expect(CanvasUtils.serializeCanvas(canvas)).toEqual(serialized);
    expect(canvas.getActiveObject()).toBe(active);
    canvasMenuButton(en.copy).dispatchEvent(menuKey("Escape"));
    await settle();

    // Two objects form a real ActiveSelection: Group is enabled, Ungroup is
    // not. Run the action from the menu and verify the created group, then
    // use the history controls to keep the original selection recoverable.
    await selectObjects([rect, circle]);
    await openCanvasMenu();
    expect(canvasMenuButton(en.group).disabled).toBe(false);
    expect(canvasMenuButton(en.ungroup).disabled).toBe(true);
    canvasMenuButton(en.group).click();
    await settle();
    expect(menuIsOpen()).toBe(false);
    const group = canvas.getActiveObject();
    expect(group).toBeInstanceOf(Group);
    expect(group).not.toBeInstanceOf(ActiveSelection);
    const countWithGroup = canvas.getObjects().length;
    expect(countWithGroup).toBe(2);
    expect(undoButton().disabled).toBe(false);
    undoButton().click();
    await settle();
    expect(canvas.getObjects()).toHaveLength(countWithGroup + 1);
    expect(canvas.getObjects().filter(object => object.type === "group")).toHaveLength(0);
    expect(canvas.getObjects().filter(object => object.type === "rect")).toHaveLength(1);
    expect(canvas.getObjects().filter(object => object.type === "circle")).toHaveLength(1);
    redoButton().click();
    await settle();
    expect(canvas.getObjects()).toHaveLength(countWithGroup);
    const regrouped = canvas.getActiveObject();
    expect(regrouped).toBeInstanceOf(Group);

    // The same menu now offers Ungroup and no longer offers Group.
    canvas.setActiveObject(regrouped as FabricObject);
    await settle();
    await openCanvasMenu();
    expect(canvasMenuButton(en.ungroup).disabled).toBe(false);
    expect(canvasMenuButton(en.group).disabled).toBe(true);
    canvasMenuButton(en.ungroup).click();
    await settle();
    expect(menuIsOpen()).toBe(false);
    expect(canvas.getObjects()).toHaveLength(countWithGroup + 1);
    expect(canvas.getObjects().filter(object => object.type === "group")).toHaveLength(0);
    expect(canvas.getObjects().filter(object => object.type === "rect")).toHaveLength(1);
    expect(canvas.getObjects().filter(object => object.type === "circle")).toHaveLength(1);
  });

  it("keeps the internal clipboard item localized and the label unchanged", async () => {
    await mountApp();
    const text = canvas.getObjects()[0];
    await selectObject(text);
    await openCanvasMenu();
    canvasMenuButton(canvasMenuText.zh_cn.copy).click();
    await settle();
    expect(menuIsOpen()).toBe(false);

    // The internal paste item appears only once the editor owns a copy. The
    // existing clipboard pack supplies its name in both languages.
    await openCanvasMenu();
    const zh = canvasMenuText.zh_cn;
    const internalChinese = canvasMenuButton(clipboardText.zh_cn.menuPasteInternal);
    expect(internalChinese).toBeTruthy();
    expect(internalChinese.getAttribute("aria-label")).toBe(clipboardText.zh_cn.menuPasteInternal);
    expect(menuItemText(internalChinese)).toBe(clipboardText.zh_cn.menuPasteInternal);
    expect(canvasMenuButton(zh.paste).disabled).toBe(false);

    const serialized = CanvasUtils.serializeCanvas(canvas);
    const count = canvas.getObjects().length;
    await changeLocale("en");
    const internalEnglish = canvasMenuButton(clipboardText.en.menuPasteInternal);
    expect(internalEnglish).toBeTruthy();
    expect(internalEnglish.getAttribute("aria-label")).toBe(clipboardText.en.menuPasteInternal);
    expect(CanvasUtils.serializeCanvas(canvas)).toEqual(serialized);
    expect(canvas.getObjects()).toHaveLength(count);

    internalEnglish.click();
    await vi.waitFor(() => expect(canvas.getObjects()).toHaveLength(count + 1));
    expect(menuIsOpen()).toBe(false);
    undoButton().click();
    await settle();
    expect(canvas.getObjects()).toHaveLength(count);
  });

  it("selects and duplicates the object actually under a context-menu pointer", async () => {
    useRetinaDisplay();
    await mountApp();
    expect(canvas.getRetinaScaling()).toBeGreaterThan(1);
    expect(canvas.upperCanvasEl.width).toBe(canvas.getWidth() * canvas.getRetinaScaling());
    const [a, b] = await addRects(2);
    placeRect(a, 30, 20);
    placeRect(b, 150, 20);
    a.set({ fill: "#ff0000" });
    b.set({ fill: "#00ff00" });
    const undoWasEnabled = !undoButton().disabled;
    placeCanvasOnScreen();

    // With no selection, right-clicking the visible center of B must select
    // B, not leave the menu on the empty canvas.
    canvas.discardActiveObject();
    await settle();
    await openCanvasMenuAt(162, 32);
    expect(canvas.getActiveObject()).toBe(b);
    expect(canvasMenuButton(canvasMenuText.zh_cn.copy).disabled).toBe(false);
    await closeCanvasMenu();

    // Reproduce the employee path: select A, right-click B, then Duplicate.
    // The menu must switch to the real hit (B), so the clone comes from B.
    await selectObject(a);
    await openCanvasMenuAt(162, 32);
    expect(canvas.getActiveObject()).toBe(b);
    // Changing the active object is not a document edit.
    expect(undoButton().disabled).toBe(!undoWasEnabled);
    const beforeDuplicateCount = canvas.getObjects().length;
    canvasMenuButton(canvasMenuText.zh_cn.duplicate).click();
    await vi.waitFor(() => expect(canvas.getObjects()).toHaveLength(beforeDuplicateCount + 1));
    const clone = canvas.getObjects().at(-1)!;
    expect(clone).not.toBe(a);
    expect(clone).not.toBe(b);
    expect(clone.fill).toBe("#00ff00");
    expect(clone.left).toBe(160);
    expect(clone.top).toBe(30);
    undoButton().click();
    await settle();
    expect(canvas.getObjects()).toHaveLength(beforeDuplicateCount);
  });

  it("keeps an existing multi-selection on a member but switches on another object", async () => {
    useRetinaDisplay();
    await mountApp();
    const [a, b, c] = await addRects(3);
    placeRect(a, 30, 20);
    placeRect(b, 150, 20);
    placeRect(c, 190, 70);
    await selectObjects([a, b]);
    const multi = canvas.getActiveObject();
    expect(multi).toBeInstanceOf(ActiveSelection);
    const undoWasEnabled = !undoButton().disabled;
    placeCanvasOnScreen();
    // The member is still in the canvas stack and is the real hit; the menu
    // keeps it because it already belongs to the active multi-selection.
    expect(canvas.searchPossibleTargets(canvas.getObjects(), new Point(42, 32)).target).toBe(a);

    await openCanvasMenuAt(42, 32);
    expect(canvas.getActiveObject()).toBe(multi);
    expect(canvas.getActiveObjects()).toEqual([a, b]);
    expect(canvasMenuButton(canvasMenuText.zh_cn.group).disabled).toBe(false);
    expect(undoButton().disabled).toBe(!undoWasEnabled);
    await closeCanvasMenu();

    // Empty canvas keeps the existing selection instead of clearing it.
    await openCanvasMenuAt(100, 60);
    expect(canvas.getActiveObject()).toBe(multi);
    expect(canvas.getActiveObjects()).toEqual([a, b]);
    expect(canvasMenuButton(canvasMenuText.zh_cn.group).disabled).toBe(false);
    await closeCanvasMenu();

    // A non-member is still a real hit and replaces the multi-selection. This
    // separates "the pointer hit nothing" from "the pointer hit a member".
    await openCanvasMenuAt(202, 82);
    expect(canvas.getActiveObject()).toBe(c);
    expect(canvas.getActiveObjects()).toEqual([c]);
    expect(canvasMenuButton(canvasMenuText.zh_cn.group).disabled).toBe(true);
  });

  it("keeps a real group atomic and ignores locked or hidden objects", async () => {
    useRetinaDisplay();
    await mountApp();
    const [a, b] = await addRects(2);
    placeRect(a, 30, 20);
    placeRect(b, 80, 20);
    await selectObjects([a, b]);
    await openCanvasMenu();
    canvasMenuButton(canvasMenuText.zh_cn.group).click();
    await settle();
    const group = canvas.getActiveObject();
    expect(group).toBeInstanceOf(Group);
    expect(group).not.toBeInstanceOf(ActiveSelection);
    canvas.discardActiveObject();
    await settle();

    placeCanvasOnScreen();
    // The child's center is still the group's selectable layer.
    await openCanvasMenuAt(42, 32);
    expect(canvas.getActiveObject()).toBe(group);
    expect(canvasMenuButton(canvasMenuText.zh_cn.ungroup).disabled).toBe(false);

    // A locked object is not a real target, even when right-clicked directly.
    canvasMenuButton(canvasMenuText.zh_cn.lock).click();
    await settle();
    expect(canvas.getActiveObject()).toBeFalsy();
    await openCanvasMenuAt(42, 32);
    expect(canvas.getActiveObject()).toBeFalsy();
    expect(canvasMenuButton(canvasMenuText.zh_cn.copy).disabled).toBe(true);
    await closeCanvasMenu();

    // Hidden objects are excluded by Fabric's target search as well.
    const [c] = await addRects(1);
    placeRect(c, 180, 70);
    canvas.discardActiveObject();
    c.set("visible", false); // retained in older documents
    canvas.fire("object:modified", { target: c });
    await settle();
    expect(canvas.getActiveObject()).toBeFalsy();
    await openCanvasMenuAt(192, 82);
    expect(canvas.getActiveObject()).toBeFalsy();
  });

  it("keeps the active object when the menu opens on its control handle", async () => {
    useRetinaDisplay();
    await mountApp();
    const [background, a, b] = await addRects(3);
    placeRect(background, 1, 1, 238, 94);
    placeRect(a, 30, 15, 60, 52);
    placeRect(b, 150, 15, 60, 52);
    placeCanvasOnScreen();

    await selectObject(a);
    a.setCoords();
    const handle = a.oCoords.tl;
    expect(handle).toBeDefined();
    // Just outside A's own polygon but inside the top-left control's hit
    // area; only control priority makes A the target instead of the
    // full-label background under the pointer.
    await openCanvasMenuAtViewport(new Point(handle.x - 4, handle.y - 4));
    expect(canvas.getActiveObject()).toBe(a);
    expect(canvas.getActiveObjects()).toEqual([a]);
    const beforeDelete = canvas.getObjects().length;
    canvasMenuButton(canvasMenuText.zh_cn.delete).click();
    await settle();
    expect(canvas.getObjects()).toHaveLength(beforeDelete - 1);
    expect(canvas.getObjects()).not.toContain(a);
    expect(canvas.getObjects()).toContain(background);
    expect(canvas.getObjects()).toContain(b);
    undoButton().click();
    await settle();
    expect(canvas.getObjects()).toHaveLength(beforeDelete);
  });

  it("keeps a multi-selection when the menu opens in its empty interior", async () => {
    useRetinaDisplay();
    await mountApp();
    const [background, a, b] = await addRects(3);
    placeRect(background, 1, 1, 238, 94);
    placeRect(a, 30, 15, 60, 52);
    placeRect(b, 150, 15, 60, 52);
    placeCanvasOnScreen();

    await selectObjects([a, b]);
    const multi = canvas.getActiveObject();
    expect(multi).toBeInstanceOf(ActiveSelection);
    // The midpoint is inside the selection's plane but over neither member,
    // and the full-label background is the next hit in the object stack.
    await openCanvasMenuAt(120, 41);
    expect(canvas.getActiveObject()).toBe(multi);
    expect(canvas.getActiveObjects()).toEqual([a, b]);
    expect(canvasMenuButton(canvasMenuText.zh_cn.group).disabled).toBe(false);
    const beforeDelete = canvas.getObjects().length;
    canvasMenuButton(canvasMenuText.zh_cn.delete).click();
    await settle();
    expect(canvas.getObjects()).toHaveLength(beforeDelete - 2);
    expect(canvas.getObjects()).not.toContain(a);
    expect(canvas.getObjects()).not.toContain(b);
    expect(canvas.getObjects()).toContain(background);
    undoButton().click();
    await settle();
    expect(canvas.getObjects()).toHaveLength(beforeDelete);
  });

  it("protects the selection behind the menu and duplicates once after returning to the canvas", async () => {
    await mountApp();
    const [a] = await addRects(1);
    placeRect(a, 30, 20);
    const count = canvas.getObjects().length;
    await selectObject(a);
    await openCanvasMenu();
    const duplicate = canvasMenuButton(canvasMenuText.zh_cn.duplicate);
    expect(duplicate.disabled).toBe(false);
    expect(duplicate.getAttribute("aria-label")).toBe(canvasMenuText.zh_cn.duplicate);
    expect(duplicate.querySelector("kbd")).toBeNull();
    // Focus sits on the menu, as it does for a keyboard user after opening it.
    expect(canvasMenu().contains(document.activeElement)).toBe(true);
    // Direction keys belong to the menu and must not nudge the artwork.
    const leftBeforeArrow = a.left;
    document.activeElement!.dispatchEvent(new KeyboardEvent("keydown", {
      key: "ArrowRight", code: "ArrowRight", bubbles: true, cancelable: true,
    }));
    await settle();
    expect(a.left).toBe(leftBeforeArrow);
    expect(canvasMenu().contains(document.activeElement)).toBe(true);
    for (const init of [
      { key: "d", ctrlKey: true }, { key: "d", metaKey: true }, { key: "a", ctrlKey: true },
      { key: "s", ctrlKey: true }, { key: "z", metaKey: true }, { key: "Delete" }, { key: "Backspace" },
    ]) {
      document.activeElement!.dispatchEvent(new KeyboardEvent("keydown", { ...init, bubbles: true, cancelable: true }));
      await settle();
      expect(canvas.getObjects()).toHaveLength(count);
      expect(canvas.getActiveObject()).toBe(a);
      expect(canvasMenu().contains(document.activeElement)).toBe(true);
      expect(document.querySelector(".save-dialog")).toBeNull();
    }
    await closeCanvasMenu();
    expect(menuIsOpen()).toBe(false);
    const area = document.querySelector<HTMLElement>(".canvas-area")!;
    area.focus();
    area.dispatchEvent(new KeyboardEvent("keydown", {
      key: "d", code: "KeyD", ctrlKey: true, bubbles: true, cancelable: true,
    }));
    await vi.waitFor(() => expect(canvas.getObjects()).toHaveLength(count + 1));
    undoButton().click();
    await settle();
    expect(canvas.getObjects()).toHaveLength(count);
  });
});


const activeTopbar = () => document.documentElement.lang === "en" ? topbarText.en : topbarText.zh_cn;
const activeProps = () => document.documentElement.lang === "en" ? propsPanelText.en : propsPanelText.zh_cn;
const propsHeadTitle = () => document.querySelector(".props .p-head b")!.textContent!.trim();
const propsHeadStatus = () =>
  document.querySelector(".props .p-meta")!.textContent!.replace(/[▾▴]/g, "").trim();
const propsHeadings = () =>
  [...document.querySelectorAll(".props h3")].map(heading => heading.textContent!.trim());
const propsHeading = (text: string) =>
  [...document.querySelectorAll<HTMLElement>(".props h3")]
    .find(heading => heading.textContent!.trim() === text)!;
const propsInput = (selector: string) => document.querySelector<HTMLInputElement>(`.props ${selector}`)!;
const propsButton = (label: string) =>
  [...document.querySelectorAll<HTMLButtonElement>(".props button")]
    .find(node => node.getAttribute("aria-label") === label);
const editButton = (label: string) =>
  [...document.querySelectorAll<HTMLButtonElement>(".edit-strip button, .edit-menu button")]
    .find(node => node.getAttribute("aria-label") === label);
function openLayerMenu() {
  document.querySelector<HTMLButtonElement>('[data-edit="layer"]')!.click();
  flushSync();
}
function openArrange() {
  if (!document.querySelector(".edit-menu")) {
    document.querySelector<HTMLButtonElement>('[data-edit="arrange"]')!.click();
    flushSync();
  }
}
async function pressEditButton(label: string) {
  if (!editButton(label)) openArrange();
  const control = editButton(label);
  expect(control, label).toBeTruthy();
  expect(control!.disabled).toBe(false);
  control!.click();
  await settle();
}
async function pressPropsButton(label: string) {
  const control = propsButton(label);
  expect(control, label).toBeTruthy();
  expect(control!.disabled).toBe(false);
  control!.click();
  await settle();
}
async function selectObjects(objects: FabricObject[]) {
  canvas.discardActiveObject();
  canvas.setActiveObject(new EditorSelection(objects, { canvas }));
  await settle();
}
async function selectObject(object: FabricObject) {
  canvas.discardActiveObject();
  canvas.setActiveObject(object);
  await settle();
}
const menuButton = (text: string) =>
  [...document.querySelectorAll<HTMLButtonElement>(".menu-btn")].find(el => el.textContent?.trim() === text)!;
describe("legacy hidden content", () => {
  const restoreMenu = '[data-more="restore-hidden"]';
  const modal = '[data-i7-dialog="restore-hidden"]';
  const control = (selector: string) => document.querySelector<HTMLButtonElement>(selector)!;
  async function legacy() {
    localStorage.setItem("default_template", JSON.stringify(ExportedLabelTemplateSchema.parse({
      title: "Original",
      label: { size: { width: 320, height: 168 }, dpmm: 8, printDirection: "left" },
      canvas: { version: "7.4.0", objects: [
        { type: "Textbox", text: "Visible", width: 90 },
        { type: "Textbox", text: "{stock}", name: "员工Layer-A", width: 90, left: 78, top: 44, visible: false },
        { type: "Rect", width: 80, height: 40, visible: false, labelDeskLocked: true },
      ] },
    })));
    await mountApp();
    await vi.waitFor(() => expect(canvas.size()).toBe(3));
  }

  it("omits layers, ordinary hide and recovery for an ordinary document in both languages", async () => {
    await mountApp();
    for (const lang of ["zh_cn", "en"] as const) {
      if (lang === "en") await changeLocale(lang);
      await openMoreMenu();
      expect(document.querySelector(".layers, [data-edit=hide], [data-more=fonts], " + restoreMenu)).toBeNull();
      expect(menuButton(lang === "en" ? "Layers" : "图层")).toBeUndefined();
      await closeMoreMenu();
      await selectObject(canvas.item(0));
      await openCanvasMenu();
      expect(canvasMenu().textContent).not.toMatch(/隐藏所选对象|Hide selection/);
      await closeCanvasMenu();
    }
  });

  it("omits recovery in both languages without changing the old document or history", async () => {
    await legacy();
    const before = CanvasUtils.serializeCanvas(canvas);
    const history = [undoButton().disabled, redoButton().disabled];
    for (const lang of ["zh_cn", "en"] as const) {
      if (lang === "en") await changeLocaleInOtherTab(lang);
      await openMoreMenu();
      expect(document.querySelector(restoreMenu + ", " + modal)).toBeNull();
      expect(control(".document-menu").textContent).not.toMatch(/恢复隐藏内容|Restore hidden items|员工Layer-A/);
      await closeMoreMenu();
      expect(document.activeElement).toBe(moreTrigger());
    }
    expect(CanvasUtils.serializeCanvas(canvas)).toEqual(before);
    expect([undoButton().disabled, redoButton().disabled]).toEqual(history);
  });

  it("preserves hidden names, bindings, geometry and locks on save and reopen", async () => {
    await legacy();
    const before = CanvasUtils.serializeCanvas(canvas);
    control(".save-button").click();
    await settle();
    const input = document.querySelector<HTMLInputElement>(".save-dialog input[type=text]")!;
    input.value = "Legacy";
    input.dispatchEvent(new Event("input", { bubbles: true }));
    control(".save-dialog .submit").click();
    await vi.waitFor(() => expect(document.querySelector(".save-dialog")).toBeNull());
    menuButton(topbarText.zh_cn.library).click();
    await settle();
    const stored = LocalStoragePersistence.loadLabels()[0];
    expect(stored.canvas.objects[1]).toMatchObject({ name: "员工Layer-A", text: "{stock}", visible: false });
    expect(stored.canvas.objects[2]).toMatchObject({ visible: false, labelDeskLocked: true });
    control(".thumb").click();
    await settle();
    expect(canvas.item(1)).toMatchObject({ visible: false, text: "{stock}", name: "员工Layer-A", left: 78, top: 44 });
    expect(canvas.item(2)).toMatchObject({ visible: false, selectable: false, labelDeskLocked: true });
    expect(CanvasUtils.serializeCanvas(canvas)).toEqual(before);
    await openMoreMenu();
    expect(document.querySelector(restoreMenu)).toBeNull();
  });

  it("keeps hidden content in place through ordinary edits, menu navigation and redo", async () => {
    await legacy();
    const before = CanvasUtils.serializeCanvas(canvas);
    control('[data-tool="rect"]').click();
    await settle();
    expect(canvas.size()).toBe(4);
    const after = CanvasUtils.serializeCanvas(canvas);
    undoButton().click();
    await settle();
    expect(CanvasUtils.serializeCanvas(canvas)).toEqual(before);
    await openMoreMenu();
    await closeMoreMenu();
    expect(redoButton().disabled).toBe(false);
    redoButton().click();
    await settle();
    expect(CanvasUtils.serializeCanvas(canvas)).toEqual(after);
    expect(canvas.item(1)).toMatchObject({ visible: false, name: "员工Layer-A" });
    expect(canvas.item(2)).toMatchObject({ visible: false, labelDeskLocked: true });
  });

  it("keeps the original name metadata and locked state of a hidden group member", async () => {
    await mountApp();
    const child = new TextboxExt("Inside", { visible: false, width: 70 }).set({ name: "Old", labelDeskLocked: true });
    const group = new Group([child]);
    canvas.add(group);
    canvas.fire("object:modified", { target: group });
    await settle();
    await openMoreMenu();
    expect(document.querySelector(restoreMenu)).toBeNull();
    await closeMoreMenu();
    const reopened = new StaticCanvas(undefined, { renderOnAddRemove: false });
    try {
      await FileUtils.loadCanvasState(reopened, CanvasUtils.serializeCanvas(canvas));
      const savedGroup = reopened.getObjects().find(object => object instanceof Group) as Group;
      expect(savedGroup.item(0)).toMatchObject({ name: "Old", text: "Inside", visible: false, labelDeskLocked: true });
    } finally {
      await reopened.dispose();
    }
  });
});

describe("object properties panel interface language", () => {
  it("localizes the header, selection state and generic position fields", async () => {
    await mountApp();
    document.querySelector<HTMLButtonElement>('[data-tool="rect"]')!.click();
    await settle();

    let labels = propsPanelText.zh_cn;
    expect(propsHeadTitle()).toBe(labels.types.rectangle);
    expect(propsHeadStatus()).toBe(labels.selected);
    expect(propsHeadings()).toContain(labels.position);
    expect(propsHeadings()).not.toContain(labels.layer);
    expect(document.querySelector('[data-edit="layer"]')!.textContent!.trim()).toBe(labels.layer);
    expect(document.querySelector('[data-edit="arrange"]')!.textContent!.trim()).toBe(labels.arrange);
    expect(document.querySelector('label[for="pp-x"]')!.textContent!.trim()).toBe(labels.x);
    expect(document.querySelector('label[for="pp-y"]')!.textContent!.trim()).toBe(labels.y);
    expect(document.querySelector('label[for="pp-a"]')!.textContent!.trim()).toBe(labels.angle);
    expect(document.querySelector("#pp-wh-label")!.textContent!.trim()).toBe(labels.widthHeight);
    let sizeInputs = [...document.querySelectorAll<HTMLInputElement>(".props .wh input")];
    expect(sizeInputs.map(input => input.getAttribute("aria-label"))).toEqual([labels.width, labels.height]);
    expect(Number(sizeInputs[0].value)).toBeGreaterThan(0);
    expect(Number(sizeInputs[1].value)).toBeGreaterThan(0);

    const active = canvas.getActiveObject();
    const serialized = CanvasUtils.serializeCanvas(canvas);
    await changeLocale("en");
    labels = propsPanelText.en;
    expect(propsHeadTitle()).toBe(labels.types.rectangle);
    expect(propsHeadStatus()).toBe(labels.selected);
    expect(propsHeadings()).toContain(labels.position);
    expect(propsHeadings()).not.toContain(labels.layer);
    expect(document.querySelector('[data-edit="layer"]')!.textContent!.trim()).toBe(labels.layer);
    expect(document.querySelector('[data-edit="arrange"]')!.textContent!.trim()).toBe(labels.arrange);
    expect(document.querySelector('label[for="pp-x"]')!.textContent!.trim()).toBe(labels.x);
    expect(document.querySelector('label[for="pp-a"]')!.textContent!.trim()).toBe(labels.angle);
    expect(document.querySelector("#pp-wh-label")!.textContent!.trim()).toBe(labels.widthHeight);
    sizeInputs = [...document.querySelectorAll<HTMLInputElement>(".props .wh input")];
    expect(sizeInputs.map(input => input.getAttribute("aria-label"))).toEqual([labels.width, labels.height]);
    // Language is presentation only: the selection, values and document stay.
    expect(canvas.getActiveObject()).toBe(active);
    expect(CanvasUtils.serializeCanvas(canvas)).toEqual(serialized);

    // Empty selection follows the same live language.
    canvas.discardActiveObject();
    canvas.renderAll();
    await settle();
    expect(propsHeadTitle()).toBe(labels.label);
    expect(propsHeadStatus()).toBe(labels.noSelection);
    await changeLocale("zh_cn");
    labels = propsPanelText.zh_cn;
    expect(propsHeadTitle()).toBe(labels.label);
    expect(propsHeadStatus()).toBe(labels.noSelection);

    // A multi-selection shows its count, and the count follows added objects.
    document.querySelector<HTMLButtonElement>('[data-tool="circle"]')!.click();
    await settle();
    document.querySelector<HTMLButtonElement>('[data-tool="line"]')!.click();
    await settle();
    const selectAll = () => window.dispatchEvent(new KeyboardEvent("keydown", {
      key: "a", ctrlKey: true, bubbles: true,
    }));
    selectAll();
    await settle();
    const firstCount = canvas.getObjects().length;
    expect(firstCount).toBeGreaterThan(1);
    expect(propsHeadTitle()).toBe(labels.objectCount(firstCount));
    expect(propsHeadStatus()).toBe(labels.selectedCount(firstCount));
    await changeLocale("en");
    labels = propsPanelText.en;
    expect(propsHeadTitle()).toBe(labels.objectCount(firstCount));
    expect(propsHeadStatus()).toBe(labels.selectedCount(firstCount));

    document.querySelector<HTMLButtonElement>('[data-tool="rect"]')!.click();
    await settle();
    selectAll();
    await settle();
    const secondCount = canvas.getObjects().length;
    expect(secondCount).toBe(firstCount + 1);
    expect(propsHeadTitle()).toBe(labels.objectCount(secondCount));
    expect(propsHeadStatus()).toBe(labels.selectedCount(secondCount));
    await changeLocale("zh_cn");
    labels = propsPanelText.zh_cn;
    expect(propsHeadTitle()).toBe(labels.objectCount(secondCount));
    expect(propsHeadStatus()).toBe(labels.selectedCount(secondCount));
  });

  it("names each object type and keeps a multi-selection out of the group name", async () => {
    await mountApp();
    const addTool = async (kind: string) => {
      document.querySelector<HTMLButtonElement>(`[data-tool="${kind}"]`)!.click();
      await settle();
      return canvas.getObjects().at(-1)!;
    };
    const typed = [
      { object: await addTool("text"), key: "text" as const },
      { object: await addTool("barcode"), key: "barcode" as const },
      { object: await addTool("qrcode"), key: "qrCode" as const },
      { object: await addTool("aruco"), key: "arUco" as const },
      { object: await addTool("rect"), key: "rectangle" as const },
      { object: await addTool("circle"), key: "circle" as const },
      { object: await addTool("line"), key: "line" as const },
    ];

    for (const labels of [propsPanelText.zh_cn, propsPanelText.en]) {
      if (labels === propsPanelText.en) await changeLocale("en");
      for (const entry of typed) {
        canvas.setActiveObject(entry.object);
        await settle();
        expect(propsHeadTitle()).toBe(labels.types[entry.key]);
      }
    }

    // ActiveSelection extends Fabric Group. The panel must show the multi
    // count, not the group type name.
    const labels = propsPanelText.en;
    await selectObjects([typed[0].object, typed[1].object]);
    expect(propsHeadTitle()).toBe(labels.objectCount(2));
    expect(propsHeadTitle()).not.toBe(labels.types.group);

    await changeLocale("zh_cn");
    const zh = propsPanelText.zh_cn;
    expect(propsHeadTitle()).toBe(zh.objectCount(2));
    await pressEditButton(zh.groupSelection);
    expect(canvas.getActiveObject()).toBeInstanceOf(Group);
    expect(propsHeadTitle()).toBe(zh.types.group);
    expect(editButton(zh.ungroup)).toBeTruthy();

    await changeLocale("en");
    expect(propsHeadTitle()).toBe(labels.types.group);
    expect(editButton(labels.ungroup)).toBeTruthy();
    await pressEditButton(labels.ungroup);
    expect(propsHeadTitle()).toBe(labels.objectCount(2));
  });

  it("keeps the collapsible header usable for the narrow layout in both languages", async () => {
    const restoreViewport = setViewportSize(390, 844);
    try {
      await mountApp();
      document.querySelector<HTMLButtonElement>('[data-tool="rect"]')!.click();
      await settle();
      const panel = document.querySelector(".props")!;
      const head = document.querySelector<HTMLButtonElement>("button.p-head")!;
      expect(head.getAttribute("aria-expanded")).toBe("true");
      expect(panel.classList.contains("collapsed")).toBe(false);

      // The same disclosure control the mobile sheet uses still collapses and
      // reopens the sections; a language change keeps that state and the header.
      head.click();
      await settle();
      expect(panel.classList.contains("collapsed")).toBe(true);
      await changeLocale("en");
      expect(panel.classList.contains("collapsed")).toBe(true);
      expect(head.getAttribute("aria-expanded")).toBe("false");
      expect(propsHeadTitle()).toBe(propsPanelText.en.types.rectangle);
      head.click();
      await settle();
      expect(panel.classList.contains("collapsed")).toBe(false);
      expect(head.getAttribute("aria-expanded")).toBe("true");

      canvas.discardActiveObject();
      canvas.renderAll();
      await settle();
      expect(panel.classList.contains("collapsed")).toBe(true);
      expect(propsHeadTitle()).toBe(propsPanelText.en.label);
      expect(propsHeadStatus()).toBe(propsPanelText.en.noSelection);
    } finally {
      restoreViewport();
      window.dispatchEvent(new Event("resize"));
      await settle();
    }
  });

  it("keeps the desktop properties header static and moves focus into the panel when the viewport widens", async () => {
    await mountApp();
    document.querySelector<HTMLButtonElement>('[data-tool="rect"]')!.click();
    await settle();
    const panel = document.querySelector<HTMLElement>(".props")!;
    const desktopHead = panel.querySelector<HTMLElement>(".p-head")!;
    expect(desktopHead.tagName).toBe("DIV");
    expect(desktopHead.hasAttribute("role")).toBe(false);
    expect(desktopHead.hasAttribute("aria-expanded")).toBe(false);
    expect(desktopHead.hasAttribute("tabindex")).toBe(false);
    expect(desktopHead.tabIndex).toBe(-1);

    const widthDescriptor = Object.getOwnPropertyDescriptor(window, "innerWidth");
    const heightDescriptor = Object.getOwnPropertyDescriptor(window, "innerHeight");
    const setWidth = (width: number) => {
      Object.defineProperty(window, "innerWidth", { configurable: true, value: width });
      window.dispatchEvent(new Event("resize"));
    };
    try {
      setWidth(390);
      await settle();
      const narrowHead = panel.querySelector<HTMLButtonElement>("button.p-head")!;
      expect(narrowHead).toBeTruthy();
      expect(narrowHead.getAttribute("aria-expanded")).toBe("true");
      narrowHead.focus();
      expect(document.activeElement).toBe(narrowHead);
      narrowHead.click();
      await settle();
      expect(panel.classList.contains("collapsed")).toBe(true);
      narrowHead.click();
      await settle();
      expect(narrowHead.getAttribute("aria-expanded")).toBe("true");
      narrowHead.focus();

      setWidth(1024);
      await settle();
      const widenedHead = panel.querySelector<HTMLElement>(".p-head")!;
      expect(widenedHead.tagName).toBe("DIV");
      expect(widenedHead.hasAttribute("aria-expanded")).toBe(false);
      expect(widenedHead.hasAttribute("tabindex")).toBe(false);
      expect(document.activeElement).toBe(panel);
    } finally {
      if (widthDescriptor) Object.defineProperty(window, "innerWidth", widthDescriptor);
      else Reflect.deleteProperty(window, "innerWidth");
      if (heightDescriptor) Object.defineProperty(window, "innerHeight", heightDescriptor);
      else Reflect.deleteProperty(window, "innerHeight");
      window.dispatchEvent(new Event("resize"));
      await settle();
    }
  });

  it("keeps an in-progress position edit, selection and document across a language switch", async () => {
    await mountApp();
    document.querySelector<HTMLButtonElement>('[data-tool="rect"]')!.click();
    await settle();
    const rect = canvas.getActiveObject()!;
    const leftBefore = rect.left;
    const serialized = CanvasUtils.serializeCanvas(canvas);
    const x = propsInput("#pp-x");
    x.focus();
    x.value = "12.5";
    x.dispatchEvent(new Event("input", { bubbles: true }));
    await settle();
    expect(document.activeElement).toBe(x);

    // Another editor tab changing the language arrives as a storage event and
    // must update only the labels around the draft, not replace the field.
    await changeLocaleInOtherTab("en");
    expect(document.documentElement.lang).toBe("en");
    expect(propsInput("#pp-x")).toBe(x);
    expect(x.value).toBe("12.5");
    expect(document.activeElement).toBe(x);
    expect(canvas.getActiveObject()).toBe(rect);
    expect(CanvasUtils.serializeCanvas(canvas)).toEqual(serialized);

    // Committing the retained draft still edits the same object, and Undo
    // restores the position from before the language switch.
    x.dispatchEvent(new Event("change", { bubbles: true }));
    await settle();
    expect(canvas.getActiveObject()).toBe(rect);
    expect(rect.left).not.toBe(leftBefore);
    undoButton().click();
    await settle();
    expect((canvas.getActiveObject() as FabricObject).left).toBeCloseTo(leftBefore!, 6);
  });

  it("keeps align, distribute, layer, group and delete actions wired in both languages", async () => {
    await mountApp();
    const addRect = async (left: number, top: number) => {
      document.querySelector<HTMLButtonElement>('[data-tool="rect"]')!.click();
      await settle();
      const rect = canvas.getObjects().at(-1)!;
      rect.set({ left, top, width: 30, height: 12 });
      rect.setCoords();
      return rect;
    };
    const a = await addRect(10, 10);
    const b = await addRect(80, 30);
    const c = await addRect(150, 60);
    const zh = propsPanelText.zh_cn;

    await selectObjects([a, b, c]);
    openLayerMenu();
    expect(document.querySelector(".edit-menu")!.getAttribute("aria-label")).toBe(zh.layer);
    expect(editButton(zh.bringSelectionToFront)).toBeTruthy();
    expect(editButton(zh.sendSelectionToBack)).toBeTruthy();
    openLayerMenu();
    openArrange();
    expect(document.querySelector(".edit-menu")!.getAttribute("aria-label")).toBe(zh.arrange);
    expect([...document.querySelectorAll(".edit-menu h3")].map(el => el.textContent!.trim()))
      .toEqual([zh.alignObjects + " " + zh.objectCount(3), zh.distribute, zh.layout.quick]);
    for (const edge of Object.values(zh.align)) {
      expect(editButton(zh.alignObjectsAction(edge))).toBeTruthy();
    }
    expect(document.querySelector('.edit-menu [data-align^="safe-"], .edit-menu [role=status]')).toBeNull();
    expect(editButton(zh.distributeHorizontalAction)).toBeTruthy();
    expect(editButton(zh.distributeVerticalAction)).toBeTruthy();
    expect(editButton(zh.layout.horizontal)).toBeTruthy();
    expect(editButton(zh.layout.vertical)).toBeTruthy();
    const icons = () => Array.from(document.querySelectorAll("[role=menu] .alignment button svg"),
      svg => svg.getAttribute("data-hugeicon"));
    const basic = ["arrange", "alignCenterH", "alignRight", "alignTop", "alignCenterV", "alignBottom"];
    expect(icons()).toEqual([...basic, "gapH", "gapV", "quickRow", "quickColumn"]);

    // Object alignment still aligns the selected objects with each other.
    await pressEditButton(zh.alignObjectsAction(zh.align.top));
    const tops = [a, b, c].map(object => object.getBoundingRect().top);
    expect(tops[1]).toBeCloseTo(tops[0], 6);
    expect(tops[2]).toBeCloseTo(tops[0], 6);

    // Distribution still evens the gaps between the selected objects.
    a.set({ left: 10, top: 100 });
    b.set({ left: 60, top: 100 });
    c.set({ left: 160, top: 100 });
    [a, b, c].forEach(object => object.setCoords());
    await selectObjects([a, b, c]);
    await pressEditButton(zh.distributeHorizontalAction);
    const gaps = [b, c].map((object, index) => {
      const box = object.getBoundingRect();
      const previous = [a, b][index].getBoundingRect();
      return box.left - (previous.left + previous.width);
    });
    expect(gaps[0]).toBeCloseTo(gaps[1], 6);

    // Alignment lives on the strip. Closing the canvas menu preserves the selection.
    await selectObjects([a, b, c]);
    await openCanvasMenu();
    expect(icons()).toEqual([]);
    expect(canvasMenu().querySelector("[data-align]")).toBeNull();
    expect(canvasMenu().textContent).not.toMatch(/整体对齐标签|键盘快捷键/);
    expect(canvasMenuButton(canvasMenuText.zh_cn.group).disabled).toBe(false);
    document.activeElement!.dispatchEvent(menuKey("Escape"));
    await settle();
    expect(canvas.getActiveObjects()).toHaveLength(3);

    // Layer buttons still move a selected object to the front and back.
    const extra = await addRect(220, 120);
    await selectObject(a);
    openLayerMenu();
    await pressEditButton(zh.bringToFront);
    expect(canvas.getObjects().at(-1)).toBe(a);
    openLayerMenu();
    await pressEditButton(zh.sendToBack);
    expect(canvas.getObjects()[0]).toBe(a);

    // A single object aligns to the safe area too.
    await selectObject(a);
    openArrange();
    expect(editButton(zh.alignSafeAreaAction(zh.align.left))).toBeTruthy();
    await pressEditButton(zh.alignSafeAreaAction(zh.align.left));
    expect(a.getBoundingRect().left).toBeCloseTo(canvas.getSafeAreaBounds().left, 6);

    // The same controls follow English without changing the editing model.
    await changeLocale("en");
    const en = propsPanelText.en;
    await selectObjects([a, b, c]);
    openLayerMenu();
    expect(document.querySelector(".edit-menu")!.getAttribute("aria-label")).toBe(en.layer);
    expect(editButton(en.bringSelectionToFront)).toBeTruthy();
    expect(editButton(en.sendSelectionToBack)).toBeTruthy();
    openLayerMenu();
    openArrange();
    expect(document.querySelector(".edit-menu")!.getAttribute("aria-label")).toBe(en.arrange);
    expect([...document.querySelectorAll(".edit-menu h3")].map(el => el.textContent!.trim()))
      .toEqual([en.alignObjects + " " + en.objectCount(3), en.distribute, en.layout.quick]);
    for (const edge of Object.values(en.align)) {
      expect(editButton(en.alignObjectsAction(edge))).toBeTruthy();
    }
    expect(document.querySelector('.edit-menu [data-align^="safe-"], .edit-menu [role=status]')).toBeNull();
    expect(editButton(en.distributeHorizontalAction)).toBeTruthy();
    expect(editButton(en.distributeVerticalAction)).toBeTruthy();
    expect(editButton(en.layout.horizontal)).toBeTruthy();
    expect(editButton(en.layout.vertical)).toBeTruthy();
    expect(editButton(en.groupSelection)).toBeTruthy();
    document.querySelector<HTMLButtonElement>('[data-edit="arrange"]')!.click();
    await openCanvasMenu();
    expect(icons()).toEqual([]);
    expect(canvasMenu().querySelector("[data-align]")).toBeNull();
    expect(canvasMenu().textContent).not.toMatch(/Align selection to label|Keyboard shortcuts/i);
    expect(canvasMenuButton(canvasMenuText.en.group).disabled).toBe(false);
    document.activeElement!.dispatchEvent(menuKey("Escape"));
    await settle();
    await pressEditButton(en.groupSelection);
    expect(canvas.getActiveObject()).toBeInstanceOf(Group);
    expect(propsHeadTitle()).toBe(en.types.group);
    await pressEditButton(en.ungroup);
    expect(propsHeadTitle()).toBe(en.objectCount(3));

    // The translated delete action removes the current selection; extra stays.
    const victim = a;
    await selectObject(victim);
    expect(editButton(en.deleteObject)).toBeTruthy();
    await pressEditButton(en.deleteObject);
    expect(canvas.getObjects()).not.toContain(victim);
    expect(canvas.getObjects()).toContain(extra);
  });

  it("reorders a real multi-selection as one block and keeps it savable", async () => {
    await mountApp();
    const addNamedRect = async (name: string, left: number, top: number) => {
      document.querySelector<HTMLButtonElement>('[data-tool="rect"]')!.click();
      await settle();
      const rect = canvas.getObjects().at(-1)!;
      rect.set({ left, top });
      rect.setCoords();
      // Model named objects saved by earlier versions.
      rect.set({ name });
      canvas.fire("object:modified", { target: rect });
      await settle();
      return rect;
    };
    const a = await addNamedRect("A", 10, 10);
    const b = await addNamedRect("B", 80, 30);
    const c = await addNamedRect("C", 150, 60);
    const nameOf = (object: FabricObject) => (object as unknown as { name?: string }).name;
    const rectNames = () => canvas.getObjects()
      .filter((object) => ["A", "B", "C"].includes(nameOf(object) ?? ""))
      .map(nameOf);
    const documentGeometry = (object: FabricObject) => {
      const bounds = object.getBoundingRect();
      return { left: bounds.left, top: bounds.top, width: bounds.width, height: bounds.height, name: nameOf(object) };
    };
    const currentObject = (name: string) =>
      canvas.getObjects().find((object) => nameOf(object) === name)!;
    const geometry = new Map([a, b, c].map((object) => [nameOf(object), documentGeometry(object)]));
    const expectDocumentOrder = (expected: string[]) => {
      expect(rectNames()).toEqual(expected);
      // History restores new instances, so read the live objects by name.
      expected.forEach((name) => expect(documentGeometry(currentObject(name))).toEqual(geometry.get(name)));
    };

    expect(rectNames()).toEqual(["A", "B", "C"]);
    await selectObjects([a, c]);
    const selected = canvas.getActiveObject()!;
    expect(selected).toBeInstanceOf(EditorSelection);
    expect((selected as EditorSelection).getObjects()).toEqual([a, c]);

    // The layer menu must move the real members, not insert the temporary
    // ActiveSelection into the document, and it must keep one selection.
    const zh = propsPanelText.zh_cn;
    openLayerMenu();
    await pressEditButton(zh.bringSelectionToFront);
    expectDocumentOrder(["B", "A", "C"]);
    expect(canvas.getObjects()).not.toContain(selected);
    expect(canvas.getObjects()).toHaveLength(4);
    expect(canvas.getActiveObject()).toBe(selected);
    expect((selected as EditorSelection).getObjects()).toEqual([a, c]);

    const saved = CanvasUtils.serializeCanvas(canvas);
    expect(saved.objects).toHaveLength(4);
    expect(saved.objects.some((object) => (object as { type?: string }).type === "ActiveSelection")).toBe(false);
    await expect(FileUtils.validateCanvasState(saved)).resolves.toBeUndefined();
    const reopened = new StaticCanvas(undefined, { renderOnAddRemove: false });
    try {
      await FileUtils.loadCanvasState(reopened, saved);
      expect(reopened.getObjects()
        .filter((object) => ["A", "B", "C"].includes(nameOf(object) ?? ""))
        .map(nameOf)).toEqual(["B", "A", "C"]);
    } finally {
      await reopened.dispose();
    }

    undoButton().click();
    await settle();
    expectDocumentOrder(["A", "B", "C"]);
    redoButton().click();
    await settle();
    expectDocumentOrder(["B", "A", "C"]);

    // The same layer menu moves the selection to the back as a block.
    const currentA = currentObject("A");
    const currentC = currentObject("C");
    await selectObjects([currentA, currentC]);
    openLayerMenu();
    await pressEditButton(zh.sendSelectionToBack);
    expectDocumentOrder(["A", "C", "B"]);
    expect(canvas.getObjects()).not.toContain(canvas.getActiveObject());
    expect(canvas.getActiveObject()).toBeInstanceOf(EditorSelection);
    expect((canvas.getActiveObject() as EditorSelection).getObjects()).toEqual([currentA, currentC]);

    undoButton().click();
    await settle();
    expectDocumentOrder(["B", "A", "C"]);
    redoButton().click();
    await settle();
    expectDocumentOrder(["A", "C", "B"]);

    // The context menu is the other entry into the same operation. History
    // restore replaced the object instances, so look them up again.
    await selectObjects([currentObject("A"), currentObject("C")]);
    canvas.upperCanvasEl.dispatchEvent(new MouseEvent("contextmenu", {
      bubbles: true, cancelable: true, clientX: 20, clientY: 20,
    }));
    await settle();
    const bringFront = [...document.querySelectorAll<HTMLButtonElement>('[role="menu"] button')]
      .find((element) => element.textContent!.trim() === activeCanvasMenu().front)!;
    bringFront.click();
    await settle();
    expectDocumentOrder(["B", "A", "C"]);
    expect(canvas.getObjects()).not.toContain(canvas.getActiveObject());
    undoButton().click();
    await settle();
    expectDocumentOrder(["A", "C", "B"]);
    redoButton().click();
    await settle();
    expectDocumentOrder(["B", "A", "C"]);
  });

  it("keeps count, title, geometry and distribute availability live while the same selection gains and loses members", async () => {
    await mountApp();
    const addRect = async (left: number, top: number) => {
      document.querySelector<HTMLButtonElement>('[data-tool="rect"]')!.click();
      await settle();
      const rect = canvas.getObjects().at(-1)!;
      rect.set({ left, top, width: 30, height: 12 });
      rect.setCoords();
      return rect;
    };
    const a = await addRect(20, 20);
    const b = await addRect(90, 40);
    const c = await addRect(160, 60);
    // Screen positions are captured before grouping: members then live in the
    // selection plane, while their document position (and this point) stays put.
    const pointOf = (object: FabricObject) =>
      object.getCenterPoint().transform(canvas.viewportTransform).scalarMultiply(canvas.getRetinaScaling());
    const points = [a, b, c].map(pointOf);
    const clickPoint = async (point: { x: number; y: number }, shiftKey = false) => {
      const event = { clientX: point.x, clientY: point.y, buttons: 1, bubbles: true, shiftKey };
      canvas.upperCanvasEl.dispatchEvent(new MouseEvent("mousedown", event));
      document.dispatchEvent(new MouseEvent("mouseup", { ...event, buttons: 0 }));
      await settle();
    };
    const selection = () => canvas.getActiveObject() as ActiveSelection;
    const geometry = () => {
      const active = selection();
      const dpmm = DEFAULT_LABEL_PROPS.dpmm;
      const [width, height] = document.querySelector<HTMLElement>(".props .ro")!.textContent!
        .split("×").map(part => Number(part.trim()));
      return {
        x: Number(propsInput("#pp-x").value),
        y: Number(propsInput("#pp-y").value),
        width,
        height,
        expected: {
          x: millimetresForPixels(active.left, dpmm),
          y: millimetresForPixels(active.top, dpmm),
          width: millimetresForPixels(active.getScaledWidth(), dpmm),
          height: millimetresForPixels(active.getScaledHeight(), dpmm),
        },
      };
    };
    const distributeButtons = (labels = activeProps()) => [
      editButton(labels.distributeHorizontalAction)!,
      editButton(labels.distributeVerticalAction)!,
    ];
    const expectPanel = (count: number, labels = activeProps()) => {
      expect(propsHeadTitle()).toBe(labels.objectCount(count));
      expect(propsHeadStatus()).toBe(labels.selectedCount(count));
      const values = geometry();
      expect(values.x).toBeCloseTo(values.expected.x, 9);
      expect(values.y).toBeCloseTo(values.expected.y, 9);
      expect(values.width).toBeCloseTo(values.expected.width, 9);
      expect(values.height).toBeCloseTo(values.expected.height, 9);
      openArrange();
      const [horizontal, vertical] = distributeButtons(labels);
      if (count < 3) {
        expect([horizontal, vertical]).toEqual([undefined, undefined]);
      } else {
        expect(horizontal.disabled).toBe(false);
        expect(vertical.disabled).toBe(false);
      }
    };

    await clickPoint(points[0]);
    expect(canvas.getActiveObjects()).toEqual([a]);

    // The second object turns the single selection into a new ActiveSelection.
    await clickPoint(points[1], true);
    expect(selection()).toBeInstanceOf(ActiveSelection);
    expect(selection().size()).toBe(2);
    expectPanel(2);

    // Further shifts mutate that existing instance in place; the panel must
    // observe the members rather than only the instance identity.
    const multi = canvas.getActiveObject()!;
    const twoMemberSize = geometry();
    await clickPoint(points[2], true);
    expect(canvas.getActiveObject()).toBe(multi);
    expect(selection().size()).toBe(3);
    expectPanel(3);
    expect(geometry().width).toBeGreaterThan(twoMemberSize.width);

    // The language switch is presentation only; the live count and geometry stay.
    await changeLocale("en");
    const en = propsPanelText.en;
    expectPanel(3, en);

    // Removing a member mutates the same instance in the other direction.
    await clickPoint(points[2], true);
    expect(canvas.getActiveObject()).toBe(multi);
    expect(selection().size()).toBe(2);
    expectPanel(2, en);
    expect(geometry().width).toBeCloseTo(twoMemberSize.width, 9);

    // And adding it back still enables distribution in the switched language.
    await clickPoint(points[2], true);
    expect(canvas.getActiveObject()).toBe(multi);
    expect(selection().size()).toBe(3);
    expectPanel(3, en);
  });
});

describe("text properties panel interface language", () => {
  const addText = async () => {
    document.querySelector<HTMLButtonElement>('[data-tool="text"]')!.click();
    await settle();
    return canvas.getObjects().at(-1) as TextboxExt;
  };
  const activeText = () => canvas.getActiveObject() as TextboxExt;
  // Startup adds a "NiimDesk" starter text; the objects created here keep the
  // text-tool default "Text", so a reopened document can be filtered the same way.
  const addedTexts = () => canvas.getObjects()
    .filter((object): object is TextboxExt => object instanceof TextboxExt && object.text === "Text");
  const textLabel = (selector: string) =>
    document.querySelector<HTMLLabelElement>(`.props ${selector}`)!.textContent!.trim();
  const groupByLabel = (label: string) =>
    [...document.querySelectorAll<HTMLElement>('.props [role="group"]')]
      .find(group => group.getAttribute("aria-label") === label)!;
  const groupButtons = (label: string) =>
    [...groupByLabel(label).querySelectorAll<HTMLButtonElement>("button")].map(button => ({
      text: button.textContent!.trim(),
      aria: button.getAttribute("aria-label"),
      pressed: button.getAttribute("aria-pressed"),
    }));

  it("localizes vertical column height and alignment without changing the text", async () => {
    await mountApp();
    const box = await addText();
    const zh = propsPanelText.zh_cn.text;
    await pressPropsButton(zh.vertical);
    expect(document.querySelector("#pp-auto-width,#pp-af,#pp-column-height,#pp-fw2")).toBeNull();
    expect(textLabel('label[for="pp-auto-height"]')).toBe(zh.autoHeight);
    expect(textLabel('[for="pp-lineheight"]')).toBe("列距");
    expect(propsButton(zh.state(zh.autoHeight, "on"))?.getAttribute("aria-pressed")).toBe("true");
    await pressPropsButton(zh.state(zh.autoHeight, "on"));
    expect(textLabel('label[for="pp-af"]')).toBe(zh.autoFit);
    await pressPropsButton(zh.state(zh.autoFit, "off"));
    expect(box.fontAutoSize).toBe(true);
    await pressPropsButton(zh.state(zh.autoFit, "on"));
    expect(box.fontAutoSize).toBe(false);
    expect(document.querySelector("#pp-anchor")!.closest(".field")!.classList.contains("anchor-field")).toBe(true);
    expect(textLabel('[for="pp-column-height"]')).toBe(zh.columnHeight);
    expect(document.querySelector("#pp-fw2")).toBeNull();
    expect(document.querySelector('[data-section="layout"]')!.textContent).not.toMatch(/换列高度|适应标签/);
    expect(propsButton(zh.fillVerticalHint)?.title).toBe(zh.fillVerticalHint);
    expect(propsButton(zh.alignAction(zh.anchors.top))).toBeTruthy();
    await changeLocale("en");
    const en = propsPanelText.en.text;
    expect(propsButton(en.vertical)?.getAttribute("aria-pressed")).toBe("true");
    expect(textLabel('label[for="pp-af"]')).toBe(en.autoFit);
    expect(propsButton(en.alignAction(en.anchors.bottom))).toBeTruthy();
    expect(propsButton(en.state(en.autoHeight, "off"))?.getAttribute("aria-pressed")).toBe("false");
    expect(document.querySelector('[data-section="layout"]')!.textContent).not.toMatch(/Wrap height|Fit label/);
    expect(propsButton(en.fillVerticalHint)?.title).toBe(en.fillVerticalHint);
    expect(textLabel('[for="pp-lineheight"]')).toBe(en.columnSpacing);
    await pressPropsButton(en.vertical);
    expect(box.verticalText).toBe(true);
    await pressPropsButton(en.horizontal);
    expect(propsButton(en.horizontal)?.getAttribute("aria-pressed")).toBe("true");
    expect(textLabel('[for="pp-auto-width"]')).toBe(en.autoWidth);
    expect(document.querySelector("#pp-auto-width")?.getAttribute("aria-pressed")).toBe("true");
    expect(box.text).toBe("Text");
  });

  it("reveals only the clipped part of the opened text paint group, leaving focus and other panels alone", async () => {
    await mountApp();
    const text = await addText();
    const panel = document.querySelector<HTMLElement>(".props")!;
    const section = panel.querySelector<HTMLDetailsElement>('[data-section="colors"]')!;
    const title = section.querySelector("summary")!;
    const fields = section.querySelector<HTMLElement>(".paints")!;
    const original = text.toObject();
    const mock = (el: HTMLElement, top: number, height: number) =>
      vi.spyOn(el, "getBoundingClientRect").mockImplementation(() => boxRect({
        left: 10, top: top - (el === panel ? 0 : panel.scrollTop), width: 260, height,
      }));
    mock(panel, 79, 633);
    mock(title, 635, 41);
    mock(fields, 676, 54.2);
    const toggle = (open: boolean) => {
      section.open = open;
      section.dispatchEvent(new Event("toggle"));
    };
    title.focus();
    panel.scrollTop = 0;
    toggle(true);
    expect(panel.scrollTop).toBe(19);
    expect(document.activeElement).toBe(title);
    panel.scrollTop = 2;
    toggle(false);
    expect(panel.scrollTop).toBe(2);
    panel.scrollTop = 20; // bottom is visible, within the usual scroll padding
    toggle(true);
    expect(panel.scrollTop).toBe(20);
    expect(document.activeElement).toBe(title);
    expect(canvas.getActiveObject()).toBe(text);
    expect(text.toObject()).toEqual(original);
  });

  it("folds text paints independently and keeps existing transparent and custom values", async () => {
    await mountApp();
    const box = await addText();
    const section = document.querySelector<HTMLDetailsElement>('[data-section="colors"]')!;
    expect(section.open).toBe(false);
    expect(section.previousElementSibling?.getAttribute("data-section")).toBe("layout");
    expect(section.nextElementSibling?.getAttribute("data-section")).toBe("geometry");
    expect(section.querySelector("summary")!.textContent.trim()).toBe("颜色与背景");
    expect(document.querySelector('[data-i7-dialog="text"], .content-head .edit')).toBeNull();
    const paints = (id: string) => [...section.querySelectorAll<HTMLOptionElement>(id + " option:not([disabled])")].map(o => o.value);
    expect(paints("#pp-text-fill")).toEqual(["black", "white", "red"]);
    expect(paints("#pp-text-backgroundColor")).toEqual(["black", "white", "red", "transparent"]);
    box.set({ fill: "transparent", backgroundColor: "#123456" });
    canvas.fire("object:modified", { target: box });
    await settle();
    section.querySelector("summary")!.click();
    await changeLocale("en");
    expect(section.querySelector("summary")!.textContent.trim()).toBe("Color and background");
    expect(propsInput("#pp-text-fill").value).toBe("transparent");
    expect(paints("#pp-text-fill")).toEqual(["black", "white", "red"]);
    section.querySelector("summary")!.click();
    expect(box.toObject()).toMatchObject({ fill: "transparent", backgroundColor: "#123456" });
  });

  it("keeps each text palette through localized single and mixed style toggles", async () => {
    await mountApp();
    const first = await addText();
    first.set({ fill: "red", backgroundColor: "white" });
    const zh = propsPanelText.zh_cn.text;
    await pressPropsButton(zh.state(zh.underline, "off"));
    await pressPropsButton(zh.state(zh.reverse, "off"));
    expect(propsInput("#pp-text-fill").value).toBe("white");
    expect(propsInput("#pp-text-backgroundColor").value).toBe("black");
    expect(propsInput("#pp-text-fill").disabled).toBe(true);
    await changeLocale("en");
    const en = propsPanelText.en.text;
    expect(propsButton(en.state(en.reverse, "on"))?.getAttribute("aria-pressed")).toBe("true");
    expect(propsButton(en.state(en.underline, "on"))?.getAttribute("aria-pressed")).toBe("true");
    const second = await addText();
    const original = [second.fill, second.backgroundColor];
    await selectObjects([first, second]);
    for (const label of [en.underline, en.reverse]) {
      expect(propsButton(en.state(label, "mixed"))?.getAttribute("aria-pressed")).toBe("mixed");
      await pressPropsButton(en.state(label, "mixed"));
    }
    expect(addedTexts().map(o => [o.underline, o.labelDeskReverse])).toEqual([[true, true], [true, true]]);
    await pressPropsButton(en.state(en.reverse, "on"));
    expect(addedTexts().map(o => [o.fill, o.backgroundColor])).toEqual([["red", "white"], original]);
    expect(addedTexts().every(o => o.underline && !o.labelDeskReverse)).toBe(true);
  });

  it("localizes the single text controls and their on/off state without touching the draft", async () => {
    await mountApp();
    const object = await addText();
    let labels = propsPanelText.zh_cn.text;

    // Turn auto width off to reveal the fixed-width shrink toggle, then turn both on.
    expect(activeText().labelDeskAutoWidth).toBe(true);
    await pressPropsButton(labels.state(labels.autoWidth, "on"));
    expect(activeText().labelDeskAutoWidth).toBe(false);
    await pressPropsButton(labels.state(labels.bold, "off"));
    await pressPropsButton(labels.state(labels.autoFit, "off"));
    expect(activeText().fontWeight).toBe("bold");
    expect(activeText().fontAutoSize).toBe(true);
    const sizeValue = propsInput("#pp-fs").value;
    const serialized = CanvasUtils.serializeCanvas(canvas);

    for (const locale of ["zh_cn", "en"] as const) {
      if (locale === "en") await changeLocale("en");
      const panel = propsPanelText[locale];
      labels = panel.text;
      const font = fontPickerText[locale];
      const field = textFieldLabels[locale];

      expect(propsHeadTitle()).toBe(panel.types.text);
      expect(textLabel('label[for="pp-ff"]')).toBe(font.font);
      expect(textLabel('label[for="pp-fs"]')).toBe(labels.size);
      expect(propsInput("#pp-fs").value).toBe(sizeValue);

      expect(textLabel('label[for="pp-fw"]')).toBe(labels.bold);
      const bold = document.querySelector<HTMLButtonElement>("#pp-fw")!;
      expect(bold.querySelector('svg[data-hugeicon="bold"][aria-hidden="true"]')).toBeTruthy();
      expect(bold.getAttribute("aria-pressed")).toBe("true");
      expect(bold.getAttribute("aria-label")).toBe(labels.state(labels.bold, "on"));

      expect(textLabel('label[for="pp-auto-width"]')).toBe(labels.autoWidth);
      const autoWidthField = document.querySelector<HTMLElement>(".props .auto-width-field")!;
      expect(autoWidthField.querySelector('label[for="pp-auto-width"]')).toBeTruthy();
      const autoWidth = autoWidthField.querySelector<HTMLButtonElement>("#pp-auto-width")!;
      expect(autoWidth.textContent!.trim()).toBe(labels.off);
      expect(autoWidth.getAttribute("aria-pressed")).toBe("false");
      expect(autoWidth.getAttribute("aria-label")).toBe(labels.state(labels.autoWidth, "off"));

      expect(textLabel('label[for="pp-af"]')).toBe(labels.autoFit);
      const autoFit = document.querySelector<HTMLButtonElement>("#pp-af")!;
      expect(autoFit.textContent!.trim()).toBe(labels.on);
      expect(autoFit.getAttribute("aria-pressed")).toBe("true");
      expect(autoFit.getAttribute("aria-label")).toBe(labels.state(labels.autoFit, "on"));

      const alignments = groupButtons(labels.align);
      expect(alignments.map(alignment => alignment.text))
        .toEqual([labels.alignOptions.left, labels.alignOptions.center, labels.alignOptions.right]);
      expect(alignments.map(alignment => alignment.aria))
        .toEqual([labels.alignOptions.left, labels.alignOptions.center, labels.alignOptions.right]
          .map(direction => labels.alignAction(direction)));
      expect(alignments.map(alignment => alignment.pressed)).toEqual(["true", "false", "false"]);

      // The same three-option date-time menu stays plain text in both locales.
      const dateMenu = dateTimeMenuLabels(locale);
      const dateTrigger = document.querySelector<HTMLButtonElement>("#pp-date-time")!;
      expect(dateTrigger.textContent!.trim()).toBe(dateMenu.title);
      expect(dateTrigger.title).toBe(dateMenu.title);
      expect(dateTrigger.getAttribute("aria-label")).toBe(dateMenu.title);
      const dateMenuBox = dateTrigger.nextElementSibling as HTMLElement;
      expect(dateMenuBox.getAttribute("aria-label")).toBe(dateMenu.title);
      const dateItems = [...dateMenuBox.querySelectorAll<HTMLButtonElement>('[role="menuitem"]')];
      expect(dateItems.map(item => item.dataset.dateOption)).toEqual(["date", "time", "datetime"]);
      expect(dateItems.map(item => item.textContent!.trim()))
        .toEqual(dateMenu.items.map(item => item.label));
      expect(dateItems.every(item => item.querySelector("svg") === null)).toBe(true);
      const actionRow = [...document.querySelectorAll<HTMLButtonElement>(".props .insert-actions > button")];
      expect(actionRow.map(button => button.textContent!.trim()))
        .toEqual([field.sharedSerial, dateMenu.title, field.insertField]);
      expect(document.querySelector("#pp-calendar-add")).toBeNull();
      expect(document.querySelector('#pp-date-time + .date-time-menu')?.querySelectorAll("button").length).toBe(3);

      const fill = document.querySelector<HTMLButtonElement>("#pp-fill-label")!;
      expect(fill.textContent!.trim()).toBe(labels.fillLabel);
      expect(fill.title).toBe(labels.fillTextHint);
      expect(fill.getAttribute("aria-label")).toBe(labels.fillTextHint);
      expect(fill.closest(".size-row")).toBeTruthy();
      expect(document.querySelector('details[data-section="fit"]')).toBeNull();
      expect(document.querySelector("#pp-fw2")).toBeNull();
      expect(document.querySelector("#pp-wrap")).toBeNull();
      expect(textLabel('label[for="pp-spacing"]')).toBe(labels.spacing);
      expect(textLabel('label[for="pp-lineheight"]')).toBe(labels.lineHeight);
      expect(textLabel('label[for="pp-anchor"]')).toBe(labels.anchor);
      const anchorOptions = [...document.querySelectorAll<HTMLOptionElement>("#pp-anchor option")]
        .map(option => option.textContent!.trim());
      expect(anchorOptions).toEqual([
        labels.anchorOptions.top, labels.anchorOptions.center, labels.anchorOptions.bottom,
      ]);
    }

    // Language is presentation only: the object, its values and the document
    // stay, and switching back restores the Chinese chrome.
    expect(canvas.getActiveObject()).toBe(object);
    expect(CanvasUtils.serializeCanvas(canvas)).toEqual(serialized);

    // Another editor tab switching the language keeps an in-progress size
    // draft, its focus and the stored object; the commit still edits it.
    const originalSize = activeText().fontSize;
    const sizeDraft = propsInput("#pp-fs");
    sizeDraft.focus();
    sizeDraft.value = "31";
    sizeDraft.dispatchEvent(new Event("input", { bubbles: true }));
    await settle();
    expect(activeText().fontSize).toBe(originalSize);

    await changeLocaleInOtherTab("zh_cn");
    expect(document.documentElement.lang).toBe("zh-CN");
    expect(propsInput("#pp-fs")).toBe(sizeDraft);
    expect(sizeDraft.value).toBe("31");
    expect(document.activeElement).toBe(sizeDraft);
    expect(activeText().fontSize).toBe(originalSize);
    expect(CanvasUtils.serializeCanvas(canvas)).toEqual(serialized);

    sizeDraft.dispatchEvent(new Event("change", { bubbles: true }));
    await settle();
    expect(activeText().fontSize).toBe(pixelsForPoints(31, 8));
    undoButton().click();
    await settle();
    expect(activeText().fontSize).toBe(originalSize);

    const zh = propsPanelText.zh_cn.text;
    expect(textLabel('label[for="pp-fs"]')).toBe(zh.size);
    expect(document.querySelector("#pp-fw")!.getAttribute("aria-label")).toBe(zh.state(zh.bold, "on"));
    expect(propsHeadTitle()).toBe(propsPanelText.zh_cn.types.text);
  });

  it("retires the horizontal fit controls in both languages", async () => {
    await mountApp();
    await addText();
    for (const locale of ["zh_cn", "en"] as const) {
      if (locale === "en") await changeLocale("en");
      const labels = propsPanelText[locale].text;
      expect(textLabel('label[for="pp-auto-width"]')).toBe(labels.autoWidth);
      expect(document.querySelector("#pp-fw2")).toBeNull();
      expect(document.querySelector("#pp-wrap")).toBeNull();
      expect(document.querySelector('details[data-section="fit"]')).toBeNull();
      expect(document.querySelector("#pp-fill-label")!.textContent!.trim()).toBe(labels.fillLabel);
      expect(document.querySelector(".props .hint.warn[role=alert]")).toBeNull();
    }
  });

  it("keeps size, alignment, wrapping, filling and history wired across a switch", async () => {
    await mountApp();
    await addText();
    const labels = propsPanelText.zh_cn.text;
    const originalSize = activeText().fontSize;
    const originalText = activeText().text;

    const size = propsInput("#pp-fs");
    expect(activeText().isEditing).toBe(true);
    size.focus();
    expect(activeText().isEditing).toBe(false);
    size.value = "32";
    size.dispatchEvent(new Event("change", { bubbles: true }));
    await settle();
    expect(activeText().fontSize).toBe(pixelsForPoints(32, 8));

    undoButton().click();
    await settle();
    expect(activeText().fontSize).toBe(originalSize);
    redoButton().click();
    await settle();
    expect(activeText().fontSize).toBe(pixelsForPoints(32, 8));

    await pressPropsButton(labels.alignAction(labels.alignOptions.right));
    expect(activeText().textAlign).toBe("right");

    await changeLocale("en");
    const en = propsPanelText.en.text;
    expect(propsInput("#pp-fs").value).toBe("32");

    await pressPropsButton(en.fillTextHint);
    expect(activeText().text).toBe(originalText);
    expect(activeText().textAlign).toBe("center");
    const bounds = canvas.getLabelBounds();
    const center = activeText().getCenterPoint();
    expect(center.x).toBeCloseTo(bounds.startX + bounds.width / 2, 2);
    expect(center.y).toBeCloseTo(bounds.startY + bounds.height / 2, 2);

    await changeLocale("zh_cn");
    expect(document.querySelector("#pp-fw2")).toBeNull();
    expect(document.querySelector("#pp-fill-label")!.textContent!.trim()).toBe(labels.fillLabel);
  });

  it("localizes mixed bulk values and applies bulk edits in the current language", async () => {
    await mountApp();
    const first = await addText();
    const second = await addText();
    second.set({ fontSize: 32, fontWeight: "bold", textAlign: "right" });
    second.setCoords();
    await selectObjects([first, second]);

    let labels = propsPanelText.zh_cn.text;
    expect(propsHeadings()).toContain(labels.bulk);
    expect(textLabel('label[for="pp-bulk-ff"]')).toBe(fontPickerText.zh_cn.font);
    expect(textLabel('label[for="pp-bulk-fs"]')).toBe(labels.size);
    expect(propsInput("#pp-bulk-fs").value).toBe("");
    expect(propsInput("#pp-bulk-fs").placeholder).toBe(labels.sizeMixed);
    expect(textLabel('label[for="pp-bulk-fw"]')).toBe(labels.bold);
    let bold = document.querySelector<HTMLButtonElement>("#pp-bulk-fw")!;
    expect(bold.querySelector("span")!.textContent!.trim()).toBe(labels.mixed);
    expect(bold.getAttribute("aria-pressed")).toBe("mixed");
    expect(bold.getAttribute("aria-label")).toBe(labels.state(labels.bold, "mixed"));
    expect(groupButtons(labels.align).map(alignment => alignment.pressed)).toEqual(["false", "false", "false"]);

    await changeLocale("en");
    labels = propsPanelText.en.text;
    expect(propsHeadings()).toContain(labels.bulk);
    expect(propsInput("#pp-bulk-fs").placeholder).toBe(labels.sizeMixed);
    bold = document.querySelector<HTMLButtonElement>("#pp-bulk-fw")!;
    expect(bold.querySelector("span")!.textContent!.trim()).toBe(labels.mixed);
    expect(bold.getAttribute("aria-label")).toBe(labels.state(labels.bold, "mixed"));
    expect(groupButtons(labels.align).map(alignment => alignment.aria))
      .toEqual([labels.alignOptions.left, labels.alignOptions.center, labels.alignOptions.right]
        .map(direction => labels.alignAction(direction)));

    // A typed bulk size applies to every selected text object.
    const bulkSize = propsInput("#pp-bulk-fs");
    const groupButton = editButton(propsPanelText.en.groupSelection);
    const centerButton = propsButton(labels.alignAction(labels.alignOptions.center));
    const bulkPixelSize = pixelsForPoints(30, 8);
    bulkSize.value = "30";
    bulkSize.dispatchEvent(new Event("change", { bubbles: true }));
    await settle();
    expect(addedTexts().map(object => object.fontSize)).toEqual([bulkPixelSize, bulkPixelSize]);
    expect(propsInput("#pp-bulk-fs").value).toBe("30");

    // A pointer press on the next action commits the size before click.
    // The original targets must still be mounted when the click arrives.
    expect(document.querySelector("#pp-bulk-fw") === bold).toBe(true);
    expect(editButton(propsPanelText.en.groupSelection) === groupButton).toBe(true);
    expect(propsButton(labels.alignAction(labels.alignOptions.center)) === centerButton).toBe(true);
    await pressPropsButton(labels.state(labels.bold, "mixed"));
    expect(addedTexts().map(object => object.fontWeight)).toEqual(["bold", "bold"]);
    bold = document.querySelector<HTMLButtonElement>("#pp-bulk-fw")!;
    expect(bold.querySelector('svg[data-hugeicon="bold"][aria-hidden="true"]')).toBeTruthy();
    expect(bold.getAttribute("aria-pressed")).toBe("true");
    expect(bold.getAttribute("aria-label")).toBe(labels.state(labels.bold, "on"));

    await pressPropsButton(labels.alignAction(labels.alignOptions.center));
    expect(addedTexts().map(object => object.textAlign)).toEqual(["center", "center"]);
    expect(groupButtons(labels.align).map(alignment => alignment.pressed)).toEqual(["false", "true", "false"]);

    // Undo/redo keep the two-object bulk edit as one step.
    undoButton().click();
    await settle();
    expect(addedTexts().map(object => object.textAlign)).toEqual(["left", "right"]);
    redoButton().click();
    await settle();
    expect(addedTexts().map(object => object.textAlign)).toEqual(["center", "center"]);

    await changeLocale("zh_cn");
    labels = propsPanelText.zh_cn.text;
    expect(document.querySelector("#pp-bulk-fw")!.getAttribute("aria-label")).toBe(labels.state(labels.bold, "on"));
    expect(propsInput("#pp-bulk-fs").value).toBe("30");

    // Saved values reopen with the same typography after the switches.
    const saved = CanvasUtils.serializeCanvas(canvas);
    const reopened = new StaticCanvas(undefined, { renderOnAddRemove: false });
    try {
      await FileUtils.loadCanvasState(reopened, saved);
      const loaded = reopened.getObjects()
        .filter((object): object is TextboxExt =>
          object instanceof TextboxExt && object.text === "Text")
        .map(object => ({
          fontSize: object.fontSize,
          fontWeight: object.fontWeight,
          textAlign: object.textAlign,
          fontAutoSize: object.fontAutoSize,
        }));
      expect(loaded).toEqual([
        { fontSize: bulkPixelSize, fontWeight: "bold", textAlign: "center", fontAutoSize: false },
        { fontSize: bulkPixelSize, fontWeight: "bold", textAlign: "center", fontAutoSize: false },
      ]);
    } finally {
      await reopened.dispose();
    }
  });
});

describe("image properties panel interface language", () => {
  const rasterFile = (name: string, bytes = [1, 2, 3]) =>
    new File([new Uint8Array(bytes)], name, { type: "image/png" });
  const imageDecode = (width = 100, height = 50) => async (url: string) => new FabricImage(
    { src: url, naturalWidth: width, naturalHeight: height } as unknown as HTMLImageElement,
    { width, height },
  );
  const addImage = async () => {
    vi.spyOn(FileUtils, "pickFileAsync").mockResolvedValueOnce(
      [rasterFile("source.png")] as unknown as FileList,
    );
    vi.spyOn(FabricImage, "fromURL").mockImplementation(imageDecode());
    document.querySelector<HTMLButtonElement>('[data-tool="image"]')!.click();
    await vi.waitFor(() => expect(canvas.getObjects().at(-1)).toBeInstanceOf(FabricImage));
    const image = canvas.getObjects().at(-1) as FabricImage;
    canvas.setActiveObject(image);
    await settle();
    return image;
  };
  const imageButtons = () =>
    [...document.querySelectorAll<HTMLButtonElement>(".image-actions button")];
  const imageButton = (label: string) =>
    [...document.querySelectorAll<HTMLButtonElement>(".props button")]
      .find(button => button.getAttribute("aria-label") === label)!;
  const imageButtonText = (label: string) =>
    imageButtons().find(button => button.textContent!.trim() === label)!;
  const changeField = async (selector: string, value: string) => {
    const field = document.querySelector<HTMLInputElement>(selector)!;
    field.value = value;
    field.dispatchEvent(new Event("change", { bubbles: true }));
    await settle();
  };
  const cropSides = [["l", "left"], ["r", "right"], ["t", "top"], ["b", "bottom"]] as const;

  function expectImageChrome(locale: "zh_cn" | "en") {
    const labels = propsPanelText[locale].image;
    expect(propsHeadings()).toContain(propsPanelText[locale].types.image);
    expect(imageButtons().map(button => button.textContent!.trim())).toEqual([
      labels.replace, labels.fit, labels.flipH, labels.flipV, labels.invert, labels.blackWhite,
    ]);

    // The visible short name is the accessible name of an action, while its
    // explanation stays in the tooltip.
    expect(imageButton(labels.replace).getAttribute("aria-label")).toBe(labels.replace);
    expect(imageButton(labels.replace).title).toBe(labels.replaceHint);
    expect(imageButton(labels.fit).getAttribute("aria-label")).toBe(labels.fit);
    expect(imageButton(labels.fit).title).toBe(labels.fitHint);
    expect(imageButton(labels.resetCrop).getAttribute("aria-label")).toBe(labels.resetCrop);
    expect(imageButton(labels.resetCrop).title).toBe(labels.resetCropHint);
    for (const name of [labels.flipH, labels.flipV, labels.invert, labels.blackWhite]) {
      const state = imageButtonText(name);
      const pressed = state.getAttribute("aria-pressed");
      expect(pressed === "true" || pressed === "false").toBe(true);
      // The visible short name is the stable accessible name; aria-pressed
      // carries the state.
      expect(state.getAttribute("aria-label")).toBe(name);
    }
    expect(imageButtonText(labels.flipH).title).toBe(labels.flipHHint);
    expect(imageButtonText(labels.flipV).title).toBe(labels.flipVHint);
    expect(imageButtonText(labels.invert).title).toBe(labels.invertHint);
    expect(imageButtonText(labels.blackWhite).title).toBe(labels.blackWhiteHint);

    // The per-button titles and aria-pressed carry the state; no duplicate
    // paragraph repeats the actions below the buttons.
    expect(document.querySelector("#pp-image-actions-hint")).toBeNull();
    expect(propsHeading(labels.crop)).toBeTruthy();
    expect(document.querySelector("#pp-crop-hint")!.textContent!.trim()).toBe(labels.cropHint);
    for (const [id, side] of cropSides) {
      expect(document.querySelector(`label[for="crop-${id}"]`)!.textContent!.trim())
        .toBe(labels.cropSides[side]);
      const input = document.querySelector<HTMLInputElement>(`#crop-${id}`)!;
      expect(input.getAttribute("aria-describedby")).toBe("pp-crop-hint");
    }
    expect(document.querySelector(".crop-reset")!.textContent!.trim()).toBe(labels.resetCrop);
    expect(imageButton(labels.resetCrop).getAttribute("aria-label")).toBe(labels.resetCrop);

    expect(document.querySelector("#pp-image-crop-title")!.textContent).toBe(labels.cropFlip);
    expect(document.querySelector("#pp-image-tone-title")!.textContent).toBe(labels.tone);
    expect(document.querySelectorAll(".image-fold[open]")).toHaveLength(2);
    expect(document.querySelector('label[for="pp-image-contrast"]')!.textContent!.trim()).toBe(labels.contrast);
    expect(document.querySelector('label[for="pp-image-threshold"]')!.textContent!.trim()).toBe(labels.threshold);
    expect(document.querySelector('label[for="pp-image-dither"]')!.textContent!.trim()).toBe(labels.dither);
    expect(document.querySelector("#pp-image-tone-hint")!.textContent!.trim()).toBe(labels.toneHint);
    for (const id of ["pp-image-contrast", "pp-image-threshold", "pp-image-dither"]) {
      expect(document.querySelector(`#${id}`)!.getAttribute("aria-describedby")).toBe("pp-image-tone-hint");
    }
    const dither = document.querySelector<HTMLSelectElement>("#pp-image-dither")!;
    expect([...dither.options].map(option => option.textContent)).toEqual([
      labels.ditherOptions.none, labels.ditherOptions.ordered, labels.ditherOptions.diffusion,
    ]);
    const resetTone = document.querySelector<HTMLButtonElement>("#pp-image-tone-reset")!;
    expect(resetTone.textContent!.trim()).toBe(labels.resetTone);
    expect(resetTone.getAttribute("aria-label")).toBe(labels.resetTone);
    expect(resetTone.title).toBe(labels.resetToneHint);
  }

  it("uses a single localized keyboard hint without stealing focus or changing image actions", async () => {
    await mountApp();
    const image = await addImage();
    const before = CanvasUtils.serializeCanvas(canvas);
    const tip = () => document.querySelector(".image-key-hint")?.textContent;
    for (const fold of document.querySelectorAll<HTMLDetailsElement>(".image-fold")) fold.open = true;
    for (const action of ["flipH", "flipV", "invert", "blackWhite"] as const) {
      const labels = propsPanelText.zh_cn.image;
      const control = imageButton(labels[action]);
      // happy-dom has no keyboard modality. Real Tab and the focus ring
      // are checked on the browser build.
      const matches = control.matches.bind(control);
      vi.spyOn(control, "matches").mockImplementation(selector => selector === ":focus-visible" || matches(selector));
      control.focus();
      await settle();
      expect(document.querySelectorAll(".image-key-hint")).toHaveLength(1);
      expect(tip()).toBe(labels[`${action}Hint`]);
      expect(document.getElementById(control.getAttribute("aria-describedby")!)?.textContent).toBe(tip());
      expect(control.title).toBe("");
      expect(control.getAttribute("aria-label")).toBe(labels[action]);
      expect(document.activeElement).toBe(control);
      if (action === "flipH") {
        await changeLocaleInOtherTab("en");
        expect(tip()).toBe(propsPanelText.en.image.flipHHint);
        expect(document.activeElement).toBe(control);
        await changeLocaleInOtherTab("zh_cn");
      }
      if (action === "blackWhite") {
        control.dispatchEvent(new KeyboardEvent("keydown", { key: "Escape", bubbles: true, cancelable: true }));
        await settle();
        expect(document.activeElement).toBe(control);
        expect(canvas.getActiveObject()).toBe(image);
        expect(tip()).toBeUndefined();
      }
      control.blur();
      await settle();
      expect(tip()).toBeUndefined();
      expect(control.title).toBe(labels[`${action}Hint`]);
    }
    expect(CanvasUtils.serializeCanvas(canvas)).toEqual(before);
  });

  it("localizes image actions, states, hints and source-relative crop across a switch", async () => {
    await mountApp();
    const image = await addImage();
    const originalSrc = image.getSrc();
    // Filter pixels need a real canvas; keep the document data the panel
    // hands to Fabric without touching the label.
    vi.spyOn(FabricImage.prototype, "applyFilters").mockImplementation(() => {});

    const folds = document.querySelectorAll<HTMLDetailsElement>(".image-fold");
    expect(folds).toHaveLength(2);
    for (const fold of folds) {
      expect(fold.open).toBe(false);
      fold.querySelector("summary")!.click();
    }
    expectImageChrome("zh_cn");
    const zh = propsPanelText.zh_cn.image;
    await pressPropsButton(zh.flipH);
    expect(image.flipX).toBe(true);
    expect(imageButton(zh.flipH).getAttribute("aria-pressed")).toBe("true");

    await pressPropsButton(zh.invert);
    expect(image.filters.map(filter => filter.type)).toEqual(["Invert"]);
    expect(imageButton(zh.invert).getAttribute("aria-pressed")).toBe("true");
    await changeField("#crop-l", "10");
    expect(image.cropX).toBe(10);
    await changeField("#pp-image-contrast", "20");
    await changeField("#pp-image-threshold", "150");
    await changeField("#pp-image-dither", "ordered");
    expect(image.labelDeskImageTone).toEqual({ contrast: 20, threshold: 150, dither: "ordered" });

    // The language switch itself changes chrome only.
    const beforeSwitch = CanvasUtils.serializeCanvas(canvas);
    await changeLocale("en");
    expect(canvas.getActiveObject()).toBe(image);
    expect(image.getSrc()).toBe(originalSrc);
    expect(image.flipX).toBe(true);
    expect(image.filters.map(filter => filter.type)).toEqual(["Invert"]);
    expect(image.cropX).toBe(10);
    expect(image.labelDeskImageTone).toEqual({ contrast: 20, threshold: 150, dither: "ordered" });
    expect(document.querySelector<HTMLInputElement>("#crop-l")!.value).toBe("10");
    expect(document.querySelector<HTMLInputElement>("#pp-image-contrast")!.value).toBe("20");
    expect(document.querySelector<HTMLInputElement>("#pp-image-threshold")!.value).toBe("150");
    expect(document.querySelector<HTMLSelectElement>("#pp-image-dither")!.value).toBe("ordered");
    expect(CanvasUtils.serializeCanvas(canvas)).toEqual(beforeSwitch);
    expectImageChrome("en");
    expect([...document.querySelectorAll(".image-fold small")].map(node => node.textContent))
      .toEqual(["Adjusted", "Adjusted"]);
    const en = propsPanelText.en.image;
    expect(imageButton(en.flipH).getAttribute("aria-pressed")).toBe("true");
    expect(imageButton(en.invert).getAttribute("aria-pressed")).toBe("true");

    // The localized reset and replace actions reach the same image and keep
    // the filter; replace refits the old frame and clears the crop again.
    await pressPropsButton(en.resetCrop);
    expect({ cropX: image.cropX, cropY: image.cropY }).toEqual({ cropX: 0, cropY: 0 });
    await changeField("#crop-l", "20");
    expect(image.cropX).toBe(20);
    const center = image.getCenterPoint();
    vi.mocked(FileUtils.pickFileAsync).mockResolvedValueOnce(
      [rasterFile("replacement.png", [9, 9, 9])] as unknown as FileList,
    );
    vi.mocked(FabricImage.fromURL).mockImplementation(imageDecode(64, 64));
    await pressPropsButton(en.replace);
    await vi.waitFor(() => expect(image.getSrc()).not.toBe(originalSrc));
    expect(image.getSrc()).toMatch(/^data:image\/png;base64,CQkJ$/);
    // The replacement is a different picture on this same layer.
    expect(document.querySelectorAll(".image-fold[open]")).toHaveLength(0);
    for (const fold of document.querySelectorAll<HTMLDetailsElement>(".image-fold")) {
      fold.querySelector("summary")!.click();
    }
    expectImageChrome("en");
    expect({ cropX: image.cropX, cropY: image.cropY }).toEqual({ cropX: 0, cropY: 0 });
    expect(document.querySelector<HTMLInputElement>("#crop-l")!.value).toBe("0");
    expect(image.filters.map(filter => filter.type)).toEqual(["Invert"]);
    expect(image.getCenterPoint().x).toBeCloseTo(center.x, 6);
    expect(image.getCenterPoint().y).toBeCloseTo(center.y, 6);

    // Fit to label still keeps the displayed image inside the printable area.
    await pressPropsButton(en.fit);
    const bounds = image.getBoundingRect();
    const label = canvas.getLabelBounds();
    expect(bounds.left).toBeGreaterThanOrEqual(label.startX - 1e-6);
    expect(bounds.top).toBeGreaterThanOrEqual(label.startY - 1e-6);
    expect(bounds.left + bounds.width).toBeLessThanOrEqual(label.endX + 1e-6);
    expect(bounds.top + bounds.height).toBeLessThanOrEqual(label.endY + 1e-6);

    await changeLocale("zh_cn");
    expectImageChrome("zh_cn");
    // Turning the same localized toggle off keeps the document semantics.
    await pressPropsButton(zh.flipH);
    expect(image.flipX).toBe(false);
    expect(imageButton(zh.flipH).getAttribute("aria-pressed")).toBe("false");
    expect(document.querySelectorAll(".image-fold small")).toHaveLength(1);
    await pressPropsButton(zh.resetTone);
    expect(image.labelDeskImageTone).toBeUndefined();
    expect(image.filters).toEqual([]);
    expect(document.querySelector(".image-fold small")).toBeNull();
  });
});

describe("paper properties panel interface language", () => {
  it("signals more inspector content only while its end is outside the panel", async () => {
    const disconnect = vi.fn();
    let observeEnd: ((visible: boolean) => void) | undefined;
    vi.stubGlobal("IntersectionObserver", class {
      constructor(private notify: IntersectionObserverCallback, private options: IntersectionObserverInit) {}
      observe(target: Element) {
        if (this.options.root !== document.querySelector(".props")) return;
        expect(target).toBe(document.querySelector(".props > .panel-end[aria-hidden=true]"));
        observeEnd = visible => this.notify(
          [{ target, isIntersecting: visible } as IntersectionObserverEntry], this as unknown as IntersectionObserver,
        );
      }
      disconnect = disconnect;
    });
    try {
      await mountApp();
      const panel = document.querySelector(".props")!;
      expect(observeEnd).toBeDefined();
      for (const visible of [true, false, true]) {
        observeEnd!(visible);
        await tick();
        expect(panel.classList.contains("more-below")).toBe(!visible);
      }
      await unmountApp();
      expect(disconnect).toHaveBeenCalled();
    } finally {
      vi.unstubAllGlobals();
    }
  });

  const paperText = (en: boolean) => (en ? propsPanelText.en : propsPanelText.zh_cn).paper;
  const optionTexts = (select: HTMLSelectElement) =>
    [...select.options].map(option => option.textContent!.trim());

  function expectPaperChrome(paper: typeof propsPanelText.en.paper) {
    // Size: the visible unit and the echo of the stored millimetres stay.
    expect(document.querySelector('label[for="pp-lw"]')!.textContent!.trim()).toBe(paper.width);
    expect(document.querySelector('label[for="pp-lh"]')!.textContent!.trim()).toBe(paper.height);

    const direction = propsHeading(paper.direction)!.nextElementSibling!;
    expect(direction.getAttribute("aria-label")).toBe(paper.printDirection);
    expect([...direction.querySelectorAll("button")].map(button => button.textContent!.trim()))
      .toEqual([paper.directions.left, paper.directions.top, paper.directions.right, paper.directions.bottom]);
    expect(document.querySelector(".props button.flip")).toBeNull();
    expect(document.querySelector(".rotate-paper svg")?.getAttribute("data-hugeicon")).toBe("paper");

    // Resolution: dpi values are unchanged and the custom unit stays dpmm.
    const resolution = propsHeading(paper.resolution)!;
    expect([...resolution.nextElementSibling!.querySelectorAll("button")]
      .map(button => button.textContent!.trim())).toEqual([paper === paperText(true) ? "Auto" : "自动", "203 DPI", "300 DPI"]);
    expect(document.querySelector('label[for="pp-dpmm"]')!.textContent!.trim()).toBe(paper.customDpmm);
    expect(propsInput("#pp-dpmm").closest("details")!.querySelector(".hint")!.textContent!.trim())
      .toBe(paper.resolutionHint);

    expect([...propsHeading(paper.shape)!.nextElementSibling!.querySelectorAll("button")]
      .map(button => button.textContent!.trim()))
      .toEqual([paper.shapes.rect, paper.shapes.rounded_rect, paper.shapes.circle]);
    expect([...document.querySelectorAll(".paper-shape button svg")]
      .map(svg => [svg.getAttribute("data-hugeicon"), svg.getAttribute("width")]))
      .toEqual([["paperRect", "15"], ["rect", "15"], ["circle", "15"]]);

    expect(document.querySelector('label[for="pp-split"]')!.textContent!.trim()).toBe(paper.split);
    expect(optionTexts(document.querySelector<HTMLSelectElement>("#pp-split")!))
      .toEqual([paper.splitOptions.none, paper.splitOptions.vertical, paper.splitOptions.horizontal]);
    // Split-only controls stay hidden until a split is chosen.
    expect(document.querySelector("#pp-mirror")).toBeNull();
    expect(document.querySelector("#pp-tail-length")).toBeNull();

    // The moved print offset is only in preview; the right panel has no
    // fixed built-in preset buttons and no offset editor section.
    expect(document.querySelector("#pp-offset-x")).toBeNull();
    expect(document.querySelector(".props .presets")).toBeNull();
  }

  function expectSplitChrome(paper: typeof propsPanelText.en.paper) {
    expect(document.querySelector('label[for="pp-parts"]')!.textContent!.trim()).toBe(paper.parts);
    expect(document.querySelector('label[for="pp-mirror"]')!.textContent!.trim()).toBe(paper.mirror);
    expect(optionTexts(document.querySelector<HTMLSelectElement>("#pp-mirror")!))
      .toEqual([paper.mirrorOptions.none, paper.mirrorOptions.copy, paper.mirrorOptions.flip]);
    const tailGroup = document.querySelector('[aria-labelledby="pp-tail-position"]')!;
    expect(tailGroup.closest(".field")!.querySelector(".field-label")!.textContent!.trim())
      .toBe(paper.tailPosition);
    expect([...tailGroup.querySelectorAll("button")].map(button => button.textContent!.trim()))
      .toEqual([
        paper.tailPositions.right, paper.tailPositions.bottom,
        paper.tailPositions.left, paper.tailPositions.top,
      ]);
    expect(document.querySelector('label[for="pp-tail-length"]')!.textContent!.trim()).toBe(paper.tailLength);
  }

  it("localizes the empty-selection paper controls without changing the label", async () => {
    await mountApp();
    canvas.discardActiveObject();
    canvas.renderAll();
    await settle();

    let labels = propsPanelText.zh_cn;
    let paper = paperText(false);
    expect(propsHeadTitle()).toBe(labels.label);
    expect(propsHeadStatus()).toBe(labels.noSelection);
    expect(propsHeadings()).toEqual(expect.arrayContaining([
      paper.size, paper.direction, paper.resolution, paper.shape, paper.layout,
    ]));
    expectPaperChrome(paper);

    // The default direction and resolution values are still the document's.
    const direction = propsHeading(paper.direction)!.nextElementSibling!;
    const directionButtons = [...direction.querySelectorAll("button")];
    expect(directionButtons.map(button => button.getAttribute("aria-pressed")))
      .toEqual(["false", "true", "false", "false"]);
    expect(directionButtons[1].dataset.feed).toBe("top");

    // Parts only appears after a split; its label follows the same language.
    let split = document.querySelector<HTMLSelectElement>("#pp-split")!;
    split.value = "vertical";
    split.dispatchEvent(new Event("change", { bubbles: true }));
    await settle();
    expectSplitChrome(paper);
    split = document.querySelector<HTMLSelectElement>("#pp-split")!;
    split.value = "none";
    split.dispatchEvent(new Event("change", { bubbles: true }));
    await settle();
    expect(document.querySelector("#pp-parts")).toBeNull();

    const width = propsInput("#pp-lw");
    const height = propsInput("#pp-lh");
    const widthValue = width.value;
    const heightValue = height.value;
    const documentBefore = CanvasUtils.serializeCanvas(canvas);
    const boundsBefore = canvas.getLabelBounds();

    await changeLocale("en");
    labels = propsPanelText.en;
    paper = paperText(true);
    expect(propsHeadTitle()).toBe(labels.label);
    expect(propsHeadStatus()).toBe(labels.noSelection);
    expect(propsHeadings()).toEqual(expect.arrayContaining([
      paper.size, paper.direction, paper.resolution, paper.shape, paper.layout,
    ]));
    expectPaperChrome(paper);
    expect(document.querySelector('.paper-direction [aria-pressed="true"]')?.getAttribute("data-feed")).toBe("top");
    expect(propsInput("#pp-lw")).toBe(width);
    expect(propsInput("#pp-lh")).toBe(height);
    expect(width.value).toBe(widthValue);
    expect(height.value).toBe(heightValue);
    expect(CanvasUtils.serializeCanvas(canvas)).toEqual(documentBefore);
    expect(canvas.getLabelBounds()).toEqual(boundsBefore);

    split = document.querySelector<HTMLSelectElement>("#pp-split")!;
    split.value = "vertical";
    split.dispatchEvent(new Event("change", { bubbles: true }));
    await settle();
    expectSplitChrome(paper);
    split = document.querySelector<HTMLSelectElement>("#pp-split")!;
    split.value = "none";
    split.dispatchEvent(new Event("change", { bubbles: true }));
    await settle();
    expect(document.querySelector("#pp-mirror")).toBeNull();
    expect(document.querySelector("#pp-tail-length")).toBeNull();
  });

  it("localizes centered output and alignment hints and restores the prior model", async () => {
    await mountApp();
    canvas.discardActiveObject();
    canvas.renderAll();
    await settle();

    const previousModel = get(printerMeta);
    try {
      // Keep the head-axis scenario: a 30 mm roll feeding left has a 96-dot
      // height before the height edit below.
      const direction = propsHeading(paperText(false).direction)!.nextElementSibling!;
      [...direction.querySelectorAll<HTMLButtonElement>("button")][0].click();
      await settle();
      const width = propsInput("#pp-lw");
      width.value = "30";
      width.dispatchEvent(new Event("change", { bubbles: true }));
      await settle();
      // 100 dots on a 96-dot head sends 96 columns when the margins are blank.
      const height = propsInput("#pp-lh");
      height.value = "12.5";
      height.dispatchEvent(new Event("change", { bubbles: true }));
      await settle();
      connectionState.set("connected");
      printerMeta.set(modelsLibrary.find(model => model.model === "B16"));
      await settle();

      const status = () => document.querySelector(".props")!.textContent!;
      const warnings = () => [...document.querySelectorAll<HTMLElement>(".props .warnings .hint")]
        .map(warning => warning.textContent!.trim());
      expect(status()).toContain("可打印范围已自动居中。");
      expect(warnings()).toEqual([]);
      expect(Number(propsInput("#pp-lh").value)).toBe(12.5);

      await changeLocale("en");
      expect(status()).toContain("The printable area is centered.");
      expect(status()).not.toContain("可打印范围已自动居中。");
      expect(warnings()).toEqual([]);
      expect(Number(propsInput("#pp-lh").value)).toBe(12.5);

      // A narrower 92-dot label only needs padding. Keep the localized note.
      const narrower = propsInput("#pp-lh");
      narrower.value = "11.5";
      narrower.dispatchEvent(new Event("change", { bubbles: true }));
      await settle();
      expect(status()).not.toContain("The printable area is centered.");
      expect(warnings()).toEqual([paperText(true).warnings.alignment(92, 96)]);
      await changeLocale("zh_cn");
      expect(warnings()).toEqual([paperText(false).warnings.alignment(92, 96)]);
    } finally {
      connectionState.set("disconnected");
      printerMeta.set(previousModel);
      await settle();
    }
  });

  it("keeps paper size messages localized after a live language switch", async () => {
    await mountApp();
    canvas.discardActiveObject();
    canvas.renderAll();
    await settle();

    let paper = paperText(false);
    const sizeInput = propsInput("#pp-lh");
    const documentBefore = CanvasUtils.serializeCanvas(canvas);
    const boundsBefore = canvas.getLabelBounds();

    // A non-positive size is rejected without touching the document.
    sizeInput.value = "0";
    sizeInput.dispatchEvent(new Event("change", { bubbles: true }));
    await settle();
    let sizeAlert = sizeInput.closest(".sec")!.querySelector('[role="alert"]')!;
    expect(sizeAlert.textContent!.trim())
      .toBe(paper.sizeError(MAX_LABEL_DIMENSION, MAX_IMAGE_PIXELS));
    expect(canvas.getLabelBounds()).toEqual(boundsBefore);
    expect(CanvasUtils.serializeCanvas(canvas)).toEqual(documentBefore);

    // Prompts that are already on screen follow the switch, not the old locale.
    await changeLocale("en");
    paper = paperText(true);
    sizeAlert = sizeInput.closest(".sec")!.querySelector('[role="alert"]')!;
    expect(sizeAlert.textContent!.trim())
      .toBe(paper.sizeError(MAX_LABEL_DIMENSION, MAX_IMAGE_PIXELS));
    expect(canvas.getLabelBounds()).toEqual(boundsBefore);
    expect(CanvasUtils.serializeCanvas(canvas)).toEqual(documentBefore);

    // The right panel no longer offers the moved offset controls.
    expect(document.querySelector("#pp-offset-x")).toBeNull();
  });;
});

describe("paper preset management interface language", () => {
  class QueueLocks {
    private chain: Promise<unknown> = Promise.resolve();
    request(_name: string, _options: unknown, callback: () => Promise<unknown>) {
      const run = this.chain.then(() => callback());
      this.chain = run.then(() => undefined, () => undefined);
      return run;
    }
  }

  class ManualLocks {
    private callback?: () => Promise<unknown>;
    private finish?: (value: unknown) => void;
    request(_name: string, _options: unknown, callback: () => Promise<unknown>) {
      this.callback = callback;
      return new Promise<unknown>((resolve) => {
        this.finish = resolve;
      });
    }
    async release() {
      await this.callback?.();
      this.finish?.(undefined);
    }
  }

  let locks: QueueLocks;

  beforeEach(() => {
    locks = new QueueLocks();
    Object.defineProperty(navigator, "locks", { configurable: true, value: locks });
  });

  afterEach(() => {
    Reflect.deleteProperty(navigator, "locks");
  });

  const paperState = () => {
    canvas.discardActiveObject();
    canvas.renderAll();
  };
  const presetInput = () => document.querySelector<HTMLInputElement>("#pp-preset-name")!;
  const presetSection = () => presetInput().closest(".sec")!;
  const presetAlert = () =>
    [...presetSection().querySelectorAll<HTMLElement>('[role="alert"]')]
      .at(-1)?.textContent?.trim() ?? "";
  const presetStatuses = () =>
    [...presetSection().querySelectorAll<HTMLElement>('[role="status"]')]
      .map(node => node.textContent!.trim());
  const buttonText = (selector: string) =>
    document.querySelector<HTMLButtonElement>(selector)!.textContent!.trim();
  const seedPresets = (records: unknown[]) =>
    localStorage.setItem("label_presets", JSON.stringify(records));
  const record = (title: string, extra: Record<string, unknown> = {}) => ({
    title,
    width: 40,
    height: 12,
    unit: "mm" as const,
    dpmm: 8,
    printDirection: "left" as const,
    ...extra,
  });
  const reload = async () => {
    document.querySelector<HTMLButtonElement>(".reload-presets")!.click();
    await settle();
  };
  const savedButton = (label: string) =>
    [...document.querySelectorAll<HTMLButtonElement>(".saved-presets button")]
      .find(button => button.getAttribute("aria-label") === label);

  const paperFold = (name: "layout" | "presets") =>
    document.querySelector<HTMLDetailsElement>(`[data-section="paper-${name}"]`)!;
  const expand = async (fold: HTMLDetailsElement, open: boolean) => {
    fold.open = open;
    fold.dispatchEvent(new Event("toggle"));
    await settle();
  };

  it("keeps the low-frequency folds after paper controls, out of history and open across selection", async () => {
    seedPresets([record("One"), record("Two")]);
    await mountApp();
    paperState();
    await settle();
    const layout = paperFold("layout");
    const saved = paperFold("presets");
    expect(layout.open).toBe(false);
    expect(saved.open).toBe(false);
    expect(saved.querySelector("summary")!.textContent).toContain("2 项");
    expect([...document.querySelectorAll(".props > .sec h3")].map(el => el.textContent?.trim()))
      .toEqual(["画布尺寸", "打印分辨率", "出纸方向", "形状", "布局", "纸张预设"]);
    const before = CanvasUtils.serializeCanvas(canvas);
    const history = [undoButton().disabled, redoButton().disabled];
    await expand(saved, true);
    presetInput().value = "Uncommitted preset";
    presetInput().dispatchEvent(new Event("input", { bubbles: true }));
    canvas.setActiveObject(canvas.getObjects()[0]);
    await settle();
    expect(document.querySelector("#pp-preset-name")).toBeNull();
    paperState();
    await settle();
    expect(paperFold("presets").open).toBe(true);
    expect(presetInput().value).toBe("Uncommitted preset");
    expect(paperFold("layout").open).toBe(false);
    expect(CanvasUtils.serializeCanvas(canvas)).toEqual(before);
    expect([undoButton().disabled, redoButton().disabled]).toEqual(history);
    expect(JSON.parse(localStorage.getItem("label_presets")!)).toEqual([record("One"), record("Two")]);
  });

  it("shows preset failures outside closed details and retains the visible split summary", async () => {
    await mountApp();
    paperState();
    await settle();
    const saved = paperFold("presets");
    await expand(saved, true);
    document.querySelector<HTMLButtonElement>(".save-preset")!.click();
    await settle();
    await expand(saved, false);
    const alert = () => presetSection().querySelector<HTMLElement>(":scope > [role=alert]");
    expect(alert()?.textContent).toContain(labelPresetsText.zh_cn.message({ code: "empty-name" }));
    await expand(paperFold("layout"), true);
    const split = document.querySelector<HTMLSelectElement>("#pp-split")!;
    split.value = "vertical";
    split.dispatchEvent(new Event("change", { bubbles: true }));
    await settle();
    const parts = propsInput("#pp-parts");
    parts.value = "0";
    parts.dispatchEvent(new Event("change", { bubbles: true }));
    await settle();
    expect(paperFold("layout").querySelector("[role=alert]")?.textContent).toBe(propsPanelText.zh_cn.paper.partsError);
    await expand(paperFold("layout"), false);
    expect(paperFold("layout").parentElement?.querySelector(":scope > [role=alert]")?.textContent)
      .toBe(propsPanelText.zh_cn.paper.partsError);
    expect(paperFold("layout").querySelector("summary")!.textContent).toContain("垂直 × 2");
    await changeLocale("en");
    expect(paperFold("layout").querySelector("summary")!.textContent).toContain("Vertical × 2");
    expect(alert()?.textContent).toContain("Enter a preset name.");
    expect(paperFold("presets").open).toBe(false);
  });

  it("localizes built-in and saved preset chrome and switches without touching the label", async () => {
    await mountApp();
    paperState();
    const untitled = record("", {});
    delete (untitled as { title?: string }).title;
    seedPresets([record("车间标签"), untitled]);
    await reload();

    const zh = labelPresetsText.zh_cn;
    const preset = record("车间标签");
    expect(propsHeadings()).toContain(zh.savedHeading);
    expect(propsHeadings()).not.toContain("预设");
    expect(document.querySelector(".props .presets")).toBeNull();
    expect(presetInput().placeholder).toBe(zh.namePlaceholder);
    expect(buttonText(".save-preset")).toBe(zh.saveCurrent);
    expect([...document.querySelectorAll(".preset-list-actions button")]
      .map(button => button.textContent!.trim())).toEqual([zh.reload, zh.exportAll, zh.importPresets]);
    const rows = document.querySelectorAll(".saved-presets li");
    expect(rows[0].querySelector("b")!.textContent).toBe("车间标签");
    expect(rows[0].querySelector(".saved-meta span")!.textContent!.trim()).toBe(zh.meta(preset));
    expect([...rows[0].querySelectorAll("button")].map(button => button.textContent!.trim()))
      .toEqual([zh.apply, zh.export, zh.overwrite, zh.delete]);
    expect(rows[1].querySelector("b")!.textContent).toBe(zh.untitled);

    // The fallback title is inserted by the current language, not captured in
    // an English string when the operation happened.
    vi.spyOn(FileUtils, "saveLabelPresetAsJson").mockImplementation(() => ({ status: "downloaded" } as const));
    (rows[1].querySelectorAll("button")[1] as HTMLButtonElement).click();
    await settle();
    expect(presetStatuses()).toContain(zh.message({ code: "export-single-done", title: "" }));

    const documentBefore = CanvasUtils.serializeCanvas(canvas);
    const boundsBefore = canvas.getLabelBounds();
    await changeLocale("en");

    const en = labelPresetsText.en;
    expect(propsHeadings()).toContain(en.savedHeading);
    expect(presetInput().placeholder).toBe(en.namePlaceholder);
    expect(buttonText(".save-preset")).toBe(en.saveCurrent);
    expect([...document.querySelectorAll(".preset-list-actions button")]
      .map(button => button.textContent!.trim())).toEqual([en.reload, en.exportAll, en.importPresets]);
    const englishRows = document.querySelectorAll(".saved-presets li");
    expect(englishRows[0].querySelector("b")!.textContent).toBe("车间标签");
    expect(englishRows[0].querySelector(".saved-meta span")!.textContent!.trim()).toBe(en.meta(preset));
    expect([...englishRows[0].querySelectorAll("button")].map(button => button.textContent!.trim()))
      .toEqual([en.apply, en.export, en.overwrite, en.delete]);
    expect(englishRows[1].querySelector("b")!.textContent).toBe(en.untitled);
    expect(presetStatuses()).toContain(en.message({ code: "export-single-done", title: "" }));
    expect(CanvasUtils.serializeCanvas(canvas)).toEqual(documentBefore);
    expect(canvas.getLabelBounds()).toEqual(boundsBefore);
  });

  it("lists saved px presets in their own dpmm millimetres without double-converting mm", async () => {
    await mountApp();
    paperState();
    const zh = labelPresetsText.zh_cn;
    const pxPreset = record("车间 px", { width: 240, height: 96, unit: "px", dpmm: 8 });
    const densePxPreset = record("300 dpi px", {
      width: 591, height: 354, unit: "px", dpmm: 11.81, printDirection: "top",
    });
    const mmPreset = record("毫米预设", { width: 40, height: 12, unit: "mm", dpmm: 11.81 });
    seedPresets([pxPreset, densePxPreset, mmPreset]);
    const bytes = localStorage.getItem("label_presets");
    const boundsBefore = canvas.getLabelBounds();
    await reload();
    const rows = [...document.querySelectorAll(".saved-presets li")];
    expect(rows).toHaveLength(3);
    expect(rows[0].querySelector(".saved-meta span")!.textContent!.trim()).toBe(zh.meta(pxPreset));
    expect(rows[0].querySelector(".saved-meta span")!.textContent!.trim()).toContain("30 × 12 mm");
    expect(rows[0].querySelector(".saved-meta span")!.textContent!.trim()).toContain("203 dpi");
    expect(rows[1].querySelector(".saved-meta span")!.textContent!.trim()).toContain("50 × 30 mm");
    expect(rows[1].querySelector(".saved-meta span")!.textContent!.trim()).toContain("300 dpi");
    expect(rows[1].querySelector(".saved-meta span")!.textContent!.trim()).toContain("向上");
    expect(rows[2].querySelector(".saved-meta span")!.textContent!.trim()).toContain("40 × 12 mm");
    expect(rows[2].querySelector(".saved-meta span")!.textContent!.trim()).toContain("300 dpi");
    expect(localStorage.getItem("label_presets")).toBe(bytes);
    expect(canvas.getLabelBounds()).toEqual(boundsBefore);
  });

  it("switches an empty-name error that is already on screen", async () => {
    await mountApp();
    paperState();

    const zh = labelPresetsText.zh_cn;
    const en = labelPresetsText.en;
    document.querySelector<HTMLButtonElement>(".save-preset")!.click();
    await settle();
    expect(presetAlert()).toBe(zh.message({ code: "empty-name" }));
    expect(document.activeElement).toBe(presetInput());

    await changeLocale("en");
    expect(presetAlert()).toBe(en.message({ code: "empty-name" }));
    expect(presetAlert()).toBe("Enter a preset name.");
  });

  it("localizes mixed bad records, export results and a live import error", async () => {
    await mountApp();
    paperState();
    seedPresets([
      record("好记录"),
      record("坏记录", { width: 0 }),
      record("另一条"),
    ]);
    await reload();

    let zh = labelPresetsText.zh_cn;
    let en = labelPresetsText.en;
    expect(presetAlert()).toContain("坏记录");
    expect(presetAlert()).toContain("宽度");
    expect(presetAlert()).toContain("必须大于 0");
    expect(presetAlert()).not.toContain("Record");

    await changeLocale("en");
    expect(presetAlert()).toContain("坏记录");
    expect(presetAlert()).toContain("width");
    expect(presetAlert()).toContain("must be greater than 0");

    // Export all skips the invalid stored record and reports the result in the
    // current language; the stored bytes stay untouched.
    const bytes = localStorage.getItem("label_presets");
    const saveAll = vi.spyOn(FileUtils, "saveLabelPresetsAsJson").mockImplementation(() => ({ status: "downloaded" } as const));
    document.querySelector<HTMLButtonElement>(".export-all")!.click();
    await settle();
    expect(saveAll).toHaveBeenCalledTimes(1);
    expect(presetStatuses()).toContain(en.message({ code: "export-all-done", count: 2, skipped: 1 }));
    expect(localStorage.getItem("label_presets")).toBe(bytes);

    await changeLocale("zh_cn");
    expect(presetStatuses()).toContain(zh.message({ code: "export-all-done", count: 2, skipped: 1 }));

    // A real file with one invalid record is rejected as a whole, with the
    // localized record path and inner schema reason.
    vi.spyOn(FileUtils, "pickAndReadTextFile").mockResolvedValue([
      JSON.stringify([record("导入好记录"), record("导入坏记录", { width: 0 })]),
    ]);
    document.querySelector<HTMLButtonElement>(".import-presets")!.click();
    await settle();
    expect(presetAlert()).toBe(zh.message({
      code: "file-record",
      index: 1,
      path: "width",
      issue: { code: "too-small", minimum: 0, inclusive: false },
    }));
    expect(localStorage.getItem("label_presets")).toBe(bytes);

    await changeLocale("en");
    expect(presetAlert()).toBe(en.message({
      code: "file-record",
      index: 1,
      path: "width",
      issue: { code: "too-small", minimum: 0, inclusive: false },
    }));

    // A valid file imports through the same lock and shows a switched result.
    vi.spyOn(FileUtils, "pickAndReadTextFile").mockResolvedValue([
      JSON.stringify([record("导入标签")]),
    ]);
    document.querySelector<HTMLButtonElement>(".import-presets")!.click();
    await settle();
    expect(presetStatuses()).toContain(en.message({ code: "import-done", count: 1, renamed: 0 }));
    expect([...document.querySelectorAll(".saved-presets b")].map(node => node.textContent))
      .toContain("导入标签");
    expect(localStorage.getItem("label_presets")).toContain("导入标签");

    await changeLocale("zh_cn");
    expect(presetStatuses()).toContain(zh.message({ code: "import-done", count: 1, renamed: 0 }));
  });

  it("awaits native preset sharing, then localizes the result without claiming export", async () => {
    await mountApp();
    paperState();
    seedPresets([record("车间/预设"), record("取消/预设")]);
    await reload();

    const runtime = Capacitor as unknown as { Plugins?: Record<string, unknown> };
    runtime.Plugins = {};
    vi.spyOn(Capacitor, "getPlatform").mockReturnValue("android");
    vi.spyOn(Capacitor, "isPluginAvailable").mockReturnValue(true);
    const writeFile = vi.fn().mockResolvedValue({ uri: "file:///cache/preset.json" });
    let releaseShare!: (value: unknown) => void;
    const share = vi.fn(() => new Promise<unknown>(resolve => { releaseShare = resolve; }));
    vi.spyOn(Capacitor, "registerPlugin").mockImplementation(((name: string) => {
      const plugin = name === "Filesystem"
        ? { writeFile }
        : name === "Share"
          ? { share }
          : undefined;
      if (!plugin) throw new Error(`Unexpected plugin ${name}`);
      (runtime.Plugins ??= {})[name] = plugin;
      return plugin;
    }) as unknown as typeof Capacitor.registerPlugin);

    const zh = labelPresetsText.zh_cn;
    const en = labelPresetsText.en;
    const documentBefore = CanvasUtils.serializeCanvas(canvas);
    savedButton(zh.exportAria("车间/预设"))!.click();
    await settle();

    // The cache write completed but Share is still pending: no "exported"
    // sentence may appear before the awaited native result.
    expect(writeFile).toHaveBeenCalledOnce();
    expect(share).toHaveBeenCalledOnce();
    expect(presetStatuses()).not.toContain(
      zh.message({ code: "export-single-done", title: "车间/预设" }),
    );

    releaseShare({ activityType: "" });
    await settle();
    const subject = { kind: "preset" as const, title: "车间/预设" };
    expect(presetStatuses()).toContain(
      fileExportMessage("zh_cn", { status: "shared" }, subject),
    );
    expect(presetStatuses()).not.toContain(
      zh.message({ code: "export-single-done", title: "车间/预设" }),
    );
    expect(CanvasUtils.serializeCanvas(canvas)).toEqual(documentBefore);

    await changeLocale("en");
    expect(presetStatuses()).toContain(
      fileExportMessage("en", { status: "shared" }, subject),
    );

    share.mockRejectedValueOnce(new Error("Share canceled"));
    savedButton(en.exportAria("取消/预设"))!.click();
    await settle();
    expect(presetStatuses()).toContain(
      fileExportMessage("en", { status: "cancelled" }, { kind: "preset", title: "取消/预设" }),
    );
    expect(presetStatuses()).not.toContain(
      en.message({ code: "export-single-done", title: "取消/预设" }),
    );
    expect(CanvasUtils.serializeCanvas(canvas)).toEqual(documentBefore);

    writeFile.mockRejectedValueOnce(new Error("disk full"));
    savedButton(en.exportAria("车间/预设"))!.click();
    await settle();
    expect(presetAlert()).toBe(
      fileExportMessage("en", { status: "write-failed", detail: "disk full" }, subject),
    );

    share.mockRejectedValueOnce(new Error("No share target"));
    savedButton(en.exportAria("车间/预设"))!.click();
    await settle();
    expect(presetAlert()).toBe(
      fileExportMessage("en", { status: "share-failed", detail: "No share target" }, subject),
    );
    expect(CanvasUtils.serializeCanvas(canvas)).toEqual(documentBefore);

    runtime.Plugins = {};
  });

  it("reports a missing native file/share plugin before changing the document", async () => {
    await mountApp();
    paperState();
    seedPresets([record("缺插件")]);
    await reload();

    const runtime = Capacitor as unknown as { Plugins?: Record<string, unknown> };
    runtime.Plugins = {};
    vi.spyOn(Capacitor, "getPlatform").mockReturnValue("android");
    vi.spyOn(Capacitor, "isPluginAvailable").mockReturnValue(false);
    const register = vi.spyOn(Capacitor, "registerPlugin");
    const documentBefore = CanvasUtils.serializeCanvas(canvas);
    const zh = labelPresetsText.zh_cn;
    savedButton(zh.exportAria("缺插件"))!.click();
    await settle();

    expect(register).not.toHaveBeenCalled();
    expect(presetAlert()).toBe(
      fileExportMessage("zh_cn", { status: "unavailable" }, { kind: "preset", title: "缺插件" }),
    );
    expect(presetStatuses()).not.toContain(
      zh.message({ code: "export-single-done", title: "缺插件" }),
    );
    expect(CanvasUtils.serializeCanvas(canvas)).toEqual(documentBefore);
    runtime.Plugins = {};
  });

  it("keeps confirmations localized, focused and safe across a live conflict", async () => {
    await mountApp();
    paperState();
    seedPresets([record("Shop")]);
    await reload();

    const zh = labelPresetsText.zh_cn;
    const en = labelPresetsText.en;
    savedButton(zh.overwriteAria("Shop"))!.click();
    await settle();
    expect(presetSection().textContent).toContain(zh.overwritePrompt("Shop"));
    expect(document.querySelector(".preset-confirm")!.getAttribute("aria-label"))
      .toBe(zh.confirmGroup("overwrite", "Shop"));
    expect(document.activeElement).toBe(document.querySelector(".confirm-preset"));

    // A hint that is already open follows the language switch.
    await changeLocaleInOtherTab("en");
    expect(presetSection().textContent).toContain(en.overwritePrompt("Shop"));
    expect(buttonText(".confirm-preset")).toBe(en.confirmOverwrite);
    expect(buttonText(".cancel-preset")).toBe(en.cancel);
    document.querySelector<HTMLButtonElement>(".cancel-preset")!.click();
    await settle();
    expect(document.activeElement).toBe(savedButton(en.overwriteAria("Shop")));

    savedButton(en.deleteAria("Shop"))!.click();
    await settle();
    expect(presetSection().textContent).toContain(en.deletePrompt("Shop"));
    await changeLocaleInOtherTab("zh_cn");
    expect(presetSection().textContent).toContain(zh.deletePrompt("Shop"));
    document.querySelector<HTMLButtonElement>(".confirm-preset")!.click();
    await settle();
    expect(JSON.parse(localStorage.getItem("label_presets") ?? "null")).toEqual([]);
    expect(document.querySelector(".saved-presets")).toBeNull();

    // Another tab changes the record after the confirmation opened. Confirm
    // must refuse the write and explain the conflict in the current language.
    seedPresets([record("Shop")]);
    await reload();
    let overwrite = savedButton(zh.overwriteAria("Shop"))!;
    overwrite.click();
    await settle();
    const changed = JSON.stringify([record("Shop", { width: 41 })]);
    localStorage.setItem("label_presets", changed);
    document.querySelector<HTMLButtonElement>(".confirm-preset")!.click();
    await settle();
    expect(presetAlert()).toBe(zh.message({ code: "changed-elsewhere", title: "Shop" }));
    expect(localStorage.getItem("label_presets")).toBe(changed);
    expect(document.activeElement).toBe(document.querySelector(".reload-presets"));

    await changeLocaleInOtherTab("en");
    expect(presetAlert()).toBe(en.message({ code: "changed-elsewhere", title: "Shop" }));

    // A save with an existing name also refuses to overwrite and stays live.
    presetInput().value = "Shop";
    presetInput().dispatchEvent(new InputEvent("input", { bubbles: true }));
    document.querySelector<HTMLButtonElement>(".save-preset")!.click();
    await settle();
    expect(presetAlert()).toBe(en.message({ code: "name-conflict", title: "Shop" }));
    expect(localStorage.getItem("label_presets")).toBe(changed);
    await changeLocaleInOtherTab("zh_cn");
    expect(presetAlert()).toBe(zh.message({ code: "name-conflict", title: "Shop" }));

    // Reloading clears a confirmation whose target changed elsewhere; the
    // notice itself follows a later language switch.
    savedButton(zh.overwriteAria("Shop"))!.click();
    await settle();
    const changedAgain = JSON.stringify([record("Shop", { width: 42 })]);
    localStorage.setItem("label_presets", changedAgain);
    await reload();
    expect(presetAlert()).toBe(zh.message({ code: "confirmation-cleared" }));
    expect(localStorage.getItem("label_presets")).toBe(changedAgain);
    await changeLocaleInOtherTab("en");
    expect(presetAlert()).toBe(en.message({ code: "confirmation-cleared" }));
  });

  it("shows the saving busy state in the current language", async () => {
    await mountApp();
    paperState();
    const manual = new ManualLocks();
    Object.defineProperty(navigator, "locks", { configurable: true, value: manual });

    const zh = labelPresetsText.zh_cn;
    const en = labelPresetsText.en;
    presetInput().value = "忙态预设";
    presetInput().dispatchEvent(new InputEvent("input", { bubbles: true }));
    document.querySelector<HTMLButtonElement>(".save-preset")!.click();
    await settle();
    expect(buttonText(".save-preset")).toBe(zh.saving);
    expect(document.querySelector<HTMLButtonElement>(".save-preset")!.disabled).toBe(true);

    await changeLocale("en");
    expect(buttonText(".save-preset")).toBe(en.saving);
    expect(document.querySelector<HTMLButtonElement>(".save-preset")!.disabled).toBe(true);

    await manual.release();
    await settle();
    expect(buttonText(".save-preset")).toBe(en.saveCurrent);
    expect([...document.querySelectorAll(".saved-presets b")].map(node => node.textContent))
      .toContain("忙态预设");
    expect(presetInput().value).toBe("");
  });

  it("shows a busy preset control that follows the language switch", async () => {
    await mountApp();
    paperState();
    const manual = new ManualLocks();
    Object.defineProperty(navigator, "locks", { configurable: true, value: manual });
    vi.spyOn(FileUtils, "pickAndReadTextFile").mockResolvedValue([
      JSON.stringify([record("忙态标签")]),
    ]);

    const zh = labelPresetsText.zh_cn;
    const en = labelPresetsText.en;
    document.querySelector<HTMLButtonElement>(".import-presets")!.click();
    await settle();
    expect(buttonText(".import-presets")).toBe(zh.importing);
    expect(document.querySelector<HTMLButtonElement>(".import-presets")!.disabled).toBe(true);

    await changeLocale("en");
    expect(buttonText(".import-presets")).toBe(en.importing);
    await manual.release();
    await settle();
    expect(presetStatuses()).toContain(en.message({ code: "import-done", count: 1, renamed: 0 }));
    expect(document.querySelector<HTMLButtonElement>(".import-presets")!.disabled).toBe(false);
  });
});

describe("custom font manager dialog", () => {
  const fontsItem = () => document.querySelector<HTMLButtonElement>(".topbar-menu > .fonts-entry")!;
  const fontDialog = () =>
    document.querySelector<HTMLElement>('[role="dialog"][aria-labelledby="fonts-dialog-title"]');
  async function openFontManager() {
    const more = fontsItem();
    expect(fontsItem().textContent?.trim()).toMatch(/字体管理|Font management/);
    fontsItem().click();
    await settle();
    return more;
  }

  async function addAndSelectRect() {
    document.querySelector<HTMLButtonElement>('[data-tool="rect"]')!.click();
    await settle();
    const rect = canvas.getObjects().at(-1)!;
    await selectObject(rect);
    return rect;
  }

  async function rejectUnsupportedFile() {
    const input = fontDialog()!.querySelector<HTMLInputElement>(".file-input")!;
    const transfer = new DataTransfer();
    transfer.items.add(new File(["not a font"], "data.txt", { type: "text/plain" }));
    Object.defineProperty(input, "files", { configurable: true, value: transfer.files });
    input.dispatchEvent(new Event("change", { bubbles: true }));
    await settle();
  }

  it("opens from the topbar and follows a live switch including an import failure without touching the label", async () => {
    await mountApp();
    const rect = await addAndSelectRect();
    const serialized = CanvasUtils.serializeCanvas(canvas);
    const active = canvas.getActiveObject();
    const objectsBefore = canvas.getObjects().length;
    const undoWasEnabled = !undoButton().disabled;
    const opener = await openFontManager();

    const zh = fontsDialogText.zh_cn;
    const en = fontsDialogText.en;
    expect(fontDialog()).toBeTruthy();
    expect(fontDialog()!.getAttribute("lang")).toBe("zh-CN");
    expect(document.getElementById("fonts-dialog-title")?.textContent).toBe(zh.title);
    expect(fontDialog()!.querySelector(".empty")?.textContent).toBe(zh.empty);
    expect(fontDialog()!.querySelector(".import-row .btn")?.textContent?.trim()).toBe(zh.importFont);
    expect(fontDialog()!.querySelector(".hint")?.textContent).toBe(zh.localOnlyHint);

    await rejectUnsupportedFile();
    expect(fontDialog()!.querySelector(".error")?.textContent)
      .toBe(zh.failure("import", { code: "unsupported-format" }));

    // Another editor tab can switch the language while the manager is open.
    // The visible cause and all controls follow it; the label stays untouched.
    await changeLocaleInOtherTab("en");
    expect(document.documentElement.lang).toBe("en");
    expect(fontDialog()!.getAttribute("lang")).toBe("en");
    expect(document.getElementById("fonts-dialog-title")?.textContent).toBe(en.title);
    expect(fontDialog()!.querySelector(".import-row .btn")?.textContent?.trim()).toBe(en.importFont);
    expect(fontDialog()!.querySelector(".error")?.textContent)
      .toBe(en.failure("import", { code: "unsupported-format" }));
    expect(fontsItem().classList.contains("warning")).toBe(false);
    expect(fontsItem().getAttribute("title")).toBeNull();

    fontDialog()!.querySelector<HTMLButtonElement>(".dlg-foot .done")!.click();
    await settle();
    expect(fontDialog()).toBeNull();
    expect(document.activeElement).toBe(opener);
    expect(fontsItem().textContent?.trim()).toBe(topbarText.en.fontsManager);
    expect(CanvasUtils.serializeCanvas(canvas)).toEqual(serialized);
    expect(canvas.getActiveObject()).toBe(active);
    expect(canvas.getObjects()).toHaveLength(objectsBefore);
    expect(!undoButton().disabled).toBe(undoWasEnabled);

    undoButton().click();
    await settle();
    expect(canvas.getObjects()).not.toContain(rect);
    expect(canvas.getObjects()).toHaveLength(objectsBefore - 1);
  });
});

describe("editor commands and focus", () => {
  const canvasArea = () => document.querySelector<HTMLElement>(".canvas-area")!;

  async function addAndSelectRect() {
    document.querySelector<HTMLButtonElement>('[data-tool="rect"]')!.click();
    await settle();
    const rect = canvas.getObjects().at(-1)!;
    await selectObject(rect);
    return rect;
  }

  it("leaves question marks alone on the canvas and in both menus", async () => {
    await mountApp();
    const rect = await addAndSelectRect();
    const question = async () => {
      const target = document.activeElement!;
      const event = menuKey("?");
      target.dispatchEvent(event);
      await settle();
      expect(event.defaultPrevented).toBe(false);
      expect(document.getElementById("shortcuts-title")).toBeNull();
      expect(document.activeElement).toBe(target);
      expect(canvas.getActiveObject()).toBe(rect);
    };
    canvasArea().focus();
    await question();
    await openCanvasMenu();
    await question();
    document.activeElement!.dispatchEvent(menuKey("Escape"));
    await settle();
    const opener = await openMoreMenu();
    expect(document.querySelector('[data-more="shortcuts"]')).toBeNull();
    await question();
    await closeMoreMenu();
    expect(document.activeElement).toBe(opener);
  });

  it("reserves Ctrl/Command+G with or without Shift for the browser and keeps the grouping buttons", async () => {
    await mountApp();
    const pair = await addRects(2);
    await selectObjects(pair);
    for (const group of [true, false]) {
      canvasArea().focus();
      const active = canvas.getActiveObject();
      const count = canvas.size();
      for (const modifier of [{ ctrlKey: true }, { metaKey: true }]) {
        for (const init of [{ key: "g" }, { key: "G", shiftKey: true }, { key: "D", shiftKey: true },
          { key: "d", altKey: true }, { key: "d", metaKey: true, ctrlKey: true }]) {
          const event = new KeyboardEvent("keydown", { ...modifier, ...init, bubbles: true, cancelable: true });
          canvasArea().dispatchEvent(event);
          await settle();
          expect(event.defaultPrevented).toBe(false);
          expect(canvas.getActiveObject()).toBe(active);
          expect(canvas.size()).toBe(count);
        }
      }
      const action = group ? "group" : "ungroup";
      const button = document.querySelector<HTMLButtonElement>(`.edit-strip [data-edit="${action}"]`)!;
      expect(button.disabled).toBe(false);
      button.click();
      await settle();
      expect(canvas.size()).toBe(count + (group ? -1 : 1));
    }
  });

  it("keeps both nudge sizes and their separate undo steps on the canvas", async () => {
    await mountApp();
    const rect = await addAndSelectRect();
    const start = rect.left;
    canvasArea().focus();
    const target = document.activeElement as HTMLElement;
    const arrow = (key: string, shiftKey = false) => {
      target.dispatchEvent(new KeyboardEvent("keydown", { key, shiftKey, bubbles: true, cancelable: true }));
      target.dispatchEvent(new KeyboardEvent("keyup", { key, shiftKey, bubbles: true }));
    };
    arrow("ArrowRight");
    await settle();
    expect(rect.left).toBe(start + 1);
    arrow("ArrowRight", true);
    await settle();
    expect(rect.left).toBe(start + 11);

    // Undo restores the serialized artwork, so read the current object rather
    // than the pre-restore instance.
    const restoredRect = () => canvas.getObjects().at(-1)!;
    undoButton().click();
    await settle();
    expect(restoredRect().left).toBe(start + 1);
    undoButton().click();
    await settle();
    expect(restoredRect().left).toBe(start);
  });

  it("opens the batch data window in the live language and keeps its draft across the switch", async () => {
    await mountApp();
    const csv = "零件,零件\nA,B";
    csvData.set({ data: csv });
    const dataButton = [...document.querySelectorAll<HTMLButtonElement>(".topbar .menu-btn")]
      .find(button => button.textContent!.trim() === topbarText.zh_cn.data)!;
    dataButton.click();
    await settle();

    expect(document.getElementById("data-dialog-title")?.textContent).toBe(dataDialogText.zh_cn.title);
    expect(document.querySelectorAll("thead textarea")).toHaveLength(2);
    document.querySelector<HTMLButtonElement>(".source-view")!.click();
    await settle();
    expect(document.querySelector<HTMLElement>(".dialog .dlg-foot .errors")?.textContent)
      .toContain("表头“零件”重复。");
    expect(document.querySelector<HTMLTextAreaElement>("#csv-editor")!.value).toBe(csv);

    await changeLocale("en");

    expect(document.getElementById("data-dialog-title")?.textContent).toBe(dataDialogText.en.title);
    expect(document.querySelector<HTMLElement>(".dialog .dlg-foot .errors")?.textContent)
      .toContain('Header "零件" is duplicated.');
    expect(document.querySelector<HTMLTextAreaElement>("#csv-editor")!.value).toBe(csv);
    expect(get(csvData)).toEqual({ data: csv });
  });

  it("leaves Escape and Tab on a picker option to the browser before the library handles them", async () => {
    await mountApp();
    const opener = [...document.querySelectorAll<HTMLButtonElement>(".topbar .menu-btn")]
      .find(button => button.textContent!.trim() === topbarText.zh_cn.library)!;
    opener.click();
    await settle();
    const sort = document.querySelector<HTMLSelectElement>("#library-sort")!;
    for (const key of ["Tab", "Escape"]) {
      const event = new KeyboardEvent("keydown", { key, bubbles: true, cancelable: true });
      sort.options[0].dispatchEvent(event);
      await settle();
      expect(event.defaultPrevented).toBe(false);
      expect(sort.isConnected).toBe(true);
    }
    sort.dispatchEvent(new KeyboardEvent("keydown", { key: "Escape", bubbles: true, cancelable: true }));
    await settle();
    expect(sort.isConnected).toBe(false);
  });

  it("keeps the overflowing topbar's own horizontal scrolling instead of nudging", async () => {
    await mountApp();
    const rect = await addAndSelectRect();
    const start = rect.left;
    const strip = document.querySelector<HTMLElement>(".topbar-menu")!;
    Object.defineProperty(strip, "clientWidth", { configurable: true, value: 200 });
    Object.defineProperty(strip, "scrollWidth", { configurable: true, value: 400 });
    const opener = strip.querySelector<HTMLButtonElement>("button.menu-btn")!;
    opener.focus();

    const event = new KeyboardEvent("keydown", { key: "ArrowRight", bubbles: true, cancelable: true });
    opener.dispatchEvent(event);
    await settle();
    // The topbar keeps its native horizontal scrolling; the artwork must not
    // nudge while one of its menu controls has focus.
    expect(event.defaultPrevented).toBe(false);
    expect(rect.left).toBe(start);
  });
});

describe("selection layer and transform menus", () => {
  const run = async (menu: string, selector: string) => {
    document.querySelector<HTMLButtonElement>(`[data-edit="${menu}"]`)!.click();
    await settle();
    const item = document.querySelector<HTMLButtonElement>(selector)!;
    expect(item.disabled).toBe(false);
    item.click();
    await settle();
  };

  it("moves adjacent and separate runs, persists the list order and skips boundary history", async () => {
    await mountApp();
    const [, b, c] = await addRects(4);
    canvas.getObjects().slice(-4).forEach((o, i) => o.set({ name: "ABCD"[i] }));
    canvas.fire("object:modified", { target: c });
    await settle();
    const order = (expected: string) => {
      const names = canvas.getObjects().slice(-4).map(o => (o as { name?: string }).name);
      expect(names.join("")).toBe(expected);
      expect(CanvasUtils.serializeCanvas(canvas).objects.slice(-4).map(o => (o as { name?: string }).name)).toEqual(names);
    };
    const move = (direction: string) => run("layer", `[data-stack="${direction}"]`);
    await selectObjects([c, b]);
    await move("up");
    order("ADBC");
    await move("up");
    await move("front");
    undoButton().click();
    await settle();
    order("ABCD");
    redoButton().click();
    await settle();
    order("ADBC");
    const saved = CanvasUtils.serializeCanvas(canvas);
    const reopened = new StaticCanvas(undefined, { renderOnAddRemove: false });
    try {
      await FileUtils.loadCanvasState(reopened, saved);
      expect(reopened.getObjects().slice(-4).map(o => (o as { name?: string }).name).join("")).toBe("ADBC");
    } finally {
      await reopened.dispose();
    }
    await move("down");
    order("ABCD");
    const live = canvas.getObjects().slice(-4);
    await selectObjects([live[2], live[0]]);
    await move("up");
    order("BADC");
    await move("down");
    order("ABCD");
    await move("front");
    order("BDAC");
    await move("back");
    expect([0, 1].map(i => (canvas.item(i) as { name?: string }).name)).toEqual(["A", "C"]);
  });

  it("guards code selections and aborts a pending mirror if the target changed", async () => {
    await mountApp();
    const [rect] = await addRects(1);
    document.querySelector<HTMLButtonElement>('[data-tool="qrcode"]')!.click();
    await settle();
    const qr = canvas.getActiveObject()!;
    await selectObjects([rect, qr]);
    const before = CanvasUtils.serializeCanvas(canvas);
    await run("mirror", "[data-transform=horizontal]");
    expect(document.querySelector("[data-mirror-confirm] .message")!.textContent).toContain("误读");
    expect(document.querySelector(".edit-strip")!.hasAttribute("inert")).toBe(true);
    await selectObject(rect);
    document.querySelector<HTMLButtonElement>("[data-mirror-confirm] .apply")!.click();
    await settle();
    expect(CanvasUtils.serializeCanvas(canvas)).toEqual(before);
    expect(document.querySelector("[data-mirror-confirm]")).toBeNull();
  });
});

it("shows the right-panel operation hint only on a blank label and syncs delete, undo, redo and replacement in both languages", async () => {
  const label = { size: { width: 320, height: 168 }, dpmm: 8, printDirection: "left" as const };
  const content = ExportedLabelTemplateSchema.parse({
    title: "Content replace",
    label,
    canvas: { version: "7.4.0", objects: [{ type: "Circle", radius: 14 }] },
  });
  const blank = ExportedLabelTemplateSchema.parse({
    title: "Blank replace",
    label,
    canvas: { version: "7.4.0", objects: [] },
  });
  expect(LocalStoragePersistence.saveLabels([content, blank])).toEqual({ zodErrors: [], otherErrors: [] });

  async function replaceFromLibrary(title: string) {
    menuButton(activeTopbar().library)!.click();
    await settle();
    const card = [...document.querySelectorAll<HTMLElement>(".dialog .card")]
      .find(node => node.querySelector(".info b")?.textContent === title);
    expect(card, title).toBeTruthy();
    card!.querySelector<HTMLButtonElement>(".thumb")!.click();
    await settle();
    const discard = document.querySelector<HTMLButtonElement>(".replace-dialog .replace-danger");
    if (discard) {
      discard.click();
      await settle();
    }
    await vi.waitFor(() => expect(document.querySelector(".dialog")).toBeNull());
    await settle();
  }

  await mountApp();
  expect(canvas.getObjects().length).toBeGreaterThan(0);
  expect(emptySelectionHint()).toBeNull();
  canvas.discardActiveObject();
  await settle();
  expect(emptySelectionHint()).toBeNull();

  const starter = canvas.getObjects()[0];
  await selectObject(starter);
  const deleteButton = document.querySelector<HTMLButtonElement>('.edit-strip [data-edit="delete"]')!;
  expect(deleteButton.disabled).toBe(false);
  deleteButton.click();
  await settle();
  expect(canvas.getObjects()).toHaveLength(0);
  const props = document.querySelector<HTMLElement>(".props")!;
  expect(emptySelectionHint()?.textContent?.trim()).toBe(propsPanelText.zh_cn.emptyHint);
  expect(props.lastElementChild).toBe(emptySelectionHint());
  expect(props.querySelector(".paper-size")).toBeTruthy();

  await changeLocale("en");
  expect(emptySelectionHint()?.textContent?.trim()).toBe(propsPanelText.en.emptyHint);

  undoButton().click();
  await settle();
  expect(canvas.getObjects().length).toBeGreaterThan(0);
  expect(emptySelectionHint()).toBeNull();
  canvas.discardActiveObject();
  await settle();
  expect(emptySelectionHint()).toBeNull();

  redoButton().click();
  await vi.waitFor(() => expect(canvas.getObjects()).toHaveLength(0));
  await settle();
  expect(emptySelectionHint()?.textContent?.trim()).toBe(propsPanelText.en.emptyHint);

  await replaceFromLibrary("Content replace");
  expect(canvas.getObjects().length).toBeGreaterThan(0);
  expect(emptySelectionHint()).toBeNull();
  canvas.discardActiveObject();
  await settle();
  expect(emptySelectionHint()).toBeNull();

  await replaceFromLibrary("Blank replace");
  expect(canvas.getObjects()).toHaveLength(0);
  expect(emptySelectionHint()?.textContent?.trim()).toBe(propsPanelText.en.emptyHint);
  await changeLocale("zh_cn");
  expect(emptySelectionHint()?.textContent?.trim()).toBe(propsPanelText.zh_cn.emptyHint);
});
