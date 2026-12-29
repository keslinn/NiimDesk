// Persisted spellings and numbers belong to the file/storage format. SDK
// additions must be reviewed before they become selectable or valid on disk.
export const LEGACY_PRINT_TASK_NAMES = [
  "D11_V1", "D110", "B1", "B21_V1", "B21_L2B", "D110M_V4", "H1S",
] as const;
export type LegacyPrintTaskName = typeof LEGACY_PRINT_TASK_NAMES[number];

export const LabelCode = {
  Invalid: 0, WithGaps: 1, Black: 2, Continuous: 3, Perforated: 4,
  Transparent: 5, PvcTag: 6, BlackMarkGap: 10, HeatShrinkTube: 11,
} as const;
export type LabelTypeCode = typeof LabelCode[keyof typeof LabelCode];

export const ShutdownCode = {
  ShutdownTime1: 1, ShutdownTime2: 2, ShutdownTime3: 3, ShutdownTime4: 4,
} as const;
export type ShutdownCode = typeof ShutdownCode[keyof typeof ShutdownCode];

export const PageColor = { SingleColor: 0, DoubleColor: 1, SingleColorAlt: 2, Grayscale: 3 } as const;
export type PageColor = typeof PageColor[keyof typeof PageColor];
