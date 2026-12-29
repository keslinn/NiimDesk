import { describe, expect, it } from "vitest";
import { ExportedLabelTemplateSchema } from "$/types";
import { EmbeddedFontError, FontProblemError } from "$/utils/font_problems";
import { BuiltinIconFontError } from "$/icons/material_icons";
import {
  MAX_CANVAS_OBJECTS,
  MAX_COMPRESSED_FONT_BYTES,
  MAX_FONT_FILE_BYTES,
  MAX_THUMBNAIL_CHARS,
  MAX_USER_FONTS,
} from "$/utils/import_safety";
import { LabelLinkError } from "$/utils/link_problems";
import { CanvasLoadError } from "$/utils/load_problems";
import { LibraryProblemError } from "$/utils/library_problems";
import { arUcoText } from "./aruco";
import {
  startupDefaultSupersededNotice,
  startupNoticeFromDefaultError,
  startupNoticeFromDefaultRead,
  startupNoticeFromFontError,
  startupNoticeFromLinkError,
  startupNoticeText,
  startupNoticeTexts,
} from "./startup_notice";

const noticeText = (locale: "zh_cn" | "en", notice: Parameters<typeof startupNoticeText>[1]) =>
  startupNoticeText(locale, notice);

/** The real Chromium sample that showed the generic English validation text. */
const astraFixture = {
  title: "旧稿",
  label: {
    size: { width: 240, height: 96 },
    dpmm: 8,
    printDirection: "left" as const,
  },
  canvas: { version: "7.4.0", objects: [{ type: "LocalTestShape127" }] },
};

const oversizedTemplate = (width: number, height: number) =>
  ExportedLabelTemplateSchema.safeParse({
    title: "Too large",
    label: { size: { width, height }, dpmm: 8, printDirection: "left" },
    canvas: { version: "7.4.0", objects: [] },
  });

