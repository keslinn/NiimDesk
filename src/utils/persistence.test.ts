import { beforeEach, describe, expect, it, vi } from "vitest";
import {
  ExportedLabelTemplateSchema,
  LabelPropsSchema,
  StoredLabelTemplateSchema,
  type EditorSession,
  type ExportedLabelTemplate,
} from "$/types";
import { millimetresForPixels } from "$/utils/label_resolution";
import { LocalStoragePersistence } from "$/utils/persistence";
import {
  parsePreviewPropsText,
  previewPropsWithDensity,
  previewPropsWithoutDensity,
} from "$/utils/preview_lock_storage";

class MemoryStorage {
  private readonly values = new Map<string, string>();

  getItem(key: string): string | null {
    return this.values.get(key) ?? null;
  }

  setItem(key: string, value: string): void {
    this.values.set(key, value);
  }

  removeItem(key: string): void {
    this.values.delete(key);
  }

  clear(): void {
    this.values.clear();
  }
}

const session: EditorSession = {
  version: 1,
  canvas: { version: "7.0.0", objects: [] },
  label: { printDirection: "left", dpmm: 8, size: { width: 400, height: 240 } },
  title: "Shipping label",
  batchEnabled: true,
  csv: { data: "name\nWidget" },
  dirty: true,
};

describe("editor session persistence", () => {
  beforeEach(() => {
    Object.defineProperty(globalThis, "localStorage", {
      configurable: true,
      value: new MemoryStorage(),
    });
  });

  it("round-trips the active document and recovery metadata", () => {
    LocalStoragePersistence.saveEditorSession(session);

    expect(LocalStoragePersistence.loadEditorSession()).toMatchObject(session);
  });

  it("clears a saved recovery session", () => {
    LocalStoragePersistence.saveEditorSession(session);
    LocalStoragePersistence.clearEditorSession();

    expect(LocalStoragePersistence.loadEditorSession()).toBeNull();
  });

  it("rejects incompatible session versions", () => {
    expect(() =>
      LocalStoragePersistence.saveEditorSession({ ...session, version: 2 } as never),
    ).toThrow();
  });
});

/** Storage that exposes keys as own properties, like the browser's localStorage. */
class EnumerableStorage {
  /** Simulates a storage quota as a maximum number of stored items. */
  maxItems = Infinity;
  failSetKey: string | undefined;
  failSetPrefix: string | undefined;
  failSetError: unknown;
  failRemoveKey: string | undefined;
  failRemovePrefix: string | undefined;
  failGetKey: string | undefined;
  failGetPrefix: string | undefined;
  corruptSetKey: string | undefined;
  corruptSetPrefix: string | undefined;
  replaceAfterSetKey: string | undefined;
  replaceAfterSetPrefix: string | undefined;
  replaceAfterSetValue: string | undefined;
  afterSet: ((key: string, storage: EnumerableStorage) => void) | undefined;
  failSetIf: ((key: string, value: string) => boolean) | undefined;

  getItem(key: string): string | null {
    if (this.failGetKey === key || (this.failGetPrefix !== undefined && key.startsWith(this.failGetPrefix))) {
      throw new Error("ReadDenied");
    }
    return Object.prototype.hasOwnProperty.call(this, key) ? (this as unknown as Record<string, string>)[key] : null;
  }

  setItem(key: string, value: string): void {
    if (
      this.failSetKey === key ||
      (this.failSetPrefix !== undefined && key.startsWith(this.failSetPrefix)) ||
      (this.failSetIf !== undefined && this.failSetIf(key, String(value)))
    ) throw this.failSetError ?? new Error("QuotaExceededError");
    if (!Object.prototype.hasOwnProperty.call(this, key) && Object.keys(this).length - 1 >= this.maxItems) {
      throw new Error("QuotaExceededError");
    }
    (this as unknown as Record<string, string>)[key] =
      this.corruptSetKey === key ||
      (this.corruptSetPrefix !== undefined && key.startsWith(this.corruptSetPrefix))
        ? "{corrupt"
        : String(value);
    if (
      (this.replaceAfterSetKey === key ||
        (this.replaceAfterSetPrefix !== undefined && key.startsWith(this.replaceAfterSetPrefix))) &&
      this.replaceAfterSetValue !== undefined
    ) {
      (this as unknown as Record<string, string>)[key] = this.replaceAfterSetValue;
    }
    this.afterSet?.(key, this);
  }

  removeItem(key: string): void {
    if (this.failRemoveKey === key || (this.failRemovePrefix !== undefined && key.startsWith(this.failRemovePrefix))) {
      throw new Error("RemoveDenied");
    }
    delete (this as unknown as Record<string, string>)[key];
  }

  clear(): void {
    for (const key of Object.keys(this)) {
      if (!["maxItems", "failSetKey", "failSetPrefix", "failSetError", "failRemoveKey", "failRemovePrefix", "failGetKey", "failGetPrefix", "corruptSetKey", "corruptSetPrefix", "replaceAfterSetKey", "replaceAfterSetPrefix", "replaceAfterSetValue", "afterSet", "failSetIf"].includes(key)) {
        delete (this as unknown as Record<string, string>)[key];
      }
    }
  }
}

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

const legacyKeys = (storage: EnumerableStorage): string[] =>
  Object.keys(storage)
    .filter((key) => key.startsWith("saved_label_legacy"))
    .sort();

const template = (title: string, timestamp: number): ExportedLabelTemplate => ({
  canvas: { version: "7.0.0", objects: [] },
  label: { printDirection: "left", dpmm: 8, size: { width: 400, height: 240 } },
  title,
  timestamp,
});

describe("label library persistence", () => {
  let storage: EnumerableStorage;

  beforeEach(() => {
    storage = new EnumerableStorage();
    Object.defineProperty(globalThis, "localStorage", { configurable: true, value: storage });
  });

  it("saves and reloads labels", () => {
    const result = LocalStoragePersistence.saveLabels([template("Glasses", 100), template("Jars", 200)]);

    expect(result).toEqual({ zodErrors: [], otherErrors: [] });
    expect(LocalStoragePersistence.loadLabels().map((label) => label.title)).toEqual(["Glasses", "Jars"]);
  });

  it("reopens a library label with its document resolution", () => {
    const highRes: ExportedLabelTemplate = {
      ...template("300 dpi", 300),
      label: { printDirection: "left", dpmm: 11.81, size: { width: 472, height: 142 } },
    };
    expect(LocalStoragePersistence.saveLabels([highRes])).toEqual({ zodErrors: [], otherErrors: [] });

    const loaded = LocalStoragePersistence.loadLabels()[0];
    expect(loaded.label.dpmm).toBe(11.81);
    expect(loaded.label.size).toEqual({ width: 472, height: 142 });
  });

  it("does not store the storage-assigned id", () => {
    LocalStoragePersistence.saveLabels([{ ...template("Glasses", 100), id: "saved_label_100_0" }]);
    const id = LocalStoragePersistence.loadLabels()[0].id!;

    expect(JSON.parse(storage.getItem(id)!)).not.toHaveProperty("id");
  });

  it("keeps the existing library when a label fails validation", () => {
    LocalStoragePersistence.saveLabels([template("Glasses", 100)]);

    const result = LocalStoragePersistence.saveLabels([
      template("Glasses", 100),
      { ...template("Broken", 200), title: "x".repeat(201) },
    ]);

    expect(result.zodErrors).toHaveLength(1);
    expect(LocalStoragePersistence.loadLabels().map((label) => label.title)).toEqual(["Glasses"]);
  });

  it("restores the existing library when storage rejects a write", () => {
    LocalStoragePersistence.saveLabels([template("Glasses", 100)]);
    storage.maxItems = 1;

    const result = LocalStoragePersistence.saveLabels([template("Glasses", 100), template("Jars", 200)]);

    expect(result.otherErrors).toHaveLength(1);
    expect(LocalStoragePersistence.loadLabels().map((label) => label.title)).toEqual(["Glasses"]);
  });
});

