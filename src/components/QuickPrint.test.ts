// @vitest-environment happy-dom
import { afterEach, beforeEach, expect, it, vi } from "vitest";
import { flushSync, mount, tick, unmount } from "svelte";
import { get } from "svelte/store";
import { createClassComponent } from "svelte/legacy";
import {
  cancelPrint,
  printRefreshPending,
  connectionState,
  PrintCancelledError,
  printCancelNotice,
  printCancellation,
  printError,
  printErrorRevision,
  printFailure,
  printProgress,
  printStartRevision,
  printSendProgress,
  printState,
} from "$/printer";
import { AppPrintError, type PrintCancellation, type PrintFailure } from "$/utils/print_failure";
import { quickPrintText } from "$/locale/quick_print";
import { verifiedPreflightRevision } from "$/stores";
import QuickPrint from "./QuickPrint.svelte";

vi.mock("$/printer", async () => {
  const { get, writable } = await import("svelte/store");
  const { AppPrintError } = await import("$/utils/print_failure");
  const errorMessage = writable("");
  const failureStore = writable<PrintFailure | undefined>(undefined);
  const cancelMessage = writable("");
  const cancellationStore = writable<PrintCancellation | undefined>(undefined);
  const errorRevision = writable(0);
  let errorWrites = 0;
  // The real printError bumps an identity on every write and clears a stale
  // structured reason that a plain write did not produce.
  const printError = {
    subscribe: errorMessage.subscribe,
    set(value: string) {
      failureStore.set(undefined);
      errorMessage.set(value);
      errorRevision.set(++errorWrites);
    },
    update(updater: (value: string) => string) {
      errorMessage.set(updater(get(errorMessage)));
      errorRevision.set(++errorWrites);
    },
  };
  const printCancelNotice = {
    subscribe: cancelMessage.subscribe,
    set(value: string) {
      cancellationStore.set(undefined);
      cancelMessage.set(value);
    },
    update(updater: (value: string) => string) {
      cancelMessage.set(updater(get(cancelMessage)));
    },
  };
  return {
    connectionState: writable("connected"),
    printRefreshPending: writable(false),
    printState: writable("idle"),
    printProgress: writable(0),
    printSendProgress: writable<number | null>(null),
    printError,
    printErrorRevision: errorRevision,
    printStartRevision: writable(0),
    printFailure: failureStore,
    printCancellation: cancellationStore,
    printCancelNotice,
    cancelPrint: vi.fn(),
    PrintCancelledError: class PrintCancelledError extends AppPrintError {
      constructor() {
        super("Print cancelled", { reason: { code: "cancelled" } });
        this.name = "PrintCancelledError";
      }
    },
  };
});

type QuickPrintProps = {
  labels: typeof quickPrintText.en;
  batchEnabled: boolean;
  onQuickPrint: () => Promise<void | "opened">;
  onStatus: (text: string) => void;
  onOpenPrintDialog: () => void;
};

let mounted: ReturnType<typeof mount> | undefined;
let classMounted: ReturnType<typeof createClassComponent> | undefined;
let consoleError: ReturnType<typeof vi.spyOn>;

beforeEach(() => {
  printRefreshPending.set(false);
  connectionState.set("connected");
  printState.set("idle");
  printProgress.set(0);
  printSendProgress.set(null);
  printError.set("");
  printCancelNotice.set("");
  consoleError = vi.spyOn(console, "error").mockImplementation(() => {});
});

afterEach(async () => {
  if (mounted) await unmount(mounted);
  mounted = undefined;
  classMounted?.$destroy();
  classMounted = undefined;
  connectionState.set("connected");
  consoleError.mockRestore();
  vi.clearAllMocks();
});

function mountQuick(props: Partial<QuickPrintProps> = {}) {
  mounted = mount(QuickPrint, {
    target: document.body,
    props: {
      labels: quickPrintText.en,
      batchEnabled: false,
      onQuickPrint: async () => {},
      onOpenPrintDialog: () => {},
      ...props,
    },
  });
  flushSync();
}

const quickButton = () => document.querySelector<HTMLButtonElement>("button.quick")!;
const cancelButton = () => document.querySelector<HTMLButtonElement>("button.cancel");

