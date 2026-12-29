// Employee-facing text of the paper-size proposal. The plan keeps source
// identifiers, dpi, px, dots and measured millimetres as data; this module
// renders the surrounding sentence in the current interface language. The
// English pack preserves the wording existing callers and tests already use.

import { localizedLabels, type InterfaceLocale } from "$/locale/interface_language";
import type { LabelRasterProblem } from "$/utils/import_safety";
import type {
  HeadWidthSource,
  PaperSizeConflict,
  PaperSizeFailure,
  PaperSizeResolutionAttempt,
  ResolutionSource,
} from "$/utils/paper_size";

type Source = ResolutionSource | HeadWidthSource;

type PaperSizeText = {
  readonly source: (source: Source) => string;
  readonly attempt: (attempt: PaperSizeResolutionAttempt) => string;
  readonly failure: (failure: PaperSizeFailure) => string;
  readonly conflict: (conflict: PaperSizeConflict) => string;
};

const rasterText = (problem: LabelRasterProblem, english: boolean): string => {
  switch (problem.code) {
    case "raster-minimum":
      return english
        ? "Label size must produce at least one raster pixel on both axes."
        : "标签尺寸必须在横纵两个方向都至少产生一个光栅像素。";
    case "raster-dimension":
      return english
        ? `Label size ${problem.width} × ${problem.height} px is outside the supported canvas limit (beyond the ${problem.maximumDimension} px limit).`
        : `标签尺寸 ${problem.width} × ${problem.height} px 超出支持的画布上限（不能超过 ${problem.maximumDimension} px）。`;
    case "raster-pixels":
      return english
        ? `Label raster ${Math.trunc(problem.width)} × ${Math.trunc(problem.height)} exceeds the ${problem.maximumPixels.toLocaleString()} pixel limit.`
        : `标签光栅 ${Math.trunc(problem.width)} × ${Math.trunc(problem.height)} 超出 ${problem.maximumPixels.toLocaleString()} 像素上限。`;
  }
};

const chineseSource = (source: Source): string =>
  source === "device" ? "设备" : source === "capabilities" ? "打印机能力" : "本地型号资料";

const englishSource = (source: Source): string =>
  source === "device" ? "device" : source === "capabilities" ? "printer capabilities" : "local model data";

const englishAttempt = (attempt: PaperSizeResolutionAttempt): string => {
  if (attempt.kind === "valid") return `${englishSource(attempt.source)} reports ${attempt.dpi} dpi`;
  // ResolutionClass is a protocol enum (2 = 203, 3 = 300), not a physical dpi.
  return attempt.source === "device"
    ? `${englishSource(attempt.source)} reports resolution class ${attempt.value ?? "unknown"}`
    : `${englishSource(attempt.source)} reports ${attempt.value ?? "an unknown value"} dpi`;
};

const chineseAttempt = (attempt: PaperSizeResolutionAttempt): string => {
  if (attempt.kind === "valid") return `${chineseSource(attempt.source)}报告 ${attempt.dpi} dpi`;
  return attempt.source === "device"
    ? `${chineseSource(attempt.source)}报告分辨率等级 ${attempt.value ?? "未知"}`
    : `${chineseSource(attempt.source)}报告 ${attempt.value ?? "未知值"} dpi`;
};

const modelNote = (modelledDpi: number | undefined, english: boolean): string => {
  if (modelledDpi === undefined) return "";
  return english
    ? ` The static model reports ${modelledDpi} dpi but is only used when the printer reports no resolution.`
    : `静态型号报告 ${modelledDpi} dpi，但仅在打印机未报告分辨率时使用。`;
};

const englishFailure = (failure: PaperSizeFailure): string => {
  switch (failure.code) {
    case "no-paper":
      return "No paper information is available from this device.";
    case "invalid-paper":
      return "The device reports the paper information as invalid.";
    case "missing-dimensions":
      return "Paper width and height are missing, non-finite or not positive; the document was not changed.";
    case "unsupported-resolution":
      return `The printer resolution is not supported: ${failure.details.map(englishAttempt).join("; ")}.${modelNote(failure.modelledDpi, true)} The paper size was not applied.`;
    case "live-unsupported-resolution":
      return `The printer reported an unsupported resolution: ${failure.details.map(englishAttempt).join("; ")}.${modelNote(failure.modelledDpi, true)} The paper size was not applied.`;
    case "unknown-resolution":
      return "The printer resolution is unknown (no device, capability or model dpi), so the paper size was not applied.";
    case "cross-too-small":
      return `The ${failure.axis} across the printhead is only ${failure.alignedCross} dots after ${failure.limited ? `the ${failure.headPixels} dot printhead limit and ` : ""}8-dot alignment; the document was not changed.`;
    case "raster":
      return rasterText(failure.problem, true);
  }
};

