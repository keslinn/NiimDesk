<script lang="ts">
  import type { DataDialogLabels } from "$/locale/data_dialog";
  import { editCsvField, tableFields } from "$/utils/csv_table";
  import { MAX_CSV_TEXT_CHARS } from "$/utils/import_safety";

  let { source, timesColumn, labels, onEdit, onLimit }: {
    source: string;
    timesColumn: number;
    labels: DataDialogLabels["table"];
    onEdit: (data: string) => boolean;
    onLimit: () => void;
  } = $props();

  let query = $state("");
  let page = $state(0);
  let editing = $state(0);
  let pageSelect = $state<HTMLSelectElement>();
  let viewport = $state<HTMLDivElement>();
  const fields = $derived(tableFields(source));
  const headers = $derived(fields[0]);
  const rowNumberWidth = 48;
  const timesWidth = 90;
  // A 540px viewport can fit three 134px fields plus the row number and $times.
  // The first row fixes the count column. Ordinary columns share any surplus.
  const minWidth = $derived(rowNumberWidth + (timesColumn < 0
    ? headers.length * 150
    : (headers.length - 1) * 134 + timesWidth));
  const term = $derived(query.toLowerCase());
  // Keep the active row mounted while the employee types through a match.
  // Row indices always refer to the source, even when only one row matches.
  const matches = $derived.by(() => {
    const rows: number[] = [];
    for (let row = 1; row < fields.length; row++) {
      if (row === editing || !term || fields[row].some(value => value.toLowerCase().includes(term))) rows.push(row);
    }
    return rows;
  });
  const pageSize = $derived(Math.max(1, Math.min(25, Math.floor(250 / headers.length))));
  const pages = $derived(Math.ceil(matches.length / pageSize));
  const current = $derived(Math.max(0, Math.min(page, pages - 1)));
  const visible = $derived(matches.slice(current * pageSize, (current + 1) * pageSize));

  function go(index: number) {
    page = index;
    if (viewport) viewport.scrollTop = 0;
  }

  function step(index: number) {
    // Move focus before the boundary button becomes disabled.
    if (index === 0 || index === pages - 1) pageSelect?.focus();
    go(index);
  }

  // Native Tab can leave a partially visible cell behind the sticky row number.
  function revealColumn(event: FocusEvent) {
    if (!viewport || viewport.scrollWidth <= viewport.clientWidth || !(event.target instanceof HTMLTextAreaElement)) return;
    const bounds = viewport.getBoundingClientRect();
    const cell = event.target.getBoundingClientRect();
    const start = bounds.left + viewport.clientLeft;
    const left = start + rowNumberWidth;
    const right = start + viewport.clientWidth;
    if (cell.left < left) viewport.scrollLeft += cell.left - left;
    else if (cell.right > right) viewport.scrollLeft += cell.right - right;
  }

  function leaveCell(event: FocusEvent & { currentTarget: HTMLTextAreaElement }) {
    // Tab may move to a sibling in a row that has stopped matching. Removing
    // that row during blur would destroy the new focus target.
    if (event.relatedTarget instanceof Node && event.currentTarget.closest("tr")?.contains(event.relatedTarget)) return;
    editing = 0;
  }

  type Selection = Parameters<HTMLTextAreaElement["setSelectionRange"]>;
  const selections = new WeakMap<HTMLTextAreaElement, Selection>();
  let composition: { input: HTMLTextAreaElement; nativeEdit: boolean } | undefined;
  let rollingBack = false;

  function startComposition(input: HTMLTextAreaElement) {
    composition = { input, nativeEdit: false };
    selections.set(input, [input.selectionStart, input.selectionEnd, input.selectionDirection]);
  }

  function beforeEdit(event: InputEvent & { currentTarget: HTMLTextAreaElement }, row: number, col: number) {
    const input = event.currentTarget;
    if (input === composition?.input || rollingBack) return;
    const { selectionStart: start, selectionEnd: end, selectionDirection } = input;
    selections.set(input, [start, end, selectionDirection]);
    if (!event.cancelable || event.isComposing) return;
    const kind = event.inputType;
    let next: string;
    if (kind.startsWith("insert")) {
      const newline = kind === "insertLineBreak" || kind === "insertParagraph";
      const text = newline ? "\n" : event.data ?? event.dataTransfer?.getData("text/plain");
      if (text == null) return;

      // Even if every character is doubled and the cell needs outer quotes,
      // most edits fit without a second scan of the CSV.
      const length = input.value.length - (end - start) + text.length;
      if (source.length + 2 * length + 2 <= MAX_CSV_TEXT_CHARS) return;
      next = input.value.slice(0, start) + text.replace(/\r\n?/g, "\n") + input.value.slice(end);
    } else if (kind.startsWith("delete") && headers.length === 1 && input.value.length === 1 &&
        (start !== end || (start === 1 && kind.endsWith("Backward")) || (start === 0 && kind.endsWith("Forward")))) {
      // Clearing a single-column row can expand one character to two quotes.
      next = "";
    } else return;
    if (next.length <= MAX_CSV_TEXT_CHARS &&
        editCsvField(source, headers.length, row, col, next).length <= MAX_CSV_TEXT_CHARS) return;

    // Writing the old value back after a native edit would clear its undo stack.
    event.preventDefault();
    selections.delete(input);
    onLimit();
  }

  function change(event: Event & { currentTarget: HTMLTextAreaElement }, row: number, col: number) {
    if (rollingBack) return;
    const input = event.currentTarget;
    // A phonetic draft may be longer than the committed characters.
    let nativeCommit = false;
    if (composition?.input === input) {
      if (event.type !== "compositionend") {
        // Chromium may send an untrusted compositionend after trusted input.
        composition.nativeEdit = event.isTrusted;
        return;
      }
      nativeCommit = composition.nativeEdit;
      composition = undefined;
    }
    const selection = selections.get(input);
    selections.delete(input);
    // A history event need not change the field. Don't re-encode unchanged
    // quotes/CRLF or publish a new draft and turn batch printing back on.
    const previous = fields[row][col].replace(/\r\n?/g, "\n");
    if (input.value === previous) return;
    const data = editCsvField(source, headers.length, row, col, input.value);
    if (!onEdit(data)) {
      // IME updates aren't cancelable. Undo just the native composition (or
      // its redo) while it still owns focus. Assigning value first would
      // destroy earlier undo steps. Ignore synchronous events from the undo.
      const redo = event.isTrusted && event instanceof InputEvent && event.inputType === "historyRedo";
      if ((nativeCommit || redo) && document.activeElement === input && typeof document.execCommand === "function") {
        rollingBack = true;
        try {
          document.execCommand("undo");
        } catch {
          // A WebView may refuse the command. Still restore the accepted value below.
        } finally {
          rollingBack = false;
        }
      }
      if (input.value !== previous) input.value = previous;
      if (selection) input.setSelectionRange(...selection);
    }
  }
