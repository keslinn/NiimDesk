<script lang="ts">
  import { tick } from "svelte";
  import type { fontPickerText } from "$/locale/font_picker";
  import { fabricFontFamilyCss } from "$/utils/font_family";
  import type { LocalFontCatalog } from "$/utils/local_fonts.svelte";

  type Choice = { name: string; value: string; label: string; missing?: boolean };
  let { owner, id, current, disabled, catalog, labels, options, onApply }: {
    owner: object | null | undefined;
    id: string;
    current?: string;
    disabled: boolean;
    catalog: LocalFontCatalog;
    labels: typeof fontPickerText.en;
    options: Choice[];
    onApply: (family: string) => void;
  } = $props();

  const supported = typeof window.queryLocalFonts === "function";
  const message = $derived(!supported ? labels.unsupported
    : catalog.status !== "idle" ? labels[catalog.status]
    : catalog.names.length ? labels.cached : "");
  const selected = $derived(options.find(option => option.value === current));
  const display = (option: Choice) => option.missing ? option.label + " (" + labels.missing + ")" : option.label;
  const caption = $derived(selected ? display(selected) : labels.mixed);
  let trigger: HTMLButtonElement;
  let popup: HTMLDivElement = $state()!;
  let search: HTMLInputElement = $state()!;
  let list: HTMLDivElement = $state()!;
  let openedFor = $state.raw<object>();
  const open = $derived(!!openedFor && openedFor === owner && !disabled);
  let query = $state("");
  const term = $derived(query.trim().toLocaleLowerCase());
  const matches = $derived(term ? options.filter(option =>
    option.name.toLocaleLowerCase().includes(term) || option.label.toLocaleLowerCase().includes(term)) : options);

  // Keep one row height for the UI name, sample and check. Only the viewport
  // and a short buffer on either side instantiate font samples.
  const row = 34;
  const buffer = 4;
  let scroll = $state(0);
  const height = row * 7;
  let active = $state(0);
  const first = $derived(Math.max(0, Math.floor(scroll / row) - buffer));
  const end = $derived(Math.ceil((scroll + height) / row) + buffer);
  const visible = $derived(matches.slice(first, end));

  function position() {
    const rect = trigger.getBoundingClientRect();
    const panel = trigger.closest(".props")?.getBoundingClientRect();
    if (panel && (rect.bottom < panel.top || rect.top > panel.bottom)) {
      close(false);
      return;
    }
    const width = Math.min(Math.max(rect.width, 304), window.innerWidth - 16);
    const below = window.innerHeight - rect.bottom;
    const above = rect.top;
    const up = below < 350 && above > below;
    popup.style.width = width + "px";
    popup.style.left = Math.max(8, Math.min(window.innerWidth - width - 8, rect.right - width)) + "px";
    popup.style.top = up ? "auto" : rect.bottom + 4 + "px";
    popup.style.bottom = up ? window.innerHeight - rect.top + 4 + "px" : "auto";
    popup.style.maxHeight = Math.max(160, (up ? above : below) - 12) + "px";
  }

  function inView() {
    const offset = active * row - list.scrollTop;
    return offset + row > 0 && offset < (list.clientHeight || height);
  }

  function reveal(index: number) {
    active = index;
    const top = index * row;
    const viewport = list.clientHeight || height;
    list.scrollTop = Math.max(0, Math.min(top, Math.max(list.scrollTop, top + row - viewport)));
    scroll = list.scrollTop;
  }

  async function show() {
    query = "";
    scroll = 0;
    openedFor = owner ?? undefined;
    await tick();
    if (!open || !popup?.isConnected) return;
    position();
    if (!open) return;
    popup.showPopover?.();
    search.focus({ preventScroll: true });
    reveal(Math.max(0, matches.findIndex(option => option.value === current)));
  }

  function close(restore = true) {
    openedFor = undefined;
    if (restore) trigger.focus({ preventScroll: true });
  }

  function choose(option: Choice) {
    close();
    if (!disabled && option.value !== current) onApply(option.value);
  }

  function dismiss(event: KeyboardEvent) {
    if (event.key === "Escape" && !event.isComposing && event.keyCode !== 229) {
      event.preventDefault();
      event.stopPropagation();
      close();
    }
  }

  function navigate(event: KeyboardEvent) {
    if (event.isComposing || event.keyCode === 229 || event.altKey || event.metaKey || event.ctrlKey) return;
    if (event.key === "Enter") {
      event.preventDefault();
      if (!event.repeat && matches[active] && inView()) choose(matches[active]);
    } else if (event.key === "ArrowDown" || event.key === "ArrowUp") {
      event.preventDefault();
      if (!matches.length) return;
      const next = inView() ? active + (event.key === "ArrowDown" ? 1 : -1) : Math.ceil(list.scrollTop / row);
      reveal(Math.max(0, Math.min(matches.length - 1, next)));
    }
  }

  $effect(() => {
    if (!open) {
      openedFor = undefined;
      return;
    }
    // Focusing a partially visible trigger may scroll its panel. That event
    // can arrive after opening, so follow the trigger while it is visible.
    const outside = (e: Event) => {
      if (!open || !(e.target instanceof Node) || popup.contains(e.target)) return;
      if (e.type === "scroll") {
        if (e.target.contains(trigger)) position();
      } else if (e.type === "focusin" || !trigger.contains(e.target)) close(false);
    };
    window.addEventListener("keydown", dismiss, true);
    window.addEventListener("focusin", outside, true);
    window.addEventListener("scroll", outside, true);
    window.addEventListener("pointerdown", outside, true);
    return () => {
      window.removeEventListener("keydown", dismiss, true);
      window.removeEventListener("focusin", outside, true);
      window.removeEventListener("scroll", outside, true);
      window.removeEventListener("pointerdown", outside, true);
    };
  });

  // A refreshed catalog can remove the last match while the menu is open.
  $effect(() => {
    if (open && list) {
      const options = matches;
      reveal(term ? 0 : Math.max(0, options.findIndex(option => option.value === current)));
    }
  });