/** The editor's property panel mounts a fresh QuickPrint when the selection
 * switches between an object and empty canvas. Replacing the component is the
 * same identity change; module-owned print feedback must survive it. */
async function swapPropsPanelBranch(props: Partial<QuickPrintProps> = {}) {
  await unmount(mounted!);
  mountQuick(props);
}

async function startSlowPrint(props: Partial<QuickPrintProps> = {}) {
  if (mounted) await unmount(mounted);
  let rejectPrint!: (error: unknown) => void;
  const onQuickPrint = vi.fn(() => new Promise<void>((_resolve, reject) => {
    rejectPrint = reject;
  }));
  mountQuick({ ...props, onQuickPrint });
  quickButton().click();
  flushSync();
  printState.set("printing");
  printProgress.set(25);
  flushSync();
  return { onQuickPrint, rejectPrint };
}

const cancelled = () => new PrintCancelledError();
const PAPER_NOTICE = "Print cancelled. Submitted 1 of 1 copies. Check the paper before retrying.";
const PAPER_DETAILS = { submitted: 1, total: 1, pending: 0, checkPaper: true, reconnect: false };
const D11_DETAIL = "The printer's page completion could not be confirmed. Paper may have been printed. "
  + "Check the paper. Disconnect and reconnect the printer before starting another print.";
const D11_RAW = "Print cancelled. " + D11_DETAIL;
const D11_CANCELLED_FAILURE: PrintFailure = {
  reason: { code: "cancelled" },
  recovery: "page-unconfirmed",
};
const BARCODE_FAILURE: PrintFailure = {
  reason: { code: "barcode", row: 1, issue: "data", format: "CODE128C" },
};
const BARCODE_RAW = "Row 1: Invalid CODE128C data. Check the characters, length and any check digit.";

function reportFailure(raw: string, failure: PrintFailure) {
  printError.set(raw);
  printFailure.set(failure);
}

function reportCancellation(raw: string, details: PrintCancellation) {
  printCancelNotice.set(raw);
  printCancellation.set(details);
}

it("keeps cancel and the cancel notice after the property panel swaps branches", async () => {
  const job = await startSlowPrint();

  await swapPropsPanelBranch();

  expect(quickButton().disabled).toBe(true);
  expect(quickButton().textContent).toContain("Printing 25%");
  expect(cancelButton()).not.toBeNull();

  cancelButton()!.click();
  expect(cancelPrint).toHaveBeenCalledTimes(1);

  reportCancellation("Print cancelled. Submitted 0 of 1 copies.", {
    submitted: 0, total: 1, pending: 0, checkPaper: false, reconnect: false,
  });
  printState.set("idle");
  printProgress.set(0);
  job.rejectPrint(cancelled());
  await tick();
  flushSync();
  expect(document.body.textContent).toContain("Print cancelled. Submitted 0 of 1 copies.");
  expect(quickButton().disabled).toBe(false);
});

it("re-renders a stored result after selection and language both change", async () => {
  const job = await startSlowPrint();
  cancelButton()!.click();
  reportCancellation(PAPER_NOTICE, PAPER_DETAILS);
  await tick();
  flushSync();
  expect(document.body.textContent).toContain("Print cancelled. Submitted 1 of 1 copies.");

  // A selection change replaces the component; the module store keeps the
  // raw result while the new panel renders it in the current language.
  await swapPropsPanelBranch({ labels: quickPrintText.zh_cn });

  expect(quickButton().textContent).toContain("正在打印 25%");
  expect(cancelButton()?.textContent).toBe("取消");
  expect(document.body.textContent).toContain("已取消打印。已提交 1/1 份。");
  expect(document.body.textContent).not.toContain("Print cancelled.");
  expect(job.onQuickPrint).toHaveBeenCalledTimes(1);

  printState.set("idle");
  printProgress.set(0);
  job.rejectPrint(cancelled());
  await tick();
  flushSync();
  expect(document.body.textContent).toContain("已取消打印。已提交 1/1 份。");
  expect(quickButton().disabled).toBe(false);
});

