<script lang="ts">
  import ControlIcon from "$/components/ControlIcon.svelte";
  import { tick } from "svelte";
  import { tabWrapTarget } from "$/utils/device_focus";
  import type { PaperTableText } from "$/locale/paper_table";

  interface Props {
    open: boolean;
    kind: "merge" | "delete-rows" | "delete-cols" | "error" | "mirror";
    labels: PaperTableText;
    title: string;
    message: string;
    detail?: string;
    items?: { location: string; text: string }[];
    confirmLabel?: string;
    cancelLabel: string;
    danger?: boolean;
    onConfirm: () => void;
    onCancel: () => void;
  }

  let {
    open, kind, labels, title, message, detail = "", items = [],
    confirmLabel = "", cancelLabel, danger = false, onConfirm, onCancel,
  }: Props = $props();

  let dialog = $state<HTMLDivElement>();
  let cancelButton = $state<HTMLButtonElement>();

  $effect(() => {
    if (open) {
      void tick().then(() => {
        if (open) cancelButton?.focus();
      });
    }
  });

  const focusables = (): HTMLButtonElement[] =>
    dialog ? [...dialog.querySelectorAll<HTMLButtonElement>("button:not([disabled])")] : [];

  const onDialogKeydown = (event: KeyboardEvent) => {
    event.stopPropagation();
    if (event.isComposing || event.keyCode === 229) return;
    if (event.key === "Escape") {
      event.preventDefault();
      onCancel();
      return;
    }
    if (event.key !== "Tab") return;
    const list = focusables();
    if (list.length === 0) {
      event.preventDefault();
      dialog?.focus();
      return;
    }
    const active = document.activeElement as HTMLButtonElement | null;
    const target = tabWrapTarget(list.length, active ? list.indexOf(active) : -1, event.shiftKey);
    if (target !== null) {
      event.preventDefault();
      list[target].focus();
    }
  };

  const onBackdropClick = (event: MouseEvent) => {
    if (event.target === event.currentTarget) onCancel();
  };
</script>

{#if open}
  <div class="backdrop table-confirm-backdrop" role="presentation" onclick={onBackdropClick}>
    <div
      class="dialog table-confirm-dialog"
      data-i7-dialog="confirm" role="dialog"
      tabindex="-1"
      aria-modal="true"
      aria-labelledby="table-confirm-title"
      aria-describedby="table-confirm-message"
      lang={labels.lang}
      data-table-confirm-dialog={kind === "mirror" ? undefined : ""}
      data-table-confirm-kind={kind === "mirror" ? undefined : kind}
      data-mirror-confirm={kind === "mirror" ? "" : undefined}
      bind:this={dialog}
      onclick={(event) => event.stopPropagation()}
      onkeydown={onDialogKeydown}
    >
      <header>
        <h2 id="table-confirm-title">{title}</h2>
        <button class="dialog-close table-confirm-close" type="button" aria-label={labels.close} onclick={onCancel}><ControlIcon name="close" size={18} /></button>
      </header>
      <div class="body">
        <p id="table-confirm-message" class="message">{message}</p>
        {#if items.length > 0}
          <ul class="items" aria-label={labels.selection}>
            {#each items as item (item.location)}
              <li><span class="location">{item.location}</span><span class="text">{item.text}</span></li>
            {/each}
          </ul>
        {/if}
        {#if detail}
          <p class="detail">{detail}</p>
        {/if}
        <div class="actions">
          {#if kind === "error"}
            <button type="button" class="close-btn table-confirm-cancel" bind:this={cancelButton} onclick={onCancel}>{cancelLabel}</button>
          {:else}
            <button type="button" class="cancel table-confirm-cancel" bind:this={cancelButton} onclick={onCancel}>{cancelLabel}</button>
            <button
              type="button"
              class="apply table-confirm-apply"
              class:danger
              onclick={onConfirm}
            >{confirmLabel}</button>
          {/if}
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
  .message {
    margin: 0;
    color: var(--ink);
    font-size: 12px;
    line-height: 1.55;
    overflow-wrap: anywhere;
  }
  .items {
    margin: 10px 0 0;
    padding: 8px;
    max-height: 150px;
    overflow-y: auto;
    list-style: none;
    border: 1px solid var(--line-2);
    border-radius: var(--r-s);
    background: var(--paper);
  }
  .items li {
    display: flex;
    gap: 8px;
    padding: 3px 0;
    min-width: 0;
    font-size: 12px;
    line-height: 1.45;
    overflow-wrap: anywhere;
  }
  .location {
    flex: none;
    color: var(--ink-3);
    font: 12px var(--font-ui);
  }
  .text { white-space: pre-wrap; min-width: 0; }
  .detail {
    margin: 10px 0 0;
    color: var(--ink-3);
    font-size: 12px;
    line-height: 1.45;
    overflow-wrap: anywhere;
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
  @media (max-width: 360px) {
    .backdrop { padding: 8px; }
    .dialog { width: calc(100vw - 16px); max-height: calc(100vh - 16px); }
    .body { padding: 12px; }
  }
</style>
