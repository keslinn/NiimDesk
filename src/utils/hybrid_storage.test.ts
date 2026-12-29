// @vitest-environment happy-dom
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { get } from "svelte/store";
import { ExportedLabelTemplateSchema } from "$/types";
import { LocalStoragePersistence } from "$/utils/persistence";
import {
  HYBRID_MARKER_KEY,
  HYBRID_META_KEY,
  HYBRID_RECORDS_STORE,
  LEGACY_LABEL_MIGRATION_KEY,
  ensureHybridStorage,
  getHybridStorageState,
  hybridAddRecords,
  resetHybridStorageForTests,
  retryHybridStorage,
} from "$/utils/hybrid_storage";
import { installFakeIndexedDB, uninstallFakeIndexedDB, type FakeIndexedDB } from "$/test/fake_indexeddb";
import { USER_FONTS_KEY, userFonts } from "$/utils/user_font_store";
import {
  USER_ICONS_KEY,
  refreshUserIconsAsync,
  userIconLoadError,
  userIcons,
} from "$/utils/user_icon_store";
import type { ExportedLabelTemplate, UserFont } from "$/types";

class TestStorage implements Storage {
  private values = new Map<string, string>();
  failSetKey: string | undefined;
  failSetPrefix: string | undefined;
  failSetError: unknown = new DOMException("Quota exceeded", "QuotaExceededError");
  get length() { return this.values.size; }
  key(index: number) { return [...this.values.keys()][index] ?? null; }
  getItem(key: string) { return this.values.get(key) ?? null; }
  setItem(key: string, value: string) {
    if (this.failSetKey === key || (this.failSetPrefix !== undefined && key.startsWith(this.failSetPrefix))) {
      throw this.failSetError;
    }
    const text = String(value);
    this.values.set(key, text);
    Object.defineProperty(this, key, { configurable: true, enumerable: true, writable: true, value: text });
  }
  removeItem(key: string) {
    this.values.delete(key);
    delete (this as unknown as Record<string, unknown>)[key];
  }
  clear() {
    for (const key of [...this.values.keys()]) {
      delete (this as unknown as Record<string, unknown>)[key];
    }
    this.values.clear();
  }
  allValues() { return [...this.values.values()]; }
}

class QueueLocks {
  private chain: Promise<unknown> = Promise.resolve();
  request(
    _name: string,
    optionsOrCallback: unknown,
    maybeCallback?: () => Promise<unknown>,
  ) {
    const callback = typeof optionsOrCallback === "function"
      ? optionsOrCallback as () => Promise<unknown>
      : maybeCallback!;
    const run = this.chain.then(() => callback());
    this.chain = run.then(() => undefined, () => undefined);
    return run;
  }
}

const locks = new QueueLocks();

const template = (title: string, timestamp: number, extra: Record<string, unknown> = {}): ExportedLabelTemplate => ({
  canvas: { version: "7.0.0", objects: [] },
  label: { printDirection: "left", dpmm: 8, size: { width: 400, height: 240 } },
  title,
  timestamp,
  ...extra,
} as ExportedLabelTemplate);

const rawTemplate = (title: string, timestamp: number, extra: Record<string, unknown> = {}) =>
  JSON.stringify({
    canvas: { version: "7.0.0", objects: [] },
    label: { printDirection: "left", dpmm: 8, size: { width: 400, height: 240 } },
    title,
    timestamp,
    ...extra,
  });

let storage: TestStorage;
let factory: FakeIndexedDB;

beforeEach(() => {
  resetHybridStorageForTests();
  storage = new TestStorage();
  Object.defineProperty(globalThis, "localStorage", { configurable: true, value: storage });
  Object.defineProperty(globalThis, "navigator", { configurable: true, value: { locks } });
  factory = installFakeIndexedDB();
});

afterEach(() => {
  resetHybridStorageForTests();
  uninstallFakeIndexedDB();
});

