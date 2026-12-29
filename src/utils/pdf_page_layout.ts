/**
 * Placement for multi-page PDF rasters inside one label. Every page keeps its
 * own aspect ratio and stays inside the usable paper area with an outer margin
 * and gaps between cells. Pages are placed in row-major source order as
 * separate layers; a single page keeps the original natural size at (0, 0).
 */
export type PdfPageRasterSize = { width: number; height: number };
export type PdfPagePlacement = {
  left: number;
  top: number;
  scaleX: number;
  scaleY: number;
};

const PDF_PAGE_MARGIN_RATIO = 0.04;
const PDF_PAGE_GAP_RATIO = 0.02;

type GridCandidate = {
  columns: number;
  rows: number;
  cellWidth: number;
  cellHeight: number;
  scales: number[];
  minimumScale: number;
  totalScale: number;
};

export const layoutPdfPagesInLabel = (
  pages: readonly PdfPageRasterSize[],
  labelWidth: number,
  labelHeight: number,
): PdfPagePlacement[] => {
  if (pages.length === 0) return [];
  if (pages.length === 1) {
    return [{ left: 0, top: 0, scaleX: 1, scaleY: 1 }];
  }
  const width = Math.max(1, Number.isFinite(labelWidth) ? labelWidth : 1);
  const height = Math.max(1, Number.isFinite(labelHeight) ? labelHeight : 1);
  const shortSide = Math.min(width, height);
  const margin = Math.min(
    Math.max(0.5, shortSide * PDF_PAGE_MARGIN_RATIO),
    Math.max(0, (shortSide - 1) / 2),
  );
  const gap = Math.max(0.5, shortSide * PDF_PAGE_GAP_RATIO);
  const availableWidth = Math.max(1, width - margin * 2);
  const availableHeight = Math.max(1, height - margin * 2);
  const count = pages.length;

  let best: GridCandidate | undefined;
  for (let columns = 1; columns <= count; columns++) {
    const rows = Math.ceil(count / columns);
    const cellWidth = (availableWidth - gap * (columns - 1)) / columns;
    const cellHeight = (availableHeight - gap * (rows - 1)) / rows;
    if (!(cellWidth > 0) || !(cellHeight > 0)) continue;
    const scales = pages.map(page => {
      const pageWidth = Math.max(Number.isFinite(page.width) ? page.width : 0, 1e-6);
      const pageHeight = Math.max(Number.isFinite(page.height) ? page.height : 0, 1e-6);
      return Math.min(1, cellWidth / pageWidth, cellHeight / pageHeight);
    });
    const minimumScale = Math.min(...scales);
    const totalScale = scales.reduce((sum, scale) => sum + scale, 0);
    const candidate: GridCandidate = {
      columns,
      rows,
      cellWidth,
      cellHeight,
      scales,
      minimumScale,
      totalScale,
    };
    if (
      !best ||
      candidate.minimumScale > best.minimumScale + 1e-9 ||
      (Math.abs(candidate.minimumScale - best.minimumScale) <= 1e-9 &&
        candidate.totalScale > best.totalScale + 1e-9) ||
      (Math.abs(candidate.minimumScale - best.minimumScale) <= 1e-9 &&
        Math.abs(candidate.totalScale - best.totalScale) <= 1e-9 &&
        candidate.rows < best.rows)
    ) {
      best = candidate;
    }
  }

  if (!best) {
    return pages.map(() => ({ left: 0, top: 0, scaleX: 1, scaleY: 1 }));
  }

  return pages.map((page, index) => {
    const column = index % best.columns;
    const row = Math.floor(index / best.columns);
    const scale = best.scales[index];
    const scaledWidth = Math.max(0, Number.isFinite(page.width) ? page.width : 0) * scale;
    const scaledHeight = Math.max(0, Number.isFinite(page.height) ? page.height : 0) * scale;
    const cellLeft = margin + column * (best.cellWidth + gap);
    const cellTop = margin + row * (best.cellHeight + gap);
    return {
      left: cellLeft + (best.cellWidth - scaledWidth) / 2,
      top: cellTop + (best.cellHeight - scaledHeight) / 2,
      scaleX: scale,
      scaleY: scale,
    };
  });
};
