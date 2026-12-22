// Replay the upstream tests without editing any imports or assertions. Every
// suite lives beside either the pinned source bundle or a JS host for rx-build.
import "../fresh.mjs";
import assert from "node:assert/strict";
import { createHash } from "node:crypto";
import { execFileSync, spawnSync } from "node:child_process";
import { cpSync, existsSync, mkdirSync, readdirSync, readFileSync, rmSync, symlinkSync, writeFileSync } from "node:fs";
import { join, relative } from "node:path";
import { fileURLToPath, pathToFileURL } from "node:url";
import { createApp } from "@reactivescript/runtime";
import { build } from "esbuild";
import { transformAsync } from "@solidjs/compiler";

const pin = "4f10ba6d47030f80f18d210e75b74d4557cdd5b6";
const hash = "41600ceda1ac56609c5724b097ae0358e1ed260f0d3e45cff03df8e7eb2f9c1c";
process.chdir(fileURLToPath(new URL(".", import.meta.url)));
mkdirSync(".cache", { recursive: true });
const archive = ".cache/main.tar.gz";
if (!existsSync(archive)) execFileSync("curl", [
  "-fsSL", "--retry", "3", "-o", archive,
  `https://codeload.github.com/solidjs-community/solid-primitives/tar.gz/${pin}`,
]);
assert.equal(createHash("sha256").update(readFileSync(archive)).digest("hex"), hash);
const upstream = join(process.cwd(), ".cache", "solid-primitives-" + pin);
execFileSync("tar", ["-xzf", archive, "-C", ".cache"]);
const manifest = JSON.parse(readFileSync("package.json"));
const all = Object.keys(manifest.exports).map(sub => sub.slice(2)).filter(name => !name.includes("/"));
const legacy = new Set(["fetch", "resource"]);
const packages = readdirSync(join(upstream, "packages")).filter(name =>
  !legacy.has(name) && existsSync(join(upstream, "packages", name, "package.json")));
const names = process.argv.length > 2 ? process.argv.slice(2) : all;
for (const name of names) assert(packages.includes(name), "unknown Solid 2 package " + name);
if (process.argv.length === 2) {
  const expected = packages.flatMap(name => {
    const pkg = JSON.parse(readFileSync(join(upstream, "packages", name, "package.json")));
    const subpaths = Object.keys(pkg.exports).filter(key => key.startsWith("./"));
    return ["./" + name, ...subpaths.map(key => "./" + name + key.slice(1))];
  });
  assert.deepEqual(Object.keys(manifest.exports).sort(), expected.sort(), "Solid 2 package entry points");
}

async function bundle(name, entry, module = "index.ts", ssr = false) {
  const root = join(upstream, "packages");
  const source = join(root, name, "src", module);
  const result = await build({
    metafile: true,
    bundle: true, format: "esm", platform: "neutral", target: "esnext", tsconfigRaw: {},
    entryPoints: [existsSync(source) ? source : source + "x"], outfile: entry,
    external: ["solid-js", "@solidjs/*", "@tauri-apps/plugin-store", "node:*", "chokidar", "graphql"],
    plugins: [{
      name: "pinned-primitives",
      setup(context) {
        context.onLoad({ filter: /\.tsx$/ }, async ({ path }) => {
          const { code } = await transformAsync(readFileSync(path, "utf8"), {
            filename: path, moduleName: "@solidjs/web", generate: ssr ? "ssr" : "dom", hydratable: !ssr, omitNestedClosingTags: false,
          });
          return { contents: code, loader: "tsx", resolveDir: join(path, "..") };
        });
        context.onResolve({ filter: /^@solid-primitives\// }, ({ path }) => {
          const [, pkg, ...sub] = path.split("/");
          const json = JSON.parse(readFileSync(join(root, pkg, "package.json"), "utf8"));
          const branch = json.exports[[".", ...sub].join("/")] ?? json.exports;
          return { path: join(root, pkg, branch.import["@solid-primitives/source"] ?? branch["@solid-primitives/source"]) };
        });
      },
    }],
  });
  return Object.values(result.metafile.outputs).flatMap(out => out.exports).sort();
}

