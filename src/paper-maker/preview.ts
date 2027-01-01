import { bodyPixels, unfoldedSize, type CableStock } from "../utils/preprint";

export interface PreviewPlan {
  px: number;
  py: number;
  widthMm: number;
  heightMm: number;
  cable?: CableStock;
  showPage: boolean;
}

/** Fit the measured body and the reserved feed area with a *single* scale.
 * An unfolded PNG is clipped only for the body view, never rewritten. */
export function previewSize(plan: PreviewPlan, zoom: string, availableWidth: number, availableHeight: number) {
  const { px, py, widthMm: w, heightMm: h, cable, showPage } = plan;
  const body = bodyPixels(px, py, w, h, cable);
  const full = cable ? unfoldedSize(w, h, cable.tailSide, cable.tailMm) : null;
  const bodyHeight = cable ? body.width * h / w : body.height;
  const width = full && showPage ? body.width * full.width / w : body.width;
  const height = full && showPage ? bodyHeight * full.height / h : bodyHeight;
  const scale = zoom === "fit"
    ? Math.max(0, Math.min((availableWidth - 68) / width, (availableHeight - 68) / height, 2))
    : Number.parseInt(zoom, 10) / 100;
  return {
    width: width * scale, height: height * scale,
    bodyWidth: body.width * scale, bodyHeight: bodyHeight * scale,
    imageWidth: px * scale, imageHeight: py * bodyHeight / body.height * scale,
  };
}
