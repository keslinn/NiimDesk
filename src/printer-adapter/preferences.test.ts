import { describe, expect, it, vi } from "vitest";
import { AutoShutdownTime, LabelType, NIIMBOT_CLIENT_DEFAULTS, PageColorType, printTaskNames } from "@mmote/niimbluelib";
import { dependencies } from "../../package.json";
import { aboutInfo } from "$/about";
import { PreviewPropsSchema } from "$/types";
import {
  parsePreviewPropsText, previewPropsWithLabelType, previewPropsWithoutLabelType,
  previewPropsWithPrintTaskName, previewPropsWithoutPrintTaskName,
} from "$/utils/preview_lock_storage";
import { initialLabelTypeSelection, toggleLabelTypeLock } from "$/utils/label_type";
import { initialPrintTaskSelection, togglePrintTaskLock } from "$/utils/print_task";
import { LabelCode, LEGACY_PRINT_TASK_NAMES, PageColor, ShutdownCode } from "./preferences";
import { DEFAULT_PACKET_INTERVAL_MS } from "./runtime";

describe("AD11 persisted choices", () => {
  it("matches each installed code by name and keeps SDK metadata out of the preference format", () => {
    expect(LEGACY_PRINT_TASK_NAMES).toEqual(printTaskNames);
    for (const [local, sdk] of [
      [LabelCode, LabelType], [ShutdownCode, AutoShutdownTime], [PageColor, PageColorType],
    ] as const) {
      expect(Object.fromEntries(Object.entries(sdk).filter(([, value]) => typeof value === "number"))).toEqual(local);
    }
    expect(DEFAULT_PACKET_INTERVAL_MS).toBe(NIIMBOT_CLIENT_DEFAULTS.packetIntervalMs);
    expect(aboutInfo.libraryVersion).toBe(dependencies["@mmote/niimbluelib"]);
  });

  for (const task of LEGACY_PRINT_TASK_NAMES) {
    it.each(Object.values(LabelCode))(`round-trips ${task} with label code %i and unrelated stored fields`, code => {
      const other = { threshold: 128, offset: { legacy: true }, future: { values: [0, false, "x"] } };
      const props = previewPropsWithPrintTaskName(previewPropsWithLabelType(other, code), task);
      const read = parsePreviewPropsText(JSON.stringify(props));
      expect(read).toEqual({ ok: true, found: true, props });
      if (!read.ok) throw new Error(read.reason);
      expect(initialPrintTaskSelection(read)).toMatchObject({ selectedPrintTaskName: task, printTaskLocked: true });
      expect(initialLabelTypeSelection(read, undefined)).toMatchObject({ labelType: code, labelTypeLocked: true });
      expect(previewPropsWithoutLabelType(previewPropsWithoutPrintTaskName(read.props))).toEqual(other);
      expect(read.props).toEqual({ ...other, printTaskName: task, labelType: code });
    });
  }

  it.each([
    { labelType: "1" }, { labelType: 7 }, { labelType: 9 }, { labelType: 10.5 }, { labelType: null },
    { printTaskName: "constructor" }, { printTaskName: "toString" }, { printTaskName: "__proto__" },
    { printTaskName: "b21-l2b" }, { printTaskName: "B1 " }, { printTaskName: 0 },
  ])("does not reinterpret or replace an unknown preference %j", value => {
    expect(PreviewPropsSchema.safeParse(value).success).toBe(false);
    const read = () => parsePreviewPropsText(JSON.stringify(value));
    const write = vi.fn();
    togglePrintTaskLock(initialPrintTaskSelection(read()), "B1", read, write);
    toggleLabelTypeLock(initialLabelTypeSelection(read(), undefined), read, write);
    expect(write).not.toHaveBeenCalled();
  });
});
