// Bounds of the analysis (spec/14-analysis.md §9.5): what a module exports stays small and is computed in bounded time,
// whatever the program's shape, and it is the same text in the crate and ref/. Each case is checked by both; the signatures
// are compared byte for byte, their size and the crate's CPU time against a budget.
//
//   - a chain of choices of copies (`aN = on ? { ...aPrev, kN: [] } : aPrev`, 14 deep): 2.52 MB of signature before
//     (one parameter path per subset of the copies), now one path per parameter;
//   - a chain of records that hold the last one twice (`aN = { x: aPrev, y: aPrev }`, 64 deep): 2^n nodes before, now at
//     most `MAX_NODES` per value (value.ts `bounded`), and each equation inferred once (`factoryInf`);
//   - an exported function's record reached through two modules (`getBoth() => ({ cmd: save, list: roles })`): its facts
//     cross both signatures (R-f-6, W-1a);
//   - a signature read in place (MO-9) whose value lists its keys in another order: the same facts, the same printed text.
//
// Usage: node --experimental-strip-types bounds.ts   (NO_BUILD=1 skips cargo; RXC=<binary>)
import { execFileSync, spawnSync } from "node:child_process";
import { join } from "node:path";
import { existsSync } from "node:fs";
import { fileURLToPath } from "node:url";
import { loadModules } from "./src/modules.ts";
import { checkModules } from "./src/check.ts";
import { printSignature } from "./src/signature.ts";

const root = join(fileURLToPath(new URL(".", import.meta.url)), "..");
if (!process.env.NO_BUILD && !process.env.RXC) execFileSync("cargo", ["build", "--release", "--quiet", "--bin", "rxc"], { cwd: join(root, "compiler"), stdio: "inherit" });
const bin = process.env.RXC ?? join(root, "compiler/target/release/rxc");

type Files = Record<string, string>;
type Case = { id: string; files: Files; codes: string[]; sigKB?: number; crateMs?: number; same?: [string, string] };
const API = "export error Refused\nexport fn save(name: string): Promise<void> rejects(Refused)\nexport const roles: string[]";
const chain = (n: number, line: (i: number) => string) => `export fn f(p, on) {\n  a0 = p\n${Array.from({ length: n }, (_, k) => `  ${line(k + 1)}\n`).join("")}  a${n}\n}\n`;
const user = `import { f } from "./lib.rx"\nexport default component App() {\n  x = f([1], true)\n  <p>{x ? "a" : "b"}</p>\n}\n`;
const both = `import { save, roles } from "./api.js"\nexport fn getBoth() => ({ cmd: save, list: roles })\n`;
const again = `import { getBoth } from "./a.rx"\nexport fn again() => getBoth()\n`;
const app = (body: string) => `import { again } from "./b.rx"\nexport default component App() {\n  source note := ""\n  ${body}\n}\n`;
const drop = app(`<button onClick={() => { again().cmd("a"); note := "x" }}>{note}</button>`);
const mutate = app(`<p>{again().list.reverse().join(", ")}</p>`);
const sigOf = (fields: string) => `// a.rx — signature (09-modules MO-3). Sources are read-only to importers (MO-2).\nexport pure fn getBoth() value(${fields})\n`;
const canonical = `{"fields":[["cmd",{"effect":"io","rejects":["Refused"],"rejecting":true,"result":{"promise":["Refused"]}}],["list",{"effect":"io","rejects":["Error"],"shares":[true]}]]}`;
const reordered = `{"fields":[["cmd",{"result":{"promise":["Refused"]},"rejecting":true,"rejects":["Refused"],"effect":"io"}],["list",{"shares":[true],"rejects":["Error"],"effect":"io"}]]}`;
const inPlace = (sig: string, main: string): Files => ({ "/app/api.d.rx": API, "/app/a.d.rx": sig, "/app/b.rx": again, "/app/main.rx": main });

