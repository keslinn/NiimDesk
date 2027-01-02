// @vitest-environment happy-dom
import { afterEach, expect, it, vi } from "vitest";
import { scrollPastNumber } from "./number_input";

function makeInput(value = "-12.5", type = "number") {
  const input = document.createElement("input");
  input.type = type;
  input.value = value;
  document.body.appendChild(input);
  return input;
}

const primaryDoubleClick = (init: MouseEventInit = {}) =>
  new MouseEvent("dblclick", { bubbles: true, cancelable: true, button: 0, ...init });

const pointerDown = (pointerType: string) => {
  const event = new Event("pointerdown", { bubbles: true });
  Object.defineProperty(event, "pointerType", { value: pointerType });
  return event;
};

afterEach(() => {
  document.body.replaceChildren();
  vi.restoreAllMocks();
});

it("cancels native modified steps without taking over plain arrows, editing or composition", () => {
  const input = makeInput("21.1");
  input.step = "0.5";
  const detach = scrollPastNumber(input);
  const blocked = (key: string, options: KeyboardEventInit = {}) => {
    const event = new KeyboardEvent("keydown", { key, ...options, bubbles: true, cancelable: true });
    input.dispatchEvent(event);
    return event.defaultPrevented;
  };
  for (const key of ["ArrowUp", "ArrowDown"]) {
    for (const modifier of [{ ctrlKey: true }, { altKey: true }, { metaKey: true }]) {
      expect(blocked(key, modifier)).toBe(true);
      expect(blocked(key, { ...modifier, isComposing: true })).toBe(false);
      expect(blocked(key, { ...modifier, keyCode: 229 })).toBe(false);
    }
    expect(blocked(key)).toBe(false);
    expect(blocked(key, { shiftKey: true })).toBe(false);
  }
  expect(blocked("ArrowLeft", { metaKey: true })).toBe(false);
  expect(blocked("ArrowRight", { ctrlKey: true })).toBe(false);
  expect(blocked("a", { ctrlKey: true })).toBe(false);
  expect(input.value).toBe("21.1");
  input.type = "text";
  expect(blocked("ArrowUp", { ctrlKey: true })).toBe(false);
  input.type = "number";
  detach();
  expect(blocked("ArrowUp", { ctrlKey: true })).toBe(false);
});

it.each(["32", "-12.5", "0.50", "7"])(
  "selects the whole %s draft on primary double-click without editing it",
  (value) => {
    const input = makeInput(value);
    const select = vi.spyOn(input, "select").mockImplementation(() => {});
    const edited = vi.fn();
    input.addEventListener("input", edited);
    input.addEventListener("change", edited);
    const detach = scrollPastNumber(input);

    const first = primaryDoubleClick();
    input.dispatchEvent(first);
    expect(select).toHaveBeenCalledTimes(1);
    expect(first.defaultPrevented).toBe(true);
    expect(input.value).toBe(value);

    input.focus();
    input.dispatchEvent(primaryDoubleClick());
    expect(select).toHaveBeenCalledTimes(2);
    expect(input.value).toBe(value);
    expect(edited).not.toHaveBeenCalled();

    detach();
    input.dispatchEvent(primaryDoubleClick());
    expect(select).toHaveBeenCalledTimes(2);
  },
);

it.each([
  ["text input", () => makeInput("42", "text")],
  ["read-only number input", () => {
    const input = makeInput();
    input.readOnly = true;
    return input;
  }],
  ["disabled number input", () => {
    const input = makeInput();
    input.disabled = true;
    return input;
  }],
])("leaves %s native double-click behavior alone", (_name, create) => {
  const input = create();
  const select = vi.spyOn(input, "select").mockImplementation(() => {});
  const detach = scrollPastNumber(input);

  const event = primaryDoubleClick();
  input.dispatchEvent(event);
  expect(select).not.toHaveBeenCalled();
  expect(event.defaultPrevented).toBe(false);
  detach();
});

it.each([
  { button: 2 },
  { shiftKey: true },
  { ctrlKey: true },
  { metaKey: true },
  { altKey: true },
])("keeps non-primary or modified double-clicks untouched: %o", (init) => {
  const input = makeInput();
  const select = vi.spyOn(input, "select").mockImplementation(() => {});
  const detach = scrollPastNumber(input);

  const event = primaryDoubleClick(init);
  input.dispatchEvent(event);
  expect(select).not.toHaveBeenCalled();
  expect(event.defaultPrevented).toBe(false);
  detach();
});

it("follows live type changes and keeps wheel scrolling cleanup working", () => {
  const pane = document.createElement("div");
  pane.style.overflowY = "auto";
  Object.defineProperty(pane, "scrollHeight", { value: 300 });
  Object.defineProperty(pane, "clientHeight", { value: 100 });
  const input = makeInput("12.5");
  pane.appendChild(input);
  document.body.appendChild(pane);
  const select = vi.spyOn(input, "select").mockImplementation(() => {});
  const detach = scrollPastNumber(input);

  input.dispatchEvent(primaryDoubleClick());
  expect(select).toHaveBeenCalledTimes(1);
  input.type = "text";
  input.dispatchEvent(primaryDoubleClick());
  expect(select).toHaveBeenCalledTimes(1);
  input.type = "number";
  input.dispatchEvent(primaryDoubleClick());
  expect(select).toHaveBeenCalledTimes(2);

  input.focus();
  const wheel = new WheelEvent("wheel", { deltaY: 10, bubbles: true, cancelable: true });
  input.dispatchEvent(wheel);
  expect(wheel.defaultPrevented).toBe(true);
  expect(pane.scrollTop).toBe(10);

  detach();
  input.dispatchEvent(primaryDoubleClick());
  expect(select).toHaveBeenCalledTimes(2);
  const after = new WheelEvent("wheel", { deltaY: 10, bubbles: true, cancelable: true });
  input.dispatchEvent(after);
  expect(after.defaultPrevented).toBe(false);
  expect(pane.scrollTop).toBe(10);
});

it("rejects touch or pen synthesized double-clicks until the mouse presses again", () => {
  const input = makeInput();
  const select = vi.spyOn(input, "select").mockImplementation(() => {});
  const detach = scrollPastNumber(input);

  for (const pointerType of ["touch", "pen"]) {
    input.dispatchEvent(pointerDown(pointerType));
    const event = primaryDoubleClick();
    input.dispatchEvent(event);
    expect(select).not.toHaveBeenCalled();
    expect(event.defaultPrevented).toBe(false);
    input.dispatchEvent(pointerDown(pointerType));
    input.dispatchEvent(primaryDoubleClick());
    expect(select).not.toHaveBeenCalled();
  }

  input.dispatchEvent(pointerDown("mouse"));
  const mouse = primaryDoubleClick();
  input.dispatchEvent(mouse);
  expect(select).toHaveBeenCalledTimes(1);
  expect(mouse.defaultPrevented).toBe(true);

  input.dispatchEvent(pointerDown("touch"));
  input.dispatchEvent(primaryDoubleClick());
  expect(select).toHaveBeenCalledTimes(1);

  const removeListener = vi.spyOn(input, "removeEventListener");
  detach();
  expect(removeListener).toHaveBeenCalledWith("pointerdown", expect.any(Function));
  input.dispatchEvent(pointerDown("mouse"));
  input.dispatchEvent(primaryDoubleClick());
  expect(select).toHaveBeenCalledTimes(1);
});
