// Adapted from Kobalte packages/core/vite.config.ts, for copies of the tests.
import { realpathSync } from "node:fs";
import path from "node:path";
import solid from "@solidjs/vite-plugin";

const ssr = process.env.RX_SSR === "true";
const packages = path.join(process.env.KOBALTE, "packages");
export default {
  server: { fs: { allow: [process.env.KOBALTE, path.resolve("../.."), path.resolve(realpathSync("../../node_modules/solid-js"), "../..")] } },
  plugins: [solid({
    compiler: "babel", refresh: false,
    solid: { generate: ssr ? "ssr" : "dom", omitNestedClosingTags: false, moduleName: "@solidjs/web" },
  })],
  test: {
    environment: ssr ? "node" : "jsdom", globals: true, setupFiles: ssr ? [] : ["@testing-library/jest-dom/vitest", "./test-setup.ts"],
    reporters: ["default", "json"], outputFile: { json: "report.json" },
    include: [ssr ? "ssr-{original,rx}/**/*.ssr.test.{ts,tsx}" : "{original,rx}/**/*.test.{ts,tsx}"], maxWorkers: 2,
  },
  resolve: {
    alias: {
      "@kobalte/utils": path.join(packages, "utils/src/index.ts"),
      "@kobalte/tests": path.join(packages, "tests/src/index.ts"),
    },
    conditions: ["development", ssr ? "node" : "browser"], dedupe: ["solid-js", "@solidjs/web", "@solidjs/signals"],
  },
  ssr: { noExternal: true },
};
