// The content mapper cross-check (spec/11 CP-8g): the benchmark's programs and their probes type-checked twice — by
// rx-tsc, the checker of record (tsrs through its API, each projection served from memory), and by tsrs's own command
// line reading each `.rx` through the crate's content mapper (`rxc mapper`, over the store `rxc project --store`
// writes) — and every TypeScript error compared by file, line, column, code and message. Any difference fails.
//   node bench/mapper.mjs [task…] [--out dir] [--plant shift|drop] [--time n] [--keep]
// Units: every task without a `prepare` step (a router's that needs a `vite build` first is left out), each as its good
// program, each `types` probe and each `bad` entry TypeScript refuses (`ts`), with its edit applied; and examples/shop.
// --plant shift: every segment's original start one byte on, in every store (a positive control: it must fail).
// --plant atom: only each range's original start one byte on (tsrs checks a verbatim segment's text, not an atom's).
// --plant drop: the store's mappings for the last file of every unit dropped (the same).
// --time n: each arm run once more and then n times per unit, and the times written (medians; run it alone:
// node scripts/heavy.mjs mapper --exclusive -- node bench/mapper.mjs --time 3).
// rx-tsc stays the checker of record: it also checks each `.d.rx` against its module (TY-6), and runs the strict and
// host-drift gates; what it says of a `.d.rx` is not compared here (the mapper arm reads no `.d.rx`).
import { cpSync, existsSync, mkdirSync, readFileSync, readdirSync, realpathSync, rmSync, symlinkSync, writeFileSync } from "node:fs";
import { spawnSync } from "node:child_process";
import { createRequire } from "node:module";
import path from "node:path";
import { pathToFileURL } from "node:url";
import { here, repo, rxc, stage, workspace, ws } from "./harness.mjs";

const args = process.argv.slice(2);
const opt = (k, d) => (args.includes(k) ? args[args.indexOf(k) + 1] : d);
const valued = new Set(["--out", "--plant", "--time"]);
const ids = args.filter((a, i) => !a.startsWith("--") && !valued.has(args[i - 1]));
const plant = opt("--plant", null), reps = Number(opt("--time", "0"));
const out = path.resolve(opt("--out", path.join(here, ".out/mapper")));
const LS = path.join(repo, "tooling/rx-language-server");
const NODE = [process.execPath, "--max-old-space-size=4096"];
const TIMEOUT = 300_000;

/** tsrs's own binary, at the version the language server pins, for this platform. */
function tsrsBinary() {
  const req = createRequire(path.join(LS, "package.json"));
  const tsrs = req("tsrs/package.json");
  const pkg = `@tsrs/${process.platform}-${process.arch}${process.platform === "linux" ? "-gnu" : ""}`;
  const at = path.join(path.dirname(createRequire(req.resolve("tsrs/package.json")).resolve(`${pkg}/package.json`)), process.platform === "win32" ? "tsrs.exe" : "tsrs");
  if (!existsSync(at)) throw new Error(`UNMEASURED: no tsrs binary at ${at} (${pkg})`);
  return { at, version: tsrs.version };
}

/** A command, its output in files, wall time and (with /usr/bin/time where it is BSD's or GNU's) CPU and peak RSS. */
function run(cmd, argv, cwd, env, file, timed = false) {
  const mac = process.platform === "darwin", wrap = timed && existsSync("/usr/bin/time");
  const t0 = performance.now();
  const r = spawnSync(wrap ? "/usr/bin/time" : cmd, wrap ? [mac ? "-l" : "-v", cmd, ...argv] : argv, { cwd, env: { ...process.env, ...env }, encoding: "utf8", timeout: TIMEOUT, maxBuffer: 1 << 28 });
  const wall = (performance.now() - t0) / 1000;
  writeFileSync(file, `${r.stdout ?? ""}`);
  writeFileSync(file + ".err", `${r.stderr ?? ""}${r.error ? `\n${r.error}` : ""}\nexit ${r.status} ${r.signal ?? ""}\n`);
  let cpu = NaN, rssMB = NaN;
  if (wrap) {
    const e = r.stderr ?? "";
    const m = mac ? /([\d.]+) real\s+([\d.]+) user\s+([\d.]+) sys/.exec(e) : null;
    if (m) cpu = +m[2] + +m[3];
    const u = /User time \(seconds\): ([\d.]+)/.exec(e), s = /System time \(seconds\): ([\d.]+)/.exec(e);
    if (u && s) cpu = +u[1] + +s[1];
    const rss = mac ? /(\d+)\s+maximum resident set size/.exec(e) : /Maximum resident set size \(kbytes\): (\d+)/.exec(e);
    if (rss) rssMB = Math.round(+rss[1] / (mac ? 1048576 : 1024));
  }
  return { status: r.status, signal: r.signal, error: r.error ? String(r.error) : undefined, stdout: r.stdout ?? "", wall, cpu, rssMB };
}