it("shows the cancellation result before the device returns and keeps it after a panel swap", async () => {
  let rejectPrint!: (error: unknown) => void;
  const onQuickPrint = vi.fn(() => new Promise<void>((_resolve, reject) => {
    rejectPrint = reject;
  }));
  mountQuick({ onQuickPrint });
  quickButton().click();
  flushSync();
  printState.set("sending");
  flushSync();
  expect(cancelButton()).not.toBeNull();

  cancelButton()!.click();
  expect(cancelPrint).toHaveBeenCalledTimes(1);

  // Cancelling aborts the device task at once, but printInit may not answer
  // for a while. The printer layer already knows how many copies it submitted.
  reportCancellation("Print cancelled. Submitted 0 of 1 copies.", {
    submitted: 0, total: 1, pending: 0, checkPaper: false, reconnect: false,
  });
  await tick();
  flushSync();
  expect(document.body.textContent).toContain("Print cancelled. Submitted 0 of 1 copies.");
  expect(quickButton().textContent).toContain("Sending...");

  await swapPropsPanelBranch();
  expect(document.body.textContent).toContain("Print cancelled. Submitted 0 of 1 copies.");

  printState.set("idle");
  printProgress.set(0);
  rejectPrint(cancelled());
  await tick();
  flushSync();
  expect(document.body.textContent).toContain("Print cancelled. Submitted 0 of 1 copies.");
  expect(quickButton().disabled).toBe(false);
  expect(cancelButton()).toBeNull();
});

it("shows the missing page confirmation before the device answers", async () => {
  const job = await startSlowPrint();

  cancelButton()!.click();
  expect(cancelPrint).toHaveBeenCalledTimes(1);
  // The printer layer reports what this attempt submitted and that the page
  // completion is unknown while the end exchange is still pending.
  reportCancellation(PAPER_NOTICE, PAPER_DETAILS);
  reportFailure(D11_DETAIL, { detail: D11_DETAIL, recovery: "page-unconfirmed" });
  await tick();
  flushSync();

  expect(document.body.textContent).toContain("Submitted 1 of 1 copies");
  expect(document.body.textContent).toContain("Disconnect and reconnect the printer");

  printState.set("idle");
  printProgress.set(0);
  job.rejectPrint(cancelled());
  await tick();
  flushSync();

  // The same paper and recovery instructions stay after the cleanup settles.
  expect(document.body.textContent).toContain("Submitted 1 of 1 copies");
  expect(document.body.textContent).toContain("Disconnect and reconnect the printer");
});

it("attributes an identical failure text to the next attempt", async () => {
  // The previous attempt left this exact D11 recovery message in the store.
  reportFailure(D11_DETAIL, { detail: D11_DETAIL, recovery: "page-unconfirmed" });

  let rejectPrint!: (error: unknown) => void;
  const onQuickPrint = vi.fn(async () => {
    // printLabel clears the previous error once the new attempt starts sending.
    printError.set("");
    await new Promise<void>((_resolve, reject) => { rejectPrint = reject; });
  });
  mountQuick({ onQuickPrint });
  quickButton().click();
  await tick();
  printState.set("sending");
  flushSync();

  cancelButton()!.click();
  reportCancellation(PAPER_NOTICE, PAPER_DETAILS);
  // The repeated cancellation produces the same text, not a new message.
  reportFailure(D11_DETAIL, { detail: D11_DETAIL, recovery: "page-unconfirmed" });
  await tick();
  flushSync();

  printState.set("idle");
  printProgress.set(0);
  rejectPrint(cancelled());
  await tick();
  flushSync();

  // Text equality cannot identify ownership; the new attempt still has to
  // show the paper check and forced reconnect instructions.
  expect(document.body.textContent).toContain("Submitted 1 of 1 copies");
  expect(document.body.textContent).toContain("Disconnect and reconnect the printer");
});

it("shows a failed print after the property panel swaps branches", async () => {
  const job = await startSlowPrint();

  await swapPropsPanelBranch();

  reportFailure("Printer disconnected during printing", { reason: { code: "disconnected" } });
  printState.set("idle");
  printProgress.set(0);
  job.rejectPrint(new Error("Printer disconnected during printing"));
  await tick();
  flushSync();

  expect(document.body.textContent).toContain("Printer disconnected during printing");
  expect(quickButton().disabled).toBe(false);
});

