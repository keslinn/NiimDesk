<script lang="ts">
  import ControlIcon from "$/components/ControlIcon.svelte";
  import { onDestroy, untrack } from "svelte";
  import { dragDialog } from "$/utils/dialog_drag";
  import { focusEditorDialog } from "$/utils/device_focus";
  import { archiveSubjectText, type ArchiveSubject, type LibraryReplaceResult, type LibraryText } from "$/locale/library";
  import type { TopbarLabels } from "$/locale/topbar";
  import type { ArchiveTarget } from "$/utils/persistence";
  import { libraryProblemDetail, libraryProblemFrom, type LibraryProblem } from "$/utils/library_problems";

  type Props = {
    launcher?: HTMLButtonElement;
    target?: ArchiveTarget;
    archiveWarning?: string;
    initialTitle: string;
    retry?: { draftTitle: string; title: string; csv: boolean; fonts: boolean; problem: LibraryProblem };
    batchAvailable: boolean;
    fontCount: number;
    hasOutsidePaper?: boolean;
    labels: TopbarLabels;
    library: LibraryText;
    blocked: boolean;
    onSubmit: (target: ArchiveTarget | undefined, title: string, csv: boolean, fonts: boolean) => Promise<LibraryReplaceResult | void>;
    onClose: () => void;
  };

  let { launcher, target, archiveWarning, initialTitle, retry, batchAvailable, fontCount, hasOutsidePaper = false, labels, library, blocked, onSubmit, onClose }: Props = $props();
  // Snapshot once. An older request finishing while this window is open
  // must never replace text or choices the employee has already entered.
  // A later explicit rename takes priority over the failed proposal.
  const attempt = untrack(() => retry);
  const renamed = untrack(() => attempt && attempt.draftTitle !== initialTitle);
  let name = $state(untrack(() => attempt && !renamed ? attempt.title : initialTitle));
  let includeCsv = $state(attempt?.csv ?? true);
  let includeFonts = $state(attempt?.fonts ?? true);
  let invalid = $state(false);
  let busy = $state(false);
  let problem = $state.raw<LibraryProblem | undefined>(attempt?.problem);
  let kept = $state.raw<ArchiveSubject>();
  let mounted = true;
  onDestroy(() => mounted = false);

  function focus(dialog: HTMLElement) {
    const release = focusEditorDialog(dialog, launcher);
    const input = dialog.querySelector("input");
    input?.focus();
    input?.select();
    return release;
  }

  async function submit(copy = false) {
    if (busy || blocked) return;
    problem = undefined;
    kept = undefined;
    const title = name.trim();
    invalid = !title || title.length > 200;
    if (invalid) return;
    busy = true;
    const csv = batchAvailable && includeCsv;
    const fonts = fontCount > 0 && includeFonts;
    try {
      const result = await onSubmit(copy ? undefined : target, title, csv, fonts);
      if (result && result.status !== "replaced") return;
      if (result && !result.applied) {
        kept = result.subject;
        return;
      }
      // A confirmed write can outlive this dialog, including a later reopen.
      if (mounted) onClose();
    } catch (error) {
      problem = libraryProblemFrom(error) ?? { code: "save-failed", detail: libraryProblemDetail(error) };
    } finally {
      busy = false;
    }
  }

  function keydown(event: KeyboardEvent) {
    if (blocked || event.isComposing || event.keyCode === 229) return;
    if (event.key === "Escape") onClose();
    if (event.key === "Enter" && event.target instanceof HTMLInputElement && event.target.type === "text") {
      event.preventDefault();
      if (!event.repeat) void submit();
    }
  }
</script>

