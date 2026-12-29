// @vitest-environment node
import { readFileSync } from "node:fs";
import { describe, expect, it } from "vitest";

const read = (path: string) => readFileSync(path, "utf8");

describe("decorative shadows", () => {
  it("disables the shared decorative shadow tokens while keeping references", () => {
    const tokens = read("src/styles/tokens.css");
    expect(tokens).toMatch(/--shadow:\s*none;/);
    expect(tokens).toMatch(/--shadow-lg:\s*none;/);
    expect(tokens).toMatch(/box-shadow:\s*var\(--shadow-lg\)/);
  });

  it("removes the paired press translation from dialog and quick-print buttons", () => {
    const files = [
      "src/components/DataDialog.svelte",
      "src/components/LibraryDialog.svelte",
      "src/components/PrintDialog.svelte",
      "src/components/QuickPrint.svelte",
      "src/components/IconPickerDialog.svelte",
    ];
    for (const file of files) {
      expect(read(file), file).not.toMatch(/translate\(\s*2px\s*,\s*2px\s*\)/);
    }
  });

  it("keeps the functional focus, selection and press shadows", () => {
    const app = read("src/App.svelte");
    expect(app).toContain("box-shadow: 0 0 0 3px rgba(46, 125, 79, 0.18)");
    expect(app).toContain("box-shadow: inset 0 -2px var(--blue)");
    expect(app).not.toContain("<LayersPanel");
    expect(read("src/styles/workspace.css")).not.toContain(".layers");
    const iconPicker = read("src/components/IconPickerDialog.svelte");
    expect(iconPicker.match(/box-shadow: 0 0 0 2px var\(--i7-focus-halo\)/g))
      .toHaveLength(2);
    expect(iconPicker).toContain("box-shadow: inset 0 0 0 1px var(--ink)");
    expect(read("src/components/LibraryDialog.svelte"))
      .toContain("box-shadow: 0 0 0 2px var(--i7-focus-halo)");
  });
});
