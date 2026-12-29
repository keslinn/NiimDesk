import { createHash } from "node:crypto";
import { describe, expect, it } from "vitest";
import * as postProcessModule from "$/utils/post_process";
import {
  adjustableBayer, atkinson, bayer, floydSteinberg, grayscale, invert, jarvisJudiceNinke,
  mirror, screentone, stucki, threshold, thresholdRedBlack,
} from "$/utils/post_process";

/**
 * Reference images for P1-086 and P1-087.
 *
 * The same 16x12 sample (a named 16-step ramp, a shifted ramp, a checkerboard
 * and a horizontal gradient) was run through the unmodified sources at
 * niimblue/src/utils/{dither,post_process}.ts and through LabelDesk's original
 * post_process.ts. The hashes below are those reference outputs, not values
 * re-derived from the new code.
 */
const WIDTH = 16;
const HEIGHT = 12;

const sample = (seed = 0): ImageData => {
  const data = new Uint8ClampedArray(WIDTH * HEIGHT * 4);
  for (let y = 0; y < HEIGHT; y++) {
    for (let x = 0; x < WIDTH; x++) {
      let gray: number;
      if (y < 2) {
        gray = [0, 45, 128, 157, 200, 255, 32, 96, 160, 224, 64, 192, 16, 240, 80, 176][x];
      } else if (y < 4) {
        gray = (x * 17 + seed * 7) % 256;
      } else if (y < 6) {
        gray = (x + y) & 1 ? 32 : 224;
      } else {
        gray = Math.round((x / (WIDTH - 1)) * 255);
      }
      const i = (y * WIDTH + x) * 4;
      data[i] = data[i + 1] = data[i + 2] = gray;
      data[i + 3] = 255;
    }
  }
  return { data, width: WIDTH, height: HEIGHT } as unknown as ImageData;
};

const copy = (image: ImageData): ImageData => ({
  data: new Uint8ClampedArray(image.data),
  width: image.width,
  height: image.height,
} as unknown as ImageData);

const hash = (image: ImageData): string =>
  createHash("sha256").update(Buffer.from(image.data)).digest("hex");

const row = (image: ImageData, y: number): number[] =>
  Array.from({ length: WIDTH }, (_, x) => image.data[(y * WIDTH + x) * 4]);

describe("shared threshold", () => {
  it("matches the original LabelDesk and NiimBlue reference output", () => {
    expect(hash(threshold(copy(sample()), 140)))
      .toBe("7003dfc82168208e054b2fdb025ac570cb938103dcd76dd3ecf4bea255cfb8a4");
  });

  it("keeps the full 1-255 range", () => {
    expect(hash(threshold(copy(sample()), 1)))
      .toBe("ed8fe81a2552c2019454416b25b9d7f0a87b5bcde197354aca8bcc67e76bace7");
    expect(hash(threshold(copy(sample()), 255)))
      .toBe("0de01de2ca5a629c38e4d0fbf22d37cb146babd3ce6b6e37f3e45fb526fa1832");
    // Only the pure-white sample pixel survives a 255 threshold.
    expect(row(threshold(copy(sample()), 255), 0).filter(value => value === 255)).toHaveLength(1);
  });
});