it("starts the next single print from the freshly mounted panel", async () => {
  const job = await startSlowPrint();

  await swapPropsPanelBranch();
  cancelButton()!.click();
  reportCancellation("Print cancelled. Submitted 0 of 1 copies.", {
    submitted: 0, total: 1, pending: 0, checkPaper: false, reconnect: false,
  });
  printState.set("idle");
  printProgress.set(0);
  job.rejectPrint(cancelled());
  await tick();
  flushSync();

  const nextQuickPrint = vi.fn(async () => {});
  await swapPropsPanelBranch({ onQuickPrint: nextQuickPrint });
  quickButton().click();
  await tick();

  expect(nextQuickPrint).toHaveBeenCalledTimes(1);
  // The new attempt owns the panel now; the previous task's result is gone.
  expect(document.body.textContent).not.toContain("Print cancelled. Submitted 0 of 1 copies.");
});

it("keeps repeated cancellation counts when cleanup fails with the same text on a second attempt", async () => {
  reportCancellation(PAPER_NOTICE, { ...PAPER_DETAILS });
  const job = await startSlowPrint();
  reportCancellation(PAPER_NOTICE, { ...PAPER_DETAILS });
  reportFailure("end rejected", { reason: { code: "end-rejected" } });
  printState.set("idle");
  job.rejectPrint(new Error("end rejected"));
  await tick();
  flushSync();
  expect(document.querySelector('[role="status"]')?.textContent).toContain("Submitted 1 of 1");
  expect(document.querySelector(".error")?.textContent).toMatch(/rejected.*end/);
});

it("does not erase the previous cancellation when a quick action only opens confirmation", async () => {
  reportCancellation(PAPER_NOTICE, PAPER_DETAILS);
  mountQuick({ onQuickPrint: async () => {} });
  quickButton().click();
  await tick();
  flushSync();
  expect(get(printCancelNotice)).toBe(PAPER_NOTICE);
  expect(get(printCancellation)).toEqual(PAPER_DETAILS);
  expect(document.querySelector('[role="status"]')).toBeNull();
});

it.each(["quick", "dialog"] as const)("retains only its own %s receipt across rejected checks and successful revalidation", async entry => {
  const previous = {
    entry, notice: PAPER_NOTICE, cancellation: { ...PAPER_DETAILS, total: 2, pending: 1 },
    failure: { reason: { code: "cancelled" }, next: { detail: "device detail", recovery: "reconnect" } },
  } as const;
  const status = vi.fn();
  const onQuickPrint = vi.fn(async () => {
    printCancelNotice.set("");
    reportFailure("check failed", {
      reason: { code: "output-range", problem: "range" },
      preflight: { entry: "quick", documentIdentity: 0, scope: "single", previous },
    });
    throw new Error("check failed");
  });
  mountQuick({ onStatus: status, onQuickPrint });
  const visible = () => document.body.textContent!;
  for (const attempt of [1, 2]) {
    quickButton().click();
    await tick();
    flushSync();
    expect(onQuickPrint).toHaveBeenCalledTimes(attempt);
    expect(visible()).toMatch(/Latest attempt not sent.*printable area/);
    for (const text of [visible(), status.mock.lastCall![0]]) {
      if (entry === "quick") {
        expect(text).toMatch(/Previous print job.*Submitted 1 of 2.*1 more.*Check the paper.*device detail.*reconnect/i);
        expect(text.match(/Print cancelled/g)).toHaveLength(1);
      } else expect(text).not.toMatch(/Previous print job|Submitted|device detail/);
    }
  }
  verifiedPreflightRevision.set(get(printErrorRevision));
  flushSync();
  expect(visible()).not.toMatch(/not sent|printable area/);
  if (entry === "quick") {
    expect(status.mock.lastCall![0]).toMatch(/Previous print job.*1 of 2/);
    await swapPropsPanelBranch({ labels: quickPrintText.zh_cn });
    expect(visible()).toMatch(/上次任务.*已提交 1.2 份.*核对纸面.*device detail/);
  } else expect(status.mock.lastCall![0]).toBe("");
  expect(onQuickPrint).toHaveBeenCalledTimes(2);
});

