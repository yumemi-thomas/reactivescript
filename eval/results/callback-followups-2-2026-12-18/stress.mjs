// Pathological shapes for the cost of both checkers (eval/results/callback-followups-2026-12-18; copied unchanged to callback-followups-2-2026-12-18). Each case runs through
// `rxc conform` alone, with a wall-clock limit (TMO ms, default 30000) and the process killed past it, and through the
// reference in a child process with the same limit and a 4 GB heap. A stack overflow or a kill is a row, never a hang.
//   node eval/results/callback-followups-2-2026-12-18/stress.mjs [filter] [--rust-only] [--ref-only]
// RXC=<binary> picks the crate build; ROOT=<checkout> the reference (default: this checkout). OUT=<file> writes JSON rows.
//
// Three groups. "nest": each shape at the deepest nesting the parsers read (CP-9a, 256 counted levels) and one level past
// it, where both must refuse with NESTING_TOO_DEEP; and far past it (1000 to 5000 levels), as the baseline measured them.
// "chain": chains through names (CP-9b, 256 nested inferences): the longest accepted and one past, then far past. "cost":
// the shapes the earlier rounds timed (records, copies) and the paired controls. A verdict is the sorted set of codes, a
// parse refusal its code, "accepted" none.
import { spawnSync } from "node:child_process";
import { loadavg } from "node:os";
import { writeFileSync, rmSync } from "node:fs";
import { fileURLToPath } from "node:url";
const root = process.env.ROOT ?? fileURLToPath(new URL("../../..", import.meta.url));
const bin = process.env.RXC ?? root + "/compiler/target/release/rxc";
const TMO = +(process.env.TMO ?? 30000);
const argv = process.argv.slice(2);
const filter = argv.find(a => !a.startsWith("--"));
const leaf = "export source count := 0\nexport action bump() { count := count + 1 }\nexport fn apply(f: () => void) => f()\nexport fn defer(f: () => void) => () => f()\n";
const loop = (names, s) => `import { count, bump, apply, defer${names} } from "./lib.rx"\nexport default component App() {\n  effect (count) { if ($0 < 4) { ${s} } }\n  <p>{count}</p>\n}\n`;
const nest = (k, s, w) => { for (let i = 0; i < k; i++) s = w(s); return s; };
const chain = (k, line) => `export fn f(p, on) {\n  a0 = p\n${Array.from({ length: k }, (_, i) => `  ${line(i + 1)}\n`).join("")}  a${k}\n}\n`;
const user = `import { f } from "./lib.rx"\nexport default component App() {\n  x = f([1], true)\n  <p>{x ? "a" : "b"}</p>\n}\n`;
const fchain = m => Array.from({ length: m }, (_, i) => i === m - 1 ? `export fn h${i}(f: () => void) => f()` : `export fn h${i}(f: () => void) => h${i + 1}(f)`).join("\n") + "\n";
const cases = [];
const add = (group, id, files, want) => cases.push({ group, id, files, want });
const main = s => ({ "/app/lib.rx": leaf, "/app/main.rx": loop("", s) });
const DEEP = "NESTING_TOO_DEEP", C3 = "EFFECT_WRITES_OWN_SOURCE";
// [name, text at k, the deepest k read, its verdict there, the far k the baseline measured]
const shapes = [
  ["nested closures", k => main(nest(k, "apply(bump)", x => `apply(() => ${x})`)), 61, C3, [200, 1000, 3000]],
  ["nested closures, nothing written", k => main(nest(k, "apply(() => 0)", x => `apply(() => ${x})`)), 61, "accepted", [1000]],
  ["returned closures", k => main(nest(k, "bump", x => `defer(${x})`) + "()"), 83, C3, [100, 1000]],
  ["returned closures, never called", k => main("let d = " + nest(k, "bump", x => `defer(${x})`)), 83, "accepted", [100, 1000]],
  ["nested arrays", k => main(`let o = ${nest(k, "bump", x => `[${x}]`)}; apply(() => 0)`), 125, "accepted", [1000, 5000]],
  ["nested parentheses", k => main(`let o = ${"(".repeat(k)}1${")".repeat(k)}`), 125, "accepted", [1000, 5000]],
  ["a sum", k => main(`let o = ${Array.from({ length: k }, () => "1").join(" + ")}`), 251, "accepted", [1000, 5000]],
  ["nested choices", k => main(`let o = ${nest(k, "0", x => `$0 > 1 ? ${x} : 1`)}`), 250, "accepted", [500, 2000]],
  ["nested ifs", k => main(nest(k, "bump()", x => `if ($0 > 1) { ${x} }`)), 124, C3, [300, 1000]],
  ["else-if chain", k => main(Array.from({ length: k }, (_, i) => `if ($0 == ${i}) { bump() }`).join(" else ")), 248, C3, [1000]],
  ["nested statement closures", k => main(nest(k, "bump()", x => `apply(() => { ${x} })`)), 41, C3, [300, 1000]],
  ["nested records", k => main(`let o = ${nest(k, "bump", x => `{k: ${x}}`)}`), 125, "accepted", [1000]],
  ["member chain", k => main(`let o = bump${".k".repeat(k)}`), 250, "accepted", [1000]],
  ["call chain", k => main(`let o = bump${"()".repeat(k)}`), 250, C3, [1000]],
  ["prefix chain", k => main(`let o = ${"!".repeat(k)}bump`), 250, "accepted", [1000]],
  ["nested markup", k => ({ "/app/main.rx": `export default component App() {\n  ${nest(k, "x", x => `<div>${x}</div>`)}\n}\n` }), 255, "accepted", [1000]],
  ["nested patterns", k => main(`let ${nest(k, "x", x => `{a: ${x}}`)} = bump`), 251, "accepted", [1000]],
  ["sums in parentheses", k => main(`let o = ${nest(k, "1", x => `(1 + ${x} + 1)`)}`), 83, "accepted", [1000]],
  ["typed arrows", k => main(`let o = ${nest(k, "1", x => `(v: number) => ${x}`)}`), 250, "accepted", [1000]],
];
for (const [name, text, k, want, far] of shapes) {
  add("nest", `${name} ${k} (the limit)`, text(k), want);
  add("nest", `${name} ${k + 1} (one past)`, text(k + 1), DEEP);
  for (const n of far) add("nest", `${name} ${n}`, text(n), DEEP);
}
// chains through names: 2 inferences a function (its call, its summary), 3 a closure bound by `let`
const closureChain = n => main(Array.from({ length: n }, (_, i) => i ? `let c${i} = (g: () => void) => c${i - 1}(g)` : `let c0 = (g: () => void) => g()`).join("; ") + `; c${n - 1}(bump)`);
const fnChain = n => ({ "/app/lib.rx": leaf + fchain(n), "/app/main.rx": loop(", h0", "h0(bump)") });
for (const n of [16, 32, 64, 128]) add("chain", `fn chain ${n}`, fnChain(n), C3);
for (const n of [129, 400, 1000, 3000, 10000]) add("chain", `fn chain ${n}`, fnChain(n), "ANALYSIS_TOO_DEEP");
add("chain", "fn chain 128, ignored", { "/app/lib.rx": leaf + fchain(128).replace("=> f()", "=> 0"), "/app/main.rx": loop(", h0", "h0(bump)") }, "accepted");
for (const n of [30, 84]) add("chain", `closure chain ${n}`, closureChain(n), C3);
for (const n of [85, 200, 1000]) add("chain", `closure chain ${n}`, closureChain(n), "ANALYSIS_TOO_DEEP");
// two inferences a level (the name, its record): 127 levels are the deepest read, 128 are refused (the baseline accepted them)
for (const [n, want] of [[64, "accepted"], [127, "accepted"], [128, "ANALYSIS_TOO_DEEP"]]) add("cost", `records ${n} deep`, { "/app/lib.rx": chain(n, i => `a${i} = { x: a${i - 1}, y: a${i - 1} }`), "/app/main.rx": user }, want);
add("cost", "copies 14 deep", { "/app/lib.rx": chain(14, i => `a${i} = on ? { ...a${i - 1}, k${i}: [] } : a${i - 1}`), "/app/main.rx": user }, "accepted");

