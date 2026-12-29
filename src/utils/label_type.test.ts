import { describe, expect, it } from "vitest";
import { LabelType } from "@mmote/niimbluelib";
import {
  automaticLabelType,
  DEFAULT_LABEL_TYPE,
  LABEL_TYPES,
  defaultLabelTypeSelection,
  fallbackLabelType,
  initialLabelTypeSelection,
  isLabelType,
  labelTypeFromRfid,
  resolvePrintLabelType,
  selectLabelType,
  toggleLabelTypeLock,
} from "$/utils/label_type";
import {
  previewPropsWithLabelType,
  previewPropsWithoutLabelType,
  type StoredPreviewProps,
  type StoredPreviewRead,
} from "$/utils/preview_lock_storage";

const read = (props: StoredPreviewProps): StoredPreviewRead => ({ ok: true, props, found: true });
const rfid = (consumablesType: LabelType) =>
  ({ labelRfidInfo: { tagPresent: true, consumablesType } } as never);

describe("label type enumeration", () => {
  it("lists every numeric enum value in declaration order, including Invalid 0", () => {
    expect(LABEL_TYPES).toEqual([
      0, 1, 2, 3, 4, 5, 6, 10, 11,
    ]);
    expect(LABEL_TYPES).toContain(LabelType.Invalid);
    expect(LABEL_TYPES).toContain(LabelType.HeatShrinkTube);
    expect(new Set(LABEL_TYPES).size).toBe(LABEL_TYPES.length);
  });

  it("treats 0 as a real enum value but not as a valid RFID consumable", () => {
    expect(isLabelType(0)).toBe(true);
    expect(isLabelType(11)).toBe(true);
    expect(isLabelType(7)).toBe(false);
    expect(isLabelType("0")).toBe(false);
    expect(isLabelType(undefined)).toBe(false);

    expect(labelTypeFromRfid(rfid(LabelType.Black))).toBe(LabelType.Black);
    expect(labelTypeFromRfid(rfid(LabelType.Invalid))).toBeUndefined();
    expect(labelTypeFromRfid(rfid(99 as LabelType))).toBeUndefined();
    expect(labelTypeFromRfid(undefined)).toBeUndefined();
    expect(fallbackLabelType(undefined)).toBe(DEFAULT_LABEL_TYPE);
    expect(fallbackLabelType(LabelType.Black)).toBe(LabelType.Black);
  });

  it("uses only current label-tag data, independently of the paper and ribbon reads", () => {
    const labelRfidInfo = { tagPresent: true, consumablesType: LabelType.Continuous };
    expect(automaticLabelType({ labelRfidInfo, readIssues: { paper: "unsupported", ribbonTag: "read-failed" } }, false))
      .toBe(LabelType.Continuous);
    expect(automaticLabelType({ labelRfidInfo }, true)).toBe(LabelType.WithGaps);
    expect(automaticLabelType({ readIssues: { labelTag: "unsupported" } }, false)).toBe(LabelType.WithGaps);
    expect(automaticLabelType({ labelRfidInfo: { tagPresent: false, consumablesType: 0 } }, false))
      .toBe(LabelType.WithGaps);
    for (const consumablesType of [0, 99]) {
      expect(automaticLabelType({ labelRfidInfo: { tagPresent: true, consumablesType } }, false))
        .toBe(LabelType.WithGaps);
    }
  });

  it("keeps old calls at WithGaps and forwards a selected Invalid 0", () => {
    expect(resolvePrintLabelType(undefined)).toBe(LabelType.WithGaps);
    expect(resolvePrintLabelType(0)).toBe(LabelType.Invalid);
    expect(resolvePrintLabelType(LabelType.HeatShrinkTube)).toBe(LabelType.HeatShrinkTube);
    expect(resolvePrintLabelType(7)).toBe(LabelType.WithGaps);
    expect(resolvePrintLabelType("3")).toBe(LabelType.WithGaps);
  });
});

