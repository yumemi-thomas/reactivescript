// (2026-12-18: a copy of eval/results/package-fixes-2026-12-17/harness.mjs that writes here, rerun after the callback-followups change.)
// Gated re-run of eval/results/package-audit-2026-12-17 after the fixes. Same workspace layout as audit.mjs (six built
// ports, Tracker domain and UI rebuilt from source, fresh forwarding packages, only package.json and dist installed), but:
// every row has an expected verdict, Rust and the reference must agree, and any difference fails the run (exit 1). The
// audit's directory is never written: this one's JSON files are. Run from the repository root:
//   node eval/results/callback-followups-2026-12-18/package-fixes-rerun/harness.mjs
import fs from "node:fs";
import path from "node:path";
import { spawnSync } from "node:child_process";
import { loadModules } from "../../../../ref/src/modules.ts";
import { checkModules } from "../../../../ref/src/check.ts";
import { readDisk } from "../../../../ref/disk.ts";
const root = process.cwd(),
  bin = root + "/compiler/target/release/rxc",
  dir = import.meta.dirname,
  audit = path.join(dir, "../../package-audit-2026-12-17");
const w = fs.mkdtempSync(root + "/ports/.fixes-"),
  nm = w + "/node_modules/";
console.log(w);
const read = (f) => fs.readFileSync(f, "utf8"),
  write = (f, s) => {
    fs.mkdirSync(path.dirname(f), { recursive: true });
    fs.writeFileSync(f, s);
  };
const copy = (a, b) => fs.cpSync(a, b, { recursive: true });
const failures = [];
const expect = (what, got, want) => {
  if (JSON.stringify(got) !== JSON.stringify(want)) {
    failures.push({ what, got, want });
    console.log("✗", what, JSON.stringify(got), "want", JSON.stringify(want));
  }
};
function run(...args) {
  const r = spawnSync(bin, args, { encoding: "utf8", maxBuffer: 64 * 1024 * 1024, timeout: 60000 });
  if (r.error || (r.status && !r.stdout.startsWith("{"))) throw Error([r.error, r.stderr, r.stdout].join(" ").slice(0, 1500));
  return r.stdout;
}
const codes = (ds) => [...new Set(ds.map((d) => d.code))].sort().join(",") || "ok";
function checkBoth(file) {
  const rust = codes(JSON.parse(run("check", "--json", file)).diagnostics || []);
  let ref;
  try {
    ref = codes(checkModules(loadModules(file, readDisk), false).diags);
  } catch (e) {
    ref = /[Rr]ebuild/.test(String(e)) ? "STALE_PACKAGE" : String(e).slice(0, 110);
  }
  return rust === ref ? rust : rust + " /ref " + ref;
}
const ports = [
  ["kobalte", "Image, ImageFallback"],
  ["ui-sdk", "Accordion, AccordionItem, AccordionHeader"],
  ["formisch", "createForm, Form"],
  ["tanstack-solid-query", "useQueryClient, QueryClientProvider"],
  ["tanstack-solid-router", "useRouter, RouterContextProvider"],
  ["solid-primitives", "makeTimer", "timer"],
  ["tracker/packages/ui", "Pager"],
];
function install(src, name) {
  for (const f of ["package.json", "dist"]) {
    fs.rmSync(nm + name + "/" + f, { recursive: true, force: true });
    copy(src + "/" + f, nm + name + "/" + f);
  }
}
function build(name, src, code, dependencies = {}) {
  const d = w + "/build/" + name;
  if (src) {
    for (const f of ["package.json", "src"]) copy(src + "/" + f, d + "/" + f);
  } else {
    write(d + "/package.json", JSON.stringify({ name, type: "module", version: "1.0.0", files: ["dist"], dependencies, peerDependencies: { "@solidjs/web": "*" },
      exports: { ".": { reactivescript: "./dist/index.d.rx", types: "./dist/index.d.ts", browser: "./dist/browser/index.js", node: "./dist/server/index.js", default: "./dist/browser/index.js" } } }));
    write(d + "/src/index.rx", code);
  }
  run("build", "--lib", d);
  install(d, name);
  return d;
}
build("@tracker/domain", "ports/tracker/packages/domain");
let barrel = "",
  deps = {};
