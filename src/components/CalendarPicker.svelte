<script lang="ts">
  import { onDestroy } from "svelte";
  import { calendarText } from "$/locale/calendar";
  import type { InterfaceLocale } from "$/locale/interface_language";
  import { localCalendarTime } from "$/utils/calendar_fields";
  import { wrapDialogTab } from "$/utils/device_focus";
  import ControlIcon from "./ControlIcon.svelte";

  let { id, kind, locale, value, onApply, onOpenChange }: {
    id: string;
    kind: "date" | "time";
    locale: InterfaceLocale;
    value: string;
    onApply: (value: string) => void;
    onOpenChange?: (open: boolean) => void;
  } = $props();

  const labels = $derived(calendarText[locale]);
  let trigger: HTMLButtonElement;
  let dialog: HTMLDialogElement;
  let input: HTMLInputElement;
  const normalized = (v: string) => kind === "time" && v?.length === 5 ? v + ":00" : v;

  function open() {
    input.value = normalized(value);
    dialog.showModal();
    onOpenChange?.(true);
    input.focus();
  }

  function close() {
    dialog.close();
    onOpenChange?.(false);
    trigger.focus();
  }

  function apply() {
    if (!input.reportValidity()) return;
    const next = normalized(input.value);
    close();
    if (next !== normalized(value)) onApply(next);
  }

  function keys(event: KeyboardEvent) {
    event.stopPropagation();
    if (event.isComposing) return;
    if (event.key === "Tab") wrapDialogTab(dialog, event);
    if (event.key === "Enter" && event.target === input) {
      event.preventDefault();
      if (!event.repeat) apply();
    }
  }
  onDestroy(() => { if (dialog?.open) onOpenChange?.(false); });
</script>

<div class="calendar-picker">
  <label for={id}>{labels[kind]}</label>
  <button type="button" {id} bind:this={trigger} aria-haspopup="dialog" onclick={open}>
    {value || "—"}<ControlIcon name="down" size={12} />
  </button>
  <dialog bind:this={dialog} aria-labelledby={id + "-title"} onkeydown={keys}
    oncancel={event => { event.preventDefault(); close(); }}>
    <label id={id + "-title"} for={id + "-draft"}>{labels[kind]}</label>
    <input id={id + "-draft"} bind:this={input} required type={kind}
      min={kind === "date" ? "0001-01-01" : undefined} max={kind === "date" ? "9999-12-31" : undefined}
      step={1} />
    <div class="actions">
      <button type="button" id={id + "-now"} onclick={() => input.value = localCalendarTime()[kind]}>
        {kind === "date" ? labels.today : labels.now}
      </button>
      <button type="button" id={id + "-cancel"} onclick={close}>{labels.cancel}</button>
      <button type="button" id={id + "-apply"} class="submit" onclick={apply}>{labels.apply}</button>
    </div>
  </dialog>
</div>

<style>
  .calendar-picker { min-width: 0; }
  label { display: block; color: var(--ink-2); font: 550 12px/1.4 var(--font-ui); margin-bottom: 5px; }
  button, input {
    min-height: 32px;
    padding: 5px 9px;
    font: 550 13px var(--font-ui);
    color: var(--ink);
    border: 1px solid var(--line-2);
    border-radius: 5px;
    background: var(--paper);
  }
  button { cursor: pointer; }
  .calendar-picker > button {
    display: flex;
    align-items: center;
    justify-content: space-between;
    gap: 2px;
    width: 100%;
    font: 500 12px var(--font-mono);
    padding-inline: 7px;
  }
  button:hover { border-color: var(--ink-2); }
  button:focus-visible, input:focus-visible { outline: 2px solid var(--i7-focus); outline-offset: 1px; }
  dialog {
    width: min(270px, calc(100vw - 24px));
    margin: auto;
    padding: 16px;
    border-radius: 10px;
    border: 1px solid var(--line-2);
    box-shadow: var(--i7-shell-shadow);
    color: var(--ink);
    background: var(--raised);
  }
  dialog::backdrop { background: rgb(20 30 45 / 18%); }
  dialog label { font-size: 14px; margin-bottom: 10px; }
  input { box-sizing: border-box; width: 100%; font: 500 14px var(--font-mono); }
  .actions { display: flex; gap: 6px; margin-top: 14px; }
  .actions button:first-child { margin-right: auto; }
</style>
