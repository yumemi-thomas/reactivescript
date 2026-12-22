// The cost the declared-type shortcuts do not remove (eval/results/callback-followups-2-2026-12-18): examples/todos.rx,
// as written, with its sources' types taken out (todos-untyped-sources.rx), and with its actions' parameter types taken
// out too (todos-untyped.rx). Each file five times by each build, one after the other, best of five, CPU for the crate
// (/usr/bin/time) and wall for the reference (in this process). From the repository root:
//   node eval/results/callback-followups-2-2026-12-18/untyped/time.mjs <before rxc> <before checkout>
import { spawnSync, execFileSync } from "node:child_process";
const [beforeRxc, beforeRoot] = process.argv.slice(2);
const here = import.meta.dirname, root = process.cwd();
const files = [root + "/examples/todos.rx", here + "/todos-untyped-sources.rx", here + "/todos-untyped.rx"];
const cpu = (rxc, f) => { const p = spawnSync("/usr/bin/time", ["-p", rxc, "check", "--json", f], { encoding: "utf8" }); return Math.round(Number(/^user +([0-9.]+)/m.exec(p.stderr)[1]) * 1000 + Number(/^sys +([0-9.]+)/m.exec(p.stderr)[1]) * 1000); };
const refs = {};
for (const [k, r] of [["before", beforeRoot], ["after", root]]) {
  const { loadModules } = await import(r + "/ref/src/modules.ts"), { checkModules } = await import(r + "/ref/src/check.ts"), { readDisk } = await import(r + "/ref/disk.ts");
  refs[k] = f => { const t = performance.now(); checkModules(loadModules(f, readDisk), false); return Math.round(performance.now() - t); };
}
console.log("load", execFileSync("sysctl", ["-n", "vm.loadavg"], { encoding: "utf8" }).trim());
for (const f of files) {
  const best = g => Math.min(...Array.from({ length: 5 }, g));
  console.log(f.replace(root + "/", ""), "| crate CPU ms before", best(() => cpu(beforeRxc, f)), "after", best(() => cpu(root + "/compiler/target/release/rxc", f)),
    "| reference ms before", best(() => refs.before(f)), "after", best(() => refs.after(f)));
}
console.log("load", execFileSync("sysctl", ["-n", "vm.loadavg"], { encoding: "utf8" }).trim());
