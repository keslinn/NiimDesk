<script lang="ts">
  import { onDestroy } from "svelte";
  import { InlineColumnHistory, textareaValue } from "$/utils/column_binding_history";
  import type { Textbox } from "fabric";
  import type { TextSettingsText } from "$/locale/props_panel";

  let { object, value, labels, trackDocumentInput, locked }: {
    object: Textbox;
    value: string;
    locked: boolean;
    trackDocumentInput?: (input: HTMLTextAreaElement) => () => void;
    labels: TextSettingsText;
  } = $props();

  onDestroy(() => finishPanel());
  type Range = [number, number];
  type Edit = { before: Range; after: Range; value: string; kind: string; data: string | null };
  // Use Fabric's input path for the panel so text runs, bindings, native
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
</script>

<svelte:window onpointerdowncapture={leavePanel} onclickcapture={leavePanel} />
<label for="pp-content">{labels.content}</label>
<textarea id="pp-content" bind:this={panel} {@attach trackDocumentInput} dir="auto" rows="2"
  disabled={locked} {value}
  onfocus={() => { if (!editing && object.isEditing) object.exitEditing(); }}
  onkeydown={e => { if (e.key === "Tab" && !e.isComposing) finishPanel(); }}
  onbeforeinput={() => { if (!syncingPanel) panelRange = [panel.selectionStart, panel.selectionEnd]; }}
  oninput={typeInPanel} onblur={finishPanel}></textarea>

<style>
  label { display: block; margin-bottom: 5px; font-size: 13px; font-weight: 600; }
  textarea { width: 100%; box-sizing: border-box; font: inherit; resize: vertical; }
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
