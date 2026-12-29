import { localizedLabels } from "$/locale/interface_language";
import { LabelCode, type LabelTypeCode } from "$/printer-adapter/preferences";
import type { BatchIssue, PostProcessGroupId, PostProcessType } from "$/types";
import type { BatchQuantityIssue, BatchRowRangeIssue } from "$/utils/batch_data";
import { batchIssueText, dataDialogText, type DataDialogLabels } from "./data_dialog";
import { topbarText } from "./topbar";
import { printCancellationText, printFailureText } from "./print_failure";
import type { LabelTypeObservation } from "$/utils/label_type";
import type { PrintSpeed } from "$/utils/print_speed";
import { DEFAULT_PRINT_TASK_NAME, type PrintTaskObservation } from "$/utils/print_task";
import type { PrintCancellation, PrintFailure } from "$/utils/print_failure";
import type { QuantityObservation } from "$/utils/quantity_lock";
import { DEFAULT_POST_PROCESS, type PostProcessObservation } from "$/utils/post_process_lock";
import type { ThresholdNoticeState } from "$/utils/threshold_lock";
import { formatStrength, type StrengthNoticeState } from "$/utils/strength_lock";
import {
  formatScreentoneValue,
  type ScreentoneNoticeState,
} from "$/utils/screentone_lock";
import {
  formatContrastValue,
  type ContrastNoticeState,
} from "$/utils/contrast_lock";
import {
  densityFailureText,
  densityNoticeText,
  type DensityFailure,
  type DensityNoticeState,
  type DensityObservation,
} from "$/utils/density_lock_feedback";
import {
  printPreviewHeadWarningText,
  type PreviewHeadWarning,
} from "$/utils/printhead_warnings";

export type SpeedNoticeState = {
  speed: PrintSpeed;
  locked: boolean;
  savedSpeed: PrintSpeed | undefined;
  observation: "speed" | "none" | "unknown";
};

const atSpeed = (speed: PrintSpeed, low: string, normal: string): string =>
  speed === 0 ? low : normal;

export type PrintTaskNoticeState = {
  printTaskName: string;
  locked: boolean;
  savedPrintTaskName: string | undefined;
  detectedPrintTaskName: string | undefined;
  observation: PrintTaskObservation;
};

export type LabelTypeNoticeState = {
  labelType: LabelTypeCode;
  locked: boolean;
  savedLabelType: LabelTypeCode | undefined;
  rfidLabelType: LabelTypeCode | undefined;
  observation: LabelTypeObservation;
};

export type QuantityNoticeState = {
  copies: number;
  locked: boolean;
  savedQuantity: number | undefined;
  observation: QuantityObservation;
};

export type PostProcessNoticeState = {
  postProcess: PostProcessType;
  locked: boolean;
  autoFallback: boolean;
  savedPostProcess: PostProcessType | undefined;
  observation: PostProcessObservation;
  doubleColorSupported: boolean;
};

export type InvertMirrorNoticeState = {
  invert: boolean;
  mirror: boolean;
  vertical?: boolean;
};

export type SerpentineNoticeState = {
  serpentine: boolean;
  savedSerpentine: boolean | undefined;
};

const labelTypeNames = {
  zh_cn: {
    [LabelCode.Invalid]: "无效纸张",
    [LabelCode.WithGaps]: "间隙纸",
    [LabelCode.Black]: "黑标纸",
    [LabelCode.Continuous]: "连续纸",
    [LabelCode.Perforated]: "定孔纸",
    [LabelCode.Transparent]: "透明纸",
    [LabelCode.PvcTag]: "PVC",
    [LabelCode.BlackMarkGap]: "黑标间隙纸",
    [LabelCode.HeatShrinkTube]: "热缩管",
  },
  en: {
    [LabelCode.Invalid]: "Invalid",
    [LabelCode.WithGaps]: "With gaps",
    [LabelCode.Black]: "Black",
    [LabelCode.Continuous]: "Continuous",
    [LabelCode.Perforated]: "Perforated",
    [LabelCode.Transparent]: "Transparent",
    [LabelCode.PvcTag]: "PVC Tag",
    [LabelCode.BlackMarkGap]: "Black mark gap",
    [LabelCode.HeatShrinkTube]: "Heat shrink tube",
  },
} satisfies Record<"zh_cn" | "en", Record<LabelTypeCode, string>>;

const postProcessNames = {
  zh_cn: {
    threshold: "阈值化",
    threshold_rb: "红黑双阈值",
    atkinson: "Atkinson",
    floyd_steinberg: "Floyd–Steinberg",
    jjn: "Jarvis–Judice–Ninke",
    stucki: "Stucki",
    bayer2: "Bayer 2×2",
    bayer4: "Bayer 4×4",
    bayer8: "Bayer 8×8",
    bayer: "Bayer 8×8（可调阈值）",
    screentone: "网点",
    grayscale: "灰度",
  },
  en: {
    threshold: "Threshold",
    threshold_rb: "Threshold (red/black)",
    atkinson: "Atkinson",
    floyd_steinberg: "Floyd–Steinberg",
    jjn: "Jarvis–Judice–Ninke",
    stucki: "Stucki",
    bayer2: "Bayer 2×2",
    bayer4: "Bayer 4×4",
    bayer8: "Bayer 8×8",
    bayer: "Bayer 8×8 (adjustable threshold)",
    screentone: "Screentone",
    grayscale: "Grayscale",
  },
} satisfies Record<"zh_cn" | "en", Record<PostProcessType, string>>;

const postProcessGroupNames = {
  zh_cn: {
    basic: "基础处理",
    diffusion: "误差扩散",
    ordered: "有序抖动",
    other: "其他处理",
  },
  en: {
    basic: "Basic",
    diffusion: "Error diffusion",
    ordered: "Ordered dithering",
    other: "Other",
  },
} satisfies Record<"zh_cn" | "en", Record<PostProcessGroupId, string>>;

/** Render the print dialog's structured row-range reason with the exact
 *  values it validated, without changing the original English helper. */
const batchRowRangeIssueText = (
  issue: BatchRowRangeIssue,
  locale: "zh_cn" | "en",
): string => {
  // A cleared number field reaches the helper as undefined/NaN; keep the
  // employee's real values when present without printing that browser detail.
  const entered = (value: number): string =>
    typeof value === "number" && Number.isFinite(value) ? String(value) : "—";
  const range = (values: Exclude<BatchRowRangeIssue, { code: "no-rows" }>) => locale === "zh_cn"
    ? `起始行 ${entered(values.startRow)}，结束行 ${entered(values.endRow)}`
    : `From ${entered(values.startRow)}, To ${entered(values.endRow)}`;
  switch (issue.code) {
    case "no-rows":
      return locale === "zh_cn" ? "CSV 数据没有数据行。" : "CSV data has no data rows.";
    case "not-whole":
      return locale === "zh_cn"
        ? `行范围必须使用整数（${range(issue)}）。`
        : `Row range must use whole numbers (${range(issue)}).`;
    case "below-one":
      return locale === "zh_cn"
        ? `行范围必须从第 1 行或更大开始（${range(issue)}）。`
        : `Row range must start at 1 or higher (${range(issue)}).`;
    case "end-after-last":
      return locale === "zh_cn"
        ? `结束行必须不晚于最后一个数据行（第 ${issue.lastRow} 行；${range(issue)}）。`
        : `To row must be at or before the last data row (${issue.lastRow}) (${range(issue)}).`;
    case "start-after-end":
      return locale === "zh_cn"
        ? `起始行必须小于或等于结束行（${range(issue)}）。`
        : `From row must be less than or equal to To row (${range(issue)}).`;
    case "start-after-last":
      return locale === "zh_cn"
        ? `起始行必须不晚于最后一个数据行（第 ${issue.lastRow} 行；${range(issue)}）。`
        : `From row must be at or before the last data row (${issue.lastRow}) (${range(issue)}).`;
  }
};

const batchZeroRowsText = (
  startRow: number,
  endRow: number,
  locale: "zh_cn" | "en",
): string => locale === "zh_cn"
  ? `所选行（第 ${startRow}–${endRow} 行）没有可打印标签，因为 $times 为 0。`
  : `The selected rows (${startRow}–${endRow}) produce no labels because $times is zero.`;

/** Print-preview parse reasons. The unsafe-$times reason keeps the exact
 *  source text: Number has already rounded it, so it can only come from the
 *  structured issue. Parser-facing diagnostics keep their historical wording. */
const batchPrintIssueText = (issue: BatchIssue, locale: "zh_cn" | "en"): string =>
  issue.code === "times-unsafe"
    ? locale === "zh_cn"
      ? `第 ${issue.row} 行的 $times 值“${issue.value}”超出安全整数范围。`
      : `Row ${issue.row} has an unsafe $times value "${issue.value}".`
    : batchIssueText(issue, locale);

