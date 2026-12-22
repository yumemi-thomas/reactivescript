// Real package signatures remain the only source of overload resolution and generic inference.
const assert = require("node:assert/strict");
const fs = require("node:fs");
const path = require("node:path");
const { spawnSync } = require("node:child_process");
const cwd = path.resolve(__dirname, "../.test/overlay");
fs.rmSync(cwd, { recursive: true, force: true });
fs.mkdirSync(cwd, { recursive: true });
fs.symlinkSync(path.resolve(__dirname, "../../../ref/node_modules"), path.join(cwd, "node_modules"), "dir");
const write = (file, text) => fs.writeFileSync(path.join(cwd, file), text);
const run = (bin, args, status = 0) => {
  const r = spawnSync(process.execPath, [path.join(__dirname, "../bin", bin + ".js"), ...args], { cwd, encoding: "utf8" });
  assert.equal(r.status, status, r.stdout + r.stderr);
  return r.stdout + r.stderr;
};
write("tsconfig.json", JSON.stringify({ compilerOptions: { strict: true, noImplicitAny: true, skipLibCheck: true, noEmit: true,
  module: "ESNext", moduleResolution: "Bundler", target: "ES2022", jsx: "preserve", jsxImportSource: "@solidjs/web", types: [] }, include: ["main.rx"] }));
