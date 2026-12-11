// Mutants (ref/mutants/README.md): small edits of the programs the repository holds — every module of examples/ and of
// the benchmark's good programs (bench/tasks/*/src) that both checkers accept — drawn by a seeded mutator (mutate.mjs),
// each run through both implementations. For each mutant:
//   a  no lane crashes, hangs or grows past its memory: `rxc check`, `rxc lower`, ref/'s checker and compiler, the
//      interpreter and each module run — a process per lane, killed past MUT_TIMEOUT or 2 GB resident
//   b  the crate and ref/ give the same verdict: accepted by both, or refused by both with the same diagnostics (code and
//      line, in order) and the same advice
//   c  a refused mutant has few diagnostics: at most 3, plus one for each other occurrence of a name the edit took away
//      (a cascade past that is a failure)
//   d  an accepted mutant is compiled by both, to the same modules (universal, dom, ssr; printed by oxc as ref/crate.ts
//      --lower compares them); a program of .rx modules only is run — the crate's modules on universal, dom (happy-dom) and
//      ssr, and ref/'s interpreter — and the four must agree on whether it throws; a sample (--tsc n) is type-checked by
//      rx-tsc, which must answer (clean or TypeScript's errors), not crash
// The failures known are ref/mutants/expected-failures.json, each with its mutant (cases/<id>.rx) and cause: one not listed,
// or a listed one that passes or has changed, fails the run — the list only shrinks. Listed mutants run whatever --per says.
//   node ref/mutants/run.mjs [--per n (1)] [--syntax-per n (8)] [--tsc n (40)] [--full (--per 4 --syntax-per 24 --tsc 300)] [--seed s] [--filter text] [--ops a,b] [--record] [--json out.json]
// env: RXC (default compiler/target/$RX_PROFILE/rxc), RX_JOBS (processes per lane), MUT_TIMEOUT (ms per mutant and lane,
// 15000), MUT_WORKER (another worker.ts: a planted copy, for a positive control).
import { readFileSync, writeFileSync, mkdirSync, mkdtempSync, realpathSync, symlinkSync, rmSync, existsSync, readdirSync, cpSync } from "node:fs";
import { runtimeAt } from "../compile/runtime-at.mjs";
import { execFileSync, spawn, fork } from "node:child_process";
import { fileURLToPath, pathToFileURL } from "node:url";
import { availableParallelism, tmpdir } from "node:os";
import { createRequire } from "node:module";
import { join, dirname, basename, relative } from "node:path";
import { mutate, idOf, tokens, OPS, PARSER_DEPENDENT } from "./mutate.mjs";

const here = fileURLToPath(new URL(".", import.meta.url));
const repo = join(here, "../..");
const args = process.argv.slice(2);
const opt = (n, d) => { const i = args.indexOf(n); return i >= 0 ? args[i + 1] : d; };
const full = args.includes("--full");   // the full run: --per 4 --tsc 300
const PER = Number(opt("--per", full ? 4 : 1)), PER_SYNTAX = Number(opt("--syntax-per", full ? 24 : 8)), SEED = opt("--seed", "rx-mutants-1"), filter = opt("--filter"), record = args.includes("--record");
const OPS_RUN = opt("--ops") ? opt("--ops").split(",") : Object.keys(OPS);
const TSC = Number(opt("--tsc", full ? 300 : 40));
const rxc = process.env.RXC ?? join(repo, `compiler/target/${process.env.RX_PROFILE ?? "release"}/rxc`);
const TIMEOUT = Number(process.env.MUT_TIMEOUT ?? 15000);
const RSS_MB = 2048;
const JOBS = Math.max(1, Number(process.env.RX_JOBS) || Math.min(4, Math.ceil(availableParallelism() / 4)));
const BOUND = 3;   // c: diagnostics a one-token edit may cause, beyond one per other use of a name it took away
if (!existsSync(rxc)) { console.error(`mutants: no rxc at ${rxc} (cargo build --release in compiler/) — UNMEASURED`); process.exit(1); }
const t0 = Date.now();

// ---- the tree the mutants are written into: examples/ and bench/tasks/, copied (each mutant beside its module, under a
// name of its own, so that what it imports is what the module imports), the benchmark's install above the tasks
// (outside the repository: a module's loader looks for the package.json above it, and what is above ref/mutants is ref/'s)
const outDir = join(here, ".out"), tree = realpathSync(mkdtempSync(join(tmpdir(), "rx-mutants-")));
rmSync(outDir, { recursive: true, force: true }); mkdirSync(outDir, { recursive: true });
process.on("exit", () => rmSync(tree, { recursive: true, force: true }));
const skipDir = (n) => n === "node_modules" || n.startsWith(".") || n === "dist" || n === "build";
for (const d of ["examples", "bench/tasks", "ref/mutants/syntax"]) cpSync(join(repo, d), join(tree, d === "ref/mutants/syntax" ? "syntax" : d), { recursive: true, filter: (s) => !skipDir(basename(s)) || s === join(repo, d) });
cpSync(join(repo, "bench/package.json"), join(tree, "bench/package.json"));
const walk = (d) => readdirSync(d, { withFileTypes: true }).flatMap(e => e.isDirectory() ? walk(join(d, e.name)) : e.name.endsWith(".rx") && !e.name.endsWith(".d.rx") ? [join(d, e.name)] : []);
const modules = walk(tree).map(p => relative(tree, p)).sort();
// …and the tasks' packages declared as the benchmark declares them (bench/declared.mjs): its install linked above the
// tasks, and the draft of each package they import, which a task's `rx-types/<spec>.d.rx` is read over (09 MO-8y) — with
// nothing below it an `extend` row is refused, and every export the file does not name is undeclared
const { declared, summary } = await import(pathToFileURL(join(repo, "bench/declared.mjs")).href);
const staged = await declared(join(tree, "bench"), { jobs: JOBS });
if (staged.unmeasured) { console.error(`mutants: ${staged.unmeasured} — UNMEASURED`); process.exit(1); }

