// Re-measures `rx-tsc --rx-strict` over each mode's control on the stages a run left (MISUSE_OUT), and writes it into
// that run's results (`control.strict`, with `strictRemeasured` saying when and why). The stages are the controls as
// staged (each case's edits undone, the tracker's packages rebuilt from the restored source).
//   MISUSE_OUT=<abs dir> node bench/misuse/lib/strict-controls.mjs "<why>"
// 2026-12-14: rx-tsc's strict mode read the tracker's compiled package signatures as JS declarations, threw in its exit
// handler and exited 0 with no report; fixed in bin/tsc.js (test/tsc.js), then re-measured here for every app.
import { existsSync, readFileSync, writeFileSync } from "node:fs";
import path from "node:path";
import * as h from "./harness.mjs";
const why = process.argv[2] ?? "re-measured";
for (const mode of ["reviewed", "generated", "permissive"]) {
  for (const app of ["query", "router", "formisch", "kobalte", "primitives", "tracker"]) {
    const f = path.join(h.out, "results", mode, `${app}.json`), dir = path.join(h.out, "stage", mode, app);
    if (!existsSync(f) || !existsSync(dir)) continue;
    const r = JSON.parse(readFileSync(f, "utf8"));
    // the run's own rxc snapshot (rx-tsc's RXC); without it the child gets RXC="null" and every check throws (exit 2)
    if (!r.rxc || !existsSync(r.rxc)) throw new Error(`${mode}/${app}: the run recorded no rxc snapshot (${r.rxc})`);
    h.useRxc(r.rxc);
    const st = h.typescript(dir, { strict: true });
    // 70: the RX checks threw (rx-tsc's own status); 2 is tsc's "errors present" (generated tracker: TS2307 on the refused package)
    if (st.status === 70 || st.status == null) throw new Error(`${mode}/${app}: rx-tsc --rx-strict did not finish (${st.status})`);
    // a re-run keeps the first measurement as `was`
    const was = r.strictRemeasured?.was ? { status: r.strictRemeasured.was.status, rx: { length: r.strictRemeasured.was.rows } } : r.control.strict;
    r.control.strict = { status: st.status, errors: st.errors.length, rx: st.rx.map(x => ({ code: x.code, file: x.file, line: x.line, msg: x.msg.slice(0, 300) })) };
    r.strictRemeasured = { at: new Date().toISOString(), why, was: was ? { status: was.status, rows: was.rx.length } : null };
    writeFileSync(f, JSON.stringify(r, null, 1));
    const codes = {}; for (const x of st.rx) codes[x.code] = (codes[x.code] ?? 0) + 1;
    console.log(`${mode}/${app}: strict exit ${st.status} ${JSON.stringify(codes)} (was exit ${was?.status}, ${was?.rx.length ?? "-"} rows)`);
  }
}
