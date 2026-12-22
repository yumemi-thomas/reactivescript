// Differential replay of the pinned @tanstack/solid-query tests.
//
// The archive of TanStack/query at the pin is downloaded into .cache and its
// SHA-256 checked. Its solid-query package (sources, tests, fixtures and
// test-setup.ts) is copied twice:
//
//   .cache/original  the pinned TypeScript sources, unchanged
//   .cache/rx        the same tree with every non-test file under src/
//                    replaced by a one-line re-export of test/adapter.mjs,
//                    which unwraps the built RX module factory
//
// Test files, fixtures and assertions are byte-for-byte the pinned ones. Both
// runs share one Solid 2.0.6 installation (ports/node_modules -> ref) and the
// npm build of @tanstack/query-core 5.107.1, the version the pin's workspace
// package carries. Outcomes are compared test by test.
//
// Usage: node upstream.mjs [file-filter ...]
//   ONLY=original|rx   run a single variant (no comparison)
//   SKIP_BUILD=1       reuse dist/ for the rx variant
//   TYPES=0            skip the type pass
//   (diagnostic headlines must match test/types-expected.json)
//
// The export surface (test/surface.mjs) is compared by name and kind.
//
// The type pass is upstream's `test:types:tscurrent` (tsc over src, the
// runtime tests and the *.test-d.tsx files) with TypeScript 6.0.3 from ../../ref
// and no emit. In the rx tree the imports resolve to test/adapter.d.mts.
import assert from "node:assert/strict";
import { checkAdapter } from "../check-adapter.mjs";
import { createHash } from "node:crypto";
import { execFileSync, spawnSync } from "node:child_process";
import { cpSync, existsSync, mkdirSync, readdirSync, readFileSync, rmSync, statSync, symlinkSync, writeFileSync } from "node:fs";
import { join, relative } from "node:path";
import { fileURLToPath } from "node:url";
import { compareSurface } from "./test/surface.mjs";

export const pin = "8bd66983054f1e1b441f25780d84ebfdba580327";
const sha256 = "eab264cf43a8fa8b11c1fbe9e515c20a68789661bc2c7f684e94e8766c156474";
const here = fileURLToPath(new URL(".", import.meta.url));
process.chdir(here);
mkdirSync(".cache", { recursive: true });
const archive = ".cache/query.tar.gz";
if (!existsSync(archive)) execFileSync("curl", ["-fsSL", "--retry", "3", "-o", archive,
  `https://codeload.github.com/TanStack/query/tar.gz/${pin}`]);
assert.equal(createHash("sha256").update(readFileSync(archive)).digest("hex"), sha256, "archive digest");
const top = `query-${pin}`;
const upstream = join(".cache", top);
rmSync(upstream, { recursive: true, force: true });
execFileSync("tar", ["-xzf", archive, "-C", ".cache",
  `${top}/LICENSE`, `${top}/tsconfig.json`, `${top}/packages/solid-query`, `${top}/packages/query-test-utils`, `${top}/packages/query-core/package.json`]);
const pkg = join(upstream, "packages/solid-query");
assert.equal(JSON.parse(readFileSync(join(pkg, "package.json"))).version, "6.0.0-rc.6");
assert.equal(JSON.parse(readFileSync(join(upstream, "packages/query-core/package.json"))).version,
  JSON.parse(readFileSync("node_modules/@tanstack/query-core/package.json")).version, "query-core version");

const filters = process.argv.slice(2);
const files = dir => readdirSync(dir).flatMap(name => {
  const path = join(dir, name);
  return statSync(path).isDirectory() ? files(path).map(f => join(name, f)) : [name];
});

function stage(variant) {
  const suite = join(".cache", variant);
  rmSync(suite, { recursive: true, force: true });
  const dest = join(suite, "packages/solid-query");
  mkdirSync(dest, { recursive: true });
  for (const name of ["src", "test-setup.ts", "package.json", "tsconfig.json"]) {
    cpSync(join(pkg, name), join(dest, name), { recursive: true });
  }
  cpSync(join(upstream, "tsconfig.json"), join(suite, "tsconfig.json"));
  // The tests resolve their workspace helpers by package name.
  const modules = join(suite, "node_modules/@tanstack");
  mkdirSync(modules, { recursive: true });
  cpSync(join(upstream, "packages/query-test-utils"), join(modules, "query-test-utils"), { recursive: true });
  // The hydration fixture aliases the package and query-core by workspace path.
  mkdirSync(join(suite, "packages/query-core/src"), { recursive: true });
  // Point it at the same published build the tests use (see vitest.config.mjs).
  writeFileSync(join(suite, "packages/query-core/src/index.ts"),
    `export * from ${JSON.stringify(join(here, "node_modules/@tanstack/query-core/build/modern/index.js"))};\n`);
  if (variant === "rx") {
    const adapter = join(here, "test/adapter.mjs");
    for (const file of files(join(dest, "src"))) {
      if (file.startsWith("__tests__")) continue;
      const target = join(dest, "src", file);
      const path = relative(join(target, ".."), adapter).replaceAll("\\", "/");
      writeFileSync(target, `export * from "${path}";\n`);
    }
  }
  return dest;
}

