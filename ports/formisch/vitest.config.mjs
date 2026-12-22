// Mirrors frameworks/solid-2/vite.config.ts at the pin (two projects: client under jsdom with the setup file, server
// under Node for *.ssr.test.tsx). Differences: the suite root is chosen by SUITE (the original adapter source, or the
// RX build behind a test-only adapter); `@formisch/core/solid-2` and `@formisch/methods/solid-2`, the workspace
// packages the tests and the original adapter import, resolve to the one bundle of the pinned core and methods
// source the RX package ships (build.mjs), in the build the environment loads; type tests run in their own pass
// (upstream.mjs) instead of through `typecheck.enabled`; Solid is 2.0.6 (the pin's lockfile has 2.0.0-rc.18).
import { defineConfig } from "vitest/config";
import solid from "@solidjs/vite-plugin";
import { fileURLToPath } from "node:url";

const suite = fileURLToPath(new URL(`.cache/${process.env.SUITE}/frameworks/solid-2`, import.meta.url));
const at = p => fileURLToPath(new URL(p, import.meta.url));
// The original adapter imports the bundles from src/ (one copy for both projects); the RX package imports its
// own ./internals.js beside the build the condition picks, so the tests must see that same module.
const shared = build => process.env.SUITE === "rx"
  ? [{ find: /^@formisch\/core\/solid-2$/, replacement: at(`dist/${build}/internals.js`) }, { find: /^@formisch\/methods\/solid-2$/, replacement: at(`dist/${build}/methods.js`) }]
  : [{ find: /^@formisch\/core\/solid-2$/, replacement: at("src/internals.js") }, { find: /^@formisch\/methods\/solid-2$/, replacement: at("src/methods.js") }];

export default defineConfig({
  plugins: [solid({ refresh: { disabled: true } })],
  root: suite,
  cacheDir: at(`.cache/vite-${process.env.SUITE}`),
  test: {
    fsModuleCache: false, // it keeps the paths a module's imports had, so it loads a second Solid once setup.mjs links another
    watch: false,
    server: { deps: { inline: ["@solidjs/testing-library", /@reactivescript\//, /@rx-ports\//] } },
    projects: [
      {
        extends: true,
        resolve: { alias: shared("browser") },
        test: {
          name: "client",
          environment: "jsdom",
          setupFiles: ["./src/vitest/setup.ts"],
          include: ["src/**/*.test.{ts,tsx}"],
          exclude: ["src/**/*.ssr.test.tsx"],
        },
      },
      {
        extends: true,
        resolve: { alias: shared("server") },
        test: {
          name: "server",
          environment: "node",
          include: ["src/**/*.ssr.test.tsx"],
        },
      },
    ],
  },
});