const chineseFailure = (failure: PaperSizeFailure): string => {
  switch (failure.code) {
    case "no-paper":
      return "设备没有提供纸张信息。";
    case "invalid-paper":
      return "设备报告纸张信息无效。";
    case "missing-dimensions":
      return "纸张宽度和高度缺失、不是有限数值或不是正数；未更改文档。";
    case "unsupported-resolution":
      return `打印机分辨率不受支持：${failure.details.map(chineseAttempt).join("；")}。${modelNote(failure.modelledDpi, false)}未应用纸张尺寸。`;
    case "live-unsupported-resolution":
      return `打印机报告了不受支持的分辨率：${failure.details.map(chineseAttempt).join("；")}。${modelNote(failure.modelledDpi, false)}未应用纸张尺寸。`;
    case "unknown-resolution":
      return "无法确定打印机分辨率（设备、能力或型号都没有 dpi），因此未应用纸张尺寸。";
    case "cross-too-small":
      return `横向（画布${failure.axis === "width" ? "宽度" : "高度"}）经${failure.limited ? ` ${failure.headPixels} 点打印头限制和` : ""} 8 点对齐后仅为 ${failure.alignedCross} 点；未更改文档。`;
    case "raster":
      return rasterText(failure.problem, false);
  }
};

const englishConflict = (conflict: PaperSizeConflict): string => {
  switch (conflict.code) {
    case "b203-fallback":
      return `Could not read the B203 printhead width. The printable area is limited to ${conflict.pixels} dots until a valid reading is available.`;
    case "resolution":
      return `Resolution conflict: ${englishSource(conflict.chosen.source)} reports ${conflict.chosen.dpi} dpi but ${englishSource(conflict.other.source)} reports ${conflict.other.dpi} dpi; using ${englishSource(conflict.chosen.source)}.`;
    case "unsupported-resolution":
      return `Resolution conflict: ${englishAttempt(conflict.attempt)}, which is not a supported resolution; using ${englishSource(conflict.chosen.source)} ${conflict.chosen.dpi} dpi.`;
    case "printhead":
      return `Printhead width conflict: ${englishSource(conflict.chosen.source)} reports ${conflict.chosen.pixels} px but ${englishSource(conflict.other.source)} reports ${conflict.other.pixels} px; using ${englishSource(conflict.chosen.source)}.`;
  }
};

const chineseConflict = (conflict: PaperSizeConflict): string => {
  switch (conflict.code) {
    case "b203-fallback":
      return `未读到 B203 打印头宽度，暂按 ${conflict.pixels} 点限制可打印范围。获取有效读数后将自动更新。`;
    case "resolution":
      return `分辨率冲突：${chineseSource(conflict.chosen.source)}报告 ${conflict.chosen.dpi} dpi，但${chineseSource(conflict.other.source)}报告 ${conflict.other.dpi} dpi；使用${chineseSource(conflict.chosen.source)}。`;
    case "unsupported-resolution":
      return `分辨率冲突：${chineseAttempt(conflict.attempt)}，这不是受支持的分辨率；使用${chineseSource(conflict.chosen.source)} ${conflict.chosen.dpi} dpi。`;
    case "printhead":
      return `打印头宽度冲突：${chineseSource(conflict.chosen.source)}报告 ${conflict.chosen.pixels} px，但${chineseSource(conflict.other.source)}报告 ${conflict.other.pixels} px；使用${chineseSource(conflict.chosen.source)}。`;
  }
};

const text = {
  zh_cn: {
    source: chineseSource,
    attempt: chineseAttempt,
    failure: chineseFailure,
    conflict: chineseConflict,
  },
  en: {
    source: englishSource,
    attempt: englishAttempt,
    failure: englishFailure,
    conflict: englishConflict,
  },
} as const satisfies Record<InterfaceLocale, PaperSizeText>;

export const paperSizeSourceText = (locale: InterfaceLocale, source: Source): string =>
  localizedLabels(text, locale).source(source);

export const paperSizeAttemptText = (
  locale: InterfaceLocale,
  attempt: PaperSizeResolutionAttempt,
): string => localizedLabels(text, locale).attempt(attempt);

export const paperSizeFailureText = (
  locale: InterfaceLocale,
  failure: PaperSizeFailure,
): string => localizedLabels(text, locale).failure(failure);

export const paperSizeConflictText = (
  locale: InterfaceLocale,
  conflict: PaperSizeConflict,
): string => localizedLabels(text, locale).conflict(conflict);