describe("Red/black threshold", () => {
  /**
   * Colours that exercise the red-first decision order: pure and dark reds,
   * reds around the subtraction boundary, dark and light grays around the
   * luminance boundary, and non-red hues. The hashes below were produced by
   * running this exact fixture through the unmodified
   * `niimblue/src/utils/post_process.ts` `thresholdRedBlack` at each argument
   * pair.
   */
  const colorSample = () => {
    const colors = [
      [0, 0, 0], [255, 0, 0], [200, 60, 50], [255, 120, 120],
      [100, 0, 0], [255, 255, 255], [128, 128, 128], [139, 139, 139],
      [140, 140, 140], [255, 200, 200], [80, 140, 80], [60, 60, 255],
      [220, 40, 40], [150, 60, 60], [90, 90, 90], [250, 250, 250],
      [255, 50, 50], [128, 0, 0], [255, 100, 100], [255, 101, 101],
      [0, 255, 0], [0, 0, 255], [30, 30, 30], [225, 225, 225],
      [255, 99, 99], [255, 100, 101], [180, 80, 80], [181, 81, 81],
      [10, 10, 10], [245, 245, 245], [127, 127, 127], [128, 128, 128],
    ];
    const data = new Uint8ClampedArray(colors.length * 4);
    colors.forEach(([r, g, b], i) => data.set([r, g, b, 255], i * 4));
    return { data, width: 8, height: 4 } as unknown as ImageData;
  };
  const pixelAt = (image: ImageData, x: number, y: number): number[] => {
    const i = (y * image.width + x) * 4;
    return Array.from(image.data.slice(i, i + 4));
  };

  it("matches NiimBlue's default and custom thresholds", () => {
    expect(hash(thresholdRedBlack(colorSample(), 140, 100)))
      .toBe("25b99b4a0805dbad18a3abe9bc93ff8352711463d3caa92969c64138128aa067");
    expect(hash(thresholdRedBlack(colorSample(), 90, 40)))
      .toBe("0240d909ffc8917fcc115d4385f51cdd045558cb3859535d6050e4b1a0986c99");
    expect(hash(thresholdRedBlack(colorSample(), 1, 1)))
      .toBe("1baf759ab296b162e6685434c0da9d6fc53e212ef50cccc09113bcf5ad0b9f5a");
    expect(hash(thresholdRedBlack(colorSample(), 255, 255)))
      .toBe("955d7f760657e8229318ce604dd64a17eb5df2c8e3631f9f27a014a3c53c2ee2");
  });

  it("uses 100 as the red threshold when the caller omits it", () => {
    expect(hash(thresholdRedBlack(colorSample(), 140)))
      .toBe(hash(thresholdRedBlack(colorSample(), 140, 100)));
  });

  it("keeps red first, then black, then white, and writes the exact SDK red", () => {
    const colors = [
      [200, 60, 50], // red beats its own dark luminance
      [128, 0, 0],   // dark red is still red
      [100, 100, 100], // below the dark threshold
      [140, 140, 140], // equal to the dark threshold, so white
      [255, 120, 120], // red subtraction passes even though luminance is light
      [255, 101, 101], // r-g = 154 > 100, still red
      [255, 200, 200], // r-g = 55, not red; luminance is light
    ];
    const data = new Uint8ClampedArray(colors.length * 4);
    colors.forEach(([r, g, b], i) => data.set([r, g, b, 255], i * 4));
    const image = { data, width: colors.length, height: 1 } as unknown as ImageData;
    thresholdRedBlack(image, 140, 100);
    expect(Array.from({ length: colors.length }, (_, x) => pixelAt(image, x, 0))).toEqual([
      [255, 0, 0, 255],
      [255, 0, 0, 255],
      [0, 0, 0, 255],
      [255, 255, 255, 255],
      [255, 0, 0, 255],
      [255, 0, 0, 255],
      [255, 255, 255, 255],
    ]);
  });

  it("keeps alpha untouched", () => {
    const image = colorSample();
    for (let i = 3; i < image.data.length; i += 4) image.data[i] = i % 255;
    const alpha = Array.from(image.data.filter((_, i) => i % 4 === 3));
    const result = thresholdRedBlack(image, 140, 100);
    expect(Array.from(result.data.filter((_, i) => i % 4 === 3))).toEqual(alpha);
  });
});

