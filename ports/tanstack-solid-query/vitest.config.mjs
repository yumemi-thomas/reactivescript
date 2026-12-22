// Mirrors packages/solid-query/vite.config.ts at the pin. Differences: the
// suite root is chosen by SUITE (original source or the RX build behind
// test-only adapters), `@tanstack/query-core` resolves to the npm build of the
// same version the pin's workspace carries (5.107.1), and type tests run in
// their own pass (see upstream.mjs) instead of through `typecheck.enabled`.
import { defineConfig } from "vitest/config";
import solid from "@solidjs/vite-plugin";
import { fileURLToPath } from "node:url";

// One copy of query-core for tests and both implementations: its published
// ESM build. The pin resolves its workspace source through the custom
// condition, compiled under the workspace tsconfig (target ES2020, so no
// define semantics for `declare`-style overrides). The npm tarball ships that
// source without the tsconfig, and compiling it with define semantics breaks
// InfiniteQueryObserver, so the condition is not applied to query-core.
const core = fileURLToPath(new URL("node_modules/@tanstack/query-core/build/modern/index.js", import.meta.url));

const suite = fileURLToPath(new URL(`.cache/${process.env.SUITE}/packages/solid-query`, import.meta.url));

export default defineConfig({
  plugins: [solid()],
  root: suite,
  resolve: {
    alias: [
      { find: "solid-js/web", replacement: "@solidjs/web" },
      { find: /^@tanstack\/query-core$/, replacement: core },
    ],
    conditions: ["@tanstack/custom-condition"],
  },
  environments: { ssr: { resolve: { conditions: ["@tanstack/custom-condition"] } } },
  ssr: { noExternal: ["@solidjs/testing-library"] },
  cacheDir: fileURLToPath(new URL(`.cache/vite-${process.env.SUITE}`, import.meta.url)),
  test: {
    fsModuleCache: false, // it keeps the paths a module's imports had, so it loads a second Solid once setup.mjs links another
    name: "@tanstack/solid-query",
    dir: `${suite}/src`,
    watch: false,
    environment: "jsdom",
    setupFiles: ["test-setup.ts"],
    restoreMocks: true,
    server: { deps: { inline: ["@solidjs/testing-library", /@reactivescript\//, /@rx-ports\//] } },
  },
});
