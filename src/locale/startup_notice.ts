// Employee-facing text for the startup notice bar. Every notice is stored as
// a structured reason until render time, so switching the interface language
// re-renders the same failure without reading the link again, re-preparing
// fonts, or re-applying the default template. App-written reasons are
// translated; browser, SDK, zlib and schema diagnostics stay verbatim.

import { arUcoText } from "$/locale/aruco";
import { fontsDialogText } from "$/locale/fonts_dialog";
import { iconPickerText } from "$/locale/icon_picker";
import { libraryText } from "$/locale/library";
import { paperTableStructureReasonText } from "$/locale/paper_table";
import { localizedLabels, type InterfaceLocale } from "$/locale/interface_language";
import type { DefaultTemplateLoadResult } from "$/utils/persistence";
import type {
  FabricDataProblem,
  TemplateValidationProblem,
} from "$/utils/import_safety";
import {
  LibraryProblemError,
  libraryProblemDetail,
  libraryProblemFrom,
  type LibraryProblem,
} from "$/utils/library_problems";
import { CanvasLoadError, type CanvasLoadProblem } from "$/utils/load_problems";
import { LabelLinkError, type LabelLinkProblem } from "$/utils/link_problems";
import {
  FontProblemError,
  fontProblemFrom,
  type FontProblem,
} from "$/utils/font_problems";
import { BuiltinIconFontError } from "$/icons/material_icons";

/** Every startup notice keeps its structured reason. Raw `detail` fields are
 *  never translated. */
export type StartupNotice =
  | { code: "link-data"; problem: LabelLinkProblem }
  | { code: "link-problem"; problem: LibraryProblem }
  | { code: "link-canvas"; detail: string; problem?: CanvasLoadProblem }
  | { code: "link-font"; problem: FontProblem }
  | { code: "link-icon-font" }
  | { code: "link-generic"; detail: string }
  | { code: "default-unreadable"; detail: string }
  | { code: "default-json"; detail: string }
  | { code: "default-problem"; problem: LibraryProblem }
  | { code: "default-canvas"; detail: string; problem?: CanvasLoadProblem }
  | { code: "default-font"; problem: FontProblem }
  | { code: "default-icon-font" }
  | { code: "default-generic"; detail: string }
  | { code: "default-superseded" }
  | { code: "user-fonts"; detail: string };

/** The startup default is only skipped after the document changed during its
 *  preparation. This notice has no external diagnostic to preserve. */
export const startupDefaultSupersededNotice: StartupNotice = { code: "default-superseded" };

/** Every wrapped failure in the chain, so a generic library wrapper cannot
 *  hide the app reason underneath it. Depth is bounded; cycles stop early. */
const causeChain = (error: unknown): unknown[] => {
  const chain: unknown[] = [error];
  let current: unknown = error;
  for (let depth = 0; depth < 4; depth++) {
    if (current === null || typeof current !== "object") break;
    const cause = (current as { cause?: unknown }).cause;
    if (cause === undefined) break;
    chain.push(cause);
    current = cause;
  }
  return chain;
};

const deepStartupCause = (
  error: unknown,
):
  | { code: "canvas"; detail: string; problem?: CanvasLoadProblem }
  | { code: "icon-font" }
  | { code: "font"; problem: FontProblem }
  | null => {
  // Inspect every wrapper from the outside in: an outer LibraryProblemError
  // must not hide the identifiable failure underneath, and a BuiltinIconFontError
  // whose own `cause` is a plain browser error must still be recognized by
  // its own type rather than only by its innermost cause.
  for (const candidate of causeChain(error)) {
    if (candidate instanceof CanvasLoadError) {
      return { code: "canvas", detail: candidate.detail, problem: candidate.problem };
    }
    if (candidate instanceof BuiltinIconFontError) return { code: "icon-font" };
    if (candidate instanceof FontProblemError) {
      return { code: "font", problem: fontProblemFrom(candidate) };
    }
  }
  return null;
};

