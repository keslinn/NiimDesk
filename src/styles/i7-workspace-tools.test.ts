// @vitest-environment happy-dom
import { readFileSync } from "node:fs";
import { afterEach, describe, expect, it } from "vitest";
import { flushSync, mount, tick, unmount } from "svelte";
import RotationOptions from "$/components/RotationOptions.svelte";
import { labelFlipText } from "$/locale/label_flip";

const read = (path: string) => readFileSync(path, "utf8");
const normalize = (value: string) => value.replace(/\s+/g, " ").trim();

type CssRule = { selectorText: string; selectors: string[]; body: string };

const styleOf = (source: string) => {
  const start = source.indexOf("<style>");
  const end = source.lastIndexOf("</style>");
  expect(start).toBeGreaterThan(-1);
  expect(end).toBeGreaterThan(start);
  return source.slice(start + "<style>".length, end);
};
const cssRules = (css: string): CssRule[] => {
  const stripped = css.replace(/\/\*[\s\S]*?\*\//g, "");
  return [...stripped.matchAll(/([^{}]+)\{([^{}]*)\}/g)].map(match => {
    const selectorText = normalize(match[1]);
    return {
      selectorText,
      selectors: selectorText.split(",").map(part => normalize(part)),
      body: normalize(match[2]),
    };
  });
};
const rulesFor = (css: string, selector: string) => {
  const wanted = normalize(selector);
  return cssRules(css).filter(item => item.selectorText === wanted);
};
const mediaBlock = (css: string, query: string) => {
  const start = css.indexOf(`@media (${query})`);
  expect(start, query).toBeGreaterThan(-1);
  const open = css.indexOf("{", start);
  let depth = 0;
  for (let index = open; index < css.length; index++) {
    if (css[index] === "{") depth++;
    else if (css[index] === "}") {
      depth--;
      if (depth === 0) return css.slice(open + 1, index);
    }
  }
  throw new Error(`unclosed media query: ${query}`);
};
const rule = (css: string, selector: string) => {
  const found = rulesFor(css, selector)[0];
  expect(found, selector).toBeTruthy();
  return found!;
};
const declarations = (body: string) => {
  const map = new Map<string, string>();
  for (const part of body.split(";")) {
    const index = part.indexOf(":");
    if (index < 0) continue;
    const name = part.slice(0, index).trim();
    if (name) map.set(name, normalize(part.slice(index + 1)));
  }
  return map;
};
const ruleDeclarations = (css: string, selector: string) => declarations(rule(css, selector).body);
const decl = (css: string, selector: string, property: string) => {
  const value = ruleDeclarations(css, selector).get(property);
  expect(value, `${selector} -> ${property}`).toBeTruthy();
  return value!;
};
const tokenValues = (source: string) => {
  const map = new Map<string, string>();
  for (const match of source.matchAll(/(--[a-z0-9-]+)\s*:\s*([^;]+);/gi)) {
    map.set(match[1], normalize(match[2]));
  }
  return map;
};

describe("I7 tokens keep legacy values and add purpose variables", () => {
  const tokens = read("src/styles/tokens.css");
  const values = tokenValues(tokens);

  it("uses the I7 workspace even before the Svelte editor mounts", () => {
    const entry = read("index.html");
    const fallback = values.get("--i7-workspace-fallback");
    expect(entry).toContain(`<meta name="theme-color" content="${fallback}"`);
    expect(decl(styleOf(entry), "html", "background-color")).toBe(fallback);
    expect(decl(tokens, "body", "background-color")).toBe("var(--i7-workspace-fallback)");
    expect(decl(tokens, "body", "color")).toBe("var(--i7-text)");
    expect(decl(tokens, "#app:empty", "background-image")).toBe("var(--i7-workspace-bg)");
  });

  it("keeps legacy palette and disabled shadows untouched", () => {
    const expected: Record<string, string> = {
      "--paper": "#f5f1e8",
      "--paper-2": "#ede8db",
      "--raised": "#fdfbf4",
      "--ink": "#1a1611",
      "--ink-2": "#4a443a",
      "--line": "#d9d3c5",
      "--line-2": "#c7c0ae",
      "--red": "#e8442e",
      "--blue": "#2456a6",
      "--shadow": "none",
      "--shadow-lg": "none",
    };
    for (const [name, value] of Object.entries(expected)) {
      expect(values.get(name), name).toBe(value);
    }
  });

  it("defines the I7 color, material and workspace variables", () => {
    const expected: Record<string, string> = {
      "--i7-text": "#19293f",
      "--i7-text-2": "#425672",
      "--i7-text-disabled": "#53667c",
      "--i7-accent": "#185ec8",
      "--i7-focus": "#185ec8",
      "--i7-selected-text": "#0f52ae",
      "--i7-input-border": "#ccd7e4",
      "--i7-divider": "#dbe3ec",
      "--i7-menu-border": "#d6dfe9",
      "--i7-open-bg": "#e1edfd",
      "--i7-selected-border": "#d2deef",
      "--i7-hover": "#eaf1f9",
      "--i7-radio-track": "#e7edf4",
      "--i7-white": "#ffffff",
      "--i7-value-bg": "#f9fbfe",
      "--i7-dialog": "#fcfdff",
      "--i7-success": "#18734e",
      "--i7-danger": "#ac283d",
      "--i7-radius-shell": "8px",
      "--i7-radius-menu": "8px",
      "--i7-radius-control": "4px",
      "--i7-shell-border": "#f7faff",
      "--i7-shell-solid": "#f9fbff",
      "--i7-shell-bg": "linear-gradient(120deg,#ffffffea,#f8fbffce 72%,#ffffffd9)",
      "--i7-shell-shadow": "0 1px 2px #2439570c, 0 5px 14px -6px #1b34501f",
      "--i7-menu-bg": "linear-gradient(120deg,#fffffff7,#f8fbffef 72%,#fffffff2)",
      "--i7-glass": "blur(15px) saturate(115%)",
      "--i7-workspace-fallback": "#d7dfe9",
    };
    for (const [name, value] of Object.entries(expected)) {
      expect(values.get(name), name).toBe(value);
    }
    const workspace = values.get("--i7-workspace-bg") ?? "";
    for (const part of [
      "radial-gradient(ellipse 58% 75% at -2% 0%,#c4e0ffc2 0%,transparent 82%)",
      "radial-gradient(ellipse 63% 80% at 100% -7%,#d1dff7ce 0%,transparent 85%)",
      "radial-gradient(ellipse 65% 74% at 9% 120%,#d3e7f7bf,transparent 88%)",
      "linear-gradient(145deg,#e4ebf4 0%,#d7dfe9 48%,#dbe2eb 84%,#e3eaf4 100%)",
    ]) expect(workspace).toContain(part);
  });
});

describe("I7 workspace and bottom-left tools style", () => {
  const app = read("src/App.svelte");
  const css = styleOf(app);
  const tools = css.slice(css.indexOf(".canvas-actions"), css.indexOf(".status {"));
  const tokenNames = new Set(tokenValues(read("src/styles/tokens.css")).keys());
  const rotationCss = styleOf(read("src/components/RotationOptions.svelte"));

  it("hides only the canvas scrollbars and retains the inspector scroll affordances", () => {
    const workspace = read("src/styles/workspace.css");
    expect(decl(css, ".canvas-area", "overflow")).toBe("auto");
    expect(decl(css, ".canvas-area", "scrollbar-width")).toBe("none");
    expect(decl(css, ".canvas-area::-webkit-scrollbar", "display")).toBe("none");
    expect(decl(css, ".canvas-stage", "--stage-margin")).toBe("48px");
    expect(decl(workspace, "#app .props", "scrollbar-width")).toBe("thin");
    expect(decl(workspace, "#app .props.more-below", "background")).toContain("var(--i7-inspector-bg)");
  });

  it("allocates equal, non-shrinking split menu buttons in the toolbar", () => {
    const workspace = read("src/styles/workspace.css");
    const buttons = "#app .topbar-actions :is(.transport-trigger, .quick-trigger)";
    expect(decl(workspace, buttons, "flex")).toBe("0 0 30px");
    expect(decl(workspace, buttons, "width")).toBe("30px");
  });

  it("replaces only the dotted viewport background with the I7 workspace", () => {
    const viewport = ".canvas-viewport";
    expect(decl(css, viewport, "background-color")).toBe("var(--i7-workspace-fallback)");
    expect(decl(css, viewport, "background-image")).toBe("var(--i7-workspace-bg)");
    const body = rule(css, viewport).body;
    expect(body).not.toContain("#cbc4b2");
    expect(body).not.toContain("18px");
    expect(decl(css, viewport, "grid-template-rows")).toBe("auto auto minmax(0, 1fr) auto");
  });

  it("uses the cold-white shell material with a solid fallback and blur support", () => {
    const shells = ".zoom-cluster, .rotation-cluster";
    expect(decl(css, shells, "background")).toBe("var(--i7-shell-solid)");
    expect(decl(css, shells, "border")).toBe("1px solid var(--i7-shell-border)");
    expect(decl(css, shells, "border-radius")).toBe("var(--i7-radius-shell)");
    expect(decl(css, shells, "box-shadow")).toBe("var(--i7-shell-shadow)");
    expect(css).toMatch(/@supports \(\(backdrop-filter: blur\(1px\)\) or \(-webkit-backdrop-filter: blur\(1px\)\)\)/);
    const blurRule = rulesFor(css, shells).find(item => declarations(item.body).has("backdrop-filter"));
    expect(blurRule).toBeTruthy();
    const blur = declarations(blurRule!.body);
    expect(blur.get("background")).toBe("var(--i7-shell-bg)");
    expect(blur.get("-webkit-backdrop-filter")).toBe("var(--i7-glass)");
    expect(blur.get("backdrop-filter")).toBe("var(--i7-glass)");
    expect(decl(css, ".rotation-cluster", "overflow")).toBe("visible");
  });

  it("keeps layout, hit sizes, wrapping and typography while clarifying labels", () => {
    expect(decl(css, ".canvas-actions", "flex-wrap")).toBe("wrap");
    expect(decl(css, ".zoom-cluster", "flex-wrap")).toBe("wrap");
    expect(decl(css, ".zoom-cluster", "overflow")).toBe("hidden");

    const rotate = ".rotate-paper";
    expect(decl(css, rotate, "min-height")).toBe("35px");
    expect(decl(css, rotate, "padding")).toBe("3px 8px");
    expect(decl(css, rotate, "font")).toBe("600 12px var(--font-ui)");

    const zoomButton = ".zoom-cluster button";
    expect(decl(css, zoomButton, "width")).toBe("34px");
    expect(decl(css, zoomButton, "height")).toBe("32px");
    expect(decl(css, zoomButton, "color")).toBe("var(--i7-text-2)");
    expect(decl(css, zoomButton, "border-right")).toBe("1px solid var(--i7-divider)");

    const zoomText = ".zoom-cluster button.zoom-text";
    expect(decl(css, zoomText, "min-width")).toBe("43px");
    expect(decl(css, zoomText, "padding")).toBe("0 6px");
    expect(decl(css, zoomText, "font-size")).toBe("12px");

    const ratio = ".zoom-cluster .z";
    expect(decl(css, ratio, "width")).toBe("52px");
    expect(decl(css, ratio, "font-size")).toBe("12.5px");
    expect(decl(css, ratio, "font-variant-numeric")).toBe("tabular-nums");
    expect(decl(css, ratio, "color")).toBe("var(--i7-text)");
  });

  it("uses enabled-only hover, independent 2px focus, disabled token and no press shift", () => {
    const zoomHover = ".zoom-cluster button:hover:enabled";
    expect(decl(css, zoomHover, "background")).toBe("var(--i7-hover)");
    expect(decl(css, zoomHover, "color")).toBe("var(--i7-text)");
    expect(decl(css, ".rotate-paper:hover:enabled", "background")).toBe("var(--i7-hover)");
    expect(decl(css, ".rotate-paper:disabled", "color")).toBe("var(--i7-text-disabled)");
    expect(decl(css, ".zoom-cluster button:disabled", "color")).toBe("var(--i7-text-disabled)");
    expect(css).not.toMatch(/\.zoom-cluster button:hover\s*\{/);
    expect(css).not.toMatch(/\.rotate-paper:hover\s*\{/);

    const focusSelector = ".rotate-paper:focus-visible, .zoom-cluster button:focus-visible";
    expect(decl(css, focusSelector, "outline")).toBe("2px solid var(--i7-focus)");
    expect(decl(css, focusSelector, "outline-offset")).toBe("-2px");
    expect(ruleDeclarations(css, focusSelector).has("background")).toBe(false);
    expect(ruleDeclarations(css, focusSelector).has("color")).toBe(false);
    expect(tools).not.toMatch(/\btranslate\(/);
    expect(tools).not.toContain("var(--red)");

    const icon = read("src/components/ControlIcon.svelte");
    expect(icon).toContain('stroke="currentColor"');
    expect(styleOf(icon)).not.toMatch(/(?:^|\n)\s*color\s*:/);
  });

  it("references defined I7 tokens without local fallback copies", () => {
    for (const style of [css, rotationCss]) {
      expect(style).not.toMatch(/var\(\s*--i7-[a-z0-9-]+\s*,/i);
      for (const match of style.matchAll(/--i7-[a-z0-9-]+/gi)) {
        expect(tokenNames.has(match[0]), match[0]).toBe(true);
      }
    }
  });
});

describe("I7 RotationOptions menu style and preserved interaction", () => {
  const source = read("src/components/RotationOptions.svelte");
  const css = styleOf(source);

  it("styles the menu as a near-opaque cold-white shell without clipping", () => {
    expect(decl(css, ".options", "overflow")).toBe("visible");
    expect(decl(css, ".launcher", "padding")).toBe("0 5px");
    expect(decl(css, ".launcher", "border-left")).toBe("1px solid var(--i7-divider)");
    expect(decl(css, "button", "font")).toBe("600 12px var(--font-ui)");

    const menu = '[role="menu"]';
    expect(decl(css, menu, "position")).toBe("absolute");
    expect(decl(css, menu, "z-index")).toBe("10");
    expect(decl(css, menu, "bottom")).toBe("calc(100% + 5px)");
    expect(decl(css, menu, "background")).toBe("var(--i7-dialog)");
    expect(decl(css, menu, "border")).toBe("1px solid var(--i7-menu-border)");
    expect(decl(css, menu, "border-radius")).toBe("var(--i7-radius-menu)");
    expect(decl(css, menu, "box-shadow")).toBe("var(--i7-shell-shadow)");
    expect(decl(css, menu, "overflow")).toBe("visible");
    expect(css).not.toContain("--i7-menu-solid");
    expect(css).toMatch(/@supports \(\(backdrop-filter: blur\(1px\)\) or \(-webkit-backdrop-filter: blur\(1px\)\)\)/);
    const blurRule = rulesFor(css, menu).find(item => declarations(item.body).has("backdrop-filter"));
    expect(blurRule).toBeTruthy();
    const blur = declarations(blurRule!.body);
    expect(blur.get("background")).toBe("var(--i7-menu-bg)");
    expect(blur.get("-webkit-backdrop-filter")).toBe("var(--i7-glass)");
    expect(blur.get("backdrop-filter")).toBe("var(--i7-glass)");
  });

  it("separates expanded launcher from checked rows and keeps checked hover unchanged", () => {
    const expandedSelector = '.launcher[aria-expanded="true"], .launcher[aria-expanded="true"]:hover:enabled';
    const expanded = rule(css, expandedSelector);
    expect(expanded.selectors).toEqual([
      '.launcher[aria-expanded="true"]',
      '.launcher[aria-expanded="true"]:hover:enabled',
    ]);
    expect(declarations(expanded.body).get("background")).toBe("var(--i7-open-bg)");
    expect(declarations(expanded.body).get("color")).toBe("var(--i7-selected-text)");

    const checkedSelector =
      '[role="menuitemradio"][aria-checked="true"], [role="menuitemradio"][aria-checked="true"]:hover:enabled';
    const checked = rule(css, checkedSelector);
    expect(checked.selectors).toContain('[role="menuitemradio"][aria-checked="true"]');
    expect(checked.selectors).toContain('[role="menuitemradio"][aria-checked="true"]:hover:enabled');
    const checkedStyles = declarations(checked.body);
    expect(checkedStyles.get("background")).toBe("var(--i7-open-bg)");
    expect(checkedStyles.get("color")).toBe("var(--i7-selected-text)");
    expect(checkedStyles.get("box-shadow")).toBe("inset 0 0 0 1px var(--i7-selected-border)");
    expect(checked.body).not.toContain("--i7-hover");

    const checkedRules = cssRules(css).filter(item =>
      item.selectors.some(selector => selector.includes('aria-checked="true"') && !selector.includes(":not(")));
    expect(checkedRules).toHaveLength(1);
    for (const checkedRule of checkedRules) {
      expect(declarations(checkedRule.body).get("background")).toBe("var(--i7-open-bg)");
    }

    const unselectedHover = '[role="menuitemradio"]:not([aria-checked="true"]):hover:enabled';
    expect(decl(css, unselectedHover, "background")).toBe("var(--i7-hover)");
    expect(decl(css, unselectedHover, "color")).toBe("var(--i7-text)");
    expect(decl(css, "span", "color")).toBe("var(--i7-selected-text)");
    expect(css).not.toContain("var(--red)");
  });

  it("keeps enabled-only hover, focus ring and disabled color", () => {
    expect(decl(css, "button:hover:enabled", "background")).toBe("var(--i7-hover)");
    expect(decl(css, "button:disabled", "color")).toBe("var(--i7-text-disabled)");
    expect(decl(css, "button:focus-visible", "outline")).toBe("2px solid var(--i7-focus)");
    const focus = ruleDeclarations(css, "button:focus-visible");
    expect(focus.get("outline-offset")).toBe("-2px");
    expect(focus.has("background")).toBe(false);
    expect(focus.has("color")).toBe(false);
    expect(css).not.toMatch(/button:hover\s*\{/);
    expect(css).not.toMatch(/\btranslate\(/);
  });

  let component: ReturnType<typeof mount> | undefined;
  afterEach(() => {
    if (component) unmount(component);
    component = undefined;
    document.body.innerHTML = "";
  });
  async function settle() {
    await tick();
    await new Promise(resolve => setTimeout(resolve, 0));
    await tick();
  }
  function mountOptions(props: { disabled?: boolean; always?: boolean; labels?: typeof labelFlipText.zh_cn } = {}) {
    component = mount(RotationOptions, {
      target: document.body,
      props: {
        labels: props.labels ?? labelFlipText.zh_cn,
        always: props.always ?? false,
        disabled: props.disabled ?? false,
      },
    });
    flushSync();
    return document.querySelector<HTMLButtonElement>(".options .launcher")!;
  }
  const keydown = (key: string) =>
    new KeyboardEvent("keydown", { key, bubbles: true, cancelable: true });

  it("keeps keyboard open, checked state, arrow navigation, selection and Escape refocus", async () => {
    const launcher = mountOptions();
    expect(launcher.getAttribute("aria-haspopup")).toBe("menu");
    expect(launcher.getAttribute("aria-expanded")).toBe("false");
    launcher.click();
    await settle();
    expect(launcher.getAttribute("aria-expanded")).toBe("true");
    const items = [...document.querySelectorAll<HTMLButtonElement>('[role="menuitemradio"]')];
    expect(items.map(item => item.getAttribute("aria-checked"))).toEqual(["true", "false"]);
    expect(document.activeElement).toBe(items[0]);
    expect(items[0].querySelector('svg[data-hugeicon="check"]')).toBeTruthy();
    expect(items[1].querySelector("svg")).toBeNull();

    items[0].dispatchEvent(keydown("ArrowDown"));
    expect(document.activeElement).toBe(items[1]);
    items[1].dispatchEvent(keydown("Escape"));
    await settle();
    expect(document.querySelector('[role="menu"]')).toBeNull();
    expect(document.activeElement).toBe(launcher);

    launcher.click();
    await settle();
    const reopened = [...document.querySelectorAll<HTMLButtonElement>('[role="menuitemradio"]')];
    reopened[1].click();
    await settle();
    expect(document.querySelector('[role="menu"]')).toBeNull();
    expect(document.activeElement).toBe(launcher);
    launcher.click();
    await settle();
    const selected = [...document.querySelectorAll<HTMLButtonElement>('[role="menuitemradio"]')];
    expect(selected.map(item => item.getAttribute("aria-checked"))).toEqual(["false", "true"]);
    expect(selected[1].querySelector('svg[data-hugeicon="check"]')).toBeTruthy();
  });

  it("keeps labels, outside dismissal and disabled non-opening behavior", async () => {
    const launcher = mountOptions({ labels: labelFlipText.en });
    expect(launcher.getAttribute("aria-label")).toBe("Rotation settings");
    launcher.click();
    await settle();
    expect(document.querySelector('[role="menu"]')?.textContent?.replace(/\s+/g, " ").trim())
      .toBe("Ask every time Rotate together by default");
    document.body.dispatchEvent(new Event("pointerdown", { bubbles: true }));
    await settle();
    expect(document.querySelector('[role="menu"]')).toBeNull();
    expect(launcher.getAttribute("aria-expanded")).toBe("false");
    unmount(component!);
    component = undefined;
    document.body.innerHTML = "";

    const disabled = mountOptions({ disabled: true });
    expect(disabled.disabled).toBe(true);
    disabled.click();
    await settle();
    expect(disabled.getAttribute("aria-expanded")).toBe("false");
    expect(document.querySelector('[role="menu"]')).toBeNull();
  });
});

describe("I7 view controls and independent desktop toolbar layout", () => {
  const workspace = read("src/styles/workspace.css");
  const appCss = styleOf(read("src/App.svelte"));
  const rail = read("src/components/ToolRail.svelte");
  const narrowWorkspace = mediaBlock(workspace, "max-width: 1199px");

  it("aligns the desktop view controls with the edit strip above the symmetric footer", () => {
    expect(decl(workspace, "#app .app", "--foot")).toBe("54px");
    expect(decl(workspace, "#app .app", "--inset")).toBe("15px");
    expect(decl(workspace, "#app .app", "--view-width")).toBe("214px");
    const actions = ruleDeclarations(workspace, "#app .canvas-actions");
    expect(actions.get("position")).toBe("absolute");
    expect(actions.get("left")).toBe("max(var(--inset), (100% - var(--bar)) / 2 - var(--view-width) - 16px)");
    expect(actions.get("width")).toBe("var(--view-width)");
    expect(decl(workspace, "#app .app", "--edit-height")).toBe("68px");
    expect(actions.get("height")).toBe("var(--edit-height)");
    expect(actions.get("height")).toBe(decl(workspace, "#app .edit-strip", "height"));
    expect(actions.get("bottom")).toBe("var(--foot)");
    expect(Number(actions.get("z-index"))).toBeGreaterThan(0);
    const footer = ruleDeclarations(workspace, "#app footer.status");
    expect(footer.get("height")).toBe("var(--foot)");
    expect(footer.get("padding")).toBe("0 var(--inset)");
    expect(footer.get("grid-template-columns")).toBe("minmax(0,1fr) auto minmax(0,1fr)");
    expect(decl(workspace, "#app .assist", "grid-column")).toBe("2");
    expect(decl(workspace, "#app .assist", "justify-content")).toBe("center");
    expect(decl(workspace, "#app .document-status", "grid-column")).toBe("3");
    expect(decl(workspace, "#app .document-status", "justify-content")).toBe("flex-end");
    // Both controls end exactly where the status row starts.
    expect(actions.get("bottom")).toBe(footer.get("height"));
    // The edit strip stays centered; the view controls follow its left edge.
    expect(decl(workspace, "#app .app", "--bar")).toBe("clamp(720px, 100% - 566px, 800px)");
    for (const width of [1200, 1210, 1280, 1366, 1440, 1920]) {
      const editLeft = (width - Math.max(720, Math.min(800, width - 566))) / 2;
      const viewLeft = Math.max(15, editLeft - 214 - 16);
      expect(viewLeft).toBeGreaterThanOrEqual(15);
      expect(editLeft - (viewLeft + 214)).toBe(width === 1200 ? 11 : 16);
    }
  });

  it("reserves usable desktop inspector space while the notice stack can scroll with the shell", () => {
    const editor = "#app .app:has(> .browser-warning-region > *)";
    expect(decl(workspace, "#app:has(> .app > .browser-warning-region > *)", "overflow-y")).toBe("auto");
    expect(decl(workspace, editor, "height")).toBe("auto");
    expect(decl(workspace, editor, "min-height")).toBe("100%");
    expect(decl(workspace, editor + " .main", "flex")).toBe("1 0 160px");
  });

  it("keeps the existing narrow and compact layouts unchanged", () => {
    const narrowApp = ruleDeclarations(narrowWorkspace, "#app .app");
    expect(narrowApp.get("--inset")).toBe("10px");
    expect(narrowApp.get("--foot")).toBe("78px");
    expect(narrowApp.get("--edit-height")).toBe("60px");
    expect(decl(narrowWorkspace, "#app footer.status", "grid-template-columns")).toBe(
      "var(--view-width) minmax(0,1fr) minmax(220px,1fr)",
    );
    const narrowActions = ruleDeclarations(narrowWorkspace, "#app .canvas-actions");
    expect(narrowActions.get("left")).toBe("var(--inset)");
    expect(decl(narrowWorkspace, "#app .topbar", "column-gap")).toBe("0");
    expect(decl(narrowWorkspace, "#app .topbar-menu", "justify-self")).toBe("stretch");
    expect(narrowActions.get("bottom")).toBe("6px");
    expect(narrowActions.get("height")).toBe("66px");
    expect(6 + 66).toBeLessThan(78);

    const compactWorkspace = mediaBlock(workspace, "max-width: 768px");
    expect(decl(compactWorkspace, "#app .edit-strip", "order")).toBe("-1");
    expect(decl(compactWorkspace, "#app .status .assist", "display")).toBe("flex");
  });

  it("sizes the menu to its contents beside the logo without moving devices or the edit strip", () => {
    expect(decl(workspace, "#app .topbar", "grid-template-columns")).toBe(
      "max-content minmax(0,1fr) max(283px, (100% - 800px) / 2)",
    );
    expect(decl(workspace, "#app .topbar", "column-gap")).toBe("24px");
    expect(decl(workspace, "#app .topbar-menu", "justify-self")).toBe("start");
    expect(decl(workspace, "#app .topbar-menu", "max-width")).toBe("100%");
    expect(decl(workspace, "#app .topbar-actions", "justify-self")).toBe("end");
    expect(decl(workspace, "#app .edit-strip", "width")).toBe("var(--bar)");
    expect(decl(workspace, "#app .edit-strip", "align-self")).toBe("center");
    for (const width of [1200, 1280, 1366, 1440, 1920]) {
      expect(Math.max(283, (width - 800) / 2)).toBe((width - Math.min(800, width - 566)) / 2);
    }
    expect(appCss).toMatch(/\.document-menu, \.printer-menu\s*\{[^}]*position:\s*fixed/s);
    expect(appCss).toMatch(/\.document-menu\s*\{[^}]*max-height:\s*calc\(100dvh - 12px\)/s);
    expect(appCss).toMatch(/\.document-menu\s*\{[^}]*overflow-y:\s*auto/s);
  });

  it("removes every retired rail auxiliary rule so the bottom-left holds only view actions", () => {
    expect(rulesFor(workspace, "#app .rail .aux")).toHaveLength(0);
    expect(rulesFor(workspace, "#app .rail .aux-tool")).toHaveLength(0);
    expect(rail).not.toMatch(/class="aux"|\.aux\s*\{|data-aux=/);
  });
});

describe("topbar language control", () => {
  const source = read("src/components/TopbarLanguage.svelte");
  const appSource = read("src/App.svelte");
  const css = styleOf(source);

  it("uses the confirmed 1x22 divider, 108px trigger and topbar-only placement", () => {
    const sep = ruleDeclarations(css, ".locale-sep");
    expect(sep.get("flex")).toBe("none");
    expect(sep.get("align-self")).toBe("center");
    expect(sep.get("width")).toBe("1px");
    expect(sep.get("height")).toBe("22px");
    expect(sep.get("margin-inline")).toBe("6px");
    expect(sep.get("background")).toBe("var(--i7-divider)");
    expect(sep.get("pointer-events")).toBe("none");
    const trigger = ruleDeclarations(css, ".locale-trigger");
    expect(trigger.get("width")).toBe("108px");
    expect(trigger.get("min-width")).toBe("108px");
    expect(trigger.get("gap")).toBe("5px");
    expect(trigger.get("padding")).toBe("5px 5px");
    expect(trigger.get("border")).toBe("0");
    expect(trigger.get("border-radius")).toBe("4px");
    expect(trigger.get("background")).toBe("transparent");
    expect(trigger.get("color")).toBe("var(--i7-text-2)");
    expect(trigger.get("font-size")).toBe("14px");
    expect(trigger.get("line-height")).toBe("16px");
    expect(trigger.get("white-space")).toBe("nowrap");
    expect(decl(css, ".locale-trigger:hover", "background")).toBe("var(--i7-hover)");
    expect(decl(css, '.locale-trigger[aria-expanded="true"]', "background")).toBe("var(--i7-open-bg)");
    expect(decl(css, '.locale-trigger[aria-expanded="true"]', "color")).toBe("var(--i7-selected-text)");
    expect(decl(css, ".locale-trigger:focus-visible", "outline")).toBe("2px solid var(--i7-focus)");
    expect(decl(css, ".locale-trigger:focus-visible", "outline-offset")).toBe("-2px");

    expect(source).toContain('<span class="locale-sep" aria-hidden="true"></span>');
    expect(source).toContain('<ControlIcon name="language" size={16} />');
    expect(source).toContain('<ControlIcon name="down" size={12} />');
    expect(source).toContain('menu.style.width = width + "px"');
    expect(source).toContain("Math.min(rect.bottom + 4");
    // The language selector follows More in the topbar; About lives in More.
    expect(appSource).toContain('import TopbarLanguage from "$/components/TopbarLanguage.svelte"');
    expect(appSource).not.toContain("FooterLanguage");
    expect(appSource).toMatch(
      /<ControlIcon name="more" size=\{18\} \/>\{topbarLabels\.more\}<ControlIcon name="down" size=\{14\} \/>\s*<\/button>\s*<TopbarLanguage locale=\{statusLocale\}/,
    );
    expect(appSource).toMatch(
      /<div class="document-menu"[\s\S]*?data-more="clear"[\s\S]*?class="menu-sep"[\s\S]*?data-more="about"/,
    );
    expect(appSource).not.toMatch(/data-more="language"|language-entry|language-options|footer-language/);
  });

  it("anchors the popup below the trigger and uses the rounded box with checked highlight", () => {
    const menu = ruleDeclarations(css, ".language-menu");
    expect(menu.get("position")).toBe("fixed");
    expect(menu.get("overflow")).toBe("auto");
    expect(menu.get("z-index")).toBe("120");
    expect(menu.get("padding")).toBe("3px");
    expect(menu.get("max-height")).toBe("calc(100dvh - 12px)");
    expect(menu.get("display")).toBe("grid");
    expect(menu.get("gap")).toBe("0");
    expect(menu.get("box-sizing")).toBe("border-box");

    const popup = ":global(#app .topbar-menu > .language-menu.locale-menu)";
    expect(decl(css, popup, "border")).toBe("1px solid #afc1d7");
    expect(decl(css, popup, "border-radius")).toBe("8px");
    expect(decl(css, popup, "background")).toBe("var(--i7-dialog)");
    expect(decl(css, popup, "box-shadow")).toBe("0 1px 2px #2439570c, 0 5px 14px -6px #1b34501f");

    expect(decl(css, ".language-menu button", "height")).toBe("32px");
    expect(decl(css, ".language-menu button", "padding")).toBe("0");
    expect(decl(css, ".language-menu button", "border")).toBe("0");
    expect(decl(css, ".language-menu button", "border-radius")).toBe("6px");
    expect(decl(css, ".language-menu button", "font")).toBe("500 12px/1 var(--font-ui)");
    expect(decl(css, ".language-menu button", "color")).toBe("var(--i7-text)");
    expect(decl(css, ".language-menu button:hover", "background")).toBe("var(--i7-hover)");
    expect(decl(css, ".language-menu button:hover", "color")).toBe("var(--i7-text)");
    expect(decl(css, ".language-menu button:focus-visible", "outline")).toBe("2px solid var(--i7-focus)");
    expect(decl(css, ".language-menu button:focus-visible", "outline-offset")).toBe("-2px");
    const checked = ':global(#app .topbar-menu > .language-menu.locale-menu button:enabled[aria-checked="true"])';
    expect(decl(css, checked, "color")).toBe("var(--i7-selected-text)");
    expect(decl(css, checked, "background")).toBe("var(--i7-open-bg)");
    expect(decl(css, checked, "border-color")).toBe("var(--i7-selected-border)");
    expect(decl(css, checked, "font-weight")).toBe("600");
    expect(1 * 2 + 3 * 2 + 32 * 2).toBe(72);
  });
});
