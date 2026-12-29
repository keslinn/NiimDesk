// Firmware image helpers shared by the device dialog and the printer service.
//
// The original NiimBlue updater gives the embedded header priority: modern
// images carry 0x18 at offset 0 and a little-endian version at 0x14/0x15. An
// image without that header falls back to the first x.x in the file name. The
// employee may always type the version by hand.
//
// niimbluelib 0.50.1 encodes the version as exactly two bytes, [major, minor]
// (`PacketGenerator.startFirmwareUpgrade`). A part above 255 would be silently
// truncated by Uint8Array, so such input is rejected here instead of sending a
// different version than the employee confirmed.

/** Where the version shown in the dialog came from. */
export type FirmwareVersionSource = "header" | "filename" | "none";

export type FirmwareVersionInfo = {
  version: string;
  source: FirmwareVersionSource;
};

/** Exact version parts accepted by the SDK's two-byte packet. */
export type FirmwareVersionParts = {
  major: number;
  minor: number;
};

export type FirmwareUpdateState = "running" | "succeeded" | "failed" | "interrupted";

/**
 * Whether the final install command was handed to the transport. Once it was,
 * the app can no longer recall it: the command may have reached the device or
 * may still be in the transport/plugin queue. "not-sent" is only recorded when
 * the app stopped the command before that hand-off.
 */
export type FirmwareCommitStatus = "not-sent" | "unconfirmed";

/**
 * App-owned state of the one firmware upload possible on the current session.
 * The raw detail is vendor/SDK text and stays untranslated; the dialog and the
 * completion notice render the app-owned words around it.
 */
export type FirmwareUpdate = {
  state: FirmwareUpdateState;
  currentChunk?: number;
  totalChunks?: number;
  detail?: string;
  /** What is known about the irreversible install command when upload ends. */
  commit?: FirmwareCommitStatus;
  /** The upload succeeded and the app is closing the connection now. */
  finalizing?: boolean;
  /** The upload succeeded but closing the connection did not. */
  disconnectError?: string;
};

const HEADER_MARKER = 0x18;
const HEADER_VERSION_OFFSET = 0x14;
/** The original updater only trusts the header when this many bytes exist. */
const HEADER_MIN_LENGTH = 0x1c;

/**
 * Extract the version the same way the original updater does: a recognised
 * image header first, then the first x.x in the file name, otherwise nothing.
 */
export function firmwareVersionFromImage(
  data: Uint8Array,
  fileName: string,
): FirmwareVersionInfo {
  if (data.byteLength >= HEADER_MIN_LENGTH && data[0] === HEADER_MARKER) {
    const versionNumber =
      data[HEADER_VERSION_OFFSET] | (data[HEADER_VERSION_OFFSET + 1] << 8);
    return { version: (versionNumber / 100).toFixed(2), source: "header" };
  }

  const match = fileName.match(/(\d+\.\d+)/);
  if (match !== null) return { version: match[1], source: "filename" };

  return { version: "", source: "none" };
}

/**
 * Parse an employee-entered or extracted version. Only x.x with each part in
 * 0..255 can be encoded into the SDK's two-byte request; everything else is
 * invalid and must not start a write.
 */
export function parseFirmwareVersion(version: string): FirmwareVersionParts | null {
  if (!/^\d+\.\d+$/.test(version)) return null;
  const [major, minor] = version.split(".").map(part => Number(part));
  if (!Number.isSafeInteger(major) || !Number.isSafeInteger(minor)) return null;
  if (major < 0 || major > 255 || minor < 0 || minor > 255) return null;
  return { major, minor };
}

/** The exact two bytes niimbluelib sends for this version, or null if invalid. */
export function firmwareVersionBytes(version: string): [number, number] | null {
  const parts = parseFirmwareVersion(version);
  return parts === null ? null : [parts.major, parts.minor];
}
