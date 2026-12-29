import {
  previewPropsReadProblemText,
  type PreviewPropsReadProblem,
} from "$/utils/preview_lock_storage";

type Locale = "zh_cn" | "en";

export type DensityObservation =
  | { kind: "density"; value: number }
  | { kind: "none" }
  | { kind: "unknown" };

export type DensityFailure =
  | { kind: "read"; reason: string; problem?: PreviewPropsReadProblem }
  | { kind: "write"; action: "save" | "unlock"; reason: string };

export type DensityNoticeState = {
  density: number;
  densityLocked: boolean;
  autoFallback: boolean;
  savedDensity: number | undefined;
  savedDensityCompatible: boolean;
  observation: DensityObservation;
};

export const densityObservationText = (
  locale: Locale,
  observation: DensityObservation,
): string => {
  if (locale === "zh_cn") {
    if (observation.kind === "density") {
      return `存储的偏好当前为浓度 ${observation.value}；下次打开时，如果当前打印机支持就会沿用。`;
    }
    if (observation.kind === "none") {
      return "存储的偏好当前没有浓度；下次打开使用打印机默认值。";
    }
    return "无法确认存储的偏好。下次打开会重试，仍无法读取时使用打印机默认浓度。";
  }
  if (observation.kind === "density") {
    return `The stored preference currently has density ${observation.value}; the next open uses it if the current printer supports it.`;
  }
  if (observation.kind === "none") {
    return "The stored preference currently has no density; the next open uses the printer default.";
  }
  return "The stored preference could not be checked. If reading it again next time fails, the printer default density will be used.";
};

export const densityNoticeText = (
  locale: Locale,
  {
    density,
    densityLocked,
    autoFallback,
    savedDensity,
    savedDensityCompatible,
    observation,
  }: DensityNoticeState,
): string => {
  const observationText = densityObservationText(locale, observation);
  const savedUnavailable = densityLocked
    && autoFallback
    && savedDensity !== undefined
    && !savedDensityCompatible;
  if (locale === "zh_cn") {
    if (savedUnavailable) {
      const current = `已保存的浓度 ${savedDensity} 不适用于当前打印机；本次打印使用安全默认值 ${density}。`;
      return observation.kind === "unknown"
        ? `${current}${observationText}`
        : `${current}已保存的值保持不变。`;
    }
    if (densityLocked) {
      if (observation.kind === "density" && observation.value !== density) {
        return `本次打印使用浓度 ${density}。${observationText}`;
      }
      if (observation.kind === "none" || observation.kind === "unknown") {
        return `本次打印使用浓度 ${density}。${observationText}`;
      }
      return "浓度已锁定，下次打开沿用。";
    }
    return "浓度未记忆；本次打印只使用所选值。";
  }
  if (savedUnavailable) {
    const current = `Saved density ${savedDensity} is unavailable for this printer; using the safe default ${density} for this print.`;
    return observation.kind === "unknown"
      ? `${current} ${observationText}`
      : `${current} The saved value is kept.`;
  }
  if (densityLocked) {
    if (observation.kind === "density" && observation.value !== density) {
      return `This print uses density ${density}. ${observationText}`;
    }
    if (observation.kind === "none" || observation.kind === "unknown") {
      return `This print uses density ${density}. ${observationText}`;
    }
    return "Density is locked and will be used next time.";
  }
  return "Density is not remembered; this print uses the selected value only.";
};

export const densityWriteFailure = (
  locale: Locale,
  action: "save" | "unlock",
  reason: string,
  density: number,
  observation: DensityObservation,
): string => {
  const observationText = densityObservationText(locale, observation);
  if (locale === "zh_cn") {
    return `${action === "unlock" ? "无法解除浓度锁定" : "无法保存浓度"}：${reason}。${observationText} 本次打印使用浓度 ${density}；没有写入任何内容。`;
  }
  return `${action === "unlock" ? "Could not unlock the density" : "Could not save the density"}: ${reason}. ${observationText} This print uses density ${density}; nothing was written.`;
};

export const densityReadFailure = (
  locale: Locale,
  reason: string,
  density: number,
  observation: DensityObservation,
  problem?: PreviewPropsReadProblem,
): string => {
  const observationText = densityObservationText(locale, observation);
  // App-owned parse failures arrive tagged so they follow the interface
  // language; an untagged cause is external and stays verbatim.
  const cause = problem === undefined
    ? reason
    : previewPropsReadProblemText(locale, problem);
  if (locale === "zh_cn") {
    const separator = cause.endsWith("。") || cause.endsWith("：") ? "" : " ";
    return `${cause}${separator}浓度锁定状态未改变。${observationText} 本次打印使用浓度 ${density}；没有写入任何内容。`;
  }
  return `${cause} Density locking was not changed. ${observationText} This print uses density ${density}; nothing was written.`;
};

export const densityFailureText = (
  locale: Locale,
  failure: DensityFailure | null,
  density: number,
  observation: DensityObservation,
): string => {
  if (failure === null) return "";
  return failure.kind === "read"
    ? densityReadFailure(locale, failure.reason, density, observation, failure.problem)
    : densityWriteFailure(locale, failure.action, failure.reason, density, observation);
};