const pick = filter ? cases.filter(c => c.id.includes(filter) || c.group === filter) : cases;
const crate = c => {
  const t0 = performance.now();
  const r = spawnSync(bin, ["conform"], { input: JSON.stringify([{ id: c.id, entry: "/app/main.rx", files: c.files, spa: true }]), maxBuffer: 1 << 30, timeout: TMO, killSignal: "SIGKILL" });
  const ms = Math.round(performance.now() - t0);
  if (r.signal) return { ms, verdict: r.signal === "SIGKILL" ? `killed after ${TMO} ms` : `crashed (${r.signal})`, note: r.stderr.toString().slice(-160) };
  if (r.status !== 0) return { ms, verdict: `exit ${r.status}`, note: r.stderr.toString().slice(-200) };
  const o = JSON.parse(r.stdout.toString())[0];
  if (o.error) return { ms, verdict: o.error.includes("nests more than") ? DEEP : "error: " + o.error.slice(0, 160) };
  return { ms, verdict: o.panic ? "panic: " + o.panic.slice(0, 160) : ([...new Set(o.diags.map(d => d.code))].sort().join(",") || "accepted") };
};
const ref = c => {
  const file = (process.env.TMPDIR ?? "/tmp") + `/stress-${process.pid}.json`;
  writeFileSync(file, JSON.stringify(c.files));
  const code = `import { readFileSync } from "node:fs";
const { loadModules } = await import(${JSON.stringify(root + "/ref/src/modules.ts")});
const { checkModules } = await import(${JSON.stringify(root + "/ref/src/check.ts")});
const files = JSON.parse(readFileSync(${JSON.stringify(file)}, "utf8"));
const t0 = performance.now();
let out;
try { const r = checkModules(loadModules("/app/main.rx", p => files[p]), true); out = [...new Set(r.diags.map(d => d.code))].sort().join(",") || "accepted"; }
catch (e) { out = e?.code === "NESTING_TOO_DEEP" || /nests more than/.test(e?.message) ? "NESTING_TOO_DEEP" : "threw: " + (e instanceof RangeError ? "RangeError " : "") + String(e.message).slice(0, 120); }
console.log(JSON.stringify({ verdict: out, ms: Math.round(performance.now() - t0) }));`;
  const t0 = performance.now();
  const r = spawnSync(process.execPath, ["--max-old-space-size=4096", "--input-type=module", "-e", code], { timeout: TMO, killSignal: "SIGKILL", maxBuffer: 1 << 26 });
  const ms = Math.round(performance.now() - t0);
  rmSync(file, { force: true });
  if (r.signal) return { ms, verdict: `killed after ${TMO} ms` };
  try { return JSON.parse(r.stdout.toString().trim().split("\n").pop()); } catch { return { ms, verdict: `exit ${r.status}: ` + r.stderr.toString().slice(-160) }; }
};
const rows = [];
for (const c of pick) {
  const load = loadavg()[0].toFixed(1);
  const rc = argv.includes("--ref-only") ? undefined : crate(c);
  const rf = argv.includes("--rust-only") ? undefined : ref(c);
  const ok = (!rc || rc.verdict === c.want) && (!rf || rf.verdict === c.want);
  const row = { group: c.group, id: c.id, want: c.want, load, crate: rc, ref: rf, ok };
  rows.push(row);
  console.log(`${ok ? "ok  " : "BAD "} ${c.id.padEnd(48)} load ${load.padStart(4)}  crate ${rc ? `${String(rc.ms).padStart(6)} ms ${rc.verdict}` : "-"}  ref ${rf ? `${String(rf.ms).padStart(6)} ms ${rf.verdict}` : "-"}${rc?.note ? "  [" + rc.note.replace(/\s+/g, " ").slice(-90) + "]" : ""}`);
}
if (process.env.OUT) writeFileSync(process.env.OUT, JSON.stringify(rows, null, 1));
process.exit(rows.every(r => r.ok) ? 0 : 1);
