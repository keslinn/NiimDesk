// @vitest-environment node
import { readFileSync } from "node:fs";
import { describe, expect, it } from "vitest";

const read = (path: string) => readFileSync(path, "utf8");
const normalize = (value: string) => value.replace(/\s+/g, " ").trim();

/** Extract a top-level rule body from component CSS without running a browser. */
const ruleBody = (source: string, selector: string) => {
  const escaped = selector.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
  const match = source.match(new RegExp(`(?:^|\\n)\\s*${escaped}\\s*\\{([^}]*)\\}`));
  expect(match, selector).toBeTruthy();
  return normalize(match![1]);
};

const blockBody = (source: string, startMarker: string, endMarker: string) => {
  const start = source.indexOf(startMarker);
  expect(start, startMarker).toBeGreaterThan(-1);
  const end = source.indexOf(endMarker, start + startMarker.length);
  expect(end, endMarker).toBeGreaterThan(start);
  return source.slice(start, end);
};

describe("UI-001 segmented controls keep one clean white piece", () => {
  const controls = read("src/styles/controls.css");
  const segment = blockBody(
    controls,
    "#app :is(.props .seg, .dialog .seg, .dialog .views, .source-bar .modes)",
    "/* Independent toggles.",
  );

  it("removes every button border so inset rings cannot double on non-last or icon-source buttons", () => {
    expect(segment).toMatch(/& > button\s*\{[^}]*border:\s*0;/s);
    expect(segment).not.toMatch(/border-color:\s*transparent/);
    const props = read("src/components/PropsPanel.svelte");
    const print = read("src/components/PrintDialog.svelte");
    const icons = read("src/components/IconPickerDialog.svelte");
    expect(props).toContain("border-right: 1px solid var(--line);");
    expect(print).toContain("border-right: 1px solid var(--line);");
    expect(icons).toMatch(/\.source-bar button, nav button\s*\{[^}]*border:\s*1px solid transparent;/s);
    // The shared rule owns the visible edge instead of those legacy borders.
    expect(segment).toMatch(/#app :is\([\s\S]*?\)\s*\{[^}]*border:\s*1px solid var\(--i7-radio-track\);/);
  });

  it("preserves the gray track, white selected piece, text, mixed, disabled, hover and keyboard focus", () => {
    expect(segment).toMatch(/background:\s*var\(--i7-radio-track\)/);
    expect(segment).toMatch(/& > button\s*\{[^}]*background:\s*transparent;[^}]*color:\s*var\(--i7-text\);[^}]*border-radius:\s*8px;/s);
    expect(segment).toMatch(/& > button:is\(\[aria-pressed="true"\], \.active\)\s*\{[^}]*background:\s*var\(--i7-white\);[^}]*color:\s*var\(--i7-selected-text\);[^}]*box-shadow:\s*inset 0 0 0 1px var\(--i7-radio-track\);/s);
    expect(segment).toMatch(/& > button:enabled:not\(\[aria-pressed="true"\], \.active\):hover\s*\{[^}]*background:\s*var\(--i7-option-hover\);[^}]*color:\s*var\(--i7-option-hover-text\);/s);
    expect(segment).toMatch(/& > button:disabled\s*\{[^}]*color:\s*var\(--i7-text-disabled\);[^}]*opacity:\s*1;[^}]*cursor:\s*default;/s);
    expect(segment).toMatch(/& > button:focus-visible\s*\{[^}]*outline:\s*2px solid var\(--i7-focus\);[^}]*outline-offset:\s*-2px;/s);
  });

  it("does not affect the independent style toggles", () => {
    expect(segment).not.toContain(".v.toggle");
    expect(segment).not.toContain(".styles");
    expect(controls).toMatch(/#app :is\(\.props \.v\.toggle, \.csv-expand,[\s\S]*?\[aria-pressed="true"\]\s*\{[^}]*background:\s*var\(--i7-open-bg\);/);
    expect(controls).toMatch(/&\[aria-pressed="mixed"\]\s*\{[^}]*color:\s*var\(--i7-text-2\);[^}]*background:\s*var\(--i7-info-bg\);[^}]*border-style:\s*dashed;/s);
    expect(controls).toContain("#app .styles .v.toggle[data-style][aria-pressed=\"true\"]");
  });
});