const surfaces = new Map();
const cases = new Map();
const counts = new Map();
async function stage(variant, name, src, file, subpath = name) {
  mkdirSync(join(src, file, ".."), { recursive: true });
  const entry = join(src, file + ".js");
  if (variant === "original") {
    surfaces.set(subpath, await bundle(name, entry, file + ".ts"));
    return;
  }
  const adapter = join(process.cwd(), "test", subpath + ".mjs");
  const path = relative(join(entry, ".."), adapter).replaceAll("\\", "/");
  writeFileSync(entry, `export * from "${path}";\n`);
  const expected = surfaces.get(subpath);
  if (!expected) return;
  if (subpath === "sse/worker-handler") {
    // This entry installs listeners on self at import and has no named exports.
    assert.deepEqual(expected, []);
    return;
  }
  const host = await import(pathToFileURL(adapter));
  const provider = await import("@rx-ports/solid-primitives/" + subpath);
  const api = provider.default(createApp({ root: null }));
  assert.deepEqual(Object.keys(host).sort(), expected, subpath + " test adapter exports");
  // MO-1c reserves a native default export for a component. The upstream
  // default here is the same function as the named export.
  if (subpath === "raf") assert.equal(host.default, host.createRAF);
  const nativeKey = key => subpath === "raf" && key === "default" ? "createRAF" : key;
  assert.deepEqual(expected.filter(key => !(nativeKey(key) in api)), [], subpath + " missing native exports");
}

