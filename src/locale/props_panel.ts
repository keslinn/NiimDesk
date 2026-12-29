// Employee-facing chrome of the Properties panel. Object type names and
// layer-order wording come from the Layers pack so both panels call the same
// object the same thing. Paper settings are used when nothing is selected and
// text typography is used for the text object, and image editing for the image
// object. Barcode, QR and ArUco controls keep their existing sources; the text
// font picker and variable-text controls reuse the font and text-field packs.
// Units, numeric values, employee layer names and the document content stay
// untouched.

import { englishHeadWarningLabels, type HeadWarningLabels } from "$/utils/printhead_warnings";
import { layersText, type LayerTypeNames } from "./layers";
import { quickPrintText, type QuickPrintText } from "./quick_print";

export type PaperSettingsText = {
  size: string;
  width: string;
  height: string;
  sizeError: (maxSide: number, maxPixels: number) => string;
  direction: string;
  printDirection: string;
  directions: { left: string; top: string; bottom: string; right: string };
  resolution: string;
  customDpmm: string;
  resolutionHint: string;
  shape: string;
  shapes: { rect: string; rounded_rect: string; circle: string };
  layout: string;
  split: string;
  splitOptions: { none: string; vertical: string; horizontal: string };
  parts: string;
  partsError: string;
  mirror: string;
  mirrorOptions: { none: string; copy: string; flip: string };
  tailPosition: string;
  tailPositions: { right: string; bottom: string; left: string; top: string };
  tailLength: string;
  tailLengthError: (maximum: number | string) => string;
  tailHint: string;
  warnings: HeadWarningLabels;
};

export type TextSettingsText = {
  direction: string; horizontal: string; layout: string; geometry: string;
  variables: string; missingColumn: (column: string) => string;
  edit: string; content: string; cancel: string; apply: string;
  italic: string; underline: string; reverse: string;
  anchor: string; anchors: { top: string; center: string; bottom: string };
  anchorOptions: { top: string; center: string; bottom: string };
  foreground: string; background: string; spacing: string; lineHeight: string;
  vertical: string; columnHeight: string; columnSpacing: string; fitHeightHint: string;
  bulk: string;
  size: string;
  sizeMixed: string;
  fontSizeDecrease: string;
  fontSizeIncrease: string;
  fontSizePresets: string;
  fontSizeOption: (value: string) => string;
  bold: string;
  align: string;
  alignOptions: { left: string; center: string; right: string };
  alignAction: (direction: string) => string;
  autoWidth: string;
  autoFit: string;
  wrapHeight: string;
  fitLabel: string;
  fillLabel: string;
  fillTextHint: string;
  fillVerticalHint: string;
  on: string;
  off: string;
  mixed: string;
  state: (name: string, state: "on" | "off" | "mixed") => string;
};

export type ImageSettingsText = {
  replace: string;
  replaceHint: string;
  fit: string;
  fitHint: string;
  cropFlip: string;
  adjusted: string;
  thresholdHint: string;
  flipH: string;
  flipV: string;
  flipHHint: string;
  flipVHint: string;
  invert: string;
  invertHint: string;
  blackWhite: string;
  blackWhiteHint: string;
  crop: string;
  cropHint: string;
  cropSides: { left: string; right: string; top: string; bottom: string };
  resetCrop: string;
  resetCropHint: string;
  tone: string;
  contrast: string;
  threshold: string;
  dither: string;
  ditherOptions: { none: string; ordered: string; diffusion: string };
  toneHint: string;
  resetTone: string;
  resetToneHint: string;
};

