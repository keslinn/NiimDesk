import { modelHeadWidth } from "./model_head_width";
import { describe, expect, it } from "vitest";
import {
  LabelType,
  getPrinterMetaById,
  modelsLibrary,
  printTaskNames,
  type PrintTaskName,
} from "@mmote/niimbluelib";
import {
  DEFAULT_PRINT_TASK_NAME,
  FALLBACK_PRINT_TASK_NAME,
  PRINT_TASK_NAMES,
  defaultPrintTaskSelection,
  detectPrintTaskName,
  effectivePrintTaskName,
  initialPrintTaskSelection,
  isPrintTaskName,
  resolvePrintTaskName,
  selectPrintTask,
  togglePrintTaskLock,
} from "$/utils/print_task";
import {
  previewPropsWithPrintTaskName,
  previewPropsWithoutPrintTaskName,
  type StoredPreviewProps,
  type StoredPreviewRead,
} from "$/utils/preview_lock_storage";

const read = (props: StoredPreviewProps): StoredPreviewRead => ({ ok: true, props, found: true });
const model = (name: string) => modelsLibrary.find(entry => entry.model === name)!;

describe("print task names", () => {
  it("lists every SDK task name in declaration order and keeps NiimBlue's default", () => {
    expect(PRINT_TASK_NAMES).toEqual([
      "D11_V1", "D110", "B1", "B21_V1", "B21_L2B", "D110M_V4", "H1S",
    ]);
    expect(PRINT_TASK_NAMES).toEqual(printTaskNames);
    expect(DEFAULT_PRINT_TASK_NAME).toBe("B1");
    expect(FALLBACK_PRINT_TASK_NAME).toBe("D110");

    expect(isPrintTaskName("B1")).toBe(true);
    expect(isPrintTaskName("D110M_V4")).toBe(true);
    expect(isPrintTaskName("B2")).toBe(false);
    expect(isPrintTaskName("d110")).toBe(false);
    expect(isPrintTaskName(undefined)).toBe(false);
    expect(isPrintTaskName(3)).toBe(false);
  });

  it("detects the model's task and follows a late protocol version", () => {
    expect(detectPrintTaskName(model("B1"), undefined)).toBe("B1");
    expect(detectPrintTaskName(model("D11_H"), undefined)).toBe("D110M_V4");
    expect(detectPrintTaskName(model("B21"), undefined)).toBe("B21_V1");
    // D110_M is B1 at the base protocol and D110M_V4 from version 4 on.
    expect(detectPrintTaskName(model("D110_M"), undefined)).toBe("B1");
    expect(detectPrintTaskName(model("D110_M"), 4)).toBe("D110M_V4");
    expect(detectPrintTaskName(undefined, 4)).toBeUndefined();
  });

  it("uses the explicit task, otherwise the live detection, otherwise the legacy fallback", () => {
    expect(resolvePrintTaskName("B1", "D110M_V4")).toBe("D110M_V4");
    expect(resolvePrintTaskName("B1", undefined)).toBe("B1");
    expect(resolvePrintTaskName(undefined, undefined)).toBe("D110");
    expect(resolvePrintTaskName("B1", "B2")).toBe("B1");
    expect(resolvePrintTaskName(undefined, "B2")).toBe("D110");
  });

  // P1-137 / D04: the integrated app relies on the bundled SDK contract for
  // model capabilities. Pin the library size and the representative values
  // that the print dialog consumes (direction, head width, density, paper).
  it("keeps the SDK model library and the capability fields used by the print dialog", () => {
    expect(modelsLibrary).toHaveLength(78);
    expect(printTaskNames).toHaveLength(7);

    const capability = (name: string) => {
      const meta = model(name);
      return {
        dpi: meta.dpi,
        printDirection: meta.printDirection,
        printheadPixels: modelHeadWidth(meta),
        paperTypes: meta.paperTypes,
        densityMin: meta.densityMin,
        densityMax: meta.densityMax,
        densityDefault: meta.densityDefault,
      };
    };

    // A top-direction 203 dpi model with a 384-dot head and a 1..5 range.
    expect(capability("B1")).toEqual({
      dpi: 203,
      printDirection: "top",
      printheadPixels: 384,
      paperTypes: [LabelType.WithGaps, LabelType.Black, LabelType.Transparent],
      densityMin: 1,
      densityMax: 5,
      densityDefault: 3,
    });
    // The left-direction model reached by the D11 protocol-1/2 fallback.
    expect(capability("D110")).toEqual({
      dpi: 203,
      printDirection: "left",
      printheadPixels: 96,
      paperTypes: [LabelType.WithGaps, LabelType.Transparent],
      densityMin: 1,
      densityMax: 3,
      densityDefault: 2,
    });
    // The protocol-4 model that selects D110M_V4 while the model name stays
    // D110_M; its density range differs from the D11 fallback above.
    expect(capability("D110_M")).toEqual({
      dpi: 203,
      printDirection: "left",
      printheadPixels: 96,
      paperTypes: [LabelType.WithGaps, LabelType.Transparent],
      densityMin: 1,
      densityMax: 5,
      densityDefault: 3,
    });
    // A 300 dpi model with a narrow head and tube-only paper support.
    expect(capability("C1")).toEqual({
      dpi: 300,
      printDirection: "left",
      printheadPixels: 178,
      paperTypes: [LabelType.Continuous],
      densityMin: 1,
      densityMax: 5,
      densityDefault: 3,
    });
    expect(getPrinterMetaById(65535)).toBeUndefined();
  });

  // P1-137 / D04: model-only rules, exact model+protocol rules and the SDK's
  // v>=4 fallback must keep their precedence. An unknown model has no
  // metadata, so the app (like NiimBlue's getPrintTaskType) cannot detect a
  // task from it and stays on the default/legacy paths.
  it("keeps the SDK routing precedence for model-only, protocol and unknown cases", () => {
    const cases: Array<[string, number | undefined, PrintTaskName | undefined]> = [
      ["D11", 1, "D110"],
      ["D11", 2, "D110"],
      ["D11", 3, "D11_V1"],
      ["D11", 4, "D11_V1"],
      ["D11", undefined, "D11_V1"],
      ["D11S", 1, "D11_V1"],
      ["D11S", 2, "D11_V1"],
      ["D110_M", undefined, "B1"],
      ["D110_M", 3, "B1"],
      ["D110_M", 4, "D110M_V4"],
      ["D11_H", undefined, "D110M_V4"],
      ["D11_H", 4, "D110M_V4"],
      ["B21", 4, "B21_V1"],
      ["B21_L2B", 4, "B21_L2B"],
      ["B21S", 4, "D110"],
      ["B21S_C2B", 4, "D110"],
      ["N1", 4, "B1"],
      ["D101", 4, "B1"],
      ["B1_PRO", 4, "D110M_V4"],
      ["C1", 4, "D110M_V4"],
      ["EP1C", 4, "D110M_V4"],
      ["H1S", 1, "H1S"],
    ];

    for (const [name, protocolVersion, expected] of cases) {
      expect(detectPrintTaskName(model(name), protocolVersion), `${name} v${protocolVersion}`)
        .toBe(expected);
    }

    // The SDK's getPrintTaskType() short-circuits without model metadata, so
    // an unknown model id cannot trigger the plain v>=4 D110M_V4 fallback.
    expect(detectPrintTaskName(undefined, 4)).toBeUndefined();
    expect(resolvePrintTaskName(detectPrintTaskName(undefined, 4), undefined)).toBe("D110");
  });
});

