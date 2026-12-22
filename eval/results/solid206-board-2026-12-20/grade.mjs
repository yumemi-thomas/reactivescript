// Run from the extracted upstream eval directory. Each process owns one desk.
import { cpSync, readFileSync, writeFileSync, mkdirSync } from "node:fs";
import { resolve } from "node:path";
import { spawnSync } from "node:child_process";
import assert from "node:assert/strict";
const [stack, id, src] = process.argv.slice(2);
const round = "results/round19-board-v2-2026-12-19";
const arm = stack === "react" ? "react" : "rx";
const dir = resolve("work", stack, id);
const file = resolve("scores", stack, id + ".json");
mkdirSync(resolve("scores", stack), {recursive:true});
const harness = name => import(resolve("harness", name + ".mjs"));
const {scaffold} = await harness("scaffold");
const {check} = await harness("check");
const {runFile} = await harness("test");
scaffold("board", arm, dir, {brief:"plain", reference:id === "reference"});
if (id !== "reference") cpSync(src || round + "/apps/" + id, dir + "/src", {recursive:true});
const report = {stack, id};
const save = () => writeFileSync(file, JSON.stringify(report, null, 2) + "\n");
const start = performance.now();
report.check = check(dir);
report.check.ms = Math.round(performance.now()-start);
save();
const failed = [];
for (const [name, count] of Object.entries({visible:26,hidden:45,"hidden-overlap":26,"hidden-limit":3})) {
  const {build, results} = await runFile(dir, "tasks/board/" + name + ".mjs");
  if (!build.ok) { report.build = build; save(); process.exit(0); }
  assert.equal(results.length, count);
  report[name] = results.filter(r=>!r.ok).map(({name,error})=>({name,error}));
  if (name !== "visible") failed.push(...report[name].map(r=>r.name));
  save();
}
const holds = new Set();
if (failed.length) {
  const probes = readFileSync(round+"/probes/board-rx-opus-1.txt","utf8").matchAll(/^== probe (.+)$/gm);
  for (const [,probe] of probes) {
    const tests = (await import(resolve(probe))).default;
    if (!tests.some(t=>failed.includes(t.name.replace(/^HOLD /,"")))) continue;
    const {build,results} = await runFile(dir,probe);
    assert.ok(build.ok);
    for (const r of results) if (r.ok && r.name.startsWith("HOLD ")) holds.add(r.name.slice(5));
  }
}
report.holds = failed.filter(t=>holds.has(t));
report.kept = failed.filter(t=>!holds.has(t) && !/after (the|its)? ?(board|archive|issues page|page) was left|answers after the page was left/.test(t));
save();
for (const mode of ["fuzz","limit"]) {
  const json = dir+"/"+mode+".json";
  const p = spawnSync(process.execPath, ["harness/fuzz-board.mjs",dir,"--seeds","20","--r15",...(mode==="limit"?["--limit"]:[]),"--json",json],{encoding:"utf8"});
  assert.equal(p.status,0,p.stderr);
  const res = JSON.parse(readFileSync(json));
  assert.ok(res.build && res.seeds===20);
  report[mode] = res.violations;
  save();
}
report.defects = report.kept.length + report.fuzz.length + report.limit.length;
report.gradeMs = Math.round(performance.now()-start);
save();
console.log(stack,id,report.defects);
