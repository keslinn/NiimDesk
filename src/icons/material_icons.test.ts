import { describe, expect, it } from "vitest";
import { BUILTIN_ICON_FONT_FAMILY, usesBuiltinIconFont } from "./material_icons";

describe("app-owned icon font detection", () => {
  it("finds the bundled family in ordinary and per-character declarations", () => {
    expect(usesBuiltinIconFont({
      version: "7.4.0",
      objects: [{ type: "Textbox", text: "\ue88a", fontFamily: BUILTIN_ICON_FONT_FAMILY }],
    })).toBe(true);
    expect(usesBuiltinIconFont({
      version: "7.4.0",
      objects: [{
        type: "Textbox",
        text: "AB",
        fontFamily: "Noto Sans Variable",
        styles: [{ start: 1, end: 2, style: { fontFamily: BUILTIN_ICON_FONT_FAMILY } }],
      }],
    })).toBe(true);
  });

  it("does not claim a user font named Material Icons or ordinary text", () => {
    expect(usesBuiltinIconFont({
      version: "7.4.0",
      objects: [{ type: "Textbox", text: "ASSET", fontFamily: "Material Icons" }],
    })).toBe(false);
    expect(usesBuiltinIconFont({
      version: "7.4.0",
      objects: [{ type: "Textbox", text: "Material Icons", fontFamily: "Noto Sans Variable" }],
    })).toBe(false);
    expect(usesBuiltinIconFont({
      version: "7.4.0",
      objects: [{ type: "Rect", width: 10, height: 10 }],
    })).toBe(false);
  });
});
