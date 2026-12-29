// Names for the editor tool rail. Barcode, QR code, ArUco, icon and PDF names
// continue to come from their existing feature packs; these entries fill the
// tool names and compact captions. Wording follows NiimBlue's
// `editor.objectpicker.*` resource so both originals stay consistent.
export type ToolRailLabels = {
  elements: string;
  expand: string;
  collapse: string;
  shapes: string;
  pdf: string;
  more: string;
  table: string;
  serial: string;
  text: string;
  rect: string;
  circle: string;
  line: string;
  image: string;
};

export const toolRailText = {
  zh_cn: {
    elements: "元素",
    expand: "展开元素栏",
    collapse: "收起元素栏",
    shapes: "形状",
    pdf: "PDF",
    more: "更多",
    table: "表格",
    serial: "序列号",
    text: "文字",
    rect: "矩形",
    circle: "圆形",
    line: "线条",
    image: "图片",
  },
  en: {
    elements: "Elements",
    expand: "Expand elements",
    collapse: "Collapse elements",
    shapes: "Shapes",
    pdf: "PDF",
    more: "More",
    table: "Table",
    serial: "Serial no.",
    text: "Text",
    rect: "Rectangle",
    circle: "Circle",
    line: "Line",
    image: "Image",
  },
} satisfies Record<"zh_cn" | "en", ToolRailLabels>;
