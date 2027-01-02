// @vitest-environment happy-dom
import { readFileSync } from "node:fs";
import { afterEach, expect, it, vi } from "vitest";
import { flushSync, mount, tick, unmount } from "svelte";
import ToolRail from "./ToolRail.svelte";
import { arUcoText } from "$/locale/aruco";
import { barcodeText } from "$/locale/barcode";
import { iconPickerText } from "$/locale/icon_picker";
import { pdfImportText } from "$/locale/pdf_import";
import { zplImportText } from "$/locale/zpl_import";
import { qrText } from "$/locale/qrcode";
import { toolRailText } from "$/locale/tool_rail";
import { paperTableText } from "$/locale/paper_table";
import { dateTimeMenuLabels } from "$/utils/date_time_options";

let component: ReturnType<typeof mount> | undefined;

afterEach(() => {
  vi.restoreAllMocks();
  if (component) unmount(component);
  component = undefined;
  document.body.innerHTML = "";
});

type Locale = "zh_cn" | "en";

const titlesFor = (locale: Locale) => ({
  date: dateTimeMenuLabels(locale).items[0].label,
  time: dateTimeMenuLabels(locale).items[1].label,
  datetime: dateTimeMenuLabels(locale).items[2].label,
  text: toolRailText[locale].text,
  sequence: locale === "zh_cn" ? "序列号" : "Serial number",
  icon: iconPickerText[locale].tool,
  barcode: barcodeText[locale].name,
  qrcode: qrText[locale].name,
  aruco: arUcoText[locale].name,
  rect: toolRailText[locale].rect,
  circle: toolRailText[locale].circle,
  line: toolRailText[locale].line,
  table: paperTableText[locale].tool,
  image: toolRailText[locale].image,
  pdf: pdfImportText[locale].tool,
  "pdf-pages": pdfImportText[locale].pagesTool,
  zpl: zplImportText[locale].tool,
});

type ToolTitles = ReturnType<typeof titlesFor>;
const toolKinds = [
  "text", "image", "icon", "date", "time", "datetime", "barcode", "qrcode", "table", "sequence",
  "rect", "circle", "line", "pdf", "pdf-pages", "zpl", "aruco",
] as const satisfies ReadonlyArray<keyof ToolTitles>;
const plainKinds = new Set(["date", "time", "datetime"]);

const topLevel = [
  "text", "barcode", "qrcode", "line", "shapes", "icon", "time", "sequence", "table", "image", "pdf", "more",
] as const;

const categories = {
  shapes: ["rect", "circle"],
  pdf: ["pdf", "pdf-pages"],
  more: ["zpl", "aruco"],
  time: ["date", "time", "datetime"],
} as const;

const toolButton = (kind: keyof ToolTitles) =>
  document.querySelector<HTMLButtonElement>(`.rail .tool[data-tool="${kind}"]`);
const categoryButton = (key: keyof typeof categories) =>
  document.querySelector<HTMLButtonElement>(`.rail [data-category="${key}"]`);
const categoryMenu = (key: keyof typeof categories) =>
  categoryButton(key)!.nextElementSibling as HTMLElement;

const mountRail = (locale: Locale) => {
  const titles = titlesFor(locale);
  const onAdd = vi.fn();
  component = mount(ToolRail, {
    target: document.body,
    props: {
      barcodeTitle: titles.barcode,
      qrTitle: titles.qrcode,
      arUcoTitle: titles.aruco,
      iconTitle: titles.icon,
      pdfTitle: titles.pdf,
      pdfPagesTitle: titles["pdf-pages"],
      zplTitle: titles.zpl,
      textTitle: titles.text,
      rectTitle: titles.rect,
      circleTitle: titles.circle,
      lineTitle: titles.line,
      tableTitle: titles.table,
      imageTitle: titles.image,
      languageLocale: locale,
      onAdd,
    },
  });
  flushSync();
  return { onAdd };
};

it.each(["zh_cn", "en"] as const)("localizes every tool name and accessible name in %s", locale => {
  mountRail(locale);
  const titles = titlesFor(locale);

  const buttons = [...document.querySelectorAll<HTMLButtonElement>(".rail .tool[data-tool]")];
  expect(buttons).toHaveLength(toolKinds.length);
  expect(buttons.map(button => button.dataset.tool).sort()).toEqual([...toolKinds].sort());

  for (const kind of toolKinds) {
    const button = toolButton(kind)!;
    expect(button, kind).toBeTruthy();
    expect(button.getAttribute("title"), kind).toBe(titles[kind]);
    expect(button.getAttribute("aria-label"), kind).toBe(titles[kind]);
  }
});

