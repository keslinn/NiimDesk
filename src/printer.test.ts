import { afterEach, describe, expect, it, vi } from "vitest";
import { B21V1PrintTask, type EncodedImage } from "@mmote/niimbluelib";
import {
  executeBatchPrintTask,
  waitForPagesReported,
  waitForPrintEndConfirmed,
  PrintCancelledError,
  PrintDisconnectedError,
  type PrinterPageStatus,
  type PrintStatusSource,
  type PrintTaskPort,
} from "$/printer";
import { AppPrintError, printFailureFromError, withPrintFailureSourcePage } from "$/utils/print_failure";
import { printFailureText } from "$/locale/print_failure";

const image = {} as EncodedImage;

const makeTask = (): PrintTaskPort => ({
  printInit: vi.fn(async () => undefined),
  printPage: vi.fn(async () => undefined),
  waitForPageFinished: vi.fn(async () => undefined),
  waitForFinished: vi.fn(async () => undefined),
  printEnd: vi.fn(async () => true),
});

const makeStatusSource = (sequence: PrinterPageStatus[]) => {
  const source = {
    calls: 0,
    getPrintStatus: vi.fn(async (): Promise<PrinterPageStatus> => {
      const status = sequence[Math.min(source.calls, sequence.length - 1)];
      source.calls += 1;
      return status;
    }),
    setPacketTimeout: vi.fn(),
    setDefaultPacketTimeout: vi.fn(),
  };
  return source satisfies PrintStatusSource & { calls: number };
};

describe("waitForPagesReported", () => {
  afterEach(() => {
    vi.useRealTimers();
  });

  it("resolves when the printer reports at least the expected page", async () => {
    vi.useFakeTimers({ toFake: ["setTimeout", "Date"] });
    const source = makeStatusSource([
      { page: 0, pagePrintProgress: 50, pageFeedProgress: 0 },
      { page: 2, pagePrintProgress: 100, pageFeedProgress: 100 },
    ]);
    const seen: number[] = [];

    const promise = waitForPagesReported(source, 1, {
      pollIntervalMs: 200,
      onStatus: (status) => seen.push(status.page),
    });
    await vi.advanceTimersByTimeAsync(400);
    await promise;

    expect(seen).toEqual([0, 2]);
    expect(source.setPacketTimeout).toHaveBeenCalledWith(8_000);
    expect(source.setDefaultPacketTimeout).toHaveBeenCalledOnce();
  });

  it("fails when the reported status stops changing, resetting the deadline on progress", async () => {
    vi.useFakeTimers({ toFake: ["setTimeout", "Date"] });
    const source = makeStatusSource([
      { page: 0, pagePrintProgress: 10, pageFeedProgress: 0 },
      { page: 0, pagePrintProgress: 20, pageFeedProgress: 0 },
      { page: 0, pagePrintProgress: 30, pageFeedProgress: 0 },
      { page: 0, pagePrintProgress: 40, pageFeedProgress: 0 },
      { page: 0, pagePrintProgress: 50, pageFeedProgress: 0 },
      { page: 0, pagePrintProgress: 60, pageFeedProgress: 0 },
    ]);

    let settled: unknown;
    const promise = waitForPagesReported(source, 1, {
      pollIntervalMs: 200,
      stallTimeoutMs: 1_000,
    }).then(
      () => (settled = "resolved"),
      (error) => (settled = error),
    );

    // Status keeps changing during the first 1.2s, so the initial 1s deadline
    // must have been pushed forward.
    await vi.advanceTimersByTimeAsync(1_500);
    expect(settled).toBeUndefined();

    await vi.advanceTimersByTimeAsync(1_500);
    await promise;
    expect(settled).toBeInstanceOf(Error);
    expect((settled as Error).message).toContain("did not confirm page 1");
    // The raw English sentence is kept for logs, while the structured reason
    // carries the target page and the last reported status for re-rendering.
    expect(printFailureFromError(settled)).toEqual({
      reason: {
        code: "page-status-stall",
        expected: 1,
        page: 0,
        print: 60,
        feed: 0,
      },
    });
    expect(source.setDefaultPacketTimeout).toHaveBeenCalledOnce();
  });

  it("rejects with PrintCancelledError when aborted", async () => {
    vi.useFakeTimers({ toFake: ["setTimeout", "Date"] });
    const source = makeStatusSource([{ page: 0, pagePrintProgress: 0, pageFeedProgress: 0 }]);
    const abort = new AbortController();

    let settled: unknown;
    const promise = waitForPagesReported(source, 1, {
      pollIntervalMs: 200,
      signal: abort.signal,
    }).then(
      () => (settled = "resolved"),
      (error) => (settled = error),
    );

    await vi.advanceTimersByTimeAsync(300);
    abort.abort();
    await vi.advanceTimersByTimeAsync(200);
    await promise;

    expect(settled).toBeInstanceOf(PrintCancelledError);
  });
});

