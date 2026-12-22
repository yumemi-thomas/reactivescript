// The misuse benchmark's report: reads .out/results/<mode>/<app>.json (written by run.mjs) and the cases, classifies each
// case per declaration mode, and writes results/results.json (machine-readable, every case) and REPORT.md (totals per
// library and mode, the generated-vs-reviewed comparison, the misses with their runtime evidence, and the findings in
// findings.md). Usage: node bench/misuse/report.mjs
import { existsSync, mkdirSync, readFileSync, writeFileSync } from "node:fs";
import path from "node:path";
import { here, out } from "./lib/harness.mjs";
import { APPS, loadApp, loadCases } from "./lib/apps.mjs";
import annotations from "./annotations.mjs";
import { requireClean } from "./lib/control.mjs";
import { classify } from "./lib/classify.mjs";
import { labels, labelList } from "./labels.mjs";

// reviewed (hand-written declarations), generated (the tooling's drafts, default policy: refusals that rest on a draft's
// undecided default are errors), permissive (the same drafts, with `"reactivescript": { "drafts": "advice" }`)
const MODES = ["reviewed", "generated", "permissive"];
const DRAFTED = new Set(["generated", "permissive"]);
const read = (mode, app) => { const f = path.join(out, "results", mode, `${app}.json`); return existsSync(f) ? JSON.parse(readFileSync(f, "utf8")) : null; };

const count = xs => { const o = {}; for (const x of xs) o[x] = (o[x] ?? 0) + 1; return o; };
const res = { generatedAt: new Date().toISOString(), modes: MODES, apps: {} };
for (const id of APPS) {
  const app = await loadApp(id);
  const spec = await loadCases(id);
  const a = { title: app.title, library: app.library, boundaries: app.boundaries, modes: {}, cases: [], controls: [] };
  for (const mode of MODES) {
    const r = read(mode, id);
    if (!r) { a.modes[mode] = { status: "not run" }; continue; }
    const c = r.control;
    requireClean(mode, c, id);
    a.modes[mode] = {
      rxc: r.rxc, at: r.at, ms: r.ms, measured: r.measured, merged: r.merged ?? null,
      control: { rx: c.rx.length, rxCodes: [...new Set(c.rx.map(d => d.code))], advice: (c.advice ?? []).length, ts: c.ts ? c.ts.errors.length : null, tsCodes: c.ts ? [...new Set(c.ts.errors.map(d => d.code))] : [], rxTsc: c.ts ? c.ts.rx.length : null,
        rxTscCodes: c.ts ? count(c.ts.rx.map(d => d.code)) : {}, tsStatus: c.ts?.status ?? null,
        strict: c.strict ? { status: c.strict.status, errors: c.strict.errors, codes: count(c.strict.rx.map(d => d.code)), remeasured: r.strictRemeasured ?? null } : null,
        runtime: c.runtime ? { passed: c.runtime.checks.filter(x => x.ok).length, of: c.runtime.checks.length, failed: c.runtime.checks.filter(x => !x.ok).map(x => x.name), problems: c.runtime.problems.length, error: c.runtime.error, stopped: c.runtime.stopped } : null },
      compiles: c.rx.length === 0,
      generated: r.generated ? { removed: r.generated.removed, packages: (r.generated.packages ?? []).map(p => ({ spec: p.spec, status: p.status, file: p.file })), locals: r.generated.locals, error: r.generated.error ?? null } : null,
    };
    if (r.generated?.drafts) a.modes[mode].draftFiles = Object.keys(r.generated.drafts);
  }
  for (const [kind, list] of [["case", spec.cases], ["control", spec.controls ?? []]]) {
    for (const s of list) {
      const row = { id: s.id, title: s.title, cat: s.cat ?? null, harm: s.harm ?? null, expect: s.expect ?? [], mirrors: s.mirrors ?? null, files: [...new Set(s.edits.map(e => e[0]))], modes: {} };
      for (const mode of MODES) {
        const r = read(mode, id);
        const m = r ? (kind === "case" ? r.cases : r.controls).find(x => x.id === s.id) : null;
        row.modes[mode] = classify(m, s, mode);
        // a catch whose every code the mode's own control already has (generated mode: the drafts' false positives) is
        // the same diagnostic family as the control's failure, not evidence the mode sees the mistake
        const cc = new Set(a.modes[mode]?.control?.rxCodes ?? []), x = row.modes[mode];
        if (x.status === "measured") x.controlFamily = (kind === "control" ? x.rx !== "none" : x.rxCaught) && cc.size > 0 && x.rxCodes.every(code => cc.has(code));
      }
      (kind === "case" ? a.cases : a.controls).push(row);
    }
  }
  res.apps[id] = a;
}

