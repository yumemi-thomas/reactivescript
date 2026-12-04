// Broken modules (ref/broken/README.md): what the importer of a broken module is told, on every surface that reports
// diagnostics. Each case of cases/ is a small program — main.rx imports a component, an equation, a fn and an action and
// uses each twice — with one module broken (a parse error, a checker error, exports gone, a file that is not there, an
// import of ""). For each case and surface the diagnostics are collected as (file, line, code) and held to:
//   root    each root cause of case.json is reported, at its file and line (and code, where case.json names one)
//   quiet   nothing else is reported, except at most one diagnostic (a distinct code) on the import lines of each importer
//           — "imports a broken module" — and nothing at the uses of what was imported (a cascade)
// The failures known are expected-failures.json, by case and surface, with what was counted and a cause: one not listed,
// or a listed one that passes or whose counts changed, fails the run — the list only shrinks.
//   node ref/broken/run.mjs [--only surface,…] [--filter case] [--record] [--json out.json]
// Surfaces: check (`rxc check`), check-json (`rxc check --json`), app (`rxc app`), vite (the Vite front end's compile,
// compiler/vite.mjs, as Solid's plugin calls it, type-check off), ref (ref/'s loader and checker, as bench/ref-check.ts),
// ls (the language server over LSP: each module's diagnostics, the crate's and TypeScript's), tsc (rx-tsc).
// env: RXC (default compiler/target/$RX_PROFILE/rxc), BROKEN_VITE (another compiler/vite.mjs), BROKEN_REF_CHECK (another
// bench/ref-check.ts) — a planted copy each, for a positive control; BROKEN_TIMEOUT (ms per
// process, 30000). A surface whose prerequisites are missing is UNMEASURED, and fails the run.
import { readFileSync, writeFileSync, mkdirSync, mkdtempSync, realpathSync, rmSync, existsSync, readdirSync, cpSync, symlinkSync } from "node:fs";
import { spawn } from "node:child_process";
import { fileURLToPath, pathToFileURL } from "node:url";
import { createRequire } from "node:module";
import { tmpdir } from "node:os";
import { join, relative, isAbsolute, resolve } from "node:path";

const here = fileURLToPath(new URL(".", import.meta.url));
const repo = join(here, "../..");
const args = process.argv.slice(2);
const opt = (n, d) => { const i = args.indexOf(n); return i >= 0 ? args[i + 1] : d; };
const record = args.includes("--record"), filter = opt("--filter");
const SURFACES = ["check", "check-json", "app", "vite", "ref", "ls", "tsc"];
const only = opt("--only") ? opt("--only").split(",") : SURFACES;
const rxc = process.env.RXC ?? join(repo, `compiler/target/${process.env.RX_PROFILE ?? "release"}/rxc`);
const TIMEOUT = Number(process.env.BROKEN_TIMEOUT ?? 30000);
const LS = join(repo, "tooling/rx-language-server");
const t0 = Date.now();

// ---- the cases, copied outside the repository (a module's loader looks for the package.json above it), each a project
// with a tsconfig and Solid's packages, as the editor and rx-tsc read one
const casesDir = join(here, "cases"), listPath = join(here, "expected-failures.json");
const cases = readdirSync(casesDir).filter(c => existsSync(join(casesDir, c, "case.json")) && (!filter || c.includes(filter))).sort()
  .map(id => ({ id, ...JSON.parse(readFileSync(join(casesDir, id, "case.json"), "utf8")) }));
