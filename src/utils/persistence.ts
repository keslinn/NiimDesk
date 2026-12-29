import {
  AutomationPropsSchema,
  EditorSessionSchema,
  ExportedLabelTemplateSchema,
  StoredLabelTemplateSchema,
  FabricJsonSchema,
  LabelPresetSchema,
  LabelPropsSchema,
  PreviewPropsSchema,
  type AutomationProps,
  type ConnectionType,
  type EditorSession,
  type ExportedLabelTemplate,
  type LabelPreset,
  type LabelProps,
  type PreviewProps,
} from "$/types";
import { z } from "zod";
import { get, writable, type Updater, type Writable } from "svelte/store";
import { mergePreservingUnknown } from "$/utils/merge_preserving_unknown";
import {
  LibraryProblemError,
  isStorageQuotaError,
  libraryProblemDetail,
  type LibraryWarning,
} from "$/utils/library_problems";
import {
  ensureHybridStorage,
  getHybridStorageState,
  hasHybridStorageMarker,
  hybridAddRecords,
  hybridCompareAndApply,
  hybridCompareAndDelete,
  hybridCompareAndSet,
  hybridDeleteRecord,
  hybridEstimateUsageBytes,
  hybridGetAllRecords,
  hybridGetRecord,
  hybridPutRecord,
  HybridCasWriteError,
  isHybridManagedKey,
  LEGACY_LABEL_MIGRATION_KEY,
  notifyHybridChange,
  requiresHybridStorage,
  retryHybridStorage,
  type HybridStorageState,
  type HybridStorageWarning,
} from "$/utils/hybrid_storage";

/** Writable store, value is persisted to localStorage */
export function writablePersisted<T>(
  key: string,
  schema: z.ZodType<T>,
  initialValue: T,
): Writable<T> {
  const wr = writable<T>(initialValue);

  try {
    const val = LocalStoragePersistence.loadAndValidateObject(key, schema);
    if (val === null) {
      wr.set(initialValue);
    } else {
      wr.set(val);
    }
  } catch {
    wr.set(initialValue);
  }

  return {
    subscribe: wr.subscribe,

    set: (value: T) => {
      LocalStoragePersistence.validateAndSaveObject(key, value, schema);
      wr.set(value);
    },

    update: (updater: Updater<T>) => {
      const newValue: T = updater(get(wr));
      LocalStoragePersistence.validateAndSaveObject(key, newValue, schema);
      wr.set(newValue);
    },
  };
}

export type LoadedLabelTemplate = ExportedLabelTemplate & {
  id: string;
  storageRaw: string;
};

// Retain only the identity and display fields, not a second parsed canvas.
// The editor must never infer the saved record by title, time or list order.
export type ArchiveTarget = Pick<LoadedLabelTemplate, "id" | "storageRaw" | "title" | "timestamp">;
export const sameArchive = (a: ArchiveTarget | undefined, b: ArchiveTarget): boolean =>
  a?.id === b.id && a.storageRaw === b.storageRaw;
export type DeleteLabelResult = "deleted" | "missing" | "changed";
export type SaveReceipt = { archive?: ArchiveTarget };

/** Outcome of replacing one exact stored archive. `changed` means the card was
 *  stale: the record was missing or its full raw value no longer matched, so
 *  nothing was written. */
export type LabelReplaceResult = { status: "replaced" } | { status: "changed" };

type LegacyMigrationEntry = {
  sourceProps: string;
  sourceCanvas: string;
  state: "pending" | "migrated" | "deleted";
  targetId: string;
  targetRaw?: string;
};

type LegacyMigrationState = {
  version: 1;
  entries: LegacyMigrationEntry[];
};

const LEGACY_PROPS_KEY = "saved_canvas_props";
const LEGACY_CANVAS_KEY = "saved_canvas_data";
const LEGACY_MARKER_KEY = LEGACY_LABEL_MIGRATION_KEY;

type MigrationAuthority = "legacy" | "indexeddb";

type MigrationContext = {
  authority: MigrationAuthority;
  state: LegacyMigrationState;
  raw: string | null;
};

export type LabelLibraryLoad = {
  labels: LoadedLabelTemplate[];
  migrationWarnings?: LibraryWarning[];
  /** A degraded hybrid-storage condition (for example a pre-migration fallback
   *  to the old localStorage library). Rendered separately from legacy
   *  migration warnings so the cards remain usable and clearly explained. */
  storageWarning?: LibraryWarning;
  /** `saved_label*` records that could not be parsed. They are left in storage
   *  untouched and are never written into an export, but an all-label export
   *  must report them instead of presenting a partial file as the whole library. */
  unreadable?: number;
};

export type SaveLabelsResult = {
  zodErrors: z.ZodError[];
  otherErrors: unknown[];
};

export type DefaultTemplateLoadResult =
  | { status: "missing" }
  | { status: "ok"; template: ExportedLabelTemplate; raw: string }
  | { status: "invalid"; error: unknown; raw: string }
  | { status: "unreadable"; error: unknown };

export type DefaultTemplateWriteResult =
  | { status: "written"; raw: string | null; coordinated: boolean }
  | { status: "conflict"; raw: string | null }
  | { status: "unreadable"; error: unknown }
  | { status: "error"; error: unknown; coordinated: boolean };

/** Same-origin lock shared by every editor tab that migrates/reads the explicit library. */
export const LABEL_LIBRARY_LOCK = "labeldesk-label-library";

export class LocalStoragePersistence {
  private static readonly EDITOR_SESSION_KEY = "editor_session_v1";

  private static timestamp(): number {
    return Math.floor(Date.now() / 1000);
  }

  /** Hybrid mode is entered whenever IndexedDB is available or a completed
   *  migration marker exists. Environments without either API keep the
   *  original synchronous localStorage path so existing callers and tests are
   *  unaffected. */
  private static usesHybridPath(): boolean {
    return requiresHybridStorage();
  }

  private static hybridWarningFromState(
    state: HybridStorageState,
  ): LibraryWarning | undefined {
    if (state.mode !== "legacy" || !state.warning) return undefined;
    const warning: HybridStorageWarning = state.warning;
    switch (warning.code) {
      case "indexeddb-unavailable":
        return { code: "hybrid-indexeddb-unavailable" };
      case "indexeddb-blocked":
        return { code: "hybrid-indexeddb-blocked", detail: warning.detail };
      case "indexeddb-open-failed":
        return { code: "hybrid-indexeddb-open-failed", detail: warning.detail };
      case "migration-coordination-unavailable":
        return { code: "hybrid-migration-coordination-unavailable" };
      case "migration-read-failed":
        return { code: "hybrid-migration-read-failed", detail: warning.detail };
      case "migration-write-failed":
        return { code: "hybrid-migration-write-failed", detail: warning.detail };
      case "migration-verify-failed":
        return { code: "hybrid-migration-verify-failed", detail: warning.detail };
      case "migration-marker-failed":
        return { code: "hybrid-migration-marker-failed", detail: warning.detail };
    }
  }

  private static hybridStorageWarning(): LibraryWarning | undefined {
    return this.hybridWarningFromState(getHybridStorageState());
  }

  static storageWarning(): LibraryWarning | null {
    return this.hybridStorageWarning() ?? null;
  }

  static storageUnavailableDetail(): string | null {
    const state = getHybridStorageState();
    return state.mode === "unavailable" ? state.detail : null;
  }

  private static unavailableError(state: Extract<HybridStorageState, { mode: "unavailable" }>): Error {
    return state.error;
  }

  private static async readAuthority(): Promise<HybridStorageState> {
    let state = await ensureHybridStorage();
    if (
      (state.mode === "legacy" || state.mode === "unavailable") &&
      hasHybridStorageMarker()
    ) {
      state = await ensureHybridStorage(true);
    }
    return state;
  }

  private static async writeAuthority(): Promise<HybridStorageState> {
    let state = await ensureHybridStorage();
    if (
      (state.mode === "legacy" || state.mode === "unavailable") &&
      hasHybridStorageMarker()
    ) {
      state = await ensureHybridStorage(true);
    }
    return state;
  }

  private static notifyRecordChange(key: string): void {
    if (key.startsWith("saved_label")) notifyHybridChange("labels");
    else if (key === "default_template" || key === "user_fonts" || key === "user_icons") {
      notifyHybridChange(key);
    }
  }

  private static async readRecordRaw(key: string): Promise<string | null> {
    const state = await this.readAuthority();
    if (state.mode === "indexeddb") return hybridGetRecord(key);
    if (state.mode === "unavailable") throw this.unavailableError(state);
    return localStorage.getItem(key);
  }

  private static async writeRecordRaw(key: string, raw: string): Promise<void> {
    const state = await this.writeAuthority();
    if (state.mode === "indexeddb") {
      await hybridPutRecord(key, raw);
      this.notifyRecordChange(key);
      return;
    }
    if (state.mode === "unavailable") throw this.unavailableError(state);
    if (hasHybridStorageMarker()) throw new Error("storage authority changed; retry the operation");
    localStorage.setItem(key, raw);
  }

  private static async deleteRecordRaw(key: string): Promise<void> {
    const state = await this.writeAuthority();
    if (state.mode === "indexeddb") {
      await hybridDeleteRecord(key);
      this.notifyRecordChange(key);
      return;
    }
    if (state.mode === "unavailable") throw this.unavailableError(state);
    if (hasHybridStorageMarker()) throw new Error("storage authority changed; retry the operation");
    localStorage.removeItem(key);
  }

  /** Result in kilobytes */
  static usedSpace(): number;
  static usedSpace(): number | Promise<number> {
    if (!this.usesHybridPath()) {
      let total = 0;
      Object.keys(localStorage).forEach((key) => {
        const value = localStorage.getItem(key);
        if (value === null) return;
        total += (value.length + key.length) * 2;
      });
      return Math.floor(total / 1024);
    }
    return (async () => {
      const state = await this.readAuthority();
      if (state.mode === "unavailable") throw this.unavailableError(state);
      let total = 0;
      if (state.mode === "legacy") {
        Object.keys(localStorage).forEach((key) => {
          const value = localStorage.getItem(key);
          if (value === null) return;
          total += (value.length + key.length) * 2;
        });
      } else {
        // Count lightweight preferences plus the authoritative IndexedDB
        // records. The untouched pre-migration localStorage copy is a recovery
        // copy, not active data, so it is not double-counted.
        Object.keys(localStorage).forEach((key) => {
          if (isHybridManagedKey(key)) return;
          const value = localStorage.getItem(key);
          if (value === null) return;
          total += (value.length + key.length) * 2;
        });
        total += await hybridEstimateUsageBytes();
      }
      return Math.floor(total / 1024);
    })();
  }