export type PrintDialogLabels = {
  title: string;
  close: string;
  cancel: string;
  cancelBusy: string;
  lastJob: string;
  unsent: string;
  cancellation: (details: PrintCancellation) => string;
  failure: (failure: PrintFailure | undefined) => string;
  noPrinter: string;
  updatingPreview: string;
  missingFonts: (families: readonly string[]) => string;
  previewHeadWarning: (warning: PreviewHeadWarning) => string;
  sending: string;
  sendingProgress: (progress: number) => string;
  printing: (progress: number) => string;
  printerFallback: string;
  connectedPrinter: string;
  speed: string;
  speedLow: string;
  speedNormal: string;
  speedLock: string;
  speedLocked: string;
  speedNotice: (state: SpeedNoticeState) => string;
  speedReadFailure: (state: SpeedNoticeState) => string;
  speedWriteFailure: (action: "save" | "unlock", state: SpeedNoticeState) => string;
  labelType: string;
  labelTypes: Record<LabelTypeCode, string>;
  labelTypeLock: string;
  labelTypeLocked: string;
  labelTypeNotice: (state: LabelTypeNoticeState) => string;
  labelTypeReadFailure: (state: LabelTypeNoticeState) => string;
  labelTypeWriteFailure: (action: "save" | "unlock", state: LabelTypeNoticeState) => string;
  printTask: string;
  activeTransforms: (names: string) => string;
  compatibility: string;
  taskType: string;
  compatibilityHelp: string;
  processingMode: string;
  automaticTask: string;
  manualTask: string;
  defaultTask: string;
  autoDetection: (detected: string | undefined, fallback: string) => string;
  colorFallback: string;
  printTaskLock: string;
  printTaskLocked: string;
  printTaskNotice: (state: PrintTaskNoticeState) => string;
  printTaskReadFailure: (state: PrintTaskNoticeState) => string;
  printTaskWriteFailure: (action: "save" | "unlock", state: PrintTaskNoticeState) => string;
  copies: string;
  invalidCopies: string;
  checkCopies: string;
  decreaseCopies: string;
  increaseCopies: string;
  copiesLock: string;
  copiesLocked: string;
  copiesNotice: (state: QuantityNoticeState) => string;
  copiesReadFailure: (state: QuantityNoticeState) => string;
  copiesWriteFailure: (action: "save" | "unlock", state: QuantityNoticeState) => string;
  postProcessLock: string;
  postProcessLocked: string;
  postProcessNotice: (state: PostProcessNoticeState) => string;
  postProcessReadFailure: (state: PostProcessNoticeState) => string;
  postProcessWriteFailure: (action: "save" | "unlock", state: PostProcessNoticeState) => string;
  invertMirrorReadFailure: (state: InvertMirrorNoticeState) => string;
  serpentineReadFailure: (state: SerpentineNoticeState) => string;
  serpentineWriteFailure: (state: SerpentineNoticeState) => string;
  dithering: string;
  threshold: string;
  thresholdRed: string;
  thresholdLock: string;
  thresholdLocked: string;
  thresholdNotice: (state: ThresholdNoticeState) => string;
  thresholdReadFailure: (state: ThresholdNoticeState) => string;
  thresholdWriteFailure: (action: "save" | "unlock", state: ThresholdNoticeState) => string;
  thresholdRedLock: string;
  thresholdRedLocked: string;
  thresholdRedNotice: (state: ThresholdNoticeState) => string;
  thresholdRedReadFailure: (state: ThresholdNoticeState) => string;
  thresholdRedWriteFailure: (action: "save" | "unlock", state: ThresholdNoticeState) => string;
  strength: string;
  strengthLock: string;
  strengthLocked: string;
  strengthNotice: (state: StrengthNoticeState) => string;
  strengthReadFailure: (state: StrengthNoticeState) => string;
  strengthWriteFailure: (action: "save" | "unlock", state: StrengthNoticeState) => string;
  dotSizeLock: string;
  dotSizeLocked: string;
  dotSizeNotice: (state: ScreentoneNoticeState) => string;
  dotSizeReadFailure: (state: ScreentoneNoticeState) => string;
  dotSizeWriteFailure: (action: "save" | "unlock", state: ScreentoneNoticeState) => string;
  angleLock: string;
  angleLocked: string;
  angleNotice: (state: ScreentoneNoticeState) => string;
  angleReadFailure: (state: ScreentoneNoticeState) => string;
  angleWriteFailure: (action: "save" | "unlock", state: ScreentoneNoticeState) => string;
  contrastLock: string;
  contrastLocked: string;
  contrastNotice: (state: ContrastNoticeState) => string;
  contrastReadFailure: (state: ContrastNoticeState) => string;
  contrastWriteFailure: (action: "save" | "unlock", state: ContrastNoticeState) => string;
  brightnessLock: string;
  brightnessLocked: string;
  brightnessNotice: (state: ContrastNoticeState) => string;
  brightnessReadFailure: (state: ContrastNoticeState) => string;
  brightnessWriteFailure: (action: "save" | "unlock", state: ContrastNoticeState) => string;
  density: string;
  densityRange: (min: number, max: number, single: boolean) => string;
  decreaseDensity: string;
  increaseDensity: string;
  densityInputLabel: (min: number, max: number) => string;
  densityLock: string;
  densityLocked: string;
  densityNotice: (state: DensityNoticeState) => string;
  densityFailure: (
    failure: DensityFailure,
    density: number,
    observation: DensityObservation,
  ) => string;
  offset: string;
  offsetUnit: string;
  offsetAxis: (axis: "x" | "y") => string;
  offsetAxisLabel: (axis: "x" | "y") => string;
  offsetSaveWithLabel: string;
  offsetInputInvalid: (axis: "x" | "y") => string;
  offsetInputEmpty: (axis: "x" | "y") => string;
  offsetInputNotFinite: (axis: "x" | "y") => string;
  serpentine: string;
  dotSize: string;
  angle: string;
  contrast: string;
  brightness: string;
  invert: string;
  mirror: string;
  verticalMirror: string;
  on: string;
  off: string;
  reviewAmbiguousText: string;
  reviewAmbiguousAction: string;
  setupCsvText: string;
  setupCsvAction: string;
  batchScope: string;
  batchAllRows: string;
  batchRowRange: string;
  picker: {
    title: string;
    table: DataDialogLabels["table"];
    clear: string;
    empty: string;
    zero: string;
    summary: (checked: number, effective: number, total: number) => string;
  };
  batchFromRow: string;
  batchToRow: string;
  batchIssue: (issue: BatchIssue) => string;
  batchRangeIssue: (issue: BatchRowRangeIssue) => string;
  batchQuantityIssue: (issue: BatchQuantityIssue) => string;
  batchZeroRows: (startRow: number, endRow: number) => string;
  batchInvalid: string;
  batchChanged: string;
  rowPrevious: string;
  rowNext: string;
  rowPosition: (sourceRow: number, totalRows: number) => string;
  pdfPagesSummary: (pages: number, copies: number, total: number) => string;
  pdfCsvModeSummary: (sourcePage: number, rows: number, total: number) => string;
  pdfSourcePage: (sourcePage: number) => string;
  pdfRowPosition: (sourcePage: number, position: number, total: number) => string;
  pdfCsvConflictTitle: string;
  pdfCsvConflictHint: string;
  pdfCsvUsePages: string;
  pdfCsvUsePagesHint: string;
  pdfCsvUseCsv: string;
  pdfCsvUseCsvHint: string;
  pdfInvalidState: (sourcePage?: number) => string;
  pdfHiddenBase: (sourcePage: number) => string;
  batchCurrentRow: (row: number, progress: number, sourcePage?: number) => string;
  labelCount: (count: number) => string;
  printLabelCount: (count: number) => string;
  previewTitle: (mode: string) => string;
  grayscalePreviewTitle: string;
  doubleColorPreviewTitle: (mode: string) => string;
  modeGroups: Record<PostProcessGroupId, string>;
  modes: Record<PostProcessType, string>;
};

