export const barcodeText = {
  zh_cn: {
    name: "条码", content: "内容", encoding: "编码", caption: "显示明文", on: "开", off: "关",
    position: "明文位置", positions: { top: "上置", bottom: "下置" },
    size: "明文字号（pt）", auto: "Code 128（自动）", unknown: "未知编码",
    empty: "请输入条码内容。", format: "请选择支持的条码编码。",
    data: (format: string) => `内容不符合 ${format} 的要求。请检查字符、长度和校验位。`,
    eanDigits: "EAN-13 需要 12 位数字，或含校验位的 13 位数字。", eanCheck: "EAN-13 校验位错误。",
    length: "Code 128 B 内容最多 229 个字符。", height: "条码高度不足。请减小明文字号或增加条码高度。",
    clipped: "纸边截断了条码。请移动条码、调整标签大小或检查打印偏移。",
    captionClipped: "纸边截断了条码上置明文。请移动条码、调整标签大小或检查打印偏移。",
    overlap: "纸边墨迹重叠，无法确认条码是否完整。请将条码往纸内移动后再打印。",
    uppercase: "Code 39 将英文字母编码为大写。",
  },
  en: {
    name: "Barcode", content: "Content", encoding: "Encoding", caption: "Show caption", on: "On", off: "Off",
    position: "Caption position", positions: { top: "Above", bottom: "Below" },
    size: "Caption size (pt)", auto: "Code 128 (auto)", unknown: "Unknown format",
    empty: "Enter barcode content.", format: "Choose a supported barcode format.",
    data: (format: string) => `Invalid ${format} data. Check the characters, length and any check digit.`,
    eanDigits: "EAN-13 requires 12 digits, or 13 including the check digit.", eanCheck: "Invalid EAN-13 check digit.",
    length: "Code 128 B accepts up to 229 characters.", height: "The bars need more height. Reduce the caption size or increase the barcode height.",
    clipped: "The label edge cuts off this barcode. Move the barcode, resize the label or check the print offset.",
    captionClipped: "The label edge cuts off the barcode caption above the bars. Move the barcode, resize the label or check the print offset.",
    overlap: "Ink overlaps the barcode at the label edge. Move the barcode farther inside the label before printing.",
    uppercase: "Code 39 encodes letters in uppercase.",
  },
};
import type { BarcodeIssue } from "$/utils/barcode";

export function barcodeMessage(issue: BarcodeIssue, format: unknown, labels: typeof barcodeText.en) {
  return issue === "data" ? labels.data(String(format)) : labels[issue];
}
