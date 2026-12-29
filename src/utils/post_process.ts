/**
 * Print-raster post-processing.
 *
 * The plain threshold is shared because LabelDesk's original and NiimBlue's
 * implementations produce identical pixels. The remaining entries are:
 *
 * - atkinson: NiimBlue's float error, strength and serpentine
 *   scan. The same options drive floyd_steinberg, jjn and stucki below.
 * - bayer (adjustable Bayer 8×8): 8x8 matrix used as a threshold offset, so
 *   the dialog threshold changes the output.
 * - bayer2/bayer4/bayer8: NiimBlue's fixed matrices, independent of the dialog
 *   threshold.
 * - screentone: NiimBlue's black-and-white screen. The dialog uses its own
 *   starting values (threshold 140, dot size 5, angle 45, contrast 60), while
 *   the function arguments keep NiimBlue's algorithm defaults.
 * - grayscale: NiimBlue's continuous grayscale conversion. The dialog uses its
 *   own starting values (contrast 60, brightness 128), while the function
 *   arguments keep NiimBlue's algorithm defaults (64, 128).
 * - thresholdRedBlack: NiimBlue's red-first two-threshold split for tasks that
 *   actually advertise a double-color page. The dark threshold is the shared
 *   threshold control; the red threshold defaults to 100.
 */

export const copyImageData = (iData: ImageData): ImageData => {
  return new ImageData(new Uint8ClampedArray(iData.data), iData.width, iData.height);
};

export type DitherOptions = {
  /** Binary threshold. 0→white, 128→standard, 255→black */
  threshold?: number;
  /** Diffusion strength. 0→none, 1→standard, >1→stronger */
  strength?: number;
  /** Serpentine (bidirectional) scanning */
  serpentine?: boolean;
};

export type DitherFn = (
  image: ImageData,
  options?: DitherOptions,
  /** Pixels already finalized locally: keep their value and do not diffuse error to or from them. */
  protectedMask?: Uint8Array,
) => ImageData;

export const rgbToGray = (r: number, g: number, b: number): number => r * 0.299 + g * 0.587 + b * 0.114;

/**
 * Change the image to blank and white using a simple threshold
 *
 * The LabelDesk original and NiimBlue's implementation use the same
 * luminance formula and comparison, so this is the single shared version.
 *
 * @param  {object}   image         The imageData of a Canvas 2d context
 * @param  {number}   threshold     Threshold value (0-255)
 * @return {object}                 The resulting imageData
 *
 */
export const threshold = (image: ImageData, threshold: number): ImageData => {
  for (let i = 0; i < image.data.length; i += 4) {
    const luminance = image.data[i] * 0.299 + image.data[i + 1] * 0.587 + image.data[i + 2] * 0.114;
    const value = luminance < threshold ? 0 : 255;
    image.data.fill(value, i, i + 3);
  }

  return image;
};

/**
 * Change the image to black, red and white using two simple thresholds.
 *
 * Ported from NiimBlue's `thresholdRedBlack` so the red/black preview and the
 * delivered page keep its exact decision order:
 *
 * 1. A pixel is red when both red-minus-green and red-minus-blue exceed the
 *    red threshold. This check runs first, so a dark red stays red instead of
 *    becoming black.
 * 2. Otherwise a pixel whose luminance is below the dark threshold is black.
 * 3. Every remaining pixel is white.
 *
 * The printer's double-color encoding expects the exact `0xff0000` red; any
 * other value is sent to the black plane by the SDK encoder.
 *
 * @param image          The imageData of a Canvas 2d context
 * @param darkThreshold  Black/white luminance threshold (1-255)
 * @param redThreshold   Red separation threshold (1-255); 100 is the default
 * @return               The resulting imageData
 */
