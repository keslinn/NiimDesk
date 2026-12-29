export const arUcoText = {
  zh_cn: {
    name: "ArUco 标记",
    dictionary: "网格大小",
    markerId: "标记 ID",
    selectLayer: (name: string) => `选择 ${name}`,
    invalid: "ArUco 标记需要使用 4×4、5×5 或 6×6 网格，标记 ID 须为 0–49 的整数。",
  },
  en: {
    name: "ArUco marker",
    dictionary: "Dictionary",
    markerId: "Marker ID",
    selectLayer: (name: string) => `Select ${name}`,
    invalid: "ArUco markers require a 4×4, 5×5 or 6×6 dictionary and an integer ID from 0 to 49.",
  },
};
