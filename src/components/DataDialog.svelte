<script lang="ts">
  import ControlIcon from "$/components/ControlIcon.svelte";
  import CsvTable from "./CsvTable.svelte";
  import { workbookLabels } from "$/locale/workbook";
  import { readWorkbook, type Workbook, type SheetPreview } from "$/utils/xlsx";
  import { WorkbookError } from "$/utils/xlsx_archive";
  import { focusEditorDialog } from "$/utils/device_focus";
  import { dragDialog } from "$/utils/dialog_drag";
  import { tick } from "svelte";
  import { textFieldLabels } from "$/locale/text_fields";
  import type { PendingColumn, ColumnChoice } from "$/utils/canvas_preprocess";
  import { csvData } from "$/stores";
  import { FileUtils } from "$/utils/file_utils";
  import { canSelectBatchRows, parseBatchCsv, validateBatchForCanvas } from "$/utils/batch_data";
  import type { FabricJson } from "$/types";
  import { MAX_CSV_TEXT_CHARS } from "$/utils/import_safety";
  import { dataImportFailureFrom, type DataDialogLabels, type DataImportFailure } from "$/locale/data_dialog";

  interface Props {
    open: boolean;
    returnFocusTo?: HTMLButtonElement;
    fallbackFocus?: HTMLButtonElement;
    enabled: boolean;
    revision: number;
    getCanvasJson: () => FabricJson;
    getDocumentEpoch: () => number;
    onAcceptCsv: () => void;
    canAppend: boolean;
    appendLabel?: "append" | "appendBarcode" | "appendQr";
    appendOnOpen?: boolean;
    fieldLabels: typeof textFieldLabels.en;
    labels: DataDialogLabels;
    onAddPlaceholder: (column: string, append: boolean) => void;
    onChanged: () => void;
    pendingChoices?: PendingColumn[];
    requiresCsv?: boolean;
    onChooseColumn?: (choice: PendingColumn, selection: ColumnChoice) => void;
  }

  let {
    open = $bindable(),
    returnFocusTo,
    fallbackFocus,
    enabled = $bindable(),
    revision,
    getCanvasJson,
    getDocumentEpoch,
    onAcceptCsv,
    canAppend, appendLabel = "append", appendOnOpen = false, fieldLabels, labels, onAddPlaceholder,
    onChanged,
    pendingChoices = [],
    requiresCsv = false,
    onChooseColumn,
  }: Props = $props();

  let importFailure = $state<DataImportFailure | null>(null);
  let append = $state(false);
  // Only the properties panel opens this dialog in append mode. Once open, the
  // employee's choice survives edits to the CSV and repeated insertions.
  $effect(() => { append = open && canAppend && appendOnOpen; });
  let csvDraftEdited = false;
  let importRequest = 0;
  // Explicit text editing persists through both invalid input and its repair.
  let sourceChosen = $state(false);
  let tableButton = $state<HTMLButtonElement>();
  let importVersion = $state(0);
  const csvResult = $derived(parseBatchCsv($csvData.data));
  const rectangular = $derived(csvResult.columns.length > 0 && !csvResult.issues.some(issue => issue.code === "field-count"));

  const tableView = $derived(!sourceChosen && rectangular);
  const parsed = $derived.by(() => {
    void revision;
    return open ? validateBatchForCanvas(csvResult, getCanvasJson()) : csvResult;
  });
  const hasSource = $derived($csvData.data.length > 0);
  const issues = $derived(hasSource ? parsed.issues : parsed.issues.filter(issue => issue.code !== "empty"));

  const reportEditorLimit = () => {
    importFailure = { code: "editor-limit" };
  };

  const enterText = async () => {
    sourceChosen = true;
    await tick();
    editor?.focus();
  };

  // Native maxlength can accept just the beginning of an identifier or CSV.
  // Reject the entire insertion while the original selection is still intact.
  const checkInsertion = (event: InputEvent & { currentTarget: HTMLTextAreaElement }) => {
    if (!event.cancelable) return;
    // A textarea line break inserts one LF even though beforeinput has no data.
    const lineBreak = event.inputType === "insertLineBreak" || event.inputType === "insertParagraph";
    if (!lineBreak && event.inputType !== "insertText" && event.inputType !== "insertFromPaste") return;
    const text = lineBreak ? "\n" : event.data;
    if (text === null) return;
    const field = event.currentTarget;
    const available = MAX_CSV_TEXT_CHARS - field.value.length + field.selectionEnd - field.selectionStart;
    if (text.length > available && text.replace(/\r\n/g, "\n").length > available) {
      event.preventDefault();
      reportEditorLimit();
    }
  };

  const excel = $derived(workbookLabels[labels.lang]);
  let excelButton = $state<HTMLButtonElement>();
  let editor = $state<HTMLTextAreaElement>();
  let sheetSelect = $state<HTMLSelectElement>();
  let backButton = $state<HTMLButtonElement>();
  let workbookName = $state("");
  let workbook = $state.raw<Workbook>();
  let sheet = $state(0);
  let preview = $state.raw<SheetPreview>();
  let workbookError = $state.raw<WorkbookError>();
  let workbookEpoch = 0;

  const resetWorkbook = () => {
    importRequest++;
    workbookName = "";
    workbook = undefined;
    preview = undefined;
    workbookError = undefined;
  };

  const backToData = async () => {
    resetWorkbook();
    await tick();
    excelButton?.focus();
  };

  // Both editors publish the same draft. As with pasting CSV, only closing
  // the window accepts the edited headers for legacy binding decisions.
  const editDraft = (data: string) => {
    if (data.length > MAX_CSV_TEXT_CHARS) {
      reportEditorLimit();
      return false;
    }
    importFailure = null;
    importRequest++;
    csvDraftEdited = true;
    $csvData = data ? { data, bindingMode: "completeLabel" } : { data };
    // Even a cleared source must not silently change a batch into a single print.
    enabled = true;
    onChanged();
    return true;
  };

  const accept = (data: string) => {
    sourceChosen = false;
    importVersion++;
    $csvData = { data };
    enabled = true;
    csvDraftEdited = false;
    importFailure = null;
    onAcceptCsv();
  };

  const acceptSheet = async () => {
    if (!open || !preview || workbookEpoch !== getDocumentEpoch()) return;
    accept(preview.csv);
    resetWorkbook();
    await tick();
    if (tableView) tableButton?.focus();
    else editor?.focus();
  };

  const currentWorkbook = (request: number) =>
    open && request === importRequest && workbookEpoch === getDocumentEpoch();

  const selectSheet = async (index: number) => {
    if (!workbook) return;
    const request = ++importRequest;
    sheet = index;
    preview = undefined;
    workbookError = undefined;
    try {
      const result = await workbook.preview(index);
      if (currentWorkbook(request)) preview = result;
    } catch (error) {
      if (currentWorkbook(request)) workbookError = error instanceof WorkbookError ? error : new WorkbookError("archive");
    }
  };

  // Keep the existing draft intact until the selected sheet has passed validation.
  const importExcel = async () => {
    const request = ++importRequest;
    workbookEpoch = getDocumentEpoch();
    try {
      const [file] = await FileUtils.pickFileAsync("xlsx", false);
      if (!file || !currentWorkbook(request)) return;
      workbookName = file.name || ".xlsx";
      await tick();
      if (!currentWorkbook(request)) return;
      backButton?.focus();
      const book = await readWorkbook(file);
      if (!currentWorkbook(request)) return;
      workbook = book;
      void selectSheet(Math.max(0, book.sheets.findIndex(item => !item.hidden)));
      await tick();
      sheetSelect?.focus();
    } catch (error) {
      if (!currentWorkbook(request)) return;
      workbookName ||= ".xlsx";
      workbookError = error instanceof WorkbookError ? error : new WorkbookError("archive");
      await tick();
      backButton?.focus();
    }
  };

  const importCsv = async () => {
    importFailure = null;
    const request = ++importRequest;
    const epoch = getDocumentEpoch();
    const current = () => open && request === importRequest && epoch === getDocumentEpoch();
    try {
      const data = await FileUtils.pickAndReadSingleTextFile("csv");
      if (data === null || !current()) return;
      if (!data) {
        importFailure = { code: "empty-file" };
        return;
      }
      accept(data);
      await tick();
      if (current()) {
        if (tableView) tableButton?.focus();
        else editor?.focus();
      }
    } catch (error) {
      if (current()) {
        importFailure = dataImportFailureFrom(error);
      }
    }
  };

  const close = () => {
    resetWorkbook();
    if (csvDraftEdited) onAcceptCsv();
    csvDraftEdited = false;
    sourceChosen = false;
    importFailure = null;
    open = false;
  };

  const onKeydown = (event: KeyboardEvent) => {
    if (open && event.key === "Escape") close();
  };
