// @vitest-environment happy-dom
import { readFileSync } from "node:fs";
import { afterEach, describe, expect, it, vi } from "vitest";
import { syncFaviconTheme } from "./favicon-theme";

const indexHtml = readFileSync("index.html", "utf8");
const iconTags = [...indexHtml.matchAll(/<link\b[^>]*>/g)]
  .map(match => match[0])
  .filter(tag => /\brel="icon"/.test(tag));
const FAVICON_VERSION = "s2-2-b";
const ICO_SIZES = [16, 32, 48] as const;
const PNG_SIZES = [16, 32, 48, 64, 128, 192, 256, 512] as const;
const ALL_FILES = [
  "favicon.ico",
  "favicon-16.svg",
  ...PNG_SIZES.map(size => `icon-${size}.png`),
  "icon.svg",
];

const attribute = (tag: string, name: string): string | undefined =>
  new RegExp(`\\b${name}="([^"]*)"`).exec(tag)?.[1];

const iconHrefs = () =>
  [...document.querySelectorAll<HTMLLinkElement>('link[rel~="icon"]')]
    .map(link => link.getAttribute("href"));

const iconFiles = () =>
  [...document.querySelectorAll<HTMLLinkElement>('link[rel~="icon"]')]
    .map(link => link.dataset.faviconFile);

const expectedHrefs = (theme: "light" | "dark") =>
  iconFiles().map(file => `./favicons/${theme}/${file}?v=${FAVICON_VERSION}`);

type Listener = () => void;

function fakeWindow(initialDark: boolean, legacy = false) {
  const listeners = new Set<Listener>();
  const media = {
    matches: initialDark,
    addEventListener: legacy ? undefined : vi.fn((type: string, listener: Listener) => {
      if (type === "change") listeners.add(listener);
    }),
    removeEventListener: legacy ? undefined : vi.fn((type: string, listener: Listener) => {
      if (type === "change") listeners.delete(listener);
    }),
    addListener: legacy ? vi.fn((listener: Listener) => listeners.add(listener)) : undefined,
    removeListener: legacy ? vi.fn((listener: Listener) => listeners.delete(listener)) : undefined,
  };
  return {
    view: { matchMedia: vi.fn(() => media) } as unknown as Window,
    media,
    setDark(dark: boolean) {
      media.matches = dark;
      for (const listener of [...listeners]) listener();
    },
    listenerCount: () => listeners.size,
  };
}

afterEach(() => {
  document.head.innerHTML = "";
});

