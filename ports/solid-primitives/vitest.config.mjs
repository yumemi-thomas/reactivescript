import { defineConfig } from "vitest/config";
import { transformAsync } from "@solidjs/compiler";

export default defineConfig(({ mode }) => {
  const ssr = mode === "ssr";
  const conditions = ssr ? ["node"] : ["browser", "development"];
  const root = `.cache/${process.env.SUITE}/packages/*/test/`;
  return {
    plugins: [{
      name: "solid-test-jsx",
      enforce: "pre",
      async transform(source, id) {
        if (!id.endsWith(".tsx")) return;
        const { code } = await transformAsync(source, {
          filename: id, moduleName: "@solidjs/web", generate: ssr ? "ssr" : "dom", hydratable: !ssr, omitNestedClosingTags: false,
        });
        return { code, map: null };
      },
    }],
    cacheDir: `.cache/vite-${process.env.SUITE}-${mode}`,
    resolve: { conditions },
    ssr: { resolve: { conditions } },
    test: {
      fsModuleCache: false, // it keeps the paths a module's imports had, so it loads a second Solid once setup.mjs links another
      environment: ssr ? "node" : "jsdom",
      // Match configs/vitest.config.ts in the pinned repo. A suffix such
      // as .test.disabled.ts is outside its test file pattern.
      include: [root + (ssr ? "server.test.{ts,tsx}" : "*.test.{ts,tsx}")],
      exclude: ssr ? [] : ["**/server.test.*"],
      server: { deps: { inline: [/solid-js/, /@solidjs\//, /@reactivescript\//, /solid-next\/packages/] } },
      maxWorkers: 4,
      isolate: true,
    },
  };
});
