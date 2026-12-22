const assert = require("node:assert/strict");
const fs = require("node:fs");
const path = require("node:path");
const { analysis } = require("../src/index.js");
const dir = path.resolve(__dirname, "../.test/incremental");
fs.rmSync(dir, { recursive: true, force: true });
fs.mkdirSync(dir, { recursive: true });
const main = path.join(dir, "main.rx");
const write = (file, text) => fs.writeFileSync(path.join(dir, file), text);
const source = 'import { run } from "./barrel"\nanswer = run()';
write("barrel.rx", 'export { run } from "./model"');
write("model.rx", "export fn run() => 1");
const current = () => analysis(main, source);
assert.deepEqual(current().diagnostics, []);
write("model.rx", "export action run() {}");
assert.ok(current().diagnostics.some(d => d.code === "ACTION_CALLED_IN_OWNED_SCOPE"), JSON.stringify(current().diagnostics));
console.log("✓ editing a dependency updates an unchanged importer through its barrel");
const { analyze, wasmPath } = require("../src/rxc");
const checks = !process.env.RXC && wasmPath();
const compare = (expected, overlays = {}) => {
  const a = analyze(main, source, undefined, overlays);
  const b = analyze(main, source, undefined, overlays, false);
  for (const field of ["code", "mappings", "diagnostics", "advice", "symbols", "modules"])
    assert.deepEqual(a[field], b[field], "fresh and incremental " + field);
  if (checks) assert.deepEqual(a.stats.checked.map(f => path.basename(f)), expected);
  return a;
};
compare([]);
write("model.rx", "export action run() { }");
compare(["model.rx"]);
const live = compare(["model.rx", "barrel.rx", "main.rx"], { [path.join(dir, "model.rx")]: "export fn run() => 5" });
assert.deepEqual(live.diagnostics, []);
compare(["model.rx", "barrel.rx", "main.rx"]);
console.log("✓ private edits stop at a stable signature, unsaved effects propagate, cold checks agree");
const semantic = analysis(main, source);
const run = semantic.symbols.find(s => s.name === "run");
assert.equal(run.kind, "action");
assert.deepEqual(run.trace.map(x => path.basename(x.file)), ["barrel.rx", "model.rx"]);
const info = analysis(main, 'export context theme: string\nexport component Badge() { <b>{use theme}</b> }');
assert.deepEqual(info.symbols.find(s => s.name === "Badge").requires, ["theme"]);
console.log("✓ compiler exposes semantic sites and traces to original declarations");
write("model.rx", "export fn run() => 3");
compare(["model.rx", "barrel.rx", "main.rx"]);
write("model.rx", "source privateCount := 0\nexport fn run() => 3\nexport fn unsafe() => 2");
const moved = compare(["model.rx"]);
assert.equal(moved.symbols.find(s => s.name === "run").trace.at(-1).line, 2);
console.log("✓ new private lines and unrelated exports refresh locations without invalidating callers");
{
  // CP-9b (eval/results/callback-followups-2026-12-18): a dependency past the analysis limit is refused in its importer
  // too — whose own reading of it would otherwise trust facts cut short — incrementally as cold, and the importer reads
  // it again once it is back under the limit.
  const chain = m => "export source count := 0\nexport action bump() { count := count + 1 }\n" + Array.from({ length: m }, (_, i) =>
    i === m - 1 ? `export fn h${i}(f: () => void) => f()` : `export fn h${i}(f: () => void) => h${i + 1}(f)`).join("\n") + "\n";
  const deep = path.join(dir, "deep.rx");
  const text = 'import { count, bump, h0 } from "./chain"\nexport default component App() {\n  effect (count) { if ($0 < 4) { h0(bump) } }\n  <p>{count}</p>\n}\n';
  const codes = () => {
    const a = analyze(deep, text), b = analyze(deep, text, undefined, {}, false);
    assert.deepEqual(a.diagnostics, b.diagnostics, "fresh and incremental diagnostics");
    return [...new Set(a.diagnostics.map(d => d.code))];
  };
  write("chain.rx", chain(128));
  assert.deepEqual(codes(), ["EFFECT_WRITES_OWN_SOURCE"]);
  write("chain.rx", chain(129));
  assert.deepEqual(codes(), ["ANALYSIS_TOO_DEEP"]);
  write("chain.rx", chain(128));
  assert.deepEqual(codes(), ["EFFECT_WRITES_OWN_SOURCE"]);
}
console.log("✓ a dependency past the analysis limit is refused in its importer, incrementally as cold");

