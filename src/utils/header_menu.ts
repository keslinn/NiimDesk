import { tick } from "svelte";
import { on } from "svelte/events";

export function mountHeaderMenu(
  menu: HTMLElement, trigger: HTMLButtonElement, close: () => void, alignment: boolean | "rail" | "above" | "document" | "printer" | "panel" = false, last = false,
  deferredFocusRestore = false,
) {
  const place = () => {
    // Anchor to the connected action frame on desktop. Keep focus and dismissal on the button.
    const anchor = alignment === "printer" && window.innerWidth > 768 ? trigger.parentElement : trigger;
    const rect = (anchor ?? trigger).getBoundingClientRect();
    const side = alignment === "rail" && window.innerWidth > 768;
    const rail = alignment === "rail" ? trigger.closest(".rail")?.getBoundingClientRect() : undefined;
    const left = side ? (rail ?? rect).right + 4 : alignment === true || alignment === "printer" ? rect.right - menu.offsetWidth : rect.left;
    let top: number;
    let menuHeight = menu.offsetHeight;
    if (alignment === "panel") {
      // A menu launched inside the scrollable properties panel is fixed to the
      // viewport, so the panel cannot clip it. Prefer the roomier side while
      // leaving the bottom edge and the trigger's own row reachable.
      const gap = 4;
      const border = Math.max(0, menu.offsetHeight - menu.clientHeight);
      const fullHeight = menu.scrollHeight + border;
      const belowSpace = Math.max(0, window.innerHeight - rect.bottom - 6 - gap);
      const aboveSpace = Math.max(0, rect.top - 6 - gap);
      const below = belowSpace >= fullHeight || belowSpace >= aboveSpace;
      const space = Math.max(48, below ? belowSpace : aboveSpace);
      const height = Math.min(fullHeight, space);
      menu.style.maxHeight = height + "px";
      menuHeight = menu.offsetHeight || height;
      const preferred = below ? rect.bottom + gap : rect.top - menuHeight - gap;
      top = Math.max(6, Math.min(preferred, window.innerHeight - menuHeight - 6));
    } else {
      // The desktop edit strip sits below the canvas. Keep even a long
      // alignment menu above its trigger and scroll inside the menu.
      const above = alignment === "above" && window.innerWidth > 768;
      if (alignment === "above") {
        menu.style.maxHeight = above ? Math.max(32, rect.top - 14) + "px" : "";
      }
      top = side ? rect.top : above || alignment === "rail"
        ? (rail ?? rect).top - menuHeight - 4 : rect.bottom + 4;
    }
    menu.style.left = Math.max(6, Math.min(left, window.innerWidth - menu.offsetWidth - 6)) + "px";
    menu.style.top = Math.max(6, Math.min(top, window.innerHeight - menuHeight - 6)) + "px";
  };
  place();
  const items = menu.querySelectorAll<HTMLButtonElement>("button:not([disabled])");
  // Keep keyboard entry visible in a short window without scrolling the editor.
  const firstFocus = items[last ? items.length - 1 : 0];
  firstFocus?.focus({ preventScroll: true });
  if (firstFocus && menu.scrollHeight > menu.clientHeight) {
    const item = firstFocus.getBoundingClientRect();
    const box = menu.getBoundingClientRect();
    if (item.bottom > box.bottom) menu.scrollTop += item.bottom - box.bottom + 4;
    else if (item.top < box.top) menu.scrollTop -= box.top - item.top + 4;
  }
  const dismiss = (event: Event) => {
    if (event.target instanceof Node && !menu.contains(event.target) && !trigger.contains(event.target)) {
      close();
      // Leave native focus on the clicked control, or return to the
      // launcher if the user dismissed the menu on empty space.
      if (event.type !== "pointerdown") return;
      const restore = () => {
        if (document.activeElement === document.body && trigger.isConnected) trigger.focus({ preventScroll: true });
      };
      // In the document menu and the footer language menu a microtask can run
      // before the browser's mousedown focus change. Only restore after that
      // change has settled.
      if (alignment === "document" || deferredFocusRestore) window.setTimeout(restore, 0);
      else void tick().then(restore);
    }
  };
  const off = [
    on(document, "pointerdown", dismiss, { capture: true }),
    on(document, "focusin", dismiss),
    on(window, "resize", place),
    on(document, "scroll", place, { capture: true }),
  ];
  const observer = typeof ResizeObserver !== "undefined" ? new ResizeObserver(place) : null;
  observer?.observe(trigger);
  observer?.observe(menu);
  if (alignment === "document" && trigger.parentElement) observer?.observe(trigger.parentElement);
  return () => {
    observer?.disconnect();
    off.forEach(remove => remove());
  };
}
