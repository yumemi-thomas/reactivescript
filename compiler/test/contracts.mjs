// Exercise the installed graph with two independent re-exporting packages.
// Build sources live outside the consumer. Only package.json and dist travel.
import assert from "node:assert/strict";
import { cpSync, mkdirSync, mkdtempSync, realpathSync, rmSync, symlinkSync, writeFileSync, readFileSync } from "node:fs";
import { execFileSync, spawnSync } from "node:child_process";
import path from "node:path";
import { tmpdir } from "node:os";
import { fileURLToPath } from "node:url";
import { loadModules } from "../../ref/src/modules.ts";
import { checkModules } from "../../ref/src/check.ts";
import { readDisk } from "../../ref/disk.ts";

const repo = fileURLToPath(new URL("../../", import.meta.url)), rxc = path.join(repo, "compiler/target/release/rxc");
const ws = realpathSync(mkdtempSync(path.join(tmpdir(), "rx-contracts-")));
const entry = path.join(ws, "main.rx"), modules = path.join(ws, "node_modules");
const write = (file, data) => { mkdirSync(path.dirname(file), { recursive: true }); writeFileSync(file, data); };
const read = file => readFileSync(file, "utf8");
const leaf = "test-leaf", one = "test-one", two = "test-two";
function build(name, src, dep) {
  const dir = path.join(ws, "build", name), dest = path.join(modules, name);
  write(path.join(dir, "package.json"), JSON.stringify({ name, type: "module", version: "1.0.0", files: ["dist"],
    dependencies: Object.fromEntries([].concat(dep ?? []).map(n => [n, "*"])), peerDependencies: { "@solidjs/web": "*" },
    exports: { ".": { reactivescript: "./dist/index.d.rx", types: "./dist/index.d.ts", browser: "./dist/browser/index.js",
      node: "./dist/server/index.js", default: "./dist/browser/index.js" } } }));
  if (src) write(path.join(dir, "src/index.rx"), src);
  if (!dep) {
    write(path.join(dir, "src/raw.js"), "export const random = Math.random;");
    write(path.join(dir, "src/raw.d.ts"), "export declare function random(): number;");
    write(path.join(dir, "src/api.js"), "export const ask = async () => 1; export const clientAsk = ask;\nexport const allocate = () => () => {};\n");
    write(path.join(dir, "src/api.d.ts"), "export declare function ask(): Promise<number>; export declare const clientAsk: typeof ask;\nexport declare function allocate(): VoidFunction;\n");
    write(path.join(dir, "src/api.d.rx"), "export pure fn ask(): Promise<number>\nexport client pure fn clientAsk(): Promise<number>\nexport fn allocate(): cleanup VoidFunction instantiates\n");
  }
  execFileSync(rxc, ["build", "--lib", dir], { encoding: "utf8" });
  for (const file of ["package.json", "dist"]) cpSync(path.join(dir, file), path.join(dest, file), { recursive: true });
}
function check(src, want = [], spa = false) {
  write(entry, src);
  const r = spawnSync(rxc, ["check", "--json", ...(spa ? ["--spa"] : []), entry], { encoding: "utf8" });
  const ds = JSON.parse(r.stdout).diagnostics ?? [];
  assert.deepEqual([...new Set(ds.map(d => d.code))], want, JSON.stringify(ds));
  if (want.includes("STALE_PACKAGE")) {
    assert.match(ds[0].msg ?? ds[0].message, /[Rr]ebuild/);
    assert.throws(() => loadModules(entry, readDisk), /[Rr]ebuild/);
  } else {
    const ref = checkModules(loadModules(entry, readDisk), spa);
    assert.deepEqual([...new Set(ref.diags.map(d => d.code))], want, JSON.stringify(ref.diags));
  }
}
const source = retain => `import { ask, clientAsk, allocate } from "./api.js"
import pure { random } from "./raw.js"
export fn roll() => random()
export k = 3
export fn first() { x = await ask() -> 0
  x }
export fn later() { x = await ask()
  x }
export source count := 0
action bump() { count := count + 1 }
export action increment() { bump() }
export source callbacks: (() => number)[] := []
export action register(read: () => number) { ${retain ? "callbacks := [...callbacks, read]" : "let immediate = read()"} }
export action relay(send: (read: () => number) => void, read: () => number) { send(read) }
export action beginTimer() { return timer() }
export fn timer(): VoidFunction {
  stop = allocate()
  stop
}
export value = await ask()
export seeded = await ask() -> 0
export browserOnly = await clientAsk()
export painted = await clientAsk() -> 0
export component Panel() { errored fallback(e) { <p>error</p> } { <p>{value}</p> } }
`;
const barrel = dep => `export { roll, first, later, k, register, relay, value, seeded, browserOnly, painted, Panel, timer, beginTimer, count, increment } from "${dep}"\n`;
const program = `import { register, relay } from "test-two"
export default component App() {
  source open := true
  <div>{if open {
    source n := 7
    <button onClick={() => { let f = { x: relay }; f.x(register, () => n) }}>send</button>
  }}</div>
}`;
try {
  mkdirSync(modules);
  for (const name of ["@solidjs", "solid-js", "seroval", "seroval-plugins", "tsrs"])
    symlinkSync(path.join(repo, name === "tsrs" ? "ref" : "runtime", "node_modules", name), path.join(modules, name));
  build(leaf, source(false));
  build(one, barrel(leaf), leaf);
  build(two, barrel(one), one);
  check(program);
  assert(loadModules(entry, readDisk).packageTrust.some(t => t.includes("api.js")));
  const audit = file => JSON.parse(execFileSync(process.execPath, [path.join(repo, "tooling/rx-language-server/bin/audit.js"), "--json", file],
    { encoding: "utf8", env: { ...process.env, RXC: rxc } }));
  const installed = audit(entry);
  assert(installed.packageTrust.some(t => t.includes("api.js")));
  assert(installed.rows.some(r => r.code === "UNVERIFIED_ROW" && r.package === leaf));
  const allocation = audit(path.join(ws, "build", leaf, "src/api.d.rx")).rows.find(row => row.name === "allocate");
  assert(allocation.obligations.includes("cleanup"));
  assert.notEqual(allocation.status, "verified");
  assert(installed.packageTrust.some(t => t.includes("raw.js")));
  const cfg = { compilerOptions: { jsx: "preserve", jsxImportSource: "@solidjs/web", strict: true, target: "ES2022",
    module: "ESNext", moduleResolution: "Bundler", allowImportingTsExtensions: true, noEmit: true, skipLibCheck: true,
    allowJs: true, lib: ["ES2022", "DOM"], types: [] }, include: ["main.rx"] };
  write(path.join(ws, "tsconfig.json"), JSON.stringify(cfg));
  const run = (bin, args) => spawnSync(process.execPath, [path.join(repo, "tooling/rx-language-server/bin/" + bin + ".js"), ...args],
    { cwd: ws, encoding: "utf8", env: { ...process.env, RXC: rxc } });
  const strict = (src, trust, reason) => {
    write(entry, src);
    write(path.join(ws, "package.json"), JSON.stringify({ type: "module", reactivescript: { trust } }));
    for (const result of [run("audit", ["--strict", "main.rx"]), run("tsc", ["--rx-strict"])]) {
      const out = result.stdout + result.stderr;
      assert.equal(result.status, reason ? 1 : 0, out);
      if (reason) { assert.match(out, /UNVERIFIED_ROW/); assert.match(out, reason); }
    }
  };
  const use = origin => `import { roll } from "${origin}"\nexport default component App() { <p>{roll()}</p> }`;
  strict(use(two), [], /test-leaf/);
  strict(use(two), [two, "other"], /test-leaf/);
  strict(use(two), [leaf]);
  assert(audit(entry).rows.some(r => r.package === leaf && r.status === "accepted"));
  write(path.join(ws, "host.js"), "export const random = () => 3;");
  write(path.join(ws, "host.d.ts"), "export declare function random(): number;");
  const direct = 'import pure { random } from "./host.js"\n';
  const local = direct + 'export default component App() { <p>{random()}</p> }';
  strict(local, [leaf], /main\.rx:1/);
  write(path.join(ws, "lib.rx"), direct + 'export fn roll() => random()');
  strict(use("./lib.rx"), [leaf], /lib\.rx:1/);
  write(path.join(ws, "host.d.rx"), "export pure fn random(): number\n");
  const combined = 'import { random } from "./host.js"\n' + use(two).replace("{roll()}", "{roll() + random()}");
  strict(combined, [leaf], /random/);
  // A probe can refute purity, never prove it. Verify a callable io row instead.
  write(path.join(ws, "host.d.rx"), "export fn random(): number\n");
  write(path.join(ws, "host.probe.mjs"), "export const probes = { random: { args: () => [] } };");
  const proof = run("verify", ["--record", "host.d.rx"]);
  assert.equal(proof.status, 0, proof.stdout + proof.stderr);
  strict('import { random } from "./host.js"\n' + use(two).replace("<p>", "<p onClick={() => { let x = random() }}>"), [leaf]);
  const helper = path.join(modules, leaf, "dist/browser/api.js");
  const original = read(helper);
  write(helper, original.replace("async () => 1", "async () => 2"));
  check(program); // Private implementation patches leave the public contract unchanged.
  rmSync(helper);
  check(program, ["STALE_PACKAGE"]);
  write(helper, original);
  const metadata = path.join(modules, leaf, "dist/index.rx.json"), previous = read(metadata);
  const leafEntry = path.join(modules, leaf, "dist/browser/index.js");
  const code = read(leafEntry);
  write(leafEntry, code.replace(JSON.parse(previous).signature, "0".repeat(64)));
  check(program, ["STALE_PACKAGE"]);
  write(leafEntry, code);
  write(metadata, JSON.stringify({ ...JSON.parse(previous), abi: 1 }));
  check(program, ["STALE_PACKAGE"]);
  write(metadata, previous);
  build(leaf, source(true));
  check(program, ["STALE_PACKAGE"]);
  build(one, barrel(leaf), leaf);
  check(program, ["STALE_PACKAGE"]);
  build(two, barrel(one), one);
  for (const call of ["f.x", "[relay][0]", "(open ? relay : relay)"]) {
    check(program.replace("f.x", call), ["REGION_ESCAPE"]);
    check(program.replace("f.x", call).replace("() => n", "() => 7"));
  }
  const show = (name, body) => `import { ${name} } from "test-two"
export default component App() { errored fallback(e) { <p>error</p> } { ${body} } }`;
  for (const [name, body] of [["value", "<p>{value}</p>"], ["Panel", "<Panel />"]]) {
    check(show(name, body));
    check(show(name, body), ["ASYNC_OUTSIDE_LOADING_BOUNDARY"], true);
    check(show(name, "loading fallback { <p>wait</p> } { " + body + " }"), [], true);
  }
  check('import { k } from "test-two"\nexport default component App() { source z := k\n <p>{z}</p> }');
  for (const name of ["first", "later"]) {
    check(`import { ${name} } from "test-two"
export default component App() {
  x = ${name}()
  errored fallback(e) { <p>error</p> } { <p>{x}</p> }
}`, name === "first" ? [] : ["ASYNC_OUTSIDE_LOADING_BOUNDARY"], true);
  }
  check(show("seeded", "<p>{seeded}</p>"), [], true);
  check(show("browserOnly", "<p>{browserOnly}</p>"), ["CLIENT_QUESTION_UNHELD"]);
  check(show("browserOnly", "<p>{browserOnly}</p>"), ["ASYNC_OUTSIDE_LOADING_BOUNDARY"], true);
  check(show("painted", "<p>{painted}</p>"));
  check(show("painted", "<p>{painted}</p>"), [], true);
  const setup = body => `import { timer, beginTimer } from "test-two"
export default component App() {
  ${body}
  <p>timer</p>
}`;
  check('import { count as n, increment } from "test-two"\nexport default component App() { effect (n) { [increment][0]() } <p>{n}</p> }', ["EFFECT_WRITES_OWN_SOURCE"]);
  check(setup("effect () { let box = { stop: timer() } }"));
  check(setup("poll = timer()"));
  check(setup("effect () { let stop = timer(); return stop }"));
  check(setup("effect () { let stop = timer(); let copy = stop }"));
  check(setup("action drop() { timer() }"), ["DISPOSER_DROPPED"]);
  check(setup("effect () { return beginTimer() }"), ["AWAIT_IN_EFFECT"]);
  check(setup("effect () { let stop = beginTimer(); return stop }"), ["AWAIT_IN_EFFECT"]);
  // What a dependent was built against is the rows it uses, not the whole signature.
  const steady = setup("poll = timer()"), reason = re => assert.match(JSON.parse(spawnSync(rxc, ["check", "--json", entry], { encoding: "utf8" }).stdout).diagnostics[0].message, re);
  build(leaf, "// moved\n\n" + source(true) + "export fn extra(count: number) => count\nexport source added := 0\nexport type Added = { a: number }\n");
  check(steady);                                                                          // new exports, and rows that only moved
  build(leaf, source(true).replace("export fn later()", "export fn renamed(n: number) => n\nexport fn later()"));
  check(steady);                                                                          // …and gone again
  build(leaf, source(true).replace("x = await ask() -> 0", "x = await ask()"));
  check(steady, ["STALE_PACKAGE"]);                                                       // a used row changed, though the app names another
  reason(/its contract changed for `first`/);
  build(leaf, source(true).replace("export k = 3", "export j = 3"));
  check(steady, ["STALE_PACKAGE"]);
  reason(/it no longer exports `k`/);
  build(leaf, source(false));                                                             // `register` keeps nothing now: both barrels follow it
  check(steady, ["STALE_PACKAGE"]);
  build(one, barrel(leaf), leaf);
  check(steady, ["STALE_PACKAGE"]);
  reason(/test-one: its contract changed for `register`/);
  build(two, barrel(one), one);
  check(steady);
  // eval/results/package-audit-2026-12-17: what an action calls of its arguments before its call ends (`invokes`) and what
  // it hands a part of an argument (`relays`) are part of its row, through two installed barrels. A dependency that starts
  // calling its callback makes the barrels built against it stale; a change to an export nothing re-exports does not.
  const cleaf = "test-cleaf", cone = "test-cone", ctwo = "test-ctwo";
  const helpers = (o = {}) => `export source count := 0
export action bump() { count := count + 1 }
export action invoke(f: () => void) { ${o.invoke ? "f()" : ""} }
export action spare(f: () => void) { ${o.spare ? "f()" : ""} }
export fn apply(f: () => void): number => ${o.invoke ? "[f].map(g => g()).length" : "[f].length"}
export source kept: (() => number)[] := []
export action register(read: () => number) { kept := [...kept, read] }
export action pack(o: { send: (read: () => number) => void }, read: () => number) { o.send(read) }
export action pair(o: { send: (read: () => number) => void; read: () => number }) { o.send(o.read) }
`;
  const reexported = "count, bump, invoke, apply, register, kept, pack, pair";
  const cAll = o => { build(cleaf, helpers(o)); build(cone, `export { ${reexported} } from "${cleaf}"\n`, cleaf); build(ctwo, `export { ${reexported} } from "${cone}"\n`, cone); };
  const loopApp = `import { count, bump, invoke } from "${ctwo}"\nexport default component App() { effect (count) { if ($0 < 4) { invoke(bump) } }\n <p>{count}</p> }`;
  const isolatedApp = `import { invoke } from "${ctwo}"\nexport default component App() {\n source count := 0\n action bump() { count := count + 1 }\n effect (count) { if ($0 < 4) { invoke(bump) } }\n <p>{count}</p> }`;
  const fnApp = `import { count, bump, apply } from "${ctwo}"\nexport default component App() { effect (count) { if ($0 < 4) { let k = apply(bump) } }\n <p>{count}</p> }`;
  const keepApp = (call, read) => `import { register, pack, pair, kept } from "${ctwo}"
export default component App() {
  source show := true
  <div>{if show { source n := 7
    <button onClick={() => { ${call.replace("F", read)} }}>keep</button> }}<p>{kept.length}</p></div>
}`;
  const leafSig = () => read(path.join(modules, cleaf, "dist/index.d.rx"));
  cAll({});
  check(loopApp);                                                                       // it ignores its callback: nothing loops
  check(isolatedApp);
  check(fnApp);
  const ignoring = leafSig();
  // the field called, and a parameter handed to a parameter's function, taken as called with all it answers (`"**"`)
  // The same argument paths have to reach the caller's check of the
  // callback (`runs`) and of what it retains (`relays`).
  const part = (i, ...path) => ({ args: [[0, i, path]] });
  const runRow = (target, ...args) => `value(${JSON.stringify({ runs: [[target, args, "sync"]] })})`;
  const actionRow = (sig, expected) => assert.ok(sig.split("\n").some(l => l.replace(/ state\(.*\)$/, "") === "export action " + expected), expected);   // where it stands in the module's state is checked elsewhere
  actionRow(ignoring, `pack(o, read) ${runRow(part(0, "send"), part(1))} relays([[0,0,1,["send"]]]) invokes([[0,["send"]],[1,["**"]]])`);
  actionRow(ignoring, `pair(o) ${runRow(part(0, "send"), part(0, "read"))} relays([[0,0,[0,["read"]],["send"]]]) invokes([[0,["read","**"]],[0,["send"]]])`);
  for (const call of ["pack({send:register},F)", "pair({send:register,read:F})"]) {
    check(keepApp(call, "() => n"), ["REGION_ESCAPE"]);
    check(keepApp(call, "() => 9"));
  }
  build(cleaf, helpers({ invoke: true }));
  assert.notEqual(leafSig(), ignoring);
  actionRow(leafSig(), "invoke(f) invokes([0]) lists([0])");
  assert.match(leafSig(), /^export pure fn apply\(f: \(\) => void\): fixed .* invokes\(\[0\]\)$/m);   // an fn's row carries it too
  check(loopApp, ["STALE_PACKAGE"]);
  reason(/its contract changed for `(?:apply|invoke)`/);
  build(cone, `export { ${reexported} } from "${cleaf}"\n`, cleaf);
  check(loopApp, ["STALE_PACKAGE"]);
  reason(/test-cone: its contract changed for `(?:apply|invoke)`/);
  build(ctwo, `export { ${reexported} } from "${cone}"\n`, cone);
  check(loopApp, ["EFFECT_WRITES_OWN_SOURCE"]);
  check(isolatedApp, ["EFFECT_WRITES_OWN_SOURCE"]);
  check(fnApp, ["EFFECT_WRITES_OWN_SOURCE"]);
  build(cleaf, helpers({ invoke: true, spare: true }));                                 // an export the barrels do not re-export
  check(loopApp, ["EFFECT_WRITES_OWN_SOURCE"]);
  // An older signature is silent on what its actions call: it is refused, not read as calling nothing.
  const leafFile = path.join(modules, cleaf, "dist/index.d.rx"), current = read(leafFile);
  write(leafFile, current.replace(/ rx-signature=\d+$/m, " rx-signature=4").replace(/ invokes\(\[[^\]]*\]\)/g, ""));
  check(loopApp, ["STALE_PACKAGE"]);
  write(leafFile, current);
  check(loopApp, ["EFFECT_WRITES_OWN_SOURCE"]);
  // eval/results/callback-bounds-2026-12-18: callbacks past the old analysis limits (12 nested closures, 12 levels of fields,
  // a chain of 70 actions, an exported closure), through two installed barrels. Each was accepted before; the capture-free
  // controls stay accepted. An exported closure's `invokes` is in its value row (version 6): one that starts calling its
  // callback makes the barrels stale, and a version 5 signature, silent on it, is refused.
  const dleaf = "test-dleaf", done = "test-done", dtwo = "test-dtwo";
  const nested = (n, inner) => { let s = inner; for (let i = 0; i < n; i++) s = `apply(() => ${s})`; return s; };
  const path12 = Array.from({ length: 12 }, (_, i) => "k" + i), rec12 = v => path12.reduceRight((s, k) => `{${k}: ${s}}`, v);
  const deepLeaf = (o = {}) => `export source count := 0
export action bump() { count := count + 1 }
export source kept: (() => number)[] := []
export action register(read: () => number) { kept := [...kept, read] }
export fn apply(f: () => void) => f()
export run = (f: () => void) => ${o.run ? "f()" : "0"}
export fn nest(f: () => void) => ${nested(12, "f()")}
export action reach(o: any) { o.${path12.join(".")}() }
export action pack(o: any, read: () => number) { o.${path12.join(".")}(read) }
${Array.from({ length: 70 }, (_, i) => `export action q${i}(f: () => void) { ${i === 69 ? "f()" : `q${i + 1}(f)`} }`).join("\n")}
`;
  const dNames = "count, bump, kept, register, apply, run, nest, reach, pack, q0";
  const dAll = o => { build(dleaf, deepLeaf(o)); build(done, `export { ${dNames} } from "${dleaf}"\n`, dleaf); build(dtwo, `export { ${dNames} } from "${done}"\n`, done); };
  const dLoop = s => `import { ${dNames} } from "${dtwo}"\nexport default component App() { effect (count) { if ($0 < 4) { ${s} } }\n <p>{count}</p> }`;
  const dKeep = read => `import { ${dNames} } from "${dtwo}"
export default component App() {
  source show := true
  <div>{if show { source n := 7
    <button onClick={() => { pack(${rec12("register")}, ${read}) }}>keep</button> }}<p>{kept.length}</p></div>
}`;
  dAll({});
  const dSig = () => read(path.join(modules, dleaf, "dist/index.d.rx"));
  assert.match(dSig(), /^export pure fn nest\(f: \(\) => void\): fixed .* invokes\(\[0\]\)( |$)/m);
  actionRow(dSig(), "q0(f) invokes([0]) lists([0])");
  assert.doesNotMatch(dSig(), /^export run: .*"invokes"/m);
  for (const s of [nested(12, "apply(bump)"), "nest(bump)", "q0(bump)", `reach(${rec12("bump")})`]) check(dLoop(s), ["EFFECT_WRITES_OWN_SOURCE"]);
  for (const s of [nested(12, "apply(() => 0)"), "run(bump)", `reach(${rec12("() => 0")})`]) check(dLoop(s));
  check(dKeep("() => n"), ["REGION_ESCAPE"]);
  check(dKeep("() => 9"));
  build(dleaf, deepLeaf({ run: true }));
  assert.match(dSig(), /^export run: .*"invokes":\[0\]/m);
  check(dLoop("run(bump)"), ["STALE_PACKAGE"]);
  build(done, `export { ${dNames} } from "${dleaf}"\n`, dleaf);
  check(dLoop("run(bump)"), ["STALE_PACKAGE"]);
  build(dtwo, `export { ${dNames} } from "${done}"\n`, done);
  check(dLoop("run(bump)"), ["EFFECT_WRITES_OWN_SOURCE"]);
  const dFile = path.join(modules, dleaf, "dist/index.d.rx"), dNow = read(dFile);
  write(dFile, dNow.replace(/ rx-signature=\d+$/m, " rx-signature=5"));
  check(dLoop("run(bump)"), ["STALE_PACKAGE"]);
  write(dFile, dNow);
  check(dLoop("run(bump)"), ["EFFECT_WRITES_OWN_SOURCE"]);
  console.log("✓ callbacks past the old analysis limits (12 closures, 12 fields, 70 actions, an exported closure) are refused through two barrels; a version 5 leaf is stale");
  // eval/results/callback-followups-2026-12-18: a function an export answers, called (`defer(bump)()`), and the field of a
  // record argument an action calls (`invokes([[0,["k"]]])`) or hands a closure (`relays([[0,0,1,["k"]]])`), through two
  // installed barrels. Only the field called counts: a writer or keeper in another field is accepted. A leaf whose action
  // starts calling another field, or whose answer stops calling its argument, makes the barrels stale; a version 6 leaf,
  // which says the whole parameter is called, is refused.
  const fleaf = "test-fleaf", fone = "test-fone", ftwo = "test-ftwo";
  const fieldLeaf = (o = {}) => `export source count := 0
export action bump() { count := count + 1 }
export source kept: (() => number)[] := []
export action register(read: () => number) { kept := [...kept, read] }
export fn defer(f: () => void) => () => ${o.ignore ? "0" : "f()"}
export action reach(o: any) { o.${o.field ?? "k"}() }
export action relay(o: any, read: () => number) { o.${o.field ?? "k"}(read) }
`;
  const fNames = "count, bump, kept, register, defer, reach, relay";
  const fBarrels = () => { build(fone, `export { ${fNames} } from "${fleaf}"\n`, fleaf); build(ftwo, `export { ${fNames} } from "${fone}"\n`, fone); };
  const fLoop = s => `import { ${fNames} } from "${ftwo}"\nexport default component App() { effect (count) { if ($0 < 4) { ${s} } }\n <p>{count}</p> }`;
  const fKeep = call => `import { ${fNames} } from "${ftwo}"
export default component App() {
  source show := true
  <div>{if show { source n := 7
    <button onClick={() => { ${call} }}>keep</button> }}<p>{kept.length}</p></div>
}`;
  const fSig = () => read(path.join(modules, fleaf, "dist/index.d.rx"));
  build(fleaf, fieldLeaf());
  fBarrels();
  assert.match(fSig(), /^export action reach\(o\) invokes\(\[\[0,\["k"\]\]\]\)$/m);
  actionRow(fSig(), `relay(o, read) ${runRow(part(0, "k"), part(1))} relays([[0,0,1,["k"]]]) invokes([[0,["k"]],[1,["**"]]])`);
  check(fLoop("defer(bump)()"), ["EFFECT_WRITES_OWN_SOURCE"]);
  check(fLoop("let d = defer(bump); d()"), ["EFFECT_WRITES_OWN_SOURCE"]);
  check(fLoop("defer(bump)"), ["EFFECT_WRITES_OWN_SOURCE"]);
  check(fLoop("let discarded = defer(bump)"));
  check(fLoop("reach({ k: bump, j: () => 0 })"), ["EFFECT_WRITES_OWN_SOURCE"]);
  check(fLoop("reach({ k: () => 0, j: bump })"));
  check(fKeep("relay({ k: register, j: () => 0 }, () => n)"), ["REGION_ESCAPE"]);
  check(fKeep("relay({ k: () => 0, j: register }, () => n)"));
  const fBefore = fSig();
  build(fleaf, fieldLeaf({ field: "j" }));                                                // it calls the other field now
  assert.notEqual(fSig(), fBefore);
  check(fLoop("reach({ k: () => 0, j: bump })"), ["STALE_PACKAGE"]);
  build(fone, `export { ${fNames} } from "${fleaf}"\n`, fleaf);
  check(fLoop("reach({ k: () => 0, j: bump })"), ["STALE_PACKAGE"]);
  build(ftwo, `export { ${fNames} } from "${fone}"\n`, fone);
  check(fLoop("reach({ k: () => 0, j: bump })"), ["EFFECT_WRITES_OWN_SOURCE"]);
  check(fLoop("reach({ k: bump, j: () => 0 })"));
  check(fKeep("relay({ k: () => 0, j: register }, () => n)"), ["REGION_ESCAPE"]);
  check(fKeep("relay({ k: register, j: () => 0 }, () => n)"));
  build(fleaf, fieldLeaf({ field: "j", ignore: true }));                                  // its answer ignores its argument now
  check(fLoop("defer(bump)()"), ["STALE_PACKAGE"]);
  fBarrels();
  check(fLoop("defer(bump)()"));
  build(fleaf, fieldLeaf());
  fBarrels();
  check(fLoop("defer(bump)()"), ["EFFECT_WRITES_OWN_SOURCE"]);
  const fFile = path.join(modules, fleaf, "dist/index.d.rx"), fNow = read(fFile);
  write(fFile, fNow.replace(/ rx-signature=\d+$/m, " rx-signature=6").replace(/invokes\(\[\[0,\["k"\]\]\]\)/, "invokes([0])"));
  check(fLoop("reach({ k: () => 0, j: bump })"), ["STALE_PACKAGE"]);
  write(fFile, fNow);
  check(fLoop("reach({ k: () => 0, j: bump })"));
  console.log("✓ a returned function called, and the field of a record argument called or handed a closure, through two barrels; a field or answer swap is stale; a version 6 leaf is refused");
  // eval/results/callback-followups-2-2026-12-18 (version 8): what an action answers from part of its parameter (`return
  // o.k`), what an exported source may hold (a parameter of an exported action typed `any` written there is opaque; a record
  // written with a writer), each followed through two installed barrels. A leaf whose action answers another field, whose
  // source is given data only, or whose record no longer holds the writer makes the barrels stale until rebuilt; a version 7
  // leaf, silent on both, is refused.
  const hleaf = "test-hleaf", hone = "test-hone", htwo = "test-htwo";
  const heldLeaf = (o = {}) => `export source count := 0
export action bump() { count := count + 1 }
export source kept: (() => number)[] := []
export action register(read: () => number) { kept := [...kept, read] }
export action invoke(f: () => number) { f() }
export action pick(o: any) { return o.${o.field ?? "k"} }
export action keeper(o: any) { return o.reg }
export source f: () => unknown := () => 0
export action install(h: ${o.data ? "number" : "any"}) { f := () => ${o.data ? "() => h" : "h"} }
export source r: { k: () => unknown } := { k: () => 0 }
export action swap() { r := { k: ${o.writer === false ? "() => 1" : "bump"} } }
`;
  const hNames = "count, bump, kept, register, invoke, pick, keeper, f, install, r, swap";
  const hBarrels = () => { build(hone, `export { ${hNames} } from "${hleaf}"\n`, hleaf); build(htwo, `export { ${hNames} } from "${hone}"\n`, hone); };
  const hFx = (inputs, s) => `import { ${hNames} } from "${htwo}"\nexport default component App() { effect (${inputs}) { if ($0 < 4) { ${s} } }\n <p>{count}</p> }`;
  const hKeep = call => `import { ${hNames} } from "${htwo}"
export default component App() {
  source show := true
  <div>{if show { source n := 7
    <button onClick={() => { ${call} }}>keep</button> }}<p>{kept.length}</p></div>
}`;
  const hSig = () => read(path.join(modules, hleaf, "dist/index.d.rx"));
  build(hleaf, heldLeaf());
  hBarrels();
  actionRow(hSig(), 'pick(o) value({"any":true,"args":[[0,0,["k"]]]}) lists([0])');
  assert.match(hSig(), /^export source f := … value\(\{"opaque":true\}\)$/m);
  check(hFx("count", "pick({ k: bump, j: () => 0 })()"), ["EFFECT_WRITES_OWN_SOURCE"]);
  check(hFx("count", "let c = pick({ k: bump }); c()"), ["EFFECT_WRITES_OWN_SOURCE"]);
  check(hFx("count", "pick({ k: () => 0, j: bump })()"));
  check(hFx("count", "pick({ k: bump })"), ["EFFECT_WRITES_OWN_SOURCE"]);
  check(hFx("count", "let discarded = pick({ k: bump })"));
  check(hFx("count, f", "$1()"), ["EFFECT_WRITES_OWN_SOURCE"]);
  check(hFx("count, r", "$1.k()"), ["EFFECT_WRITES_OWN_SOURCE"]);
  check(hKeep("keeper({ reg: register, j: invoke })(() => n)"), ["REGION_ESCAPE"]);
  check(hKeep("keeper({ reg: invoke, j: register })(() => n)"));
  const hBefore = hSig();
  build(hleaf, heldLeaf({ field: "j", data: true, writer: false }));                    // another field answered, data given, no writer held
  assert.notEqual(hSig(), hBefore);
  check(hFx("count", "pick({ k: () => 0, j: bump })()"), ["STALE_PACKAGE"]);
  build(hone, `export { ${hNames} } from "${hleaf}"\n`, hleaf);
  check(hFx("count, f", "$1()"), ["STALE_PACKAGE"]);
  build(htwo, `export { ${hNames} } from "${hone}"\n`, hone);
  check(hFx("count", "pick({ k: () => 0, j: bump })()"), ["EFFECT_WRITES_OWN_SOURCE"]);
  check(hFx("count", "pick({ k: bump, j: () => 0 })()"));
  check(hFx("count, f", "$1()"));
  check(hFx("count, r", "$1.k()"));
  build(hleaf, heldLeaf());
  hBarrels();
  const hFile = path.join(modules, hleaf, "dist/index.d.rx"), hNow = read(hFile);
  write(hFile, hNow.replace(/ rx-signature=\d+$/m, " rx-signature=7").replace(/^(export action pick\(o\)) value\(.*\)$/m, "$1").replace(/^(export source [fr] := …) value\(.*\)$/gm, "$1"));
  check(hFx("count", "pick({ k: bump })()"), ["STALE_PACKAGE"]);
  write(hFile, hNow);
  check(hFx("count", "pick({ k: bump })()"), ["EFFECT_WRITES_OWN_SOURCE"]);
  console.log("✓ an action's answer from part of its parameter, and what an exported source may hold, through two barrels; a swap is stale; a version 7 leaf is refused");
  // eval/results/callback-followups-3-2026-12-18 (version 9): whether an exported type is data (`views({"data":true})`), and
  // which parameters a fn declares as data (`data([…])`), through two installed barrels. A parameter typed by an imported
  // function type keeps what it is given (C-3); one typed by an imported data type does not. A fn's answer from its data
  // parameter is data where it is given an opaque value (packages/edits' shape). A leaf whose type becomes a function, or
  // whose parameter loses its data type, makes the barrels stale until rebuilt; a version 8 leaf, silent on both, is refused.
  // A value of a type parameter is `checked` opacity (TypeScript checks it where it is given), printed in the row.
  const yleaf = "test-yleaf", yone = "test-yone", ytwo = "test-ytwo";
  const yLeaf = (o = {}) => `export source count := 0
export action bump() { count := count + 1 }
export type H = ${o.fn ? "() => void" : "{ id: string }"}
export type Key = ${o.fn ? "() => void" : "string"}
export type Item = { id: string }
export type Change = { keep: boolean; items: Item[] }
export fn pick(items: Item[], change${o.untyped ? "" : ": Change"}): Item[] => change.keep ? items : change.items
export fn holder<T>() {
  source kept: { op: T }[] := []
  action run(op: T) { kept := ks => [...ks, { op }] }
  { run, kept }
}
`;
  const yValues = "count, bump, pick, holder", yTypes = "H, Key, Item, Change";
  const yBarrel = from => `export { ${yValues} } from "${from}"\nexport type { ${yTypes} } from "${from}"\n`;
  const yBarrels = () => { build(yone, yBarrel(yleaf), yleaf); build(ytwo, yBarrel(yone), yone); };
  // (2026-12-21) a scalar keeps no function; a record type may be given a wider value that holds one, so it is followed
  const yInstall = `import { count, bump } from "${ytwo}"
import type { Key } from "${ytwo}"
source f := () => 0
export action install(h: Key) { f := () => h }
export default component App() { effect (count, f) { if ($0 < 4) { $1() } }
 <button onClick={() => { install(bump) }}>{count}</button> }`;
  const ySearch = `import { count, pick, holder } from "${ytwo}"
export default component App() {
  h = holder()
  cur = pick([], h.kept[0].op)
  <div>{if count > 0 { source sel := ""
    found = cur.find(i => i.id == sel)
    <button onClick={() => { sel := "a" }}>{found?.id}</button> }}</div>
}`;
  const ySig = name => read(path.join(modules, name, "dist/index.d.rx"));
  build(yleaf, yLeaf());
  yBarrels();
  assert.match(ySig(yleaf), /^export type H views\(\{.*"data":\["id"\]\}\)$/m);
  assert.match(ySig(yleaf), /^export pure fn pick\(items: Item\[\], change: Change\): fixed .* data\(\[0,1\]\)/m);
  assert.match(ySig(ytwo), /^export pure fn pick\(.* data\(\[0,1\]\)/m);
  assert.match(ySig(ytwo), /^export pure fn holder<T>\(\) .*\["op",\{"opaque":true,"checked":true/m);    // a value of T: checked where given
  check(yInstall);
  check(ySearch);
  build(yleaf, yLeaf({ fn: true, untyped: true }));                                    // the type a function, the parameter untyped
  assert.doesNotMatch(ySig(yleaf), /^export type H views\(\{.*"data":\["id"\]\}\)$/m);
  assert.match(ySig(yleaf), /^export pure fn pick\(items: Item\[\], change\): fixed .* data\(\[0\]\)/m);
  check(yInstall, ["STALE_PACKAGE"]);
  build(yone, yBarrel(yleaf), yleaf);
  check(ySearch, ["STALE_PACKAGE"]);
  build(ytwo, yBarrel(yone), yone);
  check(yInstall, ["EFFECT_WRITES_OWN_SOURCE"]);
  check(ySearch, ["REGION_ESCAPE"]);
  build(yleaf, yLeaf());
  yBarrels();
  check(yInstall);
  check(ySearch);
  const yFile = path.join(modules, yleaf, "dist/index.d.rx"), yNow = read(yFile);
  write(yFile, yNow.replace(/ rx-signature=\d+$/m, " rx-signature=8").replace(/,"data":\[[^\]]*\]\}/g, "}").replace(/ data\(\[[0-9,]*\]\)/g, ""));
  check(ySearch, ["STALE_PACKAGE"]);
  write(yFile, yNow);
  check(ySearch);
  console.log("✓ whether an exported type is data, and the parameters a fn declares as data, through two barrels; a swap is stale; a version 8 leaf is refused");
  // eval/results/callback-simplify-2026-12-19 (version 10), through two installed barrels. (1) What is given to a callee not
  // known there is run by the body that gives it, with all it answers: `hofW(o) { o(bump) }` writes `count` whatever `o` is,
  // `fwd(o, f) { o(f)() }` calls `f` and its answers. (2) Each call of a factory makes its own sources: the parts of an
  // instance say which they read (`reads`) and write, so an effect over `m.c` may not call `m.b` and may call `m2.b`.
  // (3) A callable that runs what a source was given writes any source (`writes(["*"])`), which the reader takes back. A
  // leaf whose rows change makes the barrels stale until rebuilt; a version 9 leaf, silent on all three, is refused.
  const pleaf = "test-pleaf", pone = "test-pone", ptwo = "test-ptwo";
  const pLeaf = (o = {}) => `export source count := 0
export source other := 0
export action bump() { count := count + 1 }
export action poke() { other := other + 1 }
export action ignore(f: () => void) { }
export action invoke(f: () => void) { f() }
export action hofW(o: any) { o(${o.other ? "poke" : "bump"}) }
export action fwd(o: any, f: any) { ${o.other ? "" : "o(f)()"} }
source listeners: (() => void)[] := []
export action listen(l: () => void) { listeners := ls => [...ls, l] }
export action emit() { ${o.other ? "" : "listeners.forEach(l => { l() })"} }
export fn mk() {
  source c := 0
  source d := 0
  action b() { ${o.other ? "d := d + 1" : "c := c + 1"} }
  { c, d, b }
}
`;
  const pNames = "count, other, bump, poke, ignore, invoke, hofW, fwd, listen, emit, mk";
  const pBarrels = () => { build(pone, `export { ${pNames} } from "${pleaf}"\n`, pleaf); build(ptwo, `export { ${pNames} } from "${pone}"\n`, pone); };
  const pFx = s => `import { ${pNames} } from "${ptwo}"\nexport default component App() { effect (count) { if ($0 < 4) { ${s} } }\n <p>{count}</p> }`;
  const pMade = s => `import { mk, invoke } from "${ptwo}"\nexport default component App() { m = mk()\n m2 = mk()\n effect (m.c) { if ($0 < 4) { ${s} } }\n <p>{m.c}{m2.c}</p> }`;
  const pSig = name => read(path.join(modules, name, "dist/index.d.rx"));
  const C3 = ["EFFECT_WRITES_OWN_SOURCE"];
  build(pleaf, pLeaf());
  pBarrels();
  actionRow(pSig(pleaf), `hofW(o) ${runRow(part(0), { effect: "action", writes: ["./index.rx#count"] })} invokes([0]) writes(["./index.rx#count"]) lists([0])`);
  actionRow(pSig(pleaf), `fwd(o, f) ${runRow(part(0), part(1))} relays([[0,0,1]]) invokes([0,[0,["()"]],[1,["**"]]]) lists([0])`);
  for (const name of [pleaf, pone, ptwo]) assert.match(pSig(name), /^export action emit\(\) writes\(\["\*"\]\)( state\(.*\))?$/m);
  assert.match(pSig(pleaf), /^export pure fn mk\(\) .*\["c",\{"reads":\["\.\/index\.rx#mk\.c"\]/m);
  for (const s of ["hofW(invoke)", "hofW(ignore)", "fwd((g) => g, bump)", "fwd(ignore, bump)", "emit()"]) check(pFx(s), C3);
  for (const s of ["fwd(invoke, poke)", "listen(poke)", "invoke(poke)"]) check(pFx(s));
  for (const s of ["m.b()", "invoke(m.b)", "let r = () => m.b(); r()"]) check(pMade(s), C3);
  for (const s of ["m2.b()", "invoke(m2.b)"]) check(pMade(s));
  build(pleaf, pLeaf({ other: true }));
  for (const program of [pFx("hofW(invoke)"), pFx("emit()"), pMade("m.b()")]) check(program, ["STALE_PACKAGE"]);
  build(pone, `export { ${pNames} } from "${pleaf}"\n`, pleaf);
  check(pMade("m.b()"), ["STALE_PACKAGE"]);
  build(ptwo, `export { ${pNames} } from "${pone}"\n`, pone);
  for (const program of [pFx("hofW(invoke)"), pFx("fwd(invoke, bump)"), pFx("emit()"), pMade("m.b()")]) check(program);
  build(pleaf, pLeaf());
  pBarrels();
  check(pFx("hofW(invoke)"), C3);
  const pFile = path.join(modules, pleaf, "dist/index.d.rx"), pNow = read(pFile);
  write(pFile, pNow.replace(/ rx-signature=\d+$/m, " rx-signature=9").replace(/"reads":\[.*?\],?/g, ""));
  check(pMade("m.b()"), ["STALE_PACKAGE"]);
  write(pFile, pNow);
  check(pMade("m.b()"), C3);
  console.log("✓ what is given to a callee not known there, the sources of each instance of a factory, and a callable that may write any source, through two barrels; a change is stale; a version 9 leaf is refused");
  // MO-9: private catches and disjoint writes can rely on two imports being
  // the same installation, or on them being separate. Neither decision
  // necessarily leaves an origin or a failure in the public component row.
  {
    const model = "test-state", up = "test-state-up", both = [model, up], first = "test-guard", second = "test-counter";
    const base = path.join(modules, model), nested = path.join(modules, up, "node_modules", model);
    const state = read => `export source count := 0
export source other := 0
export action bump() { count := x => x + 1 }
export error Offline(n: number)
export fn read(n: number) => n === 0 ? throw Offline(n) : n
export fn score() => ${read} * 2
export fn apply(f: () => number) => f() + 1
export fn idle() => other
export fn make() {
  source n := 0
  action inc() { n := x => x + 1 }
  { n, inc }
}
export fn triple(p: { n: number }) => p.n * 3
export fn sample(p: { n: number }) => peek(p.n) * 3
`;
    const forward = () => {
      build(up, `export { count as other, read as lookup, score as points, apply, idle, make, triple, sample, bump } from "${model}"\n`, model);
      build("test-state-end", `export { points as value, apply as call, idle, make, triple, sample, bump } from "${up}"\n`, up);
    };
    const client = (input, act) => `import { value, call, idle, make, triple, sample, bump } from "test-state-end"
export default component App() {
  left = make()
  right = make()
  effect (${input}) { if ($0 < 4) { ${act}() } }
  <p>{left.n}</p>
}`;
    build(model, state("count"));
    forward();
    for (const [input, act, loop] of [
      ["value()", "bump", true], ["call(value)", "bump", true], ["call(idle)", "bump", false],
      ["triple(left)", "left.inc", true], ["triple(left)", "right.inc", false], ["sample(left)", "left.inc", false],
    ]) check(client(input, act), loop ? C3 : []);
    build(model, state("other"));
    check(client("call(value)", "bump"), ["STALE_PACKAGE"]);
    reason(/changed for `score`/);
    forward();
    check(client("call(value)", "bump"));
    const app = name => `import { Shelf } from "${name}"\nexport default component App() { <Shelf /> }`;
    const guard = `import { lookup } from "${up}"
import { Offline } from "${model}"
export component Shelf() {
  errored fallback(e: Offline) { <i>offline</i> } { <p>{lookup(0)}</p> }
}`;
    const counter = `import { other } from "${up}"
import { bump } from "${model}"
export component Shelf() {
  effect (other) { if ($0 < 4) { bump() } }
  <p>{other}</p>
}`;
    build(first, guard, both);
    check(app(first));
    cpSync(base, nested, { recursive: true });
    check(app(first), ["STALE_PACKAGE"]);
    reason(/different installations/);
    check(guard.replace("export component", "export default component"), ["UNHANDLED_FAILURE"]);
    build(second, counter, both);
    check(app(second));
    rmSync(nested, { recursive: true });
    check(app(second), ["STALE_PACKAGE"]);
    reason(/one installation/);
    check(counter.replace("export component", "export default component"), C3);
    symlinkSync(base, nested);
    check(app(first));
    check(app(second), ["STALE_PACKAGE"]);
    console.log("✓ package changes preserve private catches, disjoint writes and selected reads through renamed dependencies");
  }
  // A package link to a JS class follows its declaring install. A shared
  // declaration can describe multiple installed copies of the same JS.
  {
    const host = "test-request", lib = "test-fetch", mid = "test-fetch-mid", end = "test-fetch-end";
    const dir = path.join(modules, host), nested = path.join(modules, lib, "node_modules", host);
    const decl = "export error Offline\nexport pure fn read(id: number): Promise<number> rejects(Offline)\n";
    write(path.join(dir, "package.json"), JSON.stringify({ name: host, type: "module", version: "1.0.0", main: "index.js" }));
    write(path.join(dir, "index.js"), "export class Offline extends Error {}\nexport async function read(n){ throw new Offline(String(n)) }");
    write(path.join(dir, "index.d.ts"), "export declare class Offline extends Error {}\nexport declare function read(n:number):Promise<number>;");
    write(path.join(dir, "index.d.rx"), decl);
    build(lib, `import { read } from "${host}"
export fn load(n: number) => await read(n)
export fn commands() => ({ run: read })
`, host);
    build(mid, `export { load as get, commands as actions } from "${lib}"\n`, lib);
    build(end, `export { get as one, actions as api } from "${mid}"\n`, mid);
    const text = read(path.join(modules, end, "dist/index.d.rx"));
    assert(!text.includes("node_modules/"));
    assert(text.includes(JSON.stringify([mid, lib, host])));
    const checkAll = want => {
      for (const call of ["one(1)", "await api().run(1)"]) check(`import { one, api } from "${end}"
import { Offline as Lost } from "${host}"
export default component App() {
  x = ${call}
  loading fallback { <i>wait</i> } { errored fallback(e: Lost) { <i>err</i> } { <p>{x}</p> } }
}`, want);
    };
    checkAll([]);
    cpSync(dir, nested, { recursive: true });
    checkAll(["UNHANDLED_FAILURE"]);
    const shared = path.join(modules, "@rx-types", host, "index.d.rx");
    write(shared, decl);
    for (const file of [dir, nested]) rmSync(path.join(file, "index.d.rx"));
    checkAll(["UNHANDLED_FAILURE"]);
    rmSync(nested, { recursive: true });
    checkAll([]);
    symlinkSync(dir, nested);
    checkAll([]);
    write(shared, decl.replace("export error Offline\n", ""));
    checkAll(["STALE_PACKAGE"]);
    console.log("✓ declared JS failure identities survive two renamed packages, shared declarations and symlinks");
  }
  // MO-10d: a used export's TypeScript declarations belong to its row — a type's body, a component's props — through
  // two installed barrels. Unused types, new exports, comments and private bodies stay compatible.
  const tleaf = "test-tleaf", tone = "test-tone", ttwo = "test-ttwo";
  const typed = (o = {}) => `import { inner } from "./inner.rx"
export type Opts = { a: number${o.opts ?? ""} }
export type Unused = { z: number${o.unused ?? ""} }
export fn pick(o: Opts) => inner(o.a)
export component Card(props: { title: string${o.card ?? ""} }) { <p>{props.title}</p> }
${o.extra ?? ""}`;
  const typedBuild = o => { write(path.join(ws, "build", tleaf, "src/inner.rx"), `export fn inner(a: number) => ${o?.inner ?? "a * 2"}\n`); build(tleaf, typed(o)); };
  const middle = `import { pick, Opts } from "${tleaf}"\nexport { Card as Box } from "${tleaf}"\nexport fn total(a: number) => pick({ a })\nexport type O = Opts\n`;
  const typedApp = `import { total, Box } from "${ttwo}"\nexport default component App() { <Box title={"" + total(1)} /> }`;
  const typedAll = () => { typedBuild(); build(tone, middle, tleaf); build(ttwo, `export { total, Box } from "${tone}"\n`, tone); };
  typedAll();
  check(typedApp);
  assert.equal(JSON.parse(read(path.join(modules, tone, "dist/index.rx.json"))).rows, 3);
  for (const [o, why] of [[{ extra: "export fn more(a: number) => a" }], [{ unused: "; y: number" }], [{ extra: "// a comment" }], [{ inner: "a * 3" }],
    [{ opts: "; b: number" }, /imports test-tleaf: its contract changed for `Opts`/], [{ card: "; tone: string" }, /imports test-tleaf: its contract changed for `Card`/]]) {
    typedBuild(o);
    check(typedApp, why ? ["STALE_PACKAGE"] : []);
    if (why) { reason(why); typedAll(); check(typedApp); }
  }
  // Contract rows 3: a JS package's declaration, shipped beside its JS or as a shared @rx-types package, is part of what a
  // package checked against it depends on, through an aliased import and a re-exporting package. Its JS stays trusted.
  const jsleaf = "test-jsleaf", jlib = "test-jlib", jbar = "test-jbar";
  const jsDecl = "export type Job = handler () => void\nexport pure fn later(f: Job): () => void instantiates\nexport fn unused(): number\n";
  const installJs = (decl, { where = "beside", js = "export const later = f => () => { setTimeout(f) };\nexport const unused = () => 1;\n" } = {}) => {
    const dir = path.join(modules, jsleaf), shared = path.join(modules, "@rx-types", jsleaf);
    for (const d of [dir, shared]) rmSync(d, { recursive: true, force: true });
    write(path.join(dir, "package.json"), JSON.stringify({ name: jsleaf, type: "module", version: "1.0.0", main: "index.js" }));
    write(path.join(dir, "index.js"), js);
    write(path.join(dir, "index.d.ts"), "export declare const later: (f: () => void) => () => void;\nexport declare const unused: () => number;\n");
    if (decl !== null) write(where === "beside" ? path.join(dir, "index.d.rx") : path.join(shared, "index.d.rx"), decl);
  };
  const jsAll = () => {
    installJs(jsDecl);
    build(jlib, `import { later as after } from "${jsleaf}"\nexport fn tick() { source n := 0\n go = after(() => { n := v => v + 1 })\n { n, go } }\n`, jsleaf);
    build(jbar, `export { tick } from "${jlib}"\n`, jlib);
  };
  const jsApp = `import { tick } from "${jbar}"\nexport default component App() { t = tick()\n <button onClick={() => { t.go() }}>{t.n}</button> }`;
  jsAll();
  check(jsApp);
  assert.deepEqual(Object.keys(JSON.parse(read(path.join(modules, jlib, "dist/index.rx.json"))).browser.declarations[jsleaf].rows), ["Job", "later"]);
  for (const [change, why] of [[() => installJs("// a note\n" + jsDecl.replace("unused(): number", "unused(): string"))], [() => installJs(jsDecl + "export fn more(): number\n")],
    [() => installJs(jsDecl, { js: "export const later = f => { f(); return () => {} };\nexport const unused = () => 1;\n" })], [() => installJs(jsDecl, { where: "shared" })],
    [() => installJs(jsDecl.replace("type Job = handler", "type Job =")), /the declaration of test-jsleaf changed for `Job`, which it was checked against/],
    [() => installJs(jsDecl.replace("export pure fn later", "export fn later")), /the declaration of test-jsleaf changed for `later`/],
    [() => installJs(jsDecl.split("\n").filter(l => !l.includes("later")).join("\n")), /the declaration of test-jsleaf no longer declares `later`/],
    [() => installJs(null), /a declaration of test-jsleaf that is no longer installed/]]) {
    change();
    check(jsApp, why ? ["STALE_PACKAGE"] : []);
    if (why) { reason(why); assert.throws(() => loadModules(entry, readDisk), why); }
    jsAll(); check(jsApp);
  }
  // A contract written before the rows held the declarations is stale, with its own reason.
  const toneMeta = path.join(modules, tone, "dist/index.rx.json"), toneContract = read(toneMeta);
  write(toneMeta, JSON.stringify({ ...JSON.parse(toneContract), rows: undefined }));
  check(typedApp, ["STALE_PACKAGE"]);
  reason(/earlier rxc/);
  write(toneMeta, toneContract);
  // A fresh list and a read-only helper stay usable through two renamed
  // installed barrels. Changing only a body must invalidate those facts.
  {
    const lib = (alias = false, keep = false, write = true) => `source held: number[] := []
export fn copy(xs: number[]) => ${alias ? "xs" : "xs.slice()"}
export action visit(xs: number[]) { ${keep ? "held := xs" : "let n = xs.length"} }
export action add(q: { tags: { push: (n: number) => number } }) { ${write ? "q.tags.push(1)" : ""} }
export fn queue() => ({ push: (n: number) => n + 1 })
export source n := 0
export action inc() { n := v => v + 1 }
export fn get() => n
export fn quote(price: number) { fee = n * 2; price + fee }
export fn highest(xs: number[]) { top = Math.max(...xs); xs.filter(x => x === top).length }
export fn summary(xs: number[]) { top = Math.max(...xs); { top, count: xs.length } }
export fn pair(f: any, g: any) { x = f()
  g(x, x)
}
`;
    const names = ["copy", "visit", "add", "queue", "n", "inc", "get", "pair", "highest", "quote", "summary"];
    const barrel = (a, b, dep) => `export { ${names.map(name => a + name + " as " + b + name).join(", ")} } from "${dep}"\n`;
    const forward = () => {
      build("list-a", barrel("", "renamed_", "list-base"), "list-base");
      build("list-b", barrel("renamed_", "", "list-a"), "list-a");
    };
    const app = (stmt, fx = "") => `import { ${names.join(", ")} } from "list-b"
export default component App() {
  source rows := [3, 1, 2]
  q = queue()
  ${fx}
  <button onClick={() => { ${stmt} }}>{rows.length}</button>
}
`;
    const safe = app("let xs = copy(rows); visit(xs); xs.push(3); rows := xs");
    const dropped = app("add({ tags: rows })");
    build("list-base", lib());
    forward();
    check(safe);
    check(dropped, ["MUTATION_IN_PLACE"]);
    check(app("add({ tags: q })"));
    check(app("let won = highest(rows)", "size = highest(rows)"));
    check(app("inc()", "initial = highest([1, 2])\n  source size := initial"));
    check(app("let size = summary(rows).count", "card = summary(rows)\n  size = card.top"));
    check(app("inc()", "source first := quote(2)"), ["SNAPSHOT_INITIALIZER"]);
    check(app("inc()", "source first := peek(quote(2))"));
    check(app("add({ tags: copy(rows) })"));
    check(app("inc()", "answer = pair(get, (a, b) => a + b)\n  effect (answer) { inc() }"), ["EFFECT_WRITES_OWN_SOURCE"]);
    check(app("inc()", "answer = pair(() => 1, (a, b) => a + b)\n  effect (answer) { inc() }"));
    // Changing a calculation into an accessor also changes its JS interface.
    for (const change of [lib().replace("xs.filter(x => x === top).length", "top"),
      lib().replace("count: xs.length", "count: xs.length + n"), lib(true), lib(false, true), lib(false, false, false)]) {
      build("list-base", change);
      check(safe, ["STALE_PACKAGE"]);
    }
    forward();
    check(dropped);
    check(safe);
  }
  console.log("✓ stale dependencies, ABI, transitive JS trust, callbacks, disposal and first load through two installed barrels");
  console.log("✓ callbacks an action calls and relays through a record are in its row: a dependency that starts calling one is stale through two barrels");
  console.log("✓ used type bodies and component props are part of the contract; unused, private and new exports are not");
  console.log("✓ a JS package's declaration (beside its JS or shared) is part of the contract of a package checked against it; its JS, comments and unused rows are not");
} finally { rmSync(ws, { recursive: true, force: true }); }
