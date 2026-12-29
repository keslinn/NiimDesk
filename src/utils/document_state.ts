import { CSV_DEFAULT, DEFAULT_LABEL_PROPS } from "$/defaults";
import type { CsvParams, LabelProps } from "$/types";

export type NewDocumentState = {
  label: LabelProps;
  title: "Untitled";
  batchEnabled: false;
  csv: CsvParams;
};

export const newDocumentState = (): NewDocumentState => ({
  label: {
    printDirection: DEFAULT_LABEL_PROPS.printDirection,
    reverseFeed: DEFAULT_LABEL_PROPS.reverseFeed,
    dpmm: DEFAULT_LABEL_PROPS.dpmm,
    size: { ...DEFAULT_LABEL_PROPS.size },
  },
  title: "Untitled",
  batchEnabled: false,
  csv: { data: CSV_DEFAULT },
});

export type SavedCsvState = {
  batchEnabled: boolean;
  csv: CsvParams;
};

export const savedWithoutCsvState = (): SavedCsvState => ({
  batchEnabled: false,
  csv: { data: CSV_DEFAULT },
});

/** Lightweight synchronous fingerprint for content identity checks. */
export const fingerprintText = (value: string): string => {
  let hash = 14_695_981_039_346_656_037n;
  for (let index = 0; index < value.length; index++) {
    hash ^= BigInt(value.charCodeAt(index));
    hash = BigInt.asUintN(64, hash * 1_099_511_628_211n);
  }
  return hash.toString(16).padStart(16, "0");
};

/**
 * The document identity used by close protection. CSV and its batch-enabled
 * state are always included, even while batch is paused for preview/printing.
 */
export const fingerprintDocument = (
  canvas: unknown,
  label: unknown,
  state: SavedCsvState,
): string => fingerprintText(JSON.stringify({
  canvas,
  label,
  batchEnabled: state.batchEnabled,
  csv: state.csv,
}));