  static saveObject(key: string, data: any) {
    if (data === null || data === undefined) {
      localStorage.removeItem(key);
      return;
    }
    localStorage.setItem(key, JSON.stringify(data));
  }
  static loadObject(key: string): any {
    const data = localStorage.getItem(key);
    if (data !== null) {
      try {
        return JSON.parse(data);
      } catch (e) {
        console.log(e);
      }
    }
    return null;
  }

  /**
   * @throws {z.ZodError}
   */
  static loadAndValidateObject<T>(key: string, schema: z.ZodType<T>) {
    const data = this.loadObject(key);

    if (data === null) {
      return null;
    }

    return schema.parse(data);
  }

  static validateAndSaveObject<T>(
    key: string,
    data: any,
    schema: z.ZodType<T>,
  ): void {
    if (data === null || data === undefined) {
      this.saveObject(key, data);
      return;
    }

    const obj = schema.parse(data);
    this.saveObject(key, obj);
  }

  /**
   * @throws {z.ZodError}
   */
  static loadLastLabelProps(): LabelProps | null {
    const raw = localStorage.getItem("last_label_props");
    return raw === null ? null : LabelPropsSchema.parse(JSON.parse(raw));
  }

  /**
   * @throws {z.ZodError}
   */
  static saveLastLabelProps(labelData: LabelProps) {
    this.validateAndSaveObject("last_label_props", labelData, LabelPropsSchema);
  }

  static createUidForLabel(label: ExportedLabelTemplate): string {
    const basename = `saved_label_${label.timestamp}`;
    let counter = 0;
    const randomPart = () => {
      try {
        if (typeof globalThis.crypto?.randomUUID === "function") {
          return globalThis.crypto.randomUUID();
        }
      } catch {
        // Fall through to a time/random suffix when crypto is unavailable.
      }
      return `${Date.now().toString(36)}${Math.random().toString(36).slice(2)}`;
    };

    while (true) {
      const key = `${basename}_${counter}_${randomPart()}`;
      if (!(key in localStorage)) return key;
      counter++;
    }
  }

  private static validateLabelsForSave(labels: ExportedLabelTemplate[]): {
    validated: ExportedLabelTemplate[];
    zodErrors: z.ZodError[];
  } {
    const zodErrors: z.ZodError[] = [];
    const validated: ExportedLabelTemplate[] = [];
    for (const label of labels) {
      try {
        if (label.timestamp === undefined) {
          label.timestamp = this.timestamp();
        }
        validated.push(StoredLabelTemplateSchema.parse(label));
      } catch (e) {
        if (e instanceof z.ZodError) zodErrors.push(e);
        else throw e;
      }
    }
    return { validated, zodErrors };
  }

  private static newUidForLabel(
    label: ExportedLabelTemplate,
    taken: Set<string>,
  ): string {
    const basename = `saved_label_${label.timestamp}`;
    let counter = 0;
    const randomPart = () => {
      try {
        if (typeof globalThis.crypto?.randomUUID === "function") {
          return globalThis.crypto.randomUUID();
        }
      } catch {
        // Fall through to a time/random suffix when crypto is unavailable.
      }
      return `${Date.now().toString(36)}${Math.random().toString(36).slice(2)}`;
    };
    while (true) {
      const key = `${basename}_${counter}_${randomPart()}`;
      if (!taken.has(key)) {
        taken.add(key);
        return key;
      }
      counter++;
    }
  }

  private static saveLabelsLegacy(
    labels: ExportedLabelTemplate[],
    receipt?: SaveReceipt,
  ): SaveLabelsResult {
    const zodErrors: z.ZodError[] = [];
    // Keep the native exception intact: a DOMException's name and code are
    // needed to explain a full browser storage without matching its text.
    const otherErrors: unknown[] = [];
    const recordError = (e: unknown) => {
      if (e instanceof z.ZodError) {
        zodErrors.push(e);
      } else {
        otherErrors.push(e);
      }
    };

    // Validate everything before touching storage so a rejected label never
    // costs the user their existing library.
    const validated: ExportedLabelTemplate[] = [];
    for (const label of labels) {
      try {
        if (label.timestamp === undefined) {
          label.timestamp = this.timestamp();
        }
        validated.push(StoredLabelTemplateSchema.parse(label));
      } catch (e) {
        recordError(e);
      }
    }
    if (zodErrors.length > 0 || otherErrors.length > 0) {
      return { zodErrors, otherErrors };
    }

    const written: string[] = [];
    try {
      for (const label of validated) {
        const key = this.createUidForLabel(label);
        const raw = JSON.stringify(label);
        localStorage.setItem(key, raw);
        if (receipt && validated.length === 1) {
          receipt.archive = { id: key, storageRaw: raw, title: label.title, timestamp: label.timestamp };
        }
        written.push(key);
      }
    } catch (e) {
      // Typically a storage quota error: roll back only this call's new keys.
      recordError(e);
      written.forEach((key) => {
        try {
          localStorage.removeItem(key);
        } catch (rollbackError) {
          recordError(rollbackError);
        }
      });
    }
    return { zodErrors, otherErrors };
  }

  /**
   * Append validated labels as new records. Existing records (valid, invalid
   * or unknown) are never deleted or rewritten. Returns per-batch errors;
   * when storage rejects a write, only the records written by this call are
   * rolled back. In hybrid mode the whole batch is one IndexedDB transaction
   * and the result is reported only after it commits.
   */
  static saveLabels(labels: ExportedLabelTemplate[], receipt?: SaveReceipt): SaveLabelsResult;
  static saveLabels(
    labels: ExportedLabelTemplate[],
    receipt?: SaveReceipt,
  ): SaveLabelsResult | Promise<SaveLabelsResult> {
    if (!this.usesHybridPath()) return this.saveLabelsLegacy(labels, receipt);
    return (async (): Promise<SaveLabelsResult> => {
      const zodErrors: z.ZodError[] = [];
      const otherErrors: unknown[] = [];
      const recordError = (e: unknown) => {
        if (e instanceof z.ZodError) zodErrors.push(e);
        else otherErrors.push(e);
      };
      let validated: ExportedLabelTemplate[];
      try {
        const result = this.validateLabelsForSave(labels);
        validated = result.validated;
        zodErrors.push(...result.zodErrors);
      } catch (e) {
        recordError(e);
        return { zodErrors, otherErrors };
      }
      if (zodErrors.length > 0) return { zodErrors, otherErrors };

      try {
        const state = await this.writeAuthority();
        if (state.mode === "unavailable") {
          otherErrors.push(this.unavailableError(state));
          return { zodErrors, otherErrors };
        }
        if (state.mode === "legacy") {
          if (hasHybridStorageMarker()) {
            throw new Error("storage authority changed; retry the operation");
          }
          return this.saveLabelsLegacy(labels, receipt);
        }
        let planned: Array<{ key: string; raw: string; label: ExportedLabelTemplate }> = [];
        await hybridAddRecords((existingKeys) => {
          planned = validated.map(label => {
            const key = this.newUidForLabel(label, existingKeys);
            return { key, raw: JSON.stringify(label), label };
          });
          return planned.map(({ key, raw }) => ({ key, raw }));
        });
        if (receipt && validated.length === 1 && planned.length === 1) {
          const [{ key, raw, label }] = planned;
          receipt.archive = {
            id: key,
            storageRaw: raw,
            title: label.title,
            timestamp: label.timestamp,
          };
        }
        notifyHybridChange("labels");
      } catch (e) {
        recordError(e);
      }
      return { zodErrors, otherErrors };
    })();
  }

  /**
   * Replace exactly the record a library card was rendered from. The caller
   * supplies both the storage id and the complete raw value, so a card that
   * became stale through another tab never overwrites a newer record and no
   * lookup by array index or employee title is involved.
   *
   * The check and write run under the same same-origin lock as library reads
   * and migration. For a migrated target the marker binding is moved to the
   * new bytes in the same critical section; otherwise the next read would see
   * a different record and copy the old source again. If the marker cannot be
   * written, the previous bytes are restored so the old archive and binding
   * stay consistent. A storage rejection leaves the previous bytes in place.
   */
  static async replaceLabel(
    id: string,
    expectedStorageRaw: string,
    label: ExportedLabelTemplate,
    receipt?: SaveReceipt,
  ): Promise<LabelReplaceResult> {
    if (!id.startsWith("saved_label")) return { status: "changed" };
    await ensureHybridStorage();
    const candidate = { ...label };
    if (candidate.timestamp === undefined) candidate.timestamp = this.timestamp();
    const parsed = StoredLabelTemplateSchema.parse(candidate);
    const nextRaw = JSON.stringify(parsed);
    const write = async (): Promise<LabelReplaceResult> => {
      const result = await this.writeReplacement(id, expectedStorageRaw, nextRaw);
      if (receipt && result.status === "replaced") {
        receipt.archive = { id, storageRaw: nextRaw, title: parsed.title, timestamp: parsed.timestamp };
      }
      return result;
    };

    const locks = typeof navigator !== "undefined" ? navigator.locks : undefined;
    if (!locks || typeof locks.request !== "function") {
      if (this.isMigrationTargetId(id)) {
        throw new LibraryProblemError(
          "Cross-tab coordination is unavailable; a migrated label was not replaced. Existing data was preserved.",
          { code: "replace-coordination-unavailable" },
        );
      }
      return write();
    }

    let result: LabelReplaceResult | undefined;
    try {
      await locks.request(LABEL_LIBRARY_LOCK, { mode: "exclusive" }, async () => {
        result = await write();
      });
    } catch (error) {
      if (error instanceof LibraryProblemError) throw error;
      const detail = libraryProblemDetail(error);
      throw new LibraryProblemError(
        `Cross-tab coordination failed; the saved label was not replaced. Existing data was preserved: ${detail}`,
        { code: "replace-coordination-unavailable", detail },
        { cause: error },
      );
    }
    if (result === undefined) {
      throw new LibraryProblemError(
        "Cross-tab coordination did not run; the saved label was not replaced. Existing data was preserved.",
        { code: "replace-coordination-unavailable" },
      );
    }
    return result;
  }