const linkFromError = (error: unknown): StartupNotice => {
  if (error instanceof LabelLinkError) return { code: "link-data", problem: error.problem };
  const deep = deepStartupCause(error);
  if (deep?.code === "canvas") {
    return { code: "link-canvas", detail: deep.detail, problem: deep.problem };
  }
  if (deep?.code === "icon-font") return { code: "link-icon-font" };
  if (deep?.code === "font") return { code: "link-font", problem: deep.problem };
  if (error instanceof LibraryProblemError) {
    return { code: "link-problem", problem: error.problem };
  }
  const problem = libraryProblemFrom(error);
  if (problem) return { code: "link-problem", problem };
  return { code: "link-generic", detail: libraryProblemDetail(error) };
};

const defaultPrepareFromError = (error: unknown): StartupNotice => {
  const deep = deepStartupCause(error);
  if (deep?.code === "canvas") {
    return { code: "default-canvas", detail: deep.detail, problem: deep.problem };
  }
  if (deep?.code === "icon-font") return { code: "default-icon-font" };
  if (deep?.code === "font") return { code: "default-font", problem: deep.problem };
  if (error instanceof LibraryProblemError) {
    return { code: "default-problem", problem: error.problem };
  }
  const problem = libraryProblemFrom(error);
  if (problem) return { code: "default-problem", problem };
  return { code: "default-generic", detail: libraryProblemDetail(error) };
};

/** A `#load` / `#uload` rejection or a failure while opening its template. */
export const startupNoticeFromLinkError = (error: unknown): StartupNotice =>
  linkFromError(error);

/** A stored default template that could not be read or validated. */
export const startupNoticeFromDefaultRead = (
  result: Extract<DefaultTemplateLoadResult, { status: "unreadable" | "invalid" }>,
): StartupNotice => {
  if (result.status === "unreadable") {
    return { code: "default-unreadable", detail: libraryProblemDetail(result.error) };
  }
  if (result.error instanceof SyntaxError) {
    return { code: "default-json", detail: libraryProblemDetail(result.error) };
  }
  const problem = libraryProblemFrom(result.error);
  if (problem) return { code: "default-problem", problem };
  return { code: "default-generic", detail: libraryProblemDetail(result.error) };
};

/** A default template that passed storage validation but failed preparation. */
export const startupNoticeFromDefaultError = (error: unknown): StartupNotice =>
  defaultPrepareFromError(error);

/** The optional first user-font sync failed. The raw browser/SDK diagnostic is
 *  kept after a translated action so the editor can still be used. */
export const startupNoticeFromFontError = (error: unknown): StartupNotice => ({
  code: "user-fonts",
  detail: libraryProblemDetail(error),
});

const mebibytes = (bytes: number): string => {
  const value = bytes / (1024 * 1024);
  return Number.isInteger(value) ? String(value) : value.toFixed(1);
};

const rawDiagnostic = (detail: string, english: boolean): string => {
  const text = detail.trim();
  if (!text) return "";
  return english ? ` Original diagnostic: ${text}` : ` 原始诊断：${text}`;
};

const rawValidation = (detail: string, english: boolean): string => {
  const text = detail.trim();
  if (!text) return "";
  return english ? ` Original validation: ${text}` : `原始校验信息：${text}`;
};

const issueLocation = (path: string | undefined, english: boolean): string =>
  path ? (english ? ` at ${path}` : `（位置：${path}）`) : "";

/** Name a project-owned Fabric validation cause without reading the English
 *  diagnostic. Limits and object types come from the structured issue. */
