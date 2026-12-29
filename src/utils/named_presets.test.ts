import { afterEach, beforeEach, describe, expect, it } from "vitest";
import type { LabelProps } from "$/types";
import {
  appendStoredPreset,
  assignImportedPresetNames,
  deleteNamedPreset,
  findNamedPresetTarget,
  hasStoredPresetName,
  importNamedPresets,
  overwriteNamedPreset,
  loadStoredPresets,
  makeNamedPreset,
  resolveStoredPreset,
  saveNamedPreset,
  storedPresetMatchesLabel,
  validatePresetRecords,
} from "$/utils/named_presets";
import { MAX_LABEL_DIMENSION } from "$/utils/import_safety";

class MemoryStorage {
  private values = new Map<string, string>();
  getItem(key: string) { return this.values.get(key) ?? null; }
  setItem(key: string, value: string) { this.values.set(key, String(value)); }
  removeItem(key: string) { this.values.delete(key); }
  clear() { this.values.clear(); }
  key(index: number) { return [...this.values.keys()][index] ?? null; }
  get length() { return this.values.size; }
}

const originalNavigator = Object.getOwnPropertyDescriptor(globalThis, "navigator");

class QueueLocks {
  private chain: Promise<unknown> = Promise.resolve();
  request(_name: string, _options: unknown, callback: () => Promise<unknown>) {
    const run = this.chain.then(() => callback());
    this.chain = run.then(() => undefined, () => undefined);
    return run;
  }
}

const installLocks = (locks: unknown) => {
  Object.defineProperty(globalThis, "navigator", { configurable: true, value: { locks } });
};

const props: LabelProps = {
  printDirection: "top",
  dpmm: 11.81,
  size: { width: 567, height: 354 },
  shape: "rounded_rect",
  split: "vertical",
  splitParts: 3,
  tailPos: "bottom",
  tailLength: 12,
  mirror: "copy",
};

