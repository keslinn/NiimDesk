<script lang="ts">
  import type { PaperTableText } from "$/locale/paper_table";
  import type { TableMenuAction, TableMenuKind } from "$/utils/table_editor";

  interface Props {
    open: boolean;
    x: number;
    y: number;
    kind: TableMenuKind;
    locked?: boolean;
    labels: PaperTableText;
    onClose: () => void;
    onAction: (action: TableMenuAction) => void;
  }

  let { open, x, y, kind, locked = false, labels, onClose, onAction }: Props = $props();

  let menuEl = $state<HTMLDivElement>();
  let opened = false;
  let previousFocus: HTMLElement | null = null;

  type Item = { action: TableMenuAction; label: string; danger?: boolean };

  const items = $derived.by((): Item[] => {
    const rowItems: Item[] = [
      { action: "insert-row-above", label: labels.insertRowAbove },
      { action: "insert-row-below", label: labels.insertRowBelow },
      { action: "delete-rows", label: labels.deleteRows, danger: true },
    ];
    const columnItems: Item[] = [
      { action: "insert-column-left", label: labels.insertColumnLeft },
      { action: "insert-column-right", label: labels.insertColumnRight },
      { action: "delete-columns", label: labels.deleteColumns, danger: true },
    ];
    const insertItems: Item[] = [
      { action: "insert-row-above", label: labels.insertRowAbove },
      { action: "insert-row-below", label: labels.insertRowBelow },
      { action: "insert-column-left", label: labels.insertColumnLeft },
      { action: "insert-column-right", label: labels.insertColumnRight },
    ];
    const mergeItems: Item[] = [
      { action: "merge-cells", label: labels.mergeCells },
      { action: "split-cells", label: labels.splitCells },
    ];
    if (kind === "table") return [...insertItems, ...mergeItems];
    if (kind === "row") return [...rowItems, ...mergeItems];
    if (kind === "column") return [...columnItems, ...mergeItems];
    return [
      { action: "edit-cell", label: labels.editCell },
      ...insertItems,
      ...rowItems.slice(2),
      ...columnItems.slice(2),
      ...mergeItems,
    ];
  });

  const title = $derived(
    kind === "table" ? labels.tableMenu
      : kind === "row" ? labels.rowMenu
        : kind === "column" ? labels.columnMenu
          : labels.cellMenu,
  );

  const position = $derived.by(() => {
    const width = Math.min(224, Math.max(160, (typeof window === "undefined" ? 320 : window.innerWidth) - 8));
    const height = Math.min(
      typeof window === "undefined" ? 420 : window.innerHeight - 8,
      items.length * 36 + (items.length > 1 ? 42 : 32),
    );
    const maxX = Math.max(4, (typeof window === "undefined" ? 320 : window.innerWidth) - width - 4);
    const maxY = Math.max(4, (typeof window === "undefined" ? 600 : window.innerHeight) - height - 4);
    return { left: Math.max(4, Math.min(x, maxX)), top: Math.max(4, Math.min(y, maxY)), width };
  });

  const act = (action: TableMenuAction) => {
    onAction(action);
    onClose();
  };

  const enabledItems = (menu: HTMLElement) =>
    [...menu.querySelectorAll<HTMLButtonElement>("button:not([disabled])")];

  function moveFocus(menu: HTMLElement, step: 1 | -1) {
    const list = enabledItems(menu);
    if (list.length === 0) return;
    const index = list.indexOf(document.activeElement as HTMLButtonElement);
    const next = index < 0
      ? (step === 1 ? 0 : list.length - 1)
      : (index + step + list.length) % list.length;
    list[next].focus();
  }

  $effect(() => {
    if (open) {
      if (!opened) {
        opened = true;
        previousFocus = document.activeElement instanceof HTMLElement ? document.activeElement : null;
      }
      const menu = menuEl;
      if (menu && !menu.contains(document.activeElement)) enabledItems(menu)[0]?.focus();
      return;
    }
    if (!opened) return;
    opened = false;
    const target = previousFocus;
    previousFocus = null;
    if (!target || target === document.body || !target.isConnected) return;
    queueMicrotask(() => {
      if (open) return;
      const active = document.activeElement;
      if (active && active !== document.body) return;
      target.focus();
    });
  });

  function handleKeydown(event: KeyboardEvent) {
    const menu = menuEl;
    if (!menu) return;
    event.stopPropagation();
    if (event.key === "Escape") {
      event.preventDefault();
      onClose();
      return;
    }
    if (event.key === "Tab") {
      event.preventDefault();
      moveFocus(menu, event.shiftKey ? -1 : 1);
      return;
    }
    if (event.key === "ArrowDown" || event.key === "ArrowUp") {
      event.preventDefault();
      moveFocus(menu, event.key === "ArrowDown" ? 1 : -1);
      return;
    }
    if (event.key === "ArrowLeft" || event.key === "ArrowRight") {
      event.preventDefault();
      return;
    }
    if (event.key === "Home" || event.key === "End") {
      event.preventDefault();
      const list = enabledItems(menu);
      (event.key === "Home" ? list[0] : list.at(-1))?.focus();
    }
  }
</script>

{#if open}
  <div class="scrim" role="presentation" onclick={onClose} oncontextmenu={(event) => { event.preventDefault(); onClose(); }}>
    <div
      class="menu"
      role="menu"
      aria-label={title}
      tabindex="-1"
      data-table-menu
      data-table-menu-kind={kind}
      bind:this={menuEl}
      style={`left:${position.left}px;top:${position.top}px;width:${position.width}px`}
      onclick={(event) => event.stopPropagation()}
      onkeydown={handleKeydown}
    >
      <p class="menu-title" aria-hidden="true">{title}</p>
      {#each items as item (item.action)}
        <button
          type="button"
          role="menuitem"
          class:danger={item.danger}
          data-table-action={item.action}
          disabled={locked}
          onclick={() => act(item.action)}
        >{item.label}</button>
      {/each}
    </div>
  </div>
{/if}

<style>
  .scrim { position: fixed; inset: 0; z-index: 80; }
  .menu {
    position: fixed;
    max-width: calc(100vw - 8px);
    max-height: calc(100vh - 8px);
    overflow-y: auto;
    padding: 6px;
    border: 1.5px solid var(--ink);
    border-radius: 6px;
    background: var(--raised);
    box-shadow: var(--shadow-lg);
  }
  .menu-title {
    margin: 2px 8px 5px;
    color: var(--ink-3);
    font: 600 12px/1.4 var(--font-ui);
    overflow-wrap: anywhere;
  }
  button {
    width: 100%;
    display: flex;
    align-items: center;
    border: 0;
    border-radius: 6px;
    background: transparent;
    padding: 7px 8px;
    min-height: 30px;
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
  button.danger:hover:enabled, button.danger:focus-visible {
    color: var(--i7-danger); background: var(--i7-danger-bg);
  }
</style>
