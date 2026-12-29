<script lang="ts">
  import ControlIcon from "$/components/ControlIcon.svelte";
  import { dragDialog } from "$/utils/dialog_drag";
  import { tick } from "svelte";
  import type { ShortcutsDialogLabels } from "$/locale/shortcuts_dialog";

  interface Props { open: boolean; onClose: () => void; labels: ShortcutsDialogLabels }
  let { open, onClose, labels }: Props = $props();

  let dialog = $state<HTMLDivElement>();
  let closeButton = $state<HTMLButtonElement>();

  // Opening moves focus into the dialog, so Escape and Tab act on the dialog
  // itself even when the help was opened from a menu item or the keyboard.
  $effect(() => {
    if (open) {
      void tick().then(() => {
        if (open) closeButton?.focus();
      });
    }
  });

  function handleKeydown(event: KeyboardEvent) {
    if (event.key === "Escape") {
      event.preventDefault();
      event.stopPropagation();
      onClose();
      return;
    }
    if (event.key === "Tab") {
      // The close button is the only focusable control; keep the tab ring
      // inside the modal instead of moving it to the covered editor.
      event.preventDefault();
      (closeButton ?? dialog)?.focus();
      event.stopPropagation();
      return;
    }
    // Keep editor navigation, nudging, deletion and history keys out of the
    // artwork behind the open help.
    event.stopPropagation();
  }
</script>

{#if open}
  <div class="backdrop" role="presentation" onclick={onClose}>
    <div
      class="dialog"
      data-i7-dialog="shortcuts" role="dialog"
      tabindex="-1"
      aria-modal="true"
      aria-labelledby="shortcuts-title"
      lang={labels.lang}
      bind:this={dialog}
      onclick={(event) => event.stopPropagation()}
      onkeydown={handleKeydown}
    >
      <header data-dialog-handle {@attach dragDialog}>
        <h2 id="shortcuts-title">{labels.title}</h2>
        <button class="dialog-close" bind:this={closeButton} onclick={onClose} aria-label={labels.close}><ControlIcon name="close" size={18} /></button>
      </header>
      <p>{labels.editorNote}</p>
      <div class="body">
        {#each labels.sections as section (section.title)}
          <div class="section">
            <h3>{section.title}</h3>
            {#each section.entries as entry (entry.label)}
              <div class="row"><span>{entry.label}</span><kbd>{entry.keys}</kbd></div>
            {/each}
          </div>
        {/each}
      </div>
    </div>
  </div>
{/if}

<style>
  .backdrop { position: fixed; inset: 0; z-index: 70; display: grid; place-items: center; background: var(--i7-backdrop); }
  .dialog { width: min(660px, calc(100vw - 32px)); max-height: calc(100vh - 48px); overflow: auto; border: 1.5px solid var(--ink); border-radius: 8px; background: var(--raised); box-shadow: var(--shadow-lg); }
  header { display: flex; align-items: center; justify-content: space-between; padding: 13px 16px; border-bottom: 1.5px solid var(--ink); background: var(--paper); }
  h2 { margin: 0; font-size: 14px; text-transform: uppercase; letter-spacing: .8px; }
  p { margin: 14px 18px 0; color: var(--ink-2); font-size: 12.5px; line-height: 1.5; }
  .body { display: grid; grid-template-columns: repeat(3, minmax(0,1fr)); overflow-wrap: anywhere; gap: 18px; padding: 18px; }
  h3 { margin: 0 0 8px; color: var(--i7-selected-text); font-size: 13px; font-weight: 650; }
  .row { display: flex; flex-direction: column; gap: 3px; padding: 7px 0; border-bottom: 1px solid var(--line); font-size: 12.5px; }
  kbd {
    color: var(--ink-2);
    font: 500 11.5px/1.4 var(--font-mono);
    background: var(--i7-radio-track);
    padding: 2px 5px;
    border-radius: 5px;
    width: fit-content;
    max-width: 100%;
    white-space: normal;
  }
  @media (max-width: 650px) { .body { grid-template-columns: 1fr; } }
</style>
