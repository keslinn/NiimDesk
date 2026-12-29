const isRecord = (value: unknown): value is Record<string, unknown> =>
  value !== null && typeof value === "object" && !Array.isArray(value);

/**
 * Overlay validated known fields onto the original record. Unknown keys are
 * retained at every object level, including extensions nested inside known
 * objects. Known values are normalized/validated by
 * replacing the corresponding original value; unknown siblings survive.
 */
export const mergePreservingUnknown = (original: unknown, validated: unknown): unknown => {
  if (!isRecord(original) || !isRecord(validated)) return validated;
  const merged: Record<string, unknown> = { ...original };
  for (const [key, value] of Object.entries(validated)) {
    merged[key] = isRecord(original[key]) && isRecord(value)
      ? mergePreservingUnknown(original[key], value)
      : value;
  }
  return merged;
};
