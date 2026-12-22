// When an exported fn calls the callback it is given, against what its callers are told: for each way a library's
// `apply(run)` may call `run` (during the call, in an effect, deferred in an effect, from a returned handler, never),
// and each kind of callback an app gives it, the app's diagnostics with the library read as source (./lib.rx),
// installed (`leaf`, built with rxc build --lib) and through an installed re-export (`bar`), and the library's printed
// row for `apply`. A timing change that changes a caller's diagnostics must change that row (MO-9: the row is what an
// installed importer reads, and what a dependent's contract digests).
import { h, clean } from "./lib.mjs"; import { spawnSync } from "node:child_process"; import { cpSync, mkdirSync, writeFileSync, readFileSync, rmSync, readdirSync } from "node:fs"; import path from "node:path";
const root = path.join(h.out, "timing" + process.pid); mkdirSync(root, { recursive: true });
const put = (f, t) => { mkdirSync(path.dirname(f), { recursive: true }); writeFileSync(f, t); };
const exp = { ".": { reactivescript: "./dist/index.d.rx", types: "./dist/index.d.ts", browser: "./dist/browser/index.js", node: "./dist/server/index.js", default: "./dist/browser/index.js" } };
const nm = h.ownModules(root);
function build(name, files, deps = {}) {
  const d = path.join(root, "b", name); rmSync(d, { recursive: true, force: true }); h.ownModules(d);
  for (const dep of Object.keys(deps)) cpSync(path.join(nm, dep), path.join(d, "node_modules", dep), { recursive: true });
  put(path.join(d, "package.json"), JSON.stringify({ name, version: "1.0.0", type: "module", files: ["dist"], dependencies: deps, peerDependencies: { "@solidjs/web": "*" }, exports: exp }));
  for (const [f, t] of Object.entries(files)) put(path.join(d, "src", f), t);
  const r = spawnSync(h.rxc, ["build", "--lib", d], { encoding: "utf8" });
  if (r.status) { console.log("BUILD FAILED", name, (r.stdout + r.stderr).slice(0, 400)); return false; }
  rmSync(path.join(nm, name), { recursive: true, force: true });
  for (const f of ["package.json", "dist"]) cpSync(path.join(d, f), path.join(nm, name, f), { recursive: true });
  return true;
}
// a dependent's build: every file of bar's dist, by name (its JS, its signature and its contract)
const distOf = () => { const d = path.join(nm, "bar/dist"); const out = {}; const walk = p => { for (const e of readdirSync(p, { withFileTypes: true })) { const f = path.join(p, e.name); if (e.isDirectory()) walk(f); else out[path.relative(d, f)] = readFileSync(f, "utf8"); } }; walk(d); return out; };
const sameDist = (a, b) => { const ks = new Set([...Object.keys(a), ...Object.keys(b)]); const diff = [...ks].filter(k => a[k] !== b[k]); return diff.length ? "bar's build differs: " + diff.join(" ") : "bar's build same"; };
const check = main => {
  put(path.join(root, "main.rx"), main); put(path.join(root, "package.json"), JSON.stringify({ name: "app", type: "module" }));
  const c = spawnSync(h.rxc, ["check", "--json", "--spa", "main.rx"], { cwd: root, encoding: "utf8" });
  let o = {}; try { o = JSON.parse(c.stdout); } catch { return "CRASH " + c.stderr.slice(0, 200); }
  return (o.diagnostics ?? []).map(d => d.code + (d.code === "STALE_PACKAGE" ? `(${/changed for `([^`]+)`/.exec(d.msg ?? d.message)?.[1] ?? "?"})` : "")).join(",") || "ok";
};
const host = { "raw.js": "export const start = () => () => {}; export const fail = async () => { throw Error('x') };", "raw.d.rx": "export fn start(): cleanup () => void\nexport fn fail(): Promise<void>\n" };
// how apply calls run; each leaves `{ z, fire }`
const ways = {
  "during the call": "y = run()",
  "in an effect": "effect () { run() }",
  "deferred in an effect": "effect () { onFlush(() => { run() }) }",
  "from a returned handler": "",
  "never": "",
};
const lib = way => `export fn apply(run: () => void) {
  ${ways[way]}
  source z := 0
  action fire() { ${way === "from a returned handler" ? "run()" : ""} }
  { z, fire }
}
`;
// the callbacks an app gives it
const gives = {
  "an action that writes": ["source n := 0\n  action go() { n := v => v + 1 }", "go", "{n}"],
  "a closure that writes": ["source n := 0", "() => { n := 1 }", "{n}"],
  "an action that starts a release": ["action go() { start() }", "go", ""],
  "an action that awaits a failing call": ["source n := 0\n  action go() { await fail(); n := 1 }", "go", "{n}"],
  "a closure that reads": ["source n := 0", "() => { console.log(n) }", "{n}"],
};
const app = (from, [decl, arg, show]) => `import { apply } from "${from}"
import { start, fail } from "./raw.js"
export default component App() {
  ${decl}
  x = apply(${arg})
  <p>{x.z}${show}</p>
  <button onClick={() => { x.fire() }}>go</button>
}
`;
for (const [f, t] of Object.entries(host)) put(path.join(root, f), t);
const rows = {};
for (const way of Object.keys(ways)) {
  if (!build("leaf", { ...host, "index.rx": lib(way) })) continue;
  build("bar", { "index.rx": `export { apply } from "leaf"\n` }, { leaf: "*" });
  rows[way] = readFileSync(path.join(nm, "leaf/dist/index.d.rx"), "utf8").split("\n").find(l => l.startsWith("export pure fn apply") || l.startsWith("export fn apply") || l.startsWith("export \"")) ?? "(none)";
  put(path.join(root, "lib.rx"), lib(way));
  console.log(`\n## apply calls run ${way}\n   row: ${rows[way]}`);
  for (const [g, v] of Object.entries(gives)) {
    const r = ["./lib.rx", "leaf", "bar"].map(from => check(app(from, v)));
    console.log(`   ${g.padEnd(38)} source ${r[0].padEnd(34)} installed ${r[1].padEnd(34)} re-exported ${r[2]}${r[0] !== r[1] || r[1] !== r[2] ? "   <-- differs" : ""}`);
  }
}
// a stale dependent: bar and an app built against leaf as it was, then leaf alone rebuilt with each other way
console.log("\n## bar built against one way, leaf rebuilt with another: the app through bar");
const names = Object.keys(ways);
for (const was of names) for (const now of names) {
  if (was === now) continue;
  build("leaf", { ...host, "index.rx": lib(was) }); build("bar", { "index.rx": `export { apply } from "leaf"\nimport { apply as a } from "leaf"\nexport fn twice(run: () => void) { x = a(run)\n x }\n` }, { leaf: "*" });
  const before = distOf(); build("leaf", { ...host, "index.rx": lib(now) });
  const stale = check(`import { twice } from "bar"\nexport default component App() {\n  source n := 0\n  action go() { n := v => v + 1 }\n  x = twice(go)\n  <p>{x.z}{n}</p>\n}\n`);
  build("bar", { "index.rx": `export { apply } from "leaf"\nimport { apply as a } from "leaf"\nexport fn twice(run: () => void) { x = a(run)\n x }\n` }, { leaf: "*" });
  console.log(`   ${"".padEnd(24)}    rebuilt: ${sameDist(before, distOf())}; installed stale gave ${stale}`);
  const same = rows[was] === rows[now];
  console.log(`   ${was.padEnd(24)} -> ${now.padEnd(24)} row ${same ? "same   " : "changed"}  app: ${check(`import { twice } from "bar"\nexport default component App() {\n  source n := 0\n  action go() { n := v => v + 1 }\n  x = twice(go)\n  <p>{x.z}{n}</p>\n}\n`)}`);
}
if (!process.env.KEEP) clean(root);
