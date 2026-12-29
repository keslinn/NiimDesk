type ButtonEvent<E> = E & { currentTarget: HTMLButtonElement };
type Rate = "normal" | "density" | "zoom";

// A keyed property panel may replace its controls on every change. Track the
// press at window level, but follow only the same field and arrow under it.
export function stepButton(step: (button: HTMLButtonElement, group?: symbol) => boolean | void, rate: Rate = "normal") {
  function onpointerdown(event: ButtonEvent<PointerEvent>) {
    if (!event.isPrimary || event.button !== 0 || event.currentTarget.disabled) return;
    event.preventDefault();
    const original = event.currentTarget;
    const field = original.closest(".number-field");
    const fieldId = field?.querySelector("input")?.id;
    if (!field) original.focus({ preventScroll: true });
    const group = Symbol();
    const start = performance.now();
    const controller = new AbortController();
    const options = { capture: true, signal: controller.signal };
    let timer: ReturnType<typeof setTimeout>;
    let x = event.clientX, y = event.clientY;

    function stop() {
      clearTimeout(timer);
      controller.abort();
    }
    function target() {
      const button = document.elementFromPoint(x, y)?.closest("button");
      if (!button || button.disabled || button.closest("[inert]")) return;
      if (button === original) return button;
      if (!original.isConnected && fieldId && button.dataset.step === original.dataset.step &&
          button.closest(".number-field")?.querySelector("input")?.id === fieldId) return button;
    }
    function repeat() {
      const button = target();
      if (!button || step(button, group) === false) return stop();
      const delay = rate === "zoom" ? 200 : rate === "normal" && performance.now() - start >= 2000 ? 50 : 100;
      timer = setTimeout(repeat, delay);
    }
    function release(e: PointerEvent) {
      if (e.pointerId === event.pointerId) stop();
    }
    window.addEventListener("pointermove", e => {
      if (e.pointerId !== event.pointerId) return;
      x = e.clientX;
      y = e.clientY;
      if (!(e.buttons & 1) || !target()) stop();
    }, options);
    window.addEventListener("pointerup", release, options);
    window.addEventListener("pointercancel", release, options);
    window.addEventListener("pointerdown", stop, options);
    window.addEventListener("keydown", stop, options);
    window.addEventListener("blur", stop, { signal: controller.signal });
    document.documentElement.addEventListener("pointerleave", release, { signal: controller.signal });
    document.addEventListener("visibilitychange", stop, options);
    if (step(original, group) === false) return stop();
    timer = setTimeout(repeat, 400);
  }

  return {
    onpointerdown,
    onclick(event: ButtonEvent<MouseEvent>) {
      // Pointer presses already stepped on down. Keep keyboard/AT activation.
      if (event.detail === 0) step(event.currentTarget);
    },
  };
}
