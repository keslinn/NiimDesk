import { material } from "./material";
import industry from "./industry.json";

export const categories = [
  "all", "general", "safety", "chemical", "packaging", "electrical", "industry",
  "fire", "environment", "logistics", "lab", "medical",
] as const;
export type Category = typeof categories[number];

export const normalize = (value: string) => value.normalize("NFKC").toLowerCase().replace(/[\s_-]+/g, "");
const svgFiles = import.meta.glob<string>("./industry/*.svg", { eager: true, query: "?raw", import: "default" });
const materialDrawings = material.map(({ path, ...item }) => ({
  ...item, code: "", author: "Google Inc.", license: "Apache-2.0", change: "outline",
  url: "https://fonts.google.com/icons?selected=Material+Icons:" + item.id,
  data: `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 512 512"><path fill="#000" d="${path}"/></svg>`,
}));

export const drawings = [
  ...industry.map(item => ({ ...item, data: svgFiles["./industry/" + item.id + ".svg"] })),
  ...materialDrawings,
].map(item => ({
  ...item,
  keywords: [item.zh, item.en, item.code, item.id, ...item.aliases.split(" ")].map(normalize),
}));

export const counts = Object.fromEntries(categories.map(category => [
  category, drawings.filter(icon => category === "all" || icon.categories.includes(category)).length,
]));

export function matches(icon: { categories: string[]; keywords: string[] }, category: Category, words: string[]) {
  return (category === "all" || icon.categories.includes(category)) &&
    words.every(word => icon.keywords.some(key => key.includes(word)));
}