describe("browser tab favicon markup", () => {
  it("uses the provided light PNGs by exact size, with the ICO last as fallback", () => {
    const pngs = iconTags.filter(tag => attribute(tag, "type") === "image/png");
    expect(pngs).toHaveLength(PNG_SIZES.length);
    for (const [index, size] of PNG_SIZES.entries()) {
      const tag = pngs[index];
      expect(attribute(tag, "sizes")).toBe(`${size}x${size}`);
      expect(attribute(tag, "href")).toBe(`./favicons/light/icon-${size}.png?v=${FAVICON_VERSION}`);
      expect(attribute(tag, "data-favicon-file")).toBe(`icon-${size}.png`);
    }
    const ico = iconTags.filter(tag => attribute(tag, "type") === "image/x-icon");
    expect(ico).toHaveLength(1);
    expect(attribute(ico[0], "sizes")).toBe("any");
    expect(attribute(ico[0], "href")).toBe(`./favicons/light/favicon.ico?v=${FAVICON_VERSION}`);
    expect(attribute(ico[0], "data-favicon-file")).toBe("favicon.ico");
    expect(iconTags.at(-1)).toBe(ico[0]);
  });

  it("avoids SVG favicons that could displace the 16px PNG", () => {
    expect(iconTags.some(tag => /svg/i.test(tag))).toBe(false);
    expect(iconTags.some(tag => /icon\.svg|favicon-16\.svg/.test(tag))).toBe(false);
  });

  it("uses the exact high-DPI media query on every icon link except the universal 16px PNG", () => {
    const media = "(min-resolution: 1.01dppx)";
    for (const size of PNG_SIZES) {
      const tag = iconTags.find(candidate => attribute(candidate, "sizes") === `${size}x${size}`);
      expect(tag, `${size}px PNG`).toBeDefined();
      expect(attribute(tag!, "media"), `${size}px PNG`).toBe(size === 16 ? undefined : media);
    }
    const ico = iconTags.filter(tag => attribute(tag, "type") === "image/x-icon");
    expect(ico).toHaveLength(1);
    expect(attribute(ico[0], "media")).toBe(media);
  });

  it("keeps subpath-safe relative paths and uses an external module script only", () => {
    for (const tag of iconTags) {
      expect(attribute(tag, "href")?.startsWith("./favicons/")).toBe(true);
      expect(attribute(tag, "href")).toMatch(new RegExp(`\\?v=${FAVICON_VERSION}$`));
      expect(attribute(tag, "data-favicon-file")).not.toContain("?");
      expect(attribute(tag, "data-favicon-file")).toBe(
        attribute(tag, "href")?.split("?")[0].split("/").pop(),
      );
    }
    expect(indexHtml).toContain('<script type="module" src="/src/favicon-theme.ts"></script>');
    const scripts = [...indexHtml.matchAll(/<script\b([^>]*)>([\s\S]*?)<\/script>/g)];
    expect(scripts.length).toBeGreaterThan(1);
    for (const [, attrs, body] of scripts) {
      expect(body.trim(), attrs).toBe("");
    }
    expect(indexHtml).not.toMatch(/\son[a-z]+\s*=/i);
    expect(indexHtml).not.toContain('rel="manifest"');
  });
});

describe("provided favicon assets", () => {
  it.each(["light", "dark"] as const)("ships every copied %s asset with the right format", theme => {
    for (const file of ALL_FILES) {
      const bytes = readFileSync(`public/favicons/${theme}/${file}`);
      expect(bytes.length, `${theme}/${file}`).toBeGreaterThan(0);
    }
    for (const size of PNG_SIZES) {
      const bytes = readFileSync(`public/favicons/${theme}/icon-${size}.png`);
      expect(bytes.subarray(0, 8).toString("hex")).toBe("89504e470d0a1a0a");
      expect(bytes.readUInt32BE(16)).toBe(size);
      expect(bytes.readUInt32BE(20)).toBe(size);
    }
    const ico = readFileSync(`public/favicons/${theme}/favicon.ico`);
    expect(ico.readUInt16LE(0)).toBe(0);
    expect(ico.readUInt16LE(2)).toBe(1);
    expect(ico.readUInt16LE(4)).toBe(ICO_SIZES.length);
    let previousEnd = 6 + ICO_SIZES.length * 16;
    for (const [index, size] of ICO_SIZES.entries()) {
      const entryOffset = 6 + index * 16;
      const label = `${theme} ICO frame ${size}`;
      expect(ico[entryOffset], `${label} width`).toBe(size);
      expect(ico[entryOffset + 1], `${label} height`).toBe(size);
      expect(ico[entryOffset + 2], `${label} palette size`).toBe(0);
      expect(ico[entryOffset + 3], `${label} reserved`).toBe(0);
      expect(ico.readUInt16LE(entryOffset + 4), `${label} planes`).toBe(1);
      expect(ico.readUInt16LE(entryOffset + 6), `${label} bit depth`).toBe(32);
      const byteLength = ico.readUInt32LE(entryOffset + 8);
      const imageOffset = ico.readUInt32LE(entryOffset + 12);
      expect(byteLength, `${label} payload length`).toBeGreaterThan(0);
      expect(imageOffset, `${label} offset`).toBeGreaterThanOrEqual(previousEnd);
      const end = imageOffset + byteLength;
      expect(end, `${label} end`).toBeLessThanOrEqual(ico.length);
      previousEnd = end;
      const image = ico.subarray(imageOffset, end);
      expect(image.subarray(0, 8).toString("hex"), `${label} PNG signature`)
        .toBe("89504e470d0a1a0a");
      expect(image.readUInt32BE(16), `${label} PNG width`).toBe(size);
      expect(image.readUInt32BE(20), `${label} PNG height`).toBe(size);
      expect(image[24], `${label} PNG bit depth`).toBe(8);
      expect(image[25], `${label} PNG color type`).toBe(6);
    }
    expect(previousEnd).toBe(ico.length);
  });

  it("serves the light ICO byte-for-byte from the site root for /favicon.ico requests", () => {
    const light = readFileSync("public/favicons/light/favicon.ico");
    const root = readFileSync("public/favicon.ico");
    expect(root.equals(light)).toBe(true);
  });

  it("keeps the light and dark artwork distinct", () => {
    for (const file of ALL_FILES) {
      const light = readFileSync(`public/favicons/light/${file}`);
      const dark = readFileSync(`public/favicons/dark/${file}`);
      expect(light.equals(dark), file).toBe(false);
    }
  });
});