const tree = realpathSync(mkdtempSync(join(tmpdir(), "rx-broken-")));
process.on("exit", () => rmSync(tree, { recursive: true, force: true }));
const TSCONFIG = { compilerOptions: { jsx: "preserve", jsxImportSource: "@solidjs/web", strict: true, noImplicitAny: false, target: "ES2022", module: "ESNext", moduleResolution: "Bundler", allowImportingTsExtensions: true, noEmit: true, skipLibCheck: true, lib: ["ES2022", "DOM"], types: [] }, include: ["*.rx", "*.ts"] };
const solidModules = join(repo, "ref/node_modules");
for (const c of cases) {
  const dir = join(tree, c.id); c.dir = dir;
  cpSync(join(casesDir, c.id), dir, { recursive: true, filter: s => !s.endsWith("case.json") });
  writeFileSync(join(dir, "package.json"), JSON.stringify({ name: `broken-${c.id}`, private: true, type: "module" }));
  writeFileSync(join(dir, "tsconfig.json"), JSON.stringify(TSCONFIG, null, 2));
  if (existsSync(solidModules)) {
    mkdirSync(join(dir, "node_modules/@reactivescript"), { recursive: true });
    for (const d of readdirSync(solidModules).filter(f => !f.startsWith("."))) symlinkSync(join(solidModules, d), join(dir, "node_modules", d), "dir");
    symlinkSync(join(repo, "runtime"), join(dir, "node_modules/@reactivescript/runtime"), "dir");
  }
  c.modules = readdirSync(dir).filter(f => f.endsWith(".rx")).sort();
}

// ---- running a process, killed past the time limit (the result is then an error, never an empty answer)
function run(cmd, argv, cwd, env = {}) {
  return new Promise(done => {
    const child = spawn(cmd, argv, { cwd, env: { ...process.env, ...env }, stdio: ["ignore", "pipe", "pipe"] });
    let out = "", err = "", why = null;
    child.stdout.on("data", d => { out += d; }); child.stderr.on("data", d => { err += d; });
    const timer = setTimeout(() => { why = `hang: no answer in ${TIMEOUT} ms (killed)`; child.kill("SIGKILL"); }, TIMEOUT);
    child.on("error", e => { why = `could not start ${cmd}: ${e.message}`; });
    child.on("close", (code, sig) => { clearTimeout(timer); done({ code, sig, out, err, why }); });
  });
}
const rel = (c, f) => { const p = isAbsolute(f) ? f : resolve(c.dir, f); return relative(c.dir, p); };
const fromText = (c, text) => {
  // `file:line[:col]: error CODE [rule] message`, as rxc check and the front end print them; `file: error CODE` has no line
  const ds = [];
  for (const l of text.split("\n")) {
    const m = /^(.+?\.rx)(?::(\d+)(?::\d+)?)?: error (\w+)\b/.exec(l.trim());
    if (m) ds.push({ file: rel(c, m[1]), line: Number(m[2] ?? 0), code: m[3] });
  }
  return ds;
};
const unmeasured = why => ({ unmeasured: why });

