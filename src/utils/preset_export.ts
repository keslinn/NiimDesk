import type { LabelPreset, PreviewPropsOffset } from "$/types";
import { LabelPresetSchema, PreviewPropsOffsetSchema } from "$/types";
import {
  resolveStoredPreset,
  type LabelPresetEntry,
} from "$/utils/named_presets";
import { presetIssueFrom, type PresetProblem } from "$/utils/preset_problems";

export type ExportedLabelPreset = LabelPreset & { offset?: PreviewPropsOffset };

/**
 * Build the JSON object for one row from its parsed definition plus an
 * optional valid stored offset. Unknown fields stay in storage and are not
 * exported; invalid/unrenderable definitions are refused.
 */
export const presetExportPayload = (
  entry: LabelPresetEntry,
): { ok: true; preset: ExportedLabelPreset } | { ok: false; reason: string; problem: PresetProblem } => {
  const resolved = resolveStoredPreset(entry.preset);
  if (!resolved.ok) {
    return {
      ok: false,
      reason: resolved.reason,
      problem: { code: "export-unrenderable", problem: resolved.problem },
    };
  }
  const parsed = LabelPresetSchema.parse(entry.preset);
  let offset: PreviewPropsOffset | undefined;
  if (typeof entry.raw === "object" && entry.raw !== null && Object.prototype.hasOwnProperty.call(entry.raw, "offset")) {
    const rawOffset = (entry.raw as { offset?: unknown }).offset;
    const validated = PreviewPropsOffsetSchema.safeParse(rawOffset);
    if (!validated.success) {
      const issue = validated.error.issues[0];
      const path = issue.path.length > 0 ? `offset.${issue.path.join(".")}` : "offset";
      return {
        ok: false,
        reason: `Invalid saved ${path}: ${issue.message}`,
        problem: { code: "export-offset", path, issue: presetIssueFrom(issue) },
      };
    }
    offset = validated.data;
  }
  return { ok: true, preset: { ...parsed, ...(offset !== undefined ? { offset } : {}) } };
};

export const collectExportablePresets = (
  entries: LabelPresetEntry[],
): { presets: ExportedLabelPreset[]; skipped: number } => {
  const presets: ExportedLabelPreset[] = [];
  let skipped = 0;
  for (const entry of entries) {
    const payload = presetExportPayload(entry);
    if (payload.ok) presets.push(payload.preset);
    else skipped += 1;
  }
  return { presets, skipped };
};

const WINDOWS_RESERVED = /^(con|prn|aux|nul|com[1-9]|lpt[1-9])$/i;

/**
 * Windows-safe filename stem: replaces reserved characters/control chars,
 * trims trailing dots/spaces, avoids reserved device names, and caps length.
 * Chinese and other normal Unicode characters are preserved.
 */
export const sanitizePresetFilename = (title: string | undefined, fallback: string): string => {
  let name = (title ?? "").trim().replace(/[\\/:*?"<>|\x00-\x1f]/g, "_").replace(/[. ]+$/g, "").slice(0, 120);
  if (name === "") name = fallback;
  const stem = name.split(".")[0];
  if (WINDOWS_RESERVED.test(stem)) name = `_${name}`;
  return name;
};
