<script lang="ts">
  import { tick } from "svelte";
  import { mountHeaderMenu } from "$/utils/header_menu";
  import type { QuickPrintText } from "$/locale/quick_print";
  import ControlIcon from "./ControlIcon.svelte";
  import QuickPrint from "./QuickPrint.svelte";

  let { labels, batchEnabled, documentIdentity, inert, onQuickPrint, onOpenPrintDialog }: {
    labels: QuickPrintText;
    batchEnabled: boolean;
    documentIdentity?: number;
    inert: boolean;
    onQuickPrint: (opener: HTMLButtonElement) => Promise<void | "opened">;
    onOpenPrintDialog: (opener: HTMLButtonElement) => void;
  } = $props();

  let trigger: HTMLButtonElement;
  let menu: HTMLDivElement;
  let open = $state(false);
  let attention = $state("");
  const title = $derived(attention ? labels.quickPrint + " · " + attention : batchEnabled ? labels.batch : labels.quickPrint);

  function close(restore = false) {
    open = false;
    if (restore && !inert) trigger.focus({ preventScroll: true });
  }

  function focusAction() {
    (menu.querySelector<HTMLButtonElement>("button:enabled") ?? menu).focus({ preventScroll: true });
  }

  $effect(() => {
    if (!open) return;
    if (inert) return close();
    const release = mountHeaderMenu(menu, trigger, () => close(), true);
    if (!menu.contains(document.activeElement)) menu.focus({ preventScroll: true });
    return release;
  });

  // When a job disables its action or removes Cancel, keep Escape and
  // keyboard navigation inside the popup without activating another job.
  async function checkFocus() {
    await tick();
    if (open && !inert && document.activeElement === document.body) menu.focus({ preventScroll: true });
  }

  function keys(event: KeyboardEvent) {
    event.stopPropagation();
    if (event.key === "Escape" || event.key === "Tab") {
      event.preventDefault();
      close(true);
    } else if (["ArrowDown", "ArrowUp", "Home", "End"].includes(event.key)) {
      event.preventDefault();
      focusAction();
    } else if (event.repeat && event.key === "Enter") {
      event.preventDefault();
    }
  }
</script>

<button class="quick-trigger" bind:this={trigger} type="button" aria-haspopup="menu"
  aria-expanded={open} {title} aria-label={title} class:attention={!!attention}
  onclick={() => open = !open}
  onkeydown={event => {
    if (event.key === "ArrowDown" || event.key === "ArrowUp") {
      event.preventDefault();
      event.stopPropagation();
      open = true;
    } else if (event.key === "Enter" && event.repeat) event.preventDefault();
  }}>
  <ControlIcon name="down" size={16} />
</button>
<div class="quick-menu" bind:this={menu} hidden={!open} role={open ? "menu" : undefined}
  tabindex="-1" aria-label={labels.quickPrint} onkeydown={keys} onfocusout={checkFocus}>
  <QuickPrint {labels} {batchEnabled} {documentIdentity} menu={open} onStatus={message => attention = message}
    onQuickPrint={() => onQuickPrint(trigger)}
    onOpenPrintDialog={() => { close(); onOpenPrintDialog(trigger); }} />
</div>

<style>
  .quick-trigger {
    position: relative;
    display: grid;
    place-items: center;
    padding: 0;
    color: var(--i7-white);
    background: var(--i7-primary);
    border: 1.5px solid var(--i7-selected-text);
    border-left: 1px solid var(--i7-selected-text);
    border-radius: 0 var(--r-s) var(--r-s) 0;
    cursor: pointer;
  }
  .quick-trigger:hover, .quick-trigger[aria-expanded="true"] { background: var(--i7-primary-hover); }
  .attention::after {
    content: "";
    position: absolute;
    top: 3px;
    right: 3px;
    width: 7px;
    height: 7px;
    border-radius: 50%;
    background: var(--i7-white);
  }
  .quick-menu {
    position: fixed;
    z-index: 42;
    width: min(280px, 100vw - 12px);
    max-height: calc(100vh - 12px);
    overflow: auto;
    overflow-wrap: anywhere;
    white-space: normal;
    padding: 8px;
    border: 1px solid var(--ink);
    background: var(--i7-white);
    border-radius: var(--r-m);
    box-shadow: var(--shadow);
  }
  .quick-menu:focus-visible { outline-offset: -2px; }
  .quick-menu:focus-visible, button:focus-visible { outline: 2px solid var(--i7-focus); }
</style>
