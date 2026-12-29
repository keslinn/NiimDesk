import type { TMat2D } from "fabric";
import factory from "qrcode-generator";
// The package exposes only its main entry. Its bundled optional table is an ES module.
import { stringToBytes as shiftJis } from "../../node_modules/qrcode-generator/dist/qrcode_SJIS.mjs";
import type { qrText } from "$/locale/qrcode";

export const qrModes = ["Byte", "Numeric", "Alphanumeric", "Kanji"] as const;
export const qrLevels = ["L", "M", "Q", "H"] as const;
export const qrVersions = Array.from({ length: 41 }, (_, version) => version);
type EncodedIssue = "empty" | "settings" | "numeric" | "alphanumeric" | "kanji" | "hex" | "capacity";
export type QrIssue = EncodedIssue | "small";
type Issue = EncodedIssue;
type SymbolResult = { symbol: ReturnType<typeof factory>; issue?: never } | { issue: Issue; symbol?: never };

export function encodeQr(text: string, mode: unknown = "Byte", ecl: unknown = "M", version: unknown = 0): SymbolResult {
  const encoding = qrModes.find(item => item === mode);
  const level = qrLevels.find(item => item === ecl);
  // Older files can carry the selected version as a decimal string.
  if (typeof version === "string" && /^(?:0|[1-9][0-9]?)$/.test(version)) version = Number(version);
  if (!encoding || !level || typeof version !== "number" || !qrVersions.includes(version)) return { issue: "settings" };
  if (typeof text !== "string" || !text) return { issue: "empty" };
  if (encoding === "Numeric" && /[^0-9]/.test(text)) return { issue: "numeric" };
  if (encoding === "Alphanumeric" && /[^0-9A-Z $%*+.\/:\-]/.test(text)) return { issue: "alphanumeric" };

  let bytes: number[] | undefined;
  if (encoding === "Byte") {
    if (text.startsWith("hex:")) {
      const digits = text.slice(4).replaceAll(" ", "");
      if (!digits || digits.length % 2 || /[^a-fA-F0-9]/.test(digits)) return { issue: "hex" };
      bytes = digits.match(/../g)!.map(pair => parseInt(pair, 16));
    } else bytes = Array.from(new TextEncoder().encode(text));
  } else if (encoding === "Kanji") {
    // The table substitutes '?' for unknown characters. Validate each pair
    // before the generator packs it into a 13-bit Kanji value.
    for (const char of text) {
      const pair = shiftJis(char);
      const code = pair[0] * 256 + pair[1];
      if (pair.length !== 2 || !(code >= 0x8140 && code <= 0x9ffc || code >= 0xe040 && code <= 0xebbf)) return { issue: "kanji" };
    }
  }
  const symbol = factory(version as Parameters<typeof factory>[0], level);
  // addData synchronously captures the bytes (including a Kanji self-test).
  const previous = factory.stringToBytes;
  try {
    if (bytes) factory.stringToBytes = () => bytes;
    else if (encoding === "Kanji") factory.stringToBytes = shiftJis;
    symbol.addData(text, encoding);
  } finally {
    factory.stringToBytes = previous;
  }
  try {
    symbol.make();
    return { symbol };
  } catch (error) {
    if (!String(error).includes("code length overflow")) throw error;
    return { issue: "capacity" };
  }
}

// Fit an orthogonal module grid inside the transformed frame. Its horizontal
// axis follows the frame's first edge, including flips; shear and stretching
// affect available space, never the aspect ratio of the encoded modules.
export function qrGeometry(width: number, height: number, [a, b, c, d]: TMat2D) {
  const xLength = Math.hypot(a, b), yLength = Math.hypot(c, d);
  const det = a * d - b * c;
  const area = Math.abs(det);
  let cos = xLength ? a / xLength : 1, sin = xLength ? b / xLength : 0;
  const projectedWidth = area + Math.abs(a * c + b * d);
  let side = area && xLength && yLength
    ? Math.min(width * xLength * area / projectedWidth, height * area / xLength) : 0;
  const integer = Math.round(side);
  if (Math.abs(side - integer) <= 8 * Number.EPSILON * Math.max(1, side)) side = integer;

  // If every corner would move less than half a label pixel, rasterize
  // on the nearest cardinal grid. Keep the document transform untouched.
  const snapCos = Math.abs(cos) >= Math.abs(sin) ? Math.sign(cos) : 0;
  const snapSin = snapCos === 0 ? Math.sign(sin) : 0;
  if (side * (Math.abs(cos - snapCos) + Math.abs(sin - snapSin)) < 1) {
    cos = snapCos;
    sin = snapSin;
  }
  return { side, cos, sin, handedness: Math.sign(det), footprint: Math.abs(cos) + Math.abs(sin) };
}

export function qrIssueDetail(
  result: SymbolResult,
  geometry: ReturnType<typeof qrGeometry>,
): { issue: QrIssue; minimum?: number } | undefined {
  if (result.issue) return { issue: result.issue };
  const minimum = Math.ceil(result.symbol.getModuleCount() * geometry.footprint - 1e-10);
  return geometry.side < minimum ? { issue: "small", minimum } : undefined;
}

export function qrIssue(result: SymbolResult, geometry: ReturnType<typeof qrGeometry>, labels: typeof qrText.en) {
  const detail = qrIssueDetail(result, geometry);
  if (!detail) return undefined;
  return detail.issue === "small" ? labels.small(detail.minimum!) : labels[detail.issue];
}