export const thresholdRedBlack = (
  image: ImageData,
  darkThreshold: number,
  redThreshold: number = 100,
): ImageData => {
  const { data } = image;

  for (let i = 0; i < data.length; i += 4) {
    const r = data[i];
    const g = data[i + 1];
    const b = data[i + 2];

    if (r - g > redThreshold && r - b > redThreshold) {
      // red
      data[i] = 255;
      data[i + 1] = 0;
      data[i + 2] = 0;
    } else if (rgbToGray(r, g, b) < darkThreshold) {
      // black
      data[i] = 0;
      data[i + 1] = 0;
      data[i + 2] = 0;
    } else {
      // white
      data[i] = 255;
      data[i + 1] = 255;
      data[i + 2] = 255;
    }
  }

  return image;
};

/**
 * Convert the image to grayscale with adjustable contrast and brightness.
 *
 * Ported from NiimBlue so the pre-press levels and their adjustments match
 * exactly. The function defaults are NiimBlue's algorithm defaults; the print
 * dialog starts from the PrintPreview values instead (contrast 60, brightness
 * 128) and passes them explicitly.
 *
 * The result is a continuous 8-bit gray page, not a 1-bit raster. Whether it
 * reaches the printer as 16 grayscale levels or is encoded through the
 * single-color task depends on the actual print task capability.
 *
 * @param image      The imageData of a Canvas 2d context
 * @param contrast   0-127; 64 leaves the contrast unchanged
 * @param brightness 0-255; 128 leaves the brightness unchanged
 */
export const grayscale = (
  image: ImageData,
  contrast: number = 64,
  brightness: number = 128,
): ImageData => {
  const { data } = image;
  const factor = contrast / 64;
  const offset = brightness - 128;

  for (let i = 0; i < data.length; i += 4) {
    const gray = rgbToGray(data[i], data[i + 1], data[i + 2]);
    const value = Math.max(0, Math.min(255, (gray - 128) * factor + 128 + offset));

    data[i] = value;
    data[i + 1] = value;
    data[i + 2] = value;
  }

  return image;
};

/**
 * Create an error-diffusion dithering function from a 2D weight grid.
 *
 * Ported from NiimBlue so the adjustable modes keep its exact output:
 * floating-point error, an unclamped accumulation buffer and an optional
 * serpentine scan.
 *
 * - `normalize`: normalize kernel weights to sum to 1 so total error is
 *   conserved.  Default true.  Set false for kernels that intentionally
 *   discard part of the error.
 */
export const createDiffuser = (
  denom: number,
  grid: number[][],
  opts?: { normalize?: boolean },
): DitherFn => {
  const normalize = opts?.normalize ?? true;

  if (!grid.length || !grid[0].length) {
    throw new Error("createDiffuser: grid must have at least one row and one column");
  }

  if (denom <= 0) {
    throw new Error("createDiffuser: denom must be > 0");
  }

  // build diffusion entries

  const rows = grid.length;
  const cols = grid[0].length;
  const originCol = Math.floor(cols / 2);

  const entries: Array<[number, number, number]> = [];

  for (let r = 0; r < rows; r++) {
    for (let c = 0; c < cols; c++) {
      if (r === 0 && c === originCol) continue;
      const w = grid[r][c];
      if (w === 0) continue;
      entries.push([c - originCol, r, w / denom]);
    }
  }

  // normalize (skip for kernels that intentionally discard error)

  const sum = entries.reduce((acc, [, , wf]) => acc + wf, 0);

  const kernel: Array<[number, number, number]> =
    normalize && sum !== 0
      ? entries.map(([dx, dy, wf]) => [dx, dy, wf / sum])
      : entries;

  const reversedKernel = kernel.map(([dx, dy, wf]) => [-dx, dy, wf] as [number, number, number]);

  // return dither function

  return (image, options = {}, protectedMask) => {
    const { threshold = 128, strength = 1, serpentine = true } = options;

    const { data: src, width, height } = image;

    const buffer = new Float32Array(width * height);

    // RGB -> gray
    for (let p = 0, i = 0; i < src.length; p++, i += 4) {
      buffer[p] = rgbToGray(src[i], src[i + 1], src[i + 2]);
    }

    const diffusionStrength = Math.max(0, strength);

    for (let y = 0; y < height; y++) {
      const reverse = serpentine && (y & 1);

      const start = reverse ? width - 1 : 0;
      const end = reverse ? -1 : width;
      const step = reverse ? -1 : 1;

      const active = reverse ? reversedKernel : kernel;

      for (let x = start; x !== end; x += step) {
        const index = y * width + x;
        if (protectedMask?.[index]) continue;

        const old = buffer[index];

        // quantisation
        const value = old < threshold ? 0 : 255;

        // error
        const error = old - value;

        const offset = index * 4;

        src[offset] = value;
        src[offset + 1] = value;
        src[offset + 2] = value;

        // diffuse
        if (diffusionStrength > 0 && error !== 0) {
          for (const [dx, dy, wf] of active) {
            const nx = x + dx;
            const ny = y + dy;

            if (nx >= 0 && nx < width && ny >= 0 && ny < height) {
              buffer[ny * width + nx] += error * (wf * diffusionStrength);
            }
          }
        }
      }
    }

    return image;
  };
};

