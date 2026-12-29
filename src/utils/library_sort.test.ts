import { describe, expect, it } from "vitest";
import {
  DEFAULT_SAVED_LABELS_SORT_MODE,
  sortSavedLabels,
} from "./library_sort";
import type { SavedLabelsSortMode } from "$/types";

// The same names and save times used in the P1-140 report. The integrated
// library used to show Charlie, Alpha, Bravo (newest first) regardless of any
// stored preference.
const stored = [
  { id: "saved_label_bravo", title: "Bravo", timestamp: 100 },
  { id: "saved_label_alpha", title: "Alpha", timestamp: 200 },
  { id: "saved_label_charlie", title: "Charlie", timestamp: 300 },
];

const titles = (mode: SavedLabelsSortMode) =>
  sortSavedLabels(stored, mode).map((label) => label.title);

describe("saved-label view sorting", () => {
  it("matches NiimBlue's title_asc order for Bravo 100, Alpha 200, Charlie 300", () => {
    expect(titles("title_asc")).toEqual(["Alpha", "Bravo", "Charlie"]);
  });

  it("supports the other three shared modes", () => {
    expect(titles("title_desc")).toEqual(["Charlie", "Bravo", "Alpha"]);
    expect(titles("date_asc")).toEqual(["Bravo", "Alpha", "Charlie"]);
    expect(titles("date_desc")).toEqual(["Charlie", "Alpha", "Bravo"]);
  });

  it("keeps the integrated newest-first view when no preference is set", () => {
    expect(DEFAULT_SAVED_LABELS_SORT_MODE).toBe("date_desc");
    expect(titles(DEFAULT_SAVED_LABELS_SORT_MODE)).toEqual([
      "Charlie",
      "Alpha",
      "Bravo",
    ]);
  });

  it("returns a sorted copy and keeps each record's stored identity", () => {
    const sorted = sortSavedLabels(stored, "title_asc");

    expect(sorted).not.toBe(stored);
    expect(sorted.map((label) => label.id)).toEqual([
      "saved_label_alpha",
      "saved_label_bravo",
      "saved_label_charlie",
    ]);
    expect(stored.map((label) => label.title)).toEqual([
      "Bravo",
      "Alpha",
      "Charlie",
    ]);
  });

  it("sorts untitled and timeless records without dropping any card", () => {
    const sparse = [
      { id: "newest-untitled", timestamp: 300 },
      { id: "oldest-titled", title: "Bravo", timestamp: 100 },
      { id: "middle-untitled", timestamp: 200 },
    ];

    expect(sortSavedLabels(sparse, "date_desc").map((label) => label.id)).toEqual([
      "newest-untitled",
      "middle-untitled",
      "oldest-titled",
    ]);
    expect(sortSavedLabels(sparse, "title_asc").map((label) => label.id)).toEqual([
      "newest-untitled",
      "middle-untitled",
      "oldest-titled",
    ]);
    expect(sortSavedLabels(sparse, "title_desc").map((label) => label.id)).toEqual([
      "oldest-titled",
      "newest-untitled",
      "middle-untitled",
    ]);
  });
});