<svelte:window onkeydown={keydown} />
<div class="backdrop" role="presentation" inert={blocked} onclick={e => {
  if (e.target === e.currentTarget && !busy) onClose();
}}>
  <div class="save-dialog" data-i7-dialog="save" role="dialog" aria-modal="true" aria-labelledby="save-title" lang={library.lang} {@attach focus}>
    <div class="dlg-head" data-dialog-handle {@attach dragDialog}>
      <h3 id="save-title">{labels.save}</h3>
      <button class="dialog-close" aria-label={labels.closeSave} onclick={() => onClose()}><ControlIcon name="close" size={18} /></button>
    </div>
    {#if archiveWarning && !problem}<p role="alert">{archiveWarning}</p>{/if}
    {#if target}
      <p>{labels.originalArchive} · <bdi>{archiveSubjectText(library.untitled, target)}</bdi></p>
    {/if}
    <label class="name">{labels.newTitle}
      <input type="text" bind:value={name} readonly={busy} aria-invalid={invalid} placeholder={labels.untitled}
        oninput={() => invalid = false} />
    </label>
    {#if invalid}<p role="alert">{labels.invalidName}</p>{/if}
    {#if batchAvailable}
      <label><input type="checkbox" bind:checked={includeCsv} disabled={busy} />{library.includeBatch()}</label>
    {/if}
    {#if fontCount}
      <label><input type="checkbox" bind:checked={includeFonts} disabled={busy} />{library.includeFonts(fontCount)}</label>
    {/if}
    {#if (batchAvailable && !includeCsv) || (fontCount && !includeFonts)}
      <p>{labels.omitData}</p>
    {/if}
    {#if hasOutsidePaper}
      <p class="outside-paper-note" role="note">{labels.outsidePaperNotSaved}</p>
    {/if}
    {#if kept}<p role="status">{library.replaceDoneDraftKept(archiveSubjectText(library.untitled, kept))}</p>{/if}
    {#if problem}
      {#if renamed && attempt && problem === attempt.problem}
        <p>{labels.saveFailed} · <bdi>{attempt.title}</bdi></p>
      {/if}
      <p role="alert">{problem.code === "replace-target-changed" ? labels.staleArchive : library.problem(problem)}</p>
    {/if}
    <div class="actions">
      {#if !busy}<button onclick={() => onClose()}>{labels.cancel}</button>{/if}
      {#if target}<button class="copy" disabled={busy} onclick={() => submit(true)}>{labels.saveCopy}</button>{/if}
      <button class="submit" aria-disabled={busy} onclick={() => submit()}>{target ? labels.updateArchive : labels.save}</button>
    </div>
  </div>
</div>

<style>
  .backdrop {
    position: fixed;
    inset: 0;
    z-index: 55;
    background: var(--i7-backdrop);
    display: grid;
    place-items: center;
    padding: 16px;
  }
  .save-dialog {
    width: min(430px, 100%);
    min-width: 0;
    max-height: calc(100dvh - 32px);
    overflow-y: auto;
    overflow-wrap: anywhere;
    background: var(--raised);
    border: 1.5px solid var(--ink);
    border-radius: 8px;
    box-shadow: var(--shadow-lg);
    padding: 16px;
    display: grid;
    grid-template-columns: minmax(0, 1fr);
    gap: 12px;
    font-size: 13px;
  }
  .dlg-head, label, .actions { display: flex; align-items: center; gap: 8px; }
  .dlg-head { justify-content: space-between; margin: -16px -16px 0; }
  .actions { background: var(--i7-footer); margin: 0 -16px -16px; padding: 12px 16px; border-top: 1px solid var(--line); }
  .save-dialog .name { font-weight: 600; color: var(--ink-2); }
  .save-dialog .name input { min-width: 0; font-weight: 500; }
  .save-dialog [role="alert"] { background: var(--i7-danger-bg); padding: 8px 10px; border-radius: 7px; }
  h3, p { margin: 0; }
  p { line-height: 1.5; color: var(--ink-2); }
  [role="alert"] { color: var(--red); }
  .name { display: grid; grid-template-columns: minmax(0, 1fr); }
  .name input {
    padding: 8px;
    font: inherit;
    color: var(--ink);
    background: var(--paper);
    border: 1px solid var(--ink);
    border-radius: 4px;
  }
  .actions { flex-wrap: wrap; justify-content: flex-end; margin-top: 6px; }
  .actions button {
    color: var(--ink);
    background: var(--paper);
    font-size: 12px;
    padding: 8px 12px;
    border: 1.5px solid var(--ink);
    border-radius: 4px;
    cursor: pointer;
  }
  .actions .submit { background: var(--ink); color: var(--paper); }
  .actions button:is(:disabled, [aria-disabled="true"]) { opacity: .55; cursor: wait; }
</style>
