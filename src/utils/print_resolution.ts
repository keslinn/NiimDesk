import type { PrinterSnapshot, ModelSnapshot } from "$/printer-adapter/snapshots";
import { singleColorInk, type RasterInk } from "./raster_ink";
import type { LabelProps } from "$/types";
import { expandedCablePage, preprintSize } from "./preprint";
import { parseDeviceParameters, stalePrintheadLimit } from "$/printer-adapter/device-parameters";
import { planPrintOffset, type RasterPixels } from "./print_offset";
import { dpiForDpmm } from "./label_resolution";
import { paperSizeConflictText, paperSizeFailureText } from "$/locale/paper_size";
import type { InterfaceLocale } from "$/locale/interface_language";

export function readOutputDevice(connected: boolean, stale: boolean, session: number,
  info?: PrinterSnapshot, model?: ModelSnapshot) {
  const parameters = parseDeviceParameters({
    connected,
    stale,
    sessionRevision: session,
    info,
    model,
  });
  const limit = connected && stale ? stalePrintheadLimit(info, model) : undefined;
  const device = {
    connected,
    stale,
    session,
    model: parameters.modelId,
    position: parameters.position,
    dpmm: parameters.resolution.ok ? parameters.resolution.resolution.dpmm : undefined,
    resolution: parameters.resolution,
    head: limit?.head ?? parameters.head,
    invalidHead: parameters.invalidHead,
    conflicts: limit?.conflictDetails ?? parameters.conflictDetails,
  };
  return {
    ...device,
    key: JSON.stringify(device),
    referenceWidth: parameters.referenceWidth,
    direction: parameters.values.direction,
    printheadPosition: parameters.values.printheadPosition,
  };
}

export type OutputDevice = ReturnType<typeof readOutputDevice>;
export type OutputChoice = { key: string; usePrinter?: boolean };

export function targetBody(label: LabelProps, dpmm: number): LabelProps {
  if (dpmm === label.dpmm) return label;
  const ratio = dpmm / label.dpmm;
  const dots = (value: number) => Math.sign(value) * Math.round(Math.abs(value) * ratio);
  return {
    ...label, dpmm,
    ...(label.tailLength !== undefined ? { tailLength: dots(label.tailLength) } : {}),
    // Avoid a second rounding of fractional-mm stock when changing printers.
    size: label.preprint ? preprintSize(label.preprint, label.paperTurns, dpmm)
      : { width: dots(label.size.width), height: dots(label.size.height) },
    offset: label.offset && { ...label.offset, x: dots(label.offset.x), y: dots(label.offset.y) },
  };
}

export function targetPaper(label: LabelProps, dpmm: number): LabelProps {
  const body = targetBody(label, dpmm);
  return body.preprint?.cable ? expandedCablePage(body, dpmm) : body;
}

// The SDK encodes top from left to right, left from bottom to top.
// Split only the paper excess, never the SDK padding. Keep the extra dot
// at the same physical end of the printhead when rotating the document.
export function headWindow(label: LabelProps, width: number, height: number,
  head?: number, alignLeft = false) {
  const horizontal = label.printDirection === "top";
  const cross = horizontal ? width : height;
  const encoded = Math.ceil(cross / 8) * 8;
  const limit = head === undefined ? encoded : Math.floor(head / 8) * 8;
  const excess = Math.max(0, cross - limit);
  const reversed = !horizontal !== !!label.reverseFeed;
  const leading = alignLeft && label.preprint?.cable ? 0 : Math.floor(excess / 2);
  const trim = reversed ? excess - leading : leading;
  return {
    excess, encoded, limit, horizontal,
    x: horizontal ? trim : 0, y: horizontal ? 0 : trim,
    width: horizontal ? width - excess : width,
    height: horizontal ? height : height - excess,
  };
}

