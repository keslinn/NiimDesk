import { readFileSync } from "node:fs";
import { describe, expect, it } from "vitest";
import { LabelType } from "@mmote/niimbluelib";
import { parseDeviceConsumables, type ConsumableSnapshot } from "./consumables";

const live = (rfid?: ConsumableSnapshot, overrides: {
  connected?: boolean;
  stale?: boolean;
  sessionRevision?: number;
} = {}) => parseDeviceConsumables({
  connected: overrides.connected ?? true,
  stale: overrides.stale ?? false,
  sessionRevision: overrides.sessionRevision ?? 1,
  rfid,
});

const tag = (overrides: Record<string, unknown> = {}) => ({
  tagPresent: true,
  uuid: "u",
  barCode: "b",
  serialNumber: "s",
  allPaper: 5000,
  usedPaper: 0,
  consumablesType: LabelType.WithGaps as number,
  ...overrides,
});

describe("printer-adapter consumable parsing", () => {
  it("keeps its boundary free of SDK, UI, store and policy imports", () => {
    const source = readFileSync(new URL("./consumables.ts", import.meta.url), "utf8");
    const imports = [...source.matchAll(/from\s+"([^"]+)"/g)].map(match => match[1]).sort();
    expect(imports).toEqual(["./device", "./label-type", "./print"]);
    expect(source).not.toMatch(/@mmote|svelte|\$\//);
  });

  it("keeps unread, disconnected, stale and superseded sessions from reusing values", () => {
    const rfid: ConsumableSnapshot = {
      labelRfidInfo: tag(),
      paperInfo: { valid: true, paperType: LabelType.WithGaps, paperWidth: 50, paperHeight: 30 },
    };
    for (const state of [
      live(rfid, { connected: false }),
      live(rfid, { stale: true }),
    ]) {
      expect(state.sessionValid).toBe(false);
      expect(state.labelTag).toMatchObject({
        known: false,
        reason: state.stale ? "refresh-failed" : "unread",
        stale: state.stale,
      });
      expect(state.ribbonTag).toMatchObject({ known: false });
      expect(state.paper).toMatchObject({ known: false });
    }
    const next = live(rfid, { sessionRevision: 9 });
    expect(next.sessionRevision).toBe(9);
    expect(next.sessionValid).toBe(true);

    const missing = live(undefined);
    expect(missing.labelTag).toEqual({
      known: false,
      source: "device",
      reason: "unread",
      stale: false,
    });
    expect(missing.ribbonTag).toMatchObject({ known: false, reason: "unread" });
    expect(missing.paper).toMatchObject({ known: false, reason: "unread" });
  });

  it("distinguishes absent tags, invalid paper and partial snapshots independently", () => {
    const state = live({
      labelRfidInfo: tag({
        tagPresent: false,
        allPaper: -1,
        usedPaper: -1,
        consumablesType: LabelType.Invalid,
      }),
      ribbonRfidInfo: tag({ tagPresent: false, usedPaper: -1, allPaper: -1 }),
      paperInfo: { valid: true, paperType: LabelType.WithGaps, paperWidth: 50, paperHeight: 30 },
    });
    expect(state.labelTag).toMatchObject({
      known: true,
      source: "device",
      confirmed: true,
      stale: false,
      value: { present: false, usedPaper: -1, allPaper: -1 },
    });
    if (state.labelTag.known) {
      expect(state.labelTag.value.labelType).toBeUndefined();
    }
    if (state.ribbonTag.known) {
      expect(state.ribbonTag.value.present).toBe(false);
    }
    expect(state.paper).toMatchObject({
      known: true,
      value: { valid: true, labelType: "with-gaps", widthMm: 50, heightMm: 30 },
    });

    const invalidPaper = live({
      labelRfidInfo: tag(),
      paperInfo: { valid: false, paperType: LabelType.Black, paperWidth: 10, paperHeight: 20 },
    });
    expect(invalidPaper.paper).toMatchObject({
      known: false,
      source: "device",
      reason: "invalid",
      stale: false,
    });
    // Invalid paper information does not erase the valid label or ribbon tag.
    expect(invalidPaper.labelTag.known).toBe(true);
    if (invalidPaper.labelTag.known) {
      expect(invalidPaper.labelTag.value).toMatchObject({
        present: true,
        labelType: "with-gaps",
      });
    }

    const partial = live({
      paperInfo: { valid: true, paperType: LabelType.Black, paperWidth: 0, paperHeight: 0 },
    });
    expect(partial.labelTag).toMatchObject({ known: false, reason: "unread" });
    expect(partial.ribbonTag).toMatchObject({ known: false, reason: "unread" });
    expect(partial.paper).toMatchObject({
      known: true,
      value: { valid: true, labelType: "black", widthMm: 0, heightMm: 0 },
    });
  });

  it("keeps zero usage and preserves raw counters while ignoring invalid/unknown media", () => {
    const zero = live({
      labelRfidInfo: tag({ usedPaper: 0, allPaper: 5000, consumablesType: LabelType.Continuous }),
      ribbonRfidInfo: tag({ usedPaper: 0, allPaper: 100, consumablesType: LabelType.Invalid }),
      paperInfo: { valid: true, paperType: 999, paperWidth: 0, paperHeight: 30 },
    });
    expect(zero.labelTag).toEqual({
      known: true,
      value: {
        present: true,
        labelType: "continuous",
        usedPaper: 0,
        allPaper: 5000,
      },
      source: "device",
      confirmed: true,
      stale: false,
    });
    if (zero.ribbonTag.known) {
      expect(zero.ribbonTag.value.usedPaper).toBe(0);
      expect(zero.ribbonTag.value.allPaper).toBe(100);
      expect(zero.ribbonTag.value.labelType).toBeUndefined();
    }
    if (zero.paper.known) {
      expect(zero.paper.value.widthMm).toBe(0);
      expect(zero.paper.value.heightMm).toBe(30);
      expect(zero.paper.value.labelType).toBeUndefined();
    }

    const invalid = live({
      labelRfidInfo: tag({ tagPresent: "yes" }),
      paperInfo: { valid: "yes", paperType: LabelType.WithGaps },
    } as unknown as ConsumableSnapshot);
    expect(invalid.labelTag).toMatchObject({ known: false, reason: "invalid" });
    expect(invalid.paper).toMatchObject({ known: false, reason: "invalid" });
  });
});
