// 99 (2026-12-04, re-check 9's C2): "a printed fix works", checked against the declarations programs really import — not
// against cases written for it. Every re-check's fresh sample of apps found a library shape where a printed spelling did not
// parse, was not accepted, or was accepted and broke at mount (re-check 9: an `instantiates` class row that dropped `new`,
// `extend class C(...args: handler)` and `(source: { 0: handler })` refused as PARSE): fixing the shapes one at a time did
// not converge, so the shapes are taken from the corpus itself.
//
// The corpus: every row of a function or a class in every declaration the benchmark has — the drafts rx-tsc wrote for its
// install (bench/.out/ws/node_modules/.rx-types) and the hand-written `.d.rx` of its tasks, coverage and probes. For each row
// the call shapes that meet each declaration-related refusal are synthesized:
//   - io:  `x = f(…)` (`x = new C(…)`) bound where the component is made and read: IO_IN_REACTIVE, pasted three ways where
//          the message prints them (`import pure`, `extend pure`, `… instantiates`);
//   - owned, effect, action: a closure that writes given at each place the row types a callback — a parameter, a field of
//          an options record, an index signature, an item of a list, the rest — where the component is made
//          (REACTIVE_WRITE_IN_OWNED_SCOPE), in an effect whose input it writes (EFFECT_WRITES_OWN_SOURCE), and an expression
//          closure that calls an action (ACTION_CALLED_IN_OWNED_SCOPE).
// Each message's spelling is pasted as printed, by compiler/test/paste-apply.mjs's appliers (the text in its backticks, in
// the file it names — never one written here), until both checkers accept the program. A suggestion fails where its
// applier finds nothing to paste, where the pasted text does not parse or names a row that is not there, where the same
// refusal stands after it, or where the program is not accepted when nothing is left to paste. Every accepted program is
// compiled by the crate, and a class's construction must be `new` (or the runtime's `lentNew`); a deterministic sample is
// also run in Chromium, development and production builds, over a stand-in package that keeps each callback it is given and
// calls it on an event: the page must mount, and the callbacks must have run.
//
// compiler/test/corpus.json records the counts and each failing trial with why; `--check` (scripts/ci) fails on a failure
// that is not recorded, and on a recorded one that passes now (a ratchet); `--record` writes it. CORPUS_TOOLS=<a checkout>
// asks that checkout's checkers instead of this one's (a before/after count; the corpus and the appliers are this one's).
//   node --experimental-strip-types compiler/test/corpus.mjs [--check | --record] [--jobs N] [--only <part of a trial id>] [--no-run]
import { existsSync, mkdirSync, readFileSync, readdirSync, rmSync, writeFileSync, cpSync } from "node:fs";
import { spawn, spawnSync } from "node:child_process";
import { fileURLToPath, pathToFileURL } from "node:url";
import { createRequire } from "node:module";
import os from "node:os";
import path from "node:path";

const here = path.dirname(fileURLToPath(import.meta.url));
const repo = path.resolve(here, "../..");
const ws = path.join(repo, "bench/.out/ws");
const TOOLS = process.env.CORPUS_TOOLS ? path.resolve(process.env.CORPUS_TOOLS) : repo;
const RXC = path.join(TOOLS, "compiler/target/release/rxc");
const RECORD = path.join(here, "corpus.json");
const args = process.argv.slice(2);
const flag = n => args.includes(n), opt = (n, d) => { const i = args.indexOf(n); return i >= 0 ? args[i + 1] : d; };

// the codes whose messages a declaration's words decide, and which a trial pastes
const FAMILY = new Set(["IO_IN_REACTIVE", "IO_IN_FN", "EFFECT_WRITES_OWN_SOURCE", "REACTIVE_WRITE_IN_OWNED_SCOPE", "ACTION_CALLED_IN_OWNED_SCOPE", "IMPORT_ROW_MISMATCH", "UNBOUND"]);

