/// <reference types="vite/client" />
/// <reference types="svelte" />

/** Injected by Vite `define` from the package version at build time. */
declare const __APP_VERSION__: string | undefined;

interface Window {
  queryLocalFonts?: () => Promise<ReadonlyArray<{ family: string }>>;
}

// Optional offline character table distributed by qrcode-generator.
declare module "*qrcode_SJIS.mjs" {
  export const stringToBytes: (text: string) => number[];
}
