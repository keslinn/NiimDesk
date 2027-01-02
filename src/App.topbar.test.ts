// @vitest-environment happy-dom
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { flushSync, mount, tick, unmount } from "svelte";
import { get } from "svelte/store";
import { Capacitor } from "@capacitor/core";
import * as printer from "./printer";
import App from "./App.svelte";
import { configureFabric } from "./defaults";
import { CustomCanvas } from "./fabric-object/custom_canvas";
import { TextboxExt } from "./fabric-object/textbox-ext";
import { ExportedLabelTemplateSchema } from "./types";
import { LocalStoragePersistence } from "./utils/persistence";
import {
  availableTransports,
  connectionError,
  connectionFailure,
  connectionState,
  connectionType,
  firmwareUpdate,
  clearFirmwareUpdate,
  heartbeat,
  nativeHost,
  printerName,
} from "./printer";
import { topbarText, type TopbarLabels } from "./locale/topbar";
import { browserWarningText } from "./locale/browser_warning";
import { aboutText } from "./locale/about";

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

const topbar = () => document.querySelector<HTMLElement>(".topbar")!;
const menuButton = (text: string) =>
  [...document.querySelectorAll<HTMLButtonElement>(".topbar .menu-btn")]
    .find(button => button.textContent.trim() === text);
const menuButtonStartingWith = (text: string) =>
  [...document.querySelectorAll<HTMLButtonElement>(".topbar .menu-btn")]
    .find(button => button.textContent.trim().startsWith(text));
const expectOutline = (button: HTMLButtonElement) => {
  const icon = button.querySelector<SVGSVGElement>("svg")!;
  expect(icon).toBeTruthy();
  expect(icon.getAttribute("viewBox")).toBe("0 0 24 24");
  expect(icon.getAttribute("width")).toBe("18");
  expect(icon.getAttribute("height")).toBe("18");
  expect(icon.getAttribute("fill")).toBe("none");
  expect(icon.getAttribute("stroke")).toBe("currentColor");
  expect(icon.getAttribute("stroke-width")).toBe("2");
  expect(icon.getAttribute("stroke-linecap")).toBe("round");
  expect(icon.getAttribute("stroke-linejoin")).toBe("round");
  expect(icon.getAttribute("aria-hidden")).toBe("true");
  return icon;
};
const expectDocumentIcons = (labels: TopbarLabels) => {
  for (const [label, name] of [[labels.newLabel, "new"], [labels.library, "library"], [labels.save, "save"]]) {
    expect(expectOutline(menuButton(label)!).dataset.hugeicon).toBe(name);
  }
};
const expectDatabaseIcon = (button: HTMLButtonElement) => {
  const icon = expectOutline(button);
  expect(icon.dataset.hugeicon).toBe("database");
  expect(icon.querySelector("ellipse")).toBeTruthy();
  expect(icon.querySelector("path")).toBeTruthy();
};
const undoButton = () => document.querySelector<HTMLButtonElement>(".undo-cluster .icon-btn:first-child")!;
const redoButton = () => document.querySelector<HTMLButtonElement>(".undo-cluster .icon-btn:last-child")!;
const moreTrigger = () => document.querySelector<HTMLButtonElement>(".topbar .menu-btn.more")!;
const moreMenu = () => document.querySelector<HTMLElement>(".document-menu");
const moreItems = () => [...document.querySelectorAll<HTMLButtonElement>(".document-menu [role=\"menuitem\"]")];
const aboutItem = () => document.querySelector<HTMLButtonElement>('.document-menu [data-more="about"]')!;
const languageTrigger = () => document.querySelector<HTMLButtonElement>(".topbar-menu > .locale-trigger")!;
const expectMenuOrder = () => {
  expect([...moreMenu()!.children].map(el => el.getAttribute("data-more") ?? el.getAttribute("role")))
    .toEqual(["clear", "separator", "about"]);
  expect(moreMenu()!.querySelectorAll(".menu-sep")).toHaveLength(1);
};
const moreItem = (text: string) =>
  moreItems().find(button => button.textContent?.trim() === text)!;
function setIdentity(model?: string, serial?: string) {
  printer.printerMeta.set(model ? {
    model, id: [1], dpi: 203, printDirection: "top", paperTypes: [1],
    densityMin: 1, densityMax: 5, densityDefault: 3,
  } : undefined);
  printer.printerInfo.set(serial === undefined ? undefined : {
    serial, settings: { connectionSound: false, powerSound: false, autoShutdownTime: 1 },
  });
}

const printerMenu = () => document.querySelector<HTMLElement>(".printer-menu");
const menuItems = () => [...printerMenu()!.querySelectorAll<HTMLButtonElement>('[role="menuitem"]')];
const connectionButton = () => document.querySelector<HTMLButtonElement>(".chip")!;
const detailsButton = () => document.querySelector<HTMLButtonElement>(".connection-details");
function diagnosticText() {
  expect(connectionButton().title).toBe("");
  expect(detailsButton()).toBeTruthy();
  flushSync(() => detailsButton()!.click());
  const detail = document.querySelector("#connection-message")!.textContent;
  flushSync(() => document.querySelector<HTMLButtonElement>(".connection-dialog .dialog-close")!.click());
  return detail;
}
const printButton = () => document.querySelector<HTMLButtonElement>(".btn-print")!;
const connectionDescription = () => document.querySelector("#connection-state")?.textContent?.replace(/\s+/g, " ").trim() ?? "";
const chipTitle = () =>
  document.querySelector(".doc-chip .doc-name")!.textContent!.replace(/\s+/g, " ").trim();
const chipDims = () => document.querySelector(".status .doc-chip")!.textContent!.replace(/\s+/g, " ").trim();

async function openMore() {
  const trigger = moreTrigger();
  if (trigger.getAttribute("aria-expanded") !== "true") {
    trigger.click();
    await settle();
  }
  return trigger;
}

async function openLanguageOptions() {
  const language = languageTrigger();
  if (language.getAttribute("aria-expanded") !== "true") {
    language.click();
    await settle();
  }
  return language;
}

async function changeLocale(value: "zh_cn" | "en") {
  await openLanguageOptions();
  document.querySelector<HTMLButtonElement>(`[data-language-option="${value}"]`)!.click();
  await settle();
}

const target = (title: string, options: { csv?: boolean; missingFont?: boolean } = {}) =>
  ExportedLabelTemplateSchema.parse({
    title,
    label: { size: { width: 320, height: 168 }, dpmm: 8, printDirection: "left" },
    ...(options.csv ? { csv: { data: "name,sku\nA,1\nB,2" } } : {}),
    canvas: {
      version: "7.4.0",
      objects: [{
        type: "Textbox",
        text: "Topbar sample",
        width: 160,
        ...(options.missingFont ? { fontFamily: "Missing Topbar Face" } : {}),
      }],
    },
  });

async function loadFromLibrary(template: ReturnType<typeof target>, locale: "zh_cn" | "en") {
  localStorage.setItem("locale", locale);
  expect(LocalStoragePersistence.saveLabels([template])).toEqual({ zodErrors: [], otherErrors: [] });
  await mountApp();
  const library = menuButton(topbarText[locale].library);
  expect(library).toBeTruthy();
  library!.click();
  await settle();
  const thumb = document.querySelector<HTMLButtonElement>(".thumb");
  expect(thumb).toBeTruthy();
  thumb!.click();
  await settle();
}

beforeEach(async () => {
  localStorage.clear();
  configureFabric();
  connectionState.set("disconnected");
  connectionError.set("");
  connectionType.set("bluetooth");
  nativeHost.set(false);
  printerName.set("");
  setIdentity();
  firmwareUpdate.set(undefined);
  heartbeat.set(undefined);
  availableTransports.set({ webBluetooth: false, webSerial: false, capacitorBle: false });
  Object.defineProperty(document, "fonts", {
    configurable: true,
    value: { load: async () => [], check: () => true },
  });
  // Mount the real editor without drawing pixels.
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
  vi.restoreAllMocks();
  printer.printState.set("idle");
  Reflect.deleteProperty(document, "fonts");
  connectionState.set("disconnected");
  connectionError.set("");
  printerName.set("");
  setIdentity();
  firmwareUpdate.set(undefined);
  nativeHost.set(false);
  heartbeat.set(undefined);
  availableTransports.set({ webBluetooth: false, webSerial: false, capacitorBle: false });
  connectionType.set("bluetooth");
  Reflect.deleteProperty(window, "isSecureContext");
});