  private static replacementProblem(
    message: string,
    error: unknown,
    code: "replace-quota-exceeded" | "replace-failed",
  ): LibraryProblemError {
    const detail = libraryProblemDetail(error);
    return new LibraryProblemError(
      `${message}: ${detail}`,
      { code, detail },
      { cause: error },
    );
  }

  private static async restoreReplacement(id: string, previousRaw: string): Promise<boolean> {
    try {
      const state = await this.readAuthority();
      if (state.mode === "indexeddb") {
        await hybridPutRecord(id, previousRaw);
        return (await hybridGetRecord(id)) === previousRaw;
      }
      if (state.mode === "unavailable") return false;
      if (hasHybridStorageMarker()) return false;
      localStorage.setItem(id, previousRaw);
      return localStorage.getItem(id) === previousRaw;
    } catch {
      return false;
    }
  }

  private static casFailure(
    error: unknown,
  ): { key: string | undefined; cause: unknown; stage: "write" | "verify" } {
    if (error instanceof HybridCasWriteError) {
      return { key: error.key, cause: error.cause, stage: error.stage };
    }
    return { key: undefined, cause: error, stage: "write" };
  }

  private static async writeReplacement(
    id: string,
    expectedStorageRaw: string,
    nextRaw: string,
  ): Promise<LabelReplaceResult> {
    let previousRaw: string | null;
    try {
      previousRaw = await this.readRecordRaw(id);
    } catch (error) {
      throw this.replacementProblem(
        "The saved label could not be read before replacing it",
        error,
        "replace-failed",
      );
    }
    if (previousRaw === null || previousRaw !== expectedStorageRaw) {
      return { status: "changed" };
    }

    let state: HybridStorageState;
    try {
      state = await this.writeAuthority();
    } catch (error) {
      throw this.replacementProblem(
        "The saved label could not be replaced",
        error,
        "replace-failed",
      );
    }
    if (state.mode === "unavailable") {
      throw this.replacementProblem(
        "The saved label could not be replaced",
        this.unavailableError(state),
        "replace-failed",
      );
    }

    let nextState: LegacyMigrationState | undefined;
    let markerBeforeRaw: string | null | undefined;
    if (this.isMigrationTargetId(id)) {
      let marker: Awaited<ReturnType<typeof LocalStoragePersistence.readMigrationContextFor>>;
      try {
        marker = await this.readMigrationContextFor(state.mode);
      } catch (error) {
        throw this.replacementProblem(
          "The saved migration state could not be read",
          error,
          "replace-failed",
        );
      }
      if (!marker.ok) {
        throw new LibraryProblemError(
          `The saved migration state could not be read: ${marker.detail}. The label was not replaced.`,
          { code: "replace-state-unreadable", detail: marker.detail },
        );
      }
      markerBeforeRaw = marker.context.raw;
      const entries = marker.context.state.entries.filter((entry) => entry.targetId === id);
      if (entries.length > 0) {
        if (entries.some((entry) => entry.targetRaw !== nextRaw)) {
          nextState = {
            version: 1,
            entries: marker.context.state.entries.map((entry) =>
              entry.targetId === id ? { ...entry, targetRaw: nextRaw } : entry,
            ),
          };
        }
      } else {
        const binding = this.unregisteredMigrationBinding(
          id,
          previousRaw,
          nextRaw,
          marker.context.state,
        );
        if (binding) nextState = this.upsertMigrationEntry(marker.context.state, binding);
      }
    }

    if (state.mode === "indexeddb") {
      const markerNextRaw = nextState === undefined ? undefined : JSON.stringify(nextState);
      try {
        const applied = await hybridCompareAndApply([
          { key: id, expectedRaw: expectedStorageRaw, nextRaw },
          ...(markerNextRaw === undefined
            ? []
            : [{
                key: LEGACY_MARKER_KEY,
                expectedRaw: markerBeforeRaw ?? null,
                nextRaw: markerNextRaw,
              }]),
        ]);
        if (applied.status === "conflict") {
          if (applied.key === id) return { status: "changed" };
          throw new LibraryProblemError(
            "The saved migration state changed concurrently; the label was not replaced. Existing data was preserved.",
            {
              code: "replace-marker-failed",
              detail: "The saved migration state changed concurrently.",
              rollback: "preserved",
            },
          );
        }
      } catch (error) {
        if (error instanceof LibraryProblemError) throw error;
        const { key, cause, stage } = this.casFailure(error);
        const detail = libraryProblemDetail(cause);
        if (key === LEGACY_MARKER_KEY) {
          throw new LibraryProblemError(
            `The label's migration binding could not be updated: ${detail}. The previous archive and binding were preserved.`,
            { code: "replace-marker-failed", detail, rollback: "preserved" },
            { cause },
          );
        }
        if (stage === "verify") {
          throw new LibraryProblemError(
            "The replacement could not be verified; the previous archive was preserved.",
            { code: "replace-verify-failed", detail, rollback: "preserved" },
            { cause },
          );
        }
        throw this.replacementProblem(
          "The saved label could not be replaced",
          cause,
          isStorageQuotaError(cause) ? "replace-quota-exceeded" : "replace-failed",
        );
      }
      // hybridCompareAndApply verified the archive and binding in the same
      // transaction and resolved only after transaction.complete. Do not open
      // a post-commit read transaction to re-judge a committed replacement.
      notifyHybridChange("labels");
      return { status: "replaced" };
    }

    if (hasHybridStorageMarker()) {
      throw this.replacementProblem(
        "The saved label could not be replaced",
        new Error("storage authority changed; retry the operation"),
        "replace-failed",
      );
    }
    try {
      localStorage.setItem(id, nextRaw);
    } catch (error) {
      throw this.replacementProblem(
        "The saved label could not be replaced",
        error,
        isStorageQuotaError(error) ? "replace-quota-exceeded" : "replace-failed",
      );
    }

    let readback: string | null;
    try {
      readback = await this.readRecordRaw(id);
    } catch {
      readback = null;
    }
    if (readback !== nextRaw) {
      const restored = await this.restoreReplacement(id, previousRaw);
      throw new LibraryProblemError(
        restored
          ? "The replacement could not be verified; the previous archive was restored."
          : "The replacement could not be verified; the previous archive could not be restored.",
        {
          code: "replace-verify-failed",
          detail: "The stored bytes did not match the replacement.",
          rollback: restored ? "restored" : "not-restored",
        },
      );
    }

    if (nextState !== undefined) {
      try {
        this.writeMigrationStateLegacy(nextState);
      } catch (error) {
        const detail = libraryProblemDetail(error);
        if (!(await this.restoreReplacement(id, previousRaw))) {
          throw new LibraryProblemError(
            `The label was replaced but its migration binding could not be updated: ${detail}. The previous archive could not be restored.`,
            { code: "replace-marker-failed", detail, rollback: "not-restored" },
            { cause: error },
          );
        }
        throw new LibraryProblemError(
          `The label's migration binding could not be updated: ${detail}. The previous archive was restored and the current draft was kept.`,
          { code: "replace-marker-failed", detail, rollback: "restored" },
          { cause: error },
        );
      }
    }
    return { status: "replaced" };
  }

  /**
   * An old migration copy can exist without a marker entry (for example after
   * an interrupted identity write). If it still matches the current legacy
   * source and no other binding owns that source, register the replacement as
   * its migrated copy so the same source is not copied again.
   */
  private static unregisteredMigrationBinding(
    id: string,
    previousRaw: string,
    nextRaw: string,
    state: LegacyMigrationState,
  ): LegacyMigrationEntry | undefined {
    let propsRaw: string | null;
    let canvasRaw: string | null;
    try {
      propsRaw = localStorage.getItem(LEGACY_PROPS_KEY);
      canvasRaw = localStorage.getItem(LEGACY_CANVAS_KEY);
    } catch (error) {
      throw this.replacementProblem(
        "The legacy label source could not be read before replacing the migrated copy",
        error,
        "replace-failed",
      );
    }
    if (propsRaw === null || canvasRaw === null) return undefined;
    if (state.entries.some(
      (entry) => entry.sourceProps === propsRaw && entry.sourceCanvas === canvasRaw,
    )) return undefined;

    let label: z.infer<typeof LabelPropsSchema>;
    let canvas: z.infer<typeof FabricJsonSchema>;
    let previous: ExportedLabelTemplate;
    try {
      label = LabelPropsSchema.parse(JSON.parse(propsRaw));
      canvas = FabricJsonSchema.parse(JSON.parse(canvasRaw));
      previous = ExportedLabelTemplateSchema.parse(JSON.parse(previousRaw));
    } catch {
      // Incomplete or invalid legacy data cannot be migrated into a duplicate
      // copy, so replacing this row has no source to strand.
      return undefined;
    }
    if (!this.matchesSource(previous, label, canvas)) return undefined;
    return {
      sourceProps: propsRaw,
      sourceCanvas: canvasRaw,
      state: "migrated",
      targetId: id,
      targetRaw: nextRaw,
    };
  }

  private static isMigrationTargetId(id: string): boolean {
    return id.startsWith("saved_label_migrated_") ||
      id === "saved_label_legacy" ||
      id.startsWith("saved_label_legacy_");
  }

