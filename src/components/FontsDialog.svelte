<script lang="ts">
  import ControlIcon from "$/components/ControlIcon.svelte";
  import { focusEditorDialog } from "$/utils/device_focus";
  import { dragDialog } from "$/utils/dialog_drag";
  import { tick } from "svelte";
  import { fontLoadErrors, userFonts } from "$/stores";
  import { FONT_FILE_ACCEPT, createUserFont } from "$/utils/font_utils";
  import { fontProblemFrom, type FontProblem } from "$/utils/font_problems";
  import type { FontsDialogAction, FontsDialogLabels } from "$/locale/fonts_dialog";

  import type { UserFont } from "$/types";

  interface Props {
    open: boolean;
    launcher?: HTMLButtonElement;
    usedFonts: UserFont[];
    missingFamilies: string[];
    labels: FontsDialogLabels;
  }

  let { open = $bindable(), launcher, usedFonts, missingFamilies, labels }: Props = $props();
  let familyOverride = $state("");
  let failure = $state<{ action: FontsDialogAction; problem: FontProblem } | null>(null);
  let busy = $state(false);
  let fontInput = $state<HTMLInputElement>();
  let scrollArea = $state<HTMLElement>();
  let failureEl = $state<HTMLElement>();

  const storedKilobytes = (base64: string) => Math.max(1, Math.round((base64.length * 0.75) / 1024));

  // The failure sits at the start of the shared scroll area, so a failed
  // operation while the employee is reading the list would otherwise insert
  // the reason above the viewport while the browser keeps the list anchored.
  // Move only this scroller: focus, the editor and storage stay untouched.
  const revealFailure = async () => {
    await tick();
    if (!scrollArea || !failureEl) return;
    const viewport = scrollArea.getBoundingClientRect();
    const alert = failureEl.getBoundingClientRect();
    if (alert.top >= viewport.top && alert.bottom <= viewport.bottom) return;
    scrollArea.scrollTop = Math.max(0, scrollArea.scrollTop + alert.top - viewport.top);
  };

  const importFont = async (file: File) => {
    failure = null;
    busy = true;
    try {
      const font = await createUserFont(file, familyOverride);
      await userFonts.add(font);
      familyOverride = "";
    } catch (caught) {
      failure = { action: "import", problem: fontProblemFrom(caught) };
      void revealFailure();
    } finally {
      busy = false;
    }
  };

  const removeFont = async (font: UserFont) => {
    failure = null;
    try {
      await userFonts.remove(font);
    } catch (caught) {
      failure = { action: "remove", problem: fontProblemFrom(caught) };
      void revealFailure();
    }
  };

  const close = () => (open = false);
  const onKeydown = (event: KeyboardEvent) => {
    if (open && event.key === "Escape") close();
  };
</script>

<svelte:window onkeydown={onKeydown} />