// ---- the lanes
const rssOf = (pid) => { try { return Number(execFileSync("ps", ["-o", "rss=", "-p", String(pid)]).toString().trim()) / 1024; } catch { return 0; } };
const broke = (why) => /^hang/.test(why) ? "hang" : /^memory/.test(why) ? "memory" : "crash";
/** A command in a process of its own, killed past the time and memory limits: `{ code, sig, out, err, why }`. */
function limited(cmd, argv, ms, opts = {}) {
  return new Promise((done) => {
    const child = spawn(cmd, argv, { cwd: tree, stdio: ["ignore", "pipe", "pipe"], ...opts });
    let out = "", err = "", why = null;
    child.stdout.on("data", d => { out += d; }); child.stderr.on("data", d => { err = (err + d).slice(-4000); });
    const timer = setTimeout(() => { why = `hang: no answer in ${ms} ms (killed)`; child.kill("SIGKILL"); }, ms);
    const watch = setInterval(() => { const mb = rssOf(child.pid); if (mb > RSS_MB) { why = `memory: ${Math.round(mb)} MB resident, past ${RSS_MB} MB (killed)`; child.kill("SIGKILL"); } }, 250);
    child.on("close", (code, sig) => { clearTimeout(timer); clearInterval(watch); done({ code, sig, out, err, why }); });
  });
}
/** `rxc check --json` on one file, in a process of its own, killed past the limits. */
function crateCheck(path) {
  return new Promise((done) => {
    const child = spawn(rxc, ["check", "--json", path], { cwd: tree, stdio: ["ignore", "pipe", "pipe"] });
    let out = "", err = "", why = null;
    child.stdout.on("data", d => { out += d; }); child.stderr.on("data", d => { err = (err + d).slice(-2000); });
    const timer = setTimeout(() => { why = `hang: no answer in ${TIMEOUT} ms (killed)`; child.kill("SIGKILL"); }, TIMEOUT);
    const watch = setInterval(() => { const mb = rssOf(child.pid); if (mb > RSS_MB) { why = `memory: ${Math.round(mb)} MB resident, past ${RSS_MB} MB (killed)`; child.kill("SIGKILL"); } }, 250);
    child.on("close", (code, sig) => {
      clearTimeout(timer); clearInterval(watch);
      if (why) return done({ kind: "error", msg: why });
      if (sig || (code !== 0 && code !== 1)) return done({ kind: "error", msg: `crash: exit ${sig ?? code}: ${err.slice(-400).replace(/\s*\n\s*/g, " | ").trim()}` });
      let j; try { j = JSON.parse(out); } catch { return done({ kind: "error", msg: `crash: unreadable output (exit ${code}): ${err.slice(-300)}` }); }
      const diags = j.diagnostics.map(d => ({ code: d.code, line: d.line, file: d.file }));
      done(diags.length ? { kind: "refused", diags, advice: j.advice.map(d => ({ code: d.code, line: d.line, file: d.file })) } : { kind: "accepted", advice: j.advice.map(d => ({ code: d.code, line: d.line, file: d.file })) });
    });
  });
}
async function crateChecks(jobs) {
  const res = new Map(); const todo = [...jobs];
  await Promise.all(Array.from({ length: JOBS * 2 }, async () => { for (let j; (j = todo.shift());) res.set(j.id, await crateCheck(j.path)); }));
  return res;
}
const STRIP = ["--experimental-strip-types", "--no-warnings", "--max-old-space-size=1024"];
const BROWSER = [...STRIP, "--conditions=browser", "--conditions=development"];
const LANES = { ref: BROWSER, universal: BROWSER, dom: BROWSER, ssr: STRIP };
/** A lane's workers: one job at a time each, killed past the limits (the job fails: hang, memory, crash), another started. */
function pool(lane, items, ms = TIMEOUT) {
  const res = new Map(); const todo = [...items];
  const one = () => new Promise(done => {
    let child, current, timer, watch, ready = false;
    const fail = (why) => { if (current) res.set(current.id, { kind: "error", msg: why }); current = undefined; };
    const next = () => { clearTimeout(timer); current = todo.shift(); if (!current) { child.send(null); return; } timer = setTimeout(() => { fail(`hang: no answer in ${ms} ms (killed)`); child.kill("SIGKILL"); }, ms); child.send(current); };
    const start = () => {
      child = fork(process.env.MUT_WORKER ?? join(here, "worker.ts"), [lane], { execArgv: LANES[lane], stdio: ["ignore", "ignore", "pipe", "ipc"], cwd: tree });
      let err = ""; child.stderr.on("data", d => { err = (err + d).slice(-2000); });
      watch = setInterval(() => { const mb = rssOf(child.pid); if (mb > RSS_MB) { fail(`memory: ${Math.round(mb)} MB resident, past ${RSS_MB} MB (killed)`); child.kill("SIGKILL"); } }, 500);
      child.on("message", m => { if (m.ready) { ready = true; next(); return; } if (current && m.id === current.id) { res.set(m.id, m.r); current = undefined; next(); } });
      child.on("exit", (code, sig) => {
        clearInterval(watch); clearTimeout(timer);
        if (!ready) { for (const c of [current, ...todo].filter(Boolean)) res.set(c.id, { kind: "error", msg: `crash: the ${lane} worker did not start: ${err.slice(-300).trim()}` }); todo.length = 0; done(); return; }
        if (current) fail(`crash: the worker exited (${sig ?? code}) ${err.slice(-300)}`);
        if (todo.length) { ready = false; start(); } else done();
      });
    };
    start();
  });
  return Promise.all(Array.from({ length: Math.min(JOBS, items.length) }, one)).then(() => res);
}
/** `rxc lower` over chunks of requests; a chunk that dies or hangs is run again one request at a time. */
function crateLower(reqs) {
  const res = new Map();
  const runChunk = (xs) => {
    try { return JSON.parse(execFileSync(rxc, ["lower"], { cwd: tree, input: JSON.stringify(xs), timeout: TIMEOUT + 300 * xs.length, killSignal: "SIGKILL", maxBuffer: 1 << 30, stdio: ["pipe", "pipe", "pipe"] }).toString()); }
    catch (e) { return { fail: e.signal ? `hang: killed (${e.signal}) after ${TIMEOUT + 300 * xs.length} ms` : `crash: exit ${e.status}: ${String(e.stderr ?? "").slice(-300)}` }; }
  };
  for (let i = 0; i < reqs.length; i += 25) {
    const xs = reqs.slice(i, i + 25); let r = runChunk(xs);
    if (!Array.isArray(r)) { for (const x of xs) { const one = runChunk([x]); res.set(x.id, Array.isArray(one) ? one[0] : { error: one.fail, broke: true }); } continue; }
    for (const x of r) res.set(x.id, x);
  }
  return res;
}

