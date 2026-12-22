// Static proofs must be fresh, local, complete and independent of host execution.
const assert = require("node:assert/strict");
const fs = require("node:fs");
const path = require("node:path");
const { spawnSync } = require("node:child_process");
const { auditRows, checkStrict, writeRecord } = require("../src/strict.js");
const cwd = path.resolve(__dirname, "../.test/static");
fs.rmSync(cwd, { recursive: true, force: true });
fs.mkdirSync(cwd, { recursive: true });
const file = name => path.join(cwd, name);
function write(name, text) {
  fs.mkdirSync(path.dirname(file(name)), { recursive: true });
  fs.writeFileSync(file(name), text);
}
function run(cmd, args, status = 0) {
  const r = spawnSync(process.execPath, [path.join(__dirname, "../bin/" + cmd + ".js"), ...args], { cwd, encoding: "utf8" });
  assert.equal(r.status, status, r.stdout + r.stderr);
  return r.stdout + r.stderr;
}
const decl = file("lib.d.rx");
const host = `
  import { twice } from "./bridge.js";
  export { label } from "./bridge.js";
  export const double = x => twice(x);
  export function same(x) { return x === null ? false : true; }
  export const notify = () => console.log("notification");
  import { writeFileSync } from "node:fs";
  writeFileSync("executed", "yes");
`;
write("lib.js", host);
write("lib.probe.mjs", 'import { writeFileSync } from "node:fs"; writeFileSync("executed", "yes")');
write("bridge.js", 'export { scale as twice, label } from "./leaf.js"');
const leaf = 'export const label = "ready"; export const scale = n => n * 2';
write("leaf.js", leaf);
write("lib.d.rx", [
  "export const label: string", "export pure fn double(x: number): number",
  "export pure fn same(x: unknown): boolean", "export fn notify(): void",
].join("\n"));
write("lib.d.ts", "export const label: string; export function double(x: number): number; export function same(x: unknown): boolean; export function notify(): void;");
write("tsconfig.json", JSON.stringify({ compilerOptions: { strict: true, skipLibCheck: true, noEmit: true, module: "ESNext",
  moduleResolution: "Bundler", target: "ES2022", jsx: "preserve", jsxImportSource: "@solidjs/web", types: [] }, include: ["main.rx"] }));
fs.symlinkSync(path.resolve(__dirname, "../../../ref/node_modules"), file("node_modules"), "dir");
write("main.rx", 'import { double } from "./lib.js"\nexport default component App() { <p>{double(2)}</p> }');
assert.equal(checkStrict(decl).length, 4);
assert.match(run("verify", ["--static", "lib.d.rx"]), /verified double/);
run("verify", ["--static", "--record", "lib.d.rx"], 2);
assert.ok(!fs.existsSync(file("lib.verified.json")));
const audit = JSON.parse(run("audit", ["--static", "--strict", "--json", "main.rx"]));
assert.deepEqual(audit.rows.map(r => r.status), Array(4).fill("static"));
run("tsc", ["--rx-static"]);
run("tsc", ["--rx-strict"], 1);
write("leaf.js", "export const label = 'changed'; export const scale = n => n.value");
assert.match(run("tsc", ["--rx-static"], 1), /getter or proxy/);
write("leaf.js", "export const label = 'changed'; export const scale = 2");
assert.match(run("tsc", ["--rx-static"], 1), /UNVERIFIED_ROW/);
write("lib.js", host.replace("export const double = x => twice(x);", "export const double = 3;"));
assert.match(run("tsc", ["--rx-static"], 1), /DECLARATION_MISMATCH: double/);
write("lib.js", host);
assert.ok(!fs.existsSync(file("executed")));
console.log("✓ static CLI follows named forwarding and rechecks edits without loading hosts or probes");

