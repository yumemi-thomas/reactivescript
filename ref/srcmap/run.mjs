// Source maps check themselves (ref/srcmap/README.md). Every compiled module's map is read back against its own `.rx`:
//   maps     each identifier of the output that names a declaration of the `.rx` (a component, a source, an equation, a
//            fn, an action, a let, a loop's name, an import, a parameter, a component's props, a prop at its use —
//            also renamed: v$x, V$X, w$x, …) maps, through the module's source map, onto a `.rx` line where that name
//            occurs. `missing`: no mapping before it on its output line; `wrong`: the line it maps to does not hold
//            the name. The crate's maps carry lines and columns (emit.rs lower_view: each token at the place of what it
//            is lowered from, 2026-11-29); the rule holds the line, and `exact` counts the identifiers that also land on
//            the name's own column. Not counted, by design: the names Solid's SSR props hoisting declares again inside
//            a getter it moves (`const v$x = this[_m$]`, written at no position: ssr/props.rs), and the keys of Solid's
//            own components (`Show`, `For`, `Errored`, …: the lowering of `if`, `for`, `errored`, not a `.rx` application).
//            Lanes: `rxc lower` (maps: true, as ref/crate.ts --lower asks) over every scenario's tables, accepted
//            programs, examples/ and bench/tasks/*/src, and `rxc app` over examples/ and bench/tasks/*/src; each for the
//            universal, dom and ssr targets, as a production and as a development build (14 DEV-1). The tasks are read
//            with their packages declared as the benchmark declares them (bench/declared.mjs: its install, and the
//            draft of each package, below a task's rx-types/); with no bench/.out/ws the run is UNMEASURED and fails.
//   project  the TSX projection (`rxc project`, compiler/src/project.rs) under the same rule: each identifier of a
//            projected file that names a declaration is inside a mapping whose `.rx` text is that name, or inside a
//            range whose `.rx` text holds it (`ranged`); `rxc project --store` (mapper.rs) the same, over its segments.
//            The crate's own checks of each mapping (`unverified`, `misplaced`: compiler/tests/positions.rs, ref/crate.ts
//            --project) are read from its answer and must be 0; what this adds is the identifiers no mapping covers.
//   runtime  the programs of cases/: each throws (or reports) at run time — MO-10i's lent copy refused in a development
//            build, a dev-only report (ST-4d, MO-8c, 14 DEV-3f), an error thrown by a helper — run in Node with
//            --enable-source-maps; the stack, mapped back, must name the `.rx` line case.json says.
// ref/'s compiler emits no source maps (ref/compile/README.md, "Not yet"): its lane is not measured, and says so.
// Failures known are expected-failures.json, by lane, program and module (its targets and builds summed), with the counts and causes: one not listed,
// or a listed one that passes or whose counts changed, fails the run — the list only shrinks.
//   node ref/srcmap/run.mjs [--only maps,app,project,store,runtime] [--filter text] [--record] [--verbose]
// env: RXC (default compiler/target/$RX_PROFILE/rxc) — a planted copy, for a positive control; SRCMAP_TIMEOUT (ms per
// process, 120000); RX_JOBS (processes at once, 4). A lane whose prerequisites are missing is UNMEASURED and fails.
import { readFileSync, writeFileSync, mkdirSync, mkdtempSync, realpathSync, rmSync, existsSync, readdirSync, statSync, cpSync, symlinkSync, openSync, closeSync } from "node:fs";
import { spawn } from "node:child_process";
import { fileURLToPath, pathToFileURL } from "node:url";
import { createRequire } from "node:module";
import { tmpdir } from "node:os";
import { join, relative, dirname } from "node:path";

const here = fileURLToPath(new URL(".", import.meta.url));
const repo = join(here, "../..");
const args = process.argv.slice(2);
const opt = (n, d) => { const i = args.indexOf(n); return i >= 0 ? args[i + 1] : d; };
const record = args.includes("--record"), filter = opt("--filter"), verbose = args.includes("--verbose");
const LANES = ["maps", "app", "project", "store", "runtime"];
const only = opt("--only") ? opt("--only").split(",") : LANES;
const rxc = process.env.RXC ?? join(repo, `compiler/target/${process.env.RX_PROFILE ?? "release"}/rxc`);
const TIMEOUT = Number(process.env.SRCMAP_TIMEOUT ?? 120000);
const JOBS = Math.max(1, Number(process.env.RX_JOBS ?? 4));
const TARGETS = ["universal", "dom", "ssr"];
const t0 = Date.now();
const unmeasured = [];
const tmp = realpathSync(mkdtempSync(join(tmpdir(), "rx-srcmap-")));
process.on("exit", () => rmSync(tmp, { recursive: true, force: true }));

if (!existsSync(rxc)) { console.log(`UNMEASURED: no rxc at ${rxc} (cargo build --release in compiler/)`); process.exit(1); }
const refReq = createRequire(join(repo, "ref/package.json"));
let parseSync;
try { ({ parseSync } = await import(pathToFileURL(refReq.resolve("rolldown/utils")).href)); }
catch (e) { console.log(`UNMEASURED: no rolldown in ref/node_modules (npm install in ref/): ${e.message}`); process.exit(1); }
const { parseProgram } = await import(pathToFileURL(join(repo, "ref/src/parse.ts")).href);
const { loadModules } = await import(pathToFileURL(join(repo, "ref/src/modules.ts")).href);
const { parseScenario } = await import(pathToFileURL(join(repo, "ref/src/scenario.ts")).href);

