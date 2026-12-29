<script lang="ts">
  import ControlIcon from "./ControlIcon.svelte";

  let { trigger, message, onDismiss }: { trigger: object; message: string; onDismiss: () => void } = $props();
  let timer: ReturnType<typeof setTimeout> | undefined;
  let remaining = 3000;
  let started = 0;
  let hovered = false;
  let banner: HTMLDivElement;

  function resume() {
    hovered = false;
    started = performance.now();
    timer = setTimeout(onDismiss, remaining);
  }

  // Track hover only while mounted. A message over a movable canvas object
  // must never intercept its controls or the end of a drag.
  function trackPointer(event: PointerEvent) {
    const rect = banner.getBoundingClientRect();
    const inside = event.clientX >= rect.left && event.clientX < rect.right &&
      event.clientY >= rect.top && event.clientY < rect.bottom;
    if (inside === hovered) return;
    if (!inside) return resume();
    hovered = true;
    clearTimeout(timer);
    remaining = Math.max(0, remaining - (performance.now() - started));
  }

  $effect(() => {
    void trigger;
    remaining = 3000;
    if (!hovered) resume();
    return () => clearTimeout(timer);
  });
</script>

<svelte:window onpointermove={trackPointer} onblur={() => { if (hovered) resume(); }} />

<div class="qr-notice" role="status" aria-atomic="true" bind:this={banner}>
  <ControlIcon name="about" size={17} />
  <span>{message}</span>
</div>

<style>
  .qr-notice {
    position: fixed;
    pointer-events: none;
    z-index: 30;
    left: 50%;
    transform: translateX(-50%);
    top: clamp(105px, 12vh, 120px);
    display: flex;
    align-items: center;
    gap: 7px;
    max-width: min(460px, 85vw);
    box-sizing: border-box;
    width: max-content;
    padding: 8px 12px;
    color: var(--i7-danger);
    background: var(--i7-danger-bg);
    border: 1px solid color-mix(in srgb, var(--i7-danger) 24%, var(--i7-danger-bg));
    border-radius: 9px;
    box-shadow: var(--i7-shell-shadow);
    font-size: 13px;
    line-height: 1.45;
    overflow-wrap: anywhere;
  }

  /* The desktop header uses two rows here. Leave the inspector clear. */
  @media (min-width: 769px) and (max-width: 1199px) {
    .qr-notice {
      top: 134px;
      max-width: clamp(160px, 100vw - 640px, 460px);
    }
  }

  /* On short screens the first header row has open space between the
     logo and printer. Keep the message clear of the rotation handle. */
  @media (min-width: 960px) and (max-width: 1199px) and (max-height: 640px) {
    .qr-notice {
      top: 28px;
      transform: translate(-50%, -50%);
      font-size: 12px;
      line-height: 1.3;
      padding: 5px 10px;
    }
  }
</style>
