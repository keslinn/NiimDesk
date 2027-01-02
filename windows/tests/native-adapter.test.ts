// @vitest-environment happy-dom
import { afterEach, describe, expect, it, vi } from "vitest";
import { readFileSync, writeFileSync } from "node:fs";
import { resolve, win32 } from "node:path";
import { pathToFileURL } from "node:url";
import {
  applyNativeDevices, applyNativeTransports, nativeSerialPlugin,
} from "../native/vite-plugin.mjs";
import {
  applyNativeIndexCsp, extractIndexCsp, removeStageDir, stageNativeSource, REPO_ROOT,
} from "../scripts/lib/frontend-stage.mjs";

const devicesSource = readFileSync(resolve(REPO_ROOT, "src", "printer-adapter", "devices.ts"), "utf8");
const transportsSource = readFileSync(resolve(REPO_ROOT, "src", "printer-adapter", "transports.ts"), "utf8");

afterEach(() => {
  document.body.innerHTML = "";
  delete (window as unknown as { __TAURI__?: unknown }).__TAURI__;
  delete (navigator as unknown as { serial?: unknown }).serial;
});

describe("native-only Vite adapter transformation", () => {
  it("adds the native picker branch only in the isolated Native transform", () => {
    const output = applyNativeDevices(devicesSource);
    expect(output).toContain('import { chooseWindowsPort, WindowsSerialPort, windowsSerialInvoke } from "./windows-serial";');
    expect(output).toContain("const invoke = windowsSerialInvoke();");
    expect(output).toContain("const port = await chooseWindowsPort(invoke);");
    expect(output).toContain("if (!port) throw new BrowserPickerCancelled();");
    expect(output).toContain("return new WindowsSerialPort(invoke, port);");
    expect(output.match(/windowsSerialInvoke\(\)/g)).toHaveLength(1);
    expect(output).toContain("navigator as unknown as { serial?: { requestPort: () => Promise<SerialPortLike> } }");
    expect(output).not.toContain("../../src/printer-adapter");
    expect(devicesSource).not.toContain("windows-serial");
  });

  it("adds native serial capability detection only in the Native transform", () => {
    const output = applyNativeTransports(transportsSource);
    expect(output).toContain('import { windowsSerialInvoke } from "./windows-serial";');
    expect(output).toContain("webSerial: windowsSerialInvoke() !== undefined || NiimbotSerialClient.isAvailable(),");
    expect(output.match(/windowsSerialInvoke\(\)/g)).toHaveLength(1);
    expect(transportsSource).not.toContain("windows-serial");
  });

  it("refuses double application and missing anchors", () => {
    expect(() => applyNativeDevices(applyNativeDevices(devicesSource))).toThrow(/already contains/);
    expect(() => applyNativeTransports(applyNativeTransports(transportsSource))).toThrow(/already contains/);
    expect(() => applyNativeDevices("export const x = 1;\n")).toThrow(/anchor missing/);
    expect(() => applyNativeTransports("export const x = 1;\n")).toThrow(/anchor missing/);
  });

  it("normalizes Windows paths on both sides for forward-slash Vite IDs with queries and enforces stage scope", () => {
    const stageRoot = "C:\\repo\\LabelDesk-I7\\windows\\.stage\\native";
    const plugin = nativeSerialPlugin({ stageRoot, variant: "native", pathApi: win32 });
    const devicesId = "C:/repo/LabelDesk-I7/windows/.stage/native/src/printer-adapter/devices.ts?t=1700000000000";
    const transportsId = "C:/repo/LabelDesk-I7/windows/.stage/native/src/printer-adapter/transports.ts?import&v=2";

    expect(plugin.transform(devicesSource, "C:/repo/LabelDesk-I7/windows/.stage/native-other/src/printer-adapter/devices.ts")).toBeNull();
    expect(plugin.transform(devicesSource, "C:/repo/LabelDesk-I7/windows/.stage/other/src/printer-adapter/devices.ts")).toBeNull();
    expect(plugin.transform(devicesSource, "D:/elsewhere/src/printer-adapter/devices.ts?v=1")).toBeNull();
    expect(plugin.transform(devicesSource, "C:/repo/LabelDesk-I7/windows/.stage/native/src/printer-adapter/devices.ts.bak")).toBeNull();
    expect(plugin.transform(devicesSource, "C:/repo/LabelDesk-I7/windows/.stage/native/src/main.ts")).toBeNull();

    const devices = plugin.transform(devicesSource, devicesId);
    expect(devices).not.toBeNull();
    expect(devices.code).toContain('import { chooseWindowsPort, WindowsSerialPort, windowsSerialInvoke } from "./windows-serial";');
    expect(devices.code).toContain("const port = await chooseWindowsPort(invoke);");
    const transports = plugin.transform(transportsSource, transportsId);
    expect(transports).not.toBeNull();
    expect(transports.code).toContain("webSerial: windowsSerialInvoke() !== undefined || NiimbotSerialClient.isAvailable(),");
    expect(() => plugin.generateBundle()).not.toThrow();

    const casePlugin = nativeSerialPlugin({ stageRoot: "C:\\repo\\LabelDesk-I7\\windows\\.stage\\native", variant: "native", pathApi: win32 });
    expect(casePlugin.transform(devicesSource, "c:/repo/labeldesk-i7/windows/.stage/native/src/printer-adapter/devices.ts?raw")).not.toBeNull();
    expect(casePlugin.transform(transportsSource, "c:/repo/labeldesk-i7/windows/.stage/native/src/printer-adapter/transports.ts?raw")).not.toBeNull();
    expect(() => casePlugin.generateBundle()).not.toThrow();

    const backslashPlugin = nativeSerialPlugin({ stageRoot: "C:/repo/LabelDesk-I7/windows/.stage/native", variant: "native", pathApi: win32 });
    expect(backslashPlugin.transform(devicesSource, "C:\\repo\\LabelDesk-I7\\windows\\.stage\\native\\src\\printer-adapter\\devices.ts?t=1")).not.toBeNull();
    expect(backslashPlugin.transform(transportsSource, "C:\\repo\\LabelDesk-I7\\windows\\.stage\\native\\src\\printer-adapter\\transports.ts?t=2")).not.toBeNull();
    expect(() => backslashPlugin.generateBundle()).not.toThrow();
  });

  it("is available only to the Native variant and fails when required files are absent", () => {
    expect(() => nativeSerialPlugin({ stageRoot: "/tmp/stage", variant: "standard" })).toThrow(/Native build/);
    expect(() => nativeSerialPlugin({})).toThrow(/stageRoot/);
    const plugin = nativeSerialPlugin({ stageRoot: resolve(REPO_ROOT, "windows", ".stage", "missing-test-stage") });
    expect(() => plugin.buildStart()).toThrow(/windows-serial\.ts/);
  });

  it("adds only the exact HTTPS IPC origin to the Native staged index CSP", () => {
    const sourceIndex = readFileSync(resolve(REPO_ROOT, "index.html"), "utf8");
    const baseCsp = extractIndexCsp(sourceIndex);
    expect(baseCsp).toContain("connect-src 'self'");
    expect(baseCsp).not.toMatch(/ipc:|ipc\.localhost/i);
    const nativeIndex = applyNativeIndexCsp(sourceIndex);
    const nativeCsp = extractIndexCsp(nativeIndex);
    expect(nativeCsp).toBe(baseCsp.replace(
      "connect-src 'self'", "connect-src 'self' https://ipc.localhost",
    ));
    expect(nativeCsp).not.toMatch(/\bipc:|http:\/\/ipc\.localhost/);
    expect(() => applyNativeIndexCsp(nativeIndex)).toThrow(/already contains/);
    expect(() => applyNativeIndexCsp("<html></html>")).toThrow(/missing or not unique/);
    const stage = stageNativeSource({
      stageDir: resolve(REPO_ROOT, "windows", ".stage", `test-csp-${process.pid}`),
    });
    try {
      expect(extractIndexCsp(readFileSync(resolve(stage, "index.html"), "utf8"))).toBe(nativeCsp);
      expect(readFileSync(resolve(REPO_ROOT, "index.html"), "utf8")).toBe(sourceIndex);
    } finally {
      removeStageDir(stage);
    }
  });

  it("makes the transformed staged adapters use native selection when __TAURI__ exists", async () => {
    const stage = stageNativeSource({
      stageDir: resolve(REPO_ROOT, "windows", ".stage", `test-native-${process.pid}`),
    });
    try {
      const stagedDevices = resolve(stage, "src", "printer-adapter", "devices.ts");
      const stagedTransports = resolve(stage, "src", "printer-adapter", "transports.ts");
      writeFileSync(stagedDevices, applyNativeDevices(readFileSync(stagedDevices, "utf8")));
      writeFileSync(stagedTransports, applyNativeTransports(readFileSync(stagedTransports, "utf8")));
      const devices = await import(`${pathToFileURL(stagedDevices).href}?t=${Date.now()}`);
      const transports = await import(`${pathToFileURL(stagedTransports).href}?t=${Date.now()}`);
      const invoke = vi.fn(async (command: string) => {
        if (command === "serial_ports") {
          return {
            ports: [{ name: "COM3", descriptions: ["B3S_P LABEL PRINTER"], readings: [] }],
            unmatched: [],
            errors: [],
          };
        }
        if (command === "serial_open") return 1;
        if (command === "serial_close") return undefined;
        if (command === "serial_read") return [];
        if (command === "serial_write") return undefined;
        throw new Error(command);
      });
      (window as unknown as { __TAURI__: unknown }).__TAURI__ = { core: { invoke } };
      const text = { lostDuringSetup: "connection lost during setup" };

      const detected = transports.detectTransports();
      expect(detected.transports.webSerial).toBe(true);
      expect(invoke).not.toHaveBeenCalled();

      const cancelled = devices.requestSerialPortOwned(text);
      await vi.waitFor(() => expect(document.querySelector(".windows-serial-picker[open]")).not.toBeNull());
      document.querySelector<HTMLButtonElement>(".windows-serial-picker footer button[type=button]")!.click();
      await expect(cancelled).rejects.toBeInstanceOf(devices.BrowserPickerCancelled);
      expect(invoke.mock.calls.map(([cmd]) => cmd)).toEqual(["serial_ports"]);

      const picked = devices.requestSerialPortOwned(text);
      await vi.waitFor(() => expect(document.querySelector(".windows-serial-picker[open]")).not.toBeNull());
      const radio = document.querySelector<HTMLInputElement>(".windows-serial-picker input")!;
      radio.click();
      radio.form!.dispatchEvent(new Event("submit"));
      const owned = await picked;
      expect(owned.kind).toBe("serial");
      expect(owned.port.constructor.name).toBe("WindowsSerialPort");
      await owned.sdkPort.open();
      expect(invoke).toHaveBeenLastCalledWith("serial_open", { name: "COM3" });
      await owned.sdkPort.close();
      expect(invoke).toHaveBeenLastCalledWith("serial_close", { generation: 1 });
      owned.release();
    } finally {
      removeStageDir(stage);
    }
  });

  it("keeps the Web Serial picker path when __TAURI__ is absent", async () => {
    const stage = stageNativeSource({
      stageDir: resolve(REPO_ROOT, "windows", ".stage", `test-web-${process.pid}`),
    });
    try {
      const stagedDevices = resolve(stage, "src", "printer-adapter", "devices.ts");
      const stagedTransports = resolve(stage, "src", "printer-adapter", "transports.ts");
      writeFileSync(stagedDevices, applyNativeDevices(readFileSync(stagedDevices, "utf8")));
      writeFileSync(stagedTransports, applyNativeTransports(readFileSync(stagedTransports, "utf8")));
      const devices = await import(`${pathToFileURL(stagedDevices).href}?t=${Date.now()}`);
      const transports = await import(`${pathToFileURL(stagedTransports).href}?t=${Date.now()}`);
      const browserPort = {
        open: async () => undefined,
        close: async () => undefined,
        addEventListener: () => undefined,
        removeEventListener: () => undefined,
        getInfo: () => ({}),
        readable: null,
        writable: null,
      };
      const requestPort = vi.fn(async () => browserPort);
      Object.defineProperty(navigator, "serial", {
        configurable: true,
        value: { requestPort, getPorts: async () => [] },
      });
      const detected = transports.detectTransports();
      expect(detected.transports.webSerial).toBe(true);
      const owned = await devices.requestSerialPortOwned({ lostDuringSetup: "lost" });
      expect(owned.port).toBe(browserPort);
      expect(owned.port.constructor.name).not.toBe("WindowsSerialPort");
      expect(requestPort).toHaveBeenCalledOnce();
      owned.release();
    } finally {
      removeStageDir(stage);
    }
  });
});
