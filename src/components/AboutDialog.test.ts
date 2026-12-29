// @vitest-environment happy-dom
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { flushSync, mount, tick, unmount } from "svelte";
import { fromStore, writable } from "svelte/store";
import AboutDialog from "./AboutDialog.svelte";
import { aboutInfo } from "$/about";
import { aboutText } from "$/locale/about";
import packageJson from "../../package.json";

let component: ReturnType<typeof mount>;

const mountDialog = async (
  labels: typeof aboutText.en | typeof aboutText.zh_cn,
  version = "0.1.0",
  initiallyOpen = true,
) => {
  const open = fromStore(writable(initiallyOpen));
  const onClose = vi.fn(() => {
    open.current = false;
  });
  component = mount(AboutDialog, {
    target: document.body,
    props: {
      get open() { return open.current; },
      set open(value) { open.current = value; },
      labels,
      version,
      onClose,
    },
  });
  flushSync();
  await tick();
  return { open, onClose };
};

const dialog = () => document.querySelector<HTMLElement>('[role="dialog"]');
const closeButton = () => document.querySelector<HTMLButtonElement>('[role="dialog"] header button')!;
const links = () => [...document.querySelectorAll<HTMLAnchorElement>('[role="dialog"] a')];
const noticesDetails = () => document.querySelector<HTMLDetailsElement>('[role="dialog"] details.notices')!;


const noticeSection = (text: string, heading: string, nextHeading: string) => {
  const start = text.indexOf(heading);
  const end = text.indexOf(nextHeading);
  expect(start).toBeGreaterThanOrEqual(0);
  expect(end).toBeGreaterThan(start);
  return text.slice(start, end);
};

beforeEach(() => {
  document.body.innerHTML = "";
  vi.stubEnv("VITE_NIIMDECK_NOTICES_URL", "");
  vi.stubEnv("VITE_NIIMDECK_VERSION", undefined);
  vi.stubEnv("VITE_NIIMDESK_INTERNAL_VERSION", undefined);
});

afterEach(() => {
  if (component) unmount(component);
  vi.restoreAllMocks();
  vi.unstubAllEnvs();
});

