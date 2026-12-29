<script lang="ts">
  import { wrapDialogTab } from "$/utils/device_focus";
  import { dragDialog } from "$/utils/dialog_drag";
  import { onDestroy } from "svelte";
  import { InlineColumnHistory, textareaValue } from "$/utils/column_binding_history";
  import type { Textbox } from "fabric";
  import type { TextSettingsText } from "$/locale/props_panel";

  let { object, value, labels, onOpenChange, trackDocumentInput, locked }: {
    object: Textbox;
    value: string;
    locked: boolean;
    trackDocumentInput?: (input: HTMLTextAreaElement) => () => void;
    labels: TextSettingsText;
    onOpenChange?: (open: boolean) => void;
  } = $props();

  let dialog: HTMLDialogElement;
  let field: HTMLTextAreaElement;
  let trigger: HTMLButtonElement;
  let initial = "";
  onDestroy(() => { finishPanel(); if (dialog?.open) onOpenChange?.(false); });
  type Range = [number, number];
  type Edit = { before: Range; after: Range; value: string; kind: string; data: string | null };
  let steps: Edit[] = [];
  let before: Range = [0, 0];

  // Use Fabric's input path for both editors so text runs, bindings, native
  // undo and document history see the same ranges as on-canvas editing.
  function forward(input: HTMLTextAreaElement, step: Edit) {
    input.setSelectionRange(...step.before);
    const range = object.fromStringToGraphemeSelection(input.selectionStart, input.selectionEnd, input.value);
    object.selectionStart = range.selectionStart;
    object.selectionEnd = range.selectionEnd;
    const event = { inputType: step.kind, data: step.data, bubbles: true };
    input.dispatchEvent(new InputEvent("beforeinput", event));
    input.value = step.value;
    input.setSelectionRange(...step.after);
    input.dispatchEvent(new InputEvent("input", event));
  }

  let panel: HTMLTextAreaElement;
  const inputHost = document.createElement("div");
  let editing = false;
  let panelRange: Range | undefined;

  function editStep(source: HTMLTextAreaElement, range: Range, event: Event): Edit {
    const e = event instanceof InputEvent ? event : undefined;
    return { before: range, after: [source.selectionStart, source.selectionEnd], value: source.value,
      kind: e?.inputType ?? "insertText", data: e?.data ?? null };
  }

  // Setting textarea.value after Fabric trims line ends detaches Chromium's
  // native undo records. Make the cleanup a reversible browser edit instead.
  let syncingPanel = false;
  let nativeEdit = false;
  function browserEdit(command: "insertText" | "undo" | "redo", text?: string) {
    if (document.activeElement !== panel || typeof document.execCommand !== "function") return false;
    syncingPanel = true;
    try {
      if (command === "insertText") panel.select();
      return document.execCommand(command, false, text);
    } catch {
      return false;
    } finally {
      syncingPanel = false;
    }
  }

  function typeInPanel(event: Event) {
    if (syncingPanel || locked || object.canvas?.getActiveObject() !== object) return;
    if (!editing || !object.isEditing) {
      // A detached Fabric input handles glyph changes without taking the
      // keyboard, IME or native selection away from the visible textarea.
      const container = object.hiddenTextareaContainer;
      object.hiddenTextareaContainer = inputHost;
      try {
        object.enterEditing();
        editing = object.isEditing;
      } finally {
        object.hiddenTextareaContainer = container;
      }
    }
    const input = object.hiddenTextarea;
    if (editing && input) {
      const kind = event instanceof InputEvent ? event.inputType : "";
      const history = kind === "historyUndo" || kind === "historyRedo";
      nativeEdit = event.isTrusted;
      if (history && event.isTrusted && InlineColumnHistory.isNativeTrim(inputHost, panel.value, kind)) {
        // Traverse only the cleanup recorded for this exact input boundary.
        // Fabric receives the final browser value, selection and grouping.
        browserEdit(kind === "historyUndo" ? "undo" : "redo");
      } else if (history) InlineColumnHistory.recoverTrimmedInput(inputHost, panel, kind);
      if (history && event.isTrusted) {
        const selection = InlineColumnHistory.replaySelection(inputHost, kind);
        if (selection) panel.setSelectionRange(...selection);
      }
      forward(input, editStep(panel, panelRange ?? [input.selectionStart, input.selectionEnd], event));
    }
    panelRange = undefined;
  }

  function normalizePanel(before: string, normalized: string) {
    if (!browserEdit("insertText", normalized) || panel.value !== normalized) return false;
    // Inserting the cleanup clears native redo. Put the known text
    // transactions back, returning to this boundary before blur.
    const values = [normalized];
    InlineColumnHistory.replayRedo(inputHost, before, value => {
      if (!browserEdit("insertText", value) || panel.value !== value) return false;
      values.push(value);
      return true;
    });
    while (values.length > 1) {
      if (panel.value !== values.pop() || !browserEdit("undo")) return false;
    }
    if (panel.value !== normalized) return false;
    panel.setSelectionRange(normalized.length, normalized.length);
    return true;
  }

  function finishPanel(event?: FocusEvent) {
    panelRange = undefined;
    if (!editing) return;
    editing = false;
    const before = object.text;
    if (object.isEditing) object.exitEditing();
    if (before !== object.text) {
      const normalized = textareaValue(object.text);
      // A programmatic focus change may have already moved focus to the
      // body. Release the panel immediately so the intended target wins.
      const onBlur = event?.target === panel && document.activeElement === document.body;
      let native = false;
      if (nativeEdit && panel.isConnected && panel.value === textareaValue(before)) {
        if (onBlur) panel.focus({ preventScroll: true });
        native = normalizePanel(before, normalized);
        if (onBlur) panel.blur();
      }
      InlineColumnHistory.commitTrim(inputHost, object, before, native);
    }
    object.canvas?.requestRenderAll();
  }

  function leavePanel(event: Event) {
    if (event.target !== panel) finishPanel();
  }

  function open() {
    finishPanel();
    if (object.isEditing) object.exitEditing();
    initial = object.text;
    steps = [];
    field.value = initial;
    dialog.showModal();
    field.focus();
    field.select();
    onOpenChange?.(true);
  }

  function apply() {
    dialog.close();
    if (!steps.length || object.text !== initial || object.canvas?.getActiveObject() !== object) return;
    // Apply the draft as one normal Fabric editing session. Each input range
    // matters for styled runs, repeated CSV fields and native Undo/Redo.
    object.enterEditing();
    try {
      const input = object.hiddenTextarea;
      if (!input) return;
      for (const step of steps) {
        forward(input, step);
      }
    } finally {
      object.exitEditing();
      object.canvas?.requestRenderAll();
      trigger.focus();
    }
  }

  function protectDraft(e: BeforeUnloadEvent) {
    if (dialog?.open && steps.length) {
      e.preventDefault();
      e.returnValue = "";
    }
  }
