<script lang="ts">
  import type { BrowserWarningLabels } from "$/locale/browser_warning";
  import type { CanvasReadStatus } from "$/utils/browser_check";

  interface Props {
    noTransport: boolean;
    /** No transport and a browser-reported insecure context. */
    insecureContext: boolean;
    /** The page runs in a native Capacitor host, so the missing-transport
     *  cause is the app's native plugin, not the browser or the address. */
    nativeHost: boolean;
    canvasRead: CanvasReadStatus;
    labels: BrowserWarningLabels;
    lang: string;
    storageWarning?: string | null;
    storageWarningLang?: string;
    storageWarningDismissLabel?: string;
    storageWarningDismissText?: string;
  }

  let {
    noTransport,
    insecureContext,
    nativeHost,
    canvasRead,
    labels,
    lang,
    storageWarning = null,
    storageWarningLang,
    storageWarningDismissLabel,
    storageWarningDismissText,
  }: Props = $props();

  // The notices are independent: dismissing one keeps the others visible.
  let transportDismissed = $state(false);
  let canvasDismissed = $state(false);
  let storageDismissed = $state(false);

  const transportText = $derived(
    insecureContext ? labels.insecureContext : nativeHost ? labels.nativeNoTransport : labels.noTransport,
  );
  const transportDismissLabel = $derived(
    insecureContext
      ? labels.dismissInsecureContext
      : nativeHost
        ? labels.dismissNativeNoTransport
        : labels.dismissNoTransport,
  );
</script>

{#if noTransport && !transportDismissed}
  <div class="browser-warning" role="status" lang={lang}>
    {#if insecureContext}
      <div class="address-notice">
        <span>{transportText}</span>
        <details>
          <summary>{labels.keepLabel}</summary>
          <ol>
            {#each labels.transferSteps as step}
              <li>{step}</li>
            {/each}
          </ol>
          <p>{labels.paperScope}</p>
        </details>
      </div>
    {:else}
      <span>{transportText}</span>
    {/if}
    <button
      type="button"
      class="browser-warning-dismiss"
      aria-label={transportDismissLabel}
      onclick={() => (transportDismissed = true)}
    >{labels.dismiss}</button>
  </div>
{/if}

{#if storageWarning && !storageDismissed}
  <div class="storage-degradation" role="status" lang={storageWarningLang ?? lang}>
    <span>{storageWarning}</span>
    <button
      type="button"
      class="storage-degradation-dismiss"
      aria-label={storageWarningDismissLabel ?? labels.dismiss}
      onclick={() => (storageDismissed = true)}
    >{storageWarningDismissText ?? labels.dismiss}</button>
  </div>
{/if}

{#if canvasRead !== "ok" && !canvasDismissed}
  <div class="browser-warning" role="status" lang={lang}>
    <span>{canvasRead === "modified" ? labels.canvasModified : labels.canvasBlocked}</span>
    <button
      type="button"
      class="browser-warning-dismiss"
      aria-label={canvasRead === "modified" ? labels.dismissCanvasModified : labels.dismissCanvasBlocked}
      onclick={() => (canvasDismissed = true)}
    >{labels.dismiss}</button>
  </div>
{/if}

<style>
  .browser-warning,
  .storage-degradation {
    display: flex;
    align-items: flex-start;
    gap: 10px;
    flex: none;
    padding: 7px 16px;
    border-bottom: 1px solid var(--line-2);
    border-left: 3px solid var(--amber);
    background: var(--paper-2);
    color: var(--ink-2);
    font-size: 11.5px;
    line-height: 1.4;
  }

  .browser-warning span,
  .address-notice,
  .storage-degradation span {
    flex: 1;
    min-width: 0;
    overflow-wrap: anywhere;
  }

  .address-notice { font-size: 12px; line-height: 1.5; }
  summary {
    position: sticky;
    top: 0;
    background: var(--i7-warning-bg);
    padding: 3px 0;
    cursor: pointer;
    font-weight: 600;
    color: var(--i7-selected-text);
  }
  summary:hover { text-decoration: underline; }
  summary:focus-visible {
    outline: 2px solid var(--i7-focus);
    outline-offset: -2px;
  }
  details {
    /* Keep room for the editing controls and a concurrent storage warning. */
    max-height: clamp(60px, 100dvh - 364px, 24dvh + 24px);
    max-width: 76em;
    overflow-y: auto;
    scroll-padding-top: 24px;
    overscroll-behavior: contain;
    scrollbar-width: thin;
  }
  ol { margin: 2px 0; padding-inline-start: 1.7em; }
  li + li { margin-top: 4px; }
  details p { margin: 5px 0 2px; }

  .browser-warning-dismiss,
  .storage-degradation-dismiss {
    flex: none;
    margin-top: 1px;
    border: 1px solid var(--line-2);
    background: var(--paper);
    color: var(--ink-2);
    border-radius: 3px;
    padding: 3px 8px;
    font-family: var(--font-mono);
    font-size: 10px;
    cursor: pointer;
  }

  .browser-warning-dismiss:hover,
  .storage-degradation-dismiss:hover {
    color: var(--ink);
  }

  .browser-warning-dismiss:focus-visible,
  .storage-degradation-dismiss:focus-visible {
    outline: 2px solid var(--blue);
    outline-offset: 1px;
  }

  @media (max-width: 480px) {
    .browser-warning,
    .storage-degradation {
      padding-inline: 10px;
    }
  }
</style>