// ---- totals
const pct = (n, d) => d ? `${Math.round(100 * n / d)}%` : "-";
function totals(a, mode) {
  const cs = a.cases.map(c => c.modes[mode]);
  const measured = cs.filter(c => c.status === "measured");
  const built = measured.filter(c => c.label?.kind !== "build-failure");
  const caught = c => c.rxCaught || c.tsCaught || c.projCaught;
  const missedList = built.filter(c => !caught(c));
  const t = {
    // `measured` is the denominator: every case but the invalid ones (a label or an edit that does not apply)
    cases: a.cases.length, measured: measured.length, invalid: cs.filter(c => c.status === "invalid").length, untested: cs.filter(c => c.status === "untested").length,
    rxExact: measured.filter(c => c.rxCaught && c.rx === "exact").length, rxOnEdit: measured.filter(c => c.rxCaught && c.rx === "on-edit").length,
    // RX direct: the crate's own diagnostic; projected: an RX rule seen only through the TS projection (never added to RX)
    rx: measured.filter(c => c.rxCaught).length, rxControlFamily: measured.filter(c => c.controlFamily).length, rxElsewhereOnly: measured.filter(c => c.rx === "elsewhere").length,
    ts: measured.filter(c => c.tsCaught).length, projected: measured.filter(c => c.projCaught && !c.rxCaught).length,
    both: measured.filter(c => c.rxCaught && c.tsCaught).length, rxOnly: measured.filter(c => c.rxCaught && !c.tsCaught).length, tsOnly: measured.filter(c => c.tsCaught && !c.rxCaught).length,
    either: measured.filter(caught).length,
    // (2026-12-15, after review) raw: every case the run measured, labelled invalid ones included, caught by the line rule
    // alone (no hand promotion); the other columns are adjusted (labels applied, promotions counted)
    rawCases: measured.length + cs.filter(c => c.status === "invalid" && c.raw).length,
    rawEither: measured.filter(c => c.rawCaught).length + cs.filter(c => c.status === "invalid" && c.raw?.caught).length,
    promoted: measured.filter(c => c.promoted).length,
    // a catch whose diagnostic asks for a fix that leaves the harm in place (annotations.mjs `actionability`)
    misleading: measured.filter(c => caught(c) && c.actionability === "misleading").length,
    buildFailure: measured.filter(c => c.label?.kind === "build-failure" && !caught(c)).length,
    missed: missedList.length,
    adviceOnly: missedList.filter(c => c.advice?.length).length,
    // missed with no runtime evidence: the mode's control does not compile, or the runtime was not run
    missedNoEvidence: missedList.filter(c => ["control-not-compiled", "not-measured"].includes(c.runtime?.outcome ?? "not-measured")).length,
    flaky: measured.filter(c => c.label?.kind === "flaky").length,
    runtime: {},
  };
  for (const c of missedList) { const o = c.runtime?.outcome ?? "not-measured"; t.runtime[o] = (t.runtime[o] ?? 0) + 1; }
  const ctl = a.controls.map(c => c.modes[mode]).filter(c => c.status === "measured");
  t.controls = ctl.length;
  t.controlsRx = ctl.filter(c => c.rx !== "none").length;
  // of which every code is one the mode's own (refused) control already has: the drafts' undecided defaults again
  t.controlsRxFamily = ctl.filter(c => c.rx !== "none" && c.controlFamily).length;
  t.controlsTs = ctl.filter(c => c.ts !== "none" && c.ts !== "untested").length;
  t.controlsAdvice = ctl.filter(c => c.advice?.length).length;
  const ran = c => c.runtime && !["no-observed-effect", "not-compiled", "not-measured", "control-not-compiled"].includes(c.runtime.outcome);
  t.controlsRuntime = ctl.filter(c => ran(c) && c.label?.kind !== "faulty-control").length;
  t.controlsFaulty = ctl.filter(c => ran(c) && c.label?.kind === "faulty-control").length;
  t.controlsRunMeasured = ctl.filter(c => c.runtime && !["not-measured", "control-not-compiled"].includes(c.runtime.outcome)).length;
  return t;
}
const KEYS = ["cases", "measured", "invalid", "untested", "rxExact", "rxOnEdit", "rx", "rxControlFamily", "rxElsewhereOnly", "ts", "projected", "both", "rxOnly", "tsOnly", "either", "rawCases", "rawEither", "promoted", "misleading", "buildFailure", "missed", "adviceOnly", "missedNoEvidence", "flaky", "controls", "controlsRx", "controlsRxFamily", "controlsTs", "controlsAdvice", "controlsRuntime", "controlsFaulty", "controlsRunMeasured"];
res.totals = {};
for (const mode of MODES) {
  res.totals[mode] = {};
  for (const [id, a] of Object.entries(res.apps)) res.totals[mode][id] = totals(a, mode);
  const all = Object.values(res.totals[mode]);
  const sum = k => all.reduce((n, t) => n + (t[k] ?? 0), 0);
  const runtime = {}; for (const t of all) for (const [k, v] of Object.entries(t.runtime)) runtime[k] = (runtime[k] ?? 0) + v;
  res.totals[mode].all = Object.fromEntries([...KEYS.map(k => [k, sum(k)]), ["runtime", runtime]]);
}
res.labels = labels;

