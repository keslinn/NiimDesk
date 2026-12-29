import { expect, it } from "vitest";
import { ExportedLabelTemplateSchema } from "$/types";
import { resolveStoredPreset } from "$/utils/named_presets";
import { resizedLabelPixels } from "$/utils/label_resolution";
import { planPrintOffset } from "$/utils/print_offset";

it.each([
  [0, 96, false], [0.5, 96, false], [96, 0.99, false], [1, 1, true],
  [1.75, 96.5, true], [16_384, 1, true], [16_385, 1, false],
  [9_999, 5_000, true], [10_000.75, 5_000.5, true], [10_001, 5_000, false],
  [10_000, 10_000, false], [16_384, 16_384, false],
] as const)("validates %s × %s before installing, applying or rendering", (width, height, accepted) => {
  const size = { width, height };
  const document = ExportedLabelTemplateSchema.safeParse({
    canvas: { version: "7.4.0", objects: [] },
    label: { size, printDirection: "left" },
  });
  expect.soft(document.success).toBe(accepted);
  if (document.success) expect(document.data.label.size).toEqual(size);
  const preset = resolveStoredPreset({ ...size, unit: "px", printDirection: "left", dpmm: 8 });
  expect.soft(preset.ok).toBe(accepted);
  if (Number.isInteger(height)) {
    expect.soft(resizedLabelPixels(size, "height", 0, height / 8, 8) !== null).toBe(accepted);
  }
  for (const offset of [undefined, { x: -1, y: 2, offsetType: "inner" }, { x: 0.25, y: 0, offsetType: "outer" }] as const) {
    expect.soft(planPrintOffset(width, height, offset).ok).toBe(accepted);
  }
  if (!accepted) expect.soft(planPrintOffset(width, height, { x: 1, y: 1, offsetType: "outer" }).ok).toBe(false);
});
