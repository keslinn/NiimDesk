<script lang="ts">
  import type { CanvasMenuLabels } from "$/locale/canvas_menu";

  interface Props {
    open: boolean;
    x: number;
    y: number;
    hasSelection: boolean;
    canPasteInternal: boolean;
    labels: CanvasMenuLabels;
    pasteInternalLabel: string;
    canGroup: boolean;
    canUngroup: boolean;
    onClose: () => void;
    onCopy: () => void;
    onCut: () => void;
    onPaste: () => void;
    onPasteInternal: () => void;
    onDuplicate: () => void;
    onDelete: () => void;
    onGroup: () => void;
    onUngroup: () => void;
    onFront: () => void;
    onBack: () => void;
    onLock: () => void;
  }
  let { open, x, y, hasSelection, canPasteInternal, labels, pasteInternalLabel, canGroup, canUngroup, onClose, onCopy, onCut, onPaste, onPasteInternal, onDuplicate, onDelete, onGroup, onUngroup, onFront, onBack, onLock }: Props = $props();

  let menuEl = $state<HTMLDivElement>();
  let menuHeight = $state(420);
  let menuWidth = $state(136);
  let opened = false;
  let previousFocus: HTMLElement | null = null;
  const act = (callback: () => void) => { callback(); onClose(); };

  const enabledItems = (menu: HTMLElement) =>
    [...menu.querySelectorAll<HTMLButtonElement>("button:not([disabled])")];

  function focusFirstEnabled(menu: HTMLElement) {
    enabledItems(menu)[0]?.focus();
  }

  function moveFocus(menu: HTMLElement, step: 1 | -1) {
    const items = enabledItems(menu);
    if (items.length === 0) return;
    const index = items.indexOf(document.activeElement as HTMLButtonElement);
    const next = index < 0
      ? (step === 1 ? 0 : items.length - 1)
      : (index + step + items.length) % items.length;
    items[next].focus();
  }

  // The scrim has no visible control; the first enabled item receives the
  // keyboard focus so arrow keys and Tab work without a mouse. Closing puts
  // the focus back only when the close did not already move it elsewhere
  // (for example into a dialog opened by a menu action).
  $effect(() => {
    if (open) {
      if (!opened) {
        opened = true;
        previousFocus = document.activeElement instanceof HTMLElement ? document.activeElement : null;
      }
      // Reading the bound element starts this effect again once the menu is
      // in the DOM, without stealing focus on later language re-renders.
      const menu = menuEl;
      if (menu && !menu.contains(document.activeElement)) focusFirstEnabled(menu);
      return;
    }
    if (!opened) return;
    opened = false;
    const target = previousFocus;
    previousFocus = null;
    if (!target || target === document.body || !target.isConnected) return;
    queueMicrotask(() => {
      // A still-open reopened menu, or a control focused by the action, wins.
      if (open) return;
      const active = document.activeElement;
      if (active && active !== document.body) return;
      target.focus();
    });
  });

  // Menu navigation must not move the artwork underneath.
  function handleKeydown(event: KeyboardEvent) {
    const menu = menuEl;
    if (!menu) return;
    if (event.key === "Escape") {
      event.preventDefault();
      event.stopPropagation();
      onClose();
      return;
    }
    if (event.key === "Tab") {
      event.preventDefault();
      event.stopPropagation();
      moveFocus(menu, event.shiftKey ? -1 : 1);
      return;
    }
    if (event.key === "ArrowDown" || event.key === "ArrowUp") {
      event.preventDefault();
      event.stopPropagation();
      moveFocus(menu, event.key === "ArrowDown" ? 1 : -1);
      return;
    }
    if (event.key === "ArrowLeft" || event.key === "ArrowRight") {
      event.preventDefault();
      event.stopPropagation();
      return;
    }
    if (event.key === "Home" || event.key === "End") {
      event.preventDefault();
      event.stopPropagation();
      const items = enabledItems(menu);
      (event.key === "Home" ? items[0] : items.at(-1))?.focus();
    }
  }
</script>

{#if open}
  <div class="scrim" role="presentation" onclick={onClose} oncontextmenu={(event) => { event.preventDefault(); onClose(); }}>
    <div
      class="menu"
      role="menu"
      aria-label={labels.menuLabel}
      tabindex="-1"
      bind:this={menuEl}
      bind:offsetHeight={menuHeight}
      bind:offsetWidth={menuWidth}
      style={`left:${Math.max(4, Math.min(x, window.innerWidth - menuWidth - 4))}px;top:${Math.max(4, Math.min(y, window.innerHeight - menuHeight - 4))}px`}
      onclick={(event) => event.stopPropagation()}
      onkeydown={handleKeydown}
    >
      <button type="button" role="menuitem" disabled={!hasSelection} aria-label={labels.copy} onclick={() => act(onCopy)}>{labels.copy}</button>
      <button type="button" role="menuitem" disabled={!hasSelection} aria-label={labels.cut} onclick={() => act(onCut)}>{labels.cut}</button>
      <button type="button" role="menuitem" aria-label={labels.paste} onclick={() => act(onPaste)}>{labels.paste}</button>
      {#if canPasteInternal}
        <button type="button" role="menuitem" aria-label={pasteInternalLabel} onclick={() => act(onPasteInternal)}>{pasteInternalLabel}</button>
      {/if}
      <button type="button" role="menuitem" disabled={!hasSelection} aria-label={labels.duplicate} onclick={() => act(onDuplicate)}>{labels.duplicate}</button>
      <hr />
      <button type="button" role="menuitem" disabled={!canGroup} aria-label={labels.group} onclick={() => act(onGroup)}>{labels.group}</button>
      <button type="button" role="menuitem" disabled={!canUngroup} aria-label={labels.ungroup} onclick={() => act(onUngroup)}>{labels.ungroup}</button>
      <button type="button" role="menuitem" disabled={!hasSelection} aria-label={labels.front} onclick={() => act(onFront)}>{labels.front}</button>
      <button type="button" role="menuitem" disabled={!hasSelection} aria-label={labels.back} onclick={() => act(onBack)}>{labels.back}</button>
      <hr />
      <button type="button" role="menuitem" disabled={!hasSelection} aria-label={labels.lock} onclick={() => act(onLock)}>{labels.lock}</button>
      <button type="button" role="menuitem" disabled={!hasSelection} aria-label={labels.delete} class="danger" onclick={() => act(onDelete)}>{labels.delete}</button>
    </div>
  </div>
{/if}

<style>
  .scrim { position: fixed; inset: 0; z-index: 80; }
  .menu {
    position: fixed;
    width: max-content;
    min-width: min(136px, 100vw - 8px);
    max-width: calc(100vw - 8px);
    max-height: calc(100dvh - 8px);
    overflow: auto;
    padding: 6px;
    border: 1.5px solid var(--ink);
    border-radius: 6px;
    background: var(--raised);
    box-shadow: var(--shadow-lg);
  }
  button {
    width: 100%;
    display: flex;
    overflow-wrap: anywhere;
    border: 0;
    border-radius: 3px;
    background: transparent;
    padding: 7px 8px;
    color: var(--ink-2);
    font: 12px var(--font-ui);
    cursor: pointer;
    text-align: left;
  }
  button:hover:not(:disabled) { color: var(--ink); background: var(--paper-2); }
  button:focus-visible {
    color: var(--ink);
    background: var(--paper-2);
    outline: 2px solid var(--blue);
    outline-offset: -2px;
  }
  button:disabled { opacity: 0.35; cursor: default; }
  button.danger { color: var(--red-2); }
  hr { border: 0; border-top: 1px solid var(--line); margin: 5px 2px; }
</style>
