import { describe, expect, it } from "vitest";
import { getPrinterMetaById, printTaskNames, type PrinterModelMeta } from "@mmote/niimbluelib";
import {
  DEFAULT_PRINT_TASK_NAME,
  FALLBACK_PRINT_TASK_NAME,
  PRINT_TASK_NAMES,
  defaultPrintTaskSelection,
  detectClientPrintTaskName,
  detectPrintTaskName,
  effectivePrintTaskName,
  initialPrintTaskSelection,
  resolvePrintTaskName,
  selectPrintTask,
  togglePrintTaskLock,
} from "$/utils/print_task";
import type { StoredPreviewProps, StoredPreviewRead } from "$/utils/preview_lock_storage";

const read = (props: StoredPreviewProps): StoredPreviewRead => ({ ok: true, props, found: true });
const model = (name: string) =>
  getPrinterMetaById(
    name === "D110_M" ? 2320 : name === "D11" ? 512 : name === "B1" ? 4096 : 7424,
  ) as PrinterModelMeta;

describe("actual print task consumption through the adapter", () => {
  it("keeps the dialog's default B1 and the legacy print fallback D110", () => {
    expect(DEFAULT_PRINT_TASK_NAME).toBe("B1");
    expect(FALLBACK_PRINT_TASK_NAME).toBe("D110");
    expect(PRINT_TASK_NAMES).toEqual(printTaskNames);
    expect(resolvePrintTaskName(undefined, undefined)).toBe("D110");
    expect(effectivePrintTaskName(defaultPrintTaskSelection(), undefined)).toBe("B1");
  });

  it("follows late protocol/model information including protocol 0 and unknown models", () => {
    const d110m = getPrinterMetaById(2320)!;
    expect(detectPrintTaskName(d110m, 0)).toBe("B1");
    expect(detectPrintTaskName(d110m, undefined)).toBe("B1");
    expect(detectPrintTaskName(d110m, 4)).toBe("D110M_V4");
    expect(detectPrintTaskName(getPrinterMetaById(512)!, 1)).toBe("D110");
    expect(detectPrintTaskName(getPrinterMetaById(512)!, 0)).toBe("D11_V1");
    expect(detectPrintTaskName(undefined, 4)).toBeUndefined();
    expect(detectPrintTaskName({ model: "UNKNOWN" } as PrinterModelMeta, 4)).toBeUndefined();

    expect(detectClientPrintTaskName({ getPrintTaskType: () => "B21_L2B" })).toBe("B21_L2B");
    expect(detectClientPrintTaskName({ getPrintTaskType: () => undefined })).toBeUndefined();
    expect(detectClientPrintTaskName(undefined)).toBeUndefined();
  });

  it("keeps manual choice, saved lock, unlock and late detection priorities", () => {
    const d110m = getPrinterMetaById(2320)!;
    let state = initialPrintTaskSelection(read({}));
    // Late metadata arrives while no choice was made.
    expect(effectivePrintTaskName(state, detectPrintTaskName(d110m, 0))).toBe("B1");
    expect(effectivePrintTaskName(state, detectPrintTaskName(d110m, 4))).toBe("D110M_V4");

    // Manual choice survives later detection changes.
    state = selectPrintTask(state, "D110", () => read({}), () => {
      throw new Error("must not write while unlocked");
    });
    expect(effectivePrintTaskName(state, detectPrintTaskName(d110m, 4))).toBe("D110");

    // A saved lock overrides detection on open, and unlock returns to detection.
    const locked = initialPrintTaskSelection(read({ printTaskName: "H1S", quantity: 2 }));
    expect(effectivePrintTaskName(locked, detectPrintTaskName(d110m, 4))).toBe("H1S");
    const unlocked = togglePrintTaskLock(
      locked,
      "H1S",
      () => read({ printTaskName: "H1S", quantity: 2 }),
      () => undefined,
    );
    expect(effectivePrintTaskName(unlocked, detectPrintTaskName(d110m, 4))).toBe("H1S");
    expect(effectivePrintTaskName(initialPrintTaskSelection(read({})), detectPrintTaskName(d110m, 4)))
      .toBe("D110M_V4");

    // A malformed read keeps live detection available.
    const malformed = initialPrintTaskSelection({ ok: false, reason: "bad" });
    expect(effectivePrintTaskName(malformed, detectPrintTaskName(d110m, 4))).toBe("D110M_V4");
  });

  it("passes explicit valid selection and ignores invalid options", () => {
    expect(resolvePrintTaskName("B1", "D110M_V4")).toBe("D110M_V4");
    expect(resolvePrintTaskName("B1", "B2" as never)).toBe("B1");
    expect(resolvePrintTaskName(undefined, "B2" as never)).toBe("D110");
  });
});
