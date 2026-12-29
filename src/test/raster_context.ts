/**
 * Test-only 2D canvas context with a real alpha buffer and affine glyph rasterisation.
 * It lets happy-dom tests exercise production glyph drawing, transforms, opacity,
 * pre-press threshold and pixel inspection end to end.
 */
type Matrix = [number, number, number, number, number, number];

const identity = (): Matrix => [1, 0, 0, 1, 0, 0];

/** Canvas transform multiply for the [a,b,c,d,e,f] column convention. */
function multiply(first: Matrix, second: Matrix): Matrix {
  const [a, b, c, d, e, f] = first;
  const [a2, b2, c2, d2, e2, f2] = second;
  return [
    a * a2 + c * b2,
    b * a2 + d * b2,
    a * c2 + c * d2,
    b * c2 + d * d2,
    a * e2 + c * f2 + e,
    b * e2 + d * f2 + f,
  ];
}

/**
 * Minimal 2D context with a real alpha buffer and affine glyph rasterisation.
 * It lets happy-dom tests exercise the production glyph drawing, transforms,
 * opacity, pre-press threshold and pixel inspection end to end instead of
 * returning a blank canvas.
 */
class RasterContext {
  readonly canvas: HTMLCanvasElement;
  matrix: Matrix = identity();
  font = "10px sans-serif";
  textBaseline = "alphabetic";
  fillStyle = "#000000";
  strokeStyle = "#000000";
  globalAlpha = 1;
  globalCompositeOperation = "source-over";
  lineWidth = 1;
  private stack: Array<{
    matrix: Matrix; font: string; textBaseline: string; fillStyle: string;
    strokeStyle: string; globalAlpha: number; globalCompositeOperation: string; lineWidth: number;
  }> = [];
  private buffer = new Uint8ClampedArray(0);
  private bufferWidth = 0;
  private bufferHeight = 0;
  private stored: { data: Uint8ClampedArray; width: number; height: number } | undefined;

  constructor(canvas: HTMLCanvasElement) {
    this.canvas = canvas;
  }

  private ensureBuffer() {
    const width = Math.max(0, Math.trunc(Number(this.canvas.width) || 0));
    const height = Math.max(0, Math.trunc(Number(this.canvas.height) || 0));
    if (width === this.bufferWidth && height === this.bufferHeight) return;
    this.bufferWidth = width;
    this.bufferHeight = height;
    this.buffer = new Uint8ClampedArray(width * height * 4);
    this.stored = undefined;
  }

  save() {
    this.stack.push({
      matrix: [...this.matrix] as Matrix,
      font: this.font,
      textBaseline: this.textBaseline,
      fillStyle: this.fillStyle,
      strokeStyle: this.strokeStyle,
      globalAlpha: this.globalAlpha,
      globalCompositeOperation: this.globalCompositeOperation,
      lineWidth: this.lineWidth,
    });
  }

  restore() {
    const state = this.stack.pop();
    if (!state) return;
    this.matrix = state.matrix;
    this.font = state.font;
    this.textBaseline = state.textBaseline;
    this.fillStyle = state.fillStyle;
    this.strokeStyle = state.strokeStyle;
    this.globalAlpha = state.globalAlpha;
    this.globalCompositeOperation = state.globalCompositeOperation;
    this.lineWidth = state.lineWidth;
  }

  setTransform(a: number, b: number, c: number, d: number, e: number, f: number) {
    this.matrix = [a, b, c, d, e, f];
  }

  transform(a: number, b: number, c: number, d: number, e: number, f: number) {
    this.matrix = multiply(this.matrix, [a, b, c, d, e, f]);
  }

  translate(x: number, y: number) {
    this.transform(1, 0, 0, 1, x, y);
  }

  scale(x: number, y: number) {
    this.transform(x, 0, 0, y, 0, 0);
  }

  rotate(angle: number) {
    const cos = Math.cos(angle);
    const sin = Math.sin(angle);
    this.transform(cos, sin, -sin, cos, 0, 0);
  }

  clearRect() {
    this.ensureBuffer();
    this.buffer.fill(0);
    this.stored = undefined;
  }

  fillRect() {}
  strokeRect() {}
  beginPath() {}
  moveTo() {}
  lineTo() {}
  closePath() {}
  fill() {}
  stroke() {}
  clip() {}
  setLineDash() {}
  drawImage() {}
  createPattern() { return null; }

  measureText(text: string) {
    const width = [...text].length * 8;
    return {
      width,
      actualBoundingBoxAscent: 9,
      actualBoundingBoxDescent: 1,
      fontBoundingBoxAscent: 10,
      fontBoundingBoxDescent: 2,
    };
  }

