import { readFileSync } from "node:fs";
import { describe, expect, it } from "vitest";

const source = (relative: string) =>
  readFileSync(new URL(relative, import.meta.url), "utf8");

describe("AD06 adapter consumption in real paths", () => {
  it("routes print task detection and selection through the adapter", () => {
    const printer = source("../printer.ts");
    expect(printer).toContain("detectClientPrintTaskName(printingSession.client)");
    expect(printer).toContain("resolvePrintTaskName(");
    expect(printer).not.toMatch(/\.getPrintTaskType\s*\(/);
    expect(printer).not.toMatch(/from\s+"@mmote\/niimbluelib"[\s\S]*?\bfindPrintTask\b/);
  });

  it("routes device settings transitions through the adapter snapshot", () => {
    const printer = source("../printer.ts");
    for (const helper of [
      "parseDeviceSettingsSnapshot",
      "applySettingWriteOutcome",
      "invalidateSettingValue",
      "withSettingValue",
      "deviceSettingValuesFromSnapshot",
    ]) {
      expect(printer, helper).toContain(helper);
    }
    expect(printer).not.toMatch(/printerInfo\??\.settings\s*\./);
  });

  it("keeps task, label, color and consumable mappings in adapter modules", () => {
    const printTask = source("../utils/print_task.ts");
    expect(printTask).toContain('from "$/printer-adapter/task"');
    expect(printTask).not.toMatch(/\bfindPrintTask\b|\bprintTaskNames\b/);

    const labelType = source("../utils/label_type.ts");
    expect(labelType).toContain('from "$/printer-adapter/label-type"');
    expect(labelType).not.toMatch(/\bLabelType\.Invalid\b|\bObject\.values\(LabelType\)/);

    const pageColor = source("../utils/print_page_color.ts");
    expect(pageColor).toContain('from "$/printer-adapter/task"');
    expect(pageColor).not.toMatch(/\bprintTasksCapabilities\b|\bPrintTaskCapability\b/);

    const deviceInfo = source("../utils/device_info.ts");
    expect(deviceInfo).toContain('from "$/printer-adapter/consumables"');
    expect(deviceInfo).toContain('from "$/printer-adapter/label-type"');
    expect(deviceInfo).not.toMatch(/\bLabelType\.Invalid\b/);
  });

  it("keeps both dialogs consuming the wired helpers without changing their surface", () => {
    const printDialog = source("../components/PrintDialog.svelte");
    expect(printDialog).toContain('from "$/utils/print_task"');
    expect(printDialog).toContain('from "$/utils/label_type"');
    expect(printDialog).toContain('from "$/utils/print_page_color"');
    expect(printDialog).toContain('from "$/utils/post_process_lock"');
    expect(printDialog).not.toMatch(/\bprintTasksCapabilities\b|\bfindPrintTask\b/);
    expect(printDialog).not.toMatch(/\bgetPrintTaskType\b/);

    const deviceDialog = source("../components/DeviceInfoDialog.svelte");
    expect(deviceDialog).toContain('from "$/utils/device_info"');
    // The SDK placeholder printerInfo.settings is not used as a proven value.
    expect(deviceDialog).not.toMatch(/printerInfo\??\.settings/);
  });
});
