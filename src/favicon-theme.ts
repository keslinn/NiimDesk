// Keep the browser-tab favicon in sync with the system color scheme. The
// static links in index.html default to the light artwork, and this external
// script swaps their existing href attributes instead of adding new links.

const FAVICON_DIRECTORY = "favicons";
const FAVICON_VERSION = "s2-2-b";
const DARK_SCHEME_QUERY = "(prefers-color-scheme: dark)";

export type FaviconTheme = "light" | "dark";

type ThemeMediaQuery = Pick<MediaQueryList, "matches"> & {
  addEventListener?: MediaQueryList["addEventListener"];
  removeEventListener?: MediaQueryList["removeEventListener"];
  addListener?: (listener: () => void) => void;
  removeListener?: (listener: () => void) => void;
};

export const faviconThemeFor = (dark: boolean): FaviconTheme => (dark ? "dark" : "light");

export function applyFaviconTheme(doc: Document, theme: FaviconTheme): void {
  for (const link of doc.querySelectorAll<HTMLLinkElement>('link[rel~="icon"][data-favicon-file]')) {
    const file = link.dataset.faviconFile;
    if (!file) continue;
    const href = `./${FAVICON_DIRECTORY}/${theme}/${file}?v=${FAVICON_VERSION}`;
    if (link.getAttribute("href") !== href) link.setAttribute("href", href);
  }
}

/** Follow live prefers-color-scheme changes and return a cleanup function.
 *  Calls without a matching media query keep the static light fallback. */
export function syncFaviconTheme(doc: Document = document, view: Window = window): () => void {
  const media = typeof view.matchMedia === "function"
    ? view.matchMedia(DARK_SCHEME_QUERY) as ThemeMediaQuery | null
    : null;
  const update = () => applyFaviconTheme(doc, faviconThemeFor(media?.matches ?? false));
  update();
  if (!media) return () => {};
  if (typeof media.addEventListener === "function") {
    media.addEventListener("change", update);
    return () => media.removeEventListener?.("change", update);
  }
  if (typeof media.addListener === "function") {
    media.addListener(update);
    return () => media.removeListener?.(update);
  }
  return () => {};
}

if (typeof document !== "undefined" && typeof window !== "undefined" &&
    document.querySelector('link[rel~="icon"][data-favicon-file]')) {
  syncFaviconTheme();
}
