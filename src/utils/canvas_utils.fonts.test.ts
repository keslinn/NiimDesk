// @vitest-environment happy-dom
import { afterEach, beforeEach, expect, it, vi } from "vitest";
import { Canvas } from "fabric";
import { configureFabric } from "$/defaults";
import { TextboxExt } from "$/fabric-object/textbox-ext";
import { CanvasUtils } from "./canvas_utils";

let load: ReturnType<typeof vi.fn>;
let check: ReturnType<typeof vi.fn>;

beforeEach(() => {
  configureFabric();
  load = vi.fn(async () => []);
  check = vi.fn(() => true);
  Object.defineProperty(document, "fonts", {
    configurable: true,
    value: { load, check, add: () => {}, delete: () => {} },
  });
  vi.spyOn(HTMLCanvasElement.prototype, "getContext").mockImplementation(function (this: HTMLCanvasElement) {
    return new Proxy({
      canvas: this,
      measureText: (text: string) => ({
        width: text.length * 8,
        actualBoundingBoxAscent: 9,
        actualBoundingBoxDescent: 1,
      }),
      save: () => {},
      restore: () => {},
    }, { get: (context, key) => Reflect.get(context, key) ?? (() => {}) }) as unknown as CanvasRenderingContext2D;
  });
});

afterEach(() => {
  vi.restoreAllMocks();
  Reflect.deleteProperty(document, "fonts");
});

const canvasWith = (text: string) => {
  const canvas = new Canvas(undefined, { width: 240, height: 96, renderOnAddRemove: false });
  canvas.add(new TextboxExt(text, { fontFamily: "Noto Sans Variable", fontSize: 24 }));
  return canvas;
};

it("asks for the characters an object actually draws, including CJK text", async () => {
  const canvas = canvasWith("物料编号库存 AB-120");
  try {
    await CanvasUtils.ensureCanvasFonts(canvas);
  } finally {
    await canvas.dispose();
  }

  expect(load).toHaveBeenCalledWith('16px "Noto Sans Variable"', expect.stringContaining("物料编号库存"));
  expect(load).toHaveBeenCalledWith('bold 16px "Noto Sans Variable"', expect.stringContaining("AB-120"));
});

it("loads the faces for a row whose values are not installed yet", async () => {
  const canvas = canvasWith("{item}");
  const box = canvas.getObjects()[0] as TextboxExt;
  try {
    await CanvasUtils.ensureCanvasFonts(canvas, new Map([[box, "库温≤25℃"]]));
  } finally {
    await canvas.dispose();
  }

  expect(load).toHaveBeenCalledWith('16px "Noto Sans Variable"', expect.stringContaining("库温≤25℃"));
  expect(load).toHaveBeenCalledWith('bold 16px "Noto Sans Variable"', expect.stringContaining("库温≤25℃"));
  // Preparing the metrics never writes the row into the source object.
  expect(box.text).toBe("{item}");
});

it("reports pending text only while its unicode-range face is unavailable", async () => {
  const canvas = canvasWith("物料编号库存");
  try {
    check.mockReturnValue(false);
    expect(CanvasUtils.fontsPendingForCanvas(canvas)).toBe(true);
    check.mockReturnValue(true);
    expect(CanvasUtils.fontsPendingForCanvas(canvas)).toBe(false);
  } finally {
    await canvas.dispose();
  }
});

it("keeps working when the test DOM has no FontFaceSet", async () => {
  Reflect.deleteProperty(document, "fonts");
  const canvas = canvasWith("物料编号库存");
  try {
    await expect(CanvasUtils.ensureCanvasFonts(canvas)).resolves.toBeUndefined();
  } finally {
    await canvas.dispose();
  }
  expect(load).not.toHaveBeenCalled();
});