describe("explicit label library A01", () => {
  beforeEach(() => {
    Object.defineProperty(globalThis, "localStorage", {
      configurable: true,
      value: new EnumerableStorage(),
    });
    installLocks(new QueueLocks());
  });

  const storage = () => localStorage as unknown as EnumerableStorage;
  const loadMigrated = async () => (await LocalStoragePersistence.loadLabelsCoordinated()).labels;
  const migrationTargets = () =>
    Object.keys(storage())
      .filter(
        (key) =>
          key.startsWith("saved_label_migrated_") ||
          key === "saved_label_legacy" ||
          key.startsWith("saved_label_legacy_"),
      )
      .sort();
  const markerEntries = () => {
    const raw = storage().getItem("label_library_migrations_v1");
    return raw === null ? [] : JSON.parse(raw).entries;
  };

  const saveLabel = (title: string, timestamp = 100) =>
    LocalStoragePersistence.saveLabels([template(title, timestamp)]);

  const rawLabel = (title: string, timestamp = 100, size = 240) =>
    JSON.stringify({
      canvas: { version: "7.0.0", objects: [] },
      label: { printDirection: "left", dpmm: 8, size: { width: 400, height: size } },
      title,
      timestamp,
    });

  const samePageDifferentBusinessFields = (title: string, timestamp = 60) =>
    JSON.stringify({
      canvas: { version: "7.0.0", objects: [] },
      label: { printDirection: "left", dpmm: 8, size: { width: 400, height: 240 } },
      title,
      timestamp,
      csv: { data: "changed" },
    });

  it("appends each save without rewriting existing records and keeps same-second ids distinct", () => {
    saveLabel("Glasses", 100);
    const firstKey = LocalStoragePersistence.loadLabels()[0].id!;
    const firstRaw = storage().getItem(firstKey);

    saveLabel("Jars", 100);

    const labels = LocalStoragePersistence.loadLabels();
    expect(labels.map((label) => label.title).sort()).toEqual(["Glasses", "Jars"]);
    expect(new Set(labels.map((label) => label.id)).size).toBe(2);
    expect(storage().getItem(firstKey)).toBe(firstRaw);
  });

  it("round-trips the existing batch-data option on a new record", () => {
    const csv = { data: "name\nWidget" };
    LocalStoragePersistence.saveLabels([{ ...template("Batch", 100), csv }]);
    expect(LocalStoragePersistence.loadLabels()[0].csv).toEqual(csv);
  });

  it("backs up the exact stored archive without its storage identity", () => {
    const csv = { data: "SKU,Warehouse\nA1,North" };
    const fonts = [{ family: "Archive font", mimeType: "font/woff2" as const, gzippedDataB64: "AAAA" }];
    const thumbnailBase64 = "data:image/png;base64,AAAA";
    const archive: ExportedLabelTemplate = {
      ...template("Archive", 100),
      csvTemplateVersion: 2,
      csv,
      fonts,
      thumbnailBase64,
    };
    expect(LocalStoragePersistence.saveLabels([archive])).toEqual({ zodErrors: [], otherErrors: [] });

    const row = LocalStoragePersistence.loadLabels()[0];
    const originalRaw = storage().getItem(row.id)!;
    const backup = LocalStoragePersistence.loadLabelForBackup(row.id, row.storageRaw);

    expect(backup).toMatchObject({
      title: "Archive",
      timestamp: 100,
      csvTemplateVersion: 2,
      csv,
      fonts,
      thumbnailBase64,
    });
    expect(backup).not.toHaveProperty("id");
    expect(backup).not.toHaveProperty("storageRaw");
    expect(storage().getItem(row.id)).toBe(originalRaw);
  });

  it("does not back up a changed or removed archive under a stale card", () => {
    saveLabel("Old", 100);
    const row = LocalStoragePersistence.loadLabels()[0];
    storage().setItem(row.id, rawLabel("New", 100));
    const replacementRaw = storage().getItem(row.id)!;

    expect(LocalStoragePersistence.loadLabelForBackup(row.id, row.storageRaw)).toBeNull();
    expect(LocalStoragePersistence.loadLabelForBackup("saved_label_missing_0", "x")).toBeNull();
    expect(LocalStoragePersistence.loadLabelForBackup("not-a-label", "x")).toBeNull();
    expect(storage().getItem(row.id)).toBe(replacementRaw);
  });

  it("deletes one exact record with its full raw value and preserves malformed records", async () => {
    saveLabel("A", 100);
    saveLabel("B", 200);
    storage().setItem("saved_label_999_broken", "{bad");
    const before = LocalStoragePersistence.loadLabels();
    const target = before.find((label) => label.title === "A")!;
    const survivor = before.find((label) => label.title === "B")!;
    const survivorKey = survivor.id;
    const survivorRaw = storage().getItem(survivorKey);

    await expect(LocalStoragePersistence.deleteLabel(target.id, target.storageRaw)).resolves.toBe("deleted");

    expect(LocalStoragePersistence.loadLabels().map((label) => label.title)).toEqual(["B"]);
    expect(storage().getItem(survivorKey)).toBe(survivorRaw);
    expect(storage().getItem("saved_label_999_broken")).toBe("{bad");
    await expect(LocalStoragePersistence.deleteLabel("saved_label_missing_0", "x")).resolves.toBe("missing");
    await expect(LocalStoragePersistence.deleteLabel("not-a-label", "x")).resolves.toBe("changed");
  });

  it("keeps the current raw value when the selected identity no longer matches", async () => {
    saveLabel("Old", 100);
    const loaded = LocalStoragePersistence.loadLabels()[0];
    storage().setItem(loaded.id, rawLabel("Replaced", 100));
    const replacementRaw = storage().getItem(loaded.id);

    await expect(LocalStoragePersistence.deleteLabel(loaded.id, loaded.storageRaw)).resolves.toBe("changed");
    expect(storage().getItem(loaded.id)).toBe(replacementRaw);

    const current = LocalStoragePersistence.loadLabels()[0];
    await expect(LocalStoragePersistence.deleteLabel(current.id, current.storageRaw)).resolves.toBe("deleted");
    expect(storage().getItem(current.id)).toBeNull();
  });

  it("does not revive a deleted same-second record and rejects stale id deletes", async () => {
    saveLabel("Old", 100);
    const old = LocalStoragePersistence.loadLabels()[0];
    await expect(LocalStoragePersistence.deleteLabel(old.id, old.storageRaw)).resolves.toBe("deleted");
    saveLabel("New", 100);
    // A stale tab still holds the old raw/id; it must not touch the new row.
    await expect(LocalStoragePersistence.deleteLabel(old.id, old.storageRaw)).resolves.toBe("missing");
    const current = LocalStoragePersistence.loadLabels()[0];
    expect(current.id).not.toBe(old.id);
    expect(current.title).toBe("New");
  });

  it("keeps a record when deletion storage fails", async () => {
    saveLabel("Glasses");
    const row = LocalStoragePersistence.loadLabels()[0];
    storage().failRemoveKey = row.id;
    await expect(LocalStoragePersistence.deleteLabel(row.id, row.storageRaw)).rejects.toThrow("RemoveDenied");
    expect(LocalStoragePersistence.loadLabels()).toHaveLength(1);
    storage().failRemoveKey = undefined;
    await LocalStoragePersistence.deleteLabel(row.id, row.storageRaw);
    expect(LocalStoragePersistence.loadLabels()).toEqual([]);
  });

  it("replaces exactly the card's record and leaves every other archive byte-for-byte", async () => {
    saveLabel("Alpha", 100);
    saveLabel("Twin", 200);
    saveLabel("Twin", 300);
    const before = LocalStoragePersistence.loadLabels();
    const alpha = before.find((label) => label.title === "Alpha")!;
    const firstTwin = before.find((label) => label.title === "Twin" && label.timestamp === 200)!;
    const secondTwin = before.find((label) => label.title === "Twin" && label.timestamp === 300)!;
    const alphaRaw = storage().getItem(alpha.id);
    const secondRaw = storage().getItem(secondTwin.id);
    const nextBase = template("Twin updated", 400);
    const next: ExportedLabelTemplate = {
      ...nextBase,
      label: { ...nextBase.label, size: { width: 400, height: 200 } },
    };

    await expect(
      LocalStoragePersistence.replaceLabel(firstTwin.id, firstTwin.storageRaw, next),
    ).resolves.toEqual({ status: "replaced" });

    const after = LocalStoragePersistence.loadLabels();
    expect(after).toHaveLength(3);
    expect(after.find((label) => label.id === firstTwin.id)).toMatchObject({
      title: "Twin updated",
      timestamp: 400,
    });
    expect(storage().getItem(alpha.id)).toBe(alphaRaw);
    expect(storage().getItem(secondTwin.id)).toBe(secondRaw);
    expect(JSON.parse(storage().getItem(firstTwin.id)!)).not.toHaveProperty("id");
  });

  it("does not overwrite a record changed or removed after its card was rendered", async () => {
    saveLabel("A", 100);
    saveLabel("B", 200);
    const before = LocalStoragePersistence.loadLabels();
    const a = before.find((label) => label.title === "A")!;
    const b = before.find((label) => label.title === "B")!;
    const changedRaw = rawLabel("B changed", 250);
    storage().setItem(b.id, changedRaw);

    await expect(
      LocalStoragePersistence.replaceLabel(b.id, b.storageRaw, template("B new", 300)),
    ).resolves.toEqual({ status: "changed" });
    expect(storage().getItem(b.id)).toBe(changedRaw);

    storage().removeItem(a.id);
    await expect(
      LocalStoragePersistence.replaceLabel(a.id, a.storageRaw, template("A new", 300)),
    ).resolves.toEqual({ status: "changed" });
    expect(storage().getItem(a.id)).toBeNull();
  });

  it("keeps the previous archive bytes when storage rejects the replacement", async () => {
    saveLabel("Glasses", 100);
    const row = LocalStoragePersistence.loadLabels()[0];
    storage().failSetKey = row.id;
    storage().failSetError = new DOMException("full", "QuotaExceededError");

    await expect(
      LocalStoragePersistence.replaceLabel(row.id, row.storageRaw, template("Rejected", 200)),
    ).rejects.toMatchObject({ problem: { code: "replace-quota-exceeded" } });

    expect(storage().getItem(row.id)).toBe(row.storageRaw);
    expect(LocalStoragePersistence.loadLabels()[0].title).toBe("Glasses");
  });

  it("replaces an ordinary record when the locks API is unavailable", async () => {
    saveLabel("A", 100);
    const row = LocalStoragePersistence.loadLabels()[0];
    installLocks(undefined);

    await expect(
      LocalStoragePersistence.replaceLabel(row.id, row.storageRaw, template("A new", 200)),
    ).resolves.toEqual({ status: "replaced" });
    expect(LocalStoragePersistence.loadLabels()[0].title).toBe("A new");
  });

  it("refuses to replace a migrated archive without cross-tab coordination", async () => {
    const propsRaw = JSON.stringify(template("Legacy", 100).label);
    const canvasRaw = JSON.stringify(template("Legacy", 100).canvas);
    storage().setItem("saved_canvas_props", propsRaw);
    storage().setItem("saved_canvas_data", canvasRaw);
    const [target] = await loadMigrated();
    installLocks(undefined);

    await expect(
      LocalStoragePersistence.replaceLabel(target.id, target.storageRaw, template("Attempt", 300)),
    ).rejects.toMatchObject({ problem: { code: "replace-coordination-unavailable" } });

    expect(storage().getItem(target.id)).toBe(target.storageRaw);
    expect(storage().getItem("saved_canvas_props")).toBe(propsRaw);
  });

  it("moves a migrated target's exact binding with the replacement and still deletes it", async () => {
    const propsRaw = JSON.stringify(template("Legacy", 100).label);
    const canvasRaw = JSON.stringify(template("Legacy", 100).canvas);
    storage().setItem("saved_canvas_props", propsRaw);
    storage().setItem("saved_canvas_data", canvasRaw);
    const [target] = await loadMigrated();
    const nextBase = template("Legacy updated", 500);
    const next: ExportedLabelTemplate = {
      ...nextBase,
      label: { ...nextBase.label, size: { width: 400, height: 200 } },
    };

    await expect(
      LocalStoragePersistence.replaceLabel(target.id, target.storageRaw, next),
    ).resolves.toEqual({ status: "replaced" });

    const afterReplace = await loadMigrated();
    expect(afterReplace).toHaveLength(1);
    expect(afterReplace[0].id).toBe(target.id);
    expect(afterReplace[0].title).toBe("Legacy updated");
    expect(migrationTargets()).toEqual([target.id]);
    expect(storage().getItem("saved_canvas_props")).toBe(propsRaw);
    expect(storage().getItem("saved_canvas_data")).toBe(canvasRaw);

    const replacedRaw = storage().getItem(target.id)!;
    await LocalStoragePersistence.deleteLabel(target.id, replacedRaw);
    expect(await loadMigrated()).toHaveLength(0);
    expect(migrationTargets()).toEqual([]);
    expect(markerEntries()[0]).toMatchObject({ state: "deleted", targetId: target.id });
    expect(storage().getItem("saved_canvas_props")).toBe(propsRaw);
  });

  it("restores the previous archive when the migration binding cannot be written", async () => {
    const propsRaw = JSON.stringify(template("Legacy", 100).label);
    const canvasRaw = JSON.stringify(template("Legacy", 100).canvas);
    storage().setItem("saved_canvas_props", propsRaw);
    storage().setItem("saved_canvas_data", canvasRaw);
    const [target] = await loadMigrated();
    const oldRaw = storage().getItem(target.id)!;
    const markerRaw = storage().getItem("label_library_migrations_v1");
    storage().failSetKey = "label_library_migrations_v1";
    storage().failSetError = new Error("MarkerDenied");

    await expect(
      LocalStoragePersistence.replaceLabel(target.id, target.storageRaw, template("Attempt", 500)),
    ).rejects.toMatchObject({ problem: { code: "replace-marker-failed" } });

    expect(storage().getItem(target.id)).toBe(oldRaw);
    expect(storage().getItem("label_library_migrations_v1")).toBe(markerRaw);

    storage().failSetKey = undefined;
    storage().failSetError = undefined;
    const after = await loadMigrated();
    expect(after).toHaveLength(1);
    expect(after[0].storageRaw).toBe(oldRaw);
    expect(storage().getItem("saved_canvas_props")).toBe(propsRaw);
  });

  it("reports an unverified legacy replacement restore without claiming the old archive came back", async () => {
    saveLabel("Glasses", 100);
    const row = LocalStoragePersistence.loadLabels()[0];
    storage().corruptSetKey = row.id;

    const failure = await LocalStoragePersistence.replaceLabel(
      row.id,
      row.storageRaw,
      template("Attempt", 200),
    ).then(
      () => { throw new Error("expected replacement to fail"); },
      error => error as Error & { problem?: Record<string, unknown> },
    );

    expect(failure).toMatchObject({
      problem: { code: "replace-verify-failed", rollback: "not-restored" },
    });
    expect(failure.message).toMatch(/could not be restored/);
    expect(failure.message).not.toMatch(/was restored/);
    expect(storage().getItem(row.id)).not.toBe(row.storageRaw);
  });

  it("verifies a successful legacy rollback after verification fails", async () => {
    saveLabel("Glasses", 100);
    const row = LocalStoragePersistence.loadLabels()[0];
    const oldRaw = row.storageRaw;
    let repaired = false;
    storage().corruptSetKey = row.id;
    storage().afterSet = (key, target) => {
      if (key === row.id && !repaired) {
        repaired = true;
        target.corruptSetKey = undefined;
        target.setItem(key, oldRaw);
      }
    };

    const failure = await LocalStoragePersistence.replaceLabel(
      row.id,
      oldRaw,
      template("Attempt", 200),
    ).then(
      () => { throw new Error("expected replacement to fail"); },
      error => error as Error & { problem?: Record<string, unknown> },
    );

    expect(failure).toMatchObject({
      problem: { code: "replace-verify-failed", rollback: "restored" },
    });
    expect(failure.message).toMatch(/was restored/);
    expect(storage().getItem(row.id)).toBe(oldRaw);
  });

  it("reports an unverified legacy marker rollback without claiming the old archive came back", async () => {
    const propsRaw = JSON.stringify(template("Legacy", 100).label);
    const canvasRaw = JSON.stringify(template("Legacy", 100).canvas);
    storage().setItem("saved_canvas_props", propsRaw);
    storage().setItem("saved_canvas_data", canvasRaw);
    const [target] = await loadMigrated();
    const oldRaw = storage().getItem(target.id)!;
    const markerRaw = storage().getItem("label_library_migrations_v1");
    storage().failSetIf = (key) => key === "label_library_migrations_v1";
    storage().afterSet = (key, targetStorage) => {
      if (key === target.id) targetStorage.corruptSetKey = target.id;
    };

    const failure = await LocalStoragePersistence.replaceLabel(
      target.id,
      target.storageRaw,
      template("Attempt", 500),
    ).then(
      () => { throw new Error("expected replacement to fail"); },
      error => error as Error & { problem?: Record<string, unknown> },
    );

    expect(failure).toMatchObject({
      problem: { code: "replace-marker-failed", rollback: "not-restored" },
    });
    expect(failure.message).toMatch(/could not be restored/);
    expect(failure.message).not.toMatch(/was restored/);
    expect(storage().getItem(target.id)).not.toBe(oldRaw);
    expect(storage().getItem("label_library_migrations_v1")).toBe(markerRaw);
  });

  it("migrates non-destructively to a new id, marks the source, and never removes old keys", async () => {
    const propsRaw = JSON.stringify(template("Legacy", 100).label);
    const canvasRaw = JSON.stringify(template("Legacy", 100).canvas);
    storage().setItem("saved_canvas_props", propsRaw);
    storage().setItem("saved_canvas_data", canvasRaw);

    const first = await loadMigrated();
    expect(first).toHaveLength(1);
    expect(migrationTargets()).toHaveLength(1);
    expect(migrationTargets()[0]).toContain("saved_label_migrated_");
    expect(markerEntries()[0]).toMatchObject({ state: "migrated", targetId: migrationTargets()[0] });
    expect(storage().getItem("saved_canvas_props")).toBe(propsRaw);
    expect(storage().getItem("saved_canvas_data")).toBe(canvasRaw);

    const again = await loadMigrated();
    expect(again).toHaveLength(1);
    expect(migrationTargets()).toHaveLength(1);
  });

  it("serializes two pages opening the same source into one migrated record", async () => {
    const propsRaw = JSON.stringify(template("Legacy", 100).label);
    const canvasRaw = JSON.stringify(template("Legacy", 100).canvas);
    storage().setItem("saved_canvas_props", propsRaw);
    storage().setItem("saved_canvas_data", canvasRaw);

    const [a, b] = await Promise.all([
      LocalStoragePersistence.loadLabelsCoordinated(),
      LocalStoragePersistence.loadLabelsCoordinated(),
    ]);
    expect(a.labels).toHaveLength(1);
    expect(b.labels).toHaveLength(1);
    expect(migrationTargets()).toHaveLength(1);
    expect(markerEntries()).toHaveLength(1);
    expect(storage().getItem("saved_canvas_props")).toBe(propsRaw);
    expect(storage().getItem("saved_canvas_data")).toBe(canvasRaw);
  });

  it("uses an existing matching target as the migration copy", async () => {
    const propsRaw = JSON.stringify(template("Legacy", 100).label);
    const canvasRaw = JSON.stringify(template("Legacy", 100).canvas);
    const existing = rawLabel("Existing", 40);
    storage().setItem("saved_canvas_props", propsRaw);
    storage().setItem("saved_canvas_data", canvasRaw);
    storage().setItem("saved_label_legacy", existing);

    const labels = await loadMigrated();
    expect(labels).toHaveLength(1);
    expect(LocalStoragePersistence.loadLabels()[0].id).toBe("saved_label_legacy");
    expect(storage().getItem("saved_label_legacy")).toBe(existing);
    expect(migrationTargets()).toEqual(["saved_label_legacy"]);
    expect(markerEntries()[0]).toMatchObject({ targetId: "saved_label_legacy", state: "migrated" });
  });

  it("preserves unrelated, bad and invalid targets while creating a new migration record", async () => {
    const propsRaw = JSON.stringify(template("Legacy", 100).label);
    const canvasRaw = JSON.stringify(template("Legacy", 100).canvas);
    const unrelated = rawLabel("Other", 50, 99);
    const invalid = JSON.stringify({ title: "invalid" });

    for (const [targetRaw, expectedRaw] of [
      [unrelated, unrelated],
      ["{bad", "{bad"],
      [invalid, invalid],
    ] as const) {
      storage().clear();
      storage().setItem("saved_canvas_props", propsRaw);
      storage().setItem("saved_canvas_data", canvasRaw);
      storage().setItem("saved_label_legacy", targetRaw);

      const labels = await loadMigrated();
      expect(labels.some((label) => label.id.startsWith("saved_label_migrated_"))).toBe(true);
      expect(storage().getItem("saved_label_legacy")).toBe(expectedRaw);
      expect(migrationTargets()).toContain("saved_label_legacy");
      expect(storage().getItem("saved_canvas_props")).toBe(propsRaw);
    }
  });

  it("counts unreadable stored records for a whole-library export without rewriting them", async () => {
    saveLabel("Readable", 100);
    storage().setItem("saved_label_broken", "{not json");
    const broken = storage().getItem("saved_label_broken");
    const consoleError = vi.spyOn(console, "error").mockImplementation(() => {});

    const result = await LocalStoragePersistence.loadLabelsCoordinated();

    expect(result.labels.map((label) => label.title)).toEqual(["Readable"]);
    expect(result.unreadable).toBe(1);
    expect(storage().getItem("saved_label_broken")).toBe(broken);
    expect(LocalStoragePersistence.loadLabels().map((label) => label.title)).toEqual(["Readable"]);
    consoleError.mockRestore();
  });

  it("does not migrate without coordination and still returns readable labels", async () => {
    saveLabel("Existing");
    const propsRaw = JSON.stringify(template("Legacy", 100).label);
    const canvasRaw = JSON.stringify(template("Legacy", 100).canvas);
    storage().setItem("saved_canvas_props", propsRaw);
    storage().setItem("saved_canvas_data", canvasRaw);
    installLocks(undefined);

    const result = await LocalStoragePersistence.loadLabelsCoordinated();
    expect(result.labels.map((label) => label.title)).toEqual(["Existing"]);
    expect(result.migrationWarnings?.[0]?.code).toBe("coordination-unavailable");
    expect(migrationTargets()).toEqual([]);
    expect(storage().getItem("saved_canvas_props")).toBe(propsRaw);
    expect(storage().getItem("saved_canvas_data")).toBe(canvasRaw);
  });

  it("keeps readable labels when the lock request fails", async () => {
    saveLabel("Existing");
    const propsRaw = JSON.stringify(template("Legacy", 100).label);
    storage().setItem("saved_canvas_props", propsRaw);
    storage().setItem("saved_canvas_data", JSON.stringify(template("Legacy", 100).canvas));
    installLocks({ request: () => Promise.reject(new Error("LockDenied")) });

    const result = await LocalStoragePersistence.loadLabelsCoordinated();
    expect(result.labels.map((label) => label.title)).toEqual(["Existing"]);
    expect(result.migrationWarnings?.[0]).toMatchObject({
      code: "coordination-failed",
      detail: expect.stringContaining("LockDenied"),
    });
    expect(storage().getItem("saved_canvas_props")).toBe(propsRaw);
  });

  it("preserves a source when migration write fails", async () => {
    const propsRaw = JSON.stringify(template("Legacy", 100).label);
    const canvasRaw = JSON.stringify(template("Legacy", 100).canvas);
    storage().setItem("saved_canvas_props", propsRaw);
    storage().setItem("saved_canvas_data", canvasRaw);
    storage().failSetPrefix = "saved_label_migrated_";

    const result = await LocalStoragePersistence.loadLabelsCoordinated();
    expect(result.labels).toEqual([]);
    expect(result.migrationWarnings?.[0]?.code).toBe("migration-write-failed");
    expect(storage().getItem("saved_canvas_props")).toBe(propsRaw);
    expect(storage().getItem("saved_canvas_data")).toBe(canvasRaw);
    expect(markerEntries()).toHaveLength(1);
    expect(markerEntries()[0].state).toBe("pending");
    expect(migrationTargets()).toEqual([]);
  });

  it("recovers a target when the completion marker write fails", async () => {
    const propsRaw = JSON.stringify(template("Legacy", 100).label);
    const canvasRaw = JSON.stringify(template("Legacy", 100).canvas);
    storage().setItem("saved_canvas_props", propsRaw);
    storage().setItem("saved_canvas_data", canvasRaw);
    storage().failSetIf = (key, value) =>
      key === "label_library_migrations_v1" && value.includes('"state":"migrated"');

    const first = await LocalStoragePersistence.loadLabelsCoordinated();
    expect(first.labels).toHaveLength(1);
    expect(first.migrationWarnings?.[0]?.code).toBe("completion-marker-failed");
    const targetId = migrationTargets()[0];
    expect(storage().getItem(targetId)).not.toBeNull();
    expect(storage().getItem("saved_canvas_props")).toBe(propsRaw);
    expect(markerEntries()[0].state).toBe("pending");

    storage().failSetIf = undefined;
    const second = await LocalStoragePersistence.loadLabelsCoordinated();
    expect(second.labels).toHaveLength(1);
    expect(second.migrationWarnings).toBeUndefined();
    expect(migrationTargets()).toEqual([targetId]);
    expect(markerEntries()[0]).toMatchObject({ targetId, state: "migrated" });
  });

  it("preserves a later target written before readback", async () => {
    const propsRaw = JSON.stringify(template("Legacy", 100).label);
    const canvasRaw = JSON.stringify(template("Legacy", 100).canvas);
    storage().setItem("saved_canvas_props", propsRaw);
    storage().setItem("saved_canvas_data", canvasRaw);
    const replacement = rawLabel("Later", 60, 77);
    storage().replaceAfterSetPrefix = "saved_label_migrated_";
    storage().replaceAfterSetValue = replacement;

    const first = await LocalStoragePersistence.loadLabelsCoordinated();
    expect(first.labels.map((label) => label.title)).toEqual(["Later"]);
    const laterKey = migrationTargets()[0];
    expect(storage().getItem(laterKey)).toBe(replacement);
    expect(first.migrationWarnings?.[0]?.code).toBe("migration-verify-failed");
    expect(storage().getItem("saved_canvas_props")).toBe(propsRaw);

    storage().replaceAfterSetPrefix = undefined;
    storage().replaceAfterSetValue = undefined;
    const second = await LocalStoragePersistence.loadLabelsCoordinated();
    expect(second.labels.map((label) => label.title ?? "Untitled").sort()).toEqual(["Later", "Untitled"]);
    expect(storage().getItem(laterKey)).toBe(replacement);
    expect(migrationTargets()).toHaveLength(2);
  });

  it("keeps a changed source and later migrates the new source version", async () => {
    const propsRaw = JSON.stringify(template("Legacy", 100).label);
    const canvasRaw = JSON.stringify(template("Legacy", 100).canvas);
    const newPropsRaw = JSON.stringify({ ...template("Legacy", 100).label, size: { width: 92, height: 240 } });
    storage().setItem("saved_canvas_props", propsRaw);
    storage().setItem("saved_canvas_data", canvasRaw);
    let replaced = false;
    storage().afterSet = (key, target) => {
      if (!replaced && key.startsWith("saved_label_migrated_")) {
        replaced = true;
        target.setItem("saved_canvas_props", newPropsRaw);
      }
    };

    const first = await loadMigrated();
    expect(first).toHaveLength(1);
    expect(storage().getItem("saved_canvas_props")).toBe(newPropsRaw);
    expect(markerEntries()).toHaveLength(1);
    const firstTarget = migrationTargets()[0];

    storage().afterSet = undefined;
    const second = await loadMigrated();
    expect(second).toHaveLength(2);
    expect(migrationTargets()).toHaveLength(2);
    expect(storage().getItem("saved_canvas_props")).toBe(newPropsRaw);
    expect(migrationTargets()).toContain(firstTarget);
  });

  it("preserves a lone props or canvas key even when half of it matches a label", async () => {
    saveLabel("Existing");
    const existing = LocalStoragePersistence.loadLabels()[0];
    storage().setItem("saved_canvas_props", JSON.stringify(existing.label));
    const propsRaw = storage().getItem("saved_canvas_props");

    const result = await LocalStoragePersistence.loadLabelsCoordinated();
    expect(result.labels.map((label) => label.title)).toEqual(["Existing"]);
    expect(result.migrationWarnings?.[0]?.code).toBe("legacy-keys-incomplete");
    expect(storage().getItem("saved_canvas_props")).toBe(propsRaw);
    expect(migrationTargets()).toEqual([]);

    storage().removeItem("saved_canvas_props");
    storage().setItem("saved_canvas_data", JSON.stringify(existing.canvas));
    const canvasRaw = storage().getItem("saved_canvas_data");
    const result2 = await LocalStoragePersistence.loadLabelsCoordinated();
    expect(result2.labels).toHaveLength(1);
    expect(storage().getItem("saved_canvas_data")).toBe(canvasRaw);
  });

  it("preserves an invalid marker and avoids migration", async () => {
    const propsRaw = JSON.stringify(template("Legacy", 100).label);
    const canvasRaw = JSON.stringify(template("Legacy", 100).canvas);
    storage().setItem("saved_canvas_props", propsRaw);
    storage().setItem("saved_canvas_data", canvasRaw);
    storage().setItem("label_library_migrations_v1", "{bad");

    const result = await LocalStoragePersistence.loadLabelsCoordinated();
    expect(result.labels).toEqual([]);
    expect(result.migrationWarnings?.[0]).toMatchObject({ code: "migration-state-unreadable" });
    expect(migrationTargets()).toEqual([]);
    expect(storage().getItem("saved_canvas_props")).toBe(propsRaw);
  });

  it("still shows readable labels when only the legacy props key cannot be read", async () => {
    saveLabel("Existing");
    const propsRaw = JSON.stringify(template("Legacy", 100).label);
    const canvasRaw = JSON.stringify(template("Legacy", 100).canvas);
    storage().setItem("saved_canvas_props", propsRaw);
    storage().setItem("saved_canvas_data", canvasRaw);
    storage().failGetKey = "saved_canvas_props";

    const result = await LocalStoragePersistence.loadLabelsCoordinated();
    storage().failGetKey = undefined;
    expect(result.labels.map((label) => label.title)).toEqual(["Existing"]);
    expect(result.migrationWarnings?.[0]).toMatchObject({
      code: "coordination-failed",
      detail: expect.stringContaining("ReadDenied"),
    });
    expect(storage().getItem("saved_canvas_props")).toBe(propsRaw);
    expect(migrationTargets()).toEqual([]);
  });

  it("keeps the migrated row when its deletion marker cannot be written", async () => {
    const propsRaw = JSON.stringify(template("Legacy", 100).label);
    const canvasRaw = JSON.stringify(template("Legacy", 100).canvas);
    storage().setItem("saved_canvas_props", propsRaw);
    storage().setItem("saved_canvas_data", canvasRaw);
    const row = (await loadMigrated())[0];
    storage().failSetKey = "label_library_migrations_v1";

    await expect(LocalStoragePersistence.deleteLabel(row.id, row.storageRaw)).rejects.toThrow();
    expect(storage().getItem(row.id)).not.toBeNull();
    expect(markerEntries()[0].state).toBe("migrated");

    storage().failSetKey = undefined;
    await LocalStoragePersistence.deleteLabel(row.id, row.storageRaw);
    expect(storage().getItem(row.id)).toBeNull();
    expect(markerEntries()[0].state).toBe("deleted");
    expect(storage().getItem("saved_canvas_props")).toBe(propsRaw);
  });

  it("records deletion before a target removal failure and can retry", async () => {
    const propsRaw = JSON.stringify(template("Legacy", 100).label);
    const canvasRaw = JSON.stringify(template("Legacy", 100).canvas);
    storage().setItem("saved_canvas_props", propsRaw);
    storage().setItem("saved_canvas_data", canvasRaw);
    const row = (await loadMigrated())[0];
    storage().failRemoveKey = row.id;

    await expect(LocalStoragePersistence.deleteLabel(row.id, row.storageRaw)).rejects.toThrow("RemoveDenied");
    expect(storage().getItem(row.id)).not.toBeNull();
    expect(markerEntries()[0].state).toBe("deleted");
    expect(storage().getItem("saved_canvas_props")).toBe(propsRaw);

    storage().failRemoveKey = undefined;
    await LocalStoragePersistence.deleteLabel(row.id, row.storageRaw);
    expect(storage().getItem(row.id)).toBeNull();
    expect(await loadMigrated()).toEqual([]);
  });

  it("rejects a same-page same-canvas replacement with different title and CSV", async () => {
    const propsRaw = JSON.stringify(template("Legacy", 100).label);
    const canvasRaw = JSON.stringify(template("Legacy", 100).canvas);
    storage().setItem("saved_canvas_props", propsRaw);
    storage().setItem("saved_canvas_data", canvasRaw);
    storage().failSetIf = (key, value) =>
      key === "label_library_migrations_v1" && value.includes('"state":"migrated"');
    const pendingRow = (await loadMigrated())[0];
    const targetId = pendingRow.id;
    const replacementRaw = samePageDifferentBusinessFields("Other");
    storage().setItem(targetId, replacementRaw);

    const reopened = await loadMigrated();
    expect(reopened.map((row) => row.title ?? "Untitled").sort()).toEqual(["Other", "Untitled"]);
    const newEntry = markerEntries()[0];
    expect(newEntry.state).toBe("pending");
    expect(newEntry.targetId).not.toBe(targetId);
    expect(storage().getItem(targetId)).toBe(replacementRaw);

    await LocalStoragePersistence.deleteLabel(targetId, replacementRaw);
    expect(markerEntries()[0].state).toBe("pending");
    expect(storage().getItem(targetId)).toBeNull();
    expect(storage().getItem("saved_canvas_props")).toBe(propsRaw);
    expect(storage().getItem(markerEntries()[0].targetId)).not.toBeNull();

    storage().failSetIf = undefined;
    const completed = await loadMigrated();
    expect(completed).toHaveLength(1);
    expect(markerEntries()[0]).toMatchObject({ state: "migrated", targetId: newEntry.targetId });
    expect(storage().getItem("saved_canvas_props")).toBe(propsRaw);
  });

  it("keeps a same-page replacement occupying a failed pending target and claims a new copy", async () => {
    const propsRaw = JSON.stringify(template("Legacy", 100).label);
    const canvasRaw = JSON.stringify(template("Legacy", 100).canvas);
    storage().setItem("saved_canvas_props", propsRaw);
    storage().setItem("saved_canvas_data", canvasRaw);
    storage().failSetPrefix = "saved_label_migrated_";
    const first = await LocalStoragePersistence.loadLabelsCoordinated();
    expect(first.labels).toEqual([]);
    expect(first.migrationWarnings?.[0]?.code).toBe("migration-write-failed");
    const pending = markerEntries()[0];
    expect(pending.state).toBe("pending");
    expect(storage().getItem(pending.targetId)).toBeNull();
    storage().failSetPrefix = undefined;

    const replacementRaw = samePageDifferentBusinessFields("Other");
    storage().setItem(pending.targetId, replacementRaw);
    const recovered = await loadMigrated();
    expect(recovered.map((row) => row.title ?? "Untitled").sort()).toEqual(["Other", "Untitled"]);
    expect(storage().getItem(pending.targetId)).toBe(replacementRaw);
    expect(markerEntries()[0].state).toBe("migrated");
    expect(markerEntries()[0].targetId).not.toBe(pending.targetId);

    const again = await loadMigrated();
    expect(again).toHaveLength(2);
    expect(markerEntries()).toHaveLength(1);
  });

  it("does not complete or delete a historical pending claim without target identity", async () => {
    const propsRaw = JSON.stringify(template("Legacy", 100).label);
    const canvasRaw = JSON.stringify(template("Legacy", 100).canvas);
    const targetId = "saved_label_migrated_historical";
    const targetRaw = rawLabel("Other", 60);
    storage().setItem("saved_canvas_props", propsRaw);
    storage().setItem("saved_canvas_data", canvasRaw);
    storage().setItem(targetId, targetRaw);
    storage().setItem(
      "label_library_migrations_v1",
      JSON.stringify({
        version: 1,
        entries: [
          {
            sourceProps: propsRaw,
            sourceCanvas: canvasRaw,
            state: "pending",
            targetId,
          },
        ],
      }),
    );

    const result = await LocalStoragePersistence.loadLabelsCoordinated();
    expect(result.labels).toHaveLength(1);
    expect(result.migrationWarnings?.[0]?.code).toBe("pending-claim-unidentified");
    expect(storage().getItem(targetId)).toBe(targetRaw);
    await expect(LocalStoragePersistence.deleteLabel(targetId, targetRaw)).rejects.toThrow(
      "no complete copy identity",
    );
    expect(storage().getItem(targetId)).toBe(targetRaw);
    expect(storage().getItem("saved_canvas_props")).toBe(propsRaw);
  });

  it("resumes one recovery copy across repeated completion-marker failures after target replacement", async () => {
    const propsRaw = JSON.stringify(template("Legacy", 100).label);
    const canvasRaw = JSON.stringify(template("Legacy", 100).canvas);
    storage().setItem("saved_canvas_props", propsRaw);
    storage().setItem("saved_canvas_data", canvasRaw);
    const original = (await loadMigrated())[0];
    const otherRaw = rawLabel("Other", 60, 99);
    storage().setItem(original.id, otherRaw);
    storage().failSetIf = (key, value) =>
      key === "label_library_migrations_v1" && value.includes('"state":"migrated"');

    const first = await LocalStoragePersistence.loadLabelsCoordinated();
    expect(first.labels.filter((row) => row.title === undefined)).toHaveLength(1);
    expect(storage().getItem(original.id)).toBe(otherRaw);
    const pending = markerEntries()[0];
    expect(pending.state).toBe("pending");
    const recoveryId = pending.targetId;
    expect(recoveryId).not.toBe(original.id);

    const second = await LocalStoragePersistence.loadLabelsCoordinated();
    expect(second.labels.filter((row) => row.title === undefined)).toHaveLength(1);
    expect(migrationTargets().filter((id) => id === recoveryId)).toHaveLength(1);
    expect(markerEntries()[0].targetId).toBe(recoveryId);

    storage().failSetIf = undefined;
    const completed = await LocalStoragePersistence.loadLabelsCoordinated();
    expect(completed.labels.filter((row) => row.title === undefined)).toHaveLength(1);
    expect(markerEntries()[0]).toMatchObject({ state: "migrated", targetId: recoveryId });
    expect(storage().getItem(original.id)).toBe(otherRaw);
    expect(storage().getItem("saved_canvas_props")).toBe(propsRaw);
  });

  it("resumes one recovery copy across repeated completion failures after target deletion", async () => {
    const propsRaw = JSON.stringify(template("Legacy", 100).label);
    const canvasRaw = JSON.stringify(template("Legacy", 100).canvas);
    storage().setItem("saved_canvas_props", propsRaw);
    storage().setItem("saved_canvas_data", canvasRaw);
    const original = (await loadMigrated())[0];
    storage().removeItem(original.id);
    storage().failSetIf = (key, value) =>
      key === "label_library_migrations_v1" && value.includes('"state":"migrated"');

    const first = await loadMigrated();
    expect(first).toHaveLength(1);
    const recoveryId = markerEntries()[0].targetId;
    const second = await loadMigrated();
    expect(second).toHaveLength(1);
    expect(second[0].id).toBe(recoveryId);
    expect(migrationTargets()).toEqual([recoveryId]);

    storage().failSetIf = undefined;
    const completed = await loadMigrated();
    expect(completed).toHaveLength(1);
    expect(markerEntries()[0]).toMatchObject({ state: "migrated", targetId: recoveryId });
    expect(storage().getItem("saved_canvas_props")).toBe(propsRaw);
  });

  it("binds deletion of a pending copy to its own source version, not the current source", async () => {
    const aProps = JSON.stringify(template("A", 100).label);
    const canvasRaw = JSON.stringify(template("A", 100).canvas);
    const bProps = JSON.stringify(template("A", 100).label, null, 2);
    storage().setItem("saved_canvas_props", aProps);
    storage().setItem("saved_canvas_data", canvasRaw);
    storage().failSetIf = (key, value) =>
      key === "label_library_migrations_v1" && value.includes('"state":"migrated"');
    const pendingRow = (await loadMigrated())[0];
    expect(markerEntries()[0].state).toBe("pending");

    storage().setItem("saved_canvas_props", bProps);
    await LocalStoragePersistence.deleteLabel(pendingRow.id, pendingRow.storageRaw);
    expect(markerEntries()[0]).toMatchObject({ state: "deleted", targetRaw: pendingRow.storageRaw });
    expect(storage().getItem(pendingRow.id)).toBeNull();

    const bFirst = await loadMigrated();
    expect(bFirst).toHaveLength(1);
    expect(markerEntries()).toHaveLength(2);
    expect(markerEntries().some((entry: any) => entry.state === "pending" && entry.sourceProps === bProps)).toBe(true);
    storage().failSetIf = undefined;
    const bDone = await loadMigrated();
    expect(bDone).toHaveLength(1);
    expect(markerEntries().filter((entry: any) => entry.state === "migrated")).toHaveLength(1);
    expect(markerEntries().filter((entry: any) => entry.state === "deleted")).toHaveLength(1);
    expect(storage().getItem("saved_canvas_props")).toBe(bProps);
  });

  it("refuses to delete an unregistered copy that still matches the current source", async () => {
    const propsRaw = JSON.stringify(template("A", 100).label);
    const canvasRaw = JSON.stringify(template("A", 100).canvas);
    const targetId = "saved_label_migrated_unregistered";
    const targetRaw = rawLabel("A", 60);
    storage().setItem("saved_canvas_props", propsRaw);
    storage().setItem("saved_canvas_data", canvasRaw);
    storage().setItem(targetId, targetRaw);

    await expect(LocalStoragePersistence.deleteLabel(targetId, targetRaw)).rejects.toThrow(
      "no reliable source binding",
    );
    expect(storage().getItem(targetId)).toBe(targetRaw);
    expect(storage().getItem("saved_canvas_props")).toBe(propsRaw);

    const adopted = await loadMigrated();
    expect(adopted).toHaveLength(1);
    expect(markerEntries()[0]).toMatchObject({ state: "migrated", targetId, targetRaw });
    expect(storage().getItem("saved_canvas_props")).toBe(propsRaw);
  });

  it("removes an unregistered migration row that no current source can claim", async () => {
    const propsRaw = JSON.stringify(template("Legacy", 100).label);
    const canvasRaw = JSON.stringify(template("Legacy", 100).canvas);
    const targetId = "saved_label_migrated_other";
    const otherRaw = rawLabel("Other", 60, 99);
    storage().setItem("saved_canvas_props", propsRaw);
    storage().setItem("saved_canvas_data", canvasRaw);
    storage().setItem(targetId, otherRaw);

    await LocalStoragePersistence.deleteLabel(targetId, otherRaw);
    expect(storage().getItem(targetId)).toBeNull();

    const recovered = await loadMigrated();
    expect(recovered).toHaveLength(1);
    expect(recovered[0].id).not.toBe(targetId);
    expect(storage().getItem("saved_canvas_props")).toBe(propsRaw);
  });

  it("deleting a replaced target removes only that row and lets the source recover", async () => {
    const propsRaw = JSON.stringify(template("Legacy", 100).label);
    const canvasRaw = JSON.stringify(template("Legacy", 100).canvas);
    storage().setItem("saved_canvas_props", propsRaw);
    storage().setItem("saved_canvas_data", canvasRaw);
    const row = (await loadMigrated())[0];
    const replacementRaw = rawLabel("Other", 60, 99);
    storage().setItem(row.id, replacementRaw);

    await LocalStoragePersistence.deleteLabel(row.id, replacementRaw);

    expect(storage().getItem(row.id)).toBeNull();
    expect(markerEntries()).toHaveLength(1);
    expect(markerEntries()[0].state).toBe("migrated");
    expect(storage().getItem("saved_canvas_props")).toBe(propsRaw);

    const recovered = await loadMigrated();
    expect(recovered).toHaveLength(1);
    expect(recovered[0].id).not.toBe(row.id);
    expect(markerEntries()).toHaveLength(1);
    expect(markerEntries()[0]).toMatchObject({
      state: "migrated",
      targetId: recovered[0].id,
    });
  });

  it("gives different source raw values distinct targets even when parsed content matches", async () => {
    const label = template("Legacy", 100).label;
    const canvas = template("Legacy", 100).canvas;
    const v1 = JSON.stringify(label);
    const v2 = JSON.stringify(label, null, 2);
    const canvasRaw = JSON.stringify(canvas);
    storage().setItem("saved_canvas_props", v1);
    storage().setItem("saved_canvas_data", canvasRaw);
    const first = (await loadMigrated())[0];
    const firstTarget = first.id;

    storage().setItem("saved_canvas_props", v2);
    const secondRows = await loadMigrated();
    expect(secondRows).toHaveLength(2);
    const secondTarget = migrationTargets().find((id) => id !== firstTarget)!;
    expect(secondTarget).toBeDefined();
    expect(markerEntries()).toHaveLength(2);
    expect(new Set(markerEntries().map((entry: any) => entry.targetId)).size).toBe(2);

    const firstRow = secondRows.find((row) => row.id === firstTarget)!;
    await LocalStoragePersistence.deleteLabel(firstRow.id, firstRow.storageRaw);

    const entries = markerEntries();
    expect(entries.find((entry: any) => entry.targetId === firstTarget).state).toBe("deleted");
    expect(entries.find((entry: any) => entry.targetId === secondTarget).state).toBe("migrated");
    const remaining = await loadMigrated();
    expect(remaining.map((row) => row.id)).toEqual([secondTarget]);
    expect(storage().getItem("saved_canvas_props")).toBe(v2);
  });

  it("does not create a second copy when a possible copy is temporarily unreadable", async () => {
    saveLabel("Existing", 50);
    const propsRaw = JSON.stringify(template("Legacy", 100).label);
    const canvasRaw = JSON.stringify(template("Legacy", 100).canvas);
    storage().setItem("saved_canvas_props", propsRaw);
    storage().setItem("saved_canvas_data", canvasRaw);
    storage().failSetIf = (key, value) =>
      key === "label_library_migrations_v1" && value.includes('"state":"migrated"');
    const first = await LocalStoragePersistence.loadLabelsCoordinated();
    expect(first.labels).toHaveLength(2);
    const targetId = migrationTargets()[0];
    expect(storage().getItem(targetId)).not.toBeNull();
    expect(markerEntries()[0].state).toBe("pending");
    storage().failSetIf = undefined;

    storage().failGetKey = targetId;
    const blocked = await LocalStoragePersistence.loadLabelsCoordinated();
    storage().failGetKey = undefined;
    expect(blocked.labels.map((row) => row.title)).toEqual(["Existing"]);
    expect(blocked.migrationWarnings?.[0]).toMatchObject({
      code: "pending-copy-unreadable",
      detail: expect.stringContaining("ReadDenied"),
    });
    expect(migrationTargets()).toEqual([targetId]);

    const recovered = await LocalStoragePersistence.loadLabelsCoordinated();
    expect(recovered.labels).toHaveLength(2);
    expect(migrationTargets()).toEqual([targetId]);
    expect(markerEntries()).toHaveLength(1);
    expect(markerEntries()[0].targetRaw).toBe(storage().getItem(targetId));
  });

  it("does not mark any source deleted for a historical shared target binding", async () => {
    const label = template("Legacy", 100).label;
    const canvas = template("Legacy", 100).canvas;
    const v1 = JSON.stringify(label);
    const v2 = JSON.stringify(label, null, 2);
    const canvasRaw = JSON.stringify(canvas);
    storage().setItem("saved_canvas_props", v1);
    storage().setItem("saved_canvas_data", canvasRaw);
    const row = (await loadMigrated())[0];
    const targetId = row.id;
    const state = JSON.parse(storage().getItem("label_library_migrations_v1")!);
    state.entries.push({
      sourceProps: v2,
      sourceCanvas: canvasRaw,
      state: "migrated",
      targetId,
    });
    storage().setItem("label_library_migrations_v1", JSON.stringify(state));
    storage().setItem("saved_canvas_props", v2);
    await loadMigrated();

    await LocalStoragePersistence.deleteLabel(targetId, row.storageRaw);

    expect(storage().getItem(targetId)).toBeNull();
    expect(markerEntries().map((entry: any) => entry.state)).toEqual(["migrated", "migrated"]);
    const recovered = await loadMigrated();
    expect(recovered).toHaveLength(1);
    expect(recovered[0].id).not.toBe(targetId);
    expect(markerEntries().map((entry: any) => entry.state)).toEqual(["migrated", "migrated"]);
  });

  it("pauses rather than creating a second copy when a recorded target is invalid", async () => {
    const propsRaw = JSON.stringify(template("Legacy", 100).label);
    const canvasRaw = JSON.stringify(template("Legacy", 100).canvas);
    storage().setItem("saved_canvas_props", propsRaw);
    storage().setItem("saved_canvas_data", canvasRaw);
    const row = (await loadMigrated())[0];
    const targetRaw = storage().getItem(row.id)!;
    storage().setItem(row.id, "{bad");

    const blocked = await LocalStoragePersistence.loadLabelsCoordinated();
    expect(blocked.labels).toEqual([]);
    expect(blocked.migrationWarnings?.[0]?.code).toBe("migrated-copy-invalid");
    expect(migrationTargets()).toEqual([row.id]);
    expect(storage().getItem("saved_canvas_props")).toBe(propsRaw);

    storage().setItem(row.id, targetRaw);
    const recovered = await LocalStoragePersistence.loadLabelsCoordinated();
    expect(recovered.labels).toHaveLength(1);
    expect(migrationTargets()).toEqual([row.id]);
    expect(markerEntries()).toHaveLength(1);
  });

  it("deletes a migrated row without modifying old source and prevents revival", async () => {
    const propsRaw = JSON.stringify(template("Legacy", 100).label);
    const canvasRaw = JSON.stringify(template("Legacy", 100).canvas);
    storage().setItem("saved_canvas_props", propsRaw);
    storage().setItem("saved_canvas_data", canvasRaw);
    const row = (await loadMigrated())[0];

    await LocalStoragePersistence.deleteLabel(row.id, row.storageRaw);

    expect(markerEntries()[0]).toMatchObject({ state: "deleted", targetId: row.id });
    expect(storage().getItem("saved_canvas_props")).toBe(propsRaw);
    expect(storage().getItem("saved_canvas_data")).toBe(canvasRaw);
    expect(await loadMigrated()).toEqual([]);
    expect(migrationTargets()).toEqual([]);
  });

  it("migrates a changed source as a new version after the old row was deleted", async () => {
    const propsRaw = JSON.stringify(template("Legacy", 100).label);
    const canvasRaw = JSON.stringify(template("Legacy", 100).canvas);
    const newPropsRaw = JSON.stringify({ ...template("Legacy", 100).label, size: { width: 92, height: 240 } });
    storage().setItem("saved_canvas_props", propsRaw);
    storage().setItem("saved_canvas_data", canvasRaw);
    const row = (await loadMigrated())[0];
    await LocalStoragePersistence.deleteLabel(row.id, row.storageRaw);

    storage().setItem("saved_canvas_props", newPropsRaw);
    const labels = await loadMigrated();
    expect(labels).toHaveLength(1);
    expect(labels[0].id).not.toBe(row.id);
    expect(migrationTargets()).toHaveLength(1);
    expect(markerEntries()).toHaveLength(2);
    expect(storage().getItem("saved_canvas_props")).toBe(newPropsRaw);
  });

  it("refuses to delete a migrated row without coordination", async () => {
    const propsRaw = JSON.stringify(template("Legacy", 100).label);
    const canvasRaw = JSON.stringify(template("Legacy", 100).canvas);
    storage().setItem("saved_canvas_props", propsRaw);
    storage().setItem("saved_canvas_data", canvasRaw);
    const row = (await loadMigrated())[0];
    installLocks(undefined);

    await expect(LocalStoragePersistence.deleteLabel(row.id, row.storageRaw)).rejects.toThrow(
      "coordination is unavailable",
    );
    expect(storage().getItem(row.id)).not.toBeNull();
    expect(storage().getItem("saved_canvas_props")).toBe(propsRaw);
    expect(markerEntries()[0].state).toBe("migrated");
  });

  it("can still delete an ordinary row without coordination", async () => {
    saveLabel("Ordinary");
    const row = LocalStoragePersistence.loadLabels()[0];
    installLocks(undefined);

    await LocalStoragePersistence.deleteLabel(row.id, row.storageRaw);
    expect(LocalStoragePersistence.loadLabels()).toEqual([]);
  });

});
describe("stored label template schema", () => {
  it("still enforces the embedded font size limit", () => {
    const font = { family: "Big", mimeType: "font/ttf" as const, gzippedDataB64: "A".repeat(2_000_000) };
    const result = StoredLabelTemplateSchema.safeParse({ ...template("Fonts", 1), fonts: [font, font, font, font, font] });

    expect(result.success).toBe(false);
  });
});