  private static jsonEqual(a: unknown, b: unknown): boolean {
    if (a === b) return true;
    if (Array.isArray(a) || Array.isArray(b)) {
      if (!Array.isArray(a) || !Array.isArray(b) || a.length !== b.length) return false;
      return a.every((value, index) => this.jsonEqual(value, b[index]));
    }
    if (a === null || b === null || typeof a !== "object" || typeof b !== "object") return false;
    const aRecord = a as Record<string, unknown>;
    const bRecord = b as Record<string, unknown>;
    const aKeys = Object.keys(aRecord);
    const bKeys = Object.keys(bRecord);
    if (aKeys.length !== bKeys.length) return false;
    return aKeys.every((key) => key in bRecord && this.jsonEqual(aRecord[key], bRecord[key]));
  }

  private static parseMigrationStateRaw(raw: string | null):
    | { ok: true; state: LegacyMigrationState }
    | { ok: false; detail: string } {
    if (raw === null) return { ok: true, state: { version: 1, entries: [] } };
    try {
      const parsed = JSON.parse(raw) as unknown;
      if (parsed === null || typeof parsed !== "object" || Array.isArray(parsed)) {
        throw new Error("migration state is not an object");
      }
      const record = parsed as Record<string, unknown>;
      if (record.version !== 1 || !Array.isArray(record.entries)) {
        throw new Error("migration state has an unsupported shape");
      }
      const entries = record.entries.map((entry) => {
        if (entry === null || typeof entry !== "object" || Array.isArray(entry)) {
          throw new Error("migration entry is not an object");
        }
        const e = entry as Record<string, unknown>;
        if (
          typeof e.sourceProps !== "string" ||
          typeof e.sourceCanvas !== "string" ||
          typeof e.targetId !== "string" ||
          (e.state !== "pending" && e.state !== "migrated" && e.state !== "deleted") ||
          (e.targetRaw !== undefined && typeof e.targetRaw !== "string")
        ) {
          throw new Error("migration entry is invalid");
        }
        return {
          sourceProps: e.sourceProps,
          sourceCanvas: e.sourceCanvas,
          targetId: e.targetId,
          state: e.state,
          ...(typeof e.targetRaw === "string" ? { targetRaw: e.targetRaw } : {}),
        } satisfies LegacyMigrationEntry;
      });
      return { ok: true, state: { version: 1, entries } };
    } catch (error) {
      return {
        ok: false,
        detail: String(error),
      };
    }
  }

  private static async readMigrationContextFor(
    authority: MigrationAuthority,
  ): Promise<
    | { ok: true; context: MigrationContext }
    | { ok: false; detail: string }
  > {
    const raw = authority === "indexeddb"
      ? await hybridGetRecord(LEGACY_MARKER_KEY)
      : localStorage.getItem(LEGACY_MARKER_KEY);
    const parsed = this.parseMigrationStateRaw(raw);
    if (!parsed.ok) return { ok: false, detail: parsed.detail };
    return {
      ok: true,
      context: { authority, state: parsed.state, raw },
    };
  }

  private static writeMigrationStateLegacy(state: LegacyMigrationState): void {
    localStorage.setItem(LEGACY_MARKER_KEY, JSON.stringify(state));
    const readback = localStorage.getItem(LEGACY_MARKER_KEY);
    if (readback === null) throw new Error("migration state was not found after write");
    const parsed = this.parseMigrationStateRaw(readback);
    if (!parsed.ok) throw new Error(parsed.detail);
    if (!this.jsonEqual(parsed.state, state)) {
      throw new Error("migration state readback did not match the intended state");
    }
  }

  private static async writeMigrationStateFor(
    context: MigrationContext,
    state: LegacyMigrationState,
    verifyRecord?: { key: string; expectedRaw: string | null },
  ): Promise<void> {
    if (context.authority === "legacy") {
      this.writeMigrationStateLegacy(state);
      context.state = state;
      context.raw = JSON.stringify(state);
      return;
    }
    const raw = JSON.stringify(state);
    const applied = await hybridCompareAndApply([
      ...(verifyRecord
        ? [{ key: verifyRecord.key, expectedRaw: verifyRecord.expectedRaw }]
        : []),
      { key: LEGACY_MARKER_KEY, expectedRaw: context.raw, nextRaw: raw },
    ]);
    if (applied.status === "conflict") {
      throw new Error(applied.key === LEGACY_MARKER_KEY
        ? "migration state changed concurrently"
        : `migration target ${applied.key} changed concurrently`);
    }
    const readback = await hybridGetRecord(LEGACY_MARKER_KEY);
    if (readback === null) throw new Error("migration state was not found after write");
    const parsed = this.parseMigrationStateRaw(readback);
    if (!parsed.ok) throw new Error(parsed.detail);
    if (!this.jsonEqual(parsed.state, state)) {
      throw new Error("migration state readback did not match the intended state");
    }
    context.state = state;
    context.raw = raw;
  }

  private static migrationEntry(
    state: LegacyMigrationState,
    sourceProps: string,
    sourceCanvas: string,
  ): LegacyMigrationEntry | undefined {
    return state.entries.find(
      (entry) => entry.sourceProps === sourceProps && entry.sourceCanvas === sourceCanvas,
    );
  }

  private static upsertMigrationEntry(
    state: LegacyMigrationState,
    entry: LegacyMigrationEntry,
  ): LegacyMigrationState {
    const entries = state.entries.some(
      (existing) =>
        existing.sourceProps === entry.sourceProps &&
        existing.sourceCanvas === entry.sourceCanvas,
    )
      ? state.entries.map((existing) =>
          existing.sourceProps === entry.sourceProps &&
          existing.sourceCanvas === entry.sourceCanvas
            ? entry
            : existing,
        )
      : [...state.entries, entry];
    return { version: 1, entries };
  }

  private static async labelRecordKeys(): Promise<string[]> {
    const state = await this.readAuthority();
    if (state.mode === "indexeddb") {
      return (await hybridGetAllRecords())
        .map(([key]) => key)
        .filter(key => key.startsWith("saved_label"))
        .sort();
    }
    if (state.mode === "unavailable") throw this.unavailableError(state);
    return Object.keys(localStorage).filter(key => key.startsWith("saved_label")).sort();
  }

  private static async readTargetRecord(id: string):
    Promise<
      | { status: "ok"; target: ExportedLabelTemplate; raw: string }
      | { status: "missing" }
      | { status: "unreadable"; error: unknown }
      | { status: "invalid"; error: unknown }
    > {
    let raw: string | null;
    try {
      raw = await this.readRecordRaw(id);
    } catch (error) {
      return { status: "unreadable", error };
    }
    if (raw === null) return { status: "missing" };
    try {
      const target = ExportedLabelTemplateSchema.parse(JSON.parse(raw));
      return { status: "ok", target, raw };
    } catch (error) {
      return { status: "invalid", error };
    }
  }

  private static matchesSource(
    target: ExportedLabelTemplate,
    label: z.infer<typeof LabelPropsSchema>,
    canvas: z.infer<typeof FabricJsonSchema>,
  ): boolean {
    return this.jsonEqual(target.label, label) && this.jsonEqual(target.canvas, canvas);
  }

  private static async findMatchingMigrationTarget(
    state: LegacyMigrationState,
    sourceProps: string,
    sourceCanvas: string,
    label: z.infer<typeof LabelPropsSchema>,
    canvas: z.infer<typeof FabricJsonSchema>,
    excludeIds: Set<string> = new Set(),
  ): Promise<
    | { status: "found"; id: string; raw: string }
    | { status: "none" }
    | { status: "unreadable"; error: unknown }
  > {
    for (const key of await this.labelRecordKeys()) {
      if (!this.isMigrationTargetId(key) || excludeIds.has(key)) continue;
      const read = await this.readTargetRecord(key);
      if (read.status === "unreadable") {
        // An already-created copy may be present but unreadable. Do not create
        // a second copy while that possibility cannot be excluded.
        return { status: "unreadable", error: read.error };
      }
      if (read.status !== "ok") continue;
      if (!this.matchesSource(read.target, label, canvas)) continue;
      const boundToAnotherSource = state.entries.some(
        (entry) =>
          entry.targetId === key &&
          (entry.sourceProps !== sourceProps || entry.sourceCanvas !== sourceCanvas),
      );
      if (!boundToAnotherSource) {
        return { status: "found", id: key, raw: read.raw };
      }
    }
    return { status: "none" };
  }

  private static async createMigrationTargetId(): Promise<string> {
    const randomPart = () => {
      try {
        if (typeof globalThis.crypto?.randomUUID === "function") {
          return globalThis.crypto.randomUUID();
        }
      } catch {
        // Fall through.
      }
      return `${Date.now().toString(36)}${Math.random().toString(36).slice(2)}`;
    };
    let id = `saved_label_migrated_${randomPart()}`;
    while ((await this.readRecordRaw(id)) !== null) {
      id = `saved_label_migrated_${randomPart()}`;
    }
    return id;
  }

  private static hasLegacyKeys(): boolean {
    return localStorage.getItem(LEGACY_PROPS_KEY) !== null ||
      localStorage.getItem(LEGACY_CANVAS_KEY) !== null;
  }

  private static async migrationAuthority(): Promise<MigrationAuthority> {
    const state = await this.readAuthority();
    if (state.mode === "unavailable") throw this.unavailableError(state);
    return state.mode;
  }

  private static async completePendingCopy(
    context: MigrationContext,
    entry: LegacyMigrationEntry,
    targetRaw: string,
  ): Promise<LibraryWarning | undefined> {
    try {
      await this.writeMigrationStateFor(
        context,
        this.upsertMigrationEntry(context.state, {
          ...entry,
          state: "migrated",
          targetRaw,
        }),
        context.authority === "indexeddb"
          ? { key: entry.targetId, expectedRaw: targetRaw }
          : undefined,
      );
      return undefined;
    } catch (e) {
      return { code: "completion-marker-failed", detail: String(e) };
    }
  }

