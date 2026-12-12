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
  "export function load<T>(id: string): Promise<Box<T>>",
  "export function init(options: () => { id: number, run: (value: number) => void }): void",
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
const draft = run("declare", ["./lib.js", "--overlay"]);
assert.match(draft, /^export type Box$/m);
assert.match(draft, /^export fn convert\(\.\.\.\)$/m);
assert.match(draft, /^export fn read\(ref value, \.\.\.\): ref unknown$/m);
assert.match(draft, /TODO mixed:.*overloads/);
assert.doesNotMatch(draft, /^export (?:pure |fn mixed)/m);
assert.match(draft, /^export fn watch\(callback: .*?, \.\.\.\): \(\) => void$/m);
assert.match(draft, /^export fn load\(\.\.\.\): Promise<unknown>$/m);
write("lib.d.rx", draft);
run("verify", ["--types", "lib.d.rx"]);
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