describe("editor topbar language", () => {
  it("renders the complete Simplified Chinese topbar with the grouped More menu", async () => {
    await mountApp();
    const labels = topbarText.zh_cn;

    expectDocumentIcons(labels);
    expect(menuButton(labels.newLabel)?.title).toBe(labels.newLabelTitle);
    expect(menuButton(labels.clearCanvas)).toBeUndefined();
    // Font management has a dedicated launcher in the former Layers position.
    expect(menuButton(labels.fontsManager)).toBeTruthy();
    expect(moreMenu()).toBeNull();
    const trigger = moreTrigger();
    expect(trigger.getAttribute("aria-haspopup")).toBe("menu");
    expect(trigger.getAttribute("aria-expanded")).toBe("false");
    expect(trigger.textContent?.trim()).toBe(labels.more);
    expect(trigger.querySelector<SVGSVGElement>('svg[data-hugeicon="more"]')?.getAttribute("width")).toBe("18");
    expect(trigger.querySelector<SVGSVGElement>('svg[data-hugeicon="more"]')?.getAttribute("height")).toBe("18");
    expect(trigger.querySelector<SVGSVGElement>('svg[data-hugeicon="down"]')?.getAttribute("width")).toBe("14");
    expect(trigger.querySelector<SVGSVGElement>('svg[data-hugeicon="down"]')?.getAttribute("height")).toBe("14");
    await openMore();
    expect(trigger.getAttribute("aria-expanded")).toBe("true");
    expect(moreMenu()?.getAttribute("role")).toBe("menu");
    expect(moreMenu()?.getAttribute("aria-label")).toBe(labels.more);
    expect(moreItems().map(item => item.textContent?.trim())).toEqual([
      labels.clearCanvas,
      aboutText.zh_cn.menuLabel,
    ]);
    expectMenuOrder();
    for (const [index, icon] of [["clear", "delete"], ["about", "about"]] as const) {
      const item = document.querySelector<HTMLButtonElement>(`.document-menu [data-more="${index}"]`)!;
      const svg = item.querySelector<SVGSVGElement>("svg")!;
      expect(svg.dataset.hugeicon, index).toBe(icon);
      expect(svg.getAttribute("width")).toBe("18");
      expect(svg.getAttribute("height")).toBe("18");
      expect(svg.getAttribute("aria-hidden")).toBe("true");
    }
    expect(document.querySelector('[data-more="language"]')).toBeNull();
    const about = aboutItem();
    expect(about.textContent?.trim()).toBe("关于 NiimDesk");
    expect(about.getAttribute("aria-label")).toBe("关于 NiimDesk");
    const aboutIcon = expectOutline(about);
    expect(aboutIcon.dataset.hugeicon).toBe("about");
    expect(document.querySelector(".topbar-menu > .about-entry")).toBeNull();

    const menuButtons = [...topbar().querySelectorAll<HTMLButtonElement>(".topbar-menu > .menu-btn")];
    const language = languageTrigger();
    expect(menuButtons.slice(4)).toEqual([menuButton(labels.fontsManager)!, trigger, language]);
    expect(trigger.nextElementSibling?.classList.contains("locale-sep")).toBe(true);
    expect(trigger.nextElementSibling?.getAttribute("aria-hidden")).toBe("true");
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
    expect(document.querySelector("footer.status .locale-trigger")).toBeNull();
    expect(document.querySelector(".footer-language")).toBeNull();
    expect(document.querySelector('[data-more="fonts"], [data-more="restore-hidden"]')).toBeNull();
    expect(document.activeElement).toBe(moreItem(labels.clearCanvas));
    expect(moreItem(labels.clearCanvas)?.title).toBe(labels.clearCanvasTitle);
    expect(document.querySelector('[data-more="clear"]')?.classList.contains("danger")).toBe(true);
    window.dispatchEvent(new KeyboardEvent("keydown", { key: "Escape" }));
    await settle();
    expect(moreMenu()).toBeNull();
    expect(document.activeElement).toBe(trigger);
    expect(menuButton(labels.library)).toBeTruthy();
    expect(menuButton(labels.data)).toBeTruthy();
    expectDatabaseIcon(menuButton(labels.data)!);
    expect(menuButton("图层")).toBeUndefined();
    // The old dedicated topbar entries are gone rather than hidden.
    expect(document.querySelector(".topbar .shortcuts-btn")).toBeNull();
    expect(document.querySelector(".topbar select.locale-select")).toBeNull();
    expect(document.querySelectorAll(".topbar [aria-haspopup=\"dialog\"]")).toHaveLength(0);
    expect(about.tagName).toBe("BUTTON");
    expect(about.getAttribute("type")).toBe("button");
    expect(about.getAttribute("role")).toBe("menuitem");
    // The retired bottom-left rail entries must not remain as hidden duplicates.
    expect(document.querySelector(".rail .aux")).toBeNull();
    expect(document.querySelector(".rail [data-aux]")).toBeNull();
    expect(document.querySelector(".rail .language-menu")).toBeNull();

    expect(undoButton().title).toBe(labels.undo);
    expect(undoButton().getAttribute("aria-label")).toBe(labels.undo);
    expect(redoButton().title).toBe(labels.redo);
    expect(redoButton().getAttribute("aria-label")).toBe(labels.redo);

    // A fresh document has an app-generated title and a localized unit; no
    // stored user title is rewritten.
    expect(chipTitle()).toBe(labels.untitled);
    expect(chipDims()).toContain(labels.millimetres);
    expect(chipDims()).toContain("自动 · 未连接");

    expect(document.querySelector(".device-info")).toBeNull();
    expect(connectionButton().hasAttribute("aria-haspopup")).toBe(false);
    expect(connectionButton().textContent?.trim()).toBe(labels.noSupportedPort);
    expect(connectionButton().title).toBe(labels.noTransportTitle);
    expect(printButton().textContent?.trim()).toBe(labels.print);
    expect(document.documentElement.lang).toBe("zh-CN");
  });

  it("switches every topbar label and accessible name to English live", async () => {
    await mountApp();
    const zh = topbarText.zh_cn;
    const en = topbarText.en;

    await changeLocale("en");

    expectDocumentIcons(en);
    expect(menuButton(en.newLabel)?.title).toBe(en.newLabelTitle);
    expect(menuButton(en.clearCanvas)).toBeUndefined();
    expect(menuButton(en.fontsManager)).toBeTruthy();
    const language = languageTrigger();
    expect(language.textContent?.trim()).toBe("English");
    expect(language.getAttribute("aria-label")).toBe("Language · English");
    expect(moreTrigger().textContent?.trim()).toBe(en.more);
    expect(moreTrigger().querySelector<SVGSVGElement>('svg[data-hugeicon="more"]')?.getAttribute("width")).toBe("18");
    expect(moreTrigger().querySelector<SVGSVGElement>('svg[data-hugeicon="down"]')?.getAttribute("width")).toBe("14");
    await openMore();
    expect(moreItems().map(item => item.textContent?.trim())).toEqual([
      en.clearCanvas,
      aboutText.en.menuLabel,
    ]);
    expectMenuOrder();
    expect(document.querySelector('[data-more="language"]')).toBeNull();
    const about = aboutItem();
    expect(about.textContent?.trim()).toBe("About NiimDesk");
    expect(about.getAttribute("aria-label")).toBe("About NiimDesk");
    expect(expectOutline(about).dataset.hugeicon).toBe("about");
    expect(moreItem(en.clearCanvas)?.title).toBe(en.clearCanvasTitle);
    expect(document.activeElement).toBe(moreItem(en.clearCanvas));
    window.dispatchEvent(new KeyboardEvent("keydown", { key: "Escape" }));
    await settle();
    expect(document.activeElement).toBe(moreTrigger());
    expect(menuButton(en.library)).toBeTruthy();
    expect(menuButton(en.data)).toBeTruthy();
    expect(menuButton("Layers")).toBeUndefined();
    expect(undoButton().title).toBe(en.undo);
    expect(undoButton().getAttribute("aria-label")).toBe(en.undo);
    expect(redoButton().title).toBe(en.redo);
    expect(redoButton().getAttribute("aria-label")).toBe(en.redo);
    expect(chipTitle()).toBe(en.untitled);
    expect(chipDims()).toContain(en.millimetres);
    expect(document.querySelector(".device-info")).toBeNull();
    expect(printButton().textContent?.trim()).toBe(en.print);

    // The switch is presentation only; both language packs are reachable.
    expect(menuButton(zh.newLabel)).toBeUndefined();
    await changeLocale("zh_cn");
    expect(menuButton(zh.newLabel)).toBeTruthy();
  });

  it("puts Font management in the fifth slot while retaining the stacking outline", async () => {
    await mountApp();
    for (const locale of ["zh_cn", "en"] as const) {
      if (locale === "en") await changeLocale(locale);
      const labels = topbarText[locale];
      await openMore();
      const entries = [
        ['clear', "delete", "18"],
        ['about', "about", "18"],
      ] as const;
      for (const [key, icon, size] of entries) {
        const svg = document.querySelector<SVGSVGElement>(`.document-menu [data-more="${key}"] svg`)!;
        expect(svg.dataset.hugeicon, key).toBe(icon);
        expect(svg.getAttribute("width"), key).toBe(size);
        expect(svg.getAttribute("height"), key).toBe(size);
        expect(svg.getAttribute("aria-hidden"), key).toBe("true");
      }
      expect(document.querySelector('[data-more="language"]')).toBeNull();
      const about = aboutItem();
      expect(about.textContent?.trim()).toBe(locale === "en" ? "About NiimDesk" : "关于 NiimDesk");
      expect(about.getAttribute("aria-label")).toBe(locale === "en" ? "About NiimDesk" : "关于 NiimDesk");
      expect(expectOutline(about).dataset.hugeicon).toBe("about");
      expect(document.querySelector('[data-more="fonts"], .layers')).toBeNull();
      window.dispatchEvent(new KeyboardEvent("keydown", { key: "Escape" }));
      await settle();
      const fonts = menuButton(labels.fontsManager)!;
      const menuButtons = [...topbar().querySelectorAll<HTMLButtonElement>(".topbar-menu > .menu-btn")];
      expect(menuButtons[4]).toBe(fonts);
      expect(menuButtons[5]).toBe(moreTrigger());
      expect(menuButtons[6]).toBe(languageTrigger());
      expect(expectOutline(fonts).dataset.hugeicon).toBe("font");
      const stacking = document.querySelector<SVGSVGElement>('[data-edit="layer"] svg')!;
      expect(stacking.dataset.hugeicon).toBe("layer");
      expect(stacking.getAttribute("width")).toBe("20");
    }
  });

  it("keeps a stored title that is literally Untitled and localizes dynamic counts", async () => {
    await loadFromLibrary(target("Untitled", { csv: true, missingFont: true }), "zh_cn");

    expect(chipTitle()).toBe("Untitled");
    const zhData = menuButtonStartingWith(topbarText.zh_cn.data)!;
    expect(zhData.textContent?.trim()).toBe(topbarText.zh_cn.dataCount(2));
    expectDatabaseIcon(zhData);
    const zhFonts = document.querySelector<HTMLButtonElement>(".topbar-menu > .fonts-entry")!;
    expect(zhFonts.classList.contains("warning")).toBe(true);
    expect(zhFonts.querySelector(".font-count")?.textContent).toBe("1");
    expect(zhFonts.title).toBe(topbarText.zh_cn.fontsManagerMissing(1));
    expect(zhFonts.getAttribute("aria-label")).toBe(zhFonts.title);
    expect(expectOutline(zhFonts).dataset.hugeicon).toBe("font");
    expect(moreTrigger().classList.contains("warning")).toBe(false);
    await openMore();
    expect(document.querySelector('[data-more="fonts"]')).toBeNull();
    window.dispatchEvent(new KeyboardEvent("keydown", { key: "Escape" }));
    await settle();

    await changeLocale("en");
    // The user's own spelling of the title is not the app placeholder and is
    // not translated, even when it matches the English default word.
    expect(chipTitle()).toBe("Untitled");
    const enData = menuButtonStartingWith(topbarText.en.data)!;
    expect(enData.textContent?.trim()).toBe(topbarText.en.dataCount(2));
    expectDatabaseIcon(enData);
    const enFonts = document.querySelector<HTMLButtonElement>(".topbar-menu > .fonts-entry")!;
    expect(enFonts.classList.contains("warning")).toBe(true);
    expect(enFonts.querySelector(".font-count")?.textContent).toBe("1");
    expect(enFonts.title).toBe(topbarText.en.fontsManagerMissing(1));
    expect(enFonts.getAttribute("aria-label")).toBe(enFonts.title);
    expect(expectOutline(enFonts).dataset.hugeicon).toBe("font");
    expect(moreTrigger().classList.contains("warning")).toBe(false);
    await openMore();
    expect(document.querySelector('[data-more="fonts"]')).toBeNull();
    window.dispatchEvent(new KeyboardEvent("keydown", { key: "Escape" }));
    await settle();
  });

  it("only disconnects on an explicit command and keeps the menu read-only", async () => {
    const disconnect = vi.spyOn(printer, "disconnect").mockResolvedValue(undefined);
    const read = vi.spyOn(printer, "readDeviceSettings").mockResolvedValue(true);
    await mountApp();
    availableTransports.set({ webBluetooth: false, webSerial: true, capacitorBle: false });
    connectionType.set("serial");
    await settle();
    expect(document.querySelector(".transport-switch")).toBeNull();
    expect(connectionButton().title).toBe("");
    connectionState.set("connected");
    printerName.set("Serial (VID:3513 PID:2)");
    setIdentity("D110", "00123456");
    await settle();
    const chip = connectionButton();
    chip.click();
    await settle();
    expect(printerMenu()?.textContent).toContain("USB 已连接");
    expect(printerMenu()?.querySelector("strong")?.textContent).toBe("D110-00123456");
    expect(chip.querySelector(".printer-name")?.textContent).toBe("D110-00123456");
    expect(printerMenu()?.textContent).not.toContain("%");
    expect(document.activeElement).toBe(menuItems()[0]);
    heartbeat.set({ batteryPercents: 0 } as never);
    await settle();
    expect(printerMenu()?.textContent).toContain("电量 0%");
    chip.click();
    await settle();
    expect(printerMenu()).toBeNull();
    expect(read).not.toHaveBeenCalled();
    expect(disconnect).not.toHaveBeenCalled();

    await changeLocale("en");
    chip.dispatchEvent(new KeyboardEvent("keydown", { key: "ArrowUp", bubbles: true }));
    await settle();
    const [settings, end] = menuItems();
    expect(document.activeElement).toBe(end);
    expect(settings.textContent).toBe("Printer info and settings");
    expect(end.textContent).toBe("Disconnect");
    expect(printerMenu()?.textContent).toContain("Connected via USB");
    end.dispatchEvent(new KeyboardEvent("keydown", { key: "ArrowDown", bubbles: true }));
    expect(document.activeElement).toBe(settings);
    settings.dispatchEvent(new KeyboardEvent("keydown", { key: "Escape", bubbles: true }));
    await settle();
    expect(document.activeElement).toBe(chip);
    expect(disconnect).not.toHaveBeenCalled();
    chip.click();
    await settle();
    const action = menuItems()[1];
    action.click();
    action.click();
    await settle();
    expect(disconnect).toHaveBeenCalledTimes(1);
    expect(printerMenu()).toBeNull();
  });

  it("retires stale actions and the settings window on session loss and waits for a usable trigger", async () => {
    const disconnect = vi.spyOn(printer, "disconnect").mockResolvedValue(undefined);
    vi.spyOn(printer, "readDeviceSettings").mockResolvedValue(true);
    await mountApp();
    availableTransports.set({ webBluetooth: true, webSerial: true, capacitorBle: false });
    connectionState.set("connected");
    printerName.set("B21");
    setIdentity("B21");
    await settle();
    const chip = connectionButton();
    chip.click();
    await settle();
    expect(printerMenu()?.textContent).toContain("蓝牙 已连接");
    const stale = menuItems()[1];
    printer.connectionSessionRevision.update(n => n + 1);
    stale.click();
    await settle();
    expect(printerMenu()).toBeNull();
    expect(document.activeElement).toBe(chip);
    connectionType.set("capacitor-ble");
    chip.click();
    await settle();
    expect(printerMenu()?.textContent).toContain("原生蓝牙 已连接");
    menuItems()[0].click();
    await settle();
    expect(document.querySelector(".dialog-close")).toBeTruthy();
    connectionState.set("disconnecting");
    await settle();
    expect(chip.disabled).toBe(true);
    expect(document.querySelector(".dialog-close")).toBeNull();
    connectionState.set("disconnected");
    await settle();
    expect(document.activeElement).toBe(chip);
    expect(chip.textContent).not.toContain("B21");
    expect(disconnect).not.toHaveBeenCalled();
  });

  it("prevents device actions during printing, including an already rendered command", async () => {
    const disconnect = vi.spyOn(printer, "disconnect").mockResolvedValue(undefined);
    await mountApp();
    connectionState.set("connected");
    await settle();
    connectionButton().click();
    await settle();
    const action = menuItems()[1];
    printer.printState.set("sending");
    action.click();
    await settle();
    expect(printerMenu()).toBeNull();
    expect(connectionButton().disabled).toBe(true);
    expect(disconnect).not.toHaveBeenCalled();
  });

  it("updates both names and their titles from the current printer, even with incomplete replies", async () => {
    await mountApp();
    connectionState.set("connected");
    printerName.set("NIIMBOT transport");
    await settle();
    connectionButton().click();
    await settle();
    const check = (name: string) => {
      for (const selector of [".chip .printer-name", "#printer-summary strong"]) {
        const el = document.querySelector<HTMLElement>(selector);
        expect(el?.textContent).toBe(name);
        expect(el?.title).toBe(name);
      }
    };
    check("已连接打印机");
    setIdentity(" M2_H ", " 001234567890123456789\0\0");
    await settle();
    check("M2_H-001234567890123456789");
    setIdentity("M2_H", "-1");
    await settle();
    check("M2_H");
    setIdentity(undefined, "00001234");
    await settle();
    check("00001234");
    setIdentity(" ", "  ");
    await settle();
    check("已连接打印机");
    await changeLocale("en");
    expect(connectionButton().textContent?.trim()).toBe("Connected printer");
  });

  it("localizes device, transport and connection states while keeping the printer identity and diagnostic", async () => {
    await mountApp();
    availableTransports.set({ webBluetooth: true, webSerial: true, capacitorBle: false });
    connectionState.set("disconnected");
    await settle();

    const check = (locale: "zh_cn" | "en") => {
      const labels = topbarText[locale];
      const group = document.querySelector<HTMLElement>(".transport-switch")!;
      expect(group.getAttribute("aria-label")).toBe(labels.connectionType);
      const [bluetooth, serial] = [...group.querySelectorAll<HTMLButtonElement>("button")];
      expect(bluetooth.textContent?.trim()).toBe(labels.bluetooth);
      expect(bluetooth.title).toBe(labels.bluetoothTitle);
      expect(serial.textContent?.trim()).toBe(labels.serial);
      expect(serial.title).toBe(labels.serialTitle);
      expect(connectionButton().hasAttribute("aria-haspopup")).toBe(false);
      expect(connectionButton().textContent?.trim()).toBe(labels.connectVia(
        get(connectionType) === "serial" ? labels.serial : get(connectionType) === "capacitor-ble" ? labels.nativeBluetooth : labels.bluetoothTitle,
      ));
      expect(connectionButton().title).toBe("");
    };

    check("zh_cn");
    connectionType.set("serial");
    await settle();
    expect(connectionButton().title).toBe("");
    connectionType.set("bluetooth");
    await settle();

    connectionState.set("connecting");
    await settle();
    expect(connectionButton().textContent?.trim()).toBe(topbarText.zh_cn.connecting);
    expect(connectionButton().title).toBe("");

    connectionState.set("disconnecting");
    await settle();
    expect(connectionButton().textContent?.trim()).toBe(topbarText.zh_cn.disconnecting);

    const diagnostic = "NotFoundError: No compatible port selected";
    connectionState.set("error");
    connectionError.set(diagnostic);
    await settle();
    expect(connectionButton().textContent?.trim()).toBe(topbarText.zh_cn.connectionErrorRetry);
    // Raw causes remain accessible on demand in either locale.
    expect(diagnosticText()).toBe(topbarText.zh_cn.connectionFailed(diagnostic));

    connectionState.set("disconnected");
    await settle();
    expect(connectionButton().textContent?.trim()).toBe(topbarText.zh_cn.connectFailedRetry);
    expect(diagnosticText()).toBe(topbarText.zh_cn.connectionFailed(diagnostic));

    connectionError.set("");
    connectionState.set("connected");
    printerName.set("NIIMBOT 测试 D110");
    setIdentity("D110", "00001234");
    heartbeat.set({ batteryPercents: 87 } as never);
    await settle();
    expect(connectionButton().textContent).toContain("D110-00001234");
    expect(connectionButton().textContent).toContain("87%");
    expect(connectionButton().title).toBe(topbarText.zh_cn.printerMenu);
    expect(connectionButton().disabled).toBe(false);
    expect(connectionButton().getAttribute("aria-expanded")).toBe("false");

    await changeLocale("en");
    expect(connectionButton().getAttribute("aria-haspopup")).toBe("menu");
    expect(connectionButton().title).toBe(topbarText.en.printerMenu);
    expect(connectionButton().textContent).toContain("D110-00001234");

    connectionError.set("");
    connectionState.set("disconnected");
    await settle();
    check("en");

    connectionError.set(diagnostic);
    connectionState.set("error");
    await settle();
    expect(connectionButton().textContent?.trim()).toBe(topbarText.en.connectionErrorRetry);
    expect(diagnosticText()).toBe(topbarText.en.connectionFailed(diagnostic));
  });

  it("offers the native Bluetooth transport on a plugin-capable host and keeps the connection description", async () => {
    vi.spyOn(Capacitor, "getPlatform").mockReturnValue("android");
    vi.spyOn(Capacitor, "isPluginAvailable").mockReturnValue(true);
    await mountApp();

    const zh = topbarText.zh_cn;
    expect(connectionButton().disabled).toBe(false);
    expect(connectionButton().textContent?.trim()).toBe(zh.connectVia(zh.nativeBluetooth));
    expect(connectionButton().title).toBe("");
    expect(document.querySelector(".transport-switch")).toBeNull();
    expect([...document.querySelectorAll<HTMLElement>(".browser-warning")]
      .some(warning => warning.textContent?.includes("此浏览器不支持"))).toBe(false);
    expect(connectionDescription()).toContain("打印机未连接");

    connectionState.set("connected");
    printerName.set("NIIMBOT 原生测试");
    setIdentity("B21", "ABCD1234");
    await settle();
    expect(connectionButton().textContent).toContain("B21-ABCD1234");
    expect(connectionDescription()).toContain("打印机已连接");

    await changeLocale("en");
    expect(connectionDescription()).toContain("PRINTER CONNECTED");
    connectionState.set("disconnected");
    printerName.set("");
    await settle();
    expect(connectionButton().title).toBe("");
    expect(connectionDescription()).toContain("NO PRINTER");
  });

  it("omits the shared connect button's operation tooltip in every normal initial transport state", async () => {
    await mountApp();
    nativeHost.set(true);
    availableTransports.set({ webBluetooth: true, webSerial: true, capacitorBle: true });
    connectionType.set("bluetooth");
    connectionState.set("disconnected");
    await settle();

    for (const locale of ["zh_cn", "en"] as const) {
      if (locale === "en") await changeLocale(locale);
      const labels = topbarText[locale];
      const group = document.querySelector<HTMLElement>(".transport-switch")!;
      const transportButtons = [...group.querySelectorAll<HTMLButtonElement>("button")];
      expect(transportButtons.map(button => button.title)).toEqual([
        labels.bluetoothTitle,
        labels.serialTitle,
        labels.nativeBluetoothTitle,
      ]);
      for (const type of ["bluetooth", "serial", "capacitor-ble"] as const) {
        connectionType.set(type);
        await settle();
        expect(connectionButton().disabled).toBe(false);
        expect(connectionButton().textContent?.trim()).toBe(labels.connectVia(
          type === "serial" ? labels.serial : type === "capacitor-ble" ? labels.nativeBluetooth : labels.bluetoothTitle,
        ));
        expect(connectionButton().title).toBe("");
        expect(connectionButton().title).not.toMatch(
          /115200|波特率|baud|精臣打印机端口|NIIMBOT printer port|通过蓝牙连接|Connect over Bluetooth|通过本机原生蓝牙连接|native Bluetooth/i,
        );
        expect(connectionButton().getAttribute("aria-describedby")).toBe("connection-state");
      }
    }
  });

  it("opens the transport menu by keyboard, restores focus and never connects on selection", async () => {
    await mountApp();
    const connect = vi.spyOn(printer, "connect");
    availableTransports.set({ webBluetooth: true, webSerial: true, capacitorBle: false });
    connectionType.set("serial");
    connectionState.set("disconnected");
    await settle();
    const trigger = topbar().querySelector<HTMLButtonElement>(".transport-trigger")!;
    const menu = topbar().querySelector<HTMLElement>(".transport-switch")!;
    const [ble, usb] = menu.querySelectorAll("button");
    const press = async (key: string) => {
      document.activeElement!.dispatchEvent(new KeyboardEvent("keydown", { key, bubbles: true }));
      await settle();
    };
    trigger.focus();
    expect(menu.hidden).toBe(true);
    await press("ArrowUp");
    expect(document.activeElement).toBe(usb);
    expect(usb.getAttribute("aria-checked")).toBe("true");
    await press("ArrowDown");
    expect(document.activeElement).toBe(ble);
    await press("Escape");
    expect(menu.hidden).toBe(true);
    expect(document.activeElement).toBe(trigger);
    expect(get(connectionType)).toBe("serial");
    await press("ArrowDown");
    expect(document.activeElement).toBe(ble);
    ble.click();
    await settle();
    expect(get(connectionType)).toBe("bluetooth");
    expect(document.activeElement).toBe(trigger);
    expect(menu.hidden).toBe(true);
    expect(connect).not.toHaveBeenCalled();
  });

  it("shows the native choice beside web Bluetooth without dropping the web default", async () => {
    await mountApp();
    nativeHost.set(true);
    availableTransports.set({ webBluetooth: true, webSerial: false, capacitorBle: true });
    connectionType.set("bluetooth");
    connectionState.set("disconnected");
    await settle();

    const group = document.querySelector<HTMLElement>(".transport-switch")!;
    const buttons = [...group.querySelectorAll<HTMLButtonElement>("button")];
    expect(buttons.map(button => button.textContent?.trim())).toEqual([
      topbarText.zh_cn.bluetooth,
      topbarText.zh_cn.nativeBluetooth,
    ]);
    expect(buttons[0].title).toBe(topbarText.zh_cn.bluetoothTitle);
    expect(buttons[1].title).toBe(topbarText.zh_cn.nativeBluetoothTitle);
    expect(connectionButton().title).toBe("");

    topbar().querySelector<HTMLButtonElement>(".transport-trigger")!.click();
    await settle();
    expect(group.hidden).toBe(false);
    buttons[1].click();
    await settle();
    expect(get(connectionType)).toBe("capacitor-ble");
    expect(connectionButton().title).toBe("");

    await changeLocale("en");
    expect(buttons[1].textContent?.trim()).toBe(topbarText.en.nativeBluetooth);
    expect(connectionButton().title).toBe("");
  });

  it("explains a native host without the Bluetooth plugin instead of blaming the browser", async () => {
    vi.spyOn(Capacitor, "getPlatform").mockReturnValue("android");
    vi.spyOn(Capacitor, "isPluginAvailable").mockReturnValue(false);
    await mountApp();

    const zh = topbarText.zh_cn;
    expect(connectionButton().disabled).toBe(true);
    expect(connectionButton().textContent?.trim()).toBe(zh.noSupportedPort);
    expect(connectionButton().title).toBe(zh.nativeNoTransportTitle);
    const transportWarning = [...document.querySelectorAll<HTMLElement>(".browser-warning")]
      .find(warning => warning.textContent?.includes("缺少可用的原生蓝牙组件"))!;
    expect(transportWarning).toBeTruthy();
    expect(transportWarning.textContent).not.toContain("此浏览器不支持");
    expect(transportWarning.querySelector("button")?.getAttribute("aria-label"))
      .toBe(browserWarningText.zh_cn.dismissNativeNoTransport);

    await changeLocale("en");
    expect(connectionButton().title).toBe(topbarText.en.nativeNoTransportTitle);
    expect([...document.querySelectorAll<HTMLElement>(".browser-warning")]
      .some(warning => warning.textContent?.includes("no usable native Bluetooth component"))).toBe(true);
  });

  it("keeps every topbar control and grouped More entry in the reachable tab order", async () => {
    await mountApp();
    availableTransports.set({ webBluetooth: true, webSerial: true, capacitorBle: false });
    await settle();

    const controls = [...topbar().querySelectorAll<HTMLElement>(
      ".topbar-menu button, .topbar-actions button",
    )].filter(control => !control.closest("[hidden]") && !(control as HTMLButtonElement).disabled);
    expect(controls.length).toBeGreaterThan(7);
    for (const control of controls) {
      expect(control.tabIndex).toBeGreaterThanOrEqual(0);
      control.focus();
      expect(document.activeElement).toBe(control);
    }

    const language = languageTrigger();
    language.focus();
    expect(document.activeElement).toBe(language);
    expect(language.getAttribute("aria-label")).toBe("语言 · 简体中文");

    const trigger = moreTrigger();
    trigger.focus();
    expect(document.activeElement).toBe(trigger);
    await openMore();
    const entries = moreItems();
    expect(entries.map(entry => entry.dataset.more)).toEqual(["clear", "about"]);
    for (const entry of entries) {
      expect(entry.tabIndex).toBe(-1);
      entry.focus();
      expect(document.activeElement).toBe(entry);
    }
    window.dispatchEvent(new KeyboardEvent("keydown", { key: "Escape" }));
    await settle();
    expect(document.activeElement).toBe(trigger);

    // The topbar language selector expands its own menu and is keyboard reachable.
    language.click();
    await settle();
    const options = [...document.querySelectorAll<HTMLButtonElement>('.language-menu [role="menuitemradio"]')];
    expect(options.map(option => option.dataset.languageOption)).toEqual(["zh_cn", "en"]);
    expect(document.activeElement).toBe(options[0]);
    options[1].click();
    await settle();
    expect(document.activeElement).toBe(language);
    expect(menuButton(topbarText.en.newLabel)).toBeTruthy();

    await openMore();
    expect(moreMenu()!.querySelector('[data-more="shortcuts"]')).toBeNull();
    expect(document.querySelector('[data-more="language"]')).toBeNull();
    expect(aboutItem()).toBeTruthy();
    window.dispatchEvent(new KeyboardEvent("keydown", { key: "Escape" }));
    await settle();
    expect(undoButton().getAttribute("aria-label")).toBe(topbarText.en.undo);
    expect(redoButton().getAttribute("aria-label")).toBe(topbarText.en.redo);
  });
});

