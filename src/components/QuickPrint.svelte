<script module lang="ts">
  import { writable } from "svelte/store";
  import type { PrintCancellation, PrintFailure } from "$/utils/print_failure";

  type QuickPrintJob = {
    running: boolean;
    /** Result owned by the last quick print attempt from this entry. */
    cancelNotice: string;
    cancellation?: PrintCancellation;
    /** Tagged app reason plus any verbatim device detail. */
    failure?: PrintFailure;
    /** Latest print-error revision this attempt has accounted for. */
    errorRevision: number;
  };

  // A job and its result must survive remounts of the print entry.
  const quickPrintJob = writable<QuickPrintJob>({
    running: false,
    cancelNotice: "",
    errorRevision: 0,
  });
</script>

<script lang="ts">
  import { get } from "svelte/store";
  import {
    cancelPrint,
    connectionState,
    PrintCancelledError,
    printCancelNotice,
    printCancellation,
    printError,
    printErrorRevision,
    printStartRevision,
    printFailure,
    printProgress,
    printSendProgress,
    printState,
    printRefreshPending,
  } from "$/printer";
  import { verifiedPreflightRevision } from "$/stores";
  import { printFailureFromError, unsentPreflight } from "$/utils/print_failure";
  import { quickPrintText, type QuickPrintText } from "$/locale/quick_print";

  interface Props {
    labels?: QuickPrintText;
    menu?: boolean;
    documentIdentity?: number;
    onStatus?: (message: string) => void;
    /** batch printing needs row validation and scope, so it goes through the dialog */
    batchEnabled: boolean;
    onQuickPrint: (opener: HTMLButtonElement) => Promise<void | "opened">;
    onOpenPrintDialog: (opener: HTMLButtonElement) => void;
  }

  let {
    labels = quickPrintText.en,
    menu = false,
    documentIdentity = 0,
    onStatus,
    batchEnabled,
    onQuickPrint,
    onOpenPrintDialog,
  }: Props = $props();

  const connected = $derived($connectionState === "connected");
  const busy = $derived($printState !== "idle");
  const refreshing = $derived(connected && !batchEnabled && $printRefreshPending);

  $effect(() => {
    // A print started from the dialog owns the printer now; an older quick
    // print result no longer describes what the employee is looking at.
    if (!busy || $quickPrintJob.running) return;
    if (!$quickPrintJob.cancelNotice && !$quickPrintJob.failure) return;
    quickPrintJob.set({
      running: false,
      cancelNotice: "",
      errorRevision: $printErrorRevision,
    });
  });

  $effect(() => {
    // Cancelling aborts the device task at once, but printInit may still be
    // waiting for the printer. The printer layer reports what it submitted as
    // soon as the abort happens, so surface it now instead of holding the
    // result until the print promise settles.
    if (!$quickPrintJob.running || !busy) return;
    const notice = $printCancelNotice;
    if (!notice || notice === $quickPrintJob.cancelNotice) return;
    const cancellation = $printCancellation;
    quickPrintJob.update(job => (job.running
      ? { ...job, cancelNotice: notice, ...(cancellation ? { cancellation } : {}) }
      : job));
  });

  $effect(() => {
    // A failure can arrive before the device's end reply. Track the print
    // layer's error revision so the same text from a later attempt still
    // belongs to this job.
    if (!$quickPrintJob.running) return;
    const revision = $printErrorRevision;
    if (revision === $quickPrintJob.errorRevision) return;
    if (!$printError) return;
    const failure = $printFailure ?? { detail: $printError };
    quickPrintJob.update(job => (job.running
      ? { ...job, errorRevision: revision, failure }
      : job));
  });

  const progress = $derived($printSendProgress !== null ? labels.sendingProgress($printSendProgress)
    : $printState === "sending" ? labels.sending
    : $printState === "printing" ? labels.printing($printProgress) : "");

  const check = $derived(unsentPreflight($quickPrintJob.failure));
  const checkMessage = $derived.by(() => {
    const job = $quickPrintJob;
    if (!check || check.entry !== "quick" || check.documentIdentity !== documentIdentity ||
        batchEnabled || job.errorRevision !== $printErrorRevision ||
        job.errorRevision === $verifiedPreflightRevision) return "";
    return labels.failure(job.failure);
  });

  // A preflight can replace a result before any new page reaches the device.
  // Keep the receipt even after the offending artwork is corrected. A dialog
  // attempt may retain our receipt, but its own receipt belongs in the dialog.
  const prior = $derived.by(() => {
    if (busy || $quickPrintJob.running) return;
    const previous = unsentPreflight($printFailure)?.previous;
    return previous?.entry === "quick" ? previous : undefined;
  });
  const cancellationMessage = $derived.by(() => {
    const notice = prior?.notice ?? $quickPrintJob.cancelNotice;
    const cancellation = prior ? prior.cancellation : $quickPrintJob.cancellation;
    return notice && cancellation ? labels.cancellation(cancellation) : notice;
  });
  const failureMessage = $derived.by(() => {
    const failure = prior ? prior.failure : check ? undefined : $quickPrintJob.failure;
    if (cancellationMessage && failure?.reason?.code === "cancelled") {
      return labels.failure({ ...failure, reason: undefined });
    }
    return labels.failure(failure);
  });
  $effect(() => {
    const receipt = [cancellationMessage, failureMessage].filter(Boolean).join(" · ");
    const message = [
      checkMessage && labels.unsent + " · " + checkMessage,
      receipt && ($quickPrintJob.running ? receipt : labels.lastJob + " · " + receipt),
    ].filter(Boolean).join(" · ");
    onStatus?.(message || ($quickPrintJob.running ? progress : ""));
  });

  const onClick = async (event: MouseEvent & { currentTarget: HTMLButtonElement }) => {
    if (batchEnabled) {
      onOpenPrintDialog(event.currentTarget);
      return;
    }
    if (refreshing || get(quickPrintJob).running) return;
    const previousJob = get(quickPrintJob);
    const previousFailure = get(printFailure);
    const previousNotice = get(printCancelNotice);
    const previousCancellation = get(printCancellation);
    const startRevision = get(printErrorRevision);
    // The app may only open confirmation. Let the printer clear shared
    // notices when an actual attempt starts so this cannot erase a receipt.
    quickPrintJob.set({ running: true, cancelNotice: "", errorRevision: startRevision });

    let result: Pick<QuickPrintJob, "cancelNotice" | "cancellation" | "failure"> = { cancelNotice: "" };
    const previousAttempt = get(printStartRevision);
    let attempt = previousAttempt;
    try {
      // Both entries claim the printer synchronously, before raster work.
      const pending = onQuickPrint(event.currentTarget);
      attempt = get(printStartRevision);
      if ((await pending) === "opened" && get(printErrorRevision) === startRevision) {
        result = previousJob;
      }
    } catch (error) {
      // The printer layer reports cancellation and failures through its own
      // stores. Snapshot only what this attempt wrote, because the component
      // that started the print may already be gone. The revision identifies
      // the write even when a later attempt produces identical text.
      const cancelled = error instanceof PrintCancelledError;
      const notice = get(printCancelNotice);
      const current = get(quickPrintJob);
      const reportedRevision = get(printErrorRevision);
      const reported = reportedRevision !== startRevision ? get(printError) : "";
      // This attempt's printer-layer result wins over the thrown cause: the
      // service can add a cleanup failure, ordered causes or a recovery step
      // that the rejected error alone does not carry. A structured thrown
      // failure is still used when the service published nothing (for example
      // a preflight rejection before the print started).
      const serviceFailure = reportedRevision !== startRevision ? get(printFailure) : undefined;
      // If the guard kept another entry’s full receipt, show its rejection
      // here without taking that entry’s submitted page or quantities.
      const otherReceipt = attempt === previousAttempt && serviceFailure &&
        serviceFailure === previousFailure && serviceFailure !== previousJob.failure;
      const failure = (otherReceipt ? printFailureFromError(error) : undefined)
        ?? serviceFailure ?? current.failure
        // A plain cancellation with no page/cleanup problem is already
        // explained by the cancel notice; it must not add an error block.
        ?? (cancelled ? undefined : printFailureFromError(error))
        ?? (reported ? { detail: reported } : undefined);
      const cancellation = get(printCancellation);
      // A reconnect guard reports the recovery error again without claiming
      // a new task. Keep an unchanged cancellation only if this entry already
      // owned it. A dialog receipt can have identical counts and text.
      const sameReceipt = attempt === previousAttempt && !!notice &&
        previousJob.cancelNotice === notice && previousJob.cancellation === cancellation;
      const showNotice = sameReceipt || cancelled || notice !== previousNotice || cancellation !== previousCancellation;
      result = {
        cancelNotice: showNotice ? notice : "",
        ...(showNotice ? { cancellation } : {}),
        failure,
      };
      if (!cancelled && !result.cancelNotice && !result.failure) {
        result.failure = { detail: error instanceof Error ? error.message : String(error) };
      }
      if (!cancelled) console.error("Quick print failed:", error);
    } finally {
      // A newer dialog task may already own the result stores when the
      // earlier promise settles. Never claim its receipt as a quick print.
      if (attempt !== get(printStartRevision)) result = { cancelNotice: "" };
      quickPrintJob.set({
        running: false,
        cancelNotice: result.cancelNotice,
        cancellation: result.cancellation,
        failure: result.failure,
        errorRevision: result === previousJob ? previousJob.errorRevision : get(printErrorRevision),
      });
    }
  };
