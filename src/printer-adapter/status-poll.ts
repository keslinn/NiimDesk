/** A page count is cumulative for this task, including the copies of each row. */
export interface PrinterPageStatus {
  page: number;
  pagePrintProgress: number;
  pageFeedProgress: number;
}

export interface PrintStatusSource {
  getPrintStatus(tries?: number, signal?: AbortSignal): Promise<PrinterPageStatus>;
  setPacketTimeout(ms: number): void;
  setDefaultPacketTimeout(): void;
}

export interface WaitForPagesOptions {
  pollIntervalMs?: number;
  stallTimeoutMs?: number;
  statusTimeoutMs?: number;
  signal?: AbortSignal;
  onStatus?: (status: PrinterPageStatus) => void;
}

/** Preserve the caller's cancellation identity, diagnostics and recovery policy. */
export interface StatusFailures {
  interrupted(reason: unknown): Error;
  stalled(expected: number, status: PrinterPageStatus): Error;
  timeout(expected: number): Error;
}

function pause(ms: number, signal: AbortSignal | undefined, failures: StatusFailures): Promise<void> {
  return new Promise((resolve, reject) => {
    const finish = () => {
      clearTimeout(timer);
      signal?.removeEventListener("abort", finish);
      if (signal?.aborted) reject(failures.interrupted(signal.reason));
      else resolve();
    };
    const timer = setTimeout(finish, ms);
    signal?.addEventListener("abort", finish, { once: true });
    if (signal?.aborted) finish();
  });
}

/**
 * The SDK waits for the native write to settle even when its reply timer
 * expires. Bound our own wait as well. Aborting the exchange prevents a
 * queued continuation from writing later. It cannot recall a delegated write.
 */
async function readStatus(
  source: PrintStatusSource, expected: number, parent: AbortSignal | undefined,
  budget: number, failures: StatusFailures,
): Promise<PrinterPageStatus> {
  const controller = new AbortController();
  const { signal } = controller;
  const cancel = () => controller.abort(failures.interrupted(parent?.reason));
  const expire = () => controller.abort(failures.timeout(expected));
  const deadline = Date.now() + budget;
  const timer = setTimeout(expire, budget);
  let rejectRead!: (reason: unknown) => void;
  const interrupted = new Promise<never>((_, reject) => { rejectRead = reject; });
  const onAbort = () => rejectRead(signal.reason);
  signal.addEventListener("abort", onAbort, { once: true });
  parent?.addEventListener("abort", cancel, { once: true });
  try {
    const reply = await Promise.race([interrupted, source.getPrintStatus(1, signal)]);
    if (Date.now() >= deadline) expire();
    signal.throwIfAborted();
    return reply;
  } finally {
    clearTimeout(timer);
    signal.removeEventListener("abort", onAbort);
    parent?.removeEventListener("abort", cancel);
  }
}

/** One exchange at a time. A skipped page is complete, 100% feed alone is not. */
export async function pollReportedPages(
  source: PrintStatusSource, expected: number, options: WaitForPagesOptions,
  failures: StatusFailures, queueBudgetMs = 0,
): Promise<void> {
  const interval = options.pollIntervalMs ?? 200;
  const stall = options.stallTimeoutMs ?? 20_000;
  const timeout = options.statusTimeoutMs ?? 8_000;
  const { signal } = options;
  const check = () => {
    if (signal?.aborted) throw failures.interrupted(signal.reason);
  };

  source.setPacketTimeout(timeout);
  try {
    let deadline = Date.now() + stall;
    let page = -1, printed = -1, fed = -1;
    for (;;) {
      check();
      const status = await readStatus(source, expected, signal, timeout + queueBudgetMs, failures);
      check();
      options.onStatus?.(status);
      check();
      if (status.page >= expected) return;

      // A counter bouncing between two old readings is not new progress.
      if (status.page > page) {
        page = status.page;
        printed = status.pagePrintProgress;
        fed = status.pageFeedProgress;
        deadline = Date.now() + stall;
      } else if (status.page === page &&
        (status.pagePrintProgress > printed || status.pageFeedProgress > fed)) {
        printed = Math.max(printed, status.pagePrintProgress);
        fed = Math.max(fed, status.pageFeedProgress);
        deadline = Date.now() + stall;
      } else if (Date.now() > deadline) {
        throw failures.stalled(expected, status);
      }
      await pause(interval, signal, failures);
    }
  } finally {
    source.setDefaultPacketTimeout();
  }
}
