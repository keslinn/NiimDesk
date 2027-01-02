#!/usr/bin/env node
// Build one Windows frontend bundle into an isolated output directory.
// Usage: node windows/scripts/build-frontend.mjs --variant standard|native [--out <dir>] [--manifest-dir <dir>]

import { resolve } from "node:path";
import { buildFrontend, REPO_ROOT } from "./lib/frontend-stage.mjs";

function parseArgs(argv) {
  const result = {};
  for (let i = 0; i < argv.length; i += 1) {
    const arg = argv[i];
    if (!arg.startsWith("--")) throw new Error(`Unexpected argument: ${arg}`);
    const key = arg.slice(2);
    const value = argv[i + 1];
    if (value === undefined || value.startsWith("--")) throw new Error(`Missing value for ${arg}`);
    result[key] = value;
    i += 1;
  }
  return result;
}

const args = parseArgs(process.argv.slice(2));
if (!args.variant) throw new Error("--variant standard|native is required");
const outDir = args.out ? resolve(args.out) : undefined;
const manifestDir = args["manifest-dir"] ? resolve(args["manifest-dir"]) : undefined;
const built = buildFrontend({
  variant: args.variant,
  outDir,
  manifestDir,
  keepStage: args["keep-stage"] === "true",
});
console.log(`Built ${args.variant} frontend: ${built.distDir}`);
console.log(`Files: ${built.manifest.fileCount}`);
for (const [name, info] of Object.entries(built.manifest.files)) {
  console.log(`  ${info.sha256}  ${info.size.toString().padStart(9)}  ${name}`);
}
