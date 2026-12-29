import { SUPPORTED_IMAGE_TYPES } from "./image_import";

export const CLIPBOARD_OBJECT_MIME = "application/x-labeldesk-object";
const MARKER_PATTERN = /<!--(labeldesk-clipboard:[^<>]+)-->|data-labeldesk-clipboard="(labeldesk-clipboard:[^"]+)"/;

export function markerFromHtml(html: string): string {
  const match = MARKER_PATTERN.exec(html);
  return match?.[1] ?? match?.[2] ?? "";
}

export type CanvasPaste = { marker: string; files: File[]; text: string };

/** Read one snapshot, only on a user paste command. Never render clipboard HTML. */
export async function readCanvasClipboard(): Promise<CanvasPaste> {
  const result: CanvasPaste = { marker: "", files: [], text: "" };
  const api = navigator.clipboard;
  if (!api?.read) {
    if (api?.readText) result.text = await api.readText();
    return result;
  }

  const items = await api.read();
  // Several formats on one item describe the same picture. Keep one raster
  // per item and let the usual import path validate size and decode it.
  for (const item of items) {
    const type = SUPPORTED_IMAGE_TYPES.find(t => item.types.includes(t));
    if (!type) continue;
    const blob = await item.getType(type);
    result.files.push(new File([blob], "clipboard." + type.slice(6), { type }));
  }
  if (result.files.length) return result;

  // An editor copy writes no plain text. External text must win even if its
  // accompanying HTML happens to contain a previously copied marker.
  for (const item of items) {
    if (item.types.includes("text/plain")) {
      result.text = await (await item.getType("text/plain")).text();
      if (result.text) return result;
    }
  }
  if (items.length === 1) {
    const item = items[0];
    if (item.types.includes(CLIPBOARD_OBJECT_MIME)) {
      result.marker = await (await item.getType(CLIPBOARD_OBJECT_MIME)).text();
    } else if (item.types.includes("text/html")) {
      result.marker = markerFromHtml(await (await item.getType("text/html")).text());
    }
  }
  return result;
}
