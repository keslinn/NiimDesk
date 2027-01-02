/** Small shared helpers for roving focus inside one control group. */

export function isPlainNavKey(event: KeyboardEvent): boolean {
  return !event.defaultPrevented && !event.isComposing && event.keyCode !== 229 &&
    !event.ctrlKey && !event.metaKey && !event.altKey && !event.shiftKey;
}

export function isArrowKey(key: string): boolean {
  return key === "ArrowLeft" || key === "ArrowRight" || key === "ArrowUp" || key === "ArrowDown";
}

export function focusRoving(target: HTMLElement) {
  target.focus({ preventScroll: true });
  if (typeof target.scrollIntoView === "function") {
    target.scrollIntoView({ block: "nearest", inline: "nearest" });
  }
}

function templateColumns(template: string | undefined): number | null {
  const value = template?.trim();
  if (!value || value === "none") return null;
  const repeat = /^repeat\(\s*(\d+)\s*,/.exec(value);
  if (repeat) {
    const count = Number(repeat[1]);
    return Number.isFinite(count) && count > 0 ? count : null;
  }
  if (value.includes("repeat(") || value.includes("auto-fill") || value.includes("auto-fit")) return null;
  let depth = 0;
  let tokens = 0;
  let tokenStarted = false;
  for (const char of value) {
    if (char === "(") depth += 1;
    if (char === ")") depth = Math.max(0, depth - 1);
    if (char === "[" || char === "]") {
      tokenStarted = true;
      continue;
    }
    if (char === " " && depth === 0) {
      if (tokenStarted) tokens += 1;
      tokenStarted = false;
    } else if (char !== " ") {
      tokenStarted = true;
    }
  }
  if (tokenStarted) tokens += 1;
  return tokens > 0 ? tokens : null;
}

/**
 * Actual column count of a CSS grid from laid-out item rectangles. Falls back
 * to an explicit inline grid template and then to the caller's responsive
 * estimate; only the first row is needed.
 */
export function gridColumns(items: readonly HTMLElement[], fallback: number): number {
  const length = items.length;
  if (length <= 1) return 1;
  const rects = items.map(item => item.getBoundingClientRect());
  const first = rects[0];
  const hasGeometry = rects.some(rect =>
    rect.width > 0 || rect.height > 0 || rect.top !== first.top || rect.left !== first.left
  );
  if (hasGeometry) {
    const heights = rects.map(rect => rect.height).filter(height => height > 0);
    const tolerance = Math.max(1, heights.length > 0 ? Math.min(...heights) / 2 : 1);
    let columns = 0;
    for (const rect of rects) {
      if (Math.abs(rect.top - first.top) <= tolerance) columns += 1;
      else break;
    }
    if (columns > 0) return Math.min(columns, length);
  }
  const offsets = items.map(item => item.offsetTop);
  if (offsets.some(top => top > offsets[0])) {
    let columns = 0;
    for (const top of offsets) {
      if (top === offsets[0]) columns += 1;
      else break;
    }
    if (columns > 0) return Math.min(columns, length);
  }
  const parent = items[0].parentElement;
  const inline = templateColumns(parent?.style.gridTemplateColumns);
  if (inline) return Math.min(inline, length);
  const computed = parent ? templateColumns(getComputedStyle(parent).gridTemplateColumns) : null;
  // A raw responsive stylesheet value (for example a fixed base rule under a
  // media query) cannot describe the current layout; prefer the caller's
  // viewport-aware fallback unless the value is already resolved to tokens.
  if (computed && !/repeat\(|auto-fill|auto-fit/.test(getComputedStyle(parent!).gridTemplateColumns)) {
    return Math.min(computed, length);
  }
  return Math.max(1, Math.min(fallback, length));
}

export function gridStepIndex(index: number, key: string, columns: number, length: number): number | null {
  if (index < 0 || index >= length) return null;
  const cols = Math.max(1, columns);
  const column = index % cols;
  if (key === "ArrowLeft") return column > 0 ? index - 1 : null;
  if (key === "ArrowRight") return column < cols - 1 && index + 1 < length ? index + 1 : null;
  if (key === "ArrowUp") return index - cols >= 0 ? index - cols : null;
  if (key === "ArrowDown") return index + cols < length ? index + cols : null;
  return null;
}

export function layoutAxis(
  items: readonly HTMLElement[],
  fallback: "horizontal" | "vertical",
): "horizontal" | "vertical" {
  if (items.length < 2) return fallback;
  const first = items[0].getBoundingClientRect();
  const second = items[1].getBoundingClientRect();
  const dx = Math.abs(second.left - first.left);
  const dy = Math.abs(second.top - first.top);
  if (dx > 0 || dy > 0) return dx >= dy ? "horizontal" : "vertical";
  const ox = Math.abs(items[1].offsetLeft - items[0].offsetLeft);
  const oy = Math.abs(items[1].offsetTop - items[0].offsetTop);
  if (ox > 0 || oy > 0) return ox >= oy ? "horizontal" : "vertical";
  return fallback;
}

export function stepWrappedIndex(
  index: number,
  key: string,
  axis: "horizontal" | "vertical",
  length: number,
): number | null {
  if (index < 0 || index >= length || length === 0) return null;
  const forward = axis === "horizontal" ? "ArrowRight" : "ArrowDown";
  const backward = axis === "horizontal" ? "ArrowLeft" : "ArrowUp";
  if (key !== forward && key !== backward) return null;
  return (index + (key === forward ? 1 : -1) + length) % length;
}
