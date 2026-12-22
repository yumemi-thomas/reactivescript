// timing.mjs's question for the other places a callback is called: an action awaiting, dropping or catching what its
// callback answers, a component calling a prop while it renders or from a handler, a factory's trigger calling its
// callback before or after an await. For each library variant: the row of the export, and the app's diagnostics with the
// library read as source, installed and through an installed re-export; then every pair of variants of one library as a
// stale install (the app built against `bar`, built against the first, with `leaf` rebuilt as the second).
import { h, clean } from "./lib.mjs"; import { spawnSync } from "node:child_process"; import { cpSync, mkdirSync, writeFileSync, readFileSync, rmSync, readdirSync } from "node:fs"; import path from "node:path";
const root = path.join(h.out, "timing2" + process.pid); mkdirSync(root, { recursive: true });
const put = (f, t) => { mkdirSync(path.dirname(f), { recursive: true }); writeFileSync(f, t); };
const exp = { ".": { reactivescript: "./dist/index.d.rx", types: "./dist/index.d.ts", browser: "./dist/browser/index.js", node: "./dist/server/index.js", default: "./dist/browser/index.js" } };
const nm = h.ownModules(root);
function build(name, files, deps = {}) {
  const d = path.join(root, "b", name); rmSync(d, { recursive: true, force: true }); h.ownModules(d);
  for (const dep of Object.keys(deps)) cpSync(path.join(nm, dep), path.join(d, "node_modules", dep), { recursive: true });
  put(path.join(d, "package.json"), JSON.stringify({ name, version: "1.0.0", type: "module", files: ["dist"], dependencies: deps, peerDependencies: { "@solidjs/web": "*" }, exports: exp }));
  for (const [f, t] of Object.entries(files)) put(path.join(d, "src", f), t);
  const r = spawnSync(h.rxc, ["build", "--lib", d], { encoding: "utf8" });
  if (r.status) return "BUILD FAILED " + (r.stdout + r.stderr).replace(/\s+/g, " ").slice(0, 300);
  rmSync(path.join(nm, name), { recursive: true, force: true });
  for (const f of ["package.json", "dist"]) cpSync(path.join(d, f), path.join(nm, name, f), { recursive: true });
}
// a dependent's build: every file of bar's dist, by name (its JS, its signature and its contract)
const distOf = () => { const d = path.join(nm, "bar/dist"); const out = {}; const walk = p => { for (const e of readdirSync(p, { withFileTypes: true })) { const f = path.join(p, e.name); if (e.isDirectory()) walk(f); else out[path.relative(d, f)] = readFileSync(f, "utf8"); } }; walk(d); return out; };
const sameDist = (a, b) => { const ks = new Set([...Object.keys(a), ...Object.keys(b)]); const diff = [...ks].filter(k => a[k] !== b[k]); return diff.length ? "bar's build differs: " + diff.join(" ") : "bar's build same"; };
const check = main => {
  put(path.join(root, "main.rx"), main); put(path.join(root, "package.json"), JSON.stringify({ name: "app", type: "module" }));
  const c = spawnSync(h.rxc, ["check", "--json", "--spa", "main.rx"], { cwd: root, encoding: "utf8" });
  let o = {}; try { o = JSON.parse(c.stdout); } catch { return "CRASH " + c.stderr.slice(0, 200); }
  return [...new Set((o.diagnostics ?? []).map(d => d.code + (d.code === "STALE_PACKAGE" ? `(${/changed for `([^`]+)`/.exec(d.msg ?? d.message)?.[1] ?? /no longer exports `([^`]+)`/.exec(d.msg ?? d.message)?.[1] ?? "?"})` : "")))].join(",") || "ok";
};
const host = { "raw.js": "export const start = () => () => {}; export const fail = async () => { throw Error('x') }; export const sleep = async () => {};",
  "raw.d.rx": "export fn start(): cleanup () => void\nexport fn fail(): Promise<void>\nexport fn sleep(): Promise<void>\n" };