it.each(["zh_cn", "en"] as const)("renders the rail outlines on their native 24px grid in %s", locale => {
  mountRail(locale);

  for (const kind of toolKinds) {
    const button = toolButton(kind)!;
    if (plainKinds.has(kind)) {
      expect(button.querySelector("svg"), kind).toBeNull();
      expect(button.textContent!.trim(), kind).toBe(titlesFor(locale)[kind]);
      continue;
    }
    const svg = button.querySelector("svg")!;
    const size = kind === "aruco" ? "20" : "24";
    expect(svg.getAttribute("viewBox"), kind).toBe("0 0 24 24");
    expect(svg.getAttribute("width"), kind).toBe(size);
    expect(svg.getAttribute("height"), kind).toBe(size);
    expect(svg.getAttribute("stroke-width"), kind).toBe("2");
    expect(svg.getAttribute("data-hugeicon"), kind).toBe(kind);
    expect(svg.firstElementChild, kind).toBeTruthy();
  }
  const trigger = categoryButton("time")!;
  expect(trigger.querySelector('svg[data-hugeicon="time"]')).toBeTruthy();
  expect(trigger.getAttribute("aria-label")).toBe(dateTimeMenuLabels(locale).title);
});

it("renders the table as a native Hugeicons grid with no CSS mask", () => {
  const { onAdd } = mountRail("zh_cn");
  const button = toolButton("table")!;
  const svg = button.querySelector('svg[data-hugeicon="table"]')!;
  expect(svg.getAttribute("stroke")).toBe("currentColor");
  expect(svg.querySelector("path")).toBeTruthy();
  expect(button.querySelector(".table-icon")).toBeNull();
  button.click();
  expect(onAdd).toHaveBeenCalledWith("table");
});

it.each(["zh_cn", "en"] as const)("keeps every tool inserting its original kind in %s", async locale => {
  const { onAdd } = mountRail(locale);

  for (const kind of toolKinds) {
    const button = toolButton(kind)!;
    const menu = button.closest<HTMLElement>(".tool-menu");
    if (menu) {
      (menu.previousElementSibling as HTMLButtonElement).click();
      await tick();
      expect(menu.hidden).toBe(false);
    }
    button.click();
    await tick();
    if (menu) expect(menu.hidden).toBe(true);
    expect(onAdd).toHaveBeenLastCalledWith(kind);
  }
  expect(onAdd).toHaveBeenCalledTimes(toolKinds.length);
});

it.each([
  ["en", pdfImportText.en.tool],
  ["zh_cn", pdfImportText.zh_cn.tool],
] as const)("uses the Hugeicons PDF outline for the %s PDF tool", (locale, title) => {
  const { onAdd } = mountRail(locale);
  const button = toolButton("pdf")!;

  expect(button).toBeTruthy();
  expect(button.getAttribute("title")).toBe(title);
  expect(button.getAttribute("aria-label")).toBe(title);
  expect(button.querySelector("svg")?.getAttribute("data-hugeicon")).toBe("pdf");
  expect(button.querySelector("svg[aria-hidden=true]")).toBeTruthy();
  expect(button.querySelector("svg")?.getAttribute("width")).toBe("24");
  expect(button.closest(".tool-menu")?.getAttribute("aria-label")).toBe("PDF");

  button.click();
  expect(onAdd).toHaveBeenCalledWith("pdf");
});

it.each([
  ["en", pdfImportText.en.pagesTool],
  ["zh_cn", pdfImportText.zh_cn.pagesTool],
] as const)("offers a separate discoverable multi-page PDF entry in %s", (locale, title) => {
  const { onAdd } = mountRail(locale);
  const button = toolButton("pdf-pages")!;

  expect(button).toBeTruthy();
  expect(button.getAttribute("title")).toBe(title);
  expect(button.getAttribute("aria-label")).toBe(title);
  expect(button.getAttribute("aria-haspopup")).toBe("dialog");
  expect(button.querySelector("svg")?.getAttribute("data-hugeicon")).toBe("pdf-pages");
  expect(button.querySelector(".pdf-pages-badge")?.textContent).toBe("2");
  expect(button.closest(".tool-menu")?.getAttribute("aria-label")).toBe("PDF");

  button.click();
  expect(onAdd).toHaveBeenCalledWith("pdf-pages");
});