describe("AboutDialog", () => {
  it("shows the Chinese product name, preview version, technical details and acknowledgements", async () => {
    await mountDialog(aboutText.zh_cn);

    const root = dialog()!;
    expect(root.getAttribute("aria-modal")).toBe("true");
    expect(root.getAttribute("aria-labelledby")).toBe("about-title");
    expect(root.getAttribute("aria-describedby")).toBe("about-summary");
    expect(root.getAttribute("lang")).toBe("zh-CN");
    expect(document.querySelector("#about-title")?.textContent).toBe("关于");
    expect(document.querySelector(".product strong img")?.getAttribute("alt")).toBe("NiimDesk");
    expect(document.querySelector(".product > strong + .edition")?.textContent?.trim()).toBe("开发预览版");
    const summary = document.querySelector("#about-summary")?.textContent ?? "";
    expect(summary).toBe("在浏览器中设计和预览标签，直接用精臣打印机打印。");
    expect(root.querySelector(".sources")).toBeNull();
    expect(root.querySelector(".technical")?.textContent).toContain("NiimDesk 基于 LabelDesk 和 NiimBlue 开源项目开发");
    expect(summary).not.toContain("开发预览版");
    expect(summary).not.toContain("不是上游 LabelDesk 网站");
    expect(closeButton().getAttribute("aria-label")).toBe("关闭关于 NiimDesk");
    expect(document.activeElement).toBe(closeButton());

    const terms = [...document.querySelectorAll<HTMLElement>(".build dt")].map(node => node.textContent);
    expect(terms).toEqual([
      "打印 SDK",
      "编辑器基础",
      "上游源码",
    ]);
    const values = [...document.querySelectorAll<HTMLElement>(".build dd")];
    expect(root.querySelector(".product > strong + .edition")?.textContent).toBe("开发预览版");
    expect(values[1].textContent?.trim()).toBe("LabelDesk 0.1.0");
    const upstream = values[2].querySelector("a")!;
    expect(upstream.textContent?.trim()).toBe("NiimBlue 937200f");
    expect(upstream.href).toBe(aboutInfo.upstreamUrl);
    expect(values[0].textContent?.trim()).toBe("NiimBlueLib 0.50.1");
    const text = document.body.textContent ?? "";
    expect(text).toContain("Fabric.js");
    expect(text).toContain("Hugeicons");
    expect(text).toContain("开源许可与致谢");
    expect(text).not.toContain("需要联网");
    expect(text).toContain("标签图标素材来源与许可");
    expect(text).not.toContain("模拟设备");
    expect(root.querySelector(".edition")?.textContent?.trim()).toBe("开发预览版");
    expect(text).not.toContain("实机打印待验证");
    expect(text).toContain("标签需手动保存。已保存的标签存储在当前浏览器中。建议定期导出备份。");
    expect(text).toContain("导入的字体和自有图标保存在当前浏览器中。Excel 和 CSV 批量数据在本地处理，无需上传。");
    expect(text).toContain("NiimDesk 不主动收集用户数据或上传标签内容。分享链接包含标签及勾选的数据和字体，请谨慎转发。");
    expect(text).not.toContain("Rafal Stolarek");
    expect(text).not.toContain("上游作者");
    expect(links().map(link => link.href)).toEqual([aboutInfo.upstreamUrl, aboutInfo.editorLicense, aboutInfo.upstreamLicense]);

    // The internal build has no personal profile, so neither optional field
    // may add a heading, a value, or a blank row.
    expect(aboutInfo.developer).toBe("");
    expect(aboutInfo.maintainer).toBe("");
    expect(terms).not.toContain("开发者");
    expect(terms).not.toContain("维护者");
    expect(values).toHaveLength(terms.length);
    expect(values.every(value => (value.textContent ?? "").trim() !== "")).toBe(true);
  });

  it("shows complete English labels for the same facts", async () => {
    await mountDialog(aboutText.en, "9.8.7");

    expect(document.querySelector("#about-title")?.textContent).toBe("About");
    expect(document.querySelector(".product strong img")?.getAttribute("alt")).toBe("NiimDesk");
    expect(document.querySelector(".product > strong + .edition")?.textContent?.trim()).toBe("Development Preview");
    expect(dialog()?.getAttribute("lang")).toBe("en");
    expect(closeButton().getAttribute("aria-label")).toBe("Close About NiimDesk");
    const terms = [...document.querySelectorAll<HTMLElement>(".build dt")].map(node => node.textContent);
    expect(terms).toEqual([
      "Printing SDK",
      "Editor base",
      "Upstream source",
    ]);
    const values = [...document.querySelectorAll<HTMLElement>(".build dd")].map(node => node.textContent?.trim());
    expect(document.querySelector(".product > strong + .edition")?.textContent).toBe("Development Preview");
    expect(values).toEqual(["NiimBlueLib 0.50.1", "LabelDesk 9.8.7", "NiimBlue 937200f"]);
    const text = document.body.textContent ?? "";
    expect(text).toContain("Open-source licenses and acknowledgements");
    const summary = document.querySelector("#about-summary")?.textContent ?? "";
    expect(summary).toBe("Design and preview labels in your browser and print directly with a NIIMBOT printer.");
    expect(document.querySelector(".sources")).toBeNull();
    expect(document.querySelector(".technical")?.textContent).toContain("based on the open-source projects LabelDesk and NiimBlue");
    expect(summary).not.toContain("Development Preview");
    expect(summary).not.toContain("not the upstream");
    expect(text).not.toContain("simulated device");
    expect(dialog()!.querySelector(".edition")?.textContent?.trim()).toBe("Development Preview");
    expect(text).not.toContain("Physical printer verification pending");
    expect(text).toContain("not affiliated with, endorsed by, or sponsored by");
    expect(text).not.toContain("require internet access");
    expect(text).toContain("Save labels manually. Saved labels stay in this browser. Export backups regularly.");
    expect(text).toContain("Imported fonts and your own icons stay in this browser. Excel and CSV data are processed locally");
    expect(text).toContain("NiimDesk does not collect user data or upload label content. Shared links contain the label and any data and fonts you select.");
    expect(text).not.toContain("Rafal Stolarek");
    expect(text).not.toContain("The LabelDesk editor base is by Rafal Stolarek");
    expect(text).not.toContain("Developer");
    expect(text).not.toContain("Maintainer");
  });

  it("keeps both offline wordmarks accessible and the About heading in its original case", async () => {
    await mountDialog(aboutText.en);
    const logos = [...document.querySelectorAll<HTMLImageElement>(".product img")];
    expect(logos.map(img => img.alt)).toEqual(["NiimDesk", "NiimDesk"]);
    expect(logos.map(img => [img.classList.contains("on-light"), img.classList.contains("on-dark")]))
      .toEqual([[true, false], [false, true]]);
    expect(logos.map(img => [img.getAttribute("width"), img.getAttribute("height")])).toEqual([
      ["615", "112"], ["615", "112"],
    ]);
    const logoSources = logos.map(img => img.getAttribute("src") ?? "");
    expect(logoSources.every(src => !src.startsWith("data:"))).toBe(true);
    expect(logoSources.map(src => src.split("?")[0].split("/").pop())).toEqual([
      "niimdesk-logo.svg", "niimdesk-logo-on-dark.svg",
    ]);

    const { readFileSync } = await import("node:fs");
    const aboutSource = readFileSync("src/components/AboutDialog.svelte", "utf8");
    expect(aboutSource.match(/\bh2\s*\{[^}]*\}/)?.[0]).not.toContain("text-transform");
    const brandSource = readFileSync("src/components/BrandLogo.svelte", "utf8")
      .replace(/\s+/g, " ");
    expect(brandSource).toContain("$/assets/niimdesk-logo.svg");
    expect(brandSource).toContain("$/assets/niimdesk-logo-on-dark.svg");
    expect(brandSource).toContain("img { display: block; width: 100%; height: auto; }");
    expect(brandSource).toContain(
      '.on-dark, :global(html[data-theme="dark"]) .on-light { display: none; }',
    );
    expect(brandSource).toContain(
      ':global(html[data-theme="dark"]) .on-dark { display: block; }',
    );
    expect(brandSource).not.toContain("prefers-color-scheme");
  });

  it("uses the LabelDesk package version, local LICENSE author and Git-verifiable upstream files", async () => {
    expect(aboutInfo.libraryVersion).toBe(packageJson.dependencies["@mmote/niimbluelib"]);
    expect(packageJson.license).toBe("MIT");
    expect(aboutInfo.upstreamCommit).toMatch(/^[0-9a-f]{40}$/);
    expect(aboutInfo.upstreamUrl).toContain(aboutInfo.upstreamCommit);
    expect(aboutInfo.upstreamShortCommit).toBe("937200f");
    expect(aboutInfo.editorLicense).toBe("https://github.com/Keralots/LabelDesk/blob/f48540d21cbd9608fa4f03c9a061b6881e3c5cec/LICENSE");
    expect(aboutInfo.upstreamLicense).toBe(`https://github.com/MultiMote/niimblue/blob/${aboutInfo.upstreamCommit}/LICENSE`);

    const { readFileSync } = await import("node:fs");
    const localLicense = readFileSync("LICENSE", "utf8");
    expect(localLicense).toContain("MIT License");
    expect(localLicense).toContain("Copyright (c) 2026 Rafal Stolarek");
  });

  it("closes from the close button and the backdrop but not from inside the body", async () => {
    const { onClose } = await mountDialog(aboutText.en);
    dialog()!.querySelector(".body")!.dispatchEvent(new MouseEvent("click", { bubbles: true }));
    expect(onClose).not.toHaveBeenCalled();

    closeButton().click();
    flushSync();
    await tick();
    expect(onClose).toHaveBeenCalledTimes(1);
    expect(dialog()).toBeNull();

    const reopened = await mountDialog(aboutText.en);
    document.querySelector(".backdrop")!.dispatchEvent(new MouseEvent("click", { bubbles: true }));
    flushSync();
    await tick();
    expect(reopened.onClose).toHaveBeenCalledTimes(1);
    expect(dialog()).toBeNull();
  });

  it("closes with Escape from a focused control inside the dialog", async () => {
    const { onClose } = await mountDialog(aboutText.zh_cn);
    const event = new KeyboardEvent("keydown", { key: "Escape", bubbles: true, cancelable: true });
    closeButton().dispatchEvent(event);
    flushSync();
    await tick();

    expect(event.defaultPrevented).toBe(true);
    expect(onClose).toHaveBeenCalledTimes(1);
    expect(dialog()).toBeNull();
  });

  it("wraps Tab at the last visible control through three independent sections", async () => {
    await mountDialog(aboutText.en);
    const notices = noticesDetails();
    const technical = dialog()!.querySelector<HTMLDetailsElement>("details.technical")!;
    const credits = dialog()!.querySelector<HTMLDetailsElement>("details.credits")!;
    const lastSummary = credits.querySelector("summary")!;
    expect(technical.nextElementSibling).toBe(notices);
    expect(notices.nextElementSibling).toBe(credits);
    expect(technical.querySelector("summary")!.textContent).toBe("Version and technical information");
    expect(lastSummary.textContent).toBe("Label icon sources and licenses");
    expect([notices.open, technical.open, credits.open]).toEqual([false, false, false]);

    const tab = (from: HTMLElement, shiftKey = false) => {
      from.focus();
      const event = new KeyboardEvent("keydown", { key: "Tab", shiftKey, bubbles: true, cancelable: true });
      from.dispatchEvent(event);
      return event.defaultPrevented;
    };
    expect(tab(closeButton(), true)).toBe(true);
    expect(document.activeElement).toBe(lastSummary);
    expect(tab(lastSummary)).toBe(true);
    expect(document.activeElement).toBe(closeButton());

    notices.open = true;
    const license = notices.querySelector<HTMLAnchorElement>("a")!;
    expect(license.textContent).toBe(aboutText.en.editorLicense);
    expect(tab(license)).toBe(false);
    expect(tab(lastSummary, true)).toBe(false);
    expect(tab(lastSummary)).toBe(true);

    technical.open = true;
    const pinned = technical.querySelector<HTMLAnchorElement>("a")!;
    expect(tab(pinned)).toBe(false);
    expect(tab(lastSummary)).toBe(true);
    expect(document.activeElement).toBe(closeButton());
    expect(credits.querySelector("a")).toBeNull();
    lastSummary.click();
    await vi.waitFor(() => expect(credits.querySelector("a")).toBeTruthy());
    const sources = credits.querySelectorAll<HTMLAnchorElement>("a");
    expect(sources).toHaveLength(190);
    expect(credits.textContent).toContain("Developer board");
    expect(tab(lastSummary)).toBe(false);
    expect(tab(sources[189])).toBe(true);
    expect(document.activeElement).toBe(closeButton());
    expect(tab(closeButton(), true)).toBe(true);
    expect(document.activeElement).toBe(sources[189]);

    technical.open = false;
    expect(credits.open).toBe(true);
    expect(tab(closeButton(), true)).toBe(true);
    expect(document.activeElement).toBe(sources[189]);
    lastSummary.click();
    await vi.waitFor(() => expect(credits.querySelector("a")).toBeNull());
    expect(tab(closeButton(), true)).toBe(true);
    expect(document.activeElement).toBe(lastSummary);
    expect(tab(lastSummary)).toBe(true);
    expect(document.activeElement).toBe(closeButton());
  });

  it.each([aboutText.zh_cn, aboutText.en])("links to named upstream licenses without embedding texts ($lang)", async labels => {
    await mountDialog(labels);
    const details = noticesDetails();
    expect(details.open).toBe(false);
    const summary = details.querySelector("summary")!;
    expect(summary.textContent).toBe(labels.acknowledgements);
    summary.click();
    flushSync();
    expect(details.open).toBe(true);
    expect(details.querySelector("pre")).toBeNull();
    expect(dialog()!.textContent).not.toMatch(/Ko-fi|Lucide|MIT License|Permission is hereby granted|OPEN FONT LICENSE/i);
    expect(details.textContent).toContain(labels.attribution);
    expect(dialog()!.textContent!.split(labels.attribution)).toHaveLength(2);
    const technical = dialog()!.querySelector(".technical")!;
    expect(technical.querySelector("h3")?.textContent).toBe(labels.privacyTitle);
    expect(technical.textContent).toContain(labels.privacy);
    expect(technical.textContent).toContain(labels.sharing);
    expect(closeButton().hasAttribute("title")).toBe(false);
    const anchors = [...details.querySelectorAll("a")];
    expect(anchors.map(a => [a.textContent, a.href])).toEqual([
      [labels.editorLicense, aboutInfo.editorLicense],
      [labels.upstreamLicense, aboutInfo.upstreamLicense],
    ]);
    for (const link of links()) {
      expect(link.target).toBe("_blank");
      expect(link.rel).toBe("noopener noreferrer");
    }
    for (const shiftKey of [true, false]) {
      const link = anchors[shiftKey ? 1 : 0];
      link.focus();
      const event = new KeyboardEvent("keydown", { key: "Tab", shiftKey, bubbles: true, cancelable: true });
      link.dispatchEvent(event);
      expect(event.defaultPrevented).toBe(false);
    }
  });

  it("only shows the project link for an explicit GitHub file URL", async () => {
    const url = "https://github.com/example/fixture/blob/v1/THIRD_PARTY_NOTICES.md";
    vi.stubEnv("VITE_NIIMDECK_NOTICES_URL", url);
    await mountDialog(aboutText.en);
    const link = noticesDetails().querySelector("a")!;
    expect(link.textContent).toBe(aboutText.en.projectNotices);
    expect(link.href).toBe(url);
    expect(link.rel).toBe("noopener noreferrer");
    expect(links()).toHaveLength(4);
  });

  it.each(["bad url", "javascript:alert(1)", "https://github.com.example/org/repo/blob/main/LICENSE",
    "https://user@github.com/org/repo/blob/v1/LICENSE", "https://github.com/org/repo"])
  ("keeps the editor usable with an invalid project link %s", async value => {
    vi.stubEnv("VITE_NIIMDECK_NOTICES_URL", value);
    await mountDialog(aboutText.zh_cn);
    expect(links().map(a => a.href)).toEqual([aboutInfo.upstreamUrl, aboutInfo.editorLicense, aboutInfo.upstreamLicense]);
  });

  it("keeps the applicable third-party texts in the distribution file", async () => {
    const { readFileSync } = await import("node:fs");
    const source = readFileSync("THIRD_PARTY_NOTICES.md", "utf8");
    expect(source).not.toMatch(/Lucide|Feather|src\/assets\/aruco\.svg/i);
    expect(source).toContain("Copyright (c) 2024 MultiMote");
    expect(source).toContain("Noto Sans SC");
    expect(source).toContain("SIL OPEN FONT LICENSE Version 1.1");
    expect(source).toContain("Material Design Icons SVG v7.4.47");
    expect(source).toContain("## Material Icons (filled)");
    const hugeicons = noticeSection(source, "## Hugeicons Free Stroke Rounded", "## JsBarcode");
    expect(hugeicons).toContain("@hugeicons/core-free-icons 4.5.0");
    expect(hugeicons).toContain("Copyright (c) 2025 Hugeicons");
    expect(hugeicons).toContain("Permission is hereby granted, free of charge");
    expect(source).toContain("## JsBarcode 3.12.3");
    expect(source).toContain("Apache License");
    expect(source).toContain("Copyright (c) 2016 Johan Lindell");

    const aruco = noticeSection(source, "## ArUco marker dictionaries", "## Hugeicons Free Stroke Rounded");
    expect(aruco).toContain("src/fabric-object/aruco.ts");
    expect(aruco).toContain("first 50");
    expect(aruco).toContain("OpenCV");
    expect(aruco).toContain("arucogen");
    expect(aruco).toContain("https://github.com/okalachev/arucogen");
    expect(aruco).toContain("opencv_contrib/modules/aruco/src/predefined_dictionaries.hpp");
    expect(aruco).toContain("OpenCV 4.12.0");
    expect(aruco).toContain("3-clause BSD License");
    expect(aruco).toContain("By downloading, copying, installing or using the software you agree to this");
    expect(aruco).toContain("Copyright (C) 2013, OpenCV Foundation, all rights reserved.");
    expect(aruco).toContain("Third party copyrights are property of their respective owners.");
    expect(aruco).toContain("Redistributions of source code must retain the above copyright notice");
    expect(aruco).toContain("Neither the names of the copyright holders nor the names of the contributors");
    expect(aruco).toContain("the use of this software, even if advised of the possibility of such damage.");
    expect(aruco).toContain("Copyright (c) 2018 Oleg Kalachev");
    expect(aruco).toContain("Permission is hereby granted, free of charge, to any person obtaining a copy");
    expect(aruco).toContain("OUT OF OR IN CONNECTION WITH THE SOFTWARE OR THE USE OR OTHER DEALINGS IN THE");
    expect(aruco).toContain("Apache License 2.0");
    expect(aruco).toContain("Material Icons above");
  });

  it("shows the localized unavailable label when the build has no version", async () => {
    await mountDialog(aboutText.zh_cn, "");
    expect(document.querySelectorAll(".technical dd")[1]?.textContent?.trim()).toBe("不可用");
  });

  it.each([aboutText.zh_cn, aboutText.en])("numbers only the preview line ($lang)", async labels => {
    vi.stubEnv("VITE_NIIMDECK_VERSION", "  ");
    vi.stubEnv("VITE_NIIMDESK_INTERNAL_VERSION", "D002");
    await mountDialog(labels);
    const root = dialog()!;
    expect(root.querySelector(".product > strong + .edition")?.textContent).toBe(`${labels.editionValue} D002`);
    expect(root.querySelector(".edition")?.textContent?.trim()).toBe(`${labels.editionValue} D002`);
    expect(root.textContent).not.toMatch(/实机打印待验证|Physical printer verification pending/);
    expect(root.querySelectorAll(".edition")).toHaveLength(1);
    expect(root.textContent?.match(/D002/g)).toHaveLength(1);
    expect([...root.querySelectorAll(".technical dd")].map(node => node.textContent?.trim()))
      .toEqual(["NiimBlueLib 0.50.1", "LabelDesk 0.1.0", "NiimBlue 937200f"]);
  });

  it.each(["", "D000", "D01", "D0001", "d012", "V002", "D12a", "D002 ", " D002", "D002\n"])
  ("ignores malformed internal number %j", async value => {
    vi.stubEnv("VITE_NIIMDESK_INTERNAL_VERSION", value);
    await mountDialog(aboutText.en);
    expect(dialog()!.querySelector(".product > strong + .edition")?.textContent).toBe("Development Preview");
    expect(dialog()!.querySelector(".edition")?.textContent?.trim()).toBe("Development Preview");
  });

  it.each(["D001", "D010", "D100", "D999", "D1000", "D10000"])("keeps canonical %s", async value => {
    vi.stubEnv("VITE_NIIMDESK_INTERNAL_VERSION", value);
    await mountDialog(aboutText.zh_cn);
    expect(dialog()!.querySelector(".product > strong + .edition")?.textContent).toBe(`开发预览版 ${value}`);
  });

  it.each([aboutText.zh_cn, aboutText.en])("gives product releases priority ($lang)", async labels => {
    vi.stubEnv("VITE_NIIMDECK_VERSION", " 2.3.4 ");
    vi.stubEnv("VITE_NIIMDESK_INTERNAL_VERSION", "D002");
    await mountDialog(labels, "0.1.0");
    expect(dialog()!.querySelector(".product > strong + .edition")?.textContent).toBe("2.3.4");
    expect(dialog()!.querySelectorAll(".edition")).toHaveLength(1);
    expect(dialog()!.textContent).not.toMatch(/实机打印待验证|Physical printer verification pending/);
    expect(dialog()!.textContent).not.toContain(labels.editionValue);
    expect(dialog()!.textContent).not.toContain("D002");
    expect(dialog()!.querySelectorAll(".technical dd")[1]?.textContent).toBe("LabelDesk 0.1.0");
  });

  it.each([["v1.0.0", "1.0.0"], ["V2.1", "2.1"], ["1.0.0-beta", "Development Preview D002"]])
  ("shows only a numeric release without promoting a prerelease: %s", async (version, expected) => {
    vi.stubEnv("VITE_NIIMDECK_VERSION", version);
    vi.stubEnv("VITE_NIIMDESK_INTERNAL_VERSION", "D002");
    await mountDialog(aboutText.en);
    expect(dialog()!.querySelector(".product")?.textContent?.trim()).toBe(expected);
  });

  it("does not render while closed", async () => {
    await mountDialog(aboutText.en, "0.1.0", false);
    expect(dialog()).toBeNull();
  });
});
