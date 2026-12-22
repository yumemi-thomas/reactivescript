// Adapted from packages/solid/vitest.config.ts at the revision in NOTICE.
import { readFileSync } from "node:fs"
import { resolve as absolute } from "node:path"
import solid from "@solidjs/vite-plugin"
import { defineConfig } from "vitest/config"

const root = ".work/contracts/packages/solid/test"
// The attribute and after-mount suites import source primitives directly.
// Use their matching renderer so both sides share Core's private symbols.
const core = absolute(".work/contracts/packages/core")
const manifest = JSON.parse(readFileSync(core + "/package.json", "utf8"))
const alias = Object.entries(manifest.exports)
  .filter(([key, path]) => typeof path === "string" && path.endsWith(".ts") && !key.includes("*"))
  .sort(([a], [b]) => b.length - a.length)
  .map(([key, path]) => ({ find: "@ui-sdk/core" + key.slice(1), replacement: absolute(core, path) }))
const resolve = { alias, dedupe: ["solid-js", "@solidjs/web", "@solidjs/signals"] }
const server = { deps: { inline: [/reactivescript/, /solid/] } }
const ssr = [root + "/**/*-ssr.test.{ts,tsx}"]

export default defineConfig({
  test: {
    projects: [
      {
        resolve,
        plugins: [solid()],
        test: {
          server,
          name: "dom",
          environment: "jsdom",
          setupFiles: [root + "/setup.ts"],
          include: [root + "/**/*.test.{ts,tsx}"],
          exclude: ssr,
        },
      },
      {
        resolve,
        plugins: [solid({ ssr: true })],
        test: { server, name: "ssr", environment: "node", include: ssr },
      },
    ],
  },
})