export type PropsPanelText = {
  label: string;
  noSelection: string;
  emptyHint: string;
  selected: string;
  selectedCount: (count: number) => string;
  objectCount: (count: number) => string;
  position: string;
  x: string;
  y: string;
  angle: string;
  widthHeight: string;
  width: string;
  height: string;
  arrange: string;
  layout: {
    quick: string; horizontal: string; vertical: string;
    horizontalHint: string; verticalHint: string;
    noHorizontal: string; noVertical: string; overflow: string;
    gapHint: string;
    fold: string; label: string; group: string; mixed: string;
    segment: (index: number, count: number) => string;
    peerHints: string[];
  };
  alignObjects: string;
  distribute: string;
  alignSafeArea: string;
  layer: string;
  pdfMirrorDisabled: string;
  codeMirrorWarning: string;
  mirrorAnyway: string;
  align: {
    left: string;
    centerH: string;
    right: string;
    top: string;
    centerV: string;
    bottom: string;
  };
  alignObjectsAction: (edge: string) => string;
  alignSafeAreaAction: (edge: string) => string;
  distributeHorizontal: string;
  distributeVertical: string;
  distributeHorizontalAction: string;
  distributeVerticalAction: string;
  toFront: string;
  toBack: string;
  bringToFront: string;
  sendToBack: string;
  bringSelectionToFront: string;
  sendSelectionToBack: string;
  groupSelection: string;
  ungroup: string;
  deleteObject: string;
  types: LayerTypeNames;
  text: TextSettingsText;
  vector: {
    appearance: string; radius: string; strokeWidth: string; stroke: string; fill: string;
    lineStyle: string; solid: string; dashed: string; customDash: string; dashLength: string; dashGap: string;
    colors: { black: string; white: string; red: string; transparent: string };
    customPaint: string; keepRatio: string; fit: string; stretch: string; contain: string; cover: string;
    centerH: string; centerV: string;
  };
  image: ImageSettingsText;
  paper: PaperSettingsText;
  quickPrint: QuickPrintText;
};

