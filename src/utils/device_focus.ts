import { tick } from "svelte";

/**
 * Target index for a Tab press inside a modal, or null when the browser's
 * native tab order already stays inside the dialog.
 *
 * `activeIndex` is -1 when the focused control left the usable list (for
 * example a Refresh button that just became disabled); focus then moves to
 * the first or last usable control instead of continuing into the page.
 */
export const tabWrapTarget = (count: number, activeIndex: number, shift: boolean): number | null => {
  if (count <= 0) return null;
  if (activeIndex < 0) return shift ? count - 1 : 0;
  if (shift && activeIndex === 0) return count - 1;
  if (!shift && activeIndex === count - 1) return 0;
  return null;
};

/** Wrap Tab at the ends, leaving native focus navigation between controls. */
export function wrapDialogTab(dialog: HTMLElement, event: KeyboardEvent) {
  if (event.key !== "Tab" || event.defaultPrevented || dialog.closest("[inert]")) return;
  const active = document.activeElement;
  // A disabled action can leave focus on the body. A separate confirmation
  // dialog, however, owns its own keyboard navigation.
  if (active !== document.body && !dialog.contains(active)) return;
  const items = [...dialog.querySelectorAll<HTMLElement>(
    "button, input, select, textarea, a[href], [tabindex]",
  )].filter(el => el.tabIndex >= 0 && isUsableTabItem(el));
  const activeIndex = items.indexOf(active as HTMLElement);
  let target: number | null;
  if (activeIndex >= 0) {
    target = tabWrapTarget(items.length, activeIndex, event.shiftKey);
  } else if (isUsableTabControl(active)) {
    // A mouse-focused control with a negative tabindex is still at its DOM
    // position for this key press; let the browser move to its real neighbor.
    const following = items.findIndex(item => active.compareDocumentPosition(item) & Node.DOCUMENT_POSITION_FOLLOWING);
    const position = following < 0 ? items.length : following;
    target = items.length === 0 ? null
      : event.shiftKey ? (position === 0 ? items.length - 1 : null)
        : (position === items.length ? 0 : null);
  } else {
    target = tabWrapTarget(items.length, -1, event.shiftKey);
  }
  if (target !== null) {
    event.preventDefault();
    items[target].focus();
  }
}

const isUsableTabItem = (el: Element) =>
  !el.matches(":disabled") && !el.closest("[hidden], [inert]") && el.getClientRects().length > 0;

const isUsableTabControl = (el: Element | null): el is HTMLElement =>
  el instanceof HTMLElement &&
  el.tabIndex < 0 &&
  el.matches("button, input, select, textarea, a[href]") &&
  isUsableTabItem(el);

/** Keep keyboard navigation inside the open editor dialog. */
export function focusEditorDialog(dialog: HTMLElement, launcher?: HTMLButtonElement, fallback?: HTMLButtonElement) {
  const opener = launcher ?? (document.activeElement instanceof HTMLButtonElement ? document.activeElement : null);
  dialog.querySelector<HTMLButtonElement>("button")?.focus();
  const onTab = (event: KeyboardEvent) => wrapDialogTab(dialog, event);
  document.addEventListener("keydown", onTab);
  return () => {
    document.removeEventListener("keydown", onTab);
    // Quick Print can disappear with the selection or become disabled while editing CSV.
    const target = () => opener?.isConnected && !opener.disabled ? opener : fallback;
    const needsFocus = () => document.activeElement === document.body || dialog.contains(document.activeElement);
    const restore = () => {
      if (!needsFocus()) return;
      const button = target();
      button?.focus();
      // A collapsed panel can hide an enabled button. Only fall back if focus is still unclaimed.
      if (fallback && button !== fallback && needsFocus()) fallback.focus();
    };
    // A launcher may still belong to the inert editor during Svelte teardown.
    if (target()?.closest("[inert]")) void tick().then(restore);
    else restore();
  };
}
