import { expect, it } from "vitest";
import { categories, counts, drawings, matches, normalize } from "./catalog";
import { iconPickerText } from "../locale/icon_picker";

it("indexes each of the 190 offline monochrome SVGs only once", () => {
  expect(drawings).toHaveLength(190);
  expect(drawings.every(icon => /[一-龥]/.test(icon.zh) && icon.en)).toBe(true);
  expect(new Set(drawings.map(icon => icon.id)).size).toBe(drawings.length);
  expect(counts.all).toBe(drawings.length);
  for (const id of categories) expect(counts[id]).toBeGreaterThan(0);
  for (const icon of drawings) {
    expect(icon.data).toMatch(/^<svg\b/);
    expect(icon.data).not.toMatch(/<text|<image|<script|href=|<foreignObject/i);
    expect(icon.data.match(/(?:fill|stroke)="[^"]+"/g)?.every(attr => /"(#000|#fff|none)"/.test(attr)) ?? true).toBe(true);
    expect(icon.categories.every(id => id in counts)).toBe(true);
    for (const { changes } of Object.values(iconPickerText)) {
      expect(changes[icon.change as keyof typeof changes], icon.id).toBeTruthy();
    }
    expect(icon.author && icon.license && icon.url).toMatch(/^https:\/\/(commons.wikimedia.org\/wiki\/File:|github.com\/Templarian\/MaterialDesign-SVG\/blob\/|fonts.google.com\/icons\?)/);
  }
  expect(drawings.filter(i => i.categories.includes("chemical")).map(i => i.code))
    .toEqual(Array.from({ length: 9 }, (_, i) => "GHS0" + (i + 1)));
});

it("finds material keys, bilingual synonyms and punctuation-separated standard numbers offline", () => {
  for (const [query, id] of [
    ["电击", "w012"], ["electric shock", "w012"], ["ISO 7010-W012", "w012"],
    ["GHS-02", "ghs02"], ["易燃", "ghs02"], ["keep dry", "0626"], ["雨伞", "0626"],
    ["ESD", "esd-susceptible"], ["机械臂", "mdi-robot-industrial"],
    ["防晒", "0624"], ["keep away from sunlight", "0624"],
    ["灭鼠", "pest_control_rodent"], ["pest_control_rodent", "pest_control_rodent"], ["疫苗", "vaccines"],
  ]) {
    const words = query.split(" ").map(normalize);
    expect(drawings.some(icon => icon.id === id && matches(icon, "all", words)), query).toBe(true);
  }
  const sunlight = drawings.find(icon => icon.code === "ISO 7000 0624")!;
  expect(sunlight).toMatchObject({ zh: "避免日晒", en: "Keep away from sunlight" });
  for (const word of ["热源", "heat"]) expect(matches(sunlight, "all", [word])).toBe(false);
});