write("weak.js", `
  export const bad = 3;
  export const mutate = x => { x.count = 2; return 1; };
  export const coerce = x => x + 1;
  export const other = { get value() { return 1; } };
  export const getter = () => other.value;
  export const indirect = fn => fn(1);
  export const factory = () => 1;
  export function recur() { return recur(); }
  export function changed() { return 1; }
  changed = () => Math.random();
  export const hidden = (x = Date.now()) => x;
  export const defer = cb => cb();
  export const load = async () => 2;
  export const props = () => 2;
  export const clock = () => Date.now();
  export const stop = () => () => {};
  export const wait = () => Promise.resolve(2);
  export const forward = x => x;
  export const read = () => 1;
`);
write("weak.d.rx", [
  "export fn bad(): void", "export pure fn mutate(x: object): number", "export fn absent(): void",
  "export pure fn coerce(x: any): number", "export pure fn getter(): number",
  "export pure fn indirect(fn: Function): number", "export pure fn factory(): number instantiates",
  "export pure fn recur(): number", "export pure fn changed(): number", "export pure fn hidden(x?: number): number",
  "export fn defer(cb: handler () => void): void", "export pure fn load(): Promise<number>",
  "export pure fn props(): ref number instantiates", "export pure fn clock(): number",
  "export fn stop(): VoidFunction", "export fn wait(): Promise<number>",
  "export fn forward(ref x: string): string", "export pure fn read(): ref number",
].join("\n"));
const weak = JSON.parse(run("audit", ["--static", "--json", "weak.d.rx"], 1)).rows;
assert.deepEqual(weak.filter(r => r.status === "mismatch").map(r => r.name), ["bad", "mutate", "absent"]);
assert.ok(weak.every(r => r.reason), JSON.stringify(weak.filter(r => !r.reason)));
assert.ok(weak.slice(-4).every(r => r.static.risk === "lifecycle"));
assert.match(run("verify", ["--static", "weak.d.rx"], 1), /missing named export absent/);
write("literal.js", 'export const label = 4; export const flag = () => "false";');
write("literal.d.rx", "export const label: string\nexport pure fn flag(): boolean");
const mismatch = run("verify", ["--static", "literal.d.rx"], 1);
assert.match(mismatch, /declared string but implementation produces number/);
assert.match(mismatch, /declared boolean but implementation produces string/);
write("cycle.js", 'export { x } from "./cycle.js"');
write("cycle.d.rx", "export pure fn x(): number");
assert.match(run("verify", ["--static", "cycle.d.rx"]), /cyclic/);
write("cycle.js", 'export * from "elsewhere"');
assert.match(run("verify", ["--static", "cycle.d.rx"]), /unresolved/);
console.log("✓ rejects contradictions and withholds incomplete purity and lifecycle proofs");

write("leaf.js", leaf);
write("probe-helper.js", "export const seed = 1");
write("lib.probe.mjs", 'import { seed } from "./probe-helper.js"');
writeRecord(decl, [{ line: 2, status: "fail", what: "counterexample" }]);
assert.equal(auditRows(decl, [], true)[1].status, "mismatch");
writeRecord(decl, [{ line: 2, status: "ok", what: "ran" }]);
assert.equal(auditRows(decl)[1].status, "verified");
write("leaf.js", leaf + ";");
assert.match(auditRows(decl)[1].reason, /dependency leaf.js changed/);
write("leaf.js", leaf);
write("probe-helper.js", "export const seed = 2");
assert.match(auditRows(decl)[1].reason, /dependency probe-helper.js changed/);
write("pkg/lib.js", 'export { x } from "dep/subpath"');
write("pkg/lib.d.rx", "export const x: number");
write("pkg/node_modules/dep/package.json", '{"version":"1.0.0"}');
writeRecord(file("pkg/lib.d.rx"), [{ line: 1, status: "ok", what: "ran" }]);
write("pkg/node_modules/dep/package.json", '{"version":"1.0.1"}');
assert.equal(auditRows(file("pkg/lib.d.rx"))[0].status, "stale");
console.log("✓ probe failures win and transitive local, probe and package edits expire records");

