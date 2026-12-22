// The package misuse benchmark (bench/misuse/README.md). For each app and declaration mode: the valid control first,
// then each legitimate variant (a false positive is a new diagnostic on it), then each mistake: the crate's diagnostics
// (`rxc check`) and TypeScript's errors (rx-tsc) measured as what is new compared with the control, and — where the
// mistake compiles — the compiled program driven on the server and in Chromium, compared with the control's run.
//
//   node bench/misuse/run.mjs                      every app, all three modes, with runtime evidence
//   node bench/misuse/run.mjs --apps query,router  some apps
//   node bench/misuse/run.mjs --modes reviewed     one mode (reviewed, generated, permissive)
//   node bench/misuse/run.mjs --no-runtime-drafted no runtime evidence in the drafted modes (generated, permissive)
//   node bench/misuse/run.mjs --cases q01,q07      some cases (with their app's control)
//   node bench/misuse/run.mjs --no-ts --no-runtime faster partial runs (the report says what was not measured)
//   node bench/misuse/run.mjs --jobs 3             app×mode jobs run side by side (default 2)
// Results: .out/results/<mode>/<app>.json; then `node bench/misuse/report.mjs` writes results/results.json and REPORT.md.
import { mkdirSync, readFileSync, writeFileSync, existsSync } from "node:fs";
import { spawn } from "node:child_process";
import path from "node:path";
import os from "node:os";
import * as h from "./lib/harness.mjs";
import { APPS, loadApp, loadCases } from "./lib/apps.mjs";
import { requireClean } from "./lib/control.mjs";
import { nativePrimitives } from "./apps/primitives/native.mjs";
import { runtime } from "./lib/runtime.mjs";

const args = process.argv.slice(2);
const opt = (f, d) => { const i = args.indexOf(f); return i >= 0 ? args[i + 1] : d; };
const has = f => args.includes(f);
// reviewed: the hand-written declarations; generated: the tooling's drafts, under the default policy (a refusal resting
// on a draft's undecided default is an error); permissive: the same drafts with the project's explicit
// `"reactivescript": { "drafts": "advice" }` (MO-8l), so those refusals are DRAFT_UNDECIDED advice, recorded per case
const MODES = ["reviewed", "generated", "permissive"];