describe("hybrid storage first-open migration", () => {
  it("copies all library records byte-for-byte, verifies them, and stops using the old copy", async () => {
    const validRaw = rawTemplate("Archive", 100, {
      csv: { data: "sku\nA1" },
      thumbnailBase64: "data:image/png;base64,AAAA",
      fonts: [{ family: "Archive font", mimeType: "font/woff2", gzippedDataB64: "AAAA" }],
      futureField: { nested: [1, 2, 3] },
    }).replace(/\s+"/g, ' "');
    const brokenRaw = "{not json";
    const defaultRaw = rawTemplate("Default", 50, { unknownDefault: true });
    const fontsRaw = '[{"family":"Local","mimeType":"font/ttf","gzippedDataB64":"AAAA","vendor":{"kept":true}},{"family":"Broken"}]';
    const iconsRaw = '[{"name":"legacy","data":"<svg/>","vendor":{"kept":true}},{"name":"broken","data":42}]';
    storage.setItem("saved_label_valid", validRaw);
    storage.setItem("saved_label_broken", brokenRaw);
    storage.setItem("default_template", defaultRaw);
    storage.setItem(USER_FONTS_KEY, fontsRaw);
    storage.setItem(USER_ICONS_KEY, iconsRaw);
    storage.setItem("locale", "en");

    const library = await LocalStoragePersistence.loadLabelsCoordinated();

    expect(library.storageWarning).toBeUndefined();
    expect(library.labels).toHaveLength(1);
    expect(library.labels[0].id).toBe("saved_label_valid");
    expect(library.labels[0].storageRaw).toBe(validRaw);
    expect(library.unreadable).toBe(1);
    expect(getHybridStorageState().mode).toBe("indexeddb");
    expect(JSON.parse(storage.getItem(HYBRID_MARKER_KEY)!)).toMatchObject({
      version: 1,
      authority: "indexeddb",
    });
    expect(factory.records().get("saved_label_valid")).toBe(validRaw);
    expect(factory.records().get("saved_label_broken")).toBe(brokenRaw);
    expect(factory.records().get("default_template")).toBe(defaultRaw);
    expect(factory.records().get(USER_FONTS_KEY)).toBe(fontsRaw);
    expect(factory.records().get(USER_ICONS_KEY)).toBe(iconsRaw);
    expect(factory.meta().get(HYBRID_META_KEY)).toMatchObject({
      version: 1,
      state: "active",
      recordCount: 5,
    });
    // Old localStorage values are retained untouched for recovery.
    for (const key of ["saved_label_valid", "saved_label_broken", "default_template", USER_FONTS_KEY, USER_ICONS_KEY]) {
      expect(storage.getItem(key)).not.toBeNull();
    }
    expect(storage.getItem("saved_label_valid")).toBe(validRaw);
    expect(storage.getItem("locale")).toBe("en");
  });

  it("keeps new large labels only in IndexedDB and never dual-writes localStorage", async () => {
    storage.setItem("saved_label_existing", rawTemplate("Existing", 100));
    await LocalStoragePersistence.loadLabelsCoordinated();
    storage.failSetPrefix = "saved_label_new";
    const large = template("Large", 200, {
      csv: { data: "x".repeat(250_000) },
      thumbnailBase64: `data:image/png;base64,${"A".repeat(100_000)}`,
    });

    const result = await LocalStoragePersistence.saveLabels([large]);

    expect(result).toEqual({ zodErrors: [], otherErrors: [] });
    const loaded = await LocalStoragePersistence.loadLabels();
    expect(loaded.some(label => label.title === "Large")).toBe(true);
    expect(loaded.find(label => label.title === "Large")?.csv?.data.length).toBe(250_000);
    const added = [...factory.records().keys()].find(key => key.startsWith("saved_label_2"));
    expect(added).toBeDefined();
    expect(storage.getItem(added!)).toBeNull();
    expect(storage.getItem("saved_label_existing")).toBe(rawTemplate("Existing", 100));
  });

  it("is idempotent on reopen and never lets stale localStorage overwrite or revive records", async () => {
    storage.setItem("saved_label_keep", rawTemplate("Keep", 100));
    storage.setItem("default_template", rawTemplate("Old default", 50));
    await LocalStoragePersistence.loadLabelsCoordinated();
    await LocalStoragePersistence.saveLabels([template("Added", 200)]);
    const defaultNext = template("New default", 60);
    const set = await LocalStoragePersistence.setDefaultTemplateCoordinated(
      defaultNext,
      rawTemplate("Old default", 50),
    );
    expect(set.status).toBe("written");
    const recordsBefore = new Map(factory.records());
    const metaBefore = factory.meta().get(HYBRID_META_KEY);

    // Simulate an old tab/local copy changing after the switch.
    storage.setItem("saved_label_keep", "{stale");
    storage.setItem("saved_label_revived", rawTemplate("Revived", 300));
    storage.setItem("default_template", rawTemplate("Stale default", 70));
    resetHybridStorageForTests();

    const reopened = await LocalStoragePersistence.loadLabelsCoordinated();
    expect(reopened.labels.map(label => label.title).sort()).toEqual(["Added", "Keep"]);
    expect(JSON.parse(reopened.labels.find(label => label.title === "Keep")!.storageRaw).title).toBe("Keep");
    const defaultLoaded = await LocalStoragePersistence.loadDefaultTemplateDetailed();
    expect(defaultLoaded.status).toBe("ok");
    if (defaultLoaded.status === "ok") expect(defaultLoaded.template.title).toBe("New default");
    expect(factory.records().get("saved_label_keep")).toBe(recordsBefore.get("saved_label_keep"));
    expect(factory.records().has("saved_label_revived")).toBe(false);
    expect(factory.meta().get(HYBRID_META_KEY)).toEqual(metaBefore);
  });

  it("keeps IndexedDB authoritative when the localStorage marker alone disappears", async () => {
    storage.setItem("saved_label_meta_active", rawTemplate("Meta active", 100));
    await LocalStoragePersistence.loadLabelsCoordinated();
    expect(factory.meta().get(HYBRID_META_KEY)).toMatchObject({ state: "active" });
    storage.removeItem(HYBRID_MARKER_KEY);
    storage.setItem("saved_label_meta_active", rawTemplate("Stale old", 100));
    storage.setItem("saved_label_reappeared", rawTemplate("Reappeared", 300));
    resetHybridStorageForTests();

    const reopened = await LocalStoragePersistence.loadLabelsCoordinated();
    expect(reopened.labels.map(label => label.title)).toEqual(["Meta active"]);
    expect(factory.records().has("saved_label_reappeared")).toBe(false);
    expect(storage.getItem(HYBRID_MARKER_KEY)).not.toBeNull();
  });

  it("counts lightweight localStorage preferences plus active IndexedDB records, not the stale copy", async () => {
    storage.setItem("saved_label_usage", rawTemplate("Usage", 100));
    storage.setItem("locale", "zh_cn");
    await LocalStoragePersistence.loadLabelsCoordinated();
    // The stale localStorage heavy copy is retained but not counted twice.
    const localOnly = ("zh_cn".length + "locale".length) * 2;
    let indexed = 0;
    for (const [key, raw] of factory.records()) indexed += (String(raw).length + key.length) * 2;
    const expected = Math.floor((localOnly + indexed) / 1024);
    expect(await LocalStoragePersistence.usedSpace()).toBe(expected);
  });

  it("serializes two tabs opening the same old library into one migrated copy", async () => {
    storage.setItem("saved_label_once", rawTemplate("Once", 100));
    const [a, b] = await Promise.all([
      LocalStoragePersistence.loadLabelsCoordinated(),
      LocalStoragePersistence.loadLabelsCoordinated(),
    ]);
    expect(a.labels).toHaveLength(1);
    expect(b.labels).toHaveLength(1);
    expect([...factory.records().keys()].filter(key => key.startsWith("saved_label_"))).toEqual(["saved_label_once"]);
    expect(factory.meta().size).toBe(1);
  });
});

describe("hybrid migration failures and fallback", () => {
  it("falls back safely to localStorage on quota/transaction aborts, keeps writes, then retries", async () => {
    storage.setItem("saved_label_old", rawTemplate("Old", 100));
    storage.setItem("default_template", rawTemplate("Default", 50));
    const oldRaw = storage.getItem("saved_label_old")!;
    factory.failWrites = true;

    const fallback = await LocalStoragePersistence.loadLabelsCoordinated();
    expect(fallback.labels.map(label => label.id)).toEqual(["saved_label_old"]);
    expect(fallback.storageWarning).toMatchObject({ code: "hybrid-migration-write-failed" });
    expect(storage.getItem("saved_label_old")).toBe(oldRaw);
    expect(storage.getItem(HYBRID_MARKER_KEY)).toBeNull();
    expect(factory.records().size).toBe(0);
    expect(factory.meta().size).toBe(0);

    const fallbackSave = await LocalStoragePersistence.saveLabels([template("Fallback written", 200)]);
    expect(fallbackSave).toEqual({ zodErrors: [], otherErrors: [] });
    expect([...storage.allValues()].some(value => value.includes("Fallback written"))).toBe(true);
    expect([...factory.records().values()].some(value => String(value).includes("Fallback written"))).toBe(false);

    factory.failWrites = false;
    const migrated = await LocalStoragePersistence.loadLabelsCoordinated();
    expect(migrated.storageWarning).toBeUndefined();
    expect(migrated.labels.map(label => label.title).sort()).toEqual(["Fallback written", "Old"]);
    expect([...factory.records().values()].some(value => String(value).includes("Fallback written"))).toBe(true);
    expect(storage.getItem("saved_label_old")).toBe(oldRaw);
  });

  it("aborts the batch atomically when a later put is rejected, reporting the native error", async () => {
    storage.setItem("saved_label_old", rawTemplate("Old", 100));
    await LocalStoragePersistence.loadLabelsCoordinated();
    factory.failWrites = true;

    const result = await LocalStoragePersistence.saveLabels([
      template("First", 200),
      template("Second", 201),
    ]);
    expect(result.zodErrors).toEqual([]);
    expect(result.otherErrors).toHaveLength(1);
    expect((result.otherErrors[0] as DOMException).name).toBe("QuotaExceededError");
    expect([...factory.records().keys()].filter(key => key.startsWith("saved_label_"))).toEqual(["saved_label_old"]);
    expect((await LocalStoragePersistence.loadLabels()).map(label => label.title)).toEqual(["Old"]);
  });

  it("does not activate migration when readback verification fails, and retries cleanly", async () => {
    storage.setItem("saved_label_verify", rawTemplate("Verify", 100));
    factory.afterCommit = () => {
      factory.afterCommit = undefined;
      factory.records().set("saved_label_verify", "{corrupted}");
    };

    const failed = await LocalStoragePersistence.loadLabelsCoordinated();
    expect(failed.labels.map(label => label.title)).toEqual(["Verify"]);
    expect(failed.storageWarning).toMatchObject({ code: "hybrid-migration-verify-failed" });
    expect(storage.getItem(HYBRID_MARKER_KEY)).toBeNull();
    expect(storage.getItem("saved_label_verify")).toBe(rawTemplate("Verify", 100));

    const retried = await LocalStoragePersistence.loadLabelsCoordinated();
    expect(retried.storageWarning).toBeUndefined();
    expect(factory.records().get("saved_label_verify")).toBe(rawTemplate("Verify", 100));
    expect(storage.getItem(HYBRID_MARKER_KEY)).not.toBeNull();
  });

  it("keeps the old library authoritative when the migration marker cannot be written", async () => {
    storage.setItem("saved_label_marker", rawTemplate("Marker", 100));
    storage.failSetKey = HYBRID_MARKER_KEY;
    const failed = await LocalStoragePersistence.loadLabelsCoordinated();
    expect(failed.labels.map(label => label.title)).toEqual(["Marker"]);
    expect(failed.storageWarning).toMatchObject({ code: "hybrid-migration-marker-failed" });
    expect(storage.getItem(HYBRID_MARKER_KEY)).toBeNull();
    expect(factory.records().get("saved_label_marker")).toBe(rawTemplate("Marker", 100));
    // A fallback write is copied when the marker can be written later.
    await LocalStoragePersistence.saveLabels([template("Marker fallback", 200)]);
    storage.failSetKey = undefined;
    const retried = await LocalStoragePersistence.loadLabelsCoordinated();
    expect(retried.storageWarning).toBeUndefined();
    expect(retried.labels.map(label => label.title).sort()).toEqual(["Marker", "Marker fallback"]);
  });

  it("uses legacy localStorage with a warning when Web Locks are unavailable", async () => {
    storage.setItem("saved_label_locked", rawTemplate("Locked", 100));
    Object.defineProperty(globalThis, "navigator", { configurable: true, value: { locks: undefined } });

    const result = await LocalStoragePersistence.loadLabelsCoordinated();
    expect(result.labels.map(label => label.title)).toEqual(["Locked"]);
    expect(result.storageWarning).toMatchObject({ code: "hybrid-migration-coordination-unavailable" });
    expect(factory.records().size).toBe(0);
    expect(storage.getItem(HYBRID_MARKER_KEY)).toBeNull();
    expect(storage.getItem("saved_label_locked")).toBe(rawTemplate("Locked", 100));
  });

  it("safely falls back with a warning when the database is blocked before migration", async () => {
    storage.setItem("saved_label_blocked", rawTemplate("Blocked", 100));
    factory.openMode = "blocked";
    const result = await LocalStoragePersistence.loadLabelsCoordinated();
    expect(result.labels.map(label => label.title)).toEqual(["Blocked"]);
    expect(result.storageWarning).toMatchObject({ code: "hybrid-indexeddb-blocked" });
    expect(storage.getItem("saved_label_blocked")).toBe(rawTemplate("Blocked", 100));
    expect(storage.getItem(HYBRID_MARKER_KEY)).toBeNull();
  });

  it("never falls back to the stale old copy after migration when IndexedDB becomes unavailable", async () => {
    storage.setItem("saved_label_after", rawTemplate("After", 100));
    storage.setItem("default_template", rawTemplate("Default", 50));
    await LocalStoragePersistence.loadLabelsCoordinated();
    const oldAfter = storage.getItem("saved_label_after")!;
    const oldDefault = storage.getItem("default_template")!;
    factory.openMode = "fail";
    resetHybridStorageForTests();

    await expect(LocalStoragePersistence.loadLabelsCoordinated()).rejects.toMatchObject({
      problem: { code: "hybrid-storage-unavailable" },
    });
    expect(await LocalStoragePersistence.loadDefaultTemplateDetailed()).toMatchObject({
      status: "unreadable",
    });
    const save = await LocalStoragePersistence.saveLabels([template("Should not save", 200)]);
    expect(save.otherErrors).toHaveLength(1);
    expect(storage.getItem("saved_label_after")).toBe(oldAfter);
    expect(storage.getItem("default_template")).toBe(oldDefault);
    expect([...storage.allValues()].some(value => String(value).includes("Should not save"))).toBe(false);
    await expect(Promise.resolve(LocalStoragePersistence.usedSpace())).rejects.toThrow();
    await expect(userFonts.add({ family: "Blocked", mimeType: "font/ttf", gzippedDataB64: "AAAA" }))
      .rejects.toMatchObject({ problem: { code: "storage-unreadable" } });
    await expect(userIcons.add([{ name: "blocked", data: "<svg/>" }]))
      .rejects.toMatchObject({ code: "unreadable" });
  }, 10_000);

  it("treats a missing IndexedDB API with an existing authority marker as unavailable, not legacy", async () => {
    storage.setItem("saved_label_missing_api", rawTemplate("Missing API", 100));
    await LocalStoragePersistence.loadLabelsCoordinated();
    uninstallFakeIndexedDB();
    resetHybridStorageForTests();

    await expect(LocalStoragePersistence.loadLabelsCoordinated()).rejects.toMatchObject({
      problem: { code: "hybrid-storage-unavailable" },
    });
    const save = await LocalStoragePersistence.saveLabels([template("No fallback", 200)]);
    expect(save.otherErrors).toHaveLength(1);
    expect(storage.getItem("saved_label_missing_api")).toBe(rawTemplate("Missing API", 100));
    expect([...storage.allValues()].some(value => String(value).includes("No fallback"))).toBe(false);
  });

  it("blocks every sync legacy write when a corrupted marker exists and IndexedDB is missing", async () => {
    const oldRaw = rawTemplate("Old", 100);
    const defaultRaw = rawTemplate("Default", 50);
    const existingFont: UserFont = {
      family: "Existing",
      mimeType: "font/ttf",
      gzippedDataB64: "AAAA",
    };
    const fontsRaw = JSON.stringify([existingFont]);
    const iconsRaw = JSON.stringify([{ name: "existing", data: "<svg/>" }]);
    storage.setItem("saved_label_old", oldRaw);
    storage.setItem("default_template", defaultRaw);
    storage.setItem(USER_FONTS_KEY, fontsRaw);
    storage.setItem(USER_ICONS_KEY, iconsRaw);

    const migrated = await LocalStoragePersistence.loadLabelsCoordinated();
    const old = migrated.labels.find(label => label.id === "saved_label_old")!;
    expect(await LocalStoragePersistence.saveLabels([template("New", 200)]))
      .toEqual({ zodErrors: [], otherErrors: [] });
    await LocalStoragePersistence.deleteLabel(old.id, old.storageRaw);
    await userFonts.refreshAsync();
    await refreshUserIconsAsync();

    storage.setItem(HYBRID_MARKER_KEY, "broken");
    uninstallFakeIndexedDB();
    resetHybridStorageForTests();

    await expect(LocalStoragePersistence.loadLabelsCoordinated()).rejects.toMatchObject({
      problem: { code: "hybrid-storage-unavailable" },
    });
    const blockedLabel = await LocalStoragePersistence.saveLabels([template("Blocked label", 300)]);
    expect(blockedLabel.otherErrors).toHaveLength(1);
    await expect(LocalStoragePersistence.saveDefaultTemplate(template("Blocked default", 60)))
      .rejects.toThrow();
    expect(await LocalStoragePersistence.setDefaultTemplateCoordinated(
      template("Blocked coordinated default", 61),
      defaultRaw,
    )).toMatchObject({ status: "error" });
    await expect(Promise.resolve(LocalStoragePersistence.usedSpace())).rejects.toThrow();

    await userFonts.refreshAsync();
    expect(get(userFonts)).toEqual([]);
    await expect(userFonts.add({
      family: "Blocked font",
      mimeType: "font/ttf",
      gzippedDataB64: "BBBB",
    })).rejects.toMatchObject({ problem: { code: "storage-unreadable" } });
    await expect(userFonts.remove(existingFont))
      .rejects.toMatchObject({ problem: { code: "storage-unreadable" } });
    await expect(userFonts.previewEmbedded([{
      family: "Blocked preview",
      mimeType: "font/ttf",
      gzippedDataB64: "CCCC",
    }])).rejects.toMatchObject({ problem: { code: "storage-unreadable" } });

    expect(await refreshUserIconsAsync()).toBe(false);
    expect(get(userIconLoadError)).toBeTruthy();
    expect(get(userIcons)).toEqual([]);
    await expect(userIcons.add([{ name: "blocked", data: "<svg id=\"blocked\"/>" }]))
      .rejects.toMatchObject({ code: "unreadable" });
    await expect(userIcons.remove({ name: "existing", data: "<svg/>" }))
      .rejects.toMatchObject({ code: "unreadable" });

    expect(storage.getItem("saved_label_old")).toBe(oldRaw);
    expect(storage.getItem("default_template")).toBe(defaultRaw);
    expect(storage.getItem(USER_FONTS_KEY)).toBe(fontsRaw);
    expect(storage.getItem(USER_ICONS_KEY)).toBe(iconsRaw);
    expect(storage.getItem(HYBRID_MARKER_KEY)).toBe("broken");
    for (const title of ["Blocked label", "Blocked default", "Blocked coordinated default", "Blocked font", "Blocked preview", "blocked"]) {
      expect(storage.allValues().some(value => String(value).includes(title))).toBe(false);
      expect([...factory.records().values()].some(value => String(value).includes(title))).toBe(false);
    }

    Object.defineProperty(globalThis, "indexedDB", {
      configurable: true,
      value: factory,
    });
    resetHybridStorageForTests();
    const restored = await LocalStoragePersistence.loadLabelsCoordinated();
    expect(restored.labels.map(label => label.title)).toEqual(["New"]);
    expect([...factory.records().values()].some(value => String(value).includes("Blocked label"))).toBe(false);
  });
});

describe("hybrid activation and prepared-metadata safety", () => {
  const isActivationWrite = (info: {
    storeName: string;
    key: string | undefined;
    value: unknown;
    mode: IDBTransactionMode;
  }) => info.mode === "readwrite" &&
    info.storeName === "meta" &&
    info.key === HYBRID_META_KEY &&
    info.value !== null &&
    typeof info.value === "object" &&
    (info.value as { state?: unknown }).state === "active";

  it("retries and awaits activation before allowing writes, so post-switch labels survive marker loss", async () => {
    storage.setItem("saved_label_legacy", rawTemplate("Legacy", 100));
    const legacyRaw = storage.getItem("saved_label_legacy")!;
    let aborted = false;
    factory.beforeWrite = (info) => {
      if (!aborted && isActivationWrite(info)) {
        aborted = true;
        return new DOMException("activation aborted once", "AbortError");
      }
      return undefined;
    };

    const loaded = await LocalStoragePersistence.loadLabelsCoordinated();
    expect(loaded.labels.map(label => label.title)).toEqual(["Legacy"]);
    expect(aborted).toBe(true);
    expect(factory.meta().get(HYBRID_META_KEY)).toMatchObject({ state: "active" });
    expect(storage.getItem(HYBRID_MARKER_KEY)).not.toBeNull();

    const saved = await LocalStoragePersistence.saveLabels([template("后存标签", 200)]);
    expect(saved).toEqual({ zodErrors: [], otherErrors: [] });
    const addedKey = [...factory.records().entries()]
      .find(([, raw]) => String(raw).includes("后存标签"))?.[0];
    expect(addedKey).toBeDefined();

    // Only the small localStorage authority marker disappears; the old library
    // is still present and must never be used to clear the active database.
    storage.removeItem(HYBRID_MARKER_KEY);
    storage.setItem("saved_label_legacy", rawTemplate("Stale old", 100));
    storage.setItem("saved_label_reappeared", rawTemplate("Reappeared", 300));
    resetHybridStorageForTests();

    const reopened = await LocalStoragePersistence.loadLabelsCoordinated();
    expect(reopened.storageWarning).toBeUndefined();
    expect(reopened.labels.map(label => label.title).sort()).toEqual(["Legacy", "后存标签"]);
    expect(factory.records().get(addedKey!)).toBeDefined();
    expect(factory.records().get("saved_label_legacy")).toBe(legacyRaw);
    expect(factory.records().has("saved_label_reappeared")).toBe(false);
    expect(storage.getItem(HYBRID_MARKER_KEY)).not.toBeNull();
  });

  it("keeps marker-active prepared storage unavailable and blocks all writes until activation succeeds", async () => {
    storage.setItem("saved_label_legacy", rawTemplate("Legacy", 100));
    const legacyRaw = storage.getItem("saved_label_legacy")!;
    let failActivation = true;
    factory.beforeWrite = (info) => {
      if (failActivation && isActivationWrite(info)) {
        return new DOMException("activation rejected", "AbortError");
      }
      return undefined;
    };

    await expect(LocalStoragePersistence.loadLabelsCoordinated()).rejects.toMatchObject({
      problem: { code: "hybrid-storage-unavailable" },
    });
    expect(storage.getItem(HYBRID_MARKER_KEY)).not.toBeNull();
    expect(factory.meta().get(HYBRID_META_KEY)).toMatchObject({ state: "prepared" });
    expect(factory.records().get("saved_label_legacy")).toBe(legacyRaw);
    expect(storage.getItem("saved_label_legacy")).toBe(legacyRaw);

    const save = await LocalStoragePersistence.saveLabels([template("后存标签", 200)]);
    expect(save.otherErrors).toHaveLength(1);
    expect([...storage.allValues()].some(value => String(value).includes("后存标签"))).toBe(false);
    expect([...factory.records().values()].some(value => String(value).includes("后存标签"))).toBe(false);
    expect(await LocalStoragePersistence.setDefaultTemplateCoordinated(
      template("Blocked default", 60),
      null,
    )).toMatchObject({ status: "error" });
    await expect(userFonts.add({
      family: "Blocked",
      mimeType: "font/ttf",
      gzippedDataB64: "AAAA",
    })).rejects.toMatchObject({ problem: { code: "storage-unreadable" } });
    await expect(userIcons.add([{ name: "blocked", data: "<svg/>" }]))
      .rejects.toMatchObject({ code: "unreadable" });
    expect(factory.records().get("saved_label_legacy")).toBe(legacyRaw);
    expect(factory.records().size).toBe(1);

    resetHybridStorageForTests();
    const [first, second] = await Promise.all([
      ensureHybridStorage(true),
      ensureHybridStorage(true),
    ]);
    expect(first.mode).toBe("unavailable");
    expect(second.mode).toBe("unavailable");
    expect(factory.meta().get(HYBRID_META_KEY)).toMatchObject({ state: "prepared" });
    expect(factory.records().get("saved_label_legacy")).toBe(legacyRaw);
    expect(factory.records().size).toBe(1);

    failActivation = false;
    resetHybridStorageForTests();
    const [third, fourth] = await Promise.all([
      ensureHybridStorage(true),
      ensureHybridStorage(true),
    ]);
    expect(third.mode).toBe("indexeddb");
    expect(fourth.mode).toBe("indexeddb");
    expect(factory.meta().get(HYBRID_META_KEY)).toMatchObject({ state: "active" });
    const recovered = await LocalStoragePersistence.loadLabelsCoordinated();
    expect(recovered.labels.map(label => label.title)).toEqual(["Legacy"]);
    expect(recovered.storageWarning).toBeUndefined();
  });

  it("does not silently clear records when metadata is missing or corrupt", async () => {
    storage.setItem("saved_label_legacy", rawTemplate("Legacy", 100));
    await LocalStoragePersistence.loadLabelsCoordinated();
    await LocalStoragePersistence.saveLabels([template("Active", 200)]);
    const recordsBefore = [...factory.records().entries()].sort(([a], [b]) => a.localeCompare(b));
    const legacyRaw = storage.getItem("saved_label_legacy")!;

    for (const corruption of ["missing", "corrupt"] as const) {
      resetHybridStorageForTests();
      storage.removeItem(HYBRID_MARKER_KEY);
      if (corruption === "missing") {
        factory.meta().delete(HYBRID_META_KEY);
      } else {
        factory.meta().set(HYBRID_META_KEY, {
          version: 1,
          state: "unexpected",
          migrationId: "broken",
          recordCount: 1,
        });
      }
      resetHybridStorageForTests();

      await expect(LocalStoragePersistence.loadLabelsCoordinated()).rejects.toMatchObject({
        problem: { code: "hybrid-storage-unavailable" },
      });
      expect([...factory.records().entries()].sort(([a], [b]) => a.localeCompare(b)))
        .toEqual(recordsBefore);
      expect(storage.getItem("saved_label_legacy")).toBe(legacyRaw);
      const save = await LocalStoragePersistence.saveLabels([template("Blocked", 300)]);
      expect(save.otherErrors).toHaveLength(1);
      expect([...factory.records().values()].some(value => String(value).includes("Blocked"))).toBe(false);
      expect([...storage.allValues()].some(value => String(value).includes("Blocked"))).toBe(false);
    }
  });

  it("refuses to overwrite prepared records whose count no longer matches metadata", async () => {
    storage.setItem("saved_label_legacy", rawTemplate("Legacy", 100));
    await LocalStoragePersistence.loadLabelsCoordinated();
    await LocalStoragePersistence.saveLabels([template("Active", 200)]);
    const recordsBefore = [...factory.records().entries()].sort(([a], [b]) => a.localeCompare(b));

    factory.meta().set(HYBRID_META_KEY, {
      version: 1,
      state: "prepared",
      migrationId: "previous",
      recordCount: 1,
    });
    storage.removeItem(HYBRID_MARKER_KEY);
    resetHybridStorageForTests();

    await expect(LocalStoragePersistence.loadLabelsCoordinated()).rejects.toMatchObject({
      problem: {
        code: "hybrid-storage-unavailable",
        detail: expect.stringMatching(/prepared.*refusing to overwrite/i),
      },
    });
    expect([...factory.records().entries()].sort(([a], [b]) => a.localeCompare(b)))
      .toEqual(recordsBefore);
    expect(storage.getItem("saved_label_legacy")).toBe(rawTemplate("Legacy", 100));
  });
});

describe("hybrid default template and label record guards", () => {
  it("refuses batch additions that would overwrite an existing enabled record", async () => {
    storage.setItem("saved_label_existing", rawTemplate("Existing", 100));
    await LocalStoragePersistence.loadLabelsCoordinated();
    const existingRaw = factory.records().get("saved_label_existing");
    await expect(hybridAddRecords(() => [{
      key: "saved_label_existing",
      raw: rawTemplate("Overwrite", 200),
    }])).rejects.toThrow(/already exists/);
    expect(factory.records().get("saved_label_existing")).toBe(existingRaw);
  });

  it("compare-and-writes the default template in IndexedDB and protects stale confirmations", async () => {
    storage.setItem("saved_label_anchor", rawTemplate("Anchor", 100));
    await LocalStoragePersistence.loadLabelsCoordinated();
    const firstRaw = JSON.stringify(ExportedLabelTemplateSchema.parse(template("First", 100)));
    await LocalStoragePersistence.saveDefaultTemplate(template("First", 100));
    expect(storage.getItem("default_template")).toBeNull();
    expect(factory.records().get("default_template")).toBe(firstRaw);
    expect(await LocalStoragePersistence.hasCustomDefaultTemplate()).toBe(true);

    const stale = await LocalStoragePersistence.setDefaultTemplateCoordinated(template("Second", 200), "stale");
    expect(stale.status).toBe("conflict");
    expect(factory.records().get("default_template")).toBe(firstRaw);

    const written = await LocalStoragePersistence.setDefaultTemplateCoordinated(template("Second", 200), firstRaw);
    expect(written.status).toBe("written");
    const secondRaw = factory.records().get("default_template") as string;
    expect(JSON.parse(secondRaw).title).toBe("Second");

    const staleRemove = await LocalStoragePersistence.removeDefaultTemplateCoordinated(firstRaw);
    expect(staleRemove.status).toBe("conflict");
    expect(factory.records().get("default_template")).toBe(secondRaw);

    const removed = await LocalStoragePersistence.removeDefaultTemplateCoordinated(secondRaw);
    expect(removed.status).toBe("written");
    expect(factory.records().has("default_template")).toBe(false);
    expect(await LocalStoragePersistence.hasCustomDefaultTemplate()).toBe(false);
    expect(storage.getItem("default_template")).toBeNull();
  });

  it("replaces and deletes only exact hybrid records and updates migrated bindings", async () => {
    storage.setItem("saved_label_a", rawTemplate("A", 100));
    storage.setItem("saved_label_b", rawTemplate("B", 200));
    await LocalStoragePersistence.loadLabelsCoordinated();
    const loaded = await LocalStoragePersistence.loadLabels();
    const a = loaded.find(label => label.id === "saved_label_a")!;
    const b = loaded.find(label => label.id === "saved_label_b")!;
    const bRaw = factory.records().get("saved_label_b");

    // Another tab changes B; a stale replace/delete must not overwrite it.
    factory.records().set("saved_label_b", rawTemplate("B changed", 250));
    expect(await LocalStoragePersistence.replaceLabel(b.id, b.storageRaw, template("B new", 300)))
      .toEqual({ status: "changed" });
    expect(factory.records().get("saved_label_b")).toBe(rawTemplate("B changed", 250));
    await expect(LocalStoragePersistence.deleteLabel(b.id, b.storageRaw)).resolves.toBe("changed");
    expect(factory.records().get("saved_label_b")).toBe(rawTemplate("B changed", 250));

    const receipt = {};
    const replaced = await LocalStoragePersistence.replaceLabel(
      a.id,
      a.storageRaw,
      template("A updated", 400),
      receipt,
    );
    expect(replaced).toEqual({ status: "replaced" });
    expect((receipt as { archive?: { storageRaw: string } }).archive?.storageRaw)
      .toBe(factory.records().get("saved_label_a"));
    expect(JSON.parse(String(factory.records().get("saved_label_a"))).title).toBe("A updated");
    // Untouched records stay byte-for-byte equal.
    expect(factory.records().get("saved_label_b")).toBe(rawTemplate("B changed", 250));
    expect(factory.records().get("saved_label_b")).not.toBe(bRaw);

    expect(await LocalStoragePersistence.loadLabelForBackup(a.id, a.storageRaw)).toBeNull();
    const newA = (await LocalStoragePersistence.loadLabels()).find(label => label.id === a.id)!;
    expect(await LocalStoragePersistence.labelRecordMatches(newA.id, newA.storageRaw)).toBe(true);
    const backup = await LocalStoragePersistence.loadLabelForBackup(newA.id, newA.storageRaw);
    expect(backup?.title).toBe("A updated");
    expect(backup).not.toHaveProperty("id");

    await expect(LocalStoragePersistence.deleteLabel(newA.id, newA.storageRaw)).resolves.toBe("deleted");
    expect(factory.records().has("saved_label_a")).toBe(false);
    await expect(LocalStoragePersistence.deleteLabel(newA.id, newA.storageRaw)).resolves.toBe("missing");
    expect(storage.getItem("saved_label_a")).toBe(rawTemplate("A", 100));

    // Legacy saved_canvas_* migration still works and its marker binding moves
    // with a replacement and deletion without touching the source keys.
    const propsRaw = JSON.stringify(template("Legacy", 100).label);
    const canvasRaw = JSON.stringify(template("Legacy", 100).canvas);
    storage.setItem("saved_canvas_props", propsRaw);
    storage.setItem("saved_canvas_data", canvasRaw);
    const migrated = (await LocalStoragePersistence.loadLabelsCoordinated()).labels
      .find(label => label.id.startsWith("saved_label_migrated_"))!;
    expect(migrated).toBeTruthy();
    expect(factory.records().get(migrated.id)).toBe(migrated.storageRaw);
    await LocalStoragePersistence.replaceLabel(
      migrated.id,
      migrated.storageRaw,
      template("Legacy updated", 500),
    );
    expect(storage.getItem("label_library_migrations_v1")).toBeNull();
    const marker = JSON.parse(String(factory.records().get("label_library_migrations_v1"))) as {
      entries: Array<{ targetId: string; targetRaw?: string; state: string }>;
    };
    expect(marker.entries[0].targetId).toBe(migrated.id);
    expect(marker.entries[0].targetRaw).toBe(factory.records().get(migrated.id));
    const updated = (await LocalStoragePersistence.loadLabels()).find(label => label.id === migrated.id)!;
    await expect(LocalStoragePersistence.deleteLabel(updated.id, updated.storageRaw)).resolves.toBe("deleted");
    expect(factory.records().has(migrated.id)).toBe(false);
    expect(storage.getItem("saved_canvas_props")).toBe(propsRaw);
    expect(storage.getItem("saved_canvas_data")).toBe(canvasRaw);
    const afterDelete = await LocalStoragePersistence.loadLabelsCoordinated();
    expect(afterDelete.labels.some(label => label.id === migrated.id)).toBe(false);
  });
});

describe("hybrid replacement transaction verification", () => {
  const load = async () => LocalStoragePersistence.loadLabelsCoordinated();
  const storedRaw = (id: string) => String(factory.records().get(id));

  const seedEarlyMigrated = async () => {
    const legacy = template("Legacy", 100);
    storage.setItem("saved_canvas_props", JSON.stringify(legacy.label));
    storage.setItem("saved_canvas_data", JSON.stringify(legacy.canvas));
    const migrated = (await load()).labels[0];
    expect(migrated.id.startsWith("saved_label_migrated_")).toBe(true);
    return migrated;
  };

  it("aborts an ordinary hybrid replacement when readback fails inside the write transaction", async () => {
    storage.setItem("saved_label_readback", rawTemplate("Readback", 100));
    await load();
    const row = (await LocalStoragePersistence.loadLabels())[0];
    const before = storedRaw(row.id);
    let rowReads = 0;
    factory.beforeRead = (info) => {
      if (
        info.mode === "readwrite" &&
        info.storeName === HYBRID_RECORDS_STORE &&
        info.key === row.id &&
        ++rowReads === 2
      ) {
        return { error: new DOMException("readback failed", "InvalidStateError") };
      }
      return undefined;
    };

    const failure = await LocalStoragePersistence.replaceLabel(
      row.id,
      row.storageRaw,
      template("Replacement", 200),
    ).then(
      () => { throw new Error("expected replacement to fail"); },
      error => error as Error & { problem?: Record<string, unknown> },
    );

    expect(failure).toMatchObject({
      problem: { code: "replace-verify-failed", rollback: "preserved" },
    });
    expect(failure.message).not.toMatch(/was restored/i);
    expect(storedRaw(row.id)).toBe(before);
    expect(factory.records().get(HYBRID_MARKER_KEY)).toBeUndefined();

    factory.beforeRead = undefined;
    const reopened = await LocalStoragePersistence.loadLabels();
    expect(reopened.map(label => label.title)).toEqual(["Readback"]);
  });

  it("aborts archive and binding together when the marker readback mismatches or fails", async () => {
    const migrated = await seedEarlyMigrated();
    const first = await LocalStoragePersistence.replaceLabel(
      migrated.id,
      migrated.storageRaw,
      template("First update", 500),
    );
    expect(first).toEqual({ status: "replaced" });
    const firstRaw = storedRaw(migrated.id);
    const firstMarkerRaw = String(factory.records().get(LEGACY_LABEL_MIGRATION_KEY));
    const secondLabel = template("Second update", 600);

    let markerReads = 0;
    factory.beforeRead = (info) => {
      if (
        info.mode === "readwrite" &&
        info.storeName === HYBRID_RECORDS_STORE &&
        info.key === LEGACY_LABEL_MIGRATION_KEY &&
        ++markerReads === 2
      ) {
        return { value: firstMarkerRaw };
      }
      return undefined;
    };
    await expect(LocalStoragePersistence.replaceLabel(
      migrated.id,
      firstRaw,
      secondLabel,
    )).rejects.toMatchObject({
      problem: { code: "replace-marker-failed", rollback: "preserved" },
    });
    expect(storedRaw(migrated.id)).toBe(firstRaw);
    expect(String(factory.records().get(LEGACY_LABEL_MIGRATION_KEY))).toBe(firstMarkerRaw);

    markerReads = 0;
    factory.beforeRead = (info) => {
      if (
        info.mode === "readwrite" &&
        info.storeName === HYBRID_RECORDS_STORE &&
        info.key === LEGACY_LABEL_MIGRATION_KEY &&
        ++markerReads === 2
      ) {
        return { error: new DOMException("marker readback failed", "InvalidStateError") };
      }
      return undefined;
    };
    await expect(LocalStoragePersistence.replaceLabel(
      migrated.id,
      firstRaw,
      secondLabel,
    )).rejects.toMatchObject({
      problem: { code: "replace-marker-failed", rollback: "preserved" },
    });
    expect(storedRaw(migrated.id)).toBe(firstRaw);
    expect(String(factory.records().get(LEGACY_LABEL_MIGRATION_KEY))).toBe(firstMarkerRaw);

    factory.beforeRead = undefined;
    await expect(LocalStoragePersistence.replaceLabel(
      migrated.id,
      firstRaw,
      secondLabel,
    )).resolves.toEqual({ status: "replaced" });
    expect(JSON.parse(storedRaw(migrated.id)).title).toBe("Second update");
    expect(JSON.parse(String(factory.records().get(LEGACY_LABEL_MIGRATION_KEY))).entries[0].targetRaw)
      .toBe(storedRaw(migrated.id));
  });

  it("does not re-open a read transaction after an ordinary replacement commits", async () => {
    storage.setItem("saved_label_commit", rawTemplate("Commit", 100));
    await load();
    const row = (await LocalStoragePersistence.loadLabels())[0];
    factory.afterCommit = () => {
      factory.afterCommit = undefined;
      factory.beforeTransaction = () => new DOMException(
        "database temporarily unavailable",
        "InvalidStateError",
      );
    };

    await expect(LocalStoragePersistence.replaceLabel(
      row.id,
      row.storageRaw,
      template("Committed", 200),
    )).resolves.toEqual({ status: "replaced" });
    expect(JSON.parse(storedRaw(row.id)).title).toBe("Committed");

    factory.beforeTransaction = undefined;
    resetHybridStorageForTests();
    const reopened = await load();
    expect(reopened.labels.map(label => label.title)).toEqual(["Committed"]);
  });

  it("keeps a committed migrated replacement when post-commit transactions are rejected", async () => {
    const migrated = await seedEarlyMigrated();
    await expect(LocalStoragePersistence.replaceLabel(
      migrated.id,
      migrated.storageRaw,
      template("First update", 500),
    )).resolves.toEqual({ status: "replaced" });
    const firstRaw = storedRaw(migrated.id);
    expect(JSON.parse(firstRaw).title).toBe("First update");

    factory.afterCommit = () => {
      factory.afterCommit = undefined;
      factory.beforeTransaction = () => new DOMException(
        "database temporarily unavailable",
        "InvalidStateError",
      );
    };

    await expect(LocalStoragePersistence.replaceLabel(
      migrated.id,
      firstRaw,
      template("Second update", 600),
    )).resolves.toEqual({ status: "replaced" });
    const secondRaw = storedRaw(migrated.id);
    expect(JSON.parse(secondRaw).title).toBe("Second update");
    const markerRaw = String(factory.records().get(LEGACY_LABEL_MIGRATION_KEY));
    expect(JSON.parse(markerRaw).entries[0].targetRaw).toBe(secondRaw);

    factory.beforeTransaction = undefined;
    resetHybridStorageForTests();
    const reopened = await load();
    expect(reopened.labels.map(label => [label.id, label.title])).toEqual([
      [migrated.id, "Second update"],
    ]);
    expect(String(factory.records().get(migrated.id))).toBe(secondRaw);
    expect(JSON.parse(String(factory.records().get(LEGACY_LABEL_MIGRATION_KEY)))
      .entries[0].targetRaw).toBe(secondRaw);
    expect(String(factory.records().get(migrated.id))).not.toBe(firstRaw);
  });
});

describe("hybrid legacy label migration authority", () => {
  it("keeps a near-full localStorage free of complete migration markers after enablement", async () => {
    const legacyTemplate = template("Legacy", 100);
    const propsRaw = JSON.stringify(legacyTemplate.label);
    const canvasRaw = JSON.stringify(legacyTemplate.canvas) + " ".repeat(1_760_000);
    const bigLabel = template("Big archive", 200, {
      csv: { data: "x".repeat(1_770_000) },
    });
    const oldMarkerRaw = JSON.stringify({ version: 1, entries: [] });
    storage.setItem("saved_canvas_props", propsRaw);
    storage.setItem("saved_canvas_data", canvasRaw);
    storage.setItem(LEGACY_LABEL_MIGRATION_KEY, oldMarkerRaw);
    storage.setItem("saved_label_big", JSON.stringify(ExportedLabelTemplateSchema.parse(bigLabel)));
    // Simulates the old localStorage quota rejection of any complete marker
    // writeback once the library is nearly full.
    storage.failSetKey = LEGACY_LABEL_MIGRATION_KEY;

    const library = await LocalStoragePersistence.loadLabelsCoordinated();

    expect(library.storageWarning).toBeUndefined();
    expect(library.migrationWarnings).toBeUndefined();
    expect(library.labels).toHaveLength(2);
    expect(library.labels.some(label => label.title === "Big archive")).toBe(true);
    const migrated = library.labels.find(label => label.id.startsWith("saved_label_migrated_"))!;
    expect(migrated).toBeTruthy();
    expect(factory.records().get(migrated.id)).toBe(migrated.storageRaw);
    expect(factory.records().get("saved_label_big")).toBe(storage.getItem("saved_label_big"));
    expect(storage.getItem(LEGACY_LABEL_MIGRATION_KEY)).toBe(oldMarkerRaw);
    const marker = JSON.parse(String(factory.records().get(LEGACY_LABEL_MIGRATION_KEY))) as {
      entries: Array<{ targetId: string; targetRaw?: string; state: string }>;
    };
    expect(marker.entries[0]).toMatchObject({
      targetId: migrated.id,
      targetRaw: migrated.storageRaw,
      state: "migrated",
    });
    expect(storage.getItem("saved_canvas_props")).toBe(propsRaw);
    expect(storage.getItem("saved_canvas_data")).toBe(canvasRaw);
    expect((await LocalStoragePersistence.loadLabels()).some(
      label => label.id === LEGACY_LABEL_MIGRATION_KEY,
    )).toBe(false);
    expect(await LocalStoragePersistence.loadLabelForBackup(
      LEGACY_LABEL_MIGRATION_KEY,
      String(factory.records().get(LEGACY_LABEL_MIGRATION_KEY)),
    )).toBeNull();

    await expect(LocalStoragePersistence.replaceLabel(
      migrated.id,
      migrated.storageRaw,
      template("Legacy updated", 500),
    )).resolves.toEqual({ status: "replaced" });
    const replacedRaw = String(factory.records().get(migrated.id));
    const replacedMarker = JSON.parse(String(factory.records().get(LEGACY_LABEL_MIGRATION_KEY))) as {
      entries: Array<{ targetRaw?: string; state: string }>;
    };
    expect(replacedMarker.entries[0]).toMatchObject({
      targetRaw: replacedRaw,
      state: "migrated",
    });
    expect(storage.getItem(LEGACY_LABEL_MIGRATION_KEY)).toBe(oldMarkerRaw);

    await LocalStoragePersistence.deleteLabel(migrated.id, replacedRaw);
    const deletedMarker = JSON.parse(String(factory.records().get(LEGACY_LABEL_MIGRATION_KEY))) as {
      entries: Array<{ state: string }>;
    };
    expect(deletedMarker.entries[0].state).toBe("deleted");
    expect(factory.records().has(migrated.id)).toBe(false);
    expect(storage.getItem(LEGACY_LABEL_MIGRATION_KEY)).toBe(oldMarkerRaw);
    expect(storage.getItem("saved_canvas_props")).toBe(propsRaw);
    expect(storage.getItem("saved_canvas_data")).toBe(canvasRaw);

    const reopened = await LocalStoragePersistence.loadLabelsCoordinated();
    expect(reopened.labels.map(label => label.title)).toEqual(["Big archive"]);
    expect(storage.getItem(LEGACY_LABEL_MIGRATION_KEY)).toBe(oldMarkerRaw);
  });

  it("copies an existing old marker byte-for-byte, updates identity in IndexedDB, and never revives a deletion", async () => {
    const legacyTemplate = template("Legacy", 100);
    const propsRaw = JSON.stringify(legacyTemplate.label);
    const canvasRaw = JSON.stringify(legacyTemplate.canvas);
    const existingRaw = rawTemplate("Existing", 40);
    const oldMarkerRaw = JSON.stringify({
      version: 1,
      entries: [{
        sourceProps: propsRaw,
        sourceCanvas: canvasRaw,
        state: "migrated",
        targetId: "saved_label_legacy",
      }],
    });
    storage.setItem(LEGACY_LABEL_MIGRATION_KEY, oldMarkerRaw);
    storage.setItem("saved_label_legacy", existingRaw);
    storage.setItem("saved_canvas_props", propsRaw);
    storage.setItem("saved_canvas_data", canvasRaw);

    const first = await LocalStoragePersistence.loadLabelsCoordinated();
    expect(first.storageWarning).toBeUndefined();
    expect(first.migrationWarnings).toBeUndefined();
    expect(first.labels.map(label => [label.id, label.title])).toEqual([
      ["saved_label_legacy", "Existing"],
    ]);
    expect(factory.records().get("saved_label_legacy")).toBe(existingRaw);
    expect(storage.getItem(LEGACY_LABEL_MIGRATION_KEY)).toBe(oldMarkerRaw);
    const marker = JSON.parse(String(factory.records().get(LEGACY_LABEL_MIGRATION_KEY))) as {
      entries: Array<{ targetId: string; targetRaw?: string; state: string }>;
    };
    expect(marker.entries[0]).toMatchObject({
      targetId: "saved_label_legacy",
      targetRaw: existingRaw,
      state: "migrated",
    });

    const row = first.labels[0];
    await LocalStoragePersistence.deleteLabel(row.id, row.storageRaw);
    expect(factory.records().has("saved_label_legacy")).toBe(false);
    expect(storage.getItem(LEGACY_LABEL_MIGRATION_KEY)).toBe(oldMarkerRaw);
    const reopened = await LocalStoragePersistence.loadLabelsCoordinated();
    expect(reopened.labels).toEqual([]);
    expect(storage.getItem("saved_canvas_props")).toBe(propsRaw);
    expect(storage.getItem("saved_canvas_data")).toBe(canvasRaw);
  });

  it("keeps a corrupt old marker untouched and reports it from IndexedDB authority", async () => {
    const legacyTemplate = template("Legacy", 100);
    storage.setItem(LEGACY_LABEL_MIGRATION_KEY, "{bad");
    storage.setItem("saved_canvas_props", JSON.stringify(legacyTemplate.label));
    storage.setItem("saved_canvas_data", JSON.stringify(legacyTemplate.canvas));

    const result = await LocalStoragePersistence.loadLabelsCoordinated();
    expect(result.labels).toEqual([]);
    expect(result.migrationWarnings?.[0]).toMatchObject({ code: "migration-state-unreadable" });
    expect(factory.records().get(LEGACY_LABEL_MIGRATION_KEY)).toBe("{bad");
    expect(storage.getItem(LEGACY_LABEL_MIGRATION_KEY)).toBe("{bad");
    expect(storage.getItem("saved_canvas_props")).not.toBeNull();
  });

  it("materializes an old pending claim into IndexedDB and honors an old deleted marker", async () => {
    const legacyTemplate = template("Legacy", 100);
    const propsRaw = JSON.stringify(legacyTemplate.label);
    const canvasRaw = JSON.stringify(legacyTemplate.canvas);
    const targetId = "saved_label_migrated_old_claim";
    const targetRaw = rawTemplate("Recovered old claim", 50);
    const pendingMarkerRaw = JSON.stringify({
      version: 1,
      entries: [{
        sourceProps: propsRaw,
        sourceCanvas: canvasRaw,
        state: "pending",
        targetId,
        targetRaw,
      }],
    });
    storage.setItem(LEGACY_LABEL_MIGRATION_KEY, pendingMarkerRaw);
    storage.setItem("saved_canvas_props", propsRaw);
    storage.setItem("saved_canvas_data", canvasRaw);

    const loaded = await LocalStoragePersistence.loadLabelsCoordinated();
    expect(loaded.migrationWarnings).toBeUndefined();
    expect(loaded.labels.map(label => [label.id, label.title])).toEqual([
      [targetId, "Recovered old claim"],
    ]);
    expect(factory.records().get(targetId)).toBe(targetRaw);
    expect(storage.getItem(LEGACY_LABEL_MIGRATION_KEY)).toBe(pendingMarkerRaw);
    expect(JSON.parse(String(factory.records().get(LEGACY_LABEL_MIGRATION_KEY))).entries[0])
      .toMatchObject({ state: "migrated", targetId, targetRaw });

    storage.clear();
    const deletedMarkerRaw = JSON.stringify({
      version: 1,
      entries: [{
        sourceProps: propsRaw,
        sourceCanvas: canvasRaw,
        state: "deleted",
        targetId: "saved_label_migrated_deleted",
        targetRaw,
      }],
    });
    storage.setItem(LEGACY_LABEL_MIGRATION_KEY, deletedMarkerRaw);
    storage.setItem("saved_canvas_props", propsRaw);
    storage.setItem("saved_canvas_data", canvasRaw);
    resetHybridStorageForTests();
    factory = installFakeIndexedDB();

    const reopened = await LocalStoragePersistence.loadLabelsCoordinated();
    expect(reopened.labels).toEqual([]);
    expect([...factory.records().keys()].filter(key => key.startsWith("saved_label")))
      .toEqual([]);
    expect(storage.getItem(LEGACY_LABEL_MIGRATION_KEY)).toBe(deletedMarkerRaw);
    expect(factory.records().get(LEGACY_LABEL_MIGRATION_KEY)).toBe(deletedMarkerRaw);
    expect(storage.getItem("saved_canvas_props")).toBe(propsRaw);
  });

  it("does not leave a half-written target or marker when initial migration registration fails", async () => {
    const legacyTemplate = template("Legacy", 100);
    storage.setItem("saved_canvas_props", JSON.stringify(legacyTemplate.label));
    storage.setItem("saved_canvas_data", JSON.stringify(legacyTemplate.canvas));
    factory.beforeWrite = (info) => {
      if (
        info.mode === "readwrite" &&
        info.storeName === HYBRID_RECORDS_STORE &&
        info.action === "put" &&
        typeof info.value === "string" &&
        info.value.includes('"state":"pending"')
      ) {
        return new DOMException("marker write rejected", "QuotaExceededError");
      }
      return undefined;
    };

    const failed = await LocalStoragePersistence.loadLabelsCoordinated();
    expect(failed.labels).toEqual([]);
    expect(failed.migrationWarnings?.[0]).toMatchObject({ code: "migration-register-failed" });
    expect(factory.records().has(LEGACY_LABEL_MIGRATION_KEY)).toBe(false);
    expect([...factory.records().keys()].filter(key => key.startsWith("saved_label_migrated_")))
      .toEqual([]);
    expect(storage.getItem(LEGACY_LABEL_MIGRATION_KEY)).toBeNull();
    expect(storage.getItem("saved_canvas_props")).not.toBeNull();

    factory.beforeWrite = undefined;
    const retried = await LocalStoragePersistence.loadLabelsCoordinated();
    expect(retried.migrationWarnings).toBeUndefined();
    expect(retried.labels).toHaveLength(1);
    expect(storage.getItem(LEGACY_LABEL_MIGRATION_KEY)).toBeNull();
  });

  it("rolls back migrated replacement and deletion atomically when the marker write fails", async () => {
    const legacyTemplate = template("Legacy", 100);
    storage.setItem("saved_canvas_props", JSON.stringify(legacyTemplate.label));
    storage.setItem("saved_canvas_data", JSON.stringify(legacyTemplate.canvas));
    const migrated = (await LocalStoragePersistence.loadLabelsCoordinated()).labels[0];
    const markerKey = LEGACY_LABEL_MIGRATION_KEY;
    const markerBeforeFailure = String(factory.records().get(markerKey));
    const targetBeforeFailure = String(factory.records().get(migrated.id));
    factory.beforeWrite = (info) => {
      if (
        info.mode === "readwrite" &&
        info.storeName === HYBRID_RECORDS_STORE &&
        info.action === "put" &&
        info.key === markerKey
      ) {
        return new DOMException("marker write rejected", "QuotaExceededError");
      }
      return undefined;
    };

    await expect(LocalStoragePersistence.replaceLabel(
      migrated.id,
      migrated.storageRaw,
      template("Legacy updated", 500),
    )).rejects.toMatchObject({ problem: { code: "replace-marker-failed" } });
    expect(factory.records().get(migrated.id)).toBe(targetBeforeFailure);
    expect(factory.records().get(markerKey)).toBe(markerBeforeFailure);

    factory.beforeWrite = undefined;
    await expect(LocalStoragePersistence.replaceLabel(
      migrated.id,
      migrated.storageRaw,
      template("Legacy updated", 500),
    )).resolves.toEqual({ status: "replaced" });
    const replacedRaw = String(factory.records().get(migrated.id));
    const markerAfterReplace = String(factory.records().get(markerKey));
    expect(JSON.parse(markerAfterReplace).entries[0].targetRaw).toBe(replacedRaw);

    factory.beforeWrite = (info) => {
      if (
        info.mode === "readwrite" &&
        info.storeName === HYBRID_RECORDS_STORE &&
        info.action === "put" &&
        info.key === markerKey
      ) {
        return new DOMException("marker write rejected", "QuotaExceededError");
      }
      return undefined;
    };
    await expect(LocalStoragePersistence.deleteLabel(migrated.id, replacedRaw))
      .rejects.toThrow(/marker write rejected/);
    expect(factory.records().get(migrated.id)).toBe(replacedRaw);
    expect(factory.records().get(markerKey)).toBe(markerAfterReplace);

    factory.beforeWrite = undefined;
    await LocalStoragePersistence.deleteLabel(migrated.id, replacedRaw);
    expect(factory.records().has(migrated.id)).toBe(false);
    expect(JSON.parse(String(factory.records().get(markerKey))).entries[0].state).toBe("deleted");
    expect(storage.getItem(markerKey)).toBeNull();
  });
});

describe("hybrid user font and icon stores", () => {
  it("migrates custom fonts/icons, preserves raw legacy bytes, and writes only to IndexedDB", async () => {
    const fontsRaw = '[{"family":"Local","mimeType":"font/ttf","gzippedDataB64":"AAAA","vendor":{"kept":true}},{"family":"Broken"}]';
    const iconsRaw = '[{"name":"legacy","data":"<svg/>","vendor":{"kept":true}},{"name":"broken","data":42}]';
    storage.setItem(USER_FONTS_KEY, fontsRaw);
    storage.setItem(USER_ICONS_KEY, iconsRaw);
    await ensureHybridStorage();

    expect(await userFonts.refreshAsync()).toBeUndefined();
    expect(get(userFonts).map(font => font.family)).toEqual(["Local"]);
    const addedFont: UserFont = { family: "New", mimeType: "font/ttf", gzippedDataB64: "BBBB" };
    await userFonts.add(addedFont);
    expect(String(factory.records().get(USER_FONTS_KEY))).toContain('"vendor":{"kept":true}');
    expect(String(factory.records().get(USER_FONTS_KEY))).toContain('"family":"Broken"');
    expect(get(userFonts).map(font => font.family)).toEqual(["Local", "New"]);
    expect(storage.getItem(USER_FONTS_KEY)).toBe(fontsRaw);
    await userFonts.remove(addedFont);
    expect(get(userFonts).map(font => font.family)).toEqual(["Local"]);
    expect(String(factory.records().get(USER_FONTS_KEY))).toContain('"vendor":{"kept":true}');

    expect(await refreshUserIconsAsync()).toBe(true);
    expect(get(userIcons).map(icon => icon.name)).toEqual(["legacy"]);
    const addedIcons = await userIcons.add([{ name: "star.svg", data: "<svg id=\"star\"/>" }]);
    expect(addedIcons.map(icon => icon.name)).toEqual(["star"]);
    const iconsAfter = String(factory.records().get(USER_ICONS_KEY));
    expect(iconsAfter).toContain('"vendor":{"kept":true}');
    expect(iconsAfter).toContain('"name":"broken","data":42');
    expect(get(userIcons).map(icon => icon.name)).toEqual(["legacy", "star"]);
    expect(storage.getItem(USER_ICONS_KEY)).toBe(iconsRaw);
    await userIcons.remove(addedIcons[0]);
    expect(String(factory.records().get(USER_ICONS_KEY))).toContain('"vendor":{"kept":true}');
    expect(get(userIcons).map(icon => icon.name)).toEqual(["legacy"]);
  });

  it("does not show stale old fonts/icons as current when migrated storage is unavailable", async () => {
    storage.setItem(USER_FONTS_KEY, JSON.stringify([{ family: "Stale", mimeType: "font/ttf", gzippedDataB64: "AAAA" }]));
    storage.setItem(USER_ICONS_KEY, JSON.stringify([{ name: "stale", data: "<svg/>" }]));
    await ensureHybridStorage();
    await userFonts.refreshAsync();
    await refreshUserIconsAsync();
    expect(get(userFonts).map(font => font.family)).toEqual(["Stale"]);
    expect(get(userIcons).map(icon => icon.name)).toEqual(["stale"]);

    factory.openMode = "fail";
    resetHybridStorageForTests();
    await userFonts.refreshAsync();
    await refreshUserIconsAsync();
    expect(get(userFonts)).toEqual([]);
    expect(get(userIcons)).toEqual([]);
    expect(get(userIconLoadError)).toBeTruthy();
    await expect(userFonts.add({ family: "New", mimeType: "font/ttf", gzippedDataB64: "BBBB" }))
      .rejects.toMatchObject({ problem: { code: "storage-unreadable" } });
    await expect(userIcons.add([{ name: "new", data: "<svg/>" }]))
      .rejects.toMatchObject({ code: "unreadable" });
    expect(storage.getItem(USER_FONTS_KEY)).toContain("Stale");
    expect(storage.getItem(USER_ICONS_KEY)).toContain("stale");
  });

  it("recovers when a temporarily unavailable migrated store becomes reachable again", async () => {
    storage.setItem(USER_FONTS_KEY, JSON.stringify([{ family: "Recover", mimeType: "font/ttf", gzippedDataB64: "AAAA" }]));
    await ensureHybridStorage();
    factory.openMode = "fail";
    resetHybridStorageForTests();
    expect((await ensureHybridStorage()).mode).toBe("unavailable");
    factory.openMode = "ok";
    expect((await retryHybridStorage()).mode).toBe("indexeddb");
    await userFonts.refreshAsync();
    expect(get(userFonts).map(font => font.family)).toEqual(["Recover"]);
  });
});
