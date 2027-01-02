// @vitest-environment happy-dom
import { afterEach, describe, expect, it } from "vitest";
import { tabWrapTarget, wrapDialogTab } from "$/utils/device_focus";

const mountDialog = (html: string) => {
  document.body.innerHTML = `<div id="dialog">${html}</div>`;
  return document.querySelector<HTMLElement>("#dialog")!;
};

const pressTab = (dialog: HTMLElement, target: HTMLElement, shiftKey = false) => {
  target.focus();
  const event = new KeyboardEvent("keydown", { key: "Tab", shiftKey, bubbles: true, cancelable: true });
  wrapDialogTab(dialog, event);
  return event;
};

afterEach(() => {
  document.body.innerHTML = "";
});

describe("device dialog tab wrapping", () => {
  it("wraps forward from the last control and backward from the first", () => {
    expect(tabWrapTarget(2, 1, false)).toBe(0);
    expect(tabWrapTarget(2, 0, true)).toBe(1);
    expect(tabWrapTarget(2, 0, false)).toBeNull();
    expect(tabWrapTarget(2, 1, true)).toBeNull();
  });

  it("stays on a single usable control in both directions", () => {
    expect(tabWrapTarget(1, 0, false)).toBe(0);
    expect(tabWrapTarget(1, 0, true)).toBe(0);
  });

  it("recovers when the focused control is no longer usable", () => {
    expect(tabWrapTarget(2, -1, false)).toBe(0);
    expect(tabWrapTarget(2, -1, true)).toBe(1);
    expect(tabWrapTarget(1, -1, false)).toBe(0);
    expect(tabWrapTarget(1, -1, true)).toBe(0);
  });

  it("reports no target when there is nothing focusable", () => {
    expect(tabWrapTarget(0, -1, false)).toBeNull();
  });
});

describe("wrapDialogTab", () => {
  it("excludes natively disabled controls even when they keep an explicit tabindex", () => {
    const dialog = mountDialog(`
      <button id="close"></button>
      <button id="first"></button>
      <button id="last"></button>
      <button id="disabled" disabled tabindex="0"></button>
    `);
    const close = dialog.querySelector<HTMLButtonElement>("#close")!;
    const first = dialog.querySelector<HTMLButtonElement>("#first")!;
    const last = dialog.querySelector<HTMLButtonElement>("#last")!;

    expect(pressTab(dialog, first).defaultPrevented).toBe(false);
    const forward = pressTab(dialog, last);
    expect(forward.defaultPrevented).toBe(true);
    expect(document.activeElement).toBe(close);
    const backward = pressTab(dialog, close, true);
    expect(backward.defaultPrevented).toBe(true);
    expect(document.activeElement).toBe(last);
  });

  it("lets a focused usable negative-tabindex button follow its DOM neighbors", () => {
    const dialog = mountDialog(`
      <button id="before"></button>
      <button id="minus" tabindex="-1"></button>
      <input id="value" />
      <button id="plus" tabindex="-1"></button>
      <button id="after"></button>
    `);
    const minus = dialog.querySelector<HTMLButtonElement>("#minus")!;
    const plus = dialog.querySelector<HTMLButtonElement>("#plus")!;

    for (const target of [minus, plus]) {
      for (const shiftKey of [false, true]) {
        const event = pressTab(dialog, target, shiftKey);
        expect(event.defaultPrevented).toBe(false);
        expect(document.activeElement).toBe(target);
      }
    }
  });

  it("wraps a focused usable negative-tabindex button at either edge", () => {
    const dialog = mountDialog(`
      <button id="leading" tabindex="-1"></button>
      <button id="first"></button>
      <button id="last"></button>
      <button id="trailing" tabindex="-1"></button>
    `);
    const leading = dialog.querySelector<HTMLButtonElement>("#leading")!;
    const first = dialog.querySelector<HTMLButtonElement>("#first")!;
    const last = dialog.querySelector<HTMLButtonElement>("#last")!;
    const trailing = dialog.querySelector<HTMLButtonElement>("#trailing")!;

    expect(pressTab(dialog, leading).defaultPrevented).toBe(false);
    const leadBack = pressTab(dialog, leading, true);
    expect(leadBack.defaultPrevented).toBe(true);
    expect(document.activeElement).toBe(last);
    const trailForward = pressTab(dialog, trailing);
    expect(trailForward.defaultPrevented).toBe(true);
    expect(document.activeElement).toBe(first);
    expect(pressTab(dialog, trailing, true).defaultPrevented).toBe(false);
  });

  it("keeps recovery for a focused negative-tabindex container", () => {
    const dialog = mountDialog(`
      <button id="first"></button>
      <div id="body" tabindex="-1"></div>
      <button id="last"></button>
    `);
    const body = dialog.querySelector<HTMLDivElement>("#body")!;
    const first = dialog.querySelector<HTMLButtonElement>("#first")!;
    const last = dialog.querySelector<HTMLButtonElement>("#last")!;

    const forward = pressTab(dialog, body);
    expect(forward.defaultPrevented).toBe(true);
    expect(document.activeElement).toBe(first);
    const backward = pressTab(dialog, body, true);
    expect(backward.defaultPrevented).toBe(true);
    expect(document.activeElement).toBe(last);
  });

  it("recovers from body focus into the dialog edges", () => {
    const dialog = mountDialog(`<button id="first"></button><button id="last"></button>`);
    const first = dialog.querySelector<HTMLButtonElement>("#first")!;
    const last = dialog.querySelector<HTMLButtonElement>("#last")!;

    (document.activeElement as HTMLElement | null)?.blur();
    expect(document.activeElement).toBe(document.body);
    const forward = new KeyboardEvent("keydown", { key: "Tab", bubbles: true, cancelable: true });
    wrapDialogTab(dialog, forward);
    expect(forward.defaultPrevented).toBe(true);
    expect(document.activeElement).toBe(first);

    (document.activeElement as HTMLElement).blur();
    expect(document.activeElement).toBe(document.body);
    const backward = new KeyboardEvent("keydown", { key: "Tab", shiftKey: true, bubbles: true, cancelable: true });
    wrapDialogTab(dialog, backward);
    expect(backward.defaultPrevented).toBe(true);
    expect(document.activeElement).toBe(last);
  });
});
