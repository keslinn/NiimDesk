<script lang="ts">
  import { tick } from "svelte";
  import AlignmentActions from "./AlignmentActions.svelte";
  import type { CustomCanvas } from "$/fabric-object/custom_canvas";
  import ControlIcon from "./ControlIcon.svelte";
  import type { TopbarLabels } from "$/locale/topbar";
  import type { CanvasMenuLabels } from "$/locale/canvas_menu";
  import type { PropsPanelText } from "$/locale/props_panel";
  import type { LayersText } from "$/locale/layers";
  import type { SelectionAlignment, SelectionDistribution, StackMove, SelectionTransform } from "$/utils/selection_utils";
  import { mountHeaderMenu } from "$/utils/header_menu";

  interface Props {
    top: TopbarLabels;
    layers: LayersText;
    pdfSelected: boolean;
    lockedMember: boolean;
    onStack: (move: StackMove) => void;
    onTransform: (action: SelectionTransform) => void;
    labels: PropsPanelText;
    menu: CanvasMenuLabels;
    inert: boolean;
    blocked: boolean;
    count: number;
    canGroup: boolean;
    canUngroup: boolean;
    canPasteInternal: boolean;
    pasteInternalLabel: string;
    undoDisabled: boolean;
    redoDisabled: boolean;
    undo: () => void;
    redo: () => void;
    onCut: () => void;
    onCopy: () => void;
    onPaste: () => void;
    onPasteInternal: () => void;
    onDuplicate: () => void;
    onDelete: () => void;
    onGroup: () => void;
    onUngroup: () => void;
    onLock: () => void;
    onUnlock?: () => void;
    alignmentOptions: () => {
      fold: ReturnType<CustomCanvas["getAlignmentFold"]>;
      gaps: Record<SelectionDistribution, boolean> | null;
    };
    onQuick: (direction: SelectionDistribution) => "moved" | "unchanged" | "overflow" | undefined;
    onGuide: CustomCanvas["setAlignmentGuide"];
    onAlign: (target: "objects" | "safe" | "fold", edge: SelectionAlignment) => void;
    onDistribute: (direction: SelectionDistribution) => void;
    trackMenuFocus: (element: HTMLElement) => () => void;
  }

  let {
    top, layers, pdfSelected, lockedMember, onStack, onTransform, labels, menu, inert, blocked, count, canGroup, canUngroup, canPasteInternal, pasteInternalLabel,
    undoDisabled, redoDisabled, undo, redo, onCut, onCopy, onPaste, onPasteInternal, onDuplicate,
    onDelete, onGroup, onUngroup, onLock, onUnlock, onAlign, onDistribute, alignmentOptions, onQuick, onGuide, trackMenuFocus,
  }: Props = $props();

  const tools = $derived([
    { key: "cut", run: onCut, label: menu.cut },
    { key: "copy", run: onCopy, label: menu.copy },
    { key: "paste", run: onPaste, label: menu.paste },
    { key: "duplicate", run: onDuplicate, label: menu.duplicate },
    { key: "delete", run: onDelete, label: labels.deleteObject },
  ] as const);
  const panels = $derived([
    { key: "arrange", label: labels.arrange },
    { key: "layer", label: labels.layer },
    { key: "rotate", label: top.rotate },
    { key: "mirror", label: top.mirror },
  ] as const);
  const stackActions = $derived([
    ["up", layers.moveForward], ["down", layers.moveBackward],
    ["front", count > 1 ? labels.bringSelectionToFront : labels.bringToFront],
    ["back", count > 1 ? labels.sendSelectionToBack : labels.sendToBack],
  ] as const);
  const turns = $derived([
    ["cw", top.clockwise], ["ccw", top.counterclockwise], ["half", top.halfTurn], ["reset", top.resetAngle],
  ] as const);
  const mirrors = $derived([["horizontal", top.horizontalMirror], ["vertical", top.verticalMirror]] as const);

  type Panel = typeof panels[number]["key"] | "more";
  let panel = $state<Panel | null>(null);
  let strip: HTMLElement;
  let startAtEnd = false;

  const trigger = () => strip.querySelector<HTMLButtonElement>(`[data-edit="${panel}"]`)!;
  function toggle(next: Panel, last = false) {
    startAtEnd = last;
    panel = panel === next ? null : next;
  }
  function attachMenu(el: HTMLElement) {
    return mountHeaderMenu(el, trigger(), () => { panel = null; }, "above", startAtEnd);
  }
  function close(run?: () => void) {
    if (!panel || blocked || inert) return;
    const button = trigger();
    panel = null;
    button.focus();
    run?.();
  }
  $effect(() => {
    if ((panel === "mirror" && pdfSelected) || (panel === "arrange" && lockedMember)) panel = null;
    if (inert || blocked || (panel === "more" ? !canPasteInternal : !count)) panel = null;
  });

  // Lock, cut and delete can disable the launcher itself. Keep the
  // keyboard in this row unless the next interaction has already taken focus.
  $effect.pre(() => {
    if (inert || blocked || count) return;
    const previous = document.activeElement;
    if (!(previous instanceof HTMLButtonElement) || !strip?.contains(previous)) return;
    void tick().then(() => {
      if (previous.disabled && (document.activeElement === previous || document.activeElement === document.body)) {
        strip?.querySelector<HTMLButtonElement>("button:not([disabled])")?.focus();
      }
    });
  });

  function openWithArrow(event: KeyboardEvent, next: Panel) {
    if (event.key !== "ArrowDown" && event.key !== "ArrowUp") return;
    event.preventDefault();
    event.stopPropagation();
    toggle(next, event.key === "ArrowUp");
  }

  function navigate(event: KeyboardEvent & { currentTarget: HTMLElement }) {
    event.stopPropagation();
    if (event.key === "Tab" || event.key === "Escape") {
      if (event.key === "Escape") event.preventDefault();
      close();
      return;
    }
    const items = [...event.currentTarget.querySelectorAll<HTMLButtonElement>("button:not([disabled])")];
    const index = items.findIndex(item => item === document.activeElement);
    const offsets: Record<string, number> = { ArrowRight: 1, ArrowLeft: -1, ArrowDown: 1, ArrowUp: -1 };
    if (event.key === "Home" || event.key === "End" || Object.hasOwn(offsets, event.key)) {
      event.preventDefault();
      const next = event.key === "Home" ? 0 : event.key === "End" ? -1 : index + offsets[event.key];
      items.at(next % items.length)?.focus();
    }
  }
