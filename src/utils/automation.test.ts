// @vitest-environment happy-dom
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { autoConnectOptions, loadAutomationConfig, nativeConnectOptions } from "./automation";

beforeEach(() => {
  localStorage.clear();
});

afterEach(() => {
  vi.restoreAllMocks();
});

describe("advanced automation configuration", () => {
  it("treats a missing record as ordinary startup", () => {
    expect(loadAutomationConfig()).toBeUndefined();
  });

  it("reads a valid explicit record", () => {
    localStorage.setItem("automation", JSON.stringify({
      autoConnect: true,
      autoConnectDeviceId: "AA:BB:CC:DD:EE:FF",
      startPrint: "after_connect",
    }));

    expect(loadAutomationConfig()).toEqual({
      autoConnect: true,
      autoConnectDeviceId: "AA:BB:CC:DD:EE:FF",
      startPrint: "after_connect",
    });
  });

  it("keeps malformed JSON inert and untouched", () => {
    const raw = "{broken";
    localStorage.setItem("automation", raw);

    expect(loadAutomationConfig()).toBeUndefined();
    expect(localStorage.getItem("automation")).toBe(raw);
  });

  it.each([
    ["a wrong type", JSON.stringify({ autoConnect: "yes" })],
    ["an unknown start mode", JSON.stringify({ startPrint: "later" })],
  ])("leaves %s inert and untouched", (_label, raw) => {
    const error = vi.spyOn(console, "error").mockImplementation(() => undefined);
    localStorage.setItem("automation", raw);

    expect(loadAutomationConfig()).toBeUndefined();
    expect(localStorage.getItem("automation")).toBe(raw);
    expect(error).toHaveBeenCalledTimes(1);
  });
});

describe("startup auto-connect options", () => {
  it("only starts a native Capacitor connection when autoConnect is explicit", () => {
    expect(autoConnectOptions(undefined, "capacitor-ble")).toBeNull();
    expect(autoConnectOptions({ autoConnect: false }, "capacitor-ble")).toBeNull();
    expect(autoConnectOptions({ autoConnect: true }, "bluetooth")).toBeNull();
    expect(autoConnectOptions({ autoConnect: true }, "serial")).toBeNull();
    expect(autoConnectOptions({ autoConnect: true }, "capacitor-ble")).toEqual({});
  });

  it("passes the configured native device id instead of opening the picker", () => {
    expect(autoConnectOptions(
      { autoConnect: true, autoConnectDeviceId: "AA:BB:CC:DD:EE:FF" },
      "capacitor-ble",
    )).toEqual({ deviceId: "AA:BB:CC:DD:EE:FF" });
  });
});

describe("explicit native connect options", () => {
  it("keeps NiimBlue's configured-id semantics for a native click", () => {
    expect(nativeConnectOptions(
      { autoConnectDeviceId: "AA:BB:CC:DD:EE:FF" },
      "capacitor-ble",
    )).toEqual({ deviceId: "AA:BB:CC:DD:EE:FF" });
  });

  it("never changes another transport's selector or requires autoConnect", () => {
    expect(nativeConnectOptions({ autoConnectDeviceId: "id" }, "bluetooth")).toBeUndefined();
    expect(nativeConnectOptions({ autoConnectDeviceId: "id" }, "serial")).toBeUndefined();
    expect(nativeConnectOptions({ autoConnect: true }, "capacitor-ble")).toBeUndefined();
    expect(nativeConnectOptions(undefined, "capacitor-ble")).toBeUndefined();
  });
});
