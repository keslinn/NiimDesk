import type { LabelPreset, LabelProps, PreviewPropsOffset } from "$/types";
import { LabelPresetSchema, PreviewPropsOffsetSchema } from "$/types";
import { labelRasterError } from "$/utils/import_safety";
import { normalizeLabelOptions } from "$/utils/label_geometry";
import {
  isValidDpmm,
  MAX_DPMM,
  MIN_DPMM,
  pixelsForMillimetres,
} from "$/utils/label_resolution";
import { LocalStoragePersistence } from "$/utils/persistence";
import {
  PresetProblemError,
  presetIssueFrom,
  presetRasterProblem,
  problemFromError,
  type PresetProblem,
} from "$/utils/preset_problems";

export type StoredPresetStatus =
  | "missing"
  | "ok"
  | "read-error"
  | "invalid-json"
  | "invalid-root";

export type StoredPresetLoad = {
  status: StoredPresetStatus;
  /** Validation view used by the list. */
  presets: LabelPreset[];
  errors: string[];
  problems: PresetProblem[];
  /** Raw array for safe append; only set when status is ok (or missing). */
  rawRecords: unknown[];
};

export type NamedPresetRecord = LabelPreset & { offset?: PreviewPropsOffset };

export type ResolvedStoredPreset = {
  width: number;
  height: number;
  dpmm: number;
  printDirection: LabelPreset["printDirection"];
  shape: NonNullable<LabelPreset["shape"]>;
  split: NonNullable<LabelPreset["split"]>;
  splitParts: NonNullable<LabelPreset["splitParts"]>;
  tailPos: NonNullable<LabelPreset["tailPos"]>;
  tailLength: NonNullable<LabelPreset["tailLength"]>;
  mirror: NonNullable<LabelPreset["mirror"]>;
  reverseFeed?: boolean;
  paperTurns?: LabelProps["paperTurns"];
  mirrorCopyReversed?: boolean;
  offset?: PreviewPropsOffset;
};

export type StoredPresetResolution =
  | { ok: true; preset: ResolvedStoredPreset }
  | { ok: false; reason: string; problem: PresetProblem };

const rawTitle = (record: unknown): string | undefined => {
  if (typeof record === "object" && record !== null) {
    const title = (record as { title?: unknown }).title;
    if (typeof title === "string" && title.trim() !== "") return title.trim();
  }
  return undefined;
};

const nameOf = (record: unknown, index: number): string =>
  rawTitle(record) ?? `Record ${index + 1}`;

export type LabelPresetEntry = { preset: LabelPreset; raw: unknown; index: number };

/** Parse every record in an already-read raw array into entries + reasons. */
export const inspectPresetRecords = (
  rawRecords: unknown[],
): { entries: LabelPresetEntry[]; errors: string[]; problems: PresetProblem[] } => {
  const entries: LabelPresetEntry[] = [];
  const errors: string[] = [];
  const problems: PresetProblem[] = [];
  rawRecords.forEach((raw, index) => {
    const parsed = LabelPresetSchema.safeParse(raw);
    if (parsed.success) {
      entries.push({ preset: parsed.data, raw, index });
    } else {
      const issue = parsed.error.issues[0];
      errors.push(
        `${nameOf(raw, index)}: ${issue.path.join(".") || "record"} ${issue.message}`,
      );
      problems.push({
        code: "record",
        index,
        name: rawTitle(raw),
        path: issue.path.join("."),
        issue: presetIssueFrom(issue),
      });
    }
  });
  return { entries, errors, problems };
};

export const validPresetEntries = (rawRecords: unknown[]): LabelPresetEntry[] =>
  inspectPresetRecords(rawRecords).entries;

export const validatePresetRecords = (
  rawRecords: unknown[],
): { presets: LabelPreset[]; errors: string[]; problems: PresetProblem[] } => {
  const inspected = inspectPresetRecords(rawRecords);
  return {
    presets: inspected.entries.map((entry) => entry.preset),
    errors: inspected.errors,
    problems: inspected.problems,
  };
};

