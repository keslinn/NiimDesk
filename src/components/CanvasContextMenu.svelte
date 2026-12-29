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

  // Only direction/navigation keys, Escape and Tab are consumed here; they
  // must not nudge the artwork behind the open menu. The shortcuts shown by
  // the menu stay with the editor's single existing keyboard implementation,
  // so an enabled Ctrl+D (or Delete and the history keys) still works while
  // focus sits on a menu item. Tab stays inside the open menu rather than
  // moving to the covered editor.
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
      style={`left:${Math.max(4, Math.min(x, window.innerWidth - 215))}px;top:${Math.max(4, Math.min(y, window.innerHeight - menuHeight - 4))}px`}
      onclick={(event) => event.stopPropagation()}
      onkeydown={handleKeydown}
    >
      <button type="button" role="menuitem" disabled={!hasSelection} aria-label={labels.copyAria} onclick={() => act(onCopy)}>{labels.copy} <kbd aria-hidden="true">{labels.shortcutKeys.copy}</kbd></button>
      <button type="button" role="menuitem" disabled={!hasSelection} aria-label={labels.cutAria} onclick={() => act(onCut)}>{labels.cut} <kbd aria-hidden="true">{labels.shortcutKeys.cut}</kbd></button>
      <button type="button" role="menuitem" aria-label={labels.pasteAria} onclick={() => act(onPaste)}>{labels.paste} <kbd aria-hidden="true">{labels.shortcutKeys.paste}</kbd></button>
      {#if canPasteInternal}
        <button type="button" role="menuitem" aria-label={pasteInternalLabel} onclick={() => act(onPasteInternal)}>{pasteInternalLabel}</button>
      {/if}
      <button type="button" role="menuitem" disabled={!hasSelection} aria-label={labels.duplicateAria} onclick={() => act(onDuplicate)}>{labels.duplicate} <kbd aria-hidden="true">{labels.shortcutKeys.duplicate}</kbd></button>
      <hr />
      <button type="button" role="menuitem" disabled={!canGroup} aria-label={labels.groupAria} onclick={() => act(onGroup)}>{labels.group} <kbd aria-hidden="true">{labels.shortcutKeys.group}</kbd></button>
      <button type="button" role="menuitem" disabled={!canUngroup} aria-label={labels.ungroupAria} onclick={() => act(onUngroup)}>{labels.ungroup} <kbd aria-hidden="true">{labels.shortcutKeys.ungroup}</kbd></button>
      <button type="button" role="menuitem" disabled={!hasSelection} aria-label={labels.frontAria} onclick={() => act(onFront)}>{labels.front}</button>
      <button type="button" role="menuitem" disabled={!hasSelection} aria-label={labels.backAria} onclick={() => act(onBack)}>{labels.back}</button>
      <hr />
      <button type="button" role="menuitem" disabled={!hasSelection} aria-label={labels.lockAria} onclick={() => act(onLock)}>{labels.lock}</button>
      <button type="button" role="menuitem" disabled={!hasSelection} aria-label={labels.deleteAria} class="danger" onclick={() => act(onDelete)}>{labels.delete} <kbd aria-hidden="true">{labels.shortcutKeys.delete}</kbd></button>
    </div>
  </div>
{/if}

<style>
  .scrim { position: fixed; inset: 0; z-index: 80; }
  .menu {
    position: fixed;
    width: 204px;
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
    justify-content: space-between;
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
  kbd { color: var(--ink-3); font: 9.5px var(--font-mono); }
</style>
