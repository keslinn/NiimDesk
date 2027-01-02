<script lang="ts">
  import ControlIcon from "./ControlIcon.svelte";
  import { toolRailText } from "$/locale/tool_rail";
  import { mountHeaderMenu } from "$/utils/header_menu";
  import { sequenceText } from "$/locale/sequence";
  import type { InterfaceLocale } from "$/locale/interface_language";
  import { dateTimeMenuLabels, type DateTimeMenuKind } from "$/utils/date_time_options";
  import { focusRoving, isPlainNavKey, stepWrappedIndex } from "$/utils/roving_nav";

  export type ToolKind = "date" | "time" | "datetime" | "text" | "sequence" | "icon" | "barcode" | "qrcode" | "aruco" | "rect" | "circle" | "line" | "table" | "image" | "pdf" | "pdf-pages" | "zpl";

  interface Props {
    barcodeTitle: string;
    qrTitle: string;
    arUcoTitle: string;
    iconTitle: string;
    pdfTitle: string;
    pdfPagesTitle: string;
    zplTitle: string;
    textTitle: string;
    rectTitle: string;
    circleTitle: string;
    lineTitle: string;
    tableTitle: string;
    imageTitle: string;
    languageLocale: InterfaceLocale;
    onAdd: (kind: ToolKind) => void;
  }

  let {
    barcodeTitle,
    onAdd,
    arUcoTitle,
    qrTitle,
    iconTitle,
    pdfTitle,
    pdfPagesTitle,
    zplTitle,
    textTitle,
    rectTitle,
    circleTitle,
    lineTitle,
    tableTitle,
    imageTitle,
    languageLocale,
  }: Props = $props();

  type Tool = { kind: ToolKind; title: string; caption?: string };
  type Category = { key: "shapes" | "pdf" | "more" | "time"; title: string; items: Tool[]; plain?: boolean };
  type TopToolKey = ToolKind | Category["key"];
  const labels = $derived(toolRailText[languageLocale]);
  const dateMenu = $derived(dateTimeMenuLabels(languageLocale));
  const tools: (Tool | Category)[] = $derived([
    { kind: "text", title: textTitle },
    { kind: "barcode", title: barcodeTitle },
    { kind: "qrcode", title: qrTitle },
    { kind: "line", title: lineTitle },
    { key: "shapes", title: labels.shapes, items: [
      { kind: "rect", title: rectTitle },
      { kind: "circle", title: circleTitle },
    ] },
    { kind: "icon", title: iconTitle },
    { key: "time", title: dateMenu.title, plain: true, items: dateMenu.items.map(item => ({ kind: item.key as DateTimeMenuKind, title: item.label })) },
    { kind: "sequence", title: sequenceText[languageLocale].title, caption: labels.serial },
    { kind: "table", title: tableTitle, caption: labels.table },
    { kind: "image", title: imageTitle },
    { key: "pdf", title: labels.pdf, items: [
      { kind: "pdf", title: pdfTitle },
      { kind: "pdf-pages", title: pdfPagesTitle },
    ] },
    { key: "more", title: labels.more, items: [
      { kind: "zpl", title: zplTitle },
      { kind: "aruco", title: arUcoTitle },
    ] },
  ]);

  let collapsed = $state(false);
  let category = $state<{ trigger: HTMLButtonElement; last: boolean }>();
  let currentToolKey = $state<TopToolKey>();
  const topToolKeys = $derived(tools.map(tool => "kind" in tool ? tool.kind : tool.key));
  const activeToolKey = $derived(
    currentToolKey !== undefined && topToolKeys.includes(currentToolKey) ? currentToolKey : topToolKeys[0],
  );
  const toggleTitle = $derived(collapsed ? labels.expand : labels.collapse);
  const closeCategory = (restore = false) => {
    const trigger = category?.trigger;
    category = undefined;
    // A resize can move the launcher out of the rail's visible area.
    if (restore) trigger?.focus();
  };

  $effect(() => {
    if (!category) return;
    const menu = category.trigger.nextElementSibling as HTMLElement;
    return mountHeaderMenu(menu, category.trigger, () => closeCategory(), "rail", category.last);
  });

  function rovingKeys(event: KeyboardEvent) {
    if (!isPlainNavKey(event)) return;
    const current = event.currentTarget as HTMLButtonElement;
    const container = current.closest(".tools");
    if (!container) return;
    const buttons = [...container.querySelectorAll<HTMLButtonElement>(":scope > button.tool")];
    const index = buttons.indexOf(current);
    if (index < 0) return;
    const axis = typeof window !== "undefined" && window.innerWidth <= 768 ? "horizontal" : "vertical";
    const next = stepWrappedIndex(index, event.key, axis, buttons.length);
    if (next === null) return;
    event.preventDefault();
    event.stopPropagation();
    if (category) closeCategory();
    const target = buttons[next];
    const key = (target.dataset.tool ?? target.dataset.category) as TopToolKey | undefined;
    if (key !== undefined) currentToolKey = key;
    focusRoving(target);
  }

  function menuKeys(event: KeyboardEvent & { currentTarget: HTMLDivElement }) {
    event.stopPropagation();
    if (event.key === "Escape" || event.key === "Tab") {
      event.preventDefault();
      closeCategory(true);
      return;
    }
    const buttons = [...event.currentTarget.querySelectorAll("button")];
    const index = buttons.indexOf(document.activeElement as HTMLButtonElement);
    const next = { ArrowDown: index + 1, ArrowUp: index - 1, Home: 0, End: -1 };
    if (!Object.hasOwn(next, event.key)) return;
    event.preventDefault();
    buttons[(next[event.key as keyof typeof next] + buttons.length) % buttons.length].focus();
  }