const fabricCauseText = (problem: FabricDataProblem, english: boolean): string => {
  switch (problem.code) {
    case "unsupported-object-type":
      return english
        ? problem.type
          ? `unsupported graphic object type “${problem.type}”`
          : "a graphic object has no type"
        : problem.type
          ? `不支持的图形对象类型“${problem.type}”`
          : "图形对象缺少类型";
    case "object-limit":
      return english
        ? `the label has more than the ${problem.maximum}-object limit`
        : `图形对象数量超过 ${problem.maximum} 个的上限`;
    case "image-not-embedded":
      return english
        ? "an image object does not use embedded PNG, JPEG, GIF, BMP, or WebP data"
        : "图片对象没有使用内嵌的 PNG、JPEG、GIF、BMP 或 WebP 数据";
    case "blocked-key":
      return english
        ? `the graphic data contains the blocked key “${problem.key}”`
        : `图形数据包含被禁止的键“${problem.key}”`;
    case "group-not-array":
      return english
        ? "a group object's objects value is not an object array"
        : "组对象的 objects 数据不是对象数组";
    case "nesting-limit":
      return english
        ? `the graphic data is nested more than ${problem.maximum} levels deep`
        : `图形数据嵌套超过 ${problem.maximum} 层上限`;
    case "oversized-string":
      return english
        ? `a string in the graphic data exceeds the ${problem.maximumChars}-character limit`
        : `图形数据中的字符串超过 ${problem.maximumChars} 字符上限`;
    case "non-finite-number":
      return english
        ? "the graphic data contains a non-finite number"
        : "图形数据包含非有限数值";
    case "table-invalid":
      {
        const reason = problem.problem
          ? paperTableStructureReasonText(problem.problem, english ? "en" : "zh-CN")
          : problem.reason;
        return english
          ? `a paper table object has invalid structure (${reason})`
          : `纸面表格对象结构无效（${reason}）`;
      }
    case "unsupported-value":
      return english
        ? "the graphic data contains an unsupported value"
        : "图形数据包含不支持的值";
  }
};

/** A project-owned schema rejection other than raster, with its object or
 *  field path and the original validation diagnostic kept beside it. */
const templateCauseText = (
  cause: TemplateValidationProblem,
  path: string | undefined,
  english: boolean,
): string => {
  const at = issueLocation(path, english);
  switch (cause.code) {
    case "fabric":
      return `${fabricCauseText(cause.problem, english)}${at}`;
    case "thumbnail-invalid":
      return english
        ? `the thumbnail is not a valid embedded PNG, JPEG, GIF, BMP, or WebP image${at}`
        : `缩略图不是有效的内嵌 PNG、JPEG、GIF、BMP 或 WebP 图片数据${at}`;
    case "thumbnail-too-large":
      return english
        ? `the thumbnail exceeds the ${cause.maximumChars}-character limit${at}`
        : `缩略图超过 ${cause.maximumChars} 字符上限${at}`;
    case "embedded-fonts-too-large":
      return english
        ? `the embedded font data exceeds the ${cause.maximumChars}-character total limit${at}`
        : `随附字体数据合计超过 ${cause.maximumChars} 字符上限${at}`;
    case "too-many-objects":
      return english
        ? `the label has more than the ${cause.maximum}-object limit${at}`
        : `图形对象数量超过 ${cause.maximum} 个的上限${at}`;
    case "too-many-fonts":
      return english
        ? `the label embeds more than the ${cause.maximum}-font limit${at}`
        : `随附字体数量超过 ${cause.maximum} 个的上限${at}`;
    case "csv-too-long":
      return english
        ? `the batch data exceeds the ${cause.maximumChars}-character limit${at}`
        : `批量数据超过 ${cause.maximumChars} 字符上限${at}`;
  }
};

const fileInvalidCauseText = (
  problem: Extract<LibraryProblem, { code: "file-invalid" }>,
  english: boolean,
): string | null => {
  if (!problem.cause) return null;
  const reason = templateCauseText(problem.cause, problem.path, english);
  const action = english
    ? " Ask the sender to fix the label and create the link again."
    : "请让分享者修正标签后重新生成链接。";
  const detail = rawValidation(problem.detail, english);
  return english
    ? `The label link could not be opened. The label file is invalid: ${reason}.${action}${detail}`
    : `无法打开标签链接。标签文件无效：${reason}。${action}${detail}`;
};

const fileInvalidDefaultText = (
  problem: Extract<LibraryProblem, { code: "file-invalid" }>,
  english: boolean,
): string | null => {
  if (!problem.cause) return null;
  const reason = templateCauseText(problem.cause, problem.path, english);
  const action = english
    ? " Remove or reset the default template in the Library and try again."
    : "请在标签库中移除或重新设置默认模板后重试。";
  const detail = rawValidation(problem.detail, english);
  return english
    ? `The default template could not be loaded. The label file is invalid: ${reason}.${action}${detail}`
    : `无法加载默认模板。标签文件无效：${reason}。${action}${detail}`;
};

