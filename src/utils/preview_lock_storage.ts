import type { LabelTypeCode, LegacyPrintTaskName } from "$/printer-adapter/preferences";
import { PreviewPropsSchema, type PostProcessType, type PreviewProps } from "$/types";
import { mergePreservingUnknown } from "$/utils/merge_preserving_unknown";

export type StoredPreviewProps = PreviewProps & Record<string, unknown>;

/**
 * App-owned reason a saved preference object could not be used. The dialog
 * re-renders these tags in the current interface language; genuine external
 * read errors and the detailed schema message travel in `detail` and stay
 * verbatim. The original English `reason` is still returned for logs and for
 * callers that only understand the plain string.
 */
export type PreviewPropsReadProblem =
  | { code: "invalidJson" }
  | { code: "notObject" }
  | { code: "schema"; detail: string }
  | { code: "unreadable"; detail: string };

export type StoredPreviewRead =
  | { ok: true; props: StoredPreviewProps; found: boolean }
  | { ok: false; reason: string; problem?: PreviewPropsReadProblem };

const readFailure = (
  reason: string,
  problem: PreviewPropsReadProblem,
): StoredPreviewRead => ({ ok: false, reason, problem });

/** Localized employee-facing cause; English keeps the original wording. */
export const previewPropsReadProblemText = (
  locale: "zh_cn" | "en",
  problem: PreviewPropsReadProblem,
): string => {
  if (locale === "zh_cn") {
    if (problem.code === "invalidJson") return "已保存的打印预览设置不是有效的 JSON。";
    if (problem.code === "notObject") return "已保存的打印预览设置必须是对象。";
    if (problem.code === "schema") return `已保存的打印预览设置无效：${problem.detail}`;
    return `无法读取已保存的打印预览设置：${problem.detail}`;
  }
  if (problem.code === "invalidJson") return "Saved print-preview settings are not valid JSON.";
  if (problem.code === "notObject") return "Saved print-preview settings must be an object.";
  if (problem.code === "schema") return `Saved print-preview settings are invalid: ${problem.detail}`;
  return `Saved print-preview settings could not be read: ${problem.detail}`;
};

/** Parse one raw saved_preview_props value. Null means the key is absent. */
export const parsePreviewPropsText = (raw: string | null): StoredPreviewRead => {
  if (raw === null) return { ok: true, props: {}, found: false };
  let parsed: unknown;
  try {
    parsed = JSON.parse(raw);
  } catch {
    return readFailure(
      "Saved print-preview settings are not valid JSON.",
      { code: "invalidJson" },
    );
  }
  if (parsed === null || typeof parsed !== "object" || Array.isArray(parsed)) {
    return readFailure(
      "Saved print-preview settings must be an object.",
      { code: "notObject" },
    );
  }
  const validated = PreviewPropsSchema.safeParse(parsed);
  if (!validated.success) {
    const detail = validated.error.message;
    return readFailure(
      `Saved print-preview settings are invalid: ${detail}`,
      { code: "schema", detail },
    );
  }
  // Keep unrecognized fields at every level (including nested inside known
  // objects); only known fields are validated/normalized.
  return {
    ok: true,
    props: mergePreservingUnknown(parsed, validated.data) as StoredPreviewProps,
    found: true,
  };
};

/** Change only the saved density, preserving every other field. */
export const previewPropsWithDensity = (
  props: StoredPreviewProps,
  density: number,
): StoredPreviewProps => ({ ...props, density });

/** Remove only the saved density, preserving every other field. */
export const previewPropsWithoutDensity = (props: StoredPreviewProps): StoredPreviewProps => {
  const next: StoredPreviewProps = { ...props };
  delete next.density;
  return next;
};

/** Change only the saved copy count, preserving every other latest field. */
export const previewPropsWithQuantity = (
  props: StoredPreviewProps,
  quantity: number,
): StoredPreviewProps => ({ ...props, quantity });

/** Remove only the saved copy count, preserving every other latest field. */
export const previewPropsWithoutQuantity = (props: StoredPreviewProps): StoredPreviewProps => {
  const next: StoredPreviewProps = { ...props };
  delete next.quantity;
  return next;
};

/** Change only the saved speed, preserving every other latest preference field. */
export const previewPropsWithSpeed = (
  props: StoredPreviewProps,
  speed: 0 | 1,
): StoredPreviewProps => ({ ...props, speed });

/** Remove only the saved speed, preserving every other latest preference field. */
export const previewPropsWithoutSpeed = (props: StoredPreviewProps): StoredPreviewProps => {
  const next: StoredPreviewProps = { ...props };
  delete next.speed;
  return next;
};

/** Change only the saved label type, preserving every other latest preference field. */
export const previewPropsWithLabelType = (
  props: StoredPreviewProps,
  labelType: LabelTypeCode,
): StoredPreviewProps => ({ ...props, labelType });

