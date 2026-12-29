<script lang="ts">
  import ControlIcon from "./ControlIcon.svelte";
  import type { PropsPanelText } from "$/locale/props_panel";
  import type { AlignmentBounds, SelectionAlignment, SelectionDistribution } from "$/utils/selection_utils";
  import type { CustomCanvas } from "$/fabric-object/custom_canvas";

  type Scope = "objects" | "safe" | "fold";
  type Tools = {
    count: number;
    group: boolean;
    fold: ReturnType<CustomCanvas["getAlignmentFold"]>;
    gaps: Record<SelectionDistribution, boolean> | null;
    guide: (bounds?: AlignmentBounds) => void;
    distribute: (direction: SelectionDistribution) => void;
    quick: (direction: SelectionDistribution) => "overflow" | "unchanged" | "moved" | undefined;
  };

  let { labels, tools, align }: {
    labels: PropsPanelText;
    tools: Tools;
    align: (target: Scope, edge: SelectionAlignment) => void;
  } = $props();
  const id = $props.id();
  const text = $derived(labels.layout);
  const fold = $derived(tools.fold);
  const many = $derived(tools.count > 1);
  let entire = $state(false);
  let overflow = $state(false);
  const scope: Scope = $derived(many ? "objects" : fold && !entire ? "fold" : "safe");
  const edges = $derived([
    ["left", labels.align.left], ["center-h", labels.align.centerH], ["right", labels.align.right],
    ["top", labels.align.top], ["center-v", labels.align.centerV], ["bottom", labels.align.bottom],
  ] as const);
  const edgeIcons = ["arrange", "alignCenterH", "alignRight", "alignTop", "alignCenterV", "alignBottom"] as const;
  const directions = ["horizontal", "vertical"] as const;

  function action(name: string) {
    if (many) return labels.alignObjectsAction(name);
    if (scope === "fold") return text.fold + " · " + name;
    return tools.group ? text.group + " · " + name : labels.alignSafeAreaAction(name);
  }

  $effect(() => {
    const guide = tools.guide;
    if (!fold || fold.mixed || scope === "safe") return;
    guide(many ? fold.safe : fold.bounds);
    return () => guide();
  });
</script>

<div class="alignment">
  <h3>
    {many ? labels.alignObjects : tools.group ? text.group : labels.alignSafeArea}
    {#if fold && !fold.mixed && scope !== "safe"}
      <small>{text.segment(fold.index + 1, fold.count)}</small>
    {:else if many}
      <small>{labels.objectCount(tools.count)}</small>
    {/if}
  </h3>
  {#if fold && !many}
    <div class="range">
      {#each [false, true] as whole}
        <button type="button" role="menuitemradio" tabindex="-1" aria-checked={whole === entire}
          onclick={() => entire = whole}>{whole ? text.label : text.fold}</button>
      {/each}
    </div>
  {/if}
  <div class="edges">
    {#each edges as [key, name], i}
      {@const label = action(name)}
      {@const hint = many ? text.peerHints[i] : ""}
      <button type="button" role="menuitem" tabindex="-1" data-align={scope + "-" + key}
        aria-label={label} title={hint ? label + " · " + hint : label} onclick={() => align(scope, key)}>
        <ControlIcon name={edgeIcons[i]} size={22} />
      </button>
    {/each}
  </div>
  {#if tools.gaps}
    <h3>{labels.distribute}</h3>
    <div class="pair">
      {#each directions as direction}
        {@const h = direction === "horizontal"}
        {@const label = h ? labels.distributeHorizontalAction : labels.distributeVerticalAction}
        {@const disabled = !tools.gaps[direction]}
        {@const hint = disabled ? (h ? text.noHorizontal : text.noVertical) : text.gapHint}
        <span title={label + " · " + hint}>
          <span hidden id={id + "-gap-" + direction}>{hint}</span>
          <button type="button" role="menuitem" tabindex="-1" data-distribute={direction} {disabled}
            aria-label={label} aria-describedby={id + "-gap-" + direction} onclick={() => tools.distribute(direction)}>
            <ControlIcon name={h ? "gapH" : "gapV"} size={22} />
          </button>
        </span>
      {/each}
    </div>
  {/if}
  {#if many}
    <h3>{text.quick}</h3>
    <div class="pair">
      {#each directions as direction}
        {@const h = direction === "horizontal"}
        {@const hint = fold?.mixed ? text.mixed : h ? text.horizontalHint : text.verticalHint}
        <span title={text[direction] + " · " + hint}>
          <span hidden id={id + "-quick-" + direction}>{hint}</span>
          <button type="button" role="menuitem" tabindex="-1" data-quick={direction} disabled={fold?.mixed}
            aria-label={text[direction]} aria-describedby={id + "-quick-" + direction} onclick={() => overflow = tools.quick(direction) === "overflow"}>
            <ControlIcon name={h ? "quickRow" : "quickColumn"} size={22} />
          </button>
        </span>
      {/each}
    </div>
    {#if fold?.mixed || overflow}
      <p role="status" class:warning={overflow}>{fold?.mixed ? text.mixed : text.overflow}</p>
    {/if}
  {/if}
</div>

<style>
  h3 { display: flex; align-items: center; justify-content: space-between; gap: 4px;
    font: 600 13px var(--font-ui); color: var(--ink); margin: 0 2px 9px; }
  h3:not(:first-child) { margin-top: 13px; padding-top: 12px; border-top: 1px solid var(--line); }
  small, p { color: var(--ink-3); font: 12px/1.45 var(--font-ui); }
  p { margin: 9px 1px 0; }
  .warning { color: var(--red-2); }
  .edges, .pair, .range { display: grid; grid-template-columns: repeat(3, 1fr); gap: 5px; }
  .pair, .range { grid-template-columns: repeat(2, 1fr); }
  .range { margin-bottom: 10px; }
  button { display: flex; align-items: center; justify-content: center; width: 100%; min-height: 39px;
    padding: 4px; border: 1px solid var(--line); border-radius: var(--r-s); background: transparent;
    font: 600 12px var(--font-ui); color: var(--ink); cursor: pointer; }
  button:hover:enabled, button[aria-checked="true"] { background: var(--paper-2); border-color: var(--ink); }
  button:disabled { pointer-events: none; opacity: .36; }
  button:focus-visible { outline: 2px solid var(--blue); outline-offset: -2px; }
  .range button { min-height: 32px; }
</style>