it("offers Line directly and keeps each grouped action in exactly one menu", () => {
  const { onAdd } = mountRail("zh_cn");
  const top = [...document.querySelectorAll<HTMLButtonElement>(".rail .tools > button")];
  expect(top.map(button => button.dataset.category ?? button.dataset.tool)).toEqual([...topLevel]);
  expect(top[3]).toBe(toolButton("line"));
  expect(top[3].hasAttribute("aria-haspopup")).toBe(false);
  top[3].click();
  expect(onAdd).toHaveBeenCalledExactlyOnceWith("line");

  for (const key of ["shapes", "pdf", "more", "time"] as const) {
    const trigger = categoryButton(key)!;
    expect(trigger.querySelector("svg")?.getAttribute("data-hugeicon")).toBe(key);
    expect([...categoryMenu(key).querySelectorAll<HTMLButtonElement>("[data-tool]")]
      .map(button => button.dataset.tool)).toEqual([...categories[key]]);
    expect(trigger.getAttribute("aria-haspopup")).toBe("menu");
    expect(trigger.getAttribute("aria-label")).toBe(key === "time" ? dateTimeMenuLabels("zh_cn").title : toolRailText.zh_cn[key]);
    for (const item of categoryMenu(key).querySelectorAll<HTMLButtonElement>("[data-tool]")) {
      expect(item.getAttribute("role")).toBe("menuitem");
      expect(item.tabIndex).toBe(-1);
      expect(item.getAttribute("title")).toBeTruthy();
      expect(item.getAttribute("aria-label")).toBe(item.getAttribute("title"));
      if (key === "time") expect(item.querySelector("svg")).toBeNull();
      else expect(item.querySelector("svg")).toBeTruthy();
    }
  }
});

it("keeps the bottom-left rail free of the retired auxiliary entries in both languages", () => {
  for (const locale of ["zh_cn", "en"] as const) {
    mountRail(locale);
    expect(document.querySelector(".rail .aux")).toBeNull();
    expect(document.querySelector(".rail .aux-divider")).toBeNull();
    expect(document.querySelector(".rail [data-aux]")).toBeNull();
    expect(document.querySelector(".rail .language-menu")).toBeNull();
    for (const kind of ["shortcuts", "language", "about"] as const) {
      expect(document.querySelector(`.rail [data-tool="${kind}"]`)).toBeNull();
    }
    expect([...document.querySelectorAll<HTMLButtonElement>(".rail .tools > button")]
      .map(button => button.dataset.category ?? button.dataset.tool)).toEqual([...topLevel]);
    if (component) unmount(component);
    component = undefined;
    document.body.innerHTML = "";
  }
});

it("keeps the collapsed layout and tool titles in both languages", async () => {
  for (const locale of ["zh_cn", "en"] as const) {
    const { onAdd } = mountRail(locale);
    const toggle = document.querySelector<HTMLButtonElement>(".rail .toggle")!;
    for (const expanded of [true, false, true]) {
      const buttons = [...document.querySelectorAll<HTMLButtonElement>(".tools > button")];
      expect(buttons.map(el => el.dataset.category ?? el.dataset.tool)).toEqual([...topLevel]);
      expect(toggle.getAttribute("aria-expanded")).toBe(String(expanded));
      expect(buttons.every(el => el.title && el.title === el.getAttribute("aria-label"))).toBe(true);
      expect(buttons[3].textContent!.trim()).toBe(expanded ? toolRailText[locale].line : "");
      expect(buttons[6].textContent!.trim()).toBe(expanded ? dateTimeMenuLabels(locale).title : "");
      for (const button of buttons.filter(el => el.dataset.category)) {
        expect(button.getAttribute("aria-haspopup")).toBe("menu");
        expect(button.textContent!.trim()).toBe(expanded ? button.title : "");
        const icons = button.querySelectorAll("svg");
        expect(icons).toHaveLength(expanded ? 2 : 1);
        expect(icons[0].getAttribute("width")).toBe("24");
        expect(icons[0].getAttribute("aria-hidden")).toBe("true");
        expect(icons[0].getAttribute("stroke")).toBe("currentColor");
        expect(icons[0].getAttribute("stroke-width")).toBe("2");
        expect(icons[0].getAttribute("data-hugeicon")).toBe(button.dataset.category);
        if (expanded) {
          expect(icons[1].getAttribute("data-hugeicon")).toBe("down");
          expect(icons[1].getAttribute("width")).toBe("12");
          expect(icons[1].getAttribute("stroke-width")).toBe("2");
          expect(icons[1].getAttribute("aria-hidden")).toBe("true");
          expect(icons[1].parentElement!.textContent!.trim()).toBe(button.title);
        }
      }
      toggle.click();
      await tick();
    }
    expect(onAdd).not.toHaveBeenCalled();
    if (component) unmount(component);
    component = undefined;
    document.body.innerHTML = "";
  }
});

