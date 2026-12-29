import { describe, expect, it } from "vitest";
import { B1PrintTask, D110MV4PrintTask, D110PrintTask, PageColorType } from "@mmote/niimbluelib";
import {
  resolvePrintPageColor,
  resolvePrintPostProcess,
  taskSupportsDoubleColor,
} from "$/utils/print_page_color";

describe("print task page color", () => {
  it("sends grayscale to the SDK task that advertises SupportGrayscale", () => {
    expect(resolvePrintPageColor("D110M_V4", "grayscale")).toBe(PageColorType.Grayscale);
  });

  it("keeps single color for the same grayscale page on unsupported tasks", () => {
    expect(resolvePrintPageColor("B1", "grayscale")).toBe(PageColorType.SingleColor);
    expect(resolvePrintPageColor("D110", "grayscale")).toBe(PageColorType.SingleColor);
    expect(resolvePrintPageColor("B21_V1", "grayscale")).toBe(PageColorType.SingleColor);
    expect(resolvePrintPageColor("D11_V1", "grayscale")).toBe(PageColorType.SingleColor);
  });

  it("sends red/black only to the tasks that advertise SupportDoubleColor", () => {
    expect(resolvePrintPageColor("B1", "threshold_rb")).toBe(PageColorType.DoubleColor);
    expect(resolvePrintPageColor("D110M_V4", "threshold_rb")).toBe(PageColorType.DoubleColor);
    expect(resolvePrintPageColor("D110", "threshold_rb")).toBe(PageColorType.SingleColor);
    expect(resolvePrintPageColor("B21_V1", "threshold_rb")).toBe(PageColorType.SingleColor);
    expect(resolvePrintPageColor("B21_L2B", "threshold_rb")).toBe(PageColorType.SingleColor);
    expect(resolvePrintPageColor("D11_V1", "threshold_rb")).toBe(PageColorType.SingleColor);
    expect(resolvePrintPageColor("H1S", "threshold_rb")).toBe(PageColorType.SingleColor);
    expect(taskSupportsDoubleColor("B1")).toBe(true);
    expect(taskSupportsDoubleColor("D110M_V4")).toBe(true);
    expect(taskSupportsDoubleColor("D110")).toBe(false);
  });

  it("never selects grayscale or double color for another post-process mode", () => {
    expect(resolvePrintPageColor("D110M_V4", "screentone")).toBe(PageColorType.SingleColor);
    expect(resolvePrintPageColor("D110M_V4", "threshold")).toBe(PageColorType.SingleColor);
    expect(resolvePrintPageColor("B1", "threshold")).toBe(PageColorType.SingleColor);
    expect(resolvePrintPageColor("D110M_V4", undefined)).toBe(PageColorType.SingleColor);
  });

  it("falls back to the plain threshold when the task lacks double color", () => {
    expect(resolvePrintPostProcess("B1", "threshold_rb")).toBe("threshold_rb");
    expect(resolvePrintPostProcess("D110M_V4", "threshold_rb")).toBe("threshold_rb");
    expect(resolvePrintPostProcess("D110", "threshold_rb")).toBe("threshold");
    expect(resolvePrintPostProcess("B21_V1", "threshold_rb")).toBe("threshold");
    // The other modes are untouched by the double-color fallback.
    expect(resolvePrintPostProcess("B1", "grayscale")).toBe("grayscale");
    expect(resolvePrintPostProcess("D110", "screentone")).toBe("screentone");
    expect(resolvePrintPostProcess("D110", undefined)).toBeUndefined();
  });

  it("agrees with the actual SDK print-task color support", () => {
    // The capability map is the SDK's own branch used by NiimBlue; the task
    // classes enforce the same rule when a page is submitted.
    expect(new D110MV4PrintTask(undefined as never, {}).isSupportColor(PageColorType.Grayscale)).toBe(true);
    expect(new B1PrintTask(undefined as never, {}).isSupportColor(PageColorType.Grayscale)).toBe(false);
    // Double color is a separate, real capability: B1 and D110M_V4 accept it,
    // D110 implements only the single-color base class.
    expect(new B1PrintTask(undefined as never, {}).isSupportColor(PageColorType.DoubleColor)).toBe(true);
    expect(new D110MV4PrintTask(undefined as never, {}).isSupportColor(PageColorType.DoubleColor)).toBe(true);
    expect(new D110PrintTask(undefined as never, {}).isSupportColor(PageColorType.DoubleColor)).toBe(false);
  });
});