describe("Grayscale", () => {
  /**
   * Expected hashes computed from NiimBlue's grayscale formula on the same
   * 16x12 sample as the other post-process references. At the algorithm
   * defaults (contrast 64, brightness 128) the adjustment is the identity.
   */
  it("matches NiimBlue's algorithm defaults", () => {
    // contrast 64 and brightness 128 leave every gray level unchanged.
    expect(hash(grayscale(copy(sample()))))
      .toBe("7fb78e779f7cf739725604d180fd522531ea6b18fbd7f8106ee00eae209da907");
  });

  it("matches NiimBlue's PrintPreview starting values and custom parameters", () => {
    expect(hash(grayscale(copy(sample()), 60, 128)))
      .toBe("2f135562ab9d50472cfc6f10d04ee27394db8ca3253f6c2a055e2f94f05f7267");
    expect(hash(grayscale(copy(sample()), 0, 0)))
      .toBe("d87e95fdd23c92ce8ee618a90ce45e7e6735750e9060601b4296b9e2be6ff716");
    expect(hash(grayscale(copy(sample()), 127, 255)))
      .toBe("6ed565c89e527b16d523663088ab19c662f06243d31f3a50ae4c95ab9f12d45b");
    expect(hash(grayscale(copy(sample()), 32, 64)))
      .toBe("34fe3f83ac2814e64f44f3a5b877a59fc89238206484260ac297e2edb30aab96");
  });

  it("uses the same luminance and clamping as the grayscale device levels", () => {
    const image = grayscale(copy(sample()), 60, 128);
    // White is adjusted to 247, which the SDK still encodes as level 0; pure
    // black becomes 8 (level 15) and 50% gray stays 128 (level 7).
    expect(row(image, 0).slice(0, 6)).toEqual([8, 50, 128, 155, 196, 247]);
    expect(row(image, 0)[0]).toBe(8);
    expect(row(image, 0)[5]).toBe(247);
  });

  it("is independent of alpha", () => {
    const image = copy(sample());
    for (let i = 3; i < image.data.length; i += 4) image.data[i] = i % 255;
    const alpha = Array.from(image.data.filter((_, i) => i % 4 === 3));
    const result = grayscale(image, 60, 128);
    expect(Array.from(result.data.filter((_, i) => i % 4 === 3))).toEqual(alpha);
  });
});

describe("Atkinson", () => {
  it("matches NiimBlue's default adjustable scanning", () => {
    const image = atkinson(copy(sample()), { threshold: 140, strength: 1 });
    expect(hash(image))
      .toBe("f65576fd284b6a1ade063ff9a38e0983a1f8bef05cf3b8a84546708f08e5ea43");
    expect(hash(atkinson(copy(sample()), { threshold: 140, strength: 1, serpentine: true })))
      .toBe(hash(image));
  });

  it("matches NiimBlue's fixed left-to-right scanning and strength variants", () => {
    expect(hash(atkinson(copy(sample()), { threshold: 140, strength: 1, serpentine: false })))
      .toBe("7cce54da889060b571403b49795bcdc7b29cb1a6fe94ec6e6fbc1adddea3a528");
    expect(hash(atkinson(copy(sample()), { threshold: 140, strength: 1.5 })))
      .toBe("bb471ef149ef8d8ef7b46dd87e2792850f187f2c89edb238a6dc844df18f8035");
  });

  it("accepts the full 1-255 dialog threshold range", () => {
    expect(hash(atkinson(copy(sample()), { threshold: 1, strength: 1 })))
      .toBe("3b66e30507db662cf44d055c7a5352554e6dcef628e9d947bee8e43a43f8b0d5");
    expect(hash(atkinson(copy(sample()), { threshold: 255, strength: 1 })))
      .toBe("30949fc9dc7b8602b3daccdcf786f8ccca9f87f99d9f53698139aefbc3abbfa0");
  });

  it("reduces to the plain threshold at strength 0", () => {
    expect(hash(atkinson(copy(sample()), { threshold: 140, strength: 0 })))
      .toBe(hash(threshold(copy(sample()), 140)));
  });
});