</script>

<svelte:window onresize={() => { if (open) position(); }} />

<button type="button" {id} bind:this={trigger} class="font-trigger" {disabled}
  value={current ?? ""} title={caption} aria-haspopup="listbox" aria-expanded={open}
  onmousedown={e => { if (open) e.preventDefault(); }}
  onclick={() => open ? close() : show()}
  onkeydown={e => {
    if (e.repeat && e.key === "Enter") e.preventDefault();
    if (e.key === "ArrowDown" || e.key === "ArrowUp") {
      e.preventDefault();
      if (!open) void show();
    }
  }}>{caption}</button>
{#if open}
  <div class="font-tools" popover="manual" bind:this={popup} role="group" aria-label={labels.font}>
    <input type="search" onkeydown={navigate} role="combobox" autocomplete="off" spellcheck="false"
      aria-label={labels.name} placeholder={labels.name} bind:this={search} bind:value={query}
      aria-controls={id + "-list"} aria-expanded="true" aria-autocomplete="list"
      aria-activedescendant={active >= first && active < first + visible.length ? id + "-" + active : undefined} />
    <div id={id + "-list"} role="listbox" tabindex="-1" onkeydown={navigate} aria-label={labels.font} class="list" style:max-height={height + "px"} bind:this={list}
      onscroll={e => scroll = e.currentTarget.scrollTop}>
      <div style:height={matches.length * row + "px"} style:padding-top={first * row + "px"}>
        {#each visible as option, i (option.value)}
          {@const index = first + i}
          <button type="button" role="option" tabindex="-1" id={id + "-" + index} value={option.value}
            style:height={row + "px"} class:active={active === index}
            aria-selected={option.value === current} aria-posinset={index + 1} aria-setsize={matches.length}
            title={display(option)} onmousedown={e => e.preventDefault()} onclick={() => choose(option)}>
            <span class="name">{display(option)}</span>
            <span class="sample" aria-hidden="true" style:font-family={fabricFontFamilyCss(option.value)}>Aa 123</span>
            <span aria-hidden="true">{option.value === current ? "✓" : ""}</span>
          </button>
        {/each}
      </div>
      {#if !matches.length}<div class="empty">{labels.noResults}</div>{/if}
    </div>
    {#if supported}
      <button type="button" class="read" aria-disabled={catalog.status === "loading"}
        onclick={() => catalog.refresh()}>{labels.read}</button>
    {/if}
    {#if message}<span role="status">{message}</span>{/if}
  </div>
{/if}

<style>
  button { cursor: pointer; font: inherit; }
  .font-trigger {
    width: 100%; height: 32px; padding: 0 24px 0 8px; text-align: left;
    font: 500 13px/16px var(--font-ui); color: var(--i7-text);
    background: var(--i7-white) url("../assets/chevron-down.svg") no-repeat right 4px center;
    border: 1px solid var(--i7-input-border); border-radius: var(--i7-radius-field);
  }
  .font-trigger, .name, .sample { overflow: hidden; white-space: nowrap; text-overflow: ellipsis; }
  .font-trigger:hover { border-color: var(--i7-border-hover); }
  .font-trigger:disabled { cursor: default; color: var(--i7-text-disabled); }
  button:focus-visible, .font-trigger[aria-expanded=true] { outline: 2px solid var(--i7-focus); outline-offset: -2px; }
  .font-tools {
    position: fixed; inset: auto; z-index: 101; margin: 0; padding: 7px;
    display: flex; flex-direction: column; gap: 6px;
    border: 1px solid var(--i7-menu-border); border-radius: var(--i7-radius-menu);
    background: var(--i7-dialog); box-shadow: var(--shadow-lg);
    color: var(--i7-text-2); font: 12px/1.4 var(--font-ui);
  }
  input, .read { flex: none; min-height: 30px; padding: 4px 8px; font: inherit; border: 1px solid var(--i7-input-border); }
  .list { overflow-anchor: none; min-height: 34px; overflow-y: auto; overscroll-behavior: contain; }
  [role=option] {
    width: 100%; display: grid; align-items: center; grid-template-columns: minmax(0, 1fr) 78px 14px;
    gap: 6px; padding: 0 8px; border: 0; border-radius: var(--i7-radius-control);
    background: transparent; color: inherit; text-align: left;
  }
  .sample { font-size: 16px; line-height: 28px; }
  [role=option]:hover { background: var(--i7-hover); color: var(--i7-text); }
  [aria-selected=true] { background: var(--i7-open-bg); color: var(--i7-selected-text); }
  .active { outline: 1px solid var(--i7-focus); outline-offset: -1px; }
  .empty { text-align: center; line-height: 34px; }
  [role=status] { padding: 0 3px; }
</style>
