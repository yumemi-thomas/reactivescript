// Differential replay of the pinned @tanstack/solid-router (2.0.0-rc.12, Solid 2) tests.
//
// The pinned package (pin.mjs) is copied twice:
//
//   .cache/original  the pinned sources, unchanged
//   .cache/rx        the same tree with every file under src/ replaced by a one-line re-export of test/adapter.mjs,
//                    which unwraps the built RX package (its module factory ABI) and nothing else (src/flightData and
//                    src/utils, internals two client suites import, re-export test/internals.mjs: the package's copies)
//
// One staged assertion accounts for Solid 2.0.6 stream framing. Both variants run the same tests in the client run
// (jsdom) and the server run (`--mode server`, tests/server). Both variants share one Solid 2.0.6 installation
// (ports/node_modules -> ref) and the npm builds of router-core and history at the pin's versions. Outcomes are
// compared test by test.
//
// Usage: node upstream.mjs [file-filter ...]
//   ONLY=original|rx   run a single variant (no comparison)
//   SKIP_BUILD=1       reuse dist/ for the rx variant
//   TYPES=0            skip the type pass
//   MODE=client|server run one of the two runs
//
// The type pass is tsc over the package's tsconfig.json (src and tests, as upstream's editor sees them; its
// *.test-d.tsx files are Vitest's typecheck project) with TypeScript 6.0.3 from ../../ref. Diagnostics must match
// test/types-expected.json.
import assert from "node:assert/strict";
import { checkAdapter } from "../check-adapter.mjs";
import { execFileSync, spawnSync } from "node:child_process";
import { cpSync, existsSync, mkdirSync, readdirSync, readFileSync, rmSync, statSync, writeFileSync } from "node:fs";
import { join, relative } from "node:path";
import { here, source } from "./pin.mjs";

process.chdir(here);
const top = source();
const pkg = join(top, "packages/solid-router");
const filters = process.argv.slice(2);
const files = dir => readdirSync(dir).flatMap(name => {
  const path = join(dir, name);
  return statSync(path).isDirectory() ? files(path).map(f => join(name, f)) : [name];
});

function stage(variant) {
  const suite = join(".cache", variant);
  rmSync(suite, { recursive: true, force: true });
  const dest = join(suite, "packages/solid-router");
  mkdirSync(dest, { recursive: true });
  for (const name of ["src", "tests", "package.json", "tsconfig.json"]) cpSync(join(pkg, name), join(dest, name), { recursive: true });
  // Solid 2.0.6 flushes the document end in the final patch record. Keep
  // the complete template+script check and require the exact closing tags.
  // Only the two disposable copies change. Fail on a different fixture.
  const stream = join(dest, "tests/server/renderToStreamRecords.test.tsx");
  const input = readFileSync(stream, "utf8");
  const end = String.raw`<\/script>$/`;
  assert.equal(input.split(end).length, 2, "review the pinned stream assertion");
  writeFileSync(stream, input.replace(end, String.raw`<\/script><\/body><\/html>$/`));
  cpSync(join(top, "tsconfig.json"), join(suite, "tsconfig.json"));
  const core = "packages/router-core/src/ssr/ssr-match-id.ts";
  mkdirSync(join(suite, core, ".."), { recursive: true });
  cpSync(join(top, core), join(suite, core));
  if (variant === "rx") {
    // two internals the client suites import by file (../src/flightData, ../src/utils) re-export test/internals.mjs,
    // the browser build's copies; every other file the package's surface, test/adapter.mjs
    const internal = /^(flightData|utils)\.tsx?$/;
    for (const file of files(join(dest, "src"))) {
      const target = join(dest, "src", file);
      const adapter = join(here, internal.test(file) ? "test/internals.mjs" : "test/adapter.mjs");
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
    compilerOptions: { noEmit: true, typeRoots: [join(here, "node_modules/@types"), join(here, "../../ref/node_modules/@types")] },
    include: ["src", "tests"],
  }, null, 2));
  const proc = spawnSync(process.execPath, [tsc, "-p", "tsconfig.types.json", "--pretty", "false"], { cwd, encoding: "utf8" });
  if (proc.error) throw proc.error;
  const out = proc.stdout + proc.stderr;
  writeFileSync(join(here, ".cache", variant + ".types.txt"), out);
  const errors = out.split(/\r?\n/).filter(line => /^(?:.*: )?error TS\d+:/.test(line));
  const expectedFile = join(here, "test/types-expected.json");
  const expected = existsSync(expectedFile) ? JSON.parse(readFileSync(expectedFile))[variant] : undefined;
  console.log(variant + " types: " + errors.length + " diagnostics");
  for (const e of errors.slice(0, 40)) console.log("  " + e);
  if (errors.length > 40) console.log(`  … ${errors.length - 40} more in .cache/${variant}.types.txt`);
  assert.deepEqual(errors, expected, variant + " type diagnostics changed");
  assert.equal(proc.status, errors.length ? 2 : 0, out || "tsc did not finish");
  if (variant === "rx") checkAdapter(here, cwd);
}

