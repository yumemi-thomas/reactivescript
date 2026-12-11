// node summary.mjs <results.json>: totals over the units of a run, per arm.
import { readFileSync } from "node:fs";
const r = JSON.parse(readFileSync(process.argv[2], "utf8")).filter(u => !u.error);
const sum = f => Math.round(r.reduce((a, u) => a + f(u), 0) * 100) / 100;
const med = xs => { const s = [...xs].sort((a, b) => a - b); return s[(s.length - 1) >> 1]; };
console.log(`units ${r.length} (errors: ${JSON.parse(readFileSync(process.argv[2], "utf8")).filter(u => u.error).length}), tasks ${new Set(r.map(u => u.id)).size}`);
console.log(`rx-tsc diagnostics ${sum(u => u.base.length)}`);
for (const k of ["ts7", "tsrs"]) console.log(`${k}: diagnostics ${sum(u => u[k].n)}, same place ${sum(u => u[k].same)}, same code+message elsewhere ${sum(u => u[k].moved.length)}, only rx-tsc ${sum(u => u[k].onlyBase.length)}, only ${k} ${sum(u => u[k].onlyOther.length)}`);
for (const k of ["base", "ts7", "tsrs"]) console.log(`${k}: sum warm wall ${sum(u => u.time[k].warmWall)} s, sum warm cpu ${sum(u => u.time[k].warmCpu)} s, sum cold wall ${sum(u => u.time[k].coldWall)} s, median warm wall ${med(r.map(u => u.time[k].warmWall))} s, median rss ${med(r.map(u => u.time[k].rssMB))} MB`);
console.log(`store only: sum wall ${sum(u => u.time.storeOnly?.wall ?? 0)} s, cpu ${sum(u => u.time.storeOnly?.cpu ?? 0)} s`);
console.log(`build (store + materialize): sum wall ${sum(u => u.time.build.wall)} s, cpu ${sum(u => u.time.build.cpu)} s`);
const st = k => sum(u => u.stats?.[k] ?? 0);
console.log(`segments: verbatim ${st("verbatim")} (bad text ${st("verbatimBadText")}, nested ${st("verbatimNested")}), atoms ${st("atoms")} (nesting a finer segment ${st("atomsNested")}, empty ${st("atomsEmpty")}, dropped ${st("atomsDropped")}), atom pieces ${st("atomPieces")}, segments written ${st("segments")}`);
console.log(`materialized files ${sum(u => u.stats?.materialized?.length ?? 0)}, not materialized ${sum(u => u.stats?.notMaterialized?.length ?? 0)}: ${[...new Set(r.flatMap(u => u.stats?.notMaterialized ?? []))].slice(0, 8).join(" ; ")}`);
console.log(`varies: ${r.filter(u => u.varies.length).map(u => `${u.id}/${u.k}:${u.varies}`).join(" ") || "none"}`);