for (const p of ports) {
  let [port, names, sub] = p,
    src = root + "/ports/" + port,
    name = JSON.parse(read(src + "/package.json")).name;
  if (port.startsWith("tracker")) src = build(name, src);
  else install(src, name);
  p.source = path.relative(w, src + "/src/" + (sub || "index") + ".rx");
  p.pkg = name + (sub ? "/" + sub : "");
  barrel += "export { " + names + ' } from "' + p.pkg + '"\n';
  deps[name] = "*";
}
build("audit-one", null, barrel, deps);
build("audit-two", null, "export { " + ports.map((p) => p[1]).join(", ") + ' } from "audit-one"', { "audit-one": "*" });
const entry = w + "/main.rx",
  rows = [];
function probe(port, id, body, want, prefix = "") {
  const p = ports[port],
    results = {};
  for (const [key, from] of Object.entries({
    ...(p.extra ? { local: null } : {}),
    source: p.source,
    installed: p.pkg,
    one: p.extra ? "rx-one" : "audit-one",
    two: p.extra ? "rx-two" : "audit-two",
  })) {
    write(entry, (from ? "import { " + p[1] + ' } from "' + from + '"\n' : leaf + "\n") + prefix + "\nexport default component App() {\n" + body + "\n}");
    results[key] = checkBoth(entry);
  }
  rows.push({ port: p[0], id, body, prefix, want, results });
  expect(p[0] + " " + id, results, Object.fromEntries(Object.keys(results).map((k) => [k, want])));
}
// The 21 port programs: the verdicts the audit recorded, unchanged.
const before = JSON.parse(read(audit + "/matrix.json"));
const was = (id) => {
  const r = before.find((x) => x.id === id && x.port !== "custom").results;
  return r.source;
};
probe(0, "image-alone", "<ImageFallback/>", was("image-alone"));
probe(0, "image-nested", "<Image><ImageFallback/></Image>", was("image-nested"));
probe(1, "header-alone", "<AccordionHeader/>", was("header-alone"));
probe(1, "header-nested", '<Accordion><AccordionItem value="a"><AccordionHeader/></AccordionItem></Accordion>', was("header-nested"));
probe(2, "form-click", "<button onClick={() => { createForm({}) }}>go</button>", was("form-click"));
probe(2, "form-setup", "form = createForm({})\n<p/>", was("form-setup"));
for (const [i, f, P, attr] of [[3, "useQueryClient", "QueryClientProvider", "client"], [4, "useRouter", "RouterContextProvider", "router"]]) {
  for (const call of [f, "[CAP][0]", "({hook:CAP}).hook", "(true ? CAP : CAP)"].map((v) => v.replaceAll("CAP", f)))
    probe(i, "missing-" + call, "v = " + call + "()\n<p/>", was("missing-" + call));
  probe(i, "provided-" + f, "<" + P + " " + attr + "={{}}>" + (i === 4 ? "{view () { <Child/> }}" : "<Child/>") + "</" + P + ">", was("provided-" + f),
    "component Child() { v = " + f + "()\n<p/> }");
}
const timer = "makeTimer(() => {}, 5, () => 1)";
probe(5, "timer-click", "<button onClick={() => { " + timer + " }}>go</button>", was("timer-click"));
probe(5, "timer-setup", "off = " + timer + "\n<p/>", was("timer-setup"));
probe(5, "timer-effect", "effect () { " + timer + " }\n<p/>", was("timer-effect"));
for (const rej of [false, true])
  probe(6, "pager-" + rej, "action go(page: number) " + (rej ? "rejects(Error) " : "") + "{ }\n<Pager page={1} pages={2} onGo={go}/>", was("pager-" + rej));