// ---- the surfaces: each answers, for a case, its diagnostics [{file, line, code}] or { unmeasured } or { error }
const surfaces = {
  async check(c) {
    if (!existsSync(rxc)) return unmeasured(`no rxc at ${rxc}`);
    const r = await run(rxc, ["check", "main.rx"], c.dir);
    if (r.why || r.sig || (r.code !== 0 && r.code !== 1)) return { error: r.why ?? `exit ${r.sig ?? r.code}: ${r.err.slice(-300)}` };
    const ds = fromText(c, r.err);
    if (r.code === 1 && !ds.length) return { error: `exit 1 with no diagnostic: ${r.err.slice(-300)}` };
    return ds;
  },
  async "check-json"(c) {
    if (!existsSync(rxc)) return unmeasured(`no rxc at ${rxc}`);
    const r = await run(rxc, ["check", "--json", "main.rx"], c.dir);
    if (r.why || r.sig || (r.code !== 0 && r.code !== 1)) return { error: r.why ?? `exit ${r.sig ?? r.code}: ${r.err.slice(-300)}` };
    try { return JSON.parse(r.out).diagnostics.map(d => ({ file: rel(c, d.file ?? "main.rx"), line: d.line ?? 0, code: d.code })); }
    catch { return { error: `unreadable output: ${r.out.slice(0, 200)}` }; }
  },
  async app(c) {
    if (!existsSync(rxc)) return unmeasured(`no rxc at ${rxc}`);
    const r = await run(rxc, ["app", "main.rx", "--target", "dom"], c.dir);
    if (r.why || r.sig || r.code !== 0) return { error: r.why ?? `exit ${r.sig ?? r.code}: ${r.err.slice(-300)}` };
    let j; try { j = JSON.parse(r.out); } catch { return { error: `unreadable output: ${r.out.slice(0, 200)}` }; }
    if (j.error) return [{ file: "main.rx", line: 0, code: "ERROR" }];
    return (j.diagnostics ?? []).map(d => ({ file: rel(c, d.file ?? "main.rx"), line: d.line ?? 0, code: d.code }));
  },
  async vite(c) {
    // the front end as Solid's plugin calls it (compiler/test/vite-gate.mjs): its compile throws the report it prints
    let rx; try { rx = (await import(pathToFileURL(process.env.BROKEN_VITE ?? join(repo, "compiler/vite.mjs")).href)).default; }
    catch (e) { return unmeasured(`the Vite front end does not load (the crate's Node-API build: npm run build in compiler/): ${String(e.message).split("\n")[0]}`); }
    process.env.RX_TYPECHECK = "0"; process.env.RX_GENERATE = "0";
    const file = join(c.dir, "main.rx");
    const ctx = { id: file, moduleId: file, root: c.dir, solid: { generate: "dom", hydratable: false }, addWatchFile() {} };
    try { await rx().compile(readFileSync(file, "utf8"), ctx); return []; }
    catch (e) { const ds = fromText(c, String(e.message)); return ds.length ? ds : [{ file: "main.rx", line: 0, code: "ERROR" }]; }
  },
  async ref(c) {
    const r = await run(process.execPath, ["--experimental-strip-types", "--no-warnings", "--max-old-space-size=1024", process.env.BROKEN_REF_CHECK ?? join(repo, "bench/ref-check.ts"), join(c.dir, "main.rx")], c.dir);
    if (r.why || r.code !== 0) return { error: r.why ?? `exit ${r.sig ?? r.code}: ${r.err.slice(-300)}` };
    let j; try { j = JSON.parse(r.out); } catch { return { error: `unreadable output: ${r.out.slice(0, 200)}` }; }
    if (j.error !== undefined) {
      // the loader stops at the first module it cannot load: `path: line n: message`
      const m = /^(.+?\.rx): line (\d+)/.exec(j.error) ?? /^(.+?\.rx):/.exec(j.error);
      return [{ file: m ? rel(c, m[1]) : "main.rx", line: Number(m?.[2] ?? 0), code: j.code ?? "PARSE" }];
    }
    return j.diagnostics.map(d => ({ file: rel(c, d.file), line: d.line, code: d.code }));
  },
  async tsc(c) {
    if (!existsSync(join(LS, "node_modules"))) return unmeasured("no tooling/rx-language-server/node_modules (npm ci there)");
    if (!existsSync(solidModules)) return unmeasured("no ref/node_modules (Solid's packages: npm install in ref/)");
    const r = await run(process.execPath, ["--max-old-space-size=2048", join(LS, "bin/tsc.js")], c.dir, process.env.RXC ? { RXC: rxc } : {});
    if (r.why || r.sig || (r.code !== 0 && r.code !== 1 && r.code !== 2)) return { error: r.why ?? `exit ${r.sig ?? r.code}: ${(r.out + r.err).slice(-400)}` };
    const ds = [];
    for (const l of (r.out + r.err).split("\n")) {
      // TypeScript's `file(line,col): error TSn: …`, then the crate's `file:line:col - error CODE: …`
      const m = /^(.+?\.rx)\((\d+),\d+\): error (\w+)/.exec(l.trim()) ?? /^(.+?\.rx):(\d+)(?::\d+)? - error (\w+)/.exec(l.trim());
      if (m) ds.push({ file: rel(c, m[1]), line: Number(m[2]), code: m[3] });
    }
    if (r.code !== 0 && !ds.length) return { error: `exit ${r.code} with no diagnostic it places on a module: ${(r.out + r.err).slice(-400)}` };
    return ds;
  },
};

