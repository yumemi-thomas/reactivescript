// What RX advises on a case's edited lines (advice is printed, never fails a build, and run.mjs does not record it):
//   MISUSE_OUT=<dir> node bench/misuse/lib/advice-of.mjs <app> <mode> <id,id,…> [out.json]
// Stages the app in a suffixed directory (so a run's stage is left alone), applies each case, checks every entry and
// reports the advice the control does not already have, by code, on the edit (±1 line) or elsewhere.
import { writeFileSync } from "node:fs";
import * as h from "./harness.mjs";
import { loadApp, loadCases } from "./apps.mjs";
const [appId, mode, ids, outFile] = process.argv.slice(2);
if (!appId || !mode || !ids) { console.error("usage: node lib/advice-of.mjs <app> <mode> <id,id,…> [out.json]"); process.exit(2); }
const snap = h.rxcSnapshot(); h.useRxc(snap.path); h.workspace();
const app = await loadApp(appId), spec = await loadCases(appId);
const { dir } = h.stage(app, mode, { suffix: "-advice" });
const adviceAll = () => { const xs = []; for (const e of app.entries) for (const d of h.check(dir, e, { spa: app.spa }).advice) if (!xs.some(x => x.code === d.code && x.file === d.file && x.line === d.line && x.msg === d.msg)) xs.push(d); return xs; };
app.prepare?.(dir);
const base = adviceAll();
const out = [];
for (const id of ids.split(",")) {
  const c = spec.cases.find(x => x.id === id) ?? spec.controls.find(x => x.id === id);
  if (!c) { out.push({ id, error: "no such case" }); continue; }
  const applied = h.applyEdits(dir, c.edits);
  try {
    app.prepare?.(dir);
    const d = h.delta(base, adviceAll());
    const fresh = d.fresh.map(x => ({ code: x.code, file: x.file, line: x.line, onEdit: h.onEdit(x, applied.ranges), msg: x.msg }));
    out.push({ id, advice: fresh });
    console.log(`${id}: ${fresh.map(x => `${x.code}${x.onEdit ? "@edit" : ""} ${x.msg.split(" — but only")[0].slice(0, 140)}`).join(" | ") || "no new advice"}`);
  } finally { applied.undo(); }
}
app.prepare?.(dir);
if (outFile) writeFileSync(outFile, JSON.stringify(out, null, 1));
