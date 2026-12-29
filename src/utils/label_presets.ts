import { DEFAULT_LABEL_PRESETS } from "$/defaults";
import type { LabelPreset } from "$/types";
import { pixelsForMillimetres } from "$/utils/label_resolution";

/** Presets matching the current document resolution. */
export const presetsForDpmm = (dpmm: number): LabelPreset[] =>
  DEFAULT_LABEL_PRESETS.filter((preset) => preset.dpmm === dpmm);

/** LabelDesk's existing millimetre-to-pixel rule, plus the preset's direction. */
export const presetGeometry = (
  preset: LabelPreset,
  dpmm: number,
): { width: number; height: number; printDirection: LabelPreset["printDirection"] } => ({
  width: pixelsForMillimetres(preset.width, dpmm),
  height: pixelsForMillimetres(preset.height, dpmm),
  printDirection: preset.printDirection,
});

/**
 * A preset is selected from the applied integer pixels, current dpmm and
 * direction; the displayed millimetres can differ by rounding at 300 dpi.
 */
export const isPresetActive = (
  preset: LabelPreset,
  dpmm: number,
  size: { width: number; height: number },
  direction: LabelPreset["printDirection"],
): boolean => {
  const geometry = presetGeometry(preset, dpmm);
  return (
    geometry.width === size.width &&
    geometry.height === size.height &&
    geometry.printDirection === direction
  );
};
