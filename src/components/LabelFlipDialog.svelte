<script lang="ts">
  import ControlIcon from "$/components/ControlIcon.svelte";
  import { tick } from "svelte";
  import { tabWrapTarget } from "$/utils/device_focus";
  import type { LabelFlipText } from "$/locale/label_flip";
  import type { LabelFlipChoice } from "$/utils/label_geometry";

  interface Props {
    open: boolean;
    labels: LabelFlipText;
    onChoose: (choice: LabelFlipChoice, remember: boolean) => void;
    onClose: () => void;
  }

  let { open, labels, onChoose, onClose }: Props = $props();

  let remember = $state(false);
  let dialog = $state<HTMLDivElement>();
  let cancelButton = $state<HTMLButtonElement>();

  // Opening moves focus to the safe cancel choice. Escape and Tab then stay
  // inside the dialog instead of reaching the covered editor.
  $effect(() => {
    if (open) {
      remember = false;
      void tick().then(() => {
        if (open) cancelButton?.focus();
      });
    }
  });

  const focusables = (): HTMLElement[] =>
    dialog ? [...dialog.querySelectorAll<HTMLElement>("button:not([disabled]), input")] : [];

  const onDialogKeydown = (event: KeyboardEvent) => {
    // Keep editor navigation, nudging, deletion and history keys out of the
    // artwork behind the open dialog.
    event.stopPropagation();
    if (event.key === "Escape") {
      event.preventDefault();
      onClose();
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
    const target = tabWrapTarget(items.length, active ? items.indexOf(active as HTMLButtonElement) : -1, event.shiftKey);
    if (target !== null) {
      event.preventDefault();
      items[target].focus();
    }
  };

  const onBackdropClick = (event: MouseEvent) => {
    if (event.target === event.currentTarget) onClose();
  };
</script>

{#if open}
  <div class="backdrop" role="presentation" onclick={onBackdropClick}>
    <div
      class="dialog"
      data-i7-dialog="flip" role="dialog"
      tabindex="-1"
      aria-modal="true"
      aria-labelledby="label-flip-title"
      lang={labels.lang}
      bind:this={dialog}
      onclick={(event) => event.stopPropagation()}
      onkeydown={onDialogKeydown}
    >
      <header>
        <h2 id="label-flip-title">{labels.title}</h2>
        <button class="dialog-close" type="button" aria-label={labels.close} onclick={onClose}><ControlIcon name="close" size={18} /></button>
      </header>
      <div class="body">
        <div class="choices">
          {#each ["paper", "rotate"] as choice}
            <button type="button" class="choice" disabled={choice === "paper" && remember}
              onclick={() => onChoose(choice === "paper" ? "paper" : "rotate", remember)}>
              <span aria-hidden="true" class:turned={choice === "rotate"}>F</span>
              <strong>{choice === "paper" ? labels.paperOnly : labels.rotateContent}</strong>
            </button>
          {/each}
        </div>
        <div class="actions">
          <label><input type="checkbox" bind:checked={remember} /> {labels.remember}</label>
          <button type="button" class="cancel" bind:this={cancelButton} onclick={onClose}>{labels.cancel}</button>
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
    width: min(380px, 100%);
    max-height: calc(100vh - 32px);
    overflow-y: auto;
    display: flex;
    flex-direction: column;
    border: 1px solid var(--line-2);
    border-radius: var(--r-l);
    background: var(--raised);

  }
  header {
    flex: none;
    display: flex;
    align-items: center;
    justify-content: space-between;
    gap: 8px;
    padding: 12px 16px;
    border-bottom: 1px solid var(--line-2);
    background: var(--paper);
  }
  h2 {
    margin: 0;
    font-size: 14px;
    letter-spacing: .4px;
    overflow-wrap: anywhere;
  }
  .body { padding: 16px; }
  .choices { display: grid; grid-template-columns: 1fr 1fr; gap: 10px; }
  .choice {
    display: grid;
    justify-items: center;
    gap: 10px;
    padding: 14px 4px;
    border: 1px solid var(--line-2);
    border-radius: var(--r-s);
    background: var(--paper);
    color: var(--ink);
    font: 13px var(--font-ui);
    cursor: pointer;
  }
  .choice span {
    display: grid;
    place-items: center;
    width: 30px;
    height: 40px;
    border: 1.5px solid currentColor;
    border-radius: 3px;
    background: white;
    font: 700 22px/1 var(--font-ui);
  }
  .turned { writing-mode: vertical-rl; text-orientation: sideways; }
  .choice span { color: var(--i7-selected-text); border-color: var(--i7-border-hover); }
  .choice:disabled span { color: var(--i7-text-disabled); border-color: var(--i7-input-border); }
  .choice:disabled { opacity: .45; cursor: default; }
  .choice:hover:enabled, .choice:focus-visible { background: var(--paper-2); border-color: var(--ink); }
  .actions, label { display: flex; align-items: center; gap: 6px; font-size: 12px; }
  .actions { flex-wrap: wrap; justify-content: space-between; margin-top: 14px; }
  button:focus-visible, input:focus-visible { outline: 2px solid var(--blue); }
  .dialog-close { box-shadow: none; transform: none; }
  .cancel {
    padding: 8px 12px;
    border: 1px solid var(--line-2);
    border-radius: var(--r-s);
    background: var(--raised);
    color: var(--ink);
    font-family: var(--font-mono);
    font-size: 11px;
    cursor: pointer;
  }
  .cancel:hover, .cancel:focus-visible { background: var(--paper-2); }
  @media (max-width: 360px) {
    .backdrop { padding: 8px; }
    .dialog { width: calc(100vw - 16px); max-height: calc(100vh - 16px); }
    .body { padding: 12px; }
  }
</style>
