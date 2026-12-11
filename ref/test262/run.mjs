// The expressions .rx reads with its own lexer, against test262 (ref/test262/README.md): each case of cases.json, an
// equation whose value is one of test262's expressions, judged by its outcome —
//   a  constants, with operators whose meaning .rx keeps: the value equals Node's value of the same JavaScript
//   b  an operator .rx gives its own meaning (`==`/`!=` compare as `===`/`!==`, E-6): the value equals Node's value of
//      the text as .rx means it (`js` in cases.json)
//   c  a form .rx removes (07 §3), or text JavaScript refuses: refused with a diagnostic, never compiled
// in every lane: the crate's checker (`rxc check --json`) and its lowering (`rxc lower`) for dom, ssr and universal, each
// module run (dom in happy-dom, ssr rendered by Solid's server build); ref/'s checker, interpreter and compiler. A value
// that differs is a failure, so is a refusal of a case of a or b, a case of c compiled, a crash and a hang (a wall-time
// limit per case, and a memory limit per process).
// The failures known are ref/test262/expected-failures.json, by case, with their cause: a failure not listed, or a listed
// one that is gone or has changed lanes, fails the run — the list only shrinks.
//   node ref/test262/run.mjs [--filter text] [--record] [--json out.json]
// env: RXC (default compiler/target/$RX_PROFILE/rxc, release), RX_JOBS (processes per lane), T262_TIMEOUT (ms per case,
// 15000), T262_WORKER (another worker.ts: a planted copy, for a positive control).
import { readFileSync, writeFileSync, mkdirSync, rmSync, existsSync } from "node:fs";
import { runtimeAt } from "../compile/runtime-at.mjs";
import { execFileSync, spawn, fork } from "node:child_process";
import { fileURLToPath } from "node:url";
import { availableParallelism } from "node:os";
import { join } from "node:path";
import vm from "node:vm";
import { enc } from "./encode.mjs";

const here = fileURLToPath(new URL(".", import.meta.url));
const repo = join(here, "../..");
const args = process.argv.slice(2);
const opt = (n) => { const i = args.indexOf(n); return i >= 0 ? args[i + 1] : undefined; };
const filter = opt("--filter");
const record = args.includes("--record");
const rxc = process.env.RXC ?? join(repo, `compiler/target/${process.env.RX_PROFILE ?? "release"}/rxc`);
const TIMEOUT = Number(process.env.T262_TIMEOUT ?? 15000);
const RSS_MB = 2048;
const JOBS = Math.max(1, Number(process.env.RX_JOBS) || Math.min(4, Math.ceil(availableParallelism() / 4)));
const outDir = join(here, ".out"); rmSync(outDir, { recursive: true, force: true }); mkdirSync(outDir, { recursive: true });
const RENDERER = join(repo, "ref/compile/string-renderer.ts");
if (!existsSync(rxc)) { console.error(`test262: no rxc at ${rxc} (cargo build --release in compiler/) — UNMEASURED`); process.exit(1); }

const { test262: pin, cases: all } = JSON.parse(readFileSync(join(here, "cases.json"), "utf8"));
const cases = all.filter(c => !filter || c.id.includes(filter) || c.category.includes(filter));
const t0 = Date.now();

// ---- what Node says
const expected = new Map();
for (const c of cases) {
  if (c.outcome === "c") { expected.set(c.id, "refused"); continue; }
  try { expected.set(c.id, enc(vm.runInNewContext(`"use strict"; (${c.js ?? c.expr}\n)`, {}, { timeout: 1000 }))); }
  catch (e) { console.error(`test262: Node throws on ${c.id} (${c.js ?? c.expr}): ${e.message} — the corpus is stale (node ref/test262/extract.mjs)`); process.exit(1); }
}
const answers = new Map(cases.map(c => [c.id, {}]));
const put = (id, lane, a) => { answers.get(id)[lane] = a; };