write("lib.js", 'throw new Error("type-only checks must never execute the library")');
const types = [
  "export type Box<T> = { item: T }",
  "export function box<T>(x: T): Box<T>",
  "export function convert(x: number): string",
  "export function convert(x: string, radix: number): number",
  "export function read<T>(value: () => T, label: string): () => T",
  "export function mixed(x: () => string): number",
  "export function mixed(x: number): number",
  "export function send(value: string): void",
  "export function watch(callback: (value: number) => void): VoidFunction",
  "interface Panel<T> { read(): T; close(): void }",
  "export function makeRequest<T>(value: T): () => Promise<T>",
  "export function makePair(): readonly [() => string, () => Promise<string>]",
  "export function openPanel<T>(value: T): Promise<Panel<T>>",
  "export function deferredPanel(): PromiseLike<Panel<string>>",
  "export function openService(): { panel: () => Promise<Panel<string>> }",
  "export function load<T>(id: string): Promise<Box<T>>",
  "export function dispatch<T>(run: () => Promise<T>): Promise<T>",
  "export function handle<T>(job: (input: string) => T | Promise<T>): void",
  "export function configure(opts: { load: (id: string) => Promise<string>, run?: () => Promise<void>, map: (id: string) => string, arbitrary: () => any }): void",
  "export function ambiguous(job: (id: string) => Promise<string>): void",
  "export function ambiguous(job: (id: number) => number): void",
  "export function init(options: () => { id: number, run: (value: number) => void }): void",
  // A data field typed by a type parameter that a sibling callback receives
  // may identify the callback's work (MO-10l); a mapped promise payload has
  // no members of its own.
  "export function cached<K extends readonly unknown[]>(options: { key: K; load: (context: { key: K }) => Promise<string>; stale?: number }): () => string",
  "export function allOf<T extends readonly unknown[]>(values: T): Promise<{ -readonly [P in keyof T]: Awaited<T[P]> }>",
  // Overloads that differ only by such a data field keep one calling convention.
  "export function route<const S extends string>(r: { path: S; load?: (args: { at: S }) => void }): void",
  "export function route(r: { load?: (args: {}) => void }): void",
].join("\n");
write("lib.d.ts", types);
const overlay = [
  "export type Box",
  "export pure fn box(...)",
  "export pure fn convert(...)",
  "export pure fn read(ref value, ...): ref unknown",
  "export fn send(...)",
].join("\n");
write("lib.d.rx", overlay);
const source = [
  'import { Box, box, convert, read, send } from "./lib.js"',
  'a: Box<string> = box(convert(1))',
  'b: number = convert("12", 10)',
  'c = read(b, "label")',
  'action submit() { send(a.item) }',
  'export default component App() { <p>{c.toFixed()}</p> }',
].join("\n");
write("main.rx", source);
run("tsc", ["--noEmit"]);
console.log("✓ an overlay preserves generics, both overloads and a ref result");
write("main.rx", source.replace("c.toFixed()", "c.toUpperCase()").replace("send(a.item)", "send(b)"));
const bad = run("tsc", ["--noEmit"], 2);
assert.match(bad, /TS2339/);
assert.match(bad, /TS2345/);
write("main.rx", source + '\ninvalid = send("x")');
assert.match(run("tsc", ["--noEmit"], 1), /IO_IN_REACTIVE/);
write("main.rx", source);
write("lib.d.rx", overlay + "\nexport pure fn mixed(ref x, ...)");
const mismatch = run("tsc", ["--noEmit"], 1);
assert.match(mismatch, /lib.d.rx:6:1 .*DECLARATION_MISMATCH.*mixed.*overload 2 of 2.*parameter 1.*accessor.*lib.d.ts/);
write("lib.d.rx", overlay);
const draft = run("declare", ["./lib.js", "--all", "--overlay"]);
assert.match(draft, /^export type Box$/m);
assert.match(draft, /^export fn convert\(\.\.\.\)$/m);
assert.match(draft, /^export fn read\(ref value, \.\.\.\): ref unknown$/m);
assert.match(draft, /TODO mixed:.*overloads/);
assert.doesNotMatch(draft, /^export (?:pure |fn mixed)/m);
assert.match(draft, /^export fn watch\(callback: .*?, \.\.\.\): \(\) => void$/m);
assert.match(draft, /^export fn load\(\.\.\.\): Promise<unknown>$/m);
assert.ok(draft.includes("export fn dispatch(run: () => Promise<any>, ...): Promise<unknown>"), draft);
assert.ok(draft.includes("export fn handle(job: (...args: any[]) => Promise<any>, ...)"), draft);
assert.ok(draft.includes("load: (...args: any[]) => Promise<any>; run?: () => Promise<any>; map: (...args: any[]) => any; arbitrary: () => any"), draft);
assert.match(draft, /TODO ambiguous:.*overloads/);
assert.doesNotMatch(draft, /^export fn ambiguous/m);
assert.ok(draft.includes("export fn makeRequest(...): () => Promise<unknown>"), draft);
assert.ok(draft.includes("export fn makePair(...): readonly [ref string, () => Promise<unknown>]"), draft);
assert.ok(draft.includes("export fn openPanel(...): Promise<{ read: () => unknown; close: () => void }>"), draft);
assert.ok(draft.includes("export fn deferredPanel(...): PromiseLike<{ read: () => string; close: () => void }>"), draft);
assert.ok(draft.includes("export fn openService(...): { panel: () => Promise<{ read: () => string; close: () => void }> }"), draft);
// MO-10l (2026-12-13): the field a callback is given is drafted as the key, and the callback as keyed by it: both words
// only refuse, so the draft errs, if at all, toward a false refusal the TODO names
assert.ok(draft.includes("export fn cached(options: { key: key readonly unknown[]; load: keyed (...args: any[]) => Promise<any> }, ...): ref unknown"), draft);
assert.match(draft, /TODO cached: key is passed to load: drafted as the key that identifies the work it caches \(`key: key …`, `keyed`, MO-10l\) — if it does not, drop both words/);
assert.doesNotMatch(draft, /TODO cached: stale/);
assert.ok(draft.includes("export fn allOf(...): Promise<unknown>"), draft);
assert.doesNotMatch(draft, /allOf.*(?:indexOf|concat)/);
assert.ok(draft.includes("export fn route(r: { load?: (...args: any[]) => any }, ...)"), draft);
assert.doesNotMatch(draft, /TODO route: these overloads/);
write("lib.d.rx", draft);
run("verify", ["--types", "lib.d.rx"]);
// A draft must work at a real call, including type inference through the
// returned promise. A wrong argument must still be caught by TypeScript.
const requestConsumer = [
  'import { makeRequest } from "./lib.js"',
  'request = makeRequest("done")',
  'export default component App() {',
  '  source label := ""',
  '  action run() { try { let text = await request(); label := text.toUpperCase() } catch {} }',
  '  <button onClick={() => { run() }}>{label}</button>',
  '}',
].join("\n");
write("lib.d.rx", draft.replace("export fn makeRequest", "export pure fn makeRequest"));
write("main.rx", requestConsumer);
run("tsc", ["--noEmit"]);
write("main.rx", requestConsumer.replace("text.toUpperCase()", "text.toFixed()"));
assert.match(run("tsc", ["--noEmit"], 2), /TS2339|TS2551/);
write("main.rx", requestConsumer + "\nbad = [1].filter(() => request())");
assert.match(run("tsc", ["--noEmit"], 1), /ASYNC_CALLBACK/);
// A reviewed, stateful factory also makes the returned function imperative.
write("lib.d.rx", draft.replace(/export fn makeRequest(.*)/, "export pure fn makeRequest$1 instantiates"));
write("main.rx", requestConsumer + "\nbad = await request()");
assert.match(run("tsc", ["--noEmit"], 1), /IO_IN_REACTIVE/);
console.log("✓ an async command returned by a factory stays callable and preserves its answer");
const reviewed = draft.replace("export fn openPanel", "export pure fn openPanel")
  .replace("export fn deferredPanel", "export pure fn deferredPanel")
  .replace("export fn openService", "export pure fn openService");
