import { expect, it } from "vitest";
import { deviceInfoDialogText } from "./device_info";
import { iconPickerText } from "./icon_picker";
import { imageImportText } from "./image_import";
import { workbookLabels } from "./workbook";

it.each(["zh_cn", "en"] as const)("keeps import and model descriptions specific (%s)", locale => {
  const zh = locale === "zh_cn";
  expect(workbookLabels[zh ? "zh-CN" : "en"].reading).toBe(zh ? "正在读取工作簿…" : "Reading workbook…");
  expect(deviceInfoDialogText[locale].rawModelMeta).toBe(zh ? "内置型号信息 JSON" : "Built-in model information JSON");
  expect(iconPickerText[locale].ownHint).toBe(zh
    ? "支持批量导入 SVG 文件。选择图标后，将作为可编辑矢量插入当前标签。"
    : "Import multiple SVG files at once. Select an icon to insert it into the current label as an editable vector.");
  const errors = imageImportText[locale];
  const external = errors["svg-external"]("sample.svg");
  expect(external).toBe(zh
    ? "“sample.svg”包含外部资源或不支持的资源引用，无法导入。"
    : '"sample.svg" contains external resources or unsupported references and cannot be imported.');
  for (const key of ["svg-unsafe", "svg-decode", "svg-too-large"] as const) {
    expect(errors[key]("sample.svg")).not.toBe(external);
  }
});