  private static async materializePendingCopy(
    context: MigrationContext,
    entry: LegacyMigrationEntry,
    label: z.infer<typeof LabelPropsSchema>,
    canvas: z.infer<typeof FabricJsonSchema>,
  ): Promise<LibraryWarning | undefined> {
    if (entry.targetRaw === undefined) {
      return { code: "pending-claim-unidentified" };
    }

    const read = await this.readTargetRecord(entry.targetId);
    if (read.status === "unreadable") {
      return { code: "pending-copy-unreadable", detail: String(read.error) };
    }
    if (read.status === "invalid") {
      return { code: "pending-copy-invalid" };
    }
    if (read.status === "ok") {
      if (read.raw === entry.targetRaw) {
        return this.completePendingCopy(context, entry, read.raw);
      }
      // The claimed id holds a different complete record (including a same
      // label/canvas row with another title or CSV). Keep it and claim a new id.
      return this.beginMigrationCopy(context, entry.sourceProps, entry.sourceCanvas, label, canvas);
    }

    if (context.authority === "indexeddb") {
      const nextEntry: LegacyMigrationEntry = {
        ...entry,
        state: "migrated",
        targetRaw: entry.targetRaw,
      };
      const nextState = this.upsertMigrationEntry(context.state, nextEntry);
      const nextRaw = JSON.stringify(nextState);
      try {
        const applied = await hybridCompareAndApply([
          { key: entry.targetId, expectedRaw: null, nextRaw: entry.targetRaw },
          { key: LEGACY_MARKER_KEY, expectedRaw: context.raw, nextRaw },
        ]);
        if (applied.status === "conflict") {
          if (applied.key === LEGACY_MARKER_KEY) {
            return {
              code: "completion-marker-failed",
              detail: "migration state changed concurrently",
            };
          }
          return { code: "migration-verify-failed" };
        }
      } catch (e) {
        const { key, cause } = this.casFailure(e);
        if (key === LEGACY_MARKER_KEY) {
          return { code: "completion-marker-failed", detail: String(cause) };
        }
        return { code: "migration-write-failed", detail: String(cause) };
      }
      const readback = await this.readTargetRecord(entry.targetId);
      if (readback.status !== "ok" || readback.raw !== entry.targetRaw) {
        // A later external write won the target id. Put the marker back to its
        // pending claim so reopening preserves that later record and recovers
        // the source under a fresh id.
        try {
          await hybridCompareAndApply([
            { key: LEGACY_MARKER_KEY, expectedRaw: nextRaw, nextRaw: context.raw },
          ]);
        } catch {
          // Keep the concrete verification warning below.
        }
        return { code: "migration-verify-failed" };
      }
      let markerReadback: string | null;
      try {
        markerReadback = await hybridGetRecord(LEGACY_MARKER_KEY);
      } catch {
        markerReadback = null;
      }
      if (markerReadback !== nextRaw) {
        return {
          code: "completion-marker-failed",
          detail: "migration state readback did not match the intended state",
        };
      }
      context.state = nextState;
      context.raw = nextRaw;
      return undefined;
    }

    try {
      await this.writeRecordRaw(entry.targetId, entry.targetRaw);
    } catch (e) {
      return { code: "migration-write-failed", detail: String(e) };
    }

    const readback = await this.readTargetRecord(entry.targetId);
    if (readback.status !== "ok" || readback.raw !== entry.targetRaw) {
      return { code: "migration-verify-failed" };
    }
    return this.completePendingCopy(context, entry, readback.raw);
  }

  private static async beginMigrationCopy(
    context: MigrationContext,
    sourceProps: string,
    sourceCanvas: string,
    label: z.infer<typeof LabelPropsSchema>,
    canvas: z.infer<typeof FabricJsonSchema>,
  ): Promise<LibraryWarning | undefined> {
    const targetId = await this.createMigrationTargetId();
    const item: ExportedLabelTemplate = {
      label,
      canvas,
      timestamp: this.timestamp(),
    };
    let expectedTargetRaw: string;
    try {
      expectedTargetRaw = JSON.stringify(ExportedLabelTemplateSchema.parse(item));
    } catch (e) {
      return { code: "migration-prepare-failed", detail: String(e) };
    }
    const pending: LegacyMigrationEntry = {
      sourceProps,
      sourceCanvas,
      state: "pending",
      targetId,
      targetRaw: expectedTargetRaw,
    };
    const pendingState = this.upsertMigrationEntry(context.state, pending);
    if (context.authority === "indexeddb") {
      const pendingRaw = JSON.stringify(pendingState);
      try {
        const applied = await hybridCompareAndApply([
          { key: targetId, expectedRaw: null, nextRaw: expectedTargetRaw },
          { key: LEGACY_MARKER_KEY, expectedRaw: context.raw, nextRaw: pendingRaw },
        ]);
        if (applied.status === "conflict") {
          if (applied.key === LEGACY_MARKER_KEY) {
            return {
              code: "migration-register-failed",
              detail: "migration state changed concurrently",
            };
          }
          return {
            code: "migration-write-failed",
            detail: `migration target ${applied.key} changed concurrently`,
          };
        }
      } catch (e) {
        const { key, cause } = this.casFailure(e);
        if (key === LEGACY_MARKER_KEY) {
          return { code: "migration-register-failed", detail: String(cause) };
        }
        return { code: "migration-write-failed", detail: String(cause) };
      }
      let markerReadback: string | null;
      try {
        markerReadback = await hybridGetRecord(LEGACY_MARKER_KEY);
      } catch {
        markerReadback = null;
      }
      if (markerReadback !== pendingRaw) {
        return {
          code: "migration-register-failed",
          detail: "migration state readback did not match the intended state",
        };
      }
      const targetReadback = await this.readTargetRecord(targetId);
      if (targetReadback.status !== "ok" || targetReadback.raw !== expectedTargetRaw) {
        context.state = pendingState;
        context.raw = pendingRaw;
        return { code: "migration-verify-failed" };
      }
      context.state = pendingState;
      context.raw = pendingRaw;
    } else {
      try {
        // Claim the target id and its complete expected bytes before writing any
        // copy. A failed completion write leaves a retryable exact claim.
        this.writeMigrationStateLegacy(pendingState);
        context.state = pendingState;
        context.raw = JSON.stringify(pendingState);
      } catch (e) {
        return { code: "migration-register-failed", detail: String(e) };
      }
    }
    return this.materializePendingCopy(context, pending, label, canvas);
  }

  private static async adoptOrBeginMigration(
    context: MigrationContext,
    sourceProps: string,
    sourceCanvas: string,
    label: z.infer<typeof LabelPropsSchema>,
    canvas: z.infer<typeof FabricJsonSchema>,
    excludeIds: Set<string> = new Set(),
  ): Promise<LibraryWarning | undefined> {
    const matching = await this.findMatchingMigrationTarget(
      context.state,
      sourceProps,
      sourceCanvas,
      label,
      canvas,
      excludeIds,
    );
    if (matching.status === "unreadable") {
      return { code: "possible-copy-unreadable", detail: String(matching.error) };
    }
    if (matching.status === "found") {
      try {
        await this.writeMigrationStateFor(
          context,
          this.upsertMigrationEntry(context.state, {
            sourceProps,
            sourceCanvas,
            state: "migrated",
            targetId: matching.id,
            targetRaw: matching.raw,
          }),
          context.authority === "indexeddb"
            ? { key: matching.id, expectedRaw: matching.raw }
            : undefined,
        );
      } catch (e) {
        return { code: "completion-marker-failed", detail: String(e) };
      }
      return undefined;
    }
    return this.beginMigrationCopy(context, sourceProps, sourceCanvas, label, canvas);
  }

  /**
   * Non-destructive legacy migration. The old source raw keys are never
   * deleted or rewritten. A new application-assigned id is verified, and a
   * marker records migrated/deleted state per exact source raw pair.
   */
  private static async migrateLegacyLabel(): Promise<LibraryWarning | undefined> {
    let propsRaw: string | null;
    let canvasRaw: string | null;
    try {
      propsRaw = localStorage.getItem(LEGACY_PROPS_KEY);
      canvasRaw = localStorage.getItem(LEGACY_CANVAS_KEY);
    } catch (e) {
      // A source read failure must not hide readable labels; the caller
      // converts this into a coordination/migration warning.
      throw e;
    }
    if (propsRaw === null && canvasRaw === null) return undefined;
    if (propsRaw === null || canvasRaw === null) {
      return { code: "legacy-keys-incomplete" };
    }

    let label: z.infer<typeof LabelPropsSchema>;
    let canvas: z.infer<typeof FabricJsonSchema>;
    try {
      label = LabelPropsSchema.parse(JSON.parse(propsRaw));
      canvas = FabricJsonSchema.parse(JSON.parse(canvasRaw));
    } catch (e) {
      console.warn("Legacy label data is invalid; preserving old keys.", e);
      return { code: "legacy-data-invalid" };
    }

    const authority = await this.migrationAuthority();
    const marker = await this.readMigrationContextFor(authority);
    if (!marker.ok) {
      return { code: "migration-state-unreadable", detail: marker.detail, attempted: false };
    }
    const context = marker.context;

    const existingEntry = this.migrationEntry(context.state, propsRaw, canvasRaw);
    if (existingEntry !== undefined) {
      if (existingEntry.state === "deleted") return undefined;

      if (existingEntry.state === "pending") {
        if (existingEntry.targetRaw === undefined) {
          return { code: "pending-claim-unidentified" };
        }
        const read = await this.readTargetRecord(existingEntry.targetId);
        if (read.status === "unreadable") {
          return { code: "pending-copy-unreadable", detail: String(read.error) };
        }
        if (read.status === "invalid") {
          return { code: "pending-copy-invalid" };
        }
        if (read.status === "ok") {
          if (read.raw === existingEntry.targetRaw) {
            return this.completePendingCopy(context, existingEntry, read.raw);
          }
          return this.adoptOrBeginMigration(
            context,
            propsRaw,
            canvasRaw,
            label,
            canvas,
            new Set([existingEntry.targetId]),
          );
        }
        return this.materializePendingCopy(context, existingEntry, label, canvas);
      }

      const read = await this.readTargetRecord(existingEntry.targetId);
      if (read.status === "unreadable") {
        return { code: "migrated-copy-unreadable", detail: String(read.error) };
      }
      if (read.status === "invalid") {
        return { code: "migrated-copy-invalid" };
      }
      if (read.status === "ok") {
        const belongsToEntry =
          existingEntry.targetRaw !== undefined
            ? read.raw === existingEntry.targetRaw
            : this.matchesSource(read.target, label, canvas);
        if (belongsToEntry) {
          if (existingEntry.targetRaw === undefined) {
            try {
              await this.writeMigrationStateFor(
                context,
                this.upsertMigrationEntry(context.state, {
                  ...existingEntry,
                  targetRaw: read.raw,
                }),
                context.authority === "indexeddb"
                  ? { key: existingEntry.targetId, expectedRaw: read.raw }
                  : undefined,
              );
            } catch (e) {
              return { code: "migration-identity-failed", detail: String(e) };
            }
          }
          return undefined;
        }
        // The recorded target id now holds a different/replaced row. Reuse a
        // verified unregistered recovery copy if present; otherwise claim a
        // fresh id with a pending marker before writing.
        return this.adoptOrBeginMigration(
          context,
          propsRaw,
          canvasRaw,
          label,
          canvas,
          new Set([existingEntry.targetId]),
        );
      }
      // A confirmed missing target is recoverable through the same
      // adopt-or-claim path.
      return this.adoptOrBeginMigration(
        context,
        propsRaw,
        canvasRaw,
        label,
        canvas,
        new Set([existingEntry.targetId]),
      );
    }

    return this.adoptOrBeginMigration(
      context,
      propsRaw,
      canvasRaw,
      label,
      canvas,
    );
  }