// ---- a process, killed past the time limit and at 2 GB (its answer is then an error, never an empty one)
function run(cmd, argv, { input, cwd = repo, env = {} } = {}) {
  return new Promise(done => {
    let fd = null; if (input !== undefined) { const f = join(mkdtempSync(join(tmp, "in-")), "in"); writeFileSync(f, input); fd = openSync(f, "r"); }
    const child = spawn(cmd, argv, { cwd, env: { ...process.env, ...env }, stdio: [fd ?? "ignore", "pipe", "pipe"] });
    const out = [], err = []; let killed = null;
    child.stdout.on("data", d => out.push(d)); child.stderr.on("data", d => err.push(d));
    const timer = setTimeout(() => { killed = "timeout"; child.kill("SIGKILL"); }, TIMEOUT);
    const mem = setInterval(() => { try { const ps = spawn("ps", ["-o", "rss=", "-p", String(child.pid)]); let s = ""; ps.stdout.on("data", d => s += d); ps.on("close", () => { if (Number(s) > 2 * 1024 * 1024) { killed = "memory"; child.kill("SIGKILL"); } }); } catch {} }, 2000);
    child.on("close", code => { clearTimeout(timer); clearInterval(mem); if (fd !== null) closeSync(fd); done({ code, killed, stdout: Buffer.concat(out).toString(), stderr: Buffer.concat(err).toString() }); });
  });
}
async function pool(items, f) {
  const out = new Array(items.length); let i = 0;
  await Promise.all(Array.from({ length: Math.min(JOBS, items.length) }, async () => { while (i < items.length) { const k = i++; out[k] = await f(items[k], k); } }));
  return out;
}