describe("editor topbar connection failure language", () => {
  const showFailure = async (
    raw: string,
    failure: Parameters<typeof connectionFailure.set>[0],
  ) => {
    connectionError.set(raw);
    connectionFailure.set(failure);
    connectionState.set("error");
    await settle();
  };

  it("opens diagnostics only on demand, restores focus and clears them on the next attempt", async () => {
    await mountApp();
    await showFailure("Port denied", undefined);
    const button = detailsButton()!;
    expect(button.textContent).toBe("查看详情");
    expect(document.querySelector("#connection-message")).toBeNull();
    expect(connectionButton().title).toBe("");
    button.click();
    await settle();
    const close = document.querySelector<HTMLButtonElement>(".connection-dialog .dialog-close")!;
    expect(document.activeElement).toBe(close);
    expect(document.querySelector("#connection-message")?.textContent).toContain("Port denied");
    close.dispatchEvent(new KeyboardEvent("keydown", { key: "Escape", bubbles: true }));
    await settle();
    expect(document.activeElement).toBe(button);
    button.click();
    await settle();
    connectionError.set("");
    connectionState.set("connecting");
    await settle();
    expect(detailsButton()).toBeNull();
    expect(document.querySelector(".connection-dialog")).toBeNull();
    expect(connectionButton().title).toBe("");
  });

  it("localizes the app-controlled handshake reason while keeping its code", async () => {
    await mountApp();

    await showFailure(
      "打印机报告固件错误（握手码 90）。",
      { reason: { code: "handshake-firmware", handshakeCode: 90 } },
    );

    expect(connectionButton().textContent?.trim()).toBe(topbarText.zh_cn.connectionErrorRetry);
    const zhDetails = diagnosticText();
    expect(zhDetails).toBe(
      topbarText.zh_cn.connectionFailed(topbarText.zh_cn.connectionHandshakeFirmware(90)),
    );
    expect(zhDetails).toContain("90");

    await changeLocale("en");
    const enDetails = diagnosticText();
    expect(connectionButton().textContent?.trim()).toBe(topbarText.en.connectionErrorRetry);
    expect(enDetails).toBe(
      topbarText.en.connectionFailed(topbarText.en.connectionHandshakeFirmware(90)),
    );
    expect(enDetails).toMatch(/firmware/i);
    expect(enDetails).toContain("90");
    expect(enDetails).not.toContain("固件");

    await changeLocale("zh_cn");
    expect(diagnosticText()).toBe(zhDetails);

    await showFailure(
      "打印机返回未知握手码 17。",
      { reason: { code: "handshake-unknown", handshakeCode: 17 } },
    );
    expect(diagnosticText()).toContain("未知握手码 17");
    await changeLocale("en");
    expect(diagnosticText()).toContain("unknown handshake code 17");
  });

  it("localizes the active-connection advice in both directions", async () => {
    await mountApp();

    await showFailure(
      "This device already has an active connection. Disconnect it or choose another device, then try again.",
      { reason: { code: "bluetooth-active" } },
    );

    const zhDetails = diagnosticText();
    expect(zhDetails).toContain("断开");
    expect(zhDetails).toContain("其他设备");
    expect(zhDetails).not.toMatch(/active connection/i);

    await changeLocale("en");
    const enDetails = diagnosticText();
    expect(enDetails).toContain("active connection");
    expect(enDetails).toContain("Disconnect it");

    await changeLocale("zh_cn");
    expect(diagnosticText()).toBe(zhDetails);
  });

  it("keeps untagged vendor text verbatim even when it resembles an app reason", async () => {
    await mountApp();

    const vendor = "Firmware error: the printer reported firmware error (handshake code 90)";
    await showFailure(vendor, undefined);

    expect(diagnosticText()).toBe(topbarText.zh_cn.connectionFailed(vendor));
    await changeLocale("en");
    expect(diagnosticText()).toBe(topbarText.en.connectionFailed(vendor));
    expect(diagnosticText()).toContain(vendor);
  });

  it("localizes cleanup advice but keeps each raw cleanup diagnostic", async () => {
    await mountApp();

    await showFailure(
      "打印机报告固件错误（握手码 90）。; cleanup failed: gatt disconnect failed",
      {
        reason: { code: "handshake-firmware", handshakeCode: 90 },
        closeError: "gatt disconnect failed",
        resourceError: "port close failed",
      },
    );

    const zhDetails = diagnosticText();
    expect(zhDetails).toContain("固件");
    expect(zhDetails).toContain("90");
    expect(zhDetails).toContain("清理失败：gatt disconnect failed");
    expect(zhDetails).toContain("传输清理失败：port close failed");

    await changeLocale("en");
    const enDetails = diagnosticText();
    expect(enDetails).toContain("firmware error");
    expect(enDetails).toContain("handshake code 90");
    expect(enDetails).toContain("Cleanup failed: gatt disconnect failed");
    expect(enDetails).toContain("Transport cleanup failed: port close failed");
    expect(enDetails).not.toContain("清理失败");
  });

  it("clears the localized failure on success and allows a fresh failure", async () => {
    await mountApp();

    await showFailure(
      "打印机报告固件错误（握手码 90）。",
      { reason: { code: "handshake-firmware", handshakeCode: 90 } },
    );
    expect(diagnosticText()).toContain("固件");

    connectionError.set("");
    connectionFailure.set(undefined);
    connectionState.set("connected");
    printerName.set("NIIMBOT code 90 sample");
    setIdentity("B3S");
    await settle();
    expect(connectionButton().title).toBe(topbarText.zh_cn.printerMenu);
    expect(connectionButton().textContent).toContain("B3S");

    connectionState.set("disconnected");
    await showFailure(
      "This device already has an active connection. Disconnect it or choose another device, then try again.",
      { reason: { code: "bluetooth-active" } },
    );
    expect(diagnosticText()).toContain("断开");
  });
});