describe("label type preference", () => {
  it("opens at WithGaps without RFID or storage, applies a valid RFID type, and ignores Invalid 0", () => {
    expect(initialLabelTypeSelection(read({}), undefined)).toMatchObject({
      labelType: LabelType.WithGaps,
      labelTypeLocked: false,
      savedLabelType: undefined,
      rfidLabelType: undefined,
      observation: "none",
      failure: null,
    });

    expect(initialLabelTypeSelection(read({}), rfid(LabelType.Black))).toMatchObject({
      labelType: LabelType.Black,
      labelTypeLocked: false,
      rfidLabelType: LabelType.Black,
      observation: "rfid",
      failure: null,
    });

    // The original truthy RFID check ignores Invalid 0 and keeps WithGaps.
    expect(initialLabelTypeSelection(read({}), rfid(LabelType.Invalid))).toMatchObject({
      labelType: LabelType.WithGaps,
      rfidLabelType: undefined,
      observation: "none",
    });
  });

  it("lets a saved lock override RFID and preserves an explicit Invalid 0", () => {
    expect(initialLabelTypeSelection(read({ labelType: LabelType.Continuous }), rfid(LabelType.Black)))
      .toMatchObject({
        labelType: LabelType.Continuous,
        labelTypeLocked: true,
        savedLabelType: LabelType.Continuous,
        observation: "saved",
      });

    expect(initialLabelTypeSelection(read({ labelType: LabelType.Invalid }), rfid(LabelType.Black)))
      .toMatchObject({
        labelType: LabelType.Invalid,
        labelTypeLocked: true,
        savedLabelType: LabelType.Invalid,
        observation: "saved",
      });
  });

  it("reports bad stored data, keeps the RFID fallback and leaves storage for a later fix", () => {
    const state = initialLabelTypeSelection({ ok: false, reason: "not JSON" }, rfid(LabelType.Black));
    expect(state).toMatchObject({
      labelType: LabelType.Black,
      labelTypeLocked: false,
      rfidLabelType: LabelType.Black,
      observation: "unknown",
      failure: { kind: "read", reason: "not JSON" },
    });
  });

  it("changes an unlocked choice without writing anything", () => {
    let writes = 0;
    const state = { ...defaultLabelTypeSelection(), labelType: LabelType.Black };
    const next = selectLabelType(state, LabelType.Continuous, () => read({ quantity: 3 }), () => { writes++; });
    expect(next).toMatchObject({ labelType: LabelType.Continuous, labelTypeLocked: false });
    expect(writes).toBe(0);
  });

  it("writes a locked change through the latest stored object and preserves other fields", () => {
    let written: StoredPreviewProps | undefined;
    const state = initialLabelTypeSelection(read({ labelType: LabelType.Black, quantity: 4 }), undefined);
    const next = selectLabelType(
      state,
      LabelType.Continuous,
      () => read({ labelType: LabelType.Black, quantity: 4, future: { keep: true } }),
      props => { written = props; },
    );

    expect(written).toEqual({ labelType: LabelType.Continuous, quantity: 4, future: { keep: true } });
    expect(next).toMatchObject({
      labelType: LabelType.Continuous,
      labelTypeLocked: true,
      savedLabelType: LabelType.Continuous,
      failure: null,
    });
  });

  it("does not write or guess when a locked change cannot read the preference", () => {
    let writes = 0;
    const state = initialLabelTypeSelection(read({ labelType: LabelType.Black }), undefined);
    const next = selectLabelType(state, LabelType.PvcTag, () => ({ ok: false, reason: "denied" }), () => { writes++; });
    expect(writes).toBe(0);
    expect(next).toMatchObject({
      labelType: LabelType.PvcTag,
      labelTypeLocked: true,
      savedLabelType: LabelType.Black,
      observation: "unknown",
      failure: { kind: "read", reason: "denied" },
    });
  });

  it("keeps the current choice after a failed locked write, then writes a later edit", () => {
    let stored: StoredPreviewProps = { labelType: LabelType.Black, quantity: 4 };
    const state = initialLabelTypeSelection(read(stored), undefined);
    const failed = selectLabelType(state, LabelType.Continuous, () => read(stored), () => {
      throw new Error("quota");
    });
    expect(failed).toMatchObject({
      labelType: LabelType.Continuous,
      labelTypeLocked: true,
      savedLabelType: LabelType.Black,
      observation: "saved",
      failure: { kind: "write", action: "save", reason: "Error: quota" },
    });
    expect(stored).toEqual({ labelType: LabelType.Black, quantity: 4 });

    stored = { labelType: LabelType.Black, quantity: 5 };
    const reset = selectLabelType(failed, LabelType.PvcTag, () => read(stored), props => { stored = props; });
    expect(stored).toEqual({ labelType: LabelType.PvcTag, quantity: 5 });
    expect(reset).toMatchObject({ labelType: LabelType.PvcTag, savedLabelType: LabelType.PvcTag, failure: null });
  });

  it("unlocks by removing only labelType, keeps the temporary choice, and falls back on reopen", () => {
    let stored: StoredPreviewProps = { labelType: LabelType.Black, speed: 0, future: { keep: true } };
    const state = initialLabelTypeSelection(read(stored), rfid(LabelType.Transparent));
    const unlocked = toggleLabelTypeLock(state, () => read(stored), props => { stored = props; });

    expect(stored).toEqual({ speed: 0, future: { keep: true } });
    expect(unlocked).toMatchObject({
      labelType: LabelType.Black,
      labelTypeLocked: false,
      savedLabelType: undefined,
      observation: "rfid",
      failure: null,
    });
    // A later open uses the RFID type, not the previous temporary choice.
    expect(initialLabelTypeSelection(read(stored), rfid(LabelType.Transparent))).toMatchObject({
      labelType: LabelType.Transparent,
      labelTypeLocked: false,
    });
  });

  it("does not write on unlock when the preference cannot be read", () => {
    let writes = 0;
    const state = initialLabelTypeSelection(read({ labelType: LabelType.Black }), undefined);
    const next = toggleLabelTypeLock(state, () => ({ ok: false, reason: "denied" }), () => { writes++; });
    expect(writes).toBe(0);
    expect(next).toMatchObject({
      labelTypeLocked: true,
      observation: "unknown",
      failure: { kind: "read", reason: "denied" },
    });
  });

  it("keeps the lock after a failed unlock and can retry", () => {
    let stored: StoredPreviewProps = { labelType: LabelType.Black, quantity: 4 };
    const state = initialLabelTypeSelection(read(stored), undefined);
    const failed = toggleLabelTypeLock(state, () => read(stored), () => {
      throw new Error("quota");
    });
    expect(failed).toMatchObject({
      labelTypeLocked: true,
      savedLabelType: LabelType.Black,
      observation: "saved",
      failure: { kind: "write", action: "unlock", reason: "Error: quota" },
    });
    expect(stored).toEqual({ labelType: LabelType.Black, quantity: 4 });

    const retried = toggleLabelTypeLock(failed, () => read(stored), props => { stored = props; });
    expect(stored).toEqual({ quantity: 4 });
    expect(retried).toMatchObject({ labelTypeLocked: false, savedLabelType: undefined, failure: null });
  });

  it("only adds/replaces or removes labelType in storage helpers", () => {
    const latest = { quantity: 2, speed: 0 as const, future: { keep: true } };
    expect(previewPropsWithLabelType(latest, LabelType.Black)).toEqual({
      ...latest,
      labelType: LabelType.Black,
    });
    expect(previewPropsWithoutLabelType({
      ...latest,
      labelType: LabelType.Black,
    })).toEqual(latest);
  });
});
