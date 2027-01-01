import type { LabelProps, PreviewPropsOffset, TailPosition } from "$/types";

export type PrintDirection = LabelProps["printDirection"];

/** The other print direction; independent of size. */
export const oppositePrintDirection = (direction: PrintDirection): PrintDirection =>
  direction === "top" ? "left" : "top";

/**
 * Swap width and height at the document's existing integer pixels and toggle
 * the print direction in the same operation. No millimetre conversion, rounding
 * or 8-dot alignment is applied here. A square label only changes direction.
 */
export const flipLabelGeometry = (
  label: Pick<LabelProps, "printDirection" | "size">,
): Pick<LabelProps, "printDirection" | "size"> => ({
  printDirection: oppositePrintDirection(label.printDirection),
  size: { width: label.size.height, height: label.size.width },
});

/** The two actions offered by the paper swap entry. */
export type LabelFlipChoice = "paper" | "rotate";

/** Page-space quarter turn used when the paper and its content rotate
 * together. It cancels the SDK's direction rotation so the printed result
 * keeps the original orientation: left -> top turns clockwise, top -> left
 * turns counter-clockwise. */
export type FlipContentRotation = "cw" | "ccw";

export type LabelPoint = { x: number; y: number };

const cleanZero = (value: number): number => (Object.is(value, -0) ? 0 : value);

export const flipContentRotation = (from: PrintDirection): FlipContentRotation =>
  from === "left" ? "cw" : "ccw";

/** Fabric's positive angle is clockwise in screen coordinates. */
export const flipContentAngleDelta = (from: PrintDirection): 90 | -90 =>
  from === "left" ? 90 : -90;

/** Normalize a rotated object angle into [0, 360). */
export const normalizeFlipAngle = (angle: number): number => {
  const normalized = ((angle % 360) + 360) % 360;
  return cleanZero(normalized);
};

export const rotateFlipAngle = (angle: number, from: PrintDirection): number =>
  normalizeFlipAngle(angle + flipContentAngleDelta(from));

/**
 * Map a document point under the same quarter turn as the canvas content.
 * `size` is always the old label size before the swap.
 */
export const rotateFlipPoint = (
  point: LabelPoint,
  size: Pick<LabelProps["size"], "width" | "height">,
  from: PrintDirection,
): LabelPoint =>
  from === "top"
    ? { x: cleanZero(point.y), y: cleanZero(size.width - point.x) }
    : { x: cleanZero(size.height - point.y), y: cleanZero(point.x) };

const rotateTailPosition = (position: TailPosition, from: PrintDirection): TailPosition => {
  if (from === "top") {
    // top -> left turns the page counter-clockwise.
    switch (position) {
      case "right": return "top";
      case "top": return "left";
      case "left": return "bottom";
      case "bottom": return "right";
    }
  }
  // left -> top turns the page clockwise.
  switch (position) {
    case "right": return "bottom";
    case "bottom": return "left";
    case "left": return "top";
    case "top": return "right";
  }
};

const rotateSplit = (split: LabelProps["split"]): LabelProps["split"] =>
  split === "vertical" ? "horizontal" : split === "horizontal" ? "vertical" : split;

export const rotatePaperOffset = (
  offset: PreviewPropsOffset,
  from: PrintDirection,
): PreviewPropsOffset =>
  from === "top"
    ? { ...offset, x: cleanZero(offset.y), y: cleanZero(-offset.x) }
    : { ...offset, x: cleanZero(-offset.y), y: cleanZero(offset.x) };

/**
 * Swap the integer paper geometry and rotate all paper-bound layout fields
 * with the content. Absent optional fields stay absent unless the effective
 * tail direction must be materialized to preserve a real tail or split.
 */
