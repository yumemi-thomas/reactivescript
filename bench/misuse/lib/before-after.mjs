// Before/after of two reports (each a results.json that report.mjs wrote), case by case and in totals:
//   node bench/misuse/lib/before-after.mjs <before/results.json> <after/results.json> [out.json]
// Writes a machine-readable comparison (every case and control, every mode both reports have: caught by RX directly, by
// projection, by TS or either, the RX codes, the runtime outcome, before and after) and prints the totals and every case
// whose verdict moved. The labels (labels.mjs: invalid cases, build failures, faulty controls) are applied to both sides,
// so both have the same denominator; each move is attributed to the compiler unless labels.mjs says it comes from a
// change of the reviewed inputs or a correction of the harness. Exit 0 always: a move is data, not a failure; a case
// caught before and missed after is listed as a regression.
import { readFileSync, writeFileSync } from "node:fs";
import { labelOf, attributionOf } from "../labels.mjs";
const [bf, af, outFile] = process.argv.slice(2);
if (!bf || !af) { console.error("usage: node lib/before-after.mjs <before/results.json> <after/results.json> [out.json]"); process.exit(2); }
const B = JSON.parse(readFileSync(bf, "utf8")), A = JSON.parse(readFileSync(af, "utf8"));
const MODES = (A.modes ?? ["reviewed", "generated"]).filter(m => (B.modes ?? ["reviewed", "generated"]).includes(m));
const view = (m, id, mode) => {
  const label = labelOf(id, mode);
  if (!m || m.status !== "measured" || label?.kind === "invalid") return { status: label?.kind === "invalid" ? "invalid" : m?.status ?? "absent" };
  const rx = !!m.rxCaught, projected = !!m.projCaught && !rx, ts = !!m.tsCaught, either = rx || projected || ts;
  return {
    status: "measured", rx, projected, ts, either, buildFailure: !either && label?.kind === "build-failure",
    rxCodes: m.rxCodes ?? [], tsCodes: m.tsCodes ?? [], projCodes: m.projCodes ?? [], advice: m.advice ?? [], runtime: m.runtime?.outcome ?? null, controlFamily: !!m.controlFamily, label: label?.kind ?? null,
  };
};
const out = { before: { file: bf, generatedAt: B.generatedAt }, after: { file: af, generatedAt: A.generatedAt }, modes: MODES, totals: {}, cases: [], controls: [], moved: [], regressions: [] };
const zero = () => ({ cases: 0, rx: 0, projected: 0, ts: 0, either: 0, buildFailure: 0, missed: 0, silentWrongMissed: 0, controlsRx: 0, controlsTs: 0, controlsRuntimeFail: 0 });
for (const mode of MODES) {
  const t = { before: zero(), after: zero() };
  for (const [app, a] of Object.entries(A.apps)) {
    const b = B.apps[app];
    for (const c of a.cases) {
      const cb = b?.cases.find(x => x.id === c.id);
      const x = view(cb?.modes[mode], c.id, mode), y = view(c.modes[mode], c.id, mode);
      // a case is counted on both sides only when both measured it, so the two denominators are the same cases
      if (x.status === "measured" && y.status === "measured") for (const [side, v] of [["before", x], ["after", y]]) {
        const s = t[side]; s.cases++; if (v.rx) s.rx++; if (v.projected) s.projected++; if (v.ts) s.ts++;
        if (v.either) s.either++; else if (v.buildFailure) s.buildFailure++; else { s.missed++; if (v.runtime === "silent-wrong") s.silentWrongMissed++; }
      }
      out.cases.push({ app, id: c.id, mode, title: c.title, before: x, after: y });
      if (x.status === "measured" && y.status === "measured" && x.either !== y.either) {
        let why = attributionOf(app, c.id, mode, bf);
        // (2026-12-15, after review) an input or harness change that does not touch `compilerIfMovedIn` explains no move
        // the case also made there, from missed to caught with the same RX codes: that move is the checker's
        if (why?.compilerIfMovedIn && why.compilerIfMovedIn !== mode) {
          const o = view(b?.cases.find(z => z.id === c.id)?.modes[why.compilerIfMovedIn], c.id, why.compilerIfMovedIn), n = view(c.modes[why.compilerIfMovedIn], c.id, why.compilerIfMovedIn);
          if (o.status === "measured" && n.status === "measured" && !o.either && n.rx && y.rx && n.rxCodes.join() === y.rxCodes.join()) why = { kind: "compiler", why: `moved in ${why.compilerIfMovedIn} mode too (${n.rxCodes.join(", ")}), which ${why.kind === "harness" ? "the harness correction" : "the input change"} does not touch` };
        }
        (x.either ? out.regressions : out.moved).push({ app, id: c.id, mode, by: why?.kind ?? "compiler", why: why?.why ?? null, before: [...x.rxCodes, ...x.projCodes.map(p => `projected:${p}`), ...x.tsCodes], after: [...y.rxCodes, ...y.projCodes.map(p => `projected:${p}`), ...y.tsCodes], runtimeBefore: x.runtime, runtimeAfter: y.runtime });
      }
    }
    for (const c of a.controls ?? []) {
      const cb = b?.controls?.find(x => x.id === c.id);
      const x = view(cb?.modes[mode], c.id, mode), y = view(c.modes[mode], c.id, mode);
      for (const [side, v] of [["before", x], ["after", y]]) {
        if (v.status !== "measured") continue;
        const s = t[side]; if (v.rxCodes.length) s.controlsRx++; if (v.tsCodes.length) s.controlsTs++;
        if (v.runtime && !["no-observed-effect", "not-compiled", "not-measured", "control-not-compiled"].includes(v.runtime) && v.label !== "faulty-control") s.controlsRuntimeFail++;
      }
      out.controls.push({ app, id: c.id, mode, title: c.title, before: x, after: y });
    }
  }
  out.totals[mode] = t;
}
const byCause = {}; for (const m of out.moved) byCause[`${m.mode}/${m.by}`] = (byCause[`${m.mode}/${m.by}`] ?? 0) + 1;
out.movedByCause = byCause;
if (outFile) writeFileSync(outFile, JSON.stringify(out, null, 1));
for (const mode of MODES) {
  const { before: b, after: a } = out.totals[mode];
  console.log(`${mode}: caught (either) ${b.either}/${b.cases} -> ${a.either}/${a.cases}; RX direct ${b.rx} -> ${a.rx}; projected only ${b.projected} -> ${a.projected}; TS ${b.ts} -> ${a.ts}; build failure ${b.buildFailure} -> ${a.buildFailure}; missed ${b.missed} -> ${a.missed} (silent-wrong ${b.silentWrongMissed} -> ${a.silentWrongMissed})`);
}
console.log(`newly caught: ${out.moved.length} (${Object.entries(byCause).map(([k, v]) => `${k} ${v}`).join(", ") || "none"}); regressions (caught before, not after): ${out.regressions.length}`);
for (const m of out.moved) console.log(`  + ${m.mode} ${m.id}: ${m.after.join(",")}${m.by !== "compiler" ? ` [${m.by}]` : ""}`);
for (const m of out.regressions) console.log(`  - ${m.mode} ${m.id}: was ${m.before.join(",")}, now ${m.after.join(",") || "missed"}, runtime ${m.runtimeAfter}${m.by !== "compiler" ? ` [${m.by}]` : ""}`);