describe("waitForPrintEndConfirmed", () => {
  afterEach(() => {
    vi.useRealTimers();
  });

  it("confirms a first successful PrintEnd exactly once", async () => {
    const send = vi.fn(async () => true);
    await waitForPrintEndConfirmed(send, {
      pollIntervalMs: 10,
      totalTimeoutMs: 100,
    });
    expect(send).toHaveBeenCalledOnce();
  });

  it("retries serially after busy PrintEnd and confirms once", async () => {
    vi.useFakeTimers({ toFake: ["setTimeout", "Date"] });
    let active = 0;
    let maxActive = 0;
    const send = vi.fn(async () => {
      active += 1;
      maxActive = Math.max(maxActive, active);
      await Promise.resolve();
      active -= 1;
      return send.mock.calls.length > 1;
    });

    const done = waitForPrintEndConfirmed(send, {
      pollIntervalMs: 10,
      totalTimeoutMs: 100,
    });
    await vi.advanceTimersByTimeAsync(10);
    await expect(done).resolves.toBeUndefined();
    expect(send).toHaveBeenCalledTimes(2);
    expect(maxActive).toBe(1);
  });

  it("rejects persistent busy at the total deadline", async () => {
    vi.useFakeTimers({ toFake: ["setTimeout", "Date"] });
    const send = vi.fn(async () => false);
    const done = waitForPrintEndConfirmed(send, {
      pollIntervalMs: 10,
      totalTimeoutMs: 35,
    });
    const expectation = expect(done).rejects.toThrow(/did not confirm/);
    await vi.advanceTimersByTimeAsync(60);
    await expectation;
    expect(send.mock.calls.length).toBeGreaterThan(1);
  });

  it("keeps cancellation/disconnect when the outstanding packet times out", async () => {
    for (const reason of [new PrintCancelledError(), new PrintDisconnectedError()]) {
      const controller = new AbortController();
      let rejectEnd: ((error: unknown) => void) | undefined;
      const send = vi.fn(
        () => new Promise<boolean>((_resolve, reject) => {
          rejectEnd = reject;
        }),
      );
      const done = waitForPrintEndConfirmed(send, {
        pollIntervalMs: 10,
        totalTimeoutMs: 100,
        signal: controller.signal,
      });
      const expectation = expect(done).rejects.toBe(reason);
      controller.abort(reason);
      rejectEnd?.(new Error("packet timeout"));
      await expectation;
    }
  });

  it("settles a missing response without retrying another byte exchange", async () => {
    const send = vi.fn(async () => {
      throw new Error("packet timeout");
    });
    await expect(
      waitForPrintEndConfirmed(send, { pollIntervalMs: 10, totalTimeoutMs: 100 }),
    ).rejects.toThrow("packet timeout");
    expect(send).toHaveBeenCalledOnce();
  });

  it("uses the real B21_V1 task PrintEnd path and confirms only after busy clears", async () => {
    vi.useFakeTimers({ toFake: ["setTimeout", "Date"] });
    const results = [false, false, true];
    const client = { emit: vi.fn() };
    const protocol = {
      printEnd: vi.fn(async () => results.shift() ?? true),
      getClient: () => client,
    };
    const task = new B21V1PrintTask(protocol as never, { totalPages: 1 });

    const done = waitForPrintEndConfirmed(() => task.printEnd(), {
      pollIntervalMs: 10,
      totalTimeoutMs: 100,
    });
    await vi.advanceTimersByTimeAsync(20);
    await expect(done).resolves.toBeUndefined();
    expect(protocol.printEnd).toHaveBeenCalledTimes(3);
    expect(client.emit).toHaveBeenCalledTimes(3);
  });

  it("does not publish a late success after cancellation", async () => {
    const controller = new AbortController();
    let resolveEnd: ((value: boolean) => void) | undefined;
    const send = vi.fn(
      () => new Promise<boolean>((resolve) => {
        resolveEnd = resolve;
      }),
    );
    const done = waitForPrintEndConfirmed(send, {
      pollIntervalMs: 10,
      totalTimeoutMs: 100,
      signal: controller.signal,
    });
    const expectation = expect(done).rejects.toBeInstanceOf(PrintCancelledError);
    controller.abort(new PrintCancelledError());
    resolveEnd?.(true);
    await expectation;
    expect(send).toHaveBeenCalledOnce();
  });

  it("does not publish a late success after disconnect", async () => {
    const controller = new AbortController();
    let resolveEnd: ((value: boolean) => void) | undefined;
    const send = vi.fn(
      () => new Promise<boolean>((resolve) => {
        resolveEnd = resolve;
      }),
    );
    const done = waitForPrintEndConfirmed(send, {
      pollIntervalMs: 10,
      totalTimeoutMs: 100,
      signal: controller.signal,
    });
    const expectation = expect(done).rejects.toBeInstanceOf(PrintDisconnectedError);
    controller.abort(new PrintDisconnectedError());
    resolveEnd?.(true);
    await expectation;
  });

  it("does not accept a true response after the total deadline", async () => {
    vi.useFakeTimers({ toFake: ["setTimeout", "Date"] });
    let resolveEnd: ((value: boolean) => void) | undefined;
    const send = vi.fn(
      () => new Promise<boolean>((resolve) => {
        resolveEnd = resolve;
      }),
    );
    const done = waitForPrintEndConfirmed(send, {
      pollIntervalMs: 10,
      totalTimeoutMs: 20,
    });
    const expectation = expect(done).rejects.toThrow(/did not confirm/);
    await vi.advanceTimersByTimeAsync(30);
    resolveEnd?.(true);
    await expectation;
  });

  it("settles cancellation and stops polling", async () => {
    vi.useFakeTimers({ toFake: ["setTimeout", "Date"] });
    const controller = new AbortController();
    const send = vi.fn(async () => false);
    const done = waitForPrintEndConfirmed(send, {
      pollIntervalMs: 10,
      totalTimeoutMs: 100,
      signal: controller.signal,
    });
    const expectation = expect(done).rejects.toBeInstanceOf(PrintCancelledError);
    controller.abort();
    await vi.advanceTimersByTimeAsync(20);
    await expectation;
  });
});