export const rotateFlipLabelProps = (label: LabelProps, rotation?: FlipContentRotation): LabelProps => {
  const turn = rotation ?? flipContentRotation(label.printDirection);
  // A09 uses the starting SDK axis to distinguish the two quarter turns.
  // R12 also supports the clockwise turn starting on the top/bottom axis.
  const from = turn === "cw" ? "left" : "top";
  const paper = flipLabelGeometry(label);
  const next: LabelProps = {
    ...label,
    size: { ...paper.size },
    printDirection: paper.printDirection,
  };
  if (
    label.tailPos !== undefined ||
    (label.split ?? "none") !== "none" ||
    (label.tailLength ?? 0) > 0
  ) {
    next.tailPos = rotateTailPosition(resolvedTailPosition(label), from);
  }
  const split = rotateSplit(label.split);
  if (split !== label.split) next.split = split;
  if (label.offset !== undefined) {
    next.offset = rotatePaperOffset(label.offset, from);
  }
  // Mirror-copy repeats follow the page's segment axis. A quarter turn either
  // preserves or reverses that axis relative to the new page; retain the
  // accumulated direction so the printed copies stay where they were.
  const copyActive = label.mirror === "copy" &&
    (label.split === "vertical" || label.split === "horizontal");
  if (copyActive) {
    const axisPreserved = (from === "top") === (label.split === "horizontal");
    const reversed = Boolean(label.mirrorCopyReversed) === axisPreserved;
    if (reversed) next.mirrorCopyReversed = true;
    else delete next.mirrorCopyReversed;
  } else {
    delete next.mirrorCopyReversed;
  }
  if (rotation) {
    const turns = ((label.paperTurns ?? 0) + (rotation === "cw" ? 1 : 3)) % 4;
    if (turns === 1 || turns === 2 || turns === 3) next.paperTurns = turns;
    else delete next.paperTurns;
  }
  if (turn !== flipContentRotation(label.printDirection)) {
    if (label.reverseFeed) delete next.reverseFeed;
    else next.reverseFeed = true;
  }
  return withTailWithinAxis(next);
};

/** Label fields the employee can edit together as one layout step. */
export type LabelOptionPatch = Partial<
  Pick<LabelProps, "shape" | "split" | "splitParts" | "tailPos" | "tailLength" | "mirror">
>;

type LabelOptionValues = {
  shape: NonNullable<LabelProps["shape"]>;
  split: NonNullable<LabelProps["split"]>;
  splitParts: number;
  tailPos: NonNullable<LabelProps["tailPos"]>;
  tailLength: number;
  mirror: NonNullable<LabelProps["mirror"]>;
};

/** The values the panel currently shows, including defaults for missing fields. */
const labelOptionValues = (label: LabelProps): LabelOptionValues => ({
  shape: label.shape ?? "rect",
  split: label.split ?? "none",
  splitParts: label.splitParts ?? 2,
  tailPos: label.tailPos ?? "right",
  tailLength: label.tailLength ?? 0,
  mirror: label.mirror ?? "none",
});

/**
 * Whether a panel input asks for a value different from the one already
 * displayed. Re-selecting the shown value, or a missing field's default, is
 * not an edit: normalizing it would materialize defaults into an old document,
 * rewrite unrelated legacy values and add history for an unchanged layout.
 */
export const labelOptionInputChanged = (
  label: LabelProps,
  input: LabelOptionPatch,
): boolean => {
  const current = labelOptionValues(label);
  return (Object.keys(input) as (keyof LabelOptionValues)[]).some(
    (key) => input[key] !== current[key],
  );
};

/**
 * Apply the original label editor's mutually exclusive options. A circle has
 * no split or tail, an unsplit label has no tail, and flip is only defined for
 * a two-part fold; three or more parts use copy.
 */
export const normalizeLabelOptions = (options: LabelOptionValues): LabelOptionValues => {
  const next = { ...options };
  if (next.shape === "circle" && next.split !== "none") next.split = "none";
  if (next.split === "none") next.tailLength = 0;
  if (next.mirror === "flip" && next.splitParts !== 2) next.mirror = "copy";
  return next;
};

/**
 * Normalize an explicit panel edit. Only fields the patch touches or the rules
 * must change are returned, so an old document keeps its other stored values.
 */
export const constrainLabelOptions = (
  label: LabelProps,
  patch: LabelOptionPatch,
): LabelOptionPatch => {
  const current = labelOptionValues(label);
  const normalized = normalizeLabelOptions({
    ...current,
    ...patch,
  });
  const next: LabelOptionPatch = {};
  for (const key of Object.keys(normalized) as (keyof LabelOptionValues)[]) {
    if (Object.prototype.hasOwnProperty.call(patch, key) || normalized[key] !== current[key]) {
      Object.assign(next, { [key]: normalized[key] });
    }
  }
  return next;
};

/** A new or old document that never touched the direction is a right tail. */
export const resolvedTailPosition = (
  label: Pick<LabelProps, "tailPos">,
): NonNullable<LabelProps["tailPos"]> => label.tailPos ?? "right";

/** Label axis consumed by the physical tail in its current direction. */
export const labelTailAxis = (
  label: Pick<LabelProps, "tailPos">,
): "width" | "height" =>
  resolvedTailPosition(label) === "left" || resolvedTailPosition(label) === "right"
    ? "width"
    : "height";