  fillText(text: string, x: number, y: number) {
    const match = /(\d+(?:\.\d+)?)px/.exec(this.font);
    const size = match ? Number(match[1]) : 12;
    let top: number;
    let bottom: number;
    if (this.textBaseline === "top") {
      top = y + size * 0.15;
      bottom = y + size * 0.85;
    } else if (this.textBaseline === "bottom") {
      top = y - size * 0.85;
      bottom = y - size * 0.15;
    } else if (this.textBaseline === "middle") {
      top = y - size * 0.35;
      bottom = y + size * 0.35;
    } else {
      top = y - size * 0.75;
      bottom = y + size * 0.15;
    }
    const alpha = Math.max(0, Math.min(255, Math.round(255 * this.globalAlpha)));
    if (!alpha) return;
    let cursor = x;
    for (const character of text) {
      const advance = this.measureText(character).width;
      if (!/\s/.test(character)) {
        this.paintRect(cursor + 1, top, cursor + Math.max(1, advance - 1), bottom, alpha);
      }
      cursor += advance;
    }
  }

  private paintRect(left: number, top: number, right: number, bottom: number, alpha: number) {
    const [a, b, c, d, e, f] = this.matrix;
    const determinant = a * d - b * c;
    if (!determinant) return;
    this.ensureBuffer();
    const corners = [
      [left, top], [right, top], [left, bottom], [right, bottom],
    ].map(([x, y]) => [a * x + c * y + e, b * x + d * y + f]);
    const minX = Math.max(0, Math.floor(Math.min(...corners.map(point => point[0]))));
    const maxX = Math.min(this.bufferWidth - 1, Math.ceil(Math.max(...corners.map(point => point[0]))));
    const minY = Math.max(0, Math.floor(Math.min(...corners.map(point => point[1]))));
    const maxY = Math.min(this.bufferHeight - 1, Math.ceil(Math.max(...corners.map(point => point[1]))));
    for (let py = minY; py <= maxY; py++) {
      for (let px = minX; px <= maxX; px++) {
        const cx = px + 0.5;
        const cy = py + 0.5;
        const ux = (d * (cx - e) - c * (cy - f)) / determinant;
        const uy = (-b * (cx - e) + a * (cy - f)) / determinant;
        if (ux < left || ux > right || uy < top || uy > bottom) continue;
        const index = (py * this.bufferWidth + px) * 4 + 3;
        if (this.buffer[index] < alpha) this.buffer[index] = alpha;
      }
    }
  }

  putImageData(imageData: { data: Uint8ClampedArray; width: number; height: number }) {
    this.stored = {
      data: new Uint8ClampedArray(imageData.data),
      width: imageData.width,
      height: imageData.height,
    };
  }

  getImageData(x: number, y: number, width: number, height: number) {
    if (this.stored) {
      return new ImageData(new Uint8ClampedArray(this.stored.data), this.stored.width, this.stored.height);
    }
    this.ensureBuffer();
    const data = new Uint8ClampedArray(width * height * 4);
    for (let py = 0; py < height; py++) {
      for (let px = 0; px < width; px++) {
        const sourceX = x + px;
        const sourceY = y + py;
        if (sourceX < 0 || sourceX >= this.bufferWidth || sourceY < 0 || sourceY >= this.bufferHeight) continue;
        const from = (sourceY * this.bufferWidth + sourceX) * 4;
        const to = (py * width + px) * 4;
        data[to + 3] = this.buffer[from + 3];
      }
    }
    return new ImageData(data, width, height);
  }
}

const rasterContexts = new WeakMap<HTMLCanvasElement, RasterContext>();

function contextFor(canvas: HTMLCanvasElement): CanvasRenderingContext2D {
  let context = rasterContexts.get(canvas);
  if (!context) {
    context = new RasterContext(canvas);
    rasterContexts.set(canvas, context);
  }
  return new Proxy(context, {
    get(target, property, receiver) {
      if (property in target) {
        const value = Reflect.get(target, property, receiver);
        return typeof value === "function" ? value.bind(target) : value;
      }
      return () => undefined;
    },
    set(target, property, value) {
      Reflect.set(target, property, value);
      return true;
    },
  }) as unknown as CanvasRenderingContext2D;
}

function whiteSurface(width: number, height: number) {
  const data = new Uint8ClampedArray(width * height * 4).fill(255);
  return {
    data, width, height,
    getContext: () => ({
      fillStyle: "", fillRect() {},
      getImageData: () => ({ data, width, height }),
      putImageData() {},
    }),
  };
}

function transparentSurface(width: number, height: number) {
  const data = new Uint8ClampedArray(width * height * 4);
  return {
    data, width, height,
    getContext: () => ({
      fillStyle: "", fillRect() {},
      getImageData: () => ({ data, width, height }),
      putImageData() {},
    }),
  };
}


export { RasterContext, multiply, contextFor, whiteSurface, transparentSurface };