for (const variant of process.env.ONLY ? [process.env.ONLY] : ["original", "rx"]) {
  assert(["original", "rx"].includes(variant));
  const suite = join(process.cwd(), ".cache", variant);
  rmSync(suite, { recursive: true, force: true });
  mkdirSync(join(suite, "node_modules/@solid-primitives"), { recursive: true });
  cpSync(join(upstream, "scripts/test-utils"), join(suite, "scripts/test-utils"), { recursive: true });
  if (variant === "rx") execFileSync(process.execPath, ["../../compiler/build-lib.mjs"], { stdio: "inherit" });
  const needsUtils = names.includes("signal-builders") || names.includes("page-utilities");
  const needsImmutable = names.includes("keyed") || names.includes("refs");
  if ((needsImmutable || needsUtils) && !names.includes("utils")) {
    // The upstream tests use update(), compare() or INTERNAL_OPTIONS to prepare inputs.
    const utils = join(suite, "node_modules/@solid-primitives/utils");
    mkdirSync(utils, { recursive: true });
    writeFileSync(join(utils, "package.json"), JSON.stringify({
      name: "@solid-primitives/utils", type: "module", exports: { ".": "./index.js", "./immutable": "./immutable/index.js" },
    }));
    if (needsImmutable) await stage(variant, "utils", utils, "immutable/index", "utils/immutable");
    if (needsUtils) await stage(variant, "utils", utils, "index");
  }
  if (names.includes("mouse") && !names.includes("static-store")) {
    const stores = join(suite, "node_modules/@solid-primitives/static-store");
    mkdirSync(stores, { recursive: true });
    writeFileSync(join(stores, "package.json"), JSON.stringify({
      name: "@solid-primitives/static-store", type: "module", exports: "./index.js",
    }));
    await stage(variant, "static-store", stores, "index");
  }
  for (const name of names) {
    const dest = join(suite, "packages", name);
    const src = join(dest, "src");
    mkdirSync(src, { recursive: true });
    cpSync(join(upstream, "packages", name, "test"), join(dest, "test"), { recursive: true });
    // The hydration harness spawns a separate process using package names.
    writeFileSync(join(dest, "package.json"), JSON.stringify({
      name: "@solid-primitives/" + name, type: "module", exports: name === "utils" ? {
        ".": "./src/index.js", "./immutable": "./src/immutable/index.js", "./colors": "./src/colors/index.js",
      } : "./src/index.js",
    }));
    symlinkSync(dest, join(suite, "node_modules/@solid-primitives", name), "junction");
    await stage(variant, name, src, "index");
    // Some upstream tests import the TypeScript extension explicitly.
    cpSync(join(src, "index.js"), join(src, "index.ts"));
    // Preserve direct imports used by tests, including worker-only entries.
    const modules = {
      analytics: ["analytics", "guard"], sse: ["sse", "transform"],
    };
    for (const file of modules[name] ?? []) writeFileSync(join(src, file + ".js"), 'export * from "./index.js";\n');
    if (name === "virtual") cpSync(join(src, "index.js"), join(src, "index.jsx"));
    if (name === "upload") {
      if (variant === "original") await bundle(name, join(src, "helpers.js"), "helpers.ts");
      else cpSync(join("dist", "browser", "upload-files.js"), join(src, "helpers.js"));
    }
    const extra = {
      analytics: { relay: "relay", "relay/solidstart": "relay/solidstart", "relay/tanstack": "relay/tanstack" },
      workers: { worker: "worker-scope" }, sse: { worker: "worker", "worker-handler": "worker-handler" },
    };
    for (const [key, file] of Object.entries(extra[name] ?? {})) {
      await stage(variant, name, src, file, name + "/" + key);
    }
    if (name === "interaction") {
      // This test loads a second copy of the implementation. Keep only Solid
      // and the runtime external so the two inert registries really are separate.
      const copy = join(src, "inert.ts");
      if (variant === "original") await bundle(name, copy, "inert.ts");
      else await build({
        entryPoints: ["test/interaction.mjs"], outfile: copy,
        bundle: true, format: "esm", platform: "browser", target: "esnext", tsconfigRaw: {},
        external: ["solid-js", "@solidjs/*", "@reactivescript/runtime"],
      });
    }
    // The async server test streams its own README from disk.
    if (name === "async") cpSync(join(upstream, "packages", name, "README.md"), join(dest, "README.md"));
    if (name === "event-bus") {
      // Server tests import these source files individually.
      for (const file of ["eventBus", "emitter", "eventHub", "eventStack"]) {
        writeFileSync(join(src, file + ".js"), 'export * from "./index.js";\n');
      }
    }
    if (name === "storage") {
      writeFileSync(join(src, "persisted.js"), 'export * from "./index.js";\n');
      await stage(variant, name, src, "tauri", "storage/tauri");
    }
    if (name === "utils") {
      await stage(variant, name, src, "immutable/index", "utils/immutable");
      await stage(variant, name, src, "colors/index", "utils/colors");
      for (const file of ["helpers", "manipulation"]) {
        writeFileSync(join(src, "colors", file + ".js"), 'export * from "./index.js";\n');
      }
    }
  }
  for (const mode of ["dom", "ssr"]) {
    if (mode === "ssr" && !names.some(name =>
      ["ts", "tsx"].some(ext => existsSync(join(suite, "packages", name, "test/server.test." + ext))))) continue;
    if (mode === "ssr" && variant === "original") {
      for (const name of ["virtual", "favicon", "drag-drop", "upload"]) {
        if (!names.includes(name)) continue;
        const src = join(suite, "packages", name, "src");
        await bundle(name, join(src, "index.js"), "index.ts", true);
        if (name === "virtual") cpSync(join(src, "index.js"), join(src, "index.jsx"));
      }
    }
    console.log(`\n${variant} • ${mode} • ${names.join(", ")}`);
    const json = join(suite, mode + ".json");
    const proc = spawnSync(process.execPath, ["node_modules/vitest/vitest.mjs", "run", "--mode", mode,
      "--reporter=default", "--reporter=json", "--outputFile=" + json], {
      stdio: "inherit", env: { ...process.env, SUITE: variant },
    });
    if (proc.error) throw proc.error;
    if (proc.status !== 0) process.exitCode = 1;
    else {
      const results = JSON.parse(readFileSync(json)).testResults;
      const tests = results.flatMap(file =>
        file.assertionResults.map(test => `${relative(suite, file.name)} ${test.fullName} ${test.status}`)
      ).sort();
      if (cases.has(mode)) assert.deepEqual(tests, cases.get(mode), mode + " test list and outcomes");
      cases.set(mode, tests);
      const statuses = results.flatMap(file => file.assertionResults.map(test => test.status));
      const passed = statuses.filter(status => status === "passed").length;
      const todo = statuses.filter(status => status === "todo").length;
      assert.equal(passed + todo, statuses.length, "unexpected skipped or unexecuted tests");
      counts.set(mode, { passed, todo });
    }
  }
}
if (!process.env.ONLY && !process.exitCode) {
  if (names.includes("floating")) {
    const { compareGeometry } = await import("./test/floating-geometry.mjs");
    const original = await import(pathToFileURL(join(upstream, "packages/floating/src/compute.ts")));
    compareGeometry(original.computePositionFromRects);
    console.log("✓ 10,000 additional floating geometry comparisons");
  }
  // Exclude helpers staged solely to satisfy imports in the selected tests.
  for (const key of surfaces.keys()) if (!names.includes(key.split("/")[0])) surfaces.delete(key);
  const total = map => [...map.values()].reduce((n, items) => n + items.length, 0);
  console.log(`✓ ${total(surfaces)} upstream exports from ${surfaces.size} entry points, ${total(cases)} matching test outcomes`);
  const passed = [...counts.values()].reduce((n, count) => n + count.passed, 0);
  console.log(`✓ ${passed} passed, ${total(cases) - passed} upstream TODO`);
  console.log(`✓ Checked ${names.length} of ${packages.length} packages in the pinned workspace`);
}