it.each(["quick", "dialog"] as const)("keeps the %s cancellation in its own entry when a reconnect guard rejects retries", async entry => {
  const detail = "Timeout waiting response (waited for f4)";
  const cause: PrintFailure = {
    reason: { code: "end-unconfirmed-cause", detail }, recovery: "check-paper-reconnect",
  };
  // The guard republishes a recovery result without claiming a new task.
  const retry = vi.fn(async () => {
    reportFailure("previous unconfirmed", cause);
    throw new AppPrintError("previous unconfirmed", cause);
  });
  const status = vi.fn();
  if (entry === "quick") {
    const job = await startSlowPrint();
    reportCancellation(PAPER_NOTICE, { ...PAPER_DETAILS });
    reportFailure(detail, cause);
    printState.set("idle");
    job.rejectPrint(new AppPrintError(detail, cause));
    await tick();
    flushSync();
    expect(document.body.textContent).toContain("Submitted 1 of 1");
    await swapPropsPanelBranch({ onQuickPrint: retry, onStatus: status });
  } else {
    mountQuick({ onQuickPrint: retry, onStatus: status });
    printState.set("sending");
    printStartRevision.update(n => n + 1);
    flushSync();
    reportCancellation(PAPER_NOTICE, { ...PAPER_DETAILS });
    reportFailure(detail, cause);
    printState.set("idle");
    flushSync();
  }
  const claimed = get(printStartRevision);
  for (const attempt of [1, 2]) {
    quickButton().click();
    await tick();
    flushSync();
    expect(retry).toHaveBeenCalledTimes(attempt);
    expect(get(printStartRevision)).toBe(claimed);
    for (const text of [status.mock.lastCall![0], document.body.textContent!]) {
      if (entry === "quick") {
        expect(text.match(/Print cancelled/g)).toHaveLength(1);
        expect(text).toMatch(/Submitted 1 of 1.*Check the paper/);
      } else expect(text).not.toMatch(/Print cancelled|Submitted/);
      expect(text).toContain(detail);
      expect(text).toMatch(/reconnect/i);
      expect(text).not.toMatch(/not sent/);
    }
  }
});

it("reports a guarded retry without taking the dialog's full prior receipt", async () => {
  const guard = { reason: { code: "previous-unconfirmed" } } as const;
  const receipt = { detail: "dialog page transfer failed", sourcePage: 2, next: guard };
  reportFailure("dialog recovery", receipt);
  mountQuick({ onQuickPrint: async () => {
    reportFailure("reconnect", receipt);
    throw new AppPrintError("reconnect", guard);
  } });
  quickButton().click();
  await tick();
  flushSync();
  expect(document.body.textContent).toMatch(/reconnect/i);
  expect(document.body.textContent).not.toMatch(/dialog page transfer failed|PDF page/);
  expect(get(printFailure)).toEqual(receipt);
});

it("preserves the quick receipt when the next action only opens confirmation", async () => {
  const first = await startSlowPrint();
  reportCancellation(PAPER_NOTICE, PAPER_DETAILS);
  printState.set("idle");
  first.rejectPrint(cancelled());
  await tick();
  await swapPropsPanelBranch({ onQuickPrint: async () => "opened" as const });
  quickButton().click();
  await tick();
  flushSync();
  expect(document.body.textContent).toContain("Submitted 1 of 1 copies. Check the paper");
});

it("cannot take a later dialog receipt while the prior quick promise settles", async () => {
  const job = await startSlowPrint();
  printState.set("idle");
  printStartRevision.update(n => n + 1);
  reportFailure("new device rejection", { detail: "new device rejection", recovery: "check-paper" });
  job.rejectPrint(new Error("old rejection"));
  await tick();
  flushSync();
  expect(document.querySelector(".error")).toBeNull();
  expect(get(printFailure)).toEqual({ detail: "new device rejection", recovery: "check-paper" });
});

