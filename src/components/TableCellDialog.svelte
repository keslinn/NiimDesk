<script lang="ts">
  import ControlIcon from "$/components/ControlIcon.svelte";
  import { tick } from "svelte";
  import { tabWrapTarget } from "$/utils/device_focus";
  import type { PaperTableText } from "$/locale/paper_table";
  import { MAX_TABLE_CELL_CHARS } from "$/utils/paper_table";

  interface Props {
    open: boolean;
    row: number;
    column: number;
    rowCount: number;
    columnCount: number;
    value: string;
    labels: PaperTableText;
    validate?: (text: string) => boolean;
    onApply: (text: string) => void;
    onCancel: () => void;
  }

  let { open, row, column, rowCount, columnCount, value, labels, validate, onApply, onCancel }: Props = $props();

  let dialog = $state<HTMLDivElement>();
  let field = $state<HTMLTextAreaElement>();
  let draft = $state("");

  const tooLong = $derived(draft.length > MAX_TABLE_CELL_CHARS);
  const error = $derived(
    tooLong
      ? labels.cellTooLong(MAX_TABLE_CELL_CHARS)
      : validate && !validate(draft) ? labels.cellDoesNotFit : "",
  );

  $effect(() => {
    if (!open) return;
    draft = value;
    void tick().then(() => {
      if (!open || !field) return;
      field.focus();
      field.select();
    });
  });

  const focusables = (): HTMLElement[] => dialog
    ? [...dialog.querySelectorAll<HTMLElement>("textarea:not([disabled]), button:not([disabled])")]
      .filter(element => element.tabIndex >= 0)
    : [];

  const apply = () => {
    if (error) return;
    onApply(draft);
  };
  const cancel = () => onCancel();

  const onDialogKeydown = (event: KeyboardEvent) => {
    // Keep editor shortcuts (nudge, delete, history) out of the covered canvas.
    event.stopPropagation();
    // While an input method is composing, Escape cancels the composition and
    // Ctrl/Meta+Enter belongs to the IME. Never discard or apply the draft
    // from those keys; the editor shortcuts above stay blocked either way.
    if (event.isComposing || event.keyCode === 229) return;
    if (event.key === "Escape") {
      event.preventDefault();
      cancel();
      return;
    }
    if (event.key === "Enter" && (event.ctrlKey || event.metaKey)) {
      event.preventDefault();
      if (event.ctrlKey !== event.metaKey && !event.altKey && !event.shiftKey && !event.repeat) apply();
      return;
    }
    if (event.key !== "Tab") return;
    const items = focusables();
    if (items.length === 0) {
      event.preventDefault();
      dialog?.focus();
      return;
    }
    const active = document.activeElement as HTMLElement | null;
    const target = tabWrapTarget(items.length, active ? items.indexOf(active) : -1, event.shiftKey);
    if (target !== null) {
      event.preventDefault();
      items[target].focus();
    }
  };

  const onBackdropClick = (event: MouseEvent) => {
    if (event.target === event.currentTarget) cancel();
  };
</script>

