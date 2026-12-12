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
  for (const field of ["code", "mappings", "diagnostics", "symbols", "modules"])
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

write("node_modules/kit/index.d.rx", [
  "// index.rx — signature (09-modules MO-3).",
  "export action get",
  'origin ["get","./internal.rx#read",4]',
].join("\n"));
const internal = blank => [
  "// internal.rx — signature (09-modules MO-3).",
  "export action save",
  'origin ["save","./other.rx#save",1]',
  ...blank,
  "export action read",
].join("\n");
write("node_modules/kit/internal.d.rx", internal([]));
target("index.d.rx");
const origin = () => analysis(main, pkg).symbols.find(s => s.name === "get").trace.map(t => [path.basename(t.file), t.line, t.name]);
assert.deepEqual(origin(), [["index.d.rx", 2, "get"], ["internal.d.rx", 4, "read"]]);
write("node_modules/kit/internal.d.rx", internal([""]));
assert.equal(origin().at(-1)[1], 5);
console.log("✓ navigation follows installed signature origins and tracks line moves");