it("does not claim cancel or errors from a print started outside quick print", async () => {
  let rejectPrint!: (error: unknown) => void;
  const onQuickPrint = vi.fn(() => new Promise<void>((_resolve, reject) => {
    rejectPrint = reject;
  }));
  mountQuick({ onQuickPrint });
  quickButton().click();
  flushSync();
  printState.set("printing");
  printProgress.set(10);
  flushSync();
  reportFailure("Quick print failed.", { detail: "Quick print failed." });
  printState.set("idle");
  printProgress.set(0);
  rejectPrint(new Error("Quick print failed."));
  await tick();
  flushSync();
  expect(document.body.textContent).toContain("Quick print failed.");

  // A batch print from the print dialog owns these globals and its own cancel
  // control; this property-panel button must not present them as its own.
  printState.set("printing");
  printProgress.set(50);
  reportFailure("Batch print failed.", { detail: "Batch print failed." });
  reportCancellation("Print cancelled. Submitted 0 of 5 copies.", {
    submitted: 0, total: 5, pending: 0, checkPaper: false, reconnect: false,
  });
  flushSync();

  expect(cancelButton()).toBeNull();
  expect(document.body.textContent).not.toContain("Batch print failed.");
  expect(document.body.textContent).not.toContain("Submitted 0 of 5");
  expect(document.body.textContent).not.toContain("Quick print failed.");

  printState.set("idle");
  printProgress.set(0);
  printError.set("");
  flushSync();
  expect(document.body.textContent).not.toContain("Quick print failed.");
});

it("names every quick-print state and the cancel action in Simplified Chinese", async () => {
  connectionState.set("disconnected");
  mountQuick({ labels: quickPrintText.zh_cn });

  expect(quickButton().textContent).toContain("便捷打印 - 未连接打印机");
  expect(quickButton().title).toBe(quickPrintText.zh_cn.noPrinterTitle);
  expect(quickButton().disabled).toBe(true);

  connectionState.set("connected");
  printState.set("sending");
  flushSync();
  expect(quickButton().textContent).toContain("正在发送…");
  printSendProgress.set(45);
  flushSync();
  expect(quickButton().textContent).toContain("正在发送 45%");
  printSendProgress.set(null);

  printState.set("printing");
  printProgress.set(37);
  flushSync();
  expect(quickButton().textContent).toContain("正在打印 37%");

  printState.set("idle");
  printProgress.set(0);
  await swapPropsPanelBranch({ labels: quickPrintText.zh_cn, batchEnabled: true });
  expect(quickButton().textContent).toContain("批量打印…");
  expect(quickButton().title).toBe(quickPrintText.zh_cn.batchTitle);
});

it("opens the batch dialog instead of sending from the quick entry", async () => {
  const openDialog = vi.fn();
  const quickPrint = vi.fn();
  mountQuick({
    labels: quickPrintText.zh_cn,
    batchEnabled: true,
    onQuickPrint: quickPrint,
    onOpenPrintDialog: openDialog,
  });

  quickButton().click();
  await tick();

  expect(openDialog).toHaveBeenCalledTimes(1);
  expect(quickPrint).not.toHaveBeenCalled();
});

it("localizes the running cancel control and its cautious tooltip", async () => {
  const job = await startSlowPrint({ labels: quickPrintText.zh_cn });

  expect(cancelButton()?.textContent).toBe("取消");
  expect(cancelButton()?.title).toBe(quickPrintText.zh_cn.cancelTitle);
  expect(cancelButton()?.title).not.toContain("完成后停止");
  expect(cancelButton()?.getAttribute("aria-label")).toBe(quickPrintText.zh_cn.cancelAria);

  cancelButton()!.click();
  reportCancellation(PAPER_NOTICE, PAPER_DETAILS);
  await tick();
  flushSync();

  expect(document.body.textContent).toContain("已取消打印。已提交 1/1 份。");
  expect(document.body.textContent).toContain("重试前请核对纸面。");

  printState.set("idle");
  printProgress.set(0);
  job.rejectPrint(cancelled());
  await tick();
  flushSync();
});

