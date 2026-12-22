import { defineConfig } from "vitest/config";
import { fileURLToPath } from "node:url";
const here = fileURLToPath(new URL(".", import.meta.url));
export default defineConfig({
  root: here,
  cacheDir: here + "/../../.cache/vite-asset",
  resolve: { conditions: ["browser", "development"] },
  test: {
    fsModuleCache: false, // it keeps the paths a module's imports had, so it loads a second Solid once setup.mjs links another
    dir: here, include: ["*.test.mjs"], environment: "jsdom", watch: false,
    server: { deps: { inline: [/@solidjs/, /solid-js/, /@reactivescript\//, /@rx-ports\//, /@tanstack/] } } },
});
