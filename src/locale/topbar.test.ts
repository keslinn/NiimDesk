import { describe, expect, it } from "vitest";
import { connectionFailureText, topbarText } from "./topbar";

describe("topbar More menu text", () => {
  it("keeps the font management and missing-font wording distinct in both languages", () => {
    expect(topbarText.zh_cn.fontsManager).toBe("字体管理");
    expect(topbarText.zh_cn.fontsManagerMissing(2)).toBe("字体管理（未确认 2 个）");
    expect(topbarText.en.fontsManager).toBe("Font management");
    expect(topbarText.en.fontsManagerMissing(2)).toBe("Font management (2 unconfirmed)");
    expect(topbarText.zh_cn.fontsManager).not.toBe(topbarText.en.fontsManager);
    expect(topbarText.zh_cn.fontsManagerMissing(1)).not.toBe(topbarText.en.fontsManagerMissing(1));
  });
});

describe("connection failure text", () => {
  it("localizes every app-controlled reason and keeps handshake codes", () => {
    const zh = topbarText.zh_cn;
    expect(
      connectionFailureText(zh, { reason: { code: "handshake-disconnect", handshakeCode: 0 } }),
    ).toBe(zh.connectionFailed(zh.connectionHandshakeDisconnected(0)));
    expect(
      connectionFailureText(zh, { reason: { code: "handshake-firmware", handshakeCode: 90 } }),
    ).toBe(zh.connectionFailed(zh.connectionHandshakeFirmware(90)));
    expect(
      connectionFailureText(zh, { reason: { code: "handshake-unknown", handshakeCode: 17 } }),
    ).toBe(zh.connectionFailed(zh.connectionHandshakeUnknown(17)));
    expect(connectionFailureText(zh, { reason: { code: "bluetooth-active" } }))
      .toBe(zh.connectionFailed(zh.connectionBluetoothActive));
    expect(connectionFailureText(zh, { reason: { code: "no-transport" } }))
      .toBe(zh.connectionFailed(zh.connectionNoTransport));
    expect(connectionFailureText(zh, { reason: { code: "lost-during-setup" } }))
      .toBe(zh.connectionFailed(zh.connectionLostDuringSetup));
    expect(connectionFailureText(zh, { reason: { code: "recovery-failed" } }))
      .toBe(zh.connectionFailed(zh.connectionRecoveryFailed));

    const en = topbarText.en;
    expect(
      connectionFailureText(en, { reason: { code: "handshake-firmware", handshakeCode: 90 } }),
    ).toBe(en.connectionFailed(en.connectionHandshakeFirmware(90)));
    expect(connectionFailureText(en, { reason: { code: "bluetooth-active" } }))
      .toBe(en.connectionFailed(en.connectionBluetoothActive));
  });

  it("keeps external and cleanup diagnostics verbatim in both locales", () => {
    const failure = {
      detail: "Vendor: handshake code 90",
      closeError: "close failed",
      resourceError: "transport cleanup failed",
    };

    const zh = connectionFailureText(topbarText.zh_cn, failure);
    expect(zh).toContain("Vendor: handshake code 90");
    expect(zh).toContain("清理失败：close failed");
    expect(zh).toContain("传输清理失败：transport cleanup failed");

    const en = connectionFailureText(topbarText.en, failure);
    expect(en).toContain("Vendor: handshake code 90");
    expect(en).toContain("Cleanup failed: close failed");
    expect(en).toContain("Transport cleanup failed: transport cleanup failed");
  });
});
