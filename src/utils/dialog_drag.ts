// Attach to the title row directly inside a centered modal. Keep the original
// layout responsible for centering and scrolling; move only the visible box.
export function dragDialog(title: HTMLElement) {
  const dialog = title.parentElement!;
  let x = 0, y = 0;
  let drag: { id: number; startX: number; startY: number } | undefined;

  function place(dx: number, dy: number) {
    const { width, height } = dialog.getBoundingClientRect();
    const limit = (value: number, space: number) => {
      const travel = Math.max(0, space / 2 - 8);
      return Math.min(travel, Math.max(-travel, value));
    };
    x = limit(dx, window.innerWidth - width);
    y = limit(dy, window.innerHeight - height);
    dialog.style.translate = x || y ? `${x}px ${y}px` : "";
  }

  function stop() {
    if (drag && title.hasPointerCapture(drag.id)) title.releasePointerCapture(drag.id);
    drag = undefined;
  }

  function reset() {
    stop();
    x = y = 0;
    dialog.style.translate = "";
  }

  function resize() {
    if (window.innerWidth <= 768) reset();
    else if (x || y) place(x, y);
  }

  function onTitleBackground(event: MouseEvent) {
    // Leave text selection and controls inside the row to the browser.
    return window.innerWidth > 768 && event.button === 0 && event.target === title;
  }

  // The browser can synthesize a dblclick with no pointerType after two
  // touch taps. Only a mouse press on the title can initiate either gesture.
  let mousePress = false;
  function start(event: PointerEvent) {
    mousePress = event.pointerType === "mouse" && onTitleBackground(event);
    if (!mousePress) return;
    event.preventDefault();
    title.setPointerCapture(event.pointerId);
    drag = { id: event.pointerId, startX: event.clientX - x, startY: event.clientY - y };
  }

  function move(event: PointerEvent) {
    if (drag?.id !== event.pointerId) return;
    if (!(event.buttons & 1)) return stop();
    place(event.clientX - drag.startX, event.clientY - drag.startY);
  }

  const controller = new AbortController();
  const { signal } = controller;
  title.addEventListener("pointerdown", start, { signal });
  title.addEventListener("pointermove", move, { signal });
  title.addEventListener("lostpointercapture", stop, { signal });
  title.addEventListener("dblclick", event => { if (mousePress && onTitleBackground(event)) reset(); }, { signal });
  window.addEventListener("blur", stop, { signal });
  window.addEventListener("resize", resize, { signal });
  // Native text editing keeps its <dialog> mounted after close.
  dialog.addEventListener("close", reset, { signal });
  const observer = new ResizeObserver(resize);
  observer.observe(dialog);
  return () => {
    stop();
    observer.disconnect();
    controller.abort();
  };
}
