<script lang="ts">
  import { tick } from "svelte";
  import ControlIcon from "./ControlIcon.svelte";
  import type { LabelFlipText } from "$/locale/label_flip";

  let { labels, always = $bindable(), disabled }: {
    labels: LabelFlipText; always: boolean; disabled: boolean;
  } = $props();
  let open = $state(false);
  let menu = $state<HTMLDivElement>();
  // On wrap the launcher can be at the left of the next row.
  function fitMenu() {
    if (!menu) return;
    const right = root.getBoundingClientRect().right;
    menu.style.right = Math.min(0, right - menu.offsetWidth - 6) + "px";
  }
  let launcher: HTMLButtonElement;
  let root: HTMLDivElement;
  const focus = (value: boolean) => root.querySelector<HTMLButtonElement>('[data-always="' + value + '"]')?.focus();

  function close() {
    open = false;
    launcher.focus();
  }
  async function toggle() {
    if (open) return close();
    open = true;
    await tick();
    fitMenu();
    focus(always);
  }
  function key(event: KeyboardEvent) {
    if (!open) return;
    event.stopPropagation();
    if (event.key === "Tab") { open = false; return; }
    event.preventDefault();
    if (event.key === "Escape") close();
    if (event.key === "ArrowDown" || event.key === "ArrowUp")
      focus((event.target as HTMLElement).closest("button")?.dataset.always !== "true");
    if (event.key === "Enter" || event.key === " ") (event.target as HTMLButtonElement).click();
  }
  $effect(() => { if (disabled) open = false; });
  function outside(event: Event) {
    if (open && !root.contains(event.target as Node)) open = false;
  }
</script>

<svelte:window onresize={fitMenu} onpointerdown={outside} onfocusin={outside} />
<div class="options" bind:this={root} role="group">
  <button class="launcher" onkeydown={key} bind:this={launcher} {disabled} aria-haspopup="menu" aria-expanded={open}
    aria-label={labels.options} title={labels.options} onclick={toggle}><ControlIcon name="up" size={16} /></button>
  {#if open}
    <div role="menu" bind:this={menu} aria-label={labels.options}>
      {#each [false, true] as value}
        <button role="menuitemradio" onkeydown={key} data-always={value} aria-checked={always === value}
          onclick={() => { always = value; close(); }}>
          <span>{#if always === value}<ControlIcon name="check" size={16} />{/if}</span>
          {value ? labels.always : labels.ask}
        </button>
      {/each}
    </div>
  {/if}
</div>

<style>
  .options { position: relative; display: flex; overflow: visible; }
  button {
    display: flex; align-items: center; gap: 6px; border: none; background: transparent; color: var(--i7-text);
    padding: 8px; font: 600 12px var(--font-ui); cursor: pointer; text-align: start;
  }
  .launcher {
    padding: 0 5px; border-left: 1px solid var(--i7-divider);
    border-radius: 0 calc(var(--i7-radius-shell) - 1px) calc(var(--i7-radius-shell) - 1px) 0;
  }
  button:hover:enabled { background: var(--i7-hover); color: var(--i7-text); }
  .launcher[aria-expanded="true"], .launcher[aria-expanded="true"]:hover:enabled {
    background: var(--i7-open-bg); color: var(--i7-selected-text);
  }
  button:focus-visible { outline: 2px solid var(--i7-focus); outline-offset: -2px; }
  button:disabled { color: var(--i7-text-disabled); cursor: default; }
  [role="menu"] {
    position: absolute; z-index: 10; right: 0; bottom: calc(100% + 5px);
    width: max-content; max-width: min(185px, 70vw);
    background: var(--i7-dialog);
    padding: 4px; border: 1px solid var(--i7-menu-border);
    border-radius: var(--i7-radius-menu);
    color: var(--i7-text-2);
    box-shadow: var(--i7-shell-shadow);
    overflow: visible;
  }
  @supports ((backdrop-filter: blur(1px)) or (-webkit-backdrop-filter: blur(1px))) {
    [role="menu"] {
      background: var(--i7-menu-bg);
      -webkit-backdrop-filter: var(--i7-glass);
      backdrop-filter: var(--i7-glass);
    }
  }
  [role="menuitemradio"] {
    width: 100%; border-radius: var(--i7-radius-control);
    color: var(--i7-text-2);
  }
  [role="menuitemradio"]:not([aria-checked="true"]):hover:enabled {
    background: var(--i7-hover); color: var(--i7-text);
  }
  [role="menuitemradio"][aria-checked="true"],
  [role="menuitemradio"][aria-checked="true"]:hover:enabled {
    background: var(--i7-open-bg);
    color: var(--i7-selected-text);
    box-shadow: inset 0 0 0 1px var(--i7-selected-border);
  }
  span { flex: none; width: 16px; color: var(--i7-selected-text); }
  @media (max-width: 540px) { [role="menu"] { max-width: min(160px, 70vw); } }
</style>
