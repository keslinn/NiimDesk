// @vitest-environment happy-dom
import { createHash } from "node:crypto";
import { readFileSync } from "node:fs";
import { flushSync, mount, unmount } from "svelte";
import { expect, it } from "vitest";
import { controlIcons, type ControlIconName } from "$/icons/hugeicons";
import ControlIcon from "./ControlIcon.svelte";

it("pins the 55 remaining approved Stroke Rounded outlines and the native select indicator", () => {
  expect(controlIcons).not.toHaveProperty("shortcuts");
  const original = Object.fromEntries(Object.entries(controlIcons).slice(0, 55));
  expect(createHash("sha256").update(JSON.stringify(original)).digest("hex"))
    .toBe("8f37d6b22f826d7a9501101fbb348074862c6979e4fbde2daf66f045bf895b09");
  const dropdown = readFileSync("src/assets/chevron-down.svg", "utf8");
  expect(dropdown).toContain(`d="${controlIcons.down[0].d}"`);
  expect(dropdown).toContain('stroke-width="2"');
  expect(dropdown).toContain('viewBox="0 0 24 24"');
});

it("pins the nine additional R11 outlines from Hugeicons Free 4.5.0 and reuses AlignLeft", () => {
  const extra = Object.entries(controlIcons).slice(55, 64);
  expect(extra.map(([name]) => name)).toEqual([
    "alignCenterH", "alignRight", "alignTop", "alignCenterV", "alignBottom", "gapH", "gapV", "quickRow", "quickColumn",
  ]);
  expect(createHash("sha256").update(JSON.stringify(Object.fromEntries(extra))).digest("hex"))
    .toBe("0eac8a365371eb929edc6e20aa567d06931e97d37a48fcec9e039ba2b22cab9d");
  expect(readFileSync("THIRD_PARTY_NOTICES.md", "utf8")).toContain("67 selected SVG outlines");
});

it("pins the R12 ArrowDown02Icon from Hugeicons Free 4.5.0", () => {
  expect(Object.keys(controlIcons).slice(64)).toEqual(["feed", "unlock", "paperRect"]);
  expect(createHash("sha256").update(JSON.stringify(controlIcons.feed)).digest("hex"))
    .toBe("3778b4bb1d2774e5f54e61ea9a19f50847b5cb3a38816890eaf0a5decd740e55");
});

it("pins LockKeyholeOpenIcon from Hugeicons Free 4.5.0", () => {
  expect(createHash("sha256").update(JSON.stringify(controlIcons.unlock)).digest("hex"))
    .toBe("62bc9c7ce0ca5e5a13f79f45fc4981d623139e1f94a8ab4af6a90c77566b376a");
});

it("fits the straight ApiGatewayIcon rectangle to the existing paper icon height", () => {
  const original = "M18 17L18 7L6 7L6 17L18 17Z";
  const scaled = original.replace(/\d+/g, n => String((120 + (Number(n) - 12) * 16) / 10));
  expect(controlIcons.paperRect).toEqual([{ d: scaled }]);
  expect(controlIcons.rect[0].d).not.toBe(scaled);
});

it("renders every outline as decorative native SVG with one shared stroke", async () => {
  const target = document.createElement("div");
  for (const name of Object.keys(controlIcons) as ControlIconName[]) {
    const component = mount(ControlIcon, { target, props: { name } });
    flushSync();
    const svg = target.querySelector("svg")!;
    expect(svg.namespaceURI).toBe("http://www.w3.org/2000/svg");
    expect(svg.getAttribute("data-hugeicon")).toBe(name);
    expect(svg.getAttribute("aria-hidden")).toBe("true");
    expect(svg.getAttribute("stroke")).toBe("currentColor");
    expect(svg.getAttribute("stroke-width")).toBe("2");
    expect(svg.getAttribute("fill")).toBe("none");
    expect(svg.children.length).toBeGreaterThan(0);
    expect([...svg.children].map(node => {
      expect(node.localName).toMatch(/^(path|circle|ellipse)$/);
      return Object.fromEntries([...node.attributes].map(attr => [attr.name, attr.value]));
    }), name).toEqual(controlIcons[name]);
    await unmount(component);
  }
});