it("keeps counts and unknown device detail while translating recovery guidance", async () => {
  const job = await startSlowPrint({ labels: quickPrintText.zh_cn });

  cancelButton()!.click();
  reportCancellation(
    "Print cancelled. Submitted 1 of 3 copies. A submission for 2 more may have reached the printer. "
      + "Check the paper before retrying. Reconnect the printer before printing again.",
    { submitted: 1, total: 3, pending: 2, checkPaper: true, reconnect: true },
  );
  reportFailure("Write timeout. " + D11_DETAIL, { detail: "Write timeout.", recovery: "page-unconfirmed" });
  await tick();
  flushSync();

  expect(document.body.textContent).toContain("已提交 1/3 份");
  expect(document.body.textContent).toContain("另有 2 份的提交请求可能已到达打印机。");
  expect(document.body.textContent).toContain("重试前请核对纸面。");
  expect(document.body.textContent).toContain("再次打印前请断开并重连打印机。");
  expect(document.body.textContent).toContain("Write timeout.");
  expect(document.body.textContent).not.toContain("Check the paper");
  expect(document.body.textContent).not.toContain("Disconnect and reconnect");

  printState.set("idle");
  printProgress.set(0);
  job.rejectPrint(cancelled());
  await tick();
  flushSync();

  // The same counts and recovery guidance stay after the device exchange ends.
  expect(document.body.textContent).toContain("已提交 1/3 份");
  expect(document.body.textContent).toContain("断开并重连打印机");
});

it("keeps the printer layer's fuller cancellation result over the thrown cause", async () => {
  const job = await startSlowPrint({ labels: quickPrintText.zh_cn });
  // The printer layer reports the missing page confirmation and the recovery
  // step. The rejected PrintCancelledError alone only carries the app
  // cancellation reason, so the catch must not overwrite the fuller result.
  reportFailure(D11_RAW, D11_CANCELLED_FAILURE);
  // The printer layer returns to idle before the print promise settles.
  printState.set("idle");
  printProgress.set(0);
  job.rejectPrint(cancelled());
  await tick();
  flushSync();

  expect(document.body.textContent).toContain("已取消打印。无法确认打印机是否完成该页。");
  expect(document.body.textContent).toContain("再次打印前请断开并重连打印机。");
  expect(document.body.textContent).not.toContain("Print cancelled");
  expect(document.body.textContent).not.toContain("page completion could not be confirmed");

  // The stored structured result re-renders when the language switches back,
  // and no second print starts.
  await swapPropsPanelBranch({ labels: quickPrintText.en });
  expect(document.body.textContent).toContain("Print cancelled. The printer's page completion could not be confirmed.");
  expect(document.body.textContent).not.toContain("已取消打印。");
  expect(job.onQuickPrint).toHaveBeenCalledTimes(1);

  printState.set("idle");
  printProgress.set(0);
  await tick();
  flushSync();
});

it("keeps a plain cancellation in the notice without adding an error block", async () => {
  const job = await startSlowPrint({ labels: quickPrintText.zh_cn });
  reportCancellation("Print cancelled. Submitted 0 of 1 copies.", {
    submitted: 0, total: 1, pending: 0, checkPaper: false, reconnect: false,
  });
  printState.set("idle");
  printProgress.set(0);
  job.rejectPrint(cancelled());
  await tick();
  flushSync();

  expect(document.body.textContent).toContain("已取消打印。已提交 0/1 份。");
  expect(document.querySelector(".error")).toBeNull();
});

it("switches the visible result language without starting a second print", async () => {
  let rejectPrint!: (error: unknown) => void;
  const onQuickPrint = vi.fn(() => new Promise<void>((_resolve, reject) => {
    rejectPrint = reject;
  }));
  classMounted = createClassComponent({
    component: QuickPrint,
    target: document.body,
    props: {
      labels: quickPrintText.en,
      batchEnabled: false,
      onQuickPrint,
      onOpenPrintDialog: () => {},
    },
  });
  flushSync();

  quickButton().click();
  flushSync();
  printState.set("printing");
  printProgress.set(40);
  reportCancellation(PAPER_NOTICE, PAPER_DETAILS);
  await tick();
  flushSync();

  expect(quickButton().textContent).toContain("Printing 40%");
  expect(document.body.textContent).toContain("Print cancelled. Submitted 1 of 1 copies.");

  classMounted.$set({ labels: quickPrintText.zh_cn });
  flushSync();

  expect(quickButton().textContent).toContain("正在打印 40%");
  expect(document.body.textContent).toContain("已取消打印。已提交 1/1 份。");
  expect(document.body.textContent).not.toContain("Print cancelled.");

  // Switching back restores the same result without a new submission.
  classMounted.$set({ labels: quickPrintText.en });
  flushSync();
  expect(quickButton().textContent).toContain("Printing 40%");
  expect(document.body.textContent).toContain("Print cancelled. Submitted 1 of 1 copies.");
  expect(onQuickPrint).toHaveBeenCalledTimes(1);

  printState.set("idle");
  printProgress.set(0);
  rejectPrint(cancelled());
  await tick();
  flushSync();
});

