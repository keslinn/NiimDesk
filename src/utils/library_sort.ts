import type { SavedLabelsSortMode } from "$/types";

/** The integrated library keeps its existing newest-first view when the
 *  shared preference has never been set. */
export const DEFAULT_SAVED_LABELS_SORT_MODE: SavedLabelsSortMode = "date_desc";

type SortableSavedLabel = {
  title?: string;
  timestamp?: number;
};

/**
 * Return a view-only copy of the saved labels in the chosen order. The stored
 * records, their ids and any exported data are left untouched.
 *
 * The four modes and their comparisons mirror NiimBlue's SavedLabelsMenu so a
 * preference saved by either editor keeps the same meaning here.
 */
export const sortSavedLabels = <T extends SortableSavedLabel>(
  labels: readonly T[],
  mode: SavedLabelsSortMode,
): T[] => {
  const sorted = [...labels];
  if (mode === "title_asc") {
    sorted.sort((a, b) => (a.title ?? "").localeCompare(b.title ?? ""));
  } else if (mode === "title_desc") {
    sorted.sort((a, b) => (b.title ?? "").localeCompare(a.title ?? ""));
  } else if (mode === "date_asc") {
    sorted.sort((a, b) => (a.timestamp ?? 0) - (b.timestamp ?? 0));
  } else {
    sorted.sort((a, b) => (b.timestamp ?? 0) - (a.timestamp ?? 0));
  }
  return sorted;
};