// ---------------------------------------------------------------- the corpus
const walk = (d, skip = () => false) => !existsSync(d) ? [] : readdirSync(d, { withFileTypes: true }).flatMap(e => skip(e.name) ? [] : e.isDirectory() ? walk(path.join(d, e.name), skip) : e.name.endsWith(".d.rx") ? [path.join(d, e.name)] : []);
/** Each declaration file of the corpus: where it is read from, the specifier a program imports it by, and the files a
 *  program's folder holds for it (a hand-written row is the project's: `rx-types/<spec>.d.rx`, or `./x.d.rx` beside `./x.js`). */
function files() {
  const out = [];
  const drafts = path.join(ws, "node_modules/.rx-types");
  // (the packages the benchmark installs: a draft another run left in the install is no part of the corpus)
  const pkg = JSON.parse(readFileSync(path.join(repo, "bench/package.json"), "utf8")), deps = new Set(Object.keys({ ...pkg.dependencies, ...pkg.devDependencies }));
  const top = spec => spec.split("/").slice(0, spec[0] === "@" ? 2 : 1).join("/");
  for (const f of walk(drafts).filter(f => deps.has(top(path.relative(drafts, f).replace(/\.d\.rx$/, ""))))) out.push({ file: f, spec: path.relative(drafts, f).replace(/\.d\.rx$/, ""), origin: "draft", copy: [] });
  for (const base of ["bench/tasks", "bench/coverage", "bench/probes"]) for (const f of walk(path.join(repo, base), n => n === "node_modules" || n.startsWith(".") || n === "dist")) {
    const rel = path.relative(path.join(repo, base), f), i = f.lastIndexOf(`${path.sep}rx-types${path.sep}`);
    if (i >= 0) { const spec = f.slice(i + "/rx-types/".length).replace(/\.d\.rx$/, ""); out.push({ file: f, spec, origin: `${base}/${rel}`, copy: [[f, `rx-types/${spec}.d.rx`]] }); continue; }
    const js = f.replace(/\.d\.rx$/, ".js"), ts = f.replace(/\.d\.rx$/, ".ts"), name = path.basename(f).replace(/\.d\.rx$/, "");
    if (!existsSync(js) && !existsSync(ts)) continue;   // (a host's declaration, a route tree's: no module of its own to import)
    out.push({ file: f, spec: `./${name}.js`, origin: `${base}/${rel}`, copy: [[f, `${name}.d.rx`], ...(existsSync(js) ? [[js, `${name}.js`]] : [])] });
  }
  return out;
}
const require_ = createRequire(import.meta.url);
/** A row's parts as the crate's own parser reads them (tooling/rx-language-server/src/rows.js, `rxc rows`). */
function rows(f) { try { return require_(path.join(repo, "tooling/rx-language-server/src/rows.js")).rowsOf(f.file); } catch { return []; } }

