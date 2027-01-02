// A focused native spinbox may consume wheel ticks intended for the panel.
// Preserve focus and the uncommitted text while scrolling the nearest pane.
export function scrollPastNumber(input: HTMLInputElement) {
  const wheel = (event: WheelEvent) => {
    if (event.ctrlKey || event.defaultPrevented || document.activeElement !== input || !event.deltaY) return;
    event.preventDefault();
    for (let pane = input.parentElement; pane; pane = pane.parentElement) {
      if (!/^(auto|scroll)$/.test(getComputedStyle(pane).overflowY) || pane.scrollHeight <= pane.clientHeight) continue;
      const unit = event.deltaMode === 1 ? 16 : event.deltaMode === 2 ? pane.clientHeight : 1;
      pane.scrollTop += event.deltaY * unit;
      break;
    }
  };
  input.addEventListener("wheel", wheel, { passive: false });
  // Declining a modified arrow in a custom stepper still lets a native
  // number input round to its next step and fire input/change.
  const guardNativeStep = (event: KeyboardEvent) => {
    if (input.type !== "number" || input.disabled || input.readOnly ||
        event.isComposing || event.keyCode === 229) return;
    if ((event.key === "ArrowUp" || event.key === "ArrowDown") &&
        (event.ctrlKey || event.metaKey || event.altKey)) event.preventDefault();
  };
  input.addEventListener("keydown", guardNativeStep);
  // Native word selection on a number field misses the sign, decimal point
  // and right blank area. Select the live draft instead when the field is an
  // editable number input; the shared field can also render a text spinbox.
  // Two touch taps can synthesize a dblclick with no pointerType, so follow
  // the latest press source; a later mouse press re-enables the selection.
  let pressType = "";
  const trackPress = (event: PointerEvent) => {
    pressType = event.pointerType;
  };
  const selectAll = (event: MouseEvent) => {
    if (event.button !== 0 || event.shiftKey || event.ctrlKey || event.metaKey || event.altKey) return;
    if (pressType === "touch" || pressType === "pen") return;
    if (input.type !== "number" || input.disabled || input.readOnly) return;
    event.preventDefault();
    input.select();
  };
  input.addEventListener("pointerdown", trackPress);
  input.addEventListener("dblclick", selectAll);
  return () => {
    input.removeEventListener("wheel", wheel);
    input.removeEventListener("keydown", guardNativeStep);
    input.removeEventListener("pointerdown", trackPress);
    input.removeEventListener("dblclick", selectAll);
  };
}

// Only synchronous edits from these two events share the press. A previous
// draft committed by moving focus, or an intervening edit, stays separate.
export let activeNumberStep: symbol | undefined;
export function dispatchNumberStep(input: HTMLInputElement, group?: symbol) {
  activeNumberStep = group;
  try {
    input.dispatchEvent(new Event("input", { bubbles: true }));
    input.dispatchEvent(new Event("change", { bubbles: true }));
  } finally {
    activeNumberStep = undefined;
  }
}