/** The shared ArUco validation text already exists for both languages; keep
 *  the raw diagnostic only when it differs from the live-language sentence. */
const invalidArucoText = (detail: string, english: boolean): string => {
  const invalid = localizedLabels(arUcoText, english ? "en" : "zh_cn").invalid;
  const raw = detail.trim() === invalid ? "" : rawDiagnostic(detail, english);
  return english
    ? `the label contains an invalid ArUco marker. ${invalid}${raw}`
    : `标签中的 ArUco 标记无效。${invalid}${raw}`;
};

const linkDataText = (problem: LabelLinkProblem, english: boolean): string => {
  switch (problem.code) {
    case "data-too-large": {
      const limit = mebibytes(problem.maximumBytes);
      if (english) {
        const data = problem.format === "plain" ? "label data" : "compressed label data";
        return `The ${data} in the link is above the ${limit} MiB share limit. Ask the sender to uncheck batch data or reduce the label content, then create the link again.`;
      }
      const data = problem.format === "plain" ? "标签数据" : "压缩后的标签数据";
      return `链接中的${data}超过 ${limit} MiB 的分享上限。请让分享者取消勾选批量数据或精简标签内容后重新生成链接。`;
    }
    case "decompressed-too-large": {
      const limit = mebibytes(problem.maximumBytes);
      return english
        ? `The label data in the link is larger than ${limit} MiB after decompression. Ask the sender to reduce the label content and create the link again.`
        : `链接中的标签数据解压后超过 ${limit} MiB 上限。请让分享者精简标签内容后重新生成链接。`;
    }
    case "base64-invalid":
      return english
        ? `The label data in the link is not valid Base64; the link may be incomplete. Ask the sender to copy the complete link again.${rawDiagnostic(problem.detail, true)}`
        : `链接中的标签数据不是有效的 Base64，可能复制不完整。请让分享者重新复制完整链接后重试。${rawDiagnostic(problem.detail, false)}`;
    case "decompress-failed":
      return english
        ? `The compressed data in the link could not be decompressed; it may be damaged or incomplete. Ask the sender to copy the complete link again.${rawDiagnostic(problem.detail, true)}`
        : `链接中的压缩数据无法解压，可能已损坏或复制不完整。请让分享者重新复制完整链接后重试。${rawDiagnostic(problem.detail, false)}`;
    case "json-invalid":
      return english
        ? `The data in the link is not valid JSON; the link may be incomplete. Ask the sender to copy the complete link again.${rawDiagnostic(problem.detail, true)}`
        : `链接中的数据不是有效的 JSON，可能复制不完整。请让分享者重新复制完整链接后重试。${rawDiagnostic(problem.detail, false)}`;
  }
};

const linkProblemText = (problem: LibraryProblem, english: boolean): string => {
  if (problem.code === "open-failed") {
    return english
      ? `The label link could not be opened: ${problem.detail}`
      : `无法打开标签链接：${problem.detail}`;
  }
  if (problem.code === "file-invalid") {
    const specific = fileInvalidCauseText(problem, english);
    if (specific) return specific;
  }
  // The library text already names the local reason and action. A received
  // link may have been created elsewhere, so add the sender-side next step.
  const sharedFix = problem.code === "file-invalid" || problem.code === "embedded-font-failed";
  if (english) {
    const hint = sharedFix
      ? " If someone else shared this link, ask them to fix the label and create the link again."
      : "";
    return `The label link could not be opened. ${libraryText.en.problem(problem)}${hint}`;
  }
  const hint = sharedFix
    ? " 若链接由他人分享，请让分享者修正标签后重新生成链接。"
    : "";
  return `无法打开标签链接。${localizedLabels(libraryText, "zh_cn").problem(problem)}${hint}`;
};