describe("UI-002 input focus uses one clear blue ring", () => {
  const controls = read("src/styles/controls.css");

  it("uses a single inset blue ring for native text, search, date/time, select and multiline fields", () => {
    const native = blockBody(controls, "#app :where(\n  select:not([multiple], [size]),", "#app :is(input[type=\"checkbox\"]");
    expect(native).toMatch(/&:focus\s*\{\s*outline:\s*2px solid var\(--i7-focus\);\s*outline-offset:\s*-2px;\s*\}/);
    expect(native).not.toMatch(/&:focus\s*\{[^}]*border-color:\s*var\(--i7-focus\)/);
    expect(native).not.toMatch(/outline-offset:\s*1px/);
    // Invalid red remains after focus and stays visibly distinct from the ring.
    const focusIndex = native.indexOf("&:focus");
    const invalidIndex = native.indexOf("&[aria-invalid=\"true\"]");
    expect(invalidIndex).toBeGreaterThan(focusIndex);
    expect(native).toMatch(/&\[aria-invalid="true"\]\s*\{[^}]*border-color:\s*var\(--i7-danger\);[^}]*background-color:\s*var\(--i7-danger-bg\);/s);
  });

  it("uses the same single ring for numeric NumberField inputs and keeps error red", () => {
    const number = blockBody(controls, "#app .number-field:not(.font-size-field) > input", "/* Single choice");
    expect(number).toMatch(/&:focus\s*\{\s*outline:\s*2px solid var\(--i7-focus\);\s*outline-offset:\s*-2px;\s*background:\s*var\(--i7-white\);\s*\}/);
    expect(number).not.toMatch(/&:focus\s*\{[^}]*border-color:/);
    const focusIndex = number.indexOf("&:focus");
    const invalidIndex = number.indexOf("&[aria-invalid=\"true\"]");
    expect(invalidIndex).toBeGreaterThan(focusIndex);
    expect(number).toMatch(/&\[aria-invalid="true"\]\s*\{[^}]*border-color:\s*var\(--i7-danger\);[^}]*background:\s*var\(--i7-danger-bg\);/s);
  });

  it("UI-009 paints one focus ring after the steppers without intercepting their hit area", () => {
    const focused = blockBody(controls, "#app .number-field:not(.font-size-field):has(> input:focus)", "#app .props .v.ro");
    expect(ruleBody(focused, "& > input")).toBe("outline: none;");
    const ring = ruleBody(focused, "&::after");
    expect(ring).toContain('content: "";');
    expect(ring).toContain("position: absolute;");
    expect(ring).toContain("inset: 0;");
    expect(ring).toContain("pointer-events: none;");
    expect(ring).toContain("border-radius: var(--i7-radius-field);");
    expect(ring).toContain("outline: 2px solid var(--i7-focus);");
    expect(ring).toContain("outline-offset: -2px;");
  });

  it("keeps button keyboard focus unchanged", () => {
    expect(controls).toMatch(/&:focus-visible\s*\{[^}]*outline:\s*2px solid var\(--i7-focus\);[^}]*outline-offset:\s*1px;/s);
    expect(controls).toMatch(/&:is\(\.btn-print, \.quick-trigger\):focus-visible\s*\{[^}]*outline-color:\s*var\(--i7-white\);[^}]*outline-offset:\s*-4px;/s);
  });

  it("uses one inset ring on FontSizeField without changing dimensions", () => {
    const fontSize = read("src/components/FontSizeField.svelte");
    const fsStyle = fontSize.slice(fontSize.indexOf("<style>"), fontSize.lastIndexOf("</style>"));
    expect(ruleBody(fsStyle, ".fs-value:focus-within")).toContain("background: var(--i7-white)");
    expect(ruleBody(fsStyle, ".fs-value:focus-within")).not.toContain("border-color: var(--i7-focus)");
    expect(ruleBody(fsStyle, ".fs-value:has(.fs-input:focus-visible)"))
      .toContain("outline: 2px solid var(--i7-focus)");
    expect(ruleBody(fsStyle, ".fs-value:has(.fs-input:focus-visible)"))
      .toContain("outline-offset: -2px");
    expect(ruleBody(fsStyle, ".fs-value")).toContain("border: 1px solid var(--i7-input-border)");
    expect(ruleBody(fsStyle, ".step:focus-visible")).toContain("outline: 2px solid var(--i7-focus)");

    expect(read("src/App.svelte")).not.toContain("LayerNameInput");
  });

  it("keeps the existing single rings for CSV cells and print copies", () => {
    const csv = read("src/components/CsvTable.svelte");
    const csvStyle = csv.slice(csv.indexOf("<style>"), csv.lastIndexOf("</style>"));
    expect(ruleBody(csvStyle, "textarea:focus"))
      .toBe("background: var(--raised); outline: 2px solid var(--blue); outline-offset: -2px;");
    const print = read("src/components/PrintDialog.svelte");
    const printStyle = print.slice(print.indexOf("<style>"), print.lastIndexOf("</style>"));
    expect(ruleBody(printStyle, ".stepper button:focus-visible, .stepper input:focus-visible"))
      .toContain("outline: 2px solid var(--i7-focus)");
    expect(ruleBody(printStyle, ".stepper button:focus-visible, .stepper input:focus-visible"))
      .toContain("outline-offset: -2px");
    expect(ruleBody(printStyle, ".stepper")).toContain("border: 1px solid var(--i7-input-border)");
    // The print copy input is type=number outside NumberField/FontSizeField.
    expect(controls).toMatch(/input:is\(\[type="text"\], \[type="search"\], \[type="date"\], \[type="time"\]\)/);
    expect(controls).not.toContain("input[type=\"number\"]");
  });
});