// ---- a command over a chunk of cases, with a wall-time limit; a chunk that times out or dies is run again one case at a time,
// each with the limit (a hang costs one limit per case that hangs, not a bisection)
let lastFail = "";
function runCmd(cmd, argv, input, ms) {
  lastFail = "unreadable output";
  try { return { out: execFileSync(cmd, argv, { input, timeout: ms, killSignal: "SIGKILL", maxBuffer: 1 << 30, stdio: ["pipe", "pipe", "pipe"] }).toString() }; }
  catch (e) { if (e.stdout?.length && e.status === 1) return { out: e.stdout.toString() }; lastFail = e.signal ? `hang: killed (${e.signal}) after ${ms} ms` : `crash: exit ${e.status}: ${String(e.stderr ?? "").slice(0, 300)}`; return { fail: lastFail }; }
}
function chunked(items, size, each, single) {
  for (let i = 0; i < items.length; i += size) { const xs = items.slice(i, i + size); if (each(xs) === false) for (const x of xs) if (each([x]) === false) single(x); }
}
const pathOf = c => join(here, c.file);

// the crate's checker
chunked(cases, 100, (xs) => {
  const r = runCmd(rxc, ["check", "--json", ...xs.map(pathOf)], undefined, TIMEOUT + 100 * xs.length);
  if (r.fail) return false;
  let j; try { j = JSON.parse(r.out); } catch { return false; }
  const by = new Map(); for (const d of j.diagnostics) { if (!by.has(d.file)) by.set(d.file, new Set()); by.get(d.file).add(d.code); }
  for (const c of xs) put(c.id, "crate-check", by.has(pathOf(c)) ? { kind: "refused", codes: [...by.get(pathOf(c))] } : { kind: "value", enc: "accepted" });
}, (c) => put(c.id, "crate-check", { kind: "error", msg: `rxc check: no answer for this case alone (${lastFail})` }));

// the crate's lowering, for the three targets
const entries = new Map();
chunked(cases, 50, (xs) => {
  const reqs = xs.map(c => ({ id: c.id, entry: pathOf(c), files: { [pathOf(c)]: readFileSync(pathOf(c), "utf8") }, conformance: true, extra: [], renderer: RENDERER }));
  const r = runCmd(rxc, ["lower"], JSON.stringify(reqs), TIMEOUT + 200 * xs.length);
  if (r.fail) return false;
  let rs; try { rs = JSON.parse(r.out); } catch { return false; }
  for (const x of rs) {
    if (x.panic) { put(x.id, "crate-lower", { kind: "error", msg: `panic: ${String(x.panic).slice(0, 300)}` }); continue; }
    if (x.refused) { put(x.id, "crate-lower", { kind: "refused", codes: ["refused"] }); continue; }
    if (x.error) { put(x.id, "crate-lower", { kind: "refused", codes: [/: line \d+: /.test(x.error) ? "PARSE" : "error"], msg: x.error }); continue; }
    if (x.compileError) { put(x.id, "crate-lower", { kind: "refused", codes: ["not compiled"], msg: x.compileError }); continue; }
    const per = {};
    try {
      for (const [name, ts] of Object.entries(x.files)) for (const t of ["dom", "ssr", "universal"]) { if (typeof ts[t] !== "string") throw new Error(`${name} ${t}: ${JSON.stringify(ts[t])}`); const d = join(outDir, "crate", t, x.id); mkdirSync(d, { recursive: true }); writeFileSync(join(d, name), runtimeAt(ts[t], t)); per[t] = join(outDir, "crate", t, x.id, x.entry); }
      put(x.id, "crate-lower", { kind: "value", enc: "compiled" }); entries.set(x.id, per);
    } catch (e) { put(x.id, "crate-lower", { kind: "error", msg: e.message.slice(0, 300) }); }
  }
}, (c) => put(c.id, "crate-lower", { kind: "error", msg: `rxc lower: no answer for this case alone (${lastFail})` }));

