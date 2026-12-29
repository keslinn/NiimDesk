<script lang="ts">
  import { availableTransports, connectionType, selectConnectionType } from "$/printer";
  import type { TopbarLabels } from "$/locale/topbar";
  import { mountHeaderMenu } from "$/utils/header_menu";
  import ControlIcon from "./ControlIcon.svelte";

  let { labels, inert }: { labels: TopbarLabels; inert: boolean } = $props();
  const options = $derived([
    { id: "bluetooth", available: $availableTransports.webBluetooth, label: labels.bluetooth, title: labels.bluetoothTitle },
    { id: "serial", available: $availableTransports.webSerial, label: labels.serial, title: labels.serialTitle },
    { id: "capacitor-ble", available: $availableTransports.capacitorBle, label: labels.nativeBluetooth, title: labels.nativeBluetoothTitle },
  ] as const);
  let trigger: HTMLButtonElement;
  let menu: HTMLDivElement;
  let open = $state(false);
  let last = false;

  function close(restore = true) {
    open = false;
    if (restore && !inert) trigger.focus({ preventScroll: true });
  }
  $effect(() => {
    if (!open) return;
    if (inert) return close(false);
    return mountHeaderMenu(menu, trigger, () => close(false), true, last);
  });

  function keys(e: KeyboardEvent) {
    e.stopPropagation();
    if (e.key === "Tab" || e.key === "Escape") {
      if (e.key === "Escape") e.preventDefault();
      close();
      return;
    }
    const items = [...menu.querySelectorAll("button")];
    const i = items.indexOf(document.activeElement as HTMLButtonElement);
    if (["ArrowUp", "ArrowDown", "Home", "End"].includes(e.key)) {
      e.preventDefault();
      const index = e.key === "Home" ? 0 : e.key === "End" ? -1 : i + (e.key === "ArrowDown" ? 1 : -1);
      items.at(index % items.length)?.focus();
    } else if (e.repeat && e.key === "Enter") e.preventDefault();
  }
</script>

<button type="button" class="transport-trigger" disabled={inert} bind:this={trigger} aria-haspopup="menu"
  aria-label={labels.connectionType} title={labels.connectionType} aria-expanded={open}
  onclick={() => { last = false; open = !open; }}
  onkeydown={e => {
    if (e.key === "ArrowDown" || e.key === "ArrowUp") {
      e.preventDefault();
      e.stopPropagation();
      last = e.key === "ArrowUp";
      open = true;
    }
  }}>
  <ControlIcon name="down" size={14} />
</button>
<div class="transport-switch" bind:this={menu} hidden={!open} role="menu" tabindex="-1"
  aria-label={labels.connectionType} onkeydown={keys}>
  {#each options as option (option.id)}
    {#if option.available}
      <button type="button" role="menuitemradio" tabindex="-1" aria-checked={$connectionType === option.id}
        title={option.title} onclick={() => { if (selectConnectionType(option.id)) close(); }}>
        <span>{#if $connectionType === option.id}<ControlIcon name="check" size={16} />{/if}</span>
        {option.label}
      </button>
    {/if}
  {/each}
</div>

<style>
  button {
    display: flex;
    align-items: center;
    background: transparent;
    color: var(--i7-text);
    font: 600 13px var(--font-ui);
    border: 0;
    cursor: pointer;
  }
  button:focus-visible { outline: 2px solid var(--i7-focus); outline-offset: -2px; }
  button:hover { background: var(--i7-hover); }
  .transport-trigger {
    justify-content: center;
    padding: 0 1px 0 0; /* Balance the left divider. */
    border-radius: 0 8px 8px 0;
    border-left: 1px solid var(--i7-divider);
  }
  .transport-switch {
    position: fixed;
    z-index: 42;
    padding: 5px;
    min-width: 140px;
    max-height: calc(100dvh - 12px);
    overflow: auto;
    background: var(--i7-dialog);
    border: 1px solid var(--i7-menu-border);
    border-radius: 10px;
    box-shadow: var(--i7-shell-shadow);
  }
  .transport-switch button { width: 100%; gap: 7px; min-height: 34px; padding: 6px 10px; border-radius: 6px; }
  .transport-switch span { width: 16px; }
  button[aria-checked="true"], button[aria-expanded="true"] {
    background: var(--i7-open-bg); color: var(--i7-selected-text);
  }
</style>