// ls: one server, every case's modules opened and asked for their diagnostics (pull diagnostics, as the editor asks)
async function lsAll(cs) {
  if (!existsSync(join(LS, "node_modules"))) return new Map(cs.map(c => [c.id, unmeasured("no tooling/rx-language-server/node_modules (npm ci there)")]));
  if (!existsSync(solidModules)) return new Map(cs.map(c => [c.id, unmeasured("no ref/node_modules (Solid's packages)")]));
  const require = createRequire(join(LS, "package.json"));
  const { startLanguageServer } = require("@volar/test-utils"), { URI } = require("vscode-uri");
  process.env.RX_DECLARE_INFER = "0";
  if (process.env.RXC) process.env.RXC = rxc;
  const res = new Map();
  const server = startLanguageServer(join(LS, "bin/server.js"), tree);
  const log = console.log; console.log = () => {};   // @volar/test-utils prints each notification it is not waiting for
  try {
    await server.initialize(URI.file(tree).toString(), { typescript: { tsdk: require("node:path").dirname(require.resolve("typescript")) } });
    for (const c of cs) {
      const ds = [];
      try {
        for (const f of c.modules) {
          const doc = await server.openTextDocument(join(c.dir, f), "reactivescript");
          const items = await Promise.race([server.sendDocumentDiagnosticRequest(doc.uri), new Promise((_, no) => setTimeout(() => no(new Error(`hang: no diagnostics for ${f} in ${TIMEOUT} ms`)), TIMEOUT))]);
          for (const d of items?.items ?? []) if (d.severity === 1) ds.push({ file: f, line: d.range.start.line + 1, code: d.source === "ts" ? `TS${d.code}` : String(d.code) });
          await server.closeTextDocument(doc.uri);
        }
        res.set(c.id, ds);
      } catch (e) { res.set(c.id, { error: String(e.message ?? e) }); }
    }
  } finally { await server.shutdown().catch(() => {}); console.log = log; }
  return res;
}

// ---- judging an answer
const where = d => `${d.file}:${d.line}`;
function judge(c, ds) {
  if (!Array.isArray(ds)) return { kind: ds.unmeasured ? "unmeasured" : "error", msg: ds.unmeasured ?? ds.error };
  const importer = ds.filter(d => d.file in c.importers).length, broken = ds.length - importer;
  const isRoot = d => c.roots.some(r => r.file === d.file && r.line === d.line && (r.code == null || r.code === d.code));
  const missing = c.roots.filter(r => !ds.some(d => r.file === d.file && r.line === d.line && (r.code == null || r.code === d.code))).map(r => `${r.file}:${r.line}${r.code ? ` ${r.code}` : ""}`);
  const others = ds.filter(d => !isRoot(d));
  const onImport = others.filter(d => c.importers[d.file]?.includes(d.line));
  const extraImport = Object.keys(c.importers).filter(f => new Set(onImport.filter(d => d.file === f).map(d => d.code)).size > 1);
  // another code where a root is (TypeScript's error beside the crate's): the root reported twice, not once
  const atRoot = d => c.roots.some(r => r.file === d.file && r.line === d.line);
  const twice = others.filter(d => atRoot(d) && !c.importers[d.file]?.includes(d.line));
  const cascade = others.filter(d => !atRoot(d) && !c.importers[d.file]?.includes(d.line));
  const pass = !missing.length && !cascade.length && !extraImport.length && !twice.length;
  return { kind: pass ? "pass" : "fail", importer, broken, missing, cascade: cascade.length, twice: twice.length, extraImport, diags: ds.map(d => `${where(d)} ${d.code}`).sort() };
}
const signature = j => JSON.stringify({ importer: j.importer, broken: j.broken, missing: j.missing, cascade: j.cascade, twice: j.twice ?? 0, extraImport: j.extraImport });

// ---- the run
const results = {};
for (const s of only) {
  if (!SURFACES.includes(s)) { console.error(`broken: no surface ${s} (${SURFACES.join(", ")})`); process.exit(2); }
  const answers = s === "ls" ? await lsAll(cases) : new Map(await Promise.all(cases.map(async c => [c.id, await surfaces[s](c)])));
  for (const c of cases) results[`${c.id}/${s}`] = judge(c, answers.get(c.id));
}

