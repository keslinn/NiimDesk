import { describe, expect, it } from "vitest";
import type * as fabric from "fabric";
import { LabelPropsSchema, type LabelProps } from "$/types";
import { UndoRedo } from "$/utils/undo_redo";

const base: LabelProps = {
  printDirection: "left",
  dpmm: 8,
  size: { width: 240, height: 96 },
};

describe("label offset schema", () => {
  it("accepts missing and valid signed inner/outer offsets", () => {
    expect(LabelPropsSchema.parse(base)).not.toHaveProperty("offset");
    expect(LabelPropsSchema.parse({ ...base, offset: { x: -3, y: 4, offsetType: "inner" } }).offset).toEqual({
      x: -3,
      y: 4,
      offsetType: "inner",
    });
    expect(LabelPropsSchema.parse({ ...base, offset: { x: 0, y: 0, offsetType: "outer" } }).offset).toEqual({
      x: 0,
      y: 0,
      offsetType: "outer",
    });
  });

  it("rejects invalid present offsets without silently omitting them", () => {
    expect(() => LabelPropsSchema.parse({ ...base, offset: null })).toThrow();
    expect(() => LabelPropsSchema.parse({ ...base, offset: { x: "1", y: 2, offsetType: "inner" } })).toThrow();
    expect(() => LabelPropsSchema.parse({ ...base, offset: { x: 1, y: 2, offsetType: "middle" } })).toThrow();
  });
});

describe("undo restore failures", () => {
  it("does not move the history cursor or redo when a restore rejects", async () => {
    const undo = new UndoRedo();
    let current: LabelProps | undefined;
    let fail = true;
    undo.onLabelUpdate = async (tpl) => {
      if (fail) throw new Error("load failed");
      current = tpl.label;
    };
    const canvas = {
      getActiveObject: () => null,
      toJSON: () => ({ version: "7.0.0", objects: [] }),
    } as unknown as fabric.Canvas;
    const first: LabelProps = { ...base, size: { width: 240, height: 96 } };
    const second: LabelProps = { ...base, size: { width: 400, height: 200 } };
    undo.push(canvas, first);
    undo.push(canvas, second);

    await expect(undo.undo()).rejects.toThrow("load failed");
    expect(current).toBeUndefined();

    fail = false;
    await undo.undo();
    expect(current?.size).toEqual(first.size);
  });
});

describe("undo restores label offsets", () => {
  it("keeps offsets across undo and redo", async () => {
    const undo = new UndoRedo();
    let current: LabelProps | undefined;
    undo.onLabelUpdate = async (tpl) => {
      current = tpl.label;
    };
    const canvas = {
      getActiveObject: () => null,
      toJSON: () => ({ version: "7.0.0", objects: [] }),
    } as unknown as fabric.Canvas;
    const first: LabelProps = { ...base, offset: { x: -3, y: 4, offsetType: "inner" } };
    const second: LabelProps = { ...base, offset: { x: 8, y: -2, offsetType: "outer" } };
    undo.push(canvas, first);
    undo.push(canvas, second);
    await undo.undo();
    expect(current?.offset).toEqual(first.offset);
    await undo.redo();
    expect(current?.offset).toEqual(second.offset);
  });
});