// ---- mode comparison per case: where any mode's verdict differs from another's
const verdict = m => m.status !== "measured" ? m.status : m.rxCaught ? "rx" : m.projCaught ? "projected" : m.tsCaught ? "ts" : m.label?.kind === "build-failure" ? "build-failure" : "missed";
res.comparison = {};
for (const [id, a] of Object.entries(res.apps)) {
  const rows = [];
  for (const c of a.cases) {
    const v = Object.fromEntries(MODES.map(m => [m, c.modes[m]]));
    if (new Set(MODES.map(m => verdict(v[m]) + "|" + (v[m].tsCaught ? "ts" : ""))).size < 2) continue;
    rows.push({ id: c.id, ...Object.fromEntries(MODES.map(m => [m, { verdict: verdict(v[m]), rx: v[m].rxCodes ?? [], ts: v[m].tsCodes ?? [], projected: v[m].projCodes ?? [], advice: v[m].advice ?? [], controlFamily: !!v[m].controlFamily, runtime: v[m].runtime?.outcome ?? null }])) });
  }
  res.comparison[id] = rows;
}

// MISUSE_REPORT=<dir> writes results.json and REPORT.md there instead (2026-12-14: the after-fix run is reported beside the
// preserved baseline, results/baseline-2026-12-14, without overwriting it)
const outDir = process.env.MISUSE_REPORT ? path.resolve(process.env.MISUSE_REPORT) : path.join(here, "results"); mkdirSync(outDir, { recursive: true });
writeFileSync(path.join(outDir, "results.json"), JSON.stringify(res, null, 1));