const list = existsSync(listPath) ? JSON.parse(readFileSync(listPath, "utf8")) : {};
let bad = 0;
const lines = [];
for (const [key, j] of Object.entries(results)) {
  const listed = list[key];
  if (j.kind === "unmeasured" || j.kind === "error") { bad++; lines.push(`${j.kind === "error" ? "ERROR" : "UNMEASURED"} ${key}: ${j.msg}`); continue; }
  if (j.kind === "pass" && listed) { bad++; lines.push(`NOW PASSES ${key} (listed: ${listed.cause}) — remove it from expected-failures.json`); }
  else if (j.kind === "fail" && !listed) { bad++; lines.push(`NEW FAILURE ${key}: ${signature(j)}\n    ${j.diags.join(", ")}`); }
  else if (j.kind === "fail" && signature(j) !== signature(listed)) { bad++; lines.push(`CHANGED ${key}: was ${signature(listed)}, now ${signature(j)}\n    ${j.diags.join(", ")}`); }
}
// listed entries of cases and surfaces this run did run, but that it did not produce (a case removed or renamed)
for (const key of Object.keys(list)) { const [c, s] = key.split("/"); if (only.includes(s) && cases.some(x => x.id === c) && !(key in results)) { bad++; lines.push(`STALE ${key}: listed, not run`); } }

// the table: importer / broken-module diagnostics, per case and surface
const ran = only.filter(s => SURFACES.includes(s));
const cell = j => j.kind === "pass" || j.kind === "fail" ? `${j.importer}/${j.broken}${j.kind === "fail" ? "!" : ""}` : j.kind === "unmeasured" ? "UNMEASURED" : "ERROR";
console.log(`broken modules: ${cases.length} cases × ${ran.length} surfaces (rxc ${rxc})`);
console.log(`importer/broken-module diagnostics; ! a failure (a cascade, a root not reported where it is or reported twice, or more than one code at an import)`);
console.log(["case".padEnd(18), ...ran.map(s => s.padEnd(11))].join(" "));
for (const c of cases) console.log([c.id.padEnd(18), ...ran.map(s => cell(results[`${c.id}/${s}`]).padEnd(11))].join(" "));
for (const l of lines) console.log(l);
const counts = Object.values(results).reduce((n, j) => (n[j.kind] = (n[j.kind] ?? 0) + 1, n), {});
console.log(`${Object.keys(results).length} case×surface: ${counts.pass ?? 0} pass, ${counts.fail ?? 0} fail (${Object.entries(results).filter(([k, j]) => j.kind === "fail" && list[k]).length} listed), ${counts.unmeasured ?? 0} UNMEASURED, ${counts.error ?? 0} error — ${((Date.now() - t0) / 1000).toFixed(1)} s`);
if (opt("--json")) writeFileSync(opt("--json"), JSON.stringify(results, null, 2));
if (record) {
  const next = {};
  for (const [key, j] of Object.entries(results)) if (j.kind === "fail") next[key] = { cause: list[key]?.cause ?? "TODO: the cause", importer: j.importer, broken: j.broken, missing: j.missing, cascade: j.cascade, twice: j.twice, extraImport: j.extraImport, diags: j.diags };
  // entries of surfaces or cases not run this time are kept as they were
  for (const [key, v] of Object.entries(list)) { const [c, s] = key.split("/"); if (!(only.includes(s) && cases.some(x => x.id === c))) next[key] = v; }
  writeFileSync(listPath, JSON.stringify(Object.fromEntries(Object.entries(next).sort()), null, 2) + "\n");
  console.log(`recorded ${Object.keys(next).length} expected failures in ${relative(repo, listPath)}`);
  process.exit(Object.values(results).some(j => j.kind === "error" || j.kind === "unmeasured") ? 1 : 0);
}
process.exit(bad ? 1 : 0);