describe("retired post-process implementations", () => {
  it("does not export the retired legacy Atkinson or legacy Bayer wrappers", () => {
    expect("legacyAtkinson" in postProcessModule).toBe(false);
    expect("legacyBayer" in postProcessModule).toBe(false);
  });
});

describe("NiimBlue error diffusion", () => {
  it("matches the original Floyd–Steinberg, JJN and Stucki reference outputs", () => {
    expect(hash(floydSteinberg(copy(sample()), { threshold: 140, strength: 1 })))
      .toBe("f08765b5b81a06abeb4f8e45da33e96446e34b8eccf98d0aa0fa5fa54c821f16");
    expect(hash(jarvisJudiceNinke(copy(sample()), { threshold: 140, strength: 1 })))
      .toBe("2bc1ae3c9c62a49d9175a6691934441953382b3f690b5b2f73af2af713861a0e");
    expect(hash(stucki(copy(sample()), { threshold: 140, strength: 1 })))
      .toBe("91994c8d817a8908076ec8c95db82e1b7c2f7c2ee34d29c283d4ccb68138dd12");
  });

  it("matches the original strength, serpentine and threshold variants", () => {
    expect(hash(floydSteinberg(copy(sample()), { threshold: 140, strength: 1.5, serpentine: false })))
      .toBe("45eb4d6250160ecdb71d6de792a7ff50b7ce667d0e66e0bd03aaaabea6db467c");
    expect(hash(jarvisJudiceNinke(copy(sample()), { threshold: 140, strength: 1.5, serpentine: false })))
      .toBe("7fe6d3869a2a87573d3878d6d01c54e61596c4c7da7c0d13a11eab087411560c");
    expect(hash(stucki(copy(sample()), { threshold: 140, strength: 1.5, serpentine: false })))
      .toBe("38b287fee9b3b41936f8a4e113a295b4f3c5190496bb1c7104b7c33bb5139f31");
    expect(hash(stucki(copy(sample()), { threshold: 210, strength: 1 })))
      .toBe("0cdf12821fbce757bd8410c073fc821da4a806c581132130771a5e21f1896f9c");
  });

  it("reduces each mode to the plain threshold at strength 0", () => {
    for (const mode of [floydSteinberg, jarvisJudiceNinke, stucki]) {
      expect(hash(mode(copy(sample()), { threshold: 140, strength: 0 })))
        .toBe(hash(threshold(copy(sample()), 140)));
    }
  });

  it("keeps the three new modes distinct from each other and from Atkinson", () => {
    const hashes = [floydSteinberg, jarvisJudiceNinke, stucki, atkinson]
      .map(mode => hash(mode(copy(sample()), { threshold: 140, strength: 1 })));
    expect(new Set(hashes).size).toBe(4);
  });
});