describe("executeBatchPrintTask", () => {
  it("initializes once, sends ordered rows, waits, and cleans up once", async () => {
    const task = makeTask();
    const started: number[] = [];
    const completed: number[] = [];

    await executeBatchPrintTask(
      task,
      [
        { sourceRow: 2, quantity: 3, times: 3, values: { name: "A" } },
        { sourceRow: 3, quantity: 1, times: 1, values: { name: "B" } },
      ],
      async () => image,
      (row) => started.push(row.sourceRow),
      (row) => completed.push(row.sourceRow),
    );

    expect(task.printInit).toHaveBeenCalledOnce();
    expect(task.printPage).toHaveBeenNthCalledWith(1, image, 3);
    expect(task.printPage).toHaveBeenNthCalledWith(2, image, 1);
    expect(task.waitForPageFinished).toHaveBeenCalledTimes(2);
    expect(task.waitForFinished).toHaveBeenCalledOnce();
    expect(task.printEnd).toHaveBeenCalledOnce();
    expect(started).toEqual([2, 3]);
    expect(completed).toEqual([2, 3]);
  });

  it("ends the task when a row fails and does not send later rows", async () => {
    const task = makeTask();
    vi.mocked(task.printPage).mockRejectedValueOnce(new Error("send failed"));

    await expect(executeBatchPrintTask(
      task,
      [
        { sourceRow: 1, quantity: 1, times: 1, values: {} },
        { sourceRow: 2, quantity: 1, times: 1, values: {} },
      ],
      async () => image,
    )).rejects.toThrow("send failed");

    expect(task.printPage).toHaveBeenCalledOnce();
    expect(task.waitForPageFinished).not.toHaveBeenCalled();
    expect(task.waitForFinished).not.toHaveBeenCalled();
    expect(task.printEnd).toHaveBeenCalledOnce();
  });

  it("does not let a failed printEnd mask the original error", async () => {
    const task = makeTask();
    vi.mocked(task.printPage).mockRejectedValueOnce(new Error("send failed"));
    vi.mocked(task.printEnd).mockRejectedValueOnce(new Error("printEnd failed"));
    const warn = vi.spyOn(console, "warn").mockImplementation(() => undefined);

    await expect(executeBatchPrintTask(
      task,
      [{ sourceRow: 1, quantity: 1, times: 1, values: {} }],
      async () => image,
    )).rejects.toThrow("send failed");

    warn.mockRestore();
  });

  it("fails a successful batch when printEnd is not confirmed", async () => {
    const task = makeTask();
    vi.mocked(task.printEnd).mockResolvedValueOnce(false);

    await expect(executeBatchPrintTask(
      task,
      [{ sourceRow: 1, quantity: 1, times: 1, values: {} }],
      async () => image,
    )).rejects.toThrow(/did not confirm the end of the print task/);
    expect(task.printEnd).toHaveBeenCalledOnce();
  });

  it("fails a successful batch when printEnd throws", async () => {
    const task = makeTask();
    vi.mocked(task.printEnd).mockRejectedValueOnce(new Error("printEnd failed"));

    await expect(executeBatchPrintTask(
      task,
      [{ sourceRow: 1, quantity: 1, times: 1, values: {} }],
      async () => image,
    )).rejects.toThrow(/did not confirm the end of the print task: printEnd failed/);
    expect(task.printEnd).toHaveBeenCalledOnce();
  });

  it("keeps the original error when cleanup also reports unconfirmed/failed", async () => {
    const task = makeTask();
    vi.mocked(task.printPage).mockRejectedValueOnce(new Error("send failed"));
    vi.mocked(task.printEnd).mockResolvedValueOnce(false);
    const warn = vi.spyOn(console, "warn").mockImplementation(() => undefined);

    await expect(executeBatchPrintTask(
      task,
      [{ sourceRow: 1, quantity: 1, times: 1, values: {} }],
      async () => image,
    )).rejects.toThrow("send failed");
    expect(warn).toHaveBeenCalled();
    warn.mockRestore();
  });

  it("uses a single selected page's source page, not its logical row, on encode failure", async () => {
    const task = makeTask();
    let thrown: unknown;
    try {
      await executeBatchPrintTask(
        task,
        [{
          sourceRow: 1, quantity: 1, times: 1, values: {},
          pdfPageMode: "pages", pdfPageId: "p2", pdfSourcePage: 2,
        }],
        async () => { throw new Error("encode failed"); },
      );
    } catch (error) {
      thrown = error;
    }

    expect(printFailureFromError(thrown)).toEqual({ sourcePage: 2, detail: "encode failed" });
    expect((thrown as Error).message).toBe("PDF 第 2 页：encode failed");
    expect(printFailureText("en", printFailureFromError(thrown))).toBe("PDF page 2: encode failed");
    expect(task.printPage).not.toHaveBeenCalled();
    expect(task.printEnd).toHaveBeenCalledOnce();
  });

  it("attaches the failing row's source PDF page to printPage failures", async () => {
    const task = makeTask();
    vi.mocked(task.printPage).mockImplementation(async () => {
      if (vi.mocked(task.printPage).mock.calls.length === 2) {
        throw new Error("Simulated transfer interrupted");
      }
    });
    const rows = [
      { sourceRow: 1, quantity: 1, times: 1, values: {}, pdfSourcePage: 1 },
      { sourceRow: 2, quantity: 1, times: 1, values: {}, pdfSourcePage: 2 },
      { sourceRow: 3, quantity: 1, times: 1, values: {}, pdfSourcePage: 3 },
    ];
    let thrown: unknown;
    try {
      await executeBatchPrintTask(task, rows, async () => image);
    } catch (error) {
      thrown = error;
    }

    const failure = printFailureFromError(thrown);
    expect(failure).toEqual({ sourcePage: 2, detail: "Simulated transfer interrupted" });
    expect(printFailureText("zh_cn", failure)).toBe("PDF 第 2 页：Simulated transfer interrupted");
    expect(printFailureText("en", failure)).toBe("PDF page 2: Simulated transfer interrupted");
    expect(task.printPage).toHaveBeenCalledTimes(2);
    expect(task.waitForPageFinished).toHaveBeenCalledTimes(1);
    expect(task.printEnd).toHaveBeenCalledOnce();
  });

  it("attaches the failing row's source PDF page to waitForPageFinished failures", async () => {
    const task = makeTask();
    vi.mocked(task.waitForPageFinished).mockRejectedValueOnce(new Error("page wait failed"));
    let thrown: unknown;
    try {
      await executeBatchPrintTask(
        task,
        [{ sourceRow: 1, quantity: 1, times: 1, values: {}, pdfSourcePage: 2 }],
        async () => image,
      );
    } catch (error) {
      thrown = error;
    }

    expect(printFailureFromError(thrown)).toEqual({ sourcePage: 2, detail: "page wait failed" });
    expect(printFailureText("en", printFailureFromError(thrown))).toBe("PDF page 2: page wait failed");
    expect(task.printEnd).toHaveBeenCalledOnce();
  });

  it("keeps cancellation a cancellation without adding a source page", async () => {
    const task = makeTask();
    const cancelled = new PrintCancelledError();
    vi.mocked(task.waitForPageFinished).mockRejectedValueOnce(cancelled);

    await expect(executeBatchPrintTask(
      task,
      [{ sourceRow: 1, quantity: 1, times: 1, values: {}, pdfSourcePage: 2 }],
      async () => image,
    )).rejects.toBe(cancelled);

    expect(cancelled.message).toBe("Print cancelled");
    expect(printFailureFromError(cancelled)).toEqual({ reason: { code: "cancelled" } });
    expect(task.printEnd).toHaveBeenCalledOnce();
  });

  it("does not add a source page to task-level failures or non-PDF rows", async () => {
    const initTask = makeTask();
    vi.mocked(initTask.printInit).mockRejectedValueOnce(new Error("init failed"));
    let initError: unknown;
    try {
      await executeBatchPrintTask(
        initTask,
        [{ sourceRow: 1, quantity: 1, times: 1, values: {}, pdfSourcePage: 2 }],
        async () => image,
      );
    } catch (error) {
      initError = error;
    }
    expect(initError).toBeInstanceOf(Error);
    expect(initError).not.toBeInstanceOf(AppPrintError);
    expect(printFailureFromError(initError)).toBeUndefined();

    const finishTask = makeTask();
    vi.mocked(finishTask.waitForFinished).mockRejectedValueOnce(new Error("finish failed"));
    let finishError: unknown;
    try {
      await executeBatchPrintTask(
        finishTask,
        [{ sourceRow: 1, quantity: 1, times: 1, values: {}, pdfSourcePage: 2 }],
        async () => image,
      );
    } catch (error) {
      finishError = error;
    }
    expect(finishError).not.toBeInstanceOf(AppPrintError);
    expect(printFailureFromError(finishError)).toBeUndefined();

    const plainTask = makeTask();
    vi.mocked(plainTask.printPage).mockRejectedValueOnce(new Error("send failed"));
    let plainError: unknown;
    try {
      await executeBatchPrintTask(
        plainTask,
        [{ sourceRow: 1, quantity: 1, times: 1, values: {} }],
        async () => image,
      );
    } catch (error) {
      plainError = error;
    }
    expect(plainError).toBeInstanceOf(Error);
    expect(plainError).not.toBeInstanceOf(AppPrintError);
    expect(printFailureFromError(plainError)).toBeUndefined();
  });

  it("does not duplicate a page already carried by a render failure", async () => {
    const task = makeTask();
    const original = new AppPrintError("raw render failure", {
      reason: { code: "pdf-output", problem: { code: "render", page: 2, detail: "damaged page two" } },
    });
    let thrown: unknown;
    try {
      await executeBatchPrintTask(
        task,
        [{ sourceRow: 1, quantity: 1, times: 1, values: {}, pdfSourcePage: 2 }],
        async () => { throw original; },
      );
    } catch (error) {
      thrown = error;
    }

    expect(thrown).toBe(original);
    const failure = printFailureFromError(thrown);
    expect(failure).toEqual({
      reason: { code: "pdf-output", problem: { code: "render", page: 2, detail: "damaged page two" } },
    });
    expect(printFailureText("zh_cn", failure).match(/PDF 第 2 页/g)).toHaveLength(1);
    expect(withPrintFailureSourcePage(failure!, 2)).toBe(failure);
  });

  it("locates the second output position and B file page 1 when two files share source page 1", async () => {
    const task = makeTask();
    vi.mocked(task.printPage).mockImplementation(async () => {
      if (vi.mocked(task.printPage).mock.calls.length === 2) {
        throw new Error("Simulated transfer interrupted");
      }
    });
    const rows = [
      {
        sourceRow: 1, quantity: 1, times: 1, values: {},
        pdfPageMode: "pages" as const, pdfPageId: "a", pdfSourcePage: 1, pdfPageCount: 1,
        pdfPageFileName: "warehouse-A.pdf",
      },
      {
        sourceRow: 2, quantity: 1, times: 1, values: {},
        pdfPageMode: "pages" as const, pdfPageId: "b", pdfSourcePage: 1, pdfPageCount: 1,
        pdfPageFileName: "warehouse-B.pdf",
      },
    ];
    let thrown: unknown;
    try {
      await executeBatchPrintTask(task, rows, async () => image);
    } catch (error) {
      thrown = error;
    }

    expect(thrown).toBeInstanceOf(AppPrintError);
    expect(thrown).not.toBeInstanceOf(PrintCancelledError);
    const failure = printFailureFromError(thrown);
    expect(failure).toEqual({
      sourcePage: 1,
      outputPosition: 2,
      outputCount: 2,
      sourceFile: "warehouse-B.pdf",
      detail: "Simulated transfer interrupted",
    });
    const zh = printFailureText("zh_cn", failure);
    expect(zh).toBe(
      "PDF 第 1 页（第 2 / 2 个输出位置，warehouse-B.pdf）：Simulated transfer interrupted",
    );
    expect(zh.match(/PDF 第 1 页/g)).toHaveLength(1);
    const en = printFailureText("en", failure);
    expect(en).toBe(
      "PDF page 1 (Output position 2 of 2, warehouse-B.pdf): Simulated transfer interrupted",
    );
    expect(en.match(/PDF page 1/g)).toHaveLength(1);
    expect(task.printPage).toHaveBeenCalledTimes(2);
    expect(task.waitForPageFinished).toHaveBeenCalledTimes(1);
    expect(task.printEnd).toHaveBeenCalledOnce();
  });

  it("keeps the output position unique when both source files have the same name", async () => {
    const task = makeTask();
    vi.mocked(task.waitForPageFinished).mockRejectedValueOnce(new Error("page wait failed"));
    const rows = [
      {
        sourceRow: 1, quantity: 1, times: 1, values: {},
        pdfPageMode: "pages" as const, pdfPageId: "a", pdfSourcePage: 1, pdfPageCount: 1,
        pdfPageFileName: "warehouse.pdf",
      },
      {
        sourceRow: 2, quantity: 1, times: 1, values: {},
        pdfPageMode: "pages" as const, pdfPageId: "b", pdfSourcePage: 1, pdfPageCount: 1,
        pdfPageFileName: "warehouse.pdf",
      },
    ];
    let thrown: unknown;
    try {
      await executeBatchPrintTask(task, rows, async () => image);
    } catch (error) {
      thrown = error;
    }

    const failure = printFailureFromError(thrown);
    expect(failure).toMatchObject({
      sourcePage: 1, outputPosition: 1, outputCount: 2, sourceFile: "warehouse.pdf",
      detail: "page wait failed",
    });
    expect(printFailureText("zh_cn", failure)).toContain("第 1 / 2 个输出位置");
    expect(printFailureText("en", failure)).toContain("Output position 1 of 2");
  });

  it("keeps a singleton paged row's single-source page prefix unchanged", async () => {
    const task = makeTask();
    vi.mocked(task.printPage).mockRejectedValueOnce(new Error("encode failed"));
    const rows = [{
      sourceRow: 1, quantity: 1, times: 1, values: {},
      pdfPageMode: "pages" as const, pdfPageId: "p2", pdfSourcePage: 2,
    }];
    let thrown: unknown;
    try {
      await executeBatchPrintTask(task, rows, async () => image);
    } catch (error) {
      thrown = error;
    }

    const failure = printFailureFromError(thrown);
    expect(failure).toEqual({ sourcePage: 2, detail: "encode failed" });
    expect((thrown as Error).message).toBe("PDF 第 2 页：encode failed");
    expect(printFailureText("en", failure)).toBe("PDF page 2: encode failed");
  });

  it("keeps cancellation and the concrete disconnect type with a paged row location", async () => {
    const cancelledTask = makeTask();
    const cancelled = new PrintCancelledError();
    vi.mocked(cancelledTask.waitForPageFinished)
      .mockResolvedValueOnce(undefined)
      .mockRejectedValueOnce(cancelled);
    const rows = [
      {
        sourceRow: 1, quantity: 1, times: 1, values: {},
        pdfPageMode: "pages" as const, pdfPageId: "a", pdfSourcePage: 1, pdfPageCount: 1,
        pdfPageFileName: "warehouse-A.pdf",
      },
      {
        sourceRow: 2, quantity: 1, times: 1, values: {},
        pdfPageMode: "pages" as const, pdfPageId: "b", pdfSourcePage: 1, pdfPageCount: 1,
        pdfPageFileName: "warehouse-B.pdf",
      },
    ];
    await expect(executeBatchPrintTask(cancelledTask, rows, async () => image))
      .rejects.toBe(cancelled);
    expect(printFailureFromError(cancelled)).toEqual({ reason: { code: "cancelled" } });

    const disconnectedTask = makeTask();
    const disconnected = new PrintDisconnectedError();
    vi.mocked(disconnectedTask.waitForPageFinished)
      .mockResolvedValueOnce(undefined)
      .mockRejectedValueOnce(disconnected);
    let thrown: unknown;
    try {
      await executeBatchPrintTask(disconnectedTask, rows, async () => image);
    } catch (error) {
      thrown = error;
    }
    expect(thrown).toBe(disconnected);
    expect(thrown).toBeInstanceOf(PrintDisconnectedError);
    expect(printFailureFromError(thrown)).toMatchObject({
      sourcePage: 1,
      outputPosition: 2,
      outputCount: 2,
      sourceFile: "warehouse-B.pdf",
      reason: { code: "disconnected" },
    });
    expect((thrown as Error).message).toContain("PDF 第 1 页");
    expect(printFailureText("en", printFailureFromError(thrown)))
      .toContain("Printer disconnected during printing");
  });

  it("locates the failing CSV source row and two.pdf when rows share the PDF page", async () => {
    const task = makeTask();
    vi.mocked(task.printPage).mockImplementation(async () => {
      if (vi.mocked(task.printPage).mock.calls.length === 2) {
        throw new Error("Simulated transfer interrupted");
      }
    });
    const rows = [
      {
        sourceRow: 1, quantity: 2, times: 2, values: { sku: "A" },
        pdfPageMode: "csv" as const, pdfPageId: "p2", pdfSourcePage: 2, pdfPageCount: 2,
        pdfPageFileName: "two.pdf",
      },
      {
        sourceRow: 3, quantity: 3, times: 3, values: { sku: "C" },
        pdfPageMode: "csv" as const, pdfPageId: "p2", pdfSourcePage: 2, pdfPageCount: 2,
        pdfPageFileName: "two.pdf",
      },
    ];
    let thrown: unknown;
    try {
      await executeBatchPrintTask(task, rows, async () => image);
    } catch (error) {
      thrown = error;
    }

    expect(thrown).toBeInstanceOf(AppPrintError);
    const failure = printFailureFromError(thrown);
    expect(failure).toEqual({
      sourcePage: 2,
      row: 3,
      sourceFile: "two.pdf",
      detail: "Simulated transfer interrupted",
    });
    expect(failure).not.toHaveProperty("outputPosition");
    expect(failure).not.toHaveProperty("outputCount");
    const zh = printFailureText("zh_cn", failure);
    expect(zh).toBe("第 3 行（PDF 第 2 页，two.pdf）：Simulated transfer interrupted");
    expect(zh.match(/第 3 行/g)).toHaveLength(1);
    expect(zh.match(/PDF 第 2 页/g)).toHaveLength(1);
    expect(zh).not.toMatch(/个输出位置/);
    const en = printFailureText("en", failure);
    expect(en).toBe("Row 3 (PDF page 2, two.pdf): Simulated transfer interrupted");
    expect(en.match(/Row 3/g)).toHaveLength(1);
    expect(en.match(/PDF page 2/g)).toHaveLength(1);
    expect(en).not.toMatch(/Output position/);
    expect(task.printPage).toHaveBeenCalledTimes(2);
    expect(task.waitForPageFinished).toHaveBeenCalledTimes(1);
    expect(task.printEnd).toHaveBeenCalledOnce();
  });

  it("keeps a selected CSV source row exact on wait failures instead of an output position", async () => {
    const task = makeTask();
    vi.mocked(task.waitForPageFinished).mockRejectedValueOnce(new Error("page wait failed"));
    let thrown: unknown;
    try {
      await executeBatchPrintTask(task, [{
        sourceRow: 5, quantity: 2, times: 2, values: { sku: "E" },
        pdfPageMode: "csv", pdfPageId: "p2", pdfSourcePage: 2, pdfPageCount: 2,
        pdfPageFileName: "two.pdf",
      }], async () => image);
    } catch (error) {
      thrown = error;
    }

    const failure = printFailureFromError(thrown);
    expect(failure).toEqual({
      sourcePage: 2,
      row: 5,
      sourceFile: "two.pdf",
      detail: "page wait failed",
    });
    const zh = printFailureText("zh_cn", failure);
    expect(zh).toBe("第 5 行（PDF 第 2 页，two.pdf）：page wait failed");
    expect(zh).not.toMatch(/第 1 行|个输出位置/);
    const en = printFailureText("en", failure);
    expect(en).toBe("Row 5 (PDF page 2, two.pdf): page wait failed");
    expect(en).not.toMatch(/Row 1|Output position/);
  });

  it("keeps a structured CSV row failure's row and page prefix once", async () => {
    const task = makeTask();
    const original = new AppPrintError("raw structured failure", {
      reason: { code: "qr", row: 3, sourcePage: 2, issue: "numeric" },
    });
    let thrown: unknown;
    try {
      await executeBatchPrintTask(task, [{
        sourceRow: 3, quantity: 3, times: 3, values: { sku: "C" },
        pdfPageMode: "csv", pdfPageId: "p2", pdfSourcePage: 2, pdfPageCount: 2,
        pdfPageFileName: "two.pdf",
      }], async () => { throw original; });
    } catch (error) {
      thrown = error;
    }

    expect(thrown).toBe(original);
    const failure = printFailureFromError(thrown)!;
    expect(failure).toEqual({
      sourceFile: "two.pdf",
      reason: { code: "qr", row: 3, sourcePage: 2, issue: "numeric" },
    });
    expect(failure).not.toHaveProperty("row");
    expect(failure).not.toHaveProperty("outputPosition");
    const zh = printFailureText("zh_cn", failure);
    expect(zh).toBe("第 3 行（PDF 第 2 页，two.pdf）：数字模式仅支持数字 0–9。");
    expect(zh.match(/第 3 行/g)).toHaveLength(1);
    expect(zh.match(/PDF 第 2 页/g)).toHaveLength(1);
    const en = printFailureText("en", failure);
    expect(en).toBe("Row 3 (PDF page 2, two.pdf): Numeric mode accepts digits 0–9 only.");
    expect(en.match(/Row 3/g)).toHaveLength(1);
    expect(en.match(/PDF page 2/g)).toHaveLength(1);
  });
});
