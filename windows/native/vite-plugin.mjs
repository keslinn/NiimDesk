// Native-only Vite plugin for the isolated source staging build.
//
// The repository Web source stays unchanged. The native build stage copies
// the Web source into windows/.stage/native, adds windows-serial.ts/.css, and
// this plugin applies the two adapter hooks in memory. Standard builds never
// load this plugin and are built from the untouched repository source.

import { existsSync } from "node:fs";
import path from "node:path";
import { win32 } from "node:path";

export const NATIVE_DEVICES_IMPORT =
  'import { chooseWindowsPort, WindowsSerialPort, windowsSerialInvoke } from "./windows-serial";';

export const NATIVE_TRANSPORTS_IMPORT =
  'import { windowsSerialInvoke } from "./windows-serial";';

const DEVICES_IMPORT_ANCHOR =
  'import { ConnectionFlowError, type ConnectionText } from "./connection-failures";';

const DEVICES_REQUEST_ANCHOR =
  "const requestSerialPort = async (text: ConnectionText): Promise<SerialPortLike> => {";

const NATIVE_REQUEST_BRANCH = `
  const invoke = windowsSerialInvoke();
  if (invoke) {
    const port = await chooseWindowsPort(invoke);
    if (!port) throw new BrowserPickerCancelled();
    return new WindowsSerialPort(invoke, port);
  }`;

const TRANSPORTS_IMPORT_ANCHOR =
  'import type { AdapterTransportKind } from "./connection";';

const TRANSPORTS_SERIAL_ANCHOR = "      webSerial: NiimbotSerialClient.isAvailable(),";

const TRANSPORTS_SERIAL_NATIVE =
  "      webSerial: windowsSerialInvoke() !== undefined || NiimbotSerialClient.isAvailable(),";

function replaceOnce(source, anchor, replacement, label) {
  const first = source.indexOf(anchor);
  if (first < 0) throw new Error(`Native staging anchor missing: ${label}`);
  if (source.indexOf(anchor, first + anchor.length) >= 0) {
    throw new Error(`Native staging anchor is not unique: ${label}`);
  }
  return source.slice(0, first) + replacement + source.slice(first + anchor.length);
}

/** Apply the native picker branch to a copy of src/printer-adapter/devices.ts. */
export function applyNativeDevices(source) {
  if (source.includes(NATIVE_DEVICES_IMPORT) || source.includes("chooseWindowsPort(")) {
    throw new Error("devices.ts already contains the native serial branch");
  }
  let output = replaceOnce(source, DEVICES_IMPORT_ANCHOR, `${DEVICES_IMPORT_ANCHOR}\n\n${NATIVE_DEVICES_IMPORT}`, "devices import");
  output = replaceOnce(output, DEVICES_REQUEST_ANCHOR, `${DEVICES_REQUEST_ANCHOR}${NATIVE_REQUEST_BRANCH}`, "requestSerialPort");
  return output;
}

/** Apply the native transport capability hook to a copy of src/printer-adapter/transports.ts. */
export function applyNativeTransports(source) {
  if (source.includes(NATIVE_TRANSPORTS_IMPORT) || source.includes("windowsSerialInvoke()")) {
    throw new Error("transports.ts already contains the native transport hook");
  }
  let output = replaceOnce(source, TRANSPORTS_IMPORT_ANCHOR, `${TRANSPORTS_IMPORT_ANCHOR}\n${NATIVE_TRANSPORTS_IMPORT}`, "transports import");
  output = replaceOnce(output, TRANSPORTS_SERIAL_ANCHOR, TRANSPORTS_SERIAL_NATIVE, "webSerial detection");
  return output;
}

function stripTrailingSeparators(value) {
  return value.length > 1 ? value.replace(/[/\\]+$/, "") : value;
}

function normalizeModulePath(value) {
  return stripTrailingSeparators(String(value).replaceAll("\\", "/"));
}

export function createStageMatcher({ stageRoot, pathApi = process.platform === "win32" ? win32 : path } = {}) {
  if (!stageRoot) throw new Error("nativeSerialPlugin requires a stageRoot");
  const resolvedRoot = pathApi.resolve(stageRoot);
  const caseInsensitive = pathApi.sep === "\\";
  const root = normalizeModulePath(resolvedRoot);
  const rootKey = caseInsensitive ? root.toLowerCase() : root;
  const prefix = `${root}/`;
  const prefixKey = `${rootKey}/`;
  const clean = id => {
    if (!id || typeof id !== "string") return null;
    return id.split("?")[0].split("#")[0];
  };
  return {
    root: resolvedRoot,
    pathApi,
    relativeId(id) {
      const cleanId = clean(id);
      if (!cleanId) return null;
      const normalizedId = String(cleanId).replaceAll("\\", "/");
      const idKey = caseInsensitive ? normalizedId.toLowerCase() : normalizedId;
      if (!idKey.startsWith(prefixKey)) return null;
      const rel = normalizedId.slice(prefix.length);
      if (!rel || rel.startsWith("/") || rel.split("/").includes("..")) return null;
      return rel;
    },
  };
}

export function nativeSerialPlugin({ stageRoot, variant = "native", pathApi } = {}) {
  if (variant !== "native") {
    throw new Error("nativeSerialPlugin may only be used by the Native build");
  }
  if (!stageRoot) throw new Error("nativeSerialPlugin requires a stageRoot");
  const stage = createStageMatcher({ stageRoot, pathApi });
  const root = stage.root;
  const resolveApi = stage.pathApi.resolve.bind(stage.pathApi);
  const transformed = new Set();

  return {
    name: "niimdesk-native-serial-only",
    enforce: "pre",
    buildStart() {
      for (const file of ["windows-serial.ts", "windows-serial.css"]) {
        const path = resolveApi(root, "src", "printer-adapter", file);
        if (!existsSync(path)) {
          throw new Error(`Native stage is missing src/printer-adapter/${file}: run the staging script first`);
        }
      }
    },
    transform(code, id) {
      const rel = stage.relativeId(id);
      if (!rel) return null;
      if (rel === "src/printer-adapter/devices.ts") {
        if (transformed.has(rel)) throw new Error(`Native plugin transformed ${rel} twice`);
        transformed.add(rel);
        return { code: applyNativeDevices(code), map: null };
      }
      if (rel === "src/printer-adapter/transports.ts") {
        if (transformed.has(rel)) throw new Error(`Native plugin transformed ${rel} twice`);
        transformed.add(rel);
        return { code: applyNativeTransports(code), map: null };
      }
      return null;
    },
    generateBundle() {
      for (const required of ["src/printer-adapter/devices.ts", "src/printer-adapter/transports.ts"]) {
        if (!transformed.has(required)) {
          throw new Error(`Native plugin did not transform ${required}; the adapter shape changed`);
        }
      }
    },
  };
}