  /**
   * Remove a record under the library coordination lock. Migration targets
   * first record a deleted decision for the exact source raw pair; the old
   * source keys are never modified, so reopening cannot revive the row.
   */
  static async deleteLabel(id: string, expectedStorageRaw: string): Promise<DeleteLabelResult> {
    if (!id.startsWith("saved_label")) return "changed";
    await ensureHybridStorage();
    const locks = typeof navigator !== "undefined" ? navigator.locks : undefined;

    // A compare miss never counts as a deletion. Check for absence only
    // after a rejected transaction, never after a successful commit.
    const missed = async (): Promise<DeleteLabelResult> =>
      (await this.readRecordRaw(id)) === null ? "missing" : "changed";
    const removeRecord = async (mode: "indexeddb" | "legacy"): Promise<DeleteLabelResult> => {
      if (mode === "indexeddb") {
        if (await hybridCompareAndDelete(id, expectedStorageRaw) !== "written") return missed();
        notifyHybridChange("labels");
      } else {
        if (hasHybridStorageMarker()) throw new Error("storage authority changed; retry the operation");
        const raw = localStorage.getItem(id);
        if (raw !== expectedStorageRaw) return raw === null ? "missing" : "changed";
        localStorage.removeItem(id);
      }
      return "deleted";
    };

    if (!locks || typeof locks.request !== "function") {
      if (this.isMigrationTargetId(id)) {
        throw new LibraryProblemError(
          "Cross-tab coordination is unavailable; a migrated label was not deleted. Existing data was preserved.",
          { code: "delete-coordination-unavailable" },
        );
      }
      const state = await this.writeAuthority();
      if (state.mode === "unavailable") throw this.unavailableError(state);
      return removeRecord(state.mode);
    }

    return locks.request(LABEL_LIBRARY_LOCK, { mode: "exclusive" }, async (): Promise<DeleteLabelResult> => {
      const raw = await this.readRecordRaw(id);
      if (raw !== expectedStorageRaw) return raw === null ? "missing" : "changed";

      const migrationTarget = this.isMigrationTargetId(id);
      const state = await this.writeAuthority();
      if (state.mode === "unavailable") throw this.unavailableError(state);
      const marker = await this.readMigrationContextFor(state.mode);
      if (!marker.ok) {
        if (migrationTarget) {
          throw new LibraryProblemError(
            `${marker.detail} The migrated label was not deleted.`,
            { code: "delete-state-unreadable", detail: marker.detail },
          );
        }
        return removeRecord(state.mode);
      }
      const context = marker.context;

      const targetEntries = context.state.entries.filter((candidate) => candidate.targetId === id);
      let deletedSource: LegacyMigrationEntry | undefined;

      const parseTarget = (): ExportedLabelTemplate | null => {
        try {
          return ExportedLabelTemplateSchema.parse(JSON.parse(raw));
        } catch {
          return null;
        }
      };

      if (targetEntries.length === 0 && migrationTarget) {
        // Migration targets created by this version always have a pending or
        // completed marker. A legacy unregistered row is removable alone only
        // when no deletion decision is needed: either the current source has a
        // different binding, or the row demonstrably belongs to no current
        // source. A row matching an unbound current source is ambiguous.
        const target = parseTarget();
        const propsRaw = localStorage.getItem(LEGACY_PROPS_KEY);
        const canvasRaw = localStorage.getItem(LEGACY_CANVAS_KEY);
        if (propsRaw !== null || canvasRaw !== null) {
          if (target === null || propsRaw === null || canvasRaw === null) {
            throw new LibraryProblemError(
              "This migrated label has no reliable source binding; it was not deleted. Existing data was preserved.",
              { code: "delete-binding-missing" },
            );
          }
          let label: z.infer<typeof LabelPropsSchema> | undefined;
          let canvas: z.infer<typeof FabricJsonSchema> | undefined;
          try {
            label = LabelPropsSchema.parse(JSON.parse(propsRaw));
            canvas = FabricJsonSchema.parse(JSON.parse(canvasRaw));
          } catch {
            label = undefined;
            canvas = undefined;
          }
          if (label === undefined || canvas === undefined) {
            throw new LibraryProblemError(
              "This migrated label has no reliable source binding; it was not deleted. Existing data was preserved.",
              { code: "delete-binding-missing" },
            );
          }
          if (this.matchesSource(target, label, canvas)) {
            const hasOtherBinding = context.state.entries.some(
              (entry) =>
                entry.sourceProps === propsRaw && entry.sourceCanvas === canvasRaw,
            );
            if (!hasOtherBinding) {
              throw new LibraryProblemError(
                "This migrated label has no reliable source binding; it was not deleted. Existing data was preserved.",
                { code: "delete-binding-missing" },
              );
            }
          }
          // A different target, or a source already bound elsewhere, can be
          // removed alone without recording any source version as deleted.
        }
      } else if (targetEntries.length === 1) {
        const [entry] = targetEntries;
        let belongs = false;
        if (entry.targetRaw !== undefined) {
          belongs = raw === entry.targetRaw;
        } else if (entry.state === "pending") {
          throw new LibraryProblemError(
            "This historical pending label has no complete copy identity; it was not deleted. Existing data was preserved.",
            { code: "delete-pending-unidentified" },
          );
        } else {
          const target = parseTarget();
          if (target !== null) {
            try {
              const label = LabelPropsSchema.parse(JSON.parse(entry.sourceProps));
              const canvas = FabricJsonSchema.parse(JSON.parse(entry.sourceCanvas));
              belongs = this.matchesSource(target, label, canvas);
            } catch {
              belongs = false;
            }
          }
        }
        if (belongs) {
          deletedSource = { ...entry, state: "deleted", targetId: id, targetRaw: raw };
        }
        // If the target no longer belongs to the marker, remove only this row.
        // The source binding stays migrated and can recover a fresh copy.
      }
      // Several historical entries sharing one target are ambiguous. Remove
      // only the row; do not record any source as deleted by the user.

      if (deletedSource !== undefined) {
        const nextState = this.upsertMigrationEntry(context.state, deletedSource);
        if (state.mode === "indexeddb") {
          const nextRaw = JSON.stringify(nextState);
          let applied: Awaited<ReturnType<typeof hybridCompareAndApply>>;
          try {
            applied = await hybridCompareAndApply([
              { key: id, expectedRaw: expectedStorageRaw, nextRaw: null },
              { key: LEGACY_MARKER_KEY, expectedRaw: context.raw, nextRaw },
            ]);
          } catch (error) {
            const { cause } = this.casFailure(error);
            throw cause instanceof Error ? cause : error;
          }
          if (applied.status === "conflict") {
            if (applied.key === id) return missed();
            throw new Error("migration state changed concurrently; the label was not deleted.");
          }
          notifyHybridChange("labels");
          return "deleted";
        }
        // Persist the deletion decision before removing the visible record.
        this.writeMigrationStateLegacy(nextState);
      }

      return removeRecord(state.mode);
    });
  }

  private static readLabelRecordsLegacy(
    migrationWarnings: LibraryWarning[] = [],
  ): LabelLibraryLoad {
    const items: LoadedLabelTemplate[] = [];

    let invalidSizeCount = 0;
    let unreadableCount = 0;
    Object.keys(localStorage)
      .sort()
      .forEach((key) => {
        if (key.startsWith("saved_label")) {
          try {
            const raw = localStorage.getItem(key);
            if (raw === null) return;
            const item = ExportedLabelTemplateSchema.parse(JSON.parse(raw));
            items.push({
              ...item,
              id: key,
              storageRaw: raw,
            });
          } catch (e) {
            unreadableCount += 1;
            if (e instanceof z.ZodError && e.issues.some(issue =>
              issue.path[0] === "label" && issue.path[1] === "size"
            )) invalidSizeCount++;
            console.error(e);
          }
        }
      });

    if (invalidSizeCount) {
      migrationWarnings.push({ code: "unsupported-raster-size", count: invalidSizeCount });
    }
    return {
      labels: items,
      ...(migrationWarnings.length ? { migrationWarnings } : {}),
      ...(unreadableCount > 0 ? { unreadable: unreadableCount } : {}),
    };
  }