const defaultProblemText = (problem: LibraryProblem, english: boolean): string => {
  if (problem.code === "open-failed") {
    return english
      ? `The default template could not be loaded: ${problem.detail}`
      : `无法加载默认模板：${problem.detail}`;
  }
  if (problem.code === "file-invalid") {
    const specific = fileInvalidDefaultText(problem, english);
    if (specific) return specific;
  }
  if (english) {
    return `The default template could not be loaded. ${libraryText.en.problem(problem)}`;
  }
  return `无法加载默认模板。${localizedLabels(libraryText, "zh_cn").problem(problem)}`;
};

const linkText = (notice: StartupNotice, english: boolean): string => {
  switch (notice.code) {
    case "link-data":
      return linkDataText(notice.problem, english);
    case "link-problem":
      return linkProblemText(notice.problem, english);
    case "link-canvas":
      if (notice.problem?.code === "table-invalid") {
        const reason = notice.problem.problem
          ? paperTableStructureReasonText(notice.problem.problem, english ? "en" : "zh-CN")
          : "";
        return english
          ? `The label link could not be opened: the paper table structure is invalid${reason ? `: ${reason}` : ""}. The linked label was not applied. Ask the sender to fix the table and create the link again.${rawDiagnostic(notice.detail, true)}`
          : `无法打开标签链接：纸面表格结构无效${reason ? `：${reason}` : ""}。链接中的标签未应用。请让分享者修正表格后重新生成链接。${rawDiagnostic(notice.detail, false)}`;
      }
      if (notice.problem?.code === "aruco-invalid") {
        return english
          ? `The label link could not be opened: ${invalidArucoText(notice.detail, true)} The linked label was not applied. Ask the sender to fix the marker and create the link again.`
          : `无法打开标签链接：${invalidArucoText(notice.detail, false)} 链接中的标签未应用。请让分享者修正该标记后重新生成链接。`;
      }
      return english
        ? `The label link could not be opened: its label contains objects that could not be loaded. The linked label was not applied. Ask the sender to export the label again and retry.${rawDiagnostic(notice.detail, true)}`
        : `无法打开标签链接：链接中的标签含有无法加载的对象。链接中的标签未应用。请让分享者重新导出标签后重试。${rawDiagnostic(notice.detail, false)}`;
    case "link-font": {
      const detail = english
        ? fontsDialogText.en.failure("import", notice.problem)
        : localizedLabels(fontsDialogText, "zh_cn").failure("import", notice.problem);
      return english
        ? `The label link could not be opened. An embedded font could not be prepared. ${detail} The linked label was not applied.`
        : `无法打开标签链接。链接中的随附字体未能准备。${detail} 链接中的标签未应用。`;
    }
    case "link-icon-font":
      return english
        ? `The label link could not be opened. ${iconPickerText.en.fontUnavailable} The linked label was not applied.`
        : `无法打开标签链接。${localizedLabels(iconPickerText, "zh_cn").fontUnavailable} 链接中的标签未应用。`;
    case "link-generic":
      return english
        ? `The label link could not be opened: ${notice.detail}`
        : `无法打开标签链接：${notice.detail}`;
    default:
      return "";
  }
};

