import { MAX_CANVAS_OBJECTS } from "$/utils/import_safety";

export const ungroupText = {
  zh_cn: {
    capacity: (required: number, limit: number = MAX_CANVAS_OBJECTS) =>
      `解组后需要保留的裁剪会使图稿达到 ${required} 个对象，超过 ${limit} 个对象的上限，因此未解组。当前组、图层和撤销记录均未改变。请先删除或合并部分对象后再试。`,
    dismiss: "关闭",
    dismissLabel: "关闭解组提示",
  },
  en: {
    capacity: (required: number, limit: number = MAX_CANVAS_OBJECTS) =>
      `Ungrouping would need ${required} objects to keep the frame clips, above the ${limit}-object label limit. The group was left intact, and its layers and undo history are unchanged. Remove or combine some objects and try again.`,
    dismiss: "Dismiss",
    dismissLabel: "Dismiss ungroup notice",
  },
} satisfies Record<"zh_cn" | "en", {
  capacity: (required: number, limit?: number) => string;
  dismiss: string;
  dismissLabel: string;
}>;
