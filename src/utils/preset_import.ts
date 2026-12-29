import type { PreviewPropsOffset } from "$/types";
import { LabelPresetSchema, PreviewPropsOffsetSchema } from "$/types";
import {
  resolveStoredPreset,
  type NamedPresetRecord,
} from "$/utils/named_presets";
import { presetIssueFrom, type PresetProblem } from "$/utils/preset_problems";

export type ParsedPresetImport =
  | { ok: true; presets: NamedPresetRecord[] }
  | { ok: false; reason: string; problem: PresetProblem };

const describeIssue = (prefix: string, path: PropertyKey[], message: string): string =>
  `${prefix}${path.length > 0 ? ` ${path.join(".")}` : ""}: ${message}`;

/**
 * Parse one preset object or an array. Every record, offset and applicable
 * geometry is checked before any write; unknown fields are dropped.
 */
export const parsePresetImport = (text: string): ParsedPresetImport => {
  let raw: unknown;
  try {
    raw = JSON.parse(text);
  } catch {
    return {
      ok: false,
      reason: "The preset file is not valid JSON.",
      problem: { code: "file-json" },
    };
  }

  let records: unknown[];
  if (Array.isArray(raw)) {
    if (raw.length === 0) {
      return {
        ok: false,
        reason: "The preset file contains no presets.",
        problem: { code: "file-empty" },
      };
    }
    records = raw;
  } else if (typeof raw === "object" && raw !== null) {
    records = [raw];
  } else {
    return {
      ok: false,
      reason: "The preset file must contain one object or an array.",
      problem: { code: "file-root" },
    };
  }

  const presets: NamedPresetRecord[] = [];
  for (let index = 0; index < records.length; index += 1) {
    const record = records[index];
    const parsed = LabelPresetSchema.safeParse(record);
    if (!parsed.success) {
      const issue = parsed.error.issues[0];
      return {
        ok: false,
        reason: describeIssue(`Record ${index + 1}:`, issue.path, issue.message),
        problem: {
          code: "file-record",
          index,
          path: issue.path.join("."),
          issue: presetIssueFrom(issue),
        },
      };
    }

    let offset: PreviewPropsOffset | undefined;
    if (typeof record === "object" && record !== null && Object.prototype.hasOwnProperty.call(record, "offset")) {
      const rawOffset = (record as { offset?: unknown }).offset;
      const validated = PreviewPropsOffsetSchema.safeParse(rawOffset);
      if (!validated.success) {
        const issue = validated.error.issues[0];
        return {
          ok: false,
          reason: describeIssue(
            `Record ${index + 1}:`,
            ["offset", ...issue.path],
            issue.message,
          ),
          problem: {
            code: "file-offset",
            index,
            path: ["offset", ...issue.path].join("."),
            issue: presetIssueFrom(issue),
          },
        };
      }
      offset = validated.data;
    }

    const resolved = resolveStoredPreset(parsed.data);
    if (!resolved.ok) {
      return {
        ok: false,
        reason: `Record ${index + 1}: ${resolved.reason}`,
        problem: { code: "file-unrenderable", index, problem: resolved.problem },
      };
    }

    presets.push({ ...parsed.data, ...(offset !== undefined ? { offset } : {}) });
  }

  return { ok: true, presets };
};