{
  const main = path.join(dir, "client.rx");
  const overlays = files => Object.fromEntries(Object.entries(files).map(([k, v]) => [path.join(dir, k), v]));
  const compare = (text, files, want, changed) => {
    const a = analyze(main, text, undefined, overlays(files));
    const b = analyze(main, text, undefined, overlays(files), false);
    assert.deepEqual(a.diagnostics, b.diagnostics);
    assert.deepEqual(a.diagnostics.map(d => d.code), want);
    if (checks) assert.deepEqual(a.stats.checked.map(f => path.basename(f)), changed);
  };
  const all = ["core.rx", "outer.rx", "api.rx", "client.rx"];
  const paths = { "outer.rx": 'export { read as get } from "./private/core.rx"', "api.rx": 'export { get as query } from "./outer.rx"' };
  const pkg = { "node_modules/transport/package.json": '{"name":"transport","main":"index.js"}',
    "node_modules/transport/index.js": "export class Offline extends Error {}" };
  const files = { ...paths, ...pkg, "node_modules/@rx-types/transport/index.d.rx": "export error Offline\nexport pure fn fetch(id: number): Promise<number> rejects(Offline)",
    "private/core.rx": 'import { fetch } from "transport"\nexport fn read(n: number) => await fetch(n)' };
  const app = `import { query } from "./api.rx"
import { Offline as Down } from "transport"
export default component App() {
  x = query(1)
  loading fallback { <i>wait</i> } { errored fallback(e: Down) { <i>offline</i> } { <p>{x}</p> } }
}`;
  const nested = { ...files, ...Object.fromEntries(Object.entries(pkg).map(([p, s]) => ["private/" + p, s])) };
  compare(app, files, [], all);
  compare(app, nested, ["UNHANDLED_FAILURE"], all);
  compare(app, nested, ["UNHANDLED_FAILURE"], []);
  compare(app, files, [], all);
  console.log("✓ a new JS installation with an unchanged shared declaration invalidates the client through both renames");
  const model = n => ({ ...paths, "private/core.rx": `source count := 0
source other := 1
export action bump() { count := x => x + 1 }
export fn read() => ${n} * 2` });
  const effect = `import { query } from "./api.rx"
import { bump } from "./private/core.rx"
export default component App() {
  effect (query()) { if ($0 < 4) { bump() } }
  <p>ready</p>
}`;
  compare(effect, model("other"), [], all);
  compare(effect, model("count"), ["EFFECT_WRITES_OWN_SOURCE"], all);
  compare(effect, model("other"), [], all);
  compare(effect, model("other"), [], []);
  console.log("✓ a change of read dependency alone invalidates the client through both renames");
}

const event = expression => analysis(main, [
  "action save() {}",
  "export default component Page() {",
  "  <button onClick={" + expression + "} />",
  "}",
].join("\n"));
assert.equal(event("save()").fixes[0].text, "() => { save() }");
const branch = event("true ? save() : save");
assert.ok(branch.diagnostics.some(d => d.rule === "SC-4"));
assert.deepEqual(branch.fixes, []);
console.log("✓ a conditional handler reports the error without proposing a partial rewrite");

const usingLib = 'import { read } from "./lib.js"\nanswer = read()';
write("lib.js", "export function read() { return 1 }");
write("lib.d.rx", "export pure fn read(): number");
assert.deepEqual(analysis(main, usingLib).diagnostics, []);
write("lib.d.rx", "export fn read(): number");
assert.ok(analysis(main, usingLib).diagnostics.some(d => d.code === "IO_IN_REACTIVE"));
console.log("✓ changing a JS declaration updates an unchanged client");