// ---- the sources: the modules both checkers accept as they are
const listPath = join(here, "expected-failures.json"), casesDir = join(here, "cases");
const list = existsSync(listPath) ? JSON.parse(readFileSync(listPath, "utf8")) : {};
// A module is also checked as it is under the name its mutants are given (beside it): where that changes what it is — a route
// file of a router, whose path is its route — its mutants are written at its own path, in a copy of its project each.
const IDENT = "identity";
const sib = (rel, id) => join(tree, dirname(rel), `${basename(rel, ".rx")}.${id}.rx`);
for (const rel of modules) cpSync(join(tree, rel), sib(rel, IDENT));
const baseJobs = modules.flatMap(rel => [{ id: `base:${rel}`, path: join(tree, rel) }, { id: `ident:${rel}`, path: sib(rel, IDENT) }]);
const [baseCrate, baseRef] = await Promise.all([crateChecks(baseJobs), pool("ref", baseJobs)]);
for (const rel of modules) rmSync(sib(rel, IDENT));
const sources = [], notSources = [], pathBound = new Set();
for (const rel of modules) {
  const c = baseCrate.get(`base:${rel}`), r = baseRef.get(`base:${rel}`);
  if (c?.kind === "accepted" && r?.check?.kind === "accepted") sources.push(rel); else { notSources.push(`${rel} (crate ${c?.kind ?? "?"}, ref ${r?.check?.kind ?? r?.kind ?? "?"})`); continue; }
  if (baseCrate.get(`ident:${rel}`)?.kind !== "accepted" || baseRef.get(`ident:${rel}`)?.check?.kind !== "accepted") pathBound.add(rel);
}
/** The folder a module's program is in: its task's, or its example's (a module of examples/ itself: that folder alone). */
const projectOf = (rel) => { const p = rel.split("/"); return p[0] === "bench" ? p.slice(0, 3).join("/") : p.length > 2 ? p.slice(0, 2).join("/") : null; };
const copies = realpathSync(mkdtempSync(join(tmpdir(), "rx-mutants-copies-"))); process.on("exit", () => rmSync(copies, { recursive: true, force: true }));

// ---- the mutants: drawn from each source, and every listed one from its file
const mutants = new Map();
for (const rel of sources) {
  if (filter && !rel.includes(filter)) continue;
  const src = readFileSync(join(tree, rel), "utf8");
  // the syntax module (syntax/, README.md): the newer statement forms, broken harder — a fuzz pass, each mutant under the
  // lanes' time and memory limits (a parse that does not end is a hang, and a failure)
  for (const m of mutate(rel, src, { per: rel.startsWith("syntax/") ? PER_SYNTAX : PER, seed: SEED, ops: OPS_RUN })) { const id = idOf(rel, m.op, m.text); if (!mutants.has(id)) mutants.set(id, { id, rel, ...m, src }); }
}
const stale = [];
for (const [id, w] of Object.entries(list)) {
  if (mutants.has(id) || (filter && !w.source.includes(filter) && !id.includes(filter))) continue;
  const f = join(casesDir, `${id}.rx`);
  if (!existsSync(f) || !existsSync(join(tree, w.source))) { stale.push(`STALE ${id}: ${!existsSync(f) ? `no cases/${id}.rx` : `its module ${w.source} is gone`}`); continue; }
  mutants.set(id, { id, rel: w.source, op: w.op, line: w.line, from: w.from, to: w.to, text: readFileSync(f, "utf8"), src: readFileSync(join(tree, w.source), "utf8"), listed: true });
}
const all = [...mutants.values()];
for (const m of all) {
  if (pathBound.has(m.rel) && projectOf(m.rel)) {
    const at = join(copies, m.id), proj = projectOf(m.rel);
    cpSync(join(tree, proj), join(at, proj), { recursive: true });
    if (proj.startsWith("bench/")) { cpSync(join(tree, "bench/package.json"), join(at, "bench/package.json")); symlinkSync(join(tree, "bench/node_modules"), join(at, "bench/node_modules"), "dir"); }
    m.path = join(at, m.rel);
  } else m.path = sib(m.rel, m.id);
  writeFileSync(m.path, m.text);
}
const tGen = Date.now();