// ---- REPORT.md
const L = [];
const run = (() => { const f = path.join(out, "run.json"); return existsSync(f) ? JSON.parse(readFileSync(f, "utf8")) : null; })();
const esc = x => String(x ?? "").replaceAll("|", "\\|").replaceAll("\n", " ");
L.push("# Package misuse benchmark: report", "");
L.push(`Generated by \`node bench/misuse/report.mjs\` from the runs in \`${path.relative(here, out) || "."}/results\` (${res.generatedAt}). Machine-readable: \`results.json\` beside this file. How it was run and how to repeat it: [README.md](README.md).`, "");
const rxcs = new Set(); for (const a of Object.values(res.apps)) for (const m of Object.values(a.modes)) if (m.rxc) rxcs.add(path.basename(m.rxc));
L.push(`Compiler: ${[...rxcs].join(", ")} (a copy of compiler/target/release/rxc named by its sha256).${run ? ` Node ${run.node}, ${run.platform}.` : ""}`, "");
const merges = Object.entries(res.apps).flatMap(([id, a]) => MODES.flatMap(mode => (a.modes[mode]?.merged ?? []).map(m => `${id}/${mode}: ${m.ids.join(", ")} (${m.at})`)));
if (merges.length) L.push(`Re-measured after a fix to the case or control itself and merged into the full run (\`lib/merge.mjs\`, same compiler, same control): ${merges.join("; ")}.`, "");
L.push("## Counting rules", "",
  "- **Modes.** *reviewed*: the hand-written declarations. *generated*: every hand-written declaration of JavaScript removed, and what the tooling drafts with nobody involved used instead (MO-8l's drafts for packages, the `rx-declare` CLI for the app's own JS), under the default policy: a refusal that rests only on a draft's undecided default is an error. *permissive*: the same drafts, with the project's explicit `\"reactivescript\": { \"drafts\": \"advice\" }` in the stage's package.json, so such refusals are `DRAFT_UNDECIDED` advice. Advice is never counted as a catch; the *advice only* column counts the missed cases that got it on the edited lines. Native RX packages (the ports, the tracker's packages) ship compiler-generated signatures and are the same in every mode.",
  "- **Redrafted.** In the drafted modes, the drafting tools run again over each case's (and control's) edited program, as a developer's build (MO-8l package drafts) or the command NOT_EXPORTED names (`rx-declare`, the app's own JS) would, and the case is judged against those drafts; the control's are put back after it. A draft made once over the control would refuse a case's new import (NOT_EXPORTED), a refusal any legitimate new import gets, not a catch.",
  "- **Caught by RX (direct)**: the crate checker (`rxc check`) reports a diagnostic the mode's control does not have, on the edited lines (±1) or with a code the case names as expected. A new diagnostic only elsewhere is *incidental* and not counted.",
  "- **Projected**: an RX rule surfaced only through the TS view (a TS error whose message carries `reason: \"CODE: …\"`). Counted apart, never added to RX; *either* includes it.",
  "- **Caught by TypeScript**: rx-tsc reports a TypeScript error (`TSnnnn`) the control does not have, on the edited lines. RX rows rx-tsc prints (TY-6 `DECLARATION_MISMATCH`, MO-8j rows) are not TypeScript; rx-tsc's exit status is recorded per case and per control.",
  "- **Invalid** cases do not measure what they say in that mode (an edit that does not apply, or a label below); they leave the denominator, which is the *cases* column. A **build failure** (label) is neither caught nor missed.",
  "- **Missed**: none of the above. Each missed case's runtime outcome, against the control's run in the same mode: *runtime-error* (an error the page, console or server reports, or the mount throws), *dev-warning* (a Solid development warning only), *silent-wrong* (no report, a behaviour check the control passes fails), *no-observed-effect* (nothing the drive checks differs), *not-compiled* (refused by the compiler, but not on the edited lines), *control-not-compiled* (no runtime evidence: the mode's control itself does not compile), *not-measured* (runtime not asked for), *probe-invalid* (the case's own probe fails on the control).",
  "- **Controls** are legitimate variants of the same code; any new RX or TS diagnostic, or a runtime failure, on one is a false positive. A control labelled *faulty* fails its drive for a reason of its own and is counted apart.",
  "- **Strict**: `rx-tsc --rx-strict` (MO-8j) over each mode's control: its exit status and the rows it refuses, by code. " +
  "\"re-measured\" marks a control measured again by `lib/strict-controls.mjs` on the run's own stage and rxc snapshot, " +
  "after an rx-tsc fix (the first value kept beside it). Exit 2 is tsc's own (TypeScript errors present); 70 would be the RX checks throwing.", "");