export const propsPanelText = {
  zh_cn: {
    label: "标签",
    noSelection: "未选择",
    emptyHint: "从工具栏添加对象，或点击画布中的对象进行选择与编辑。双击文字可直接输入。",
    selected: "已选择",
    selectedCount: (count: number) => `已选择 ${count} 个`,
    objectCount: (count: number) => `${count} 个对象`,
    position: "位置",
    x: "X · mm",
    y: "Y · mm",
    angle: "角度 · °",
    widthHeight: "宽 × 高 · mm",
    width: "宽度",
    height: "高度",
    arrange: "对齐",
    alignObjects: "元素之间对齐",
    distribute: "等间距分布",
    alignSafeArea: "对齐标签",
    layout: {
      quick: "快捷排列", horizontal: "横向排列居中", vertical: "纵向排列居中",
      horizontalHint: "按中心点从左到右等间距排列，整行居中",
      verticalHint: "按中心点从上到下等间距排列，整列居中",
      noHorizontal: "当前选区水平空间不足，请先拉开左右两端。",
      noVertical: "当前选区垂直空间不足，请先拉开上下两端。",
      overflow: "当前排版区域空间不足，请缩小元素或减少选择。",
      gapHint: "固定首尾，均分中间的空隙",
      fold: "当前折段", label: "整张标签", group: "整组对齐标签",
      mixed: "已跨折段，请在同一折段内选择至少两个元素。",
      segment: (index: number, count: number) => `第 ${index} / ${count} 折段`,
      peerHints: ["让各元素的左边缘对齐", "让各元素的竖直中线重合", "让各元素的右边缘对齐",
        "让各元素的顶边对齐", "让各元素的水平中线重合", "让各元素的底边对齐"],
    },
    layer: "层序",
    pdfMirrorDisabled: "选区含 PDF 分页底图，无法镜像。请先移除对底图的选择。",
    codeMirrorWarning: "选区中含有条码、二维码或 ArUco 标记。镜像后可能无法识读或被误读。是否继续镜像整个选区？",
    mirrorAnyway: "继续镜像",
    align: {
      left: "左对齐",
      centerH: "水平居中",
      right: "右对齐",
      top: "顶对齐",
      centerV: "垂直居中",
      bottom: "底对齐",
    },
    alignObjectsAction: (edge: string) => `元素之间 · ${edge}`,
    alignSafeAreaAction: (edge: string) => `标签 · ${edge}`,
    distributeHorizontal: "水平等距",
    distributeVertical: "垂直等距",
    distributeHorizontalAction: "水平等间距",
    distributeVerticalAction: "垂直等间距",
    toFront: layersText.zh_cn.toFront,
    toBack: layersText.zh_cn.toBack,
    bringToFront: layersText.zh_cn.bringToFront,
    sendToBack: layersText.zh_cn.sendToBack,
    bringSelectionToFront: "将所选对象移到最前",
    sendSelectionToBack: "将所选对象移到最后",
    groupSelection: "编组所选对象",
    ungroup: "解组",
    deleteObject: "删除对象",
    types: layersText.zh_cn.types,
    text: {
      direction: "文字方向", horizontal: "横排", layout: "排版与间距", geometry: "位置和尺寸",
      variables: "插入动态内容", missingColumn: column => `缺少数据字段「${column}」`,
      bulk: "批量文字", edit: "编辑文字", content: "文字内容", cancel: "取消", apply: "应用",
      italic: "斜体", underline: "下划线", reverse: "反白",
      anchor: "垂直固定位置", anchors: { top: "顶部", center: "中部", bottom: "底部" },
      anchorOptions: {
        top: "顶部固定，向下扩展",
        center: "中部固定，上下扩展",
        bottom: "底部固定，向上扩展",
      },
      foreground: "文字颜色", background: "文本框背景色", spacing: "字间距", lineHeight: "行距",
      vertical: "竖排", columnHeight: "列高 · mm", columnSpacing: "列距倍数",
      fitHeightHint: "按文字方向和可用区域调整列高并垂直居中。分折时仅适应文字所在折幅。文字从上到下排列，向左换列。",
      size: "字号 · pt",
      sizeMixed: "多种字号",
      fontSizeDecrease: "减小字号",
      fontSizeIncrease: "增大字号",
      fontSizePresets: "字号档位",
      fontSizeOption: (value) => `${value} pt`,
      bold: "加粗",
      align: "文本对齐",
      alignOptions: { left: "左", center: "居中", right: "右" },
      alignAction: (direction) => `文本对齐：${direction}`,
      autoWidth: "自动宽度",
      autoFit: "文字过长时自动缩小",
      wrapHeight: "换列高度",
      fitLabel: "适应标签",
      fillLabel: "铺满标签",
      fillTextHint: "将文字缩放到标签的 90%，并在标签内居中。",
      fillVerticalHint: "将竖排文字缩放到可打印区域的 90% 并居中。分折时仅使用文字所在折幅。",
      on: "开",
      off: "关",
      mixed: "多种",
      state: (name, value) =>
        `${name}：${value === "on" ? "开" : value === "off" ? "关" : "多种"}`,
    },
    vector: {
      appearance: "图形", radius: "圆角半径 · px", strokeWidth: "线宽 · px", stroke: "线色", fill: "填充色",
      lineStyle: "线型", solid: "实线", dashed: "虚线", customDash: "自定义虚线", dashLength: "线段长 · px", dashGap: "间隔 · px",
      colors: { black: "黑色", white: "白色", red: "红色", transparent: "透明" },
      customPaint: "原稿颜色", keepRatio: "保持宽高比", fit: "适配标签内容区",
      stretch: "拉伸", contain: "等比包含", cover: "等比覆盖", centerH: "在内容区水平居中", centerV: "在内容区垂直居中",
    },
    image: {
      replace: "替换图片",
      replaceHint: "选择本地图片替换当前图片；保留中心位置、旋转和翻转，裁切会重置。",
      fit: "适应标签",
      fitHint: "在当前可打印区域内等比缩放图片并居中，保留裁切和旋转。折段标签沿分段方向按图片中心选段：中心落在哪一段，就适应该段；未落入任何段时，适应整个可打印区域。",
      cropFlip: "裁切与翻转",
      adjusted: "已调整",
      thresholdHint: "阈值为 0 时关闭黑白转换和抖动。",
      flipH: "水平翻转",
      flipV: "垂直翻转",
      flipHHint: "沿图片自身方向水平翻转，保留旋转角度。",
      flipVHint: "沿图片自身方向垂直翻转，保留旋转角度。",
      invert: "图片反相",
      invertHint: "仅反转这张图片的颜色，随标签保存。",
      blackWhite: "黑白滤镜",
      blackWhiteHint: "滤镜随标签保存，可保留灰度。最终输出随打印设置。",
      crop: "裁切（%）",
      cropHint: "按源图宽高裁切，每侧 0–45%，保留对侧边缘。",
      cropSides: { left: "左", right: "右", top: "上", bottom: "下" },
      resetCrop: "重置裁切",
      resetCropHint: "恢复整张源图；显示框大小和中心位置保持不变。",
      tone: "图像处理",
      contrast: "对比度",
      threshold: "黑白阈值",
      dither: "抖动",
      ditherOptions: { none: "关闭", ordered: "有序 · Bayer 4", diffusion: "误差扩散" },
      toneHint: "对比度 -100 至 100，阈值 0–255。整页处理时，已二值化区域不再次抖动。",
      resetTone: "重置图像处理",
      resetToneHint: "关闭图片反相、黑白滤镜和抖动，对比度与阈值归零。保留裁切和翻转。",
    },
    paper: {
      size: "画布尺寸",
      width: "宽 · mm",
      height: "高 · mm",
      sizeError: (maxSide, maxPixels) =>
        `请选择每边 1 到 ${maxSide} 像素、总计不超过 ${maxPixels.toLocaleString()} 像素的尺寸。`,
      direction: "出纸方向",
      printDirection: "出纸方向",
      directions: { left: "向左", top: "向上", right: "向右", bottom: "向下" },
      resolution: "打印分辨率",
      customDpmm: "自定义 · dpmm",
      resolutionHint: "切换精度会保留纸张和图文的实际尺寸。",
      shape: "形状",
      shapes: { rect: "矩形", rounded_rect: "圆角矩形", circle: "圆形" },
      layout: "布局",
      split: "分割",
      splitOptions: { none: "无", vertical: "垂直", horizontal: "水平" },
      parts: "分割份数",
      partsError: "分割份数必须是至少 1 的整数。",
      mirror: "镜像",
      mirrorOptions: { none: "无", copy: "复制", flip: "翻转" },
      tailPosition: "纸尾位置",
      tailPositions: { right: "右", bottom: "下", left: "左", top: "上" },
      tailLength: "纸尾长度 · mm",
      tailLengthError: maximum => `纸尾长度必须在 0 到 ${maximum} mm 之间，且不能占满标签。`,
      tailHint: "灰色纸尾是纸外临时区域。完全位于纸尾内的对象只保留在当前编辑中，不会写入保存的模板，也不会打印。普通图文跨过纸边时只打印白色区域内的部分，保存时仍会完整保留。部分越界的条码、二维码或 ArUco 标记仍会阻止打印。翻转镜像仅用于两折，多折请使用复制。",
      warnings: {
        source: (source): string =>
          source === "device" ? "设备" : source === "capabilities" ? "打印机能力" : "本地型号资料",
        direction: (direction): string => (direction === "left" ? "向左" : "向上"),
        crossHeadExceeds: (cross, head, source): string =>
          `标签横向宽度 ${cross} px 超出 ${head} px 打印头（${source}）。`,
        paddingExceeds: (cross, head, source, encoded): string =>
          `标签横向宽度 ${cross} px 未超出 ${head} px 打印头（${source}），但按 8 点补齐后编码为 ${encoded} 列，仍然超出。`,
        recommendedDirection: (recommended, current): string =>
          `设备型号建议出纸方向为${recommended}；当前标签为${current}。`,
        alignment: (cross, encoded): string =>
          `标签横向宽度 ${cross} px 不是 8 的倍数；编码时会补齐到 ${encoded} 列。`,
      },
    },
    quickPrint: quickPrintText.zh_cn,
  },
  en: {
    label: "Label",
    noSelection: "NO SELECTION",
    emptyHint: "Add an object from the tool rail, or click one on the canvas to select and edit it. Double-click text to type.",
    selected: "SELECTED",
    selectedCount: (count: number) => `${count} SELECTED`,
    objectCount: (count: number) => `${count} ${count === 1 ? "object" : "objects"}`,
    position: "Position",
    x: "X · mm",
    y: "Y · mm",
    angle: "Angle · °",
    widthHeight: "W × H · mm",
    width: "Width",
    height: "Height",
    arrange: "Align",
    alignObjects: "Align objects",
    distribute: "Equal spacing",
    alignSafeArea: "Align to label",
    layout: {
      quick: "Quick layout", horizontal: "Center in a row", vertical: "Center in a column",
      horizontalHint: "Order by center from left to right, space evenly and center the row",
      verticalHint: "Order by center from top to bottom, space evenly and center the column",
      noHorizontal: "Not enough horizontal space. Move the ends farther apart.",
      noVertical: "Not enough vertical space. Move the ends farther apart.",
      overflow: "Not enough space. Reduce the size or number of objects.",
      gapHint: "Keep the ends fixed and equalize the gaps",
      fold: "Current segment", label: "Entire label", group: "Align group to label",
      mixed: "Selection spans folds. Select at least two objects in one segment.",
      segment: (index: number, count: number) => `Segment ${index} / ${count}`,
      peerHints: ["Align left edges", "Match vertical centerlines", "Align right edges",
        "Align top edges", "Match horizontal centerlines", "Align bottom edges"],
    },
    layer: "Layer",
    pdfMirrorDisabled: "Deselect the PDF page background before mirroring.",
    codeMirrorWarning: "This selection contains a barcode, QR code or ArUco marker. Mirroring may prevent scanning or give an incorrect result. Mirror the entire selection?",
    mirrorAnyway: "Mirror anyway",
    align: {
      left: "Left",
      centerH: "Center horizontally",
      right: "Right",
      top: "Top",
      centerV: "Center vertically",
      bottom: "Bottom",
    },
    alignObjectsAction: (edge: string) => `Objects · ${edge}`,
    alignSafeAreaAction: (edge: string) => `Label · ${edge}`,
    distributeHorizontal: "H gaps",
    distributeVertical: "V gaps",
    distributeHorizontalAction: "Distribute horizontally",
    distributeVerticalAction: "Distribute vertically",
    toFront: layersText.en.toFront,
    toBack: layersText.en.toBack,
    bringToFront: layersText.en.bringToFront,
    sendToBack: layersText.en.sendToBack,
    bringSelectionToFront: "Bring selection to front",
    sendSelectionToBack: "Send selection to back",
    groupSelection: "Group selection",
    ungroup: "Ungroup",
    deleteObject: "Delete object",
    types: layersText.en.types,
    text: {
      direction: "Text direction", horizontal: "Horizontal", layout: "Layout and spacing", geometry: "Position and size",
      variables: "Insert dynamic content", missingColumn: column => `Missing data field “${column}”`,
      bulk: "Bulk text", edit: "Edit text", content: "Text content", cancel: "Cancel", apply: "Apply",
      italic: "Italic", underline: "Underline", reverse: "Reverse text",
      anchor: "Vertical fixed position", anchors: { top: "Top", center: "Middle", bottom: "Bottom" },
      anchorOptions: {
        top: "Fixed at top, grows downward",
        center: "Fixed in middle, grows both ways",
        bottom: "Fixed at bottom, grows upward",
      },
      foreground: "Text color", background: "Text box background", spacing: "Character spacing", lineHeight: "Line height",
      vertical: "Vertical text", columnHeight: "Column height · mm", columnSpacing: "Column spacing",
      fitHeightHint: "Fit the column height to the text direction and available space, then center vertically. On a folded label, use only the current panel. Read top to bottom, columns right to left.",
      size: "Size · pt",
      sizeMixed: "Mixed",
      fontSizeDecrease: "Decrease font size",
      fontSizeIncrease: "Increase font size",
      fontSizePresets: "Font size presets",
      fontSizeOption: (value) => `${value} pt`,
      bold: "Bold",
      align: "Text alignment",
      alignOptions: { left: "Left", center: "Center", right: "Right" },
      alignAction: (direction) => `Align text: ${direction.toLowerCase()}`,
      autoWidth: "Auto width",
      autoFit: "Shrink text when too long",
      wrapHeight: "Wrap height",
      fitLabel: "Fit label",
      fillLabel: "Fill label",
      fillTextHint: "Resize and center this text within 90% of the label.",
      fillVerticalHint: "Resize and center vertical text within 90% of the printable area of the current panel.",
      on: "ON",
      off: "OFF",
      mixed: "MIXED",
      state: (name, value) =>
        `${name}: ${value === "on" ? "on" : value === "off" ? "off" : "mixed"}`,
    },
    vector: {
      appearance: "Shape", radius: "Corner radius · px", strokeWidth: "Stroke width · px", stroke: "Stroke color", fill: "Fill color",
      lineStyle: "Line style", solid: "Solid", dashed: "Dashed", customDash: "Custom dash", dashLength: "Dash length · px", dashGap: "Gap · px",
      colors: { black: "Black", white: "White", red: "Red", transparent: "Transparent" },
      customPaint: "Original paint", keepRatio: "Keep aspect ratio", fit: "Fit to printable area",
      stretch: "Stretch", contain: "Contain", cover: "Cover", centerH: "Center horizontally in printable area", centerV: "Center vertically in printable area",
    },
    image: {
      replace: "Replace",
      replaceHint: "Choose a local image to replace this one. The center, rotation and flips stay; crop is reset.",
      fit: "Fit to label",
      fitHint: "Scale the image uniformly to fit the current printable area and center it. Crop and rotation stay. On a split label, the image center picks the segment along the split direction: the image fits the segment containing the center. If the center is outside every segment, it fits the whole printable area.",
      cropFlip: "Crop & flip",
      adjusted: "Adjusted",
      thresholdHint: "Threshold 0 turns off conversion and dithering.",
      flipH: "Flip H",
      flipV: "Flip V",
      flipHHint: "Flip horizontally along the image’s own axis. Rotation stays the same.",
      flipVHint: "Flip vertically along the image’s own axis. Rotation stays the same.",
      invert: "Invert image",
      invertHint: "Invert only this image. The effect is saved with the label.",
      blackWhite: "B&W filter",
      blackWhiteHint: "Grays may remain. The filter is saved with the label and final output follows the print settings.",
      crop: "Crop (%)",
      cropHint: "Crop 0–45% of the source image width or height per side. The opposite edge stays fixed.",
      cropSides: { left: "Left", right: "Right", top: "Top", bottom: "Bottom" },
      resetCrop: "Reset crop",
      resetCropHint: "Restore the full source image; the displayed frame and center stay unchanged.",
      tone: "Image processing",
      contrast: "Contrast",
      threshold: "Black/white threshold",
      dither: "Dither",
      ditherOptions: { none: "Off", ordered: "Ordered · Bayer 4", diffusion: "Error diffusion" },
      toneHint: "Contrast -100 to 100, threshold 0–255. In whole-page processing, binary pixels are not dithered again.",
      resetTone: "Reset image processing",
      resetToneHint: "Turn off Invert image, B&W filter and dithering. Reset contrast and threshold to zero. Keep crop and flips.",
    },
    paper: {
      size: "Canvas size",
      width: "W · mm",
      height: "H · mm",
      sizeError: (maxSide, maxPixels) =>
        `Choose a size from 1 to ${maxSide} pixels per side, up to ${maxPixels.toLocaleString()} pixels in total.`,
      direction: "Feed direction",
      printDirection: "Print direction",
      directions: { left: "Left", top: "Top", right: "Right", bottom: "Bottom" },
      resolution: "Print resolution",
      customDpmm: "Custom · dpmm",
      resolutionHint: "Changing resolution preserves paper and artwork dimensions.",
      shape: "Shape",
      shapes: { rect: "Rect", rounded_rect: "Round", circle: "Circle" },
      layout: "Layout",
      split: "Split",
      splitOptions: { none: "None", vertical: "Vertical", horizontal: "Horizontal" },
      parts: "Parts",
      partsError: "Split parts must be a whole number of at least 1.",
      mirror: "Mirror",
      mirrorOptions: { none: "None", copy: "Copy", flip: "Flip" },
      tailPosition: "Tail position",
      tailPositions: { right: "Right", bottom: "Bottom", left: "Left", top: "Top" },
      tailLength: "Tail length · mm",
      tailLengthError: maximum => `Tail length must be from 0 to ${maximum} mm and cannot fill the whole label.`,
      tailHint: "The grey tail is a temporary area outside the paper. Objects entirely inside the tail stay only in the current edit, are not included in saved templates and do not print. Ordinary artwork that crosses the paper edge prints only the part over the white area and is still saved in full. A barcode, QR code or ArUco marker that crosses the paper edge still blocks printing. Flip mirror is only for two parts. For more parts use copy.",
      warnings: englishHeadWarningLabels,
    },
    quickPrint: quickPrintText.en,
  },
} satisfies Record<"zh_cn" | "en", PropsPanelText>;