// ---------------------------------------------------------------- one job: an app in one mode, in this process
async function job(appId, mode) {
  const app = await loadApp(appId);
  const spec = await loadCases(appId);
  if (mode === "native") nativePrimitives(app, spec);
  const only = opt("--cases") ? new Set(opt("--cases").split(",")) : null;
  // runtime evidence in every mode whose control compiles (2026-12-14, after review: the drafted modes were not run)
  const withTs = !has("--no-ts"), withRuntime = !has("--no-runtime") && (!h.DRAFTED.has(mode) || !has("--no-runtime-drafted"));
  const t0 = Date.now();
  const { dir, gen } = h.stage(app, mode);
  const log = s => process.stderr.write(`[${appId}/${mode}] ${s}\n`);
  // the crate's diagnostics over every entry; `checkAll.advice` keeps the last call's advice (DRAFT_UNDECIDED in permissive
  // mode: each a refusal the project's policy accepted)
  const same = (x, d) => x.code === d.code && x.file === d.file && x.line === d.line && x.msg === d.msg;
  const checkAll = () => {
    const ds = [], adv = [];
    for (const e of app.entries) { const r = h.check(dir, e, { spa: app.spa }); for (const d of r.diags) if (!ds.some(x => same(x, d))) ds.push(d); for (const d of r.advice) if (!adv.some(x => same(x, d))) adv.push(d); }
    checkAll.advice = adv; return ds;
  };
  const tsOf = () => withTs ? h.typescript(dir) : null;

  // the control: what the valid app gets in this mode
  const control = { rx: checkAll(), advice: checkAll.advice, ts: null, strict: null, runtime: null };
  const ts0 = tsOf(); if (ts0) control.ts = { errors: ts0.errors, projected: ts0.projected, rx: ts0.rx, status: ts0.status, raw: ts0.raw };
  // strict declarations (MO-8j, `rx-tsc --rx-strict`) over the control: its exit status and every row it refuses
  if (withTs) { const st = h.typescript(dir, { strict: true }); control.strict = { status: st.status, errors: st.errors.length, rx: st.rx.map(x => ({ code: x.code, file: x.file, line: x.line, msg: x.msg.slice(0, 300) })) }; }
  const compiles = control.rx.length === 0;
  if (withRuntime && compiles) control.runtime = await runtime(app, dir);
  log(`control: ${control.rx.length} RX, ${control.ts?.errors.length ?? "-"} TS, runtime ${control.runtime ? `${control.runtime.checks.filter(c => c.ok).length}/${control.runtime.checks.length}` : "-"}`);
  requireClean(mode, control, appId);
  // a case's own probe (a condition the app's drive does not reach) runs on the control first: it must pass there to
  // mean anything when it fails on the mistake
  const probeBase = new Map();
  if (withRuntime && compiles) for (const c of spec.cases) if (c.probe && (!only || only.has(c.id))) {
    // `probeOn`: the legitimate variant the probe's behaviour belongs to (the control lacks the feature the mistake breaks)
    const on = c.probeOn ? spec.controls.find(x => x.id === c.probeOn) : null;
    const applied = on ? h.applyEdits(dir, on.edits) : null;
    try { probeBase.set(c.id, await runtime(app, dir, { drive: c.probe })); } finally { applied?.undo(); }
  }
  const baseFor = c => c.probe ? probeBase.get(c.id) : control.runtime;
  const runtimeOf = async (c, base) => classifyRuntime(await runtime(app, dir, c.probe ? { drive: c.probe } : undefined), base);

  const measure = async (c, kind) => {
    const r = { id: c.id, kind };
    let applied;
    try { applied = h.applyEdits(dir, c.edits); } catch (e) { return { ...r, invalid: String(e.message) }; }
    // an app built in steps (the tracker's packages) is rebuilt from the edited source before anything is checked: the
    // app's checks read the packages' builds, as they would for a developer who rebuilt
    let built = false, re = null;
    try {
      // drafted modes: the drafts redone over the edited program, as the tooling would (h.redraft), before the packages build
      if (h.DRAFTED.has(mode) && gen) {
        re = h.redraft(dir, (app.draftEntries ?? app.entries).map(e => path.join(dir, e)),
          (gen.locals ?? []).filter(l => l.status === "written").map(l => ({ spec: l.spec, file: path.join(dir, l.file), from: path.dirname(path.join(dir, l.file)) })));
        if (re.changed.length) r.redrafted = re.changed;
        if (re.error) r.redraftError = re.error;
      }
      if (app.prepare) { built = true; const b = app.prepare(dir); if (b?.error) r.buildError = String(b.error).slice(0, 600); }
      const rx = checkAll();
      const d = h.delta(control.rx, rx, applied.mapLine);
      const adv = h.delta(control.advice, checkAll.advice, applied.mapLine);
      const tag = x => ({ ...x, onEdit: h.onEdit(x, applied.ranges), expected: (c.expect ?? []).includes(x.code) });
      r.ranges = applied.ranges;
      r.rx = { fresh: d.fresh.map(tag), gone: d.gone, total: rx.length };
      if (adv.fresh.length) r.advice = adv.fresh.map(tag);
      if (withTs) {
        const t = h.typescript(dir);
        const dt = h.delta(control.ts.errors, t.errors, applied.mapLine), dx = h.delta(control.ts.rx, t.rx, applied.mapLine), dp = h.delta(control.ts.projected, t.projected, applied.mapLine);
        r.ts = { fresh: dt.fresh.map(tag), gone: dt.gone, projected: dp.fresh.map(tag), rxTsc: dx.fresh.map(tag), status: t.status };
      }
      if (withRuntime && compiles) {
        if (rx.length === 0) {
          const base = baseFor(c);
          if (c.probe && base && base.checks.some(x => !x.ok)) r.runtime = { outcome: "probe-invalid", why: "the case's probe fails on the control", base: base.checks.filter(x => !x.ok) };
          else r.runtime = await runtimeOf(c, base);
        } else r.runtime = { outcome: "not-compiled", why: rx.map(x => x.code).join(", ") };
      } else if (!withRuntime) r.runtime = { outcome: "not-measured", why: "runtime evidence not asked for this mode" };
      else r.runtime = { outcome: "control-not-compiled", why: "the mode's control does not compile: " + control.rx.map(x => x.code).join(", ") };
    } finally {
      re?.undo();
      applied.undo();
      // a package the run rebuilt from the edited source is rebuilt from the restored one (the next case's checks of the
      // app read the package's build)
      if (built) { const back = app.prepare(dir); if (back?.error) r.restoreError = String(back.error).slice(0, 400); }
    }
    return r;
  };

  const controls = [], cases = [];
  for (const c of spec.controls ?? []) { if (only && !only.has(c.id)) continue; controls.push(await measure(c, "control")); }
  for (const c of spec.cases) {
    if (only && !only.has(c.id)) continue;
    cases.push(await measure(c, "case"));
    const z = cases.at(-1); log(`${c.id}: rx ${z.rx?.fresh.map(x => x.code).join(",") || (z.invalid ? "INVALID " + z.invalid : "-")} proj ${z.ts?.projected.map(x => x.code).join(",") || "-"} ts ${z.ts?.fresh.map(x => x.code).join(",") || "-"} run ${z.runtime?.outcome ?? "-"}`);
  }
  await h.closeBrowser();
  const res = { app: appId, mode, title: app.title, boundaries: app.boundaries, rxc: h.rxc, generated: gen, control, controls, cases, measured: { ts: withTs, runtime: withRuntime }, ms: Date.now() - t0, at: new Date().toISOString() };
  const outDir = path.join(h.out, "results", mode); mkdirSync(outDir, { recursive: true });
  writeFileSync(path.join(outDir, `${appId}${only ? ".partial" : ""}.json`), JSON.stringify(res, null, 1));
}