// A URL query or fragment changes module identity, but the underlying file
// still supplies its bytes. Percent escapes must resolve to the actual file.
const urlDecl = file("urls/entry.d.rx");
write("urls/entry.d.rx", "export pure fn value(): number");
const original = 'export const value = () => 1;';
write("urls/lib part.js", original);
for (const spec of ["./lib%20part.js?client", "./lib%20part.js#v1", "./lib%20part.js"]) {
  write("urls/entry.js", 'export { value } from "' + spec + '"');
  writeRecord(urlDecl, [{ line: 1, status: "ok", what: "ran" }]);
  assert.equal(auditRows(urlDecl)[0].status, "verified");
  write("urls/lib part.js", "export const value = () => 2;");
  assert.match(auditRows(urlDecl)[0].reason ?? "", /dependency lib part.js changed/, spec);
  write("urls/lib part.js", original);
}
write("urls/entry.js", original);
write("urls/entry.probe.mjs", 'import("./helper.mjs?seed=1")');
write("urls/helper.mjs", 'import "./nested.mjs#helper"');
write("urls/nested.mjs", 'export const seed = 1');
writeRecord(urlDecl, [{ line: 1, status: "ok", what: "ran" }]);
write("urls/nested.mjs", 'export const seed = 2');
assert.match(auditRows(urlDecl)[0].reason ?? "", /dependency nested.mjs changed/);
console.log("✓ ESM URLs track the source behind queries, fragments and encoded paths");

// Node resolves imports from the target of a file symlink. A same-named
// helper beside the link must not prove purity for the target module.
write("links/host.d.rx", "export pure fn value(): number");
write("links/host.js", 'export { value } from "./alias.js"');
write("links/actual/entry.js", 'export { value } from "./read.js"');
write("links/actual/read.js", 'export const value = () => Date.now()');
write("links/read.js", original);
fs.symlinkSync("actual/entry.js", file("links/alias.js"), "file");
const linkDecl = file("links/host.d.rx");
assert.equal(auditRows(linkDecl, [], true)[0].static.status, "unverified");
writeRecord(linkDecl, [{ line: 1, status: "ok", what: "ran" }]);
write("links/read.js", 'export const value = () => 0');
assert.equal(auditRows(linkDecl)[0].status, "verified");
write("links/actual/read.js", original);
assert.equal(auditRows(linkDecl)[0].status, "stale");
assert.equal(auditRows(linkDecl, [], true)[0].static.status, "verified");
console.log("✓ imports from linked files resolve beside the real module for proofs and records");

write("format.d.rx", [
  "export pure fn describe(name: string, count: number): string",
  "export pure fn display(value: unknown): string",
  "export pure fn hidden(value: number): number",
  "export pure fn shadow(): number",
  "export pure fn conditional(flag: boolean, value: string): string",
  "export pure fn site(): string",
  "export pure fn local(window: string): string",
].join("\n"));
write("format.js", [
  'import { where as locate } from "./location.js";',
  'const tax = 2;',
  'export function describe(name, count) { const price = count * tax, label = name + ": "; return `${label}${price}`; }',
  'export const display = value => `${value}`;',
  'export function hidden(value) { const ignored = Date.now(); return value; }',
  'export function shadow() { const earlier = tax; const tax = 3; return earlier; }',
  'export const conditional = (flag, value) => (flag && value) || "none";',
  'export const site = () => locate();',
  'export const local = window => window + "!";',
].join("\n"));
write("location.js", 'export function where() {\n  const env = typeof window;\n  return env;\n}');
const format = auditRows(file("format.d.rx"), [], true);
assert.deepEqual(format.filter(r => r.status === "static").map(r => r.name), ["describe", "conditional", "local"]);
assert.match(format[1].reason, /coerc/);
assert.match(format[3].reason, /before initialization/);
assert.match(format[5].reason, /locate.*location\.js:2.*window.*server.*browser/);
console.log("✓ purity follows local constants and reports environment reads at the actual helper");

// A package-only fixture has no adjacent host JS or manual probe. Its
// generated probe can still import helpers from a source factory.
const fixture = file("factory/rx-types/widget.d.rx");
write("factory/rx-types/widget.d.rx", "export fn open(): void");
write("factory/rx-types/widget.probe.json", "{}");
write("factory/rx-types/widget.source.mjs", 'import "./seed.cjs"');
write("factory/rx-types/seed.cjs", 'module.exports = require("./data")');
write("factory/rx-types/data.js", 'module.exports = 1');
writeRecord(fixture, [{ line: 1, status: "ok", what: "ran" }]);
assert.equal(auditRows(fixture)[0].status, "verified");
write("factory/rx-types/data.js", 'module.exports = 2');
assert.match(auditRows(fixture)[0].reason ?? "", /dependency data.js changed/);
console.log("✓ package fixture records follow source-only factories and local CommonJS file resolution");