describe("startup notice link reasons", () => {
  it("localizes the share-size limit instead of prefixing the English sentence", () => {
    const notice = startupNoticeFromLinkError(new LabelLinkError(
      "Compressed shared label data is too large.",
      { code: "data-too-large", format: "compressed", maximumBytes: 4 * 1024 * 1024 },
    ));
    const zh = noticeText("zh_cn", notice);
    expect(zh).toContain("链接中的压缩后的标签数据超过 4 MiB 的分享上限");
    expect(zh).toContain("重新生成链接");
    expect(zh).not.toContain("too large");

    const en = noticeText("en", notice);
    expect(en).toContain("The compressed label data in the link is above the 4 MiB share limit");
    expect(en).toContain("create the link again");
  });

  it("localizes Base64, decompression and JSON failures and keeps the raw diagnostic", () => {
    const cases = [
      {
        problem: {
          code: "base64-invalid" as const,
          detail: "InvalidCharacterError: The string to be decoded is not correctly encoded.",
        },
        zh: "不是有效的 Base64",
        en: "not valid Base64",
        raw: "InvalidCharacterError",
      },
      {
        problem: { code: "decompress-failed" as const, detail: "TypeError: incorrect header check" },
        zh: "压缩数据无法解压",
        en: "could not be decompressed",
        raw: "incorrect header check",
      },
      {
        problem: { code: "json-invalid" as const, detail: "SyntaxError: Unexpected token '}'" },
        zh: "不是有效的 JSON",
        en: "not valid JSON",
        raw: "Unexpected token",
      },
    ];
    for (const { problem, zh, en, raw } of cases) {
      const notice = startupNoticeFromLinkError(new LabelLinkError("raw message", problem));
      expect(noticeText("zh_cn", notice)).toContain(zh);
      expect(noticeText("zh_cn", notice)).toContain(`原始诊断：${problem.detail}`);
      expect(noticeText("en", notice)).toContain(en);
      expect(noticeText("en", notice)).toContain(`Original diagnostic: ${problem.detail}`);
      expect(noticeText("zh_cn", notice)).toContain(raw);
    }
  });

  it("names the decompressed ceiling with the actual limit", () => {
    const notice = startupNoticeFromLinkError(new LabelLinkError(
      "Decompressed data exceeds the allowed size.",
      { code: "decompressed-too-large", maximumBytes: 16 * 1024 * 1024 },
    ));
    expect(noticeText("zh_cn", notice)).toContain("解压后超过 16 MiB 上限");
    expect(noticeText("en", notice)).toContain("larger than 16 MiB after decompression");
  });

  it("reuses the library file reason for a schema rejection with an exact raster cause", () => {
    const parsed = oversizedTemplate(8000, 8000);
    expect(parsed.success).toBe(false);
    const notice = startupNoticeFromLinkError(parsed.error);
    const zh = noticeText("zh_cn", notice);
    expect(zh).toContain("无法打开标签链接");
    expect(zh).toContain("标签栅格 8000 × 8000");
    expect(zh).toContain("超过 50,000,000 像素上限");
    expect(zh).toContain("请缩小标签尺寸后重试");
    expect(zh).toContain("原始校验信息");
    const en = noticeText("en", notice);
    expect(en).toContain("contains 64,000,000 pixels");
    expect(en).toContain("Reduce the label size");
    expect(en).toContain("Original validation");
  });

  it("names an unsupported Fabric object with its type and exact position", () => {
    const parsed = ExportedLabelTemplateSchema.safeParse(astraFixture);
    expect(parsed.success).toBe(false);
    if (parsed.success) return;

    const notice = startupNoticeFromLinkError(parsed.error);
    const zh = noticeText("zh_cn", notice);
    expect(zh).toContain("不支持的图形对象类型“LocalTestShape127”");
    expect(zh).toContain("位置：canvas.objects[0]");
    expect(zh).toContain("原始校验信息");
    expect(zh).toContain("Invalid or unsupported Fabric object");
    expect(zh).toContain("canvas.objects[0]");
    expect(zh).not.toContain("不支持的图形对象类型“LocalTestShape127”✖");

    const en = noticeText("en", notice);
    expect(en).toContain("unsupported graphic object type “LocalTestShape127”");
    expect(en).toContain("at canvas.objects[0]");
    expect(en).toContain("Original validation");
    expect(en).toContain("Invalid or unsupported Fabric object");

    const stored = noticeText("zh_cn", startupNoticeFromDefaultRead({
      status: "invalid",
      error: parsed.error,
      raw: JSON.stringify(astraFixture),
    }));
    expect(stored).toContain("无法加载默认模板");
    expect(stored).toContain("不支持的图形对象类型“LocalTestShape127”");
    expect(stored).toContain("位置：canvas.objects[0]");
    expect(stored).toContain("在标签库中移除或重新设置默认模板");
  });

  it("names an invalid thumbnail and the project resource ceilings", () => {
    const thumbnail = ExportedLabelTemplateSchema.safeParse({
      ...astraFixture,
      canvas: { version: "7.4.0", objects: [] },
      thumbnailBase64: "not-an-image",
    });
    expect(thumbnail.success).toBe(false);
    if (!thumbnail.success) {
      const zh = noticeText("zh_cn", startupNoticeFromLinkError(thumbnail.error));
      expect(zh).toContain("缩略图不是有效的内嵌 PNG、JPEG、GIF、BMP 或 WebP 图片数据");
      expect(zh).toContain("位置：thumbnailBase64");
      expect(zh).toContain("Invalid thumbnail data");
    }

    const objects = ExportedLabelTemplateSchema.safeParse({
      ...astraFixture,
      canvas: {
        version: "7.4.0",
        objects: Array.from({ length: MAX_CANVAS_OBJECTS + 1 }, () => ({ type: "Rect" })),
      },
    });
    expect(objects.success).toBe(false);
    if (!objects.success) {
      const zh = noticeText("zh_cn", startupNoticeFromLinkError(objects.error));
      expect(zh).toContain(`图形对象数量超过 ${MAX_CANVAS_OBJECTS} 个的上限`);
      expect(zh).toContain("位置：canvas.objects");
      expect(zh).toContain("Too big");
    }

    const oversizedThumbnail = ExportedLabelTemplateSchema.safeParse({
      ...astraFixture,
      canvas: { version: "7.4.0", objects: [] },
      thumbnailBase64: `data:image/png;base64,${"A".repeat(MAX_THUMBNAIL_CHARS)}`,
    });
    expect(oversizedThumbnail.success).toBe(false);
    if (!oversizedThumbnail.success) {
      const zh = noticeText("zh_cn", startupNoticeFromLinkError(oversizedThumbnail.error));
      expect(zh).toContain(`缩略图超过 ${MAX_THUMBNAIL_CHARS} 字符上限`);
      expect(zh).toContain("位置：thumbnailBase64");
    }

    const fontCount = ExportedLabelTemplateSchema.safeParse({
      ...astraFixture,
      canvas: { version: "7.4.0", objects: [] },
      fonts: Array.from({ length: MAX_USER_FONTS + 1 }, (_, index) => ({
        family: `Font ${index}`,
        mimeType: "font/woff2",
        gzippedDataB64: "AA",
      })),
    });
    expect(fontCount.success).toBe(false);
    if (!fontCount.success) {
      const zh = noticeText("zh_cn", startupNoticeFromLinkError(fontCount.error));
      expect(zh).toContain(`随附字体数量超过 ${MAX_USER_FONTS} 个的上限`);
      expect(zh).toContain("位置：fonts");
    }
  });

  it("reuses the ArUco text and keeps the original CanvasLoadError message", () => {
    // The canvas loader must keep the previous app sentence on `message` for
    // callers that only display it, while the startup notice can re-render the
    // shared ArUco text in the live language.
    const englishMessage = arUcoText.en.invalid;
    const notice = startupNoticeFromLinkError(new CanvasLoadError(
      englishMessage,
      englishMessage,
      { code: "aruco-invalid" },
    ));
    const zh = noticeText("zh_cn", notice);
    expect(zh).toContain("标签中的 ArUco 标记无效");
    expect(zh).toContain(arUcoText.zh_cn.invalid);
    expect(zh).toContain("链接中的标签未应用");
    // The original English diagnostic is preserved after the language switch.
    expect(zh).toContain(englishMessage);
    const en = noticeText("en", notice);
    expect(en).toContain("invalid ArUco marker");
    expect(en).toContain(arUcoText.en.invalid);
    // The same-language original is not printed twice.
    expect(en.split(arUcoText.en.invalid)).toHaveLength(2);
  });

  it("reuses the library embedded-font reason and keeps the family and native detail", () => {
    const cause = new EmbeddedFontError("Could not load embedded font: Custom Face", {
      code: "load-failed",
      families: ["Custom Face"],
      detail: "NetworkError: font fetch failed",
    });
    const notice = startupNoticeFromLinkError(cause);
    const zh = noticeText("zh_cn", notice);
    expect(zh).toContain("随附字体“Custom Face”");
    expect(zh).toContain("标签未替换");
    expect(zh).toContain("NetworkError: font fetch failed");
    const en = noticeText("en", notice);
    expect(en).toContain("The embedded font “Custom Face”");
    expect(en).toContain("Original diagnostic: NetworkError: font fetch failed");
  });

  it("names the compressed and decompressed embedded-font ceilings in a link notice", () => {
    const cases = [
      {
        failure: {
          code: "font-too-large" as const,
          stage: "compressed" as const,
          family: "StoredFixture127",
          maximumBytes: MAX_COMPRESSED_FONT_BYTES,
          detail: "Compressed font data is too large.",
        },
        zhCause: "随附字体“StoredFixture127”的压缩数据超过 1,500,000 字节上限",
        enCause: "The compressed data for the embedded font “StoredFixture127” is larger than 1,500,000 bytes",
      },
      {
        failure: {
          code: "font-too-large" as const,
          stage: "decompressed" as const,
          family: "ReviewFont127",
          maximumBytes: MAX_FONT_FILE_BYTES,
          detail: "DecompressionLimitError: Decompressed data exceeds the allowed size.",
        },
        zhCause: "随附字体“ReviewFont127”解压后超过 4 MiB 上限",
        enCause: "The embedded font “ReviewFont127” is larger than 4 MiB after decompression",
      },
    ];
    for (const { failure, zhCause, enCause } of cases) {
      const notice = startupNoticeFromLinkError(new EmbeddedFontError(
        `Could not prepare embedded font ${failure.family}`,
        failure,
      ));
      const zh = noticeText("zh_cn", notice);
      expect(zh).toContain("无法打开标签链接");
      expect(zh).toContain(zhCause);
      expect(zh).toContain("换用更小的字体或移除");
      expect(zh).toContain(`原始诊断：${failure.detail}`);
      const en = noticeText("en", notice);
      expect(en).toContain("The label link could not be opened");
      expect(en).toContain(enCause);
      expect(en).toContain("Use a smaller font or remove");
      expect(en).toContain(`Original diagnostic: ${failure.detail}`);
    }
  });

  it("names a canvas decode cause even after the library open wrapper", () => {
    const cause = new CanvasLoadError(
      "The label contains objects that could not be loaded: broken image payload",
      "broken image payload",
    );
    const direct = noticeText("zh_cn", startupNoticeFromLinkError(cause));
    expect(direct).toContain("链接中的标签含有无法加载的对象");
    expect(direct).toContain("原始诊断：broken image payload");

    const wrapped = new LibraryProblemError(
      "The label could not be opened: broken image payload",
      { code: "open-failed", detail: "broken image payload" },
      { cause },
    );
    const zh = noticeText("zh_cn", startupNoticeFromLinkError(wrapped));
    expect(zh).toContain("链接中的标签含有无法加载的对象");
    expect(zh).toContain("原始诊断：broken image payload");
    expect(zh).not.toContain("无法打开标签：");
    const en = noticeText("en", startupNoticeFromLinkError(wrapped));
    expect(en).toContain("objects that could not be loaded");
    expect(en).toContain("Original diagnostic: broken image payload");
  });

  it("names the bundled icon font instead of the generic open failure", () => {
    const original = new Error("The font resource failed");
    const cause = new BuiltinIconFontError("The bundled icon font did not load.", {
      cause: original,
    });
    // The identifiable error itself carries the original browser cause.
    expect(noticeText("zh_cn", startupNoticeFromLinkError(cause)))
      .toContain("已停用的内置图标字体");
    expect(noticeText("en", startupNoticeFromLinkError(cause)))
      .toContain("retired built-in icon font");

    // An outer LibraryProblemError and one more wrapper must not hide it.
    const wrapped = new LibraryProblemError(
      "The label could not be opened: icons",
      { code: "open-failed", detail: "icons" },
      { cause },
    );
    const deeper = new Error("outer wrapper", { cause: wrapped });
    expect(noticeText("zh_cn", startupNoticeFromLinkError(wrapped)))
      .toContain("已停用的内置图标字体");
    expect(noticeText("zh_cn", startupNoticeFromLinkError(deeper)))
      .toContain("已停用的内置图标字体");
  });

  it("localizes a document that changed while the link was being prepared", () => {
    const notice = startupNoticeFromLinkError(new LibraryProblemError(
      "The document changed while the label was being prepared",
      { code: "document-changed" },
    ));
    expect(noticeText("zh_cn", notice)).toContain("准备标签时文档发生了变化");
    expect(noticeText("zh_cn", notice)).toContain("未替换任何内容");
    expect(noticeText("en", notice)).toContain("The document changed while the label was being prepared");
    expect(noticeText("en", notice)).toContain("nothing was replaced");
  });

  it("reuses the localized font manager reason for a full font store", () => {
    const cause = new FontProblemError("A browser profile can store at most 16 custom fonts.", {
      code: "font-limit",
      maximum: 16,
    });
    const wrapped = new LibraryProblemError(
      "The label could not be opened: A browser profile can store at most 16 custom fonts.",
      { code: "open-failed", detail: "A browser profile can store at most 16 custom fonts." },
      { cause },
    );
    const zh = noticeText("zh_cn", startupNoticeFromLinkError(wrapped));
    expect(zh).toContain("链接中的随附字体未能准备");
    expect(zh).toContain("每个浏览器配置最多可保存 16 个自定义字体");
    expect(zh).toContain("链接中的标签未应用");
    expect(zh).not.toContain("A browser profile");
    const en = noticeText("en", startupNoticeFromLinkError(wrapped));
    expect(en).toContain("A browser profile can store at most 16 custom fonts");
  });

  it("keeps an unexpected open failure and its raw text", () => {
    const notice = startupNoticeFromLinkError(new Error("Fabric exploded"));
    expect(noticeText("zh_cn", notice)).toBe("无法打开标签链接：Fabric exploded");
    expect(noticeText("en", notice)).toBe("The label link could not be opened: Fabric exploded");
  });
});