describe("Bayer", () => {
  const phaseSample = (left: number, top: number, width: number, height: number): ImageData => {
    const data = new Uint8ClampedArray(width * height * 4);
    for (let y = 0; y < height; y++) {
      for (let x = 0; x < width; x++) {
        const pageX = left + x;
        const pageY = top + y;
        const gray = (((pageX + 9) * 43) + ((pageY + 7) * 71) +
          (((pageX + pageY) % 5 + 5) % 5) * 19) % 256;
        const i = (y * width + x) * 4;
        data[i] = data[i + 1] = data[i + 2] = gray;
        data[i + 3] = 255;
      }
    }
    return { data, width, height } as unknown as ImageData;
  };
  const bayerRuns: [string, number, (image: ImageData, x: number, y: number) => ImageData][] = [
    ["bayer2", 2, (image, x, y) => bayer(image, 2, x, y)],
    ["bayer4", 4, (image, x, y) => bayer(image, 4, x, y)],
    ["bayer8", 8, (image, x, y) => bayer(image, 8, x, y)],
    ["adjustableBayer", 8, (image, x, y) => adjustableBayer(image, 140, x, y)],
  ];

  it("matches the adjustable threshold-dependent Bayer 8 reference output", () => {
    expect(hash(adjustableBayer(copy(sample()), 140)))
      .toBe("4ba4ec725b0cf51133091e0a2f573aee8e5940c6adc25312662784142964f269");
    expect(hash(adjustableBayer(copy(sample()), 200)))
      .toBe("21ef41342025e8f740784c6354338e0db6733f5ef345013a23687c96a5ea22e0");
    expect(hash(adjustableBayer(copy(sample()), 140)))
      .not.toBe(hash(adjustableBayer(copy(sample()), 200)));
  });

  it("matches NiimBlue's fixed 2x2, 4x4 and 8x8 matrices", () => {
    expect(hash(bayer(copy(sample()), 2)))
      .toBe("d812eb037f007f1470067257b9b31448535173c6259c7adc01c29bce02d51543");
    expect(hash(bayer(copy(sample()), 4)))
      .toBe("1b7377d5431d370c997976d8b93b3d8ed947ec2c6d812aceb02e49398ac25893");
    expect(hash(bayer(copy(sample()), 8)))
      .toBe("59deb42be43e40aac2ffeba497932c1b632944a9df3378da54f66132e6c538ec");
  });

  it("starts each matrix at its reference phase", () => {
    expect(row(bayer(copy(sample()), 2), 0).slice(0, 4)).toEqual([0, 0, 255, 0]);
    expect(row(bayer(copy(sample()), 4), 0).slice(0, 4)).toEqual([0, 0, 255, 0]);
    expect(row(bayer(copy(sample()), 8), 0).slice(0, 4)).toEqual([0, 0, 255, 0]);
  });

  it("keeps fixed Bayer 8 distinct from adjustable Bayer 8", () => {
    expect(hash(bayer(copy(sample()), 8)))
      .not.toBe(hash(adjustableBayer(copy(sample()), 140)));
  });

  it("anchors every ordered matrix to the page origin for cropped and negative windows", () => {
    const fullLeft = -8;
    const fullTop = -8;
    const fullWidth = 40;
    const fullHeight = 32;
    for (const [name, period, run] of bayerRuns) {
      const full = run(phaseSample(fullLeft, fullTop, fullWidth, fullHeight), fullLeft, fullTop);
      for (const window of [
        { left: -8, top: -8, width: 12, height: 9 },
        { left: -5, top: -3, width: 11, height: 10 },
        { left: 0, top: 0, width: 16, height: 12 },
        { left: 3, top: 5, width: 13, height: 11 },
      ]) {
        const part = run(
          phaseSample(window.left, window.top, window.width, window.height),
          window.left, window.top,
        );
        for (let y = 0; y < window.height; y++) {
          for (let x = 0; x < window.width; x++) {
            const pageX = window.left + x;
            const pageY = window.top + y;
            if (pageX < fullLeft || pageX >= fullLeft + fullWidth ||
                pageY < fullTop || pageY >= fullTop + fullHeight) continue;
            const from = (y * window.width + x) * 4;
            const to = ((pageY - fullTop) * fullWidth + (pageX - fullLeft)) * 4;
            expect(part.data[from], `${name} ${JSON.stringify(window)} at ${pageX},${pageY}`)
              .toBe(full.data[to]);
          }
        }
      }
      const base = run(phaseSample(0, 0, 16, 12), 0, 0);
      expect(hash(run(phaseSample(0, 0, 16, 12), 1, 2)), name).not.toBe(hash(base));
      expect(hash(run(phaseSample(0, 0, 16, 12), period, period)), name).toBe(hash(base));
      expect(hash(run(phaseSample(0, 0, 16, 12), -period, -period)), name).toBe(hash(base));
      expect(hash(run(phaseSample(0, 0, 16, 12), -1, -2)), name)
        .toBe(hash(run(phaseSample(0, 0, 16, 12), period - 1, period - 2)));
    }
  });

  it("keeps omitted and explicit zero Bayer origins identical", () => {
    expect(hash(bayer(copy(sample()), 2, 0, 0))).toBe(hash(bayer(copy(sample()), 2)));
    expect(hash(bayer(copy(sample()), 4, 0, 0))).toBe(hash(bayer(copy(sample()), 4)));
    expect(hash(bayer(copy(sample()), 8, 0, 0))).toBe(hash(bayer(copy(sample()), 8)));
    expect(hash(adjustableBayer(copy(sample()), 140, 0, 0)))
      .toBe(hash(adjustableBayer(copy(sample()), 140)));
  });
});

