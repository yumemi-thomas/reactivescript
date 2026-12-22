// The editor's in-process WebAssembly build (tooling/rx-language-server/src/rxc.js: src/rxc.wasm if present, else the
// repository's wasm32 build) at the CP-9 limits: an answer (refusal or check), never a trap. Each row writes lib.rx and
// main.rx to WORK (default: the OS temp dir), then asks `analyze` (the editor's per-file request, on main.rx) and
// `checkProgram` (the whole program). "lib analyze" is the editor's request on lib.rx, where a chain is cut.
//   node eval/results/callback-followups-2-2026-12-18/wasm-limits.cjs (copied from callback-followups-2026-12-18; RX_WASM picks a build)
const rxc = require(__dirname + "/../../../tooling/rx-language-server/src/rxc.js");
const fs = require("fs"), path = require("path");
const dir = process.env.WORK ?? require("os").tmpdir() + "/rx-wasm-limits";
fs.mkdirSync(dir, { recursive: true });
const leaf = "export source count := 0\nexport action bump() { count := count + 1 }\nexport fn apply(f: () => void) => f()\nexport fn defer(f: () => void) => () => f()\n";
const app = s => `import { count, bump, apply, defer, h0 } from "./lib.rx"\nexport default component App() {\n  effect (count) { if ($0 < 4) { ${s} } }\n  <p>{count}</p>\n}\n`;
const nest = (k, s, w) => { for (let i = 0; i < k; i++) s = w(s); return s; };
const fns = m => Array.from({ length: m }, (_, i) => i === m - 1 ? `export fn h${i}(f: () => void) => f()` : `export fn h${i}(f: () => void) => h${i + 1}(f)`).join("\n") + "\n";
const rows = [
  ["nested closures 61", app(nest(61, "apply(bump)", x => `apply(() => ${x})`)), 1],
  ["nested closures 62", app(nest(62, "apply(bump)", x => `apply(() => ${x})`)), 1],
  ["returned closures 83", app(nest(83, "bump", x => `defer(${x})`) + "()"), 1],
  ["nested arrays 125", app(`let o = ${nest(125, "bump", x => `[${x}]`)}`), 1],
  ["nested ifs 124", app(nest(124, "bump()", x => `if ($0 > 1) { ${x} }`)), 1],
  ["parentheses 5000", app(`let o = ${"(".repeat(5000)}1${")".repeat(5000)}`), 1],
  ["nested markup 255", `export default component App() {\n  ${nest(255, "x", x => `<div>${x}</div>`)}\n}\n`, 1],
  ["fn chain 128", app("h0(bump)"), 128],
  ["fn chain 129", app("h0(bump)"), 129],
  ["fn chain 1000", app("h0(bump)"), 1000],
  ["fn chain 3000", app("h0(bump)"), 3000],
  ["fn chain 10000", app("h0(bump)"), 10000],
  ["closure chain 84", app(Array.from({ length: 84 }, (_, i) => i ? `let c${i} = (g: () => void) => c${i - 1}(g)` : `let c0 = (g: () => void) => g()`).join("; ") + "; c83(bump)"), 1],
  ["closure chain 85", app(Array.from({ length: 85 }, (_, i) => i ? `let c${i} = (g: () => void) => c${i - 1}(g)` : `let c0 = (g: () => void) => g()`).join("; ") + "; c84(bump)"), 1],
  ["closure chain 1000", app(Array.from({ length: 1000 }, (_, i) => i ? `let c${i} = (g: () => void) => c${i - 1}(g)` : `let c0 = (g: () => void) => g()`).join("; ") + "; c999(bump)"), 1],
];
for (const [id, main, m] of rows) {
  fs.writeFileSync(dir + "/lib.rx", leaf + fns(m));
  fs.writeFileSync(dir + "/main.rx", main);
  const t = Date.now();
  let out;
  for (const [how, f] of [["analyze", () => rxc.analyze(dir + "/main.rx", main, undefined)], ["lib analyze", () => rxc.analyze(dir + "/lib.rx", leaf + fns(m), undefined)], ["check", () => rxc.checkProgram(dir + "/main.rx", { spa: true })]]) {
    try { const r = f(); const ds = r.diagnostics ?? r.diags ?? []; out = (out ? out + " | " : "") + how + " " + ([...new Set(ds.map(d => d.code))].sort().join(",") || "accepted"); }
    catch (e) { out = (out ? out + " | " : "") + how + " TRAP " + String(e.message).slice(0, 100); }
  }
  console.log(id.padEnd(24), String(Date.now() - t).padStart(6) + "ms", out);
}
