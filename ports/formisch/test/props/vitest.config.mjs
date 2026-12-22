// The field props test (test/props/props.test.mjs) against one tree, as vitest.config.mjs chooses it: SUITE=original
// (the pinned adapter source) or SUITE=rx (the built port behind test/adapter.mjs). `#suite` is that tree's src/.
//   SUITE=original npx vitest run --config test/props/vitest.config.mjs
//   SUITE=rx npx vitest run --config test/props/vitest.config.mjs
import { defineConfig } from "vitest/config";
import solid from "@solidjs/vite-plugin";
import { fileURLToPath } from "node:url";

const at = p => fileURLToPath(new URL(p, import.meta.url));
const suite = at(`../../.cache/${process.env.SUITE}/frameworks/solid-2`);
const shared = process.env.SUITE === "rx"
  ? [{ find: /^@formisch\/core\/solid-2$/, replacement: at("../../dist/browser/internals.js") }, { find: /^@formisch\/methods\/solid-2$/, replacement: at("../../dist/browser/methods.js") }]
  : [{ find: /^@formisch\/core\/solid-2$/, replacement: at("../../src/internals.js") }, { find: /^@formisch\/methods\/solid-2$/, replacement: at("../../src/methods.js") }];

export default defineConfig({
  plugins: [solid({ refresh: { disabled: true } })],
  root: suite,
  cacheDir: at(`../../.cache/vite-props-${process.env.SUITE}`),
  resolve: { alias: [...shared, { find: /^#suite\/(.*)$/, replacement: `${suite}/src/$1` }] },
  test: {
    fsModuleCache: false, // it keeps the paths a module's imports had, so it loads a second Solid once setup.mjs links another
    dir: at("."),
    include: ["**/*.test.mjs"],
    watch: false,
    environment: "jsdom",
    server: { deps: { inline: [/@reactivescript\//, /@rx-ports\//] } },
  },
});
