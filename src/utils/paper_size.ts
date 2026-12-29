import type { ConsumablePaperSnapshot } from "$/printer-adapter/consumables";
import type { PrinterSnapshot, ModelSnapshot } from "$/printer-adapter/snapshots";
import {
  printheadCandidates as resolvePrintheadCandidates,
  resolveDevicePrinthead,
  resolveDeviceResolution,
  type DeviceHeadWidthSource,
  type DeviceParameterConflict,
  type DeviceResolutionAttempt,
  type DeviceResolutionSource,
} from "$/printer-adapter/device-parameters";
import { labelRasterProblem, type LabelRasterProblem } from "$/utils/import_safety";
import { paperSizeConflictText, paperSizeFailureText } from "$/locale/paper_size";
import { dpiForDpmm } from "$/utils/label_resolution";

export type PaperPrintDirection = "left" | "top";
export type ResolutionSource = DeviceResolutionSource;
export type HeadWidthSource = DeviceHeadWidthSource;

export type PaperSizePlan = {
  width: number;
  height: number;
  dpmm: number;
  dpi: number;
  paperWidthMm: number;
  paperHeightMm: number;
  /** Canvas axis that lies across the printhead. */
  crossAxis: "width" | "height";
  crossPixels: number;
  headPixels?: number;
  limited: boolean;
  limitedFrom?: number;
  aligned: boolean;
  resolutionSource: ResolutionSource | "design";
  headSource: HeadWidthSource | null;
  /** English strings kept for existing callers and diagnostics. */
  conflicts: string[];
  /** Structured conflicts rendered in the current interface language. */
  conflictDetails: PaperSizeConflict[];
};

/**
 * Structured proposal failures. The English `reason` stays on the result so
 * existing callers keep their wording; the dialog re-renders these values
 * after a language change without replanning or refreshing the device.
 */
export type PaperSizeFailure =
  | { code: "no-paper" }
  | { code: "invalid-paper" }
  | { code: "missing-dimensions" }
  | { code: "unsupported-resolution"; details: PaperSizeResolutionAttempt[]; modelledDpi?: number }
  | { code: "live-unsupported-resolution"; details: PaperSizeResolutionAttempt[]; modelledDpi?: number }
  | { code: "unknown-resolution" }
  | {
    code: "cross-too-small";
    axis: "width" | "height";
    alignedCross: number;
    limited: boolean;
    headPixels?: number;
  }
  | { code: "raster"; problem: LabelRasterProblem };

export type PaperSizeResult =
  | { ok: true; plan: PaperSizePlan }
  | { ok: false; reason: string; failure: PaperSizeFailure };

const finitePositive = (value: number | undefined): number | undefined =>
  value !== undefined && Number.isFinite(value) && value > 0 ? value : undefined;

export type PaperSizeResolutionAttempt = DeviceResolutionAttempt;

/** Structured explanation of a resolution disagreement. */
export type PaperSizeConflict = DeviceParameterConflict;

export type PrintheadCandidate = { pixels: number; source: HeadWidthSource };

/** Positive printhead widths in device -> capabilities -> model order. */
export const printheadCandidates = (
  info: PrinterSnapshot | undefined,
  meta: ModelSnapshot | undefined,
): PrintheadCandidate[] =>
  resolvePrintheadCandidates(info, meta).map(candidate => ({
    pixels: candidate.pixels,
    source: candidate.source,
  }));

/**
 * Resolve the effective printhead width with the same priority Device uses:
 * a valid live value, then capabilities, then the SDK model. Conflicts are
 * recorded without changing the selected value.
 */
export const resolvePrinthead = (
  info: PrinterSnapshot | undefined,
  meta: ModelSnapshot | undefined,
): { head?: PrintheadCandidate; conflicts: string[]; conflictDetails: PaperSizeConflict[] } => {
  const parsed = resolveDevicePrinthead(info, meta);
  const conflictDetails = parsed.conflictDetails;
  return {
    head: parsed.head,
    conflicts: conflictDetails.map(conflict => paperSizeConflictText("en", conflict)),
    conflictDetails,
  };
};

/**
 * Plan an explicit paper-size application. Millimetres come from
 * paperInfo.paperWidth/paperHeight and are treated as the full label size
 * (no gap allowance). Width is across the roll. Head and alignment are
 * output diagnostics only and must never resize the proposed paper.
 */
export const planPaperSize = (
  paper: ConsumablePaperSnapshot | undefined,
  info: PrinterSnapshot | undefined,
  meta: ModelSnapshot | undefined,
  printDirection: PaperPrintDirection,
  designDpmm?: number,
): PaperSizeResult => {
  const failed = (failure: PaperSizeFailure): PaperSizeResult => ({
    ok: false,
    reason: paperSizeFailureText("en", failure),
    failure,
  });

  if (paper === undefined) return failed({ code: "no-paper" });
  if (paper.valid === false) return failed({ code: "invalid-paper" });
  const paperWidthMm = finitePositive(paper.paperWidth);
  const paperHeightMm = finitePositive(paper.paperHeight);
  if (paperWidthMm === undefined || paperHeightMm === undefined) {
    return failed({ code: "missing-dimensions" });
  }

  const result = resolveResolution(info, meta);
  // Paper dimensions are applied on the document grid even if the
  // printer did not return a DPI. Keep output diagnostics independent.
  const resolution = designDpmm !== undefined
    ? { dpmm: designDpmm, dpi: dpiForDpmm(designDpmm), source: "design" as const }
    : result.ok ? result.resolution : undefined;
  if (!resolution) return failed(!result.ok ? result.failure : { code: "unknown-resolution" });
  const conflictDetails = result.ok ? result.conflictDetails : [];

  const headInfo = resolvePrinthead(info, meta);
  const head = headInfo.head;
  conflictDetails.push(...headInfo.conflictDetails);

  const crossAxis = printDirection === "top" ? "width" : "height";
  const rawCross = Math.round(paperWidthMm * resolution.dpmm);
  const feedLength = Math.round(paperHeightMm * resolution.dpmm);
  const width = crossAxis === "width" ? rawCross : feedLength;
  const height = crossAxis === "width" ? feedLength : rawCross;
  const headPixels = head?.pixels;
  const padded = Math.ceil(rawCross / 8) * 8;
  const limited = headPixels !== undefined && padded > headPixels;
  const alignedCross = limited ? Math.floor(headPixels! / 8) * 8 : padded;
  const limitedCross = limited ? headPixels : rawCross;

  const rasterProblem = labelRasterProblem(width, height);
  if (rasterProblem) return failed({ code: "raster", problem: rasterProblem });

  return {
    ok: true,
    plan: {
      width,
      height,
      dpmm: resolution.dpmm,
      dpi: resolution.dpi,
      paperWidthMm,
      paperHeightMm,
      crossAxis,
      crossPixels: alignedCross,
      headPixels,
      limited,
      limitedFrom: limited ? rawCross : undefined,
      aligned: alignedCross !== limitedCross,
      resolutionSource: resolution.source,
      headSource: head?.source ?? null,
      conflicts: conflictDetails.map((conflict) => paperSizeConflictText("en", conflict)),
      conflictDetails,
    },
  };
};

export function resolveResolution(info?: PrinterSnapshot, meta?: ModelSnapshot) {
  return resolveDeviceResolution(info, meta);
}
