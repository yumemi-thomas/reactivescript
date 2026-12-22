// ANALYSIS_TOO_DEEP (11 CP-9b): which split of a chain past the limit is checked. A chain of 200 fns, and records 200
// deep, in one module, in two halves of one module, and across two modules. Both checkers. From the repository root:
// node eval/results/callback-followups-2026-12-18/split.mjs
import { spawnSync } from "node:child_process";
import { loadModules } from "../../../ref/src/modules.ts";
import { checkModules } from "../../../ref/src/check.ts";
const bin = new URL("../../../compiler/target/release/rxc", import.meta.url).pathname;
const leaf = "export source count := 0\nexport action bump() { count := count + 1 }\n";
const hs = (p, m, next) => Array.from({ length: m }, (_, i) => i === m - 1 ? (next ? `export fn ${p}${i}(f: () => void) => ${next}(f)` : `export fn ${p}${i}(f: () => void) => f()`) : `export fn ${p}${i}(f: () => void) => ${p}${i + 1}(f)`).join("\n") + "\n";
const app = `import { count, bump, h0 } from "./lib.rx"\nexport default component App() {\n  effect (count) { if ($0 < 4) { h0(bump) } }\n  <p>{count}</p>\n}\n`;
const recs = (name, k, from, line) => `export fn ${name}(p, on) {\n  a0 = ${from}\n${Array.from({ length: k }, (_, i) => `  ${line(i + 1)}\n`).join("")}  a${k}\n}\n`;
const user = `import { f } from "./lib.rx"\nexport default component App() {\n  x = f([1], true)\n  <p>{x ? "a" : "b"}</p>\n}\n`;
const cases = {
  "fn chain 200, one module": { "/app/lib.rx": leaf + hs("h", 200), "/app/main.rx": app },
  "fn chain 200, two modules of 100": { "/app/lib.rx": leaf + 'import { g0 } from "./lib2.rx"\n' + hs("h", 100, "g0"), "/app/lib2.rx": hs("g", 100), "/app/main.rx": app },
  "fn chain 200, two halves in one module": { "/app/lib.rx": leaf + hs("h", 100, "g0") + hs("g", 100), "/app/main.rx": app },
  "records 200, one fn": { "/app/lib.rx": recs("f", 200, "p", i => `a${i} = { x: a${i - 1}, y: a${i - 1} }`), "/app/main.rx": user },
  "records 200, two fns": { "/app/lib.rx": recs("g", 100, "p", i => `a${i} = { x: a${i - 1}, y: a${i - 1} }`) + recs("f", 100, "g(p, on)", i => `a${i} = { x: a${i - 1}, y: a${i - 1} }`), "/app/main.rx": user },
  "records 200, two modules": { "/app/lib.rx": 'import { g } from "./lib2.rx"\n' + recs("f", 100, "g(p, on)", i => `a${i} = { x: a${i - 1}, y: a${i - 1} }`), "/app/lib2.rx": recs("g", 100, "p", i => `a${i} = { x: a${i - 1}, y: a${i - 1} }`), "/app/main.rx": user },
};
for (const [id, files] of Object.entries(cases)) {
  const t = Date.now();
  const r = spawnSync(bin, ["conform"], { input: JSON.stringify([{ id, entry: "/app/main.rx", files, spa: true }]), maxBuffer: 1 << 30, timeout: 60000 });
  const out = JSON.parse(r.stdout)[0]; const rt = Date.now() - t;
  const t2 = Date.now(); let ref; try { ref = checkModules(loadModules("/app/main.rx", f => files[f]), true).diags.map(d => d.code); } catch (e) { ref = ["threw " + e.message.slice(0, 40)]; }
  console.log(id.padEnd(40), "crate", rt, "ms", JSON.stringify([...new Set(out.diags?.map(d => d.code) ?? [out.error])]), " ref", Date.now() - t2, "ms", JSON.stringify([...new Set(ref)]));
}
