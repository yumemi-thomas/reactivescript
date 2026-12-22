// The reference checker's time on the 40 largest modules of ports/ and examples/, the earlier checkout and this one in turn, best of three
// (wall in this process). node …/reference-time.mjs <before checkout>
import { execFileSync } from "node:child_process"; import { statSync } from "node:fs";
const files = execFileSync("find", ["ports", "examples", "-name", "*.rx", "-path", "*src*", "-not", "-path", "*/node_modules/*", "-not", "-path", "*/dist/*", "-not", "-path", "*/.*/*", "-not", "-name", "*.d.rx"], { encoding: "utf8" }).trim().split("\n").sort((a, b) => statSync(b).size - statSync(a).size).slice(0, 40);
const load = () => execFileSync("sysctl", ["-n", "vm.loadavg"], { encoding: "utf8" }).trim(), run = {};
for (const [k, r] of [["before", process.argv[2]], ["after", process.cwd()]]) { const { loadModules } = await import(r + "/ref/src/modules.ts"), { checkModules } = await import(r + "/ref/src/check.ts"), { readDisk } = await import(r + "/ref/disk.ts"); run[k] = f => { const t = performance.now(); checkModules(loadModules(process.cwd() + "/" + f, readDisk), false); return performance.now() - t; }; }
const sum = { before: 0, after: 0 }, start = load();
for (const f of files) { let ms; try { const once = () => ({ before: run.before(f), after: run.after(f) }); const r = [once(), once(), once()]; ms = { before: Math.min(...r.map(x => x.before)), after: Math.min(...r.map(x => x.after)) }; } catch (e) { console.log(f, "left out:", e.code ?? e.message.slice(0, 80)); continue; } sum.before += ms.before; sum.after += ms.after; console.log(f, Math.round(ms.before), "->", Math.round(ms.after)); }
console.log("sum ms", Math.round(sum.before), "->", Math.round(sum.after), "load", start, load());
