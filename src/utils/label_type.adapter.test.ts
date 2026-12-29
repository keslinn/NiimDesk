import { describe, expect, it } from "vitest";
import { LabelType, type CombinedRfidInfo } from "@mmote/niimbluelib";
import {
  DEFAULT_LABEL_TYPE,
  LABEL_TYPES,
  initialLabelTypeSelection,
  labelTypeFromRfid,
  resolvePrintLabelType,
  selectLabelType,
  toggleLabelTypeLock,
} from "$/utils/label_type";
import type { StoredPreviewProps, StoredPreviewRead } from "$/utils/preview_lock_storage";

const read = (props: StoredPreviewProps): StoredPreviewRead => ({ ok: true, props, found: true });
const rfid = (type: number): CombinedRfidInfo =>
  ({ labelRfidInfo: { tagPresent: true, consumablesType: type } } as never);

describe("actual label type consumption through the adapter", () => {
  it("keeps values, order, default and explicit Invalid 0", () => {
    expect(LABEL_TYPES).toEqual([0, 1, 2, 3, 4, 5, 6, 10, 11]);
    expect(DEFAULT_LABEL_TYPE).toBe(LabelType.WithGaps);
    expect(resolvePrintLabelType(undefined)).toBe(LabelType.WithGaps);
    expect(resolvePrintLabelType(LabelType.Invalid)).toBe(LabelType.Invalid);
    expect(resolvePrintLabelType(999)).toBe(LabelType.WithGaps);
  });

  it("keeps RFID 0/unknown from overriding defaults while valid RFID applies on open", () => {
    expect(labelTypeFromRfid(rfid(LabelType.Invalid))).toBeUndefined();
    expect(labelTypeFromRfid(rfid(999))).toBeUndefined();
    expect(labelTypeFromRfid(rfid(LabelType.Black))).toBe(LabelType.Black);
    expect(initialLabelTypeSelection(read({}), rfid(LabelType.Invalid))).toMatchObject({
      labelType: LabelType.WithGaps,
      observation: "none",
    });
    expect(initialLabelTypeSelection(read({}), rfid(LabelType.Black))).toMatchObject({
      labelType: LabelType.Black,
      observation: "rfid",
    });
    expect(initialLabelTypeSelection(read({ labelType: LabelType.Invalid }), rfid(LabelType.Black)))
      .toMatchObject({
        labelType: LabelType.Invalid,
        labelTypeLocked: true,
        observation: "saved",
      });
  });

  it("writes locked changes, preserves temporary unlock choice and restores fallback", () => {
    const stored: StoredPreviewProps = { labelType: LabelType.Black, quantity: 2 };
    let latest: StoredPreviewProps = stored;
    let state = initialLabelTypeSelection(read(latest), rfid(LabelType.Transparent));
    state = selectLabelType(state, LabelType.PvcTag, () => read(latest), props => { latest = props; });
    expect(latest.labelType).toBe(LabelType.PvcTag);
    state = toggleLabelTypeLock(state, () => read(latest), props => { latest = props; });
    expect(latest).toEqual({ quantity: 2 });
    expect(state.labelType).toBe(LabelType.PvcTag);
    expect(initialLabelTypeSelection(read(latest), rfid(LabelType.Transparent)).labelType)
      .toBe(LabelType.Transparent);
  });
});
