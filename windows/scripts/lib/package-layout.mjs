// Shared release layout and validation rules for the Windows packages.

import { readFileSync } from "node:fs";
import { dirname, resolve } from "node:path";
import { fileURLToPath } from "node:url";
import { sha256 } from "./zip.mjs";

const HERE = dirname(fileURLToPath(import.meta.url));
export const WINDOWS_DIR = resolve(HERE, "..", "..");
export const REPO_ROOT = resolve(WINDOWS_DIR, "..");

export const RELEASE_CONFIG = JSON.parse(readFileSync(resolve(WINDOWS_DIR, "release-config.json"), "utf8"));

export const STORED_OLD_IDENTIFIERS = [
  "com.niimdesk.d031.usbtest",
  "com.niimdesk.win049.beta",
  "NiimDesk D050",
  "D050 USB",
  "USB 测试",
  "niimdesk-native-serial",
];

export function variantConfig(variant) {
  const config = RELEASE_CONFIG.variants[variant];
  if (!config) throw new Error(`Unknown variant: ${variant}`);
  return config;
}

export function expectedPackageEntries(variant) {
  const config = variantConfig(variant);
  return [
    config.binaryName,
    "README.txt",
    "Notices/LabelDesk-MIT.txt",
    "Notices/NiimBlue-MIT.txt",
    "Notices/Web-Notices.md",
    "Notices/Rust-components.txt",
  ].sort((a, b) => a.localeCompare(b, "en"));
}

export function expectedPackageBuffers(variant, { exePath, rustNoticesPath }) {
  const config = variantConfig(variant);
  const read = path => readFileSync(path);
  return [
    { name: config.binaryName, data: read(exePath) },
    { name: "README.txt", data: read(resolve(WINDOWS_DIR, "package", `README-${variant}.txt`)) },
    { name: "Notices/LabelDesk-MIT.txt", data: read(resolve(REPO_ROOT, "LICENSE")) },
    { name: "Notices/NiimBlue-MIT.txt", data: read(resolve(WINDOWS_DIR, "LICENSE-NiimBlue")) },
    { name: "Notices/Web-Notices.md", data: read(resolve(REPO_ROOT, "THIRD_PARTY_NOTICES.md")) },
    { name: "Notices/Rust-components.txt", data: read(rustNoticesPath) },
  ];
}

export function sha256Buffer(data) {
  return sha256(data);
}

export function validatePackageFiles(variant, filesByPath) {
  const names = Object.keys(filesByPath).sort((a, b) => a.localeCompare(b, "en"));
  const expected = expectedPackageEntries(variant);
  if (JSON.stringify(names) !== JSON.stringify(expected)) {
    throw new Error(
      `Unexpected package entries for ${variant}: got ${names.join(", ")}; expected ${expected.join(", ")}`,
    );
  }
  const config = variantConfig(variant);
  const readme = filesByPath["README.txt"].toString("utf8");
  for (const required of [config.displayName, config.binaryName, RELEASE_CONFIG.version, "许可证", "Licenses", "SmartScreen"]) {
    if (!readme.includes(required)) {
      throw new Error(`${variant} README.txt is missing required bilingual information: ${required}`);
    }
  }
  const notices = filesByPath["Notices/Rust-components.txt"].toString("utf8");
  if (!notices.includes(`NiimDesk v${RELEASE_CONFIG.version}`) || !notices.includes("Cargo.lock")) {
    throw new Error(`${variant} Rust components notice is missing the release header`);
  }
  for (const [name, data] of Object.entries(filesByPath)) {
    if (!Buffer.isBuffer(data)) continue;
    if (name.endsWith(".txt") || name.endsWith(".md")) {
      const text = data.toString("utf8");
      for (const old of STORED_OLD_IDENTIFIERS) {
        if (text.includes(old)) throw new Error(`${variant} ${name} still contains stale identifier: ${old}`);
      }
    }
  }
  return { entries: names, fileCount: names.length };
}