describe("label resolution persistence", () => {
  beforeEach(() => {
    Object.defineProperty(globalThis, "localStorage", {
      configurable: true,
      value: new MemoryStorage(),
    });
  });

  it("reads legacy documents without dpmm as 8 and keeps their pixels", () => {
    const legacy = LabelPropsSchema.parse({
      printDirection: "left",
      size: { width: 240, height: 96 },
    });

    expect(legacy.dpmm).toBe(8);
    expect(millimetresForPixels(legacy.size.width, legacy.dpmm)).toBe(30);
    expect(millimetresForPixels(legacy.size.height, legacy.dpmm)).toBe(12);
    expect(legacy.size).toEqual({ width: 240, height: 96 });
  });

  it("round-trips dpmm through last props and both template schemas", () => {
    const props = LabelPropsSchema.parse({
      printDirection: "left",
      dpmm: 11.81,
      size: { width: 472, height: 142 },
    });
    LocalStoragePersistence.saveLastLabelProps(props);
    expect(LocalStoragePersistence.loadLastLabelProps()?.dpmm).toBe(11.81);

    const exported = ExportedLabelTemplateSchema.parse({
      ...template("300 dpi", 300),
      label: props,
    });
    expect(exported.label.dpmm).toBe(11.81);
    expect(exported.label.size).toEqual({ width: 472, height: 142 });

    const stored = StoredLabelTemplateSchema.parse({
      ...template("300 dpi stored", 301),
      label: props,
    });
    expect(stored.label.dpmm).toBe(11.81);

    const legacyStored = StoredLabelTemplateSchema.parse({
      ...template("legacy", 302),
      label: { printDirection: "left", size: { width: 240, height: 96 } },
    });
    expect(legacyStored.label.dpmm).toBe(8);
  });

  it("preserves unknown top-level preview fields when saving the offset", () => {
    LocalStoragePersistence.savePreviewProps({
      threshold: 180,
      density: 3,
      quantity: 4,
      futureOption: { source: "other-tab", enabled: true, nested: { keep: 1 } },
      offset: { x: 6, y: 0, offsetType: "outer" },
    });

    const stored = JSON.parse(localStorage.getItem("saved_preview_props")!);
    expect(stored).toMatchObject({
      threshold: 180,
      density: 3,
      quantity: 4,
      futureOption: { source: "other-tab", enabled: true, nested: { keep: 1 } },
      offset: { x: 6, y: 0, offsetType: "outer" },
    });
  });

  it("round-trips density changes through the real persistence method without dropping nested data", () => {
    const fixture = {
      offset: { x: 1, y: 0, offsetType: "inner" as const, futureCalibration: { profile: "A" } },
      future: { nested: "yes" },
      quantity: 2,
    };
    const parsed = parsePreviewPropsText(JSON.stringify(fixture));
    expect(parsed.ok).toBe(true);
    if (!parsed.ok) return;

    LocalStoragePersistence.savePreviewProps(previewPropsWithDensity(parsed.props, 10));
    expect(JSON.parse(localStorage.getItem("saved_preview_props")!)).toEqual({
      ...fixture,
      density: 10,
    });

    const withDensity = parsePreviewPropsText(localStorage.getItem("saved_preview_props"));
    expect(withDensity.ok).toBe(true);
    if (!withDensity.ok) return;
    LocalStoragePersistence.savePreviewProps(previewPropsWithoutDensity(withDensity.props));
    expect(JSON.parse(localStorage.getItem("saved_preview_props")!)).toEqual(fixture);
  });

  it("restores dpmm with the saved editor session", () => {
    const highRes: EditorSession = {
      ...session,
      label: { printDirection: "left", dpmm: 11.81, size: { width: 472, height: 142 } },
    };
    LocalStoragePersistence.saveEditorSession(highRes);

    expect(LocalStoragePersistence.loadEditorSession()?.label.dpmm).toBe(11.81);
  });
});