const nested = 'import { get } from "./nested"\nx = get()';
fs.mkdirSync(path.join(dir, "nested"));
write("nested/index.rx", "export fn get() => 1");
assert.deepEqual(analysis(main, nested).diagnostics, []);
write("nested.rx", "export action get() {}");
assert.ok(analysis(main, nested).diagnostics.some(d => d.code === "ACTION_CALLED_IN_OWNED_SCOPE"));
fs.unlinkSync(path.join(dir, "nested.rx"));
assert.deepEqual(analysis(main, nested).diagnostics, []);
console.log("✓ creating and removing a higher-priority file invalidates resolution");

const pkg = 'import { get } from "kit"\nx = get()';
fs.mkdirSync(path.join(dir, "node_modules/kit"), { recursive: true });
const target = file => write("node_modules/kit/package.json", JSON.stringify({
  name: "kit", exports: { ".": { reactivescript: "./" + file } },
}));
write("node_modules/kit/get.rx", "export fn get() => 1");
write("node_modules/kit/action.rx", "export action get() {}");
target("get.rx");
assert.deepEqual(analysis(main, pkg).diagnostics, []);
target("action.rx");
const redirected = analysis(main, pkg);
assert.ok(redirected.diagnostics.some(d => d.code === "ACTION_CALLED_IN_OWNED_SCOPE"));
assert.ok(redirected.symbols.find(s => s.name === "get").trace.at(-1).file.endsWith("/kit/action.rx"));
console.log("✓ package exports redirect the checker and definition together");

const signature = [
  "// index.rx — signature (09-modules MO-3). rx-signature=15",
  "export action get",
  'origin ["get","./internal.rx#read",4]',
].join("\n");
const internal = blank => [
  "// internal.rx — signature (09-modules MO-3). rx-signature=15",
  "export action save",
  'origin ["save","./other.rx#save",1]',
  ...blank,
  "export action read",
].join("\n");
require("./install.js")(path.join(dir, "node_modules/kit"), { index: signature, internal: internal([]) });
const origin = () => analysis(main, pkg).symbols.find(s => s.name === "get").trace.map(t => [path.basename(t.file), t.line, t.name]);
assert.deepEqual(origin(), [["index.d.rx", 2, "get"], ["internal.d.rx", 4, "read"]]);
write("node_modules/kit/dist/internal.d.rx", internal([""]));
assert.equal(origin().at(-1)[1], 5);
console.log("✓ navigation follows installed signature origins and tracks line moves");

{
  const from = 'import type { Job } from "./job"';
  const src = '// 🌱\r\n' + from + '\r\nexport fn id(j: Job) => j.id';
  write("job.rx", 'import { get } from "kit"\nexport type Job = { id: number }');
  const read = () => analysis(main, src).diagnostics;
  assert.deepEqual(read(), []);
  const entry = "node_modules/kit/dist/index.d.rx";
  write(entry, signature.replace("rx-signature=15", "rx-signature=14"));
  const [error] = read();
  assert.equal(error.file, main);
  assert.equal(error.code, "STALE_PACKAGE");
  assert.equal(error.rule, "MO-9b");
  assert.deepEqual(error.range.start, { line: 2, column: 0 });
  assert.deepEqual(error.range.end, { line: 2, column: from.length });
  write(entry, signature);
  assert.deepEqual(read(), []);
  console.log("✓ a stale installation under a type import reports at the open file and clears on repair");
}

// Advice is an independent result. A cached importer must see both a
// change to its dependency's purity and the restoration of that contract.
const sequence = [
  'import { load } from "./sequence.js"',
  'export default component App() {',
  '  action run() {',
  '    try {',
  '      let a = await load("a")',
  '      let b = await load("b")',
  '    } catch {}',
  '  }',
  '  <button onClick={() => { run() }}>run</button>',
  '}',
].join("\n");
const checkAdvice = pure => {
  write("sequence.d.rx", `export ${pure ? "pure " : ""}fn load(key: string): Promise<string>`);
  const result = analysis(main, sequence);
  assert.deepEqual(result.diagnostics, []);
  assert.deepEqual(result.advice.map(d => [d.code, d.range.start.line]), pure ? [["ASYNC_WATERFALL", 6]] : []);
  assert.deepEqual(analyze(main, sequence).advice, result.advice);
  assert.deepEqual(analyze(main, sequence, undefined, {}, false).advice, result.advice);
};
checkAdvice(true);
checkAdvice(false);
checkAdvice(true);
assert.deepEqual(analysis(main, sequence.replace('load("b")', 'load(a)')).advice, []);
console.log("✓ advice survives cache hits and updates when a declaration or dependency changes");

