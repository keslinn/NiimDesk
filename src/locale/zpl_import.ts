import type { ZplFailure } from "$/utils/zpl_import";

type ZplLabels = {
  tool: string;
  dismiss: string;
  dismissLabel: string;
  problem: Record<ZplFailure, (file: string, command: string) => string>;
};

export const zplImportText: Record<"en" | "zh_cn", ZplLabels> = {
  zh_cn: {
    tool: "导入 ZPL 首张标签",
    dismiss: "关闭",
    dismissLabel: "关闭 ZPL 提示",
    problem: {
      file: name => `无法导入“${name}”。请选择本地 ZPL 文件。`,
      large: name => `“${name}”超出文件大小限制。当前标签未更改。`,
      empty: name => `“${name}”中没有可导入的标签。当前标签未更改。`,
      command: (name, command) => `“${name}”的首张标签无法完整渲染，请检查指令 ${command}。当前标签未更改。`,
      paper: name => `“${name}”的首张内容超出当前纸面。请增大标签尺寸后重试。当前标签未更改。`,
      render: name => `无法完整读取或渲染“${name}”的首张标签。当前标签未更改。`,
    },
  },
  en: {
    tool: "Import first ZPL label",
    dismiss: "Dismiss",
    dismissLabel: "Dismiss ZPL notice",
    problem: {
      file: name => `Could not import “${name}”. Choose a local ZPL file.`,
      large: name => `“${name}” exceeds the file size limit. The current label was not changed.`,
      empty: name => `“${name}” contains no label to import. The current label was not changed.`,
      command: (name, command) => `The first label in “${name}” could not be rendered in full. Check ${command}. The current label was not changed.`,
      paper: name => `The first label in “${name}” extends beyond the current paper. Increase the label size and try again. The current label was not changed.`,
      render: name => `Could not read or fully render the first label in “${name}”. The current label was not changed.`,
    },
  },
};
