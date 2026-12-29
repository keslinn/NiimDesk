<script lang="ts">
  import { untrack } from "svelte";
  import type { PropsPanelText } from "$/locale/props_panel";
  import { stepButton } from "$/utils/hold_step";
  import { dispatchNumberStep, scrollPastNumber } from "$/utils/number_input";
  import {
    FONT_SIZE_PRESETS_PT,
    adjacentFontSizePreset,
    formatFontSizePt,
    nearestFontSizePresetIndex,
    pixelsForPoints,
    pointsForPixels,
  } from "$/utils/font_size_pt";
  import ControlIcon from "./ControlIcon.svelte";

  type FontSizeLabels = Pick<
    PropsPanelText["text"],
    "sizeMixed" | "fontSizeDecrease" | "fontSizeIncrease" | "fontSizePresets" | "fontSizeOption"
  >;

  let {
    id,
    valuePx,
    dpmm,
    minPx = 1,
    maxPx,
    disabled = false,
    labels,
    trackDocumentInput,
    onSubmit,
    target,
    targetMembers,
  }: {
    id: string;
    /** Internal document pixels; undefined shows the mixed placeholder. */
    valuePx: number | undefined;
    /** Document design dpmm, never the output printDpmm. */
    dpmm: number;
    minPx?: number;
    maxPx?: number;
    disabled?: boolean;
    labels: FontSizeLabels;
    trackDocumentInput?: (input: HTMLInputElement) => () => void;
    /** Apply a valid new font size in internal pixels. Return true only if written. */
    onSubmit: (fontSizePx: number) => boolean;
    /** Identity of the object this field edits; changes discard drafts. */
    target?: unknown;
    /** Member snapshot for bulk edits; membership changes discard drafts. */
    targetMembers?: readonly unknown[];
  } = $props();

  const MENU_MARGIN = 8;
  const MENU_GAP = 4;
  const MENU_FALLBACK_WIDTH = 88;
  const MENU_FALLBACK_HEIGHT = 240;
  const OPTION_FALLBACK_HEIGHT = 26;
  // The fitted number input includes its horizontal padding and a small
  // spare margin after the measured display text.
  const DISPLAY_PADDING = 14;

  type EditSession = {
    target: unknown;
    members: readonly unknown[] | undefined;
    submit: (fontSizePx: number) => boolean;
  };

  const snapshotMembers = (members: readonly unknown[] | undefined): readonly unknown[] | undefined =>
    members === undefined ? undefined : [...members];

  const sameMembers = (a: readonly unknown[] | undefined, b: readonly unknown[] | undefined): boolean => {
    if (a === undefined || b === undefined) return a === b;
    return a.length === b.length && a.every((member, index) => member === b[index]);
  };

  const samePixels = (a: number, b: number): boolean =>
    Math.abs(a - b) <= 1e-9 * Math.max(1, Math.abs(a), Math.abs(b));

  let wrapperEl = $state<HTMLDivElement>();
  let valueEl = $state<HTMLDivElement>();
  let measureEl = $state<HTMLSpanElement>();
  let inputEl = $state<HTMLInputElement>();
  let triggerEl = $state<HTMLButtonElement>();
  let menuEl = $state<HTMLDivElement>();
  let currentPx = $state<number | undefined>(untrack(() => valuePx));
  let draftText = $state<string | null>(null);
  let open = $state(false);
  let editing = $state(false);
  let displayTextWidth = $state(0);
  let measureVersion = $state(0);
  let placement = $state<"above" | "below">("below");
  let lastValuePx = untrack(() => valuePx);
  let lastDpmm = untrack(() => dpmm);
  let lastTarget = untrack(() => target);
  let lastMembers = snapshotMembers(untrack(() => targetMembers));
  let editSession: EditSession | undefined;
  // A reused input must receive fresh focus/input intent after its target
  // changes before a bare change event may commit.
  let requiresFreshIntent = false;
  let pendingExactPt: number | undefined;

  /** Keep the local value in step with external selection/undo/DPI updates. */
  $effect(() => {
    const next = valuePx;
    const nextDpmm = dpmm;
    const nextTarget = target;
    const nextMembers = snapshotMembers(targetMembers);
    const targetChanged = nextTarget !== lastTarget || !sameMembers(nextMembers, lastMembers);
    const valueChanged = next !== lastValuePx || nextDpmm !== lastDpmm;
    if (!targetChanged && !valueChanged) return;
    currentPx = next;
    draftText = null;
    editSession = undefined;
    editing = false;
    if (targetChanged) requiresFreshIntent = true;
    // Reset a reused input explicitly even when the formatted display is the
    // same (for example switching between two barcodes with equal size).
    if (inputEl) {
      inputEl.readOnly = true;
      inputEl.value = formatDisplay(next);
    }
    if (untrack(() => open) && (untrack(() => disabled) ||
        targetChanged || valueChanged)) closeMenu(false, true);
    lastValuePx = next;
    lastDpmm = nextDpmm;
    lastTarget = nextTarget;
    lastMembers = nextMembers;
  });

  const validDpmm = $derived(Number.isFinite(dpmm) && dpmm > 0);
  const withinBounds = (px: number): boolean =>
    Number.isFinite(px) && Number.isFinite(minPx) && px >= minPx &&
    (maxPx === undefined || px <= maxPx);

  const parsePointText = (text: string | null | undefined): { pt: number; px: number } | undefined => {
    if (text === null || text === undefined || !validDpmm) return undefined;
    const raw = text.trim();
    if (raw === "") return undefined;
    const pt = Number(raw);
    if (!Number.isFinite(pt)) return undefined;
    const px = pixelsForPoints(pt, dpmm);
    return withinBounds(px) ? { pt, px } : undefined;
  };

  const currentDisplay = $derived.by(() => {
    if (currentPx === undefined || !validDpmm) return "";
    const pt = pointsForPixels(currentPx, dpmm);
    return Number.isFinite(pt) ? formatFontSizePt(pt) : "";
  });
  const currentPreset = $derived.by(() => {
    const draft = parsePointText(draftText);
    const display = draft ? formatFontSizePt(draft.pt) : currentDisplay;
    if (!display) return undefined;
    return FONT_SIZE_PRESETS_PT.find((preset) => formatFontSizePt(preset) === display);
  });
  const minPt = $derived(pointsForPixels(minPx, dpmm));
  const maxPt = $derived(maxPx === undefined ? undefined : pointsForPixels(maxPx, dpmm));
  const listId = $derived(`font-size-presets-${id}`);
  // Text used by the hidden sizer in display mode: the committed value, the
  // live draft or the mixed placeholder, so 4, 50.5, the decimal point and
  // the mixed label all reserve their real width plus a small margin.
  const fitText = $derived.by(() => {
    if (editing) return "";
    if (draftText !== null) return draftText;
    if (currentDisplay) return currentDisplay;
    return valuePx === undefined ? labels.sizeMixed : "";
  });
  const inputStyleWidth = $derived(editing ? undefined : `${displayTextWidth + DISPLAY_PADDING}px`);

  const estimateTextWidth = (text: string): number => {
    let width = 0;
    for (const char of text) {
      width += char === "." ? 3.75 : char.charCodeAt(0) > 0x2e80 ? 12.5 : 7.5;
    }
    return width;
  };

  $effect(() => {
    const text = fitText;
    const measure = measureEl;
    void measureVersion;
    if (!measure) return;
    const measured = measure.getBoundingClientRect().width || measure.offsetWidth || 0;
    displayTextWidth = measured > 0 ? measured : estimateTextWidth(text);
  });

  $effect(() => {
    const measure = measureEl;
    if (!measure || typeof ResizeObserver === "undefined") return;
    const observer = new ResizeObserver(() => { measureVersion += 1; });
    observer.observe(measure);
    return () => observer.disconnect();
  });

  $effect(() => {
    const ready = document.fonts?.ready;
    if (!ready || typeof ready.then !== "function") return;
    let active = true;
    void ready.then(() => { if (active) measureVersion += 1; });
    return () => { active = false; };
  });

  const formatDisplay = (px: number | undefined): string => {
    if (px === undefined) return "";
    const pt = pointsForPixels(px, dpmm);
    return Number.isFinite(pt) ? formatFontSizePt(pt) : "";
  };

  const presetAllowed = (preset: number): boolean => {
    const px = pixelsForPoints(preset, dpmm);
    return Number.isFinite(px) && withinBounds(px);
  };

  const committedReferencePoint = (): number | undefined => {
    const display = formatDisplay(currentPx);
    if (!display) return undefined;
    const value = Number(display);
    return Number.isFinite(value) ? value : undefined;
  };

  const referencePoint = (): number | undefined => {
    const draft = parsePointText(draftText);
    return draft ? draft.pt : committedReferencePoint();
  };

  const adjacentPreset = (direction: 1 | -1, reference = referencePoint()): number | undefined => {
    if (!validDpmm) return undefined;
    if (reference === undefined) return undefined;
    return adjacentFontSizePreset(reference, direction, presetAllowed);
  };

  const canDecrease = $derived(!disabled && adjacentPreset(-1) !== undefined);
  const canIncrease = $derived(!disabled && adjacentPreset(1) !== undefined);

  function restore(input: HTMLInputElement | undefined) {
    if (input) {
      input.value = formatDisplay(currentPx);
      input.readOnly = true;
    }
    draftText = null;
    editSession = undefined;
    editing = false;
  }

  function exitEditing() {
    if (!editing) return;
    editing = false;
    if (inputEl) inputEl.readOnly = true;
  }

  function enterEdit(selectAll = true) {
    const input = inputEl;
    if (disabled || !input || input.disabled) return;
    if (!editing) {
      editing = true;
      draftText = null;
      beginSession();
    }
    if (input.readOnly) input.readOnly = false;
    input.focus({ preventScroll: true });
    if (selectAll) input.select();
  }

  function targetMatchesCurrent(session: EditSession): boolean {
    if (session.target !== target) return false;
    return sameMembers(session.members, snapshotMembers(targetMembers));
  }

  function beginSession(): EditSession {
    const session: EditSession = {
      target,
      members: snapshotMembers(targetMembers),
      submit: onSubmit,
    };
    editSession = session;
    requiresFreshIntent = false;
    return session;
  }

  function resolveSession(): EditSession | undefined {
    if (editSession) {
      if (!targetMatchesCurrent(editSession)) {
        editSession = undefined;
        requiresFreshIntent = true;
        return undefined;
      }
      requiresFreshIntent = false;
      return editSession;
    }
    return beginSession();
  }

  /**
   * The single value-change path for manual input, keyboard, +/- buttons and
   * the dropdown. A valid manual point value is written with pixel precision
   * unless it is the displayed value or already the current pixel value.
   * Explicit presets take the exact preset value even when two decimals match.
   */
  function commitPoints(
    input: HTMLInputElement | undefined,
    pt: number,
    options: { session: EditSession; exact?: boolean },
  ): boolean {
    if (disabled) {
      restore(input);
      return false;
    }
    if (!Number.isFinite(pt) || !validDpmm) {
      restore(input);
      return false;
    }
    const nextPx = pixelsForPoints(pt, dpmm);
    if (!withinBounds(nextPx)) {
      restore(input);
      return false;
    }
    const nextDisplay = formatDisplay(nextPx);
    if (!nextDisplay) {
      restore(input);
      return false;
    }
    if (currentPx !== undefined) {
      const currentDisplay = formatDisplay(currentPx);
      const sameDisplayed = currentDisplay !== "" && Number.isFinite(Number(currentDisplay)) &&
        pt === Number(currentDisplay);
      if (!options.exact && sameDisplayed) {
        restore(input);
        return false;
      }
      if (samePixels(nextPx, currentPx)) {
        restore(input);
        return false;
      }
    }
    if (!targetMatchesCurrent(options.session)) {
      editSession = undefined;
      requiresFreshIntent = true;
      restore(input);
      return false;
    }
    if (options.session.submit(nextPx) !== true) {
      restore(input);
      return false;
    }
    currentPx = nextPx;
    draftText = null;
    editSession = undefined;
    editing = false;
    if (input) {
      input.readOnly = true;
      input.value = nextDisplay;
    }
    return true;
  }

  function commitManual(input: HTMLInputElement | undefined, trigger: "change" | "enter" = "change"): boolean {
    if (!input || !input.isConnected) return false;
    if (disabled || input.disabled) {
      restore(input);
      return false;
    }
    if (trigger === "change" && requiresFreshIntent) {
      restore(input);
      return false;
    }
    const session = resolveSession();
    if (!session) {
      restore(input);
      return false;
    }
    const raw = input.value.trim();
    if (raw === "" || !Number.isFinite(Number(raw))) {
      restore(input);
      return false;
    }
    return commitPoints(input, Number(raw), { session, exact: false });
  }

  function onFocus() {
    if (editSession && !targetMatchesCurrent(editSession)) {
      draftText = null;
      if (inputEl) inputEl.value = formatDisplay(currentPx);
    }
    beginSession();
  }

  function onBlur() {
    // Native change fires for a committed draft; leave the input's value to
    // that handler and only leave edit mode here.
    exitEditing();
  }

  function onInput(event: Event) {
    const input = event.currentTarget as HTMLInputElement;
    if (pendingExactPt !== undefined) {
      draftText = input.value;
      return;
    }
    if (editSession) {
      if (!targetMatchesCurrent(editSession)) {
        restore(input);
        requiresFreshIntent = true;
        return;
      }
      requiresFreshIntent = false;
    } else {
      beginSession();
    }
    draftText = input.value;
  }

  function onInputChange(event: Event): boolean {
    const input = event.currentTarget as HTMLInputElement;
    if (pendingExactPt !== undefined) {
      const pt = pendingExactPt;
      const session = editSession;
      if (!session || !targetMatchesCurrent(session)) {
        restore(input);
        return false;
      }
      return commitPoints(input, pt, { session, exact: true });
    }
    return commitManual(input, "change");
  }

  function adjust(input: HTMLInputElement | undefined, direction: 1 | -1, group?: symbol): boolean {
    if (!input || input.disabled || disabled) return false;
    if (editSession && !targetMatchesCurrent(editSession)) {
      restore(input);
      requiresFreshIntent = true;
      return false;
    }
    // Keep keyboard edits in this field even when a step reaches a limit.
    input.focus({ preventScroll: true });
    if (!validDpmm) return false;
    if (!editSession) beginSession();
    else requiresFreshIntent = false;
    const session = editSession!;
    if (!targetMatchesCurrent(session)) {
      restore(input);
      requiresFreshIntent = true;
      return false;
    }
    const draft = parsePointText(input.value);
    const reference = draft ? draft.pt : committedReferencePoint();
    const target = adjacentPreset(direction, reference);
    if (target === undefined) {
      if (!draft) restore(input);
      return false;
    }
    const nextPx = pixelsForPoints(target, dpmm);
    if (!withinBounds(nextPx)) {
      if (!draft) restore(input);
      return false;
    }
    const nextDisplay = formatDisplay(nextPx);
    if (!nextDisplay) {
      restore(input);
      return false;
    }
    if (currentPx !== undefined && samePixels(nextPx, currentPx)) {
      restore(input);
      return false;
    }
    input.value = nextDisplay;
    pendingExactPt = target;
    try {
      dispatchNumberStep(input, group);
    } finally {
      pendingExactPt = undefined;
    }
    // The synchronous change handler either committed nextPx or restored the old display.
    if (currentPx !== nextPx) return false;
    const further = adjacentFontSizePreset(target, direction, presetAllowed);
    return further !== undefined;
  }

  function adjustFromButton(button: HTMLButtonElement, direction: 1 | -1, group?: symbol): boolean {
    const field = button.closest(".number-field");
    const input = field?.querySelector<HTMLInputElement>("input") ?? inputEl;
    return adjust(input, direction, group);
  }

  function onInputKeydown(event: KeyboardEvent) {
    if (event.isComposing) return;
    if (event.key === "ArrowUp" || event.key === "ArrowDown") {
      if (disabled) return;
      event.preventDefault();
      event.stopPropagation();
      adjust(inputEl, event.key === "ArrowUp" ? 1 : -1);
      return;
    }
    if (event.key === "Enter") {
      event.preventDefault();
      event.stopPropagation();
      if (!editing) {
        enterEdit(true);
        return;
      }
      commitManual(inputEl, "enter");
      exitEditing();
      return;
    }
    if (event.key === "F2") {
      event.preventDefault();
      event.stopPropagation();
      if (!editing) enterEdit(true);
      else inputEl?.select();
      return;
    }
    if (event.key === "Escape") {
      event.preventDefault();
      event.stopPropagation();
      if (open) {
        closeMenu(true);
        return;
      }
      if (editing) {
        restore(inputEl);
        inputEl?.focus({ preventScroll: true });
      }
    }
  }

  function setup(node: HTMLDivElement) {
    const input = node.querySelector<HTMLInputElement>("input");
    if (!input) return;
    input.inputMode = "decimal";
    const detachWheel = scrollPastNumber(input);
    const onDoubleClick = (event: MouseEvent) => {
      if (event.button !== 0 || event.shiftKey || event.ctrlKey || event.metaKey || event.altKey) return;
      if (editing) return;
      event.preventDefault();
      event.stopImmediatePropagation();
      enterEdit(true);
    };
    input.addEventListener("dblclick", onDoubleClick, true);
    // Keep focused step buttons from reaching canvas shortcuts such as
    // Delete/Backspace, Escape and arrow nudging. Tab and modifier shortcuts
    // keep their normal behavior.
    const stepButtons = [...node.querySelectorAll<HTMLButtonElement>(".fs-adjust button")];
    const stopStepKeys = (event: KeyboardEvent) => {
      if (event.key === "Tab" || event.ctrlKey || event.metaKey || event.altKey) return;
      event.stopPropagation();
    };
    stepButtons.forEach(button => button.addEventListener("keydown", stopStepKeys));
    return () => {
      stepButtons.forEach(button => button.removeEventListener("keydown", stopStepKeys));
      input.removeEventListener("dblclick", onDoubleClick, true);
      detachWheel();
    };
  }

  const trackInput = (node: HTMLInputElement) => trackDocumentInput?.(node);

  function enabledOptions(): HTMLButtonElement[] {
    if (!menuEl) return [];
    return [...menuEl.querySelectorAll<HTMLButtonElement>('[role="option"]')]
      .filter((option) => !option.disabled);
  }

  function focusedOption(): HTMLButtonElement | undefined {
    const menu = menuEl;
    const active = document.activeElement;
    if (!menu || !(active instanceof HTMLButtonElement) || !menu.contains(active)) return undefined;
    return active.getAttribute("role") === "option" ? active : undefined;
  }

  function positionMenu() {
    if (!open) return;
    const box = valueEl;
    const menu = menuEl;
    if (!box || !menu) return;
    const viewportWidth = window.innerWidth || document.documentElement.clientWidth || 0;
    const viewportHeight = window.innerHeight || document.documentElement.clientHeight || 0;
    const boxRect = box.getBoundingClientRect();
    // The list tracks the outer edges of the whole number + arrow box,
    // excluding the separate minus/plus buttons. Keep fractional coordinates
    // so both edges line up exactly in layouts with subpixel widths.
    let width = boxRect.width || MENU_FALLBACK_WIDTH;
    let left = boxRect.left;
    if (viewportWidth > 0) {
      if (width > viewportWidth) {
        width = viewportWidth;
        left = 0;
      } else if (left < 0) {
        left = 0;
      } else if (left + width > viewportWidth) {
        left = viewportWidth - width;
      }
    }
    menu.style.width = `${width}px`;
    // Clear any previous fit so the full list height can be measured again
    // when the window grows or the field moves to a roomier position.
    menu.style.maxHeight = "";
    const menuRect = menu.getBoundingClientRect();
    const naturalHeight = menuRect.height || MENU_FALLBACK_HEIGHT;
    let top: number;
    let nextPlacement: "above" | "below" = "below";
    let height = naturalHeight;
    if (viewportHeight > 0) {
      const belowSpace = Math.max(0, viewportHeight - MENU_MARGIN - (boxRect.bottom + MENU_GAP));
      const aboveSpace = Math.max(0, boxRect.top - MENU_GAP - MENU_MARGIN);
      if (naturalHeight <= belowSpace) {
        nextPlacement = "below";
      } else if (naturalHeight <= aboveSpace) {
        nextPlacement = "above";
      } else {
        // Never cover the trigger box: use the larger side and cap the list
        // height there so the remaining options stay reachable by scrolling.
        nextPlacement = belowSpace >= aboveSpace ? "below" : "above";
      }
      const available = nextPlacement === "below" ? belowSpace : aboveSpace;
      if (available < naturalHeight) {
        height = available;
        menu.style.maxHeight = `${height}px`;
      }
      const viewportFit = Math.max(0, viewportHeight - MENU_MARGIN * 2);
      if (height > viewportFit) {
        height = viewportFit;
        menu.style.maxHeight = `${height}px`;
      }
    }
    if (nextPlacement === "below") {
      top = boxRect.bottom + MENU_GAP;
    } else {
      top = boxRect.top - MENU_GAP - height;
    }
    if (viewportHeight > 0) {
      // If resizing pushed the trigger outside the viewport, keep the menu
      // inside the visible edges instead of leaving an offscreen list.
      const maxTop = Math.max(MENU_MARGIN, viewportHeight - MENU_MARGIN - height);
      top = Math.min(Math.max(top, MENU_MARGIN), maxTop);
    }
    menu.style.left = `${left}px`;
    menu.style.top = `${top}px`;
    menu.style.visibility = "visible";
    placement = nextPlacement;
    // Repositioning or capping the list must not leave the keyboard-focused
    // option scrolled out of view while it can still be confirmed with Enter.
    const active = focusedOption();
    if (active) ensureOptionVisible(active);
  }

  function scrollToCurrentOption() {
    const menu = menuEl;
    if (!menu) return;
    const options = [...menu.querySelectorAll<HTMLButtonElement>('[role="option"]')];
    if (!options.length) return;
    const exact = currentPreset === undefined
      ? -1
      : FONT_SIZE_PRESETS_PT.indexOf(currentPreset);
    const reference = referencePoint();
    const index = exact >= 0 ? exact : nearestFontSizePresetIndex(reference);
    const option = options[index];
    const rowHeight = option?.getBoundingClientRect().height || OPTION_FALLBACK_HEIGHT;
    const viewportHeight = window.innerHeight || document.documentElement.clientHeight || MENU_FALLBACK_HEIGHT;
    const menuHeight = menu.clientHeight || Math.min(MENU_FALLBACK_HEIGHT, Math.max(rowHeight, viewportHeight - MENU_MARGIN * 2));
    menu.scrollTop = Math.max(0, index * rowHeight - (menuHeight - rowHeight) / 2);
  }

  function ensureOptionVisible(option: HTMLButtonElement) {
    const menu = menuEl;
    if (!menu) return;
    const viewport = menu.getBoundingClientRect();
    const optionRect = option.getBoundingClientRect();
    const inset = menu.clientTop || 0;
    const viewportHeight = menu.clientHeight ||
      Math.max(0, viewport.height - inset * 2) ||
      Math.min(MENU_FALLBACK_HEIGHT, Math.max(1, (window.innerHeight || MENU_FALLBACK_HEIGHT) - MENU_MARGIN * 2));
    if (optionRect.height > 0 && viewportHeight > 0) {
      const top = viewport.top + inset;
      const bottom = top + viewportHeight;
      if (optionRect.top < top) menu.scrollTop = Math.max(0, menu.scrollTop + optionRect.top - top);
      else if (optionRect.bottom > bottom) menu.scrollTop = Math.max(0, menu.scrollTop + optionRect.bottom - bottom);
      return;
    }
    const options = [...menu.querySelectorAll<HTMLButtonElement>('[role="option"]')];
    const index = options.indexOf(option);
    if (index < 0) return;
    const rowHeight = optionRect.height || OPTION_FALLBACK_HEIGHT;
    const top = index * rowHeight;
    const bottom = top + rowHeight;
    if (top < menu.scrollTop) menu.scrollTop = top;
    else if (bottom > menu.scrollTop + viewportHeight) menu.scrollTop = bottom - viewportHeight;
  }

  function focusInitialOption() {
    const menu = menuEl;
    if (!menu) return;
    const options = [...menu.querySelectorAll<HTMLButtonElement>('[role="option"]')];
    if (!options.length) return;
    const currentIndex = currentPreset === undefined ? -1 : FONT_SIZE_PRESETS_PT.indexOf(currentPreset);
    const enabledIndexes = options
      .map((option, index) => ({ option, index }))
      .filter(({ option }) => !option.disabled);
    if (!enabledIndexes.length) return;
    let target = enabledIndexes.find(({ index }) => index === currentIndex);
    if (!target) {
      const reference = referencePoint();
      const nearest = nearestFontSizePresetIndex(reference);
      target = enabledIndexes.reduce((best, candidate) =>
        Math.abs(candidate.index - nearest) < Math.abs(best.index - nearest) ? candidate : best, enabledIndexes[0]);
    }
    target.option.focus({ preventScroll: true });
    ensureOptionVisible(target.option);
  }

  function openMenu() {
    if (disabled || open) return;
    open = true;
  }

  function closeMenu(returnFocus = true, preventScroll = false) {
    if (!open) return;
    open = false;
    const trigger = triggerEl;
    if (returnFocus && trigger?.isConnected) trigger.focus({ preventScroll });
  }

  function toggleMenu() {
    if (open) closeMenu(true);
    else openMenu();
  }

  function onTriggerKeydown(event: KeyboardEvent) {
    const plain = !event.ctrlKey && !event.metaKey && !event.altKey && event.key !== "Tab";
    if (plain) event.stopPropagation();
    if (event.key === "ArrowDown" || event.key === "ArrowUp") {
      event.preventDefault();
      openMenu();
      return;
    }
    if (event.key === "Enter" || event.key === " ") {
      event.preventDefault();
      toggleMenu();
      return;
    }
    if (event.key === "Escape" && open) {
      event.preventDefault();
      closeMenu(true);
    }
  }

  function onMenuKeydown(event: KeyboardEvent) {
    // Keep editor shortcuts behind the open listbox.
    event.stopPropagation();
    if (event.key === "Escape") {
      event.preventDefault();
      closeMenu(true);
      return;
    }
    if (event.key === "Tab") {
      event.preventDefault();
      closeMenu(true);
      return;
    }
    const options = enabledOptions();
    if (!options.length) return;
    const currentIndex = options.indexOf(document.activeElement as HTMLButtonElement);
    if (event.key === "Enter" || event.key === " ") {
      event.preventDefault();
      const option = document.activeElement as HTMLButtonElement | null;
      if (option?.dataset.fontSizePreset !== undefined) choosePreset(Number(option.dataset.fontSizePreset));
      return;
    }
    const focusAt = (index: number) => {
      event.preventDefault();
      const option = options[((index % options.length) + options.length) % options.length];
      option.focus({ preventScroll: true });
      ensureOptionVisible(option);
    };
    if (event.key === "ArrowDown") focusAt(currentIndex < 0 ? 0 : currentIndex + 1);
    else if (event.key === "ArrowUp") focusAt(currentIndex < 0 ? options.length - 1 : currentIndex - 1);
    else if (event.key === "Home") focusAt(0);
    else if (event.key === "End") focusAt(options.length - 1);
    else if (event.key === "PageDown") focusAt(currentIndex < 0 ? 0 : currentIndex + 5);
    else if (event.key === "PageUp") focusAt(currentIndex < 0 ? options.length - 1 : currentIndex - 5);
  }

  function choosePreset(preset: number) {
    if (disabled) return;
    if (!presetAllowed(preset)) return;
    const input = inputEl;
    if (editSession && !targetMatchesCurrent(editSession)) {
      restore(input);
      requiresFreshIntent = true;
      closeMenu(true);
      return;
    }
    if (!input || !input.isConnected) {
      closeMenu(true);
      return;
    }
    if (!editSession) beginSession();
    else requiresFreshIntent = false;
    const session = editSession!;
    if (!targetMatchesCurrent(session)) {
      restore(input);
      requiresFreshIntent = true;
      closeMenu(true);
      return;
    }
    commitPoints(input, preset, { session, exact: true });
    closeMenu(true);
  }

  $effect(() => {
    if (!open) return;
    const menu = menuEl;
    const box = valueEl;
    if (!menu || !box) return;
    // Reveal the menu in the same step that positions it so focus can move to
    // a visible option. The wrapper stays scrollable and never clips the fixed layer.
    positionMenu();
    scrollToCurrentOption();
    focusInitialOption();

    const onResize = () => positionMenu();
    const resizeObserver = typeof ResizeObserver === "undefined"
      ? undefined
      : new ResizeObserver(() => positionMenu());
    resizeObserver?.observe(box);
    const onScroll = (event: Event) => {
      if (event.target instanceof Node && menu.contains(event.target)) return;
      closeMenu(false, true);
    };
    const onOutside = (event: Event) => {
      if (event.target instanceof Node && wrapperEl?.contains(event.target)) return;
      closeMenu(false, true);
    };
    const onGlobalKeydown = (event: KeyboardEvent) => {
      if (event.key !== "Escape") return;
      if (event.target instanceof Node && wrapperEl?.contains(event.target)) return;
      event.preventDefault();
      event.stopPropagation();
      closeMenu(true);
    };
    window.addEventListener("resize", onResize);
    window.addEventListener("scroll", onScroll, true);
    document.addEventListener("pointerdown", onOutside, true);
    document.addEventListener("mousedown", onOutside, true);
    document.addEventListener("click", onOutside, true);
    window.addEventListener("keydown", onGlobalKeydown, true);
    return () => {
      resizeObserver?.disconnect();
      window.removeEventListener("resize", onResize);
      window.removeEventListener("scroll", onScroll, true);
      document.removeEventListener("pointerdown", onOutside, true);
      document.removeEventListener("mousedown", onOutside, true);
      document.removeEventListener("click", onOutside, true);
      window.removeEventListener("keydown", onGlobalKeydown, true);
    };
  });