write("lib.d.rx", reviewed);
for (const call of ['openPanel("ok")', "openService().panel()", "deferredPanel()"]) {
  const consumer = [
    'import { openPanel, openService, deferredPanel } from "./lib.js"',
    'panel = await ' + call,
    'text = panel.read().toUpperCase()',
    'action close() { try { panel.close() } catch {} }',
  ].join("\n");
  write("main.rx", consumer);
  run("tsc", ["--noEmit"]);
  write("main.rx", consumer + "\nbad = panel.close()");
  assert.match(run("tsc", ["--noEmit"], 1), /IO_IN_REACTIVE/);
}
write("lib.d.rx", draft);
console.log("✓ generated promise payloads preserve method effects and generic results");
const asyncConsumer = [
  'import { dispatch, load } from "./lib.js"',
  'export default component App() {',
  '  source label := ""',
  '  action start() {',
  '    try {',
  '      let answer = await dispatch(() => load<string>("id"))',
  '      label := answer.item.toUpperCase()',
  '    } catch {}',
  '  }',
  '  <button onClick={() => { start() }}>{label}</button>',
  '}',
].join("\n");
write("main.rx", asyncConsumer);
run("tsc", ["--noEmit"]);
write("main.rx", asyncConsumer.replace('load<string>("id")', "load<string>(42)"));
assert.match(run("tsc", ["--noEmit"], 2), /TS2345/);
write("main.rx", source);
console.log("✓ async callback drafts preserve the callback and inferred promise result at the call site");
write("lib.d.rx", ["export fn load(...)", "export fn watch(...)", "export fn init(ref options: { wrong: () => void; id: number | null }, ...)"].join("\n"));
const unsafe = run("verify", ["--types", "lib.d.rx"], 1);
assert.match(unsafe, /load.*returns a promise/);
assert.match(unsafe, /watch.*returns a disposer/);
assert.match(unsafe, /init.*options.*wrong is absent/);
assert.match(unsafe, /init.*options.*id accepts number.*null/);
write("lib.d.rx", overlay);
console.log("✓ rx-declare leaves ordinary types to TypeScript and flags incompatible overloads");
assert.match(run("verify", ["--types", "lib.d.rx"]), /types match/);
run("verify", ["--record", "--types", "lib.d.rx"], 2);
assert.ok(!fs.existsSync(path.join(cwd, "lib.verified.json")));
write("lib.d.rx", overlay + "\nexport pure fn mixed(ref x, ...)");
assert.match(run("verify", ["lib.d.rx"], 1), /mixed.*overload 2 of 2/);
write("lib.d.rx", overlay);
fs.unlinkSync(path.join(cwd, "lib.d.ts"));
assert.match(run("verify", ["--types", "lib.d.rx"], 1), /requires TypeScript declarations/);
assert.match(run("tsc", ["--noEmit"], 2), /requires TypeScript declarations/);
write("lib.d.ts", types);
console.log("✓ static verification never loads JS, never records evidence and requires real types");
write("lib.d.rx", "export fn send(...) trusted");
write("main.rx", 'import { send } from "./lib.js"\nexport action submit() { send("ok") }');
const audit = (...files) => JSON.parse(run("audit", ["--json", "--strict", ...files], 1));
const first = audit("main.rx", "lib.d.rx");
assert.equal(first.rows.length, 1);
assert.equal(first.errors.length, 0);
assert.equal(first.rows[0].trusted, true);
assert.equal(first.rows[0].status, "missing");
write("lib.d.rx", "export fn send(...)");
write("lib.js", "exports.send = function(value) {}");
run("verify", ["--record", "lib.d.rx"]);
assert.match(run("audit", ["--strict", "main.rx"]), /send \[verified, overlay\]/);
write("lib.d.ts", types.replace("value: string", "value: number"));
assert.equal(audit("main.rx").rows[0].status, "stale");
assert.match(run("audit", ["lib.d.rx"]), /types changed/);
console.log("✓ audit follows imports, distinguishes trust from evidence and expires records when types change");