// ---- a, b, c: both checkers
const jobs = all.map(m => ({ id: m.id, path: m.path }));
const [crate, ref] = await Promise.all([crateChecks(jobs), pool("ref", jobs)]);
const tCheck = Date.now();

// ---- d: what both accept, compiled by both and compared (ref/compile is the conformance build's compiler: a program that
// imports a JS module is not compiled by it, nor by the crate's `lower`, and is compiled by `rxc app`, as an app is, for dom
// and ssr: it must compile, to modules oxc parses); a program of .rx modules only is run. The sources go through the same
// lanes first: a lane in which the module as it is does not run cleanly (it waits for a load no one answers, it imports
// what the interpreter has not) is not a lane its mutants are judged in.
const accepted = all.filter(m => crate.get(m.id)?.kind === "accepted" && ref.get(m.id)?.check?.kind === "accepted");
const bases = sources.filter(rel => accepted.some(m => m.rel === rel)).map(rel => ({ id: `base:${rel}`, rel, path: join(tree, rel), base: true }));
for (const b of bases) ref.set(b.id, baseRef.get(b.id));
const lowerItems = [...bases, ...accepted];
const RENDERER = join(repo, "ref/compile/string-renderer.ts");
const tL0 = Date.now();
const lowered = crateLower(lowerItems.map(m => ({ id: m.id, entry: m.path, files: ref.get(m.id).files, conformance: false, extra: [], renderer: RENDERER })));
const { parseSync, transformSync } = await import(pathToFileURL(createRequire(join(repo, "ref/package.json")).resolve("rolldown/utils")).href);
const plain = (code) => parseSync("module.js", code, { lang: "js", sourceType: "module" }).comments.filter(c => !/^\s*[@#]__(PURE|NO_SIDE_EFFECTS)__\s*$/.test(c.value)).reverse().reduce((t, c) => t.slice(0, c.start) + (c.value.includes("\n") ? "\n" : " ") + t.slice(c.end), code);
const norm = (code) => { const r = transformSync("module.js", plain(code), { lang: "js", sourceType: "module" }); return r.errors.length ? `oxc: ${r.errors[0].message.replace(/\x1b\[[0-9;]*m/g, "").split("\n")[0]}\n${code}` : r.code; };
const crateSays = (have) => have.refused ? "refused" : have.error ? `error (${String(have.error).slice(0, 160)})` : have.compileError ? `not compiled (${have.compileError.slice(0, 160)})` : "compiled";
const lowerVerdict = new Map(), runs = { universal: [], dom: [], ssr: [] }, apps = [];
const PRELUDE = /is not in the scenario prelude/;
for (const m of lowerItems) {
  const want = ref.get(m.id).lower, have = lowered.get(m.id);
  let v;
  if (!have || have.broke) v = { kind: "error", msg: `rxc lower: ${have?.error ?? "no answer"}` };
  else if (have.panic) v = { kind: "error", msg: `crash: rxc lower panicked: ${String(have.panic).slice(0, 300)}` };
  else if (want?.error) v = { kind: "error", msg: `crash: ref/'s compiler threw (crate: ${crateSays(have)}): ${want.error}` };
  else if (want?.compileError && have.compileError && PRELUDE.test(want.compileError) && PRELUDE.test(have.compileError)) { v = { kind: "app" }; apps.push(m); }
  else if (have.refused || have.error || have.compileError || want?.compileError) {
    v = want?.compileError && have.compileError ? { kind: "notCompiled", msg: `both: not compiled — ref ${want.compileError.slice(0, 200)}` }
      : { kind: "differs", msg: `ref ${want?.compileError ? `not compiled (${want.compileError.slice(0, 160)})` : "compiled"}, crate ${crateSays(have)}`, notCompiled: true };
  } else {
    let d = null, bothInvalid = false;
    if (want.entry !== have.entry) d = `entry: ref ${want.entry}, crate ${have.entry}`;
    else if (want.css !== have.css) d = "css differs";
    else for (const name of new Set([...Object.keys(want.files), ...Object.keys(have.files)])) {
      for (const t of ["universal", "dom", "ssr"]) {
        const a = want.files[name]?.[t], b = have.files[name]?.[t];
        if (typeof a !== "string" || typeof b !== "string") { d = `${name} ${t}: ref ${typeof a}, crate ${typeof b}`; break; }
        const [x, y] = [norm(a), norm(b)];
        if (x.startsWith("oxc: ") && y.startsWith("oxc: ")) { d = `${name} ${t}: both emit a module oxc refuses — ref: ${x.split("\n")[0].slice(5, 160)}`; bothInvalid = true; break; }
        if (x !== y) { const xl = x.split("\n"), yl = y.split("\n"); const i = xl.findIndex((l, j) => l !== yl[j]); d = `${name} ${t} line ${i + 1}: ref ${JSON.stringify(xl[i]?.trim().slice(0, 120))}, crate ${JSON.stringify(yl[i]?.trim().slice(0, 120))}`; break; }
      }
      if (d) break;
    }
    v = bothInvalid ? { kind: "invalid", msg: d } : d ? { kind: "differs", msg: d } : { kind: "same" };
    if (!d && ref.get(m.id).rxOnly) {
      for (const t of ["universal", "dom", "ssr"]) {
        const dir = join(outDir, "run", t, m.id.replace(/[:/]/g, "_")); mkdirSync(dir, { recursive: true });
        for (const [name, ts] of Object.entries(have.files)) writeFileSync(join(dir, name), runtimeAt(ts[t], t));
        runs[t].push({ id: m.id, path: m.path, entry: join(dir, have.entry) });
      }
    }
  }
  lowerVerdict.set(m.id, v);
}
const tL1 = Date.now();
// `rxc app`, each target in a process of its own
const appRes = new Map(); const appTodo = apps.flatMap(m => ["dom", "ssr"].map(t => ({ m, t })));
await Promise.all(Array.from({ length: JOBS * 2 }, async () => {
  for (let x; (x = appTodo.shift());) {
    const r = await limited(rxc, ["app", x.m.path, "--target", x.t], TIMEOUT);
    let a;
    if (r.why) a = { kind: "error", msg: r.why };
    else if (r.sig || r.code !== 0) a = { kind: "error", msg: `crash: rxc app exit ${r.sig ?? r.code}: ${r.err.slice(-300)}` };
    else { let j; try { j = JSON.parse(r.out); } catch { j = null; }
      if (!j) a = { kind: "error", msg: `crash: rxc app: unreadable output: ${r.err.slice(-300)}` };
      else if (j.diagnostics) a = { kind: "refused", msg: `rxc app refuses what rxc check accepts: ${j.diagnostics.map(d => d.code).join(",")}` };
      else if (j.error || !j.modules) a = { kind: "refused", msg: `rxc app: ${String(j.error ?? "no modules").slice(0, 300)}` };
      else { const bad = Object.entries(j.modules).map(([p, x]) => [p, parseSync("m.js", x.code, { lang: "js", sourceType: "module" }).errors[0]]).find(([, e]) => e); a = bad ? { kind: "invalid", msg: `rxc app's module for ${basename(bad[0])} does not parse: ${bad[1].message}` } : { kind: "ok" }; } }
    const prev = appRes.get(x.m.id); if (!prev || prev.kind === "ok") appRes.set(x.m.id, a.kind === "ok" ? a : { ...a, msg: `${x.t}: ${a.msg}` });
  }
}));
const tL2 = Date.now();
const RUN_TIMEOUT = Number(process.env.MUT_RUN_TIMEOUT ?? 5000);
// the sources first; a mutant is sent to the lanes its source ran cleanly in
const isBase = (x) => x.id.startsWith("base:");
const runBase = await Promise.all(["universal", "dom", "ssr"].map(t => pool(t, runs[t].filter(isBase), RUN_TIMEOUT)));
const runMut = await Promise.all(["universal", "dom", "ssr"].map((t, i) => pool(t, runs[t].filter(x => !isBase(x) && runBase[i].get(`base:${mutants.get(x.id).rel}`)?.kind === "ok"), RUN_TIMEOUT)));
const [runU, runD, runS] = runBase.map((b, i) => new Map([...b, ...runMut[i]]));
const tRun = Date.now();

// ---- d: rx-tsc over a sample of what both accept and compile — the first --tsc of them in the order of their ids. Each is
// type-checked in a folder of its own beside the benchmark's install (bench/.out/ws/node_modules: Solid's types, the
// libraries'), its program's files copied there (every file of each folder the loader read from); a mutant is judged only
// where its module, copied the same way, is clean. rx-tsc must answer: clean, or TypeScript's errors — not a crash, a hang,
// or an analysis that fails (which it prints and exits 0 on).
const tscRes = new Map(), tscBase = new Map();
const tscBin = join(repo, "tooling/rx-language-server/bin/tsc.js"), wsModules = join(tree, "bench/node_modules");   // (the install as staged above: the tasks' drafts are in it)
let tscNote = "";
if (TSC > 0 && !existsSync(wsModules)) tscNote = `UNMEASURED: no ${relative(repo, wsModules)} (scripts/ci's bench-install)`;
else if (TSC > 0) {
  const tscRoot = realpathSync(mkdtempSync(join(tmpdir(), "rx-mutants-tsc-"))); process.on("exit", () => rmSync(tscRoot, { recursive: true, force: true }));
  symlinkSync(wsModules, join(tscRoot, "node_modules"), "dir");
  const tsconfig = (files) => JSON.stringify({ compilerOptions: { jsx: "preserve", jsxImportSource: "@solidjs/web", strict: true, noImplicitAny: true, target: "ES2022", module: "ESNext", moduleResolution: "Bundler", allowImportingTsExtensions: true, noEmit: true, skipLibCheck: true, lib: ["ES2023", "DOM", "DOM.Iterable"], types: [] }, files });
  const judge = (r) => r.why ? { kind: "error", msg: r.why } : r.sig ? { kind: "error", msg: `crash: killed by ${r.sig}` }
    : /failed: \w*Error|^\s+at .+:\d+:\d+\)?$/m.test(r.out + r.err) ? { kind: "error", msg: `crash: exit ${r.code}: ${(r.out + r.err).split("\n").filter(l => /Error|failed/.test(l)).slice(0, 2).join(" | ").slice(0, 400)}` }
    : r.code === 0 ? { kind: "clean" } : /error TS\d+|Found \d+ ReactiveScript error/.test(r.out) ? { kind: "typeErrors", codes: [...new Set(r.out.match(/TS\d+|^[A-Z][A-Z_]+(?=:)/gm) ?? [])].slice(0, 6) } : { kind: "error", msg: `crash: exit ${r.code}: ${(r.out + r.err).slice(-400)}` };
  const check = async (id, entry) => {
    const files = Object.keys(ref.get(id).files).filter(p => p.startsWith("/") && existsSync(p) && !p.includes("/node_modules/"));   // (a package's files are the install's)
    const dirs = [...new Set(files.map(dirname))]; let top = dirs[0]; for (const d of dirs) while (!(d + "/").startsWith(top + "/")) top = dirname(top);
    const at = join(tscRoot, id.replace(/[:/]/g, "_"));
    for (const d of dirs) for (const f of readdirSync(d, { withFileTypes: true })) if (f.isFile() && !/\.(rx)$/.test(f.name) || files.includes(join(d, f.name))) { mkdirSync(join(at, relative(top, d)), { recursive: true }); cpSync(join(d, f.name), join(at, relative(top, d), f.name)); }
    writeFileSync(join(at, "tsconfig.json"), tsconfig([relative(top, entry)]));
    return judge(await limited(process.execPath, ["--max-old-space-size=2048", tscBin, "--noEmit", "-p", "tsconfig.json"], TIMEOUT * 4, { cwd: at, env: { ...process.env, RXC: rxc } }));
  };
  const sample = [...accepted].sort((a, b) => a.id < b.id ? -1 : 1).filter(m => lowerVerdict.get(m.id)?.kind === "same" || appRes.get(m.id)?.kind === "ok").slice(0, TSC);
  for (const m of sample) {
    if (!tscBase.has(m.rel)) tscBase.set(m.rel, await check(`base:${m.rel}`, join(tree, m.rel)));
    if (tscBase.get(m.rel).kind !== "clean") { tscRes.set(m.id, { kind: "skipped", msg: `its module is not clean under rx-tsc: ${tscBase.get(m.rel).kind}` }); continue; }
    tscRes.set(m.id, await check(m.id, m.path));
  }
}
const tTsc = Date.now();

// ---- verdicts
const codesOf = (x) => (x?.diags ?? []).map(d => `${d.code}@${d.line}`);
/** Each of an edit's names (a token it took away that is a name): how many other times the module has it. */
function usesTaken(m) {
  if (!/^(rename-|delete-token|keyword-swap|swap-tokens|delete-line|remove-key|drop-bracket)/.test(m.op)) return 0;
  const names = tokens(m.from ?? "").filter(t => t.kind === "ident").map(t => t.t); if (!names.length) return 0;
  const counts = new Map(); for (const t of tokens(m.src)) if (t.kind === "ident") counts.set(t.t, (counts.get(t.t) ?? 0) + 1);
  return names.reduce((n, x) => n + Math.max(0, (counts.get(x) ?? 1) - 1), 0);
}
function verdict(m) {
  const bad = [];
  const c = crate.get(m.id), r = ref.get(m.id), rc = r?.check ?? r;
  if (c?.kind === "error") bad.push(["crate-check", broke(c.msg), c.msg]);
  if (!rc || rc.kind === "error") bad.push(["ref-check", broke(rc?.msg ?? "crash: no answer"), rc?.msg ?? "no answer"]);
  if (bad.length) return bad;
  // b. Where ref/'s loader stops (a parse error, a module that cannot be loaded), it says that one thing; `rxc check` says
  // the same of the broken module and goes on with the modules that import none (CP-8f), whose diagnostics and advice ref/
  // cannot have: only what it says of the mutant's own module is compared.
  const cd = rc.load ? (c.diags ?? []).filter(d => d.file === m.path) : c.diags ?? [];
  const cc = { ...c, diags: cd, kind: c.kind === "refused" && !cd.length ? "refused elsewhere" : c.kind };
  if (cc.kind !== rc.kind) bad.push(["parity", "verdict differs", `crate ${c.kind}${c.diags ? ` ${codesOf(c).join(",")}` : ""}, ref ${rc.kind}${rc.diags ? ` ${codesOf(rc).join(",")}` : ""}`]);
  else if (cc.kind === "refused") {
    const a = cd.map(d => d.code), b = rc.diags.map(d => d.code);
    if (JSON.stringify([...a].sort()) !== JSON.stringify([...b].sort())) bad.push(["parity", "codes differ", `crate ${codesOf(cc).join(",")}, ref ${codesOf(rc).join(",")}`]);
    else if (JSON.stringify(codesOf(cc)) !== JSON.stringify(codesOf(rc))) bad.push(["parity", "lines differ", `crate ${codesOf(cc).join(",")}, ref ${codesOf(rc).join(",")}`]);
  }
  const adv = (xs) => (xs ?? []).map(d => `${d.code}@${d.line}`).sort().join(",");
  if (!rc.load && adv(c.advice) !== adv(r.advice)) bad.push(["parity", "advice differs", `crate ${adv(c.advice) || "none"}, ref ${adv(r.advice) || "none"}`]);
  // c. Counted as the distinct (code, line) pairs each checker gives: a statement that declares seven names twice is one
  // mistake on one line, reported once a name.
  if (cc.kind === "refused" && rc.kind === "refused") {
    const n = Math.max(...[cd, rc.diags].map(ds => new Set(ds.map(d => `${d.code}@${d.line}`)).size)); const bound = BOUND + usesTaken(m);
    if (n > bound) bad.push(["cascade", "cascade", `${n} distinct diagnostics, past ${bound}: crate ${codesOf(cc).join(",")}`]);
  }
  // d
  const l = lowerVerdict.get(m.id);
  if (l?.kind === "error") bad.push(["lower", broke(l.msg), l.msg]);
  else if (l?.kind === "differs") bad.push(["lower", l.notCompiled ? "compiled by one" : "lowered differently", l.msg]);
  else if (l?.kind === "invalid") bad.push(["lower", "invalid module (both)", l.msg]);
  else if (l?.kind === "app") { const a = appRes.get(m.id); if (a?.kind === "error") bad.push(["app", broke(a.msg), a.msg]); else if (a && a.kind !== "ok") bad.push(["app", a.kind === "invalid" ? "invalid module" : "refused", a.msg]); }
  if (l?.kind === "same" && r.rxOnly) {
    const b = `base:${m.rel}`, br = ref.get(b);
    const lanes = { "crate-universal": [runU.get(m.id), runU.get(b)], "crate-dom": [runD.get(m.id), runD.get(b)], "crate-ssr": [runS.get(m.id), runS.get(b)], "ref-interp": [r.interp, br?.interp] };
    const judged = Object.entries(lanes).filter(([, [, base]]) => base?.kind === "ok");
    for (const [k, [x]] of judged) if (!x || x.kind === "error") bad.push([k, broke(x?.msg ?? "crash: no answer"), x?.msg ?? "no answer"]);
    const kinds = judged.filter(([, [x]]) => x && x.kind !== "error");
    m.allThrew = kinds.length > 0 && kinds.every(([, [x]]) => x.kind === "threw");
    if (new Set(kinds.map(([, [x]]) => x.kind)).size > 1) bad.push(["run", "throws in some lanes", kinds.map(([k, [x]]) => `${k} ${x.kind}${x.msg ? ` (${x.msg.slice(0, 140)})` : ""}`).join("; ")]);
  }
  const t = tscRes.get(m.id);
  if (t?.kind === "error") bad.push(["rx-tsc", broke(t.msg), t.msg]);
  return bad;
}
const results = all.map(m => ({ m, bad: verdict(m) }));
const sig = (bad) => bad.map(([l, k]) => `${l}: ${k}`).sort();
const problems = [...stale];
for (const { m, bad } of results) {
  const want = list[m.id], got = sig(bad);
  const where = `${m.id} (${m.rel}:${m.line} ${JSON.stringify(m.from).slice(0, 60)} → ${JSON.stringify(m.to).slice(0, 60)})`;
  if (!want && got.length) problems.push(`NEW FAILURE ${where}\n${bad.map(([l, k, s]) => `    ${l}: ${k} — ${s}`).join("\n")}`);
  else if (want && !got.length) problems.push(`NOW PASSES ${where} — listed as "${want.cause}": take it off ref/mutants/expected-failures.json (and cases/${m.id}.rx)`);
  else if (want && JSON.stringify(want.lanes) !== JSON.stringify(got)) problems.push(`CHANGED ${where}: listed ${JSON.stringify(want.lanes)}, now ${JSON.stringify(got)}\n${bad.map(([l, k, s]) => `    ${l}: ${k} — ${s}`).join("\n")}`);
}
for (const [id, w] of Object.entries(list)) if (mutants.has(id) && (!w.cause || /^UNCLASSIFIED/.test(w.cause))) problems.push(`UNCLASSIFIED ${id}: a listed failure needs its cause`);

// ---- the report
const count = (xs, k) => Object.entries(xs.reduce((o, x) => (o[k(x)] = (o[k(x)] ?? 0) + 1, o), {})).map(([x, n]) => `${x} ${n}`).join(", ");
const outcome = (m) => { const c = crate.get(m.id), r = ref.get(m.id)?.check; return c?.kind === "accepted" && r?.kind === "accepted" ? "accepted" : c?.kind === "refused" && r?.kind === "refused" ? "refused" : "split"; };
const failing = results.filter(r => r.bad.length);
const generated = all.filter(m => !m.listed);
console.log(`bench/tasks, with the benchmark's install and drafts (bench/declared.mjs): ${summary(staged)}`);
console.log(`mutants (seed ${SEED}, --per ${PER}${filter ? `, filter ${filter}` : ""}): ${sources.length} of ${modules.length} modules of examples/ and bench/tasks/ accepted by both as they are, the sources; ${generated.length} mutants drawn${all.length > generated.length ? `, and ${all.length - generated.length} listed ones from cases/` : ""}`);
console.log(`  ${pathBound.size} of the sources are not the same program under another name (${[...pathBound].map(projectOf).filter((x, i, a) => a.indexOf(x) === i).join(", ")}): their mutants are written at the module's own path, in a copy of its project each`);
console.log(`  per operator: ${OPS_RUN.map(op => `${op} ${all.filter(m => m.op === op).length}`).join(", ")}`);
console.log(`  verdicts: ${count(all, outcome)}; diagnostics of the refused (crate): ${count(all.filter(m => outcome(m) === "refused"), m => { const n = crate.get(m.id).diags.length; return n >= 6 ? "6+" : String(n); })}`);
const mv = accepted.map(m => lowerVerdict.get(m.id)), ran = accepted.filter(m => runs.universal.some(x => x.id === m.id));
const baseOk = (t) => bases.filter(b => (t === "interp" ? ref.get(b.id)?.interp : { universal: runU, dom: runD, ssr: runS }[t].get(b.id))?.kind === "ok").length;
console.log(`  accepted by both: ${accepted.length} — by ref/compile and rxc lower: compiled alike ${mv.filter(v => v?.kind === "same").length}, refused to compile by both ${mv.filter(v => v?.kind === "notCompiled").length}, differ ${mv.filter(v => v?.kind === "differs" || v?.kind === "error").length}, both emit JS oxc refuses ${mv.filter(v => v?.kind === "invalid").length}; importing JS, by rxc app (dom, ssr): ${count(accepted.filter(m => appRes.has(m.id)), m => appRes.get(m.id).kind)}`);
console.log(`  run (.rx modules only): ${ran.length} mutants of ${bases.filter(b => runs.universal.some(x => x.id === b.id)).length} sources; the sources run cleanly in universal ${baseOk("universal")}, dom ${baseOk("dom")}, ssr ${baseOk("ssr")}, interpreter ${baseOk("interp")} (a mutant is judged in those lanes only); every judged lane threw (the mutant's own error) ${all.filter(m => m.allThrew).length}`);
console.log(`  rx-tsc: ${tscNote || (TSC ? `on ${tscRes.size} (the first ${TSC} by id of those compiled): ${count([...tscRes.values()], x => x.kind)}; their ${tscBase.size} modules as they are: ${count([...tscBase.values()], x => x.kind)}` : "not run (--tsc 0) — UNMEASURED")}`);
console.log(`  passed ${all.length - failing.length}, failed ${failing.length}`);
const causes = {}; for (const { m } of failing) { const k = list[m.id]?.cause ?? "(not listed)"; (causes[k] ??= []).push(m.id); }
for (const [k, ids] of Object.entries(causes).sort((a, b) => b[1].length - a[1].length)) console.log(`  ${ids.length} × ${k}`);
const pd = failing.filter(({ m }) => PARSER_DEPENDENT.has(m.op)).length;
if (pd) console.log(`  ${pd} failing mutant(s) of an operator whose verdict depends on the lexer's and parser's number literals, operators and unary forms (${[...PARSER_DEPENDENT].join(", ")})`);
const detail = results.map(({ m, bad }) => ({ id: m.id, op: m.op, source: m.rel, line: m.line, from: m.from, to: m.to, crate: crate.get(m.id), ref: (({ files, lower, ...x }) => x)(ref.get(m.id) ?? {}), lower: lowerVerdict.get(m.id), run: { universal: runU.get(m.id), dom: runD.get(m.id), ssr: runS.get(m.id) }, tsc: tscRes.get(m.id), failures: bad.map(([l, k, s]) => ({ lane: l, kind: k, got: s })) }));
writeFileSync(opt("--json") ?? join(outDir, "results.json"), JSON.stringify({ sources, notSources, pathBound: [...pathBound], tscBase: Object.fromEntries(tscBase), detail }, null, 1));
if (record) {
  const next = {};
  for (const { m, bad } of results) if (bad.length) { next[m.id] = { source: m.rel, op: m.op, line: m.line, from: m.from, to: m.to, cause: list[m.id]?.cause ?? "UNCLASSIFIED", lanes: sig(bad) }; mkdirSync(casesDir, { recursive: true }); writeFileSync(join(casesDir, `${m.id}.rx`), m.text); }
  for (const [id, w] of Object.entries(list)) if (!mutants.has(id) && !stale.some(s => s.startsWith(`STALE ${id}:`))) next[id] = w;   // filtered out of this run: kept
  for (const f of existsSync(casesDir) ? readdirSync(casesDir) : []) if (!next[f.replace(/\.rx$/, "")]) rmSync(join(casesDir, f));
  writeFileSync(listPath, JSON.stringify(Object.fromEntries(Object.entries(next).sort(([a], [b]) => a < b ? -1 : 1)), null, 1) + "\n");
  console.log(`  --record: wrote ${Object.keys(next).length} entries to ref/mutants/expected-failures.json and their mutants to ref/mutants/cases/`);
}
const s = (a, b) => ((b - a) / 1000).toFixed(1);
console.log(`  ${s(t0, Date.now())} s (copy and sources ${s(t0, tGen)}, checkers ${s(tGen, tCheck)}, compile and run ${s(tCheck, tRun)} [rxc lower ${s(tL0, tL1)}, rxc app ${s(tL1, tL2)}, runs ${s(tL2, tRun)}], rx-tsc ${s(tRun, tTsc)}), ${JOBS} process(es) per lane, ${TIMEOUT} ms per mutant and lane`);
if (problems.length && !record) { console.log(`\n${problems.length} problem(s) against ref/mutants/expected-failures.json:\n${problems.join("\n")}`); process.exit(1); }
console.log(record ? "" : "mutants: every failure is a listed one, with its cause");
