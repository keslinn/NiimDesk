import { firstKnownModel } from "../printer-adapter/model-catalog.js";

/** Minimal model identity this compatibility table needs; SDK metadata fits it. */
export type ModelHeadWidthMeta = {
  readonly model?: string;
  readonly id?: readonly number[];
};

// Widths from niimbluelib 0.49.1 (MultiMote, MIT). 0.50.1 removed the field
// from PrinterModelMeta. Names distinguish shared device IDs. A1 was added in
// 0.50.1 ahead of A1_PRO with the same device ID 7424; 0.49.1 resolved 7424 to
// A1_PRO and applied its 296-dot limit. Keep that old ID fallback instead of
// guessing what hardware the new A1 entry has.
const modelWidths: Readonly<Record<string, number>> = {
  B16: 96, B18: 96, B18S: 96, D11: 96, D110: 96, D110_M: 96, D11S: 96, FUST: 96, H1: 96, H1S: 96, N1: 96,
  HI_D110: 120, HI_NB_D11: 120,
  D11_H: 142, D11_PRO: 142,
  C1: 178, EP1C: 178,
  BETTY: 192, D101: 192,
  A1_PRO: 296,
  B1: 384, B1_SE: 384, B11: 384, B2: 384, B21: 384, B21_C2B: 384, B21_L2B: 384, B21S: 384, B21S_C2B: 384, B50W: 384, JC_M90: 384, S1: 384, S3: 384, T6: 384, T7: 384,
  A20: 400, A203: 400, B203: 400, B50: 400,
  K2: 448,
  B1_PRO: 567, B2_PRO: 567, EP2M_H: 567, M2_H: 567, T8: 567,
  A8: 576, A8_P: 576, B3S: 576, B3S_A: 576, B3S_P: 576, JCB3S: 576, S6: 576,
  B21_PRO: 591, TP2M_H: 591,
  B3: 600, B31: 600, S6_P: 600,
  K3: 640, K3_ITD: 640, K3_W: 640, MP3K: 640, MP3K_W: 640,
  P18: 662, P1S: 662,
  P1: 697,
  B4: 832, K4: 832, T2S: 832,
  A63: 851, B32: 851, B32R: 851, EP3M: 851, M3: 851, T8S: 851, Z401: 851,
  B4_PRO: 1229,
  ET10: 1600,
};

// P2-003-HEAD01. Reference dots are compared with live readings. Only a
// confirmed local measurement or a narrower limit replaces the old fallback.
// Community verified sizes: MultiMote/niimbot-wiki @ aa0a1b9. Local: SDKQA02.
const corrections: Readonly<Record<string, { reference: number; fallback: number }>> = {
  M2_H:    { reference: 576, fallback: 576 },
  B203:    { reference: 384, fallback: 384 },
  B21_PRO: { reference: 576, fallback: 576 },
  B1_PRO:  { reference: 576, fallback: 567 },
  B2_PRO:  { reference: 576, fallback: 567 },
  D11_H:   { reference: 144, fallback: 142 },
};

function knownName(meta: ModelHeadWidthMeta): string | undefined {
  if (typeof meta.model === "string" && Object.hasOwn(modelWidths, meta.model)) return meta.model;
  for (const id of meta.id ?? []) {
    const model = firstKnownModel(id, modelWidths);
    if (model !== undefined) return model;
  }
  return undefined;
}

export function modelHeadWidths(meta?: ModelHeadWidthMeta) {
  const name = meta && knownName(meta);
  if (!name) return undefined;
  const legacy = modelWidths[name];
  const rule = corrections[name];
  return { legacy, reference: rule?.reference ?? legacy, fallback: rule?.fallback ?? legacy };
}

/** Stable Node inspection entry. Never substitute a fallback for a live report. */
export function modelHeadWidth(meta?: ModelHeadWidthMeta): number | undefined {
  return modelHeadWidths(meta)?.reference;
}