describe("editor topbar secure-context explanation", () => {
  const setSecureContext = (value: boolean) => {
    Object.defineProperty(window, "isSecureContext", { configurable: true, value });
  };

  it("explains an untrusted address instead of blaming the browser, in both languages", async () => {
    setSecureContext(false);
    await mountApp();

    const zh = topbarText.zh_cn;
    expect(connectionButton().disabled).toBe(true);
    expect(connectionButton().title).toBe("连接打印机需要受信任的 HTTPS 地址。");
    expect(connectionButton().title).not.toBe(zh.noTransportTitle);

    const warning = document.querySelector<HTMLElement>(".browser-warning")!;
    expect(warning.textContent).toContain(browserWarningText.zh_cn.insecureContext);
    expect(warning.querySelector("summary")?.textContent).toBe(browserWarningText.zh_cn.keepLabel);
    expect(warning.querySelector("details")?.open).toBe(false);
    expect([...warning.querySelectorAll("li")].map(li => li.textContent)).toEqual(browserWarningText.zh_cn.transferSteps);
    expect(warning.textContent).not.toContain("先保存或导出");
    expect(warning.textContent).not.toContain("共享");
    expect(warning.textContent).not.toContain("此浏览器不支持蓝牙或 USB 串口直连");
    expect(warning.textContent).not.toContain("换用支持 Web Bluetooth 或 Web Serial 的浏览器");
    expect(warning.querySelector("button")?.getAttribute("aria-label")).toBe(browserWarningText.zh_cn.dismissInsecureContext);

    await changeLocale("en");
    const en = topbarText.en;
    expect(connectionButton().title).toBe("Connecting a printer requires a trusted HTTPS address.");
    expect(connectionButton().title).not.toBe(en.noTransportTitle);
    expect(warning.textContent).toContain(browserWarningText.en.insecureContext);
    expect(warning.querySelector("summary")?.textContent).toBe(browserWarningText.en.keepLabel);
    expect(warning.querySelector("details")?.open).toBe(false);
    expect([...warning.querySelectorAll("li")].map(li => li.textContent)).toEqual(browserWarningText.en.transferSteps);
    expect(warning.textContent).not.toContain("save or export it before switching");
    expect(warning.textContent).not.toContain("shared");
    expect(warning.textContent).not.toContain("This browser supports neither");
    expect(warning.textContent).not.toContain("use a browser that supports");
    expect(warning.querySelector("button")?.getAttribute("aria-label")).toBe(browserWarningText.en.dismissInsecureContext);
  });

  it("keeps the existing unsupported-browser notice in a trusted context", async () => {
    setSecureContext(true);
    await mountApp();

    const zh = topbarText.zh_cn;
    expect(connectionButton().disabled).toBe(true);
    expect(connectionButton().title).toBe(zh.noTransportTitle);
    expect(document.querySelector<HTMLElement>(".browser-warning")?.textContent)
      .toContain("此浏览器不支持蓝牙或 USB 串口直连");
  });
});