// The entry reaches a package through a second .rx module. Check and audit
// the package copy visible to the importer, without executing the package.
fs.mkdirSync(path.join(cwd, "app/node_modules/kit"), { recursive: true });
fs.mkdirSync(path.join(cwd, "app/rx-types"), { recursive: true });
write("app/node_modules/kit/package.json", JSON.stringify({ name: "kit", version: "1.0.0", types: "index.d.ts", main: "index.js" }));
write("app/node_modules/kit/index.d.ts", types);
write("app/node_modules/kit/index.js", 'throw new Error("unexpected execution")');
write("app/rx-types/kit.d.rx", "//@ for kit ^1.0.0\n" + overlay);
write("app/lib.rx", 'import { convert } from "kit"\nexport fn display(n: number): string => convert(n)');
write("main.rx", 'import { display } from "./app/lib.rx"\nexport default component App() { <b>{display(7)}</b> }');
run("tsc", ["--noEmit"]);
run("verify", ["--types", "app/rx-types/kit.d.rx"]);
const pkg = audit("main.rx");
assert.equal(pkg.errors.length, 0);
assert.equal(pkg.rows.length, 4);
assert.ok(pkg.rows.every(row => row.file.endsWith("app/rx-types/kit.d.rx")));
write("app/rx-types/kit.d.rx", "//@ for kit ^2.0.0\n" + overlay);
assert.match(run("verify", ["--types", "app/rx-types/kit.d.rx"], 1), /DECLARATION_VERSION/);
console.log("✓ cross-file package overlays use installed types and version pins without package execution");

write("app/node_modules/kit/index.js", "exports.send = function(value) {}");
write("app/rx-types/kit.d.rx", "export fn send(...)");
write("app/lib.rx", 'import { send } from "kit"\nexport action submit() { send("ok") }');
run("verify", ["--record", "app/rx-types/kit.d.rx"]);
run("audit", ["--strict", "app/lib.rx"]);
fs.mkdirSync(path.join(cwd, "app/sub/node_modules/kit"), { recursive: true });
write("app/sub/node_modules/kit/package.json", JSON.stringify({ name: "kit", version: "1.0.1", types: "index.d.ts", main: "index.js" }));
write("app/sub/node_modules/kit/index.d.ts", types);
write("app/sub/node_modules/kit/index.js", "exports.send = function(value) {}");
write("app/sub/lib.rx", fs.readFileSync(path.join(cwd, "app/lib.rx"), "utf8"));
const nested = audit("app/lib.rx", "app/sub/lib.rx");
assert.equal(nested.rows.length, 1);
assert.equal(nested.rows[0].status, "stale");
assert.match(nested.rows[0].reason, /package kit/);
console.log("✓ recording one package copy does not verify a nested version");
