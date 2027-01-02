<script lang="ts">
  import {
    downloadFallbackMessage,
    webSaveFailedMessage,
    type ExportSubject,
  } from "$/locale/file_export";
  import type { InterfaceLocale } from "$/locale/interface_language";
  import { subscribeDownloadStarted, subscribeWebSaveFailed } from "$/utils/download_notice";

  let { locale }: { locale: InterfaceLocale } = $props();

  const DISMISS_MS = 8000;
  let active = $state<number | null>(null);
  let lateFailure = $state<{ sequence: number; subject: ExportSubject; detail: string } | null>(null);

  $effect(() => subscribeDownloadStarted((sequence) => {
    active = sequence;
  }));

  $effect(() => subscribeWebSaveFailed((sequence, notice) => {
    lateFailure = { sequence, subject: notice.subject, detail: notice.detail };
  }));

  $effect(() => {
    if (active === null) return;
    const current = active;
    const timer = setTimeout(() => {
      if (active === current) active = null;
    }, DISMISS_MS);
    return () => clearTimeout(timer);
  });

  $effect(() => {
    if (lateFailure === null) return;
    const current = lateFailure.sequence;
    const timer = setTimeout(() => {
      if (lateFailure?.sequence === current) lateFailure = null;
    }, DISMISS_MS);
    return () => clearTimeout(timer);
  });

  const message = $derived(downloadFallbackMessage(locale));
  const lateMessage = $derived(
    lateFailure ? webSaveFailedMessage(locale, lateFailure.subject, lateFailure.detail) : "",
  );
</script>

{#if active !== null || lateFailure !== null}
  <div class="download-notices">
    {#if lateFailure !== null}
      <div class="web-save-late-notice" role="alert" aria-live="assertive" aria-atomic="true"
        lang={locale === "en" ? "en" : "zh-CN"} data-web-save-late-notice>
        {lateMessage}
      </div>
    {/if}
    {#if active !== null}
      <div class="download-fallback-notice" role="status" aria-live="polite" aria-atomic="true"
        lang={locale === "en" ? "en" : "zh-CN"} data-download-fallback-notice>
        {message}
      </div>
    {/if}
  </div>
{/if}

<style>
  .download-notices {
    position: fixed;
    z-index: 70;
    left: 50%;
    bottom: 44px;
    transform: translateX(-50%);
    display: flex;
    flex-direction: column;
    align-items: center;
    gap: 8px;
    width: max-content;
    max-width: min(560px, calc(100vw - 32px));
    pointer-events: none;
  }

  /* On desktop the fallback notice sits above the edit toolbar like the
     saved notice, unless the window is short or that notice is also shown
     (or a late write failure is keeping the original bottom stack). */
  @media (min-width: 769px) and (min-height: 640px) {
    .download-notices {
      bottom: calc(var(--foot) + var(--edit-height) + 8px);
    }

    :global(.saved-notice) + .download-notices,
    .download-notices:has(.web-save-late-notice) {
      bottom: 44px;
    }
  }

  .download-fallback-notice,
  .web-save-late-notice {
    box-sizing: border-box;
    width: max-content;
    max-width: 100%;
    padding: 8px 14px;
    border: 1.5px solid var(--ink);
    border-radius: 6px;
    background: var(--ink);
    color: var(--paper);
    box-shadow: var(--shadow-lg);
    font-size: 12px;
    line-height: 1.45;
    overflow-wrap: anywhere;
    pointer-events: none;
    white-space: normal;
  }

  .download-fallback-notice {
    border: 0;
    border-radius: 5px;
    background: var(--i7-success);
    color: var(--i7-white);
    box-shadow: none;
    line-height: normal;
  }

  .web-save-late-notice {
    border-color: var(--red);
    background: var(--i7-danger-bg);
    color: var(--red);
  }
</style>