/**
 * Load stored presets without ever turning an unsafe read into an empty list.
 * "missing" means the key is absent; read/JSON/root errors are distinct so the
 * caller can refuse to overwrite the underlying data.
 */
export const loadStoredPresets = (): StoredPresetLoad => {
  let text: string | null;
  try {
    text = LocalStoragePersistence.readLabelPresetText();
  } catch (error) {
    return {
      status: "read-error",
      presets: [],
      errors: [`Could not read saved presets: ${String(error)}`],
      problems: [{ code: "stored-read", detail: String(error) }],
      rawRecords: [],
    };
  }
  if (text === null) {
    return { status: "missing", presets: [], errors: [], problems: [], rawRecords: [] };
  }

  let raw: unknown;
  try {
    raw = JSON.parse(text);
  } catch {
    return {
      status: "invalid-json",
      presets: [],
      errors: ["Saved presets are not valid JSON; no presets were loaded."],
      problems: [{ code: "stored-json" }],
      rawRecords: [],
    };
  }
  if (!Array.isArray(raw)) {
    return {
      status: "invalid-root",
      presets: [],
      errors: ["Saved presets are not a list; no presets were loaded."],
      problems: [{ code: "stored-root" }],
      rawRecords: [],
    };
  }

  const inspected = inspectPresetRecords(raw);
  return {
    status: "ok",
    presets: inspected.entries.map((entry) => entry.preset),
    errors: inspected.errors,
    problems: inspected.problems,
    rawRecords: raw,
  };
};

/** Validate the geometry that Apply will use, but store the original units. */
const parseWritablePreset = (record: NamedPresetRecord): NamedPresetRecord => {
  const preset = LabelPresetSchema.parse(record);
  const resolved = resolveStoredPreset(preset, record.offset);
  if (!resolved.ok) throw new PresetProblemError(resolved.reason, resolved.problem);
  const { offset } = resolved.preset;
  return offset === undefined ? preset : { ...preset, offset };
};

/**
 * Append one validated preset to the latest raw records without re-serialising
 * existing entries, so invalid records, order and unknown fields stay intact.
 */
export const appendStoredPreset = (
  rawRecords: unknown[],
  preset: NamedPresetRecord,
): { ok: true; stored: NamedPresetRecord } | { ok: false; reason: string; problem: PresetProblem } => {
  try {
    if (!Array.isArray(rawRecords)) {
      return {
        ok: false,
        reason: "Stored presets are not an array.",
        problem: { code: "not-array" },
      };
    }
    const stored = parseWritablePreset(preset);
    LocalStoragePersistence.saveLabelPresetRecords([...rawRecords, stored]);
    return { ok: true, stored };
  } catch (error) {
    const problem = problemFromError(error, "save");
    return {
      ok: false,
      reason: `Could not save presets: ${String(error)}`,
      problem:
        problem.code === "storage-quota"
          ? problem
          : { code: "append-failed", inner: problem },
    };
  }
};

/** Save the current document pixels and supported label fields under a name. */
export const makeNamedPreset = (name: string, label: LabelProps): NamedPresetRecord => ({
  title: name,
  width: label.size.width,
  height: label.size.height,
  unit: "px",
  dpmm: label.dpmm,
  printDirection: label.printDirection,
  shape: label.shape ?? "rect",
  split: label.split ?? "none",
  splitParts: label.splitParts ?? 2,
  tailPos: label.tailPos ?? "right",
  tailLength: label.tailLength ?? 0,
  mirror: label.mirror ?? "none",
  ...(label.reverseFeed ? { reverseFeed: true } : {}),
  ...(label.paperTurns ? { paperTurns: label.paperTurns } : {}),
  ...(label.mirrorCopyReversed ? { mirrorCopyReversed: true } : {}),
  ...(label.offset !== undefined ? { offset: { ...label.offset } } : {}),
});

export const offsetsEqual = (a: PreviewPropsOffset | undefined, b: PreviewPropsOffset | undefined): boolean =>
  a === undefined
    ? b === undefined
    : b !== undefined && a.x === b.x && a.y === b.y && a.offsetType === b.offsetType;

