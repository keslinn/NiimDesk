// @vitest-environment happy-dom
import { afterEach, expect, it, vi } from "vitest";
import { stepButton } from "./hold_step";

function press(rate: "normal" | "density" | "zoom", step = vi.fn(() => true)) {
  vi.useFakeTimers();
  const button = document.body.appendChild(document.createElement("button"));
  vi.spyOn(document, "elementFromPoint").mockReturnValue(button);
  const handlers = stepButton(step, rate);
  button.addEventListener("pointerdown", handlers.onpointerdown as EventListener);
  button.addEventListener("click", handlers.onclick as EventListener);
  const down = (buttonNumber = 0) => button.dispatchEvent(
    new PointerEvent("pointerdown", { isPrimary: true, button: buttonNumber, bubbles: true })
  );
  return { step, down, button };
}

afterEach(() => {
  window.dispatchEvent(new Event("blur"));
  document.body.replaceChildren();
  vi.restoreAllMocks();
  vi.useRealTimers();
});

it.each([
  ["normal", 18, 20], ["density", 18, 19], ["zoom", 10, 10],
] as const)("keeps the %s cadence and stops on release", (rate, atTwoSeconds, after100) => {
  const { step, down } = press(rate);
  down(2);
  expect(step).not.toHaveBeenCalled();
  down();
  vi.advanceTimersByTime(399);
  expect(step).toHaveBeenCalledTimes(1);
  vi.advanceTimersByTime(1);
  expect(step).toHaveBeenCalledTimes(2);
  vi.advanceTimersByTime(1600);
  expect(step).toHaveBeenCalledTimes(atTwoSeconds);
  vi.advanceTimersByTime(100);
  expect(step).toHaveBeenCalledTimes(after100);
  window.dispatchEvent(new PointerEvent("pointerup"));
  vi.advanceTimersByTime(500);
  expect(step).toHaveBeenCalledTimes(after100);
});

it("stops at the limit and accepts keyboard clicks without repeating a pointer click", () => {
  const { step, down, button } = press("normal", vi.fn(() => false));
  down();
  vi.advanceTimersByTime(500);
  const click = (detail: number) => button.dispatchEvent(new MouseEvent("click", { detail }));
  click(1);
  expect(step).toHaveBeenCalledTimes(1);
  click(0);
  expect(step).toHaveBeenCalledTimes(2);
});