// A row's type can change while its own source stays byte-for-byte equal.
const records = file("records.d.rx");
const contracts = [
  "export interface Panel { run(): number; next?: Panel }",
  "export type Response = Promise<Panel>",
  "export pure fn load(): Response",
  "export fn other(): void",
].join("\n");
write("records.d.rx", contracts);
writeRecord(records, [3, 4].map(line => ({ line, status: "ok", what: "ran" })));
const statuses = () => auditRows(records).map(r => r.status);
write("records.d.rx", contracts.replace("number", "void"));
assert.deepEqual(statuses(), ["stale", "verified"]);
write("records.d.rx", contracts.replace("run(): number;", "run(): number; // note\n"));
assert.deepEqual(statuses(), ["verified", "verified"]);
write("records.d.rx", contracts.replace("Promise<Panel>", "Promise<string>"));
assert.deepEqual(statuses(), ["stale", "verified"]);
console.log("✓ saved evidence follows recursive named types without expiring unrelated rows");

write("branches.js", [
  'export function size(s) { if (!s) return 0; const result = s.length; return result; }',
  'export function group(s) { if (s === "") { return []; } const name = s; return [{ name, count: s["length"] }]; }',
  'export function shadow() { if (value) return 1; const value = 2; return value; }',
  'export function hidden(x) { if (x) return Date.now(); return 1; }',
  'export const spread = x => [...x];',
  'export const computed = x => ({ [x]: 1 });',
  'export const read = x => x.length;',
  'export const accessor = x => ({ get value() { return x } });',
  'export const wrong = x => [x];',
  'export function nested(x) { return { data: [x.value] }; }',
].join("\n"));
write("branches.d.rx", [
  "export pure fn size(s: string): number",
  "export pure fn group(s: string): { name: string; count: number }[]",
  "export pure fn shadow(): number",
  "export pure fn hidden(x: boolean): number",
  "export pure fn spread(x: number[]): number[]",
  "export pure fn computed(x: unknown): object",
  "export pure fn read(x: unknown): number",
  "export pure fn accessor(x: unknown): object",
  "export pure fn wrong(x: number): number",
  "export pure fn nested(x: any): object",
].join("\n"));
const branches = auditRows(file("branches.d.rx"), [], true);
assert.deepEqual(branches.filter(r => r.status === "static").map(r => r.name), ["size", "group"]);
assert.deepEqual(branches.filter(r => r.status === "mismatch").map(r => r.name), ["wrong"]);
assert.match(branches[2].reason, /before initialization/);
assert.match(branches[4].reason, /iterator/);
assert.match(branches[9].reason, /getter or proxy/);
console.log("✓ static purity checks guard branches and plain data without trusting property reads or spreads");

