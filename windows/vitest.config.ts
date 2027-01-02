import { defineConfig } from "vitest/config";
import { tmpdir } from "node:os";
import { resolve } from "node:path";

const root = import.meta.dirname;

export default defineConfig({
  root,
  cacheDir: resolve(tmpdir(), "niimdesk-vitest-cache"),
  resolve: {
    alias: {
      $: resolve(root, "../src"),
    },
  },
  environments: {
    client: { resolve: { conditions: ["browser"], noExternal: ["svelte"] } },
  },
  test: {
    include: ["tests/**/*.test.ts"],
    environment: "node",
    testTimeout: 30000,
    hookTimeout: 30000,
  },
});
