// Two runs compared (reproducibility): node bench/misuse/lib/compare.mjs <outA> <outB>, each a $MISUSE_OUT (the
// directory holding results/<mode>/<app>.json). Prints every case or control whose RX codes, TS codes or runtime outcome
// differ, and the controls' runtime checks; exits 1 when the RX or TS verdicts differ (runtime timing may differ).
// Every declaration mode either run has (2026-12-15: reviewed, generated and permissive — 870 rows, 690 cases and 180
// controls, for the full bench); a mode only one run has (a snapshot from before permissive) is named and not compared,
// and the rows compared are counted per mode, so a mode left out shows.
import { readFileSync, existsSync, readdirSync } from "node:fs";
import path from "node:path";
const [a, b] = process.argv.slice(2).map(d => path.resolve(d));
if (!a || !b) { console.error("usage: node lib/compare.mjs <outA> <outB>"); process.exit(2); }
const load = (out, mode, app) => { const f = path.join(out, "results", mode, `${app}.json`); return existsSync(f) ? JSON.parse(readFileSync(f, "utf8")) : null; };
const codes = xs => [...(xs ?? [])].map(x => `${x.code}${x.onEdit ? "@edit" : ""}`).sort().join(",");
const key = m => m.invalid ? { rx: "INVALID", ts: "", run: "" } : { rx: codes(m.rx?.fresh), ts: codes(m.ts?.fresh) + (m.ts?.projected?.length ? " proj:" + codes(m.ts.projected) : ""), run: m.runtime?.outcome ?? "-" };
const MODES = ["reviewed", "generated", "permissive"];
const apps = (out, mode) => { const dir = path.join(out, "results", mode); return existsSync(dir) ? readdirSync(dir).filter(f => f.endsWith(".json") && !f.includes(".partial")).map(f => f.replace(/\.json$/, "")) : []; };
let staticDiff = 0, runDiff = 0, same = 0, missing = 0;
const rows = {};
for (const mode of MODES) {
  const inA = apps(a, mode), inB = apps(b, mode);
  if (!inA.length && !inB.length) continue;
  if (!inA.length || !inB.length) { console.log(`${mode}: only in ${inA.length ? a : b} (not compared)`); continue; }
  rows[mode] = { cases: 0, controls: 0 };
  for (const app of inB.filter(x => !inA.includes(x))) { missing++; console.log(`${mode}/${app}: only in ${b}`); }
  for (const app of inA) {
    const x = load(a, mode, app), y = load(b, mode, app);
    if (!y) { missing++; console.log(`${mode}/${app}: only in ${a}`); continue; }
    const cr = r => r.control.runtime ? `${r.control.runtime.checks.filter(c => c.ok).length}/${r.control.runtime.checks.length}` : "-";
    if (x.control.rx.length !== y.control.rx.length || cr(x) !== cr(y)) console.log(`${mode}/${app} control: rx ${x.control.rx.length} vs ${y.control.rx.length}, runtime ${cr(x)} vs ${cr(y)}`);
    for (const kind of ["controls", "cases"]) for (const m of x[kind]) {
      const n = y[kind].find(z => z.id === m.id); if (!n) { missing++; console.log(`${mode}/${app} ${m.id}: missing in ${b}`); continue; }
      rows[mode][kind]++;
      const p = key(m), q = key(n);
      if (p.rx !== q.rx || p.ts !== q.ts) { staticDiff++; console.log(`${mode}/${app} ${m.id}: STATIC rx [${p.rx}] vs [${q.rx}] ts [${p.ts}] vs [${q.ts}]`); }
      else if (p.run !== q.run) { runDiff++; console.log(`${mode}/${app} ${m.id}: runtime ${p.run} vs ${q.run}`); }
      else same++;
    }
  }
}
for (const [mode, r] of Object.entries(rows)) console.log(`${mode}: ${r.cases} cases, ${r.controls} controls compared`);
const total = Object.values(rows).reduce((n, r) => n + r.cases + r.controls, 0);
console.log(`${total} rows in ${Object.keys(rows).length} modes: same ${same}, static verdicts differ ${staticDiff}, runtime outcome differs ${runDiff}${missing ? `, ${missing} in one run only` : ""}`);
process.exit(staticDiff ? 1 : 0);
