// @vitest-environment happy-dom
import { readFileSync } from "node:fs";
import { afterEach, describe, expect, it, vi } from "vitest";
import { flushSync, mount, tick, unmount } from "svelte";
import FontSizeField from "./FontSizeField.svelte";
import { propsPanelText } from "$/locale/props_panel";
import { activeNumberStep } from "$/utils/number_input";
import { FONT_SIZE_PRESETS_PT, pixelsForPoints, pointsForPixels } from "$/utils/font_size_pt";

let mounted: ReturnType<typeof mount> | undefined;

function mountField(overrides: Partial<{
  valuePx: number | undefined;
  dpmm: number;
  minPx: number;
  maxPx: number;
  disabled: boolean;
  onSubmit: (px: number) => boolean;
}> = {}) {
  const onSubmit = overrides.onSubmit ?? vi.fn(() => true);
  mounted = mount(FontSizeField, {
    target: document.body,
    props: {
      id: "fs-test",
      valuePx: overrides.valuePx === undefined && "valuePx" in overrides ? undefined : overrides.valuePx ?? 32,
      dpmm: overrides.dpmm ?? 8,
      minPx: overrides.minPx ?? 1,
      maxPx: overrides.maxPx,
      disabled: overrides.disabled ?? false,
      labels: propsPanelText.en.text,
      onSubmit,
    },
  });
  flushSync();
  const root = document.body.querySelector<HTMLDivElement>(".font-size-field")!;
  return {
    root,
    valueBox: root.querySelector<HTMLDivElement>(".fs-value")!,
    openZone: root.querySelector<HTMLDivElement>(".fs-open")!,
    input: root.querySelector<HTMLInputElement>("#fs-test")!,
    decrement: root.querySelector<HTMLButtonElement>(".decrement")!,
    increment: root.querySelector<HTMLButtonElement>(".increment")!,
    trigger: root.querySelector<HTMLButtonElement>(".dropdown")!,
    onSubmit,
  };
}

const setInput = async (input: HTMLInputElement, value: string, event = "change") => {
  input.value = value;
  input.dispatchEvent(new Event(event, { bubbles: true }));
  await tick();
};

const draftValue = async (input: HTMLInputElement, value: string) => {
  input.value = value;
  input.dispatchEvent(new Event("input", { bubbles: true }));
  await tick();
};

const rect = (top: number, bottom: number, left = 0, right = 88): DOMRect => ({
  x: left, y: top, left, right, top, bottom, width: right - left, height: bottom - top,
  toJSON: () => ({}),
} as DOMRect);

type LayoutBox = { left: number; top: number; width: number; height: number };

const setViewportSize = (width: number, height: number) => {
  Object.defineProperty(window, "innerWidth", { configurable: true, value: width });
  Object.defineProperty(window, "innerHeight", { configurable: true, value: height });
};

// Simulates the real browser geometry that happy-dom does not compute:
// the menu is capped by the stylesheet and by any inline fit height, and its
// 68 options are stacked 24px apart inside the 2px padding and 1px I7 border.
function installLayoutProbe(
  getBox: () => LayoutBox,
  getViewport: () => { width: number; height: number },
) {
  const originalRect = HTMLElement.prototype.getBoundingClientRect;
  const optionHeight = 24;
  const menuInset = 2 + 1;
  const menuRectOf = (menu: HTMLDivElement): DOMRect => {
    const viewport = getViewport();
    const cssMax = Math.max(0, Math.min(240, viewport.height - 16));
    const inline = menu.style.maxHeight.trim();
    const inlineMax = inline.endsWith("px") ? Number.parseFloat(inline) : Number.NaN;
    const height = Number.isFinite(inlineMax) ? Math.min(cssMax, inlineMax) : cssMax;
    const top = Number.parseFloat(menu.style.top) || 0;
    const left = Number.parseFloat(menu.style.left) || 0;
    const width = Number.parseFloat(menu.style.width) || 88;
    return rect(top, top + height, left, left + width);
  };
  vi.spyOn(HTMLElement.prototype, "getBoundingClientRect").mockImplementation(function (this: HTMLElement) {
    if (this.classList.contains("fs-menu")) return menuRectOf(this as HTMLDivElement);
    if (this.classList.contains("fs-value")) {
      const box = getBox();
      return rect(box.top, box.top + box.height, box.left, box.left + box.width);
    }
    if (this.getAttribute("role") === "option") {
      const menu = this.closest<HTMLDivElement>(".fs-menu") ??
        document.querySelector<HTMLDivElement>(".fs-menu");
      if (menu) {
        const menuBox = menuRectOf(menu);
        const options = [...menu.querySelectorAll<HTMLButtonElement>('[role="option"]')];
        const index = options.indexOf(this as HTMLButtonElement);
        const top = menuBox.top + menuInset + index * optionHeight - menu.scrollTop;
        return rect(top, top + optionHeight, menuBox.left + menuInset, menuBox.right - menuInset);
      }
    }
    return originalRect.call(this);
  });
  return { menuRectOf };
}

afterEach(async () => {
  if (mounted) await unmount(mounted);
  mounted = undefined;
  document.body.replaceChildren();
  vi.restoreAllMocks();
  vi.useRealTimers();
});

