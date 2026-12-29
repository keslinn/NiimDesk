<script lang="ts">
  import ControlIcon from "./ControlIcon.svelte";
  import { feedEdge } from "$/utils/label_geometry";
  import type { LabelProps } from "$/types";
  import type { LabelFlipText } from "$/locale/label_flip";

  let { label, labels }: { label: LabelProps; labels: LabelFlipText } = $props();
  const edge = $derived(feedEdge(label));
</script>

<div class="feed-direction" data-edge={edge} aria-live="polite">
  {labels.feed}
  <span role="img" aria-label={labels.edge[edge]} title={labels.edge[edge]}><ControlIcon name="feed" size={22} /></span>
</div>

<style>
  .feed-direction {
    display: flex;
    align-items: center;
    justify-content: center;
    gap: 6px;
    padding: 3px 0;
    color: var(--ink-2);
    font: 600 12px var(--font-ui);
  }
  span { color: var(--red); }
  [data-edge="left"] span { transform: rotate(90deg); }
  [data-edge="top"] span { transform: rotate(180deg); }
  [data-edge="right"] span { transform: rotate(270deg); }
</style>