// ---- the lanes that run a module, each in processes the runner can kill
const STRIP = ["--experimental-strip-types", "--no-warnings", "--max-old-space-size=1024"];
const BROWSER = [...STRIP, "--conditions=browser", "--conditions=development"];
const LANES = { ref: { argv: BROWSER, names: ["ref-check", "ref-interp", "ref-compiled"] }, universal: { argv: BROWSER, names: ["crate-universal"] }, dom: { argv: BROWSER, names: ["crate-dom"] }, ssr: { argv: STRIP, names: ["crate-ssr"] } };
const rssOf = (pid) => { try { return Number(execFileSync("ps", ["-o", "rss=", "-p", String(pid)]).toString().trim()) / 1024; } catch { return 0; } };
function pool(lane, items) {
  const { argv, names } = LANES[lane]; const todo = [...items];
  const one = () => new Promise(done => {
    let child, current, timer, watch, ready = false;
    const fail = (why) => { if (current) for (const n of names) put(current.id, n, { kind: "error", msg: why }); current = undefined; };
    const next = () => { clearTimeout(timer); current = todo.shift(); if (!current) { child.send(null); return; } timer = setTimeout(() => { fail(`hang: no answer in ${TIMEOUT} ms (killed)`); child.kill("SIGKILL"); }, TIMEOUT); child.send(current); };
    const start = () => {
      child = fork(process.env.T262_WORKER ?? join(here, "worker.ts"), [lane, outDir], { execArgv: argv, stdio: ["ignore", "ignore", "pipe", "ipc"], cwd: join(repo, "ref") });
      let err = ""; child.stderr.on("data", d => { err = (err + d).slice(-2000); });
      watch = setInterval(() => { const mb = rssOf(child.pid); if (mb > RSS_MB) { fail(`memory: ${Math.round(mb)} MB resident, past ${RSS_MB} MB (killed)`); child.kill("SIGKILL"); } }, 500);
      child.on("message", m => { if (m.ready) { ready = true; next(); return; } if (current && m.id === current.id) { for (const [n, a] of Object.entries(m.r)) put(m.id, n, a); current = undefined; next(); } });
      child.on("exit", (code, sig) => {
        clearInterval(watch); clearTimeout(timer);
        if (!ready) { for (const c of [current, ...todo].filter(Boolean)) for (const n of names) put(c.id, n, { kind: "error", msg: `crash: the ${lane} worker did not start: ${(err.split("\n").find(l => /Error|error:/.test(l)) ?? err.slice(-200)).trim()}` }); todo.length = 0; done(); return; }
        if (current) fail(`crash: the worker exited (${sig ?? code}) ${err.slice(-300)}`);
        if (todo.length) { ready = false; start(); } else done();
      });
    };
    start();
  });
  return Promise.all(Array.from({ length: Math.min(JOBS, items.length) }, one));
}
const valued = cases.filter(c => c.outcome !== "c");
await Promise.all([
  pool("ref", cases.map(c => ({ id: c.id, path: pathOf(c) }))),
  ...["universal", "dom", "ssr"].map(t => pool(t, valued.filter(c => entries.has(c.id)).map(c => ({ id: c.id, path: pathOf(c), entry: entries.get(c.id)[t] })))),
]);