describe("startup default and font notices", () => {
  it("explains an unreadable stored default template and keeps the browser text", () => {
    const notice = startupNoticeFromDefaultRead({
      status: "unreadable",
      error: new Error("SecurityError: storage access denied"),
    });
    const zh = noticeText("zh_cn", notice);
    expect(zh).toContain("无法读取浏览器中保存的默认模板");
    expect(zh).toContain("SecurityError: storage access denied");
    expect(zh).toContain("本地存储");
    expect(noticeText("en", notice)).toContain("Check that this site is allowed to use local storage");
  });

  it("localizes invalid JSON and points at the Library actions", () => {
    const notice = startupNoticeFromDefaultRead({
      status: "invalid",
      error: new SyntaxError("Unexpected token 'b', \"{broken\" is not valid JSON"),
      raw: "{broken",
    });
    expect(noticeText("zh_cn", notice)).toContain("不是有效的 JSON");
    expect(noticeText("zh_cn", notice)).toContain("在标签库中移除或重新设置默认模板");
    expect(noticeText("zh_cn", notice)).toContain("原始诊断：SyntaxError: Unexpected token");
    expect(noticeText("en", notice)).toContain("Remove or reset the default template in the Library");
  });

  it("reuses the library structure reason for an invalid stored template", () => {
    const parsed = oversizedTemplate(8000, 8000);
    expect(parsed.success).toBe(false);
    const notice = startupNoticeFromDefaultRead({
      status: "invalid",
      error: parsed.error,
      raw: "{}",
    });
    const zh = noticeText("zh_cn", notice);
    expect(zh).toContain("无法加载默认模板");
    expect(zh).toContain("超过 50,000,000 像素上限");
    expect(zh).toContain("原始校验信息");
    expect(noticeText("en", notice)).toContain("The default template could not be loaded");
  });

  it("localizes preparation failures and the superseded reason", () => {
    const canvas = startupNoticeFromDefaultError(
      new CanvasLoadError("objects could not be loaded", "Image is missing"),
    );
    expect(noticeText("zh_cn", canvas)).toContain("仍使用内置示例标签");
    expect(noticeText("zh_cn", canvas)).toContain("原始诊断：Image is missing");
    expect(noticeText("en", canvas)).toContain("the built-in starter label is still open");

    const fontStore = startupNoticeFromDefaultError(new FontProblemError(
      "The stored font list changed. Please try again.",
      { code: "storage-changed" },
    ));
    expect(noticeText("zh_cn", fontStore)).toContain("默认模板中的随附字体未能准备");
    expect(noticeText("zh_cn", fontStore)).toContain("另一个窗口发生了变化");

    const superseded = noticeText("zh_cn", startupDefaultSupersededNotice);
    expect(superseded).toContain("加载期间标签已被修改");
    expect(superseded).toContain("未替换任何内容");
    expect(noticeText("en", startupDefaultSupersededNotice))
      .toContain("Nothing was replaced, so your changes were kept");
  });

  it("names the compressed and decompressed embedded-font ceilings in a stored-default notice", () => {
    const cases = [
      {
        failure: {
          code: "font-too-large" as const,
          stage: "compressed" as const,
          family: "StoredFixture127",
          maximumBytes: MAX_COMPRESSED_FONT_BYTES,
          detail: "Compressed font data is too large.",
        },
        zhCause: "随附字体“StoredFixture127”的压缩数据超过 1,500,000 字节上限",
        enCause: "The compressed data for the embedded font “StoredFixture127” is larger than 1,500,000 bytes",
      },
      {
        failure: {
          code: "font-too-large" as const,
          stage: "decompressed" as const,
          family: "ReviewFont127",
          maximumBytes: MAX_FONT_FILE_BYTES,
          detail: "DecompressionLimitError: Decompressed data exceeds the allowed size.",
        },
        zhCause: "随附字体“ReviewFont127”解压后超过 4 MiB 上限",
        enCause: "The embedded font “ReviewFont127” is larger than 4 MiB after decompression",
      },
    ];
    for (const { failure, zhCause, enCause } of cases) {
      const notice = startupNoticeFromDefaultError(new EmbeddedFontError(
        `Could not prepare embedded font ${failure.family}`,
        failure,
      ));
      const zh = noticeText("zh_cn", notice);
      expect(zh).toContain("无法加载默认模板");
      expect(zh).toContain(zhCause);
      expect(zh).toContain("换用更小的字体或移除");
      expect(zh).toContain(`原始诊断：${failure.detail}`);
      const en = noticeText("en", notice);
      expect(en).toContain("The default template could not be loaded");
      expect(en).toContain(enCause);
      expect(en).toContain("Use a smaller font or remove");
      expect(en).toContain(`Original diagnostic: ${failure.detail}`);
    }
  });

  it("localizes the startup user-font failure and keeps the raw reason", () => {
    const notice = startupNoticeFromFontError(new Error("NetworkError: font fetch failed"));
    const zh = noticeText("zh_cn", notice);
    expect(zh).toContain("无法准备用户字体");
    expect(zh).toContain("NetworkError: font fetch failed");
    expect(zh).toContain("自定义字体");
    const en = noticeText("en", notice);
    expect(en).toContain("User fonts could not be prepared");
    expect(en).toContain("Repair or remove the affected font in Custom fonts");
  });
});

