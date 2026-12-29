import { describe, expect, it } from "vitest";
import { PacketGenerator } from "@mmote/niimbluelib";
import {
  firmwareVersionBytes,
  firmwareVersionFromImage,
  parseFirmwareVersion,
} from "$/utils/firmware";

const headerImage = (versionNumber: number, extraLength = 0x1c): Uint8Array => {
  const data = new Uint8Array(extraLength);
  data[0] = 0x18;
  data[0x14] = versionNumber & 0xff;
  data[0x15] = (versionNumber >> 8) & 0xff;
  return data;
};

describe("firmware version extraction", () => {
  it("prefers the little-endian header version over the file name", () => {
    // 0x0122 = 290 -> 2.90.
    expect(firmwareVersionFromImage(headerImage(290), "firmware-9.99.bin")).toEqual({
      version: "2.90",
      source: "header",
    });
    expect(firmwareVersionFromImage(headerImage(105), "fw-9.99.bin")).toEqual({
      version: "1.05",
      source: "header",
    });
  });

  it("requires the full header length and the 0x18 marker", () => {
    expect(firmwareVersionFromImage(headerImage(105, 0x1b), "firmware-7.03.bin")).toEqual({
      version: "7.03",
      source: "filename",
    });
    const unmarked = headerImage(105);
    unmarked[0] = 0x17;
    expect(firmwareVersionFromImage(unmarked, "firmware-7.03.bin")).toEqual({
      version: "7.03",
      source: "filename",
    });
  });

  it("falls back to the first x.x in the file name and leaves manual entry otherwise", () => {
    expect(firmwareVersionFromImage(new Uint8Array([1, 2, 3]), "B1-fw-2.03-2026.bin")).toEqual({
      version: "2.03",
      source: "filename",
    });
    expect(firmwareVersionFromImage(new Uint8Array([1, 2, 3]), "firmware.bin")).toEqual({
      version: "",
      source: "none",
    });
  });
});

describe("firmware version validation", () => {
  it("accepts only values that fit the SDK's two-byte request", () => {
    expect(parseFirmwareVersion("1.05")).toEqual({ major: 1, minor: 5 });
    expect(parseFirmwareVersion("10.50")).toEqual({ major: 10, minor: 50 });
    expect(parseFirmwareVersion("255.255")).toEqual({ major: 255, minor: 255 });
    expect(parseFirmwareVersion("0.0")).toEqual({ major: 0, minor: 0 });

    for (const invalid of ["", "1", "1.", ".2", "1.2.3", "1.256", "256.1", "999.1", " 1.2", "1.2 ", "-1.2", "1.-2", "a.b", "1e2.3"]) {
      expect(parseFirmwareVersion(invalid)).toBeNull();
      expect(firmwareVersionBytes(invalid)).toBeNull();
    }
  });

  it("matches the bytes niimbluelib 0.50.1 actually sends", () => {
    for (const [version, bytes] of [
      ["1.05", [1, 5]],
      ["10.50", [10, 50]],
      ["255.255", [255, 255]],
      ["0.0", [0, 0]],
    ] as const) {
      expect(firmwareVersionBytes(version)).toEqual(bytes);
      expect([...PacketGenerator.startFirmwareUpgrade(version).data]).toEqual(bytes);
    }
  });
});
