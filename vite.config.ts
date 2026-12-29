import { defineConfig } from "vite";
import { svelte } from "@sveltejs/vite-plugin-svelte";
import { readFileSync } from "node:fs";
import { resolve } from "node:path";

export default defineConfig({
  // Relative assets work at a domain root, in GitHub Pages project paths,
  // and in locally opened distribution folders.
  base: "./",
  plugins: [
    svelte(),
    {
      name: "distribute-license-notices",
      generateBundle() {
        for (const fileName of ["LICENSE", "THIRD_PARTY_NOTICES.md"]) {
          this.emitFile({ type: "asset", fileName, source: readFileSync(resolve(__dirname, fileName)) });
        }
      },
    },
  ],
  define: {
    __APP_VERSION__: JSON.stringify(process.env.npm_package_version),
  },
  optimizeDeps: {
    include: ["@mmote/niimbluelib"],
  },
  resolve: {
    preserveSymlinks: true,
    alias: {
      $: resolve(__dirname, "./src"),
    },
  },
  server: {
    port: 5180,
  },
});