/** True when applying would not change any supported label field. */
export const storedPresetMatchesLabel = (
  preset: ResolvedStoredPreset,
  label: LabelProps,
): boolean =>
  preset.width === label.size.width &&
  preset.height === label.size.height &&
  preset.dpmm === label.dpmm &&
  preset.printDirection === label.printDirection &&
  Boolean(preset.reverseFeed) === Boolean(label.reverseFeed) &&
  preset.paperTurns === label.paperTurns &&
  preset.shape === (label.shape ?? "rect") &&
  preset.split === (label.split ?? "none") &&
  preset.splitParts === (label.splitParts ?? 2) &&
  preset.tailPos === (label.tailPos ?? "right") &&
  preset.tailLength === (label.tailLength ?? 0) &&
  preset.mirror === (label.mirror ?? "none") &&
  Boolean(preset.mirrorCopyReversed) === Boolean(label.mirrorCopyReversed) &&
  offsetsEqual(preset.offset, label.offset);

/** Same-origin lock shared by every editor tab that writes named presets. */
export const LABEL_PRESETS_LOCK = "labeldesk-label-presets";

export type NamedPresetSaveResult =
  | {
      status: "saved";
      presets: LabelPreset[];
      errors: string[];
      problems: PresetProblem[];
      rawRecords: unknown[];
    }
  | {
      status: "conflict";
      reason: string;
      problem: PresetProblem;
      presets: LabelPreset[];
      errors: string[];
      problems: PresetProblem[];
      rawRecords: unknown[];
    }
  | { status: "error"; reason: string; problem: PresetProblem; load?: StoredPresetLoad };

export type NamedPresetTarget = { title: string; raw: unknown };

export type NamedPresetMutationResult =
  | {
      status: "saved";
      presets: LabelPreset[];
      errors: string[];
      problems: PresetProblem[];
      rawRecords: unknown[];
    }
  | {
      status: "invalid";
      reason: string;
      problem: PresetProblem;
      load: StoredPresetLoad;
    }
  | {
      status: "deleted";
      presets: LabelPreset[];
      errors: string[];
      problems: PresetProblem[];
      rawRecords: unknown[];
    }
  | {
      status: "conflict";
      reason: string;
      problem: PresetProblem;
      presets: LabelPreset[];
      errors: string[];
      problems: PresetProblem[];
      rawRecords: unknown[];
    }
  | { status: "error"; reason: string; problem: PresetProblem; load?: StoredPresetLoad };

/**
 * Read latest raw records, check the name and append under one exclusive
 * same-origin Web Lock. Without that coordination the save is refused instead
 * of risking a last-writer-wins overwrite.
 */
export const saveNamedPreset = async (preset: NamedPresetRecord): Promise<NamedPresetSaveResult> => {
  const locks = typeof navigator !== "undefined" ? navigator.locks : undefined;
  if (!locks || typeof locks.request !== "function") {
    return {
      status: "error",
      reason:
        "Cross-tab save coordination is unavailable in this browser; the operation was not performed.",
      problem: { code: "locks-unavailable", action: "save" },
    };
  }

  let outcome: NamedPresetSaveResult | undefined;
  try {
    await locks.request(LABEL_PRESETS_LOCK, { mode: "exclusive" }, async () => {
      const latest = loadStoredPresets();
      if (latest.status !== "ok" && latest.status !== "missing") {
        outcome = {
          status: "error",
          reason:
            "Saved presets could not be read safely; nothing was saved. Existing data was left untouched. Use Reload after the data is available.",
          problem: { code: "read-unsafe", action: "save" },
          load: latest,
        };
        return;
      }
      if (hasStoredPresetName(latest.rawRecords, preset.title ?? "")) {
        outcome = {
          status: "conflict",
          reason: `A preset named “${preset.title ?? ""}” already exists; the original was kept.`,
          problem: { code: "name-conflict", title: preset.title ?? "" },
          presets: latest.presets,
          errors: latest.errors,
          problems: latest.problems,
          rawRecords: latest.rawRecords,
        };
        return;
      }
      const appended = appendStoredPreset(latest.rawRecords, preset);
      if (!appended.ok) {
        outcome = { status: "error", reason: appended.reason, problem: appended.problem, load: latest };
        return;
      }
      outcome = {
        status: "saved",
        presets: [...latest.presets, appended.stored],
        errors: latest.errors,
        problems: latest.problems,
        // Confirmation compares serialized records, including the schema's key order.
        rawRecords: [...latest.rawRecords, appended.stored],
      };
    });
  } catch (error) {
    const problem = problemFromError(error, "save");
    return {
      status: "error",
      reason: `Could not coordinate preset save: ${String(error)}`,
      problem:
        problem.code === "storage-quota"
          ? problem
          : { code: "coordination-failed", action: "save", detail: String(error) },
    };
  }
  return (
    outcome ?? {
      status: "error",
      reason: "The preset save lock completed without producing a result; nothing was saved.",
      problem: { code: "no-result", action: "save" },
    }
  );
};