/** Largest tail that still leaves at least one pixel on its own axis. */
export const maxAxisTailLength = (
  label: Pick<LabelProps, "tailPos" | "size">,
): number => Math.max(0, Math.floor(label.size[labelTailAxis(label)] - 1));

/**
 * Largest whole-pixel tail the panel may show. The original editor rejects a
 * tail equal to or longer than the axis. Split and shape rules are already
 * applied to the edited patch, so a hidden tail reports zero.
 */
export const maxLabelTailLength = (
  label: Pick<LabelProps, "shape" | "split" | "tailPos" | "size">,
): number => {
  if ((label.shape ?? "rect") === "circle" || (label.split ?? "none") === "none") return 0;
  return maxAxisTailLength(label);
};

/**
 * Tail consumed when reading the canvas and prepress. Missing fields in an old
 * document mean the original right edge, and a stored tail beyond the current
 * axis is clipped so the printable area never becomes negative or empty. A
 * stored tail is honoured for every shape: the original renderer folded an
 * older circle that still had a split and a legal tail, so its fold line must
 * start from the same inset as the saved document. New circles store a zero
 * tail because the panel clears it when the employee chooses that shape.
 */
export const effectiveTailLength = (
  label: Pick<LabelProps, "tailPos" | "tailLength" | "size">,
): number => {
  const stored = label.tailLength ?? 0;
  if (!Number.isFinite(stored) || stored <= 0) return 0;
  return Math.min(stored, maxAxisTailLength(label));
};

/**
 * Keep the stored tail inside its own axis after a geometry edit. The label is
 * returned unchanged when the current value already fits, so an edit that does
 * not touch the tail keeps the document exactly as it was.
 */
export const withTailWithinAxis = (label: LabelProps): LabelProps => {
  const stored = label.tailLength ?? 0;
  const limit = maxAxisTailLength(label);
  if (!Number.isFinite(stored) || stored <= limit) return label;
  return { ...label, tailLength: limit };
};

export type FeedEdge = "bottom" | "left" | "top" | "right";
type Feed = Pick<LabelProps, "printDirection" | "reverseFeed">;

export const feedEdge = ({ printDirection, reverseFeed }: Feed): FeedEdge =>
  reverseFeed ? (printDirection === "top" ? "bottom" : "right") : printDirection;

export const feedSettings = (edge: FeedEdge): Feed => ({
  printDirection: edge === "top" || edge === "bottom" ? "top" : "left",
  reverseFeed: edge === "bottom" || edge === "right" || undefined,
});

/** Physical dimensions on the roll include the blank connector. The editor
 * instead uses label.size, which is always the body for cable stock. */
export const rollSize = (label: LabelProps) => {
  const size = { ...label.size };
  if (label.preprint?.cable && !label.tailLength) {
    size[labelTailAxis(label)] += Math.round(label.preprint.cable.tailMm * label.dpmm);
  }
  return label.printDirection === "top" ? size : { width: size.height, height: size.width };
};

// Orient a copy for measurement, including folds, offsets and tails.
export const paperFacingDown = (paper: LabelProps): LabelProps => {
  let next = paper;
  while (feedEdge(next) !== "bottom") next = rotateFlipLabelProps(next, "cw");
  return next;
};

/**
 * Fresh blank label for a new task: keep only the roll dimensions and design
 * resolution, start at the default upward feed, and drop old layout,
 * artwork metadata and offsets. The roll axes are preserved exactly in the
 * source label's design pixels so no rounding or double turn changes size.
 */
export const freshBlankLabelFromRoll = (source: LabelProps): LabelProps => {
  const roll = rollSize(source);
  return {
    printDirection: "top",
    dpmm: source.dpmm,
    size: { width: roll.width, height: roll.height },
  };
};

// A locked offset lives in shared preview preferences, outside label history.
// Convert only at the preference boundary. Label offsets are already rotated.
export const offsetInPaperFrame = (
  offset: PreviewPropsOffset, turns: LabelProps["paperTurns"], inverse = false,
): PreviewPropsOffset => {
  let result = { ...offset };
  for (let i = 0; i < (turns ?? 0); i++) result = rotatePaperOffset(result, inverse ? "top" : "left");
  return result;
};

export const verticalPageMirror = (label: LabelProps): boolean =>
  label.paperTurns === 1 || label.paperTurns === 3;