// Atkinson: 6 neighbours at 1/8 each.  Only 6/8 of the error is diffused
// (the remaining 2/8 is discarded), producing the characteristic bright,
// high-contrast Macintosh look.  normalize=false preserves this ratio.
export const atkinson = createDiffuser(
  8,
  [
    [0, 0, 0, 1, 1],
    [0, 1, 1, 1, 0],
    [0, 0, 1, 0, 0],
  ],
  { normalize: false },
);

/** Floyd–Steinberg (4 neighbours) */
export const floydSteinberg = createDiffuser(16, [
  [0, 0, 7],
  [3, 5, 1],
]);

/** Jarvis–Judice–Ninke (12 neighbours) */
export const jarvisJudiceNinke = createDiffuser(48, [
  [0, 0, 0, 7, 5],
  [3, 5, 7, 5, 3],
  [1, 3, 5, 3, 1],
]);

/** Stucki (12 neighbours) */
export const stucki = createDiffuser(42, [
  [0, 0, 0, 8, 4],
  [2, 4, 8, 4, 2],
  [1, 2, 4, 2, 1],
]);

const BAYER_MATRICES = {
  2: [
    [0, 2],
    [3, 1],
  ],
  4: [
    [0, 8, 2, 10],
    [12, 4, 14, 6],
    [3, 11, 1, 9],
    [15, 7, 13, 5],
  ],
  8: [
    [0, 48, 12, 60, 3, 51, 15, 63],
    [32, 16, 44, 28, 35, 19, 47, 31],
    [8, 56, 4, 52, 11, 59, 7, 55],
    [40, 24, 36, 20, 43, 27, 39, 23],
    [2, 50, 14, 62, 1, 49, 13, 61],
    [34, 18, 46, 30, 33, 17, 45, 29],
    [10, 58, 6, 54, 9, 57, 5, 53],
    [42, 26, 38, 22, 41, 25, 37, 21],
  ],
};

/** Resolve an integer page coordinate to its non-negative matrix phase. */
const patternPhase = (value: number, period: number): number =>
  ((Math.floor(value) % period) + period) % period;

/**
 * Bayer ordered dithering with NiimBlue's fixed matrices.
 *
 * The external threshold is intentionally not part of this function: the
 * matrix supplies the comparison level, so Bayer 2/4/8 produce the same
 * pattern regardless of the dialog threshold.
 *
 * @param image       The imageData of a Canvas 2d context
 * @param patternSize Bayer matrix size (2, 4 or 8)
 * @param originX     Page x of the image's first pixel, so a cropped reference
 *                    keeps the ordered matrix anchored to the delivered page
 * @param originY     Page y of the image's first pixel
 */
