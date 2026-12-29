<script lang="ts">
  import type { PrintDialogLabels } from "$/locale/print_dialog";
  import type { BatchParseResult } from "$/types";

  let { data, labels, picked, onPick, disabled, currentRow }: {
    data: BatchParseResult;
    labels: PrintDialogLabels["picker"];
    picked: ReadonlySet<number>;
    onPick: (rows: ReadonlySet<number>) => void;
    disabled: boolean;
    currentRow?: number;
  } = $props();

  let query = $state("");
  let page = $state(0);
  let viewport: HTMLDivElement;
  let pageSelect = $state<HTMLSelectElement>();
  let searchBox: HTMLInputElement;
  const term = $derived(query.toLowerCase());
  const matches = $derived(!term ? data.rows : data.rows.filter(row =>
    data.columns.some(column => row.values[column].toLowerCase().includes(term))));
  const pageSize = 25;
  const pages = $derived(Math.ceil(matches.length / pageSize));
  const visible = $derived(matches.slice(page * pageSize, (page + 1) * pageSize));

  function go(index: number) {
    if (index === 0 || index === pages - 1) pageSelect?.focus();
    page = index;
    viewport.scrollTop = 0;
  }

  function search(text: string) {
    query = text;
    page = 0;
    viewport.scrollTop = 0;
  }

  function toggle(row: number, checked: boolean) {
    const next = new Set(picked);
    if (checked) next.add(row);
    else next.delete(row);
    onPick(next);
  }
</script>

<div class="picker">
  <div class="tools">
    <input bind:this={searchBox} type="search" aria-label={labels.table.search} placeholder={labels.table.search}
      value={query} oninput={event => search(event.currentTarget.value)}
      onkeydown={event => {
        if (event.key === "Escape" && query) {
          event.stopPropagation();
          event.preventDefault();
          search("");
        }
      }} />
    <button type="button" disabled={disabled || !picked.size} onclick={() => {
      searchBox.focus();
      onPick(new Set());
    }}>{labels.clear}</button>
  </div>
  {#if term}
    <span role="status">{matches.length ? labels.table.filtered(matches.length) : labels.table.noMatches}</span>
  {/if}
  {#if pages > 1}
    <div class="pages">
      <button type="button" disabled={!page} onclick={() => go(page - 1)}>{labels.table.previous}</button>
      <select bind:this={pageSelect} aria-label={labels.table.page} value={page} onchange={event => go(Number(event.currentTarget.value))}>
        {#each Array(pages) as _, i}
          <option value={i}>{i + 1} / {pages}</option>
        {/each}
      </select>
      <button type="button" disabled={page === pages - 1} onclick={() => go(page + 1)}>{labels.table.next}</button>
    </div>
  {/if}
  <div class="viewport" bind:this={viewport}>
    {#if visible.length}
      <table aria-label={labels.title}>
        <thead>
          <tr>
            <th scope="col">{labels.table.row}</th>
            {#each data.columns as column}<th scope="col">{column}</th>{/each}
          </tr>
        </thead>
        <tbody>
          {#each visible as row (row.sourceRow)}
            <tr class:chosen={picked.has(row.sourceRow)} aria-current={currentRow === row.sourceRow ? "true" : undefined}>
              <th scope="row">
                <label>
                  <input type="checkbox" value={row.sourceRow} checked={picked.has(row.sourceRow)} {disabled}
                    aria-label={labels.table.row + " " + row.sourceRow}
                    onchange={event => toggle(row.sourceRow, event.currentTarget.checked)} />
                  {row.sourceRow}
                </label>
              </th>
              {#each data.columns as column}<td>{row.values[column]}</td>{/each}
            </tr>
          {/each}
        </tbody>
      </table>
    {/if}
  </div>
</div>

<style>
  .picker { display: grid; grid-template-columns: minmax(0, 1fr); gap: 7px; font-size: 12px; }
  .tools, .pages { display: flex; flex-wrap: wrap; align-items: center; gap: 6px; }
  .pages { justify-content: space-between; }
  button, select, input[type="search"] {
    min-height: 32px; padding: 5px 8px; border: 1px solid var(--line-2); border-radius: 4px;
    font: inherit; background: var(--raised); color: var(--ink);
  }
  input[type="search"] { flex: 1 1 140px; min-width: 0; background: var(--paper); }
  button, select, label { cursor: pointer; }
  button:disabled { opacity: .5; cursor: default; }
  .viewport {
    overflow: auto; max-height: 212px; scroll-padding-top: 38px;
    border: 1px solid var(--line-2); border-radius: var(--r-s); background: var(--i7-white);
  }
  table { border-spacing: 0; min-width: 100%; text-align: left; }
  td, th { padding: 6px 9px; border-bottom: 1px solid var(--line); white-space: pre; }
  th { position: sticky; background: var(--i7-radio-track); }
  thead th { top: 0; z-index: 1; white-space: nowrap; }
  th:first-child { left: 0; }
  thead th:first-child { z-index: 2; }
  tbody th { padding: 0; }
  label { display: flex; align-items: center; gap: 6px; min-height: 34px; padding: 0 9px; }
  input[type="checkbox"] { margin: 0; accent-color: var(--ink); }
  tbody tr:not(.chosen):hover td { background: var(--i7-option-hover); }
  .chosen td, .chosen th { background: var(--i7-info-bg); }
  tr[aria-current] th {
    color: var(--i7-selected-text);
    background: var(--i7-open-bg);
    box-shadow: inset 3px 0 var(--i7-accent);
  }
  tr[aria-current] td { font-weight: 600; }
  tr:focus-within th { outline: 2px solid var(--i7-focus); outline-offset: -2px; }
</style>
