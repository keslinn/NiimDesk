<script lang="ts">
  import { calendarText } from "$/locale/calendar";
  import { layersText } from "$/locale/layers";
  import type { InterfaceLocale } from "$/locale/interface_language";
  import type { PrintTimeReview } from "$/utils/print_dates";

  let { review, locale, expanded = $bindable(false) }: {
    review: PrintTimeReview; locale: InterfaceLocale; expanded: boolean;
  } = $props();
  const zh = $derived(locale === "zh_cn");
  const dates = $derived(calendarText[locale]);

  let panel: HTMLDetailsElement;
  $effect(() => {
    if (!expanded || document.activeElement !== panel.querySelector("summary")) return;
    const pane = panel.closest<HTMLElement>(".preview-pane");
    if (!pane || !panel.open) return;
    const view = pane.getBoundingClientRect(), list = panel.getBoundingClientRect();
    // Bring the first results into view without scrolling the dialog's
    // settings or moving the summary out of reach on a short screen.
    pane.scrollTop += Math.max(0, Math.min(list.bottom - view.bottom + 10, list.top - view.top - 10));
  });

  function source(field: PrintTimeReview["fields"][number]) {
    const parts: string[] = [];
    if (field.base) parts.push(zh ? `跟随日期 ${field.base}` : `Follows date ${field.base}`);
    if (field.offset && field.unit) {
      const unit = !zh && Math.abs(field.offset) === 1 ? field.unit : dates.units[field.unit].toLowerCase();
      parts.push((field.offset > 0 ? "+" : "") + field.offset + " " + unit);
    }
    if (field.row) {
      const more = (field.rowCount ?? 1) - 1;
      parts.push(zh ? `第 ${field.row} 行` + (more ? `等 ${field.rowCount} 行` : "")
        : `Row ${field.row}` + (more ? ` and ${more} more` : ""));
    }
    return parts.join(" · ");
  }
</script>

<details class="print-time" bind:this={panel} bind:open={expanded}>
  <summary tabindex="0">{zh ? "本次取时" : "Time captured"} <time datetime={review.captured.replace(" ", "T")}>{review.captured}</time></summary>
  {#if expanded}
    <ul>
      {#each review.fields as field}
        {@const note = source(field)}
        <li>
          <div>
            {layersText[locale].types[field.kind]} {field.index}{#if field.name} · <bdi>{field.name}</bdi>{/if} ·
            {field.field ? dates.title(field.field) : (zh ? "表达式 " : "Expression ") + field.expression}
            {#if note}<small>{note}</small>{/if}
          </div>
          <bdi class="result">{field.value}</bdi>
        </li>
      {/each}
    </ul>
  {/if}
</details>

<style>
  .print-time {
    margin: 4px 0 8px;
    font-size: 12px;
    line-height: 1.5;
    color: var(--i7-text);
    font-variant-numeric: tabular-nums;
  }
  summary {
    width: fit-content;
    max-width: 100%;
    padding: 3px 0;
    cursor: pointer;
    color: var(--i7-selected-text);
    font-weight: 600;
    border-radius: 3px;
  }
  summary:hover time { text-decoration: underline; text-underline-offset: 2px; }
  ul { margin: 2px 0; padding: 0; list-style: none; }
  li {
    padding: 5px 0;
    display: flex;
    flex-wrap: wrap;
    align-items: baseline;
    gap: 2px 10px;
    border-top: 1px solid var(--line);
    overflow-wrap: anywhere;
  }
  li > * { min-width: 0; }
  small { display: block; color: var(--i7-text-2); font-size: inherit; }
  .result { margin-inline-start: auto; font-weight: 600; white-space: pre-wrap; }
</style>