it.each([
  ["shapes", "rect", "circle"],
  ["pdf", "pdf", "pdf-pages"],
  ["more", "zpl", "aruco"],
  ["time", "date", "time", "datetime"],
] as const)(
  "opens %s by click, navigates every entry, and returns focus before dispatching",
  async (name, ...items) => {
    const { onAdd } = mountRail("en");
    const trigger = categoryButton(name)!;
    const press = (key: string) => document.activeElement!.dispatchEvent(new KeyboardEvent("keydown", { key, bubbles: true }));
    const menu = categoryMenu(name);
    // Layout arrows move between top-level tools instead of opening the menu.
    const topButtons = [...document.querySelectorAll<HTMLButtonElement>(".rail .tools > button.tool")];
    trigger.focus();
    const triggerIndex = topButtons.indexOf(trigger);
    press("ArrowDown");
    expect(document.activeElement).toBe(topButtons[(triggerIndex + 1) % topButtons.length]);
    expect(menu.hidden).toBe(true);
    expect(onAdd).not.toHaveBeenCalled();
    trigger.focus();
    // Native activation opens the menu and focuses its first item.
    trigger.click();
    await tick();
    expect(menu.hidden).toBe(false);
    expect((document.activeElement as HTMLElement | null)?.dataset.tool).toBe(items[0]);
    press("ArrowUp");
    expect((document.activeElement as HTMLElement).dataset.tool).toBe(items.at(-1));
    press("ArrowDown");
    expect((document.activeElement as HTMLElement).dataset.tool).toBe(items[0]);
    for (const next of items.slice(1)) {
      press("ArrowDown");
      expect((document.activeElement as HTMLElement).dataset.tool).toBe(next);
    }
    press("ArrowDown");
    expect((document.activeElement as HTMLElement).dataset.tool).toBe(items[0]);
    press("End");
    expect((document.activeElement as HTMLElement).dataset.tool).toBe(items.at(-1));
    press("Home");
    expect((document.activeElement as HTMLElement).dataset.tool).toBe(items[0]);
    press("Escape");
    await tick();
    expect(document.activeElement).toBe(trigger);
    expect(onAdd).not.toHaveBeenCalled();
    trigger.click();
    await tick();
    expect((document.activeElement as HTMLElement | null)?.dataset.tool).toBe(items[0]);
    (document.activeElement as HTMLButtonElement).click();
    await tick();
    expect(onAdd).toHaveBeenCalledExactlyOnceWith(items[0]);
    expect(document.activeElement).toBe(trigger);
    expect(trigger.getAttribute("aria-expanded")).toBe("false");
  },
);

it("gives the toggle its own tab stop and the twelve top-level tools one roving entry", async () => {
  const { onAdd } = mountRail("en");
  const toggle = document.querySelector<HTMLButtonElement>(".rail .toggle")!;
  const topButtons = [...document.querySelectorAll<HTMLButtonElement>(".rail .tools > button.tool")];
  expect(toggle.tabIndex).toBe(0);
  expect(topButtons).toHaveLength(topLevel.length);
  expect(topButtons.map(button => button.tabIndex)).toEqual([0, ...Array(topLevel.length - 1).fill(-1)]);
  expect(topButtons[0]).toBe(toolButton("text"));
  expect(document.querySelectorAll('.rail .tool-menu [role="menuitem"]').length).toBeGreaterThan(0);
  for (const item of document.querySelectorAll<HTMLButtonElement>('.rail .tool-menu [data-tool]')) {
    expect(item.tabIndex).toBe(-1);
  }

  // Moving with arrows only focuses another top-level tool and remembers it.
  const scroll = vi.spyOn(HTMLElement.prototype, "scrollIntoView").mockImplementation(() => {});
  const press = (key: string, target: Element = document.activeElement!) => {
    const event = new KeyboardEvent("keydown", { key, bubbles: true, cancelable: true });
    target.dispatchEvent(event);
    return event;
  };
  topButtons[0].focus();
  expect(press("ArrowDown").defaultPrevented).toBe(true);
  expect(document.activeElement).toBe(toolButton("barcode"));
  expect(scroll).toHaveBeenLastCalledWith({ block: "nearest", inline: "nearest" });
  await tick();
  expect(toolButton("barcode")!.tabIndex).toBe(0);
  expect(toolButton("text")!.tabIndex).toBe(-1);
  expect(categoryMenu("shapes").hidden).toBe(true);
  expect(onAdd).not.toHaveBeenCalled();
  // The viewport breakpoint switches the arrow axis; the tool still does not activate.
  const originalWidth = window.innerWidth;
  Object.defineProperty(window, "innerWidth", { configurable: true, value: 390 });
  try {
    press("ArrowDown");
    expect(document.activeElement).toBe(toolButton("barcode"));
    expect(press("ArrowRight").defaultPrevented).toBe(true);
    expect(document.activeElement).toBe(toolButton("qrcode"));
    await tick();
    expect(toolButton("qrcode")!.tabIndex).toBe(0);
  } finally {
    Object.defineProperty(window, "innerWidth", { configurable: true, value: originalWidth });
  }
  // Focus returns to the remembered tool when the rail is re-entered after collapse.
  document.querySelector<HTMLButtonElement>(".rail .toggle")!.click();
  await tick();
  expect(toolButton("qrcode")!.tabIndex).toBe(0);
  expect([...document.querySelectorAll<HTMLButtonElement>(".rail .tools > button.tool")]
    .filter(button => button.tabIndex === 0)).toEqual([toolButton("qrcode")]);
  // Native Enter is not intercepted or replayed as a synthetic click.
  const enter = press("Enter", toolButton("qrcode")!);
  expect(enter.defaultPrevented).toBe(false);
  expect(document.querySelectorAll(".rail .tool-menu:not([hidden])")).toHaveLength(0);
});