const recordTitle = (record: unknown): string | undefined => {
  if (typeof record !== "object" || record === null) return undefined;
  const title = (record as { title?: unknown }).title;
  return typeof title === "string" ? title : undefined;
};

const sameRawRecord = (a: unknown, b: unknown): boolean => JSON.stringify(a) === JSON.stringify(b);

/**
 * Find a named record for overwrite/delete. If several raw records share the
 * title it is ambiguous; a changed record is not the one the user confirmed.
 */
export const findNamedPresetTarget = (
  rawRecords: unknown[],
  title: string,
):
  | { ok: true; target: NamedPresetTarget; index: number }
  | { ok: false; reason: string; problem: PresetProblem } => {
  if (title.trim() === "") {
    return { ok: false, reason: "This preset has no name to identify.", problem: { code: "no-name" } };
  }
  const matches = rawRecords
    .map((raw, index) => ({ raw, index }))
    .filter(({ raw }) => recordTitle(raw) === title);
  if (matches.length === 0) {
    return {
      ok: false,
      reason: `The preset “${title}” no longer exists.`,
      problem: { code: "missing", title },
    };
  }
  if (matches.length > 1) {
    return {
      ok: false,
      reason: `The preset “${title}” cannot be uniquely identified.`,
      problem: { code: "ambiguous", title },
    };
  }
  return { ok: true, target: { title, raw: matches[0].raw }, index: matches[0].index };
};

const locateConfirmedTarget = (
  rawRecords: unknown[],
  target: NamedPresetTarget,
):
  | { ok: true; index: number }
  | { ok: false; reason: string; problem: PresetProblem } => {
  const matches = rawRecords
    .map((raw, index) => ({ raw, index }))
    .filter(({ raw }) => recordTitle(raw) === target.title);
  if (matches.length === 0) {
    return {
      ok: false,
      reason: `The preset “${target.title}” was deleted elsewhere; nothing was written.`,
      problem: { code: "deleted-elsewhere", title: target.title },
    };
  }
  if (matches.length > 1) {
    return {
      ok: false,
      reason: `The preset “${target.title}” now appears more than once; nothing was written.`,
      problem: { code: "duplicated-elsewhere", title: target.title },
    };
  }
  if (!sameRawRecord(matches[0].raw, target.raw)) {
    return {
      ok: false,
      reason: `The preset “${target.title}” was changed elsewhere; nothing was written.`,
      problem: { code: "changed-elsewhere", title: target.title },
    };
  }
  return { ok: true, index: matches[0].index };
};

const targetConflict = (
  reason: string,
  problem: PresetProblem,
  latest: StoredPresetLoad,
): NamedPresetMutationResult => ({
  status: "conflict",
  reason,
  problem,
  presets: latest.presets,
  errors: latest.errors,
  problems: latest.problems,
  rawRecords: latest.rawRecords,
});

