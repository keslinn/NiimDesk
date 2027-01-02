<script lang="ts">
  import { on } from "svelte/events";
  import ControlIcon from "./ControlIcon.svelte";
  import { languageNames, interfaceLanguageText, type InterfaceLocale } from "$/locale/interface_language";

  let { locale, choose, blocked, moreOpen = false, onOpen }: {
    locale: InterfaceLocale;
    choose: (lang: InterfaceLocale) => void;
    blocked: boolean;
    moreOpen?: boolean;
    onOpen?: () => void;
  } = $props();
  const label = $derived(interfaceLanguageText[locale].label);
  const choices: InterfaceLocale[] = ["zh_cn", "en"];
  let trigger: HTMLButtonElement;
  let expanded = $state(false);
  $effect(() => { if (blocked || moreOpen) expanded = false; });

  function open() {
    onOpen?.();
    expanded = true;
  }

  function toggle() {
    if (expanded) {
      expanded = false;
      return;
    }
    open();
  }

  function close() {
    expanded = false;
    trigger.focus({ preventScroll: true });
  }

  function place(menu: HTMLDivElement) {
    const rect = trigger.getBoundingClientRect();
    const width = rect.width;
    menu.style.width = width + "px";
    const menuHeight = menu.offsetHeight;
    const left = Math.max(6, Math.min(rect.left, window.innerWidth - width - 6));
    const top = Math.max(6, Math.min(rect.bottom + 4, window.innerHeight - menuHeight - 6));
    menu.style.left = left + "px";
    menu.style.top = top + "px";
  }

  function mount(menu: HTMLDivElement) {
    place(menu);
    const current = menu.querySelector<HTMLElement>('[role="menuitemradio"][aria-checked="true"]');
    (current ?? menu.querySelector<HTMLElement>('[role="menuitemradio"]'))?.focus({ preventScroll: true });
    const reposition = () => place(menu);
    const dismiss = (event: Event) => {
      if (event.target instanceof Node && !menu.contains(event.target) && !trigger.contains(event.target)) {
        expanded = false;
        if (event.type !== "pointerdown") return;
        const restore = () => {
          if (document.activeElement === document.body && trigger.isConnected) trigger.focus({ preventScroll: true });
        };
        // Wait for the browser's mousedown focus change before restoring focus,
        // so an outside click on another control keeps focus there (D062).
        window.setTimeout(restore, 0);
      }
    };
    const off = [
      on(document, "pointerdown", dismiss, { capture: true }),
      on(document, "focusin", dismiss),
      on(window, "resize", reposition),
      on(document, "scroll", reposition, { capture: true }),
    ];
    const observer = typeof ResizeObserver !== "undefined" ? new ResizeObserver(reposition) : null;
    observer?.observe(trigger);
    observer?.observe(menu);
    if (trigger.parentElement) observer?.observe(trigger.parentElement);
    return () => {
      observer?.disconnect();
      off.forEach(remove => remove());
    };
  }

  function menuKeys(e: KeyboardEvent & { currentTarget: HTMLDivElement }) {
    if (e.isComposing || e.keyCode === 229) return;
    if (e.key === "Tab") {
      close();
      return;
    }
    if (e.key === "Escape") {
      e.preventDefault(); e.stopPropagation();
      close();
      return;
    }
    if (!["Home","End","ArrowUp","ArrowDown"].includes(e.key)) return;
    e.preventDefault(); e.stopPropagation();
    const buttons = e.currentTarget.querySelectorAll("button");
    const next = e.key === "Home" ? 0 : e.key === "End" ? 1 : Number(document.activeElement === buttons[0]);
    buttons[next].focus({ preventScroll:true });
  }
</script>

<span class="locale-sep" aria-hidden="true"></span>
<button type="button" class="menu-btn locale-trigger" bind:this={trigger}
  aria-haspopup="menu" aria-expanded={expanded}
  aria-controls={expanded ? "topbar-locale-list" : undefined}
  aria-label={label + " · " + languageNames[locale]}
  onclick={toggle}
  onkeydown={e => {
    if (!e.isComposing && (e.key === "ArrowUp" || e.key === "ArrowDown")) {
      e.preventDefault();
      if (!expanded) open();
    }
  }}>
  <ControlIcon name="language" size={16} />
  <span>{languageNames[locale]}</span>
  <ControlIcon name="down" size={12} />
</button>
{#if expanded}
  <div class="language-menu locale-menu" id="topbar-locale-list" role="menu" aria-label={label}
    tabindex="-1" onkeydown={menuKeys} {@attach mount}>
    {#each choices as lang}
      <button type="button" role="menuitemradio" aria-checked={locale === lang} tabindex="-1"
        data-language-option={lang} lang={lang === "zh_cn" ? "zh-CN" : "en"}
        onclick={() => { choose(lang); close(); }}>{languageNames[lang]}</button>
    {/each}
  </div>
{/if}

<style>
  .locale-sep {
    flex: none;
    align-self: center;
    width: 1px;
    height: 22px;
    margin-inline: 6px;
    background: var(--i7-divider);
    pointer-events: none;
  }
  .locale-trigger {
    display: inline-flex;
    align-items: center;
    justify-content: center;
    flex: none;
    gap: 5px;
    width: 108px;
    min-width: 108px;
    box-sizing: border-box;
    padding: 5px 5px;
    border: 0;
    border-radius: 4px;
    background: transparent;
    color: var(--i7-text-2);
    font-family: var(--font-ui);
    font-size: 14px;
    font-weight: 500;
    line-height: 16px;
    white-space: nowrap;
    cursor: pointer;
  }
  .locale-trigger:hover { background: var(--i7-hover); color: var(--i7-text); }
  .locale-trigger[aria-expanded="true"] {
    color: var(--i7-selected-text);
    background: var(--i7-open-bg);
  }
  .locale-trigger:focus-visible { outline: 2px solid var(--i7-focus); outline-offset: -2px; }
  .language-menu {
    position: fixed;
    overflow: auto;
    z-index: 120;
    padding: 3px;
    max-height: calc(100dvh - 12px);
    display: grid;
    gap: 0;
    box-sizing: border-box;
  }
  :global(#app .topbar-menu > .language-menu.locale-menu) {
    border: 1px solid #afc1d7;
    border-radius: 8px;
    background: var(--i7-dialog);
    box-shadow: 0 1px 2px #2439570c, 0 5px 14px -6px #1b34501f;
  }
  .language-menu button {
    display: flex;
    align-items: center;
    justify-content: center;
    height: 32px;
    padding: 0;
    border: 0;
    border-radius: 6px;
    background: transparent;
    color: var(--i7-text);
    font: 500 12px/1 var(--font-ui);
    white-space: nowrap;
    cursor: pointer;
    letter-spacing: 0;
  }
  .language-menu button:hover { background: var(--i7-hover); color: var(--i7-text); }
  .language-menu button:focus-visible { outline: 2px solid var(--i7-focus); outline-offset: -2px; }
  :global(#app .topbar-menu > .language-menu.locale-menu button:enabled[aria-checked="true"]) {
    color: var(--i7-selected-text);
    background: var(--i7-open-bg);
    border-color: var(--i7-selected-border);
    font-weight: 600;
  }
</style>