it.each(["zh_cn", "en"] as const)("offers the date-time menu as three plain text items without reading the clock in %s", async locale => {
  const { onAdd } = mountRail(locale);
  const labels = dateTimeMenuLabels(locale);
  const trigger = categoryButton("time")!;
  const menu = categoryMenu("time");
  const now = vi.spyOn(Date, "now");

  expect(trigger.getAttribute("title")).toBe(labels.title);
  expect(trigger.getAttribute("aria-label")).toBe(labels.title);
  expect(trigger.querySelector('svg[data-hugeicon="time"]')).toBeTruthy();
  expect(menu.hidden).toBe(true);

  trigger.click();
  await tick();
  expect(menu.hidden).toBe(false);
  expect(trigger.getAttribute("aria-expanded")).toBe("true");
  expect(now).not.toHaveBeenCalled();
  expect(onAdd).not.toHaveBeenCalled();

  const items = [...menu.querySelectorAll<HTMLButtonElement>("[data-tool]")];
  expect(items.map(item => item.dataset.tool)).toEqual(["date", "time", "datetime"]);
  expect(items.map(item => item.textContent!.trim())).toEqual(labels.items.map(item => item.label));
  expect(items.map(item => item.getAttribute("aria-label"))).toEqual(labels.items.map(item => item.label));
  for (const item of items) {
    expect(item.querySelector("svg")).toBeNull();
    expect(item.getAttribute("role")).toBe("menuitem");
    expect(item.tabIndex).toBe(-1);
  }

  items[0].focus();
  items[0].dispatchEvent(new KeyboardEvent("keydown", { key: "Escape", bubbles: true }));
  await tick();
  expect(menu.hidden).toBe(true);
  expect(document.activeElement).toBe(trigger);
  expect(onAdd).not.toHaveBeenCalled();

  trigger.click();
  await tick();
  items[1].click();
  await tick();
  expect(menu.hidden).toBe(true);
  expect(onAdd).toHaveBeenCalledExactlyOnceWith("time");
  expect(document.activeElement).toBe(trigger);
});

it("keeps the category menus scrollable in a short window and preserves collapsed mobile/desktop layout", () => {
  const source = readFileSync("src/components/ToolRail.svelte", "utf8");
  const style = source.slice(source.indexOf("<style>"), source.indexOf("</style>"));
  expect(style).toMatch(/\.tool-menu\s*\{[^}]*position:\s*fixed/s);
  expect(style).toMatch(/\.tool-menu\s*\{[^}]*max-height:\s*calc\(100vh - 12px\)/s);
  expect(style).toMatch(/\.tool-menu\s*\{[^}]*overflow:\s*auto/s);
  expect(style).toMatch(/@media \(min-width: 769px\)\s*\{[^}]*\.rail\.collapsed\s*\{\s*width:\s*52px;/s);
  expect(style).toMatch(/@media \(max-width: 768px\)\s*\{[^}]*\.rail\s*\{[^}]*overflow-x:\s*auto/s);
  expect(style).not.toMatch(/\.aux|\.language-menu|\.language-scrim/);
});