describe("named presets", () => {
  beforeEach(() => {
    Object.defineProperty(globalThis, "localStorage", { configurable: true, value: new MemoryStorage() });
    installLocks(new QueueLocks());
  });

  afterEach(() => {
    if (originalNavigator) Object.defineProperty(globalThis, "navigator", originalNavigator);
  });

  it("saves the current pixels and supported label fields as px", () => {
    expect(makeNamedPreset("Shop 48", props)).toEqual({
      title: "Shop 48",
      width: 567,
      height: 354,
      unit: "px",
      dpmm: 11.81,
      printDirection: "top",
      shape: "rounded_rect",
      split: "vertical",
      splitParts: 3,
      tailPos: "bottom",
      tailLength: 12,
      mirror: "copy",
    });
  });

  it("resolves px exactly and mm with the LabelDesk round rule", () => {
    const px = resolveStoredPreset({ ...makeNamedPreset("px", { ...props, size: { width: 241, height: 104.9 } }) });
    expect(px.ok && px.preset.width).toBe(241);
    expect(px.ok && px.preset.height).toBe(104.9);
    const mm = resolveStoredPreset({
      title: "mm",
      width: 40,
      height: 12,
      unit: "mm",
      dpmm: 11.81,
      printDirection: "left",
      shape: "rect",
      split: "none",
    });
    expect(mm.ok && [mm.preset.width, mm.preset.height]).toEqual([472, 142]);
  });

  it("converts a millimetre tail once and preserves pixel tails when saving a named preset", () => {
    const preset = { ...makeNamedPreset("Tail", props), unit: "mm" as const, width: 40, height: 12, tailLength: 2 };
    const applied = resolveStoredPreset(preset);
    expect(applied.ok && applied.preset.tailLength).toBe(23);
    if (!applied.ok) throw new Error(applied.reason);
    const { width, height, ...fields } = applied.preset;
    const saved = makeNamedPreset("Saved", { ...fields, size: { width, height } });
    expect(saved).toMatchObject({ unit: "px", tailLength: 23, tailPos: "bottom" });
    expect(resolveStoredPreset(saved)).toEqual(applied);
    const fractional = resolveStoredPreset({ ...saved, tailLength: 2.5 });
    expect(fractional.ok && fractional.preset.tailLength).toBe(2.5);
  });

  it("applies the original option limits to a stored preset", () => {
    const applied = resolveStoredPreset({
      ...makeNamedPreset("Incoherent", props),
      shape: "circle",
      split: "vertical",
      splitParts: 3,
      tailLength: 12,
      mirror: "flip",
    });
    expect(applied.ok && applied.preset).toMatchObject({
      shape: "circle",
      split: "none",
      splitParts: 3,
      tailLength: 0,
      mirror: "copy",
    });
  });

  it("rejects tails whose converted length cannot fit the corresponding canvas axis", () => {
    const preset = { ...makeNamedPreset("Tail", props), unit: "mm" as const, width: 40, height: 12, tailLength: 13 };
    for (const tailLength of [13, -1, Number.MAX_VALUE]) {
      expect(resolveStoredPreset({ ...preset, tailLength })).toMatchObject({ ok: false, reason: expect.stringContaining("tail") });
    }
    expect(resolveStoredPreset({ ...preset, tailPos: "right" }).ok).toBe(true);
  });

  it("requires positive content before and after millimetre conversion", () => {
    const preset = { ...makeNamedPreset("Tail", props), unit: "mm" as const, width: 40, height: 2 };
    // The paper rounds to 24 px and the tail floors to 23 px.
    for (const tailLength of [2, 2.01]) {
      expect(resolveStoredPreset({ ...preset, tailLength }).ok).toBe(false);
    }
    // There is space in millimetres but the paper and the tail both become 16 px.
    expect(resolveStoredPreset({ ...preset, dpmm: 8, height: 2.04, tailLength: 2 }).ok).toBe(false);
    expect(resolveStoredPreset({ ...preset, tailLength: 1.99 }).ok).toBe(true);
  });

  it("preserves existing records when a new, overwritten or imported preset would have no content", async () => {
    const original = { ...makeNamedPreset("Original", props), extension: "keep" };
    const bytes = JSON.stringify([original]);
    localStorage.setItem("label_presets", bytes);
    const invalid = { ...original, title: "New", tailLength: original.height };
    expect((await saveNamedPreset(invalid)).status).toBe("error");
    expect(localStorage.getItem("label_presets")).toBe(bytes);
    expect((await overwriteNamedPreset({ title: "Original", raw: original }, invalid)).status).toBe("invalid");
    expect(localStorage.getItem("label_presets")).toBe(bytes);
    expect((await importNamedPresets([original, invalid])).status).toBe("error");
    expect(localStorage.getItem("label_presets")).toBe(bytes);
  });

  it("rejects invalid dpmm, out-of-range sizes and sub-pixel axes", () => {
    const badDpmm = resolveStoredPreset({ ...makeNamedPreset("x", props), dpmm: 5000 });
    expect(badDpmm.ok).toBe(false);
    if (!badDpmm.ok) expect(badDpmm.reason).toContain("dpmm");
    const tooLarge = resolveStoredPreset({
      ...makeNamedPreset("x", props),
      width: MAX_LABEL_DIMENSION + 1,
    });
    expect(tooLarge.ok).toBe(false);
    if (!tooLarge.ok) expect(tooLarge.reason).toContain("outside");
    for (const size of [{ width: 0.9, height: 96 }, { width: 96, height: 0.9 }]) {
      const small = resolveStoredPreset({ ...makeNamedPreset("small", props), ...size });
      expect(small.ok).toBe(false);
      if (!small.ok) expect(small.reason).toContain("one raster pixel");
    }
    expect(resolveStoredPreset({ ...makeNamedPreset("ok", props), width: 1.2, height: 96 }).ok).toBe(true);
  });

  it("distinguishes missing, valid, read-error, corrupt and wrong-root data", () => {
    expect(loadStoredPresets().status).toBe("missing");
    localStorage.setItem("label_presets", "[]");
    expect(loadStoredPresets().status).toBe("ok");
    localStorage.setItem("label_presets", "not-json");
    const corrupt = loadStoredPresets();
    expect(corrupt.status).toBe("invalid-json");
    expect(corrupt.errors[0]).toContain("not valid JSON");
    expect(corrupt.problems).toEqual([{ code: "stored-json" }]);
    localStorage.setItem("label_presets", JSON.stringify({ title: "x" }));
    const wrongRoot = loadStoredPresets();
    expect(wrongRoot.status).toBe("invalid-root");
    expect(wrongRoot.problems).toEqual([{ code: "stored-root" }]);

    const storage = localStorage;
    const original = storage.getItem.bind(storage);
    storage.getItem = () => { throw new Error("denied"); };
    const readError = loadStoredPresets();
    storage.getItem = original;
    expect(readError.status).toBe("read-error");
    expect(readError.errors[0]).toContain("denied");
    expect(readError.problems).toEqual([{ code: "stored-read", detail: "Error: denied" }]);
  });

  it("saves the current offset under the lock", async () => {
    const offset = { x: 6, y: -4, offsetType: "inner" as const };
    const result = await saveNamedPreset(makeNamedPreset("With offset", { ...props, offset }));
    expect(result.status).toBe("saved");
    const raw = JSON.parse(localStorage.getItem("label_presets") ?? "[]");
    expect(raw[0]).toMatchObject({ title: "With offset", offset });
  });

  it("carries optional offsets through make, resolve and no-op comparison", () => {
    const offset = { x: -3, y: 4, offsetType: "inner" as const };
    const withOffset = makeNamedPreset("Offset", { ...props, offset });
    expect(withOffset.offset).toEqual(offset);
    expect(makeNamedPreset("Plain", props)).not.toHaveProperty("offset");
    const resolved = resolveStoredPreset(withOffset, withOffset.offset);
    expect(resolved.ok).toBe(true);
    if (!resolved.ok) return;
    expect(resolved.preset.offset).toEqual(offset);
    expect(storedPresetMatchesLabel(resolved.preset, { ...props, offset })).toBe(true);
    expect(storedPresetMatchesLabel(resolved.preset, props)).toBe(false);
    expect(storedPresetMatchesLabel(resolved.preset, { ...props, offset: { ...offset, x: 0 } })).toBe(false);
    const invalid = resolveStoredPreset(withOffset, { x: 1, y: 2, offsetType: "middle" as never });
    expect(invalid.ok).toBe(false);
  });

  it("loads valid records, reports invalid ones, and appends preserving raw entries", () => {
    const good = { ...makeNamedPreset("Good", props), offset: { x: 4, y: 5 } };
    const bad = { title: "Bad", width: 0, height: 12, unit: "mm", dpmm: 8, printDirection: "left", extra: 42 };
    const old = { title: "Old", width: 40, height: 12, unit: "mm", dpmm: 8, printDirection: "left" };
    localStorage.setItem("label_presets", JSON.stringify([good, bad, old]));
    const loaded = loadStoredPresets();
    expect(loaded.status).toBe("ok");
    expect(loaded.presets.map((preset) => preset.title)).toEqual(["Good", "Old"]);
    expect(loaded.errors).toHaveLength(1);
    expect(loaded.errors[0]).toContain("Bad");
    expect(loaded.problems).toEqual([{
      code: "record",
      index: 1,
      name: "Bad",
      path: "width",
      issue: { code: "too-small", minimum: 0, inclusive: false },
    }]);
    expect(loaded.rawRecords).toEqual([good, bad, old]);

    const appended = makeNamedPreset("New", props);
    expect(appendStoredPreset(loaded.rawRecords, appended).ok).toBe(true);
    const raw = JSON.parse(localStorage.getItem("label_presets") ?? "[]");
    expect(raw).toEqual([good, bad, old, appended]);
    expect(raw[0].offset).toEqual({ x: 4, y: 5 });
    expect(raw[1].extra).toBe(42);
  });

  it("stores an appended preset offset and omits it when absent", () => {
    const offset = { x: -2, y: 5, offsetType: "outer" as const };
    const withOffset = makeNamedPreset("Offset", { ...props, offset });
    expect(appendStoredPreset([], withOffset).ok).toBe(true);
    const raw = JSON.parse(localStorage.getItem("label_presets") ?? "[]");
    expect(raw[0]).toMatchObject({ title: "Offset", offset });
    expect(appendStoredPreset(raw, makeNamedPreset("Plain", props)).ok).toBe(true);
    const next = JSON.parse(localStorage.getItem("label_presets") ?? "[]");
    expect(next[1]).not.toHaveProperty("offset");
  });

  it("detects no-op applies across all supported label fields", () => {
    const resolved = resolveStoredPreset(makeNamedPreset("same", props));
    expect(resolved.ok).toBe(true);
    if (!resolved.ok) return;
    expect(storedPresetMatchesLabel(resolved.preset, props)).toBe(true);
    expect(storedPresetMatchesLabel(resolved.preset, { ...props, mirror: "flip" })).toBe(false);
    expect(storedPresetMatchesLabel(resolved.preset, { ...props, tailLength: 13 })).toBe(false);
  });

  it("serialises different names across concurrent locked saves", async () => {
    const a = makeNamedPreset("A first", props);
    const b = makeNamedPreset("B second", { ...props, size: { width: 100, height: 50 } });
    const results = await Promise.all([saveNamedPreset(a), saveNamedPreset(b)]);
    expect(results.map((result) => result.status).sort()).toEqual(["saved", "saved"]);
    const raw = JSON.parse(localStorage.getItem("label_presets") ?? "[]");
    expect(raw.map((record: { title: string }) => record.title)).toEqual(["A first", "B second"]);
  });

  it("allows only one of two concurrent same-name saves and reports the conflict", async () => {
    const a = makeNamedPreset("Same", props);
    const b = makeNamedPreset("Same", { ...props, size: { width: 100, height: 50 } });
    const results = await Promise.all([saveNamedPreset(a), saveNamedPreset(b)]);
    expect(results.filter((result) => result.status === "saved")).toHaveLength(1);
    const conflict = results.find((result) => result.status === "conflict");
    expect(conflict?.status === "conflict" && conflict.reason).toContain("already exists");
    expect(conflict?.status === "conflict" && conflict.problem)
      .toEqual({ code: "name-conflict", title: "Same" });
    const raw = JSON.parse(localStorage.getItem("label_presets") ?? "[]");
    expect(raw).toHaveLength(1);
    expect(raw[0].title).toBe("Same");
  });

  it("refuses to save when coordination is missing or fails", async () => {
    installLocks(undefined);
    const missing = await saveNamedPreset(makeNamedPreset("No lock", props));
    expect(missing.status).toBe("error");
    expect(missing.status === "error" && missing.reason).toContain("unavailable");
    expect(missing.status === "error" && missing.problem)
      .toEqual({ code: "locks-unavailable", action: "save" });
    expect(localStorage.getItem("label_presets")).toBeNull();

    installLocks({ request: async () => { throw new Error("lock failed"); } });
    const failed = await saveNamedPreset(makeNamedPreset("No lock", props));
    expect(failed.status).toBe("error");
    expect(failed.status === "error" && failed.reason).toContain("lock failed");
    expect(failed.status === "error" && failed.problem)
      .toEqual({ code: "coordination-failed", action: "save", detail: "Error: lock failed" });
    expect(localStorage.getItem("label_presets")).toBeNull();
  });

  it("reports a read failure inside the lock and does not write", async () => {
    const storage = localStorage;
    const original = storage.getItem.bind(storage);
    storage.getItem = () => { throw new Error("denied"); };
    const result = await saveNamedPreset(makeNamedPreset("Locked", props));
    storage.getItem = original;
    expect(result.status).toBe("error");
    expect(result.status === "error" && result.load?.status).toBe("read-error");
    expect(localStorage.getItem("label_presets")).toBeNull();
  });

  it("overwrites the confirmed target in place and keeps unknown fields", async () => {
    const targetRaw = {
      title: "Shop",
      width: 240,
      height: 96,
      unit: "px",
      dpmm: 8,
      printDirection: "left",
      offset: { x: 4, y: 5 },
    };
    const other = { title: "Other", width: 40, height: 12, unit: "mm", dpmm: 11.81, printDirection: "left" };
    const invalid = { title: "Bad", width: 0, height: 12, unit: "mm", dpmm: 8, printDirection: "left", extra: 7 };
    localStorage.setItem("label_presets", JSON.stringify([targetRaw, invalid, other]));
    const found = findNamedPresetTarget(JSON.parse(localStorage.getItem("label_presets") ?? "[]"), "Shop");
    expect(found.ok).toBe(true);
    if (!found.ok) return;
    const next = makeNamedPreset("Shop", { ...props, size: { width: 100, height: 50 } });
    const result = await overwriteNamedPreset(found.target, next);
    expect(result.status).toBe("saved");
    const raw = JSON.parse(localStorage.getItem("label_presets") ?? "[]");
    expect(raw[0]).toMatchObject({ title: "Shop", width: 100, height: 50, dpmm: 11.81 });
    expect(raw[0]).not.toHaveProperty("offset");
    expect(raw[1]).toEqual(invalid);
    expect(raw[2]).toEqual(other);
    expect(raw).toHaveLength(3);
  });

  it("replaces both feed and repeat directions without losing unrelated preset data", async () => {
    const reversed = makeNamedPreset("Roll", { ...props, reverseFeed: true, paperTurns: 3, mirrorCopyReversed: true });
    const old = { ...reversed, unrelated: 123 };
    localStorage.setItem("label_presets", JSON.stringify([old]));
    expect(resolveStoredPreset(loadStoredPresets().presets[0])).toMatchObject({
      ok: true, preset: { reverseFeed: true, paperTurns: 3, mirrorCopyReversed: true },
    });
    const result = await overwriteNamedPreset({ title: "Roll", raw: old }, makeNamedPreset("Roll", props));
    expect(result.status).toBe("saved");
    expect(loadStoredPresets().rawRecords).toEqual([{ ...makeNamedPreset("Roll", props), unrelated: 123 }]);
  });

  it("overwrites with the current offset and preserves other raw fields", async () => {
    const targetRaw = {
      title: "Shop",
      width: 240,
      height: 96,
      unit: "px",
      dpmm: 8,
      printDirection: "left",
      offset: { x: 4, y: 5, offsetType: "inner" },
      keep: "yes",
    };
    localStorage.setItem("label_presets", JSON.stringify([targetRaw]));
    const found = findNamedPresetTarget([targetRaw], "Shop");
    expect(found.ok).toBe(true);
    if (!found.ok) return;
    const offset = { x: -8, y: 3, offsetType: "outer" as const };
    const next = makeNamedPreset("Shop", { ...props, offset });
    const result = await overwriteNamedPreset(found.target, next);
    expect(result.status).toBe("saved");
    const raw = JSON.parse(localStorage.getItem("label_presets") ?? "[]");
    expect(raw[0]).toMatchObject({ title: "Shop", offset, keep: "yes" });
    expect(raw[0].width).toBe(props.size.width);
  });

  it("deletes only the confirmed target", async () => {
    const records = [
      { title: "Shop", width: 1, height: 1, unit: "mm", dpmm: 8, printDirection: "left" },
      { title: "Other", width: 2, height: 2, unit: "mm", dpmm: 8, printDirection: "left" },
      { title: "Bad", width: 0, height: 1, unit: "mm", dpmm: 8, printDirection: "left" },
    ];
    localStorage.setItem("label_presets", JSON.stringify(records));
    const found = findNamedPresetTarget(records, "Shop");
    expect(found.ok).toBe(true);
    if (!found.ok) return;
    const result = await deleteNamedPreset(found.target);
    expect(result.status).toBe("deleted");
    const raw = JSON.parse(localStorage.getItem("label_presets") ?? "[]");
    expect(raw.map((record: { title: string }) => record.title)).toEqual(["Other", "Bad"]);
  });

  it("refuses overwrite/delete when the target changed, disappeared or is ambiguous", async () => {
    const base = { title: "Shop", width: 1, height: 1, unit: "mm", dpmm: 8, printDirection: "left" };
    localStorage.setItem("label_presets", JSON.stringify([base]));
    const found = findNamedPresetTarget([base], "Shop");
    expect(found.ok).toBe(true);
    if (!found.ok) return;
    // Another tab changed the target after confirmation.
    localStorage.setItem("label_presets", JSON.stringify([{ ...base, width: 2 }]));
    const changed = await overwriteNamedPreset(found.target, makeNamedPreset("Shop", props));
    expect(changed.status).toBe("conflict");
    expect(changed.status === "conflict" && changed.problem)
      .toEqual({ code: "changed-elsewhere", title: "Shop" });
    expect(JSON.parse(localStorage.getItem("label_presets") ?? "[]")[0].width).toBe(2);

    // Deleted elsewhere.
    localStorage.setItem("label_presets", JSON.stringify([]));
    const deleted = await deleteNamedPreset(found.target);
    expect(deleted.status).toBe("conflict");
    expect(deleted.status === "conflict" && deleted.problem)
      .toEqual({ code: "deleted-elsewhere", title: "Shop" });

    // Ambiguous title.
    localStorage.setItem("label_presets", JSON.stringify([base, { ...base, width: 2 }]));
    const duplicated = await deleteNamedPreset(found.target);
    expect(duplicated.status).toBe("conflict");
    expect(duplicated.status === "conflict" && duplicated.problem)
      .toEqual({ code: "duplicated-elsewhere", title: "Shop" });
    expect(JSON.parse(localStorage.getItem("label_presets") ?? "[]")).toHaveLength(2);
  });

  it("derives overwrite/delete results from the written array even if a later read fails", async () => {
    class FailAfterWriteStorage extends MemoryStorage {
      afterWrite = false;
      seed(value: string) {
        super.setItem("label_presets", value);
        this.afterWrite = false;
      }
      override setItem(key: string, value: string) {
        super.setItem(key, value);
        if (key === "label_presets") this.afterWrite = true;
      }
      override getItem(key: string) {
        if (key === "label_presets" && this.afterWrite) throw new Error("post-write read failed");
        return super.getItem(key);
      }
      raw() {
        return super.getItem("label_presets");
      }
    }
    const storage = new FailAfterWriteStorage();
    Object.defineProperty(globalThis, "localStorage", { configurable: true, value: storage });
    const records = [
      { title: "Shop", width: 1, height: 1, unit: "mm", dpmm: 8, printDirection: "left", extra: 1 },
      { title: "Other", width: 2, height: 2, unit: "mm", dpmm: 8, printDirection: "left" },
    ];
    storage.seed(JSON.stringify(records));
    const found = findNamedPresetTarget(records, "Shop");
    expect(found.ok).toBe(true);
    if (!found.ok) return;
    const result = await overwriteNamedPreset(found.target, makeNamedPreset("Shop", props));
    expect(result.status).toBe("saved");
    expect(result.status === "saved" && result.presets.map((preset) => preset.title)).toEqual(["Shop", "Other"]);
    expect(result.status === "saved" && result.rawRecords[0]).toMatchObject({ title: "Shop", extra: 1 });
    expect(storage.raw()).toContain("extra");
    expect(validatePresetRecords(result.status === "saved" ? result.rawRecords : []).presets).toHaveLength(2);
  });

  it("reports a read failure inside an overwrite/delete lock and does not write", async () => {
    const records = [{ title: "Shop", width: 1, height: 1, unit: "mm", dpmm: 8, printDirection: "left" }];
    localStorage.setItem("label_presets", JSON.stringify(records));
    const found = findNamedPresetTarget(records, "Shop");
    expect(found.ok).toBe(true);
    if (!found.ok) return;
    const storage = localStorage;
    const original = storage.getItem.bind(storage);
    storage.getItem = () => { throw new Error("denied"); };
    const result = await deleteNamedPreset(found.target);
    storage.getItem = original;
    expect(result.status).toBe("error");
    expect(result.status === "error" && result.load?.status).toBe("read-error");
    expect(JSON.parse(localStorage.getItem("label_presets") ?? "[]")).toHaveLength(1);
  });

  it("keeps the first locked snapshot when a conflict would otherwise read again", async () => {
    class FirstReadStorage extends MemoryStorage {
      reads = 0;
      seed(value: string) { super.setItem("label_presets", value); }
      override getItem(key: string) {
        if (key === "label_presets") {
          this.reads += 1;
          if (this.reads > 1) throw new Error("second read failed");
        }
        return super.getItem(key);
      }
    }
    const storage = new FirstReadStorage();
    Object.defineProperty(globalThis, "localStorage", { configurable: true, value: storage });
    const targetRaw = { title: "Shop", width: 1, height: 1, unit: "mm", dpmm: 8, printDirection: "left" };
    const changed = { ...targetRaw, width: 2 };
    storage.seed(JSON.stringify([changed, { title: "Bad", width: 0, height: 1, unit: "mm", dpmm: 8, printDirection: "left" }]));
    const result = await deleteNamedPreset({ title: "Shop", raw: targetRaw });
    expect(result.status).toBe("conflict");
    expect(result.status === "conflict" && result.presets.map((preset) => preset.title)).toEqual(["Shop"]);
    expect(result.status === "conflict" && result.errors[0]).toContain("Bad");
    expect(result.status === "conflict" && result.problem)
      .toEqual({ code: "changed-elsewhere", title: "Shop" });
    expect(result.status === "conflict" && result.problems[0]?.code).toBe("record");
    expect(result.status === "conflict" && result.rawRecords[0]).toMatchObject({ width: 2 });
  });

  it("appends imported records once, suffixes conflicts and preserves existing raw", async () => {
    const existing = [
      { title: "Other", width: 1, height: 1, unit: "mm", dpmm: 8, printDirection: "left", keep: 1 },
      { title: "Shop", width: 0, height: 1, unit: "mm", dpmm: 8, printDirection: "left", bad: true },
    ];
    localStorage.setItem("label_presets", JSON.stringify(existing));
    const imported = [
      { ...makeNamedPreset("Shop", props), offset: { x: 1, y: 2, offsetType: "inner" as const }, unknown: "drop" },
      makeNamedPreset("shop", { ...props, size: { width: 100, height: 50 } }),
      makeNamedPreset("", { ...props, size: { width: 20, height: 20 } }),
    ];
    const result = await importNamedPresets(imported);
    expect(result.status).toBe("imported");
    if (result.status !== "imported") return;
    expect(result.importedCount).toBe(3);
    expect(result.renamedCount).toBe(2);
    const raw = JSON.parse(localStorage.getItem("label_presets") ?? "[]");
    expect(raw).toHaveLength(5);
    expect(raw[0]).toEqual(existing[0]);
    expect(raw[1]).toEqual(existing[1]);
    expect(raw[2]).toMatchObject({ title: "Shop (2)", offset: { x: 1, y: 2, offsetType: "inner" } });
    expect(raw[2]).not.toHaveProperty("unknown");
    expect(raw[3].title).toBe("shop (3)");
    expect(raw[4].title).toBe("");
  });

  it("assigns normalized suffixes without rescanning consumed numbers", () => {
    const records = [
      makeNamedPreset(" Shop ", props),
      makeNamedPreset("shop", props),
      makeNamedPreset("", props),
      makeNamedPreset("Shop (4)", props),
    ];
    const assignment = assignImportedPresetNames(records, [" shop ", "Shop (2)", "Shop (4)"]);
    expect(assignment.records.map((record) => record.title)).toEqual([
      "Shop (3)",
      "shop (5)",
      "",
      "Shop (4) (2)",
    ]);
    expect(assignment.renamedCount).toBe(3);
    expect(assignment.suffixChecks).toBeLessThan(10);
  });

  it("checks each same-name suffix once for a 1,000-record batch", () => {
    const records = Array.from({ length: 1000 }, () => makeNamedPreset("Shop", props));
    const assignment = assignImportedPresetNames(records, ["Shop"]);
    expect(assignment.renamedCount).toBe(1000);
    expect(assignment.records[0]?.title).toBe("Shop (2)");
    expect(assignment.records[999]?.title).toBe("Shop (1001)");
    // Old work compared every suffix from 2 for every item; this must stay linear.
    expect(assignment.suffixChecks).toBe(1000);
  });

  it("imports nothing without coordination or when the lock read/write fails", async () => {
    const existing = [{ title: "Existing", width: 1, height: 1, unit: "mm", dpmm: 8, printDirection: "left" }];
    localStorage.setItem("label_presets", JSON.stringify(existing));
    installLocks(undefined);
    const missing = await importNamedPresets([makeNamedPreset("X", props)]);
    expect(missing.status).toBe("error");
    expect(localStorage.getItem("label_presets")).toBe(JSON.stringify(existing));

    installLocks(new QueueLocks());
    const storage = localStorage;
    const originalGet = storage.getItem.bind(storage);
    storage.getItem = () => { throw new Error("denied"); };
    const readFail = await importNamedPresets([makeNamedPreset("X", props)]);
    storage.getItem = originalGet;
    expect(readFail.status).toBe("error");
    expect(readFail.status === "error" && readFail.load?.status).toBe("read-error");

    storage.setItem = () => { throw new Error("quota"); };
    const writeFail = await importNamedPresets([makeNamedPreset("X", props)]);
    expect(writeFail.status).toBe("error");
    expect(JSON.parse(localStorage.getItem("label_presets") ?? "[]")).toHaveLength(1);
  });

  it("refuses overwrite/delete without coordination", async () => {
    installLocks(undefined);
    const result = await deleteNamedPreset({ title: "Shop", raw: makeNamedPreset("Shop", props) });
    expect(result.status).toBe("error");
    expect(result.status === "error" && result.reason).toContain("unavailable");
    expect(localStorage.getItem("label_presets")).toBeNull();
  });

  it("reports write failures and name conflicts without mutating the raw list", () => {
    const raw = [{ title: "Shop", width: 1, height: 1, unit: "mm", dpmm: 8, printDirection: "left", extra: 1 }];
    localStorage.setItem("label_presets", JSON.stringify(raw));
    const before = localStorage.getItem("label_presets");
    const storage = localStorage;
    storage.setItem = () => { throw new Error("quota"); };
    const saved = appendStoredPreset(raw, makeNamedPreset("x", props));
    expect(saved.ok).toBe(false);
    if (!saved.ok) expect(saved.reason).toContain("quota");
    expect(localStorage.getItem("label_presets")).toBe(before);
    expect(hasStoredPresetName(raw, " shop ")).toBe(true);
    expect(hasStoredPresetName(raw, "Other")).toBe(false);
  });

  it("can delete a newly saved preset on first confirmation after a failed import", async () => {
    const saved = await saveNamedPreset(makeNamedPreset("A", props));
    if (saved.status !== "saved") throw new Error(saved.reason);
    const before = localStorage.getItem("label_presets");
    const write = localStorage.setItem;
    localStorage.setItem = () => { throw new DOMException("Storage full", "QuotaExceededError"); };
    const result = await importNamedPresets([makeNamedPreset("B", props)]);
    localStorage.setItem = write;
    expect(result).toMatchObject({ status: "error", problem: { code: "storage-quota" } });
    expect(localStorage.getItem("label_presets")).toBe(before);

    const found = findNamedPresetTarget(saved.rawRecords, "A");
    if (!found.ok) throw new Error(found.reason);
    expect(await deleteNamedPreset(found.target)).toMatchObject({ status: "deleted" });
    expect(localStorage.getItem("label_presets")).toBe("[]");
  });

  it("identifies quota exhaustion on every preset write path without changing storage", async () => {
    const existing = [
      { title: "Existing", width: 1, height: 1, unit: "mm", dpmm: 8, printDirection: "left", extra: 1 },
      { title: "Other", width: 2, height: 2, unit: "mm", dpmm: 8, printDirection: "left" },
    ];
    const storage = localStorage;
    storage.setItem("label_presets", JSON.stringify(existing));
    const before = storage.getItem("label_presets");
    const originalSetItem = storage.setItem;
    const quota = () => new DOMException("The quota has been exceeded.", "QuotaExceededError");
    storage.setItem = () => { throw quota(); };

    const saved = await saveNamedPreset(makeNamedPreset("New", props));
    expect(saved.status).toBe("error");
    expect(saved.status === "error" && saved.problem).toEqual({
      code: "storage-quota",
      action: "save",
    });
    expect(saved.status === "error" && saved.reason).toContain("QuotaExceededError");
    expect(storage.getItem("label_presets")).toBe(before);

    const imported = await importNamedPresets([makeNamedPreset("Imported", props)]);
    expect(imported.status).toBe("error");
    expect(imported.status === "error" && imported.problem).toEqual({
      code: "storage-quota",
      action: "import",
    });
    expect(storage.getItem("label_presets")).toBe(before);

    const found = findNamedPresetTarget(existing, "Existing");
    expect(found.ok).toBe(true);
    if (!found.ok) return;
    const overwritten = await overwriteNamedPreset(found.target, makeNamedPreset("Existing", props));
    expect(overwritten.status).toBe("error");
    expect(overwritten.status === "error" && overwritten.problem).toEqual({
      code: "storage-quota",
      action: "write",
    });
    expect(storage.getItem("label_presets")).toBe(before);

    const deleted = await deleteNamedPreset(found.target);
    expect(deleted.status).toBe("error");
    expect(deleted.status === "error" && deleted.problem).toEqual({
      code: "storage-quota",
      action: "write",
    });
    expect(storage.getItem("label_presets")).toBe(before);

    storage.setItem = originalSetItem;
  });
});