// ---------------------------------------------------------------- the trials
const isFnType = t => /^\(?\s*(\(|<)/.test(t ?? "") && /=>/.test(t ?? "") && !/^\{/.test(t ?? "");
const listOfFns = t => !!t && (/^(\(.*=>.*\)|[A-Za-z_$][\w$.]*)\[\]$/.test(t.trim()) && /=>/.test(t)) || /^(Array|ReadonlyArray)<\s*\(/.test(t ?? "") || /\bMany<.*Accessor</.test(t ?? "");
/** `{ [key: string]: (…) => … }` in a record type: the index signature's place (its key) where its values are functions. */
const indexFn = t => /\[\s*[\w$]+\s*:\s*string\s*\]\s*\??:\s*(handler\s+)?\(/.test(t ?? "");
/** A value for a parameter no trial is about: what the checkers read as nothing in particular. */
const placeholder = p => isFnType(p.type) ? "() => 0" : /^\{/.test((p.type ?? "").trim()) ? "{}" : /\[\]$/.test((p.type ?? "").trim()) ? "[]" : "0";
/** Each place of a row a callback goes: the parameter's index and what is written there around the closure. */
function sites(r) {
  const out = [], ps = r.facts.params;
  const handled = new Set(r.facts.callbacks.filter(c => c.handler).map(c => `${c.index}:${c.field ?? ""}`));
  for (const c of r.facts.callbacks) if (!c.handler && /^[A-Za-z_$][\w$]*$/.test(c.field ?? "x")) out.push({ i: c.index, at: c.field === null ? "param" : "field", field: c.field, key: `${c.index}:${c.field ?? ""}` });
  ps.forEach((p, i) => {
    if (handled.has(`${i}:`)) return;
    if (p.rest && !out.some(o => o.i === i)) out.push({ i, at: "rest", key: `${i}:...` });
    else if (listOfFns(p.type)) out.push({ i, at: "list", key: `${i}:[]` });
    else if (indexFn(p.type) && !out.some(o => o.i === i && o.at === "field")) out.push({ i, at: "index", key: `${i}:[k]` });
  });
  return out;
}
/** What is written at a site around the closure. */
const wrap = (s, x) => s.at === "field" ? `{ ${s.field}: ${x} }` : s.at === "list" ? `[${x}]` : s.at === "index" ? `{ anyKey: ${x} }` : x;
const CLOSURE = { owned: "() => { n := n + 1 }", effect: "() => { open := false }", action: "() => bump()" };
/** The call of the row's export, `target` at site `s` (the other parameters given what nothing is about). */
function callOf(r, callee, s, target) {
  const ps = r.facts.params, xs = [];
  const upto = s ? s.i : ps.findLastIndex(p => !p.optional && !p.rest);
  for (let i = 0; i <= upto && i < ps.length; i++) {
    if (s && i === s.i) { xs.push(wrap(s, target)); break; }
    if (ps[i].rest) break;
    xs.push(placeholder(ps[i]));
  }
  return `${r.facts.ctor ? "new " : ""}${callee}(${xs.join(", ")})`;
}
function program(r, f, shape, s) {
  const def = r.name === "default", callee = def ? "Made" : r.name;
  const imp = def ? `import Made from ${JSON.stringify(f.spec)}` : `import { ${r.name} } from ${JSON.stringify(f.spec)}`;
  const body = shape === "effect"
    ? `  source open := true\n  effect (open) {\n    if ($0) {\n      let off = ${callOf(r, callee, s, CLOSURE.effect)}\n    }\n  }\n  <p class="out">{open ? "open" : "shut"}</p>`
    : shape.startsWith("io:")
      ? `  source n := 0\n  x = ${callOf(r, callee, undefined)}\n  <p class="out">{x ? "made" : "none"} {n}</p>`
      : `  source n := 0\n  action bump() { n := n + 1 }\n  x = ${callOf(r, callee, s, CLOSURE[shape])}\n  <p class="out">{n}</p>`;
  return `${imp}\nexport default component App() {\n${body}\n}\n`;
}
const TRIAL_SHAPES = { io: ["io:import", "io:extend-pure", "io:instantiates"], cb: ["owned", "effect", "action"] };
function trials() {
  const out = [], seen = new Set();
  for (const f of files()) for (const r of rows(f)) {
    if (r.kind !== "fn" || r.name.includes(".") || !/^[A-Za-z_$][\w$]*$/.test(r.name)) continue;   // (a method's row, `toast.success`: met through its object)
    const key = `${f.spec}\u0000${r.text}`; if (seen.has(key)) continue; seen.add(key);
    const id0 = `${f.origin === "draft" ? f.spec : f.origin}#${r.name}`;
    // (a fn that changes what it is given, `draft`, is no value to compute: called in a view it is a mistake, refused with no
    // spelling to paste — MO-10i)
    if (!r.facts.pure && !r.facts.params.some(p => p.draft)) for (const sh of TRIAL_SHAPES.io) out.push({ id: `${id0}/${sh}`, f, r, shape: sh, code: "IO_IN_REACTIVE" });
    // (an effect's apply calls what makes nothing: a row that instantiates is bound where the component is made, RG-6)
    for (const s of sites(r)) for (const sh of TRIAL_SHAPES.cb.filter(sh => sh !== "effect" || !r.facts.instantiates)) out.push({ id: `${id0}/${sh}@${s.key}`, f, r, shape: sh, s, code: { owned: "REACTIVE_WRITE_IN_OWNED_SCOPE", effect: "EFFECT_WRITES_OWN_SOURCE", action: "ACTION_CALLED_IN_OWNED_SCOPE" }[sh] });
  }
  return out;
}

// ---------------------------------------------------------------- one trial
const ticks = msg => [...msg.matchAll(/`([^`]+)`/g)].map(m => m[1]);
/** Which applier pastes a message, for the way a trial takes (io: `pure` at the import, `pure` over the draft, `instantiates`). */
function chooseApplier(m, shape) {
  const t = ticks(m.msg), has = re => t.some(x => re.test(x));
  if (m.code === "IO_IN_REACTIVE" || m.code === "IO_IN_FN") {
    const want = shape === "io:import" ? "import" : shape === "io:extend-pure" ? "pure" : "instantiates";
    const order = want === "import" ? ["import", "pure", "instantiates"] : want === "pure" ? ["pure", "import", "instantiates"] : ["instantiates", "pure", "import"];
    for (const w of order) {
      if (w === "import" && has(/^import pure /)) return { how: "import" };
      if (w === "pure" && has(/^extend pure (fn|class) [\w$.]+$/) && !/\bits `extend` row\b|said over by its `extend` row/.test(m.msg)) return { how: "extend" };
      if (w === "pure" && has(/^extend pure (fn|class) [\w$.]+$/)) return { how: "extend-word", drop: /`extend [^`]*instantiates`/g };
      if (w === "pure" && has(/^export (?:(?:server|client) )?pure (fn|class) [\w$.]+$/)) return { how: "row" };
      if (w === "instantiates" && has(/^extend .*\(…\) instantiates$/)) return { how: "extend-word" };
      if (w === "instantiates" && has(/^extend .*\binstantiates$/)) return { how: "extend-instantiates" };
      if (w === "instantiates" && has(/^export (?:(?:server|client) )?(fn|class) [\w$.]+\(…\) … instantiates$/)) return { how: "row-instantiates" };
    }
    if (has(/^npx rx-declare /)) return { how: "command" };
    return null;
  }
  if (m.code === "IMPORT_ROW_MISMATCH") return has(/^export (?:(?:server|client) )?pure (fn|class) /) ? { how: "row" } : null;
  if (m.code === "UNBOUND") return has(/^export const [\w$]+ = /) ? { how: "factory" } : null;
  // the handler family
  if (has(/^export const restoring = /)) return { how: "helper" };
  if (/after `extend (fn|class) /.test(m.msg) && has(/^\(.*\)$/)) return { how: "extend-params" };
  if (has(/(?:^|, )callback: handler /) && /before `[^`]+` in /.test(m.msg)) return { how: "before" };
  if (has(/^extend (?!.*\binstantiates$)/)) return { how: "extend" };
  if (has(/^(?:\[[^\]]*\]|[\w$]+\??): handler /)) return { how: "member" };
  if (has(/^npx rx-declare /)) return { how: "command" };
  return null;
}
async function worker(list, wid, ref) {
  const { appliers } = await import(pathToFileURL(path.join(here, "paste-apply.mjs")).href);
  const { APPLY } = appliers({ repo, ws });
  const root = path.join(ws, "corpus", `w${wid}`); rmSync(root, { recursive: true, force: true }); mkdirSync(root, { recursive: true });
  const check = d => {
    const entry = path.join(d, "main.rx");
    const c = spawnSync(RXC, ["check", "--json", entry], { encoding: "utf8", maxBuffer: 1 << 26 });
    let crate; try { crate = JSON.parse(c.stdout).diagnostics ?? []; } catch { crate = [{ code: "CRASH", line: 0, message: (c.stderr || c.stdout || "").slice(0, 300) }]; }
    let r; try { r = JSON.parse(JSON.stringify(ref(entry, false, false))); } catch (e) { r = { error: String(e.message ?? e) }; }
    const refd = r.error ? [{ code: r.code ?? "PARSE", line: 0, message: r.error }] : r.diagnostics;
    const ds = crate.map(x => ({ code: x.code, line: x.line, file: path.relative(d, x.file ?? entry) || "main.rx", msg: x.message ?? "" }));
    return { ds, ref: refd.map(x => x.code), agree: JSON.stringify(crate.map(x => x.code)) === JSON.stringify(refd.map(x => x.code)) };
  };
  const results = [];
  for (const t of list) {
    const d = path.join(root, t.id.replace(/[^\w.-]+/g, "_").slice(-120));
    rmSync(d, { recursive: true, force: true }); mkdirSync(d, { recursive: true });
    for (const [from, to] of t.f.copy) { mkdirSync(path.dirname(path.join(d, to)), { recursive: true }); cpSync(from, path.join(d, to)); }
    writeFileSync(path.join(d, "main.rx"), program(t.r, t.f, t.shape, t.s));
    const at = t.shape === "effect" ? 6 : t.shape.startsWith("io:") ? 4 : 5;
    const res = { id: t.id, code: t.code, shape: t.shape, at: t.s?.at ?? "call", ctor: !!t.r.facts.ctor, origin: t.f.origin, steps: [] };
    const first = check(d);
    const hit = first.ds.filter(x => FAMILY.has(x.code) && x.file === "main.rx" && x.line === at);
    if (!hit.some(x => x.code === t.code)) { res.result = "not-met"; res.why = first.ds.map(x => x.code).join(",") || "accepted"; results.push(res); rmSync(d, { recursive: true, force: true }); continue; }
    const others0 = new Set(first.ds.filter(x => !FAMILY.has(x.code)).map(x => x.code));
    let state = first, fail = null;
    for (let round = 0; round < 8 && !fail; round++) {
      const ms = state.ds.filter(x => FAMILY.has(x.code));
      if (!ms.length) break;
      const m = ms[0], ch = chooseApplier(m, t.shape);
      const step = { code: m.code, how: ch?.how ?? null };
      res.steps.push(step);
      if (!ch) { fail = { why: "no-spelling", code: m.code, msg: m.msg.slice(0, 600) }; break; }
      try { APPLY[ch.how](ch.drop ? { ...m, msg: m.msg.replace(ch.drop, "") } : m, d, {}); }
      catch (e) { fail = { why: "no-spelling", code: m.code, how: ch.how, err: String(e.message).slice(0, 200), msg: m.msg.slice(0, 600) }; break; }
      const next = check(d);
      const parse = next.ds.find(x => x.code === "PARSE" || x.code === "CRASH" || x.file !== "main.rx");
      if (parse) { fail = { why: "pasted-text-refused", code: m.code, how: ch.how, said: `${parse.code}: ${parse.msg.slice(0, 400)}`, msg: m.msg.slice(0, 600) }; break; }
      if (next.ds.some(x => x.code === m.code && x.line === m.line && x.msg === m.msg)) { fail = { why: "no-progress", code: m.code, how: ch.how, msg: m.msg.slice(0, 600) }; break; }
      state = next;
    }
    if (!fail) {
      const left = state.ds.filter(x => FAMILY.has(x.code) || !others0.has(x.code));
      if (left.length) fail = { why: "not-accepted", left: left.map(x => `${x.code}@${x.line}: ${x.msg.slice(0, 300)}`).slice(0, 3) };
      else if (!state.agree) fail = { why: "checkers-disagree", crate: state.ds.map(x => x.code), ref: state.ref };
    }
    // compiled by the crate where nothing is left; a class is constructed (`new`, or the runtime's lentNew)
    if (!fail && !state.ds.length) {
      const c = spawnSync(RXC, ["app", path.join(d, "main.rx"), "--target", "dom"], { encoding: "utf8", maxBuffer: 1 << 27 });
      let code = ""; try { code = Object.values(JSON.parse(c.stdout).modules ?? {}).map(m => m.code).join("\n"); } catch { /* none */ }
      if (!code) fail = { why: "does-not-compile", said: (c.stderr || c.stdout).slice(0, 400) };
      else if (t.r.facts.ctor) { const alias = t.r.name === "default" ? "Made" : t.r.name; if (!new RegExp(`(new v\\$${alias.replace(/\$/g, "\\$")}\\(|lentNew\\(v\\$${alias.replace(/\$/g, "\\$")},)`).test(code)) fail = { why: "class-not-constructed", said: code.split("\n").filter(l => l.includes(`v$${alias}`)).slice(0, 4).join(" | ") }; }
      res.compiled = !fail;
    }
    res.result = fail ? "fail" : "pass"; if (fail) res.fail = fail;
    if (!fail && process.env.CORPUS_KEEP) res.dir = d; else rmSync(d, { recursive: true, force: true });
    results.push(res);
  }
  return results;
}

// ---------------------------------------------------------------- the sample run in Chromium
/** A stand-in package for a row: the export made as its row says it is (a class is constructed, `new`; a fn is called), each
 *  function it is given kept — as an argument, a field of a record, an item of a list — and called when the page's event
 *  `corpus-fire` is dispatched; the program's view then shows whether they ran. */
function standIn(r) {
  const keep = `const kept = []\nconst take = (x, d = 0) => { if (typeof x === "function") kept.push(x); else if (Array.isArray(x)) x.forEach(y => take(y, d + 1)); else if (x && typeof x === "object" && d < 2) Object.values(x).forEach(y => take(y, d + 1)) }\nif (typeof window !== "undefined") window.addEventListener("corpus-fire", () => { for (const f of kept) f() })\n`;
  const name = r.name === "default" ? "default" : r.name;
  // (a `ref` parameter is an accessor the library reads: what it reads is what is kept)
  const refs = JSON.stringify(r.facts.params.map(p => !!p.ref)), read = `a.forEach((x, i) => take(${refs}[Math.min(i, ${r.facts.params.length - 1})] && typeof x === "function" ? x() : x))`;
  const made = r.facts.ctor ? `class Made { constructor(...a) { ${read}; this.made = true } }` : `function Made(...a) { ${read}; return { made: true } }`;
  return `${keep}${made}\nexport ${name === "default" ? "default Made" : `{ Made as ${name} }`}\n`;
}
async function sampleRun(passed, n) {
  const { Runner } = await import(pathToFileURL(path.join(repo, "bench/harness.mjs")).href);
  // a deterministic sample: every class, then the others in order of their ids, spread over the shapes
  const pick = [...passed.filter(x => x.ctor), ...passed.filter(x => !x.ctor)].filter((x, i, a) => a.findIndex(y => y.id === x.id) === i);
  // (spread over the rows: each shape's trials in the order of a hash of their ids, so one package does not fill the sample)
  const h = s => { let v = 2166136261; for (const c of s) v = Math.imul(v ^ c.charCodeAt(0), 16777619) >>> 0; return v; };
  pick.sort((a, b) => (b.ctor - a.ctor) || h(a.id) - h(b.id));
  const byShape = new Map(); for (const x of pick) { const k = `${x.ctor}:${x.shape}:${x.at}`; if (!byShape.has(k)) byShape.set(k, []); byShape.get(k).push(x); }
  const chosen = []; for (let k = 0; chosen.length < n && [...byShape.values()].some(v => v.length > k); k++) for (const v of byShape.values()) if (v[k] && chosen.length < n) chosen.push(v[k]);
  const out = [];
  for (const x of chosen) {
    const t = x.trial, d = x.dir; if (!d) continue;
    // the package's own import replaced by the stand-in, a folder of the program's own beside it; its row kept as it is
    const pkg = path.join(d, "node_modules", ...t.f.spec.split("/"));
    if (!t.f.spec.startsWith(".")) {
      const real = path.join(ws, "node_modules", ...t.f.spec.split("/"), "package.json");
      let version = "1.0.0"; try { version = JSON.parse(readFileSync(real, "utf8")).version; } catch { /* none */ }
      mkdirSync(pkg, { recursive: true }); writeFileSync(path.join(pkg, "package.json"), JSON.stringify({ name: t.f.spec, version, type: "module", exports: { ".": "./index.js" } }));
      writeFileSync(path.join(pkg, "index.js"), standIn(t.r));
    } else writeFileSync(path.join(d, t.f.spec), standIn(t.r));
    const got = [];
    for (const production of [false, true]) {
      const h = new Runner(d, "main.rx", undefined, { production });
      try {
        const page = await h.open(await h.serve()); await new Promise(r => setTimeout(r, 300));
        const before = await h.text(page, ".out");
        await page.evaluate(() => window.dispatchEvent(new Event("corpus-fire"))); await new Promise(r => setTimeout(r, 300));
        got.push({ before, after: await h.text(page, ".out"), problems: h.problems.slice(0, 3) });
      } catch (e) { got.push({ error: String(e.message ?? e).slice(0, 300) }); }
      await h.close().catch(() => {});
    }
    const ran = x.shape === "io:import" || x.shape === "io:extend-pure" || x.shape === "io:instantiates" ? got.every(g => !g.error && !g.problems?.length && /^made /.test(g.before)) : x.shape === "effect" ? got.every(g => !g.error && !g.problems?.length && g.after === "shut") : got.every(g => !g.error && !g.problems?.length && g.after === "1");
    out.push({ id: x.id, ran, got });
  }
  return out;
}

// ---------------------------------------------------------------- the run
if (args[0] === "--worker") {
  const [, file, wid] = args;
  const { answer } = await import(pathToFileURL(path.join(TOOLS, "bench/ref-check.ts")).href);
  const list = JSON.parse(readFileSync(file, "utf8"));
  const out = await worker(list, wid, answer);
  writeFileSync(file + ".out", JSON.stringify(out));
  process.exit(0);
}
const all = trials().filter(t => !opt("--only") || t.id.includes(opt("--only")));
const jobs = Number(opt("--jobs", Math.max(2, Math.min(8, os.cpus().length - 2))));
const tmp = path.join(ws, "corpus"); rmSync(tmp, { recursive: true, force: true }); mkdirSync(tmp, { recursive: true });
const parts = Array.from({ length: jobs }, () => []); all.forEach((t, i) => parts[i % jobs].push(t));
const t0 = Date.now();
const done = await Promise.all(parts.map((p, k) => new Promise((res, rej) => {
  const file = path.join(tmp, `part${k}.json`); writeFileSync(file, JSON.stringify(p));
  const c = spawn(process.execPath, ["--experimental-strip-types", "--no-warnings", fileURLToPath(import.meta.url), "--worker", file, String(k)], { stdio: ["ignore", "inherit", "inherit"], env: { ...process.env, CORPUS_KEEP: flag("--no-run") ? "" : "1" } });
  c.on("exit", code => code === 0 ? res(JSON.parse(readFileSync(file + ".out", "utf8"))) : rej(new Error(`worker ${k} exited ${code}`)));
})));
const results = done.flat().sort((a, b) => a.id.localeCompare(b.id));
const met = results.filter(r => r.result !== "not-met"), failed = met.filter(r => r.result === "fail");
const steps = met.reduce((n, r) => n + r.steps.length, 0), stepFails = failed.filter(r => r.fail.why !== "not-accepted" && r.fail.why !== "checkers-disagree" && r.fail.why !== "does-not-compile" && r.fail.why !== "class-not-constructed").length;
const by = (xs, k) => Object.entries(xs.reduce((m, x) => (m[k(x)] = (m[k(x)] ?? 0) + 1, m), {})).sort((a, b) => b[1] - a[1]);
console.log(`corpus: ${new Set(all.map(t => `${t.f.spec}#${t.r.name}`)).size} rows (${files().length} declaration files), ${all.length} trials, ${met.length} met their refusal (${results.length - met.length} not: the row's words already answer, or another refusal comes first); ${steps} suggestions pasted; ${met.length - failed.length} trials accepted, ${failed.length} failed (${stepFails} at a suggestion), ${((Date.now() - t0) / 1000).toFixed(0)} s, tools ${path.relative(path.dirname(repo), TOOLS) || TOOLS}`);
console.log(`  by code: ${by(met, r => r.code).map(([k, n]) => `${k} ${n} (failed ${failed.filter(r => r.code === k).length})`).join("; ")}`);
console.log(`  failures by why: ${by(failed, r => `${r.fail.why}${r.fail.how ? `/${r.fail.how}` : ""}`).map(([k, n]) => `${k} ${n}`).join("; ") || "none"}`);
console.log(`  not met: ${by(results.filter(r => r.result === "not-met"), r => `${r.code}: ${r.why.split(",").slice(0, 2).join(",")}`).slice(0, 8).map(([k, n]) => `${k} ${n}`).join("; ")}`);
let runs = [];
if (!flag("--no-run")) {
  const byId = new Map(all.map(t => [t.id, t]));
  runs = await sampleRun(met.filter(r => r.result === "pass" && r.dir).map(r => ({ ...r, trial: byId.get(r.id) })), Number(opt("--sample", 40)));
  console.log(`  run in Chromium (a sample over a stand-in package, both builds): ${runs.filter(x => x.ran).length} of ${runs.length} mounted and ran their callbacks`);
  for (const x of runs.filter(x => !x.ran)) console.log(`    ✗ ${x.id}: ${JSON.stringify(x.got).slice(0, 400)}`);
  if (flag("--list-sample")) for (const x of runs) console.log(`    ${x.ran ? "✓" : "✗"} ${x.id}: ${x.got.map(g => g.after ?? g.error).join(" / ")}`);
}
rmSync(tmp, { recursive: true, force: true });
for (const r of failed.slice(0, Number(opt("--show", 12)))) console.log(`  ✗ ${r.id}: ${r.fail.why}${r.fail.how ? ` (${r.fail.how})` : ""} — ${(r.fail.err ?? r.fail.said ?? r.fail.left?.join(" | ") ?? r.fail.msg ?? "").slice(0, 300)}`);
const summary = { trials: all.length, met: met.length, suggestions: steps, accepted: met.length - failed.length, failed: failed.length, ran: runs.length ? `${runs.filter(x => x.ran).length}/${runs.length}` : undefined, failures: Object.fromEntries(failed.map(r => [r.id, `${r.fail.why}${r.fail.how ? `/${r.fail.how}` : ""}`])) };
if (flag("--json")) writeFileSync(opt("--json"), JSON.stringify({ summary, results }, null, 1));
if (flag("--record")) { writeFileSync(RECORD, JSON.stringify({ ...summary, why: "compiler/test/corpus.mjs: each failure listed is a trial whose printed suggestion does not work, with the reason recorded in spec/archive or OPEN" }, null, 1) + "\n"); console.log(`recorded ${RECORD}`); }
if (flag("--check")) {
  const rec = existsSync(RECORD) ? JSON.parse(readFileSync(RECORD, "utf8")) : { failures: {} };
  const fresh = Object.keys(summary.failures).filter(k => !(k in rec.failures)), healed = Object.keys(rec.failures).filter(k => !(k in summary.failures) && all.some(t => t.id === k));
  const lostRuns = runs.filter(x => !x.ran);
  console.log(fresh.length ? `✗ ${fresh.length} failure(s) not recorded in compiler/test/corpus.json:\n${fresh.map(k => `    ${k}: ${summary.failures[k]}`).join("\n")}` : "✓ no failure that compiler/test/corpus.json does not record");
  if (healed.length) console.log(`✗ ${healed.length} recorded failure(s) pass now — take them off (--record):\n${healed.slice(0, 20).map(k => `    ${k}`).join("\n")}`);
  if (met.length < (rec.met ?? 0) * 0.98) console.log(`✗ fewer trials meet their refusal than recorded (${met.length} < ${rec.met}): the corpus or the synthesis shrank`);
  process.exit(fresh.length || healed.length || lostRuns.length || met.length < (rec.met ?? 0) * 0.98 ? 1 : 0);
}
process.exit(0);
