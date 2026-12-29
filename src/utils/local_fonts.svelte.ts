import { LocalStoragePersistence } from "./persistence";

function sortedFamilies(families: string[]): string[] {
  const names = new Map<string, string>();
  for (const family of families) {
    const name = family.trim();
    if (name) names.set(name.toLocaleLowerCase(), name);
  }
  return [...names.values()].sort((a, b) => a.localeCompare(b));
}

// The cache contains suggestions. Only a successful enumeration in this
// editor session supplies evidence for the missing-font indicators.
export class LocalFontCatalog {
  names = $state.raw<string[]>([]);
  confirmed = $state.raw<string[]>([]);
  status = $state<"idle" | "loading" | "ready" | "empty" | "denied" | "failed" | "uncached">("idle");

  constructor() {
    try {
      this.names = sortedFamilies(LocalStoragePersistence.loadCachedFonts());
    } catch (error) {
      console.warn("Could not read cached local font names", error);
    }
  }

  async refresh() {
    if (!window.queryLocalFonts || this.status === "loading") return;
    this.status = "loading";
    try {
      const faces = await window.queryLocalFonts();
      this.confirmed = sortedFamilies(faces.map(face => face.family));
    } catch (error) {
      console.warn("Could not enumerate local fonts", error);
      this.confirmed = [];
      const name = (error as Error)?.name;
      this.status = name === "NotAllowedError" || name === "SecurityError" ? "denied" : "failed";
      return;
    }

    this.names = this.confirmed;
    this.status = this.names.length ? "ready" : "empty";
    try {
      LocalStoragePersistence.saveCachedFonts(this.names);
    } catch (error) {
      console.warn("Could not cache local font names", error);
      this.status = "uncached";
    }
  }
}