write("log.d.rx", "export fn log(s: string): void");
const panel = [
  'import { log } from "./log.js"',
  'export component Panel(props: { user: { id: number; name: string } }) {',
  '  effect (props.user.id) {',
  '    let name = props.user["name"]',
  '    log(name)',
  '  }',
  '  <p>{props.user.name}</p>',
  '}',
].join("\n");
// EF-1b (2026-12-13): a read the effect does not name is an error, no longer advice
const snapshot = analysis(main, panel);
assert.deepEqual(snapshot.advice, []);
assert.deepEqual(snapshot.diagnostics.map(d => [d.code, d.range.start.line]), [["SNAPSHOT_IN_EFFECT", 4]]);
assert.match(JSON.stringify(snapshot.diagnostics), /props\.user\.name/);
assert.deepEqual(analysis(main, panel.replace("props.user.id", "props.user.name")).diagnostics, []);
assert.deepEqual(analysis(main, panel).diagnostics, snapshot.diagnostics);
console.log("✓ the snapshot check distinguishes sibling properties and clears on an input edit");

// Editing only a method in a named JS result changes the check for a
// consumer two modules away. Both its loader and the import stay unchanged.
write("loader.rx", 'import { open } from "./bridge.js"\nexport fn loadPanel() => open()');
write("panels.rx", 'export { loadPanel } from "./loader"');
const reader = 'import { loadPanel } from "./panels"\npanel = await loadPanel()\nresult = panel.run()';
for (const result of ["number", "void", "number"]) {
  write("bridge.d.rx", [
    "export interface Panel { run(): " + result + " }",
    "export type Response = Promise<Panel>",
    "export pure fn open(): Response",
  ].join("\n"));
  const expected = result === "void" ? ["IO_IN_REACTIVE"] : [];
  for (const report of [analysis(main, reader), analyze(main, reader), analyze(main, reader, undefined, {}, false)])
    assert.deepEqual(report.diagnostics.map(d => d.code), expected);
}
console.log("✓ named method edits invalidate an unchanged async wrapper and barrel consumer");

const nestedReader = reader.replace("panel.run()", "panel.next.next.run()");
for (const result of ["number", "void", "number"]) {
  write("bridge.d.rx", [
    "export interface Panel<T> { run: T; next?: Panel<T> }",
    "export type Response = Promise<Panel<() => " + result + ">>",
    "export pure fn open(): Response",
  ].join("\n"));
  const expected = result === "void" ? ["IO_IN_REACTIVE"] : [];
  for (const report of [analysis(main, nestedReader), analyze(main, nestedReader), analyze(main, nestedReader, undefined, {}, false)])
    assert.deepEqual(report.diagnostics.map(d => d.code), expected);
}
console.log("✓ recursive generic edits invalidate an unchanged async wrapper and barrel consumer");

// The exported helper keeps its name and parameters. Only the selected
// callback changes, so the cached signature must track bound arguments.
write("calls.rx", 'export { prepare } from "./prepare"');
const boundReader = [
  'import { prepare } from "./calls"',
  'source n := 0',
  'action save() { n := 1 }',
  'fn read() => 0',
  'ready = prepare(read, save)',
  'result = ready()',
].join("\n");
for (const selected of ["first", "second", "first"]) {
  write("prepare.rx", 'fn invoke(f) => f()\nexport fn prepare(first, second) => invoke.bind(null, ' + selected + ')');
  const expected = selected === "second" ? ["ACTION_CALLED_IN_OWNED_SCOPE"] : [];
  for (const report of [analysis(main, boundReader), analyze(main, boundReader), analyze(main, boundReader, undefined, {}, false)])
    assert.deepEqual(report.diagnostics.map(d => d.code), expected);
}
console.log("✓ editing a bound argument invalidates an unchanged barrel consumer");