export function outputPlan(label: LabelProps, device: OutputDevice, choice?: OutputChoice) {
  const key = JSON.stringify([device.key, label.printDpmm, label.dpmm, label.size, label.printDirection, label.reverseFeed,
    label.offset, ...(label.preprint?.cable ? [label.preprint.cable.tailMm, label.tailPos] : [])]);
  const active = choice?.key === key ? choice : undefined;
  const usePrinter = !!active?.usePrinter && !!device.dpmm;
  const mismatch = !usePrinter && label.printDpmm !== undefined && device.dpmm !== undefined && label.printDpmm !== device.dpmm;
  const dpmm = (usePrinter ? device.dpmm : label.printDpmm) ?? device.dpmm ?? label.dpmm;
  const target = targetPaper(label, dpmm);
  const offset = planPrintOffset(target.size.width, target.size.height, target.offset);
  const head = device.head?.pixels;
  // The original B3S feeds this stock against the left edge. The P variant
  // (272) centers it. Never impose a guessed width or crop through ink.
  const alignLeft = !!label.preprint?.cable && device.connected && !device.stale &&
    (device.model === 256 || device.model === 260 || device.model === 262) &&
    (device.position === undefined || device.position === 1);
  const window = offset.ok ? headWindow(target, offset.plan.width, offset.plan.height, head, alignLeft) : undefined;
  const unknown = device.connected && !device.dpmm && label.printDpmm === undefined;
  const blocked = mismatch || unknown || (head !== undefined && head < 8);
  const warn = device.connected && (!device.dpmm || !head || device.invalidHead || device.conflicts.length > 0);
  return { key, dpmm, head, usePrinter, mismatch, unknown, window, blocked, warn, ...(alignLeft ? { alignLeft } : {}) };
}
export type OutputPlan = ReturnType<typeof outputPlan>;

export function checkBlankMargins(image: RasterPixels,
  window: Pick<ReturnType<typeof headWindow>, "x" | "y" | "width" | "height">,
  ink: RasterInk = singleColorInk) {
  if (window.width === image.width && window.height === image.height) return true;
  for (let y = 0; y < image.height; ++y) {
    for (let x = 0; x < image.width; ++x) {
      if (y >= window.y && y < window.y + window.height && x >= window.x && x < window.x + window.width) continue;
      const i = (y * image.width + x) * 4;
      if (ink(image.data, i)) return false;
    }
  }
  return true;
}

export function resolutionStatus(locale: InterfaceLocale, label: LabelProps, device: OutputDevice) {
  const zh = locale === "zh_cn";
  if (label.printDpmm !== undefined) return dpiText(label.printDpmm);
  const value = device.dpmm ? dpiText(device.dpmm) : device.connected
    ? (zh ? "请手动选择" : "Select manually") : (zh ? "未连接" : "Not connected");
  return (zh ? "自动" : "Auto") + " · " + value;
}
export const dpiText = (dpmm: number) => dpmm === 8 || dpmm === 11.81
  ? dpiForDpmm(dpmm) + " DPI" : dpmm + " DPMM";

export function resolutionNotes(locale: InterfaceLocale, device: OutputDevice) {
  if (!device.connected) return [];
  const zh = locale === "zh_cn";
  const notes = device.conflicts
    .filter(c => c.code === "resolution" || c.code === "unsupported-resolution")
    .map(c => paperSizeConflictText(locale, c));
  if (!device.resolution.ok) {
    notes.push(paperSizeFailureText(locale, device.resolution.failure),
      zh ? "请按机型手动选择打印分辨率。" : "Select the printer resolution manually.");
  }
  return notes;
}

/** Detailed diagnostics for the preview, kept separate from editable DPI settings. */
export function headNotes(locale: InterfaceLocale, device: OutputDevice) {
  if (!device.connected) return [];
  const zh = locale === "zh_cn";
  const notes = device.conflicts
    .filter(c => c.code === "printhead" || c.code === "b203-fallback")
    .map(c => paperSizeConflictText(locale, c));
  if (device.head && device.head.pixels < 8) notes.push(zh
    ? "打印头不足 8 点，请重新读取设备信息。" : "Head width below 8 dots. Refresh printer information.");
  if (!device.head || device.invalidHead) notes.push(zh
    ? "打印头宽度缺失或读数无效，请核实可打印范围。" : "Missing or invalid head width. Verify the printable area.");
  return notes;
}