</script>

<div class="row">
  <button class="quick" role={menu ? "menuitem" : undefined} tabindex={menu ? -1 : undefined} onclick={onClick} disabled={$quickPrintJob.running || busy || refreshing || (!batchEnabled && !connected)}
    title={batchEnabled ? labels.batchTitle : !connected ? labels.noPrinterTitle : labels.singleTitle}>
    {#if progress}
      {progress}
    {:else if batchEnabled}
      {labels.batch}
    {:else if !connected}
      {labels.noPrinter}
    {:else}
      {labels.quickPrint}
    {/if}
  </button>
  {#if $quickPrintJob.running && busy}
    <button class="cancel" role={menu ? "menuitem" : undefined} tabindex={menu ? -1 : undefined} onclick={cancelPrint} title={labels.cancelTitle}
      aria-label={labels.cancelAria}>{labels.cancel}</button>
  {/if}
</div>
{#if refreshing}
  <div role="status">{labels.failure({ reason: { code: "device-refresh" } })}</div>
{/if}
{#if checkMessage}
  <strong class="result-title">{labels.unsent}</strong>
  <div class="error" role="alert">{checkMessage}</div>
{/if}
{#if !$quickPrintJob.running && (cancellationMessage || failureMessage)}
  <strong class="result-title">{labels.lastJob}</strong>
{/if}
{#if cancellationMessage}
  <div role="status">{cancellationMessage}</div>
{/if}
{#if failureMessage}
  <div class="error" role="alert">{failureMessage}</div>
{/if}

<style>
  .row {
    display: flex;
    gap: 6px;
  }

  .quick {
    flex: 1;
    min-width: 0;
    min-height: 34px;
    padding: 7px 10px;
    color: var(--i7-white);
    background: var(--i7-primary);
    border: 1px solid var(--i7-accent);
    border-radius: 4px;
    box-shadow: var(--shadow);
    font-family: var(--font-ui);
    font-size: 12.5px;
    font-weight: 600;
    line-height: 1.4;
    cursor: pointer;
  }

  .quick:disabled { opacity: 0.5; cursor: default; transform: none; }

  .cancel {
    padding: 8px 12px;
    color: var(--ink-2);
    background: var(--raised);
    border: 1.5px solid var(--line-2);
    border-radius: 4px;
    font-family: var(--font-ui);
    font-size: 12px;
    font-weight: 600;
    cursor: pointer;
  }

  .result-title {
    display: block;
    margin-top: 8px;
    font-size: 12px;
    color: var(--i7-text-2);
  }

  .error, [role="status"] { text-wrap: balance; }
  .error {
    margin-top: 8px;
    padding: 8px 10px;
    color: var(--i7-danger);
    background: var(--i7-danger-bg);
    border-radius: var(--i7-radius-field);
    font: 500 12px/1.5 var(--font-ui);
    overflow-wrap: anywhere;
  }
  [role="status"] {
    margin-top: 8px;
    padding: 8px;
    color: var(--i7-text-2);
    background: var(--i7-info-bg);
    border-radius: var(--i7-radius-field);
    font: 500 12px/1.5 var(--font-ui);
  }
</style>