const runPresetMutation = async (
  operation: (latest: StoredPresetLoad) => NamedPresetMutationResult,
): Promise<NamedPresetMutationResult> => {
  const locks = typeof navigator !== "undefined" ? navigator.locks : undefined;
  if (!locks || typeof locks.request !== "function") {
    return {
      status: "error",
      reason:
        "Cross-tab save coordination is unavailable in this browser; the operation was not performed.",
      problem: { code: "locks-unavailable", action: "write" },
    };
  }
  let outcome: NamedPresetMutationResult | undefined;
  try {
    await locks.request(LABEL_PRESETS_LOCK, { mode: "exclusive" }, async () => {
      const latest = loadStoredPresets();
      if (latest.status !== "ok" && latest.status !== "missing") {
        outcome = {
          status: "error",
          reason:
            "Saved presets could not be read safely; nothing was written. Existing data was left untouched. Use Reload after the data is available.",
          problem: { code: "read-unsafe", action: "write" },
          load: latest,
        };
        return;
      }
      outcome = operation(latest);
      if (outcome.status === "saved" || outcome.status === "deleted") {
        LocalStoragePersistence.saveLabelPresetRecords(outcome.rawRecords);
        // The written array is the result. Do not re-read storage here: a
        // failure after a successful write must not make the UI show the old
        // list or report the operation as unsuccessful.
      }
    });
  } catch (error) {
    const problem = problemFromError(error, "write");
    return {
      status: "error",
      reason: `Could not coordinate preset save: ${String(error)}`,
      problem:
        problem.code === "storage-quota"
          ? problem
          : { code: "coordination-failed", action: "write", detail: String(error) },
    };
  }
  return (
    outcome ?? {
      status: "error",
      reason: "The preset operation completed without a result.",
      problem: { code: "no-result", action: "write" },
    }
  );
};

/** Replace a confirmed named preset with the current supported label fields. */
export const overwriteNamedPreset = async (
  target: NamedPresetTarget,
  preset: NamedPresetRecord,
): Promise<NamedPresetMutationResult> =>
  runPresetMutation((latest) => {
    const found = locateConfirmedTarget(latest.rawRecords, target);
    if (!found.ok) return targetConflict(found.reason, found.problem, latest);
    const merged = {
      ...(typeof target.raw === "object" && target.raw !== null ? target.raw : {}),
      ...preset,
      title: target.title,
    };
    // A current label without an offset must not inherit the target's old one.
    if (preset.offset === undefined) delete merged.offset;
    if (preset.paperTurns === undefined) delete merged.paperTurns;
    if (preset.reverseFeed === undefined) delete merged.reverseFeed;
    if (preset.mirrorCopyReversed === undefined) delete merged.mirrorCopyReversed;
    try {
      parseWritablePreset(merged);
    } catch (error) {
      return {
        status: "invalid",
        reason: error instanceof Error ? error.message : String(error),
        problem: problemFromError(error, "write"),
        load: latest,
      };
    }
    const nextRaw = latest.rawRecords.slice();
    nextRaw[found.index] = merged;
    const validated = validatePresetRecords(nextRaw);
    return {
      status: "saved",
      presets: validated.presets,
      errors: validated.errors,
      problems: validated.problems,
      rawRecords: nextRaw,
    };
  });

/** Remove only the confirmed named record. */
export const deleteNamedPreset = async (
  target: NamedPresetTarget,
): Promise<NamedPresetMutationResult> =>
  runPresetMutation((latest) => {
    const found = locateConfirmedTarget(latest.rawRecords, target);
    if (!found.ok) return targetConflict(found.reason, found.problem, latest);
    const nextRaw = latest.rawRecords.slice();
    nextRaw.splice(found.index, 1);
    const validated = validatePresetRecords(nextRaw);
    return {
      status: "deleted",
      presets: validated.presets,
      errors: validated.errors,
      problems: validated.problems,
      rawRecords: nextRaw,
    };
  });

export type ImportedNameAssignment = {
  records: NamedPresetRecord[];
  renamedCount: number;
  /** Number of candidate-suffix membership checks; used by the batch test. */
  suffixChecks: number;
};

/**
 * Assign imported names in file order. Each normalized base remembers the next
 * suffix to try, so a large same-name batch does not rescan 2..n for every
 * record. The used set still contains all existing titles (including invalid
 * raw titles) and all names assigned earlier in this batch.
 */
