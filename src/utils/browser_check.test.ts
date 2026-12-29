// @vitest-environment happy-dom
import { afterEach, describe, expect, it, vi } from "vitest";
import { detectCanvasRead } from "$/utils/browser_check";

const CHECK_SIZE = 32;
const CHECK_COLOR = [0, 127, 255, 255];

const expectedPixels = () => {
  const data = new Uint8ClampedArray(CHECK_SIZE * CHECK_SIZE * 4);
  for (let index = 0; index < data.length; index += 1) {
    data[index] = CHECK_COLOR[index % 4];
  }
  return data;
};

const mockRead = (data: Uint8ClampedArray) => {
  const getImageData = vi.fn(() => ({ data }));
  vi.spyOn(HTMLCanvasElement.prototype, "getContext").mockReturnValue({
    fillStyle: "",
    fillRect: vi.fn(),
    getImageData,
  } as unknown as CanvasRenderingContext2D);
  return getImageData;
};

afterEach(() => {
  vi.restoreAllMocks();
});

describe("canvas read detection", () => {
  it("reads a 32x32 test canvas once and reports normal unchanged pixels", () => {
    const getImageData = mockRead(expectedPixels());

    expect(detectCanvasRead()).toBe("ok");
    expect(getImageData).toHaveBeenCalledTimes(1);
    expect(getImageData).toHaveBeenCalledWith(0, 0, CHECK_SIZE, CHECK_SIZE);
  });

  it("reports changed pixels from an anti-fingerprinting style alteration", () => {
    const data = expectedPixels();
    data[0] = 1;
    mockRead(data);

    expect(detectCanvasRead()).toBe("modified");
  });

  it("reports a blocked read when the context is missing", () => {
    vi.spyOn(HTMLCanvasElement.prototype, "getContext").mockReturnValue(null);

    expect(detectCanvasRead()).toBe("blocked");
  });

  it("reports a blocked read when getImageData throws", () => {
    vi.spyOn(HTMLCanvasElement.prototype, "getContext").mockReturnValue({
      fillStyle: "",
      fillRect: vi.fn(),
      getImageData: () => {
        throw new DOMException("Reading is not allowed", "SecurityError");
      },
    } as unknown as CanvasRenderingContext2D);

    expect(detectCanvasRead()).toBe("blocked");
  });

  it("reports a blocked read when the returned buffer is not a full image", () => {
    mockRead(new Uint8ClampedArray(4));

    expect(detectCanvasRead()).toBe("blocked");
  });
});
