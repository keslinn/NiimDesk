// Shared names for object properties and stacking.
import { arUcoText } from "./aruco";
import { barcodeText } from "./barcode";
import { qrText } from "./qrcode";
import { toolRailText } from "./tool_rail";
import { paperTableText } from "./paper_table";

export type LayerTypeNames = {
  text: string;
  image: string;
  barcode: string;
  qrCode: string;
  arUco: string;
  table: string;
  group: string;
  circle: string;
  ellipse: string;
  line: string;
  rectangle: string;
  object: string;
};

export type LayersText = {
  toFront: string;
  forward: string;
  backward: string;
  toBack: string;
  bringToFront: string;
  moveForward: string;
  moveBackward: string;
  sendToBack: string;
  types: LayerTypeNames;
};

export const layersText = {
  zh_cn: {
    toFront: "置顶",
    forward: "上移",
    backward: "下移",
    toBack: "置底",
    bringToFront: "移到最前",
    moveForward: "上移一层",
    moveBackward: "下移一层",
    sendToBack: "移到最后",
    types: {
      text: toolRailText.zh_cn.text,
      image: toolRailText.zh_cn.image,
      barcode: barcodeText.zh_cn.name,
      qrCode: qrText.zh_cn.name,
      arUco: arUcoText.zh_cn.name,
      table: paperTableText.zh_cn.name,
      group: "编组",
      circle: toolRailText.zh_cn.circle,
      ellipse: "椭圆",
      line: toolRailText.zh_cn.line,
      rectangle: toolRailText.zh_cn.rect,
      object: "对象",
    },
  },
  en: {
    toFront: "Top",
    forward: "Up",
    backward: "Down",
    toBack: "Bottom",
    bringToFront: "Bring to front",
    moveForward: "Move forward",
    moveBackward: "Move backward",
    sendToBack: "Send to back",
    types: {
      text: toolRailText.en.text,
      image: toolRailText.en.image,
      barcode: barcodeText.en.name,
      qrCode: qrText.en.name,
      arUco: arUcoText.en.name,
      table: paperTableText.en.name,
      group: "Group",
      circle: toolRailText.en.circle,
      ellipse: "Ellipse",
      line: toolRailText.en.line,
      rectangle: toolRailText.en.rect,
      object: "Object",
    },
  },
} satisfies Record<"zh_cn" | "en", LayersText>;
