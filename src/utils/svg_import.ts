import * as fabric from "fabric";
import { OBJECT_DEFAULTS } from "$/defaults";
import {
  MAX_CANVAS_OBJECTS,
  MAX_IMAGE_FILE_BYTES,
  assertFileSize,
  fabricObjectValidationError,
  isEmbeddedRasterDataUrl,
} from "$/utils/import_safety";

/**
 * Local SVG vector import.
 *
 * NiimBlue's image insertion uses fabric.loadSVGFromString() followed by
 * groupSVGElements(). LabelDesk keeps that mature conversion and adds the
 * boundaries an offline label editor needs: the file is validated and any
 * reference that could make Fabric fetch a resource is refused before the
 * Fabric parser sees it. The resulting group contains real Fabric vector
 * objects and is embedded in the label JSON like any other object.
 */
export const SVG_IMAGE_TYPE = "image/svg+xml";

export type SvgVectorErrorCode =
  | "svg-too-large"
  | "svg-decode"
  | "svg-external"
  | "svg-empty"
  | "svg-complex"
  | "svg-unsafe";

/** A local SVG file that was refused before it reached the canvas. */
export class SvgVectorImportError extends Error {
  constructor(
    readonly code: SvgVectorErrorCode,
    readonly fileName: string,
    message: string,
    options?: ErrorOptions,
  ) {
    super(message, options);
    this.name = "SvgVectorImportError";
  }
}

/** The icon itself is valid, but this label cannot hold its serialized objects. */
export class SvgInsertCapacityError extends Error {
  constructor(
    readonly fileName: string,
    readonly detail: string,
    options?: ErrorOptions,
  ) {
    super(`The label cannot contain the icon "${fileName}": ${detail}`, options);
    this.name = "SvgInsertCapacityError";
  }
}

/** What the imported group needs in order to fit the SVG viewport, not just its ink. */
export type VectorFrame = {
  width: number;
  height: number;
  /** Offset from the Fabric group center to the viewport center, in parsed units. */
  offsetX: number;
  offsetY: number;
};

export type LoadedVector = {
  object: fabric.FabricObject;
  frame: VectorFrame;
  /** Sanitized SVG markup, safe to persist and parse again later. */
  source: string;
};

type PreparedSvg = {
  svg: string;
  preserveAspectRatio: string | null;
  /** Root x/y attributes. Fabric's viewBox early return tests their exact presence. */
  x: string | null;
  y: string | null;
};

const URL_REFERENCE = /url\(\s*(?:'([^']*)'|"([^"]*)"|([^)]*))\s*\)/gi;
const FABRIC_GROUP = fabric.Group;

const errorDetail = (error: unknown): string =>
  error instanceof Error ? error.message : String(error);

const wrap = (
  code: SvgVectorErrorCode,
  fileName: string,
  message: string,
  error?: unknown,
): SvgVectorImportError =>
  new SvgVectorImportError(code, fileName, message, error === undefined ? undefined : { cause: error });

/** A picked or dropped file is SVG by MIME type or, on some systems, by name. */
export const isSvgFile = (file: Pick<File, "type" | "name">): boolean =>
  file.type === SVG_IMAGE_TYPE || /\.svg$/i.test(file.name);

const readTagName = (element: Element): string =>
  (element.localName || element.tagName.split(":").pop() || "").toLowerCase();

const stripDoctype = (source: string): string => {
  const lower = source.toLowerCase();
  let result = "";
  let cursor = 0;
  while (true) {
    const start = lower.indexOf("<!doctype", cursor);
    if (start < 0) {
      result += source.slice(cursor);
      break;
    }
    result += source.slice(cursor, start);
    let depth = 0;
    let index = start + "<!doctype".length;
    for (; index < source.length; index += 1) {
      const character = source[index];
      if (character === "[") depth += 1;
      else if (character === "]" && depth > 0) depth -= 1;
      else if (character === ">" && depth === 0) {
        index += 1;
        break;
      }
    }
    cursor = index;
  }
  return result;
};

const externalReference = (value: string): string => value.trim();

/**
 * Parse the SVG as XML and reject every construct which would make a later
 * resource-aware parser fetch data. DOMParser itself does not load external
 * resources; this pass only inspects the tree and returns a serialized copy
 * without DOCTYPE or xml-stylesheet processing instructions.
 */