const cases: Case[] = [
  { id: "copies 14 deep", files: { "/app/lib.rx": chain(14, i => `a${i} = on ? { ...a${i - 1}, k${i}: [] } : a${i - 1}`), "/app/main.rx": user }, codes: [], sigKB: 10, crateMs: 200 },
  { id: "records 64 deep", files: { "/app/lib.rx": chain(64, i => `a${i} = { x: a${i - 1}, y: a${i - 1} }`), "/app/main.rx": user }, codes: [], sigKB: 10, crateMs: 200 },
  { id: "two modules: a dropped command", files: { "/app/api.d.rx": API, "/app/a.rx": both, "/app/b.rx": again, "/app/main.rx": drop }, codes: ["REJECTION_DROPPED"] },
  { id: "two modules: a shared list changed", files: { "/app/api.d.rx": API, "/app/a.rx": both, "/app/b.rx": again, "/app/main.rx": mutate }, codes: ["MUTATION_IN_PLACE"] },
  { id: "two modules: a copy", files: { "/app/api.d.rx": API, "/app/a.rx": both, "/app/b.rx": again, "/app/main.rx": app(`<p>{again().list.toReversed().join(", ")}</p>`) }, codes: [] },
  { id: "read in place, keys as printed", files: inPlace(sigOf(canonical), drop), codes: ["REJECTION_DROPPED"] },
  { id: "read in place, keys reordered", files: inPlace(sigOf(reordered), drop), codes: ["REJECTION_DROPPED"], same: ["read in place, keys as printed", "/app/b.rx"] },
  { id: "read in place, keys reordered: the list", files: inPlace(sigOf(reordered), mutate), codes: ["MUTATION_IN_PLACE"] },
  // eval/results/callback-bounds-2026-12-18: callbacks past the old limits of the callback analysis, refused within budget
  ...callbackBounds(),
];
function callbackBounds(): Case[] {
  const leaf = "export source count := 0\nexport action bump() { count := count + 1 }\nexport source kept: (() => number)[] := []\nexport action register(read: () => number) { kept := [...kept, read] }\nexport fn apply(f: () => void) => f()\n";
  const loop = (s: string) => `import { count, bump, apply, register, kept } from "./lib.rx"\nexport default component App() {\n  effect (count) { if ($0 < 4) { ${s} } }\n  <p>{count}{kept.length}</p>\n}\n`;
  const nest = (n: number, s: string) => { for (let i = 0; i < n; i++) s = `apply(() => ${s})`; return s; };
  const ks = (n: number) => Array.from({ length: n }, (_, i) => "k" + i), rec = (n: number, v: string) => ks(n).reduceRight((s, k) => `{${k}: ${s}}`, v);
  const cs = (files: Files, codes: string[], id: string, crateMs: number): Case => ({ id, files, codes, sigKB: 64, crateMs });
  const lib = (more = "") => ({ "/app/lib.rx": leaf + more });
  return [
    cs({ ...lib(), "/app/main.rx": loop(nest(40, "apply(bump)")) }, ["EFFECT_WRITES_OWN_SOURCE"], "callback: closures 40 deep", 1500),
    cs({ ...lib(`export fn deep(f: () => void) => ${nest(40, "f()")}\n`), "/app/main.rx": loop("deep(bump)").replace("apply, ", "apply, deep, ") }, ["EFFECT_WRITES_OWN_SOURCE"], "callback: an fn's closures 40 deep", 1500),
    cs({ ...lib(Array.from({ length: 130 }, (_, i) => `export action q${i}(f: () => void) { ${i === 129 ? "f()" : `q${i + 1}(f)`} }`).join("\n") + "\n"), "/app/main.rx": loop("q0(bump)").replace("apply, ", "apply, q0, ") }, ["EFFECT_WRITES_OWN_SOURCE"], "callback: a chain of 130 actions", 1000),
    cs({ ...lib(`export action reach(o: any) { o.${ks(48).join(".")}() }\n`), "/app/main.rx": loop(`let o = ${rec(48, "bump")}; reach(o)`).replace("apply, ", "apply, reach, ") }, ["EFFECT_WRITES_OWN_SOURCE"], "callback: fields 48 deep", 1000),
    cs({ ...lib(`export action reach(o: any) { ${ks(64).map((k, i) => `let m${i} = ${i ? "m" + (i - 1) : "o"}.${k}`).join("; ")}; m63() }\n`), "/app/main.rx": loop(`reach(${rec(64, "bump")})`).replace("apply, ", "apply, reach, ") }, ["EFFECT_WRITES_OWN_SOURCE"], "callback: 64 member aliases", 1000),
    cs({ ...lib(), "/app/main.rx": loop(["let a0 = (g: () => void) => g()", ...Array.from({ length: 64 }, (_, i) => `let a${i + 1} = a${i}`), "a64(bump)"].join("; ")) }, ["EFFECT_WRITES_OWN_SOURCE"], "callback: 64 closure aliases", 1000),
    cs({ ...lib(`export action reach(o: any) { o.w200() }\n`), "/app/main.rx": loop(`let o = {${Array.from({ length: 400 }, (_, i) => `w${i}: ${i === 200 ? "bump" : "() => 0"}`).join(", ")}}; reach(o)`).replace("apply, ", "apply, reach, ") }, ["EFFECT_WRITES_OWN_SOURCE"], "callback: one of 400 fields", 1000),
    cs({ ...lib(`export action reach(o: any) { let x = o }\n`), "/app/main.rx": loop(`let o = ${rec(48, "bump")}; reach(o)`).replace("apply, ", "apply, reach, ") }, [], "callback: fields 48 deep, never called", 1000),
  ];
}

