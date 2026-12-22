// End-to-end native npm packages. Requires the release CLI, Node addon, runtime and ref dependencies.
import assert from "node:assert/strict";
import { runCompiler } from "../../tooling/rx-language-server/src/rxc-process.js";
import { createHash } from "node:crypto";
import { execFileSync, spawnSync } from "node:child_process";
import { cpSync, existsSync, mkdirSync, mkdtempSync, readdirSync, readFileSync, realpathSync, rmSync, symlinkSync, writeFileSync } from "node:fs";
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
  link(path.join(repo, "ref/node_modules/tsrs"), path.join(dir, "node_modules/tsrs"));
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
    "type makeRow = () => void",
    "export fn makeRow(id: string) => ({ id })",
    "type runTask = number",
    "export fn runTask() => 1",
    "export context layout: {",
    "  id: string",
    "  items: number",
    "}",
    "export fn useLayout() => use layout",
    "export context Theme: string",
    "export fn f1() => use Theme",
    "export fn ap0(k: () => string) { v = k(); v }",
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
    "export action saveLater(x: number) { let r = await fetch(`/save/${x}`) catch (e) => \"\" }",
    "export component SaveButton(props: { onClick: () => void }) { <button onClick={props.onClick}>save</button> }",
    "export component ForwardButton(props: { onClick: () => void }) { <SaveButton {...props} /> }",
    "export component Bumper(p: { onBump: () => void }) { source bumps := 0\n  <button onClick={() => { bumps := bumps + 1; p.onBump() }}>{bumps}</button> }",
    "export component PendUser(p: { id: number; label: string }) { user = await fetch(`u${p.id}`) catch (e) => \"err\"\n  <b>{user}{p.label}</b> }",
    "export component PendFields(p: { form: { a: number; b: number; c: number } }) { user = await fetch(`u${p.form.a + p.form.c}`) catch (e) => \"err\"\n  <b>{user}</b> }",
    "export component PendWrap(p: { id: number }) { <PendUser id={p.id} label=\"w\" /> }",
    "export component Display(p: { label: (id: number) => string }) { <b>{p.label(1)}</b> }",
    "export component ForwardLabel(p: { cb: (id: number) => string }) { <Display label={p.cb} /> }",
    "export component PendView(p: { form: { a: number; b: number } }) { <b title={await fetch(`v${p.form.a}`) catch (e) => \"err\"}>v</b> }",
    "export context bumpCtx: { go: () => void }",
    "export component BumpReader() { source hits := 0\n  b = use bumpCtx\n  <button onClick={() => { hits := hits + 1; b.go() }}>{hits}</button> }",
    "export component SlowProvider(p: { children?: View }) { action go() { saveLater(0) }\n  provide bumpCtx = { go }\n  <div>{p.children}</div> }",
    "export component GivenProvider(p: { children?: View; onGo: () => void }) { provide bumpCtx = { go: p.onGo }\n  <div>{p.children}</div> }",
    "export type Box<T> = { value: T }",
    "export fn Box<T>(value: T): Box<T> => ({ value })",
    "export fn unwrap(value: Box<string>): string",
    "export fn unwrap(value: Box<number>): number",
    "export fn unwrap(value: Box<string | number>): string | number => value.value",
    "export fn forms() => (initial: string) => createForm<string>(initial)",
    "export fn adjusted(ref n: number, ref by?: number) => n + (by ?? 0)",
    "export action relay(send: (read: () => number) => void, read: () => number) { send(read) }",
    "export fn cycleAdd(n: number, xs: { push: (x: number) => number }): number => cycleStep(n, xs) + cycleStep(n, xs)",
    "fn cycleStep(n: number, xs: { push: (x: number) => number }): number => n <= 0 ? xs.push(1) : cycleAdd(n - 1, xs)",
    "export fn pickSecond<T>(...choices: T[]): T => choices[1]",
    "export fn apply<T, U>(f: (x: T) => U, x: T) => f(x)",
    "fn pairCalls(f: (x: number) => number, g: (x: number) => number, n: number) => f(n) + g(n)",
    "export fn twiceCalls(f: (x: number) => number, g: (x: number) => number, n: number) => pairCalls(f, g, n) + pairCalls(f, g, n)",
    "export fn runNumber(f: (x: number) => number, x: number) => f(x)",
    "export fn boundNumber(f: (x: number) => number) => (x: number) => runNumber(f, x)",
    "export fn later<T, U>(f: (x: T) => U) => (x: T) => f(x)",
    "export fn fetchUser(id: number) { await fetch(`u${id}`) catch (e) => \"err\" }",
    // what becomes of a callback that can reject (04 R-f-6a), read by a consumer from the installed signature
    "export type Command = { label: string; run: () => Promise<void> }",
    "export action runCaught(o: { run: () => Promise<void>; label: string }) { try { await o.run() } catch (e) { log(e) } }",
    "export action runDropped(o: { run: () => Promise<void>; label: string }) { o.run() }",
    "export component Toolbar(p: { actions: Command[] }) { <div>{for a in p.actions { <button onClick={() => { a.run() }}>{a.label}</button> }}</div> }",
    "export component SafeToolbar(p: { actions: Command[] }) {",
    "  action go(run: () => Promise<void>) { try { await run() } catch (e) { log(e) } }",
    "  <div>{for a in p.actions { <button onClick={() => { go(a.run) }}>{a.label}</button> }}</div>",
    "}",
    "export fn eachOf(xs: number[], cb: (x: number) => string) => xs.map(x => cb(x))",
    "export type DataRow = { id: number }",
    "fn kept(rows: DataRow[]): DataRow[] => rows.filter(r => r.id > 0)",
    "export fn idsOf(rows: DataRow[]): number[] => kept(kept(rows)).map(r => r.id)",
    "export fn rowsOf(x: any): DataRow[] => x",
    // the source is private to the package: only the signatures say that `keep` stores the function that `Kept` calls
    "source keptRun: (x: number) => number := x => x",
    "export action keep(f: (x: number) => number) { keptRun := () => f }",
    "export component Kept() { <i>{keptRun(1)}</i> }",
    // an action that hands one of its parameters to another, whatever they are given
    "export action handOver(f: (x: number) => number, set: (f: (x: number) => number) => void) { set(f) }",
    // the same for data: a prop given to a helper, and a source an action writes, each declared as a list of data
    "export component Ids(props: { rows: DataRow[] }) { <i>{idsOf(props.rows).length}</i> }",
    "source dataRows: DataRow[] := []",
    "export action putRows(rows: DataRow[]) { dataRows := rows }",
    "export component PutIds() { <i>{dataRows.map(r => r.id).length}</i> }",
    "export fn eachIn(o: { xs: number[], cb: (x: number) => string }) => o.xs.map(x => o.cb(x))",
    "",
  ].join("\n"));
  writeFileSync(barrel, read(barrel) + '\nexport { Box as PackageBox, unwrap, forms, useLayout, useCommands, apply, later, boundNumber, pickSecond, relay, adjusted, PassRef, EagerRef, Pick, Slot, Forwarded, changeBy, saveLater, Bumper, ForwardButton, PendUser, PendWrap, PendFields, PendView, Display, ForwardLabel, bumpCtx, BumpReader, SlowProvider, GivenProvider, fetchUser, eachOf, eachIn, idsOf, rowsOf, keep, handOver, Kept, runCaught, runDropped, Toolbar, SafeToolbar, Ids, putRows, PutIds } from "./core"\n');
  // A quote inside a module specifier belongs to its file name. This context crosses a barrel.
  writeFileSync(path.join(ws, "forms/src/a,b's.rx"), "export context theme: string\n");
  writeFileSync(barrel, 'import { theme } from "./a,b\'s.rx"\n' + read(barrel) + [
    'export { cycleAdd as appendRepeatedly, twiceCalls as bothTwice } from "./core"',
    'export { Theme as Palette, f1 as readTheme, ap0 as applyReader } from "./core"',
    'export { theme } from "./a,b\'s.rx"',
    'export component Themed() { t = use theme\n  <p>{t}</p> }',
    // An explicit public type beside a forwarded value, both orders.
    'export type Row = { id: string }',
    'export { makeRow as Row, runTask as Task } from "./core"',
    'export type Task = () => void',
    "export fn copy<T /* don't */>(a: number[]) => [...a]",
    'export fn copyMore<T /* ` " :( > */>(a: number[]) => [...a]',
    "export fn copyLine<T, // don't ( >\n U = string>(a: number[]) => [...a]",
    "",
  ].join("\n"));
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
  writeFileSync(query, 'import { upper, controls, inspect } from "./host/text.js"\nexport type { Text as QueryText } from "./host/types.js"\n' +
    read(query).replace("term.toUpperCase()", "upper(term)") +
    '\nexport fn inspectNow(read: () => number) => inspect(read)\nexport fn createControls() {\n  instance = controls()\n  { start: instance.start, read: instance.read }\n}\n');
  writeFileSync(path.join(helpers, "text.js"), 'export { upper } from "./convert.js"; export const inspect = read => read(); export const controls = () => ({ start() {}, read: () => 1 });');
  writeFileSync(path.join(helpers, "convert.js"), 'export const upper = s => s.toUpperCase();');
  writeFileSync(path.join(helpers, "text.d.rx"), 'export pure fn upper(input: string): string\nexport pure fn inspect<F extends () => number>(read: F): number\nexport pure fn controls(): { start: () => void; read: () => number } instantiates');
  writeFileSync(path.join(helpers, "text.d.ts"), 'import type { Text } from "./types.js"; export function upper(s: Text): Text; export function inspect<F extends () => number>(read: F): number; export function controls(): { start: () => void; read: () => number };');
  writeFileSync(path.join(helpers, "types.d.ts"), 'export type Text = string;');
  // A real JS import can share a name with a prelude function. The
  // installed module must call the same function its projection types.
  writeFileSync(path.join(helpers, "names.js"), 'export const map = x => "host-" + x; export const fetch = () => "ok";');
  writeFileSync(path.join(helpers, "names.d.rx"), "export pure fn map(x: string): string\nexport pure fn fetch(): string\n");
  writeFileSync(path.join(helpers, "names.d.ts"), "export function map(x: string): string; export function fetch(): string;");
  writeFileSync(query, 'import { map as labelOf, fetch } from "./host/names.js"\nimport pure { indexOf as locate } from "./prelude"\n' +
    read(query) + '\nexport fn names() => labelOf(fetch()) + locate([0, 1], n => n > 0)\n');
  // Only the installed RX signature can tell a consumer which argument
  // changes. The JS helper's private .d.rx stays out of the package.
  writeFileSync(query, 'import { append } from "./host/text.js"\n' + read(query) +
    '\nexport operations = { append }\nexport startingRows = ["first"]\n');
  for (const [ext, declaration] of [
    ["js", "export function append(item, list) { list.push(item); }"],
    ["d.rx", "export fn append(item: string, draft list: string[]): void"],
    ["d.ts", "export function append(item: string, list: string[]): void;"],
  ]) {
    const file = path.join(helpers, "text." + ext);
    writeFileSync(file, read(file) + "\n" + declaration + "\n");
  }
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
  writeFileSync(query, 'import { allocator, remote, scan } from "./host/text.js"\n' + read(query) +
    '\nexport fn fetchControls() => remote()\nexport fn scanAll(options) => scan(options)\nexport fn createPool() {\n  acquire = allocator()\n  acquire\n}\n');
  for (const [ext, declaration] of [
    ["js", "export function scan(opts) { return opts.next ? scan(opts.next) : opts.read(); }\nexport async function remote() { return { close() {}, current() { return 1; } }; }\nexport function allocator() { let n = 0; return value => ({ value, index: ++n, close() {} }); }"],
    ["d.rx", "export interface Controls<T> { close: T; current(): number; next?: Controls<T> }\nexport type Result = Promise<Controls<() => void>>\nexport interface Chain<T> { read: T; next?: Chain<T> }\nexport pure fn scan(opts: Chain<() => number>): number\nexport pure fn remote(): Result\nexport pure fn allocator(): setup (value: string) => { value: string; index: number; close: () => void } instantiates"],
    ["d.ts", "export interface Controls<T> { close: T; current(): number; next?: Controls<T> }\nexport type Result = Promise<Controls<() => void>>;\nexport interface Chain<T> { read: T; next?: Chain<T> }\nexport function scan(opts: Chain<() => number>): number;\nexport function remote(): Result;\nexport function allocator(): (value: string) => { value: string; index: number; close: () => void };"],
  ]) {
    const file = path.join(helpers, "text." + ext);
    writeFileSync(file, read(file) + "\n" + declaration);
  }
  writeFileSync(path.join(helpers, "private.js"), 'throw Error("not part of the package");');
  // EF-5a survives a native alias, a factory and npm pack.
  writeFileSync(query, 'import { listen, start } from "./host/text.js"\n' + read(query) +
    '\nexport watch = listen\nexport fn launch(): VoidFunction {\n  stop = start()\n  stop\n}\n');
  for (const [ext, declaration] of [
    ["js", "export function listen() { return () => {}; } export const start = listen;"],
    ["d.rx", "export fn listen(): VoidFunction\nexport fn start(): () => void instantiates"],
    ["d.ts", "export function listen(): VoidFunction; export const start: typeof listen;"],
  ]) {
    const file = path.join(helpers, "text." + ext);
    writeFileSync(file, read(file) + "\n" + declaration + "\n");
  }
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
        "dist/browser/host/convert.js", "dist/browser/host/names.js", "dist/browser/host/text.js",
        "dist/host/names.d.ts", "dist/host/text.d.ts", "dist/host/types.d.ts",
        "dist/server/host/convert.js", "dist/server/host/names.js", "dist/server/host/text.js",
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
  // Compare both parallel builders with the serial package, including maps and declarations.
  const formsDir = path.join(ws, "forms"), dist = path.join(formsDir, "dist");
  const snapshot = () => readdirSync(dist, { recursive: true, withFileTypes: true })
    .filter(file => file.isFile()).map(file => path.join(file.parentPath, file.name)).sort()
    .map(file => [path.relative(dist, file), read(file)]);
  const serial = snapshot();
  const builders = [[rxc, ["build", "--lib"]], [process.execPath, [path.join(repo, "compiler/build-lib.mjs")]]];
  for (const [command, args] of builders) {
    const env = { ...process.env, RX_BUILD_JOBS: "2", RX_BUILD_TIMINGS: "1" };
    rmSync(dist, { recursive: true });
    const result = spawnSync(command, args, { cwd: formsDir, encoding: "utf8", env });
    assert.equal(result.status, 0, result.stderr);
    assert.deepEqual(Object.keys(JSON.parse(result.stderr).milliseconds), ["compile", "declarations", "validation", "write"]);
    assert.deepEqual(snapshot(), serial);
    // Both entries fail. The manifest's first error must win even if the second finishes first.
    const original = read(barrel), originalCore = read(core);
    try {
      // A producer can fail after binding, while solving a source
      // component. Neither its barrel nor any other output may change.
      writeFileSync(core, originalCore + `
export source recursive: any := 0
export action grow() { recursive := [() => recursive, () => recursive, () => recursive] }
export fn recursiveValue() => recursive
`);
      writeFileSync(barrel, original + '\nexport { recursiveValue } from "./core"\n');
      const refused = spawnSync(command, args, { cwd: formsDir, encoding: "utf8", env });
      assert.equal(refused.status, 1, refused.stderr);
      assert.match(refused.stdout + refused.stderr, /cyclic source writes/);
      assert.deepEqual(snapshot(), serial);
      writeFileSync(barrel, "export fn first(\n");
      writeFileSync(core, "export fn second(\n");
      const failure = spawnSync(command, args, { cwd: formsDir, encoding: "utf8", env });
      assert.notEqual(failure.status, 0);
      assert.match(failure.stderr, /index\.rx/);
      assert.doesNotMatch(failure.stderr, /core\.rx/);
      assert.deepEqual(snapshot(), serial);
    } finally {
      writeFileSync(barrel, original);
      writeFileSync(core, originalCore);
    }
  }
  console.log("✓ parallel builders preserve serial files, diagnostics order and previous output on failure");
  // TypeScript can emit declarations that refer to a name consumers
  // cannot see. Even a stale declaration in dist must not hide that.
  const queryDir = path.dirname(path.dirname(query));
  // A shared .d.rx cannot describe a read on one platform and an action
  // on the other. A failed rebuild must leave the last good output intact.
  const uiManifest = path.join(ws, "ui/package.json");
  const uiOriginal = read(uiManifest), queryOriginal = read(query);
  const uiPkg = JSON.parse(uiOriginal);
  const priorSignature = read(path.join(queryDir, "dist/index.d.rx"));
  uiPkg.exports["."].reactivescript = { browser: "./dist/client.d.rx", node: "./dist/server.d.rx" };
  writeFileSync(uiManifest, JSON.stringify(uiPkg));
  writeFileSync(path.join(ws, "ui/dist/client.d.rx"), "export source marker := …\n");
  writeFileSync(path.join(ws, "ui/dist/server.d.rx"), "export action marker\n");
  writeFileSync(query, 'export { marker } from "@acme/ui"\n');
  for (const [command, args] of builders) {
    const conflict = spawnSync(command, args, { cwd: queryDir, encoding: "utf8" });
    assert.notEqual(conflict.status, 0);
    assert.match(conflict.stderr, /STALE_PACKAGE.*wrong target artifact/);
    assert.equal(read(path.join(queryDir, "dist/index.d.rx")), priorSignature);
  }
  writeFileSync(query, queryOriginal);
  uiPkg.exports["."].reactivescript = { browser: "./dist/index.d.rx", node: "./dist/index.d.rx" };
  writeFileSync(uiManifest, JSON.stringify(uiPkg));
  run(rxc, ["build", "--lib"], queryDir);
  assert.equal(read(path.join(queryDir, "dist/index.d.rx")), priorSignature);
  writeFileSync(uiManifest, uiOriginal);
  console.log("✓ both builders reject divergent platform contracts before writing output");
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
  writeFileSync(workspace, 'import { forms } from "@acme/forms"\nimport { createPool, names } from "@acme/query"\n' +
    read(workspace).replace("  shown = ", [
      '  make = forms()',
      '  item = make("blue")',
      '  acquire = createPool()',
      '  first = acquire("A")',
      '  second = acquire("B")',
      '  shown = ',
    ].join("\n")).replace('increment() }', 'increment() item.change("red") }')
      .replace("<Forwarded />", "<Forwarded /><output data-host={names()}>{first.value}{first.index}/{second.value}{second.index}/{item.value}</output>"));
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
  const metrics = path.join(fresh, "node_modules/metrics");
  mkdirSync(metrics);
  writeFileSync(path.join(metrics, "package.json"), '{"name":"metrics","type":"module","main":"index.js"}');
  writeFileSync(path.join(metrics, "index.js"), 'export const len = () => "package";');
  writeFileSync(path.join(metrics, "index.d.rx"), 'export pure fn len(): string\n');
  const file = path.join(fresh, "main.rx"), source = 'import pure { len as metric } from "metrics"\n' +
    read(workspace).replace("data-host={names()}", 'data-host={names() + "-" + metric()}');
  writeFileSync(file, source);
  const set = loadModules(file, readDisk);
  assert.equal(set.programs.size, 1);
  assert.equal(set.signatures.size, 4);
  assert.deepEqual(checkModules(set).diags, []);
  const emitted = compileModules(set).files.get("main.mjs");
  assert.match(emitted, /from "@acme\/forms"/);
  assert.match(emitted, /len as w\$metric.*from "metrics"/);
  for (const target of ["dom", "ssr"]) writeFileSync(path.join(fresh, target + ".js"), compile(file, target));
  const { default: main } = await import(pathToFileURL(path.join(fresh, "ssr.js")));
  const { createApp, generateHydrationScript } = await import(pathToFileURL(path.join(repo, "runtime/dist/server.js")));
  const render = (renderId, entry = main) => new Promise(resolve => {
    const rt = createApp({ renderId });
    let html = "";
    rt.stream(entry(rt), { write(s) { html += s; }, end() { resolve(html); } });
  });
  const html = await render();
  assert.match(html, /TEA/);
  assert.match(html, /data-host="host-ok1-package"/);
  assert.match(html, /blue/);
  assert.equal(await render(), html);
  const client = buildSync({ stdin: { contents: `
    import main from "./dom.js";
    import {createApp} from "@reactivescript/runtime";
    function mount(root) {
      const rt = createApp({root, renderId: root.dataset.id});
      return rt.mount(main(rt), root.hasChildNodes());
    }
    for (const root of [...document.querySelectorAll("main")].reverse()) {
      const dispose = mount(root);
      root.remount = () => {
        dispose();
        mount(root);
        dispose();
      };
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
    assert.equal(await page.locator('output[data-host="host-ok1-package"]').count(), 2);
    const buttons = page.locator("button");
    assert.deepEqual(await buttons.allTextContents(), ["TEA 0/0", "TEA 0/0"]);
    const outputs = page.locator("main > output");
    assert.deepEqual(await outputs.allTextContents(), ["A1/B2/blue", "A1/B2/blue"]);
    await buttons.first().click();
    await page.waitForFunction(() => document.querySelector("button").textContent === "JUICE 1/1");
    assert.deepEqual(await buttons.allTextContents(), ["JUICE 1/1", "TEA 0/0"]);
    assert.deepEqual(await outputs.allTextContents(), ["A1/B2/red", "A1/B2/blue"]);
    assert.deepEqual(errors, []);

    // Independent SSR roots share a bootstrap and hydrate in reverse order.
    const [left, right] = await Promise.all([render("left-"), render("right-")]);
    assert.match(left, /_hk="?left-/);
    assert.match(right, /_hk="?right-/);
    await page.goto("about:blank");
    await page.setContent(generateHydrationScript() +
      '<main data-id="left-">' + left + '</main><main data-id="right-">' + right + '</main>');
    await page.evaluate(() => {
      window.originals = [...document.querySelectorAll("button")];
      window.originals[0].click();
    });
    await page.addScriptTag({ content: client });
    assert.equal(await page.evaluate(() => window.originals.every((n, i) => n === document.querySelectorAll("button")[i])), true);
    await page.waitForFunction(() => document.querySelector("button").textContent === "JUICE 1/1");
    assert.deepEqual(await buttons.allTextContents(), ["JUICE 1/1", "TEA 0/0"]);
    await page.locator("main").first().evaluate(root => root.remount());
    assert.deepEqual(await buttons.allTextContents(), ["TEA 0/0", "TEA 0/0"]);
    await buttons.last().click();
    await page.waitForFunction(() => document.querySelectorAll("button")[1].textContent === "JUICE 1/1");
    assert.deepEqual(await outputs.allTextContents(), ["A1/B2/blue", "A1/B2/red"]);
    assert.deepEqual(errors, []);
  } finally { await browser.close(); }
  console.log("✓ installed packages render, hydrate and share state only within one app");
  function reject(text, code) {
    writeFileSync(file, text);
    const rust = JSON.parse(app(file)).diagnostics ?? [];
    const ref = checkModules(loadModules(file, readDisk)).diags;
    for (const ds of [rust, ref]) assert(ds.some(d => d.code === code), code + " " + JSON.stringify(ds));
  }
  // Import both the action and its source from the installed barrel.
  // Only the action writing the observed source closes the effect loop.
  {
    const indices = Array.from({ length: 12 }, (_, i) => i);
    const cycle = `import { count, increment } from "@acme/forms"
export default component App() {
${indices.map(i => `  source v${i}: any := 0`).join("\n")}
${indices.map(i => `  action set${i}() { v${i} := [v${(i + 1) % 12}, v${(i + 2) % 12}] }`).join("\n")}
  source other := 0
  action quiet() { other := 1 }
  action install() { v1 := () => quiet }
  effect (count, v0) { if ($0 < 4) { $1[0]() } }
  <button onClick={install}>go</button>
}`;
    writeFileSync(file, cycle);
    compile(file);
    assert.deepEqual(checkModules(loadModules(file, readDisk)).diags, []);
    reject(cycle.replace("=> quiet", "=> increment"), "EFFECT_WRITES_OWN_SOURCE");
    const path = cycle.replace("v1 := ()", "v1[0] := ()").replace("$1[0]()", "$1[0][0]()");
    writeFileSync(file, path);
    compile(file);
    assert.deepEqual(checkModules(loadModules(file, readDisk)).diags, []);
    reject(path.replace("=> quiet", "=> increment"), "EFFECT_WRITES_OWN_SOURCE");
  }
  // The installed signature must retain the second argument's mutation
  // through mutual recursion and a renamed barrel export.
  const recursive = `import { appendRepeatedly } from "@acme/forms"
export default component App() {
  source rows := [1, 2]
  source count := 0
  <button onClick={() => { count := appendRepeatedly(2, [...rows]) }}>{count}</button>
}`;
  writeFileSync(file, recursive);
  compile(file);
  assert.deepEqual(checkModules(loadModules(file, readDisk)).diags, []);
  reject(recursive.replace("[...rows]", "rows"), "MUTATION_IN_PLACE");
  for (const name of ["watch", "launch"]) {
    const consumer = body => `import { ${name} } from "@acme/query"
export default component App() {
  effect () { ${body} }
  <p/>
}`;
    reject(consumer(`${name}()`), "DISPOSER_DROPPED");
    reject(consumer(`let stop = ${name}()`), "DISPOSER_DROPPED");
    writeFileSync(file, consumer(`let stop = ${name}(); return () => { stop() }`));
    compile(file);
    assert.deepEqual(checkModules(loadModules(file, readDisk)).diags, []);
  }
  console.log("✓ installed aliases and native factories preserve cleanup obligations");
  {
    const entry = path.join(fresh, "node_modules/@acme/forms/dist/index.d.rx"), original = read(entry);
    const consumer = `import { copy, copyMore, copyLine, theme, Themed } from "@acme/forms"
source a := [1]
export default component App() {
  provide theme = "ok"
  <Themed /><button onClick={() => { copy(a); copyMore(a); copyLine(a) }}>copy</button>
}
`;
    writeFileSync(file, consumer);
    compile(file);
    assert.deepEqual(checkModules(loadModules(file, readDisk)).diags, []);
    run(rxc, ["check", file], fresh);
    reject(consumer.replace('provide theme = "ok"', ""), "CONTEXT_NOT_FOUND");
    // Add a mutation obligation to the installed contract. A body that mutates the caller's list
    // directly is itself rejected (LIST_NOT_OWN), so it cannot be built into a package.
    const changed = original.replace(/^(export pure fn copy<.*)$/m, "$1 mutates([0])");
    assert.notEqual(changed, original);
    try {
      writeFileSync(entry, changed);
      assert.match(JSON.parse(app(file)).diagnostics[0].msg, /signature mismatch/);
      assert.throws(() => loadModules(file, readDisk), /signature mismatch/);
      // Model a newly built package after first proving the stale pair is rejected.
      const meta = entry.replace(/\.d\.rx$/, ".rx.json"), contract = read(meta);
      writeFileSync(meta, JSON.stringify({ ...JSON.parse(contract), signature: createHash("sha256").update(changed).digest("hex") }));
      const js = path.join(path.dirname(entry), "browser", path.basename(entry).replace(/\.d\.rx$/, ".js"));
      const before = read(js);
      assert.match(JSON.parse(app(file)).diagnostics[0].msg, /different signature/);
      writeFileSync(js, before.replace(JSON.parse(contract).signature, createHash("sha256").update(changed).digest("hex")));
      try {
      reject(consumer, "MUTATION_IN_PLACE");
      assert.match(spawnSync(rxc, ["check", file], { encoding: "utf8" }).stderr, /MUTATION_IN_PLACE/);
      } finally { writeFileSync(meta, contract); writeFileSync(js, before); }
    } finally { writeFileSync(entry, original); }
  }
  console.log("✓ installed generic comments preserve mutations and an apostrophe in a context path survives publication");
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
  const asyncControls = 'import { fetchControls } from "@acme/query"\napi = await fetchControls()\nvalue = api.current()';
  writeFileSync(file, asyncControls);
  compile(file);
  reject(asyncControls.replace("api.current()", "api.close()"), "IO_IN_REACTIVE");
  reject(asyncControls + "\nclose = api.close\nbad = close()", "IO_IN_REACTIVE");
  reject(asyncControls + "\nbad = api.next.next.next.close()", "IO_IN_REACTIVE");
  console.log("✓ published async results preserve commands and allow reads after await");
  console.log("✓ installed host and native factories preserve ownership and command restrictions");
  for (const [from, names] of [
    ["@acme/forms/core", "Theme, f1, ap0"],
    ["@acme/forms", "Palette as Theme, readTheme as f1, applyReader as ap0"],
  ]) {
    const reader = `import { ${names} } from "${from}"
export default component App() {
  provide Theme = "dark"
  label = ap0(f1)
  <i>{label}</i>
}`;
    reject(reader.replace('provide Theme = "dark"', ""), "CONTEXT_NOT_FOUND");
    writeFileSync(file, reader);
    assert.deepEqual(checkModules(loadModules(file, readDisk)).diags, []);
    const entry = path.join(fresh, from.endsWith("core") ? "direct.js" : "renamed.js");
    writeFileSync(entry, compile(file, "ssr"));
    const page = await import(pathToFileURL(entry));
    assert.match(await render(undefined, page.default), /<i[^>]*>dark<\/i>/);
  }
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
  const throughHost = controlsApp.replace("{ createControls }", "{ createControls, inspectNow }")
    .replace("current = instance.read()", "action save() {}\ncurrent = inspectNow(instance.read)");
  writeFileSync(file, throughHost);
  compile(file);
  assert.deepEqual(checkModules(loadModules(file, readDisk)).diags, []);
  reject(throughHost.replace("inspectNow(instance.read)", "inspectNow(save)"), "ACTION_CALLED_IN_OWNED_SCOPE");
  reject(throughHost.replace("inspectNow(instance.read)", "inspectNow(instance.start)"), "IO_IN_REACTIVE");
  reject(throughHost.replace("inspectNow }", "scanAll }")
    .replace("inspectNow(instance.read)", "scanAll({ read: instance.read, next: { read: save } })"), "ACTION_CALLED_IN_OWNED_SCOPE");
  console.log("✓ installed helpers propagate foreign callback requirements");
  const move = [
    'import { operations, startingRows } from "@acme/query"',
    'export default component App() {',
    '  source rows := ["first"]',
    '  <button onClick={() => { let add = operations.append; add("next", [...rows]) }}>add</button>',
    '}',
  ].join("\n");
  writeFileSync(file, move);
  compile(file);
  assert.deepEqual(checkModules(loadModules(file, readDisk)).diags, []);
  reject(move.replace("[...rows]", "rows"), "MUTATION_IN_PLACE");
  reject(move.replace("[...rows]", "startingRows"), "MUTATION_IN_PLACE");
  reject(move.replace('add("next", [...rows])', 'startingRows["reverse"]()'), "MUTATION_IN_PLACE");
  for (const call of ['add.call(null, "next", rows)', 'add.apply(null, ["next", rows])', 'add.bind(null, "next", rows)()'])
    reject(move.replace('add("next", [...rows])', call), "MUTATION_IN_PLACE");
  console.log("✓ imported equations and aliased draft helpers preserve mutation restrictions");
  const relayApp = `import { relay } from "@acme/forms"
export default component App() {
  source handlers: (() => number)[] := []
  action register(read: () => number) { handlers := [...handlers, read] }
  source open := true
  <div>{if open {
    source n := 42
    <button onClick={() => { let send = relay; send(register, () => 1) }}>register</button>
  }}</div>
}`;
  writeFileSync(file, relayApp);
  compile(file);
  assert.deepEqual(checkModules(loadModules(file, readDisk)).diags, []);
  reject(relayApp.replace("() => 1", "() => n"), "REGION_ESCAPE");
  console.log("✓ an aliased relay preserves callback lifetimes through the installed barrel");
  // Repeated ordered pairs keep both callback positions in the installed row.
  const paired = `import { bothTwice } from "@acme/forms"
source n := 1
action save(x: number) { n := x }
fn pureStep(x: number) => x + 1
value = bothTwice(pureStep, pureStep, n)
export default component App() { <p>{value}</p> }`;
  writeFileSync(file, paired);
  compile(file);
  assert.deepEqual(checkModules(loadModules(file, readDisk)).diags, []);
  for (const args of ["save, pureStep", "pureStep, save"])
    reject(paired.replace("pureStep, pureStep", args), "ACTION_CALLED_IN_OWNED_SCOPE");
  const callbackApp = [
    'import { apply, later, boundNumber, pickSecond } from "@acme/forms"',
    'source n := 1',
    'action save(x: number) { n := x }',
    'saveLater = later(save)',
    'bound = boundNumber((x: number) => x + 1)',
    'applied = bound(n)',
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
  reject(callbackApp.replace("boundNumber((x: number) => x + 1)", "boundNumber(save)"), "ACTION_CALLED_IN_OWNED_SCOPE");
  console.log("✓ installed helpers preserve immediate and returned callback effects, including rest arguments");
  // AC-1h: an installed action's `awaits` and an installed component's `nowait` travel with the built signature
  const holdApp = [
    'import { saveLater, Bumper } from "@acme/forms"',
    'export default component App() {',
    '  source n := 0',
    '  <div><button onClick={() => { n := v => v + 1; saveLater(1) }}>{n}</button><Bumper onBump={() => { n := v => v + 1 }} /></div>',
    '}',
  ].join("\n");
  writeFileSync(file, holdApp);
  compile(file);
  assert.deepEqual(checkModules(loadModules(file, readDisk)).diags, []);
  reject(holdApp.replace("n := v => v + 1; saveLater(1)", "n := n + 1; saveLater(1)"), "LOST_UPDATE");
  reject(holdApp.replace("onBump={() => { n := v => v + 1 }}", "onBump={() => { saveLater(2) }}"), "LOST_UPDATE");
  reject(holdApp.replace("onBump={() => { n := v => v + 1 }}", "onBump={saveLater}"), "LOST_UPDATE");
  console.log("✓ installed actions and components carry awaits and nowait to the lost-update check (AC-1h)");
  // G6 (S-infer-13): an installed component's props a pending equation reads (`pends`), through the barrel, a wrapper
  // in the package and a wrapper here: a run writing a source fed there holds all its writes
  const pendApp = [
    'import { PendUser, PendWrap } from "@acme/forms"',
    'component Here(p: { n: number }) { <PendUser id={p.n} label="h" /> }',
    'export default component App() {',
    '  source id := 1',
    '  source other := 1',
    '  source plain := 0',
    '  <div>{loading fallback { <i>…</i> } { <PendUser id={id} label={`${other}`} /> }}',
    '  <button onClick={() => { id := v => v + 1 }}>go</button>',
    '  <button onClick={() => { other := other + 1 }}>o</button><button onClick={() => { plain := plain + 1 }}>p</button></div>',
    '}',
  ].join("\n");
  writeFileSync(file, pendApp);
  compile(file);
  assert.deepEqual(checkModules(loadModules(file, readDisk)).diags, []);
  assert.match(read(path.join(ws, "forms/dist/index.d.rx")), /export component PendWrap\(.*\) pends\(\[\["id","user"\]\]\)$/m);
  reject(pendApp.replace("id := v => v + 1 }}>go", "id := id + 1 }}>go"), "LOST_UPDATE");
  reject(pendApp.replace("id := v => v + 1 }}>go", "id := v => v + 1; plain := plain + 1 }}>go"), "LOST_UPDATE");
  for (const via of ['<PendWrap id={id} />', '<Here n={id} />']) {
    const app2 = pendApp.replace("<PendUser id={id} label={`${other}`} />", via);
    writeFileSync(file, app2);
    compile(file);
    assert.deepEqual(checkModules(loadModules(file, readDisk)).diags, []);
    reject(app2.replace("id := v => v + 1 }}>go", "id := id + 1 }}>go"), "LOST_UPDATE");
  }
  const fieldsApp = [
    'import { PendFields } from "@acme/forms"',
    'export default component App() {',
    '  source form := { a: 1, b: 2, c: 3 }',
    '  <div>{loading fallback { <i>…</i> } { <PendFields form={form} /> }}',
    '    <button onClick={() => { form.b := form.b + 1 }}>go</button></div>',
    '}',
  ].join("\n");
  writeFileSync(file, fieldsApp);
  compile(file);
  assert.deepEqual(checkModules(loadModules(file, readDisk)).diags, []);
  assert.ok(read(path.join(ws, "forms/dist/index.d.rx")).includes('pends([["form","user","a"],["form","user","c"]])'));
  for (const k of ["a", "c"]) reject(fieldsApp.replaceAll("form.b", "form." + k), "LOST_UPDATE");
  // a view read with an `await` of its own (an attribute here) is pending like an equation: its signature names it
  const viewApp = fieldsApp.replace("PendFields", "PendView").replace("<PendFields", "<PendView").replace("{ a: 1, b: 2, c: 3 }", "{ a: 1, b: 2 }");
  writeFileSync(file, viewApp);
  compile(file);
  assert.deepEqual(checkModules(loadModules(file, readDisk)).diags, []);
  assert.match(read(path.join(ws, "forms/dist/index.d.rx")), /export component PendView\(.*\) pends\(\[\["form","\{await …\} \(line \d+\)","a"\]\]\)/m);
  reject(viewApp.replaceAll("form.b", "form.a"), "LOST_UPDATE");
  console.log("✓ installed components carry pending props (pends) to the lost-update check, through barrels and wrappers (G6)");
  // 07 §3 (LATER_NOT_LIFTED): an installed fn the barrel re-exports, whose signature says `pending`: read in the view it is
  // lifted like an `await`; handed as a value (`ids.map(fetchUser)`, through an alias), called in a closure, or used in a
  // local fn body, its promise would be the value — both checkers refuse each
  assert.match(read(path.join(ws, "forms/dist/index.d.rx")), /export (pure )?fn fetchUser\(id: number\): pending/m);
  const laterApp = [
    'import { fetchUser } from "@acme/forms"',
    'export default component App() {',
    '  source id := 1',
    '  source ids := [1, 2]',
    '  <p>{loading fallback { <i>…</i> } { <b>{fetchUser(id)}</b> }}</p>',
    '}',
  ].join("\n");
  writeFileSync(file, laterApp);
  compile(file);
  { const set = loadModules(file, readDisk); assert.deepEqual(checkModules(set).diags, []); compileModules(set); }
  reject(laterApp.replace("{fetchUser(id)}", "{ids.map(fetchUser)}"), "LATER_NOT_LIFTED");
  reject(laterApp.replace("{fetchUser(id)}", "{ids.map(x => fetchUser(x))}"), "LATER_NOT_LIFTED");
  reject(laterApp.replace("  source ids := [1, 2]", "  source ids := [1, 2]\n  get = fetchUser").replace("{fetchUser(id)}", "{ids.map(get)}"), "LATER_NOT_LIFTED");
  reject(laterApp.replace("export default", "fn shout(id: number) { fetchUser(id).toUpperCase() }\nexport default").replace("{fetchUser(id)}", "{shout(id)}"), "LATER_NOT_LIFTED");
  // The component displays the callback result synchronously, also through a forwarded prop.
  const labelApp = laterApp.replace("{ fetchUser }", "{ fetchUser, ForwardLabel }")
    .replace("<b>{fetchUser(id)}</b>", "<ForwardLabel cb={fetchUser} />");
  assert.match(read(path.join(ws, "forms/dist/index.d.rx")), /export component ForwardLabel.*cb: syncResult/);
  reject(labelApp, "LATER_NOT_LIFTED");
  reject(labelApp.replace("cb={fetchUser}", "cb={x => fetchUser(x)}"), "LATER_NOT_LIFTED");
  writeFileSync(file, labelApp.replace("cb={fetchUser}", 'cb={x => "ok"}'));
  compile(file);
  assert.deepEqual(checkModules(loadModules(file, readDisk)).diags, []);
  // A JS component cannot make an explicit await in an RX expression closure lowerable.
  writeFileSync(path.join(fresh, "labels.js"), "export function Labels(p) { return p.label(1) }");
  writeFileSync(path.join(fresh, "labels.d.rx"), "export component Labels(props: { label: (id: number) => string })");
  const jsLabel = 'import { Labels } from "./labels.js"\n' + laterApp.replace("<b>{fetchUser(id)}</b>", '<Labels label={x => await fetchUser(x) catch (e) => "err"} />');
  reject(jsLabel, "LATER_NOT_LIFTED");
  console.log("✓ direct callback reads retain their syncResult requirement through wrappers and installed barrels");
  // an installed RX fn through the barrel calls what it is handed as a plain function: it declares nothing of what a
  // callback answers, called by name, through an alias, or handed an options record (round 6: these were trusted)
  const eachApp = laterApp.replace("import { fetchUser }", "import { fetchUser, eachOf, eachIn }");
  writeFileSync(file, eachApp.replace("{fetchUser(id)}", '{eachOf(ids, x => "a").length}{eachIn({ xs: ids, cb: x => "b" }).length}'));
  compile(file);
  { const set = loadModules(file, readDisk); assert.deepEqual(checkModules(set).diags, []); }
  reject(eachApp.replace("{fetchUser(id)}", "{eachOf(ids, fetchUser)}"), "LATER_NOT_LIFTED");
  reject(eachApp.replace("{fetchUser(id)}", "{eachOf(ids, x => fetchUser(x))}"), "LATER_NOT_LIFTED");
  reject(eachApp.replace("  source ids := [1, 2]", "  source ids := [1, 2]\n  each = eachOf").replace("{fetchUser(id)}", "{each(ids, x => fetchUser(x))}"), "LATER_NOT_LIFTED");
  reject(eachApp.replace("{fetchUser(id)}", "{eachIn({ xs: ids, cb: x => fetchUser(x) })}"), "LATER_NOT_LIFTED");
  reject(eachApp.replace("{fetchUser(id)}", "{eachIn({ xs: ids, cb: fetchUser })}"), "LATER_NOT_LIFTED");
  reject(eachApp.replace("  source ids := [1, 2]", "  source ids := [1, 2]\n  source on := true\n  each = on ? eachOf : eachOf").replace("{fetchUser(id)}", "{each(ids, fetchUser)}"), "LATER_NOT_LIFTED");
  // an `await` written in an expression closure has no flight to wait in, however the closure is handed on (2026-12-13:
  // both checkers accepted these and both emitters threw "not lowered yet")
  reject(eachApp.replace("{fetchUser(id)}", "{ids.map(x => await fetchUser(x))}"), "LATER_NOT_LIFTED");
  reject(eachApp.replace("{fetchUser(id)}", "{eachOf(ids, x => await fetchUser(x))}"), "LATER_NOT_LIFTED");
  reject(eachApp.replace("  source ids := [1, 2]", "  source ids := [1, 2]\n  f = x => await fetchUser(x)").replace("{fetchUser(id)}", "{f(id)}"), "LATER_NOT_LIFTED");
  reject(eachApp.replace("{fetchUser(id)}", "{eachIn({ xs: ids, cb: x => await fetchUser(x) })}"), "LATER_NOT_LIFTED");
  console.log("✓ an installed pending fn through the barrel is lifted where it is read and refused where it is not, incl. handed to an installed RX fn (LATER_NOT_LIFTED)");
  // (2026-12-21) a parameter or an answer declared as data, given an `any` whose list method calls io: the signature says
  // the package calls what is found there (`"list"`), so the app that gives it is asked, through the barrel
  writeFileSync(path.join(fresh, "tick.js"), "export const tick = () => Date.now();\n");
  writeFileSync(path.join(fresh, "tick.d.rx"), "export fn tick(): number\n");
  const dataApp = call => `import { idsOf, rowsOf } from "@acme/forms"
import { tick } from "./tick.js"
export default component App() {
  plain: any = [{ id: 1 }, { id: 2 }]
  bad: any = { filter: tick, map: tick }
  out = ${call}
  <p>{out.length}{str(plain == bad)}</p>
}
`;
  for (const call of ["idsOf([{ id: 1 }])", "idsOf(plain)", "rowsOf(plain).map(r => r.id)"]) {
    writeFileSync(file, dataApp(call));
    compile(file);
    assert.deepEqual(checkModules(loadModules(file, readDisk)).diags, [], call);
  }
  for (const call of ["idsOf(bad)", "idsOf(rowsOf(bad))", "rowsOf(bad).map(r => r.id)"]) reject(dataApp(call), "IO_IN_REACTIVE");
  assert.match(read(path.join(fresh, "node_modules/@acme/forms/dist/index.d.rx")), /export pure fn idsOf\([^\n]*"list"/);
  console.log("✓ an installed fn over data runs the io a list method of its argument calls, where the app gives one (C-3)");
  // IO-2 (2026-12-21): a function given to an installed action that keeps it in a source, which an installed component calls
  // while it renders. The app sees neither the source nor the call: only the signatures join them.
  const keptApp = (act, view = "<Kept />") => `import { keep, Kept } from "@acme/forms"
import { tick } from "./tick.js"
fn twice(x: number): number => x * 2
fn ticking(x: number): number => tick() + x
export default component App() {
  <div><button onClick={() => { ${act} }}>keep</button>${view}</div>
}
`;
  for (const act of ["keep(x => x + 1)", "keep(twice)", "let f = twice; keep(x => f(x))", "tick()"]) {
    writeFileSync(file, keptApp(act));
    compile(file);
    assert.deepEqual(checkModules(loadModules(file, readDisk)).diags, [], act);
  }
  for (const act of ["keep(x => tick() + x)", "keep(ticking)", "let f = ticking; keep(x => f(x))"]) reject(keptApp(act), "IO_IN_REACTIVE");
  // (third review) the installed action is itself given to a function that calls it: the app's own, or the package's
  const relayed = act => keptApp(act).replace("import { keep, Kept }", "import { keep, Kept, handOver }")
    .replace("export default", "action give(set: (f: (x: number) => number) => void) { set(ticking) }\naction calm(set: (f: (x: number) => number) => void) { set(twice) }\nexport default");
  for (const act of ["calm(keep)", "handOver(twice, keep)", "handOver(ticking, f => { f(1) })"]) {
    writeFileSync(file, relayed(act));
    compile(file);
    assert.deepEqual(checkModules(loadModules(file, readDisk)).diags, [], act);
  }
  for (const act of ["give(keep)", "handOver(ticking, keep)", "handOver(x => tick() + x, keep)", "[keep].forEach(set => { set(ticking) })"]) reject(relayed(act), "IO_IN_REACTIVE");
  assert.match(read(path.join(fresh, "node_modules/@acme/forms/dist/index.d.rx")), /^export action keep\([^\n]*stores\(/m);
  console.log("✓ a command given to an installed action that keeps it is refused where the package calls it while rendering (IO-2)");
  // IO-2 (2026-12-21, second review): the value is declared as data, and the package gives a prop to a helper or keeps the
  // rows in a source of its own. Only the app sees that `bad` holds functions.
  const placeApp = (row, act = "tick()") => `import { Ids, putRows, PutIds } from "@acme/forms"
import { tick } from "./tick.js"
export default component App() {
  good: any = [{ id: 1 }]
  bad: any = { map: tick, filter: tick }
  <div><button onClick={() => { ${act} }}>put</button><Ids rows={${row}} /><PutIds />{str(good == bad)}</div>
}
`;
  for (const [row, act] of [["good"], ["[{ id: 1 }]"], ["good", "putRows(good)"], ["good", "putRows([{ id: 2 }])"]]) {
    writeFileSync(file, placeApp(row, act));
    compile(file);
    assert.deepEqual(checkModules(loadModules(file, readDisk)).diags, [], row + act);
  }
  for (const [row, act] of [["bad"], ["good", "putRows(bad)"]]) reject(placeApp(row, act), "IO_IN_REACTIVE");
  console.log("✓ an installed component that gives its data prop to a helper, and one that reads a source an installed action writes, ask the app (IO-2)");
  // AC-1h: a context provided and read in another module: the reader's `nowait`, the provider's `awaits` and `forwards`
  const ctxApp = [
    'import { saveLater, bumpCtx, BumpReader, SlowProvider, GivenProvider } from "@acme/forms"',
    'export default component App() {',
    '  action fast() { let n = 1 }',
    '  action slow() { saveLater(3) }',
    '  provide bumpCtx = { go: fast }',
    '  <div><BumpReader /><GivenProvider onGo={fast}><BumpReader /></GivenProvider><SlowProvider><p>none</p></SlowProvider></div>',
    '}',
  ].join("\n");
  writeFileSync(file, ctxApp);
  compile(file);
  assert.deepEqual(checkModules(loadModules(file, readDisk)).diags, []);
  reject(ctxApp.replace("<p>none</p>", "<BumpReader />"), "LOST_UPDATE");
  reject(ctxApp.replace("provide bumpCtx = { go: fast }", "provide bumpCtx = { go: slow }"), "LOST_UPDATE");
  reject(ctxApp.replace("<GivenProvider onGo={fast}>", "<GivenProvider onGo={slow}>"), "LOST_UPDATE");
  console.log("✓ installed contexts carry provider awaits and forwards to the lost-update check (AC-1h)");
  // 04 R-f-6a: an app's function that can reject, given to the installed package: what handles it and what drops it is read
  // from the signatures, through the barrel, a field of a record and an item of a component's list
  writeFileSync(path.join(fresh, "api.js"), "export const save = async () => { throw new Error('refused'); };\n");
  writeFileSync(path.join(fresh, "api.d.rx"), "export error Refused\nexport fn save(): Promise<void> rejects(Refused)\n");
  const commands = [
    'import { save } from "./api.js"',
    'import { runCaught, runDropped, Toolbar, SafeToolbar } from "@acme/forms"',
    'export default component App() {',
    '  action quiet() { try { await save() } catch (e) { log(e) } }',
    '  <div>',
    '    <button onClick={() => { runCaught({ run: save, label: "Save" }) }}>save</button>',
    '    <button onClick={() => { runDropped({ run: quiet, label: "Save" }) }}>save</button>',
    '    <SafeToolbar actions={[{ label: "Save", run: save }]} />',
    '    <Toolbar actions={[{ label: "Save", run: quiet }]} />',
    '  </div>',
    '}',
  ].join("\n");
  writeFileSync(file, commands);
  compile(file);
  assert.deepEqual(checkModules(loadModules(file, readDisk)).diags, []);
  reject(commands.replace("runDropped({ run: quiet", "runDropped({ run: save"), "REJECTION_DROPPED");
  reject(commands.replace("<Toolbar actions={[{ label: \"Save\", run: quiet }]} />", "<Toolbar actions={[{ label: \"Save\", run: save }]} />"), "REJECTION_DROPPED");
  console.log("✓ an installed package's signatures say which callbacks it handles, by parameter, field and list item (R-f-6a)");
  // A package another version of the compiler built is told of as such, with what to run.
  {
    const entry = path.join(fresh, "node_modules/@acme/forms/dist/index.d.rx"), now = read(entry);
    assert.match(now, /^[^\n]* rx-signature=16\n/);
    for (const version of ["2", "3", "4", "5", "6", "7", "8", "9", "10", "11", "12", "13", "14", "15", "99"]) {
      writeFileSync(entry, now.replace("rx-signature=16", `rx-signature=${version}`));
      const said = new RegExp(`index\\.rx: its signature was printed by another version of the compiler \\(rx-signature=${version}, this one reads 16\\): rebuild the package with rxc build --lib, or install the compiler it was built with`);
      const got = JSON.parse(app(file)).diagnostics[0];
      assert.equal(got.code, "STALE_PACKAGE");
      assert.match(got.msg, said);
      assert.throws(() => loadModules(file, readDisk), { code: "STALE_PACKAGE", message: said });
      const cli = spawnSync(rxc, ["check", file], { encoding: "utf8" });
      assert.notEqual(cli.status, 0);
      assert.match(cli.stdout + cli.stderr, /STALE_PACKAGE/);
      assert.match(cli.stdout + cli.stderr, said);
    }
    writeFileSync(entry, now);
    // the same signature copied beside its importer is no package: the same message, with the code PARSE
    const near = path.join(fresh, "near.d.rx"), importer = 'import { tick } from "./near.rx"\nexport component One() { <p>{tick()}</p> }\n';
    for (const [version, stale] of [["16", false], ["15", true], ["12", true]]) {
      writeFileSync(near, `// near.rx — signature (09-modules MO-3). Sources are read-only to importers (MO-2). rx-signature=${version}\nexport pure fn tick()\n`);
      writeFileSync(file, importer);
      const [first] = JSON.parse(app(file)).diagnostics ?? [];
      assert.equal(first?.code, stale ? "PARSE" : undefined, version);
      if (stale) assert.match(first.msg, new RegExp(`\\(rx-signature=${version}, this one reads 16\\): rebuild the package`));
    }
    rmSync(near);
  }
  console.log("✓ a package built by another version of the compiler names both versions and the rebuild (STALE_PACKAGE; PARSE for a signature beside its importer)");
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
  assert(JSON.parse(app(file, "ssr")).diagnostics.some(d => d.code === "STALE_PACKAGE"));
  assert.throws(() => loadModules(file, readDisk, true), /wrong target artifact|dependency contract changed|incompatible signature version/);
  const checkServer = spawnSync(rxc, ["check", file, "--target", "ssr"], { encoding: "utf8" });
  assert.match(checkServer.stderr, /STALE_PACKAGE/);
  writeFileSync(manifest, original);
  const installed = path.join(path.dirname(manifest), "dist/index.d.rx");
  const signature = read(installed);
  const linkRow = signature.split("\n").find(line => line.startsWith("// rx-link "));
  assert(linkRow);
  for (const [broken, message] of [
    [signature + "\n" + linkRow, /malformed package link/],
    [signature.replace(linkRow, ""), /missing package link/],
    [signature.replace(linkRow, linkRow.replace(/rxdep[0-9]+/, "rxdepbad")), /malformed package link/],
  ]) {
    writeFileSync(installed, broken);
    const got = JSON.parse(app(file)).diagnostics[0];
    assert.equal(got.code, "STALE_PACKAGE");
    assert.match(got.msg, message);
    assert.throws(() => loadModules(file, readDisk), { code: "STALE_PACKAGE", message });
  }
  writeFileSync(installed, signature);
  pkg.exports["."].reactivescript = { browser: null, default: "./dist/index.d.rx" };
  writeFileSync(manifest, JSON.stringify(pkg));
  reject(source, "MODULE_NOT_FOUND");
  compile(file, "ssr");
  writeFileSync(manifest, original);
  console.log("✓ broken package links and blocked platform exports fail closed");
  // Only the browser half is corrupt. A server build still has its own
  // matching artifacts, while both browser checkers reject the stale graph.
  const artifact = path.join(path.dirname(manifest), "dist/browser/index.js");
  const originalJs = read(artifact);
  try {
    writeFileSync(artifact, originalJs + "\n// changed\n");
    compile(file);
    assert.deepEqual(checkModules(loadModules(file, readDisk)).diags, []);
    writeFileSync(artifact, originalJs.replace("// rx-entry browser", "// rx-entry server"));
    assert.match(JSON.parse(app(file)).diagnostics[0].msg, /different signature or target/);
    assert.throws(() => loadModules(file, readDisk), /different signature or target/);
    compile(file, "ssr");
  } finally { writeFileSync(artifact, originalJs); }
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
  // R-f-6: the packed wrapper must carry its spread's dropped callback
  // through the barrel. Check the editor's compiler as well as the two checkers.
  const handled = `import { ForwardButton } from "@acme/forms"
action save() rejects(Error) { let r = await fetch("save") }
action safe() { try { await save() } catch (e) {} }
export default component App() { <ForwardButton onClick={safe} /> }`;
  writeFileSync(file, handled);
  compile(file);
  assert.deepEqual(checkModules(loadModules(file, readDisk)).diags, []);
  const accepted = types();
  assert.equal(accepted.status, 0, accepted.stdout + accepted.stderr);
  reject(handled.replace("onClick={safe}", "onClick={save}"), "REJECTION_DROPPED");
  const dropped = types();
  assert.notEqual(dropped.status, 0);
  assert.match(dropped.stdout + dropped.stderr, /error REJECTION_DROPPED:/);
  console.log("✓ an installed wrapper preserves dropped callbacks through a spread and barrel in both checkers and rx-tsc");
  writeFileSync(file, controlsApp);
  const textOk = types();
  assert.equal(textOk.status, 0, textOk.stdout + textOk.stderr);
  writeFileSync(file, controlsApp.replace('QueryText = "tea"', 'QueryText = 42'));
  const textError = types();
  assert.match(textError.stdout + textError.stderr, /TS2322/);
  const dual = [
    'import { PackageBox, unwrap, Row, Task } from "@acme/forms"',
    'row: Row = Row("a")',
    'task: Task = () => Task()',
    'import type { PackageBox as TypedBox } from "@acme/forms"',
    'box: TypedBox<number> = PackageBox(1)',
    'value: number = unwrap(box)',
    'export default component App() { <p>{value}</p> }',
  ].join("\n");
  writeFileSync(file, dual);
  compile(file);
  assert.deepEqual(checkModules(loadModules(file, readDisk)).diags, []);
  const validDual = types();
  assert.equal(validDual.status, 0, validDual.stdout + validDual.stderr);
  // A type can have the same name as a function. Each value symbol
  // must open its own row in the barrel and in the original module.
  const request = { id: 1, method: "analyze", params: { file, editor: true, incremental: true } };
  const editor = JSON.parse(runCompiler(rxc, ["serve"], { input: JSON.stringify(request) + "\n" })).result;
  for (const name of ["PackageBox", "unwrap", "Row", "Task"]) {
    const chain = editor.symbols.find(s => s.imported && s.name === name).trace;
    assert.deepEqual(chain.map(x => path.basename(x.file)), ["index.d.rx", "core.d.rx"]);
    for (const step of chain) {
      const row = read(step.file).split("\n")[step.line - 1];
      assert.match(row, new RegExp(`^export pure fn ${step.name}[(<]`), JSON.stringify(step));
    }
  }
  writeFileSync(file, dual.replace("value: number", "value: string"));
  const invalidDual = types();
  assert.match(invalidDual.stdout + invalidDual.stderr, /TS2322/);
  writeFileSync(file, dual.replace("unwrap(box)", "unwrap(PackageBox(true))"));
  const invalidCall = types();
  assert.match(invalidCall.stdout + invalidCall.stderr, /TS2769/);
  const sink = name => `import type { ${name} as Input } from "@acme/forms"
source count := 0
source f: any := () => 0
export action install(h: Input) { f := () => h }
export default component App() {
  effect (count, f) { if ($0 < 4) { $1() } }
  <p>{count}</p>
}`;
  writeFileSync(file, sink("Row"));
  compile(file);
  assert.deepEqual(checkModules(loadModules(file, readDisk)).diags, []);
  reject(sink("Task"), "EFFECT_WRITES_OWN_SOURCE");
  console.log("✓ installed barrels preserve paired types, values and overload results");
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