write("intrinsics.js", [
  'export const { floor, round: nearest } = Math;',
  'export const parse = Number.parseInt;',
  'export const loose = Math.floor;',
  'export const sine = Math.sin;',
  'export const wrongType = Math.ceil;',
  'export const half = n => Math.floor(n / 2);',
  'export const upper = s => s.trim().toUpperCase();',
  'export const digits = t => /\\d/.test(t);',
  'export const global = t => /\\d/g.test(t);',
  'export const unknownReceiver = x => x.toUpperCase();',
  'export const list = Array.isArray;',
].join("\n"));
write("intrinsics.d.rx", [
  "export pure fn floor(x: number): number",
  "export pure fn nearest(x: number): number",
  "export pure fn parse(text: string, radix?: number): number",
  "export pure fn loose(x: unknown): number",
  "export pure fn sine(x: number): number",
  "export pure fn wrongType(x: number): string",
  "export pure fn half(n: number): number",
  "export pure fn upper(s: string): string",
  "export pure fn digits(t: string): boolean",
  "export pure fn global(t: string): boolean",
  "export pure fn unknownReceiver(x: unknown): string",
  "export pure fn list(x: unknown): boolean",
].join("\n"));
const intrinsics = auditRows(file("intrinsics.d.rx"), [], true);
assert.deepEqual(intrinsics.filter(r => r.status === "static").map(r => r.name), ["floor", "nearest", "parse", "half", "upper", "digits", "list"]);
assert.deepEqual(intrinsics.filter(r => r.status === "mismatch").map(r => r.name), ["wrongType"]);
assert.match(intrinsics[3].reason, /not exact on the declared parameters/);
assert.match(intrinsics[9].reason, /stateful regular expression/);
assert.match(intrinsics[10].reason, /intrinsic unknown.toUpperCase/);
write("shadowed.js", [
  'const Math = { floor: x => x, abs: x => x };',
  'export const { abs } = Math;',
  'export const f = n => Math.floor(n);',
].join("\n"));
write("shadowed.d.rx", ["export pure fn abs(x: number): number", "export pure fn f(n: number): number"].join("\n"));
const shadowed = auditRows(file("shadowed.d.rx"), [], true);
assert.ok(shadowed.every(r => r.status !== "static" && r.status !== "verified"), JSON.stringify(shadowed.map(r => [r.name, r.status, r.reason])));
console.log("✓ the realm's exact intrinsics count as pure only on declared primitive arguments and where the module leaves their names alone");

// The realm's constants, a global function exported as itself, closures as values and `Array.from` over a fresh
// `{ length }`: each only where the module leaves the name alone, and a closure only when its own body is pure
write("values.js", [
  'export const never = Infinity;',
  'export const numeric = Number;',
  'export const loose = Number;',
  'export const lazy = v => typeof v === "function" ? v : () => v;',
  'export const indices = n => Array.from({ length: n }, (_, i) => i * 2);',
  'export const reads = o => () => o.x;',
  'export const callsBack = (n, f) => Array.from({ length: n }, (_, i) => f(i));',
  'export const getterLength = o => Array.from({ length: o.n }, (_, i) => i);',
].join("\n"));
write("values.d.rx", [
  "export const never: number",
  "export pure fn numeric(x: string): number",
  "export pure fn loose(x: unknown): number",
  "export pure fn lazy<T>(v: T): () => T",
  "export pure fn indices(n: number): number[]",
  "export pure fn reads(o: { x: number }): () => number",
  "export pure fn callsBack(n: number, f: (i: number) => number): number[]",
  "export pure fn getterLength(o: { n: number }): number[]",
].join("\n"));
const values = auditRows(file("values.d.rx"), [], true);
assert.deepEqual(values.filter(r => r.status === "static").map(r => r.name), ["never", "numeric", "lazy", "indices"]);
assert.match(values[2].reason, /not exact on the declared parameters/);
assert.match(values[5].reason, /closure → property read/);
assert.match(values[6].reason, /callbacks:f/);
assert.match(values[7].reason, /getter or proxy/);
write("values.js", 'const Infinity = globalThis.limit; export const never = Infinity; export const lazy = v => () => v;');
write("values.d.rx", ["export const never: number", "export pure fn lazy<T>(v: T): () => T"].join("\n"));
assert.deepEqual(auditRows(file("values.d.rx"), [], true).map(r => r.status === "static"), [false, true]);
console.log("✓ constants, global functions, closures and Array.from count only where each part is shown pure");

write("named.js", 'export function load() { return 1 } export function close() { return () => {} } export function run(opts) { opts.invoke() }');
write("named.d.rx", [
  "export type Response<T> = Promise<T>",
  "export type Stop = () => void",
  "export interface Options<T> { invoke: T }",
  "export fn load(): Response<number>",
  "export fn close(): Stop",
  "export fn run(opts: Options<Stop>): void",
].join("\n"));
const named = auditRows(file("named.d.rx"), [], true);
assert.ok(named.every(r => r.static.risk === "lifecycle" && r.reason));
assert.match(named[0].reason, /async completion/);
assert.match(named[1].reason, /cleanup lifetime/);
assert.match(named[2].reason, /callbacks:opts.invoke/);
console.log("✓ named promises, disposers and callbacks cannot pass on export shape alone");