describe("shared font size field", () => {
  it("shows points from design dpmm without writing the old pixel value", async () => {
    const { input, onSubmit } = mountField({ valuePx: 32, dpmm: 8, maxPx: 999 });
    expect(input.value).toBe("11.34");
    expect(input.getAttribute("step")).toBe("any");
    expect(input.getAttribute("min")).toBe(String(pointsForPixels(1, 8)));
    expect(input.getAttribute("max")).toBe(String(pointsForPixels(999, 8)));
    input.focus();
    input.blur();
    await tick();
    expect(onSubmit).not.toHaveBeenCalled();

    await unmount(mounted!);
    mounted = undefined;
    document.body.replaceChildren();
    const other = mountField({ valuePx: 32, dpmm: 11.81 });
    expect(other.input.value).toBe("7.68");
    expect(other.onSubmit).not.toHaveBeenCalled();
  });

  it("leaves composing keys and modified commands out of the font size adjustment", async () => {
    const { input, onSubmit } = mountField({ valuePx: 32, dpmm: 8 });
    input.focus();
    for (const init of [
      { key: "Enter", keyCode: 229 }, { key: "ArrowUp", isComposing: true },
      { key: "ArrowUp", ctrlKey: true }, { key: "ArrowDown", metaKey: true }, { key: "Enter", altKey: true },
    ]) {
      const event = new KeyboardEvent("keydown", { ...init, bubbles: true, cancelable: true });
      input.dispatchEvent(event);
      expect(event.defaultPrevented).toBe(false);
    }
    await tick();
    expect(input.readOnly).toBe(true);
    expect(input.value).toBe("11.34");
    expect(onSubmit).not.toHaveBeenCalled();
    input.dispatchEvent(new KeyboardEvent("keydown", { key: "Enter", bubbles: true, cancelable: true }));
    await tick();
    expect(input.readOnly).toBe(false);
    const arrow = new KeyboardEvent("keydown", { key: "ArrowUp", ctrlKey: true, bubbles: true, cancelable: true });
    input.dispatchEvent(arrow);
    expect(arrow.defaultPrevented).toBe(true);
    expect(input.value).toBe("11.34");
    expect(onSubmit).not.toHaveBeenCalled();
  });

  it("commits only valid, visibly changed point input and keeps pixel precision", async () => {
    const { input, onSubmit } = mountField({ valuePx: 32, dpmm: 8, maxPx: 999 });
    await setInput(input, "50.5");
    expect(onSubmit).toHaveBeenCalledTimes(1);
    expect(onSubmit).toHaveBeenLastCalledWith(pixelsForPoints(50.5, 8));
    expect(input.value).toBe("50.5");

    // Same displayed value never rewrites or adds history.
    await setInput(input, "50.50");
    expect(onSubmit).toHaveBeenCalledTimes(1);
    expect(input.value).toBe("50.5");

    await setInput(input, "");
    expect(onSubmit).toHaveBeenCalledTimes(1);
    expect(input.value).toBe("50.5");

    await setInput(input, "not-a-number");
    expect(onSubmit).toHaveBeenCalledTimes(1);
    expect(input.value).toBe("50.5");

    await setInput(input, "9999");
    expect(onSubmit).toHaveBeenCalledTimes(1);
    expect(input.value).toBe("50.5");

    input.focus();
    input.dispatchEvent(new KeyboardEvent("keydown", { key: "Enter", bubbles: true, cancelable: true }));
    await tick();
    expect(input.readOnly).toBe(false);
    input.value = "20";
    input.dispatchEvent(new KeyboardEvent("keydown", { key: "Enter", bubbles: true, cancelable: true }));
    await tick();
    expect(onSubmit).toHaveBeenCalledTimes(2);
    expect(onSubmit).toHaveBeenLastCalledWith(pixelsForPoints(20, 8));
    expect(input.value).toBe("20");
    expect(input.readOnly).toBe(true);
  });

  it("keeps original pixel bounds converted to points, including table 512 px", async () => {
    const bulk = mountField({ valuePx: 20, dpmm: 8, minPx: 4 });
    await setInput(bulk.input, "1");
    expect(bulk.onSubmit).not.toHaveBeenCalled();
    expect(bulk.input.value).toBe(formatPtValue(20, 8));
    await setInput(bulk.input, "4");
    expect(bulk.onSubmit).toHaveBeenCalledWith(pixelsForPoints(4, 8));

    await unmount(mounted!);
    mounted = undefined;
    document.body.replaceChildren();
    const table = mountField({ valuePx: 27, dpmm: 11.81, minPx: 1, maxPx: 512 });
    await setInput(table.input, "130");
    expect(table.onSubmit).not.toHaveBeenCalled();
    expect(table.input.value).toBe(formatPtValue(27, 11.81));
    await setInput(table.input, "100");
    expect(table.onSubmit).toHaveBeenCalledWith(pixelsForPoints(100, 11.81));
  });

  it("writes explicit non-display decimals with pixel precision and takes exact presets", async () => {
    const field = mountField({ valuePx: 32, dpmm: 8, maxPx: 999 });
    expect(field.input.value).toBe("11.34");
    await setInput(field.input, "11.34");
    expect(field.onSubmit).not.toHaveBeenCalled();
    await setInput(field.input, "11.340");
    expect(field.onSubmit).not.toHaveBeenCalled();

    // 11.341 rounds to the same two-decimal display but is an explicit value.
    await setInput(field.input, "11.341");
    expect(field.onSubmit).toHaveBeenCalledTimes(1);
    expect(field.onSubmit).toHaveBeenLastCalledWith(pixelsForPoints(11.341, 8));
    expect(field.input.value).toBe("11.34");
    await setInput(field.input, "11.341");
    expect(field.onSubmit).toHaveBeenCalledTimes(1);
    await setInput(field.input, "11.34");
    expect(field.onSubmit).toHaveBeenCalledTimes(1);

    // Explicitly choosing 4 pt replaces 4.004 pt even though both display "4".
    await setInput(field.input, "4.004");
    expect(field.onSubmit).toHaveBeenCalledTimes(2);
    expect(field.onSubmit).toHaveBeenLastCalledWith(pixelsForPoints(4.004, 8));
    expect(field.input.value).toBe("4");
    field.trigger.click();
    await tick();
    document.querySelector<HTMLButtonElement>('[data-font-size-preset="4"]')!.click();
    await tick();
    expect(field.onSubmit).toHaveBeenCalledTimes(3);
    expect(field.onSubmit).toHaveBeenLastCalledWith(pixelsForPoints(4, 8));
    expect(field.input.value).toBe("4");
    field.trigger.click();
    await tick();
    document.querySelector<HTMLButtonElement>('[data-font-size-preset="4"]')!.click();
    await tick();
    expect(field.onSubmit).toHaveBeenCalledTimes(3);

    await unmount(mounted!);
    mounted = undefined;
    document.body.replaceChildren();
    const stepped = mountField({ valuePx: pixelsForPoints(4.004, 8), dpmm: 8 });
    expect(stepped.input.value).toBe("4");
    await draftValue(stepped.input, "4.1");
    stepped.decrement.click();
    await tick();
    expect(stepped.onSubmit).toHaveBeenCalledTimes(1);
    expect(stepped.onSubmit).toHaveBeenLastCalledWith(pixelsForPoints(4, 8));
    expect(stepped.input.value).toBe("4");
  });

  it("steps strict adjacent presets with buttons and arrow keys and stops at endpoints", async () => {
    const field = mountField({ valuePx: pixelsForPoints(50, 8), dpmm: 8 });
    expect(field.input.value).toBe("50");
    field.increment.click();
    await tick();
    expect(field.onSubmit).toHaveBeenLastCalledWith(pixelsForPoints(51, 8));
    expect(field.input.value).toBe("51");

    await unmount(mounted!);
    mounted = undefined;
    document.body.replaceChildren();
    const down = mountField({ valuePx: pixelsForPoints(50, 8), dpmm: 8 });
    down.decrement.click();
    await tick();
    expect(down.onSubmit).toHaveBeenLastCalledWith(pixelsForPoints(48, 8));
    expect(down.input.value).toBe("48");

    await unmount(mounted!);
    mounted = undefined;
    document.body.replaceChildren();
    const keys = mountField({ valuePx: pixelsForPoints(50, 8), dpmm: 8 });
    keys.input.focus();
    keys.input.dispatchEvent(new KeyboardEvent("keydown", { key: "ArrowUp", bubbles: true, cancelable: true }));
    await tick();
    expect(keys.input.value).toBe("51");
    expect(document.activeElement).toBe(keys.input);
    keys.input.dispatchEvent(new KeyboardEvent("keydown", { key: "ArrowDown", bubbles: true, cancelable: true }));
    await tick();
    // From 51 down the adjacent preset is 48.
    expect(keys.input.value).toBe("48");

    await unmount(mounted!);
    mounted = undefined;
    document.body.replaceChildren();
    const low = mountField({ valuePx: pixelsForPoints(4, 8), dpmm: 8 });
    expect(low.decrement.disabled).toBe(true);
    expect(low.increment.disabled).toBe(false);
    low.input.dispatchEvent(new KeyboardEvent("keydown", { key: "ArrowDown", bubbles: true, cancelable: true }));
    await tick();
    expect(low.onSubmit).not.toHaveBeenCalled();
    expect(low.input.value).toBe("4");

    await unmount(mounted!);
    mounted = undefined;
    document.body.replaceChildren();
    const high = mountField({ valuePx: pixelsForPoints(130, 8), dpmm: 8 });
    expect(high.increment.disabled).toBe(true);
    expect(high.decrement.disabled).toBe(false);
    high.input.dispatchEvent(new KeyboardEvent("keydown", { key: "ArrowUp", bubbles: true, cancelable: true }));
    await tick();
    expect(high.onSubmit).not.toHaveBeenCalled();
    expect(high.input.value).toBe("130");
  });

  it("steps from a valid in-progress draft with buttons, keys, endpoints and mixed values", async () => {
    const field = mountField({ valuePx: 32, dpmm: 8, maxPx: 999 });
    let changes = 0;
    field.input.addEventListener("change", () => { changes += 1; });
    await draftValue(field.input, "50");
    expect(field.decrement.disabled).toBe(false);
    expect(field.increment.disabled).toBe(false);
    field.increment.click();
    await tick();
    expect(field.onSubmit).toHaveBeenCalledTimes(1);
    expect(field.onSubmit).toHaveBeenLastCalledWith(pixelsForPoints(51, 8));
    expect(field.input.value).toBe("51");
    expect(changes).toBe(1);

    await unmount(mounted!);
    mounted = undefined;
    document.body.replaceChildren();
    const down = mountField({ valuePx: 32, dpmm: 8, maxPx: 999 });
    await draftValue(down.input, "50");
    down.decrement.click();
    await tick();
    expect(down.onSubmit).toHaveBeenCalledTimes(1);
    expect(down.onSubmit).toHaveBeenLastCalledWith(pixelsForPoints(48, 8));
    expect(down.input.value).toBe("48");

    await unmount(mounted!);
    mounted = undefined;
    document.body.replaceChildren();
    const keys = mountField({ valuePx: 32, dpmm: 8, maxPx: 999 });
    await draftValue(keys.input, "50");
    keys.input.dispatchEvent(new KeyboardEvent("keydown", { key: "ArrowUp", bubbles: true, cancelable: true }));
    await tick();
    expect(keys.onSubmit).toHaveBeenCalledTimes(1);
    expect(keys.onSubmit).toHaveBeenLastCalledWith(pixelsForPoints(51, 8));
    expect(keys.input.value).toBe("51");
    await draftValue(keys.input, "50");
    keys.input.dispatchEvent(new KeyboardEvent("keydown", { key: "ArrowDown", bubbles: true, cancelable: true }));
    await tick();
    expect(keys.onSubmit).toHaveBeenCalledTimes(2);
    expect(keys.onSubmit).toHaveBeenLastCalledWith(pixelsForPoints(48, 8));
    expect(keys.input.value).toBe("48");

    await unmount(mounted!);
    mounted = undefined;
    document.body.replaceChildren();
    const low = mountField({ valuePx: pixelsForPoints(4, 8), dpmm: 8 });
    expect(low.decrement.disabled).toBe(true);
    await draftValue(low.input, "50");
    expect(low.decrement.disabled).toBe(false);
    low.decrement.click();
    await tick();
    expect(low.onSubmit).toHaveBeenCalledTimes(1);
    expect(low.onSubmit).toHaveBeenLastCalledWith(pixelsForPoints(48, 8));
    expect(low.input.value).toBe("48");

    await unmount(mounted!);
    mounted = undefined;
    document.body.replaceChildren();
    const high = mountField({ valuePx: pixelsForPoints(130, 8), dpmm: 8 });
    expect(high.increment.disabled).toBe(true);
    await draftValue(high.input, "50");
    expect(high.increment.disabled).toBe(false);
    high.increment.click();
    await tick();
    expect(high.onSubmit).toHaveBeenCalledTimes(1);
    expect(high.onSubmit).toHaveBeenLastCalledWith(pixelsForPoints(51, 8));
    expect(high.input.value).toBe("51");

    await unmount(mounted!);
    mounted = undefined;
    document.body.replaceChildren();
    const mixed = mountField({ valuePx: undefined, dpmm: 8 });
    expect(mixed.decrement.disabled).toBe(true);
    expect(mixed.increment.disabled).toBe(true);
    await draftValue(mixed.input, "50");
    expect(mixed.decrement.disabled).toBe(false);
    expect(mixed.increment.disabled).toBe(false);
    mixed.increment.click();
    await tick();
    expect(mixed.onSubmit).toHaveBeenCalledTimes(1);
    expect(mixed.onSubmit).toHaveBeenLastCalledWith(pixelsForPoints(51, 8));
    expect(mixed.input.value).toBe("51");
  });

  it("restores invalid or empty drafts without writing and steps from the current valid value", async () => {
    const low = mountField({ valuePx: pixelsForPoints(4, 8), dpmm: 8 });
    await draftValue(low.input, "");
    expect(low.decrement.disabled).toBe(true);
    low.input.dispatchEvent(new KeyboardEvent("keydown", { key: "ArrowDown", bubbles: true, cancelable: true }));
    await tick();
    expect(low.onSubmit).not.toHaveBeenCalled();
    expect(low.input.value).toBe("4");
    await setInput(low.input, "", "change");
    expect(low.onSubmit).not.toHaveBeenCalled();
    expect(low.input.value).toBe("4");

    await unmount(mounted!);
    mounted = undefined;
    document.body.replaceChildren();
    const empty = mountField({ valuePx: 32, dpmm: 8, maxPx: 999 });
    await draftValue(empty.input, "");
    empty.input.dispatchEvent(new KeyboardEvent("keydown", { key: "ArrowUp", bubbles: true, cancelable: true }));
    await tick();
    expect(empty.onSubmit).toHaveBeenCalledTimes(1);
    expect(empty.onSubmit).toHaveBeenLastCalledWith(pixelsForPoints(11.5, 8));
    expect(empty.input.value).toBe("11.5");

    await unmount(mounted!);
    mounted = undefined;
    document.body.replaceChildren();
    const outOfRange = mountField({ valuePx: 32, dpmm: 8, maxPx: 999 });
    await draftValue(outOfRange.input, "9999");
    outOfRange.decrement.click();
    await tick();
    expect(outOfRange.onSubmit).toHaveBeenCalledTimes(1);
    expect(outOfRange.onSubmit).toHaveBeenLastCalledWith(pixelsForPoints(11, 8));
    expect(outOfRange.input.value).toBe("11");

    await unmount(mounted!);
    mounted = undefined;
    document.body.replaceChildren();
    const restore = mountField({ valuePx: 32, dpmm: 8, maxPx: 999 });
    await setInput(restore.input, "", "change");
    expect(restore.onSubmit).not.toHaveBeenCalled();
    expect(restore.input.value).toBe("11.34");
  });

  it("groups a long press that starts from a valid draft and commits the first step directly", async () => {
    vi.useFakeTimers();
    const field = mountField({ valuePx: 32, dpmm: 8, maxPx: 999 });
    const groups: Array<symbol | undefined> = [];
    field.input.addEventListener("change", () => groups.push(activeNumberStep));
    field.input.value = "50";
    field.input.dispatchEvent(new Event("input", { bubbles: true }));
    vi.spyOn(document, "elementFromPoint").mockReturnValue(field.increment);
    field.increment.dispatchEvent(new PointerEvent("pointerdown", {
      isPrimary: true, button: 0, pointerId: 5, bubbles: true,
    }));
    vi.advanceTimersByTime(560);
    window.dispatchEvent(new PointerEvent("pointerup", { pointerId: 5 }));
    const submit = field.onSubmit as unknown as ReturnType<typeof vi.fn>;
    const count = submit.mock.calls.length;
    expect(count).toBeGreaterThanOrEqual(3);
    expect(submit.mock.calls[0][0]).toBe(pixelsForPoints(51, 8));
    expect(groups).toHaveLength(count);
    expect(groups[0]).toBeTypeOf("symbol");
    expect(new Set(groups).size).toBe(1);
    expect(Number(field.input.value)).toBeGreaterThan(51);
    vi.advanceTimersByTime(500);
    expect(field.onSubmit).toHaveBeenCalledTimes(count);
  });

  it("repeats the same undo group while holding a step button", async () => {
    vi.useFakeTimers();
    const field = mountField({ valuePx: pixelsForPoints(4, 8), dpmm: 8 });
    const groups: Array<symbol | undefined> = [];
    field.input.addEventListener("change", () => groups.push(activeNumberStep));
    vi.spyOn(document, "elementFromPoint").mockReturnValue(field.increment);
    field.increment.dispatchEvent(new PointerEvent("pointerdown", {
      isPrimary: true, button: 0, pointerId: 3, bubbles: true,
    }));
    vi.advanceTimersByTime(560);
    window.dispatchEvent(new PointerEvent("pointerup", { pointerId: 3 }));
    const submit = field.onSubmit as unknown as ReturnType<typeof vi.fn>;
    const count = submit.mock.calls.length;
    expect(count).toBeGreaterThanOrEqual(3);
    expect(field.input.value).not.toBe("4");
    expect(groups).toHaveLength(count);
    expect(groups[0]).toBeTypeOf("symbol");
    expect(new Set(groups).size).toBe(1);
    vi.advanceTimersByTime(500);
    expect(field.onSubmit).toHaveBeenCalledTimes(count);
  });

  it("keeps manual non-preset and 140 pt input legal, while double-click selects and wheel scrolls without editing", async () => {
    const field = mountField({ valuePx: 32, dpmm: 8, maxPx: 999 });
    await setInput(field.input, "140");
    expect(field.onSubmit).toHaveBeenCalledWith(pixelsForPoints(140, 8));
    expect(field.input.value).toBe("140");

    await setInput(field.input, "50");
    const select = vi.spyOn(field.input, "select").mockImplementation(() => {});
    field.input.dispatchEvent(new MouseEvent("dblclick", { bubbles: true, cancelable: true, button: 0 }));
    expect(select).toHaveBeenCalledTimes(1);
    expect(document.querySelector('[role="listbox"]')).toBeNull();
    expect(field.input.value).toBe("50");
    expect(field.onSubmit).toHaveBeenCalledTimes(2);

    const pane = document.createElement("div");
    pane.style.overflowY = "auto";
    Object.defineProperty(pane, "scrollHeight", { value: 300 });
    Object.defineProperty(pane, "clientHeight", { value: 100 });
    field.root.parentElement!.insertBefore(pane, field.root);
    pane.appendChild(field.root);
    field.input.focus();
    const wheel = new WheelEvent("wheel", { deltaY: 10, bubbles: true, cancelable: true });
    field.input.dispatchEvent(wheel);
    expect(wheel.defaultPrevented).toBe(true);
    expect(pane.scrollTop).toBe(10);
    expect(field.input.value).toBe("50");
    expect(field.onSubmit).toHaveBeenCalledTimes(2);
  });

  it("lays out separate rounded minus/plus buttons outside the tab order and keeps the value and preset trigger tabbable", () => {
    const field = mountField({ valuePx: pixelsForPoints(50, 8), dpmm: 8, maxPx: 999 });
    const controls = [...field.root.children];
    expect(controls).toHaveLength(2);
    const adjust = controls[0] as HTMLDivElement;
    const valueBox = controls[1] as HTMLDivElement;
    expect(adjust.classList.contains("fs-adjust")).toBe(true);
    expect(valueBox).toBe(field.valueBox);
    expect(valueBox.classList.contains("fs-value")).toBe(true);
    expect([...adjust.children]).toEqual([field.decrement, field.increment]);
    expect([...valueBox.children]).toEqual([
      valueBox.querySelector(".fs-measure"), field.input, field.openZone, field.trigger,
    ]);
    expect(field.root.classList.contains("number-field")).toBe(true);
    expect(field.root.classList.contains("font-size-field")).toBe(true);
    expect(field.decrement.classList.contains("decrement")).toBe(true);
    expect(field.increment.classList.contains("increment")).toBe(true);
    expect(field.trigger.classList.contains("dropdown")).toBe(true);
    expect(field.decrement.dataset.step).toBe("-1");
    expect(field.increment.dataset.step).toBe("1");
    expect(field.decrement.querySelector('svg[data-hugeicon="minus"]')).toBeTruthy();
    expect(field.increment.querySelector('svg[data-hugeicon="plus"]')).toBeTruthy();
    expect(field.trigger.querySelector('svg[data-hugeicon="down"]')).toBeTruthy();
    expect(field.decrement.tabIndex).toBe(-1);
    expect(field.increment.tabIndex).toBe(-1);
    expect(field.decrement.getAttribute("aria-label")).toBe(propsPanelText.en.text.fontSizeDecrease);
    expect(field.increment.getAttribute("aria-label")).toBe(propsPanelText.en.text.fontSizeIncrease);
    const focusables = [...field.root.querySelectorAll<HTMLElement>("button, input")]
      .filter((element) => !(element as HTMLButtonElement | HTMLInputElement).disabled && element.tabIndex >= 0);
    expect(focusables).toEqual([field.input, field.trigger]);

    const source = readFileSync("src/components/FontSizeField.svelte", "utf8");
    const style = source.slice(source.indexOf("<style>"), source.indexOf("</style>"));
    expect(style).toMatch(/\.font-size-field\s*\{[^}]*display:\s*flex/s);
    expect(style).toMatch(/\.font-size-field\s*\{[^}]*align-items:\s*stretch/s);
    expect(style).toMatch(/\.font-size-field\s*\{[^}]*gap:\s*6px/s);
    expect(style).toMatch(/\.font-size-field\s*\{[^}]*min-width:\s*0/s);
    expect(style).toMatch(/\.fs-adjust\s*\{[^}]*display:\s*flex[^}]*gap:\s*4px/s);
    expect(style).toMatch(/\.decrement,\s*\.increment\s*\{[^}]*width:\s*24px[^}]*border:\s*1px solid var\(--i7-input-border\)[^}]*border-radius:\s*var\(--i7-radius-field\)/s);
    expect(style).not.toMatch(/\.decrement\s*\{[^}]*border-right:\s*0/s);
    expect(style).not.toMatch(/\.increment\s*\{[^}]*border-left:/s);
    expect(style).toMatch(/\.fs-value\s*\{[^}]*display:\s*flex[^}]*border:\s*1px solid var\(--i7-input-border\)[^}]*border-radius:\s*var\(--i7-radius-field\)/s);
    expect(style).toMatch(/\.fs-input\s*\{[^}]*flex:\s*0 0 auto/s);
    expect(style).toMatch(/\.fs-input\s*\{[^}]*text-align:\s*left/s);
    expect(style).toMatch(/\.fs-input\s*\{[^}]*cursor:\s*text/s);
    expect(style).toMatch(/\.fs-input\s*\{[^}]*border:\s*0/s);
    expect(style).toMatch(/\.fs-open\s*\{[^}]*cursor:\s*pointer/s);
    expect(style).toMatch(/\.dropdown\s*\{[^}]*width:\s*18px/s);
    expect(style).toMatch(/\.fs-value\.editing\s+\.fs-open\s*\{[^}]*display:\s*none/s);
    expect(style).not.toMatch(/\.font-size-field[^{]*\{[^}]*overflow:\s*hidden/s);
    expect(style).toMatch(/\.dropdown\[aria-expanded="true"\][^}]*z-index:\s*77/s);
    expect(style).toMatch(/\.fs-scrim[^}]*z-index:\s*75/s);
    expect(style).toMatch(/\.fs-menu[^}]*position:\s*fixed/s);
    expect(style).toMatch(/\.fs-menu\s*\{[^}]*background:\s*var\(--i7-dialog\)[^}]*box-shadow:\s*none/s);
    expect(style).not.toMatch(/\.fs-menu\s*\{[^}]*min-width:\s*88px/s);
    expect(style).not.toMatch(/\.fs-menu\s*\{[^}]*max-width/s);
    expect(style).toMatch(/\.fs-menu \[role="option"\]:hover:not\(:disabled\):not\(\[aria-selected="true"\]\)\s*\{[^}]*background:\s*var\(--i7-hover\)/s);
    expect(style).toMatch(/\.fs-menu \[role="option"\]\[aria-selected="true"\]\s*\{[^}]*background:\s*var\(--i7-open-bg\)[^}]*color:\s*var\(--i7-selected-text\)[^}]*border-color:\s*var\(--i7-selected-border\)/s);
    expect(style).toMatch(/\.fs-menu \[role="option"\]:focus-visible\s*\{[^}]*outline:\s*2px solid var\(--i7-focus\)/s);
  });

  it("uses the scoped value font-size variable for both the input and hidden sizer with a 12.5px fallback", () => {
    const source = readFileSync("src/components/FontSizeField.svelte", "utf8");
    const style = source.slice(source.indexOf("<style>"), source.indexOf("</style>"));
    expect(style).toMatch(/\.fs-measure\s*\{[^}]*font-size:\s*var\(--fs-value-font-size,\s*12\.5px\)/s);
    expect(style).toMatch(/\.fs-input\s*\{[^}]*font-size:\s*var\(--fs-value-font-size,\s*12\.5px\)/s);
    expect(style).toMatch(/\.fs-menu \[role="option"\]\s*\{[^}]*font:\s*12px var\(--font-mono\)/s);
    expect(style).toMatch(/\.decrement,\s*\.increment\s*\{[^}]*width:\s*24px/s);
    expect(style).toMatch(/\.fs-adjust\s*\{[^}]*gap:\s*4px/s);
  });

  it("keeps both open targets and step buttons inert when the value is disabled", async () => {
    const field = mountField({ valuePx: pixelsForPoints(12, 8), disabled: true });
    for (const target of [field.input, field.trigger, field.decrement, field.increment]) {
      expect(target.disabled).toBe(true);
      target.click();
    }
    field.openZone.click();
    await tick();
    expect(field.trigger.getAttribute("aria-expanded")).toBe("false");
    expect(field.root.querySelector('[role="listbox"]')).toBeNull();
    expect(field.input.value).toBe("12");
    expect(field.onSubmit).not.toHaveBeenCalled();
  });

  it("opens from the arrow, lists all 68 presets, highlights and selects", async () => {
    const field = mountField({ valuePx: pixelsForPoints(51, 8), dpmm: 8 });
    field.input.click();
    expect(document.querySelector('[role="listbox"]')).toBeNull();
    expect(field.trigger.getAttribute("aria-haspopup")).toBe("listbox");
    expect(field.trigger.getAttribute("aria-expanded")).toBe("false");

    field.trigger.click();
    await tick();
    const menu = document.querySelector<HTMLDivElement>('[role="listbox"]')!;
    expect(menu).toBeTruthy();
    expect(menu.getAttribute("aria-label")).toBe(propsPanelText.en.text.fontSizePresets);
    expect(field.trigger.getAttribute("aria-expanded")).toBe("true");
    const options = [...menu.querySelectorAll<HTMLButtonElement>('[role="option"]')];
    expect(options).toHaveLength(68);
    expect(options[0].textContent).toBe("4 pt");
    expect(options.at(-1)!.textContent).toBe("130 pt");
    expect(menu.textContent).not.toContain("140 pt");
    expect(options.filter(option => option.getAttribute("aria-selected") === "true")
      .map(option => option.textContent)).toEqual(["51 pt"]);
    expect(menu.querySelectorAll("svg")).toHaveLength(0);
    expect(field.onSubmit).not.toHaveBeenCalled();

    options.find(option => option.dataset.fontSizePreset === "48")!.click();
    await tick();
    expect(field.onSubmit).toHaveBeenCalledWith(pixelsForPoints(48, 8));
    expect(field.input.value).toBe("48");
    expect(document.querySelector('[role="listbox"]')).toBeNull();
    expect(document.activeElement).toBe(field.trigger);
  });

  it("aligns the popover to the whole number+arrow box, tracks resize and narrow viewports, and closes outside or with Escape", async () => {
    const field = mountField({ valuePx: pixelsForPoints(130, 8), dpmm: 8 });
    const originalWidth = window.innerWidth;
    const originalHeight = window.innerHeight;
    Object.defineProperty(window, "innerWidth", { configurable: true, value: 320 });
    Object.defineProperty(window, "innerHeight", { configurable: true, value: 300 });
    try {
      field.trigger.click();
      await tick();
      const menu = document.querySelector<HTMLDivElement>('[role="listbox"]')!;
      expect(menu.scrollTop).toBeGreaterThan(0);
      expect(menu.querySelectorAll("svg")).toHaveLength(0);
      const box = vi.spyOn(field.valueBox, "getBoundingClientRect").mockReturnValue({
        x: 196.25, y: 276, left: 196.25, top: 276, right: 294.75, bottom: 308, width: 98.5, height: 32, toJSON: () => ({}),
      } as DOMRect);
      // The old anchor (the small arrow) is deliberately different: alignment
      // must follow the whole box outer edges, not the arrow.
      vi.spyOn(field.trigger, "getBoundingClientRect").mockReturnValue({
        x: 276, y: 276, left: 276, top: 276, right: 294.75, bottom: 308, width: 18.75, height: 32, toJSON: () => ({}),
      } as DOMRect);
      vi.spyOn(menu, "getBoundingClientRect").mockReturnValue({
        x: 0, y: 0, left: 0, top: 0, right: 98.5, bottom: 240, width: 98.5, height: 240, toJSON: () => ({}),
      } as DOMRect);
      window.dispatchEvent(new Event("resize"));
      await tick();
      expect(menu.style.left).toBe("196.25px");
      expect(menu.style.width).toBe("98.5px");
      expect(Number.parseFloat(menu.style.left) + Number.parseFloat(menu.style.width)).toBeCloseTo(294.75, 6);
      expect(menu.style.top).toBe("32px");
      expect(menu.dataset.placement).toBe("above");
      expect(menu.style.visibility).toBe("visible");

      box.mockReturnValue({
        x: 40.5, y: 120, left: 40.5, top: 120, right: 149.375, bottom: 152, width: 108.875, height: 32, toJSON: () => ({}),
      } as DOMRect);
      vi.spyOn(menu, "getBoundingClientRect").mockReturnValue({
        x: 0, y: 0, left: 0, top: 0, right: 108.875, bottom: 120, width: 108.875, height: 120, toJSON: () => ({}),
      } as DOMRect);
      window.dispatchEvent(new Event("resize"));
      await tick();
      expect(menu.style.left).toBe("40.5px");
      expect(menu.style.width).toBe("108.875px");
      expect(menu.style.top).toBe("156px");
      expect(menu.dataset.placement).toBe("below");

      document.body.dispatchEvent(new MouseEvent("click", { bubbles: true }));
      await tick();
      expect(document.querySelector('[role="listbox"]')).toBeNull();

      // A narrow viewport keeps the exact box edges when the box fits and
      // only clamps when the box itself would leave the viewport.
      Object.defineProperty(window, "innerWidth", { configurable: true, value: 320 });
      box.mockReturnValue({
        x: 12.25, y: 100, left: 12.25, top: 100, right: 311.75, bottom: 132, width: 299.5, height: 32, toJSON: () => ({}),
      } as DOMRect);
      field.trigger.click();
      await tick();
      const narrow = document.querySelector<HTMLDivElement>('[role="listbox"]')!;
      expect(narrow.style.left).toBe("12.25px");
      expect(narrow.style.width).toBe("299.5px");
      expect(Number.parseFloat(narrow.style.left) + Number.parseFloat(narrow.style.width)).toBeCloseTo(311.75, 6);
      narrow.dispatchEvent(new KeyboardEvent("keydown", { key: "Escape", bubbles: true, cancelable: true }));
      await tick();
      expect(document.querySelector('[role="listbox"]')).toBeNull();
      expect(document.activeElement).toBe(field.trigger);

      field.trigger.focus();
      field.trigger.dispatchEvent(new KeyboardEvent("keydown", { key: "ArrowDown", bubbles: true, cancelable: true }));
      await tick();
      const opened = document.querySelector<HTMLDivElement>('[role="listbox"]')!;
      expect(opened).toBeTruthy();
      const focused = document.activeElement as HTMLButtonElement;
      expect(focused.getAttribute("role")).toBe("option");
      expect(focused.dataset.fontSizePreset).toBe("130");
      opened.dispatchEvent(new KeyboardEvent("keydown", { key: "Home", bubbles: true, cancelable: true }));
      expect((document.activeElement as HTMLElement).dataset.fontSizePreset).toBe("4");
      opened.dispatchEvent(new KeyboardEvent("keydown", { key: "End", bubbles: true, cancelable: true }));
      expect((document.activeElement as HTMLElement).dataset.fontSizePreset).toBe("130");
      opened.dispatchEvent(new KeyboardEvent("keydown", { key: "ArrowUp", bubbles: true, cancelable: true }));
      expect((document.activeElement as HTMLElement).dataset.fontSizePreset).toBe("120");
      opened.dispatchEvent(new KeyboardEvent("keydown", { key: "Enter", bubbles: true, cancelable: true }));
      await tick();
      expect(field.onSubmit).toHaveBeenLastCalledWith(pixelsForPoints(120, 8));
      expect(field.input.value).toBe("120");
      expect(document.querySelector('[role="listbox"]')).toBeNull();
      expect(document.activeElement).toBe(field.trigger);

      field.trigger.dispatchEvent(new KeyboardEvent("keydown", { key: "Enter", bubbles: true, cancelable: true }));
      await tick();
      const reopened = document.querySelector<HTMLDivElement>('[role="listbox"]')!;
      expect(reopened).toBeTruthy();
      reopened.dispatchEvent(new KeyboardEvent("keydown", { key: "Escape", bubbles: true, cancelable: true }));
      await tick();
      expect(document.querySelector('[role="listbox"]')).toBeNull();
      expect(document.activeElement).toBe(field.trigger);
    } finally {
      Object.defineProperty(window, "innerWidth", { configurable: true, value: originalWidth });
      Object.defineProperty(window, "innerHeight", { configurable: true, value: originalHeight });
    }
  });

  it("keeps a centered short-window menu beside the whole box, closes in place without writing and still selects presets", async () => {
    const originalWidth = window.innerWidth;
    const originalHeight = window.innerHeight;
    const viewport = { width: 980, height: 340 };
    const box: LayoutBox = { left: 870.8125, top: 154.375, width: 95.1875, height: 31 };
    setViewportSize(viewport.width, viewport.height);
    installLayoutProbe(() => box, () => viewport);
    const boxRect = () => rect(box.top, box.top + box.height, box.left, box.left + box.width);
    const elementAt = (field: ReturnType<typeof mountField>, x: number, y: number): Element => {
      const triggerRect = boxRect();
      const triggerLeft = triggerRect.right - 18;
      if (x >= triggerLeft && x <= triggerRect.right && y >= triggerRect.top && y <= triggerRect.bottom) {
        return field.trigger;
      }
      const menu = document.querySelector<HTMLDivElement>(".fs-menu");
      if (menu) {
        const menuRect = menu.getBoundingClientRect();
        if (x >= menuRect.left && x <= menuRect.right && y >= menuRect.top && y <= menuRect.bottom) {
          const option = [...menu.querySelectorAll<HTMLButtonElement>('[role="option"]')]
            .find((candidate) => {
              const candidateRect = candidate.getBoundingClientRect();
              return x >= candidateRect.left && x <= candidateRect.right &&
                y >= candidateRect.top && y <= candidateRect.bottom;
            });
          return option ?? menu;
        }
      }
      const scrim = document.querySelector<HTMLDivElement>(".fs-scrim");
      if (scrim) return scrim;
      return field.openZone;
    };
    const blankPoint = { x: box.left + 64.34375, y: box.top + 15.5 };
    const arrowPoint = { x: box.left + box.width - 9, y: box.top + 15.5 };
    try {
      const field = mountField({ valuePx: 32, dpmm: 8, maxPx: 999 });
      expect(field.input.value).toBe("11.34");

      expect(elementAt(field, blankPoint.x, blankPoint.y)).toBe(field.openZone);
      field.openZone.click();
      await tick();
      const menu = document.querySelector<HTMLDivElement>('[role="listbox"]')!;
      const menuRect = menu.getBoundingClientRect();
      const fieldRect = boxRect();
      expect(menu.style.left).toBe("870.8125px");
      expect(menu.style.width).toBe("95.1875px");
      expect(menu.dataset.placement).toBe("below");
      // Both sides are short; the larger lower side gets the list with a 4px
      // gap, 8px viewport margin, dynamic height cap and the rest scrollable.
      expect(menu.style.maxHeight).toBe("142.625px");
      expect(menuRect.height).toBeCloseTo(142.625, 6);
      expect(menuRect.top).toBeCloseTo(fieldRect.bottom + 4, 6);
      expect(menuRect.bottom).toBeCloseTo(viewport.height - 8, 6);
      expect(menuRect.top >= fieldRect.bottom || menuRect.bottom <= fieldRect.top).toBe(true);
      const focused = document.activeElement as HTMLButtonElement;
      expect(focused.getAttribute("role")).toBe("option");
      const focusedRect = focused.getBoundingClientRect();
      expect(focusedRect.top).toBeGreaterThanOrEqual(menuRect.top);
      expect(focusedRect.bottom).toBeLessThanOrEqual(menuRect.bottom);
      expect(menu.scrollTop).toBeGreaterThan(0);

      // Clicking the original blank position must only close the open list.
      const dismiss = elementAt(field, blankPoint.x, blankPoint.y);
      expect(dismiss.classList.contains("fs-scrim")).toBe(true);
      dismiss.dispatchEvent(new MouseEvent("click", { bubbles: true, cancelable: true }));
      await tick();
      expect(document.querySelector('[role="listbox"]')).toBeNull();
      expect(field.onSubmit).not.toHaveBeenCalled();
      expect(field.input.value).toBe("11.34");

      // The arrow at its original position also closes without writing.
      field.openZone.click();
      await tick();
      expect(document.querySelector('[role="listbox"]')).toBeTruthy();
      const arrowTarget = elementAt(field, arrowPoint.x, arrowPoint.y);
      expect(arrowTarget).toBe(field.trigger);
      arrowTarget.dispatchEvent(new MouseEvent("click", { bubbles: true, cancelable: true }));
      await tick();
      expect(document.querySelector('[role="listbox"]')).toBeNull();
      expect(field.onSubmit).not.toHaveBeenCalled();
      expect(field.input.value).toBe("11.34");

      // Reopening still allows choosing a preset from the capped list.
      field.openZone.click();
      await tick();
      const reopened = document.querySelector<HTMLDivElement>('[role="listbox"]')!;
      reopened.querySelector<HTMLButtonElement>('[data-font-size-preset="10.5"]')!.click();
      await tick();
      expect(field.onSubmit).toHaveBeenCalledTimes(1);
      expect(field.onSubmit).toHaveBeenCalledWith(pixelsForPoints(10.5, 8));
      expect(field.input.value).toBe("10.5");
      expect(document.querySelector('[role="listbox"]')).toBeNull();

      // The same short-window click path protects the mixed placeholder from
      // accidentally applying a preset such as 6.5 pt.
      await unmount(mounted!);
      mounted = undefined;
      document.body.replaceChildren();
      const mixed = mountField({ valuePx: undefined, dpmm: 8, maxPx: 999 });
      expect(mixed.input.value).toBe("");
      mixed.openZone.click();
      await tick();
      const mixedMenu = document.querySelector<HTMLDivElement>('[role="listbox"]')!;
      expect(mixedMenu.style.maxHeight).toBe("142.625px");
      expect(mixedMenu.getBoundingClientRect().top).toBeCloseTo(boxRect().bottom + 4, 6);
      const mixedDismiss = elementAt(mixed, blankPoint.x, blankPoint.y);
      expect(mixedDismiss.classList.contains("fs-scrim")).toBe(true);
      mixedDismiss.dispatchEvent(new MouseEvent("click", { bubbles: true, cancelable: true }));
      await tick();
      expect(document.querySelector('[role="listbox"]')).toBeNull();
      expect(mixed.onSubmit).not.toHaveBeenCalled();
      expect(mixed.input.value).toBe("");
      expect(mixed.input.placeholder).toBe(propsPanelText.en.text.sizeMixed);
    } finally {
      setViewportSize(originalWidth, originalHeight);
    }
  });

  it("prefers below then above, caps on the roomier side and recovers across resize and reposition", async () => {
    const originalWidth = window.innerWidth;
    const originalHeight = window.innerHeight;
    const viewport = { width: 980, height: 700 };
    const box: LayoutBox = { left: 200, top: 300, width: 100, height: 31 };
    setViewportSize(viewport.width, viewport.height);
    installLayoutProbe(() => box, () => viewport);
    const resizeTo = async (width: number, height: number) => {
      viewport.width = width;
      viewport.height = height;
      setViewportSize(width, height);
      window.dispatchEvent(new Event("resize"));
      await tick();
    };
    const moveBox = async (top: number) => {
      box.top = top;
      window.dispatchEvent(new Event("resize"));
      await tick();
    };
    const popover = () => {
      const menu = document.querySelector<HTMLDivElement>('[role="listbox"]')!;
      const menuRect = menu.getBoundingClientRect();
      const fieldTop = box.top;
      const fieldBottom = box.top + box.height;
      return { menu, menuRect, fieldTop, fieldBottom };
    };
    try {
      const field = mountField({ valuePx: 32, dpmm: 8, maxPx: 999 });
      field.trigger.click();
      await tick();

      // With room on both sides, keep the lower side first at full height.
      let view = popover();
      expect(view.menu.style.left).toBe("200px");
      expect(view.menu.style.width).toBe("100px");
      expect(view.menu.dataset.placement).toBe("below");
      expect(view.menu.style.top).toBe(`${300 + 31 + 4}px`);
      expect(view.menu.style.maxHeight).toBe("");
      expect(view.menuRect.height).toBe(240);
      expect(view.menuRect.top).toBeCloseTo(view.fieldBottom + 4, 6);
      expect(view.menuRect.bottom).toBeLessThanOrEqual(viewport.height - 8);

      // Too little room below flips above when the whole list fits there.
      await moveBox(500);
      view = popover();
      expect(view.menu.dataset.placement).toBe("above");
      expect(view.menu.style.maxHeight).toBe("");
      expect(view.menuRect.height).toBe(240);
      expect(view.menu.style.top).toBe(`${500 - 4 - 240}px`);
      expect(view.menuRect.top).toBeGreaterThanOrEqual(8);
      expect(view.menuRect.bottom).toBeLessThanOrEqual(view.fieldTop - 4);

      // Neither side fits: choose the larger lower space and cap/scroll there.
      await resizeTo(980, 340);
      await moveBox(100);
      view = popover();
      expect(view.menu.dataset.placement).toBe("below");
      expect(view.menu.style.top).toBe(`${100 + 31 + 4}px`);
      expect(view.menu.style.maxHeight).toBe("197px");
      expect(view.menuRect.height).toBe(197);
      expect(view.menuRect.top).toBeCloseTo(view.fieldBottom + 4, 6);
      expect(view.menuRect.bottom).toBeCloseTo(332, 6);
      expect(view.menuRect.top).toBeGreaterThanOrEqual(view.fieldBottom + 4);
      expect(view.menuRect.bottom).toBeLessThanOrEqual(340 - 8);

      // Re-positioning with the same geometry does not drift or flicker sides.
      window.dispatchEvent(new Event("resize"));
      await tick();
      window.dispatchEvent(new Event("resize"));
      await tick();
      view = popover();
      expect(view.menu.dataset.placement).toBe("below");
      expect(view.menu.style.top).toBe("135px");
      expect(view.menu.style.maxHeight).toBe("197px");
      expect(view.menuRect.height).toBe(197);

      // Growing the window clears the old cap and restores the full list.
      await resizeTo(980, 700);
      view = popover();
      expect(view.menu.dataset.placement).toBe("below");
      expect(view.menu.style.top).toBe("135px");
      expect(view.menu.style.maxHeight).toBe("");
      expect(view.menuRect.height).toBe(240);
      expect(view.menuRect.bottom).toBeLessThanOrEqual(700 - 8);

      // Larger upper space is used when the box sits low in a short window.
      await resizeTo(980, 340);
      await moveBox(210);
      view = popover();
      expect(view.menu.dataset.placement).toBe("above");
      expect(view.menu.style.maxHeight).toBe("198px");
      expect(view.menuRect.height).toBe(198);
      expect(view.menu.style.top).toBe("8px");
      expect(view.menuRect.top).toBeGreaterThanOrEqual(8);
      expect(view.menuRect.bottom).toBeCloseTo(206, 6);
      expect(view.menuRect.bottom).toBeLessThanOrEqual(view.fieldTop - 4);

      // Moving down gives the upper side full height again with no stale cap.
      await moveBox(300);
      view = popover();
      expect(view.menu.dataset.placement).toBe("above");
      expect(view.menu.style.maxHeight).toBe("");
      expect(view.menuRect.height).toBe(240);
      expect(view.menu.style.top).toBe("56px");
      expect(view.menuRect.top).toBeGreaterThanOrEqual(8);
      expect(view.menuRect.bottom).toBeLessThanOrEqual(view.fieldTop - 4);
      expect(field.onSubmit).not.toHaveBeenCalled();
    } finally {
      setViewportSize(originalWidth, originalHeight);
    }
  });

  it("keeps the End-focused preset visible after shrinking the window, confirms on Enter, and stays in the viewport when the trigger leaves it", async () => {
    const originalWidth = window.innerWidth;
    const originalHeight = window.innerHeight;
    const viewport = { width: 980, height: 500 };
    const box: LayoutBox = { left: 660, top: 179.375, width: 95.1875, height: 31 };
    setViewportSize(viewport.width, viewport.height);
    installLayoutProbe(() => box, () => viewport);
    const resizeTo = async (height: number) => {
      viewport.height = height;
      setViewportSize(viewport.width, height);
      window.dispatchEvent(new Event("resize"));
      await tick();
    };
    const key = (menu: HTMLDivElement, name: string) => menu.dispatchEvent(
      new KeyboardEvent("keydown", { key: name, bubbles: true, cancelable: true }));
    try {
      const field = mountField({ valuePx: 32, dpmm: 8, maxPx: 999 });
      expect(field.input.value).toBe("11.34");
      field.trigger.click();
      await tick();
      const menu = document.querySelector<HTMLDivElement>('[role="listbox"]')!;
      key(menu, "End");
      const focused = document.activeElement as HTMLButtonElement;
      expect(focused.dataset.fontSizePreset).toBe("130");
      const tallScroll = menu.scrollTop;
      expect(tallScroll).toBeGreaterThan(0);

      // 980 x 500 -> 980 x 340 flips the capped list above the box. Keep the
      // same focused 130 pt option visible without writing or losing focus.
      await resizeTo(340);
      expect(document.querySelector('[role="listbox"]')).toBe(menu);
      expect(document.activeElement).toBe(focused);
      expect(menu.dataset.placement).toBe("above");
      expect(menu.style.maxHeight).toBe("167.375px");
      const menuRect = menu.getBoundingClientRect();
      expect(menuRect.top).toBeCloseTo(8, 6);
      expect(menuRect.bottom).toBeCloseTo(box.top - 4, 6);
      const optionRect = focused.getBoundingClientRect();
      expect(optionRect.top).toBeGreaterThanOrEqual(menuRect.top);
      expect(optionRect.bottom).toBeLessThanOrEqual(menuRect.bottom);
      expect(menu.scrollTop).toBeGreaterThan(tallScroll);
      expect(field.onSubmit).not.toHaveBeenCalled();
      expect(field.input.value).toBe("11.34");

      // The visible focused option still confirms normally.
      key(menu, "Enter");
      await tick();
      expect(field.onSubmit).toHaveBeenCalledTimes(1);
      expect(field.onSubmit).toHaveBeenCalledWith(pixelsForPoints(130, 8));
      expect(field.input.value).toBe("130");
      expect(document.querySelector('[role="listbox"]')).toBeNull();
      expect(document.activeElement).toBe(field.trigger);

      // Edge: the whole trigger moves below a shortened viewport. Keep the
      // menu within the visible edges and the focused option visible, with
      // no write caused by the resize.
      await resizeTo(650);
      box.top = 361.375;
      field.trigger.click();
      await tick();
      const reopened = document.querySelector<HTMLDivElement>('[role="listbox"]')!;
      key(reopened, "End");
      expect((document.activeElement as HTMLElement).dataset.fontSizePreset).toBe("130");
      await resizeTo(340);
      const edgeMenu = document.querySelector<HTMLDivElement>('[role="listbox"]')!;
      expect(edgeMenu).toBe(reopened);
      const edgeFocused = document.activeElement as HTMLButtonElement;
      expect(edgeFocused.dataset.fontSizePreset).toBe("130");
      const edgeMenuRect = edgeMenu.getBoundingClientRect();
      const edgeOptionRect = edgeFocused.getBoundingClientRect();
      expect(edgeMenuRect.top).toBeGreaterThanOrEqual(8);
      expect(edgeMenuRect.bottom).toBeLessThanOrEqual(340 - 8);
      expect(edgeOptionRect.top).toBeGreaterThanOrEqual(edgeMenuRect.top);
      expect(edgeOptionRect.bottom).toBeLessThanOrEqual(edgeMenuRect.bottom);
      expect(field.onSubmit).toHaveBeenCalledTimes(1);
      expect(field.input.value).toBe("130");
      key(edgeMenu, "Escape");
      await tick();
      expect(document.querySelector('[role="listbox"]')).toBeNull();
      expect(document.activeElement).toBe(field.trigger);
    } finally {
      setViewportSize(originalWidth, originalHeight);
    }
  });

  it("fits the unedited number to its display text and separates number focus from the list-open zone", async () => {
    const widthFor = async (overrides: Parameters<typeof mountField>[0]) => {
      if (mounted) await unmount(mounted);
      mounted = undefined;
      document.body.replaceChildren();
      const field = mountField(overrides);
      return field;
    };
    const four = await widthFor({ valuePx: pixelsForPoints(4, 8), dpmm: 8, maxPx: 999 });
    expect(four.input.readOnly).toBe(true);
    expect(four.input.style.width).toMatch(/px$/);
    const widthFour = Number.parseFloat(four.input.style.width);
    expect(widthFour).toBeGreaterThan(0);
    expect(four.openZone.getAttribute("aria-hidden")).toBe("true");
    expect(four.decrement.disabled).toBe(true);
    expect(four.increment.disabled).toBe(false);
    four.input.click();
    await tick();
    expect(four.input.readOnly).toBe(true);
    expect(document.querySelector('[role="listbox"]')).toBeNull();
    expect(four.onSubmit).not.toHaveBeenCalled();
    four.openZone.click();
    await tick();
    expect(document.querySelector('[role="listbox"]')).toBeTruthy();
    expect(four.input.readOnly).toBe(true);
    expect(four.onSubmit).not.toHaveBeenCalled();
    four.openZone.click();
    await tick();
    expect(document.querySelector('[role="listbox"]')).toBeNull();
    four.openZone.dispatchEvent(new MouseEvent("dblclick", { bubbles: true, cancelable: true, button: 0 }));
    await tick();
    expect(four.input.readOnly).toBe(true);
    expect(document.querySelector('[role="listbox"]')).toBeNull();

    const decimal = await widthFor({ valuePx: pixelsForPoints(50.5, 8), dpmm: 8, maxPx: 999 });
    const widthDecimal = Number.parseFloat(decimal.input.style.width);
    const half = await widthFor({ valuePx: pixelsForPoints(50, 8), dpmm: 8, maxPx: 999 });
    const widthHalf = Number.parseFloat(half.input.style.width);
    expect(widthDecimal).toBeGreaterThan(widthHalf);
    const mixed = await widthFor({ valuePx: undefined, dpmm: 8, maxPx: 999 });
    expect(mixed.input.value).toBe("");
    expect(mixed.input.placeholder).toBe(propsPanelText.en.text.sizeMixed);
    const widthMixed = Number.parseFloat(mixed.input.style.width);
    expect(widthMixed).toBeGreaterThan(0);
    expect(widthMixed).toBeGreaterThan(widthHalf);

    // Real layout measurement uses the hidden sizer text width plus the
    // small horizontal padding/margin reserve.
    if (mounted) await unmount(mounted);
    mounted = undefined;
    document.body.replaceChildren();
    vi.spyOn(HTMLElement.prototype, "getBoundingClientRect").mockImplementation(function (this: HTMLElement) {
      if (this.classList.contains("fs-measure")) return rect(0, 0, 0, 17.25);
      return { x: 0, y: 0, left: 0, top: 0, right: 0, bottom: 0, width: 0, height: 0, toJSON: () => ({}) } as DOMRect;
    });
    const measured = mountField({ valuePx: pixelsForPoints(50.5, 8), dpmm: 8, maxPx: 999 });
    expect(measured.input.style.width).toBe("31.25px");
  });

  it("enters editing with Enter and number double-click, selects all and keeps editing clicks inside the input", async () => {
    const field = mountField({ valuePx: pixelsForPoints(50, 8), dpmm: 8, maxPx: 999 });
    const select = vi.spyOn(field.input, "select").mockImplementation(() => {});
    const primaryDouble = () => field.input.dispatchEvent(
      new MouseEvent("dblclick", { bubbles: true, cancelable: true, button: 0 }));

    primaryDouble();
    expect(field.input.readOnly).toBe(false);
    expect(select).toHaveBeenCalledTimes(1);
    expect(document.querySelector('[role="listbox"]')).toBeNull();
    expect(field.onSubmit).not.toHaveBeenCalled();
    await tick();
    expect(field.valueBox.classList.contains("editing")).toBe(true);

    // A normal click inside the editing input, including blank space after the
    // digits, must not open the list; the arrow still can.
    field.input.click();
    field.openZone.click();
    await tick();
    expect(document.querySelector('[role="listbox"]')).toBeNull();
    expect(field.input.readOnly).toBe(false);
    field.trigger.click();
    await tick();
    expect(document.querySelector('[role="listbox"]')).toBeTruthy();
    field.trigger.click();
    await tick();
    expect(document.querySelector('[role="listbox"]')).toBeNull();

    // Escape cancels the live draft without writing and leaves edit mode.
    primaryDouble();
    field.input.value = "77";
    field.input.dispatchEvent(new Event("input", { bubbles: true }));
    await tick();
    field.input.dispatchEvent(new KeyboardEvent("keydown", { key: "Escape", bubbles: true, cancelable: true }));
    await tick();
    expect(field.input.readOnly).toBe(true);
    expect(field.valueBox.classList.contains("editing")).toBe(false);
    expect(field.input.value).toBe("50");
    expect(field.onSubmit).not.toHaveBeenCalled();

    const f2 = new KeyboardEvent("keydown", { key: "F2", bubbles: true, cancelable: true });
    field.input.focus();
    field.input.dispatchEvent(f2);
    await tick();
    expect(f2.defaultPrevented).toBe(false);
    expect(field.input.readOnly).toBe(true);

    // Enter selects the display value; Enter commits the typed draft and
    // returns to the readable fitted state.
    field.input.focus();
    select.mockClear();
    field.input.dispatchEvent(new KeyboardEvent("keydown", { key: "Enter", bubbles: true, cancelable: true }));
    expect(field.input.readOnly).toBe(false);
    expect(select).toHaveBeenCalledTimes(1);
    field.input.value = "20";
    field.input.dispatchEvent(new Event("input", { bubbles: true }));
    await tick();
    field.input.dispatchEvent(new KeyboardEvent("keydown", { key: "Enter", bubbles: true, cancelable: true }));
    await tick();
    expect(field.onSubmit).toHaveBeenCalledTimes(1);
    expect(field.onSubmit).toHaveBeenLastCalledWith(pixelsForPoints(20, 8));
    expect(field.input.value).toBe("20");
    expect(field.input.readOnly).toBe(true);

    // Enter on a focused unedited field starts editing and selects all.
    field.input.focus();
    select.mockClear();
    field.input.dispatchEvent(new KeyboardEvent("keydown", { key: "Enter", bubbles: true, cancelable: true }));
    expect(field.input.readOnly).toBe(false);
    expect(select).toHaveBeenCalledTimes(1);
    expect(field.onSubmit).toHaveBeenCalledTimes(1);
    field.input.dispatchEvent(new Event("blur"));
    await tick();
    expect(field.input.readOnly).toBe(true);
  });

  it("keeps field keyboard events from reaching canvas shortcuts while Tab still moves focus", async () => {
    const field = mountField({ valuePx: pixelsForPoints(50, 8), dpmm: 8, maxPx: 999 });
    const seen = vi.fn();
    // App listens on window; events handled inside the field must not reach it.
    window.addEventListener("keydown", seen);
    try {
      field.decrement.dispatchEvent(new KeyboardEvent("keydown", { key: "Delete", bubbles: true, cancelable: true }));
      field.increment.dispatchEvent(new KeyboardEvent("keydown", { key: "ArrowDown", bubbles: true, cancelable: true }));
      field.trigger.dispatchEvent(new KeyboardEvent("keydown", { key: "ArrowLeft", bubbles: true, cancelable: true }));
      field.input.focus();
      field.input.dispatchEvent(new KeyboardEvent("keydown", { key: "Escape", bubbles: true, cancelable: true }));
      expect(seen).not.toHaveBeenCalled();
      field.input.dispatchEvent(new KeyboardEvent("keydown", { key: "Tab", bubbles: true, cancelable: true }));
      expect(seen).toHaveBeenCalledTimes(1);
    } finally {
      window.removeEventListener("keydown", seen);
    }
  });

  it("allows mixed multiselect manual input through edit mode with decimals", async () => {
    const field = mountField({ valuePx: undefined, dpmm: 8 });
    expect(field.input.readOnly).toBe(true);
    expect(field.input.placeholder).toBe(propsPanelText.en.text.sizeMixed);
    field.input.dispatchEvent(new MouseEvent("dblclick", { bubbles: true, cancelable: true, button: 0 }));
    expect(field.input.readOnly).toBe(false);
    field.input.value = "30.5";
    field.input.dispatchEvent(new Event("input", { bubbles: true }));
    await tick();
    field.input.dispatchEvent(new Event("change", { bubbles: true }));
    await tick();
    expect(field.onSubmit).toHaveBeenCalledWith(pixelsForPoints(30.5, 8));
    expect(field.input.value).toBe("30.5");
    expect(field.input.readOnly).toBe(true);
  });

  it("closes the open list when its scrolling panel moves behind it", async () => {
    const field = mountField({ valuePx: pixelsForPoints(50, 8), dpmm: 8 });
    const pane = document.createElement("div");
    pane.style.overflowY = "auto";
    Object.defineProperty(pane, "scrollHeight", { value: 800 });
    Object.defineProperty(pane, "clientHeight", { value: 200 });
    field.root.parentElement!.insertBefore(pane, field.root);
    pane.appendChild(field.root);
    field.trigger.click();
    await tick();
    expect(document.querySelector('[role="listbox"]')).toBeTruthy();
    pane.dispatchEvent(new Event("scroll"));
    await tick();
    expect(document.querySelector('[role="listbox"]')).toBeNull();
  });

  it("handles mixed values and disables presets beyond pixel bounds without writing", async () => {
    const mixed = mountField({ valuePx: undefined, dpmm: 8 });
    expect(mixed.root.querySelector<HTMLInputElement>("#fs-test")!.value).toBe("");
    expect(mixed.root.querySelector<HTMLInputElement>("#fs-test")!.placeholder).toBe(propsPanelText.en.text.sizeMixed);
    expect(mixed.decrement.disabled).toBe(true);
    expect(mixed.increment.disabled).toBe(true);
    await setInput(mixed.input, "");
    expect(mixed.onSubmit).not.toHaveBeenCalled();
    mixed.trigger.click();
    await tick();
    const mixedMenu = document.querySelector<HTMLDivElement>('[role="listbox"]')!;
    const preset = mixedMenu.querySelector<HTMLButtonElement>('[data-font-size-preset="51"]')!;
    preset.click();
    await tick();
    expect(mixed.onSubmit).toHaveBeenCalledWith(pixelsForPoints(51, 8));
    expect(mixed.input.value).toBe("51");

    await unmount(mounted!);
    mounted = undefined;
    document.body.replaceChildren();
    const bounded = mountField({ valuePx: 27, dpmm: 11.81, maxPx: 512 });
    bounded.trigger.click();
    await tick();
    const menu = document.querySelector<HTMLDivElement>('[role="listbox"]')!;
    const tooLarge = menu.querySelector<HTMLButtonElement>('[data-font-size-preset="130"]')!;
    expect(tooLarge.disabled).toBe(true);
    expect(menu.querySelector<HTMLButtonElement>('[data-font-size-preset="120"]')!.disabled).toBe(false);
    expect(pixelsForPoints(130, 11.81)).toBeGreaterThan(512);
    tooLarge.click();
    await tick();
    expect(bounded.onSubmit).not.toHaveBeenCalled();
    expect(bounded.input.value).not.toBe("130");
    expect(FONT_SIZE_PRESETS_PT).toHaveLength(68);
  });

  it("keeps keyboard focus visible inside the scrolling menu and closes when clicking the arrow again", async () => {
    const originalWidth = window.innerWidth;
    const originalHeight = window.innerHeight;
    Object.defineProperty(window, "innerWidth", { configurable: true, value: 980 });
    Object.defineProperty(window, "innerHeight", { configurable: true, value: 700 });
    const originalRect = HTMLElement.prototype.getBoundingClientRect;
    const menuBox = rect(100, 340, 0, 88);
    vi.spyOn(HTMLElement.prototype, "getBoundingClientRect").mockImplementation(function (this: HTMLElement) {
      const menu = document.querySelector<HTMLDivElement>(".fs-menu");
      if (this.classList.contains("fs-menu")) return menuBox;
      if (this.getAttribute("role") === "option" && menu) {
        const options = [...menu.querySelectorAll<HTMLButtonElement>('[role="option"]')];
        const index = options.indexOf(this as HTMLButtonElement);
        const top = menuBox.top + 2 + index * 24 - menu.scrollTop;
        return rect(top, top + 24);
      }
      return originalRect.call(this);
    });
    try {
      const field = mountField({ valuePx: pixelsForPoints(14.5, 8), dpmm: 8 });
      const pane = document.createElement("div");
      pane.style.overflowY = "auto";
      Object.defineProperty(pane, "scrollHeight", { value: 1000 });
      Object.defineProperty(pane, "clientHeight", { value: 400 });
      pane.scrollTop = 24;
      field.root.parentElement!.insertBefore(pane, field.root);
      pane.appendChild(field.root);

      field.trigger.click();
      await tick();
      const menu = document.querySelector<HTMLDivElement>('[role="listbox"]')!;
      expect(document.activeElement).toBeInstanceOf(HTMLButtonElement);
      expect((document.activeElement as HTMLElement).dataset.fontSizePreset).toBe("14.5");
      const visible = () => {
        const focused = document.activeElement as HTMLElement;
        const box = focused.getBoundingClientRect();
        return { focused, box, visible: box.top >= menuBox.top && box.bottom <= menuBox.bottom };
      };
      expect(visible().visible).toBe(true);
      const key = (name: string) => menu.dispatchEvent(
        new KeyboardEvent("keydown", { key: name, bubbles: true, cancelable: true }));

      key("End");
      expect((document.activeElement as HTMLElement).dataset.fontSizePreset).toBe("130");
      expect(visible().visible).toBe(true);
      expect(menu.scrollTop).toBeGreaterThan(0);
      key("PageUp");
      expect((document.activeElement as HTMLElement).dataset.fontSizePreset).toBe("80");
      expect(visible().visible).toBe(true);
      key("Home");
      expect((document.activeElement as HTMLElement).dataset.fontSizePreset).toBe("4");
      expect(visible().visible).toBe(true);
      key("PageDown");
      expect((document.activeElement as HTMLElement).dataset.fontSizePreset).toBe("6.5");
      expect(visible().visible).toBe(true);
      key("ArrowDown");
      expect((document.activeElement as HTMLElement).dataset.fontSizePreset).toBe("7");
      expect(visible().visible).toBe(true);
      key("ArrowUp");
      expect((document.activeElement as HTMLElement).dataset.fontSizePreset).toBe("6.5");
      expect(visible().visible).toBe(true);
      expect(pane.scrollTop).toBe(24);

      field.trigger.click();
      await tick();
      expect(document.querySelector('[role="listbox"]')).toBeNull();
      expect(document.activeElement).toBe(field.trigger);
      expect(field.trigger.getAttribute("aria-expanded")).toBe("false");
    } finally {
      Object.defineProperty(window, "innerWidth", { configurable: true, value: originalWidth });
      Object.defineProperty(window, "innerHeight", { configurable: true, value: originalHeight });
    }
  });
});

function formatPtValue(px: number, dpmm: number): string {
  const pt = pointsForPixels(px, dpmm);
  return String(Number(pt.toFixed(2)));
}
