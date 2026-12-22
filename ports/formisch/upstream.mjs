// Differential replay of the pinned @formisch/solid (Solid 2) adapter tests.
//
// The pinned source (pin.mjs) has the Solid 2 adapter in frameworks/solid-2. It is copied twice:
//
//   .cache/original  the pinned TypeScript sources, unchanged
//   .cache/rx        the same tree with every non-test file under src/ (the adapter's sources and types; not the
//                    Vitest setup file) replaced by a one-line re-export of test/adapter.mjs, which unwraps the
//                    built RX module factory
//
// Test files and assertions are byte-for-byte the pinned ones. Both runs share one Solid 2.0.6 installation
// (ports/node_modules -> ref) and one bundle of the pinned core and methods (src/internals.js, src/methods.js; in
// the rx run the copies beside the RX build, see vitest.config.mjs). Outcomes are compared test by test.
//
// Usage: node upstream.mjs [file-filter ...]
//   ONLY=original|rx   run a single variant (no comparison)
//   SKIP_BUILD=1       reuse dist/ for the rx variant
//   TYPES=0            skip the type pass
//   (type diagnostics must match test/types-expected.json)
//
// The export surface (test/surface.mjs) is compared with the published package's by name and kind.
//
// The type pass is upstream's `tsc --noEmit` over src (its `lint` script; the *.test-d.ts files are Vitest's
// typecheck project) with TypeScript 6.0.3 from ../../ref. In the rx tree the imports resolve to
// test/adapter.d.mts.
import assert from "node:assert/strict";
import { checkAdapter } from "../check-adapter.mjs";
import { execFileSync, spawnSync } from "node:child_process";
import { cpSync, existsSync, mkdirSync, readdirSync, readFileSync, rmSync, statSync, writeFileSync } from "node:fs";
import { join, relative } from "node:path";
import { here, published, source } from "./pin.mjs";
import { compareSurface } from "./test/surface.mjs";

process.chdir(here);
const top = source();
const pkg = join(top, "frameworks/solid-2");
const filters = process.argv.slice(2);
const files = dir => readdirSync(dir).flatMap(name => {
  const path = join(dir, name);
  return statSync(path).isDirectory() ? files(path).map(f => join(name, f)) : [name];
});
const isTest = file => /\.test(-d)?\.tsx?$/.test(file) || file.startsWith("vitest/");

function stage(variant) {
  const suite = join(".cache", variant);
  rmSync(suite, { recursive: true, force: true });
  const dest = join(suite, "frameworks/solid-2");
  mkdirSync(dest, { recursive: true });
  for (const name of ["src", "package.json", "tsconfig.json"]) cpSync(join(pkg, name), join(dest, name), { recursive: true });
  if (variant === "rx") {
    const adapter = join(here, "test/adapter.mjs");
    for (const file of files(join(dest, "src"))) {
      if (isTest(file)) continue;
      const target = join(dest, "src", file);
      const path = relative(join(target, ".."), adapter).replaceAll("\\", "/");
      writeFileSync(target, `export * from "${path}";\n`);
    }
  }
  return dest;
}

const tsc = join(here, "../../ref/node_modules/tsrs/bin/tsrs");
function typecheck(variant, cwd) {
  // The workspace packages resolve as Vitest resolves them (vitest.config.mjs), and the node types from ref.
  const core = variant === "rx" ? "dist/browser" : "src";
  writeFileSync(join(cwd, "tsconfig.types.json"), JSON.stringify({
    extends: "./tsconfig.json",
    compilerOptions: {
      noEmit: true, declaration: false, isolatedDeclarations: false, typeRoots: [join(here, "../../ref/node_modules/@types")],
      paths: { "@formisch/core/solid-2": [join(here, "src/internals.d.ts")], "@formisch/methods/solid-2": [join(here, "src/methods.d.ts")] },
    },
  }, null, 2));
  void core;
  const proc = spawnSync(process.execPath, [tsc, "-p", "tsconfig.types.json", "--pretty", "false"], { cwd, encoding: "utf8" });
  if (proc.error) throw proc.error;
  const out = proc.stdout + proc.stderr;
  writeFileSync(join(here, ".cache", variant + ".types.txt"), out);
  const errors = out.split(/\r?\n/).filter(line => /^(?:.*: )?error TS\d+:/.test(line));
  const expectedFile = join(here, "test/types-expected.json");
  const expected = existsSync(expectedFile) ? JSON.parse(readFileSync(expectedFile))[variant] : undefined;
  console.log(variant + " types: " + errors.length + " diagnostics");
  for (const e of errors) console.log("  " + e);
  assert.deepEqual(errors, expected, variant + " type diagnostics changed");
  assert.equal(proc.status, errors.length ? 2 : 0, out || "tsc did not finish");
  if (variant === "rx") checkAdapter(here, cwd);
}

const results = new Map();
const variants = process.env.ONLY ? [process.env.ONLY] : ["original", "rx"];
for (const variant of variants) {
  assert(["original", "rx"].includes(variant));
  if (variant === "rx" && !process.env.SKIP_BUILD) execFileSync(process.execPath, ["build.mjs"], { stdio: "inherit" });
  const cwd = stage(variant);
  if (process.env.TYPES !== "0") typecheck(variant, cwd);
  const json = join(here, ".cache", variant + ".json");
  console.log(`\n${variant}`);
  rmSync(json, { force: true });
  const proc = spawnSync(process.execPath, [join(here, "node_modules/vitest/vitest.mjs"), "run", "--config", join(here, "vitest.config.mjs"),
    "--reporter=default", "--reporter=json", "--outputFile=" + json, ...filters], {
    cwd, stdio: "inherit", env: { ...process.env, SUITE: variant },
  });
  if (proc.error) throw proc.error;
  const report = JSON.parse(readFileSync(json));
  const tests = report.testResults.flatMap(file => file.assertionResults.map(test =>
    [relative(join(here, ".cache", variant), file.name) + " > " + test.fullName, test.status]));
  const outcomes = new Map(tests);
  assert.equal(outcomes.size, tests.length, "duplicate test identifiers");
  assert.ok(report.numPassedTests > 0, "no passing tests");
  assert.equal(proc.status, 0, variant + " Vitest run failed");
  assert.equal(report.success, true, variant + " reported suite failures");
  if (!filters.length) {
    assert.equal(outcomes.size, 39, "incomplete pinned suite");
    assert.equal(report.numPassedTests, 39, "unexpected failures or skips");
  }
  results.set(variant, outcomes);
}

published();
{
  const { count, problems } = compareSurface(here);
  for (const problem of problems) console.log(`≠ surface: ${problem}`);
  console.log(problems.length ? `${problems.length} export differences` : `✓ all ${count} exports of @formisch/solid/v2 1.3.0, same value/type kinds`);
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