export const printDialogText = {
  zh_cn: {
    title: "打印",
    close: "关闭打印对话框",
    cancel: "取消",
    cancelBusy: "取消打印",
    lastJob: "上次任务",
    unsent: "最近一次尝试未发送",
    cancellation: (details) => printCancellationText("zh_cn", details),
    failure: (failure) => printFailureText("zh_cn", failure),
    noPrinter: "未连接打印机",
    updatingPreview: "正在更新预览…",
    missingFonts: (families) => `无法确认字体 ${families.join("、")} 是否可用。预览和打印可能使用回退字体。`,
    previewHeadWarning: (warning) => printPreviewHeadWarningText("zh_cn", warning),
    sending: "正在发送…",
    sendingProgress: (progress: number) => `正在发送 ${progress}%`,
    printing: (progress: number) => `正在打印 ${progress}%`,
    printerFallback: "打印机",
    connectedPrinter: topbarText.zh_cn.connectedPrinter,
    speed: "打印速度",
    speedLow: "低速（高质量）",
    speedNormal: "正常速度",
    speedLock: "锁定速度",
    speedLocked: "速度已锁定",
    speedNotice: ({ speed, locked, savedSpeed, observation }) => {
      if (observation === "unknown") {
        return locked
          ? `本次打印使用${atSpeed(speed, "低速（高质量）", "正常速度")}。速度保持锁定，但无法确认存储的偏好；下次打开会重新读取已保存的设置。`
          : `本次打印使用${atSpeed(speed, "低速（高质量）", "正常速度")}。无法确认先前是否记忆了速度；下次打开会重新读取已保存的设置。`;
      }
      if (!locked) {
        if (observation === "none" || savedSpeed === undefined) {
          return "速度未记忆；本次打印只使用所选值。";
        }
        return `本次打印使用${atSpeed(speed, "低速（高质量）", "正常速度")}。速度未锁定，存储的偏好当前为${atSpeed(savedSpeed, "低速（高质量）", "正常速度")}，下次打开沿用。`;
      }
      if (observation === "none" || savedSpeed === undefined) {
        return `本次打印使用${atSpeed(speed, "低速（高质量）", "正常速度")}。存储的偏好当前没有速度，下次打开使用正常速度。`;
      }
      if (savedSpeed !== speed) {
        return `本次打印使用${atSpeed(speed, "低速（高质量）", "正常速度")}。存储的偏好当前为${atSpeed(savedSpeed, "低速（高质量）", "正常速度")}，下次打开沿用。`;
      }
      return `速度已锁定为${atSpeed(speed, "低速（高质量）", "正常速度")}，下次打开沿用。`;
    },
    speedReadFailure: ({ speed }) =>
      `已保存的打印预览设置无法读取，因此无法确认先前是否记忆了速度。速度锁定状态未改变；本次打印使用${atSpeed(speed, "低速（高质量）", "正常速度")}，没有写入任何内容。下次打开会重新读取已保存的设置。`,
    speedWriteFailure: (action, { speed, locked, savedSpeed, observation }) => {
      const current = atSpeed(speed, "低速（高质量）", "正常速度");
      const lock = action === "unlock"
        ? "速度保持锁定"
        : locked ? "速度保持锁定" : "速度仍未锁定";
      const future = observation === "unknown"
        ? "下次打开会重新读取已保存的设置。"
        : observation === "none" || savedSpeed === undefined
          ? "存储的偏好当前没有速度，下次打开使用正常速度。"
          : `存储的偏好当前为${atSpeed(savedSpeed, "低速（高质量）", "正常速度")}，下次打开沿用。`;
      return `${action === "unlock" ? "无法解除速度锁定" : "无法保存速度"}。本次打印使用${current}，没有写入任何内容；${lock}，${future}`;
    },
    labelType: "标签类型",
    labelTypes: labelTypeNames.zh_cn,
    labelTypeLock: "锁定标签类型",
    labelTypeLocked: "标签类型已锁定",
    labelTypeNotice: ({ labelType, locked, savedLabelType, rfidLabelType, observation }) => {
      const names = localizedLabels(labelTypeNames, "zh_cn");
      const current = names[labelType];
      const fallback = names[rfidLabelType ?? LabelCode.WithGaps];
      if (observation === "unknown") {
        return locked
          ? `本次打印使用${current}。标签类型保持锁定，但无法确认存储的偏好；下次打开会重新读取已保存的设置。`
          : `本次打印使用${current}。无法确认先前是否记忆了标签类型；下次打开会重新读取已保存的设置。`;
      }
      if (!locked) {
        return `本次打印使用${current}。标签类型未锁定，下次打开使用${fallback}。`;
      }
      if (savedLabelType === undefined) {
        return `本次打印使用${current}。存储的偏好当前没有标签类型，下次打开使用${fallback}。`;
      }
      if (savedLabelType !== labelType) {
        return `本次打印使用${current}。存储的偏好当前为${names[savedLabelType]}，下次打开沿用。`;
      }
      return `标签类型已锁定为${current}，下次打开沿用。`;
    },
    labelTypeReadFailure: ({ labelType, rfidLabelType }) => {
      const names = localizedLabels(labelTypeNames, "zh_cn");
      const fallback = names[rfidLabelType ?? LabelCode.WithGaps];
      return `已保存的打印预览设置无法读取，因此无法确认先前是否记忆了标签类型。标签类型锁定状态未改变；本次打印使用${names[labelType]}，没有写入任何内容。下次打开会重新读取已保存的设置，并在没有记忆时使用${fallback}。`;
    },
    labelTypeWriteFailure: (action, { labelType, locked, savedLabelType, rfidLabelType, observation }) => {
      const names = localizedLabels(labelTypeNames, "zh_cn");
      const current = names[labelType];
      const fallback = names[rfidLabelType ?? LabelCode.WithGaps];
      const lock = action === "unlock"
        ? "标签类型保持锁定"
        : locked ? "标签类型保持锁定" : "标签类型仍未锁定";
      const future = observation === "unknown"
        ? "下次打开会重新读取已保存的设置。"
        : savedLabelType === undefined
          ? `存储的偏好当前没有标签类型，下次打开使用${fallback}。`
          : `存储的偏好当前为${names[savedLabelType]}，下次打开沿用。`;
      return `${action === "unlock" ? "无法解除标签类型锁定" : "无法保存标签类型"}。本次打印使用${current}，没有写入任何内容；${lock}，${future}`;
    },
    printTask: "打印任务",
    activeTransforms: names => `已开启${names}。`,
    compatibility: "打印兼容性",
    taskType: "任务类型",
    compatibilityHelp: "通常无需更改，仅在打印异常时手动选择。",
    processingMode: "处理方式",
    automaticTask: "自动",
    manualTask: "手动",
    defaultTask: "默认",
    autoDetection: (detected, fallback) => detected ? `自动识别（${detected}）` : `自动识别（未识别，默认 ${fallback}）`,
    colorFallback: "当前任务类型不支持红黑双阈值，已切回阈值化。",
    printTaskLock: "锁定打印任务",
    printTaskLocked: "打印任务已锁定",
    printTaskNotice: ({ printTaskName, locked, savedPrintTaskName, detectedPrintTaskName, observation }) => {
      const fallback = detectedPrintTaskName !== undefined
        ? `检测到的 ${detectedPrintTaskName}`
        : `默认的 ${DEFAULT_PRINT_TASK_NAME}`;
      if (observation === "unknown") {
        return locked
          ? `本次打印使用 ${printTaskName}。打印任务保持锁定，但无法确认存储的偏好；下次打开会重新读取已保存的设置。`
          : `本次打印使用 ${printTaskName}。无法确认先前是否记忆了打印任务；下次打开会重新读取已保存的设置。`;
      }
      if (!locked) {
        return `本次打印使用 ${printTaskName}。打印任务未锁定，下次打开使用${fallback}。`;
      }
      if (savedPrintTaskName === undefined) {
        return `本次打印使用 ${printTaskName}。存储的偏好当前没有打印任务，下次打开使用${fallback}。`;
      }
      if (savedPrintTaskName !== printTaskName) {
        return `本次打印使用 ${printTaskName}。存储的偏好当前为 ${savedPrintTaskName}，下次打开沿用。`;
      }
      return `打印任务已锁定为 ${printTaskName}，下次打开沿用。`;
    },
    printTaskReadFailure: ({ printTaskName, detectedPrintTaskName }) => {
      const fallback = detectedPrintTaskName !== undefined
        ? `检测到的 ${detectedPrintTaskName}`
        : `默认的 ${DEFAULT_PRINT_TASK_NAME}`;
      return `已保存的打印预览设置无法读取，因此无法确认先前是否记忆了打印任务。打印任务锁定状态未改变；本次打印使用 ${printTaskName}，没有写入任何内容。下次打开会重新读取已保存的设置，并在没有记忆时使用${fallback}。`;
    },
    printTaskWriteFailure: (action, {
      printTaskName, locked, savedPrintTaskName, detectedPrintTaskName, observation,
    }) => {
      const fallback = detectedPrintTaskName !== undefined
        ? `检测到的 ${detectedPrintTaskName}`
        : `默认的 ${DEFAULT_PRINT_TASK_NAME}`;
      const lock = action === "unlock"
        ? "打印任务保持锁定"
        : locked ? "打印任务保持锁定" : "打印任务仍未锁定";
      const future = observation === "unknown"
        ? "下次打开会重新读取已保存的设置。"
        : savedPrintTaskName === undefined
          ? `存储的偏好当前没有打印任务，下次打开使用${fallback}。`
          : `存储的偏好当前为 ${savedPrintTaskName}，下次打开沿用。`;
      return `${action === "unlock" ? "无法解除打印任务锁定" : "无法保存打印任务"}。本次打印使用 ${printTaskName}，没有写入任何内容；${lock}，${future}`;
    },
    copies: "份数",
    invalidCopies: "请输入 1 到 99 之间的整数。",
    checkCopies: "请检查份数",
    decreaseCopies: "减少份数",
    increaseCopies: "增加份数",
    copiesLock: "锁定份数",
    copiesLocked: "份数已锁定",
    copiesNotice: ({ copies, locked, savedQuantity, observation }) => {
      if (observation.kind === "unknown") {
        return locked
          ? `本次打印使用 ${copies} 份。份数保持锁定，但无法确认存储的偏好；下次打开会重新读取已保存的设置。`
          : `本次打印使用 ${copies} 份。无法确认先前是否记忆了份数；下次打开会重新读取已保存的设置。`;
      }
      if (observation.kind === "invalid") {
        return `存储的份数 ${observation.value} 无法使用（必须为 1–99 的整数），其他有效偏好保持不变。本次打印使用 ${copies} 份；下次打开仍会重新检查已保存的份数。`;
      }
      if (!locked) {
        if (savedQuantity === undefined) {
          return "份数未记忆；本次打印只使用所选值。";
        }
        return `本次打印使用 ${copies} 份。份数未锁定，存储的偏好当前为 ${savedQuantity} 份，下次打开沿用。`;
      }
      if (savedQuantity === undefined) {
        return `本次打印使用 ${copies} 份。存储的偏好当前没有份数，下次打开使用默认的 1 份。`;
      }
      if (savedQuantity !== copies) {
        return `本次打印使用 ${copies} 份。存储的偏好当前为 ${savedQuantity} 份，下次打开沿用。`;
      }
      return `份数已锁定为 ${copies}，下次打开沿用。`;
    },
    copiesReadFailure: ({ copies }) =>
      `已保存的打印预览设置无法读取，因此无法确认先前是否记忆了份数。份数锁定状态未改变；本次打印使用 ${copies} 份，没有写入任何内容。下次打开会重新读取已保存的设置。`,
    copiesWriteFailure: (action, { copies, locked, savedQuantity, observation }) => {
      const lock = action === "unlock"
        ? "份数保持锁定"
        : locked ? "份数保持锁定" : "份数仍未锁定";
      const future = observation.kind === "unknown"
        ? "下次打开会重新读取已保存的设置。"
        : observation.kind === "invalid"
          ? `存储的份数 ${observation.value} 无效，下次打开会重新检查。`
          : savedQuantity === undefined
            ? "存储的偏好当前没有份数，下次打开使用默认的 1 份。"
            : `存储的偏好当前为 ${savedQuantity} 份，下次打开沿用。`;
      return `${action === "unlock" ? "无法解除份数锁定" : "无法保存份数"}。本次打印使用 ${copies} 份，没有写入任何内容；${lock}，${future}`;
    },
    postProcessLock: "锁定印前模式",
    postProcessLocked: "印前模式已锁定",
    postProcessNotice: ({ postProcess, locked, autoFallback, savedPostProcess, observation, doubleColorSupported }) => {
      const names = localizedLabels(postProcessNames, "zh_cn");
      const current = names[postProcess];
      const fallback = names[DEFAULT_POST_PROCESS];
      if (observation === "unknown") {
        return locked
          ? `本次打印使用${current}。印前模式保持锁定，但无法确认存储的偏好；下次打开会重新读取已保存的设置。`
          : `本次打印使用${current}。无法确认先前是否记忆了印前模式；下次打开会重新读取已保存的设置。`;
      }
      if (autoFallback && !doubleColorSupported && postProcess === "threshold") {
        if (savedPostProcess === undefined) {
          return `当前打印任务不支持红黑双色，本次打印使用${current}。印前模式未记忆，下次打开使用默认的${fallback}。`;
        }
        if (locked) {
          return `当前打印任务不支持红黑双色，本次打印使用${current}。存储的偏好仍为${names[savedPostProcess]}，下次在支持的任务上打开时沿用。`;
        }
        return `当前打印任务不支持红黑双色，本次打印使用${current}。印前模式未锁定，存储的偏好当前为${names[savedPostProcess]}，下次打开沿用。`;
      }
      if (!locked) {
        if (savedPostProcess === undefined) {
          return `印前模式未记忆；本次打印只使用所选值。下次打开使用默认的${fallback}。`;
        }
        return `本次打印使用${current}。印前模式未锁定，存储的偏好当前为${names[savedPostProcess]}，下次打开沿用。`;
      }
      if (savedPostProcess === undefined) {
        return `本次打印使用${current}。存储的偏好当前没有印前模式，下次打开使用默认的${fallback}。`;
      }
      if (savedPostProcess !== postProcess) {
        return `本次打印使用${current}。存储的偏好当前为${names[savedPostProcess]}，下次打开沿用。`;
      }
      return `印前模式已锁定为${current}，下次打开沿用。`;
    },
    postProcessReadFailure: ({ postProcess }) => {
      const names = localizedLabels(postProcessNames, "zh_cn");
      return `已保存的打印预览设置无法读取，因此无法确认先前是否记忆了印前模式。印前模式锁定状态未改变；本次打印使用${names[postProcess]}，没有写入任何内容。下次打开会重新读取已保存的设置，并在没有记忆时使用默认的${names[DEFAULT_POST_PROCESS]}。`;
    },
    postProcessWriteFailure: (action, { postProcess, locked, savedPostProcess, observation }) => {
      const names = localizedLabels(postProcessNames, "zh_cn");
      const current = names[postProcess];
      const lock = action === "unlock"
        ? "印前模式保持锁定"
        : locked ? "印前模式保持锁定" : "印前模式仍未锁定";
      const future = observation === "unknown"
        ? "下次打开会重新读取已保存的设置。"
        : savedPostProcess === "threshold_rb"
          ? `存储的偏好仍为${names[savedPostProcess]}，仅在支持红黑双色的打印任务上沿用。`
          : savedPostProcess === undefined
            ? `存储的偏好当前没有印前模式，下次打开使用默认的${names[DEFAULT_POST_PROCESS]}。`
            : `存储的偏好当前为${names[savedPostProcess]}，下次打开沿用。`;
      return `${action === "unlock" ? "无法解除印前模式锁定" : "无法保存印前模式"}。本次打印使用${current}，没有写入任何内容；${lock}，${future}`;
    },
    invertMirrorReadFailure: ({ invert, mirror, vertical }) =>
      `已保存的打印预览设置无法读取，因此无法确认旧的反相和${vertical ? "垂直" : "水平"}镜像设置。本次打印使用反相：${invert ? "开" : "关"}、${vertical ? "垂直" : "水平"}镜像：${mirror ? "开" : "关"}，没有写入任何内容。下次打开会重新读取已保存的设置。`,
    serpentineReadFailure: ({ serpentine }) =>
      `已保存的打印预览设置无法读取，因此无法确认旧的蛇形扫描设置。本次打印使用蛇形扫描：${serpentine ? "开" : "关"}，没有写入任何内容。下次打开会重新读取已保存的设置。`,
    serpentineWriteFailure: ({ serpentine, savedSerpentine }) =>
      `无法保存蛇形扫描。本次打印使用蛇形扫描：${serpentine ? "开" : "关"}，没有写入任何内容；存储的偏好当前为${savedSerpentine ? "开" : "关"}，下次打开沿用。`,
    dithering: "印前处理",
    threshold: "打印阈值",
    thresholdRed: "红色阈值",
    thresholdLock: "锁定阈值",
    thresholdLocked: "阈值已锁定",
    thresholdNotice: ({ value, locked, savedValue, observation }) => {
      if (observation.kind === "unknown") {
        return locked
          ? `本次打印使用 ${value}。阈值保持锁定，但无法确认存储的偏好；下次打开会重新读取已保存的设置。`
          : `本次打印使用 ${value}。无法确认先前是否记忆了阈值；下次打开会重新读取已保存的设置。`;
      }
      if (observation.kind === "invalid") {
        return `存储的阈值 ${String(observation.value)} 无法使用（必须为 1–255），其他有效偏好保持不变。本次打印使用 ${value}；下次打开仍会重新检查已保存的阈值。`;
      }
      if (!locked) {
        if (savedValue === undefined) {
          return "阈值未记忆；本次打印只使用所选值。";
        }
        return `本次打印使用 ${value}。阈值未锁定，存储的偏好当前为 ${savedValue}，下次打开沿用。`;
      }
      if (savedValue === undefined) {
        return `本次打印使用 ${value}。存储的偏好当前没有阈值，下次打开使用默认的 140。`;
      }
      if (savedValue !== value) {
        return `本次打印使用 ${value}。存储的偏好当前为 ${savedValue}，下次打开沿用。`;
      }
      return `阈值已锁定为 ${value}，下次打开沿用。`;
    },
    thresholdReadFailure: ({ value }) =>
      `已保存的打印预览设置无法读取，因此无法确认先前是否记忆了阈值。阈值锁定状态未改变；本次打印使用 ${value}，没有写入任何内容。下次打开会重新读取已保存的设置，并在没有记忆时使用默认的 140。`,
    thresholdWriteFailure: (action, { value, locked, savedValue, observation }) => {
      const lock = action === "unlock"
        ? "阈值保持锁定"
        : locked ? "阈值保持锁定" : "阈值仍未锁定";
      const future = observation.kind === "unknown"
        ? "下次打开会重新读取已保存的设置。"
        : savedValue === undefined
          ? "存储的偏好当前没有阈值，下次打开使用默认的 140。"
          : `存储的偏好当前为 ${savedValue}，下次打开沿用。`;
      return `${action === "unlock" ? "无法解除阈值锁定" : "无法保存阈值"}。本次打印使用 ${value}，没有写入任何内容；${lock}，${future}`;
    },
    thresholdRedLock: "锁定红色阈值",
    thresholdRedLocked: "红色阈值已锁定",
    thresholdRedNotice: ({ value, locked, savedValue, observation }) => {
      if (observation.kind === "unknown") {
        return locked
          ? `本次打印使用红色阈值 ${value}。红色阈值保持锁定，但无法确认存储的偏好；下次打开会重新读取已保存的设置。`
          : `本次打印使用红色阈值 ${value}。无法确认先前是否记忆了红色阈值；下次打开会重新读取已保存的设置。`;
      }
      if (observation.kind === "invalid") {
        return `存储的红色阈值 ${String(observation.value)} 无法使用（必须为 1–255），其他有效偏好保持不变。本次打印使用 ${value}；下次打开仍会重新检查已保存的红色阈值。`;
      }
      if (!locked) {
        if (savedValue === undefined) {
          return "红色阈值未记忆；本次打印只使用所选值。";
        }
        return `本次打印使用红色阈值 ${value}。红色阈值未锁定，存储的偏好当前为 ${savedValue}，下次打开沿用。`;
      }
      if (savedValue === undefined) {
        return `本次打印使用红色阈值 ${value}。存储的偏好当前没有红色阈值，下次打开使用默认的 100。`;
      }
      if (savedValue !== value) {
        return `本次打印使用红色阈值 ${value}。存储的偏好当前为 ${savedValue}，下次打开沿用。`;
      }
      return `红色阈值已锁定为 ${value}，下次打开沿用。`;
    },
    thresholdRedReadFailure: ({ value }) =>
      `已保存的打印预览设置无法读取，因此无法确认先前是否记忆了红色阈值。红色阈值锁定状态未改变；本次打印使用 ${value}，没有写入任何内容。下次打开会重新读取已保存的设置，并在没有记忆时使用默认的 100。`,
    thresholdRedWriteFailure: (action, { value, locked, savedValue, observation }) => {
      const lock = action === "unlock"
        ? "红色阈值保持锁定"
        : locked ? "红色阈值保持锁定" : "红色阈值仍未锁定";
      const future = observation.kind === "unknown"
        ? "下次打开会重新读取已保存的设置。"
        : savedValue === undefined
          ? "存储的偏好当前没有红色阈值，下次打开使用默认的 100。"
          : `存储的偏好当前为 ${savedValue}，下次打开沿用。`;
      return `${action === "unlock" ? "无法解除红色阈值锁定" : "无法保存红色阈值"}。本次打印使用 ${value}，没有写入任何内容；${lock}，${future}`;
    },
    strength: "扩散强度",
    strengthLock: "锁定扩散强度",
    strengthLocked: "扩散强度已锁定",
    strengthNotice: ({ value, locked, savedValue, observation }) => {
      const current = formatStrength(value);
      if (observation.kind === "unknown") {
        return locked
          ? `本次打印使用扩散强度 ${current}。强度保持锁定，但无法确认存储的偏好；下次打开会重新读取已保存的设置。`
          : `本次打印使用扩散强度 ${current}。无法确认先前是否记忆了强度；下次打开会重新读取已保存的设置。`;
      }
      if (observation.kind === "invalid") {
        return `已保存的扩散强度 ${String(observation.value)} 无法使用（必须在 0 到 1.5 之间），其他有效偏好保持不变。本次打印使用 ${current}；下次打开会重新检查已保存的强度。`;
      }
      if (!locked) {
        if (observation.kind === "none" || savedValue === undefined) {
          return "扩散强度未记忆；本次打印只使用所选值。";
        }
        return `本次打印使用扩散强度 ${current}。强度未锁定，存储的偏好当前为 ${formatStrength(savedValue)}，下次打开沿用。`;
      }
      if (observation.kind === "none" || savedValue === undefined) {
        return `本次打印使用扩散强度 ${current}。存储的偏好当前没有强度，下次打开使用默认值 1。`;
      }
      if (savedValue !== value) {
        return `本次打印使用扩散强度 ${current}。存储的偏好当前为 ${formatStrength(savedValue)}，下次打开沿用。`;
      }
      return `扩散强度已锁定为 ${current}，下次打开沿用。`;
    },
    strengthReadFailure: ({ value }) =>
      `已保存的打印预览设置无法读取，因此无法确认先前是否记忆了扩散强度。强度锁定状态未改变；本次打印使用 ${formatStrength(value)}，没有写入任何内容。下次打开会重新读取已保存的设置，并在没有记忆时使用默认值 1。`,
    strengthWriteFailure: (action, { value, locked, savedValue, observation }) => {
      const current = formatStrength(value);
      const lock = action === "unlock"
        ? "强度保持锁定"
        : locked ? "强度保持锁定" : "强度仍未锁定";
      const future = observation.kind === "unknown"
        ? "下次打开会重新读取已保存的设置。"
        : observation.kind === "none" || savedValue === undefined
          ? "存储的偏好当前没有强度，下次打开使用默认值 1。"
          : `存储的偏好当前为 ${formatStrength(savedValue)}，下次打开沿用。`;
      return `${action === "unlock" ? "无法解除扩散强度锁定" : "无法保存扩散强度"}。本次打印使用 ${current}，没有写入任何内容；${lock}，${future}`;
    },
    dotSizeLock: "锁定点尺寸",
    dotSizeLocked: "点尺寸已锁定",
    dotSizeNotice: ({ value, locked, savedValue, observation }) => {
      const current = formatScreentoneValue(value);
      if (observation.kind === "unknown") {
        return locked
          ? `本次打印使用点尺寸 ${current}。点尺寸保持锁定，但无法确认存储的偏好；下次打开会重新读取已保存的设置。`
          : `本次打印使用点尺寸 ${current}。无法确认先前是否记忆了点尺寸；下次打开会重新读取已保存的设置。`;
      }
      if (observation.kind === "outOfRange") {
        return `已保存的点尺寸 ${formatScreentoneValue(observation.value)} 可以读取，但超出当前控件的 1–20 范围，无法使用；旧数据和其他有效偏好保持不变。本次打印使用 ${current}；下次打开仍会重新检查已保存的点尺寸。`;
      }
      if (observation.kind === "invalid") {
        return `存储的点尺寸 ${String(observation.value)} 无法使用（必须为 1–20），其他有效偏好保持不变。本次打印使用 ${current}；下次打开仍会重新检查已保存的点尺寸。`;
      }
      if (!locked) {
        if (savedValue === undefined) {
          return "点尺寸未记忆；本次打印只使用所选值。";
        }
        return `本次打印使用点尺寸 ${current}。点尺寸未锁定，存储的偏好当前为 ${formatScreentoneValue(savedValue)}，下次打开沿用。`;
      }
      if (savedValue === undefined) {
        return `本次打印使用点尺寸 ${current}。存储的偏好当前没有点尺寸，下次打开使用默认的 5。`;
      }
      if (savedValue !== value) {
        return `本次打印使用点尺寸 ${current}。存储的偏好当前为 ${formatScreentoneValue(savedValue)}，下次打开沿用。`;
      }
      return `点尺寸已锁定为 ${current}，下次打开沿用。`;
    },
    dotSizeReadFailure: ({ value }) =>
      `已保存的打印预览设置无法读取，因此无法确认先前是否记忆了点尺寸。点尺寸锁定状态未改变；本次打印使用 ${formatScreentoneValue(value)}，没有写入任何内容。下次打开会重新读取已保存的设置，并在没有记忆时使用默认的 5。`,
    dotSizeWriteFailure: (action, { value, locked, savedValue, observation }) => {
      const current = formatScreentoneValue(value);
      const lock = action === "unlock"
        ? "点尺寸保持锁定"
        : locked ? "点尺寸保持锁定" : "点尺寸仍未锁定";
      const future = observation.kind === "unknown"
        ? "下次打开会重新读取已保存的设置。"
        : observation.kind === "outOfRange"
          ? `存储的偏好当前为 ${formatScreentoneValue(observation.value)}，超出控件的 1–20 范围，下次打开仍会重新检查。`
          : observation.kind === "invalid"
            ? `存储的偏好当前为 ${String(observation.value)}，无法使用，下次打开仍会重新检查。`
            : savedValue === undefined
              ? "存储的偏好当前没有点尺寸，下次打开使用默认的 5。"
              : `存储的偏好当前为 ${formatScreentoneValue(savedValue)}，下次打开沿用。`;
      return `${action === "unlock" ? "无法解除点尺寸锁定" : "无法保存点尺寸"}。本次打印使用 ${current}，没有写入任何内容；${lock}，${future}`;
    },
    angleLock: "锁定角度",
    angleLocked: "角度已锁定",
    angleNotice: ({ value, locked, savedValue, observation }) => {
      const current = `${formatScreentoneValue(value)}°`;
      if (observation.kind === "unknown") {
        return locked
          ? `本次打印使用角度 ${current}。角度保持锁定，但无法确认存储的偏好；下次打开会重新读取已保存的设置。`
          : `本次打印使用角度 ${current}。无法确认先前是否记忆了角度；下次打开会重新读取已保存的设置。`;
      }
      if (observation.kind === "outOfRange") {
        return `已保存的角度 ${formatScreentoneValue(observation.value)}° 可以读取，但超出当前控件的 0–90 范围，无法使用；旧数据和其他有效偏好保持不变。本次打印使用 ${current}；下次打开仍会重新检查已保存的角度。`;
      }
      if (observation.kind === "invalid") {
        return `存储的角度 ${String(observation.value)} 无法使用（必须为 0–90），其他有效偏好保持不变。本次打印使用 ${current}；下次打开仍会重新检查已保存的角度。`;
      }
      if (!locked) {
        if (savedValue === undefined) {
          return "角度未记忆；本次打印只使用所选值。";
        }
        return `本次打印使用角度 ${current}。角度未锁定，存储的偏好当前为 ${formatScreentoneValue(savedValue)}°，下次打开沿用。`;
      }
      if (savedValue === undefined) {
        return `本次打印使用角度 ${current}。存储的偏好当前没有角度，下次打开使用默认的 45°。`;
      }
      if (savedValue !== value) {
        return `本次打印使用角度 ${current}。存储的偏好当前为 ${formatScreentoneValue(savedValue)}°，下次打开沿用。`;
      }
      return `角度已锁定为 ${current}，下次打开沿用。`;
    },
    angleReadFailure: ({ value }) =>
      `已保存的打印预览设置无法读取，因此无法确认先前是否记忆了角度。角度锁定状态未改变；本次打印使用 ${formatScreentoneValue(value)}°，没有写入任何内容。下次打开会重新读取已保存的设置，并在没有记忆时使用默认的 45°。`,
    angleWriteFailure: (action, { value, locked, savedValue, observation }) => {
      const current = `${formatScreentoneValue(value)}°`;
      const lock = action === "unlock"
        ? "角度保持锁定"
        : locked ? "角度保持锁定" : "角度仍未锁定";
      const future = observation.kind === "unknown"
        ? "下次打开会重新读取已保存的设置。"
        : observation.kind === "outOfRange"
          ? `存储的偏好当前为 ${formatScreentoneValue(observation.value)}°，超出控件的 0–90 范围，下次打开仍会重新检查。`
          : observation.kind === "invalid"
            ? `存储的偏好当前为 ${String(observation.value)}，无法使用，下次打开仍会重新检查。`
            : savedValue === undefined
              ? "存储的偏好当前没有角度，下次打开使用默认的 45°。"
              : `存储的偏好当前为 ${formatScreentoneValue(savedValue)}°，下次打开沿用。`;
      return `${action === "unlock" ? "无法解除角度锁定" : "无法保存角度"}。本次打印使用 ${current}，没有写入任何内容；${lock}，${future}`;
    },
    contrastLock: "锁定对比度",
    contrastLocked: "对比度已锁定",
    contrastNotice: ({ value, locked, savedValue, observation }) => {
      const current = formatContrastValue(value);
      if (observation.kind === "unknown") {
        return locked
          ? `本次打印使用对比度 ${current}。对比度保持锁定，但无法确认存储的偏好；下次打开会重新读取已保存的设置。`
          : `本次打印使用对比度 ${current}。无法确认先前是否记忆了对比度；下次打开会重新读取已保存的设置。`;
      }
      if (observation.kind === "invalid") {
        return `存储的对比度 ${String(observation.value)} 无法使用（必须为 0–127），其他有效偏好保持不变。本次打印使用 ${current}；下次打开仍会重新检查已保存的对比度。`;
      }
      if (!locked) {
        if (savedValue === undefined) {
          return "对比度未记忆；本次打印只使用所选值。";
        }
        return `本次打印使用对比度 ${current}。对比度未锁定，存储的偏好当前为 ${formatContrastValue(savedValue)}，下次打开沿用。`;
      }
      if (savedValue === undefined) {
        return `本次打印使用对比度 ${current}。存储的偏好当前没有对比度，下次打开使用默认的 60。`;
      }
      if (savedValue !== value) {
        return `本次打印使用对比度 ${current}。存储的偏好当前为 ${formatContrastValue(savedValue)}，下次打开沿用。`;
      }
      return `对比度已锁定为 ${current}（网点与灰度共享），下次打开沿用。`;
    },
    contrastReadFailure: ({ value }) =>
      `已保存的打印预览设置无法读取，因此无法确认先前是否记忆了对比度。对比度锁定状态未改变；本次打印使用 ${formatContrastValue(value)}，没有写入任何内容。下次打开会重新读取已保存的设置，并在没有记忆时使用默认的 60。`,
    contrastWriteFailure: (action, { value, locked, savedValue, observation }) => {
      const current = formatContrastValue(value);
      const lock = action === "unlock"
        ? "对比度保持锁定"
        : locked ? "对比度保持锁定" : "对比度仍未锁定";
      const future = observation.kind === "unknown"
        ? "下次打开会重新读取已保存的设置。"
        : savedValue === undefined
          ? "存储的偏好当前没有对比度，下次打开使用默认的 60。"
          : `存储的偏好当前为 ${formatContrastValue(savedValue)}，下次打开沿用。`;
      return `${action === "unlock" ? "无法解除对比度锁定" : "无法保存对比度"}。本次打印使用 ${current}，没有写入任何内容；${lock}，${future}`;
    },
    brightnessLock: "锁定亮度",
    brightnessLocked: "亮度已锁定",
    brightnessNotice: ({ value, locked, savedValue, observation }) => {
      const current = formatContrastValue(value);
      if (observation.kind === "unknown") {
        return locked
          ? `本次打印使用亮度 ${current}。亮度保持锁定，但无法确认存储的偏好；下次打开会重新读取已保存的设置。`
          : `本次打印使用亮度 ${current}。无法确认先前是否记忆了亮度；下次打开会重新读取已保存的设置。`;
      }
      if (observation.kind === "invalid") {
        return `存储的亮度 ${String(observation.value)} 无法使用（必须为 0–255），其他有效偏好保持不变。本次打印使用 ${current}；下次打开仍会重新检查已保存的亮度。`;
      }
      if (!locked) {
        if (savedValue === undefined) {
          return "亮度未记忆；本次打印只使用所选值。";
        }
        return `本次打印使用亮度 ${current}。亮度未锁定，存储的偏好当前为 ${formatContrastValue(savedValue)}，下次打开沿用。`;
      }
      if (savedValue === undefined) {
        return `本次打印使用亮度 ${current}。存储的偏好当前没有亮度，下次打开使用默认的 128。`;
      }
      if (savedValue !== value) {
        return `本次打印使用亮度 ${current}。存储的偏好当前为 ${formatContrastValue(savedValue)}，下次打开沿用。`;
      }
      return `亮度已锁定为 ${current}，下次打开沿用。`;
    },
    brightnessReadFailure: ({ value }) =>
      `已保存的打印预览设置无法读取，因此无法确认先前是否记忆了亮度。亮度锁定状态未改变；本次打印使用 ${formatContrastValue(value)}，没有写入任何内容。下次打开会重新读取已保存的设置，并在没有记忆时使用默认的 128。`,
    brightnessWriteFailure: (action, { value, locked, savedValue, observation }) => {
      const current = formatContrastValue(value);
      const lock = action === "unlock"
        ? "亮度保持锁定"
        : locked ? "亮度保持锁定" : "亮度仍未锁定";
      const future = observation.kind === "unknown"
        ? "下次打开会重新读取已保存的设置。"
        : savedValue === undefined
          ? "存储的偏好当前没有亮度，下次打开使用默认的 128。"
          : `存储的偏好当前为 ${formatContrastValue(savedValue)}，下次打开沿用。`;
      return `${action === "unlock" ? "无法解除亮度锁定" : "无法保存亮度"}。本次打印使用 ${current}，没有写入任何内容；${lock}，${future}`;
    },
    density: "浓度",
    densityRange: (min, max, single) => single ? `仅 ${min}` : `${min}–${max}`,
    decreaseDensity: "减少浓度",
    increaseDensity: "增加浓度",
    densityInputLabel: (min, max) => `浓度 ${min} 到 ${max}`,
    densityLock: "锁定浓度",
    densityLocked: "浓度已锁定",
    densityNotice: (state) => densityNoticeText("zh_cn", state),
    densityFailure: (failure, density, observation) =>
      densityFailureText("zh_cn", failure, density, observation),
    offset: "打印偏移",
    offsetUnit: "mm",
    offsetAxis: (axis) => axis.toUpperCase(),
    offsetAxisLabel: (axis) => `偏移 ${axis.toUpperCase()}`,
    offsetSaveWithLabel: "随当前标签保存",
    offsetInputInvalid: (axis) => `偏移 ${axis.toUpperCase()} 不是有效数字。`,
    offsetInputEmpty: (axis) => `偏移 ${axis.toUpperCase()} 不能为空。`,
    offsetInputNotFinite: (axis) => `偏移 ${axis.toUpperCase()} 必须是有限数字，单位为 mm。`,
    serpentine: "蛇形扫描",
    dotSize: "点尺寸",
    angle: "角度",
    contrast: "对比度",
    brightness: "亮度",
    invert: "反相",
    mirror: "水平镜像",
    verticalMirror: "垂直镜像",
    on: "开",
    off: "关",
    reviewAmbiguousText: "这段已保存的标签中有含义待确认的文字，请选择如何打印。",
    reviewAmbiguousAction: "核对标签文字",
    setupCsvText: "请在「数据源」中启用批量打印以使用数据字段。",
    setupCsvAction: "打开数据源",
    batchScope: "批量范围",
    batchAllRows: "全部行",
    batchRowRange: "行范围",
    picker: {
      title: "勾选行", table: dataDialogText.zh_cn.table, clear: "清空勾选",
      empty: "请勾选要打印的行。重新打开或更换数据后需重新勾选。",
      zero: "勾选行的 $times 均为 0，没有可打印的标签。",
      summary: (checked, effective, total) => `已选 ${checked} 行 · 有效 ${effective} 行 · 共 ${total} 张`,
    },
    batchFromRow: "起始行",
    batchToRow: "结束行",
    batchIssue: (issue) => batchPrintIssueText(issue, "zh_cn"),
    batchRangeIssue: (issue) => batchRowRangeIssueText(issue, "zh_cn"),
    batchQuantityIssue: (issue) => printFailureText("zh_cn", { reason: issue }),
    batchZeroRows: (startRow, endRow) => batchZeroRowsText(startRow, endRow, "zh_cn"),
    batchInvalid: "批量数据无效。打印前请先修正 CSV 错误。",
    batchChanged: "批量数据已变更。请核对更新后的预览后再次打印。",
    rowPrevious: "上一行",
    rowNext: "下一行",
    rowPosition: (sourceRow, totalRows) => `第 ${sourceRow} 行，共 ${totalRows} 行`,
    pdfPagesSummary: (pages, copies, total) =>
      `PDF 共 ${pages} 页决定标签数，每页 ${copies} 份，共 ${total} 张`,
    pdfCsvModeSummary: (sourcePage, rows, total) =>
      `CSV 行决定标签数，共 ${rows} 个逻辑标签 ${total} 张，每张叠加 PDF 第 ${sourcePage} 页底图`,
    pdfSourcePage: (sourcePage) => `源 PDF 第 ${sourcePage} 页`,
    pdfRowPosition: (sourcePage, position, total) =>
      `PDF 第 ${sourcePage} 页（第 ${position} / ${total} 页）`,
    pdfCsvConflictTitle: "PDF 分页与 CSV 数据同时存在",
    pdfCsvConflictHint: "请先选择以哪一项决定标签数量和内容。两者不会自动配对或相乘。",
    pdfCsvUsePages: "仅按 PDF 页输出",
    pdfCsvUsePagesHint: "每页按全局份数输出，不套用 CSV 行数据。",
    pdfCsvUseCsv: "仅按 CSV 行输出",
    pdfCsvUseCsvHint: "每行按 $times 和全局份数输出，每张都叠加当前 PDF 页底图，不按页数相乘。",
    pdfInvalidState: (sourcePage) => sourcePage === undefined
      ? "PDF 页底图状态无效，无法输出。请关闭打印窗口，在画布上方恢复为普通图层后再试。"
      : `源 PDF 第 ${sourcePage} 页的底图状态无效，无法输出。请关闭打印窗口，在画布上方恢复为普通图层后再试。`,
    pdfHiddenBase: (sourcePage) => `源 PDF 第 ${sourcePage} 页的底图已隐藏，该页只输出共享对象。`,
    batchCurrentRow: (row: number, progress: number, sourcePage?: number) => sourcePage === undefined
      ? `第 ${row} 行 - ${progress}%`
      : `第 ${row} 行（PDF 第 ${sourcePage} 页） - ${progress}%`,
    labelCount: (count) => `${count} 个标签`,
    printLabelCount: (count) => `打印 ${count} 个标签`,
    previewTitle: (mode: string) => `单色预览 - ${mode}`,
    grayscalePreviewTitle: "灰度预览",
    doubleColorPreviewTitle: (mode: string) => `双色预览 - ${mode}`,
    modeGroups: postProcessGroupNames.zh_cn,
    modes: postProcessNames.zh_cn,
  },
  en: {
    title: "Print",
    close: "Close print dialog",
    cancel: "Cancel",
    cancelBusy: "Cancel printing",
    lastJob: "Previous print job",
    unsent: "Latest attempt not sent",
    cancellation: (details) => printCancellationText("en", details),
    failure: (failure) => printFailureText("en", failure),
    noPrinter: "No printer",
    updatingPreview: "Updating preview…",
    missingFonts: (families) =>
      `The app could not confirm the availability of ${families.length === 1 ? "this font" : "these fonts"} (${families.join(", ")}). Preview and printing may use a fallback font.`,
    previewHeadWarning: (warning) => printPreviewHeadWarningText("en", warning),
    sending: "Sending...",
    sendingProgress: (progress: number) => `Sending ${progress}%`,
    printing: (progress: number) => `Printing ${progress}%`,
    printerFallback: "printer",
    connectedPrinter: topbarText.en.connectedPrinter,
    speed: "Print speed",
    speedLow: "Low (higher quality)",
    speedNormal: "Normal",
    speedLock: "Lock speed",
    speedLocked: "Speed locked",
    speedNotice: ({ speed, locked, savedSpeed, observation }) => {
      if (observation === "unknown") {
        return locked
          ? `This print uses ${atSpeed(speed, "Low (higher quality)", "Normal")}. Speed remains locked, but the stored preference could not be checked; the next open will try to read it again.`
          : `This print uses ${atSpeed(speed, "Low (higher quality)", "Normal")}. It is unknown whether a speed was remembered; the next open will try to read the saved settings again.`;
      }
      if (!locked) {
        if (observation === "none" || savedSpeed === undefined) {
          return "Speed is not remembered; this print uses the selected value only.";
        }
        return `This print uses ${atSpeed(speed, "Low (higher quality)", "Normal")}. Speed is unlocked, but the stored preference currently has ${atSpeed(savedSpeed, "Low (higher quality)", "Normal")}; the next open uses it.`;
      }
      if (observation === "none" || savedSpeed === undefined) {
        return `This print uses ${atSpeed(speed, "Low (higher quality)", "Normal")}. The stored preference currently has no speed; the next open uses Normal.`;
      }
      if (savedSpeed !== speed) {
        return `This print uses ${atSpeed(speed, "Low (higher quality)", "Normal")}. The stored preference currently has ${atSpeed(savedSpeed, "Low (higher quality)", "Normal")}; the next open uses it.`;
      }
      return `Speed is locked to ${atSpeed(speed, "Low (higher quality)", "Normal")} and will be used next time.`;
    },
    speedReadFailure: ({ speed }) =>
      `Saved print-preview settings could not be read, so it is unknown whether a speed was remembered. Speed locking was not changed. This print uses ${atSpeed(speed, "Low (higher quality)", "Normal")}; nothing was written. The next open will try to read the saved settings again.`,
    speedWriteFailure: (action, { speed, locked, savedSpeed, observation }) => {
      const current = atSpeed(speed, "Low (higher quality)", "Normal");
      const lock = action === "unlock"
        ? "Speed remains locked"
        : locked ? "Speed remains locked" : "Speed remains unlocked";
      const future = observation === "unknown"
        ? "the next open will try to read the saved settings again."
        : observation === "none" || savedSpeed === undefined
          ? "the stored preference currently has no speed; the next open uses Normal."
          : `the stored preference currently has ${atSpeed(savedSpeed, "Low (higher quality)", "Normal")}; the next open uses it.`;
      return `${action === "unlock" ? "Could not unlock the speed" : "Could not save the speed"}. This print uses ${current}; nothing was written. ${lock}; ${future}`;
    },
    labelType: "Label type",
    labelTypes: labelTypeNames.en,
    labelTypeLock: "Lock label type",
    labelTypeLocked: "Label type locked",
    labelTypeNotice: ({ labelType, locked, savedLabelType, rfidLabelType, observation }) => {
      const names = labelTypeNames.en;
      const current = names[labelType];
      const fallback = names[rfidLabelType ?? LabelCode.WithGaps];
      if (observation === "unknown") {
        return locked
          ? `This print uses ${current}. Label type remains locked, but the stored preference could not be checked; the next open will try to read it again.`
          : `This print uses ${current}. It is unknown whether a label type was remembered; the next open will try to read the saved settings again.`;
      }
      if (!locked) {
        return `This print uses ${current}. Label type is unlocked; the next open uses ${fallback}.`;
      }
      if (savedLabelType === undefined) {
        return `This print uses ${current}. The stored preference currently has no label type; the next open uses ${fallback}.`;
      }
      if (savedLabelType !== labelType) {
        return `This print uses ${current}. The stored preference currently has ${names[savedLabelType]}; the next open uses it.`;
      }
      return `Label type is locked to ${current} and will be used next time.`;
    },
    labelTypeReadFailure: ({ labelType, rfidLabelType }) => {
      const names = labelTypeNames.en;
      const fallback = names[rfidLabelType ?? LabelCode.WithGaps];
      return `Saved print-preview settings could not be read, so it is unknown whether a label type was remembered. Label type locking was not changed. This print uses ${names[labelType]}; nothing was written. The next open will try to read the saved settings again, using ${fallback} when nothing is remembered.`;
    },
    labelTypeWriteFailure: (action, { labelType, locked, savedLabelType, rfidLabelType, observation }) => {
      const names = labelTypeNames.en;
      const current = names[labelType];
      const fallback = names[rfidLabelType ?? LabelCode.WithGaps];
      const lock = action === "unlock"
        ? "Label type remains locked"
        : locked ? "Label type remains locked" : "Label type remains unlocked";
      const future = observation === "unknown"
        ? "the next open will try to read the saved settings again."
        : savedLabelType === undefined
          ? `the stored preference currently has no label type; the next open uses ${fallback}.`
          : `the stored preference currently has ${names[savedLabelType]}; the next open uses it.`;
      return `${action === "unlock" ? "Could not unlock the label type" : "Could not save the label type"}. This print uses ${current}; nothing was written. ${lock}; ${future}`;
    },
    printTask: "Print task",
    activeTransforms: names => `Enabled: ${names}`,
    compatibility: "Print compatibility",
    taskType: "Task type",
    compatibilityHelp: "Choose a task manually only if printing fails with automatic detection.",
    processingMode: "Processing mode",
    automaticTask: "Auto",
    manualTask: "Manual",
    defaultTask: "Default",
    autoDetection: (detected, fallback) => detected ? `Auto-detect (${detected})` : `Auto-detect (unknown, default ${fallback})`,
    colorFallback: "This task cannot print red and black. Switched to Threshold.",
    printTaskLock: "Lock print task",
    printTaskLocked: "Print task locked",
    printTaskNotice: ({ printTaskName, locked, savedPrintTaskName, detectedPrintTaskName, observation }) => {
      const fallback = detectedPrintTaskName !== undefined
        ? `the detected ${detectedPrintTaskName}`
        : `the default ${DEFAULT_PRINT_TASK_NAME}`;
      if (observation === "unknown") {
        return locked
          ? `This print uses ${printTaskName}. Print task remains locked, but the stored preference could not be checked; the next open will try to read it again.`
          : `This print uses ${printTaskName}. It is unknown whether a print task was remembered; the next open will try to read the saved settings again.`;
      }
      if (!locked) {
        return `This print uses ${printTaskName}. Print task is unlocked; the next open uses ${fallback}.`;
      }
      if (savedPrintTaskName === undefined) {
        return `This print uses ${printTaskName}. The stored preference currently has no print task; the next open uses ${fallback}.`;
      }
      if (savedPrintTaskName !== printTaskName) {
        return `This print uses ${printTaskName}. The stored preference currently has ${savedPrintTaskName}; the next open uses it.`;
      }
      return `Print task is locked to ${printTaskName} and will be used next time.`;
    },
    printTaskReadFailure: ({ printTaskName, detectedPrintTaskName }) => {
      const fallback = detectedPrintTaskName !== undefined
        ? `the detected ${detectedPrintTaskName}`
        : `the default ${DEFAULT_PRINT_TASK_NAME}`;
      return `Saved print-preview settings could not be read, so it is unknown whether a print task was remembered. Print task locking was not changed. This print uses ${printTaskName}; nothing was written. The next open will try to read the saved settings again, using ${fallback} when nothing is remembered.`;
    },
    printTaskWriteFailure: (action, {
      printTaskName, locked, savedPrintTaskName, detectedPrintTaskName, observation,
    }) => {
      const fallback = detectedPrintTaskName !== undefined
        ? `the detected ${detectedPrintTaskName}`
        : `the default ${DEFAULT_PRINT_TASK_NAME}`;
      const lock = action === "unlock"
        ? "Print task remains locked"
        : locked ? "Print task remains locked" : "Print task remains unlocked";
      const future = observation === "unknown"
        ? "the next open will try to read the saved settings again."
        : savedPrintTaskName === undefined
          ? `the stored preference currently has no print task; the next open uses ${fallback}.`
          : `the stored preference currently has ${savedPrintTaskName}; the next open uses it.`;
      return `${action === "unlock" ? "Could not unlock the print task" : "Could not save the print task"}. This print uses ${printTaskName}; nothing was written. ${lock}; ${future}`;
    },
    copies: "Copies",
    invalidCopies: "Enter a whole number from 1 to 99.",
    checkCopies: "Check copies",
    decreaseCopies: "Decrease copies",
    increaseCopies: "Increase copies",
    copiesLock: "Lock copies",
    copiesLocked: "Copies locked",
    copiesNotice: ({ copies, locked, savedQuantity, observation }) => {
      if (observation.kind === "unknown") {
        return locked
          ? `This print uses ${copies} copies. Copies remain locked, but the stored preference could not be checked; the next open will try to read it again.`
          : `This print uses ${copies} copies. It is unknown whether copies were remembered; the next open will try to read the saved settings again.`;
      }
      if (observation.kind === "invalid") {
        return `The stored copies value ${observation.value} cannot be used (it must be a whole number from 1 to 99), so other valid preferences are unchanged. This print uses ${copies} copies; the next open will check the saved copies again.`;
      }
      if (!locked) {
        if (savedQuantity === undefined) {
          return "Copies are not remembered; this print uses the selected value only.";
        }
        return `This print uses ${copies} copies. Copies are unlocked, but the stored preference currently has ${savedQuantity}; the next open uses it.`;
      }
      if (savedQuantity === undefined) {
        return `This print uses ${copies} copies. The stored preference currently has no copies; the next open uses the default 1.`;
      }
      if (savedQuantity !== copies) {
        return `This print uses ${copies} copies. The stored preference currently has ${savedQuantity}; the next open uses it.`;
      }
      return `Copies are locked to ${copies} and will be used next time.`;
    },
    copiesReadFailure: ({ copies }) =>
      `Saved print-preview settings could not be read, so it is unknown whether copies were remembered. Copy locking was not changed. This print uses ${copies} copies; nothing was written. The next open will try to read the saved settings again.`,
    copiesWriteFailure: (action, { copies, locked, savedQuantity, observation }) => {
      const lock = action === "unlock"
        ? "Copies remain locked"
        : locked ? "Copies remain locked" : "Copies remain unlocked";
      const future = observation.kind === "unknown"
        ? "the next open will try to read the saved settings again."
        : observation.kind === "invalid"
          ? `the stored count of ${observation.value} is invalid and will be checked again next time.`
          : savedQuantity === undefined
            ? "the stored preference currently has no copies; the next open uses the default 1."
            : `the stored preference currently has ${savedQuantity}; the next open uses it.`;
      return `${action === "unlock" ? "Could not unlock the copies" : "Could not save the copies"}. This print uses ${copies} copies; nothing was written. ${lock}; ${future}`;
    },
    postProcessLock: "Lock prepress mode",
    postProcessLocked: "Prepress mode locked",
    postProcessNotice: ({ postProcess, locked, autoFallback, savedPostProcess, observation, doubleColorSupported }) => {
      const names = postProcessNames.en;
      const current = names[postProcess];
      const fallback = names[DEFAULT_POST_PROCESS];
      if (observation === "unknown") {
        return locked
          ? `This print uses ${current}. Prepress mode remains locked, but the stored preference could not be checked; the next open will try to read it again.`
          : `This print uses ${current}. It is unknown whether a prepress mode was remembered; the next open will try to read the saved settings again.`;
      }
      if (autoFallback && !doubleColorSupported && postProcess === "threshold") {
        if (savedPostProcess === undefined) {
          return `The current print task does not support red/black, so this print uses ${current}. Prepress mode is not remembered; the next open uses the default ${fallback}.`;
        }
        if (locked) {
          return `The current print task does not support red/black, so this print uses ${current}. The stored preference remains ${names[savedPostProcess]} and will be used next time on a task that supports it.`;
        }
        return `The current print task does not support red/black, so this print uses ${current}. Prepress mode is unlocked, but the stored preference currently has ${names[savedPostProcess]}; the next open uses it.`;
      }
      if (!locked) {
        if (savedPostProcess === undefined) {
          return `Prepress mode is not remembered; this print uses the selected value only. The next open uses the default ${fallback}.`;
        }
        return `This print uses ${current}. Prepress mode is unlocked, but the stored preference currently has ${names[savedPostProcess]}; the next open uses it.`;
      }
      if (savedPostProcess === undefined) {
        return `This print uses ${current}. The stored preference currently has no prepress mode; the next open uses the default ${fallback}.`;
      }
      if (savedPostProcess !== postProcess) {
        return `This print uses ${current}. The stored preference currently has ${names[savedPostProcess]}; the next open uses it.`;
      }
      return `Prepress mode is locked to ${current} and will be used next time.`;
    },
    postProcessReadFailure: ({ postProcess }) => {
      const names = postProcessNames.en;
      return `Saved print-preview settings could not be read, so it is unknown whether a prepress mode was remembered. Prepress mode locking was not changed. This print uses ${names[postProcess]}; nothing was written. The next open will try to read the saved settings again, using the default ${names[DEFAULT_POST_PROCESS]} when nothing is remembered.`;
    },
    postProcessWriteFailure: (action, { postProcess, locked, savedPostProcess, observation }) => {
      const names = postProcessNames.en;
      const current = names[postProcess];
      const lock = action === "unlock"
        ? "Prepress mode remains locked"
        : locked ? "Prepress mode remains locked" : "Prepress mode remains unlocked";
      const future = observation === "unknown"
        ? "the next open will try to read the saved settings again."
        : savedPostProcess === "threshold_rb"
          ? `the stored preference remains ${names[savedPostProcess]} and will only be used on a task that supports red/black.`
          : savedPostProcess === undefined
            ? `the stored preference currently has no prepress mode; the next open uses the default ${names[DEFAULT_POST_PROCESS]}.`
            : `the stored preference currently has ${names[savedPostProcess]}; the next open uses it.`;
      return `${action === "unlock" ? "Could not unlock the prepress mode" : "Could not save the prepress mode"}. This print uses ${current}; nothing was written. ${lock}; ${future}`;
    },
    invertMirrorReadFailure: ({ invert, mirror, vertical }) =>
      `Saved print-preview settings could not be read, so the old invert and ${vertical ? "vertical" : "horizontal"} mirror settings could not be confirmed. This print uses Invert: ${invert ? "On" : "Off"} and ${vertical ? "Vertical" : "Horizontal"} mirror: ${mirror ? "On" : "Off"}; nothing was written. The next open will try to read the saved settings again.`,
    serpentineReadFailure: ({ serpentine }) =>
      `Saved print-preview settings could not be read, so the old serpentine setting could not be confirmed. This print uses Serpentine: ${serpentine ? "On" : "Off"}; nothing was written. The next open will try to read the saved settings again.`,
    serpentineWriteFailure: ({ serpentine, savedSerpentine }) =>
      `Could not save the serpentine setting. This print uses Serpentine: ${serpentine ? "On" : "Off"}; nothing was written. The stored preference remains ${savedSerpentine ? "On" : "Off"} and the next open uses it.`,
    dithering: "Prepress",
    threshold: "Threshold",
    thresholdRed: "Red threshold",
    thresholdLock: "Lock threshold",
    thresholdLocked: "Threshold locked",
    thresholdNotice: ({ value, locked, savedValue, observation }) => {
      if (observation.kind === "unknown") {
        return locked
          ? `This print uses ${value}. Threshold remains locked, but the stored preference could not be checked; the next open will try to read it again.`
          : `This print uses ${value}. It is unknown whether a threshold was remembered; the next open will try to read the saved settings again.`;
      }
      if (observation.kind === "invalid") {
        return `The stored threshold ${String(observation.value)} cannot be used (it must be between 1 and 255), so other valid preferences are unchanged. This print uses ${value}; the next open will check the saved threshold again.`;
      }
      if (!locked) {
        if (savedValue === undefined) {
          return "Threshold is not remembered; this print uses the selected value only.";
        }
        return `This print uses ${value}. Threshold is unlocked, but the stored preference currently has ${savedValue}; the next open uses it.`;
      }
      if (savedValue === undefined) {
        return `This print uses ${value}. The stored preference currently has no threshold; the next open uses the default 140.`;
      }
      if (savedValue !== value) {
        return `This print uses ${value}. The stored preference currently has ${savedValue}; the next open uses it.`;
      }
      return `Threshold is locked to ${value} and will be used next time.`;
    },
    thresholdReadFailure: ({ value }) =>
      `Saved print-preview settings could not be read, so it is unknown whether a threshold was remembered. Threshold locking was not changed. This print uses ${value}; nothing was written. The next open will try to read the saved settings again, using the default 140 when nothing is remembered.`,
    thresholdWriteFailure: (action, { value, locked, savedValue, observation }) => {
      const lock = action === "unlock"
        ? "Threshold remains locked"
        : locked ? "Threshold remains locked" : "Threshold remains unlocked";
      const future = observation.kind === "unknown"
        ? "the next open will try to read the saved settings again."
        : savedValue === undefined
          ? "the stored preference currently has no threshold; the next open uses the default 140."
          : `the stored preference currently has ${savedValue}; the next open uses it.`;
      return `${action === "unlock" ? "Could not unlock the threshold" : "Could not save the threshold"}. This print uses ${value}; nothing was written. ${lock}; ${future}`;
    },
    thresholdRedLock: "Lock red threshold",
    thresholdRedLocked: "Red threshold locked",
    thresholdRedNotice: ({ value, locked, savedValue, observation }) => {
      if (observation.kind === "unknown") {
        return locked
          ? `This print uses red threshold ${value}. The red threshold remains locked, but the stored preference could not be checked; the next open will try to read it again.`
          : `This print uses red threshold ${value}. It is unknown whether a red threshold was remembered; the next open will try to read the saved settings again.`;
      }
      if (observation.kind === "invalid") {
        return `The stored red threshold ${String(observation.value)} cannot be used (it must be between 1 and 255), so other valid preferences are unchanged. This print uses ${value}; the next open will check the saved red threshold again.`;
      }
      if (!locked) {
        if (savedValue === undefined) {
          return "Red threshold is not remembered; this print uses the selected value only.";
        }
        return `This print uses red threshold ${value}. The red threshold is unlocked, but the stored preference currently has ${savedValue}; the next open uses it.`;
      }
      if (savedValue === undefined) {
        return `This print uses red threshold ${value}. The stored preference currently has no red threshold; the next open uses the default 100.`;
      }
      if (savedValue !== value) {
        return `This print uses red threshold ${value}. The stored preference currently has ${savedValue}; the next open uses it.`;
      }
      return `Red threshold is locked to ${value} and will be used next time.`;
    },
    thresholdRedReadFailure: ({ value }) =>
      `Saved print-preview settings could not be read, so it is unknown whether a red threshold was remembered. Red-threshold locking was not changed. This print uses ${value}; nothing was written. The next open will try to read the saved settings again, using the default 100 when nothing is remembered.`,
    thresholdRedWriteFailure: (action, { value, locked, savedValue, observation }) => {
      const lock = action === "unlock"
        ? "The red threshold remains locked"
        : locked ? "The red threshold remains locked" : "The red threshold remains unlocked";
      const future = observation.kind === "unknown"
        ? "the next open will try to read the saved settings again."
        : savedValue === undefined
          ? "the stored preference currently has no red threshold; the next open uses the default 100."
          : `the stored preference currently has ${savedValue}; the next open uses it.`;
      return `${action === "unlock" ? "Could not unlock the red threshold" : "Could not save the red threshold"}. This print uses ${value}; nothing was written. ${lock}; ${future}`;
    },
    strength: "Strength",
    strengthLock: "Lock strength",
    strengthLocked: "Strength locked",
    strengthNotice: ({ value, locked, savedValue, observation }) => {
      const current = formatStrength(value);
      if (observation.kind === "unknown") {
        return locked
          ? `This print uses strength ${current}. Strength remains locked, but the stored preference could not be checked; the next open will try to read it again.`
          : `This print uses strength ${current}. It is unknown whether a strength was remembered; the next open will try to read the saved settings again.`;
      }
      if (observation.kind === "invalid") {
        return `The stored strength ${String(observation.value)} cannot be used (it must be between 0 and 1.5), so other valid preferences are unchanged. This print uses ${current}; the next open will check the saved strength again.`;
      }
      if (!locked) {
        if (observation.kind === "none" || savedValue === undefined) {
          return "Strength is not remembered; this print uses the selected value only.";
        }
        return `This print uses strength ${current}. Strength is unlocked, but the stored preference currently has ${formatStrength(savedValue)}; the next open uses it.`;
      }
      if (observation.kind === "none" || savedValue === undefined) {
        return `This print uses strength ${current}. The stored preference currently has no strength; the next open uses the default 1.`;
      }
      if (savedValue !== value) {
        return `This print uses strength ${current}. The stored preference currently has ${formatStrength(savedValue)}; the next open uses it.`;
      }
      return `Strength is locked to ${current} and will be used next time.`;
    },
    strengthReadFailure: ({ value }) =>
      `Saved print-preview settings could not be read, so it is unknown whether a strength was remembered. Strength locking was not changed. This print uses ${formatStrength(value)}; nothing was written. The next open will try to read the saved settings again, using the default 1 when nothing is remembered.`,
    strengthWriteFailure: (action, { value, locked, savedValue, observation }) => {
      const current = formatStrength(value);
      const lock = action === "unlock"
        ? "Strength remains locked"
        : locked ? "Strength remains locked" : "Strength remains unlocked";
      const future = observation.kind === "unknown"
        ? "the next open will try to read the saved settings again."
        : observation.kind === "none" || savedValue === undefined
          ? "the stored preference currently has no strength; the next open uses the default 1."
          : `the stored preference currently has ${formatStrength(savedValue)}; the next open uses it.`;
      return `${action === "unlock" ? "Could not unlock the strength" : "Could not save the strength"}. This print uses ${current}; nothing was written. ${lock}; ${future}`;
    },
    dotSizeLock: "Lock dot size",
    dotSizeLocked: "Dot size locked",
    dotSizeNotice: ({ value, locked, savedValue, observation }) => {
      const current = formatScreentoneValue(value);
      if (observation.kind === "unknown") {
        return locked
          ? `This print uses dot size ${current}. Dot size remains locked, but the stored preference could not be checked; the next open will try to read it again.`
          : `This print uses dot size ${current}. It is unknown whether a dot size was remembered; the next open will try to read the saved settings again.`;
      }
      if (observation.kind === "outOfRange") {
        return `The stored dot size ${formatScreentoneValue(observation.value)} can be read but is outside the 1-20 range of this control, so it cannot be used; the original setting and other valid preferences are unchanged. This print uses ${current}; the next open will check the saved dot size again.`;
      }
      if (observation.kind === "invalid") {
        return `The stored dot size ${String(observation.value)} cannot be used (it must be between 1 and 20), so other valid preferences are unchanged. This print uses ${current}; the next open will check the saved dot size again.`;
      }
      if (!locked) {
        if (savedValue === undefined) {
          return "Dot size is not remembered; this print uses the selected value only.";
        }
        return `This print uses dot size ${current}. Dot size is unlocked, but the stored preference currently has ${formatScreentoneValue(savedValue)}; the next open uses it.`;
      }
      if (savedValue === undefined) {
        return `This print uses dot size ${current}. The stored preference currently has no dot size; the next open uses the default 5.`;
      }
      if (savedValue !== value) {
        return `This print uses dot size ${current}. The stored preference currently has ${formatScreentoneValue(savedValue)}; the next open uses it.`;
      }
      return `Dot size is locked to ${current} and will be used next time.`;
    },
    dotSizeReadFailure: ({ value }) =>
      `Saved print-preview settings could not be read, so it is unknown whether a dot size was remembered. Dot-size locking was not changed. This print uses ${formatScreentoneValue(value)}; nothing was written. The next open will try to read the saved settings again, using the default 5 when nothing is remembered.`,
    dotSizeWriteFailure: (action, { value, locked, savedValue, observation }) => {
      const current = formatScreentoneValue(value);
      const lock = action === "unlock"
        ? "Dot size remains locked"
        : locked ? "Dot size remains locked" : "Dot size remains unlocked";
      const future = observation.kind === "unknown"
        ? "the next open will try to read the saved settings again."
        : observation.kind === "outOfRange"
          ? `the stored preference currently has ${formatScreentoneValue(observation.value)}, outside the control's 1-20 range; the next open will check it again.`
          : observation.kind === "invalid"
            ? `the stored preference currently has ${String(observation.value)}, which cannot be used; the next open will check it again.`
            : savedValue === undefined
              ? "the stored preference currently has no dot size; the next open uses the default 5."
              : `the stored preference currently has ${formatScreentoneValue(savedValue)}; the next open uses it.`;
      return `${action === "unlock" ? "Could not unlock the dot size" : "Could not save the dot size"}. This print uses ${current}; nothing was written. ${lock}; ${future}`;
    },
    angleLock: "Lock angle",
    angleLocked: "Angle locked",
    angleNotice: ({ value, locked, savedValue, observation }) => {
      const current = `${formatScreentoneValue(value)}°`;
      if (observation.kind === "unknown") {
        return locked
          ? `This print uses angle ${current}. Angle remains locked, but the stored preference could not be checked; the next open will try to read it again.`
          : `This print uses angle ${current}. It is unknown whether an angle was remembered; the next open will try to read the saved settings again.`;
      }
      if (observation.kind === "outOfRange") {
        return `The stored angle ${formatScreentoneValue(observation.value)}° can be read but is outside the 0-90 range of this control, so it cannot be used; the original setting and other valid preferences are unchanged. This print uses ${current}; the next open will check the saved angle again.`;
      }
      if (observation.kind === "invalid") {
        return `The stored angle ${String(observation.value)} cannot be used (it must be between 0 and 90), so other valid preferences are unchanged. This print uses ${current}; the next open will check the saved angle again.`;
      }
      if (!locked) {
        if (savedValue === undefined) {
          return "Angle is not remembered; this print uses the selected value only.";
        }
        return `This print uses angle ${current}. Angle is unlocked, but the stored preference currently has ${formatScreentoneValue(savedValue)}°; the next open uses it.`;
      }
      if (savedValue === undefined) {
        return `This print uses angle ${current}. The stored preference currently has no angle; the next open uses the default 45°.`;
      }
      if (savedValue !== value) {
        return `This print uses angle ${current}. The stored preference currently has ${formatScreentoneValue(savedValue)}°; the next open uses it.`;
      }
      return `Angle is locked to ${current} and will be used next time.`;
    },
    angleReadFailure: ({ value }) =>
      `Saved print-preview settings could not be read, so it is unknown whether an angle was remembered. Angle locking was not changed. This print uses ${formatScreentoneValue(value)}°; nothing was written. The next open will try to read the saved settings again, using the default 45° when nothing is remembered.`,
    angleWriteFailure: (action, { value, locked, savedValue, observation }) => {
      const current = `${formatScreentoneValue(value)}°`;
      const lock = action === "unlock"
        ? "Angle remains locked"
        : locked ? "Angle remains locked" : "Angle remains unlocked";
      const future = observation.kind === "unknown"
        ? "the next open will try to read the saved settings again."
        : observation.kind === "outOfRange"
          ? `the stored preference currently has ${formatScreentoneValue(observation.value)}°, outside the control's 0-90 range; the next open will check it again.`
          : observation.kind === "invalid"
            ? `the stored preference currently has ${String(observation.value)}, which cannot be used; the next open will check it again.`
            : savedValue === undefined
              ? "the stored preference currently has no angle; the next open uses the default 45°."
              : `the stored preference currently has ${formatScreentoneValue(savedValue)}°; the next open uses it.`;
      return `${action === "unlock" ? "Could not unlock the angle" : "Could not save the angle"}. This print uses ${current}; nothing was written. ${lock}; ${future}`;
    },
    contrastLock: "Lock contrast",
    contrastLocked: "Contrast locked",
    contrastNotice: ({ value, locked, savedValue, observation }) => {
      const current = formatContrastValue(value);
      if (observation.kind === "unknown") {
        return locked
          ? `This print uses contrast ${current}. Contrast remains locked, but the stored preference could not be checked; the next open will try to read it again.`
          : `This print uses contrast ${current}. It is unknown whether a contrast was remembered; the next open will try to read the saved settings again.`;
      }
      if (observation.kind === "invalid") {
        return `The stored contrast ${String(observation.value)} cannot be used (it must be between 0 and 127), so other valid preferences are unchanged. This print uses ${current}; the next open will check the saved contrast again.`;
      }
      if (!locked) {
        if (savedValue === undefined) {
          return "Contrast is not remembered; this print uses the selected value only.";
        }
        return `This print uses contrast ${current}. Contrast is unlocked, but the stored preference currently has ${formatContrastValue(savedValue)}; the next open uses it.`;
      }
      if (savedValue === undefined) {
        return `This print uses contrast ${current}. The stored preference currently has no contrast; the next open uses the default 60.`;
      }
      if (savedValue !== value) {
        return `This print uses contrast ${current}. The stored preference currently has ${formatContrastValue(savedValue)}; the next open uses it.`;
      }
      return `Contrast is locked to ${current} (shared by screentone and grayscale) and will be used next time.`;
    },
    contrastReadFailure: ({ value }) =>
      `Saved print-preview settings could not be read, so it is unknown whether a contrast was remembered. Contrast locking was not changed. This print uses ${formatContrastValue(value)}; nothing was written. The next open will try to read the saved settings again, using the default 60 when nothing is remembered.`,
    contrastWriteFailure: (action, { value, locked, savedValue, observation }) => {
      const current = formatContrastValue(value);
      const lock = action === "unlock"
        ? "Contrast remains locked"
        : locked ? "Contrast remains locked" : "Contrast remains unlocked";
      const future = observation.kind === "unknown"
        ? "the next open will try to read the saved settings again."
        : savedValue === undefined
          ? "the stored preference currently has no contrast; the next open uses the default 60."
          : `the stored preference currently has ${formatContrastValue(savedValue)}; the next open uses it.`;
      return `${action === "unlock" ? "Could not unlock the contrast" : "Could not save the contrast"}. This print uses ${current}; nothing was written. ${lock}; ${future}`;
    },
    brightnessLock: "Lock brightness",
    brightnessLocked: "Brightness locked",
    brightnessNotice: ({ value, locked, savedValue, observation }) => {
      const current = formatContrastValue(value);
      if (observation.kind === "unknown") {
        return locked
          ? `This print uses brightness ${current}. Brightness remains locked, but the stored preference could not be checked; the next open will try to read it again.`
          : `This print uses brightness ${current}. It is unknown whether a brightness was remembered; the next open will try to read the saved settings again.`;
      }
      if (observation.kind === "invalid") {
        return `The stored brightness ${String(observation.value)} cannot be used (it must be between 0 and 255), so other valid preferences are unchanged. This print uses ${current}; the next open will check the saved brightness again.`;
      }
      if (!locked) {
        if (savedValue === undefined) {
          return "Brightness is not remembered; this print uses the selected value only.";
        }
        return `This print uses brightness ${current}. Brightness is unlocked, but the stored preference currently has ${formatContrastValue(savedValue)}; the next open uses it.`;
      }
      if (savedValue === undefined) {
        return `This print uses brightness ${current}. The stored preference currently has no brightness; the next open uses the default 128.`;
      }
      if (savedValue !== value) {
        return `This print uses brightness ${current}. The stored preference currently has ${formatContrastValue(savedValue)}; the next open uses it.`;
      }
      return `Brightness is locked to ${current} and will be used next time.`;
    },
    brightnessReadFailure: ({ value }) =>
      `Saved print-preview settings could not be read, so it is unknown whether a brightness was remembered. Brightness locking was not changed. This print uses ${formatContrastValue(value)}; nothing was written. The next open will try to read the saved settings again, using the default 128 when nothing is remembered.`,
    brightnessWriteFailure: (action, { value, locked, savedValue, observation }) => {
      const current = formatContrastValue(value);
      const lock = action === "unlock"
        ? "Brightness remains locked"
        : locked ? "Brightness remains locked" : "Brightness remains unlocked";
      const future = observation.kind === "unknown"
        ? "the next open will try to read the saved settings again."
        : savedValue === undefined
          ? "the stored preference currently has no brightness; the next open uses the default 128."
          : `the stored preference currently has ${formatContrastValue(savedValue)}; the next open uses it.`;
      return `${action === "unlock" ? "Could not unlock the brightness" : "Could not save the brightness"}. This print uses ${current}; nothing was written. ${lock}; ${future}`;
    },
    density: "Density",
    densityRange: (min, max, single) => single ? `${min} only` : `${min}–${max}`,
    decreaseDensity: "Decrease density",
    increaseDensity: "Increase density",
    densityInputLabel: (min, max) => `Density ${min} to ${max}`,
    densityLock: "Lock density",
    densityLocked: "Density locked",
    densityNotice: (state) => densityNoticeText("en", state),
    densityFailure: (failure, density, observation) =>
      densityFailureText("en", failure, density, observation),
    offset: "Print offset",
    offsetUnit: "mm",
    offsetAxis: (axis) => axis.toUpperCase(),
    offsetAxisLabel: (axis) => `Offset ${axis.toUpperCase()}`,
    offsetSaveWithLabel: "Save with current label",
    offsetInputInvalid: (axis) => `Print offset ${axis.toUpperCase()} is not a valid number.`,
    offsetInputEmpty: (axis) => `Print offset ${axis.toUpperCase()} cannot be empty.`,
    offsetInputNotFinite: (axis) => `Print offset ${axis.toUpperCase()} must be a finite number in mm.`,
    serpentine: "Serpentine",
    dotSize: "Dot size",
    angle: "Angle",
    contrast: "Contrast",
    brightness: "Brightness",
    invert: "Invert",
    mirror: "Horizontal mirror",
    verticalMirror: "Vertical mirror",
    on: "On",
    off: "Off",
    reviewAmbiguousText: "Choose how to print the ambiguous text in this saved label.",
    reviewAmbiguousAction: "Review label text",
    setupCsvText: "Enable batch printing in Data source to use data fields.",
    setupCsvAction: "Open data source",
    batchScope: "Batch scope",
    batchAllRows: "All rows",
    batchRowRange: "Row range",
    picker: {
      title: "Pick rows", table: dataDialogText.en.table, clear: "Clear selection",
      empty: "Choose rows to print. Reopening or replacing the data clears your selection.",
      zero: "All checked rows have zero copies ($times).",
      summary: (checked, effective, total) => `${checked} selected · ${effective} printable · ${total} labels`,
    },
    batchFromRow: "From row",
    batchToRow: "To row",
    batchIssue: (issue) => batchPrintIssueText(issue, "en"),
    batchRangeIssue: (issue) => batchRowRangeIssueText(issue, "en"),
    batchQuantityIssue: (issue) => printFailureText("en", { reason: issue }),
    batchZeroRows: (startRow, endRow) => batchZeroRowsText(startRow, endRow, "en"),
    batchInvalid: "The batch data is invalid. Correct the CSV errors before printing.",
    batchChanged: "The batch data changed. Review the updated preview and print again.",
    rowPrevious: "Previous row",
    rowNext: "Next row",
    rowPosition: (sourceRow, totalRows) => `ROW ${sourceRow} OF ${totalRows}`,
    pdfPagesSummary: (pages, copies, total) =>
      `PDF pages set the label count: ${pages} ${pages === 1 ? "page" : "pages"}, ${copies} ${copies === 1 ? "copy" : "copies"} each, ${total} ${total === 1 ? "label" : "labels"}`,
    pdfCsvModeSummary: (sourcePage, rows, total) =>
      `CSV rows set the label count: ${rows} logical ${rows === 1 ? "row" : "rows"}, ${total} ${total === 1 ? "label" : "labels"}, each overlaid on PDF page ${sourcePage}`,
    pdfSourcePage: (sourcePage) => `Source PDF page ${sourcePage}`,
    pdfRowPosition: (sourcePage, position, total) =>
      `PDF page ${sourcePage} (page ${position} of ${total})`,
    pdfCsvConflictTitle: "PDF pages and CSV data are both present",
    pdfCsvConflictHint: "Choose which source sets the label count and contents first. They are never paired or multiplied automatically.",
    pdfCsvUsePages: "Use PDF pages only",
    pdfCsvUsePagesHint: "Print every PDF page at the global copy count without applying CSV row data.",
    pdfCsvUseCsv: "Use CSV rows only",
    pdfCsvUseCsvHint: "Print every CSV row at its $times and global copies, overlaid on the current PDF page background, without multiplying by page count.",
    pdfInvalidState: (sourcePage) => sourcePage === undefined
      ? "PDF page layers are in an invalid state and cannot be output. Close this window and recover them as ordinary layers above the canvas, then try again."
      : `Source PDF page ${sourcePage} has an invalid background state and cannot be output. Close this window and recover the page layers as ordinary layers above the canvas, then try again.`,
    pdfHiddenBase: (sourcePage) => `The background for source PDF page ${sourcePage} is hidden. This page outputs only shared objects.`,
    batchCurrentRow: (row: number, progress: number, sourcePage?: number) => sourcePage === undefined
      ? `row ${row} - ${progress}%`
      : `row ${row} (PDF page ${sourcePage}) - ${progress}%`,
    labelCount: (count) => `${count} ${count === 1 ? "label" : "labels"}`,
    printLabelCount: (count) => `Print ${count} ${count === 1 ? "label" : "labels"}`,
    previewTitle: (mode: string) => `1-BIT PREVIEW - ${mode.toUpperCase()}`,
    grayscalePreviewTitle: "GRAYSCALE PREVIEW",
    doubleColorPreviewTitle: (mode: string) => `DOUBLE-COLOR PREVIEW - ${mode.toUpperCase()}`,
    modeGroups: postProcessGroupNames.en,
    modes: postProcessNames.en,
  },
} satisfies Record<"zh_cn" | "en", PrintDialogLabels>;
