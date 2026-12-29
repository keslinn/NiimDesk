import JsBarcode from "jsbarcode";

export const barcodeEncodings = [
  "CODE128", "CODE128A", "CODE128B", "CODE128C", "CODE39", "CODE93",
  "EAN13", "EAN8", "EAN5", "EAN2", "UPC", "UPCE", "ITF14", "ITF",
  "MSI", "MSI10", "MSI11", "MSI1010", "MSI1110", "pharmacode", "codabar",
] as const;
export type BarcodeCoding = typeof barcodeEncodings[number];
export type BarcodeIssue = "empty" | "format" | "data" | "eanDigits" | "eanCheck" | "length" | "height";

type Encoded = { text: string; bandcode: string; issue?: never } | { issue: BarcodeIssue };

export function encodeBarcode(text: string, encoding: unknown = "EAN13"): Encoded {
  const format = barcodeEncodings.find(item => item === encoding);
  if (!format) return { issue: "format" };
  if (typeof text !== "string" || !text.length) return { issue: "empty" };
  if (format === "CODE128B" && text.length > 229) return { issue: "length" };
  if (format === "EAN13" && (text.length < 12 || text.length > 13 || /[^0-9]/.test(text))) return { issue: "eanDigits" };
  // Pharmacode's encoder uses parseInt. Refuse a partial number. Code 39
  // must not turn a non-ASCII character into ASCII through Unicode case folding.
  if (format === "pharmacode" && /[^0-9]/.test(text) ||
      format === "CODE39" && /[^\x20-\x7e]/.test(text)) return { issue: "data" };
  // The library reserves Latin-1 code points for its internal switch/FNC tokens.
  // Employee text and CSV values are literal data in all four Code 128 modes.
  if (format.startsWith("CODE128") && /[^\x00-\x7f]/.test(text)) return { issue: "data" };
  try {
    const target: { encodings?: { data: string; text: string }[] } = {};
    JsBarcode(target, text, { format, flat: true, displayValue: false });
    const parts = target.encodings;
    if (!parts?.length) return { issue: "data" };
    return { text: parts.map(part => part.text).join(""), bandcode: parts.map(part => part.data).join("") };
  } catch (error) {
    if (typeof error !== "string") console.error(error);
    return { issue: format === "EAN13" ? "eanCheck" : "data" };
  }
}

export function barcodeHeightIssue(height: unknown, fontSize: unknown, printText: unknown): BarcodeIssue | undefined {
  if (typeof height === "number" && printText !== false && height - Number(fontSize ?? 12) * 1.2 < 1) return "height";
}

/** Encode EAN-13, including its derived or validated check digit. */
export function ean13(input: string): { text: string; bandcode: string } {
  const result = encodeBarcode(input, "EAN13");
  if ("bandcode" in result) return result;
  throw new Error(result.issue === "eanCheck" ? "Invalid EAN-13 check digit." : "EAN-13 requires 12 or 13 digits.");
}

export function ean13Number(input: string): string {
  return ean13(input).text;
}

export function code128b(input: string): string {
  const result = encodeBarcode(input, "CODE128B");
  if ("bandcode" in result) return result.bandcode;
  throw new Error(result.issue === "length" ? "Data too long for Code128B" : "Invalid character in Code128B");
}
