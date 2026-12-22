// Run Kobalte's original, unmodified specs in both directions.
// The adapters expose native package entries to Solid tests. Behavior comes
// from the built package via ReactiveScript's JS host API.
import "../fresh.mjs";
import { execFileSync } from "node:child_process";
import assert from "node:assert/strict";
import { directImports, families } from "./test/families.mjs";
import { inventory, summarize, upstream } from "./inventory.mjs";
import { copyFileSync, readFileSync, mkdirSync, rmSync, symlinkSync, writeFileSync } from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";

const here = fileURLToPath(new URL("./", import.meta.url));
const coverage = inventory();
console.log(summarize(coverage));
const root = path.join(here, ".upstream");
const core = path.join(upstream, "packages/core");
execFileSync(process.execPath, ["../../compiler/build-lib.mjs"], { cwd: here, stdio: "inherit" });
rmSync(root, { recursive: true, force: true });
mkdirSync(root);
copyFileSync(path.join(core, "test-setup.ts"), path.join(root, "test-setup.ts"));
copyFileSync(path.join(here, "test/vitest.config.mjs"), path.join(root, "vitest.config.mjs"));
for (const name of ["@solidjs/vite-plugin", "@solidjs/testing-library", "@testing-library", "vitest", "jsdom", "vite"]) {
  const target = path.join(root, "node_modules", name);
  mkdirSync(path.dirname(target), { recursive: true });
  symlinkSync(path.join(upstream, "node_modules", name), target, "junction");
}

for (const ssr of [false, true]) {
  const specs = coverage.specs.filter(spec => spec.compared && spec.ssr === ssr);
  for (const { directory: name, file } of specs) {
    const parts = families[name];
    const source = path.join(core, "src", name);
    for (const build of ["original", "rx"]) {
      const dir = path.join(root, (ssr ? "ssr-" : "") + build, name);
      mkdirSync(dir, { recursive: true });
      copyFileSync(path.join(source, file), path.join(dir, file));
      for (const part of directImports[name] ?? []) {
        const target = build === "original" ? path.join(source, part) : "./index.js";
        writeFileSync(path.join(dir, part), "export * from " + JSON.stringify(target) + ";\n");
      }
      if (build === "original" && directImports[name]) continue;
      const entry = build === "original"
        ? "export * from " + JSON.stringify(path.join(source, "index.tsx")) + ";"
        : [
          'import { components, createApp } from "@reactivescript/runtime";',
          `import factory from "@rx-ports/kobalte/${name.split("/")[0]}";`,
          // A native function returns an accessor. Read the stable object once
          // at the JS boundary. Its individual locale and field accessors stay live.
          'import { runWithOwner, untrack } from "solid-js";',
          // Kobalte invokes state actions directly in Solid createRoot. Invoke
          // imperative host calls outside that setup owner, just as a UI event.
          'const disclosure = props => { const api = read(rx.createDisclosureState)(props);',
          '  for (const key of ["open", "close", "toggle", "setIsOpen"]) { const fn = api[key]; api[key] = (...args) => runWithOwner(null, () => fn(...args)); }',
          '  return api; };',
          'const read = fn => props => { const result = fn(props); return untrack(() => ({...result()})); };',
          ssr ? 'let rx; beforeEach(() => { rx = components(factory, createApp()); });'
            : name.startsWith("primitives/") ? 'const rx = factory(createApp({ root: null }));' : 'const rx = components(factory);',
          ...parts.split(" ").map(key => "export const " + key + " = "
            + (key === "createDisclosureState" ? "disclosure" : key === "createTagName" ? "rx.createTagName" : /^[a-z]/.test(key) ? "read(rx." + key + ")"
              : ssr ? "props => rx." + key + "(props)" : "rx." + key) + ";"),
        ].join("\n");
      writeFileSync(path.join(dir, "index.js"), entry + "\n");
    }
  }
  const args = process.argv.slice(2);
  if (args.length) args.push("--passWithNoTests");
  execFileSync(process.execPath, [path.join(upstream, "node_modules/vitest/vitest.mjs"), "run", "--config", "vitest.config.mjs", ...args], {
    cwd: root, stdio: "inherit",
    // The upstream test suite skips keyboard, timing and image cases on
    // GitHub Actions. Exercise them in both copies on every comparison.
    env: { ...process.env, GITHUB_ACTIONS: "", KOBALTE: upstream, RX_SSR: String(ssr) },
  });
  if (!args.length) {
    const report = JSON.parse(readFileSync(path.join(root, "report.json"), "utf8"));
    for (const build of ["original", "rx"]) {
      for (const { relative, count } of specs) {
        const target = path.join(root, (ssr ? "ssr-" : "") + build, relative);
        const suite = report.testResults.find(result => result.name === target);
        assert.ok(suite, "Vitest did not collect " + target);
        assert.equal(suite.assertionResults.length, count, "Source and collected test counts differ in " + target);
        for (const result of suite.assertionResults) assert.equal(result.status, "passed", target + " " + result.fullName);
      }
    }
  }
}