</script>

{#snippet toolButton(tool: Tool, inMenu = false, plain = false)}
  <button
    class="tool"
    type="button"
    role={inMenu ? "menuitem" : undefined}
    tabindex={inMenu ? -1 : activeToolKey === tool.kind ? 0 : -1}
    data-tool={tool.kind}
    title={tool.title}
    aria-label={tool.title}
    aria-haspopup={tool.kind === "pdf-pages" ? "dialog" : undefined}
    onfocus={inMenu ? undefined : () => { currentToolKey = tool.kind; }}
    onkeydown={inMenu ? undefined : rovingKeys}
    onclick={() => { closeCategory(true); onAdd(tool.kind); }}
  >
    {#if !plain}
      {#if tool.kind === "pdf-pages"}
        <span class="pdf-pages-icon" aria-hidden="true">
          <ControlIcon name={tool.kind} size={24} />
          <span class="pdf-pages-badge">2</span>
        </span>
      {:else if tool.kind === "date" || tool.kind === "time" || tool.kind === "datetime"}
        <ControlIcon name="time" size={24} />
      {:else}
        <ControlIcon name={tool.kind} size={tool.kind === "aruco" ? 20 : 24} />
      {/if}
    {/if}
    {#if inMenu || !collapsed}<span>{tool.caption ?? tool.title}</span>{/if}
  </button>
{/snippet}

<div class="rail" class:collapsed>
  <div class="rail-head">
    {#if !collapsed}<strong>{labels.elements}</strong>{/if}
    <button type="button" class="tool toggle" title={toggleTitle} aria-label={toggleTitle}
      aria-expanded={!collapsed} onclick={() => { closeCategory(); collapsed = !collapsed; }}>
      <ControlIcon name={collapsed ? "expand" : "collapse"} size={22} />
    </button>
  </div>
  <div class="tools">
    {#each tools as tool ("kind" in tool ? tool.kind : tool.key)}
      {#if "kind" in tool}
        {@render toolButton(tool)}
      {:else}
        {@const opened = category?.trigger.dataset.category === tool.key}
        <button type="button" class="tool category" data-category={tool.key} aria-haspopup="menu"
          aria-expanded={opened} aria-label={tool.title} title={tool.title}
          tabindex={activeToolKey === tool.key ? 0 : -1}
          onfocus={() => { currentToolKey = tool.key; }}
          onkeydown={rovingKeys}
          onclick={event => { category = opened ? undefined : { trigger: event.currentTarget, last: false }; }}>
          <ControlIcon name={tool.key} size={24} />
          {#if !collapsed}
            {#if tool.key === "time"}
              <span class="category-label"><span class="category-title">{tool.title}</span><ControlIcon name="down" size={12} /></span>
            {:else}
              <span class="category-label">{tool.title}<ControlIcon name="down" size={12} /></span>
            {/if}
          {/if}
        </button>
        <div class="tool-menu" hidden={!opened} role={opened ? "menu" : undefined}
          aria-label={tool.title} tabindex="-1" onkeydown={menuKeys}>
          {#each tool.items as item (item.kind)}
            {@render toolButton(item, true, tool.plain)}
          {/each}
        </div>
      {/if}
    {/each}
  </div>

</div>

<style>
  .rail {
    width: 144px;
    flex: none;
    background: var(--paper);
    border-right: 1.5px solid var(--ink);
    display: flex;
    flex-direction: column;
    align-items: center;
    padding: 10px 0;
    gap: 6px;
    overflow-y: auto;
    overflow-x: hidden;
    scrollbar-width: thin;
  }

  .rail-head {
    display: flex;
    flex: none;
    align-items: center;
    justify-content: space-between;
    width: 100%;
    padding: 0 8px 6px 16px;
    border-bottom: 1px solid var(--line-2);
    font: 15px var(--font-ui);
  }
  .collapsed .rail-head { justify-content: center; padding-inline: 0; }
  .tools {
    display: grid;
    flex: none;
    width: 100%;
    padding: 0 5px;
    grid-template-columns: repeat(2, minmax(0, 1fr));
    gap: 4px;
  }
  .tools > .tool {
    position: relative;
    width: 100%;
    height: clamp(58px, 8vh, 76px);
    flex-direction: column;
    gap: 4px;
    font: 12px var(--font-ui);
    color: var(--ink);
  }
  .category-label { display: flex; align-items: center; gap: 2px; white-space: nowrap; }
  .category[aria-expanded="true"] { background: var(--paper-2); border-color: var(--line-2); }
  .collapsed .tools { grid-template-columns: 1fr; }
  .collapsed .tools > .tool { height: 40px; }
  @media (min-width: 769px) {
    .rail.collapsed { width: 52px; }
  }
  .tool-menu {
    position: fixed;
    z-index: 76;
    padding: 5px;
    min-width: 156px;
    max-width: calc(100vw - 12px);
    max-height: calc(100vh - 12px);
    overflow: auto;
    border: 1.5px solid var(--ink);
    border-radius: 6px;
    background: var(--raised);
    box-shadow: var(--shadow-lg);
  }
  .tool-menu .tool {
    width: 100%;
    height: auto;
    min-height: 42px;
    justify-content: flex-start;
    gap: 10px;
    padding: 6px 10px;
    font: 13px var(--font-ui);
    text-align: left;
  }
  .tool:focus-visible { outline: 2px solid var(--blue); outline-offset: -2px; }
  .tool {
    width: 36px;
    height: 36px;
    padding: 0;
    border: 1.5px solid transparent;
    border-radius: 5px;
    background: transparent;
    color: var(--ink-2);
    display: flex;
    align-items: center;
    justify-content: center;
    cursor: pointer;
  }

  .pdf-pages-icon {
    position: relative;
    display: inline-flex;
    width: 24px;
    height: 24px;
  }

  .pdf-pages-badge {
    position: absolute;
    right: -3px;
    bottom: -3px;
    min-width: 13px;
    height: 13px;
    padding: 0 2px;
    border: 1px solid var(--paper);
    border-radius: 7px;
    background: var(--ink);
    color: var(--paper);
    font: 600 8px/11px var(--font-mono);
    text-align: center;
  }

  .tool:hover {
    background: var(--paper-2);
    border-color: var(--line-2);
  }

  .tool:active {
    background: var(--ink);
    color: var(--paper);
    border-color: var(--ink);
  }

  /* Mobile: horizontal toolbar docked at the bottom of the editor column. */
  @media (max-width: 768px) {
    .rail {
      order: 4;
      width: 100%;
      height: 52px;
      flex-direction: row;
      justify-content: safe center;
      padding: 0 10px;
      gap: 8px;
      border-right: 0;
      border-top: 1.5px solid var(--ink);
      overflow-x: auto;
      overflow-y: hidden;
    }

    .rail .rail-head { width: auto; padding: 0; border: 0; }
    .rail-head strong { display: none; }
    .tools { display: flex; width: auto; padding: 0; gap: 8px; }
    .tools > .tool { width: 64px; height: 46px; gap: 1px; }
    .collapsed .tools > .tool { width: 40px; }
    .tool {
      flex: none;
      width: 40px;
      height: 40px;
    }
  }
</style>