const refRun = (files: Files) => {
  const t0 = performance.now();
  const set = loadModules("/app/main.rx", p => files[p]);
  const r = checkModules(set, true);
  return { ms: performance.now() - t0, codes: [...new Set(r.diags.map(d => d.code))].sort(), sigs: Object.fromEntries(set.order.map(p => [p, printSignature(r.sigs.get(p)!)])) as Record<string, string> };
};
// (2026-12-18, eval/results/callback-followups-2026-12-18) the crate's time is the CPU time its process used (user + sys,
// from POSIX `time -p`), not the wall clock: on a machine running other builds the wall clock measured the queue — the
// 64-deep records took 119 ms alone and 200–313 ms beside other work, with the same CPU time. Where `/usr/bin/time` is
// missing, the wall clock. A run over its budget is measured twice more and the least counts (a budget bounds the
// work, not a scheduler's delay).
const timer = existsSync("/usr/bin/time") ? "/usr/bin/time" : undefined;
const crateOnce = (files: Files) => {
  const t0 = performance.now();
  const input = JSON.stringify([{ id: "x", entry: "/app/main.rx", files, spa: true }]);
  const r = timer
    ? spawnSync(timer, ["-p", bin, "conform"], { input, maxBuffer: 1 << 30, timeout: 60_000, killSignal: "SIGKILL" })
    : spawnSync(bin, ["conform"], { input, maxBuffer: 1 << 30, timeout: 60_000, killSignal: "SIGKILL" });
  const wall = performance.now() - t0;
  const cpu = timer ? ["user", "sys"].map(k => Number(r.stderr.toString().match(new RegExp(`^${k}\\s+([\\d.]+)`, "m"))?.[1] ?? NaN)).reduce((a, b) => a + b, 0) * 1000 : NaN;
  const ms = Number.isNaN(cpu) ? wall : cpu;
  if (r.status !== 0) return { ms, wall, codes: [`crate failed (${r.signal ?? r.status})`], sigs: {} as Record<string, string> };
  const o = JSON.parse(r.stdout.toString())[0];
  if (o.error || o.panic) return { ms, wall, codes: [`crate: ${o.error ?? o.panic}`], sigs: {} as Record<string, string> };
  return { ms, wall, codes: [...new Set((o.diags as { code: string }[]).map(d => d.code))].sort(), sigs: o.sigs as Record<string, string> };
};
const crateRun = (files: Files, budget?: number) => {
  let best = crateOnce(files);
  for (let i = 0; i < 2 && budget !== undefined && best.ms > budget; i++) { const again = crateOnce(files); if (again.ms < best.ms) best = again; }
  return best;
};

let fails = 0;
const seen = new Map<string, { ref: Record<string, string>; crate: Record<string, string> }>();
for (const c of cases) {
  const ref = refRun(c.files), crate = crateRun(c.files, c.crateMs);
  seen.set(c.id, { ref: ref.sigs, crate: crate.sigs });
  const problems: string[] = [];
  const want = [...c.codes].sort().join(",");
  if (ref.codes.join(",") !== want) problems.push(`ref: ${ref.codes.join(",") || "accepted"}, expected ${want || "accepted"}`);
  if (crate.codes.join(",") !== want) problems.push(`crate: ${crate.codes.join(",") || "accepted"}, expected ${want || "accepted"}`);
  for (const p of Object.keys(ref.sigs)) if (!p.endsWith(".d.rx") && ref.sigs[p] !== crate.sigs[p]) problems.push(`signature of ${p} differs (ref ${ref.sigs[p]?.length} bytes, crate ${crate.sigs[p]?.length})`);
  const kb = Math.max(...Object.values(crate.sigs).map(s => s.length)) / 1024;
  if (c.sigKB !== undefined && kb > c.sigKB) problems.push(`signature ${kb.toFixed(1)} KB > ${c.sigKB} KB`);
  if (c.crateMs !== undefined && crate.ms > c.crateMs) problems.push(`crate ${crate.ms.toFixed(0)} ms ${timer ? "CPU" : "wall"} > ${c.crateMs} ms`);
  if (c.same) {
    const other = seen.get(c.same[0]);
    if (other?.ref[c.same[1]] !== ref.sigs[c.same[1]] || other?.crate[c.same[1]] !== crate.sigs[c.same[1]]) problems.push(`${c.same[1]}'s signature is not the one "${c.same[0]}" gives`);
  }
  console.log(`${problems.length ? "FAIL" : "ok  "} ${c.id}: ${want || "accepted"}, largest signature ${kb.toFixed(1)} KB, crate ${crate.ms.toFixed(0)} ms ${timer ? `CPU (${crate.wall.toFixed(0)} ms wall)` : "wall"}, ref ${ref.ms.toFixed(0)} ms${problems.map(p => `\n  ${p}`).join("")}`);
  if (problems.length) fails++;
}
console.log(`${cases.length - fails}/${cases.length} bounds cases`);
process.exit(fails ? 1 : 0);