/** `file(line,col): error TSnnnn: message` and the lines that continue it (a message's chain, indented), as tsc prints
 *  with --pretty false; `error TSnnnn: …` with no file is a program's own. */
function diagnostics(text, dir) {
  const rows = [];
  for (const l of text.split("\n")) {
    const m = /^(.+?)\((\d+),(\d+)\): (error|warning) TS(\d+): (.*)$/.exec(l);
    const g = !m && /^(error|warning) TS(\d+): (.*)$/.exec(l);
    if (m) rows.push({ file: path.relative(dir, path.resolve(dir, m[1])), line: +m[2], col: +m[3], code: +m[5], msg: m[6] });
    else if (g) rows.push({ file: "", line: 0, col: 0, code: +g[2], msg: g[3] });
    else if (/^\s/.test(l) && l.trim() && rows.length && rows.at(-1).open) rows.at(-1).msg += "\n" + l.trimEnd();
    else { if (rows.length) rows.at(-1).open = false; continue; }
    if (m || g) rows.at(-1).open = true;
  }
  return rows.map(({ open, ...r }) => r);
}
const key = d => `${d.file}:${d.line}:${d.col} TS${d.code} ${d.msg}`;

function variants(task) {
  const vs = [{ k: "good", edits: [] }];
  (task.types ?? []).forEach((p, i) => vs.push({ k: `types${i}`, name: p.name, refused: true, edits: [[p.file ?? "main.rx", p.edit]] }));
  (task.bad ?? []).forEach((b, i) => { if (b.ts && b.edit) vs.push({ k: `badts${i}`, name: b.name, refused: true, edits: [[b.file ?? "main.rx", b.edit], ...(b.edit2 ? [[b.file2 ?? b.file ?? "main.rx", b.edit2]] : [])] }); });
  return vs;
}

function walk(d, out = []) {
  for (const e of readdirSync(d, { withFileTypes: true })) {
    if (e.name === "node_modules" || e.name.startsWith(".")) continue;
    const p = path.join(d, e.name);
    if (e.isDirectory()) walk(p, out); else if (e.name.endsWith(".rx") && !e.name.endsWith(".d.rx")) out.push(p);
  }
  return out;
}

const median = xs => { const s = xs.filter(Number.isFinite).sort((a, b) => a - b); return s.length ? s[(s.length - 1) >> 1] : NaN; };

// ---- the units ----
const tsrs = tsrsBinary();
workspace();
rmSync(out, { recursive: true, force: true });
mkdirSync(out, { recursive: true });
// the units' node_modules: the workspace's packages, each linked, and the content mapper's package beside them (the
// checker finds a mapper by its package's name; nothing is written into the workspace's own folder)
const nm = path.join(out, "node_modules");
mkdirSync(nm);
for (const e of readdirSync(path.join(ws, "node_modules"))) if (e !== ".reactivescript") symlinkSync(path.join(ws, "node_modules", e), path.join(nm, e));
mkdirSync(path.join(nm, "rx-content-mapper"));
writeFileSync(path.join(nm, "rx-content-mapper/package.json"), JSON.stringify({ name: "rx-content-mapper", version: "0.0.0", typescript: { contentMapper: { exec: [rxc, "mapper"] } } }, null, 1));
const prelude = path.join(realpathSync(nm), ".reactivescript/prelude");

const all = readdirSync(path.join(here, "tasks")).filter(id => existsSync(path.join(here, "tasks", id, "task.mjs"))).sort();
const tasks = [];
for (const id of ids.length ? ids.filter(i => !i.startsWith("dir:")) : all) {
  const task = (await import(pathToFileURL(path.join(here, "tasks", id, "task.mjs")))).default;
  if (task.prepare) { console.log(`${id}: left out (a prepare step)`); continue; }
  tasks.push({ id, from: stage(id), task });
}
for (const d of ids.length ? ids.filter(i => i.startsWith("dir:")).map(i => i.slice(4)) : ["examples/shop"]) tasks.push({ id: path.basename(d), from: path.resolve(repo, d), task: {}, example: true });