</script>

<svelte:window onbeforeunload={protectDraft} onpointerdowncapture={leavePanel} onclickcapture={leavePanel} />
<div class="content-head">
  <label for="pp-content">{labels.content}</label>
  <button class="edit" disabled={locked} bind:this={trigger} onclick={open}>{labels.edit}</button>
</div>
<textarea id="pp-content" bind:this={panel} {@attach trackDocumentInput} dir="auto" rows="2"
  disabled={locked} {value}
  onfocus={() => { if (!editing && object.isEditing) object.exitEditing(); }}
  onkeydown={e => { if (e.key === "Tab" && !e.isComposing) finishPanel(); }}
  onbeforeinput={() => { if (!syncingPanel) panelRange = [panel.selectionStart, panel.selectionEnd]; }}
  oninput={typeInPanel} onblur={finishPanel}></textarea>
<dialog data-i7-dialog="text" bind:this={dialog} aria-labelledby="pp-edit-title"
  onkeydown={event => wrapDialogTab(dialog, event)}
  onclose={() => { steps = []; onOpenChange?.(false); }}>
  <h3 id="pp-edit-title" data-dialog-handle {@attach dragDialog}><span>{labels.edit}</span></h3>
  <textarea bind:this={field} dir="auto" aria-label={labels.content} rows="6"
    onbeforeinput={() => { before = [field.selectionStart, field.selectionEnd]; }}
    oninput={e => steps.push(editStep(field, before, e))}></textarea>
  <div class="actions">
    <button onclick={() => dialog.close()}>{labels.cancel}</button>
    <button class="apply-text" onclick={apply}>{labels.apply}</button>
  </div>
</dialog>

<style>
  dialog { width: min(32rem, 88vw); max-height: calc(100dvh - 32px); overflow: auto; box-sizing: border-box; padding: 16px; color: var(--ink); background: var(--raised); border: 1.5px solid var(--ink); box-shadow: var(--shadow-lg); border-radius: 8px; }
  dialog::backdrop { background: var(--i7-backdrop); }
  h3 { display: flex; align-items: center; margin: -16px -16px 16px; font-size: 1rem; }
  textarea { width: 100%; box-sizing: border-box; font: inherit; resize: vertical; }
  dialog textarea { padding: 10px; line-height: 1.55; border: 1px solid var(--line-2); }
  dialog .actions { margin: 12px -16px -16px; padding: 12px 16px; background: var(--i7-footer); border-top: 1px solid var(--line); }
  .actions { display: flex; justify-content: flex-end; gap: 8px; margin-top: 10px; }
  button { font: inherit; cursor: pointer; background: var(--paper); color: var(--ink); border: 1px solid var(--ink); border-radius: 4px; padding: 5px 10px; }
  .content-head { display: flex; align-items: center; justify-content: space-between; margin-bottom: 5px; }
  label { font-size: 13px; font-weight: 600; }
  .edit { font-size: 12px; padding: 3px 7px; border-color: var(--line-2); }
  .edit:hover { background: var(--paper-2); }
  #pp-content {
    display: block;
    padding: 7px 8px;
    border-width: 1px;
    border-style: solid;
    min-height: 52px;
    max-height: 30vh;
    line-height: 1.4;
  }
</style>