describe("editor firmware update notice", () => {
  it("keeps a localized terminal result visible outside the closed device dialog", async () => {
    firmwareUpdate.set({ state: "succeeded", finalizing: true });
    await mountApp();
    // Do not claim the printer was disconnected while the close is running.
    expect(document.querySelector(".firmware-notice")).toBeNull();

    firmwareUpdate.update(update => update === undefined ? update : { ...update, finalizing: false });
    flushSync();
    await settle();
    const notice = document.querySelector<HTMLElement>(".firmware-notice")!;
    expect(notice.getAttribute("role")).toBe("status");
    expect(notice.textContent).toContain("固件更新完成");
    expect(notice.textContent).toContain("已断开");
    expect(notice.textContent).toContain("重新连接");

    await changeLocale("en");
    expect(notice.textContent).toContain("Firmware update completed");
    expect(notice.textContent).toContain("disconnected");

    firmwareUpdate.set({
      state: "failed",
      detail: "Firmware check error (maybe CRC does not match)",
    });
    flushSync();
    await settle();
    expect(notice.getAttribute("role")).toBe("alert");
    expect(notice.textContent).toContain("Firmware update failed");
    expect(notice.textContent).toContain("Firmware check error (maybe CRC does not match)");

    firmwareUpdate.set({ state: "interrupted", commit: "not-sent" });
    flushSync();
    await settle();
    expect(notice.getAttribute("role")).toBe("alert");
    expect(notice.textContent).toContain("interrupted before the final install command");

    // Once the install command was handed off, the app must not suggest a
    // blind rewrite: the command may already have been applied.
    firmwareUpdate.set({ state: "interrupted", commit: "unconfirmed" });
    flushSync();
    await settle();
    expect(notice.textContent).toContain("may already have applied it");
    expect(notice.textContent).toContain("firmware version");

    notice.querySelector<HTMLButtonElement>(".startup-dismiss")!.click();
    flushSync();
    await settle();
    expect(document.querySelector(".firmware-notice")).toBeNull();
    expect(get(firmwareUpdate)).toBeUndefined();

    clearFirmwareUpdate();
  });
});