const tsc = join(here, "../../ref/node_modules/tsrs/bin/tsrs");
function typecheck(variant, cwd) {
  writeFileSync(join(cwd, "tsconfig.types.json"), JSON.stringify({
    extends: "./tsconfig.json",
    compilerOptions: { noEmit: true, emitDeclarationOnly: false, composite: false, incremental: false,
      declaration: false, declarationMap: false, typeRoots: [join(here, "../../ref/node_modules/@types")] },
  }, null, 2));
  const proc = spawnSync(process.execPath, [tsc, "-p", "tsconfig.types.json", "--pretty", "false"], { cwd, encoding: "utf8" });
  if (proc.error) throw proc.error;
  const out = proc.stdout + proc.stderr;
  writeFileSync(join(here, ".cache", variant + ".types.txt"), out);
  const errors = out.split(/\r?\n/).filter(line => /^(?:.*: )?error TS\d+:/.test(line));
  const expected = JSON.parse(readFileSync(join(here, "test/types-expected.json")))[variant];
  console.log(variant + " types: " + errors.length + " diagnostics");
  assert.deepEqual(errors, expected, variant + " type diagnostics changed");
  assert.equal(proc.status, errors.length ? 2 : 0, out || "tsc did not finish");
  if (variant === "rx") checkAdapter(here, cwd);

}

const results = new Map();
const variants = process.env.ONLY ? [process.env.ONLY] : ["original", "rx"];
for (const variant of variants) {
  assert(["original", "rx"].includes(variant));
  if (variant === "rx" && !process.env.SKIP_BUILD) {
    execFileSync(process.execPath, ["../../compiler/build-lib.mjs"], { stdio: "inherit" });
  }
  const cwd = stage(variant);
  if (process.env.TYPES !== "0") typecheck(variant, cwd);
  const json = join(here, ".cache", variant + ".json");
  console.log(`\n${variant}`);
  // The hydration harness locates its fixture from the working directory.
  rmSync(json, { force: true });
  const proc = spawnSync(process.execPath, [join(here, "node_modules/vitest/vitest.mjs"), "run", "--config", join(here, "vitest.config.mjs"),
    "--reporter=default", "--reporter=json", "--outputFile=" + json, ...filters], {
    cwd, stdio: "inherit", env: { ...process.env, SUITE: variant },
  });
  if (proc.error) throw proc.error;
  assert.equal(proc.status, 0, variant + " Vitest run failed");
  const report = JSON.parse(readFileSync(json));
  assert.equal(report.success, true, variant + " reported suite failures");
  const tests = report.testResults.flatMap(file => file.assertionResults.map(test =>
    [relative(join(here, ".cache", variant), file.name) + " > " + test.fullName, test.status]));
  const outcomes = new Map(tests);
  assert.equal(outcomes.size, tests.length, "duplicate test identifiers");
  assert.ok(report.numPassedTests > 0, "no passing tests");
  if (!filters.length) {
    assert.equal(outcomes.size, 300, "incomplete pinned suite");
    assert.equal(report.numPassedTests, 298, "unexpected failures or skips");
  }
  results.set(variant, outcomes);
}

if (existsSync(join(here, ".cache/original/packages/solid-query/src/index.ts")) && existsSync(join(here, "dist/index.d.ts"))) {
  const { count, problems } = compareSurface(here);
  for (const problem of problems) console.log(`≠ surface: ${problem}`);
  console.log(problems.length ? `${problems.length} export differences` : `✓ all ${count} upstream exports, same value/type kinds`);
  if (problems.length) process.exitCode = 1;
}

if (results.size === 2) {
  const [a, b] = [results.get("original"), results.get("rx")];
  const names = [...new Set([...a.keys(), ...b.keys()])].sort();
  const diff = names.filter(name => a.get(name) !== b.get(name));
  for (const name of diff) console.log(`≠ ${name}: original ${a.get(name)}, rx ${b.get(name)}`);
  const count = (map, status) => [...map.values()].filter(s => s === status).length;
  for (const [variant, map] of results) {
    console.log(`${variant}: ${count(map, "passed")} passed, ${count(map, "failed")} failed, ${count(map, "skipped") + count(map, "pending") + count(map, "todo")} skipped/todo of ${map.size}`);
  }
  console.log(diff.length ? `${diff.length} outcomes differ` : `✓ all ${names.length} outcomes match`);
  if (diff.length) process.exitCode = 1;
}