describe("startup notice paper table validation", () => {
  const baseTable = {
    type: "PaperTable",
    cells: [["a", "b"], ["c", "d"], ["e", "f"]],
    columnWidths: [120, 120],
    rowHeights: [60, 60, 60],
    width: 240,
    height: 180,
    fontFamily: "Noto Sans Variable",
    fontSize: 16,
    fontWeight: "normal",
    fontStyle: "normal",
    underline: false,
    textAlign: "left",
    lineHeight: 1.2,
    strokeWidth: 2,
    fill: "#000000",
    stroke: "#000000",
    left: 200,
    top: 120,
  };
  const template = (object: Record<string, unknown>) => ({
    title: "Broken table",
    label: { printDirection: "top", dpmm: 8, size: { width: 400, height: 240 } },
    canvas: { version: "7.4.0", objects: [object] },
  });

  it("localizes table schema rejections for links and stored defaults with the exact structural reason", () => {
    const cases = [
      {
        object: { ...baseTable, cells: [["a", "b"], ["wrong"], ["e", "f"]] },
        zh: [/第 2 行/, /1 个单元格/, /应为 2 个/],
        en: /row 2 has 1 cell, expected 2/,
      },
      {
        object: { ...baseTable, rowHeights: [60, 0, 60] },
        zh: [/第 2 行/, /行高/, /有限正数/],
        en: /row 2 height must be a finite positive number/,
      },
      {
        object: { ...baseTable, columnWidths: [120] },
        zh: [/列宽必须包含 2 个正数/, /当前为 1 个/],
        en: /columnWidths must contain 2 positive numbers \(found 1\)/,
      },
      {
        object: { ...baseTable, cells: [["x".repeat(4097), "b"], ["c", "d"], ["e", "f"]] },
        zh: [/第 1 行第 1 列/, /4097 个字符/, /4096 个字符上限/],
        en: /cell 1,1 exceeds 4096 characters \(found 4097\)/,
      },
    ];
    for (const item of cases) {
      const raw = JSON.stringify(template(item.object));
      const parsed = ExportedLabelTemplateSchema.safeParse(JSON.parse(raw));
      expect(parsed.success).toBe(false);
      if (parsed.success) continue;
      const linkNotice = startupNoticeFromLinkError(parsed.error);
      const defaultNotice = startupNoticeFromDefaultRead({
        status: "invalid",
        error: parsed.error,
        raw,
      });
      for (const notice of [linkNotice, defaultNotice]) {
        const zh = noticeText("zh_cn", notice);
        expect(zh).toMatch(/无法(打开标签链接|加载默认模板)/);
        expect(zh).toContain("纸面表格对象结构无效");
        for (const pattern of item.zh) expect(zh).toMatch(pattern);
        expect(zh).toContain("位置：canvas.objects[0]");
        expect(zh).toContain("原始校验信息");
        expect(zh).toContain("Invalid or unsupported Fabric object");
        const en = noticeText("en", notice);
        expect(en).toMatch(/The label link could not be opened|The default template could not be loaded/);
        expect(en).toContain("a paper table object has invalid structure");
        expect(en).toMatch(item.en);
        expect(en).toContain("at canvas.objects[0]");
        expect(en).toContain("Original validation");
        expect(en).toContain("Invalid or unsupported Fabric object");
      }
    }
  });

  it("keeps structured table reasons and the raw diagnostic for canvas load failures", () => {
    const problem = { code: "row-length-mismatch" as const, row: 2, actual: 1, expected: 2 };
    const raw = "Invalid table structure: row 2 has 1 cells, expected 2.";
    const link = startupNoticeFromLinkError(new CanvasLoadError(raw, raw, {
      code: "table-invalid",
      problem,
    }));
    const stored = startupNoticeFromDefaultError(new CanvasLoadError(raw, raw, {
      code: "table-invalid",
      problem,
    }));
    for (const notice of [link, stored]) {
      const zh = noticeText("zh_cn", notice);
      expect(zh).toContain("纸面表格结构无效：第 2 行有 1 个单元格，应为 2 个");
      expect(zh).toContain(`原始诊断：${raw}`);
      const en = noticeText("en", notice);
      expect(en).toContain("paper table structure is invalid: row 2 has 1 cell, expected 2");
      expect(en).toContain(`Original diagnostic: ${raw}`);
    }
  });
});

describe("startup notice controls", () => {
  it("gives the close control a live localized name", () => {
    expect(startupNoticeTexts.zh_cn.dismiss).toBe("关闭");
    expect(startupNoticeTexts.zh_cn.dismissLabel).toBe("关闭提示");
    expect(startupNoticeTexts.en.dismiss).toBe("Dismiss");
    expect(startupNoticeTexts.en.dismissLabel).toBe("Dismiss notice");
  });
});
