// Splices a partial run (`run.mjs --cases …` writes <app>.partial.json) into the app's full result:
// node bench/misuse/lib/merge.mjs <app> [mode…] (in $MISUSE_OUT, default .out). Each re-measured case or control
// replaces its entry, and the full result records which ids were merged and when (`merged`), so a report built from
// it says so. The control is the partial run's own control, which must equal the full run's (RX and TS diagnostics
// counted the same), or nothing is merged.
import { readFileSync, writeFileSync, existsSync, rmSync } from "node:fs";
import path from "node:path";
import { out } from "./harness.mjs";
const [app, ...modes] = process.argv.slice(2);
if (!app) { console.error("usage: node lib/merge.mjs <app> [mode…]"); process.exit(2); }
for (const mode of modes.length ? modes : ["reviewed", "generated", "permissive"]) {
  const full = path.join(out, "results", mode, `${app}.json`), part = path.join(out, "results", mode, `${app}.partial.json`);
  if (!existsSync(part)) { console.log(`${mode}/${app}: no partial result`); continue; }
  const f = JSON.parse(readFileSync(full, "utf8")), p = JSON.parse(readFileSync(part, "utf8"));
  const sig = r => `${r.control.rx.length}/${r.control.ts?.errors.length ?? "-"}`;
  if (sig(f) !== sig(p)) { console.log(`${mode}/${app}: the partial run's control differs (${sig(p)} vs ${sig(f)}): not merged`); continue; }
  const ids = [];
  for (const kind of ["controls", "cases"]) for (const m of p[kind]) {
    const i = f[kind].findIndex(x => x.id === m.id);
    if (i < 0) f[kind].push(m); else f[kind][i] = m;
    ids.push(m.id);
  }
  f.merged = [...(f.merged ?? []), { ids, at: p.at, rxc: p.rxc }];
  writeFileSync(full, JSON.stringify(f, null, 1));
  rmSync(part);
  console.log(`${mode}/${app}: merged ${ids.join(", ")}`);
}
