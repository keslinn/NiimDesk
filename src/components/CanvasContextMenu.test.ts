// @vitest-environment happy-dom
import { afterEach, describe, expect, it, vi } from "vitest";
import { flushSync, mount, tick, unmount } from "svelte";
import CanvasContextMenu from "./CanvasContextMenu.svelte";
import { canvasMenuText } from "$/locale/canvas_menu";
import { clipboardText } from "$/locale/clipboard";

type Locale = "zh_cn" | "en";

let component: ReturnType<typeof mount> | undefined;

afterEach(() => {
  if (component) unmount(component);
  component = undefined;
  document.body.innerHTML = "";
});

const actions = [
  "onClose", "onCopy", "onCut", "onPaste", "onPasteInternal", "onDuplicate",
  "onDelete", "onGroup", "onUngroup", "onFront", "onBack", "onLock",
] as const;

type ActionName = (typeof actions)[number];

const makeCalls = () => ({
  onClose: vi.fn<() => void>(),
  onCopy: vi.fn<() => void>(),
  onCut: vi.fn<() => void>(),
  onPaste: vi.fn<() => void>(),
  onPasteInternal: vi.fn<() => void>(),
  onDuplicate: vi.fn<() => void>(),
  onDelete: vi.fn<() => void>(),
  onGroup: vi.fn<() => void>(),
  onUngroup: vi.fn<() => void>(),
  onFront: vi.fn<() => void>(),
  onBack: vi.fn<() => void>(),
  onLock: vi.fn<() => void>(),
});

type MenuOverrides = {
  hasSelection?: boolean;
  canPasteInternal?: boolean;
  canGroup?: boolean;
  canUngroup?: boolean;
};

function mountMenu(locale: Locale, overrides: MenuOverrides = {}) {
  const calls = makeCalls();
  component = mount(CanvasContextMenu, {
    target: document.body,
    props: {
      open: true,
      x: 20,
      y: 300,
      hasSelection: true,
      canPasteInternal: true,
      labels: canvasMenuText[locale],
      pasteInternalLabel: clipboardText[locale].menuPasteInternal,
      canGroup: true,
      canUngroup: true,
      ...calls,
      ...overrides,
    },
  });
  flushSync();
  return calls;
}

async function settle() {
  await tick();
  await new Promise(resolve => setTimeout(resolve, 0));
  await tick();
}

const menu = () => document.querySelector<HTMLElement>('[role="menu"]')!;
const menuButtons = () => [...document.querySelectorAll<HTMLButtonElement>('[role="menu"] button')];
const menuButton = (label: string) =>
  menuButtons().find(button => button.textContent!.replace(/\s+/g, " ").trim().startsWith(label))!;
const textOf = (button: HTMLButtonElement) => button.textContent!.replace(/\s+/g, " ").trim();
const keydown = (key: string) => new KeyboardEvent("keydown", { key, bubbles: true, cancelable: true });