describe("Screentone", () => {
  /**
   * Reference hashes from the unmodified `screentone` in
   * niimblue/src/utils/post_process.ts (only its local `$/utils/dither` import
   * path was made relative to run it). They are not re-derived from this copy.
   */
  it("matches NiimBlue's algorithm defaults when no options are passed", () => {
    expect(hash(screentone(copy(sample()))))
      .toBe("b0869d8bf664994015bcc34e696428c1bbe10442a8be137f42dddbc5fe2fd7eb");
    expect(hash(screentone(copy(sample()), 128, 6, 45, 90)))
      .toBe("b0869d8bf664994015bcc34e696428c1bbe10442a8be137f42dddbc5fe2fd7eb");
  });

  it("matches NiimBlue's PrintPreview starting values", () => {
    expect(hash(screentone(copy(sample()), 140, 5, 45, 60)))
      .toBe("ae600ab357e2ecebcb34c8dc0d75e272869e473b59d2242b57161c8981967a54");
  });

  it("matches NiimBlue for custom threshold, dot size, angle and contrast", () => {
    expect(hash(screentone(copy(sample()), 113, 3, 30, 30)))
      .toBe("003fd85a1b311535365da8fd1da375024136abebff025e26e58e8a055c8631d9");
    expect(hash(screentone(copy(sample()), 210, 8, 90, 127)))
      .toBe("0427ec8806634b736fb612447b1e8a7b0925db7aec2808454c3d0688260af7e5");
  });

  it("clamps contrast and keeps the angle effective", () => {
    expect(hash(screentone(copy(sample()), 140, 5, 45, 200)))
      .toBe("3511229efbb39324fa4015b289a74635301d90903a36f79256fdb265827afb25");
    expect(hash(screentone(copy(sample()), 140, 5, 0, 60)))
      .toBe("632a7362576cea9608829d0a03edd10c428b9d978a017dac7313135eb6aa0b2f");
    expect(hash(screentone(copy(sample()), 140, 5, 45, 200)))
      .toBe(hash(screentone(copy(sample()), 140, 5, 45, 127)));
  });

  it("keeps distinct parameters on distinct output", () => {
    const hashes = [
      screentone(copy(sample())),
      screentone(copy(sample()), 140, 5, 45, 60),
      screentone(copy(sample()), 113, 3, 30, 30),
      screentone(copy(sample()), 210, 8, 90, 127),
      screentone(copy(sample()), 140, 5, 0, 60),
    ].map(hash);
    expect(new Set(hashes).size).toBe(hashes.length);
  });

  it("rejects a dot size below one pixel", () => {
    expect(() => screentone(copy(sample()), 140, 0)).toThrow(/dotSize/);
    expect(() => screentone(copy(sample()), 140, Number.NaN)).toThrow(/dotSize/);
  });
});