  private static async readLabelRecordsHybrid(
    state: Extract<HybridStorageState, { mode: "indexeddb" }>,
    migrationWarnings: LibraryWarning[] = [],
  ): Promise<LabelLibraryLoad> {
    const items: LoadedLabelTemplate[] = [];
    let invalidSizeCount = 0;
    let unreadableCount = 0;
    const records = (await hybridGetAllRecords())
      .filter(([key]) => key.startsWith("saved_label"))
      .sort(([a], [b]) => a.localeCompare(b));
    for (const [key, raw] of records) {
      try {
        const item = ExportedLabelTemplateSchema.parse(JSON.parse(raw));
        items.push({ ...item, id: key, storageRaw: raw });
      } catch (e) {
        unreadableCount += 1;
        if (e instanceof z.ZodError && e.issues.some(issue =>
          issue.path[0] === "label" && issue.path[1] === "size"
        )) invalidSizeCount++;
        console.error(e);
      }
    }
    if (invalidSizeCount) {
      migrationWarnings.push({ code: "unsupported-raster-size", count: invalidSizeCount });
    }
    return {
      labels: items,
      ...(migrationWarnings.length ? { migrationWarnings } : {}),
      ...(unreadableCount > 0 ? { unreadable: unreadableCount } : {}),
      ...(this.hybridWarningFromState(state)
        ? { storageWarning: this.hybridWarningFromState(state) }
        : {}),
    };
  }

  private static async readLabelsWithState(
    state: HybridStorageState,
    warnings: LibraryWarning[] = [],
  ): Promise<LabelLibraryLoad> {
    if (state.mode === "unavailable") throw this.unavailableError(state);
    if (state.mode === "indexeddb") {
      return this.readLabelRecordsHybrid(state, warnings);
    }
    const warning = this.hybridWarningFromState(state);
    const result = this.readLabelRecordsLegacy(warnings);
    return warning ? { ...result, storageWarning: warning } : result;
  }

  /** Read existing records without migrating legacy keys. */
  static loadLabels(): LoadedLabelTemplate[];
  static loadLabels(): LoadedLabelTemplate[] | Promise<LoadedLabelTemplate[]> {
    if (!this.usesHybridPath()) return this.readLabelRecordsLegacy().labels;
    return (async () => {
      const state = await this.readAuthority();
      return (await this.readLabelsWithState(state)).labels;
    })();
  }

  /**
   * Read the exact archive a library card was rendered from. A record changed
   * or removed in another tab is not downloaded under the old card; parse with
   * the export schema so the storage-assigned id and other internal fields are
   * left out of the downloaded file.
   */
  static loadLabelForBackup(
    id: string,
    expectedStorageRaw: string,
  ): ExportedLabelTemplate | null;
  static loadLabelForBackup(
    id: string,
    expectedStorageRaw: string,
  ): ExportedLabelTemplate | null | Promise<ExportedLabelTemplate | null> {
    if (!id.startsWith("saved_label")) return null;
    if (!this.usesHybridPath()) {
      const raw = localStorage.getItem(id);
      if (raw === null || raw !== expectedStorageRaw) return null;
      return StoredLabelTemplateSchema.parse(JSON.parse(raw));
    }
    return (async () => {
      const raw = await this.readRecordRaw(id);
      if (raw === null || raw !== expectedStorageRaw) return null;
      return StoredLabelTemplateSchema.parse(JSON.parse(raw));
    })();
  }

  static async labelRecordStatus(id: string, expectedStorageRaw: string): Promise<"current" | "changed" | "missing"> {
    if (!id.startsWith("saved_label")) return "changed";
    const raw = this.usesHybridPath() ? await this.readRecordRaw(id) : localStorage.getItem(id);
    return raw === null ? "missing" : raw === expectedStorageRaw ? "current" : "changed";
  }

  static async labelRecordMatches(id: string, expectedStorageRaw: string): Promise<boolean> {
    return (await this.labelRecordStatus(id, expectedStorageRaw)) === "current";
  }

  /**
   * Serialize migration and the resulting read across same-origin application
   * tabs. Without coordination no migration is attempted and a warning is
   * returned; old source and existing rows remain.
   */
  static async loadLabelsCoordinated(): Promise<LabelLibraryLoad> {
    const initial = await retryHybridStorage();
    if (initial.mode === "unavailable") {
      throw new LibraryProblemError(
        `Could not read the saved labels: ${initial.detail}`,
        { code: "hybrid-storage-unavailable", detail: initial.detail },
        { cause: initial.error },
      );
    }
    const locks = typeof navigator !== "undefined" ? navigator.locks : undefined;
    if (!locks || typeof locks.request !== "function") {
      let pending = true;
      try {
        pending = this.hasLegacyKeys();
      } catch {
        pending = true;
      }
      try {
        return await this.readLabelsWithState(
          initial,
          pending ? [{ code: "coordination-unavailable" }] : [],
        );
      } catch (readError) {
        const detail = libraryProblemDetail(readError);
        throw new LibraryProblemError(
          `Could not read the saved labels: ${detail}`,
          { code: "hybrid-storage-unavailable", detail },
          { cause: readError },
        );
      }
    }

    let result: LabelLibraryLoad | undefined;
    try {
      await locks.request(LABEL_LIBRARY_LOCK, { mode: "exclusive" }, async () => {
        const warning = await this.migrateLegacyLabel();
        const state = hasHybridStorageMarker() && initial.mode !== "indexeddb"
          ? await ensureHybridStorage(true)
          : await ensureHybridStorage();
        result = await this.readLabelsWithState(state, warning ? [warning] : []);
      });
    } catch (error) {
      // Always read the library independently of the failed legacy keys so a
      // single unreadable old key cannot hide readable labels.
      let pending = true;
      try {
        pending = this.hasLegacyKeys();
      } catch {
        pending = true;
      }
      const state = initial.mode === "legacy" && hasHybridStorageMarker()
        ? await ensureHybridStorage(true)
        : await ensureHybridStorage();
      try {
        return await this.readLabelsWithState(
          state,
          pending
            ? [{ code: "coordination-failed", detail: String(error) }]
            : [],
        );
      } catch (readError) {
        if (state.mode === "unavailable") throw readError;
        const detail = libraryProblemDetail(readError);
        throw new LibraryProblemError(
          `Could not read the saved labels: ${detail}`,
          { code: "hybrid-storage-unavailable", detail },
          { cause: readError },
        );
      }
    }

    try {
      return result ?? await this.readLabelsWithState(initial);
    } catch (readError) {
      const detail = libraryProblemDetail(readError);
      throw new LibraryProblemError(
        `Could not read the saved labels: ${detail}`,
        { code: "hybrid-storage-unavailable", detail },
        { cause: readError },
      );
    }
  }

  static saveEditorSession(session: EditorSession | null): void {
    this.validateAndSaveObject(
      this.EDITOR_SESSION_KEY,
      session,
      EditorSessionSchema,
    );
  }

  static loadEditorSession(): EditorSession | null {
    return this.loadAndValidateObject(
      this.EDITOR_SESSION_KEY,
      EditorSessionSchema,
    );
  }

  static clearEditorSession(): void {
    localStorage.removeItem(this.EDITOR_SESSION_KEY);
  }

  /**
   * @throws {z.ZodError}
   */
  static savePreviewProps(props: PreviewProps & Record<string, unknown>) {
    // Validate known fields strictly, then restore every original field that
    // validation does not own, including extensions nested in known objects.
    // The caller must have changed only its target field.
    const validated = PreviewPropsSchema.parse(props);
    this.saveObject(
      "saved_preview_props",
      mergePreservingUnknown(props, validated),
    );
  }

  /** Raw text so malformed preview preferences are not treated as missing. */
  static readPreviewPropsText(): string | null {
    return localStorage.getItem("saved_preview_props");
  }

  /**
   * @throws {z.ZodError}
   */
  static loadSavedPreviewProps(): PreviewProps | null {
    return this.loadAndValidateObject(
      "saved_preview_props",
      PreviewPropsSchema,
    );
  }

  /**
   * @throws {z.ZodError}
   */
  static saveLabelPresets(presets: LabelPreset[]) {
    this.validateAndSaveObject(
      "label_presets",
      presets,
      z.array(LabelPresetSchema),
    );
  }

  /**
   * @throws {z.ZodError}
   */
  static loadLabelPresets(): LabelPreset[] | null {
    const presets = this.loadAndValidateObject(
      "label_presets",
      z.array(LabelPresetSchema),
    );
    return presets === null || presets.length === 0 ? null : presets;
  }

  /** Raw text so corrupt JSON can be reported instead of looking empty. */
  static readLabelPresetText(): string | null {
    return localStorage.getItem("label_presets");
  }

  /** Write raw records while preserving invalid legacy entries. */
  static saveLabelPresetRecords(records: unknown[]): void {
    this.saveObject("label_presets", records);
  }

  static loadLastConnectionType(): ConnectionType | null {
    const value = localStorage.getItem("connection_type");
    if (value === null || !["bluetooth", "serial", "capacitor-ble"].includes(value)) {
      return null;
    }
    return value as ConnectionType;
  }

  static saveLastConnectionType(value: ConnectionType) {
    localStorage.setItem("connection_type", value);
  }

  /**
   * @throws {z.ZodError}
   */
  static saveAutomation(value?: AutomationProps) {
    this.validateAndSaveObject("automation", value, AutomationPropsSchema);
  }

  /**
   * @throws {z.ZodError}
   */
  static loadAutomation(): AutomationProps | null {
    return this.loadAndValidateObject("automation", AutomationPropsSchema);
  }

  /**
   * @throws {z.ZodError}
   */
  static saveDefaultTemplate(value?: ExportedLabelTemplate): void;
  static saveDefaultTemplate(
    value?: ExportedLabelTemplate,
  ): void | Promise<void> {
    if (!this.usesHybridPath()) {
      this.validateAndSaveObject(
        "default_template",
        value,
        StoredLabelTemplateSchema,
      );
      return;
    }
    return (async () => {
      if (value === null || value === undefined) {
        const state = await this.writeAuthority();
        if (state.mode === "unavailable") throw this.unavailableError(state);
        if (state.mode === "indexeddb") {
          await hybridDeleteRecord("default_template");
          notifyHybridChange("default_template");
          return;
        }
        if (hasHybridStorageMarker()) throw new Error("storage authority changed; retry the operation");
        localStorage.removeItem("default_template");
        return;
      }
      const validated = StoredLabelTemplateSchema.parse(value);
      const raw = JSON.stringify(validated);
      const state = await this.writeAuthority();
      if (state.mode === "unavailable") throw this.unavailableError(state);
      if (state.mode === "indexeddb") {
        await hybridPutRecord("default_template", raw);
        notifyHybridChange("default_template");
        return;
      }
      if (hasHybridStorageMarker()) throw new Error("storage authority changed; retry the operation");
      localStorage.setItem("default_template", raw);
    })();
  }