// an example has no tsconfig of its own: the one a staged task is given (harness.mjs `stage`)
const DEFAULT_TSCONFIG = { compilerOptions: { jsx: "preserve", jsxImportSource: "@solidjs/web", strict: true, noImplicitAny: true, target: "ES2022", module: "ESNext", moduleResolution: "Bundler", allowImportingTsExtensions: true, noEmit: true, skipLibCheck: true, lib: ["ES2023", "DOM", "DOM.Iterable"], types: [] }, include: ["**/*.rx", "**/*.d.ts"], exclude: ["node_modules", "dist", ".build"] };
const results = [], problems = [];
for (const { id, from, task } of tasks) {
  for (const v of variants(task)) {
    const unit = `${id}/${v.k}`, dir0 = path.join(out, id, v.k);
    cpSync(from, dir0, { recursive: true, verbatimSymlinks: true });
    const dir = realpathSync(dir0);
    if (!existsSync(path.join(dir, "tsconfig.json"))) writeFileSync(path.join(dir, "tsconfig.json"), JSON.stringify(DEFAULT_TSCONFIG, null, 1));
    let applied = true;
    for (const [f, [a, b]] of v.edits) {
      const p = path.join(dir, f), t = readFileSync(p, "utf8");
      if (t.split(a).length !== 2) { applied = false; break; }
      writeFileSync(p, t.replace(a, b));
    }
    if (!applied) { problems.push(`${unit}: its edit does not apply once`); continue; }
    const S = f => path.join(dir, ".mapper", f);
    mkdirSync(path.join(dir, ".mapper"));
    // the mapper's project: the unit's own, reading `.rx` through the mapper (and no `.d.rx`, which is no module)
    const own = JSON.parse(readFileSync(path.join(dir, "tsconfig.json"), "utf8"));
    const store = S("store.json");
    writeFileSync(path.join(dir, "tsconfig.mapper.json"), JSON.stringify({
      extends: "./tsconfig.json",
      compilerOptions: { allowArbitraryExtensions: true },
      ...(own.include ? { include: own.include } : {}), exclude: [...(own.exclude ?? ["node_modules"]), "**/*.d.rx", ".mapper"], ...(own.files ? { files: own.files } : {}),
      contentMappers: [{ package: "rx-content-mapper", extensions: [".rx"], options: { projections: store } }],
    }, null, 1));
    const rxTsc = () => run(NODE[0], [...NODE.slice(1), path.join(LS, "bin/tsc.js"), "--noEmit", "-p", "tsconfig.json", "--pretty", "false"], dir, { RXC: rxc }, S("rx-tsc.txt"), reps > 0);
    const files = walk(dir);
    const makeStore = () => run(rxc, ["project", "--store", "--prelude", prelude, ...files], dir, {}, store, reps > 0);
    const checkStore = () => run(tsrs.at, ["-p", "tsconfig.mapper.json", "--runExternalCode", "--pretty", "false", "--noEmit"], dir, {}, S("tsrs.txt"), reps > 0);
    const base = rxTsc();   // first: it writes the prelude the projections import (node_modules/.reactivescript)
    const made = makeStore();
    const res = { unit, name: v.name ?? "the program", files: files.length };
    results.push(res);
    if (made.status !== 0) { problems.push(`${unit}: rxc project --store failed (exit ${made.status}): ${S("store.json.err")}`); continue; }
    if (!existsSync(prelude + ".d.ts")) { problems.push(`${unit}: no prelude at ${prelude}.d.ts after rx-tsc`); continue; }
    const st = JSON.parse(readFileSync(store, "utf8"));
    res.flattened = st.flattened;
    res.segments = Object.values(st.files).reduce((a, f) => a + (f.mappings?.length ?? 0), 0);
    if (plant) {   // the positive control: a store whose places are wrong must fail the comparison
      const fs = Object.values(st.files);
      if (plant === "shift") for (const f of fs) f.mappings = f.mappings.map(([g, gn, s, n, k]) => [g, gn, Math.min(s + 1, Buffer.byteLength(f.source) - n), n, k]);
      else if (plant === "atom") for (const f of fs) f.mappings = f.mappings.map(([g, gn, s, n, k]) => (k === 1 ? [g, gn, Math.min(s + 1, Buffer.byteLength(f.source) - n), n, k] : [g, gn, s, n, k]));
      else if (plant === "drop") { if (fs.length) fs.at(-1).mappings = []; }
      else throw new Error(`--plant ${plant}: shift, atom or drop`);
      writeFileSync(store, JSON.stringify(st));
    }
    const mapped = checkStore();
    const a = diagnostics(base.stdout, dir).filter(d => !d.file.endsWith(".d.rx")), b = diagnostics(mapped.stdout, dir);
    res.rxTsc = a.length; res.mapper = b.length;
    res.exit = { rxTsc: base.status, mapper: mapped.status };
    // rx-tsc exits 2 when it found errors of its own or TypeScript's; tsrs 2 for TypeScript's: anything else is a failure
    if (![0, 1, 2].includes(base.status)) problems.push(`${unit}: rx-tsc did not finish (exit ${base.status} ${base.signal ?? ""}): ${S("rx-tsc.txt.err")}`);
    if (![0, 1, 2].includes(mapped.status)) problems.push(`${unit}: tsrs did not finish (exit ${mapped.status} ${mapped.signal ?? ""}): ${S("tsrs.txt.err")}`);
    const left = b.map(key), only = [];
    for (const d of a.map(key)) { const i = left.indexOf(d); if (i < 0) only.push(`rx-tsc only: ${d}`); else left.splice(i, 1); }
    for (const d of left) only.push(`mapper only: ${d}`);
    res.differences = only;
    for (const d of only) problems.push(`${unit}: ${d}`);
    if (v.refused && a.length === 0) problems.push(`${unit}: a variant TypeScript refuses, and rx-tsc reports no TypeScript error (nothing was compared)`);
    if (reps > 0) {
      const arms = { rxTsc: [base], store: [made], tsrs: [mapped] };
      for (let r = 0; r < reps; r++) { arms.rxTsc.push(rxTsc()); arms.store.push(makeStore()); arms.tsrs.push(checkStore()); }
      const t = rs => ({ coldWall: rs[0].wall, coldCpu: rs[0].cpu, warmWall: median(rs.slice(1).map(x => x.wall)), warmCpu: median(rs.slice(1).map(x => x.cpu)), rssMB: median(rs.map(x => x.rssMB)) });
      res.time = { rxTsc: t(arms.rxTsc), store: t(arms.store), tsrs: t(arms.tsrs) };
      res.varies = Object.entries({ rxTsc: arms.rxTsc, tsrs: arms.tsrs }).filter(([, rs]) => new Set(rs.map(x => x.stdout)).size > 1).map(([k]) => k);
      for (const k of res.varies) problems.push(`${unit}: ${k}'s answer varied between runs`);
    }
    console.log(`${unit}: rx-tsc ${a.length}, mapper ${b.length}, differences ${only.length}${res.time ? `; warm wall rx-tsc ${res.time.rxTsc.warmWall.toFixed(3)} s, store ${res.time.store.warmWall.toFixed(3)} s, tsrs ${res.time.tsrs.warmWall.toFixed(3)} s` : ""}`);
  }
}

