import { defineConfig, mergeConfig } from "vitest/config";
import viteConfig from "./vite.config.ts";

export default mergeConfig(viteConfig, defineConfig({
  environments: {
    // DOM component tests need the mountable client build of Svelte.
    client: { resolve: { conditions: ["browser"], noExternal: ["svelte"] } },
  },
}));