// The closest package scope can redirect a bare self-import without any
// edit to the importing module. A blocked export must also hide JS overlays.
const scope = path.join(dir, "local");
fs.mkdirSync(path.join(scope, "rx-types"), { recursive: true });
const scopedMain = path.join(scope, "main.rx");
write("local/own.rx", "export fn get() => 1");
write("local/rx-types/kit.d.rx", "export pure fn get(): number");
const scopedManifest = (name, browser) => write("local/package.json", JSON.stringify({
  name, exports: { ".": { reactivescript: { browser, default: "./own.rx" } } },
}));
const { lookup } = require("../src/rxc");
target("action.rx");
for (const [name, browser, expected, resolved] of [
  ["app", "./own.rx", ["ACTION_CALLED_IN_OWNED_SCOPE"], "node_modules/kit/action.rx"],
  ["kit", "./own.rx", [], "local/own.rx"],
  ["kit", null, ["MODULE_NOT_FOUND"], undefined],
  ["kit", [null, "./own.rx"], [], "local/own.rx"],
  ["kit", "./absent.rx", ["MODULE_NOT_FOUND"], undefined],
  ["kit", "./own.rx", [], "local/own.rx"],
  ["app", "./own.rx", ["ACTION_CALLED_IN_OWNED_SCOPE"], "node_modules/kit/action.rx"],
]) {
  scopedManifest(name, browser);
  assert.deepEqual(analysis(scopedMain, pkg).diagnostics.map(d => d.code), expected);
  assert.equal(lookup(scopedMain, "kit") ?? undefined, resolved && path.join(dir, resolved));
}
console.log("✓ package scope changes and platform blocks update diagnostics and declaration lookup");

// A misspelled import depends on other public names for suggestions, even
// when none of its resolved bindings change.
const typoSource = 'import {\r\n  sav\r\n} from "./actions"\r\nexport default component App() { <button onClick={() => { sav() }} /> }';
const actionsPath = path.join(dir, "actions.rx");
const suggestion = exports => analyze(main, typoSource, undefined, { [actionsPath]: exports });
const oneAction = "export action save() {}";
const proposed = suggestion(oneAction);
assert.equal(proposed.fixes.length, 1);
const correction = proposed.fixes[0];
assert.equal(correction.text, "save as sav");
assert.equal(typoSource.slice(correction.start, correction.end), "sav");
assert.deepEqual(proposed.diagnostics[0].range.start, { line: 2, column: 2 });
const corrected = typoSource.slice(0, correction.start) + correction.text + typoSource.slice(correction.end);
assert.deepEqual(analyze(main, corrected, undefined, { [actionsPath]: oneAction }).diagnostics, []);
suggestion(oneAction);
const ambiguous = suggestion(oneAction + "\nexport action say() {}");
if (checks) assert.deepEqual(ambiguous.stats.checked, [actionsPath]);
assert.deepEqual(ambiguous.fixes, []);
assert.deepEqual(suggestion(oneAction).fixes, proposed.fixes);
assert.deepEqual(suggestion("export action unrelated() {}").fixes, []);
console.log("✓ import fixes follow current exports on cache hits and omit ambiguous matches");

const isolated = fs.mkdtempSync(path.join(require("node:os").tmpdir(), "rx-standalone-"));
try {
  const single = path.join(isolated, "main.rx");
  const src = 'answer = "🌱" + missing';
  const diagnostic = analysis(single, src).diagnostics[0];
  assert.equal(diagnostic.code, "UNBOUND");
  assert.equal(diagnostic.range.start.column, src.indexOf("missing"));
  assert.equal(Buffer.from(src).subarray(...diagnostic.range.offsets).toString(), "missing");
  assert(!fs.existsSync(path.join(isolated, "node_modules")));
  // A non-directory at the usual cache path simulates an unwritable dependency tree.
  fs.mkdirSync(path.join(isolated, "node_modules"));
  fs.writeFileSync(path.join(isolated, "node_modules/.reactivescript"), "occupied");
  assert.equal(analysis(single, src + " ").diagnostics[0].code, "UNBOUND");
  assert.equal(fs.readFileSync(path.join(isolated, "node_modules/.reactivescript"), "utf8"), "occupied");
} finally {
  fs.rmSync(isolated, { recursive: true, force: true });
}
console.log("✓ standalone files retain diagnostics with no writable project cache");