describe("document shortcuts", () => {
  const nameButton = () => document.querySelector<HTMLButtonElement>(".doc-name")!;
  const draft = () => document.querySelector<HTMLInputElement>(".rename-dialog input")!;
  const inputName = (value: string) => {
    draft().value = value;
    draft().dispatchEvent(new Event("input", { bubbles: true }));
  };
  const press = async (key: string, isComposing = false) => {
    draft().dispatchEvent(new KeyboardEvent("keydown", { key, isComposing, bubbles: true, cancelable: true }));
    await settle();
  };
  const archives = () => Object.keys(localStorage).filter(key => key.startsWith("saved_label_"))
    .map(key => localStorage.getItem(key));

  const saveName = () => document.querySelector<HTMLInputElement>(".save-dialog input[type=text]")!;
  const clickSaveControl = async (selector: string) => {
    document.querySelector<HTMLButtonElement>(selector)!.click();
    await settle();
  };
  const shortcut = async (init: KeyboardEventInit) => {
    const event = new KeyboardEvent("keydown", { key: "s", cancelable: true, ...init });
    window.dispatchEvent(event);
    await settle();
    expect(event.defaultPrevented).toBe(true);
  };

  it("shares Save with Ctrl/Command+S and guards composition, held keys and other dialogs", async () => {
    await mountApp();
    const labels = topbarText.zh_cn;
    const save = menuButton(labels.save)!;
    expect(save.previousElementSibling).toBe(menuButton(labels.library));
    expect(save.nextElementSibling).toBe(menuButtonStartingWith(labels.data));
    await shortcut({ ctrlKey: true, repeat: true });
    await shortcut({ metaKey: true, isComposing: true });
    expect(saveName()).toBeNull();
    await clickSaveControl(".doc-name");
    await shortcut({ ctrlKey: true });
    expect(saveName()).toBeNull();
    await press("Escape");
    for (const modifier of [{ ctrlKey: true }, { metaKey: true }]) {
      await shortcut(modifier);
      expect(document.activeElement).toBe(saveName());
      await clickSaveControl(".save-dialog .submit");
      expect(document.querySelector(".save-dialog [role=alert]")?.textContent).toBe(labels.invalidName);
      await clickSaveControl(".save-dialog .dialog-close");
      expect(document.activeElement).toBe(save);
      expect(archives()).toHaveLength(0);
    }
  });

  it.each(["changed", "missing"])("severs only a verified %s legacy archive and keeps the CSV draft", async mode => {
    await loadFromLibrary(target("Original", { csv: true }), "en");
    const original = LocalStoragePersistence.loadLabels()[0];
    const notify = () => window.dispatchEvent(new StorageEvent("storage", { key: original.id }));
    notify();
    await settle();
    expect(document.querySelector(".dirty-status")).toBeNull();
    if (mode === "missing") localStorage.removeItem(original.id);
    else localStorage.setItem(original.id, original.storageRaw + " ");
    notify();
    await settle();
    expect(document.querySelector(".dirty-status")).toBeTruthy();
    expect(document.querySelector(".archive-warning")?.textContent).toContain("Save it as a new label");
    await shortcut({ ctrlKey: true });
    expect(saveName().value).toBe("Original");
    expect(document.querySelector(".save-dialog .copy")).toBeNull();
    await clickSaveControl(".save-dialog .submit");
    const fresh = LocalStoragePersistence.loadLabels().find(row => row.id !== original.id);
    expect(fresh?.csv).toEqual(original.csv);
    expect(localStorage.getItem(original.id)).toBe(mode === "missing" ? null : original.storageRaw + " ");
    expect(document.querySelector(".dirty-status")).toBeNull();
    expect(document.querySelector(".archive-warning")).toBeNull();
  });

  it("reports an intentional CSV omission separately from changes made while waiting", async () => {
    await loadFromLibrary(target("With CSV", { csv: true }), "zh_cn");
    await clickSaveControl(".save-button");
    await clickSaveControl(".save-dialog input[type=checkbox]");
    await clickSaveControl(".save-dialog .copy");
    const message = document.querySelector(".saved-notice")?.textContent;
    expect(message).toContain("已写入标签库 · With CSV");
    expect(message).not.toContain("后续修改");
    expect(LocalStoragePersistence.loadLabels().filter(row => !row.csv)).toHaveLength(1);
    expect(document.querySelector(".dirty-status")).toBeTruthy();
    expect(window.dispatchEvent(new Event("beforeunload", { cancelable: true }))).toBe(false);
  });

  it("retains the closed dialog's failed title and CSV choice until a successful copy", async () => {
    await loadFromLibrary(target("Original", { csv: true }), "en");
    const original = LocalStoragePersistence.loadLabels()[0];
    let release!: () => void;
    const wait = new Promise<void>(resolve => release = resolve);
    const replace = vi.spyOn(LocalStoragePersistence, "replaceLabel").mockImplementationOnce(async () => {
      await wait;
      return { status: "changed" };
    });
    const checkbox = () => document.querySelector<HTMLInputElement>(".save-dialog input[type=checkbox]")!;
    await clickSaveControl(".save-button");
    saveName().value = "Revision A";
    saveName().dispatchEvent(new Event("input", { bubbles: true }));
    checkbox().click();
    await settle();
    saveName().focus();
    saveName().dispatchEvent(new KeyboardEvent("keydown", { key: "Enter", bubbles: true }));
    await settle();
    await clickSaveControl(".replace-dialog .replace-secondary");
    expect(document.activeElement).toBe(saveName());
    await clickSaveControl(".save-dialog .submit");
    await clickSaveControl(".replace-dialog .replace-danger");
    expect(replace).toHaveBeenCalledOnce();
    await clickSaveControl(".save-dialog .dialog-close");
    release();
    await settle();
    expect(document.querySelector(".save-failure")?.textContent).toContain("Revision A");
    expect(chipTitle()).toBe("Original");
    await clickSaveControl(".save-failure button");
    expect(document.querySelector(".save-failure")).toBeNull();
    await shortcut({ ctrlKey: true });
    expect(saveName().value).toBe("Revision A");
    expect(checkbox().checked).toBe(false);
    expect(document.querySelector(".save-dialog [role=alert]")?.textContent).toBe(topbarText.en.staleArchive);
    await clickSaveControl(".save-dialog .copy");
    expect(document.querySelector(".save-failure")).toBeNull();
    expect(localStorage.getItem(original.id)).toBe(original.storageRaw);
    expect(LocalStoragePersistence.loadLabels().find(item => item.id !== original.id)?.title).toBe("Revision A");
    expect(document.querySelector(".dirty-status")).toBeTruthy();
  });

  it.each(["before copy failure", "after copy failure", "successfully after copy failure"])(
    "reopens the latest failed copy even when an older update completes %s",
    async order => {
      await loadFromLibrary(target("Original", { csv: true }), "en");
      const original = LocalStoragePersistence.loadLabels()[0];
      const checkbox = () => document.querySelector<HTMLInputElement>(".save-dialog input[type=checkbox]")!;
      const setName = (title: string) => {
        saveName().value = title;
        saveName().dispatchEvent(new Event("input", { bubbles: true }));
      };
      let release!: () => void;
      const wait = new Promise<void>(resolve => release = resolve);
      const replace = LocalStoragePersistence.replaceLabel.bind(LocalStoragePersistence);
      vi.spyOn(LocalStoragePersistence, "replaceLabel").mockImplementationOnce(async (...args) => {
        await wait;
        if (order === "successfully after copy failure") return replace(...args);
        return { status: "changed" };
      });
      await clickSaveControl(".save-button");
      setName("Proposed");
      checkbox().click();
      await clickSaveControl(".save-dialog .submit");
      await clickSaveControl(".replace-dialog .replace-danger");
      await clickSaveControl(".save-dialog .dialog-close");
      if (order === "before copy failure") {
        release();
        await settle();
      }
      await shortcut({ ctrlKey: true });
      setName("New copy request");
      if (!checkbox().checked) checkbox().click();
      const full = new DOMException("Full", "QuotaExceededError");
      vi.spyOn(LocalStoragePersistence, "saveLabels").mockReturnValueOnce({ zodErrors: [], otherErrors: [full] });
      const log = vi.spyOn(console, "error").mockImplementation(() => {});
      await clickSaveControl(".save-dialog .copy");
      expect(log).toHaveBeenCalledWith("Saving to the local library failed:", full);
      log.mockRestore();
      const message = () => document.querySelector(".save-dialog [role=alert]")?.textContent;
      const latest = message();
      expect(latest).toContain("nothing was saved");
      await clickSaveControl(".save-dialog .dialog-close");
      release();
      await settle();
      await shortcut({ metaKey: true });
      expect(saveName().value).toBe("New copy request");
      expect(checkbox().checked).toBe(true);
      expect(message()).toBe(latest);
      const raw = localStorage.getItem(original.id)!;
      if (order === "successfully after copy failure") expect(JSON.parse(raw).title).toBe("Proposed");
      else expect(raw).toBe(original.storageRaw);
      await clickSaveControl(".save-dialog .copy");
      expect(localStorage.getItem(original.id)).toBe(raw);
      const copy = LocalStoragePersistence.loadLabels().find(item => item.id !== original.id)!;
      expect(copy.title).toBe("New copy request");
      expect(copy.csv?.data).toBe(original.csv!.data);
      expect(document.querySelector(".dirty-status")).toBeNull();
      await clickSaveControl(".save-button");
      expect(message()).toBeUndefined();
    },
  );

  it("links the exact copy and refuses same-title stale bytes without clearing the draft", async () => {
    await loadFromLibrary(target("Twin"), "en");
    const original = LocalStoragePersistence.loadLabels()[0];
    await clickSaveControl(".save-button");
    await clickSaveControl(".save-dialog .copy");
    const copy = LocalStoragePersistence.loadLabels().find(label => label.id !== original.id)!;
    expect(copy.title).toBe(original.title);
    await clickSaveControl(".doc-name");
    inputName("Revised");
    await press("Enter");
    await shortcut({ metaKey: true });
    expect(saveName().value).toBe("Revised");
    await clickSaveControl(".save-dialog .submit");
    const prompt = document.querySelector(".replace-dialog")!;
    expect(prompt.textContent).toContain("Twin");
    expect(prompt.textContent).toContain("Revised");
    await clickSaveControl(".replace-dialog .replace-secondary");
    expect(localStorage.getItem(copy.id)).toBe(copy.storageRaw);
    await clickSaveControl(".save-dialog .submit");
    localStorage.setItem(copy.id, copy.storageRaw + " ");
    await clickSaveControl(".replace-dialog .replace-danger");
    expect(document.querySelector(".save-dialog [role=alert]")?.textContent).toBe(topbarText.en.staleArchive);
    expect(document.querySelector(".dirty-status")).toBeTruthy();
    expect(localStorage.getItem(copy.id)).toBe(copy.storageRaw + " ");
    expect(localStorage.getItem(original.id)).toBe(original.storageRaw);
    await clickSaveControl(".save-dialog .copy");
    expect(archives()).toHaveLength(3);
    expect(document.querySelector(".dirty-status")).toBeNull();
  });

  it("renames only this draft, validates the export limit, preserves the saved baseline and guards New", async () => {
    await loadFromLibrary(target("维修标签"), "zh_cn");
    const before = archives();
    expect(before).toHaveLength(1);
    nameButton().click();
    await settle();
    expect(document.activeElement).toBe(draft());
    expect(draft().value).toBe("维修标签");
    for (const value of ["   ", "x".repeat(201)]) {
      inputName(value);
      await press("Enter");
      expect(document.querySelector(".rename-dialog [role=alert]")?.textContent).toBe(topbarText.zh_cn.invalidName);
    }
    inputName("临时");
    await press("Enter", true);
    expect(chipTitle()).toBe("维修标签");
    await press("Escape");
    expect(document.activeElement).toBe(nameButton());
    expect(document.querySelector(".dirty-status")).toBeNull();
    nameButton().click();
    await settle();
    inputName("  Untitled  ");
    await press("Enter");
    expect(chipTitle()).toBe("Untitled");
    expect(document.querySelector(".dirty-status")).toBeTruthy();
    menuButton(topbarText.zh_cn.newLabel)!.click();
    await settle();
    document.querySelector<HTMLButtonElement>("[data-create-label]")!.click();
    await settle();
    document.querySelector<HTMLButtonElement>(".replace-secondary")!.click();
    await settle();
    expect(chipTitle()).toBe("Untitled");
    expect(archives()).toEqual(before);
    nameButton().click();
    await settle();
    inputName("维修标签");
    await press("Enter");
    expect(document.querySelector(".dirty-status")).toBeNull();
    expect(archives()).toEqual(before);
  });

  it("keeps paper settings in the panel and only the name actionable in the footer without a layer panel", async () => {
    await mountApp();
    await settle();
    const panels = document.querySelector<HTMLElement>(".editor-panels")!;
    expect(panels.querySelector(".layers")).toBeNull();
    expect(panels.querySelector(".canvas-viewport")).toBeTruthy();
    expect(document.querySelector(".main > .rail")).toBeTruthy();
    const heading = panels.querySelector<HTMLElement>(".p-head")!;
    const chip = document.querySelector<HTMLElement>(".doc-chip")!;
    expect(heading.tagName).toBe("DIV");
    expect(heading.hasAttribute("role")).toBe(false);
    expect(heading.hasAttribute("aria-expanded")).toBe(false);
    expect(heading.hasAttribute("tabindex")).toBe(false);
    expect(heading.tabIndex).toBe(-1);
    expect([...chip.querySelectorAll("button")]).toEqual([nameButton()]);
    expect(nameButton().querySelector('svg[data-hugeicon="edit"]')).toBeTruthy();
    for (const [status, field] of [
      [".doc-size", "#pp-lw"],
      [".doc-dpi", ".paper-resolution .seg button"],
    ]) {
      const text = chip.querySelector<HTMLElement>(status)!;
      expect(text.tagName).toBe("SPAN");
      expect(text.matches("[role], [title], [tabindex]")).toBe(false);
      expect(text.querySelector("svg, button, a")).toBeNull();
      text.click();
      await settle();
      expect(panels.querySelector(".p-head")).toBe(heading);
      expect(heading.hasAttribute("aria-expanded")).toBe(false);
      const control = panels.querySelector<HTMLElement>(field)!;
      control.focus();
      expect(document.activeElement).toBe(control);
    }
  });

  it("updates plain footer text with the live canvas height, resolution and undo", async () => {
    await mountApp();
    const height = document.querySelector<HTMLInputElement>("#pp-lh")!;
    expect(chipDims()).toContain("50 × 30 mm");
    height.value = "20";
    height.dispatchEvent(new Event("change", { bubbles: true }));
    await settle();
    expect(chipDims()).toContain("50 × 20 mm");
    expect(chipDims()).toContain("自动 · 未连接");
    const manual = [...document.querySelectorAll<HTMLButtonElement>(".paper-resolution .seg button")]
      .find(button => button.textContent.trim() === "203 DPI")!;
    manual.click();
    await settle();
    expect(chipDims()).toContain("50 × 20 mm");
    expect(document.querySelector(".doc-dpi")!.textContent.trim()).toBe("203 DPI");
    undoButton().click();
    await settle();
    expect(chipDims()).toContain("自动 · 未连接");
    undoButton().click();
    await settle();
    expect(chipDims()).toContain("50 × 30 mm");
    expect(archives()).toHaveLength(0);
  });

  it("reflects automatic printer DPI changes in the footer without resizing the current label", async () => {
    await mountApp();
    const dpi = () => document.querySelector(".doc-dpi")!.textContent.trim();
    const originalInfo = get(printer.printerInfo);
    try {
      connectionState.set("connected");
      await settle();
      expect(dpi()).toBe("自动 · 请手动选择");
      for (const printheadDpi of [300, 203]) {
        printer.printerInfo.set({
          settings: { connectionSound: false, powerSound: false, autoShutdownTime: 1 },
          capabilities: { printheadDpi },
        });
        await settle();
        expect(dpi()).toBe(`自动 · ${printheadDpi} DPI`);
        expect(chipDims()).toContain("50 × 30 mm");
      }
      await changeLocale("en");
      expect(dpi()).toBe("Auto · 203 DPI");
      connectionState.set("disconnected");
      await settle();
      expect(dpi()).toBe("Auto · Not connected");
      expect(document.querySelector(".dirty-status")).toBeNull();
    } finally {
      printer.printerInfo.set(originalInfo);
    }
  });

  it("preserves the selected object on footer size and DPI clicks and keeps an explicit name through Undo", async () => {
    await mountApp();
    nameButton().click();
    await settle();
    expect(draft().value).toBe("");
    inputName("Untitled");
    await press("Enter");
    document.querySelector<HTMLButtonElement>('[data-tool="rect"]')!.click();
    await settle();
    expect(document.getElementById("pp-lw")).toBeNull();
    const selected = canvas.getActiveObject();
    expect(selected).toBeTruthy();
    for (const selector of [".doc-size", ".doc-dpi"]) {
      document.querySelector<HTMLElement>(selector)!.click();
      await settle();
      expect(canvas.getActiveObject()).toBe(selected);
      expect(document.getElementById("pp-lw")).toBeNull();
      expect(document.querySelector(".props.collapsed")).toBeNull();
    }
    undoButton().click();
    await settle();
    expect(redoButton().disabled).toBe(false);
    expect(chipTitle()).toBe("Untitled");
    expect(document.querySelector(".dirty-status")).toBeTruthy();
    expect(archives()).toHaveLength(0);
  });
});