const vitest = join(here, "node_modules/vitest/vitest.mjs");
const results = new Map();
const variants = process.env.ONLY ? [process.env.ONLY] : ["original", "rx"];
if (process.env.MODE) assert(["client", "server"].includes(process.env.MODE), "unknown test mode");
const modes = process.env.MODE ? [process.env.MODE] : ["client", "server"];
for (const variant of variants) {
  assert(["original", "rx"].includes(variant));
  if (variant === "rx" && !process.env.SKIP_BUILD) execFileSync(process.execPath, ["build.mjs"], { stdio: "inherit" });
  const cwd = stage(variant);
  if (process.env.TYPES !== "0") typecheck(variant, cwd);
  const outcomes = new Map();
  for (const mode of modes) {
    const json = join(here, ".cache", `${variant}.${mode}.json`);
    console.log(`\n${variant} (${mode})`);
    rmSync(json, { force: true });
    const proc = spawnSync(process.execPath, [vitest, "run", "--config", join(here, "vitest.config.mjs"), ...(mode === "server" ? ["--mode", "server"] : []),
      "--reporter=dot", "--reporter=json", "--outputFile=" + json, ...filters], {
      cwd, stdio: "inherit", env: { ...process.env, SUITE: variant },
    });
    if (proc.error) throw proc.error;
    const report = JSON.parse(readFileSync(json));
    // a file that fails to load has no assertion results: count it as one failed outcome so it cannot disappear
    const tests = report.testResults.flatMap(file => {
      const name = relative(join(here, ".cache", variant), file.name);
      return file.assertionResults.length ? file.assertionResults.map(test => [`${mode}: ${name} > ${test.fullName}`, test.status])
        : [[`${mode}: ${name} (file)`, file.status === "passed" ? "passed" : "failed"]];
    });
    // upstream repeats a few names (parametrised cases with equal titles): the n-th repeat is `name #n`, by file order
    for (const [name, status] of tests) {
      let key = name;
      for (let n = 2; outcomes.has(key); n++) key = `${name} #${n}`;
      outcomes.set(key, status);
    }
    assert.equal(proc.status, 0, `${variant} ${mode} run failed`);
    assert.equal(report.success, true, `${variant} ${mode} run reported failures`);
    if (!filters.length) {
      const [total, passed] = mode === "server" ? [69, 69] : [922, 918];
      assert.equal(tests.length, total, `incomplete pinned ${mode} suite`);
      assert.equal(report.numPassedTests, passed, `unexpected ${mode} failures or skips`);
    }
  }
  results.set(variant, outcomes);
}

if (results.size === 2) {
  const [a, b] = [results.get("original"), results.get("rx")];
  const names = [...new Set([...a.keys(), ...b.keys()])].sort();
  const diff = names.filter(name => a.get(name) !== b.get(name));
  writeFileSync(join(here, ".cache", "diff.txt"), diff.map(name => `${name}: original ${a.get(name)}, rx ${b.get(name)}`).join("\n") + "\n");
  for (const name of diff.slice(0, 60)) console.log(`≠ ${name}: original ${a.get(name)}, rx ${b.get(name)}`);
  if (diff.length > 60) console.log(`… ${diff.length - 60} more in .cache/diff.txt`);
  const count = (map, status) => [...map.values()].filter(s => s === status).length;
  for (const [variant, map] of results) {
    console.log(`${variant}: ${count(map, "passed")} passed, ${count(map, "failed")} failed, ${count(map, "skipped") + count(map, "pending") + count(map, "todo")} skipped/todo of ${map.size}`);
  }
  console.log(diff.length ? `${diff.length} outcomes differ` : `✓ all ${names.length} outcomes match`);
  if (diff.length) process.exitCode = 1;
}