// ---- the record ----
const sum = f => results.reduce((n, r) => n + (f(r) ?? 0), 0);
const summary = {
  tree: spawnSync("git", ["rev-parse", "HEAD"], { cwd: repo, encoding: "utf8" }).stdout.trim(),
  tsrs: tsrs.version, platform: `${process.platform}-${process.arch}`, plant,
  units: results.length, tasks: new Set(results.map(r => r.unit.split("/")[0])).size,
  rxTscErrors: sum(r => r.rxTsc), mapperErrors: sum(r => r.mapper), differences: sum(r => r.differences?.length),
  segments: sum(r => r.segments),
  flattened: Object.fromEntries(["mappings", "mappingsNested", "mappingsNotText", "ranges", "rangesEmpty", "rangePieces"].map(k => [k, sum(r => r.flattened?.[k])])),
};
if (reps > 0) {
  const timed = results.filter(r => r.time), tot = (arm, k) => Math.round(timed.reduce((n, r) => n + r.time[arm][k], 0) * 1000) / 1000;
  summary.time = Object.fromEntries(["rxTsc", "store", "tsrs"].map(arm => [arm, { coldWall: tot(arm, "coldWall"), coldCpu: tot(arm, "coldCpu"), warmWall: tot(arm, "warmWall"), warmCpu: tot(arm, "warmCpu"), medianUnitWarmWall: median(timed.map(r => r.time[arm].warmWall)), medianRssMB: median(timed.map(r => r.time[arm].rssMB)) }]));
  summary.time.reps = reps;
}
if (results.length === 0) problems.push("UNMEASURED: no unit was run");
if (summary.rxTscErrors === 0) problems.push("UNMEASURED: rx-tsc reported no TypeScript error on any unit: nothing was compared");
summary.problems = problems;
writeFileSync(path.join(out, "results.json"), JSON.stringify({ summary, results }, null, 1));
console.log(JSON.stringify({ ...summary, problems: problems.length }));
for (const p of problems) console.log(`FAIL ${p}`);
console.log(problems.length ? `${problems.length} failures (${path.join(out, "results.json")})` : `the mapper agrees with rx-tsc: ${summary.rxTscErrors} TypeScript errors over ${summary.units} units`);
process.exit(problems.length ? 1 : 0);