export const bayer = (
  image: ImageData,
  patternSize: 2 | 4 | 8 = 4,
  originX: number = 0,
  originY: number = 0,
): ImageData => {
  const matrix = BAYER_MATRICES[patternSize];
  const scale = patternSize * patternSize;
  const { width, height, data } = image;

  for (let y = 0; y < height; y++) {
    const matrixRow = matrix[patternPhase(y + originY, patternSize)];
    for (let x = 0; x < width; x++) {
      const i = (y * width + x) * 4;
      const gray = rgbToGray(data[i], data[i + 1], data[i + 2]);
      const threshold = ((matrixRow[patternPhase(x + originX, patternSize)] + 0.5) / scale) * 255;
      const value = gray > threshold ? 255 : 0;

      data[i] = value;
      data[i + 1] = value;
      data[i + 2] = value;
    }
  }

  return image;
};

/**
 * Adjustable Bayer 8 ordered dithering (dialog mode "bayer").
 *
 * The 8x8 matrix is used as a threshold offset (threshold - matrix / 2), so
 * the dialog threshold changes the output. NiimBlue's fixed-matrix Bayer
 * above uses its own comparison level and ignores that threshold.
 *
 * @param  {object}   image         The imageData of a Canvas 2d context
 * @param  {number}   threshold     Threshold value (0-255)
 * @param  {number}   originX       Page x of the image's first pixel
 * @param  {number}   originY       Page y of the image's first pixel
 * @return {object}                 The resulting imageData
 *
 */
export const adjustableBayer = (
  image: ImageData,
  threshold: number,
  originX: number = 0,
  originY: number = 0,
): ImageData => {
  const src = image.data;
  const width = image.width;

  // Pre-calculated 8x8 Bayer matrix (normalized to 0-255)
  const bayerMatrix = [
    [0, 191, 48, 239, 12, 203, 60, 251],
    [128, 64, 176, 112, 140, 76, 188, 124],
    [32, 223, 16, 207, 44, 235, 28, 219],
    [160, 96, 144, 80, 172, 108, 156, 92],
    [8, 199, 56, 247, 4, 195, 52, 243],
    [136, 72, 184, 120, 132, 68, 180, 116],
    [40, 231, 24, 215, 36, 227, 20, 211],
    [168, 104, 152, 88, 164, 100, 148, 84]
  ];

  for (let i = 0; i < src.length; i += 4) {
    const x = (i / 4) % width;
    const y = Math.floor((i / 4) / width);

    const gray = src[i] * 0.299 + src[i + 1] * 0.587 + src[i + 2] * 0.114;
    const bayerValue = bayerMatrix[patternPhase(y + originY, 8)][patternPhase(x + originX, 8)];
    const value = gray < threshold - bayerValue / 2 ? 0 : 255;

    src[i] = src[i + 1] = src[i + 2] = value;
  }

  return image;
};

/**
 * Convert an image to a black-and-white screentone.
 *
 * Ported from NiimBlue so the screen pattern and its adjustments match
 * exactly. These argument defaults are the algorithm defaults and are used
 * only when a caller omits an argument; the print dialog starts from the
 * NiimBlue PrintPreview values instead (threshold 140, dot size 5, angle 45
 * and contrast 60), matching DEFAULT_PRINT_OPTIONS.
 *
 * @param image     The imageData of a Canvas 2d context
 * @param threshold Binary threshold (0-255)
 * @param dotSize   Screen cell size in pixels (>= 1)
 * @param angle     Screen angle in degrees
 * @param contrast  Screen contrast (0-127); higher gives bolder blacks
 * @param originX   Page x of the image's first pixel, so a cropped reference
 *                  keeps the screen anchored to the delivered page
 * @param originY   Page y of the image's first pixel
 */