  private static labelLibraryLockAvailable(): boolean {
    return (
      typeof navigator !== "undefined" &&
      typeof navigator.locks?.request === "function"
    );
  }

  private static async withLabelLibraryLock<T>(
    operation: () => T | Promise<T>,
  ): Promise<T> {
    if (!this.labelLibraryLockAvailable()) return operation();
    return navigator.locks.request(
      LABEL_LIBRARY_LOCK,
      { mode: "exclusive" },
      operation,
    );
  }

  /**
   * Compare-and-write the default template under the same-origin library lock.
   * expectedRaw is the exact record the user confirmed; null means the key was
   * absent. Without Web Locks this is a best-effort immediate compare/write.
   */
  static async setDefaultTemplateCoordinated(
    value: ExportedLabelTemplate,
    expectedRaw: string | null,
  ): Promise<DefaultTemplateWriteResult> {
    const coordinated = this.labelLibraryLockAvailable();
    let nextRaw: string;
    try {
      nextRaw = JSON.stringify(StoredLabelTemplateSchema.parse(value));
    } catch (error) {
      return { status: "error", error, coordinated };
    }

    try {
      let state = await ensureHybridStorage();
      if (state.mode === "legacy" && hasHybridStorageMarker()) {
        state = await ensureHybridStorage(true);
      }
      if (state.mode === "unavailable") {
        return { status: "error", error: state.error, coordinated };
      }
      if (state.mode === "indexeddb") {
        return await this.withLabelLibraryLock(async () => {
          let result: "written" | "changed";
          try {
            result = await hybridCompareAndSet("default_template", expectedRaw, nextRaw);
          } catch (error) {
            return { status: "error", error, coordinated } satisfies DefaultTemplateWriteResult;
          }
          if (result === "changed") {
            try {
              return {
                status: "conflict",
                raw: await hybridGetRecord("default_template"),
              } satisfies DefaultTemplateWriteResult;
            } catch (error) {
              return { status: "unreadable", error } satisfies DefaultTemplateWriteResult;
            }
          }
          try {
            const readback = await hybridGetRecord("default_template");
            if (readback !== nextRaw) {
              return {
                status: "error",
                error: new Error("default_template readback did not match the intended record"),
                coordinated,
              } satisfies DefaultTemplateWriteResult;
            }
          } catch (error) {
            return { status: "unreadable", error } satisfies DefaultTemplateWriteResult;
          }
          notifyHybridChange("default_template");
          return { status: "written", raw: nextRaw, coordinated } satisfies DefaultTemplateWriteResult;
        });
      }
      return await this.withLabelLibraryLock(() => {
        if (hasHybridStorageMarker()) {
          return {
            status: "error",
            error: new Error("storage authority changed; retry the operation"),
            coordinated,
          } satisfies DefaultTemplateWriteResult;
        }
        let current: string | null;
        try {
          current = localStorage.getItem("default_template");
        } catch (error) {
          return { status: "unreadable", error } satisfies DefaultTemplateWriteResult;
        }
        if (current !== expectedRaw) {
          return { status: "conflict", raw: current } satisfies DefaultTemplateWriteResult;
        }
        try {
          localStorage.setItem("default_template", nextRaw);
        } catch (error) {
          return { status: "error", error, coordinated } satisfies DefaultTemplateWriteResult;
        }
        let readback: string | null;
        try {
          readback = localStorage.getItem("default_template");
        } catch (error) {
          return { status: "unreadable", error } satisfies DefaultTemplateWriteResult;
        }
        if (readback !== nextRaw) {
          return {
            status: "error",
            error: new Error("default_template readback did not match the intended record"),
            coordinated,
          } satisfies DefaultTemplateWriteResult;
        }
        return { status: "written", raw: nextRaw, coordinated } satisfies DefaultTemplateWriteResult;
      });
    } catch (error) {
      return { status: "error", error, coordinated };
    }
  }

  static async removeDefaultTemplateCoordinated(
    expectedRaw: string,
  ): Promise<DefaultTemplateWriteResult> {
    const coordinated = this.labelLibraryLockAvailable();
    try {
      let state = await ensureHybridStorage();
      if (state.mode === "legacy" && hasHybridStorageMarker()) {
        state = await ensureHybridStorage(true);
      }
      if (state.mode === "unavailable") {
        return { status: "error", error: state.error, coordinated };
      }
      if (state.mode === "indexeddb") {
        return await this.withLabelLibraryLock(async () => {
          let result: "written" | "changed";
          try {
            result = await hybridCompareAndDelete("default_template", expectedRaw);
          } catch (error) {
            return { status: "error", error, coordinated } satisfies DefaultTemplateWriteResult;
          }
          if (result === "changed") {
            try {
              return {
                status: "conflict",
                raw: await hybridGetRecord("default_template"),
              } satisfies DefaultTemplateWriteResult;
            } catch (error) {
              return { status: "unreadable", error } satisfies DefaultTemplateWriteResult;
            }
          }
          try {
            const readback = await hybridGetRecord("default_template");
            if (readback !== null) {
              return {
                status: "error",
                error: new Error("default_template still exists after removal"),
                coordinated,
              } satisfies DefaultTemplateWriteResult;
            }
          } catch (error) {
            return { status: "unreadable", error } satisfies DefaultTemplateWriteResult;
          }
          notifyHybridChange("default_template");
          return { status: "written", raw: null, coordinated } satisfies DefaultTemplateWriteResult;
        });
      }
      return await this.withLabelLibraryLock(() => {
        if (hasHybridStorageMarker()) {
          return {
            status: "error",
            error: new Error("storage authority changed; retry the operation"),
            coordinated,
          } satisfies DefaultTemplateWriteResult;
        }
        let current: string | null;
        try {
          current = localStorage.getItem("default_template");
        } catch (error) {
          return { status: "unreadable", error } satisfies DefaultTemplateWriteResult;
        }
        if (current !== expectedRaw) {
          return { status: "conflict", raw: current } satisfies DefaultTemplateWriteResult;
        }
        try {
          localStorage.removeItem("default_template");
        } catch (error) {
          return { status: "error", error, coordinated } satisfies DefaultTemplateWriteResult;
        }
        let readback: string | null;
        try {
          readback = localStorage.getItem("default_template");
        } catch (error) {
          return { status: "unreadable", error } satisfies DefaultTemplateWriteResult;
        }
        if (readback !== null) {
          return {
            status: "error",
            error: new Error("default_template still exists after removal"),
            coordinated,
          } satisfies DefaultTemplateWriteResult;
        }
        return { status: "written", raw: null, coordinated } satisfies DefaultTemplateWriteResult;
      });
    } catch (error) {
      return { status: "error", error, coordinated };
    }
  }

  private static parseDefaultTemplateRaw(raw: string): DefaultTemplateLoadResult {
    let parsed: unknown;
    try {
      parsed = JSON.parse(raw);
    } catch (error) {
      return { status: "invalid", error, raw };
    }
    try {
      return {
        status: "ok",
        template: ExportedLabelTemplateSchema.parse(parsed),
        raw,
      };
    } catch (error) {
      return { status: "invalid", error, raw };
    }
  }

  /**
   * Distinguishes a missing key from unreadable storage and malformed data.
   */
  static loadDefaultTemplateDetailed(): DefaultTemplateLoadResult;
  static loadDefaultTemplateDetailed():
    DefaultTemplateLoadResult | Promise<DefaultTemplateLoadResult> {
    if (!this.usesHybridPath()) {
      let raw: string | null;
      try {
        raw = localStorage.getItem("default_template");
      } catch (error) {
        return { status: "unreadable", error };
      }
      if (raw === null) return { status: "missing" };
      return this.parseDefaultTemplateRaw(raw);
    }
    return (async (): Promise<DefaultTemplateLoadResult> => {
      let state: HybridStorageState;
      try {
        state = await this.readAuthority();
      } catch (error) {
        return { status: "unreadable", error };
      }
      if (state.mode === "unavailable") {
        return { status: "unreadable", error: this.unavailableError(state) };
      }
      let raw: string | null;
      try {
        if (state.mode === "indexeddb") {
          raw = await hybridGetRecord("default_template");
        } else {
          raw = localStorage.getItem("default_template");
        }
      } catch (error) {
        return { status: "unreadable", error };
      }
      if (raw === null) return { status: "missing" };
      return this.parseDefaultTemplateRaw(raw);
    })();
  }

  /**
   * @throws {z.ZodError}
   */
  static loadDefaultTemplate(): ExportedLabelTemplate | null;
  static loadDefaultTemplate():
    ExportedLabelTemplate | null | Promise<ExportedLabelTemplate | null> {
    const result = this.loadDefaultTemplateDetailed();
    if (result instanceof Promise) {
      return result.then(value => (value.status === "ok" ? value.template : null));
    }
    return result.status === "ok" ? result.template : null;
  }

  static hasCustomDefaultTemplate(): boolean;
  static hasCustomDefaultTemplate(): boolean | Promise<boolean> {
    if (!this.usesHybridPath()) {
      try {
        return "default_template" in localStorage;
      } catch {
        return false;
      }
    }
    return (async () => {
      let state: HybridStorageState;
      try {
        state = await this.readAuthority();
      } catch {
        return true;
      }
      if (state.mode === "unavailable") return true;
      try {
        if (state.mode === "indexeddb") {
          return (await hybridGetRecord("default_template")) !== null;
        }
        return "default_template" in localStorage;
      } catch {
        return true;
      }
    })();
  }

  /**
   * @throws {z.ZodError}
   */
  static saveCachedFonts(fonts: string[]) {
    this.validateAndSaveObject("font_cache", fonts, z.array(z.string()));
  }

  /**
   * @throws {z.ZodError}
   */
  static loadCachedFonts(): string[] {
    return this.loadAndValidateObject("font_cache", z.array(z.string())) ?? [];
  }
}
