// End-to-end native npm packages. Requires the release CLI, Node addon, runtime and ref dependencies.
import assert from "node:assert/strict";
import { execFileSync, spawnSync } from "node:child_process";
import { cpSync, existsSync, mkdirSync, mkdtempSync, readFileSync, realpathSync, rmSync, symlinkSync, writeFileSync } from "node:fs";
import { createRequire } from "node:module";
import { tmpdir } from "node:os";
import path from "node:path";
import { fileURLToPath, pathToFileURL } from "node:url";
import { chromium } from "playwright";
import { loadModules } from "../../ref/src/modules.ts";
import { checkModules } from "../../ref/src/check.ts";
import { readDisk } from "../../ref/disk.ts";
import { compileModules } from "../../ref/compile/emit.ts";

const repo = fileURLToPath(new URL("../../", import.meta.url));
const require = createRequire(import.meta.url);
const { app } = require("../index.js");
const { buildSync } = createRequire(path.join(repo, "ref/package.json"))("esbuild");
const rxc = path.join(repo, "compiler/target/release/rxc");
const tmp = realpathSync(mkdtempSync(path.join(tmpdir(), "rx-packages-")));
const ws = path.join(tmp, "workspace"), fresh = path.join(tmp, "consumer");
const read = f => readFileSync(f, "utf8");
const link = (from, to) => { mkdirSync(path.dirname(to), { recursive: true }); symlinkSync(from, to, "dir"); };
function peers(dir) {
  for (const name of ["@solidjs", "solid-js", "seroval", "seroval-plugins"]) link(path.join(repo, "runtime/node_modules", name), path.join(dir, "node_modules", name));
  link(path.join(repo, "ref/node_modules/typescript"), path.join(dir, "node_modules/typescript"));
}
function compile(file, target = "dom") {
  const result = JSON.parse(app(file, target));
  assert.ok(result.modules, JSON.stringify(result.diagnostics ?? result.error));
  return result.modules[file].code;
}
const run = (cmd, args, cwd) => execFileSync(cmd, args, { cwd, encoding: "utf8" });
try {
  cpSync(path.join(repo, "examples/packages"), ws, { recursive: true, filter: f => !["dist", "node_modules"].includes(path.basename(f)) });
  peers(ws);
  // The installed consumer only has generated declarations and runtime JS.
  const core = path.join(ws, "forms/src/core.rx");
  const barrel = path.join(ws, "forms/src/index.rx");
  writeFileSync(core, read(core) + [
    "",
    "export type Options<T extends object> = T & { enabled?: boolean }",
    "export context layout: {",
    "  id: string",
    "  items: number",
    "}",
    "export fn useLayout() => use layout",
    "export context commands: { execute: () => void }",
    "export fn useCommands() => use commands",
    "export fn summary(options: {",
    "  name: string",
    "  id: string",
    "}) => options.name + options.id",
    "export component Pick<T extends string>(p: { value: T; onChange: (v: T) => void }) { <button onClick={() => { p.onChange(p.value) }}>{p.value}</button> }",
    "fn refState() {",
    "  action attach(el: Element) { el.setAttribute(`data-received`, el.tagName) }",
    "  { attach }",
    "}",
    "component Apply(p: { ref?: (el: Element) => void }) { <i ref={p.ref} /> }",
    "component Delegated(p: { state: { attach: (el: Element) => void } }) {",
    "  { state } = p",
    "  action delegate(el: Element) { state.attach(el) }",
    "  <i ref={delegate} /><i ref={el => { state.attach(el) }} />",
    "}",
    "export component Forwarded() {",
    "  state = refState()",
    "  <Apply ref={state.attach} /><Delegated state={state} /><Apply />",
    "}",
    "export component Slot<T>(p: { value: T; children: (value: T) => View }) { <span>{p.children(p.value)}</span> }",
    "export component PassRef(p: { ref: (x: Element) => void }) { <button ref={p.ref} /> }",
    "export component EagerRef(p: { ref: (x: number) => void }) { <span>{str(p.ref(1))}</span> }",
    "export action changeBy(value: number, extra?: number) { count := value + (extra ?? 0) }",
    "export fn forms() => (initial: string) => createForm<string>(initial)",
    "export fn adjusted(ref n: number, ref by?: number) => n + (by ?? 0)",
    "export fn pickSecond<T>(...choices: T[]): T => choices[1]",
    "export fn apply<T, U>(f: (x: T) => U, x: T) => f(x)",
    "export fn later<T, U>(f: (x: T) => U) => (x: T) => f(x)",
    "",
  ].join("\n"));
  writeFileSync(barrel, read(barrel) + '\nexport { forms, useLayout, useCommands, apply, later, pickSecond, adjusted, PassRef, EagerRef, Pick, Slot, Forwarded, changeBy } from "./core"\n');
  // The same core is reachable as a public subpath and through a longer
  // barrel graph. Its imports must have the same names in both builds.
  writeFileSync(path.join(ws, "forms/src/first.rx"), "export base = 2\n");
  writeFileSync(path.join(ws, "forms/src/second.rx"), "export unit = 1\n");
  writeFileSync(barrel, 'import { base } from "./first"\n' + read(barrel) + '\nexport size = base\n');
  writeFileSync(core, 'import { unit } from "./second"\n' + read(core).replace("count + 1", "count + unit"));
  // A native package can bind host facilities through small JS adapters.
  // Exercise both the executable graph and the public type-only graph.
  const query = path.join(ws, "query/src/index.rx");
  const helpers = path.join(ws, "query/src/host");
  mkdirSync(helpers);
  writeFileSync(query, 'import { upper, controls } from "./host/text.js"\nexport type { Text as QueryText } from "./host/types.js"\n' +
    read(query).replace("term.toUpperCase()", "upper(term)") +
    '\nexport fn createControls() {\n  instance = controls()\n  { start: instance.start, read: instance.read }\n}\n');
  writeFileSync(path.join(helpers, "text.js"), 'export { upper } from "./convert.js"; export const controls = () => ({ start() {}, read: () => 1 });');
  writeFileSync(path.join(helpers, "convert.js"), 'export const upper = s => s.toUpperCase();');
  writeFileSync(path.join(helpers, "text.d.rx"), 'export pure fn upper(input: string): string\nexport pure fn controls(): { start: () => void; read: () => number } instantiates');
  writeFileSync(path.join(helpers, "text.d.ts"), 'import type { Text } from "./types.js"; export function upper(s: Text): Text; export function controls(): { start: () => void; read: () => number };');
  writeFileSync(path.join(helpers, "types.d.ts"), 'export type Text = string;');
  // The adapter imports a conditional type back from its native caller.
  // Omitting resolution of that edge leaked undeclared T_1 into dist.
  writeFileSync(query, 'import { wrap } from "./host/text.js"\n' + read(query) +
    '\nexport type Widen<T> = T extends number ? number : T\n' +
    'export type Wrapped<T> = { value: T }\n' +
    'export fn makeWrapped<T>(x: T) {\n  result = wrap<T>(x)\n  result\n}\n');
  for (const [ext, declaration] of [
    ["js", "export const wrap = value => ({ value });"],
    ["d.rx", "export pure fn wrap<T>(x: T): Wrapped<Widen<T>> instantiates"],
    ["d.ts", 'import type { Wrapped, Widen } from "../index.js"; export function wrap<T>(x: T): Wrapped<Widen<T>>;'],
  ]) {
    const file = path.join(helpers, "text." + ext);
    writeFileSync(file, read(file) + "\n" + declaration);
  }
  writeFileSync(query, 'import { allocator } from "./host/text.js"\n' + read(query) +
    '\nexport fn createPool() {\n  acquire = allocator()\n  acquire\n}\n');
  for (const [ext, declaration] of [
    ["js", "export function allocator() { let n = 0; return value => ({ value, index: ++n, close() {} }); }"],
    ["d.rx", "export pure fn allocator(): setup (value: string) => { value: string; index: number; close: () => void } instantiates"],
    ["d.ts", "export function allocator(): (value: string) => { value: string; index: number; close: () => void };"],
  ]) {
    const file = path.join(helpers, "text." + ext);
    writeFileSync(file, read(file) + "\n" + declaration);
  }
  writeFileSync(path.join(helpers, "private.js"), 'throw Error("not part of the package");');
  const archives = [];
  for (const name of ["forms", "ui", "query"]) {
    const dir = path.join(ws, name);
    link(dir, path.join(ws, "node_modules/@acme", name));
    if (name === "ui") run(process.execPath, [path.join(repo, "compiler/build-lib.mjs")], dir);
    else run(rxc, ["build", "--lib"], dir);
    const [pack] = JSON.parse(run("npm", ["pack", "--offline", "--ignore-scripts", "--json"], dir));
    assert(!pack.files.some(f => f.path.startsWith("src/")));
    if (name === "query") {
      const files = pack.files.filter(f => f.path.includes("/host/")).map(f => f.path).sort();
      assert.deepEqual(files, [
        "dist/browser/host/convert.js", "dist/browser/host/text.js",
        "dist/host/text.d.ts", "dist/host/types.d.ts",
        "dist/server/host/convert.js", "dist/server/host/text.js",
      ]);
    }
    for (const file of ["index.d.rx", "index.d.ts", "browser/index.js", "server/index.js"]) {
      assert(pack.files.some(f => f.path === "dist/" + file), file);
      assert(!read(path.join(dir, "dist", file)).includes(tmp));
    }
    for (const target of ["browser", "server"]) {
      const map = JSON.parse(read(path.join(dir, "dist", target, "index.js.map")));
      assert(map.mappings && map.sourcesContent[0] === read(path.join(dir, "src/index.rx")));
    }
    archives.push(path.join(dir, pack.filename));
  }
  for (const ext of ["ts", "rx"]) {
    assert.match(read(path.join(ws, "forms/dist/core.d." + ext)), /by\?: number/);
  }
  // TypeScript can emit declarations that refer to a name consumers
  // cannot see. Even a stale declaration in dist must not hide that.
  const queryDir = path.dirname(path.dirname(query));
  const goodTypes = read(path.join(queryDir, "dist/host/types.d.ts"));
  writeFileSync(path.join(queryDir, "dist/host/missing.d.ts"), "export type Private = string;");
  writeFileSync(path.join(helpers, "types.d.ts"), 'export type Text = string; export type Leaked = import("./missing.js").Private;');
  const invalidTypes = spawnSync(rxc, ["build", "--lib"], { cwd: queryDir, encoding: "utf8" });
  assert.notEqual(invalidTypes.status, 0);
  assert.match(invalidTypes.stderr, /invalid published declarations[\s\S]*TS2307/);
  assert.equal(read(path.join(queryDir, "dist/host/types.d.ts")), goodTypes);
  writeFileSync(path.join(helpers, "types.d.ts"), goodTypes);
  console.log("✓ package builds check declarations independently of stale dist files");
  const workspace = path.join(ws, "main.rx");
  writeFileSync(workspace, read(workspace).replace("createForm, label", "createForm, adjusted, Slot, Forwarded, label")
    .replace("  form = ", "  shown = adjusted(count)\n  form = ").replace("</button>", "</button><Forwarded />").replace("{count}/", "<Slot value={shown}>{view (n) { <b>{n}</b> }}</Slot>/"));
  writeFileSync(workspace, 'import { forms } from "@acme/forms"\nimport { createPool } from "@acme/query"\n' +
    read(workspace).replace("  shown = ", [
      '  make = forms()',
      '  item = make("blue")',
      '  acquire = createPool()',
      '  first = acquire("A")',
      '  second = acquire("B")',
      '  shown = ',
    ].join("\n")).replace('increment() }', 'increment() item.change("red") }')
      .replace("<Forwarded />", "<Forwarded /><output>{first.value}{first.index}/{second.value}{second.index}/{item.value}</output>"));
  const invalid = path.join(ws, "invalid");
  cpSync(path.join(ws, "forms"), invalid, { recursive: true });
  const invalidBuild = (text, expected) => {
    writeFileSync(path.join(invalid, "src/index.rx"), text);
    const result = spawnSync(rxc, ["build", "--lib"], { cwd: invalid, encoding: "utf8" });
    assert.notEqual(result.status, 0);
    assert.match(result.stderr, expected);
  };
  invalidBuild("privateValue = 1", /no public names/);
  invalidBuild('export { missing } from "./core"', /NOT_EXPORTED/);
  invalidBuild('export source count: number := "bad"', /TS2345|TS2322/);
  invalidBuild('export { Dialog } from "@acme/ui"', /outside the declared package dependencies/);
  assert.equal(read(path.join(invalid, "dist/index.d.rx")), read(path.join(ws, "forms/dist/index.d.rx")));
  const adapters = 'import pure { read } from "./adapter.js"\nexport fn query() => read()';
  const adapter = path.join(invalid, "src/adapter.js");
  writeFileSync(adapter, 'export { read } from "missing-package";');
  invalidBuild(adapters, /missing-package outside the declared package dependencies/);
  writeFileSync(path.join(invalid, "private.js"), "export function read() {}");
  writeFileSync(adapter, 'export { read } from "../private.js";');
  invalidBuild(adapters, /library helper must be a file under src/);
  rmSync(adapter);
  symlinkSync(path.join(invalid, "private.js"), adapter);
  invalidBuild(adapters, /library helper must be a file under src/);
  assert(!existsSync(path.join(invalid, "dist/browser/adapter.js")));
  console.log("✓ package adapters are confined to src and declared dependencies");
  compile(workspace);
  assert.deepEqual(checkModules(loadModules(workspace, readDisk)).diags, []);
  console.log("✓ built and packed three linked packages");
  mkdirSync(fresh);
  writeFileSync(path.join(fresh, "package.json"), '{"private":true,"type":"module"}');
  run("npm", ["install", "--offline", "--legacy-peer-deps", "--ignore-scripts", "--no-audit", "--no-fund", ...archives], fresh);
  peers(fresh);
  link(path.join(repo, "runtime"), path.join(fresh, "node_modules/@reactivescript/runtime"));
  const file = path.join(fresh, "main.rx"), source = read(workspace);
  writeFileSync(file, source);
  const set = loadModules(file, readDisk);
  assert.equal(set.programs.size, 1);
  assert.equal(set.signatures.size, 4);
  assert.deepEqual(checkModules(set).diags, []);
  assert.match(compileModules(set).files.get("main.mjs"), /from "@acme\/forms"/);
  for (const target of ["dom", "ssr"]) writeFileSync(path.join(fresh, target + ".js"), compile(file, target));
  const { default: main } = await import(pathToFileURL(path.join(fresh, "ssr.js")));
  const { createApp, generateHydrationScript } = await import(pathToFileURL(path.join(repo, "runtime/dist/server.js")));
  const render = () => new Promise(resolve => {
    const rt = createApp();
    let html = "";
    rt.stream(main(rt), { write(s) { html += s; }, end() { resolve(html); } });
  });
  const html = await render();
  assert.match(html, /TEA/);
  assert.match(html, /blue/);
  assert.equal(await render(), html);
  const client = buildSync({ stdin: { contents: `
    import main from "./dom.js";
    import {createApp} from "@reactivescript/runtime";
    for (const root of document.querySelectorAll("main")) {
      const rt = createApp({root});
      rt.mount(main(rt), root.hasChildNodes());
    }`, resolveDir: fresh }, bundle: true, write: false, platform: "browser", conditions: ["browser", "development"] }).outputFiles[0].text;
  const browser = await chromium.launch();
  try {
    const page = await browser.newPage();
    page.setDefaultTimeout(4000);
    const errors = [];
    page.on("pageerror", e => errors.push(e.message));
    page.on("console", m => { if (m.text().includes("STRICT_READ_UNTRACKED")) errors.push(m.text()); });
    await page.setContent(generateHydrationScript() + "<main>" + html + "</main><main></main>");
    await page.addScriptTag({ content: client });
    assert.deepEqual(errors, []);
    assert.deepEqual(await page.locator("main > i").evaluateAll(ns => ns.map(n => n.getAttribute("data-received"))), ["I", "I", "I", null, "I", "I", "I", null]);
    const buttons = page.locator("button");
    assert.deepEqual(await buttons.allTextContents(), ["TEA 0/0", "TEA 0/0"]);
    const outputs = page.locator("main > output");
    assert.deepEqual(await outputs.allTextContents(), ["A1/B2/blue", "A1/B2/blue"]);
    await buttons.first().click();
    await page.waitForFunction(() => document.querySelector("button").textContent === "JUICE 1/1");
    assert.deepEqual(await buttons.allTextContents(), ["JUICE 1/1", "TEA 0/0"]);
    assert.deepEqual(await outputs.allTextContents(), ["A1/B2/red", "A1/B2/blue"]);
    assert.deepEqual(errors, []);
  } finally { await browser.close(); }
  console.log("✓ installed packages render, hydrate and share state only within one app");
  function reject(text, code) {
    writeFileSync(file, text);
    const rust = JSON.parse(app(file)).diagnostics ?? [];
    const ref = checkModules(loadModules(file, readDisk)).diags;
    for (const ds of [rust, ref]) assert(ds.some(d => d.code === code), code + " " + JSON.stringify(ds));
  }
  reject('import { Slot } from "@acme/forms"\nexport default component App() { <Slot value={1}>static</Slot> }', "VIEW_FN_EXPECTED");
  const optional = 'import { changeBy } from "@acme/forms"\nexport default component App() { <button onClick={() => { changeBy(1) }}>change</button> }';
  writeFileSync(file, optional);
  compile(file);
  reject(optional.replace("changeBy(1)", "changeBy()"), "ARGUMENT_COUNT");
  reject(optional.replace("changeBy(1)", "changeBy(1, 2, 3)"), "ARGUMENT_COUNT");
  assert.match(read(path.join(ws, "forms/dist/core.d.ts")), /extra\?: number/);
  reject(source.replace("{first.value}", '{acquire("wrong").value}'), "INSTANTIATION_NOT_BOUND");
  reject(source.replace('acquire("B")', 'acquire(form.value)'), "SNAPSHOT_ARGUMENT");
  reject(source.replace("{first.value}", "{first.close()}"), "IO_IN_REACTIVE");
  reject(source.replace("{first.value}", "{item.change('orange')}"), "ACTION_CALLED_IN_OWNED_SCOPE");
  console.log("✓ installed host and native factories preserve ownership and command restrictions");
  const contextApp = [
    'import { useLayout, useCommands } from "@acme/forms"',
    'import { layout, commands } from "@acme/forms/core"',
    'action execute() { log(1) }',
    'export default component App() {',
    '  provide layout = { id: "button", items: 1 }',
    '  provide commands = { execute }',
    '  options = useLayout()',
    '  ops = useCommands()',
    '  <button onClick={ops.execute}>{options.id}</button>',
    '}',
  ].join("\n");
  writeFileSync(file, contextApp);
  compile(file);
  assert.deepEqual(checkModules(loadModules(file, readDisk)).diags, []);
  reject(contextApp.replace(/provide layout = .+/, ""), "CONTEXT_NOT_FOUND");
  reject(contextApp.replace("{options.id}", "{str(ops.execute())}"), "ACTION_CALLED_IN_OWNED_SCOPE");
  console.log("✓ installed helpers retain context identity and callback effects across barrels");
  const refApp = [
    'import { PassRef, EagerRef } from "@acme/forms"',
    'import { layout, summary } from "@acme/forms/core"',
    'import type { Options } from "@acme/forms/core"',
    'params: Options<{ id: string; name: string }> = { id: "x", name: "a" }',
    'provide layout = { id: summary(params), items: 1 }',
    'source ready := false',
    'export default component App() { <PassRef ref={el => { ready := true }} /> }',
  ].join("\n");
  writeFileSync(file, refApp);
  compile(file);
  assert.deepEqual(checkModules(loadModules(file, readDisk)).diags, []);
  reject(refApp.replace("<PassRef", "<EagerRef"), "ACTION_CALLED_IN_OWNED_SCOPE");
  console.log("✓ native refs retain their callback requirements across installed barrels");
  const controlsApp = [
    'import { createControls } from "@acme/query"',
    'import type { QueryText } from "@acme/query"',
    'text: QueryText = "tea"',
    'instance = createControls()',
    'current = instance.read()',
    'export default component App() { <button onClick={instance.start}>{current}</button> }',
  ].join("\n");
  writeFileSync(file, controlsApp);
  compile(file);
  assert.deepEqual(checkModules(loadModules(file, readDisk)).diags, []);
  reject(controlsApp.replace("instance.read()", "instance.start()"), "IO_IN_REACTIVE");
  console.log("✓ installed native factories preserve effects from JS control methods");
  const callbackApp = [
    'import { apply, later, pickSecond } from "@acme/forms"',
    'source n := 1',
    'action save(x: number) { n := x }',
    'saveLater = later(save)',
    'ok = pickSecond(save, (x: number) => x + 1)',
    'first = ok(1)',
    'choices = [save, (x: number) => x + 1]',
    'forwarded = pickSecond(...choices)',
    'second = forwarded(1)',
    'value = apply((x: number) => x + 1, n)',
    'action submit() { apply(save, value) saveLater(value) }',
    'export default component App() { <p>{value}</p> }',
  ].join("\n");
  writeFileSync(file, callbackApp);
  compile(file);
  assert.deepEqual(checkModules(loadModules(file, readDisk)).diags, []);
  reject(callbackApp.replace("value = apply((x: number) => x + 1, n)", "value = apply(save, n)"), "ACTION_CALLED_IN_OWNED_SCOPE");
  reject(callbackApp.replace("value = apply((x: number) => x + 1, n)", "value = saveLater(n)"), "ACTION_CALLED_IN_OWNED_SCOPE");
  reject(callbackApp.replace("pickSecond(save, (x: number) => x + 1)", "pickSecond((x: number) => x + 1, save)"), "ACTION_CALLED_IN_OWNED_SCOPE");
  reject(callbackApp.replace("choices = [save, (x: number) => x + 1]", "choices = [(x: number) => x + 1, save]"), "ACTION_CALLED_IN_OWNED_SCOPE");
  console.log("✓ installed helpers preserve immediate and returned callback effects, including rest arguments");
  reject(source.replace("increment()", "count := 2"), "WRITE_TO_NON_SOURCE");
  reject(source.replace("query.result", "increment()"), "ACTION_CALLED_IN_OWNED_SCOPE");
  reject(source.replace("@acme/forms/core", "@acme/forms/private"), "MODULE_NOT_FOUND");
  reject(source.replace("createQuery }", "unknown }"), "NOT_EXPORTED");
  // A target-dependent export must be checked against the signature selected for that target.
  const manifest = path.join(fresh, "node_modules/@acme/query/package.json");
  const original = read(manifest);
  const pkg = JSON.parse(original);
  pkg.exports["."].reactivescript = { browser: "./dist/index.d.rx", node: "./dist/server-only.d.rx" };
  writeFileSync(manifest, JSON.stringify(pkg));
  writeFileSync(path.join(path.dirname(manifest), "dist/server-only.d.rx"), "export action onlyOnServer\n");
  writeFileSync(file, source);
  compile(file, "dom");
  assert(JSON.parse(app(file, "ssr")).diagnostics.some(d => d.code === "NOT_EXPORTED"));
  assert(checkModules(loadModules(file, readDisk, true)).diags.some(d => d.code === "NOT_EXPORTED"));
  const checkServer = spawnSync(rxc, ["check", file, "--target", "ssr"], { encoding: "utf8" });
  assert.match(checkServer.stderr, /NOT_EXPORTED/);
  writeFileSync(manifest, original);
  const viaQuery = source.replace("createQuery }", "createQuery, queryLabel }").replace("provide label", "provide queryLabel");
  writeFileSync(file, viaQuery);
  compile(file);
  assert.deepEqual(checkModules(loadModules(file, readDisk)).diags, []);
  const errorProgram = [
    'import { required } from "@acme/forms"',
    'import { MissingField } from "@acme/query"',
    'export default component App() {',
    '  errored fallback(e: MissingField) { <b>missing</b> } { <i>{required("")}</i> }',
    '}',
  ].join("\n");
  writeFileSync(file, errorProgram);
  compile(file);
  assert.deepEqual(checkModules(loadModules(file, readDisk)).diags, []);
  const nested = path.join(fresh, "node_modules/@acme/ui/node_modules/@acme/forms");
  const forms = path.join(fresh, "node_modules/@acme/forms");
  cpSync(forms, nested, { recursive: true });
  writeFileSync(path.join(nested, "package.json"), read(path.join(nested, "package.json")).replace("1.0.0", "2.0.0"));
  reject(source, "CONTEXT_NOT_FOUND");
  reject(errorProgram, "UNHANDLED_FAILURE");
  writeFileSync(file, viaQuery);
  compile(file);
  assert.deepEqual(checkModules(loadModules(file, readDisk)).diags, []);
  rmSync(nested, { recursive: true });
  link(forms, nested);
  writeFileSync(file, source);
  compile(file);
  assert.deepEqual(checkModules(loadModules(file, readDisk)).diags, []);
  console.log("✓ private names, actions, ownership, symlink identity and nested versions");
  writeFileSync(path.join(fresh, "tsconfig.json"), JSON.stringify({ compilerOptions: {
    jsx: "preserve", jsxImportSource: "@solidjs/web", strict: true, noImplicitAny: false, target: "ES2022",
    module: "ESNext", moduleResolution: "Bundler", allowImportingTsExtensions: true, noEmit: true, skipLibCheck: true, types: []
  }, include: ["main.rx"] }));
  const types = () => spawnSync(process.execPath, [path.join(repo, "tooling/rx-language-server/bin/tsc.js")], { cwd: fresh, encoding: "utf8" });
  writeFileSync(file, controlsApp);
  const textOk = types();
  assert.equal(textOk.status, 0, textOk.stdout + textOk.stderr);
  writeFileSync(file, controlsApp.replace('QueryText = "tea"', 'QueryText = 42'));
  const textError = types();
  assert.match(textError.stdout + textError.stderr, /TS2322/);
  const pick = [
    'import { Pick } from "@acme/forms"',
    'source name := "a"',
    'export default component App() { <Pick value={name} onChange={v => { name := v.toUpperCase() }} /> }',
  ].join("\n");
  writeFileSync(file, pick);
  const validPick = types();
  assert.equal(validPick.status, 0, validPick.stdout + validPick.stderr);
  writeFileSync(file, pick.replace("value={name}", "value={123}"));
  const wrongPick = types();
  assert.match(wrongPick.stdout + wrongPick.stderr, /TS2322/);
  const wrapped = 'import { makeWrapped } from "@acme/query"\nbox = makeWrapped(1)\nvalue: number = box.value\nexport default component App() { <p>{value}</p> }';
  writeFileSync(file, wrapped);
  const validBox = types();
  assert.equal(validBox.status, 0, validBox.stdout + validBox.stderr);
  writeFileSync(file, wrapped.replace("value: number", "value: string"));
  const badBox = types();
  assert.match(badBox.stdout + badBox.stderr, /TS2322/);
  const typed = 'import type { Field } from "@acme/forms"\n' +
    source.replace('form = ', 'source field: Field := { name: "tea" }\n  form = ');
  writeFileSync(file, typed);
  const good = types();
  assert.equal(good.status, 0, good.stdout + good.stderr);
  writeFileSync(file, source.replace('change("juice")', "change(123)"));
  const bad = types();
  assert.match(bad.stdout + bad.stderr, /TS2345/);
  writeFileSync(file, typed.replace('name: "tea"', 'name: 123'));
  const wrongField = types();
  assert.match(wrongField.stdout + wrongField.stderr, /TS2322/);
  assert(!existsSync(path.join(fresh, "node_modules/.rx-types/@acme/forms.d.rx")));
  console.log("✓ rx-tsc checks the published generic declarations");
} finally { rmSync(tmp, { recursive: true, force: true }); }
