import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import {
  executeBatchPrintTask,
  waitForPrintEndConfirmed,
  PrintCancelledError,
  PrintDisconnectedError,
  type PrintTaskPort,
} from "$/printer";

type TestImage = Parameters<PrintTaskPort["printPage"]>[0];

const image = (marker: string | number = "image"): TestImage =>
  ({ marker }) as unknown as TestImage;

const row = (sourceRow: number, quantity: number) => ({
  sourceRow,
  quantity,
  times: quantity,
  values: { sourceRow: String(sourceRow) },
});

const makeTask = (events: string[] = []): PrintTaskPort => ({
  printInit: vi.fn(async () => {
    events.push("init");
  }),
  printPage: vi.fn(async (_image: TestImage, quantity = 1) => {
    events.push(`page:${quantity}`);
  }),
  waitForPageFinished: vi.fn(async () => {
    events.push("wait-page");
  }),
  waitForFinished: vi.fn(async () => {
    events.push("wait-finished");
  }),
  printEnd: vi.fn(async (primaryError?: unknown) => {
    events.push(primaryError === undefined ? "end:clean" : "end:error");
    return true;
  }),
});

beforeEach(() => {
  vi.useFakeTimers({ toFake: ["setTimeout", "Date"] });
  vi.setSystemTime(0);
});

afterEach(() => {
  vi.useRealTimers();
  vi.restoreAllMocks();
});

