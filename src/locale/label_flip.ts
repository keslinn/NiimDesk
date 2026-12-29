import type { InterfaceLocale } from "$/locale/interface_language";

export const labelFlipText = {
  zh_cn: {
    lang: "zh-CN", title: "内容也跟着转吗？", close: "关闭", cancel: "取消",
    paperOnly: "只转标签纸", rotateContent: "一起旋转", remember: "本页默认一起旋转",
    options: "旋转设置", ask: "每次询问", always: "默认一起旋转",
    overflow: "部分内容可能超出画布，打印时会被裁切。请检查位置或撤销旋转。",
    outsidePaper: "部分内容超出纸边，打印时将按纸边裁切。请将内容移回纸内或撤销旋转。",
    feed: "出纸方向", roll: "卷上规格", edge: { bottom: "向下", left: "向左", top: "向上", right: "向右" },
    newTitle: "新建标签", create: "创建", width: "宽", height: "高", swap: "互换宽高",
    measureAlong: "量高方向",
    guide: "纸卷放在下方，向上拉出一张标签。\n左右量宽度，沿出纸方向量高度。\n含纸尾，不含底纸边缘和标签间隙。",
    loose: "只有单张时，请对照原卷、包装说明或已核实的预设。",
    invalid: "请输入大于零的宽度和高度（毫米）。", presets: "纸张预设", custom: "自定义",
    presetError: "部分预设无法读取，请检查纸张设置。",
  },
  en: {
    lang: "en", title: "Rotate the content too?", close: "Close", cancel: "Cancel",
    paperOnly: "Paper only", rotateContent: "Rotate together", remember: "Rotate together by default on this page",
    options: "Rotation settings", ask: "Ask every time", always: "Rotate together by default",
    overflow: "Some content may be clipped when printed. Check its position or undo the rotation.",
    outsidePaper: "Some content crosses the paper edge and will be clipped when printed. Move it onto the paper or undo the rotation.",
    feed: "Feed direction", roll: "On roll", edge: { bottom: "Bottom", left: "Left", top: "Top", right: "Right" },
    newTitle: "New label", create: "Create", width: "Width", height: "Height", swap: "Swap width and height",
    measureAlong: "Measure height",
    guide: "Place roll below. Pull one label up.\nMeasure width across, height up.\nInclude tail. Skip liner edges and gaps.",
    loose: "For loose labels, check the roll, packaging or a verified preset.",
    invalid: "Enter positive values for width and height in mm.", presets: "Paper presets", custom: "Custom",
    presetError: "Some presets could not be loaded. Check the paper settings.",
  },
} satisfies Record<InterfaceLocale, Record<string, string | Record<string, string>>>;

export type LabelFlipText = typeof labelFlipText.en;
