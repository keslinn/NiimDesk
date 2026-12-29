import type { CustomCanvas } from "./custom_canvas";

// The approved A profile. Distances are CSS pixels, independent of paper zoom.
const RANGE = 6;
const STRENGTH = 0.10;
const SOFTNESS = 0.64;
const STEPS = 16;

function alpha(t: number) {
  const smooth = 1 - t * t * (3 - 2 * t);
  const diffuse = (1 - t) ** 2.75;
  return STRENGTH * (smooth + (diffuse - smooth) * (2 * SOFTNESS - 1));
}

// Each nested stroke adds only the opacity missing from the wider strokes.
const bands = Array.from({ length: STEPS }, (_, i) => {
  const step = STEPS - i;
  const outer = alpha(step / STEPS);
  return {
    width: 2 * RANGE * step / STEPS,
    opacity: ((alpha((step - 1) / STEPS) - outer) / (1 - outer)).toFixed(6),
  };
});

function outline(canvas: CustomCanvas) {
  const { left, top } = canvas.getLabelCrop();
  const zoom = canvas.getVirtualZoom();
  let parts = "";
  const rect = (x: number, y: number, w: number, h: number, r = 0) => {
    if (w <= 0 || h <= 0) return;
    // Canvas roundRect scales both axes together. SVG clamps them separately.
    const radius = Math.min(r, w / 2, h / 2);
    parts += `<rect x="${(left + x) * zoom}" y="${(top + y) * zoom}"` +
      ` width="${w * zoom}" height="${h * zoom}" rx="${radius * zoom}"/>`;
  };
  // Only numeric geometry from the stock painter, including rounded folds
  // and the grey tail. No object content or user strings enter the image.
  canvas.drawLabelPaper({
    fillStyle: "", beginPath() {}, fill() {},
    rect, roundRect: rect,
    arc(x, y, r) {
      parts += `<circle cx="${(left + x) * zoom}" cy="${(top + y) * zoom}" r="${r * zoom}"/>`;
    },
  });
  return parts;
}

/** Keep the shadow below both Fabric canvases, out of layout, hit testing and export. */
export function attachPaperShadow(canvas: CustomCanvas) {
  const style = canvas.wrapperEl.style;
  const previous = style.backgroundImage;
  let last = "";
  const sync = () => {
    const parts = outline(canvas);
    if (parts === last) return;
    last = parts;
    const svg = '<svg xmlns="http://www.w3.org/2000/svg" width="100%" height="100%"' +
      ' fill="none" stroke="#1b2431" stroke-linejoin="round">' +
      bands.map(({ width, opacity }) =>
        `<g stroke-width="${width}" opacity="${opacity}">${parts}</g>`).join("") +
      "</svg>";
    style.backgroundImage = `url("data:image/svg+xml,${encodeURIComponent(svg)}")`;
  };
  sync();
  const unsubscribe = canvas.on("after:render", ({ ctx }) => {
    if (ctx === canvas.contextContainer) sync();
  });
  return () => {
    unsubscribe();
    style.backgroundImage = previous;
  };
}