L.push("## Labels", "");
for (const l of labelList()) L.push(`- **${l.id}** (${l.kind}; ${l.modes.join(", ")}): ${l.why}`);
{
  const promoted = Object.entries(annotations).filter(([, n]) => n.rx === "relevant").map(([id, n]) => `**${id}**: ${n.text}`);
  if (promoted.length) L.push("", "Manual promotions (`annotations.mjs`, `rx: \"relevant\"`): a hand review counted a diagnostic the line rule placed elsewhere. They are in the adjusted RX and *either* columns, counted apart as *promoted*, and not in the raw column:", "", ...promoted.map(x => `- ${x}`));
  const mis = Object.entries(annotations).filter(([, n]) => n.actionability === "misleading").map(([id, n]) => `**${id}**: ${n.text}`);
  if (mis.length) L.push("", "Catches whose fix is misleading (the diagnostic is on the mistake, but the change it asks for leaves the harm in place); counted as caught, and in the *misleading* column:", "", ...mis.map(x => `- ${x}`));
}
L.push("");

L.push("## Totals per library and declaration mode", "");
L.push("*raw*: the line rule alone over every case the run measured (labelled invalid ones included, no manual promotion). The other columns are adjusted: labels applied (invalid cases leave the denominator, build failures are neither caught nor missed) and manual promotions counted (*promoted*). *no evidence*: missed cases with no runtime outcome (the mode's control does not compile, or runtime was not run): untested at run time, not a runtime verdict.", "");
L.push("| library | mode | cases (invalid) | RX direct (exact + on edit; promoted) | projected only | TS | both | either | raw either | misleading fix | build failure | missed | missed: advice only | missed: no evidence | missed: runtime outcome | controls: RX / TS / runtime FP (faulty) | control |");
L.push("|---|---|---|---|---|---|---|---|---|---|---|---|---|---|---|---|---|");
const ctlText = (mm, mode) => {
  if (!mm || mm.status === "not run") return "not run";
  const c = mm.control;
  const rt = c.runtime ? `runtime ${c.runtime.passed}/${c.runtime.of}` : DRAFTED.has(mode) && c.rx ? "not run (does not compile)" : "runtime not measured";
  const tsc = c.tsStatus === null ? "rx-tsc -" : `rx-tsc exit ${c.tsStatus}${Object.keys(c.rxTscCodes ?? {}).length ? ` (${Object.entries(c.rxTscCodes).map(([k, v]) => `${k} ${v}`).join(", ")})` : ""}`;
  const st = c.strict ? `strict exit ${c.strict.status}${Object.keys(c.strict.codes).length ? ` (${Object.entries(c.strict.codes).map(([k, v]) => `${k} ${v}`).join(", ")})` : ""}${c.strict.remeasured ? ` [re-measured${c.strict.remeasured.was ? `; was exit ${c.strict.remeasured.was.status}, ${c.strict.remeasured.was.rows} rows` : ""}]` : ""}` : "strict -";
  return `${c.rx} RX${c.rxCodes.length ? ` (${c.rxCodes.join(", ")})` : ""}${c.advice ? `, ${c.advice} advice` : ""}, ${c.ts ?? "-"} TS, ${tsc}, ${st}, ${rt}`;
};
for (const id of [...APPS, "all"]) for (const mode of MODES) {
  const t = res.totals[mode][id]; if (!t) continue;
  const a = res.apps[id]; const mm = a?.modes[mode];
  const rt = Object.entries(t.runtime).map(([k, v]) => `${k} ${v}`).join(", ");
  L.push(`| ${id === "all" ? "**all**" : a.library} | ${mode} | ${t.measured}${t.invalid ? ` (${t.invalid})` : ""}${t.untested ? ` (+${t.untested} untested)` : ""} | ${t.rx} (${t.rxExact} + ${t.rxOnEdit}${t.promoted ? `; ${t.promoted} promoted` : ""}) ${pct(t.rx, t.measured)}${t.rxControlFamily ? `; ${t.rxControlFamily} only with the control's own codes` : ""} | ${t.projected} | ${t.ts} ${pct(t.ts, t.measured)} | ${t.both} | ${t.either} ${pct(t.either, t.measured)} | ${t.rawEither}/${t.rawCases} ${pct(t.rawEither, t.rawCases)} | ${t.misleading} | ${t.buildFailure} | ${t.missed} | ${t.adviceOnly} | ${t.missedNoEvidence} | ${rt || "-"} | ${t.controlsRx}${t.controlsRxFamily ? ` (${t.controlsRxFamily} the control's own codes)` : ""} / ${t.controlsTs} / ${t.controlsRuntime}${t.controlsFaulty ? ` (${t.controlsFaulty})` : ""} of ${t.controls} | ${id === "all" ? "" : esc(ctlText(mm, mode))} |`);
}
L.push("");