describe("executeBatchPrintTask production behavior", () => {
  it("initializes once, sends ordered rows and copies, waits, and ends once", async () => {
    const events: string[] = [];
    const task = makeTask(events);
    const first = image("first");
    const second = image("second");

    await executeBatchPrintTask(
      task,
      [row(2, 3), row(4, 1)],
      async (current) => {
        events.push(`encode:${current.sourceRow}`);
        return current.sourceRow === 2 ? first : second;
      },
      (current) => events.push(`start:${current.sourceRow}`),
      (current) => events.push(`done:${current.sourceRow}`),
    );

    expect(events).toEqual([
      "init",
      "start:2",
      "encode:2",
      "page:3",
      "wait-page",
      "done:2",
      "start:4",
      "encode:4",
      "page:1",
      "wait-page",
      "done:4",
      "wait-finished",
      "end:clean",
    ]);
    expect(task.printInit).toHaveBeenCalledOnce();
    expect(task.printPage).toHaveBeenCalledTimes(2);
    expect(task.printPage).toHaveBeenNthCalledWith(1, first, 3);
    expect(task.printPage).toHaveBeenNthCalledWith(2, second, 1);
    expect(task.waitForPageFinished).toHaveBeenCalledTimes(2);
    expect(task.waitForFinished).toHaveBeenCalledOnce();
    expect(task.printEnd).toHaveBeenCalledOnce();
    expect(vi.mocked(task.printEnd).mock.calls[0][0]).toBeUndefined();
  });

  it("stops at an explicit row rejection and ends once with that same error", async () => {
    const task = makeTask();
    const rejected = new Error("printer explicitly rejected the page");
    vi.mocked(task.printPage)
      .mockResolvedValueOnce(undefined)
      .mockRejectedValueOnce(rejected);

    await expect(
      executeBatchPrintTask(task, [row(1, 2), row(2, 5), row(3, 1)], async () => image()),
    ).rejects.toBe(rejected);

    expect(task.printInit).toHaveBeenCalledOnce();
    expect(task.printPage).toHaveBeenCalledTimes(2);
    expect(vi.mocked(task.printPage).mock.calls.map(call => call[1])).toEqual([2, 5]);
    expect(task.waitForPageFinished).toHaveBeenCalledOnce();
    expect(task.waitForFinished).not.toHaveBeenCalled();
    expect(task.printEnd).toHaveBeenCalledOnce();
    expect(vi.mocked(task.printEnd).mock.calls[0][0]).toBe(rejected);
  });

  it.each([
    ["cancellation", () => new PrintCancelledError()],
    ["disconnect", () => new PrintDisconnectedError()],
  ])(
    "keeps %s after earlier copies were sent without resending or touching later rows",
    async (_label, makeReason) => {
      const task = makeTask();
      const reason = makeReason();
      vi.mocked(task.waitForPageFinished)
        .mockResolvedValueOnce(undefined)
        .mockRejectedValueOnce(reason);
      const encoded: string[] = [];

      await expect(
        executeBatchPrintTask(
          task,
          [row(1, 2), row(2, 1), row(3, 4)],
          async (current) => {
            encoded.push(`row:${current.sourceRow}`);
            return image(current.sourceRow);
          },
        ),
      ).rejects.toBe(reason);

      expect(encoded).toEqual(["row:1", "row:2"]);
      expect(task.printInit).toHaveBeenCalledOnce();
      expect(vi.mocked(task.printPage).mock.calls.map(call => call[1])).toEqual([2, 1]);
      expect(task.waitForPageFinished).toHaveBeenCalledTimes(2);
      expect(task.waitForFinished).not.toHaveBeenCalled();
      expect(task.printEnd).toHaveBeenCalledOnce();
      expect(vi.mocked(task.printEnd).mock.calls[0][0]).toBe(reason);
    },
  );

  it("keeps the cancellation error when cleanup also fails", async () => {
    const task = makeTask();
    const cancelled = new PrintCancelledError();
    vi.mocked(task.waitForPageFinished).mockRejectedValueOnce(cancelled);
    vi.mocked(task.printEnd).mockRejectedValueOnce(new Error("cleanup failed"));
    const warn = vi.spyOn(console, "warn").mockImplementation(() => undefined);

    await expect(
      executeBatchPrintTask(task, [row(1, 1)], async () => image()),
    ).rejects.toBe(cancelled);

    expect(task.printEnd).toHaveBeenCalledOnce();
    expect(vi.mocked(task.printEnd).mock.calls[0][0]).toBe(cancelled);
    expect(warn).toHaveBeenCalledOnce();
  });

  it("does not resend copies when the end of the task is unconfirmed", async () => {
    const task = makeTask();
    vi.mocked(task.printEnd).mockResolvedValueOnce(false);

    await expect(
      executeBatchPrintTask(task, [row(1, 4)], async () => image()),
    ).rejects.toThrow(/did not confirm the end of the print task/);

    expect(task.printInit).toHaveBeenCalledOnce();
    expect(task.printPage).toHaveBeenCalledOnce();
    expect(vi.mocked(task.printPage).mock.calls[0][1]).toBe(4);
    expect(task.waitForFinished).toHaveBeenCalledOnce();
    expect(task.printEnd).toHaveBeenCalledOnce();
  });

  it("keeps the first page error when printEnd also throws", async () => {
    const task = makeTask();
    const first = new Error("transfer interrupted");
    vi.mocked(task.printPage).mockRejectedValueOnce(first);
    vi.mocked(task.printEnd).mockRejectedValueOnce(new Error("printEnd cleanup failed"));
    const warn = vi.spyOn(console, "warn").mockImplementation(() => undefined);

    await expect(
      executeBatchPrintTask(task, [row(1, 1), row(2, 1)], async () => image()),
    ).rejects.toBe(first);

    expect(task.printInit).toHaveBeenCalledOnce();
    expect(task.printPage).toHaveBeenCalledOnce();
    expect(task.waitForPageFinished).not.toHaveBeenCalled();
    expect(task.waitForFinished).not.toHaveBeenCalled();
    expect(task.printEnd).toHaveBeenCalledOnce();
    expect(vi.mocked(task.printEnd).mock.calls[0][0]).toBe(first);
    expect(warn).toHaveBeenCalledOnce();
  });

  it("keeps the first page error when printEnd reports unconfirmed", async () => {
    const task = makeTask();
    const first = new Error("send failed");
    vi.mocked(task.printPage).mockRejectedValueOnce(first);
    vi.mocked(task.printEnd).mockResolvedValueOnce(false);
    const warn = vi.spyOn(console, "warn").mockImplementation(() => undefined);

    await expect(
      executeBatchPrintTask(task, [row(1, 1), row(2, 1)], async () => image()),
    ).rejects.toBe(first);

    expect(task.printPage).toHaveBeenCalledOnce();
    expect(task.printEnd).toHaveBeenCalledOnce();
    expect(vi.mocked(task.printEnd).mock.calls[0][0]).toBe(first);
    expect(warn).toHaveBeenCalledOnce();
  });

  it("reports the cleanup error when all rows succeeded but printEnd throws", async () => {
    const task = makeTask();
    vi.mocked(task.printEnd).mockRejectedValueOnce(new Error("printEnd transport failed"));

    await expect(
      executeBatchPrintTask(task, [row(1, 2)], async () => image()),
    ).rejects.toThrow(/did not confirm the end of the print task: printEnd transport failed/);

    expect(task.printPage).toHaveBeenCalledOnce();
    expect(task.printEnd).toHaveBeenCalledOnce();
  });

  it.each([
    ["single-copy failure", 1, () => new Error("page write failed")],
    ["multi-copy failure", 3, () => new Error("page write failed")],
    ["multi-copy cancellation", 3, () => new PrintCancelledError()],
  ] as const)(
    "does not resend when printPage is still in flight and fails with %s",
    async (_label, quantity, makeError) => {
      const events: string[] = [];
      const task = makeTask(events);
      const failure = makeError();
      let rejectPage!: (reason: unknown) => void;
      let pageStarted!: () => void;
      const started = new Promise<void>((resolve) => { pageStarted = resolve; });
      vi.mocked(task.printPage).mockImplementationOnce((_image, sent = 1) => {
        events.push(`page-start:${sent}`);
        return new Promise<void>((_resolve, reject) => {
          rejectPage = reject;
          pageStarted();
        });
      });

      const running = executeBatchPrintTask(
        task,
        [row(1, quantity), row(2, 1)],
        async (current) => {
          events.push(`encode:${current.sourceRow}`);
          return image(current.sourceRow);
        },
        (current) => events.push(`start:${current.sourceRow}`),
        (current) => events.push(`done:${current.sourceRow}`),
      );
      const expectation = expect(running).rejects.toBe(failure);
      await started;

      expect(events).toEqual(["init", "start:1", "encode:1", `page-start:${quantity}`]);
      expect(task.waitForPageFinished).not.toHaveBeenCalled();
      expect(task.waitForFinished).not.toHaveBeenCalled();
      expect(task.printEnd).not.toHaveBeenCalled();

      rejectPage(failure);
      await expectation;

      expect(task.printPage).toHaveBeenCalledOnce();
      expect(vi.mocked(task.printPage).mock.calls[0][1]).toBe(quantity);
      expect(task.waitForPageFinished).not.toHaveBeenCalled();
      expect(task.waitForFinished).not.toHaveBeenCalled();
      expect(task.printEnd).toHaveBeenCalledOnce();
      expect(vi.mocked(task.printEnd).mock.calls[0][0]).toBe(failure);
      expect(events).not.toContain("start:2");
      expect(events).not.toContain("encode:2");
      expect(events).not.toContain("done:1");
      expect(events[events.length - 1]).toBe("end:error");
    },
  );

  it("keeps an in-flight cancellation as first error when cleanup disconnects before writing", async () => {
    const task = makeTask();
    const cancelled = new PrintCancelledError();
    const cleanup = new PrintDisconnectedError("end transport closed before write");
    let rejectPage!: (reason: unknown) => void;
    let pageStarted!: () => void;
    const started = new Promise<void>((resolve) => { pageStarted = resolve; });
    vi.mocked(task.printPage).mockImplementationOnce(() => {
      pageStarted();
      return new Promise<void>((_resolve, reject) => { rejectPage = reject; });
    });
    vi.mocked(task.printEnd).mockRejectedValueOnce(cleanup);
    const warn = vi.spyOn(console, "warn").mockImplementation(() => undefined);

    const running = executeBatchPrintTask(task, [row(1, 2), row(2, 1)], async () => image());
    const expectation = expect(running).rejects.toBe(cancelled);
    await started;
    rejectPage(cancelled);
    await expectation;

    expect(task.printInit).toHaveBeenCalledOnce();
    expect(task.printPage).toHaveBeenCalledOnce();
    expect(vi.mocked(task.printPage).mock.calls[0][1]).toBe(2);
    expect(task.waitForPageFinished).not.toHaveBeenCalled();
    expect(task.waitForFinished).not.toHaveBeenCalled();
    expect(task.printEnd).toHaveBeenCalledOnce();
    expect(vi.mocked(task.printEnd).mock.calls[0][0]).toBe(cancelled);
    expect(warn).toHaveBeenCalledOnce();
    expect(warn.mock.calls[0][1]).toBe(cleanup);
  });

  it("keeps the pre-write init disconnect when cleanup also disconnects before writing", async () => {
    const task = makeTask();
    const first = new PrintDisconnectedError("init transport closed before write");
    const cleanup = new PrintDisconnectedError("end transport closed before write");
    vi.mocked(task.printInit).mockRejectedValueOnce(first);
    vi.mocked(task.printEnd).mockRejectedValueOnce(cleanup);
    const warn = vi.spyOn(console, "warn").mockImplementation(() => undefined);

    await expect(
      executeBatchPrintTask(task, [row(1, 2)], async () => image()),
    ).rejects.toBe(first);

    expect(task.printInit).toHaveBeenCalledOnce();
    expect(task.printPage).not.toHaveBeenCalled();
    expect(task.waitForPageFinished).not.toHaveBeenCalled();
    expect(task.waitForFinished).not.toHaveBeenCalled();
    expect(task.printEnd).toHaveBeenCalledOnce();
    expect(vi.mocked(task.printEnd).mock.calls[0][0]).toBe(first);
    expect(warn).toHaveBeenCalledOnce();
    expect(warn.mock.calls[0][1]).toBe(cleanup);
  });
});

