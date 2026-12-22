// Mirrors packages/solid-router/vite.config.ts at the pin: a client run (jsdom, the setup files, tests/ less
// tests/server) and a server run (`--mode server`: Node, tests/server, the SSR compile). Differences: the suite root is
// chosen by SUITE (the original source or the RX build behind a test-only adapter); the workspace's router-core and
// history resolve to their npm builds of the same versions (pin.mjs asserts them); type tests run in their own pass
// (upstream.mjs) instead of through `typecheck.enabled`; Solid is 2.0.6 (the pin's lockfile has 2.0.1).
import { defineConfig } from "vitest/config";
import solid from "@solidjs/vite-plugin";
import { fileURLToPath } from "node:url";

const suite = fileURLToPath(new URL(`.cache/${process.env.SUITE}/packages/solid-router`, import.meta.url));
const at = p => fileURLToPath(new URL(p, import.meta.url));

export default defineConfig(({ mode }) => mode === "server" ? {
  plugins: [solid({ ssr: true, refresh: false })],
  root: suite,
  cacheDir: at(`.cache/vite-${process.env.SUITE}-server`),
  resolve: { alias: { "solid-js/web": "@solidjs/web" } },
  test: {
    fsModuleCache: false, // it keeps the paths a module's imports had, so it loads a second Solid once setup.mjs links another
    name: "@tanstack/solid-router (server)",
    dir: `${suite}/tests/server`,
    watch: false,
    environment: "node",
    exclude: ["**/errorComponent*"],
    server: { deps: { inline: [/@solidjs/, /@tanstack\/solid-store/, /@solid-primitives/, /@reactivescript\//, /@rx-ports\//] } },
  },
} : {
  plugins: [solid({ refresh: false })],
  root: suite,
  cacheDir: at(`.cache/vite-${process.env.SUITE}`),
  resolve: { conditions: ["development"], alias: { "solid-js/web": "@solidjs/web" } },
  test: {
    fsModuleCache: false, // it keeps the paths a module's imports had, so it loads a second Solid once setup.mjs links another
    name: "@tanstack/solid-router",
    dir: `${suite}/tests`,
    exclude: ["server", "**/node_modules/**"],
    watch: false,
    environment: "jsdom",
    setupFiles: ["./tests/jest-dom.setup.ts", "./tests/setupTests.tsx"],
    server: { deps: { inline: [/@solidjs/, /@tanstack\/solid-store/, /@solid-primitives/, /@reactivescript\//, /@rx-ports\//] } },
  },
});