const defaultText = (notice: StartupNotice, english: boolean): string => {
  switch (notice.code) {
    case "default-unreadable":
      return english
        ? `The browser's saved default template could not be read: ${notice.detail}. Check that this site is allowed to use local storage, then try again.`
        : `无法读取浏览器中保存的默认模板：${notice.detail}。请检查此站点是否允许使用本地存储后重试。`;
    case "default-json":
      return english
        ? `The default template could not be loaded: the saved default template is not valid JSON. Remove or reset the default template in the Library and try again.${rawDiagnostic(notice.detail, true)}`
        : `无法加载默认模板：浏览器中保存的默认模板不是有效的 JSON。请在标签库中移除或重新设置默认模板后重试。${rawDiagnostic(notice.detail, false)}`;
    case "default-problem":
      return defaultProblemText(notice.problem, english);
    case "default-canvas":
      if (notice.problem?.code === "table-invalid") {
        const reason = notice.problem.problem
          ? paperTableStructureReasonText(notice.problem.problem, english ? "en" : "zh-CN")
          : "";
        return english
          ? `The default template could not be loaded: the paper table structure is invalid${reason ? `: ${reason}` : ""}. The default template was not applied; the built-in starter label is still open.${rawDiagnostic(notice.detail, true)}`
          : `无法加载默认模板：纸面表格结构无效${reason ? `：${reason}` : ""}。默认模板未应用，仍使用内置示例标签。${rawDiagnostic(notice.detail, false)}`;
      }
      if (notice.problem?.code === "aruco-invalid") {
        return english
          ? `The default template could not be loaded: ${invalidArucoText(notice.detail, true)} The default template was not applied; the built-in starter label is still open.`
          : `无法加载默认模板：${invalidArucoText(notice.detail, false)} 默认模板未应用，仍使用内置示例标签。`;
      }
      return english
        ? `The default template could not be loaded: it contains objects that could not be loaded. The default template was not applied; the built-in starter label is still open.${rawDiagnostic(notice.detail, true)}`
        : `无法加载默认模板：默认模板中含有无法加载的对象。默认模板未应用，仍使用内置示例标签。${rawDiagnostic(notice.detail, false)}`;
    case "default-font": {
      const detail = english
        ? fontsDialogText.en.failure("import", notice.problem)
        : localizedLabels(fontsDialogText, "zh_cn").failure("import", notice.problem);
      return english
        ? `The default template could not be loaded. An embedded font could not be prepared. ${detail} The default template was not applied; the built-in starter label is still open.`
        : `无法加载默认模板。默认模板中的随附字体未能准备。${detail} 默认模板未应用，仍使用内置示例标签。`;
    }
    case "default-icon-font":
      return english
        ? `The default template could not be loaded. ${iconPickerText.en.fontUnavailable} The default template was not applied; the built-in starter label is still open.`
        : `无法加载默认模板。${localizedLabels(iconPickerText, "zh_cn").fontUnavailable} 默认模板未应用，仍使用内置示例标签。`;
    case "default-generic":
      return english
        ? `The default template could not be loaded: ${notice.detail}`
        : `无法加载默认模板：${notice.detail}`;
    case "default-superseded":
      return english
        ? "The default template was not applied because the label changed while it was loading. Nothing was replaced, so your changes were kept."
        : "默认模板未应用：加载期间标签已被修改。为避免覆盖你的修改，本次未替换任何内容。";
    case "user-fonts":
      return english
        ? `User fonts could not be prepared: ${notice.detail}. Repair or remove the affected font in Custom fonts.`
        : `无法准备用户字体：${notice.detail}。请在“自定义字体”中修复或移除相应字体。`;
    default:
      return "";
  }
};

export const startupNoticeText = (locale: InterfaceLocale, notice: StartupNotice): string => {
  const english = locale === "en";
  switch (notice.code) {
    case "link-data":
    case "link-problem":
    case "link-canvas":
    case "link-font":
    case "link-icon-font":
    case "link-generic":
      return linkText(notice, english);
    case "default-unreadable":
    case "default-json":
    case "default-problem":
    case "default-canvas":
    case "default-font":
    case "default-icon-font":
    case "default-generic":
    case "default-superseded":
    case "user-fonts":
      return defaultText(notice, english);
  }
};

export const startupNoticeTexts = {
  zh_cn: {
    paperReadFailed: "无法读取上次的纸张设置，已使用默认纸张。",
    paperWriteFailed: "无法在此浏览器中记住纸张设置。本次编辑仍可继续。",
    dismiss: "关闭",
    dismissLabel: "关闭提示",
  },
  en: {
    paperReadFailed: "Could not read the last paper settings. Using the default paper.",
    paperWriteFailed: "This browser could not remember the paper settings. You can keep editing.",
    dismiss: "Dismiss",
    dismissLabel: "Dismiss notice",
  },
} as const satisfies Record<InterfaceLocale, { dismiss: string; dismissLabel: string; paperReadFailed: string; paperWriteFailed: string }>;