const imp = `import { start, fail, sleep } from "./raw.js"\n`;
const libs = {
  // an action given a callback that answers a promise
  doIt: { names: "doIt", bar: "export { doIt } from \"leaf\"\nimport { doIt as d } from \"leaf\"\nexport action twice(run: () => Promise<void>) { await d(run) }\n", via: "twice", ways: {
    "drops its answer": "export action doIt(run: () => Promise<void>) { run() }",
    "catches it": "export action doIt(run: () => Promise<void>) { try { await run() } catch (e) {} }",
    "after an await": "export action doIt(run: () => Promise<void>) { try { await sleep() } catch (e) {}; try { await run() } catch (e) {} }",
    "never": "export action doIt(run: () => Promise<void>) { try { await sleep() } catch (e) {} }",
  }, apps: {
    "a failing action": ["action go() { await fail() }", "<button onClick={() => { doIt(go) }}>x</button>"],
    "an action that starts a release": ["action go() { start() }", "<button onClick={() => { doIt(go) }}>x</button>"],
    "an action that writes": ["source n := 0\n  action go() { n := v => v + 1 }", "<button onClick={() => { doIt(go) }}>{n}</button>"],
  } },
  // a component given a callback prop
  Row: { names: "Row", bar: "export { Row } from \"leaf\"\nimport { Row as R } from \"leaf\"\nexport component Twice(props: { onPick: () => void }) { <R onPick={props.onPick} /> }\n", via: "Twice", ways: {
    "from a handler": "export component Row(props: { onPick: () => void }) { <p onClick={() => { props.onPick() }}>r</p> }",
    "while it renders": "export component Row(props: { onPick: () => void }) { x = props.onPick()\n <p>r{'' + x}</p> }",
    "in an effect": "export component Row(props: { onPick: () => void }) { effect () { props.onPick() }\n <p>r</p> }",
    "never": "export component Row(props: { onPick: () => void }) { <p>r</p> }",
  }, apps: {
    "an action that writes": ["source n := 0\n  action go() { n := v => v + 1 }", "<Row onPick={go} /><p>{n}</p>"],
    "a closure that writes": ["source n := 0", "<Row onPick={() => { n := 1 }} /><p>{n}</p>"],
    "an action that starts a release": ["action go() { start() }", "<Row onPick={go} />"],
    "an action that fails": ["action go() { await fail() }", "<Row onPick={go} />"],
    "a closure that reads": ["source n := 0", "<Row onPick={() => n} /><p>{n}</p>"],
  } },
  // a factory whose trigger hands its argument to the callback
  defer: { names: "defer", bar: "export { defer } from \"leaf\"\nimport { defer as d } from \"leaf\"\nexport fn twice(cb: handler (x: Event) => void) { s = d(cb)\n s }\n", via: "twice", ways: {
    "at once, handler": "export fn defer(cb: handler (x: Event) => void) { source n := 0\n action send(x: Event) { cb(x) }\n send }",
    "after an await, handler": "export fn defer(cb: handler (x: Event) => void) { source n := 0\n action send(x: Event) { try { await sleep() } catch (e) {}; cb(x) }\n send }",
    "after an await": "export fn defer(cb: (x: Event) => void) { source n := 0\n action send(x: Event) { try { await sleep() } catch (e) {}; cb(x) }\n send }",
    "at once": "export fn defer(cb: (x: Event) => void) { source n := 0\n action send(x: Event) { cb(x) }\n send }",
  }, apps: {
    "reads currentTarget later": ["source out := \"\"\n  action got(x: Event) { out := \"\" + x.currentTarget }\n  send = defer(got)", "<input onInput={e => { send(e) }} /><p>{out}</p>"],
    "a closure that reads currentTarget": ["source out := \"\"\n  send = defer(x => { out := \"\" + x.currentTarget })", "<input onInput={e => { send(e) }} /><p>{out}</p>"],
    "reads type": ["source out := \"\"\n  send = defer(x => { out := x.type })", "<input onInput={e => { send(e) }} /><p>{out}</p>"],
  } },
};
const app = (lib, from, [decl, view], name = lib.names) => `import { ${name} } from "${from}"
${imp}export default component App() {
  ${decl.replaceAll(lib.names + "(", name + "(")}
  ${view.replaceAll(lib.names + "(", name + "(").replaceAll("<" + lib.names + " ", "<" + name + " ")}
}
`;
for (const f of ["raw.js", "raw.d.rx"]) put(path.join(root, f), host[f]);
for (const [ln, lib] of Object.entries(libs)) {
  const rows = {};
  for (const [way, src] of Object.entries(lib.ways)) {
    const e = build("leaf", { ...host, "index.rx": imp + src + "\n" }); if (e) { console.log(`\n## ${ln} ${way}: ${e}`); continue; }
    const e2 = build("bar", { "index.rx": lib.bar }, { leaf: "*" }); if (e2) console.log("   bar: " + e2);
    rows[way] = readFileSync(path.join(nm, "leaf/dist/index.d.rx"), "utf8").split("\n").filter(l => l.startsWith("export")).join(" | ");
    put(path.join(root, "lib.rx"), imp + src + "\n");
    console.log(`\n## ${ln} ${way}\n   row: ${rows[way]}`);
    for (const [g, v] of Object.entries(lib.apps)) {
      const r = [["./lib.rx"], ["leaf"], ["bar"], ["bar", lib.via]].map(([from, name]) => check(app(lib, from, v, name)));
      console.log(`   ${g.padEnd(36)} source ${r[0].padEnd(30)} installed ${r[1].padEnd(30)} re-exported ${r[2].padEnd(30)} through ${lib.via} ${r[3]}${new Set(r.slice(0, 3)).size > 1 ? "   <-- differs" : ""}`);
    }
  }
  console.log(`\n## ${ln}: bar built against one way, leaf rebuilt with another`);
  const ws = Object.keys(rows);
  for (const was of ws) for (const now of ws) if (was !== now) {
    build("leaf", { ...host, "index.rx": imp + lib.ways[was] + "\n" }); build("bar", { "index.rx": lib.bar }, { leaf: "*" }); const before = distOf();
    build("leaf", { ...host, "index.rx": imp + lib.ways[now] + "\n" });
    const r0 = Object.values(lib.apps).map(v => check(app(lib, "bar", v, lib.via)));
    build("bar", { "index.rx": lib.bar }, { leaf: "*" }); const fresh = Object.values(lib.apps).map(v => check(app(lib, "bar", v, lib.via)));
    console.log(`   ${was.padEnd(24)} -> ${now.padEnd(24)} rebuilt: ${sameDist(before, distOf())}; app ${[...new Set(fresh)].join(" ; ")}`);
    build("leaf", { ...host, "index.rx": imp + lib.ways[was] + "\n" }); build("bar", { "index.rx": lib.bar }, { leaf: "*" }); build("leaf", { ...host, "index.rx": imp + lib.ways[now] + "\n" });
    const r = Object.values(lib.apps).map(v => check(app(lib, "bar", v, lib.via)));
    console.log(`   ${was.padEnd(24)} -> ${now.padEnd(24)} row ${rows[was] === rows[now] ? "same   " : "changed"}  ${[...new Set(r)].join(" ; ")}`);
  }
}
if (!process.env.KEEP) clean(root);
