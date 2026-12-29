<script lang="ts">
  import type { fontPickerText } from "$/locale/font_picker";
  import { literalFontFamily } from "$/utils/font_family";
  import type { LocalFontCatalog } from "$/utils/local_fonts.svelte";

  interface Props {
    id: string;
    catalog: LocalFontCatalog;
    labels: typeof fontPickerText.en;
    options: { name: string; value: string }[];
    onApply: (family: string) => void;
  }

  let { id, catalog, labels, options, onApply }: Props = $props();
  let expanded = $state(false);
  let draft = $state("");
  let focusedDeclarationFirst = $state<boolean>();
  const supported = typeof window.queryLocalFonts === "function";
  const message = $derived(!supported ? labels.unsupported
    : catalog.status !== "idle" ? labels[catalog.status]
    : catalog.names.length ? labels.cached : "");

  const choices = $derived.by(() => {
    const values = new Map<string, string>();
    const names = new Map<string, { name: string; defaultToCss: boolean }>();
    for (const { name, value } of options) {
      values.set(value.toLocaleLowerCase(), value);
      names.set(name.toLocaleLowerCase(), { name, defaultToCss: value === name });
    }
    // The menu has one row per declaration. A local name can be another
    // spelling for that same row, including when the stored font came first.
    for (const name of catalog.names) {
      names.set(name.toLocaleLowerCase(), { name, defaultToCss: false });
    }
    return { names, values };
  });

  const entry = $derived.by(() => {
    const typed = draft.trim();
    const match = choices.names.get(typed.toLocaleLowerCase());
    const name = match?.name ?? typed;
    const encoded = literalFontFamily(name);
    const literal = choices.values.get(encoded.toLocaleLowerCase()) ?? encoded;
    if (encoded === name) return { value: literal };
    const hasCommaOrLeadingQuote = name.includes(",") || /^['"]/.test(name);
    if (!hasCommaOrLeadingQuote && /(?:^|[^\\])(?:\\\\)*['"]/.test(name) && !match?.defaultToCss && focusedDeclarationFirst === undefined) {
      return { value: literal };
    }

    // A generic keyword can also be the literal name of an installed font.
    // By default, follow the current menu match or the usual CSS reading.
    const declarationFirst = focusedDeclarationFirst ?? match?.defaultToCss
      ?? (hasCommaOrLeadingQuote || !name.includes("\\") || /\\(?:[0-9]|[a-f]{1,6}(?:\s|$)|[\\\s'"])/i.test(name));
    const css = match?.defaultToCss ? name : typed;
    return declarationFirst
      ? { declarationFirst, value: css, label: labels.applyDeclaration, alternate: literal, alternateLabel: labels.applyName }
      : { declarationFirst, value: literal, label: labels.applyName, alternate: css, alternateLabel: labels.applyDeclaration };
  });

  // Once the user focuses an explicit action, keep both buttons in that order
  // until they leave the buttons. The catalog and the input stay live.
  function focusAction() {
    focusedDeclarationFirst = entry.declarationFirst;
  }

  function leaveAction(event: FocusEvent) {
    if (!(event.relatedTarget instanceof HTMLButtonElement) || event.relatedTarget.form !== event.currentTarget) {
      focusedDeclarationFirst = undefined;
    }
  }

  function apply(event: SubmitEvent) {
    event.preventDefault();
    const alternate = (event.submitter as HTMLButtonElement | null)?.value === "alternate";
    const value = alternate ? entry.alternate : entry.value;
    if (value) onApply(value);
  }
</script>

<details bind:open={expanded} class="font-tools">
  <summary>{labels.more}</summary>
  {#if expanded}
    <form onsubmit={apply} onfocusout={leaveAction} class:ambiguous={entry.alternate !== undefined}>
      <input aria-label={labels.name} placeholder={labels.name} list={id + "-names"} bind:value={draft} />
      <datalist id={id + "-names"}>
        {#each choices.names.values() as option (option.name)}
          <option value={option.name}></option>
        {/each}
      </datalist>
      <button type="submit" onfocus={focusAction} disabled={!draft.trim()}>{entry.label ?? labels.apply}</button>
      {#if entry.alternate !== undefined}
        <button type="submit" value="alternate" onfocus={focusAction}>{entry.alternateLabel}</button>
      {/if}
    </form>
    {#if supported}
      <button type="button" aria-disabled={catalog.status === "loading"} onclick={() => catalog.refresh()}>{labels.read}</button>
    {/if}
    <span role="status">{message}</span>
  {/if}
</details>

<style>
  .font-tools { margin-top: 5px; font-family: var(--font-ui); font-size: 11px; }
  summary { cursor: pointer; color: var(--ink-2); }
  form { display: flex; gap: 4px; margin: 6px 0; }
  form.ambiguous { flex-wrap: wrap; }
  .ambiguous input { flex-basis: 100%; }
  input, button { border: 1px solid var(--line-2); border-radius: 4px; color: var(--ink); }
  input { flex: 1; min-width: 0; padding: 5px; background: var(--paper); font: inherit; }
  button { padding: 4px 8px; background: var(--raised); font: inherit; cursor: pointer; }
  button:disabled, button[aria-disabled="true"] { color: var(--ink-3); cursor: default; }
  [role="status"]:not(:empty) { display: block; margin-top: 4px; color: var(--ink-2); }
</style>