{#if open}
  <div class="backdrop" onclick={(event) => event.target === event.currentTarget && close()} role="presentation">
    <div
      class="dialog"
      {@attach el => focusEditorDialog(el, launcher)}
      data-i7-dialog="fonts" role="dialog"
      aria-modal="true"
      aria-labelledby="fonts-dialog-title"
      lang={labels.lang}
    >
      <div class="dlg-head" data-dialog-handle {@attach dragDialog}>
        <div>
          <b id="fonts-dialog-title">{labels.title}</b>
          <span aria-live="polite">{labels.installed($userFonts.length)}</span>
        </div>
        <button class="x dialog-close" onclick={close} aria-label={labels.close}><ControlIcon name="close" size={18} /></button>
      </div>

      <div class="import-row">
        <div class="family-field">
          <label for="font-family-name">{labels.familyLabel}</label>
          <input id="font-family-name" type="text" placeholder={labels.familyPlaceholder} bind:value={familyOverride} />
        </div>
        <input
          class="file-input"
          bind:this={fontInput}
          type="file"
          accept={FONT_FILE_ACCEPT}
          onchange={(event) => {
            const file = event.currentTarget.files?.[0];
            if (file) void importFont(file);
            event.currentTarget.value = "";
          }}
        />
        <button class="btn" disabled={busy} aria-busy={busy} onclick={() => fontInput?.click()}>
          {busy ? labels.importing : labels.importFont}
        </button>
      </div>

      <div class="body" bind:this={scrollArea}>
        <p class="hint">{labels.localOnlyHint}</p>

        {#if failure}
          <div class="error" role="alert" bind:this={failureEl}>{labels.failure(failure.action, failure.problem)}</div>
        {/if}
        {#if $fontLoadErrors.length > 0}
          <div class="error" role="alert">{labels.activationFailed($fontLoadErrors)}</div>
        {/if}
        {#if missingFamilies.length > 0}
          <div class="warning">
            <b>{labels.missingTitle}</b>
            <span>{labels.missingList(missingFamilies)}</span>
            <small>{labels.missingFallback}</small>
          </div>
        {/if}

        <div class="font-list">
          {#each $userFonts as font (font.family)}
            {@const inUse = usedFonts.includes(font)}
            <div class="font-row">
              <div class="preview" style:font-family={font.family}>Aa 0123</div>
              <div class="details">
                <b>{font.family}</b>
                <span>{font.mimeType.replace("font/", "").toUpperCase()} · ~{storedKilobytes(font.gzippedDataB64)} KB</span>
                {#if inUse}<small>{labels.used}</small>{/if}
              </div>
              <button
                class="remove"
                onclick={() => removeFont(font)}
                aria-label={labels.removeAria(font.family, inUse)}
                title={labels.removeAria(font.family, inUse)}
              >{labels.remove}</button>
            </div>
          {:else}
            <div class="empty">{labels.empty}</div>
          {/each}
        </div>
      </div>

      <div class="dlg-foot">
        <span>{labels.footer}</span>
        <button class="btn done" onclick={close}>{labels.done}</button>
      </div>
    </div>
  </div>
{/if}

<style>
  .backdrop {
    position: fixed;
    inset: 0;
    z-index: 50;
    display: flex;
    align-items: center;
    justify-content: center;
    background: var(--i7-backdrop);
  }

  .dialog {
    width: min(560px, calc(100vw - 24px));
    max-height: min(760px, calc(100dvh - 40px));
    display: flex;
    flex-direction: column;
    overflow: hidden;
    background: var(--raised);
    border: 1.5px solid var(--ink);
    border-radius: 8px;
    box-shadow: var(--shadow-lg);
  }

  .dlg-head,
  .dlg-foot {
    flex: none;
    display: flex;
    align-items: center;
    justify-content: space-between;
    padding: 14px 18px;
    background: var(--paper);
  }

  .dlg-head { border-bottom: 1.5px solid var(--ink); }
  .dlg-foot { gap: 10px; border-top: 1px solid var(--line); }
  .dlg-head > div { display: flex; align-items: baseline; gap: 10px; }
  .dlg-head b { font-size: 14px; text-transform: uppercase; letter-spacing: 1px; }
  .dlg-head span,
  .dlg-foot span { color: var(--ink-3); font-family: var(--font-mono); font-size: 12px; }

  .import-row {
    flex: none;
    display: flex;
    align-items: end;
    gap: 10px;
    padding: 14px 18px 8px;
  }

  .family-field { flex: 1; min-width: 0; }
  .family-field label {
    display: block;
    margin-bottom: 4px;
    color: var(--ink-3);
    font-size: 12px;
    font-family: var(--font-ui);
    font-weight: 600;
  }

  .family-field input {
    box-sizing: border-box;
    width: 100%;
    padding: 8px 10px;
    color: var(--ink);
    background: var(--paper);
    border: 1.5px solid var(--line-2);
    border-radius: 4px;
    font-family: var(--font-ui);
    font-size: 12.5px;
  }

  .family-field input:focus { outline: none; border-color: var(--ink); }
  .file-input { display: none; }

  /* One scroll region for the notes, diagnostics and list, so wrapped alerts
     cannot squeeze the rows or push the footer out of the window. */
  .body { min-height: 0; overflow-y: auto; overscroll-behavior: contain; }
  .hint { margin: 0; padding: 0 18px 12px; color: var(--ink-3); font-size: 12px; line-height: 1.45; }

  .font-list { padding: 4px 18px 16px; }
  .font-row {
    display: grid;
    grid-template-columns: 112px minmax(0, 1fr) auto;
    align-items: center;
    gap: 12px;
    padding: 10px;
    border: 1px solid var(--line);
    border-bottom: 0;
    background: var(--paper);
  }
  .font-row:first-child { border-radius: 5px 5px 0 0; }
  .font-row:last-child { border-bottom: 1px solid var(--line); border-radius: 0 0 5px 5px; }
  .preview { overflow: hidden; font-size: 24px; white-space: nowrap; }
  .details { min-width: 0; }
  .details b { display: block; font-size: 12px; overflow-wrap: anywhere; }
  .details span { display: block; color: var(--ink-3); font-family: var(--font-mono); font-size: 11px; }
  .details small { color: var(--green); font-family: var(--font-mono); font-size: 11px; font-weight: 600; }

  .warning,
  .error {
    display: flex;
    flex-direction: column;
    gap: 2px;
    margin: 0 18px 12px;
    padding: 9px 10px;
    border-radius: 4px;
    font-family: var(--font-mono);
    font-size: 12px;
    overflow-wrap: anywhere;
  }
  .warning { color: var(--amber); border: 1px solid var(--amber); background: rgba(199, 125, 10, 0.08); }
  .warning small { color: var(--ink-3); }
  .error {
    color: #fff8f0;
    background: var(--red-2);
    font: 500 13px/1.45 var(--font-ui);
    overflow-wrap: anywhere;
  }
  .empty { padding: 24px 0; color: var(--ink-3); text-align: center; font-size: 12px; }

  .btn,
  .remove {
    padding: 8px 14px;
    color: var(--ink);
    background: var(--raised);
    border: 1.5px solid var(--ink);
    border-radius: 4px;
    font-family: var(--font-ui);
    font-size: 12px;
    font-weight: 600;
    white-space: nowrap;
    cursor: pointer;
  }
  .btn:disabled { opacity: 0.45; cursor: wait; }
  .remove { padding: 6px 9px; color: var(--red-2); border-color: var(--red-2); font-size: 12px; }
  .dlg-foot .btn { flex: none; }
  .font-row .preview { color: var(--i7-text); }
  .font-row .remove { min-height: 30px; }
  @media (max-width: 460px) {
    .font-row { grid-template-columns: minmax(0,1fr) auto; }
    .font-row .preview { grid-column: 1 / -1; }
    .import-row { flex-wrap: wrap; }
    .family-field { flex-basis: 140px; }
  }
</style>
