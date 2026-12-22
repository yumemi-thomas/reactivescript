// The CP-9 rows this round added to compiler/test/safety.mjs, run against any build: the same refusal line far past
// the limits in both checkers, and refusing a 10,000-fn or 1,000-closure chain in under 3 s. From the repository root:
//   [ROOT=<checkout whose ref/ to use>] [RXC=<rxc>] node eval/results/callback-followups-2-2026-12-18/cp9-rows.mjs
import { execFileSync } from "node:child_process";
const root = process.env.ROOT ?? process.cwd(), bin = process.env.RXC ?? root + "/compiler/target/release/rxc";
const { loadModules } = await import(root + "/ref/src/modules.ts");
const { checkModules } = await import(root + "/ref/src/check.ts");
const leaf = "export source count := 0\nexport action bump() { count := count + 1 }\nexport fn apply(f: () => void) => f()\nexport fn defer(f: () => void) => () => f()\n";
const app = s => `import { count, bump, apply, defer, h0 } from "./lib.rx"\nexport default component App() {\n  effect (count) { if ($0 < 4) { ${s} } }\n  <p>{count}</p>\n}\n`;
const fns = m => Array.from({ length: m }, (_, i) => i === m - 1 ? `export fn h${i}(f: () => void) => f()` : `export fn h${i}(f: () => void) => h${i + 1}(f)`).join("\n") + "\n";
const lib = (m = 1) => ({ "lib.rx": leaf + fns(m) });
const closures = n => Array.from({ length: n }, (_, i) => i ? `let c${i} = (g: () => void) => c${i - 1}(g)` : `let c0 = (g: () => void) => g()`).join(";\n ") + `; c${n - 1}(bump)`;
const records = n => ({ "lib.rx": `export fn f(p, on) {\n  a0 = p\n${Array.from({ length: n }, (_, i) => `  a${i + 1} = { x: a${i}, y: a${i} }\n`).join("")}  a${n}\n}\n` });
const user = `import { f } from "./lib.rx"\nexport default component App() {\n  x = f([1], true)\n  <p>{x ? "a" : "b"}</p>\n}\n`;
const rows = [];
for (const n of [200, 400, 1000]) rows.push([`fn chain ${n}`, { ...lib(n), "main.rx": app("h0(bump)") }]);
for (const n of [86, 200]) rows.push([`closure chain ${n}`, { ...lib(), "main.rx": app(closures(n)) }]);
for (const n of [127, 128, 200]) rows.push([`records ${n} deep`, { ...records(n), "main.rx": user }]);
rows.push(["fn chain 10000 (timed)", { ...lib(10000), "main.rx": app("h0(bump)") }], ["closure chain 1000 (timed)", { ...lib(), "main.rx": app(closures(1000)) }]);
let bad = 0;
for (const [id, files] of rows) {
  let t = Date.now();
  const [r] = JSON.parse(execFileSync(bin, ["conform"], { input: JSON.stringify([{ id, entry: "main.rx", files }]), maxBuffer: 1 << 28 }));
  const crateMs = Date.now() - t;
  t = Date.now();
  let ref;
  try { ref = checkModules(loadModules("main.rx", f => files[f]), false).diags; } catch (e) { ref = [{ code: "THROW " + e.message.slice(0, 60), line: 0 }]; }
  const refMs = Date.now() - t;
  const show = ds => ds.map(d => `${d.code}@${d.line}`).join(",") || "accepted";
  const same = show(r.diags) === show(ref), fast = !id.includes("timed") || (crateMs < 3000 && refMs < 3000);
  if (!same || !fast) bad++;
  console.log(`${same && fast ? "ok " : "BAD"} ${id.padEnd(28)} crate ${show(r.diags)} ${crateMs} ms | ref ${show(ref)} ${refMs} ms`);
}
console.log(`${bad} bad of ${rows.length}, load ${execFileSync("sysctl", ["-n", "vm.loadavg"], { encoding: "utf8" }).trim()}`);