</script>

<div class="number-field font-size-field" bind:this={wrapperEl} {@attach setup}>
  <div class="fs-adjust">
    <button
      type="button"
      class="step decrement"
      data-step="-1"
      aria-label={labels.fontSizeDecrease}
      title={labels.fontSizeDecrease}
      disabled={!canDecrease}
      {...stepButton((button, group) => adjustFromButton(button, -1, group))}
    >
      <ControlIcon name="minus" size={14} />
    </button>
    <button
      type="button"
      class="step increment"
      data-step="1"
      aria-label={labels.fontSizeIncrease}
      title={labels.fontSizeIncrease}
      disabled={!canIncrease}
      {...stepButton((button, group) => adjustFromButton(button, 1, group))}
    >
      <ControlIcon name="plus" size={14} />
    </button>
  </div>
  <div class="fs-value" class:editing bind:this={valueEl}>
    <span class="fs-measure" aria-hidden="true" bind:this={measureEl}>{fitText}</span>
    <input
      bind:this={inputEl}
      {id}
      class="v fs-input"
      type="number"
      step="any"
      min={Number.isFinite(minPt) ? minPt : undefined}
      max={maxPt !== undefined && Number.isFinite(maxPt) ? maxPt : undefined}
      value={currentDisplay}
      placeholder={valuePx === undefined ? labels.sizeMixed : undefined}
      readonly={!editing}
      style:width={inputStyleWidth}
      {disabled}
      {@attach trackInput}
      onfocus={onFocus}
      onblur={onBlur}
      oninput={onInput}
      onchange={(event) => { onInputChange(event); }}
      onkeydown={onInputKeydown}
    />
    <div class="fs-open" aria-hidden="true" onclick={() => { if (!editing) toggleMenu(); }}></div>
    <button
      bind:this={triggerEl}
      type="button"
      class="step dropdown"
      aria-label={labels.fontSizePresets}
      title={labels.fontSizePresets}
      aria-haspopup="listbox"
      aria-expanded={open}
      aria-controls={open ? listId : undefined}
      {disabled}
      onclick={toggleMenu}
      onkeydown={onTriggerKeydown}
    >
      <ControlIcon name="down" size={12} />
    </button>
  </div>

  {#if open}
    <div
      class="fs-scrim"
      role="presentation"
      onclick={() => closeMenu(false, true)}
      oncontextmenu={(event) => { event.preventDefault(); closeMenu(false, true); }}
    ></div>
    <div
      bind:this={menuEl}
      id={listId}
      class="fs-menu"
      role="listbox"
      aria-label={labels.fontSizePresets}
      tabindex="-1"
      data-placement={placement}
      style="visibility:hidden"
      onkeydown={onMenuKeydown}
      onclick={(event) => event.stopPropagation()}
    >
      {#each FONT_SIZE_PRESETS_PT as preset (preset)}
        <button
          type="button"
          role="option"
          tabindex="-1"
          data-font-size-preset={preset}
          aria-selected={preset === currentPreset}
          disabled={!presetAllowed(preset)}
          onclick={() => choosePreset(preset)}
        >{labels.fontSizeOption(formatFontSizePt(preset))}</button>
      {/each}
    </div>
  {/if}
</div>

<style>
  .font-size-field {
    position: relative;
    display: flex;
    align-items: stretch;
    gap: 6px;
    min-width: 0;
    min-height: 31px;
    flex: 1;
    box-sizing: border-box;
    background: transparent;
    border: 0;
  }
  .fs-adjust {
    flex: none;
    display: flex;
    align-items: stretch;
    gap: 4px;
  }
  .step {
    flex: none;
    display: grid;
    place-content: center;
    border: 0;
    padding: 0;
    margin: 0;
    background: transparent;
    color: var(--i7-text-2);
    cursor: pointer;
    touch-action: none;
    user-select: none;
    -webkit-touch-callout: none;
  }
  .step:enabled:where(:not([aria-expanded="true"])):hover { color: var(--i7-selected-text); background: var(--i7-hover); }
  .step:enabled:active, .dropdown[aria-expanded="true"] { color: var(--i7-selected-text); background: var(--i7-open-bg); }
  .step:disabled { cursor: default; color: var(--i7-text-disabled); background: var(--i7-radio-track); }
  .step:focus-visible { outline: 2px solid var(--i7-focus); outline-offset: -2px; position: relative; z-index: 1; }
  .decrement, .increment {
    width: 24px;
    background: var(--i7-value-bg);
    border: 1px solid var(--i7-input-border);
    border-radius: var(--i7-radius-field);
  }
  .fs-value {
    position: relative;
    flex: 1 1 0;
    min-width: 0;
    display: flex;
    align-items: stretch;
    box-sizing: border-box;
    background: var(--i7-value-bg);
    border: 1px solid var(--i7-input-border);
    border-radius: var(--i7-radius-field);
  }
  .fs-value:has(.fs-input:disabled) {
    background: var(--i7-radio-track);
    border-color: var(--i7-divider);
  }
  .fs-value:has(.fs-input:disabled) .fs-open { cursor: default; }
  .fs-value:hover:has(.fs-input:enabled):not(:focus-within) { border-color: var(--i7-border-hover); }
  .fs-value:focus-within { background: var(--i7-white); }
  .fs-value:has(.fs-input:focus-visible) { outline: 2px solid var(--i7-focus); outline-offset: -2px; }
  .dropdown {
    width: 18px;
    background: transparent;
    border: 0;
    border-left: 1px solid var(--i7-divider);
    border-radius: 0 6px 6px 0;
  }
  .dropdown[aria-expanded="true"] {
    position: relative;
    z-index: 77;
  }
  .fs-open {
    flex: 1 1 0;
    min-width: 0;
    cursor: pointer;
  }
  .fs-measure {
    position: absolute;
    left: 0;
    top: 0;
    visibility: hidden;
    pointer-events: none;
    white-space: pre;
    font-family: var(--font-mono);
    font-size: var(--fs-value-font-size, 12.5px);
    font-weight: 500;
  }
  .fs-input {
    flex: 0 0 auto;
    min-width: 0;
    box-sizing: border-box;
    margin: 0;
    padding: 6px 6px 6px 8px;
    border: 0;
    border-radius: 6px 0 0 6px;
    background: transparent;
    color: var(--i7-text);
    font-family: var(--font-mono);
    font-size: var(--fs-value-font-size, 12.5px);
    font-weight: 500;
    text-align: left;
    cursor: text;
    appearance: textfield;
  }
  .fs-value.editing .fs-input {
    flex: 1 1 0;
    width: auto;
  }
  .fs-value.editing .fs-open { display: none; }
  .fs-input:disabled { color: var(--i7-text-disabled); cursor: default; }
  /* Let the numeric hit area keep its measured width. Show focus on the whole value box. */
  @supports selector(:has(*)) {
    .fs-input:focus { outline: none; }
  }
  .fs-input::-webkit-inner-spin-button,
  .fs-input::-webkit-outer-spin-button { appearance: none; margin: 0; }
  .fs-input::placeholder { color: var(--i7-text-disabled); }

  .fs-scrim { position: fixed; inset: 0; z-index: 75; }
  .fs-menu {
    position: fixed;
    z-index: 76;
    min-width: 0;
    max-height: min(240px, calc(100vh - 16px));
    padding: 2px;
    border: 1px solid var(--i7-menu-border);
    border-radius: 6px;
    background: var(--i7-dialog);
    box-shadow: none;
    display: flex;
    flex-direction: column;
    overflow-y: auto;
    box-sizing: border-box;
  }
  .fs-menu [role="option"] {
    display: flex;
    align-items: center;
    width: 100%;
    min-height: 24px;
    flex: none;
    box-sizing: border-box;
    padding: 0 8px;
    border: 1px solid transparent;
    border-radius: 3px;
    background: transparent;
    color: var(--i7-text-2);
    font: 12px var(--font-mono);
    text-align: left;
    white-space: nowrap;
    cursor: pointer;
  }
  .fs-menu [role="option"]:hover:not(:disabled):not([aria-selected="true"]) {
    color: var(--i7-text);
    background: var(--i7-hover);
  }
  .fs-menu [role="option"][aria-selected="true"] {
    background: var(--i7-open-bg);
    color: var(--i7-selected-text);
    border-color: var(--i7-selected-border);
    font-weight: 600;
  }
  .fs-menu [role="option"]:focus-visible {
    outline: 2px solid var(--i7-focus);
    outline-offset: -2px;
  }
  .fs-menu [role="option"]:disabled {
    cursor: default;
    color: var(--i7-text-disabled);
    background: var(--i7-radio-track);
  }
  @media (pointer: coarse) {
    .font-size-field { min-height: 42px; }
    .decrement, .increment { width: 30px; }
    .dropdown { width: 26px; }
  }
</style>
