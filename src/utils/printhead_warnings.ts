import type { LabelProps } from "$/types";
import type { HeadWidthSource } from "$/utils/paper_size";

export type HeadWidthInfo = { pixels: number; source: HeadWidthSource };

/**
 * Pixels actually rasterised by the canvas. The schema preserves positive
 * fractional sizes for file round-trips, but an HTML canvas truncates its
 * integer backing store; every warning must use that effective value.
 */
export const rasterPixels = (value: number): number =>
  Number.isFinite(value) && value > 0 ? Math.trunc(value) : 0;

/** The effective axis across the printhead: left uses height, top uses width. */
export const crossAxisPixels = (
  direction: LabelProps["printDirection"],
  size: { width: number; height: number },
): number => rasterPixels(direction === "left" ? size.height : size.width);

/** SDK column count after padding the effective cross axis to whole 8-dot columns. */
export const encodedColumns = (crossPixels: number): number =>
  Math.max(0, Math.ceil(rasterPixels(crossPixels) / 8) * 8);

const directionLabel = (direction: LabelProps["printDirection"]): string =>
  direction === "left" ? "Left" : "Top";

const sourceLabel = (source: HeadWidthSource): string =>
  source === "device" ? "device" : source === "capabilities" ? "printer capabilities" : "local model data";

/**
 * Text used by the inline label-property warnings. The panel supplies the
 * current interface language; the English defaults keep this helper usable
 * from tests and other callers without changing the original wording.
 */
export type HeadWarningLabels = {
  source: (source: HeadWidthSource) => string;
  direction: (direction: LabelProps["printDirection"]) => string;
  crossHeadExceeds: (cross: number, head: number, source: string) => string;
  paddingExceeds: (cross: number, head: number, source: string, encoded: number) => string;
  recommendedDirection: (recommended: string, current: string) => string;
  alignment: (cross: number, encoded: number) => string;
};

export const englishHeadWarningLabels: HeadWarningLabels = {
  source: sourceLabel,
  direction: directionLabel,
  crossHeadExceeds: (cross, head, source) =>
    `Cross-head width ${cross} px exceeds the ${head} px printhead (${source}).`,
  paddingExceeds: (cross, head, source, encoded) =>
    `Cross-head width ${cross} px fits the ${head} px printhead (${source}), but 8-dot padding encodes ${encoded} columns and exceeds it.`,
  recommendedDirection: (recommended, current) =>
    `The device model recommends ${recommended} direction; this label is ${current}.`,
  alignment: (cross, encoded) =>
    `Cross-head width ${cross} px is not a multiple of 8; the encoder pads it to ${encoded} columns.`,
};

/**
 * Inline label-property warnings. Head width is only compared when the device,
 * its capabilities or the SDK model provides a positive value; the 8-dot
 * alignment note is always available.
 */
export const labelHeadWarnings = (input: {
  direction: LabelProps["printDirection"];
  size: { width: number; height: number };
  head?: HeadWidthInfo;
  recommendedDirection?: LabelProps["printDirection"];
}, labels: HeadWarningLabels = englishHeadWarningLabels): string[] => {
  const cross = crossAxisPixels(input.direction, input.size);
  const encoded = encodedColumns(cross);
  const warnings: string[] = [];
  const head = input.head;

  if (head !== undefined) {
    if (cross > head.pixels) {
      warnings.push(
        labels.crossHeadExceeds(cross, head.pixels, labels.source(head.source)),
      );
    } else if (encoded > head.pixels) {
      warnings.push(
        labels.paddingExceeds(cross, head.pixels, labels.source(head.source), encoded),
      );
    }
  }

  if (input.recommendedDirection !== undefined && input.recommendedDirection !== input.direction) {
    warnings.push(
      labels.recommendedDirection(
        labels.direction(input.recommendedDirection),
        labels.direction(input.direction),
      ),
    );
  }

  if (cross % 8 !== 0) {
    warnings.push(labels.alignment(cross, encoded));
  }

  return warnings;
};

/**
 * Values behind the rendered-print warning. Keeping these instead of the
 * formatted sentence lets the dialog re-render the same numbers after a
 * language change without running the raster or the preview again.
 */
export type PreviewHeadWarning =
  | {
    kind: "crossHeadExceeds";
    cross: number;
    head: number;
    encoded: number;
    padded: boolean;
  }
  | { kind: "paddingExceeds"; cross: number; head: number; encoded: number };

/**
 * Warning for the actually rendered PrintDialog canvas. The unfilled
 * cross-axis width and the SDK's padded column count are reported separately
 * so padding-only overflow is not confused with a document that is already
 * too wide.
 */
export const printPreviewHeadWarningState = (
  renderedWidth: number,
  renderedHeight: number,
  direction: LabelProps["printDirection"],
  headPixels: number | undefined,
): PreviewHeadWarning | null => {
  if (headPixels === undefined || !Number.isFinite(headPixels) || headPixels <= 0) return null;
  if (!Number.isFinite(renderedWidth) || !Number.isFinite(renderedHeight)) return null;
  if (renderedWidth <= 0 || renderedHeight <= 0) return null;
  const cross = crossAxisPixels(direction, { width: renderedWidth, height: renderedHeight });
  const encoded = encodedColumns(cross);
  if (cross > headPixels) {
    return {
      kind: "crossHeadExceeds",
      cross,
      head: headPixels,
      encoded,
      padded: encoded !== cross,
    };
  }
  if (encoded > headPixels) {
    return { kind: "paddingExceeds", cross, head: headPixels, encoded };
  }
  return null;
};

/** Employee-facing text for the stored warning values. */
export const printPreviewHeadWarningText = (
  locale: "zh_cn" | "en",
  warning: PreviewHeadWarning,
): string => {
  if (locale === "zh_cn") {
    if (warning.kind === "paddingExceeds") {
      return `渲染后的横向宽度 ${warning.cross} px 未超出 ${warning.head} px 打印头，但按 8 点补齐后编码为 ${warning.encoded} 列，仍然超出。`;
    }
    return warning.padded
      ? `渲染后的横向宽度 ${warning.cross} px 超出 ${warning.head} px 打印头；编码时会补齐到 ${warning.encoded} 列。`
      : `渲染后的横向宽度 ${warning.cross} px 超出 ${warning.head} px 打印头（编码为 ${warning.encoded} 列）。`;
  }
  if (warning.kind === "paddingExceeds") {
    return `Rendered cross-head width ${warning.cross} px fits the ${warning.head} px printhead, but 8-dot padding encodes ${warning.encoded} columns, exceeding it.`;
  }
  return warning.padded
    ? `Rendered cross-head width ${warning.cross} px exceeds the ${warning.head} px printhead; the encoder pads it to ${warning.encoded} columns.`
    : `Rendered cross-head width ${warning.cross} px exceeds the ${warning.head} px printhead (${warning.encoded} encoded columns).`;
};

/** Back-compatible English string used by the existing caller and tests. */
export const printPreviewHeadWarning = (
  renderedWidth: number,
  renderedHeight: number,
  direction: LabelProps["printDirection"],
  headPixels: number | undefined,
): string => {
  const warning = printPreviewHeadWarningState(
    renderedWidth,
    renderedHeight,
    direction,
    headPixels,
  );
  return warning === null ? "" : printPreviewHeadWarningText("en", warning);
};
