import {
  MAX_IMAGE_DIMENSION,
  MAX_IMAGE_FILE_BYTES,
  MAX_IMAGE_PIXELS,
} from "$/utils/import_safety";
import type { RasterImageErrorCode } from "$/utils/image_import";
import type { SvgVectorErrorCode } from "$/utils/svg_import";

const maximumMegabytes = Math.floor(MAX_IMAGE_FILE_BYTES / (1024 * 1024));

export type ImageImportErrorCode = RasterImageErrorCode | SvgVectorErrorCode;

export type ImageImportLabels = Record<ImageImportErrorCode, (fileName: string) => string> & {
  dismiss: string;
  dismissLabel: string;
};

export const imageImportText: Record<"zh_cn" | "en", ImageImportLabels> = {
  zh_cn: {
    unsupported: (name) => `无法添加“${name}”：请选择 PNG、JPEG、GIF、BMP 或 WebP 图片。`,
    "too-large": (name) => `“${name}”超过 ${maximumMegabytes} MB，未能添加。`,
    decode: (name) => `“${name}”已损坏或不是有效图片，未能添加。`,
    dimensions: (name) =>
      `“${name}”超出 ${MAX_IMAGE_DIMENSION} 像素边长或 ${MAX_IMAGE_PIXELS.toLocaleString()} 像素上限，未能添加。`,
    "svg-too-large": (name) => `“${name}”超过 ${maximumMegabytes} MB，未能添加。`,
    "svg-decode": (name) => `“${name}”不是有效的 SVG 矢量文件，未能添加。`,
    "svg-external": (name) => `“${name}”包含外部资源或不支持的资源引用，无法导入。`,
    "svg-empty": (name) => `“${name}”中没有可用的本地矢量图形，未能添加。`,
    "svg-complex": (name) => `“${name}”包含的图形对象超过单个标签上限，未能添加。`,
    "svg-unsafe": (name) => `“${name}”含有脚本或外部实体，未能添加。`,
    dismiss: "关闭",
    dismissLabel: "关闭图片提示",
  },
  en: {
    unsupported: (name) => `"${name}" is not a supported image. Choose a PNG, JPEG, GIF, BMP or WebP file.`,
    "too-large": (name) => `"${name}" is larger than ${maximumMegabytes} MB and was not added.`,
    decode: (name) => `"${name}" is damaged or not a valid image and was not added.`,
    dimensions: (name) =>
      `"${name}" exceeds the ${MAX_IMAGE_DIMENSION} px side or ${MAX_IMAGE_PIXELS.toLocaleString()} pixel limit and was not added.`,
    "svg-too-large": (name) => `"${name}" is larger than ${maximumMegabytes} MB and was not added.`,
    "svg-decode": (name) => `"${name}" is not a valid SVG vector file and was not added.`,
    "svg-external": (name) =>
      `"${name}" contains external resources or unsupported references and cannot be imported.`,
    "svg-empty": (name) => `"${name}" contains no usable local vector graphics and was not added.`,
    "svg-complex": (name) => `"${name}" contains more objects than a label can hold and was not added.`,
    "svg-unsafe": (name) => `"${name}" contains a script or external entity and was not added.`,
    dismiss: "Dismiss",
    dismissLabel: "Dismiss image notice",
  },
};

export type ImageImportNotice = { code: ImageImportErrorCode; fileName: string };