describe("pre-press invert and mirror", () => {
  const rgba = (width: number, height: number): ImageData => {
    const data = new Uint8ClampedArray(width * height * 4);
    for (let pixel = 0; pixel < width * height; pixel++) {
      data[pixel * 4] = (pixel * 11) % 256;
      data[pixel * 4 + 1] = (pixel * 7 + 3) % 256;
      data[pixel * 4 + 2] = (pixel * 5 + 1) % 256;
      data[pixel * 4 + 3] = 255 - pixel;
    }
    return { data, width, height } as unknown as ImageData;
  };

  const rgbaAt = (image: ImageData, x: number, y: number): number[] => {
    const index = (y * image.width + x) * 4;
    return Array.from(image.data.slice(index, index + 4));
  };

  it("turns pure black white and every other pixel black, leaving alpha alone", () => {
    const image = rgba(4, 1);
    // A pure black, a gray, a near-black and a fully transparent pure black.
    const pixels = [
      [0, 0, 0, 255],
      [128, 128, 128, 255],
      [0, 0, 1, 255],
      [0, 0, 0, 0],
    ];
    pixels.forEach((pixel, x) => image.data.set(pixel, x * 4));
    invert(image);
    expect([0, 1, 2, 3].map(x => rgbaAt(image, x, 0))).toEqual([
      [255, 255, 255, 255],
      [0, 0, 0, 255],
      [0, 0, 0, 255],
      [255, 255, 255, 0],
    ]);
  });

  it("swaps each row horizontally, including the centre column of an odd width", () => {
    const image = rgba(5, 3);
    const original = new Uint8ClampedArray(image.data);
    mirror(image);
    for (let y = 0; y < image.height; y++) {
      for (let x = 0; x < image.width; x++) {
        const from = (y * image.width + (image.width - 1 - x)) * 4;
        expect(rgbaAt(image, x, y)).toEqual(Array.from(original.slice(from, from + 4)));
      }
    }
    // An odd width leaves the middle column untouched.
    for (let y = 0; y < image.height; y++) {
      const middle = (y * image.width + 2) * 4;
      expect(Array.from(image.data.slice(middle, middle + 4)))
        .toEqual(Array.from(original.slice(middle, middle + 4)));
    }
  });

  it("is its own inverse", () => {
    const image = rgba(6, 4);
    const original = new Uint8ClampedArray(image.data);
    mirror(mirror(image));
    expect(Array.from(image.data)).toEqual(Array.from(original));
  });
});


describe("protected locally binarized pixels", () => {
  it("keeps protected pixels fixed in adjustable error diffusion", () => {
    const all = new Uint8Array(WIDTH * HEIGHT).fill(1);
    for (const apply of [
      (image: ImageData, mask: Uint8Array) => atkinson(image, { threshold: 140 }, mask),
      (image: ImageData, mask: Uint8Array) => floydSteinberg(image, { threshold: 140 }, mask),
    ]) {
      const image = copy(sample());
      const before = new Uint8ClampedArray(image.data);
      apply(image, all);
      expect([...image.data]).toEqual([...before]);
    }

    const pixels = new Uint8ClampedArray(WIDTH * HEIGHT * 4).fill(255);
    // A locally binary image mixed into a grayscale page: some dots black,
    // some white, marked protected so whole-page diffusion must not alter them.
    for (let index = 0; index < 6; index++) {
      const offset = index * 4;
      const value = index % 2 === 0 ? 0 : 255;
      pixels[offset] = pixels[offset + 1] = pixels[offset + 2] = value;
    }
    const mask = new Uint8Array(WIDTH * HEIGHT);
    for (let index = 0; index < 6; index++) mask[index] = 1;
    const source = { data: pixels, width: WIDTH, height: HEIGHT } as unknown as ImageData;
    for (const apply of [
      (image: ImageData) => atkinson(image, { threshold: 210 }, mask),
      (image: ImageData) => floydSteinberg(image, { threshold: 210 }, mask),
    ]) {
      const image = copy(source);
      const before = new Uint8ClampedArray(image.data);
      apply(image);
      for (let index = 0; index < 6; index++) {
        expect([...image.data.slice(index * 4, index * 4 + 4)])
          .toEqual([...before.slice(index * 4, index * 4 + 4)]);
      }
    }
  });
});
