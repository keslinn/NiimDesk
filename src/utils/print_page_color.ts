import type { LegacyPrintTaskName as PrintTaskName } from "$/printer-adapter/task";
import type { PrintColorMode } from "$/printer-adapter/print";
import { sdkPageColor } from "$/printer-adapter/image";
import {
  printRouteFromLegacyTaskName,
  printRouteSupportsColorMode,
} from "$/printer-adapter/task";
import type { PostProcessType } from "$/types";

const supportsMode = (
  taskName: PrintTaskName,
  mode: "double-color" | "grayscale",
): boolean => {
  const route = printRouteFromLegacyTaskName(taskName);
  return route !== undefined && printRouteSupportsColorMode(route, mode);
};

/** Whether the adapter capability map reports double color for this task. */
export const taskSupportsDoubleColor = (taskName: PrintTaskName): boolean =>
  supportsMode(taskName, "double-color");

/**
 * Resolve the mode actually delivered to the connected task.
 *
 * NiimBlue disables the red/black option for a task without
 * `SupportDoubleColor` and switches a selected red/black mode back to the
 * plain threshold when the print task changes. Applying the same rule here
 * also covers a stale saved selection: a single-color encoder would otherwise
 * turn every red pixel into a black dot while the preview still showed red.
 */
export const resolvePrintPostProcess = (
  taskName: PrintTaskName,
  postProcess: PostProcessType | undefined,
): PostProcessType | undefined =>
  postProcess === "threshold_rb" && !taskSupportsDoubleColor(taskName)
    ? "threshold"
    : postProcess;

/**
 * Resolve the page color sent to the actual SDK print task.
 *
 * NiimBlue keeps the selected grayscale preview on every task but only sends
 * `PageColorType.Grayscale` when the task reports `SupportGrayscale`. Other
 * tasks keep the original single-color encoding of the same grayscale page.
 * Red/black does the same through `SupportDoubleColor`; unlike grayscale, an
 * unsupported task falls back to the plain threshold first (see above) so the
 * preview and the delivered page never disagree about which pixels are red.
 *
 * The adapter capability map is the same table NiimBlue branches on; the
 * print task still validates the page color against its own support check.
 */
export const resolvePrintColorMode = (
  taskName: PrintTaskName,
  postProcess: PostProcessType | undefined,
): PrintColorMode => {
  if (postProcess === "grayscale" && supportsMode(taskName, "grayscale")) {
    return "grayscale";
  }
  if (postProcess === "threshold_rb" && supportsMode(taskName, "double-color")) {
    return "double-color";
  }
  return "single-color";
};

/** Compatibility for preview renderers that still accept numeric page colors. */
export const resolvePrintPageColor = (
  taskName: PrintTaskName,
  postProcess: PostProcessType | undefined,
) => sdkPageColor(resolvePrintColorMode(taskName, postProcess));