describe("favicon theme synchronization", () => {
  const mountStaticLinks = () => {
    document.head.innerHTML = iconTags.join("\n");
  };

  it("switches existing links live between dark and light without reloading or duplicating them", () => {
    mountStaticLinks();
    const window = fakeWindow(true);
    const stop = syncFaviconTheme(document, window.view);
    const links = [...document.querySelectorAll<HTMLLinkElement>('link[rel~="icon"]')];
    expect(links).toHaveLength(iconTags.length);
    expect(iconHrefs().every(href => href?.startsWith("./favicons/dark/"))).toBe(true);
    expect(iconHrefs()).toEqual(expectedHrefs("dark"));
    expect(links.map(link => link.dataset.faviconFile)).toEqual(
      iconTags.map(tag => attribute(tag, "data-favicon-file")),
    );

    window.setDark(false);
    expect(iconHrefs().every(href => href?.startsWith("./favicons/light/"))).toBe(true);
    expect(iconHrefs()).toEqual(expectedHrefs("light"));
    window.setDark(true);
    expect(iconHrefs().every(href => href?.startsWith("./favicons/dark/"))).toBe(true);
    expect(iconHrefs()).toEqual(expectedHrefs("dark"));
    expect([...document.querySelectorAll<HTMLLinkElement>('link[rel~="icon"]')])
      .toEqual(links);
    expect(links.every(link => link.getAttribute("href")?.endsWith(`?v=${FAVICON_VERSION}`))).toBe(true);
    expect(links.every(link => !link.dataset.faviconFile?.includes("?"))).toBe(true);
    expect(iconTags.length).toBe(PNG_SIZES.length + 1);
    expect(window.listenerCount()).toBe(1);

    stop();
    expect(window.listenerCount()).toBe(0);
    window.setDark(false);
    expect(iconHrefs().every(href => href?.startsWith("./favicons/dark/"))).toBe(true);
  });

  it("falls back to light when no theme preference is available", () => {
    mountStaticLinks();
    const stop = syncFaviconTheme(document, {} as Window);
    expect(iconHrefs().every(href => href?.startsWith("./favicons/light/"))).toBe(true);
    expect(iconHrefs()).toEqual(expectedHrefs("light"));
    expect(() => stop()).not.toThrow();
  });

  it("supports legacy media query listeners and cleans them up", () => {
    mountStaticLinks();
    const window = fakeWindow(true, true);
    const stop = syncFaviconTheme(document, window.view);
    expect(window.media.addListener).toHaveBeenCalledTimes(1);
    expect(iconHrefs().every(href => href?.startsWith("./favicons/dark/"))).toBe(true);
    expect(iconHrefs()).toEqual(expectedHrefs("dark"));
    window.setDark(false);
    expect(iconHrefs().every(href => href?.startsWith("./favicons/light/"))).toBe(true);
    expect(iconHrefs()).toEqual(expectedHrefs("light"));
    stop();
    expect(window.media.removeListener).toHaveBeenCalledTimes(1);
  });
});
