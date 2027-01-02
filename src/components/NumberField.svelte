<script lang="ts">
  import { tick, type Snippet } from "svelte";
  import { numberSteps, type InterfaceLocale } from "$/locale/interface_language";
  import { stepButton } from "$/utils/hold_step";
  import { dispatchNumberStep, scrollPastNumber } from "$/utils/number_input";
  import ControlIcon from "./ControlIcon.svelte";

  let { children, locale, increment, exactPositiveInteger = false }: {
    children: Snippet;
    locale: InterfaceLocale;
    increment?: number;
    /** Unbounded decimal digits in a text input, with unit steps and a minimum of one. */
    exactPositiveInteger?: boolean;
  } = $props();

  const positiveInteger = /^0*[1-9]\d*$/;

  const adjust = (input: HTMLInputElement, direction: number, group?: symbol) => {
    if (input.disabled || input.readOnly) return false;
    // Keep keyboard edits in this field even when the step hits a limit.
    input.focus({ preventScroll: true });
    if (exactPositiveInteger) {
      // Do not round through valueAsNumber or turn an invalid draft into a valid step.
      if (!positiveInteger.test(input.value)) return false;
      const next = BigInt(input.value) + BigInt(direction);
      if (next < 1n) return false;
      input.value = next.toString();
      dispatchNumberStep(input, group);
      return direction > 0 || next > 1n;
    }
    const step = increment ?? (Number(input.step) || 1);
    const min = input.min ? Number(input.min) : -Infinity;
    const max = input.max ? Number(input.max) : Infinity;
    if (min > max) return false;
    const base = input.valueAsNumber;
    const start = Number.isFinite(base) ? base : Number(input.placeholder) || 0;
    // Keep the current fractional offset, e.g. X 16.1 + 0.5 = 16.6.
    const next = Math.min(max, Math.max(min, Number((start + direction * step).toFixed(10))));
    if (!Number.isFinite(next) || next === base) return false;
    input.value = String(next);
    dispatchNumberStep(input, group);
    // A keyed dimension can replace the input after either a click or a key.
    // Restore only a lost focus, never override a deliberate transfer.
    if (input.id) void tick().then(() => {
      if (!input.isConnected && document.activeElement === document.body) {
        document.getElementById(input.id)?.focus({ preventScroll: true });
      }
    });
    return direction > 0 ? next < max : next > min;
  };

  function setup(node: HTMLDivElement) {
    const input = node.querySelector("input")!;
    const decimal = input.step === "any" || !Number.isInteger(Number(input.step)) || !input.min;
    input.inputMode = !exactPositiveInteger && decimal ? "decimal" : "numeric";
    const syncInteger = () => {
      input.ariaValueNow = positiveInteger.test(input.value) ? input.value : null;
      input.ariaValueText = input.value;
    };
    if (exactPositiveInteger) {
      syncInteger();
      input.addEventListener("input", syncInteger);
    }
    const key = (event: KeyboardEvent) => {
      if (event.defaultPrevented || event.isComposing || event.keyCode === 229 ||
          event.ctrlKey || event.metaKey || event.altKey) return;
      if (event.key !== "ArrowUp" && event.key !== "ArrowDown") return;
      event.preventDefault();
      adjust(input, event.key === "ArrowUp" ? 1 : -1);
    };
    const detach = scrollPastNumber(input);
    input.addEventListener("keydown", key);
    return () => {
      detach();
      input.removeEventListener("input", syncInteger);
      input.removeEventListener("keydown", key);
    };
  }
</script>

<div class="number-field" {@attach setup}>
  {@render children()}
  <div class="arrows">
    {#each [1, -1] as direction}
      <button type="button" tabindex="-1"
        aria-label={direction > 0 ? numberSteps[locale].increase : numberSteps[locale].decrease}
        data-step={direction}
        {...stepButton((button, group) => adjust(button.closest(".number-field")!.querySelector("input")!, direction, group))}>
        <ControlIcon name={direction > 0 ? "up" : "down"} size={14} />
      </button>
    {/each}
  </div>
</div>

<style>
  .number-field { position: relative; min-width: 0; flex: 1; --arrow-width: 24px; }
  .number-field :global(input[type]) {
    display: block;
    box-sizing: border-box;
    padding-right: calc(var(--arrow-width) + 5px);
    appearance: textfield;
  }
  .number-field :global(input::-webkit-inner-spin-button),
  .number-field :global(input::-webkit-outer-spin-button) { appearance: none; margin: 0; }
  .arrows {
    position: absolute;
    inset: 1px 1px 1px auto;
    width: var(--arrow-width);
    display: grid;
    grid-template-rows: repeat(2, minmax(0, 1fr));
    border-left: 1px solid var(--i7-divider);
    border-radius: 0 6px 6px 0;
    overflow: hidden;
  }
  button {
    display: grid;
    place-content: center;
    border: 0;
    padding: 0;
    min-height: 0;
    background: transparent;
    color: var(--i7-text-2);
    cursor: pointer;
    touch-action: none;
    user-select: none;
    -webkit-touch-callout: none;
  }
  button + button { border-top: 1px solid var(--i7-divider); }
  button:hover { color: var(--i7-selected-text); background: var(--i7-hover); }
  button:active { color: var(--i7-selected-text); background: var(--i7-open-bg); }
  button:focus-visible { outline: 2px solid var(--i7-focus); outline-offset: -2px; }
  /* The slotted input owns the step guard. Reflect it on both adjacent arrows. */
  :global(input:is(:disabled, [readonly])) + .arrows button {
    color: var(--i7-text-disabled);
    background: transparent;
    cursor: default;
  }
  @media (pointer: coarse) {
    .number-field { --arrow-width: 30px; }
    .number-field :global(input[type]) { min-height: 42px; }
  }
</style>