/** Remove only the saved label type, preserving every other latest preference field. */
export const previewPropsWithoutLabelType = (props: StoredPreviewProps): StoredPreviewProps => {
  const next: StoredPreviewProps = { ...props };
  delete next.labelType;
  return next;
};

/** Change only the saved print task, preserving every other latest preference field. */
export const previewPropsWithPrintTaskName = (
  props: StoredPreviewProps,
  printTaskName: LegacyPrintTaskName,
): StoredPreviewProps => ({ ...props, printTaskName });

/** Remove only the saved print task, preserving every other latest preference field. */
export const previewPropsWithoutPrintTaskName = (props: StoredPreviewProps): StoredPreviewProps => {
  const next: StoredPreviewProps = { ...props };
  delete next.printTaskName;
  return next;
};

/** Change only the saved serpentine preference, preserving every other field. */
export const previewPropsWithSerpentine = (
  props: StoredPreviewProps,
  serpentine: boolean,
): StoredPreviewProps => ({ ...props, serpentine });

/** Change only the saved prepress processing mode, preserving every other field. */
export const previewPropsWithPostProcess = (
  props: StoredPreviewProps,
  postProcess: PostProcessType,
): StoredPreviewProps => ({ ...props, postProcess });

/** Remove only the saved prepress processing mode, preserving every other field. */
export const previewPropsWithoutPostProcess = (props: StoredPreviewProps): StoredPreviewProps => {
  const next: StoredPreviewProps = { ...props };
  delete next.postProcess;
  return next;
};

/** Change only the saved binary threshold, preserving every other field. */
export const previewPropsWithThreshold = (
  props: StoredPreviewProps,
  threshold: number,
): StoredPreviewProps => ({ ...props, threshold });

/** Remove only the saved binary threshold, preserving every other field. */
export const previewPropsWithoutThreshold = (props: StoredPreviewProps): StoredPreviewProps => {
  const next: StoredPreviewProps = { ...props };
  delete next.threshold;
  return next;
};

/** Change only the saved red threshold, preserving every other field. */
export const previewPropsWithThresholdRed = (
  props: StoredPreviewProps,
  thresholdRed: number,
): StoredPreviewProps => ({ ...props, thresholdRed });

/** Remove only the saved red threshold, preserving every other field. */
export const previewPropsWithoutThresholdRed = (props: StoredPreviewProps): StoredPreviewProps => {
  const next: StoredPreviewProps = { ...props };
  delete next.thresholdRed;
  return next;
};

/** Change only the saved diffusion strength, preserving every other field. */
export const previewPropsWithStrength = (
  props: StoredPreviewProps,
  strength: number,
): StoredPreviewProps => ({ ...props, strength });

/** Remove only the saved diffusion strength, preserving every other field. */
export const previewPropsWithoutStrength = (props: StoredPreviewProps): StoredPreviewProps => {
  const next: StoredPreviewProps = { ...props };
  delete next.strength;
  return next;
};

/** Change only the saved screentone dot size, preserving every other field. */
export const previewPropsWithScreentoneDotSize = (
  props: StoredPreviewProps,
  screentoneDotSize: number,
): StoredPreviewProps => ({ ...props, screentoneDotSize });

/** Remove only the saved screentone dot size, preserving every other field. */
export const previewPropsWithoutScreentoneDotSize = (
  props: StoredPreviewProps,
): StoredPreviewProps => {
  const next: StoredPreviewProps = { ...props };
  delete next.screentoneDotSize;
  return next;
};

/** Change only the saved screentone angle, preserving every other field. */
export const previewPropsWithScreentoneAngle = (
  props: StoredPreviewProps,
  screentoneAngle: number,
): StoredPreviewProps => ({ ...props, screentoneAngle });

/** Remove only the saved screentone angle, preserving every other field. */
export const previewPropsWithoutScreentoneAngle = (
  props: StoredPreviewProps,
): StoredPreviewProps => {
  const next: StoredPreviewProps = { ...props };
  delete next.screentoneAngle;
  return next;
};

/** Change only the saved prepress contrast, preserving every other field. */
export const previewPropsWithContrast = (
  props: StoredPreviewProps,
  contrast: number,
): StoredPreviewProps => ({ ...props, contrast });

/** Remove only the saved prepress contrast, preserving every other field. */
export const previewPropsWithoutContrast = (props: StoredPreviewProps): StoredPreviewProps => {
  const next: StoredPreviewProps = { ...props };
  delete next.contrast;
  return next;
};

/** Change only the saved grayscale brightness, preserving every other field. */
export const previewPropsWithBrightness = (
  props: StoredPreviewProps,
  brightness: number,
): StoredPreviewProps => ({ ...props, brightness });

/** Remove only the saved grayscale brightness, preserving every other field. */
export const previewPropsWithoutBrightness = (props: StoredPreviewProps): StoredPreviewProps => {
  const next: StoredPreviewProps = { ...props };
  delete next.brightness;
  return next;
};