</script>

<div class="tools">
  <input type="search" aria-label={labels.search} placeholder={labels.search}
    value={query} oninput={event => { query = event.currentTarget.value; go(0); }}
    onkeydown={event => {
      if (event.key === "Escape" && query) {
        event.stopPropagation();
        event.preventDefault();
        query = "";
        go(0);
      }
    }} />
  {#if query}<span role="status">{labels.filtered(matches.length)}</span>{/if}
  {#if pages > 1}
    <div class="pages">
      <button disabled={!current} onclick={() => step(current - 1)}>{labels.previous}</button>
      <select bind:this={pageSelect} aria-label={labels.page} value={current} onchange={event => go(Number(event.currentTarget.value))}>
        {#each Array(pages) as _, i}
          <option value={i}>{i + 1} / {pages}</option>
        {/each}
      </select>
      <button disabled={current === pages - 1} onclick={() => step(current + 1)}>{labels.next}</button>
    </div>
  {/if}
</div>
<div class="viewport" bind:this={viewport} onfocusin={revealColumn}>
  <table aria-label={labels.view} style:min-width={minWidth + "px"}
    style:width={timesColumn === 0 && headers.length === 1 ? minWidth + "px" : undefined}>
    <thead>
      <tr>
        <th scope="col">{labels.row}</th>
        {#each headers as header, col}
          <th scope="col" style:width={col === timesColumn ? timesWidth + "px" : undefined}>
            <textarea rows="1" spellcheck="false" aria-label={labels.header(col + 1)}
              oncompositionstart={event => startComposition(event.currentTarget)}
              oncompositionend={event => change(event, 0, col)}
              onbeforeinput={event => beforeEdit(event, 0, col)}
              value={header} oninput={event => change(event, 0, col)}></textarea>
          </th>
        {/each}
      </tr>
    </thead>
    <tbody>
      {#each visible as row (row)}
        <tr data-row={row}>
          <th scope="row">{row}</th>
          {#each fields[row] as value, col}
            <td>
              <textarea rows="1" spellcheck="false" aria-label={labels.cell(row, col + 1, headers[col])}
                value={value} onfocus={() => editing = row} onblur={leaveCell}
                oncompositionstart={event => startComposition(event.currentTarget)}
                oncompositionend={event => change(event, row, col)}
                onbeforeinput={event => beforeEdit(event, row, col)}
                oninput={event => change(event, row, col)}></textarea>
            </td>
          {/each}
        </tr>
      {/each}
    </tbody>
  </table>
</div>
{#if !visible.length && query}<p>{labels.noMatches}</p>{/if}

<style>
  .tools, .pages { display: flex; flex-wrap: wrap; align-items: center; gap: 6px; }
  .tools { flex: 1 1 220px; min-width: 0; color: var(--ink-2); font-size: 12px; }
  input, select, button {
    font: inherit;
    color: var(--ink);
    border: 1px solid var(--line-2);
    border-radius: 4px;
    background: var(--raised);
    padding: 6px 9px;
    min-height: 32px;
  }
  input { flex: 1 1 155px; min-width: 0; background: var(--paper); }
  select { padding-right: 26px; }
  button { font-weight: 600; cursor: pointer; }
  button:disabled { opacity: 0.5; cursor: default; }
  button:enabled:hover { background: var(--paper-2); }
  .viewport {
    flex: 1 1 100%;
    min-width: 0;
    overflow: auto;
    max-height: min(36vh, 320px);
    margin-bottom: 14px;
    border: 1px solid var(--line-2);
    border-radius: var(--r-s);
    background: var(--i7-white);
    scroll-padding: 76px 0 0 50px;
  }
  table { table-layout: fixed; border-spacing: 0; width: 100%; color: var(--ink); font: 12px var(--font-mono); }
  td, th { vertical-align: top; padding: 0; border-right: 1px solid var(--line); border-bottom: 1px solid var(--line); }
  tr > :last-child { border-right: none; }
  tbody tr:last-child > * { border-bottom: none; }
  tbody tr:nth-child(even) { background: var(--paper); }
  tbody tr:hover { background: var(--i7-hover); }
  tbody tr:focus-within { background: var(--i7-info-bg); }
  th { background: var(--i7-radio-track); }
  tbody tr:focus-within > th:first-child {
    color: var(--i7-selected-text);
    background: var(--i7-open-bg);
    box-shadow: inset 3px 0 var(--i7-accent);
  }
  thead th { position: sticky; top: 0; z-index: 1; }
  tr > th:first-child { position: sticky; left: 0; width: 48px; min-width: 48px; line-height: 36px; color: var(--ink-2); }
  thead th:first-child { z-index: 2; }
  textarea {
    display: block;
    box-sizing: border-box;
    field-sizing: content;
    width: 100%;
    resize: none;
    min-height: 36px;
    max-height: 140px;
    padding: 8px;
    font: inherit;
    line-height: 18px;
    color: inherit;
    background: transparent;
    border: 0;
    border-radius: 0;
  }
  @supports not (field-sizing: content) {
    textarea { min-height: 54px; resize: vertical; }
  }
  thead textarea { color: var(--i7-text); font-weight: 600; max-height: 72px; }
  textarea:focus { background: var(--raised); outline: 2px solid var(--blue); outline-offset: -2px; }
  p { font-size: 12px; color: var(--ink-2); }
</style>