it("shows the raw message when an untagged cancellation format arrives", async () => {
  const job = await startSlowPrint({ labels: quickPrintText.zh_cn });

  cancelButton()!.click();
  const raw = "Print stopped by the device: cover open.";
  printCancelNotice.set(raw);
  await tick();
  flushSync();

  expect(document.body.textContent).toContain(raw);

  printState.set("idle");
  printProgress.set(0);
  job.rejectPrint(cancelled());
  await tick();
  flushSync();
});

it("re-renders the imported barcode reason and start row in both languages", async () => {
  let quickPrint = vi.fn(async () => {
    throw new AppPrintError(BARCODE_RAW, BARCODE_FAILURE);
  });
  mountQuick({ onQuickPrint: quickPrint });
  quickButton().click();
  await tick();
  flushSync();

  expect(document.body.textContent).toContain(BARCODE_RAW);

  await swapPropsPanelBranch({ labels: quickPrintText.zh_cn, onQuickPrint: quickPrint });
  expect(document.body.textContent).toContain("第 1 行：内容不符合 CODE128C 的要求。请检查字符、长度和校验位。");
  expect(document.body.textContent).not.toContain("Invalid CODE128C");
  expect(quickPrint).toHaveBeenCalledTimes(1);

  // Starting in Chinese and switching back follows the same stored reason.
  quickPrint = vi.fn(async () => {
    throw new AppPrintError(
      "第 1 行：内容不符合 CODE128C 的要求。请检查字符、长度和校验位。",
      BARCODE_FAILURE,
    );
  });
  await swapPropsPanelBranch({ labels: quickPrintText.zh_cn, onQuickPrint: quickPrint });
  quickButton().click();
  await tick();
  flushSync();
  expect(document.body.textContent).toContain("第 1 行：内容不符合 CODE128C 的要求。");
  await swapPropsPanelBranch({ labels: quickPrintText.en, onQuickPrint: quickPrint });
  expect(document.body.textContent).toContain(BARCODE_RAW);
  expect(document.body.textContent).not.toContain("内容不符合");
});

it("keeps an unknown failure detail verbatim in both languages", async () => {
  const detail = "SDK rejected packet 0x1f: CRC mismatch";
  mountQuick({ onQuickPrint: async () => { throw new Error(detail); } });
  quickButton().click();
  await tick();
  flushSync();
  expect(document.body.textContent).toContain(detail);

  await swapPropsPanelBranch({ labels: quickPrintText.zh_cn, onQuickPrint: async () => { throw new Error(detail); } });
  expect(document.body.textContent).toContain(detail);
});

it("does not queue a quick print while output information is refreshing", async () => {
  const onQuickPrint = vi.fn(async () => {});
  printRefreshPending.set(true);
  mountQuick({ labels: quickPrintText.zh_cn, onQuickPrint });
  expect(quickButton().disabled).toBe(true);
  expect(document.querySelector('[role="status"]')?.textContent).toContain("正在刷新设备信息，请稍候。");
  quickButton().click();
  printRefreshPending.set(false);
  flushSync();
  expect(quickButton().disabled).toBe(false);
  expect(onQuickPrint).not.toHaveBeenCalled();
  quickButton().click();
  await tick();
  expect(onQuickPrint).toHaveBeenCalledTimes(1);
});

it("still lets employees open batch preview during a refresh", () => {
  const onOpenPrintDialog = vi.fn();
  printRefreshPending.set(true);
  mountQuick({ batchEnabled: true, onOpenPrintDialog });
  quickButton().click();
  expect(onOpenPrintDialog).toHaveBeenCalledTimes(1);
});