export const assignImportedPresetNames = (
  records: NamedPresetRecord[],
  existingTitles: string[],
): ImportedNameAssignment => {
  const used = new Set<string>();
  for (const title of existingTitles) {
    if (title.trim() !== "") used.add(title.trim().toLocaleLowerCase());
  }
  const nextSuffix = new Map<string, number>();
  let renamedCount = 0;
  let suffixChecks = 0;

  const assigned = records.map((record) => {
    const parsed = parseWritablePreset(record);
    let title = parsed.title;
    if (title !== undefined && title.trim() !== "") {
      const base = title.trim();
      const key = base.toLocaleLowerCase();
      if (used.has(key)) {
        let suffix = nextSuffix.get(key) ?? 2;
        let candidate = `${base} (${suffix})`;
        suffixChecks += 1;
        while (used.has(candidate.toLocaleLowerCase())) {
          suffix += 1;
          candidate = `${base} (${suffix})`;
          suffixChecks += 1;
        }
        nextSuffix.set(key, suffix + 1);
        title = candidate;
        renamedCount += 1;
      }
      used.add((title ?? base).trim().toLocaleLowerCase());
    }
    return {
      ...parsed,
      ...(title !== parsed.title ? { title } : {}),
    };
  });

  return { records: assigned, renamedCount, suffixChecks };
};

export type NamedPresetImportResult =
  | {
      status: "imported";
      presets: LabelPreset[];
      errors: string[];
      problems: PresetProblem[];
      rawRecords: unknown[];
      importedCount: number;
      renamedCount: number;
    }
  | { status: "error"; reason: string; problem: PresetProblem; load?: StoredPresetLoad };

/**
 * Append validated preset records under the same lock as other preset writes.
 * Names are compared against every latest raw title (including invalid records)
 * and against names assigned earlier in this import; conflicts get a visible
 * numeric suffix. The original raw records are never rewritten.
 */
export const importNamedPresets = async (
  records: NamedPresetRecord[],
): Promise<NamedPresetImportResult> => {
  if (records.length === 0) {
    return {
      status: "error",
      reason: "No presets were selected for import.",
      problem: { code: "no-import-records" },
    };
  }
  const locks = typeof navigator !== "undefined" ? navigator.locks : undefined;
  if (!locks || typeof locks.request !== "function") {
    return {
      status: "error",
      reason:
        "Cross-tab save coordination is unavailable in this browser; the presets were not imported.",
      problem: { code: "locks-unavailable", action: "import" },
    };
  }

  let outcome: NamedPresetImportResult | undefined;
  try {
    await locks.request(LABEL_PRESETS_LOCK, { mode: "exclusive" }, async () => {
      const latest = loadStoredPresets();
      if (latest.status !== "ok" && latest.status !== "missing") {
        outcome = {
          status: "error",
          reason:
            "Saved presets could not be read safely; nothing was imported. Existing data was left untouched. Use Reload after the data is available.",
          problem: { code: "read-unsafe", action: "import" },
          load: latest,
        };
        return;
      }

      const existingTitles: string[] = [];
      for (const raw of latest.rawRecords) {
        const title = recordTitle(raw);
        if (title !== undefined) existingTitles.push(title);
      }
      const assignment = assignImportedPresetNames(records, existingTitles);
      const nextRaw = [...latest.rawRecords, ...assignment.records];
      LocalStoragePersistence.saveLabelPresetRecords(nextRaw);
      const inspected = inspectPresetRecords(nextRaw);
      outcome = {
        status: "imported",
        presets: inspected.entries.map((entry) => entry.preset),
        errors: inspected.errors,
        problems: inspected.problems,
        rawRecords: nextRaw,
        importedCount: assignment.records.length,
        renamedCount: assignment.renamedCount,
      };
    });
  } catch (error) {
    const problem = problemFromError(error, "import");
    return {
      status: "error",
      reason: `Could not import presets: ${String(error)}`,
      problem:
        problem.code === "storage-quota"
          ? problem
          : { code: "coordination-failed", action: "import", detail: String(error) },
    };
  }
  return (
    outcome ?? {
      status: "error",
      reason: "The preset import completed without a result.",
      problem: { code: "no-result", action: "import" },
    }
  );
};

