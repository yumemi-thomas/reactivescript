// Before/after timing of the crate on the bounds shapes (eval/results/callback-bounds-2026-12-18): each case runs through
// `rxc conform` with each binary in turn, alternating, N times (default 7); the median is reported with the load average
// at the start. Run from the repository root:
//   node eval/results/callback-bounds-2026-12-18/timing.mjs <before rxc> <after rxc> [N]
import { spawnSync } from "node:child_process";
import { loadavg } from "node:os";
const [before, after, n = "7"] = process.argv.slice(2);
const chain = (k, line) => `export fn f(p, on) {\n  a0 = p\n${Array.from({ length: k }, (_, i) => `  ${line(i + 1)}\n`).join("")}  a${k}\n}\n`;
const user = `import { f } from "./lib.rx"\nexport default component App() {\n  x = f([1], true)\n  <p>{x ? "a" : "b"}</p>\n}\n`;
const leaf = "export source count := 0\nexport action bump() { count := count + 1 }\nexport source kept: (() => number)[] := []\nexport action register(read: () => number) { kept := [...kept, read] }\nexport fn apply(f: () => void) => f()\n";
const loop = (names, s) => `import { count, bump, apply, register, kept${names} } from "./lib.rx"\nexport default component App() {\n  effect (count) { if ($0 < 4) { ${s} } }\n  <p>{count}{kept.length}</p>\n}\n`;
const nest = (k, s) => { for (let i = 0; i < k; i++) s = `apply(() => ${s})`; return s; };
const ks = k => Array.from({ length: k }, (_, i) => "k" + i), rec = (k, v) => ks(k).reduceRight((s, x) => `{${x}: ${s}}`, v);
const cases = {
  "records 64 deep (existing)": { "/app/lib.rx": chain(64, i => `a${i} = { x: a${i - 1}, y: a${i - 1} }`), "/app/main.rx": user },
  "copies 14 deep (existing)": { "/app/lib.rx": chain(14, i => `a${i} = on ? { ...a${i - 1}, k${i}: [] } : a${i - 1}`), "/app/main.rx": user },
  "closures 40 deep": { "/app/lib.rx": leaf, "/app/main.rx": loop("", nest(40, "apply(bump)")) },
  "a chain of 130 actions": { "/app/lib.rx": leaf + Array.from({ length: 130 }, (_, i) => `export action q${i}(f: () => void) { ${i === 129 ? "f()" : `q${i + 1}(f)`} }`).join("\n") + "\n", "/app/main.rx": loop(", q0", "q0(bump)") },
  "a chain of 400 actions": { "/app/lib.rx": leaf + Array.from({ length: 400 }, (_, i) => `export action q${i}(f: () => void) { ${i === 399 ? "f()" : `q${i + 1}(f)`} }`).join("\n") + "\n", "/app/main.rx": loop(", q0", "q0(bump)") },
  "fields 48 deep": { "/app/lib.rx": leaf + `export action reach(o: any) { o.${ks(48).join(".")}() }\n`, "/app/main.rx": loop(", reach", `let o = ${rec(48, "bump")}; reach(o)`) },
  "one of 400 fields": { "/app/lib.rx": leaf + "export action reach(o: any) { o.w200() }\n", "/app/main.rx": loop(", reach", `let o = {${Array.from({ length: 400 }, (_, i) => `w${i}: ${i === 200 ? "bump" : "() => 0"}`).join(", ")}}; reach(o)`) },
};
const time = (bin, files) => {
  const t0 = performance.now();
  const r = spawnSync(bin, ["conform"], { input: JSON.stringify([{ id: "x", entry: "/app/main.rx", files, spa: true }]), maxBuffer: 1 << 30, timeout: 120000, killSignal: "SIGKILL" });
  const ms = performance.now() - t0;
  const o = r.status === 0 ? JSON.parse(r.stdout.toString())[0] : { error: "killed" };
  return { ms, verdict: o.error ?? ([...new Set((o.diags ?? []).map(d => d.code))].join(",") || "accepted") };
};
const median = xs => [...xs].sort((a, b) => a - b)[Math.floor(xs.length / 2)];
const out = [];
for (const [id, files] of Object.entries(cases)) {
  const load = loadavg()[0].toFixed(1), b = [], a = [];
  let vb, va;
  for (let i = 0; i < +n; i++) { const x = time(before, files); b.push(x.ms); vb = x.verdict; const y = time(after, files); a.push(y.ms); va = y.verdict; }
  const row = { id, load, beforeMs: Math.round(median(b)), afterMs: Math.round(median(a)), before: vb, after: va };
  out.push(row);
  console.log(JSON.stringify(row));
}