const norm = s => String(s).replace(/\d+/g, "#").replace(/\s+/g, " ").slice(0, 160);
/** A mutated program's run compared with the control's: loud (an error the page, the console or the server reports),
 *  a development warning, silent (only behaviour differs), or nothing observed. */
export function classifyRuntime(res, base) {
  if (!res.compiled) return { outcome: "not-compiled", why: res.why };
  const key = p => p.type + "|" + norm(p.text);
  const was = new Set((base?.problems ?? []).map(key));
  const problems = res.problems.filter(p => !was.has(key(p)));
  const passed = new Set((base?.checks ?? []).filter(c => c.ok).map(c => c.name));
  const failed = res.checks.filter(c => !c.ok && passed.has(c.name));
  const missing = [...passed].filter(n => !res.checks.some(c => c.name === n));
  const loudCheck = failed.filter(c => /without error|never mounted|threw/i.test(c.name));
  const errors = problems.filter(p => p.type !== "warning");
  const warnings = problems.filter(p => p.type === "warning");
  const wrong = failed.length > 0 || missing.length > 0;
  let outcome;
  if (res.error || errors.length || loudCheck.length) outcome = "runtime-error";
  else if (warnings.length) outcome = wrong ? "dev-warning+wrong" : "dev-warning";
  else if (wrong) outcome = "silent-wrong";
  else outcome = "no-observed-effect";
  return { outcome, failed: failed.map(c => ({ name: c.name, got: c.got })), missing, errors, warnings, error: res.error, stopped: res.stopped };
}

// ---------------------------------------------------------------- the orchestrator
if (has("--job")) {
  const i = args.indexOf("--job");
  try { await job(args[i + 1], args[i + 2]); } finally { await h.closeBrowser(); }
  process.exit(0);
}
const snap = h.rxcSnapshot(); h.useRxc(snap.path); h.workspace();
const apps = opt("--apps") ? opt("--apps").split(",") : APPS.filter(a => existsSync(path.join(h.here, "apps", a, "cases.mjs")));
const modes = opt("--modes") ? opt("--modes").split(",") : MODES;
const jobs = apps.flatMap(a => modes.map(m => [a, m]));
const width = Number(opt("--jobs", 2));
let next = 0; const failures = [];
writeFileSync(path.join(h.out, "run.json"), JSON.stringify({ rxc: snap, node: process.version, platform: `${os.platform()} ${os.release()}`, args, started: new Date().toISOString() }, null, 1));
await Promise.all(Array.from({ length: Math.min(width, jobs.length) }, async () => {
  while (next < jobs.length) {
    const [a, m] = jobs[next++];
    const code = await new Promise(res => {
      const p = spawn(process.execPath, [path.join(h.here, "run.mjs"), "--job", a, m, ...args.filter(x => x !== "--jobs" && x !== opt("--jobs"))], { stdio: ["ignore", "inherit", "inherit"], env: { ...process.env, RXC: snap.path } });
      p.on("exit", res);
    });
    if (code !== 0) failures.push(`${a}/${m}: exit ${code}`);
  }
}));
if (failures.length) { console.error("jobs failed:", failures); process.exit(1); }
console.error("done; now: node bench/misuse/report.mjs");