export const hasStoredPresetName = (rawRecords: unknown[], name: string): boolean => {
  const normalized = name.trim().toLocaleLowerCase();
  return rawRecords.some((record) => {
    if (typeof record !== "object" || record === null) return false;
    const title = (record as { title?: unknown }).title;
    return typeof title === "string" && title.trim().toLocaleLowerCase() === normalized;
  });
};

/**
 * Resolve a stored preset into document geometry. px records apply exactly;
 * mm dimensions use LabelDesk rounding and mm tails use the original label
 * editor's whole-dot floor. Stored preset definitions keep their declared units.
 */
export const resolveStoredPreset = (
  preset: LabelPreset,
  offset?: PreviewPropsOffset,
): StoredPresetResolution => {
  let parsedOffset: PreviewPropsOffset | undefined;
  if (offset !== undefined) {
    const checked = PreviewPropsOffsetSchema.safeParse(offset);
    if (!checked.success) {
      return { ok: false, reason: "Preset offset is invalid.", problem: { code: "offset-invalid" } };
    }
    parsedOffset = checked.data;
  }
  if (!isValidDpmm(preset.dpmm)) {
    return {
      ok: false,
      reason: `Preset resolution ${preset.dpmm} dpmm is outside the supported range.`,
      problem: { code: "dpmm-outside", dpmm: preset.dpmm, min: MIN_DPMM, max: MAX_DPMM },
    };
  }
  if (!Number.isFinite(preset.width) || !Number.isFinite(preset.height) || preset.width <= 0 || preset.height <= 0) {
    return {
      ok: false,
      reason: "Preset width and height must be positive finite numbers.",
      problem: { code: "size-not-positive" },
    };
  }
  const width = preset.unit === "px" ? preset.width : pixelsForMillimetres(preset.width, preset.dpmm);
  const height = preset.unit === "px" ? preset.height : pixelsForMillimetres(preset.height, preset.dpmm);
  const error = labelRasterError(width, height);
  if (error) {
    return { ok: false, reason: error, problem: presetRasterProblem(width, height) };
  }
  const normalized = normalizeLabelOptions({
    shape: preset.shape ?? "rect",
    split: preset.split ?? "none",
    splitParts: preset.splitParts ?? 2,
    tailPos: preset.tailPos ?? "right",
    tailLength: preset.tailLength ?? 0,
    mirror: preset.mirror ?? "none",
  });
  const { shape, split, splitParts, tailPos, mirror } = normalized;
  const storedTail = normalized.tailLength;
  const horizontalTail = tailPos === "left" || tailPos === "right";
  const sourceAxis = horizontalTail ? preset.width : preset.height;
  if (!Number.isFinite(storedTail) || storedTail < 0 || storedTail >= sourceAxis) {
    return {
      ok: false,
      reason: `Preset tail length must be at least 0 and less than ${sourceAxis} ${preset.unit} on the ${tailPos} edge.`,
      problem: { code: "tail-range", edge: tailPos, axis: sourceAxis, unit: preset.unit },
    };
  }
  const tailLength = preset.unit === "mm" ? Math.floor(storedTail * preset.dpmm) : storedTail;
  if (tailLength >= (horizontalTail ? width : height)) {
    return {
      ok: false,
      reason: `Preset tail length leaves no content on the ${tailPos} edge after conversion to pixels.`,
      problem: { code: "tail-no-content", edge: tailPos },
    };
  }
  return {
    ok: true,
    preset: {
      width,
      height,
      dpmm: preset.dpmm,
      printDirection: preset.printDirection,
      shape,
      split,
      splitParts,
      tailPos,
      tailLength,
      mirror,
      ...(preset.reverseFeed ? { reverseFeed: true } : {}),
      ...(preset.paperTurns ? { paperTurns: preset.paperTurns } : {}),
      ...(preset.mirrorCopyReversed ? { mirrorCopyReversed: true } : {}),
      ...(parsedOffset !== undefined ? { offset: parsedOffset } : {}),
    },
  };
};
