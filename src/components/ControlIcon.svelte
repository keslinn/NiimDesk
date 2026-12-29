<script lang="ts">
  import { controlIcons, type ControlIconName, type IconShape } from "$/icons/hugeicons";

  let { name, size = 18 }: { name: ControlIconName; size?: number } = $props();
  const shapes: IconShape[] = $derived(controlIcons[name]);
</script>

<svg data-hugeicon={name} width={size} height={size} viewBox="0 0 24 24"
  fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round"
  stroke-linejoin="round" aria-hidden="true" focusable="false">
  {#each shapes as shape}
    {#if "d" in shape}
      <path {...shape} />
    {:else if "r" in shape}
      <circle {...shape} />
    {:else}
      <ellipse {...shape} />
    {/if}
  {/each}
</svg>

<style>
  svg {
    display: block;
    flex: none;
    pointer-events: none;
  }
</style>