export const screentone = (
  image: ImageData,
  threshold: number = 128,
  dotSize: number = 6,
  angle: number = 45,
  contrast: number = 90,
  originX: number = 0,
  originY: number = 0,
): ImageData => {
  const { width, height, data } = image;

  if (!Number.isFinite(dotSize) || dotSize < 1) {
    throw new Error("screentone: dotSize must be >= 1");
  }

  contrast = Math.max(0, Math.min(127, contrast));

  const source = new Uint8ClampedArray(data);
  const half = dotSize / 2;
  const radians = (angle * Math.PI) / 180;
  const cos = Math.cos(radians);
  const sin = Math.sin(radians);
  const blackThreshold = 128 - contrast;
  const whiteThreshold = 128 + contrast;

  for (let y = 0; y < height; y++) {
    for (let x = 0; x < width; x++) {
      const i = (y * width + x) * 4;
      const gray = rgbToGray(source[i], source[i + 1], source[i + 2]);

      let value: number;

      // Aggressive solid black for bolder edges
      if (gray < blackThreshold + 15) {
        value = 0;
      } else if (gray >= whiteThreshold) {
        value = 255;
      } else {
        const adjusted = Math.max(0, Math.min(255, gray - threshold + 128));
        const tone = (adjusted - blackThreshold) / (whiteThreshold - blackThreshold || 1);
        const radius = half * Math.sqrt(1 - tone);

        // Translate to page coordinates before rotating: a crop window that
        // starts at a non-zero page origin must see the same screen cell as
        // the full-page render it is compared with.
        const u = (x + originX) * cos + (y + originY) * sin;
        const v = -(x + originX) * sin + (y + originY) * cos;
        const dx = (((u % dotSize) + dotSize) % dotSize) - half;
        const dy = (((v % dotSize) + dotSize) % dotSize) - half;

        value = dx * dx + dy * dy <= radius * radius ? 0 : 255;
      }

      data[i] = value;
      data[i + 1] = value;
      data[i + 2] = value;
    }
  }

  return image;
};

/**
 * Invert image
 *
 * NiimBlue's pre-press inversion expects the post-processed raster to already
 * be black and white: a pure black pixel becomes white and every other pixel
 * becomes black. It is a separate step from the editor's Invert image filter.
 *
 * @param  {object}   image         The imageData of a Canvas 2d context
 * @return {object}                 The resulting imageData
 *
 */
export const invert = (image: ImageData): ImageData => {
  for (let i = 0; i < image.data.length; i += 4) {
    const black = (image.data[i] + image.data[i + 1] + image.data[i + 2]) === 0;
    image.data.fill(black ? 255 : 0, i, i + 3);
  }

  return image;
};

/**
 * Mirror the original page horizontally, vertically in a quarter-turned view.
 *
 * Ported from NiimBlue so the pre-press mirror keeps its exact pixel mapping:
 * the left and right pixels of every row are exchanged in place, including
 * a lone centre column when the width is odd.
 *
 * @param  {object}   image         The imageData of a Canvas 2d context
 * @return {object}                 The resulting imageData
 *
 */
export const mirror = (image: ImageData, vertical = false): ImageData => {
  const { width, height, data } = image;
  if (vertical) {
    const stride = width * 4;
    const row = new Uint8ClampedArray(stride);
    for (let y = 0; y < Math.floor(height / 2); y++) {
      const top = y * stride;
      const bottom = (height - 1 - y) * stride;
      row.set(data.subarray(top, top + stride));
      data.copyWithin(top, bottom, bottom + stride);
      data.set(row, bottom);
    }
    return image;
  }
  for (let y = 0; y < height; y++) {
    for (let x = 0; x < Math.floor(width / 2); x++) {
      const oppositeX = width - 1 - x;
      const left = (y * width + x) * 4;
      const right = (y * width + oppositeX) * 4;
      for (let c = 0; c < 4; c++) {
        const temp = data[left + c];
        data[left + c] = data[right + c];
        data[right + c] = temp;
      }
    }
  }
  return image;
};