describe("default template storage", () => {
  beforeEach(() => {
    Object.defineProperty(globalThis, "localStorage", {
      configurable: true,
      value: new EnumerableStorage(),
    });
  });

  const storage = () => localStorage as unknown as EnumerableStorage;

  it("distinguishes a missing key, malformed JSON and a valid template", () => {
    expect(LocalStoragePersistence.loadDefaultTemplateDetailed()).toEqual({
      status: "missing",
    });

    localStorage.setItem("default_template", "{broken");
    const malformed = LocalStoragePersistence.loadDefaultTemplateDetailed();
    expect(malformed.status).toBe("invalid");
    expect(LocalStoragePersistence.loadDefaultTemplate()).toBeNull();

    const valid = template("Startup default", 100);
    LocalStoragePersistence.saveDefaultTemplate(valid);
    const loaded = LocalStoragePersistence.loadDefaultTemplateDetailed();
    expect(loaded.status).toBe("ok");
    if (loaded.status === "ok") expect(loaded.template.title).toBe("Startup default");
  });

  it("preserves existing bytes when setting or removing the default fails", () => {
    LocalStoragePersistence.saveDefaultTemplate(template("Existing", 100));
    const raw = storage().getItem("default_template");

    storage().failSetKey = "default_template";
    expect(() =>
      LocalStoragePersistence.saveDefaultTemplate(template("Replacement", 200)),
    ).toThrow("QuotaExceededError");
    expect(storage().getItem("default_template")).toBe(raw);

    storage().failSetKey = undefined;
    storage().failRemoveKey = "default_template";
    expect(() => LocalStoragePersistence.saveDefaultTemplate(undefined)).toThrow(
      "RemoveDenied",
    );
    expect(storage().getItem("default_template")).toBe(raw);
  });

  it("reports unreadable storage without treating it as a missing key", () => {
    storage().failGetKey = "default_template";
    const result = LocalStoragePersistence.loadDefaultTemplateDetailed();
    expect(result.status).toBe("unreadable");
    expect(LocalStoragePersistence.loadDefaultTemplate()).toBeNull();
  });
});