describe("grouped topbar More actions", () => {
  const clearButton = () => document.querySelector<HTMLButtonElement>('[data-more="clear"]')!;
  const menuKey = async (key: string) => {
    document.activeElement!.dispatchEvent(new KeyboardEvent("keydown", { key, bubbles: true, cancelable: true }));
    await settle();
  };

  it("skips disabled Clear and keeps it in sync with history without touching the library", async () => {
    await loadFromLibrary(target("Saved artwork"), "zh_cn");
    const archive = () => Object.keys(localStorage).filter(key => key.startsWith("saved_label_"))
      .map(key => localStorage.getItem(key));
    const before = archive();
    expect(before.length).toBeGreaterThan(0);
    canvas.discardActiveObject();
    const trigger = await openMore();
    expect(clearButton().disabled).toBe(false);
    expect(document.activeElement).toBe(clearButton());
    expect(document.querySelector(".replace-dialog")).toBeNull();
    clearButton().click();
    await settle();
    expect(document.activeElement).toBe(document.querySelector(".replace-secondary"));
    document.querySelector<HTMLButtonElement>(".replace-danger")!.click();
    await settle();
    expect(document.activeElement).toBe(trigger);
    expect(canvas.size()).toBe(0);
    expect(archive()).toEqual(before);
    await openMore();
    expect(clearButton().disabled).toBe(true);
    expect(document.activeElement).toBe(aboutItem());
    clearButton().click();
    for (const key of ["Enter", " "]) {
      clearButton().dispatchEvent(new KeyboardEvent("keydown", { key, bubbles: true, cancelable: true }));
    }
    await settle();
    expect(document.querySelector(".replace-dialog")).toBeNull();
    expect(trigger.getAttribute("aria-expanded")).toBe("true");
    expect(document.activeElement?.getAttribute("data-more")).toBe("about");
    for (const key of ["ArrowDown", "ArrowUp", "Home", "End"]) {
      await menuKey(key);
      expect(document.activeElement?.getAttribute("data-more")).toBe("about");
    }
    await menuKey("Escape");
    undoButton().click();
    await vi.waitFor(() => expect(canvas.size()).toBe(1));
    await settle();
    await openMore();
    expect(clearButton().disabled).toBe(false);
    await menuKey("Escape");
    redoButton().click();
    await vi.waitFor(() => expect(canvas.size()).toBe(0));
    await settle();
    await openMore();
    expect(clearButton().disabled).toBe(true);
    expect(archive()).toEqual(before);
  });

  it("keeps artwork stationary during menu, language and clear-dialog navigation", async () => {
    await mountApp();
    const object = canvas.getObjects()[0];
    canvas.setActiveObject(object);
    const before = [object.left, object.top];
    const trigger = moreTrigger();
    trigger.focus();
    await menuKey("ArrowUp");
    expect(document.activeElement?.getAttribute("data-more")).toBe("about");
    await menuKey("ArrowDown");
    expect(document.activeElement).toBe(clearButton());
    await menuKey("ArrowUp");
    expect(document.activeElement?.getAttribute("data-more")).toBe("about");
    await menuKey("Home");
    expect(document.activeElement).toBe(clearButton());
    await menuKey("End");
    expect(document.activeElement?.getAttribute("data-more")).toBe("about");
    await menuKey("Escape");
    expect(document.activeElement).toBe(trigger);

    const language = languageTrigger();
    language.focus();
    const openKey = new KeyboardEvent("keydown", { key: "ArrowDown", bubbles: true, cancelable: true });
    language.dispatchEvent(openKey);
    await settle();
    expect(openKey.defaultPrevented).toBe(true);
    expect(document.activeElement?.getAttribute("data-language-option")).toBe("zh_cn");
    await menuKey("ArrowUp");
    expect(document.activeElement?.getAttribute("data-language-option")).toBe("en");
    await menuKey("ArrowDown");
    expect(document.activeElement?.getAttribute("data-language-option")).toBe("zh_cn");
    await menuKey("Escape");
    expect(document.activeElement).toBe(language);
    expect(document.querySelector(".language-menu")).toBeNull();

    trigger.focus();
    await menuKey("ArrowDown");
    expect(document.activeElement).toBe(clearButton());
    clearButton().click();
    await settle();
    await menuKey("ArrowRight");
    await menuKey("Escape");
    expect(document.activeElement).toBe(trigger);
    expect([object.left, object.top]).toEqual(before);
    expect(canvas.getActiveObject()).toBe(object);
  });

  it("enables Clear again when an empty draft is replaced by a saved label", async () => {
    expect(LocalStoragePersistence.saveLabels([target("Switch test")])).toEqual({ zodErrors: [], otherErrors: [] });
    await mountApp();
    await openMore();
    clearButton().click();
    await settle();
    document.querySelector<HTMLButtonElement>(".replace-danger")!.click();
    await settle();
    await openMore();
    expect(clearButton().disabled).toBe(true);
    await menuKey("Escape");
    menuButton(topbarText.zh_cn.library)!.click();
    await settle();
    document.querySelector<HTMLButtonElement>(".thumb")!.click();
    await settle();
    document.querySelector<HTMLButtonElement>(".replace-danger")?.click();
    await vi.waitFor(() => expect(canvas.size()).toBe(1));
    await settle();
    await openMore();
    expect(clearButton().disabled).toBe(false);
  });

  it("can clear unselected artwork wholly outside the paper", async () => {
    const template = target("Off paper");
    template.canvas.objects[0].left = -1000;
    await loadFromLibrary(template, "en");
    canvas.discardActiveObject();
    expect(canvas.getObjects()[0].left).toBe(-1000);
    await openMore();
    expect(clearButton().disabled).toBe(false);
    clearButton().click();
    await settle();
    expect(document.querySelector(".replace-dialog")).toBeTruthy();
  });

  it("keeps the clear canvas confirmation, danger affordance and focus return to More", async () => {
    await mountApp();
    const trigger = await openMore();
    const clear = document.querySelector<HTMLButtonElement>('[data-more="clear"]')!;
    expect(clear.classList.contains("danger")).toBe(true);
    expect(clear.title).toBe(topbarText.zh_cn.clearCanvasTitle);
    clear.click();
    await settle();
    expect(document.querySelector(".replace-dialog")?.getAttribute("aria-labelledby")).toBe("replace-title");
    const objectsBefore = canvas.getObjects().length;
    document.querySelector<HTMLButtonElement>(".replace-secondary")!.click();
    await settle();
    expect(canvas.getObjects()).toHaveLength(objectsBefore);
    expect(document.querySelector(".replace-dialog")).toBeNull();
    expect(document.activeElement).toBe(trigger);

    await openMore();
    document.querySelector<HTMLButtonElement>('[data-more="clear"]')!.click();
    await settle();
    document.querySelector<HTMLButtonElement>(".replace-danger")!.click();
    await settle();
    expect(canvas.getObjects()).toHaveLength(0);
    expect(document.querySelector(".replace-dialog")).toBeNull();
    expect(document.activeElement).toBe(trigger);
  });

  it("opens font management from the top bar and returns focus to its button", async () => {
    await mountApp();
    const trigger = menuButton(topbarText.zh_cn.fontsManager)!;
    trigger.click();
    await settle();
    expect(document.querySelector('[role="dialog"][aria-labelledby="fonts-dialog-title"]')).toBeTruthy();
    expect(document.activeElement).toBe(
      document.querySelector('[role="dialog"][aria-labelledby="fonts-dialog-title"] .dialog-close'),
    );
    window.dispatchEvent(new KeyboardEvent("keydown", { key: "Escape", bubbles: true, cancelable: true }));
    await settle();
    expect(document.querySelector('[role="dialog"][aria-labelledby="fonts-dialog-title"]')).toBeNull();
    expect(document.activeElement).toBe(trigger);
  });

  it("persists the expanded Chinese/English options and shows the current language", async () => {
    await mountApp();
    expect(localStorage.getItem("locale")).toBeNull();
    let trigger = await openLanguageOptions();
    expect(trigger.textContent?.trim()).toBe("简体中文");
    expect(trigger.getAttribute("aria-label")).toBe("语言 · 简体中文");
    expect(trigger.getAttribute("aria-expanded")).toBe("true");
    let options = [...document.querySelectorAll<HTMLButtonElement>('.language-menu [role="menuitemradio"]')];
    expect(options.map(option => [option.dataset.languageOption, option.textContent?.trim(), option.getAttribute("aria-checked")]))
      .toEqual([["zh_cn", "简体中文", "true"], ["en", "English", "false"]]);
    expect(document.activeElement).toBe(options[0]);
    options[1].click();
    await settle();
    expect(localStorage.getItem("locale")).toBe("en");
    expect(document.documentElement.lang).toBe("en");
    expect(document.querySelector(".language-menu")).toBeNull();
    expect(trigger.getAttribute("aria-expanded")).toBe("false");
    expect(trigger.textContent?.trim()).toBe("English");
    expect(trigger.getAttribute("aria-label")).toBe("Language · English");
    expect(document.activeElement).toBe(trigger);

    trigger = await openLanguageOptions();
    expect(trigger.textContent?.trim()).toBe("English");
    options = [...document.querySelectorAll<HTMLButtonElement>('.language-menu [role="menuitemradio"]')];
    expect(options.map(option => option.getAttribute("aria-checked"))).toEqual(["false", "true"]);
    expect(document.activeElement).toBe(options[1]);
    options[0].click();
    await settle();
    expect(localStorage.getItem("locale")).toBe("zh_cn");
    expect(document.documentElement.lang).toBe("zh-CN");
    expect(trigger.textContent?.trim()).toBe("简体中文");
    expect(trigger.getAttribute("aria-label")).toBe("语言 · 简体中文");
    expect(document.activeElement).toBe(trigger);
  });
});