// The custom leaf: the audit's, and nonretaining, unused, stored and nested controls.
const leafOf = (invoke = "f()") => `export source kept: (() => number)[] := []
export action register(read: () => number) { kept := [...kept, read] }
export action relay(send: (read: () => number) => void, read: () => number) { send(read) }
export action boxed(o: { read: () => number }) { register(o.read) }
export action pair(o: { send: (read: () => number) => void; read: () => number }) { o.send(o.read) }
export action via(send: (read: () => number) => void, o: { read: () => number }) { send(o.read) }
export action pack(o: { send: (read: () => number) => void }, read: () => number) { o.send(read) }
export fn pass<T>(v: T): T => v
export source count := 0
export action bump() { count := count + 1 }
export action invoke(f: () => void) { ${invoke} }
export action call(read: () => number) { let v = read() }
export action ignore(f: () => void) { }
export source saved: (() => void)[] := []
export action stash(f: () => void) { saved := [...saved, f] }
export action twice(f: () => void) { invoke(f) }
export action each(f: () => void) { [f].forEach(g => { g() }) }
export action field(o: { run: () => void }) { o.run() }
`;
const leaf = leafOf();
const names = "register, kept, relay, boxed, pair, via, pack, pass, count, bump, invoke, call, ignore, saved, stash, twice, each, field";
build("rx-leaf", null, leaf);
const barrels = () => {
  for (const [dep, name] of [["rx-leaf", "rx-one"], ["rx-one", "rx-two"]]) build(name, null, "export { " + names + ' } from "' + dep + '"', { [dep]: "*" });
};
barrels();
ports.push(Object.assign(["custom", names], { source: "./build/rx-leaf/src/index.rx", pkg: "rx-leaf", extra: true }));
const cases = [
  "register(F)", "relay(register,F)", "boxed({read:F})", "pair({send:register,read:F})", "via(register,{read:F})", "pack({send:register},F)",
  "pass(register)(F)", "pass(relay)(register,F)", "[register].forEach(f => { f(F) })", "let o = {send:register}; o.send(F)", "let r = () => register; r()(F)",
  "invoke(() => { register(F) })",
];
const region = (s) => 'source disposed := false\nsource show := true\nsource answer := 0\n<div>{if show { source n := 7\neffect () { return () => { disposed := true } }\n<button id="keep" onClick={() => { ' + s + ' }}>keep</button> }}<button id="close" onClick={() => { show := false }}>close</button><button id="read" onClick={() => { answer := kept[0]() }}>read</button><b>{answer}</b><i>{disposed ? "disposed" : "live"}</i></div>';
for (const [j, s] of cases.entries())
  for (const safe of [false, true]) probe(7, "retain-" + j + "-" + safe, region(s.replace("F", safe ? "() => 9" : "() => n")), safe ? "ok" : "REGION_ESCAPE");
for (const s of ["pack({send:call},() => n)", "pair({send:call,read:() => n})", "[call].forEach(f => { f(() => n) })", "[() => n].forEach(call)"])
  probe(7, "immediate " + s, region(s), "ok");
for (const s of ["[() => n].forEach(register)", "let fs = [register]; fs.forEach(f => { f(() => n) })", "let o = {send:register}; pack(o, () => n)"])
  probe(7, "retains " + s, region(s), "REGION_ESCAPE");
const loop = (call) => "effect (count) { if ($0 < 4) { " + call + " } }\n<p>{count}</p>";
for (const call of ["bump()", "invoke(bump)", "invoke(() => { bump() })", "let a=invoke; a(bump)", "pass(invoke)(bump)", "pass(bump)()", "[bump].forEach(f => { f() })",
  "let o = {run:bump}; o.run()", "twice(bump)", "each(bump)", "field({run: bump})"])
  probe(7, "feedback-" + call, loop(call), "EFFECT_WRITES_OWN_SOURCE");