</script>

<div class="edit-strip" bind:this={strip} {inert} role="group" aria-label={top.editToolbar} {@attach trackMenuFocus}>
  <div class="undo-cluster">
    <button class="icon-btn" title={top.undoTitle} disabled={undoDisabled} onclick={undo} aria-label={top.undo}>
      <ControlIcon name="undo" size={21} /><span class="caption">{top.undo}</span>
    </button>
    <button class="icon-btn" title={top.redoTitle} disabled={redoDisabled} onclick={redo} aria-label={top.redo}>
      <ControlIcon name="redo" size={21} /><span class="caption">{top.redo}</span>
    </button>
  </div>
  <span class="divider"></span>
  {#each tools as tool (tool.key)}
    <button class="icon-btn" data-edit={tool.key} title={tool.label + " (" + menu.shortcutKeys[tool.key] + ")"}
      aria-label={tool.label} disabled={blocked || (!count && tool.key !== "paste")} onclick={() => tool.run()}>
      <ControlIcon name={tool.key} size={20} /><span class="caption">{tool.key === "delete" ? menu.delete : tool.label}</span>
    </button>
  {/each}
  <span class="divider"></span>
  {#if pdfSelected}<span id="pdf-mirror-disabled" hidden>{labels.pdfMirrorDisabled}</span>{/if}
  {#each panels as item (item.key)}
    {#if item.key === "rotate"}<span class="divider"></span>{/if}
    {@const forbidMirror = item.key === "mirror" && pdfSelected}
    <button data-edit={item.key} title={forbidMirror ? labels.pdfMirrorDisabled : undefined}
      aria-describedby={forbidMirror ? "pdf-mirror-disabled" : undefined} aria-haspopup="menu" aria-expanded={panel === item.key}
      disabled={blocked || !count || forbidMirror || lockedMember}
      onkeydown={e => openWithArrow(e, item.key)} onclick={() => toggle(item.key)}>
      <ControlIcon name={item.key} size={20} /><span class="panel-name">{item.label}<ControlIcon name="down" size={14} /></span>
    </button>
  {/each}
  <span class="divider"></span>
  <button class="group-btn" data-edit={canUngroup ? "ungroup" : "group"}
    disabled={blocked || !(canGroup || canUngroup)}
    title={canUngroup ? menu.ungroupAria : menu.groupAria} aria-label={canUngroup ? labels.ungroup : labels.groupSelection}
    onclick={() => canUngroup ? onUngroup() : onGroup()}>
    <ControlIcon name={canUngroup ? "ungroup" : "group"} size={20} />{canUngroup ? menu.ungroup : menu.group}
  </button>
  <button data-edit="lock" disabled={blocked || (!count && !onUnlock)}
    title={onUnlock ? top.unlock : menu.lock} aria-label={onUnlock ? top.unlock : menu.lock} onclick={onUnlock ?? onLock}>
    <ControlIcon name={onUnlock ? "unlock" : "lock"} size={18} />{onUnlock ? top.unlock : top.lock}
  </button>
  <button class="icon-btn" data-edit="more" aria-haspopup="menu" aria-expanded={panel === "more"}
    title={top.objectMore} aria-label={top.objectMore} disabled={blocked || !canPasteInternal}
    onkeydown={e => openWithArrow(e, "more")} onclick={() => toggle("more")}>
    <ControlIcon name="more" size={22} /><span class="caption">{top.more}</span>
  </button>
</div>

{#if panel}
  <div class="edit-menu" class:compact={panel !== "arrange"} role="menu" tabindex="-1"
    aria-label={panels.find(item => item.key === panel)?.label ?? top.objectMore} onkeydown={navigate} {@attach attachMenu}>
    {#if panel === "arrange"}
      <AlignmentActions {labels} align={(scope, edge) => close(() => onAlign(scope, edge))}
        tools={{ ...alignmentOptions(), count, group: canUngroup, guide: onGuide,
          distribute: direction => close(() => onDistribute(direction)),
          quick: direction => {
            if (blocked || inert) return;
            const result = onQuick(direction);
            if (result !== "overflow") close();
            return result;
          },
        }} />
    {:else if panel === "layer"}
      {#each stackActions as [move, name]}
        <button role="menuitem" tabindex="-1" data-stack={move} aria-label={name}
          onclick={() => close(() => onStack(move))}>{name}</button>
      {/each}
    {:else if panel === "rotate" || panel === "mirror"}
      {#each panel === "rotate" ? turns : mirrors as [action, name]}
        <button role="menuitem" tabindex="-1" data-transform={action}
          onclick={() => close(() => onTransform(action))}>{name}</button>
      {/each}
    {:else}
      <button role="menuitem" tabindex="-1" data-edit="paste-internal" disabled={!canPasteInternal}
        onclick={() => close(onPasteInternal)}>{pasteInternalLabel}</button>
    {/if}
  </div>
{/if}

<style>
  .edit-strip, .undo-cluster {
    display: flex;
    align-items: center;
    gap: 6px;
  }

  .edit-strip {
    flex: none;
    padding: 4px 12px;
    height: 46px;
    background: var(--paper);
    border-bottom: 1px solid var(--ink);
    overflow-x: auto;
    scrollbar-width: thin;
  }

  .divider {
    flex: none;
    width: 1px;
    height: 22px;
    margin: 0 5px;
    background: var(--line-2);
  }

  button {
    display: inline-flex;
    align-items: center;
    justify-content: center;
    gap: 6px;
    flex: none;
    min-height: 32px;
    padding: 4px 8px;
    color: var(--ink);
    background: transparent;
    border: 1px solid transparent;
    border-radius: var(--r-s);
    font: 600 13px var(--font-ui);
    white-space: nowrap;
    cursor: pointer;
  }

  .caption { display: none; }
  .panel-name { display: inline-flex; align-items: center; gap: 3px; }
  .icon-btn { width: 34px; padding: 0; }
  button:hover:enabled, button[aria-expanded="true"] { background: var(--paper-2); border-color: var(--line-2); }
  button:disabled { opacity: 0.38; cursor: default; }
  button:focus-visible { outline: 2px solid var(--blue); outline-offset: -2px; }
  [data-edit="delete"]:enabled:hover { color: var(--red-2); }

  .edit-menu {
    position: fixed;
    z-index: 40;
    width: 254px;
    max-width: calc(100vw - 12px);
    max-height: calc(100dvh - 12px);
    overflow: auto;
    padding: 10px;
    background: var(--raised);
    border: 1px solid var(--ink);
    border-radius: var(--r-m);
    box-shadow: var(--shadow);
  }

  .compact { width: 202px; padding: 4px; }
  .compact button { width: 100%; justify-content: flex-start; border: 0; min-height: 38px; font-size: 13px; }

  @media (max-width: 768px) {
    .edit-strip { height: 48px; padding-inline: 6px; gap: 3px; }
    .caption { display: none; }
  .panel-name { display: inline-flex; align-items: center; gap: 3px; }
  .icon-btn { width: 36px; }
    button { min-height: 36px; }
    .divider { margin-inline: 3px; }
  }
</style>