describe("default template compare-and-write", () => {
  beforeEach(() => {
    Object.defineProperty(globalThis, "localStorage", {
      configurable: true,
      value: new EnumerableStorage(),
    });
  });

  const storage = () => localStorage as unknown as EnumerableStorage;

  it("does not overwrite or delete a record that changed after confirmation", async () => {
    LocalStoragePersistence.saveDefaultTemplate(template("First", 100));
    const firstRaw = storage().getItem("default_template");
    const next = template("Second", 200);

    const staleSet = await LocalStoragePersistence.setDefaultTemplateCoordinated(
      next,
      "stale-record",
    );
    expect(staleSet.status).toBe("conflict");
    expect(storage().getItem("default_template")).toBe(firstRaw);

    const written = await LocalStoragePersistence.setDefaultTemplateCoordinated(
      next,
      firstRaw,
    );
    expect(written.status).toBe("written");
    const secondRaw = storage().getItem("default_template");
    expect(secondRaw).not.toBe(firstRaw);

    const staleRemove =
      await LocalStoragePersistence.removeDefaultTemplateCoordinated(
        firstRaw as string,
      );
    expect(staleRemove.status).toBe("conflict");
    expect(storage().getItem("default_template")).toBe(secondRaw);

    const removed =
      await LocalStoragePersistence.removeDefaultTemplateCoordinated(
        secondRaw as string,
      );
    expect(removed.status).toBe("written");
    expect(storage().getItem("default_template")).toBeNull();
  });

  it("keeps the old bytes when a coordinated write or removal is rejected", async () => {
    LocalStoragePersistence.saveDefaultTemplate(template("Existing", 100));
    const raw = storage().getItem("default_template");
    storage().failSetKey = "default_template";
    const failedSet = await LocalStoragePersistence.setDefaultTemplateCoordinated(
      template("Next", 200),
      raw,
    );
    expect(failedSet.status).toBe("error");
    expect(storage().getItem("default_template")).toBe(raw);

    storage().failSetKey = undefined;
    storage().failRemoveKey = "default_template";
    const failedRemove =
      await LocalStoragePersistence.removeDefaultTemplateCoordinated(raw as string);
    expect(failedRemove.status).toBe("error");
    expect(storage().getItem("default_template")).toBe(raw);
  });
});
