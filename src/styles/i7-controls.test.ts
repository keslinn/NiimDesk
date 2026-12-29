// @vitest-environment node
import { readFileSync } from "node:fs";
import { expect, it } from "vitest";

const tokens = readFileSync("src/styles/tokens.css", "utf8");
const controls = readFileSync("src/styles/controls.css", "utf8");
const workspace = readFileSync("src/styles/workspace.css", "utf8");
const definitions = new Map(
  [...tokens.matchAll(/--i7-([\w-]+)\s*:\s*([^;]+);/g)].map(([, name, value]) => [name, value.trim()]),
);

it("resolves control and shell colours from the shared theme without changing legacy status tokens", () => {
  const used = [...(controls + workspace).matchAll(/var\(--i7-([\w-]+)\)/g)].map(([, name]) => name);
  expect(used).toContain("danger");
  expect(used).toContain("primary");
  expect([...new Set(used)].filter(name => !definitions.has(name))).toEqual([]);
  expect(controls).not.toMatch(/--(?:red|blue|ink|paper|shadow)(?:-\w+)?\s*:/);
});

// The realised colours and interactions are checked separately in Chromium.
// Check the opaque sRGB pairs here, including both ends of each button gradient.
function luminance(hex: string) {
  expect(hex).toMatch(/^#[\da-f]{6}$/i);
  const [r, g, b] = [1, 3, 5].map(index => {
    const v = parseInt(hex.slice(index, index + 2), 16) / 255;
    return v <= 0.04045 ? v / 12.92 : ((v + 0.055) / 1.055) ** 2.4;
  });
  return 0.2126 * r + 0.7152 * g + 0.0722 * b;
}

it.each([
  ["text", "hover"], ["text-2", "white"], ["text-disabled", "radio-track"],
  ["selected-text", "open-bg"], ["danger", "danger-bg"], ["warning", "warning-bg"],
  ["white", "success"], ["white", "danger"], ["white", "danger-hover"],
  ["text", "value-bg"], ["text-2", "info-bg"], ["text", "radio-track"],
  ["selected-text", "white"], ["option-hover-text", "option-hover"],
  ["text", "shell-solid"], ["text-2", "shell-solid"], ["text-disabled", "shell-solid"],
  ["white", "primary"], ["white", "primary-hover"],
])("keeps small %s text readable on %s", (foreground, background) => {
  const fg = luminance(definitions.get(foreground)!);
  const colours = definitions.get(background)!.match(/#[\da-f]+/gi) ?? [];
  expect(colours.length).toBeGreaterThan(0);
  for (const colour of colours) {
    const bg = luminance(colour);
    const contrast = (Math.max(fg, bg) + 0.05) / (Math.min(fg, bg) + 0.05);
    expect(contrast, colour).toBeGreaterThanOrEqual(4.5);
  }
});