L.push("## The drafted modes", "");
L.push("Which JS boundaries each app crosses (a native RX package's signature is compiler-generated and identical in every mode):", "");
L.push("| app | boundaries | drafts written | generated control | permissive control |", "|---|---|---|---|---|");
for (const [id, a] of Object.entries(res.apps)) {
  const g = a.modes.generated, p = a.modes.permissive;
  const b = Object.entries(a.boundaries ?? {}).map(([k, v]) => `\`${k}\` ${v}`).join(", ");
  const drafts = (g?.draftFiles ?? p?.draftFiles) ? (g?.draftFiles ?? p.draftFiles).map(f => `\`${f}\``).join(", ") : "-";
  L.push(`| ${id} | ${b} | ${drafts} | ${esc(ctlText(g, "generated"))} | ${esc(ctlText(p, "permissive"))} |`);
}
{
  const rows = [];
  for (const [id, a] of Object.entries(res.apps)) for (const kind of ["cases", "controls"]) for (const c of a[kind]) for (const mode of MODES) {
    const x = c.modes[mode]; if (x?.redrafted?.length || x?.redraftError) rows.push(`${c.id} ${mode}: ${(x.redrafted ?? []).map(f => `\`${f}\``).join(", ")}${x.redraftError ? ` (redraft error: ${x.redraftError.slice(0, 160)})` : ""}`);
  }
  L.push("", "Drafts redone over a case's edited program (it imports a name the control's drafts do not cover; the case is judged against the redone drafts, which are put back after it):", "");
  L.push(...(rows.length ? rows.map(r => `- ${r}`) : ["- none"]));
}
L.push("", "Cases whose verdict differs between the modes (`advice`: the DRAFT_UNDECIDED advice permissive mode gave on the edited lines, by the refusal it stands for):", "");
const vtext = x => x.verdict === "rx" ? x.rx.join("+") + (x.controlFamily ? " (the control's own code)" : "") : x.verdict === "projected" ? `projected ${x.projected.join("+")}` : x.verdict === "ts" ? `TS ${x.ts.join("+")}` : x.verdict + (x.advice?.length ? ` (advice ${x.advice.join("+")})` : "") + (x.verdict === "missed" && x.runtime ? `, ${x.runtime}` : "");
for (const [id, rows] of Object.entries(res.comparison)) {
  if (!rows.length) { L.push(`- ${id}: none`); continue; }
  L.push(`- ${id}: ${rows.map(r => `${r.id} (${MODES.map(m => `${m} ${vtext(r[m])}`).join(" → ")})`).join("; ")}`);
}
L.push("");

L.push("## Every case", "");
for (const [id, a] of Object.entries(res.apps)) {
  L.push(`### ${a.title}`, "");
  L.push("| case | mistake | reviewed RX | reviewed TS | reviewed runtime (if missed) | generated | permissive |", "|---|---|---|---|---|---|---|");
  const brief = (m, mode) => {
    if (m.status !== "measured") return m.status + (m.label ? ` (${m.label.kind})` : "");
    const v = m.rxCaught ? `${m.rxCodes.join(", ")}${m.controlFamily ? " (the control's own code)" : ""}` : m.projCaught ? `projected ${m.projCodes.join(", ")}` : m.tsCaught ? `TS ${m.tsCodes.join(", ")}` : m.label?.kind === "build-failure" ? "build failure" : `missed${m.advice?.length ? ` (advice ${m.advice.join(", ")})` : ""}${m.runtime ? `; ${m.runtime.outcome}` : ""}`;
    return v + (m.label?.kind === "flaky" ? " (flaky)" : "");
  };
  for (const c of a.cases) {
    const r = c.modes.reviewed;
    const rx = r.status !== "measured" ? `${r.status}${r.label ? ` (${r.label.kind})` : ""}` : r.rxCaught ? `**${r.rxCodes.join(", ")}**${r.rx === "on-edit" ? " (on edit, not the expected code)" : ""}${r.note ? ` — ${r.note}` : ""}` : r.rx === "elsewhere" ? `incidental: ${r.rxCodes.join(", ")}` : r.projCaught ? `projected: ${r.projCodes.join(", ")}` : r.label?.kind === "build-failure" ? "build failure" : "-";
    const ts = r.status !== "measured" ? "" : r.tsCaught ? `**${r.tsCodes.join(", ")}**` : r.ts === "elsewhere" ? `elsewhere: ${r.tsCodes.join(", ")}` : r.ts === "untested" ? "untested" : "-";
    const missed = r.status === "measured" && !r.rxCaught && !r.tsCaught && !r.projCaught;
    const rt = !missed ? "" : r.runtime ? `${r.runtime.outcome}${r.label?.kind === "flaky" ? " (flaky)" : ""}${r.runtime.failed.length ? `: ${r.runtime.failed.slice(0, 2).join("; ")}` : ""}${r.runtime.errors.length ? `: ${r.runtime.errors[0].slice(0, 120)}` : ""}${r.runtime.warnings.length ? `: ${r.runtime.warnings[0].slice(0, 120)}` : ""}${r.runtime.error ? `: ${r.runtime.error.slice(0, 120)}` : ""}${r.note ? ` — ${r.note}` : ""}` : "not measured";
    L.push(`| ${c.id} | ${esc(c.title)} | ${esc(rx)} | ${esc(ts)} | ${esc(rt)} | ${esc(brief(c.modes.generated, "generated"))} | ${esc(brief(c.modes.permissive, "permissive"))} |`);
  }
  L.push("", "Controls:", "");
  for (const c of a.controls) {
    const flag = m => m.status !== "measured" ? m.status : [m.rx !== "none" ? `RX ${m.rxCodes.join(", ")}` : "", m.tsCaught || m.ts === "elsewhere" ? `TS ${m.tsCodes.join(", ")}` : "", m.advice?.length ? `advice ${m.advice.join(", ")}` : "", m.runtime && !["no-observed-effect", "not-compiled", "not-measured", "control-not-compiled"].includes(m.runtime.outcome) ? `runtime ${m.runtime.outcome}${m.label?.kind === "faulty-control" ? " (faulty control)" : ""}` : ""].filter(Boolean).join("; ") || "clean";
    L.push(`- ${c.id} (mirrors ${c.mirrors}): ${c.title}. ${MODES.map(m => `${m[0].toUpperCase() + m.slice(1)}: ${flag(c.modes[m])}`).join(". ")}.`);
  }
  L.push("");
}
// MISUSE_FINDINGS=<file> appends another findings text (the after-fix report appends what became of each finding)
const findings = process.env.MISUSE_FINDINGS ? path.resolve(process.env.MISUSE_FINDINGS) : path.join(here, "findings.md");
if (existsSync(findings)) L.push(readFileSync(findings, "utf8"));
writeFileSync(process.env.MISUSE_REPORT ? path.join(outDir, "REPORT.md") : path.join(here, "REPORT.md"), L.join("\n"));
console.log("wrote", path.join(outDir, "results.json"), "and", path.join(process.env.MISUSE_REPORT ? outDir : here, "REPORT.md"));
for (const mode of MODES) { const t = res.totals[mode].all; console.log(mode, `cases ${t.measured} (+${t.invalid} invalid), RX direct ${t.rx} (${t.promoted} promoted), projected only ${t.projected}, TS ${t.ts}, either ${t.either}, raw either ${t.rawEither}/${t.rawCases}, misleading ${t.misleading}, build failure ${t.buildFailure}, missed ${t.missed} (advice only ${t.adviceOnly}, no runtime evidence ${t.missedNoEvidence})`, JSON.stringify(t.runtime), `controls RX FP ${t.controlsRx}, TS FP ${t.controlsTs}, runtime FP ${t.controlsRuntime} (faulty ${t.controlsFaulty}) of ${t.controls}`); }
