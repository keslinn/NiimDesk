// @vitest-environment happy-dom
import { afterEach, describe, expect, it, vi } from "vitest";
import { flushSync, mount, tick, unmount } from "svelte";
import LabelFlipDialog from "./LabelFlipDialog.svelte";
import { labelFlipText } from "$/locale/label_flip";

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
  const onChoose = vi.fn<(choice: "paper" | "rotate") => void>();
  component = mount(LabelFlipDialog, {
    target: document.body,
    props: { open: true, labels: labelFlipText[locale], onClose, onChoose },
  });
  flushSync();
  return { onClose, onChoose };
}

const dialog = () => document.querySelector<HTMLElement>('[role="dialog"]')!;
const buttons = () => [...dialog().querySelectorAll<HTMLButtonElement>("button")];
const keydown = (key: string, init: KeyboardEventInit = {}) =>
  new KeyboardEvent("keydown", { key, bubbles: true, cancelable: true, ...init });

describe.each([
  ["zh_cn", labelFlipText.zh_cn],
  ["en", labelFlipText.en],
] as const)("label flip dialog in %s", (locale, labels) => {
  it("shows the three clear choices and focuses the safe cancel action", async () => {
    const { onChoose } = mountDialog(locale);
    await settle();

    expect(dialog().getAttribute("lang")).toBe(labels.lang);
    expect(dialog().getAttribute("aria-modal")).toBe("true");
    expect(dialog().getAttribute("aria-labelledby")).toBe("label-flip-title");
    expect(document.getElementById("label-flip-title")!.textContent).toBe(labels.title);
    expect(document.getElementById("label-flip-summary")).toBeNull();
    const controls = buttons();
    expect(controls.map(button => button.textContent?.replace(/\s+/g, " ").trim())).toEqual([
      "",
      `F ${labels.paperOnly}`,
      `F ${labels.rotateContent}`,
      labels.cancel,
    ]);
    expect(controls[0].getAttribute("aria-label")).toBe(labels.close);
    expect(controls[0].querySelector('svg[data-hugeicon="close"]')).toBeTruthy();
    expect(document.activeElement).toBe(controls.at(-1));
    expect(controls[1].querySelector("strong")!.textContent).toBe(labels.paperOnly);
    expect(controls[1].querySelector("span")!.textContent).toBe("F");
    expect(controls[2].querySelector("strong")!.textContent).toBe(labels.rotateContent);
    expect(controls[2].querySelector("span")!.textContent).toBe("F");

    controls[1].click();
    controls[2].click();
    expect(onChoose.mock.calls).toEqual([["paper", false], ["rotate", false]]);
  });

  it("keeps editor keys out, wraps Tab and cancels from Escape or backdrop", async () => {
    const { onClose, onChoose } = mountDialog(locale);
    await settle();
    const windowKeys: string[] = [];
    const onWindowKeydown = (event: KeyboardEvent) => windowKeys.push(event.key);
    window.addEventListener("keydown", onWindowKeydown);
    try {
      const controls = buttons();
      const cancel = controls.at(-1)!;
      for (const event of [
        keydown("z", { ctrlKey: true }),
        keydown("Delete"),
        keydown("ArrowRight"),
        keydown("?"),
      ]) {
        cancel.dispatchEvent(event);
      }
      expect(windowKeys).toEqual([]);
      expect(onClose).not.toHaveBeenCalled();

      // Cancel is last in DOM order, so Tab wraps to the first control and
      // Shift+Tab moves to the option above it.
      cancel.dispatchEvent(keydown("Tab"));
      expect(document.activeElement).toBe(controls[0]);
      controls[0].dispatchEvent(keydown("Tab", { shiftKey: true }));
      expect(document.activeElement).toBe(cancel);
      expect(windowKeys).toEqual([]);

      cancel.dispatchEvent(keydown("Escape"));
      expect(onClose).toHaveBeenCalledTimes(1);
      expect(onChoose).not.toHaveBeenCalled();
      expect(windowKeys).toEqual([]);

      // A click inside the card does not dismiss it; a backdrop click does.
      dialog().click();
      expect(onClose).toHaveBeenCalledTimes(1);
      document.querySelector<HTMLElement>(".backdrop")!.click();
      expect(onClose).toHaveBeenCalledTimes(2);
    } finally {
      window.removeEventListener("keydown", onWindowKeydown);
    }
  });
});