describe.each([
  ["zh_cn", canvasMenuText.zh_cn, clipboardText.zh_cn],
  ["en", canvasMenuText.en, clipboardText.en],
] as const)("canvas context menu in %s", (locale, labels, clipboard) => {
  it("renders every visible label, shortcut and accessible name from the offline pack", async () => {
    mountMenu(locale);
    await settle();

    expect(menu().getAttribute("aria-label")).toBe(labels.menuLabel);
    expect(menuButtons()).toHaveLength(11);
    expect(menu().textContent).not.toMatch(/隐藏所选对象|Hide selection/);

    const expected = [
      ["copy", labels.copy],
      ["cut", labels.cut],
      ["paste", labels.paste],
      ["duplicate", labels.duplicate],
      ["group", labels.group],
      ["ungroup", labels.ungroup],
      ["front", labels.front],
      ["back", labels.back],
      ["lock", labels.lock],
      ["delete", labels.delete],
    ] as const;
    for (const [key, label] of expected) {
      const button = menuButton(label);
      expect(button, key).toBeTruthy();
      expect(button.getAttribute("aria-label"), key).toBe(labels[`${key}Aria`]);
      const shortcut = key in labels.shortcutKeys
        ? labels.shortcutKeys[key as keyof typeof labels.shortcutKeys]
        : undefined;
      if (shortcut === undefined) {
        // Bring to front / Send to back have no keyboard shortcut in App.
        expect(button.querySelector("kbd"), key).toBeNull();
      } else {
        expect(button.querySelector("kbd")?.textContent, key).toBe(shortcut);
        expect(button.querySelector("kbd")?.getAttribute("aria-hidden"), key).toBe("true");
      }
    }

    const internal = menuButton(clipboard.menuPasteInternal);
    expect(internal).toBeTruthy();
    expect(internal.getAttribute("aria-label")).toBe(clipboard.menuPasteInternal);
    expect(internal.querySelector("kbd")).toBeNull();
  });

  it("hides the internal clipboard item when the editor has no copy", async () => {
    mountMenu(locale, { canPasteInternal: false });
    await settle();

    expect(menuButtons()).toHaveLength(10);
    expect(menuButton(clipboard.menuPasteInternal)).toBeFalsy();
  });

  it("closes when clicking outside the menu", async () => {
    const calls = mountMenu(locale);
    await settle();

    document.querySelector<HTMLElement>(".scrim")!.click();
    expect(calls.onClose).toHaveBeenCalledTimes(1);
  });

  it("follows the same selection conditions as the editor actions", async () => {
    mountMenu(locale, { hasSelection: false, canGroup: false, canUngroup: false });
    await settle();

    for (const label of [
      labels.copy, labels.cut, labels.duplicate, labels.front, labels.back,
      labels.lock, labels.delete, labels.group, labels.ungroup,
    ]) {
      expect(menuButton(label).disabled, label).toBe(true);
    }
    expect(menuButton(labels.paste).disabled).toBe(false);
    expect(menuButtons().at(-1)).toBe(menuButton(labels.delete));
    expect(menuButton(clipboard.menuPasteInternal).disabled).toBe(false);
  });

  it("runs each action once and closes the menu", async () => {
    const calls = mountMenu(locale);
    await settle();

    const expected: ReadonlyArray<readonly [string, ActionName]> = [
      [labels.copy, "onCopy"],
      [labels.cut, "onCut"],
      [labels.paste, "onPaste"],
      [clipboard.menuPasteInternal, "onPasteInternal"],
      [labels.duplicate, "onDuplicate"],
      [labels.group, "onGroup"],
      [labels.ungroup, "onUngroup"],
      [labels.front, "onFront"],
      [labels.back, "onBack"],
      [labels.lock, "onLock"],
      [labels.delete, "onDelete"],
    ];
    for (const [label, action] of expected) {
      menuButton(label).click();
      expect(calls[action], action).toHaveBeenCalledTimes(1);
    }
    expect(calls.onClose).toHaveBeenCalledTimes(expected.length);
  });

  it("moves focus with the keyboard and closes from Escape", async () => {
    const calls = mountMenu(locale);
    await settle();

    // The first enabled item takes focus when the menu opens.
    expect(document.activeElement).toBe(menuButton(labels.copy));
    menuButton(labels.copy).dispatchEvent(keydown("ArrowDown"));
    expect(document.activeElement).toBe(menuButton(labels.cut));
    menuButton(labels.cut).dispatchEvent(keydown("ArrowUp"));
    expect(document.activeElement).toBe(menuButton(labels.copy));
    menuButton(labels.copy).dispatchEvent(keydown("End"));
    expect(document.activeElement).toBe(menuButton(labels.delete));
    menuButton(labels.delete).dispatchEvent(keydown("Home"));
    expect(document.activeElement).toBe(menuButton(labels.copy));
    menuButton(labels.copy).dispatchEvent(keydown("Tab"));
    expect(document.activeElement).toBe(menuButton(labels.cut));

    menuButton(labels.cut).dispatchEvent(keydown("Escape"));
    expect(calls.onClose).toHaveBeenCalledTimes(1);
    expect(calls.onPaste).not.toHaveBeenCalled();
  });

  it("leaves editor shortcuts to the page while keeping menu navigation keys", async () => {
    const calls = mountMenu(locale);
    await settle();

    const seen: string[] = [];
    const onWindowKeydown = (event: KeyboardEvent) => seen.push(event.key);
    window.addEventListener("keydown", onWindowKeydown);
    try {
      const focused = document.activeElement as HTMLButtonElement;
      // Menu navigation still belongs to the menu.
      focused.dispatchEvent(keydown("ArrowDown"));
      expect(seen).toEqual([]);
      const afterDown = document.activeElement as HTMLButtonElement;
      expect(afterDown).not.toBe(focused);

      // Left/right are not menu steps, but they must not reach the canvas
      // nudge shortcuts behind the open menu.
      afterDown.dispatchEvent(keydown("ArrowRight"));
      expect(seen).toEqual([]);
      expect(document.activeElement).toBe(afterDown);

      // The menu shows Ctrl+D, so the editor's existing handler must receive
      // it instead of the menu stopping it or duplicating the action.
      const shortcut = new KeyboardEvent("keydown", {
        key: "d", code: "KeyD", ctrlKey: true, bubbles: true, cancelable: true,
      });
      afterDown.dispatchEvent(shortcut);
      expect(seen).toEqual(["d"]);
      expect(shortcut.defaultPrevented).toBe(false);
      expect(calls.onDuplicate).not.toHaveBeenCalled();
      expect(calls.onClose).not.toHaveBeenCalled();
    } finally {
      window.removeEventListener("keydown", onWindowKeydown);
    }
  });
});