// ---- the corpus: what ref/crate.ts --lower compiles (each scenario table with its handler rows, each accepted program,
// examples/), and each module of bench/tasks/*/src as its own entry (as ref/mutants takes them)
const disk = p => existsSync(p) && statSync(p).isFile() ? readFileSync(p, "utf8") : undefined;
const walk = d => readdirSync(d, { withFileTypes: true }).flatMap(e => e.isDirectory() ? (e.name === "node_modules" || e.name.startsWith(".") ? [] : walk(join(d, e.name))) : e.name.endsWith(".rx") && !e.name.endsWith(".d.rx") ? [join(d, e.name)] : []);
const reqs = [];
function add(id, entry, read, extra, conformance) {
  if (filter && !id.includes(filter)) return;
  const files = {}; const rec = p => { const s = read(p); if (s !== undefined) files[p] = s; return s; };
  try { loadModules(entry, rec, conformance); } catch { /* what was read up to the error is what both sides see */ }
  reqs.push({ id, entry, files, conformance, ...(extra ? { extra } : {}) });
}
const sdir = join(repo, "scenarios");
for (const f of readdirSync(sdir).filter(f => f.endsWith(".md") && f !== "TEMPLATE.md").sort()) {
  const sc = parseScenario(f.replace(/\.md$/, ""), readFileSync(join(sdir, f), "utf8"), sdir);
  const read = src => p => p === sc.entry ? src : sc.modules.get(p) ?? disk(p);
  const base = sc.tables.find(t => t.title === "Frames");
  for (const t of sc.tables) {
    let rows = t.rows;
    if (t !== base && base && rows.length && rows[0].instant > 0) rows = [...base.rows.filter(r => r.instant < rows[0].instant), ...rows];
    add(`${sc.name} ${t.title}`, sc.entry, read(t.program ?? sc.program), rows.filter(r => r.action.startsWith("handler")).map(r => r.action.slice(7)), true);
  }
  if (!sc.tables.length && sc.program) add(`${sc.name} Program`, sc.entry, read(sc.program), [], true);
  sc.accepted.forEach((a, i) => add(`${sc.name} accept #${i}`, sc.entry, read(a.program), [], true));
}
// The benchmark's tasks are read in a copy with the benchmark's install above it and the draft of each package they
// import (bench/declared.mjs), as bench/run.mjs and rx-tsc read them: a task's `rx-types/<spec>.d.rx` is read over the
// declaration below it (09 MO-8y), and in the repository's own folder nothing is below — an `extend` row is refused
// there and every export the file does not name is undeclared. A unit keeps the module's path in the repository.
const tree = join(tmp, "tree"), skipDir = n => n === "node_modules" || n.startsWith(".") || n === "dist" || n === "build";
cpSync(join(repo, "bench/tasks"), join(tree, "bench/tasks"), { recursive: true, filter: s => s === join(repo, "bench/tasks") || !skipDir(s.split("/").pop()) });
cpSync(join(repo, "bench/package.json"), join(tree, "bench/package.json"));
const at = p => join(p.startsWith("bench/") ? tree : repo, p), rel = abs => relative(abs.startsWith(tree + "/") ? tree : repo, abs), rootOf = p => p.startsWith("bench/") ? tree : repo;
const { declared: stageTasks, summary } = await import(pathToFileURL(join(repo, "bench/declared.mjs")).href);
const needsTasks = only.some(l => l !== "runtime");   // (the runtime lane's cases are its own)
const staged = needsTasks ? await stageTasks(join(tree, "bench"), { jobs: JOBS }) : null;
if (staged) console.log(`bench/tasks, with the benchmark's install and drafts (bench/declared.mjs): ${summary(staged)}`);
if (staged?.unmeasured) process.exit(1);
const appModules = [...walk(join(repo, "examples")), ...walk(join(tree, "bench/tasks")).filter(p => /\/src\//.test(p))]
  .map(rel).sort().filter(p => !filter || p.includes(filter));
for (const p of appModules) add(p, at(p), disk, [], false);

// ---- what a module declares: every name the .rx binds, with the kind of its first declaration
function declared(text) {
  let prog; try { prog = parseProgram(text); } catch { return null; }
  const names = new Map(); const props = new Set(); const noProps = new Set();
  const put = (n, kind) => { if (typeof n === "string" && /^[A-Za-z_][\w$]*$/.test(n) && !names.has(n)) names.set(n, kind); };
  const visit = (x, key, parent) => {
    if (Array.isArray(x)) { for (const y of x) visit(y, key, parent); return; }
    if (!x || typeof x !== "object") return;
    if (key === "names" && typeof x.name === "string" && !x.k) { put(x.alias ?? x.name, "import"); }
    else if (x.k && x.k !== "id" && typeof x.name === "string") put(x.name, x.k);
    if (x.k === "component") {
      if (typeof x.props === "string" && !x.noProps) put(x.props, "props");
      if (x.noProps) noProps.add(x.name);
      for (const m of (x.propsType ?? "").matchAll(/(?:^\{|[;,]\s*)\s*([A-Za-z_][\w$]*)\??\s*:/g)) props.add(m[1]);
    }
    for (const [k, v] of Object.entries(x)) {
      if (k === "params" && Array.isArray(v)) for (const p of v) put(typeof p === "string" ? p : p?.name, "param");
      else if (typeof v === "object") visit(v, k, x);
    }
  };
  visit(prog, "top", null);
  return { names, props, noProps };
}
const PREFIX = /^(?:v|V|w|c|g|p|r|a|i|n|sf|up)\$(?=[A-Za-z_])/;
const baseOf = id => id.replace(PREFIX, "");
const word = n => new RegExp(`(?<![\\w$])${n.replace(/\$/g, "\\$")}(?![\\w$])`);
// a line holds a name: as it is, or as a namespace's member is written (`Select$Root` is `Select.Root`, MO-6d) — and the
// `import * as Select` that binds the member holds it too
const holds = (n, line) => word(n).test(line) || (n.includes("$") && (new RegExp(`(?<![\\w$])${n.replace(/\$/g, "\\.")}(?![\\w$])`).test(line) || (/^\s*import\b/.test(line) && word(n.split("$")[0]).test(line))));

// ---- the identifiers of a JS or TSX text that name something: references and bindings, a member's name only under a
// component's props (`v$props.title`: a prop), an object's key only in a component's application (`V$Row({ go })`)
function identifiers(code, lang) {
  const r = parseSync(lang === "tsx" ? "m.tsx" : "m.js", code, { lang, sourceType: "module" });
  if (r.errors?.length && !r.program?.body?.length) return { error: r.errors[0].message, ids: [] };
  const ids = [];
  const visit = (n, parent, key) => {
    if (Array.isArray(n)) { for (const c of n) visit(c, parent, key); return; }
    if (!n || typeof n !== "object" || typeof n.type !== "string") return;
    if (n.type === "Identifier" || n.type === "JSXIdentifier") {
      let role = "ref";
      if (parent?.type === "MemberExpression" && key === "property" && !parent.computed) role = parent.object?.type === "Identifier" ? `member:${parent.object.name}` : "skip";
      else if (parent?.type === "JSXMemberExpression" && key === "property") role = "skip";
      else if ((parent?.type === "Property" || parent?.type === "ObjectProperty") && key === "key" && !parent.computed) role = parent.shorthand ? "skip" : "key";
      else if (parent?.type === "ImportSpecifier" && key === "imported") role = "imported";
      else if (/^(MethodDefinition|PropertyDefinition|TSPropertySignature|TSMethodSignature|LabeledStatement|BreakStatement|ContinueStatement|JSXAttribute|JSXNamespacedName|TSQualifiedName)$/.test(parent?.type ?? "") && key !== "value") role = parent?.type === "JSXAttribute" ? "attr" : "skip";
      if (/^Function/.test(parent?.type ?? "") && key === "params" && /^V\$/.test(parent.id?.name ?? "")) role = `param-of:${parent.id.name.slice(2)}`;
      // Solid's SSR props hoisting: a captured name declared again in the getter it moves, `const v$x = this[_m$]`
      if (parent?.type === "VariableDeclarator" && key === "id" && parent.init?.type === "MemberExpression" && parent.init.object?.type === "ThisExpression" && /^_m\$/.test(parent.init.property?.name ?? "")) role = "hoisted";
      if (role !== "skip") ids.push({ name: n.name, start: n.start, end: n.end, role, parent: parent?.type });
      return;
    }
    for (const [k, v] of Object.entries(n)) if (k !== "type" && k !== "start" && k !== "end" && typeof v === "object") visit(v, n, k);
  };
  visit(r.program, null, null);
  // an object's key in a component's application: the object is the second argument of _$createComponent(V$X, {...})
  // or the argument of V$X({...}); found by the key's position against those objects
  const apps = []; const findApps = (n) => {
    if (Array.isArray(n)) { n.forEach(findApps); return; } if (!n || typeof n !== "object") return;
    if (n.type === "CallExpression") {
      const callee = n.callee?.name ?? "";
      // a component the module names (`V$Row`, a JS import's `w$Select`), not Solid's own (`Show`, `For`: a control form's lowering)
      const obj = /createComponent$/.test(callee) && PREFIX.test(n.arguments?.[0]?.name ?? "") ? n.arguments?.[1] : /^V\$/.test(callee) ? n.arguments?.[0] : null;
      if (obj?.type === "ObjectExpression") apps.push([obj.start, obj.end]);
    }
    for (const [k, v] of Object.entries(n)) if (k !== "type" && typeof v === "object") findApps(v);
  };
  findApps(r.program);
  for (const id of ids) if (id.role === "key") id.role = apps.some(([s, e]) => s <= id.start && id.end <= e) ? "attr" : "skip";
  return { ids: ids.filter(i => i.role !== "skip") };
}

// ---- a source map's segments: [generated line, generated column, source index, source line, source column] (0-based)
function decode(mappings) {
  const B64 = "ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz0123456789+/";
  const out = []; let src = 0, sl = 0, sc = 0;
  mappings.split(";").forEach((line, gl) => {
    let gc = 0; const row = [];
    for (const seg of line.split(",").filter(Boolean)) {
      const v = []; let shift = 0, n = 0;
      for (const ch of seg) { const d = B64.indexOf(ch); n += (d & 31) << shift; if (d & 32) shift += 5; else { v.push(n & 1 ? -(n >>> 1) : n >>> 1); n = 0; shift = 0; } }
      gc += v[0]; if (v.length >= 4) { src += v[1]; sl += v[2]; sc += v[3]; row.push([gl, gc, src, sl, sc]); } else row.push([gl, gc, -1, -1, -1]);
    }
    out.push(row);
  });
  return out;
}
const lineStarts = s => { const a = [0]; for (let i = 0; i < s.length; i++) if (s[i] === "\n") a.push(i + 1); return a; };
const posOf = (starts, i) => { let lo = 0, hi = starts.length - 1; while (lo < hi) { const m = (lo + hi + 1) >> 1; if (starts[m] <= i) lo = m; else hi = m - 1; } return [lo, i - starts[lo]]; };

// ---- one compiled module against its map: counts per kind, and the first few failures as examples
const decls = new Map();   // text → declared(text)
// a line that opens a declaration's body: what a statement of the body is mapped to when it has no line of its own (F2)
const HEADER = /^\s*(?:export\s+)?(?:default\s+)?(?:pure\s+|async\s+|server\s+)*(?:action|fn|effect|component|function|catch|try|for|if|else)\b|=>\s*\{?\s*$|\)\s*\{\s*$|[=({[,]\s*$/;
function checkModule(code, mapJson) {
  const res = { ok: 0, exact: 0, missing: 0, wrong: 0, byKind: {}, causes: {}, examples: [] };
  let map; try { map = JSON.parse(mapJson); } catch { res.error = "no map, or not JSON"; return res; }
  const text = map.sourcesContent?.[0];
  if (typeof text !== "string") { res.error = "the map holds no sourcesContent"; return res; }
  if (!decls.has(text)) decls.set(text, declared(text));
  const d = decls.get(text);
  if (!d) { res.skip = "ref/'s parser refuses the module's text"; return res; }
  const rxLines = text.split(/\r\n|\r|\n/);
  const segs = decode(map.mappings ?? "");
  const { ids, error } = identifiers(code, "js");
  if (error) { res.error = `the output does not parse: ${error}`; return res; }
  const starts = lineStarts(code), outLines = code.split("\n");
  for (const id of ids) {
    const base = baseOf(id.name);
    let kind = null;
    if (id.role.startsWith("member:")) { const o = baseOf(id.role.slice(7)); if (d.names.get(o) === "props" && d.props.has(base)) kind = "prop"; }
    else if (id.role === "attr") { if (base !== "children" && (d.props.has(base) || word(base).test(text))) kind = "attr"; }   // `children`: made from the element's content, no .rx name
    else if (id.role === "imported") { if (d.names.get(id.name) === "import") kind = "import"; }
    else if (id.role.startsWith("param-of:") && d.noProps.has(id.role.slice(9))) continue;   // the props a component that takes none is given: no .rx name
    else if (PREFIX.test(id.name) && d.names.has(base)) kind = d.names.get(base);   // a .rx name is always renamed in the output; a plain one is Solid's or the runtime's (`({ e, t, a }, _p$)`)
    if (!kind) continue;
    if (id.role === "hoisted") { res.bydesign = (res.bydesign ?? 0) + 1; continue; }
    const [gl, gc] = posOf(starts, id.start);
    const row = segs[gl] ?? []; let seg = null; for (const s of row) if (s[1] <= gc) seg = s; else break;
    const k = (res.byKind[kind] ??= { ok: 0, exact: 0, missing: 0, wrong: 0 });
    const fail = (what, cause, detail) => { res[what]++; k[what]++; res.causes[cause] = (res.causes[cause] ?? 0) + 1; if (verbose || res.examples.length < 4) res.examples.push(`${what} ${cause} ${kind} ${id.name} at ${gl + 1}:${gc + 1}${detail ? ` ${detail}` : ""} — ${outLines[gl].trim().slice(0, 100)}`); };
    if (!seg || seg[2] < 0) { fail("missing", /^\s*import\b/.test(outLines[gl]) ? "F3" : "F1"); continue; }
    const line = rxLines[seg[3]] ?? "";
    if (!holds(base, line)) {
      const at = rxLines.map((l, i) => holds(base, l) ? i + 1 : 0).filter(Boolean);
      fail("wrong", /^\s*[<{]/.test(line) && !HEADER.test(line) ? "F4" : HEADER.test(line) || at.some(l => l > seg[3] + 1) ? "F2" : "F5", `→ .rx ${seg[3] + 1} (${JSON.stringify(line.trim().slice(0, 60))}); ${base} is on ${at.slice(0, 5).join(", ") || "no line"}`);
      continue;
    }
    res.ok++; k.ok++;
    if (line.slice(seg[4], seg[4] + base.length) === base && !/[\w$]/.test(line[seg[4] + base.length] ?? "")) { res.exact++; k.exact++; }
  }
  return res;
}

// ---- the expected failures, by unit: `<lane> <target> <program> <module>` with its counts
const listPath = join(here, "expected-failures.json");
const expected = existsSync(listPath) ? JSON.parse(readFileSync(listPath, "utf8")) : {};
const got = {};          // unit → { missing, wrong, … , cause? }
const totals = {};       // lane → { modules, ids, ok, exact, missing, wrong, byKind }
const lanesRun = new Set();
const T = lane => (totals[lane] ??= { units: 0, ids: 0, ok: 0, exact: 0, missing: 0, wrong: 0, errors: 0, byKind: {}, causes: {} });
// a unit of the list is a module of a program in a lane, its targets and builds summed (`build`: e.g. "dom+dev")
function account(lane, unit, res, build = "") {
  const t = T(lane);
  if (res.skip) { t.skipped = (t.skipped ?? 0) + 1; return; }
  t.units++;
  if (res.error) { t.errors++; (got[unit] ??= { missing: 0, wrong: 0, causes: {}, builds: [], examples: [] }).error = res.error; return; }
  for (const w of ["ok", "exact", "missing", "wrong", "ranged", "bydesign"]) if (res[w] !== undefined) t[w] = (t[w] ?? 0) + res[w];
  t.ids += res.ok + res.missing + res.wrong;
  for (const [kind, c] of Object.entries(res.byKind)) { const b = (t.byKind[kind] ??= { ok: 0, exact: 0, missing: 0, wrong: 0 }); for (const w in c) b[w] = (b[w] ?? 0) + c[w]; }
  for (const [c, n] of Object.entries(res.causes ?? {})) t.causes[c] = (t.causes[c] ?? 0) + n;
  if (res.missing || res.wrong) {
    const g = (got[unit] ??= { missing: 0, wrong: 0, causes: {}, builds: [], examples: [] });
    g.missing += res.missing; g.wrong += res.wrong; if (build) g.builds.push(build);
    for (const [c, n] of Object.entries(res.causes ?? {})) g.causes[c] = (g.causes[c] ?? 0) + n;
    for (const e of res.examples) if (verbose || g.examples.length < 4) g.examples.push(build ? `[${build}] ${e}` : e);
  }
}

// ---- lane maps: `rxc lower` with maps, production and development
if (only.includes("maps")) {
  lanesRun.add("maps");
  const chunks = []; for (let i = 0; i < reqs.length; i += 40) chunks.push(reqs.slice(i, i + 40));
  for (const dev of [false, true]) {
    const answers = await pool(chunks, async ch => {
      const r = await run(rxc, ["lower"], { input: JSON.stringify(ch.map(q => ({ ...q, renderer: "@solidjs/universal", maps: true, ...(dev ? { dev: "" } : {}) }))) });
      if (r.code !== 0 || r.killed) return ch.map(q => ({ id: q.id, crash: `rxc lower ${r.killed ?? `exit ${r.code}`}: ${r.stderr.slice(0, 300)}` }));
      return JSON.parse(r.stdout);
    });
    for (const a of answers.flat()) {
      if (a.crash) { account("maps", `maps ${a.id}`, { error: a.crash }); continue; }
      if (!a.files) continue;   // refused, not compiled: nothing to map
      for (const [name, byTarget] of Object.entries(a.files)) for (const target of TARGETS) {
        const unit = `maps ${a.id} ${name}`, build = `${target}${dev ? "+dev" : ""}`;
        if (typeof byTarget[target] !== "string") { account("maps", unit, { error: `${build} not lowered: ${JSON.stringify(byTarget[target]).slice(0, 200)}` }); continue; }
        const map = a.maps?.[name]?.[target];
        if (!map) { account("maps", unit, { error: `${build}: no source map` }); continue; }
        account("maps", unit, checkModule(byTarget[target], map), build);
      }
    }
  }
}

// ---- lane app: `rxc app` (what the Vite front end and the bundler plugins run), each module of examples/ and bench/
if (only.includes("app")) {
  lanesRun.add("app");
  const jobs = appModules.flatMap(p => TARGETS.flatMap(target => [false, true].map(dev => ({ p, target, dev }))));
  const answers = await pool(jobs, async j => ({ ...j, r: await run(rxc, ["app", at(j.p), "--target", j.target, ...(j.dev ? ["--dev", "--root", rootOf(j.p)] : [])]) }));
  for (const { p, target, dev, r } of answers) {
    const build = `${target}${dev ? "+dev" : ""}`;
    if (r.code !== 0 || r.killed) { account("app", `app ${p}`, { error: `${build}: rxc app ${r.killed ?? `exit ${r.code}`}: ${r.stderr.slice(0, 300)}` }); continue; }
    let o; try { o = JSON.parse(r.stdout); } catch { account("app", `app ${p}`, { error: `${build}: rxc app's answer is not JSON` }); continue; }
    if (!o.modules) continue;   // refused (a module the checker refuses alone, a route file): nothing to map
    for (const [path, m] of Object.entries(o.modules)) {
      const unit = `app ${p} ${rel(path)}`;
      if (!m.map) { account("app", unit, { error: `${build}: no source map` }); continue; }
      account("app", unit, checkModule(m.code, m.map), build);
    }
  }
}

// ---- lane project: the TSX projection's identifiers against its mappings and ranges (byte offsets, UTF-8)
function checkProjection(code, rxText, mappings, ranges, unit, generated = []) {
  const res = { ok: 0, exact: 0, missing: 0, wrong: 0, ranged: 0, byKind: {}, causes: {}, examples: [] };
  if (!decls.has(rxText)) decls.set(rxText, declared(rxText));
  const d = decls.get(rxText); if (!d) { res.skip = "ref/'s parser refuses the module's text"; return res; }
  const { ids, error } = identifiers(code, "tsx"); if (error) { res.error = `the projection does not parse: ${error}`; return res; }
  const buf = Buffer.from(code), src = Buffer.from(rxText);
  const ascii = buf.length === code.length; const byteAt = i => ascii ? i : Buffer.byteLength(code.slice(0, i));
  const starts = lineStarts(code), outLines = code.split("\n");
  for (const id of ids) {
    const base = id.name;   // the projection keeps a .rx name as it is
    let kind = null;
    if (id.role.startsWith("member:")) { if (d.names.get(id.role.slice(7)) === "props" && d.props.has(base)) kind = "prop"; }
    else if (id.role === "attr") { if (base !== "children" && word(base).test(rxText)) kind = "attr"; }
    else if (d.names.has(base)) kind = d.names.get(base);
    if (!kind) continue;
    const a = byteAt(id.start), b = a + Buffer.byteLength(id.name);
    const k = (res.byKind[kind] ??= { ok: 0, exact: 0, missing: 0, wrong: 0, ranged: 0 });
    const [gl, gc] = posOf(starts, id.start);
    const ol = outLines[gl];
    const pcause = what => what === "wrong" ? "P9" : /^\s*<\/[\w.$]+>\s*$/.test(ol) || code.lastIndexOf("</" + id.name, id.start) === id.start - 2 ? "P1" : /^\s*<[A-Z][\w$]*\s*\/>\s*$/.test(ol) && gl >= outLines.length - 4 ? "P2" : /type __w_/.test(ol) && /typeof\s*$/.test(ol.slice(0, gc)) ? "P3" : /catch \(__e\)|= __e as |\(\(?[\w$]+(?:: [^)]*)?\) => (?:\(|<|$)/.test(ol) ? "P4" : /^\s*(?:import\b|export\s*\{)/.test(ol) ? "P5" : /^\s*(?:export\s+)?type ([\w$]+) = \1\$;/.test(ol) ? "P6" : "P0";
    const fail = (what, detail) => { const c = pcause(what); res[what]++; k[what]++; res.causes[c] = (res.causes[c] ?? 0) + 1; if (verbose || res.examples.length < 4) res.examples.push(`${what} ${c} ${kind} ${id.name} at ${gl + 1}:${gc + 1}${detail ? ` ${detail}` : ""} — ${ol.trim().slice(0, 100)}`); };
    const m = mappings.find(([g, , len]) => g <= a && b <= g + len);
    if (m) {
      const s = src.subarray(m[1] + (a - m[0]), m[1] + (b - m[0])).toString();
      if (s === id.name) { res.ok++; res.exact++; k.ok++; k.exact++; } else fail("wrong", `→ .rx ${JSON.stringify(s)} at ${m[1] + (a - m[0])}`);
      continue;
    }
    const rg = ranges.find(([g, gl2]) => g <= a && b <= g + gl2);
    // (a namespace's member, `Select$Root` after the loader, is held by a range onto `Select.Root` as the `.rx` writes it,
    // or onto the `Select` an `import * as Select` binds)
    const rt = rg && src.subarray(rg[2], rg[2] + rg[3]).toString();
    if (rg && (word(base).test(rt) || base.includes("$") && (new RegExp(`(?<![\\w$])${base.replace(/\$/g, "\\.")}(?![\\w$])`).test(rt) || rt === base.split("$")[0]))) { res.ok++; res.ranged++; k.ok++; k.ranged++; continue; }
    // by design: what the projection says it writes with no place in the `.rx` (its `generated` spans, project.rs
    // `Place::design`) — the prelude's imports (where the `.rx` imports a prelude name from its own prelude module), the
    // entry's mount `<App />` (MO-1c: unmapped so that what TypeScript says of mounting it, a route page's component that
    // wants the props its router gives, is placed nowhere and dropped), a slot bound again after an `await` (TY-2a), and
    // what the loader made, which has no span (CP-8a: a destructured component's `props`, a render prop it forwards)
    if (generated.some(([g, n]) => g <= a && b <= g + n)) { res.bydesign = (res.bydesign ?? 0) + 1; continue; }
    fail("missing", rg ? "(in a range whose .rx text does not hold it)" : "");
  }
  return res;
}
if (only.includes("project")) {
  lanesRun.add("project");
  const chunks = []; for (let i = 0; i < reqs.length; i += 60) chunks.push(reqs.slice(i, i + 60));
  const answers = await pool(chunks, async ch => {
    const r = await run(rxc, ["project"], { input: JSON.stringify(ch.map(({ extra, ...q }) => q)) });
    if (r.code !== 0 || r.killed) return ch.map(q => ({ id: q.id, crash: `rxc project ${r.killed ?? `exit ${r.code}`}: ${r.stderr.slice(0, 300)}` }));
    return JSON.parse(r.stdout).programs;
  });
  const own = { unverified: 0, misplaced: 0, mappings: 0 };
  for (const a of answers.flat()) {
    if (a.crash) { account("project", `project ${a.id}`, { error: a.crash }); continue; }
    const q = reqs.find(x => x.id === a.id);
    for (const f of a.files ?? []) {
      if (!f.rx) continue;   // the prelude, or a file of no module
      if (f.rx.endsWith(".d.rx")) { T("project").signatures = (T("project").signatures ?? 0) + 1; continue; }   // a signature's projection: not a program (not measured here)
      const unit = `project ${a.id} ${rel(f.path)}`;
      own.unverified += f.unverified ?? 0; own.misplaced += f.misplaced?.length ?? 0; own.mappings += f.mappings.length;
      const res = checkProjection(f.code, q.files[f.rx] ?? "", f.mappings, f.ranges ?? [], unit, f.generated ?? []);
      if (f.unverified || f.misplaced?.length) res.examples.unshift(`the crate's own check: ${f.unverified} unverified, ${f.misplaced?.length ?? 0} misplaced`);
      account("project", unit, res);
      if (f.unverified || f.misplaced?.length) Object.assign((got[unit] ??= { missing: 0, wrong: 0, causes: {}, builds: [], examples: res.examples }), { unverified: f.unverified, misplaced: f.misplaced?.length ?? 0 });
    }
  }
  T("project").own = own;
}

// ---- lane store: `rxc project --store` (the content mapper's store: segments in UTF-8 bytes), over examples/ and bench/
if (only.includes("store")) {
  lanesRun.add("store");
  const answers = await pool(appModules, async p => ({ p, r: await run(rxc, ["project", "--store", at(p)]) }));
  for (const { p, r } of answers) {
    if (r.code !== 0 || r.killed) { account("store", `store ${p}`, { error: `rxc project --store ${r.killed ?? `exit ${r.code}`}: ${r.stderr.slice(0, 300)}` }); continue; }
    let o; try { o = JSON.parse(r.stdout); } catch { account("store", `store ${p}`, { error: "rxc project --store's answer is not JSON" }); continue; }
    for (const [path, f] of Object.entries(o.files ?? {})) {
      if (rel(path) !== p) continue;   // each module once: as its own entry
      // a segment: [virtual start, virtual length, original start, original length, kind] in UTF-8 bytes; kind 0 a
      // mapping (the same text on both sides), 1 a range (mapper.rs)
      const segs = f.mappings ?? [];
      const ms = segs.filter(x => x[4] === 0).map(([g, gl, o]) => [g, o, gl]), rs = segs.filter(x => x[4] === 1).map(([g, gl, o, ol]) => [g, gl, o, ol]);
      const res = checkProjection(f.text, f.source ?? readFileSync(path, "utf8"), ms, rs, `store ${p}`, f.generated ?? []);
      account("store", `store ${p}`, res);
    }
  }
}

// ---- lane runtime: the cases, compiled by `rxc app --dev`, run in Node with --enable-source-maps; case.json: `event`
// (thrown, error, warn: what drive.mjs collects), `message` (a pattern), `file` and `line` (where the stack's first `.rx`
// frame must be), `runtime` ("server", the default: the ssr target on the server runtime; "web": the universal target
// over ref/'s string renderer, on the browser runtime), `next` (a second build of the program, for hot replacement)
const STRING_RENDERER = join(repo, "ref/compile/string-renderer.ts");
const failOne = (unit, what, example, frame) => { const t = T("runtime"); t[what]++; got[unit] = { missing: what === "missing" ? 1 : 0, wrong: what === "wrong" ? 1 : 0, ...(frame ? { frame } : {}), causes: {}, builds: [], examples: [example] }; };
if (only.includes("runtime")) {
  lanesRun.add("runtime");
  const casesDir = join(here, "cases");
  const solid = join(repo, "ref/node_modules"), rt = join(repo, "runtime/dist/server.js");
  const cases = existsSync(casesDir) ? readdirSync(casesDir).filter(c => existsSync(join(casesDir, c, "case.json")) && (!filter || c.includes(filter))).sort() : [];
  if (!existsSync(join(solid, "solid-js")) || !existsSync(rt)) { unmeasured.push(`runtime: ${!existsSync(rt) ? "no runtime/dist (npm run build in runtime/)" : "no ref/node_modules (npm install in ref/)"}`); }
  else await pool(cases, async c => {
    const spec = JSON.parse(readFileSync(join(casesDir, c, "case.json"), "utf8"));
    const web = spec.runtime === "web";
    const dir = join(tmp, "rt", c); cpSync(join(casesDir, c), dir, { recursive: true, filter: s => !s.endsWith("case.json") });
    mkdirSync(join(dir, "node_modules/@reactivescript"), { recursive: true });
    for (const n of readdirSync(solid).filter(f => !f.startsWith("."))) symlinkSync(join(solid, n), join(dir, "node_modules", n), "dir");
    symlinkSync(join(repo, "runtime"), join(dir, "node_modules/@reactivescript/runtime"), "dir");
    writeFileSync(join(dir, "package.json"), JSON.stringify({ type: "module" }));
    const unit = `runtime ${c}`; const t = T("runtime"); t.units++;
    for (const entry of ["main.rx", ...(spec.next ? [spec.next] : [])]) {
      const built = await run(rxc, ["app", join(dir, entry), "--target", web ? "universal" : "ssr", ...(web ? ["--module-name", STRING_RENDERER] : []), ...(spec.dev === false ? [] : ["--dev", "--root", dir])], { cwd: dir });
      let o; try { o = JSON.parse(built.stdout); } catch { o = null; }
      if (!o?.modules) { got[unit] = { error: `${entry} not built: ${(built.stdout + built.stderr).slice(0, 300)}`, causes: {}, builds: [], examples: [] }; t.errors++; return; }
      // each module beside its .rx as <name>.rx.mjs, its imports of .rx paths turned to those, and its map beside it
      for (const [path, m] of Object.entries(o.modules)) {
        const code = m.code.replace(/(from\s+|import\s*\(\s*)(["'])([^"']+\.rx)\2/g, (_, a, q, s) => `${a}${q}${s}.mjs${q}`);
        writeFileSync(`${path}.mjs`, `${code.trimEnd()}\n//# sourceMappingURL=${path.split("/").pop()}.mjs.map\n`);
        writeFileSync(`${path}.mjs.map`, m.map ?? "{}");
      }
    }
    const driver = web ? "drive-web.mjs" : "drive.mjs";
    writeFileSync(join(dir, driver), readFileSync(join(here, driver), "utf8"));
    const argv = ["--max-old-space-size=1024", "--enable-source-maps", ...(web ? ["--conditions=browser", "--conditions=development"] : ["--conditions=development"]), join(dir, driver), ...(web ? [STRING_RENDERER] : []), join(dir, "main.rx.mjs"), ...(spec.next ? [join(dir, `${spec.next}.mjs`)] : [])];
    const ran = await run(process.execPath, argv, { cwd: dir });
    let report; try { report = JSON.parse(ran.stdout.split("\n").filter(l => l.startsWith("{")).pop()); } catch { report = null; }
    if (!report) { got[unit] = { error: `the run said nothing: exit ${ran.code} ${ran.killed ?? ""} ${ran.stderr.slice(0, 400)}`, causes: {}, builds: [], examples: [] }; t.errors++; return; }
    const want = `${spec.file ?? "main.rx"}:${spec.line}`;
    const said = report[spec.event] ?? [];
    const hit = said.find(e => (spec.message ? new RegExp(spec.message).test(e.message) : true));
    const frames = hit ? [...(hit.stack ?? "").matchAll(/([^\s(]+\.rx):(\d+)(?::(\d+))?/g)].map(m => `${m[1].split("/").pop()}:${m[2]}`) : [];
    t.ids++;
    if (!hit) return failOne(unit, "missing", `no ${spec.event} matching ${spec.message}: ${JSON.stringify(report).slice(0, 400)}`);
    if (frames[0] === want) { t.ok++; if (verbose) console.log(`ok   ${unit}: ${want}`); return; }
    if (!frames.length) return failOne(unit, "missing", `no .rx frame in the stack: ${(hit.stack ?? "").split("\n").slice(0, 6).join(" | ")}`);
    failOne(unit, "wrong", `first .rx frame ${frames[0]}, want ${want}; frames ${frames.slice(0, 5).join(", ")}`, frames[0]);
  });
}

// ---- ref/'s compiler: no maps to check
console.log("ref/compile (ref/'s compiler): UNMEASURED — it emits no source maps (ref/compile/README.md, \"Not yet: … source maps\"); every lane here is the crate's");

// ---- the verdict against the list: a unit's counts (and error) must be the listed ones
const lane0 = u => u.split(" ")[0];
// the columns: in maps and app, the identifiers on their line but not at their column, a lane's count (`<lane> #columns`)
// held like a unit's — a map that loses its columns fails as one that loses its lines (2026-11-29: the maps carry columns)
if (!filter) for (const lane of ["maps", "app"]) if (lanesRun.has(lane) && totals[lane]) got[`${lane} #columns`] = { missing: 0, wrong: 0, columns: totals[lane].ok - totals[lane].exact, causes: { F0: totals[lane].ok - totals[lane].exact }, examples: [] };
const inLane = u => lanesRun.has(u.split(" ")[0]) && (!filter || u.includes(filter));
const sig = g => g.error ? `error` : `missing ${g.missing}, wrong ${g.wrong}${g.columns !== undefined ? `, off their column ${g.columns}` : ""}${g.frame ? ` (at ${g.frame})` : ""}${g.unverified || g.misplaced ? `, crate unverified ${g.unverified ?? 0}, misplaced ${g.misplaced ?? 0}` : ""}`;
let failures = 0; const report = [];
const causeList = g => Object.entries(g.causes ?? {}).sort((a, b) => b[1] - a[1]).map(([c, n]) => `${c} ${n}`).join(", ");
for (const u of Object.keys(got).sort()) {
  const e = expected[u], g = got[u];
  const more = `${g.error ? ` (${g.error})` : ""}${causeList(g) ? ` [${causeList(g)}]` : ""}\n    ${(g.examples ?? []).join("\n    ")}`;
  if (!e) { failures++; report.push(`NEW FAILURE ${u}: ${sig(g)}${more}`); }
  else if (sig(e) !== sig(g)) { failures++; report.push(`CHANGED ${u}: listed ${sig(e)}, now ${sig(g)}${more}`); }
}
for (const u of Object.keys(expected).filter(inLane)) if (!got[u]) { failures++; report.push(`NOW PASSES ${u} (listed: ${sig(expected[u])}; ${expected[u].cause}): take it off expected-failures.json (--record)`); }
for (const line of report) console.log(line);

// ---- the summary
const pct = (a, b) => b ? `${(100 * a / b).toFixed(1)}%` : "—";
const UNIT = { maps: "module × target × build", app: "module × target × build", project: "projected file", store: "module", runtime: "case" };
for (const [lane, t] of Object.entries(totals)) {
  console.log(`\n${lane}: ${t.units} checked (${UNIT[lane]}), ${t.errors} not checked (an error); ${t.ids} identifiers: ${t.ok} ok (${pct(t.ok, t.ids)}), ${lane === "maps" || lane === "app" ? `${t.exact} of them also on the name's column, ` : lane === "project" || lane === "store" ? `${t.ranged ?? 0} of them inside a range, ` : ""}${t.wrong} wrong, ${t.missing} missing${t.bydesign ? `; ${t.bydesign} by design (${lane === "maps" || lane === "app" ? "Solid's SSR props hoisting, at no position" : "what the projection marks generated: the prelude's imports, the entry's mount, a slot bound again after an await, what the loader made"})` : ""}${t.signatures ? `; ${t.signatures} projections of a .d.rx not measured` : ""}${t.skipped ? `; ${t.skipped} not measured: ref/'s parser (which names the declarations) refuses the module` : ""}`);
  for (const [k, c] of Object.entries(t.byKind).sort((a, b) => (b[1].ok + b[1].wrong + b[1].missing) - (a[1].ok + a[1].wrong + a[1].missing)))
    console.log(`  ${k.padEnd(10)} ${String(c.ok + c.wrong + c.missing).padStart(7)}  ok ${String(c.ok).padStart(7)}  wrong ${String(c.wrong).padStart(6)}  missing ${String(c.missing).padStart(6)}`);
  if (Object.keys(t.causes).length) console.log(`  by cause (README): ${Object.entries(t.causes).sort().map(([c, n]) => `${c} ${n}`).join(", ")}`);
  if (t.own) console.log(`  the crate's own checks of each mapping (project.rs unverified, names_misplaced): ${t.own.mappings} mappings, ${t.own.unverified} unverified, ${t.own.misplaced} misplaced`);
}
for (const u of unmeasured) { console.log(`UNMEASURED ${u}`); failures++; }
console.log(`\nsrcmap: ${reqs.length} programs (${appModules.length} modules of examples/ and bench/), lanes ${[...lanesRun].join(", ")}; ${Object.keys(got).length} units fail, ${Object.keys(expected).filter(inLane).length} listed; ${failures} differences from the list — ${((Date.now() - t0) / 1000).toFixed(1)} s`);
if (record) {
  const next = {};
  for (const [u, g] of Object.entries(expected)) if (!inLane(u)) next[u] = g;
  for (const [u, g] of Object.entries(got)) next[u] = { ...(g.error ? { error: g.error.slice(0, 200) } : {}), missing: g.missing, wrong: g.wrong, ...(g.columns !== undefined ? { columns: g.columns } : {}), ...(g.frame ? { frame: g.frame } : {}), ...(g.unverified ? { unverified: g.unverified } : {}), ...(g.misplaced ? { misplaced: g.misplaced } : {}), cause: expected[u]?.cause && sig(expected[u]) === sig(g) ? expected[u].cause : causeList(g) || (g.error ? "an error" : lane0(u) === "runtime" ? "F2" : "") };
  writeFileSync(listPath, JSON.stringify(Object.fromEntries(Object.entries(next).sort()), null, 0).replace(/^\{/, "{\n").replace(/\},"/g, '},\n"').replace(/\}\}$/, "}\n}") + "\n");
  console.log(`recorded ${Object.keys(next).length} units to ${relative(repo, listPath)}`);
  process.exit(0);
}
process.exit(failures ? 1 : 0);