describe("print task preference", () => {
  it("opens without an explicit choice so the live detection stays authoritative", () => {
    expect(defaultPrintTaskSelection()).toEqual({
      selectedPrintTaskName: undefined,
      printTaskLocked: false,
      savedPrintTaskName: undefined,
      observation: "none",
      failure: null,
    });
    expect(initialPrintTaskSelection(read({}))).toMatchObject({
      selectedPrintTaskName: undefined,
      printTaskLocked: false,
      savedPrintTaskName: undefined,
      observation: "none",
      failure: null,
    });

    expect(effectivePrintTaskName(defaultPrintTaskSelection(), "D110")).toBe("D110");
    expect(effectivePrintTaskName(defaultPrintTaskSelection(), undefined)).toBe("B1");

    // A manual choice outranks a later detection, and a locked task is never
    // replaced by it.
    const chosen = selectPrintTask(defaultPrintTaskSelection(), "D110M_V4",
      () => read({}), () => { throw new Error("must not write while unlocked"); });
    expect(chosen).toMatchObject({
      selectedPrintTaskName: "D110M_V4",
      printTaskLocked: false,
      observation: "none",
    });
    expect(effectivePrintTaskName(chosen, "B1")).toBe("D110M_V4");
  });

  it("restores a saved task across models even when detection reports another task", () => {
    const state = initialPrintTaskSelection(read({ printTaskName: "D110" }));
    expect(state).toMatchObject({
      selectedPrintTaskName: "D110",
      printTaskLocked: true,
      savedPrintTaskName: "D110",
      observation: "saved",
      failure: null,
    });
    // The connected model is B1; the stored lock still wins for this print.
    expect(effectivePrintTaskName(state, "B1")).toBe("D110");
  });

  it("reports a malformed read, keeps live detection and does not select anything", () => {
    const state = initialPrintTaskSelection({ ok: false, reason: "not JSON" });
    expect(state).toMatchObject({
      selectedPrintTaskName: undefined,
      printTaskLocked: false,
      observation: "unknown",
      failure: { kind: "read", reason: "not JSON" },
    });
    expect(effectivePrintTaskName(state, "B21_V1")).toBe("B21_V1");
  });

  it("changes an unlocked choice without writing", () => {
    let writes = 0;
    const next = selectPrintTask(defaultPrintTaskSelection(), "B21_L2B",
      () => read({ quantity: 3 }), () => { writes++; });
    expect(next).toMatchObject({ selectedPrintTaskName: "B21_L2B", printTaskLocked: false });
    expect(writes).toBe(0);
  });

  it("writes a locked change through the latest stored object and preserves other fields", () => {
    let written: StoredPreviewProps | undefined;
    const state = initialPrintTaskSelection(read({ printTaskName: "B1", quantity: 4 }));
    const next = selectPrintTask(
      state,
      "D110M_V4",
      () => read({ printTaskName: "B1", quantity: 4, future: { keep: true } }),
      props => { written = props; },
    );

    expect(written).toEqual({ printTaskName: "D110M_V4", quantity: 4, future: { keep: true } });
    expect(next).toMatchObject({
      selectedPrintTaskName: "D110M_V4",
      printTaskLocked: true,
      savedPrintTaskName: "D110M_V4",
      observation: "saved",
      failure: null,
    });
  });

  it("does not write or guess when a locked change cannot read the preference", () => {
    let writes = 0;
    const state = initialPrintTaskSelection(read({ printTaskName: "B1" }));
    const next = selectPrintTask(state, "D110", () => ({ ok: false, reason: "denied" }), () => { writes++; });
    expect(writes).toBe(0);
    expect(next).toMatchObject({
      selectedPrintTaskName: "D110",
      printTaskLocked: true,
      savedPrintTaskName: "B1",
      observation: "unknown",
      failure: { kind: "read", reason: "denied" },
    });
  });

  it("keeps the previous saved task after a failed locked write, then writes a later edit", () => {
    let stored: StoredPreviewProps = { printTaskName: "B1", quantity: 4 };
    const state = initialPrintTaskSelection(read(stored));
    const failed = selectPrintTask(state, "D110", () => read(stored), () => {
      throw new Error("quota");
    });
    expect(failed).toMatchObject({
      selectedPrintTaskName: "D110",
      printTaskLocked: true,
      savedPrintTaskName: "B1",
      observation: "saved",
      failure: { kind: "write", action: "save", reason: "Error: quota" },
    });
    expect(stored).toEqual({ printTaskName: "B1", quantity: 4 });

    stored = { printTaskName: "B1", quantity: 5 };
    const reset = selectPrintTask(failed, "B21_V1", () => read(stored), props => { stored = props; });
    expect(stored).toEqual({ printTaskName: "B21_V1", quantity: 5 });
    expect(reset).toMatchObject({
      selectedPrintTaskName: "B21_V1",
      savedPrintTaskName: "B21_V1",
      failure: null,
    });
  });

  it("locks the current task and unlocks by removing only printTaskName", () => {
    let stored: StoredPreviewProps = { quantity: 2, future: { keep: true } };
    const readLatest = () => read(stored);
    const write = (props: StoredPreviewProps) => { stored = props; };

    let state = defaultPrintTaskSelection();
    state = togglePrintTaskLock(state, "D110", readLatest, write);
    expect(state).toMatchObject({
      selectedPrintTaskName: "D110",
      printTaskLocked: true,
      savedPrintTaskName: "D110",
      observation: "saved",
      failure: null,
    });
    expect(stored).toEqual({ quantity: 2, future: { keep: true }, printTaskName: "D110" });

    state = togglePrintTaskLock(state, "D110", readLatest, write);
    expect(stored).toEqual({ quantity: 2, future: { keep: true } });
    expect(state).toMatchObject({
      selectedPrintTaskName: "D110",
      printTaskLocked: false,
      savedPrintTaskName: undefined,
      observation: "none",
      failure: null,
    });
    // Unlock keeps this print's temporary task, but the next open falls back
    // to the task detected then.
    expect(effectivePrintTaskName(state, "B1")).toBe("D110");
    expect(initialPrintTaskSelection(readLatest())).toMatchObject({
      selectedPrintTaskName: undefined,
      printTaskLocked: false,
    });
    expect(effectivePrintTaskName(initialPrintTaskSelection(readLatest()), "B1")).toBe("B1");
  });

  it("keeps the lock after a failed unlock write and retries", () => {
    let stored: StoredPreviewProps = { printTaskName: "B1", quantity: 4 };
    const state = initialPrintTaskSelection(read(stored));
    const failed = togglePrintTaskLock(state, "B1", () => read(stored), () => {
      throw new Error("quota");
    });
    expect(failed).toMatchObject({
      printTaskLocked: true,
      savedPrintTaskName: "B1",
      observation: "saved",
      failure: { kind: "write", action: "unlock", reason: "Error: quota" },
    });
    expect(stored).toEqual({ printTaskName: "B1", quantity: 4 });

    const retried = togglePrintTaskLock(failed, "B1", () => read(stored), props => { stored = props; });
    expect(stored).toEqual({ quantity: 4 });
    expect(retried).toMatchObject({ printTaskLocked: false, savedPrintTaskName: undefined, failure: null });
  });

  it("does not write on a lock or unlock when the preference cannot be read", () => {
    let writes = 0;
    const unlocked = togglePrintTaskLock(defaultPrintTaskSelection(), "D110",
      () => ({ ok: false, reason: "denied" }), () => { writes++; });
    expect(writes).toBe(0);
    expect(unlocked).toMatchObject({
      printTaskLocked: false,
      observation: "unknown",
      failure: { kind: "read", reason: "denied" },
    });

    const lockedState = initialPrintTaskSelection(read({ printTaskName: "B1" }));
    const locked = togglePrintTaskLock(lockedState, "B1",
      () => ({ ok: false, reason: "denied" }), () => { writes++; });
    expect(writes).toBe(0);
    expect(locked).toMatchObject({
      printTaskLocked: true,
      observation: "unknown",
      failure: { kind: "read", reason: "denied" },
    });
  });

  it("only adds or removes printTaskName in the storage helpers", () => {
    const latest = { quantity: 2, speed: 0 as const, future: { keep: true } };
    const withTask = previewPropsWithPrintTaskName(latest, "H1S");
    expect(withTask).toEqual({ ...latest, printTaskName: "H1S" });
    expect(previewPropsWithoutPrintTaskName(withTask)).toEqual(latest);
  });

  it("accepts every SDK name as a locked value", () => {
    for (const name of printTaskNames as PrintTaskName[]) {
      const state = initialPrintTaskSelection(read({ printTaskName: name }));
      expect(effectivePrintTaskName(state, undefined), name).toBe(name);
      expect(isPrintTaskName(name), name).toBe(true);
    }
  });
});