describe("auto-width and auto-fit toggles share the centred inline switch row", () => {
  const source = read("src/components/PropsPanel.svelte");
  const style = source.slice(source.indexOf("<style>"), source.lastIndexOf("</style>"));
  const inlineToggle = ruleBody(style, ".auto-width-field button.auto-width-toggle");

  it("centres both automatic dimension toggles without changing the shared .v.toggle", () => {
    const row = ruleBody(style, ".auto-width-field");
    expect(row).toContain("display: flex;");
    expect(row).toContain("align-items: center;");
    expect(row).toContain("justify-content: space-between;");
    expect(inlineToggle).toContain("text-align: center;");
    expect(inlineToggle).toContain("min-width: 56px;");
    expect(inlineToggle).toContain("padding-inline: 12px;");
    expect(ruleBody(style, ".v.toggle")).toContain("text-align: left;");
    expect(inlineToggle).not.toContain("text-align: left;");
    expect(ruleBody(style, ".v.toggle")).not.toContain("text-align: center;");
    expect(source).toContain('textProps.vertical ? "pp-auto-height" : "pp-auto-width"');
    expect(source).toMatch(/<div class="field auto-width-field">\s*<label for=\{autoId\}>/);
    expect(source).toMatch(/<button id=\{autoId\} class="v toggle auto-width-toggle"/);
    expect(source).not.toContain("pp-fw2");
  });

  it("puts auto-fit in the same row for fixed-width and vertical text without changing its wiring", () => {
    expect(source).toMatch(
      /<div class="field auto-width-field">\s*<label for="pp-af">\{labels\.text\.autoFit\}<\/label>\s*<button id="pp-af" class="v toggle auto-width-toggle"/,
    );
    expect(source).toContain("selection instanceof TextboxExt && !textProps.automatic");
    expect(source).toMatch(
      /<button id="pp-af" class="v toggle auto-width-toggle"[\s\S]*?aria-pressed=\{textProps\.fontAutoSize\}[\s\S]*?onclick=\{\(\) => setObjProp\("fontAutoSize", !textProps\.fontAutoSize\)\}/,
    );
  });

  it("cancels the shared field label margin on both switch row titles while leaving ordinary labels unchanged", () => {
    expect(ruleBody(style, ".field.auto-width-field > label")).toContain("margin-bottom: 0;");
    expect(style).not.toMatch(/\.auto-width-field\s*>\s*label\[for="pp-(?:auto-width|af)"\]/);
    expect(style).toMatch(/\.field label,\s*\.field-label\s*\{[^}]*margin-bottom:\s*5px;/);
  });

  it("pulls only the auto-fit switch end in 2px so both switch right edges line up", () => {
    expect(ruleBody(style, "#pp-af")).toBe("margin-inline-end: 2px;");
    expect(inlineToggle).not.toContain("margin-inline-end");
    expect(ruleBody(style, ".auto-width-field")).not.toContain("margin-inline-end");
    expect(style).not.toMatch(/#pp-auto-width\s*\{[^}]*margin-inline/);
  });
});

describe("single text font-size steppers widen only its own row", () => {
  const props = read("src/components/PropsPanel.svelte");
  const propsStyle = props.slice(props.indexOf("<style>"), props.lastIndexOf("</style>"));
  const fontSize = read("src/components/FontSizeField.svelte");
  const fontSizeStyle = fontSize.slice(fontSize.indexOf("<style>"), fontSize.lastIndexOf("</style>"));

  it("widens both .size-actions steppers to 32px on fine pointers and preserves coarse and shared sizing", () => {
    expect(propsStyle).toMatch(
      /@media \(pointer: fine\)\s*\{\s*\.size-actions :global\(\.font-size-field \.decrement\),\s*\.size-actions :global\(\.font-size-field \.increment\)\s*\{\s*width: 32px;\s*\}\s*\}/,
    );
    expect(fontSizeStyle).toMatch(/\.decrement,\s*\.increment\s*\{[^}]*width:\s*24px;/s);
    expect(fontSizeStyle).toMatch(/@media \(pointer: coarse\)\s*\{[\s\S]*?\.decrement,\s*\.increment\s*\{[^}]*width:\s*30px;/);
  });
});

describe("PRINTUI01 prepress picker groups only its open processing-mode menu", () => {
  const tokens = read("src/styles/tokens.css");
  const print = read("src/components/PrintDialog.svelte");
  const baseSelect = blockBody(tokens, "@supports (appearance: base-select)", "\n}");
  const desktop = blockBody(
    baseSelect,
    "@media (width > 768px) and (pointer: fine) and (hover: hover) and (forced-colors: none)",
    "\n  }",
  );
  const scope = "#app select#pd-post-process:open";

  it("scopes the group styling to the open prepress control inside the desktop base-select branch", () => {
    expect(desktop).toContain("max-height: min(268px, 40dvh);");
    expect(desktop).toContain("overflow-y: auto;");
    expect(desktop).toContain("scroll-padding-block: 5px;");
    expect(desktop.match(/^\s*#app select#pd-post-process:open/gm)).toHaveLength(3);
    expect(desktop.match(/#pd-post-process(?!:open)/g)).toBeNull();
    expect(print).toMatch(/<select\s+id="pd-post-process"\s+class="mode-select"/);
    expect(print).toMatch(/<optgroup label=\{labels\.modeGroups\[group\.id\]\}>/);
  });

  it("separates only adjacent optgroups and keeps titles and option indentation local", () => {
    const group = ruleBody(desktop, `${scope} optgroup`);
    expect(group).toContain("font-weight: 700;");
    expect(group).toContain("color: var(--i7-text-disabled);");
    expect(group).toContain("cursor: default;");
    expect(group).not.toContain("border");
    const separator = ruleBody(desktop, `${scope} optgroup + optgroup`);
    expect(separator).toContain("margin-block-start: 4px;");
    expect(separator).toContain("padding-block-start: 4px;");
    expect(separator).toContain("border-block-start: 1px solid var(--i7-divider);");
    expect(desktop).not.toMatch(/optgroup:first-child|optgroup:last-child|border-block-end|border-bottom/);
    expect(desktop).not.toMatch(/optgroup[^{]*::(?:before|after)/);
    expect(ruleBody(desktop, `${scope} option`)).toBe("padding-inline-start: 17px;");
    expect(desktop).toMatch(/\n\s*option\s*\{[^}]*padding:\s*7px 9px;/);
    expect(desktop).toMatch(/&::checkmark\s*\{[^}]*order:\s*1;[^}]*flex:\s*none;/);
    expect(desktop).toMatch(/&:enabled:checked\s*\{[^}]*color:\s*var\(--i7-selected-text\);[^}]*background:\s*var\(--i7-open-bg\);/);
    expect(desktop).toMatch(/&:enabled:not\(:checked\):is\(:hover, :focus-visible\)\s*\{[^}]*color:\s*var\(--i7-text\);[^}]*background:\s*var\(--i7-hover\);/);
    expect(desktop).toMatch(/&:disabled\s*\{[^}]*color:\s*var\(--i7-text-disabled\);[^}]*cursor:\s*not-allowed;/);
    expect(desktop).toMatch(/&:focus-visible\s*\{[^}]*outline:\s*2px solid var\(--i7-focus\);[^}]*outline-offset:\s*-2px;/);
  });
});
