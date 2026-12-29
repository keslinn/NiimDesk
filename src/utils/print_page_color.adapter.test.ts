import { describe, expect, it } from "vitest";
import { PageColorType, printTaskNames } from "@mmote/niimbluelib";
import {
  resolvePrintPageColor,
  resolvePrintPostProcess,
  taskSupportsDoubleColor,
} from "$/utils/print_page_color";
import {
  applyTaskCapability,
  defaultPostProcessSelection,
  initialPostProcessSelection,
} from "$/utils/post_process_lock";
import {
  previewPropsWithPostProcess,
  type StoredPreviewProps,
  type StoredPreviewRead,
} from "$/utils/preview_lock_storage";

const read = (props: StoredPreviewProps): StoredPreviewRead => ({ ok: true, props, found: true });

describe("actual color capability consumption through the adapter", () => {
  it("offers double color only on B1 and D110M_V4 across all seven tasks", () => {
    expect(printTaskNames.filter(taskSupportsDoubleColor)).toEqual(["B1", "D110M_V4"]);
    for (const task of printTaskNames) {
      const expected = task === "B1" || task === "D110M_V4";
      expect(taskSupportsDoubleColor(task), task).toBe(expected);
      expect(resolvePrintPostProcess(task, "threshold_rb"), task)
        .toBe(expected ? "threshold_rb" : "threshold");
      expect(resolvePrintPageColor(task, "threshold_rb"), task)
        .toBe(expected ? PageColorType.DoubleColor : PageColorType.SingleColor);
    }
  });

  it("keeps grayscale preview available while sending grayscale only when supported", () => {
    for (const task of printTaskNames) {
      expect(resolvePrintPostProcess(task, "grayscale"), task).toBe("grayscale");
      expect(resolvePrintPageColor(task, "grayscale"), task)
        .toBe(task === "D110M_V4" ? PageColorType.Grayscale : PageColorType.SingleColor);
    }
    expect(resolvePrintPageColor("D110", "screentone")).toBe(PageColorType.SingleColor);
    expect(resolvePrintPageColor("B1", "threshold")).toBe(PageColorType.SingleColor);
  });

  it("falls back the working red/black mode to threshold without rewriting the saved lock", () => {
    const saved = initialPostProcessSelection(
      read({ postProcess: "threshold_rb" }),
      "B1",
    );
    expect(saved).toMatchObject({
      postProcess: "threshold_rb",
      postProcessLocked: true,
      savedPostProcess: "threshold_rb",
    });
    const unsupported = initialPostProcessSelection(
      read({ postProcess: "threshold_rb" }),
      "D110",
    );
    expect(unsupported).toMatchObject({
      postProcess: "threshold",
      autoFallback: true,
      postProcessLocked: true,
      savedPostProcess: "threshold_rb",
    });
    expect(applyTaskCapability(defaultPostProcessSelection(), "B1").postProcess).toBe("threshold");
    expect(previewPropsWithPostProcess({}, "threshold_rb")).toEqual({
      postProcess: "threshold_rb",
    });
  });
});