export const sanitizeSvgSource = (
  source: string,
  fileName: string,
): PreparedSvg => {
  if (/<!ENTITY\b/i.test(source)) {
    throw wrap("svg-unsafe", fileName, `SVG "${fileName}" contains an entity declaration.`);
  }

  const withoutExternalPreamble = stripDoctype(source)
    .replace(/<\?xml-stylesheet[\s\S]*?\?>/gi, "")
    .replace(/<\?xml-model[\s\S]*?\?>/gi, "");

  let document: Document;
  try {
    document = new DOMParser().parseFromString(withoutExternalPreamble, "image/svg+xml");
  } catch (error) {
    throw wrap("svg-decode", fileName, `Could not parse SVG file "${fileName}": ${errorDetail(error)}`, error);
  }

  const root = document.documentElement;
  const parseFailed =
    !root ||
    root.localName?.toLowerCase() === "parsererror" ||
    document.getElementsByTagName("parsererror").length > 0;
  if (parseFailed || !root || root.localName?.toLowerCase() !== "svg") {
    throw wrap("svg-decode", fileName, `"${fileName}" is not a valid SVG document.`);
  }

  for (const element of Array.from(document.getElementsByTagName("*"))) {
    const tag = readTagName(element);
    if (tag === "script") {
      throw wrap("svg-unsafe", fileName, `SVG "${fileName}" contains a script.`);
    }

    // A link wrapper is not a fetched resource. Everything else that can
    // reference data must be local to this document or an embedded raster.
    const linkWrapper = tag === "a";
    const imageElement = tag === "image" || tag === "img";
    let embeddedImageSource = false;
    for (const attribute of Array.from(element.attributes)) {
      const name = attribute.name.toLowerCase();
      if (name === "href" || name === "xlink:href" || name === "src") {
        const value = attribute.value.trim();
        if (!value) continue;
        if (linkWrapper) continue;
        // Same-document fragment references are for use/gradient/clip/marker
        // style elements. An image source must be an embedded raster, never a
        // fragment that the browser would request from the current page.
        if (value.startsWith("#") && !imageElement) continue;
        if (imageElement && isEmbeddedRasterDataUrl(value)) {
          embeddedImageSource = true;
          continue;
        }
        throw wrap(
          "svg-external",
          fileName,
          `SVG "${fileName}" references an external or unsupported resource "${externalReference(value)}".`,
        );
      }
    }
    if (imageElement && !embeddedImageSource) {
      throw wrap(
        "svg-decode",
        fileName,
        `SVG "${fileName}" contains an image element without an embedded local raster source.`,
      );
    }

    for (const attribute of Array.from(element.attributes)) {
      const name = attribute.name.toLowerCase();
      if (name === "href" || name === "xlink:href" || name === "src") continue;
      for (const match of attribute.value.matchAll(URL_REFERENCE)) {
        const reference = (match[1] ?? match[2] ?? match[3] ?? "").trim();
        if (reference && !reference.startsWith("#")) {
          throw wrap(
            "svg-external",
            fileName,
            `SVG "${fileName}" references an external resource "${reference}".`,
          );
        }
      }
    }

    if (tag === "style") {
      const css = (element.textContent ?? "").replace(/\/\*[\s\S]*?\*\//g, "");
      if (/@import\b/i.test(css)) {
        throw wrap("svg-external", fileName, `SVG "${fileName}" imports an external style sheet.`);
      }
      for (const match of css.matchAll(URL_REFERENCE)) {
        const reference = (match[1] ?? match[2] ?? match[3] ?? "").trim();
        if (reference && !reference.startsWith("#")) {
          throw wrap(
            "svg-external",
            fileName,
            `SVG "${fileName}" references an external resource "${reference}".`,
          );
        }
      }
    }
  }

  let svg: string;
  try {
    svg = new XMLSerializer().serializeToString(root);
  } catch (error) {
    throw wrap("svg-decode", fileName, `Could not read SVG file "${fileName}": ${errorDetail(error)}`, error);
  }

  return {
    svg,
    preserveAspectRatio: root.getAttribute("preserveAspectRatio"),
    x: root.getAttribute("x"),
    y: root.getAttribute("y"),
  };
};

const positive = (value: unknown): value is number =>
  typeof value === "number" && Number.isFinite(value) && value > 0;

type VectorViewport = {
  left: number;
  top: number;
  width: number;
  height: number;
};

/**
 * Map the root viewport rectangle into the coordinate plane Fabric's parsed
 * children live in. applyViewboxTransform() normally maps viewBox coordinates
 * to the declared width/height, but its early return skips that matrix when
 * scale is one even though a default or explicit Mid/Max alignment still
 * needs a widthDiff/heightDiff translation. Rebuilding the same transform
 * here lets the viewport keep the padding and order the file declares.
 */
const vectorViewport = (
  options: Record<string, unknown>,
  preserveAspectRatio: string | null,
  rootX: string | null,
  rootY: string | null,
): VectorViewport | null => {
  const width = positive(options.width) ? options.width : 0;
  const height = positive(options.height) ? options.height : 0;
  if (!(width > 0) || !(height > 0)) return null;

  const viewBoxWidth = positive(options.viewBoxWidth) ? options.viewBoxWidth : 0;
  const viewBoxHeight = positive(options.viewBoxHeight) ? options.viewBoxHeight : 0;
  if (!(viewBoxWidth > 0) || !(viewBoxHeight > 0)) return { left: 0, top: 0, width, height };

  const minX = typeof options.minX === "number" && Number.isFinite(options.minX) ? options.minX : 0;
  const minY = typeof options.minY === "number" && Number.isFinite(options.minY) ? options.minY : 0;
  let scaleX = width / viewBoxWidth;
  let scaleY = height / viewBoxHeight;
  let differenceX = 0;
  let differenceY = 0;
  const ratio = fabric.util.parsePreserveAspectRatioAttribute(preserveAspectRatio ?? "");

  if (ratio.alignX !== "none") {
    const scale = ratio.meetOrSlice === "slice"
      ? Math.max(scaleX, scaleY)
      : Math.min(scaleX, scaleY);
    scaleX = scale;
    scaleY = scale;
    differenceX = width - viewBoxWidth * scale;
    differenceY = height - viewBoxHeight * scale;
    if (ratio.alignX === "Mid") differenceX /= 2;
    else if (ratio.alignX === "Min") differenceX = 0;
    if (ratio.alignY === "Mid") differenceY /= 2;
    else if (ratio.alignY === "Min") differenceY = 0;
  }

  const translateX = minX * scaleX + differenceX;
  const translateY = minY * scaleY + differenceY;
  const x = rootX || 0;
  const y = rootY || 0;
  const earlyReturn =
    scaleX === 1 && scaleY === 1 && minX === 0 && minY === 0 && x === 0 && y === 0;
  if (earlyReturn) {
    // Fabric returned before applying matrix(...). The viewport rectangle is
    // therefore shifted by the inverse of the translation it would have used.
    return {
      left: -translateX / scaleX,
      top: -translateY / scaleY,
      width: width / scaleX,
      height: height / scaleY,
    };
  }
  return { left: 0, top: 0, width, height };
};

const hasVisiblePaint = (paint: unknown): boolean => {
  if (paint === null || paint === undefined) return false;
  if (typeof paint !== "string") return true;
  const value = paint.trim();
  if (!value || value.toLowerCase() === "transparent") return false;
  try {
    return new fabric.Color(value).getAlpha() > 0;
  } catch {
    // An unresolved paint server still paints; treating it as visible only
    // makes the clip more conservative.
    return true;
  }
};

/**
 * Bounds of the pixels an object can actually paint. Fabric's own bounding
 * box always adds strokeWidth even when the object has no stroke, which would
 * make a drawing that exactly fills its viewBox look like it overflows.
 */
const paintedBounds = (object: fabric.FabricObject): fabric.TBBox | undefined => {
  if (!object.visible || object.opacity === 0) return undefined;
  const fill = hasVisiblePaint(object.fill) || hasVisiblePaint(object.backgroundColor);
  const stroke = hasVisiblePaint(object.stroke);
  if (!fill && !stroke && !(object instanceof fabric.FabricImage)) return undefined;
  const dimensions = object._getTransformedDimensions({
    strokeWidth: stroke ? object.strokeWidth : 0,
  });
  const center = object.getRelativeCenterPoint();
  const angle = ((object.angle ?? 0) * Math.PI) / 180;
  const cos = Math.cos(angle);
  const sin = Math.sin(angle);
  const halfWidth = dimensions.x / 2;
  const halfHeight = dimensions.y / 2;
  const points = [
    { x: -halfWidth, y: -halfHeight },
    { x: halfWidth, y: -halfHeight },
    { x: halfWidth, y: halfHeight },
    { x: -halfWidth, y: halfHeight },
  ].map(({ x, y }) => ({
    x: center.x + x * cos - y * sin,
    y: center.y + x * sin + y * cos,
  }));
  return fabric.util.makeBoundingBoxFromPoints(points);
};

const unionBounds = (a: fabric.TBBox, b: fabric.TBBox): fabric.TBBox => {
  const left = Math.min(a.left, b.left);
  const top = Math.min(a.top, b.top);
  return {
    left,
    top,
    width: Math.max(a.left + a.width, b.left + b.width) - left,
    height: Math.max(a.top + a.height, b.top + b.height) - top,
  };
};

const contentOverflowsViewport = (
  objects: fabric.FabricObject[],
  viewport: VectorViewport,
): boolean => {
  let bounds: fabric.TBBox | undefined;
  for (const object of objects) {
    const painted = paintedBounds(object);
    if (painted) bounds = bounds ? unionBounds(bounds, painted) : painted;
  }
  if (!bounds) return false;
  const tolerance = 1e-6;
  return bounds.left < viewport.left - tolerance || bounds.top < viewport.top - tolerance ||
    bounds.left + bounds.width > viewport.left + viewport.width + tolerance ||
    bounds.top + bounds.height > viewport.top + viewport.height + tolerance;
};

/**
 * The root <svg> is a viewport with overflow hidden, but groupSVGElements()
 * only fits the parsed children and drops that clip. Preserve the viewport as
 * a Fabric clipPath when its ink actually crosses it. The clip stays relative
 * to the group, so Fabric's normal serialization keeps it through library,
 * JSON, history and print paths without turning the drawing into a raster.
 */
const clipVectorToViewport = (
  group: fabric.Group,
  viewport: VectorViewport,
): void => {
  const inverse = fabric.util.invertTransform(group.calcTransformMatrix());
  const corners = [
    new fabric.Point(viewport.left, viewport.top),
    new fabric.Point(viewport.left + viewport.width, viewport.top),
    new fabric.Point(viewport.left + viewport.width, viewport.top + viewport.height),
    new fabric.Point(viewport.left, viewport.top + viewport.height),
  ].map(point => point.transform(inverse));
  const bounds = fabric.util.makeBoundingBoxFromPoints(corners);
  const clip = new fabric.Rect({
    width: bounds.width,
    height: bounds.height,
    left: bounds.left + bounds.width / 2,
    top: bounds.top + bounds.height / 2,
    originX: "center",
    originY: "center",
    fill: "#000000",
    strokeWidth: 0,
  });
  clip.setCoords();
  group.clipPath = clip;
  group.setCoords();
};

/**
 * Recover the rectangular root viewport in the coordinates Fabric's SVG
 * parser produced. fabric.util.groupSVGElements frames a group around its
 * ink; a viewport with transparent padding needs this frame to keep the
 * drawing's intended offset when it is fitted and centered on the label.
 */
const vectorFrame = (
  options: Record<string, unknown>,
  preserveAspectRatio: string | null,
  group: fabric.Group,
  rootX: string | null,
  rootY: string | null,
): VectorFrame => {
  const viewport = vectorViewport(options, preserveAspectRatio, rootX, rootY);
  if (!viewport) {
    return { width: Math.max(1, group.width), height: Math.max(1, group.height), offsetX: 0, offsetY: 0 };
  }
  const contentLeft = group.left ?? 0;
  const contentTop = group.top ?? 0;
  return {
    width: viewport.width,
    height: viewport.height,
    offsetX: viewport.left + viewport.width / 2 - contentLeft,
    offsetY: viewport.top + viewport.height / 2 - contentTop,
  };
};

const countObjects = (objects: fabric.FabricObject[]): number =>
  objects.reduce((total, object) => total
    + 1
    + (object instanceof FABRIC_GROUP ? countObjects(object.getObjects()) : 0), 0);

/** Contain a vector import in the label while preserving its viewport ratio. */
export const fitVectorObjectToLabel = (
  object: fabric.FabricObject,
  frame: VectorFrame,
  labelWidth: number,
  labelHeight: number,
  fraction = 0.8,
): void => {
  const availableWidth = Math.max(1, labelWidth * fraction);
  const availableHeight = Math.max(1, labelHeight * fraction);
  const width = frame.width > 0 ? frame.width : Math.max(1, object.width);
  const height = frame.height > 0 ? frame.height : Math.max(1, object.height);
  const scale = Math.min(availableWidth / width, availableHeight / height);
  if (!Number.isFinite(scale) || scale <= 0) return;
  object.set({ scaleX: scale, scaleY: scale });
  object.setCoords();
};

/** After centering on the label, move the ink so the viewBox center is centered. */
export const alignVectorObjectToFrame = (object: fabric.FabricObject, frame: VectorFrame): void => {
  if (!Number.isFinite(frame.offsetX) || !Number.isFinite(frame.offsetY)) return;
  if (frame.offsetX === 0 && frame.offsetY === 0) return;
  const scaleX = object.scaleX ?? 1;
  const scaleY = object.scaleY ?? 1;
  object.set({
    left: (object.left ?? 0) - frame.offsetX * scaleX,
    top: (object.top ?? 0) - frame.offsetY * scaleY,
  });
  object.setCoords();
};

/** Convert one locally supplied SVG string into Fabric vector objects. */
export const loadSvgVector = async (source: string, fileName: string): Promise<LoadedVector> => {
  let prepared: PreparedSvg;
  try {
    prepared = sanitizeSvgSource(source, fileName);
  } catch (error) {
    if (error instanceof SvgVectorImportError) throw error;
    throw wrap("svg-decode", fileName, `Could not read SVG file "${fileName}": ${errorDetail(error)}`, error);
  }

  let parsed: Awaited<ReturnType<typeof fabric.loadSVGFromString>>;
  try {
    parsed = await fabric.loadSVGFromString(prepared.svg);
  } catch (error) {
    throw wrap("svg-decode", fileName, `Could not parse SVG file "${fileName}": ${errorDetail(error)}`, error);
  }

  const objects = parsed.objects.filter((object): object is fabric.FabricObject => object !== null);
  if (objects.length === 0) {
    throw wrap("svg-empty", fileName, `SVG "${fileName}" contains no usable local vector graphics.`);
  }
  // Measure the overflow before grouping: groupSVGElements re-parents the
  // objects and changes their left/top into the group's local plane.
  const viewport = vectorViewport(
    parsed.options,
    prepared.preserveAspectRatio,
    prepared.x,
    prepared.y,
  );
  const needsViewportClip = !!viewport && contentOverflowsViewport(objects, viewport);
  if (countObjects(objects) + (needsViewportClip ? 1 : 0) > MAX_CANVAS_OBJECTS) {
    throw wrap("svg-complex", fileName, `SVG "${fileName}" contains too many shapes.`);
  }

  let group: fabric.Group;
  try {
    const grouped = fabric.util.groupSVGElements(objects, parsed.options);
    group = grouped instanceof FABRIC_GROUP ? grouped : new FABRIC_GROUP([grouped], parsed.options);
    group.set({
      snapAngle: OBJECT_DEFAULTS.snapAngle,
      snapThreshold: OBJECT_DEFAULTS.snapThreshold,
    });
    group.setCoords();
    if (viewport && needsViewportClip) clipVectorToViewport(group, viewport);
    // The saved product contains the outer group, its children and any
    // viewport clip. Validate the real serialized tree instead of trying to
    // predict those wrapper objects with a separate count.
    const serializedError = fabricObjectValidationError(group.toObject());
    if (serializedError) {
      group.dispose();
      throw wrap(
        "svg-complex",
        fileName,
        `SVG "${fileName}" cannot be saved within the label limit: ${serializedError}`,
      );
    }
  } catch (error) {
    if (error instanceof SvgVectorImportError) throw error;
    throw wrap("svg-decode", fileName, `Could not build shapes from SVG file "${fileName}": ${errorDetail(error)}`, error);
  }
  return {
    object: group,
    frame: vectorFrame(
      parsed.options,
      prepared.preserveAspectRatio,
      group,
      prepared.x,
      prepared.y,
    ),
    source: prepared.svg,
  };
};

/** Read and convert one local SVG file without touching the live document. */
export const loadSvgVectorFile = async (file: File): Promise<LoadedVector> => {
  if (!isSvgFile(file)) {
    throw wrap("svg-decode", file.name, `"${file.name}" is not an SVG file.`);
  }
  try {
    assertFileSize(file, MAX_IMAGE_FILE_BYTES, "SVG");
  } catch (error) {
    throw wrap("svg-too-large", file.name, `SVG "${file.name}" is too large.`, error);
  }

  let source: string;
  try {
    source = await file.text();
  } catch (error) {
    throw wrap("svg-decode", file.name, `Could not read SVG file "${file.name}": ${errorDetail(error)}`, error);
  }
  return loadSvgVector(source, file.name);
};