for (const call of ["ignore(bump)", "stash(bump)", "invoke(() => {})", "field({run: () => {}})"]) probe(7, "no-feedback-" + call, loop(call), "ok");
write(dir + "/matrix.json", JSON.stringify(rows, null, 2) + "\n");
// The audit's isolated helper: only `invoke` moves out of the consumer.
const isolated = {};
for (const from of [null, "./build/rx-leaf/src/index.rx", "rx-leaf", "rx-one", "rx-two"]) {
  const decl = from ? 'import { invoke } from "' + from + '"' : "export action invoke(f: () => void) { f() }";
  write(entry, decl + `
export default component App() {
  source count := 0
  action bump() { count := count + 1 }
  effect (count) { if ($0 < 4) { invoke(bump) } }
  <p>{count}</p>
 }`);
  isolated[from ?? "local"] = {
    rust: JSON.parse(run("check", "--json", entry)).diagnostics.map((d) => d.code),
    reference: checkModules(loadModules(entry, readDisk), false).diags.map((d) => d.code),
  };
  expect("isolated " + (from ?? "local"), isolated[from ?? "local"], { rust: ["EFFECT_WRITES_OWN_SOURCE"], reference: ["EFFECT_WRITES_OWN_SOURCE"] });
}
write(dir + "/isolated.json", JSON.stringify(isolated, null, 2) + "\n");
// The dependency swap, both ways: only the leaf is rebuilt, then each barrel. An export the barrels do not use stays compatible.
const snap = () => ["index.d.rx", "index.d.ts", "index.rx.json", "browser/index.js"].map((p) => read(nm + "rx-leaf/dist/" + p));
const swapApp = 'import {count, bump, invoke} from "rx-two"\nexport default component App() { effect (count) { if ($0 < 4) { invoke(bump) } } <p>{count}</p> }';
const swap = {};
const step = (label) => { write(entry, swapApp); swap[label] = checkBoth(entry); };
const steps = (label, from, to, want) => {
  build("rx-leaf", null, from); barrels(); step(label + ": all built against the old leaf");
  const old = snap();
  build("rx-leaf", null, to);
  const now = snap();
  swap[label + ": same"] = { rx: old[0] === now[0], ts: old[1] === now[1], contract: old[2] === now[2], js: old[3] === now[3] };
  step(label + ": leaf rebuilt only");
  build("rx-one", null, "export { " + names + ' } from "rx-leaf"', { "rx-leaf": "*" }); step(label + ": rx-one rebuilt");
  build("rx-two", null, "export { " + names + ' } from "rx-one"', { "rx-one": "*" }); step(label + ": rx-two rebuilt");
  expect(label, [swap[label + ": same"].rx, swap[label + ": same"].contract, swap[label + ": leaf rebuilt only"], swap[label + ": rx-one rebuilt"], swap[label + ": rx-two rebuilt"]],
    [false, false, "STALE_PACKAGE", "STALE_PACKAGE", want]);
};
steps("ignoring to invoking", leafOf(""), leafOf("f()"), "EFFECT_WRITES_OWN_SOURCE");
steps("invoking to ignoring", leafOf("f()"), leafOf(""), "ok");
build("rx-leaf", null, leafOf("f()")); barrels(); step("unused: before");
build("rx-leaf", null, leafOf("f()") + "export action spare(f: () => void) { f() }\n"); step("unused: an export nothing re-exports added");
expect("unused export", [swap["unused: before"], swap["unused: an export nothing re-exports added"]], ["EFFECT_WRITES_OWN_SOURCE", "EFFECT_WRITES_OWN_SOURCE"]);
write(dir + "/swap.json", JSON.stringify(swap, null, 2) + "\n");
for (const file of ["runtime.mjs", "ports.mjs"]) {
  const result = spawnSync(process.execPath, [dir + "/" + file, w], { stdio: "inherit" });
  if (result.status !== 0) failures.push({ what: file, got: result.status, want: 0 });
}
write(dir + "/failures.json", JSON.stringify(failures, null, 2) + "\n");
if (failures.length) {
  console.log(failures.length, "failures; workspace kept at", w);
  process.exit(1);
}
fs.rmSync(w, { recursive: true, force: true });
console.log("✓ all", rows.length, "programs,", Object.keys(isolated).length, "isolated layouts, the swaps and the browser runs as expected");
