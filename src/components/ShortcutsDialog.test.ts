// @vitest-environment happy-dom
import { afterEach, describe, expect, it, vi } from "vitest";
import { flushSync, mount, tick, unmount } from "svelte";
import ShortcutsDialog from "./ShortcutsDialog.svelte";
import { shortcutsDialogText } from "$/locale/shortcuts_dialog";

type Locale = "zh_cn" | "en";

let component: ReturnType<typeof mount> | undefined;

afterEach(() => {
  if (component) unmount(component);
  component = undefined;
  document.body.innerHTML = "";
});

async function settle() {
  await tick();
  await new Promise(resolve => setTimeout(resolve, 0));
  await tick();
}

function mountDialog(locale: Locale) {
  const onClose = vi.fn<() => void>();
  component = mount(ShortcutsDialog, {
    target: document.body,
    props: { open: true, labels: shortcutsDialogText[locale], onClose },
  });
  flushSync();
  return onClose;
}

const dialog = () => document.querySelector<HTMLElement>('[role="dialog"]')!;
const closeButton = () => dialog().querySelector<HTMLButtonElement>("header button")!;
const keydown = (key: string, init: KeyboardEventInit = {}) =>
  new KeyboardEvent("keydown", { key, bubbles: true, cancelable: true, ...init });

describe.each([
  ["zh_cn", shortcutsDialogText.zh_cn],
  ["en", shortcutsDialogText.en],
] as const)("shortcut help dialog in %s", (locale, labels) => {
  it("renders the localized title, sections, rows and close name", async () => {
    mountDialog(locale);
    await settle();

    expect(dialog().getAttribute("lang")).toBe(labels.lang);
    expect(dialog().getAttribute("aria-labelledby")).toBe("shortcuts-title");
    expect(document.getElementById("shortcuts-title")!.textContent).toBe(labels.title);
    expect([...dialog().querySelectorAll("h3")].map(node => node.textContent))
      .toEqual(labels.sections.map(section => section.title));
    const rows = [...dialog().querySelectorAll<HTMLElement>(".row")];
    expect(rows).toHaveLength(15);
    const help = dialog().textContent;
    expect(help).toContain("Ctrl+Y");
    expect(help).toContain("Ctrl+Shift+Z");
    expect(help).toMatch(/Mac.*⌘/);
    expect(help).toMatch(/输入框|input fields/i);
    expect(help).not.toMatch(/⌘\+?(滚轮|wheel)/);
    const rendered = rows.map(row => [
      row.querySelector("span")!.textContent,
      row.querySelector("kbd")!.textContent,
    ]);
    expect(rendered).toEqual(labels.sections.flatMap(section =>
      section.entries.map(entry => [entry.label, entry.keys]),
    ));
    expect(closeButton().getAttribute("aria-label")).toBe(labels.close);
    expect(document.activeElement).toBe(closeButton());
  });

  it("closes once from Escape and keeps editor keys inside the modal", async () => {
    const onClose = mountDialog(locale);
    await settle();

    const windowKeys: string[] = [];
    const onWindowKeydown = (event: KeyboardEvent) => windowKeys.push(event.key);
    window.addEventListener("keydown", onWindowKeydown);
    try {
      // History, delete, nudge and help keys must not reach the editor while
      // the help is open, even though the dialog is the only visible surface.
      for (const event of [
        keydown("z", { ctrlKey: true }),
        keydown("Delete"),
        keydown("ArrowRight"),
        keydown("?"),
      ]) {
        closeButton().dispatchEvent(event);
      }
      expect(windowKeys).toEqual([]);
      expect(onClose).not.toHaveBeenCalled();

      // The close button is the only tab stop; Tab stays inside the dialog.
      closeButton().dispatchEvent(keydown("Tab"));
      expect(document.activeElement).toBe(closeButton());
      expect(windowKeys).toEqual([]);

      closeButton().dispatchEvent(keydown("Escape"));
      expect(onClose).toHaveBeenCalledTimes(1);
      expect(windowKeys).toEqual([]);
    } finally {
      window.removeEventListener("keydown", onWindowKeydown);
    }
  });
});