// ---- verdicts
const VALUE_LANES = ["crate-universal", "crate-dom", "crate-ssr", "ref-interp", "ref-compiled"];
const show = (a) => !a ? "nothing" : a.kind === "value" ? a.enc : a.kind === "refused" ? `refused ${a.codes.join(",")}${a.msg ? ` (${a.msg.slice(0, 160)})` : ""}` : `${a.kind}${a.msg ? `: ${a.msg}` : ""}`;
/** What went wrong where no value or verdict came: a hang (killed at the wall-time limit), memory (killed at the limit), or a crash. */
const broke = (x) => /\bhang\b/.test(x?.msg ?? "") ? "hang" : /^memory/.test(x?.msg ?? "") ? "memory" : "crash";
function verdict(c) {
  const a = answers.get(c.id); const bad = [];
  const lanes = c.outcome === "c" ? ["crate-check", "crate-lower", "ref-check"] : ["crate-check", "crate-lower", "ref-check", ...VALUE_LANES];
  for (const l of lanes) {
    const x = a[l];
    if (c.outcome === "c") {
      if (x?.kind === "refused") continue;
      bad.push([l, x?.kind === "value" ? "accepted what must be refused" : broke(x), show(x)]); continue;
    }
    if (l === "crate-check" || l === "crate-lower" || l === "ref-check") {
      if (x?.kind === "value") continue;
      bad.push([l, x?.kind === "refused" ? "wrong refusal" : broke(x), show(x)]); continue;
    }
    if (!x) { if ((l.startsWith("ref-") ? a["ref-check"] : a["crate-lower"])?.kind === "value") bad.push([l, "crash", "no answer"]); continue; }   // not run: refused by its own checker or lowering, already counted
    if (x.kind === "value" && x.enc === expected.get(c.id)) continue;
    bad.push([l, x.kind === "value" ? "silent wrong value" : x.kind === "refused" ? "wrong refusal" : broke(x), show(x)]);
  }
  return bad;
}
const results = cases.map(c => ({ c, bad: verdict(c) }));
const listPath = join(here, "expected-failures.json");
const list = existsSync(listPath) ? JSON.parse(readFileSync(listPath, "utf8")) : {};
const sig = (bad) => bad.map(([l, k]) => `${l}: ${k}`).sort();
const problems = [];
for (const { c, bad } of results) {
  const want = list[c.id]; const got = sig(bad);
  if (!want && got.length) problems.push(`NEW FAILURE ${c.id} (${c.outcome}) \`${c.expr}\`\n${bad.map(([l, k, s]) => `    ${l}: ${k} — got ${s}${k === "silent wrong value" ? `, Node ${expected.get(c.id)}` : ""}`).join("\n")}`);
  else if (want && !got.length) problems.push(`NOW PASSES ${c.id} (${c.outcome}) \`${c.expr}\` — listed as "${want.cause}": take it off ref/test262/expected-failures.json`);
  else if (want && JSON.stringify(want.lanes) !== JSON.stringify(got)) problems.push(`CHANGED ${c.id} (${c.outcome}) \`${c.expr}\`: listed ${JSON.stringify(want.lanes)}, now ${JSON.stringify(got)}\n${bad.map(([l, k, s]) => `    ${l}: ${k} — got ${s}`).join("\n")}`);
}
if (!filter) for (const id of Object.keys(list)) if (!answers.has(id)) problems.push(`STALE ${id}: listed, but no case has this id`);
for (const [id, w] of Object.entries(list)) if (answers.has(id) && (!w.cause || /^UNCLASSIFIED/.test(w.cause))) problems.push(`UNCLASSIFIED ${id}: a listed failure needs its cause`);

// ---- the report
const count = (xs, k) => Object.entries(xs.reduce((m, x) => (m[k(x)] = (m[k(x)] ?? 0) + 1, m), {})).map(([x, n]) => `${x} ${n}`).join(", ");
const failing = results.filter(r => r.bad.length);
console.log(`test262 @ ${pin}: ${cases.length} cases${filter ? ` (filter ${filter})` : ""} — ${count(cases, c => c.outcome)} — lanes: crate check, crate lower, crate dom/ssr/universal run, ref check, ref interpreter, ref compiled (universal)`);
console.log(`  passed ${cases.length - failing.length}, failed ${failing.length} (${count(failing, r => r.c.outcome)})`);
const causes = {}; for (const { c, bad } of failing) { const k = list[c.id]?.cause ?? "(not listed)"; (causes[k] ??= []).push(c.id); }
for (const [k, ids] of Object.entries(causes).sort((a, b) => b[1].length - a[1].length)) console.log(`  ${ids.length} × ${k}`);
const detail = results.map(({ c, bad }) => ({ id: c.id, outcome: c.outcome, category: c.category, expr: c.expr, expected: expected.get(c.id), answers: answers.get(c.id), failures: bad.map(([l, k, s]) => ({ lane: l, kind: k, got: s })) }));
writeFileSync(opt("--json") ?? join(outDir, "results.json"), JSON.stringify(detail, null, 1));
if (record) {
  const next = {}; for (const { c, bad } of results) if (bad.length) next[c.id] = { cause: list[c.id]?.cause ?? "UNCLASSIFIED", lanes: sig(bad) };
  if (filter) for (const [id, w] of Object.entries(list)) if (!answers.has(id)) next[id] = w;
  writeFileSync(listPath, JSON.stringify(Object.fromEntries(Object.entries(next).sort(([a], [b]) => a < b ? -1 : 1)), null, 1) + "\n");
  console.log(`  --record: wrote ${Object.keys(next).length} entries to ref/test262/expected-failures.json`);
}
console.log(`  ${((Date.now() - t0) / 1000).toFixed(1)} s, ${JOBS} process(es) per lane, ${TIMEOUT} ms per case`);
if (problems.length && !record) { console.log(`\n${problems.length} problem(s) against ref/test262/expected-failures.json:\n${problems.join("\n")}`); process.exit(1); }
console.log(record ? "" : "test262: every failure is a listed one, with its cause");