</script>

<svelte:window onkeydown={onKeydown} />

{#if open}
  <div class="backdrop" onclick={(event) => event.target === event.currentTarget && close()} role="presentation">
    <div class="dialog" {@attach el => focusEditorDialog(el, returnFocusTo, fallbackFocus)} data-i7-dialog="data" role="dialog" aria-modal="true" aria-labelledby="data-dialog-title" lang={labels.lang}>
      <div class="dlg-head" data-dialog-handle {@attach dragDialog}>
        <div>
          <b id="data-dialog-title">{labels.title}</b>
          {#if !workbookName && rectangular && parsed.rows.length}<span aria-live="polite">{labels.rowCount(parsed.rows.length)}</span>{/if}
        </div>
        <button class="x dialog-close" onclick={close} aria-label={labels.close}><ControlIcon name="close" size={18} /></button>
      </div>

      {#if workbookName}
        <div class="body workbook">
          <strong>{workbookName}</strong>
          {#if workbook}
            <label for="excel-sheet">{excel.sheet}</label>
            <select id="excel-sheet" bind:this={sheetSelect} value={sheet}
              onchange={event => selectSheet(Number(event.currentTarget.value))}>
              {#each workbook.sheets as item, index}
                <option value={index}>{item.name}{item.hidden ? " (" + excel.hidden + ")" : ""}</option>
              {/each}
            </select>
          {/if}
          {#if workbookError}
            <div role="alert" class="errors">
              <b>{labels.importFailed} · {workbook?.sheets[sheet]?.name ?? workbookName} {workbookError.location}</b>
              <span>{excel.errors[workbookError.code]}</span>
            </div>
          {:else if preview}
            <p class="section-title" role="status">{excel.headers} · {labels.rowCount(preview.rows)}</p>
            <div class="headers">
              {#each preview.headers as header}
                <code>{header}</code>
              {/each}
            </div>
            <p class="hint">{excel.hint}</p>
          {:else}
            <p role="status">{excel.reading}</p>
          {/if}
        </div>
        <div class="dlg-foot workbook-actions">
          <button bind:this={backButton} class="btn excel-back" onclick={backToData}>{excel.cancel}</button>
          <button class="btn excel-use" disabled={!preview} onclick={acceptSheet}>{excel.use}</button>
        </div>
      {:else}
      <div class="body">
        <div class="toolbar">
          <div class="imports">
            <button bind:this={excelButton} class="btn excel-import" onclick={importExcel}>{excel.open}</button>
            <button class="btn import" onclick={importCsv}>{labels.importCsv}</button>
          </div>
          <label class="enable">
            <input type="checkbox" checked={enabled}
              onchange={event => {
                enabled = event.currentTarget.checked;
                csvDraftEdited = true;
                onChanged();
              }} />
            <span>{labels.useCsv}</span>
          </label>
        </div>

        {#if !hasSource && !sourceChosen}
          <div class="empty">
            <strong>{labels.empty}</strong>
            <span>{labels.emptyHint}</span>
            <button class="btn manual" onclick={enterText}>{labels.manual}</button>
          </div>
        {:else}
          <div class="editors">
            <div class="views">
              <button class="table-view" bind:this={tableButton} disabled={!rectangular} aria-pressed={tableView}
                onclick={() => sourceChosen = false}>{labels.table.view}</button>
              <button class="source-view" aria-pressed={!tableView} onclick={enterText}>{labels.csvSource}</button>
            </div>
            {#if tableView}
              {#key importVersion}
                <CsvTable source={$csvData.data} timesColumn={csvResult.columns.indexOf("$times")}
                  labels={labels.table} onEdit={editDraft} onLimit={reportEditorLimit} />
              {/key}
            {:else}
              <label for="csv-editor" class="source-label">{labels.csvSource}</label>
              <textarea id="csv-editor" bind:this={editor} value={$csvData.data} placeholder={labels.sourceHint}
                onbeforeinput={checkInsertion} spellcheck="false"
                oninput={event => {
                  if (event.currentTarget.value === $csvData.data.replace(/\r\n?/g, "\n")) return;
                  sourceChosen = true;
                  if (!editDraft(event.currentTarget.value)) event.currentTarget.value = $csvData.data;
                }}></textarea>
            {/if}
          </div>
        {/if}

        {#if pendingChoices.length}
          <div class="section-title">{labels.legacyTitle}</div>
          {#each pendingChoices as choice}
            <div class="legacy-choice">
              <span>{labels.legacyObject} {labels.legacyLocation(choice.location)} · {labels.legacyPosition} {choice.offset + 1} · {choice.object.text.slice(Math.max(0, choice.offset - 24), choice.offset)}<strong>{choice.source}</strong>{choice.object.text.slice(choice.offset + choice.source.length, choice.offset + choice.source.length + 24)}</span>
              <div class="columns">
                {#if choice.enclosure}
                  <button onclick={() => onChooseColumn?.(choice, { enclosure: "separate" })}>{labels.keepSavedMeaning.before}<code>{choice.enclosure.saved.join(", ")}</code>{labels.keepSavedMeaning.after}</button>
                  {#if choice.enclosure.adjustable}
                    <button onclick={() => onChooseColumn?.(choice, { enclosure: "edges" })}>{labels.keepSavedAndChoosePunctuation}</button>
                  {/if}
                  {#each choice.columns as column}
                    <button onclick={() => onChooseColumn?.(choice, { enclosure: "new", column })}>{labels.useCompleteColumn.before}<code>{column.trim() === column ? column : JSON.stringify(column)}</code>{labels.useCompleteColumn.after}</button>
                  {/each}
                  {#if choice.date}
                    <button onclick={() => onChooseColumn?.(choice, { enclosure: "date" })}>{labels.useCurrentDateTime}</button>
                  {/if}
                {:else if choice.edge}
                  <button onclick={() => onChooseColumn?.(choice, { affix: "" })}>{labels.useAsDelimiter.before}<code>{choice.columns[0]}</code>{labels.useAsDelimiter.after}</button>
                  {#each Array.from(choice.source) as _, index}
                    {@const affix = choice.edge === "prefix" ? choice.source.slice(0, index + 1) : choice.source.slice(-index - 1)}
                    {@const edge = labels.printEdge(choice.edge)}
                    <button onclick={() => onChooseColumn?.(choice, { affix })}>{edge.before}<code>{affix}</code>{edge.after}</button>
                  {/each}
                {:else}
                  <button onclick={() => onChooseColumn?.(choice, "literal")}>{labels.printAsWritten}</button>
                  {#if choice.innerKeys.length}
                    <button onclick={() => onChooseColumn?.(choice, "nested")}>{labels.useInnerFields(choice.innerKeys.join(", "))}</button>
                  {/if}
                  {#if choice.date}
                    <button onclick={() => onChooseColumn?.(choice, "date")}>{labels.useCurrentDateTime}</button>
                  {/if}
                  {#each choice.columns as column}
                    <button onclick={() => onChooseColumn?.(choice, { column })}>{labels.useCsvColumn.before}<code>{column}</code>{labels.useCsvColumn.after}</button>
                  {/each}
                {/if}
              </div>
            </div>
          {/each}
        {/if}
        {#if parsed.columns.some(Boolean)}
          <div class="section-title">{labels.columns}</div>
          <div class="columns fields">
            {#each parsed.columns as column, index (`${column}-${index}`)}
              {#if column}
                <button class:special={column === "$times"} onclick={() => onAddPlaceholder(column, canAppend && append)}
                  title={canAppend && append ? fieldLabels[appendLabel] : fieldLabels.newBox}>{column}</button>
              {/if}
            {/each}
          </div>
          {#if canAppend}
            <label class="enable append">
              <input type="checkbox" name="append-field" bind:checked={append} />
              {fieldLabels[appendLabel]}
            </label>
          {/if}
        {/if}
        <details>
          <summary tabindex="0">{labels.help}</summary>
          <p>{fieldLabels.hint}</p>
          <p><code>$times</code> {fieldLabels.quantity}</p>
          <p>{fieldLabels.dateSyntax} <code>{"{dt}"}</code> / <code>{"{dt|YYYY-MM-DD}"}</code></p>
        </details>
      </div>

      <div class="dlg-foot">
        {#if importFailure || issues.length || pendingChoices.length || (requiresCsv && !enabled)}
          {#key importFailure}
            <div class="errors" role="alert">
              {#if importFailure}
                <b>{labels.importFailed}</b><span>{labels.importFailure(importFailure)}</span>
              {/if}
              {#if issues.length}
                <b>{canSelectBatchRows(parsed) && !pendingChoices.length ? labels.fixOrDeselect : labels.fixBeforePrinting}</b>
                {#each issues as issue}
                  <span>{labels.issue(issue)}</span>
                {/each}
              {/if}
              {#if pendingChoices.length}<span>{labels.pending}</span>{/if}
              {#if requiresCsv && !enabled && hasSource}<span>{labels.enableCsv}</span>{/if}
              {#if requiresCsv && !hasSource}<span>{labels.emptyHint}</span>{/if}
            </div>
          {/key}
        {:else}
          <span role="status" class:active={enabled && hasSource}>
            {!hasSource ? labels.empty : enabled ? labels.batchOn(parsed.rows.length) : labels.batchOff(parsed.rows.length)}
          </span>
        {/if}
        <button class="btn done" onclick={close}>{labels.done}</button>
      </div>
      {/if}
    </div>
  </div>
{/if}

<style>
  .legacy-choice { overflow-wrap: anywhere; }
  .legacy-choice strong { text-decoration: underline; }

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
    width: min(896px, calc(100vw - 32px));
    max-height: min(840px, calc(100dvh - 32px));
    display: flex;
    flex-direction: column;
    overflow: hidden;
    background: var(--raised);
    border: 1.5px solid var(--ink);
    border-radius: 8px;
    box-shadow: var(--shadow-lg);
  }

  .empty {
    display: grid;
    justify-items: center;
    gap: 8px;
    padding: clamp(20px, 6vh, 52px) 12px;
    background: var(--raised);
    border: 1px dashed var(--line-2);
    border-radius: var(--r-s);
    font-size: 13px;
    color: var(--ink-2);
    text-align: center;
  }
  .empty strong { font-size: 15px; color: var(--ink); }
  .manual { margin-top: 6px; }
  .editors { display: flex; flex-wrap: wrap; gap: 10px 14px; align-items: center; }
  .views { flex: none; }
  .fields button { white-space: pre-wrap; }
  .append { margin-top: 10px; width: fit-content; }
  details { margin-top: 14px; font-size: 12px; color: var(--ink-2); line-height: 1.6; }
  summary { cursor: pointer; width: fit-content; font-weight: 600; }
  details p { margin: 6px 0 0; }

  .views {
    display: inline-flex;
    border: 1.5px solid var(--ink);
    border-radius: 4px;
    padding: 2px;
  }
  .views button {
    padding: 7px 14px;
    background: var(--raised);
    color: var(--ink);
    border: 0;
    font: 600 12px var(--font-ui);
    cursor: pointer;
  }
  .views button[aria-pressed="true"] { color: var(--paper); background: var(--ink); }
  .views button:focus-visible { outline: 2px solid var(--blue); outline-offset: 2px; }
  .source-label { position: absolute; clip-path: inset(50%); width: 1px; height: 1px; overflow: hidden; }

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
  .dlg-foot { border-top: 1px solid var(--line); }

  .dlg-head > div {
    display: flex;
    align-items: baseline;
    gap: 10px;
  }

  .dlg-head b {
    font-size: 14px;
    text-transform: uppercase;
    letter-spacing: 1px;
  }

  .dlg-head span,
  .dlg-foot > span {
    font-family: var(--font-ui);
    font-size: 12px;
    color: var(--ink-3);
  }

  .dlg-foot span.active { color: var(--green); font-weight: 600; }

  .imports, .headers, .workbook-actions { display: flex; flex-wrap: wrap; gap: 8px; }
  .workbook { overflow-wrap: anywhere; font-size: 13px; }
  .workbook > strong { display: block; margin-bottom: 16px; }
  .workbook select {
    box-sizing: border-box;
    width: 100%;
    margin-bottom: 10px;
    padding: 8px;
    font: inherit;
    color: var(--ink);
    background: var(--paper);
    border: 1.5px solid var(--line-2);
    border-radius: 4px;
  }
  .headers code {
    white-space: pre-wrap;
    padding: 6px 9px;
    min-height: 30px;
    background: var(--paper);
    border: 1px solid var(--line-2);
    border-radius: 3px;
  }
  .workbook-actions .excel-use { background: var(--ink); color: var(--paper); }
  .excel-use:disabled { opacity: 0.5; cursor: default; }
  .toolbar {
    flex: none;
    flex-wrap: wrap;
    display: flex;
    justify-content: space-between;
    align-items: center;
    gap: 16px;
    margin-bottom: 14px;
  }

  .enable {
    display: flex;
    align-items: center;
    gap: 8px;
    font-size: 12.5px;
    font-weight: 600;
  }

  .body {
    min-height: 0;
    overflow-y: auto;
    overscroll-behavior: contain;
    padding: 16px 18px 18px;
  }

  .section-title {
    display: block;
    margin-bottom: 6px;
    color: var(--ink-2);
    font-size: 12px;
    font-weight: 600;
  }

  textarea {
    box-sizing: border-box;
    width: 100%;
    min-height: clamp(140px, 30vh, 265px);
    resize: vertical;
    margin-bottom: 8px;
    padding: 10px;
    color: var(--ink);
    background: var(--paper);
    border: 1.5px solid var(--line-2);
    border-radius: 4px;
    font-family: var(--font-mono);
    font-size: 12px;
    line-height: 1.5;
  }

  textarea:focus { outline: none; border-color: var(--ink); }

  .columns {
    display: flex;
    flex-wrap: wrap;
    gap: 6px;
  }

  .columns button {
    max-width: 100%;
    overflow-wrap: anywhere;
    padding: 6px 9px;
    min-height: 30px;
    color: var(--blue);
    background: var(--raised);
    border: 1px solid var(--blue);
    border-radius: 3px;
    font-family: var(--font-mono);
    font-size: 12px;
    cursor: pointer;
  }

  .legacy-choice code { white-space: pre-wrap; }
  .columns button.special { font-weight: 650; }

  .hint {
    color: var(--ink-3);
    font-size: 12px;
    line-height: 1.45;
  }

  code { font-family: var(--font-mono); }

  .errors {
    display: grid;
    gap: 3px;
    min-width: 0;
    padding: 8px 10px;
    color: var(--i7-danger);
    background: var(--i7-danger-bg);
    font: 500 13px/1.45 var(--font-ui);
    border-radius: var(--r-s);
    overflow-wrap: anywhere;
  }
  .dlg-foot .errors {
    max-height: min(24dvh, 130px);
    overflow: auto;
    flex: 1;
    scrollbar-width: thin;
  }
  .dlg-foot .done { flex: none; }
  .dlg-foot > span { color: var(--ink-2); }
  .workbook .errors { margin-top: 10px; }
  .enable { cursor: pointer; }

  .btn {
    padding: 8px 14px;
    color: var(--ink);
    background: var(--raised);
    border: 1.5px solid var(--ink);
    border-radius: 4px;
    box-shadow: var(--shadow);
    font-family: var(--font-ui);
    font-size: 12px;
    font-weight: 600;
    cursor: pointer;
  }

  .legacy-choice { padding-block: 8px; border-top: 1px solid var(--line); }
  .legacy-choice .columns { margin-top: 6px; }
  .section-title { margin-top: 6px; font-family: var(--font-ui); }
  .dlg-head > div, .dlg-foot { min-width: 0; }
  .dlg-head > div, .workbook-actions { flex-wrap: wrap; }
  @media (max-height: 520px), (max-width: 600px) {
    .toolbar { gap: 8px; margin-bottom: 10px; }
    .body { padding: 12px; }
  }
</style>
