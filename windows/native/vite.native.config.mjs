import { defineConfig } from "vite";
import { svelte } from "@sveltejs/vite-plugin-svelte";
import { readFileSync } from "node:fs";
import { resolve } from "node:path";
import { nativeSerialPlugin } from "./vite-plugin.mjs";

const stageRoot = process.env.NIIMDESK_STAGE_ROOT;
const outDir = process.env.NIIMDESK_OUT_DIR;
const repoRoot = process.env.NIIMDESK_REPO_ROOT;
const appVersion = process.env.npm_package_version;

if (!stageRoot || !outDir || !repoRoot) {
  throw new Error("NIIMDESK_STAGE_ROOT, NIIMDESK_OUT_DIR and NIIMDESK_REPO_ROOT are required");
}
if (!appVersion) throw new Error("npm_package_version is required for __APP_VERSION__");

export default defineConfig({
  root: stageRoot,
  base: "./",
  plugins: [
    nativeSerialPlugin({ stageRoot, variant: "native" }),
    svelte(),
    {
      name: "distribute-license-notices-native",
      generateBundle() {
        for (const fileName of ["LICENSE", "THIRD_PARTY_NOTICES.md"]) {
          this.emitFile({
            type: "asset",
            fileName,
            source: readFileSync(resolve(repoRoot, fileName)),
          });
        }
      },
    },
  ],
  define: {
    __APP_VERSION__: JSON.stringify(appVersion),
  },
  optimizeDeps: {
    include: ["@mmote/niimbluelib"],
  },
  resolve: {
    preserveSymlinks: true,
    alias: {
      $: resolve(stageRoot, "src"),
    },
  },
  build: {
    outDir,
    emptyOutDir: true,
  },
});