{#if open}
  <div class="backdrop table-cell-backdrop" role="presentation" onclick={onBackdropClick}>
    <div
      class="dialog table-cell-dialog"
      data-i7-dialog="cell" role="dialog"
      tabindex="-1"
      aria-modal="true"
      aria-labelledby="table-cell-title"
      data-table-cell-dialog
      data-row={row + 1}
      data-column={column + 1}
      lang={labels.lang}
      bind:this={dialog}
      onclick={(event) => event.stopPropagation()}
      onkeydown={onDialogKeydown}
    >
      <header>
        <h2 id="table-cell-title">{labels.editCellTitle}</h2>
        <button class="dialog-close" type="button" aria-label={labels.close} onclick={cancel}><ControlIcon name="close" size={18} /></button>
      </header>
      <div class="body">
        <p class="cell-location table-cell-location">
          {labels.cellLocation(row + 1, column + 1)}
        </p>
        <label class="cell-label" for="table-cell-input">{labels.cellContent}</label>
        <textarea
          id="table-cell-input"
          class="table-cell-input"
          dir="auto"
          rows="4"
          bind:this={field}
          bind:value={draft}
          aria-label={labels.cellContent}
          aria-invalid={error ? "true" : undefined}
          aria-describedby={error ? "table-cell-error" : undefined}
        ></textarea>
        {#if error}
          <p id="table-cell-error" class="cell-error" role="alert">{error}</p>
        {/if}
        <p class="hint">{labels.editHint}</p>
        <div class="actions">
          <button type="button" class="cancel table-cell-cancel" onclick={cancel}>{labels.cancel}</button>
          <button type="button" class="apply table-cell-apply" disabled={Boolean(error)} onclick={apply}>{labels.apply}</button>
        </div>
      </div>
    </div>
  </div>
{/if}

<style>
  .backdrop {
    position: fixed;
    inset: 0;
    z-index: 70;
    display: grid;
    place-items: center;
    padding: 16px;
    background: var(--i7-backdrop);
  }
  .dialog {
    width: min(430px, 100%);
    max-height: calc(100vh - 32px);
    overflow-y: auto;
    display: flex;
    flex-direction: column;
    border: 1.5px solid var(--ink);
    border-radius: var(--r-l);
    background: var(--raised);
    box-shadow: var(--shadow-lg);
    color: var(--ink);
  }
  header {
    flex: none;
    display: flex;
    align-items: center;
    justify-content: space-between;
    gap: 8px;
    padding: 12px 16px;
    border-bottom: 1.5px solid var(--ink);
    background: var(--paper);
  }
  h2 {
    margin: 0;
    font-size: 14px;
    letter-spacing: .4px;
    overflow-wrap: anywhere;
  }
  .dialog-close {
    flex: none;
    width: 26px;
    height: 26px;
    border: 1.5px solid var(--ink);
    border-radius: var(--r-s);
    background: var(--raised);
    color: var(--ink);
    font: 16px/1 var(--font-ui);
    cursor: pointer;
  }
  .body { padding: 16px; }
  .cell-location {
    margin: 0 0 10px;
    font: 12px var(--font-ui);
    color: var(--ink-2);
  }
  .cell-label {
    display: block;
    margin-bottom: 5px;
    font-size: 12px;
    font-weight: 600;
    color: var(--ink-2);
  }
  textarea {
    width: 100%;
    box-sizing: border-box;
    min-height: 96px;
    padding: 8px;
    border: 1.5px solid var(--ink);
    border-radius: var(--r-s);
    background: var(--raised);
    color: var(--ink);
    font: 13px/1.45 var(--font-ui);
    resize: vertical;
  }
  textarea:focus-visible { outline: 2px solid var(--blue); outline-offset: 1px; }
  .cell-error {
    margin: 8px 0 0;
    color: var(--red-2);
    font: 11px/1.45 var(--font-mono);
    overflow-wrap: anywhere;
  }
  textarea[aria-invalid="true"] { border-color: var(--red-2); }
  .hint {
    margin: 8px 0 0;
    font-size: 12px;
    line-height: 1.45;
    color: var(--ink-3);
  }
  .actions {
    display: flex;
    justify-content: flex-end;
    gap: 8px;
    margin-top: 14px;
  }
  .actions button {
    padding: 7px 12px;
    border: 1.5px solid var(--ink);
    border-radius: var(--r-s);
    font-family: var(--font-ui);
    font-size: 12px;
    font-weight: 600;
    cursor: pointer;
  }
  .cancel { background: var(--raised); color: var(--ink); }
  .apply { background: var(--ink); color: var(--paper); }
  .actions button:hover, .actions button:focus-visible { background: var(--paper-2); color: var(--ink); }
  .apply:disabled { opacity: .45; cursor: not-allowed; }
  .apply:disabled:hover, .apply:disabled:focus-visible { background: var(--ink); color: var(--paper); }
  @media (max-width: 360px) {
    .backdrop { padding: 8px; }
    .dialog { width: calc(100vw - 16px); max-height: calc(100vh - 16px); }
    .body { padding: 12px; }
  }
</style>