describe("waitForPrintEndConfirmed production behavior", () => {
  it("confirms after serial busy replies using the deterministic clock", async () => {
    const events: string[] = [];
    const remaining: number[] = [];
    let active = 0;
    let maxActive = 0;
    let calls = 0;
    const send = vi.fn(async () => {
      calls += 1;
      active += 1;
      maxActive = Math.max(maxActive, active);
      events.push(`send:${calls}`);
      await Promise.resolve();
      active -= 1;
      return calls === 3;
    });

    const done = waitForPrintEndConfirmed(send, {
      pollIntervalMs: 10,
      totalTimeoutMs: 100,
      onBeforeSend: (ms) => remaining.push(ms),
      onWaiting: () => events.push("waiting"),
      onConfirmed: () => events.push("confirmed"),
    });

    await vi.advanceTimersByTimeAsync(20);
    await expect(done).resolves.toBeUndefined();

    expect(events).toEqual(["send:1", "waiting", "send:2", "waiting", "send:3", "confirmed"]);
    expect(remaining).toEqual([100, 90, 80]);
    expect(send).toHaveBeenCalledTimes(3);
    expect(maxActive).toBe(1);
  });

  it("settles an explicit PrintEnd rejection after one exchange without retry", async () => {
    const send = vi.fn(async () => {
      throw new Error("printer rejected end request");
    });

    await expect(
      waitForPrintEndConfirmed(send, { pollIntervalMs: 10, totalTimeoutMs: 100 }),
    ).rejects.toThrow(/printer rejected end request/);

    await vi.advanceTimersByTimeAsync(500);
    expect(send).toHaveBeenCalledOnce();
  });

  it("keeps cancellation and disconnect reasons without retrying PrintEnd", async () => {
    for (const reason of [new PrintCancelledError(), new PrintDisconnectedError()]) {
      const controller = new AbortController();
      let settle: ((value: boolean) => void) | undefined;
      const send = vi.fn(() => new Promise<boolean>((resolve) => {
        settle = resolve;
      }));
      const done = waitForPrintEndConfirmed(send, {
        pollIntervalMs: 10,
        totalTimeoutMs: 100,
        signal: controller.signal,
      });
      const expectation = expect(done).rejects.toBe(reason);

      controller.abort(reason);
      await expectation;
      expect(send).toHaveBeenCalledOnce();

      settle?.(true);
      await vi.advanceTimersByTimeAsync(200);
      expect(send).toHaveBeenCalledOnce();
    }
  });

  it("does not retry a timed-out PrintEnd exchange", async () => {
    const send = vi.fn(async () => {
      throw new Error("packet timeout");
    });

    await expect(
      waitForPrintEndConfirmed(send, { pollIntervalMs: 10, totalTimeoutMs: 100 }),
    ).rejects.toThrow("packet timeout");

    await vi.advanceTimersByTimeAsync(200);
    expect(send).toHaveBeenCalledOnce();
  });

  it("bounds persistent busy PrintEnd polling at the total deadline without confirming", async () => {
    let active = 0;
    let maxActive = 0;
    const send = vi.fn(async () => {
      active += 1;
      maxActive = Math.max(maxActive, active);
      await Promise.resolve();
      active -= 1;
      return false;
    });
    const done = waitForPrintEndConfirmed(send, {
      pollIntervalMs: 10,
      totalTimeoutMs: 35,
    });
    const expectation = expect(done).rejects.toThrow(/did not confirm/);

    await vi.advanceTimersByTimeAsync(60);
    await expectation;

    expect(send).toHaveBeenCalledTimes(4);
    expect(maxActive).toBe(1);
  });

  it("keeps a printEnd disconnect before writing without retrying the exchange", async () => {
    const disconnected = new PrintDisconnectedError("end transport closed before write");
    const send = vi.fn(async () => {
      throw disconnected;
    });

    await expect(
      waitForPrintEndConfirmed(send, { pollIntervalMs: 10, totalTimeoutMs: 100 }),
    ).rejects.toBe(disconnected);

    await vi.advanceTimersByTimeAsync(200);
    expect(send).toHaveBeenCalledOnce();
  });
});
