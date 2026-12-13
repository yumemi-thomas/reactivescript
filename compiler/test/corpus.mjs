// 99 (2026-12-04, re-check 9's C2): "a printed fix works", checked against the declarations programs really import — not
// against cases written for it. Every re-check's fresh sample of apps found a library shape where a printed spelling did not
// parse, was not accepted, or was accepted and broke at mount (re-check 9: an `instantiates` class row that dropped `new`,
// `extend class C(...args: handler)` and `(source: { 0: handler })` refused as PARSE): fixing the shapes one at a time did
// not converge, so the shapes are taken from the corpus itself.
//
// The corpus: every row of a function or a class in every declaration the benchmark has — the drafts rx-tsc wrote for its
// install (bench/.out/ws/node_modules/.rx-types), a library's shared declaration it installs (node_modules/@rx-types, 09 MO-8k: none since 2026-12-02)
// and the hand-written `.d.rx` of its tasks, coverage and probes. For each row
// the call shapes that meet each declaration-related refusal are synthesized:
//   - io:  `x = f(…)` (`x = new C(…)`) bound where the component is made and read: IO_IN_REACTIVE, pasted three ways where
//          the message prints them (`import pure`, `extend pure`, `… instantiates`);
//   - owned, effect, action: a closure that writes given at each place the row types a callback — a parameter, a field of
//          an options record, an index signature, an item of a list, the rest — where the component is made
//          (REACTIVE_WRITE_IN_OWNED_SCOPE), in an effect whose input it writes (EFFECT_WRITES_OWN_SOURCE), and an expression
//          closure that calls an action (ACTION_CALLED_IN_OWNED_SCOPE).
//   (re-check 10's B, 2026-12-05: every declaration-related refusal, not four — the shapes the tenth re-check's fresh
//   apps met outside the corpus, each over every row it applies to)
//   - method: the rows of an object's methods (`export fn default.createInstance(…)`, `toast.success`), met through the
//          object the program imports — every shape above;
//   - io:fn: the call in a `fn`'s body (IO_IN_FN), pasted the two ways a fn can take (`import pure`, `extend pure`);
//   - inst: a row that instantiates, called in the view (INSTANTIATION_NOT_BOUND: `x = f(…)`, bound);
//   - snap: a reactive value given to such a row's value parameter (SNAPSHOT_ARGUMENT: `peek(…)`);
//   - path: a field of a class instance a source holds, written by path (WRITE_TO_NON_SOURCE: the JavaScript helper it
//          prints, its module, its `.d.ts`, its import and its call);
//   - prop: a callback prop of a library's component given a closure that writes (taken as it is: a component calls its
//          callback props on its events) — no refusal, and in the Chromium sample the stand-in component calls it;
//   - untyped: a package that ships no types (one per package of the corpus, its code standing in), imported and called
//          where the component is made: the `npx rx-declare` the message prints, then the rows it says to write by hand.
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
const FAMILY = new Set(["IO_IN_REACTIVE", "IO_IN_FN", "EFFECT_WRITES_OWN_SOURCE", "REACTIVE_WRITE_IN_OWNED_SCOPE", "ACTION_CALLED_IN_OWNED_SCOPE", "IMPORT_ROW_MISMATCH", "UNBOUND", "WRITE_TO_NON_SOURCE", "INSTANTIATION_NOT_BOUND", "SNAPSHOT_ARGUMENT"]);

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
  // 09 MO-8k: a shared declaration of a library in the install (none since round D2, 2026-12-02: the repository ships
  // Solid's own alone), read in place of its package's draft — the rows a draft of theirs had are theirs
  const shared = path.join(ws, "node_modules/@rx-types");
  for (const d of existsSync(shared) ? readdirSync(shared).filter(d => d !== "solid-js") : []) for (const f of walk(path.join(shared, d))) {
    const name = d.includes("__") ? `@${d.replace("__", "/")}` : d, sub = path.relative(path.join(shared, d), f).replace(/\.d\.rx$/, "");
    if (deps.has(name)) out.push({ file: f, spec: sub === "index" ? name : `${name}/${sub}`, origin: "shared", copy: [] });
  }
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
/** The import a row is met through, and the callee it is called by: a method's (`default.createInstance`) through its object. */
function head(r, f) {
  const [obj, ...rest] = r.name.split("."), alias = obj === "default" ? "Made" : obj, callee = [alias, ...rest].join(".");
  return { imp: obj === "default" ? `import Made from ${JSON.stringify(f.spec)}` : `import { ${obj} } from ${JSON.stringify(f.spec)}`, callee, alias };
}
/** The call with `arg` at value parameter `i` (the others as nothing in particular). */
function callWith(r, callee, i, arg) {
  const ps = r.facts.params, xs = [];
  for (let k = 0; k <= i && k < ps.length; k++) xs.push(k === i ? arg : placeholder(ps[k]));
  return `${r.facts.ctor ? "new " : ""}${callee}(${xs.join(", ")})`;
}
function program(r, f, shape, s) {
  const { imp, callee, alias } = head(r, f);
  if (shape === "io:fn-import" || shape === "io:fn-extend-pure") return `${imp}\nfn make(): any => ${callOf(r, callee, undefined)}\nexport default component App() {\n  source n := 0\n  <p class="out">{make() ? "made" : "none"} {n}</p>\n}\n`;
  if (shape === "inst") return `${imp}\nexport default component App() {\n  source n := 0\n  <p class="out">{${callOf(r, callee, undefined)} ? "made" : "none"} {n}</p>\n}\n`;
  if (shape === "snap") return `${imp}\nexport default component App() {\n  source n := 0\n  x = ${callWith(r, callee, s.i, "n")}\n  <p class="out">{x ? "made" : "none"} {n}</p>\n}\n`;
  // (a constructor that instantiates is made where the component is made, and the source is given it, `peek`: made in an
  // effect's apply it is INSTANTIATION_NOT_BOUND first — round C2, `QueryClient`)
  if (shape === "path" && r.facts.instantiates) return `${imp}\nexport default component App() {\n  c = ${callOf(r, callee, undefined)}\n  source x: ${alias} | null := peek(c)\n  source n := 0\n  <p class="out" onClick={() => { if (x) { x.made := n } }}>{x ? "made" : "none"} {n}</p>\n}\n`;
  if (shape === "path") return `${imp}\nexport default component App() {\n  source x: ${alias} | null := null\n  source n := 0\n  effect () { x := ${callOf(r, callee, undefined)} }\n  <p class="out" onClick={() => { if (x) { x.made := n } }}>{x ? "made" : "none"} {n}</p>\n}\n`;
  if (shape === "prop") return `${imp}\nexport default component App() {\n  source n := 0\n  <${callee} ${s.prop}={() => { n := n + 1 }} />\n  <p class="out">{n}</p>\n}\n`;
  if (shape === "untyped") return `import { ${s.name} } from "${s.pkg}"\nexport default component App() {\n  source n := 0\n  x = ${s.name}(0)\n  <p class="out">{x ? "made" : "none"} {n}</p>\n}\n`;
  const body = shape === "effect"
    ? `  source open := true\n  effect (open) {\n    if ($0) {\n      let off = ${callOf(r, callee, s, CLOSURE.effect)}\n    }\n  }\n  <p class="out">{open ? "open" : "shut"}</p>`
    : shape.startsWith("io:")
      ? `  source n := 0\n  x = ${callOf(r, callee, undefined)}\n  <p class="out">{x ? "made" : "none"} {n}</p>`
      : `  source n := 0\n  action bump() { n := n + 1 }\n  x = ${callOf(r, callee, s, CLOSURE[shape])}\n  <p class="out">{n}</p>`;
  return `${imp}\nexport default component App() {\n${body}\n}\n`;
}
const TRIAL_SHAPES = { io: ["io:import", "io:extend-pure", "io:instantiates"], cb: ["owned", "effect", "action"], fn: ["io:fn-import", "io:fn-extend-pure"] };
/** The line of the program a shape's refusal is on. */
const lineOf = shape => shape === "effect" ? 6 : shape.startsWith("io:fn") ? 2 : shape === "path" ? 6 : shape.startsWith("io:") || shape === "inst" || shape === "snap" || shape === "untyped" || shape === "prop" ? 4 : 5;
const CODE = { owned: "REACTIVE_WRITE_IN_OWNED_SCOPE", effect: "EFFECT_WRITES_OWN_SOURCE", action: "ACTION_CALLED_IN_OWNED_SCOPE", inst: "INSTANTIATION_NOT_BOUND", snap: "SNAPSHOT_ARGUMENT", path: "WRITE_TO_NON_SOURCE", prop: null, untyped: "IO_IN_REACTIVE" };
/** A value parameter a reactive value may be given (no callback, no `ref`, no `draft`, not the rest). */
const valueParam = r => r.facts.params.findIndex(p => !p.ref && !p.draft && !p.rest && !isFnType(p.type) && !listOfFns(p.type) && !/=>/.test(p.type ?? ""));
function trials() {
  const out = [], seen = new Set(), untypedSeen = new Set();
  for (const f of files()) for (const r of rows(f)) {
    // a component's callback props (MO-10g: a component calls them on its events, so a closure that writes is one)
    if (r.kind === "component" && /^[A-Za-z_$][\w$]*$/.test(r.name)) {
      const key = `${f.spec}\u0000${r.text}`; if (seen.has(key)) continue; seen.add(key);
      for (const p of (r.facts.props ?? []).filter(p => p.function && !p.handler && !p.render && !p.component && !p.components && !p.view && /^[A-Za-z_$][\w$]*$/.test(p.name)).slice(0, 2))
        out.push({ id: `${f.origin === "draft" ? f.spec : f.origin}#${r.name}/prop@${p.name}`, f, r, shape: "prop", s: { prop: p.name, at: "prop" }, code: null });
      continue;
    }
    if (r.kind !== "fn" || !/^[A-Za-z_$][\w$]*(\.[A-Za-z_$][\w$]*)?$/.test(r.name)) continue;
    const key = `${f.spec}\u0000${r.text}`; if (seen.has(key)) continue; seen.add(key);
    const id0 = `${f.origin === "draft" ? f.spec : f.origin}#${r.name}`;
    const method = r.name.includes(".");
    // a fn's body: what a call there may do is io (R-io-2) — the two words a fn can take (a fn makes nothing to bind)
    if (!r.facts.pure && !r.facts.instantiates && !r.facts.params.some(p => p.draft) && !r.facts.params.some(p => p.ref)) for (const sh of TRIAL_SHAPES.fn) out.push({ id: `${id0}/${sh}`, f, r, shape: sh, code: "IO_IN_FN" });
    // a row that makes what lives with the component, called in the view; a reactive value given to its value parameter
    // (a factory that answers a component is applied, not read: MO-11f — no value to bind and show)
    // (…and one that reads a context is called under its provider: CONTEXT_NOT_FOUND's ground, which no shape here makes)
    if (r.facts.instantiates && !method && !r.facts.uses.length && !/\)\s*:\s*(?:import\([^)]*\)\.)?(?:Component|ValidComponent)\b/.test(r.text)) { out.push({ id: `${id0}/inst`, f, r, shape: "inst", code: "INSTANTIATION_NOT_BOUND" }); const i = valueParam(r); if (i >= 0) out.push({ id: `${id0}/snap@${i}`, f, r, shape: "snap", s: { i, at: "param" }, code: "SNAPSHOT_ARGUMENT" }); }
    // a field of a class's instance, written by path from a source that holds it
    if (r.facts.ctor && !method) out.push({ id: `${id0}/path`, f, r, shape: "path", code: "WRITE_TO_NON_SOURCE" });
    // a package that ships no types: one a package of the corpus, its first fn's name standing in for it
    if (f.origin === "draft" && !method && !r.facts.ctor && r.name !== "default" && !untypedSeen.has(f.spec) && untypedSeen.size < Number(opt("--untyped", 24))) { untypedSeen.add(f.spec); const pkg = `untyped-${f.spec.replace(/[^\w]+/g, "-").replace(/^-|-$/g, "")}`; out.push({ id: `${id0}/untyped`, f, r, shape: "untyped", s: { name: r.name, pkg, at: "call" }, code: "IO_IN_REACTIVE", files: [[`node_modules/${pkg}/package.json`, JSON.stringify({ name: pkg, version: "1.0.0", type: "module", exports: { ".": "./index.js" } })], [`node_modules/${pkg}/index.js`, `export function ${r.name}(...a) { return { made: true } }\n`]] }); }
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
    if (shape === "untyped" && has(/^npx rx-declare /)) return { how: "command" };   // (the package's own way through: its rows drafted, or written by hand)
    const want = shape === "io:import" || shape === "io:fn-import" || shape === "untyped" ? "import" : shape === "io:extend-pure" || shape === "io:fn-extend-pure" ? "pure" : "instantiates";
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
  if (m.code === "WRITE_TO_NON_SOURCE") return has(/^export const set[\w$]* = \(/) ? { how: "setter" } : has(/^[\w$]+ := \{ \.\.\./) ? { how: "whole" } : null;
  if (m.code === "INSTANTIATION_NOT_BOUND") return has(/^[\w$]+ = (new )?[\w$.]+\(…\)$/) ? { how: "bind" } : null;
  if (m.code === "SNAPSHOT_ARGUMENT") return /pass peek\(…\)/.test(m.msg) ? { how: "peek" } : null;
  // the handler family
  if (/replace its `extend` row in rx-types\/[^\s`]+?\.d\.rx with `/.test(m.msg)) return { how: "extend-replace" };   // (re-check 15: the row merged)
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
  for (let t of list) {
    const d = path.join(root, t.id.replace(/[^\w.-]+/g, "_").slice(-120));
    rmSync(d, { recursive: true, force: true }); mkdirSync(d, { recursive: true });
    for (const [from, to] of t.f.copy) { mkdirSync(path.dirname(path.join(d, to)), { recursive: true }); cpSync(from, path.join(d, to)); }
    for (const [rel, text] of t.files ?? []) { mkdirSync(path.dirname(path.join(d, rel)), { recursive: true }); writeFileSync(path.join(d, rel), text); }
    if (t.shape === "untyped") for (const [from, to] of t.f.copy) rmSync(path.join(d, to), { force: true });   // (no declaration of its own: the package has none)
    writeFileSync(path.join(d, "main.rx"), program(t.r, t.f, t.shape, t.s));
    const at = lineOf(t.shape);
    const res = { id: t.id, code: t.code, shape: t.shape, at: t.s?.at ?? "call", ctor: !!t.r.facts.ctor, origin: t.f.origin, steps: [] };
    const first = check(d);
    // (a shape that takes what it is given — a component's callback prop — is accepted at once, by both checkers alike)
    // …and one the row says is called while the library computes (a callback prop that answers a value, `isValidConnection`)
    // is refused, and its printed way through pasted as any other
    if (t.code === null && !first.ds.length && first.agree) { res.result = "accepted-at-once"; if (process.env.CORPUS_KEEP) res.dir = d; else rmSync(d, { recursive: true, force: true }); results.push(res); continue; }
    if (t.code === null) { const h = first.ds.find(x => FAMILY.has(x.code) && x.file === "main.rx" && x.line === at); if (h) { t = { ...t, code: h.code }; res.code = h.code; } }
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
      try { const st = res.st ??= {}; APPLY[ch.how](ch.drop ? { ...m, msg: m.msg.replace(ch.drop, "") } : m, d, st); if (ch.how === "command" && st.declared?.status !== 0) { res.steps.push({ code: m.code, how: "hand" }); APPLY.hand(m, d, st); } }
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
    delete res.st;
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
  // (a component: each function prop kept — read through the props object, as a component reads them)
  if (r.kind === "component") return `${keep}function Made(props) { for (const k of Object.keys(props)) { const v = props[k]; if (typeof v === "function") kept.push(v); } return document.createTextNode("") }\nexport ${r.name === "default" ? "default Made" : `{ Made as ${r.name} }`}\n`;
  const [obj, ...rest] = r.name.split(".");
  // (a `ref` parameter is an accessor the library reads: what it reads is what is kept)
  const ps = r.facts.params ?? [], refs = JSON.stringify(ps.map(p => !!p.ref)), read = `a.forEach((x, i) => take(${refs}[Math.min(i, ${Math.max(0, ps.length - 1)})] && typeof x === "function" ? x() : x))`;
  // (what it answers as its row says: a reader, `ref T`, is a function the program calls to read it)
  const answer = /\)\s*:\s*ref\b/.test(r.text) ? "() => ({ made: true })" : "{ made: true }";
  const made = r.facts.ctor ? `class Made { constructor(...a) { ${read}; this.made = true } }` : `function Made(...a) { ${read}; return ${answer} }`;
  // (a method's row: the object the program imports, with that method)
  const value = rest.length ? `const Obj = { ${rest[0]}: Made }` : `const Obj = Made`;
  return `${keep}${made}\n${value}\nexport ${obj === "default" ? "default Obj" : `{ Obj as ${obj} }`}\n`;
}
async function sampleRun(passed, n) {
  const { Runner } = await import(pathToFileURL(path.join(repo, "bench/harness.mjs")).href);
  // a deterministic sample: every class, then the others in order of their ids, spread over the shapes
  // (a component whose children are a view of what it renders is not shown with none: no stand-in run says anything of it)
  const pick = [...passed.filter(x => x.ctor), ...passed.filter(x => !x.ctor)].filter((x, i, a) => a.findIndex(y => y.id === x.id) === i).filter(x => !(x.shape === "prop" && (x.trial.r.facts.props ?? []).some(p => p.name === "children" && (p.view || p.render))));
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
    if (t.shape === "untyped") { /* the package is the trial's own */ }
    else if (!t.f.spec.startsWith(".")) {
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
    const clean = g => !g.error && !g.problems?.length;
    const ran = /^io:|^inst$|^snap$|^path$|^untyped$/.test(x.shape) ? got.every(g => clean(g) && /^made /.test(g.before)) : x.shape === "effect" ? got.every(g => clean(g) && g.after === "shut") : got.every(g => clean(g) && g.after === "1");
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
const met = results.filter(r => r.result !== "not-met" && r.result !== "accepted-at-once"), failed = results.filter(r => r.result === "fail"), atOnce = results.filter(r => r.result === "accepted-at-once");
const steps = met.reduce((n, r) => n + r.steps.length, 0), stepFails = failed.filter(r => r.fail.why !== "not-accepted" && r.fail.why !== "checkers-disagree" && r.fail.why !== "does-not-compile" && r.fail.why !== "class-not-constructed").length;
const by = (xs, k) => Object.entries(xs.reduce((m, x) => (m[k(x)] = (m[k(x)] ?? 0) + 1, m), {})).sort((a, b) => b[1] - a[1]);
console.log(`corpus: ${new Set(all.map(t => `${t.f.spec}#${t.r.name}`)).size} rows (${files().length} declaration files), ${all.length} trials, ${met.length} met their refusal (${results.length - met.length} not: the row's words already answer, or another refusal comes first); ${steps} suggestions pasted; ${met.filter(r => r.result === "pass").length} trials accepted, ${failed.length} failed (${stepFails} at a suggestion), ${((Date.now() - t0) / 1000).toFixed(0)} s, tools ${path.relative(path.dirname(repo), TOOLS) || TOOLS}`);
console.log(`  by code: ${by(met, r => r.code).map(([k, n]) => `${k} ${n} (failed ${failed.filter(r => r.code === k).length})`).join("; ")}`);
console.log(`  codes met: ${new Set(met.map(r => r.code)).size} (${[...new Set(met.map(r => r.code))].sort().join(", ")}); by shape: ${by(results.filter(r => r.result !== "not-met"), r => r.shape.replace(/^io:fn.*/, "io:fn").replace(/^io:.*/, "io")).map(([k, n]) => `${k} ${n}`).join("; ")}; taken at once (a component's callback prop): ${atOnce.length} (refused: ${results.filter(r => r.shape === "prop" && r.result === "fail").length})`);
console.log(`  failures by why: ${by(failed, r => `${r.fail.why}${r.fail.how ? `/${r.fail.how}` : ""}`).map(([k, n]) => `${k} ${n}`).join("; ") || "none"}`);
console.log(`  not met: ${by(results.filter(r => r.result === "not-met"), r => `${r.code}: ${r.why.split(",").slice(0, 2).join(",")}`).slice(0, 8).map(([k, n]) => `${k} ${n}`).join("; ")}`);
let runs = [];
if (!flag("--no-run")) {
  const byId = new Map(all.map(t => [t.id, t]));
  runs = await sampleRun([...met, ...atOnce].filter(r => (r.result === "pass" || r.result === "accepted-at-once") && r.dir).map(r => ({ ...r, trial: byId.get(r.id) })), Number(opt("--sample", 64)));
  console.log(`  run in Chromium (a sample over a stand-in package, both builds): ${runs.filter(x => x.ran).length} of ${runs.length} mounted and ran their callbacks`);
  for (const x of runs.filter(x => !x.ran)) console.log(`    ✗ ${x.id}: ${JSON.stringify(x.got).slice(0, 400)}`);
  if (flag("--list-sample")) for (const x of runs) console.log(`    ${x.ran ? "✓" : "✗"} ${x.id}: ${x.got.map(g => g.after ?? g.error).join(" / ")}`);
}
rmSync(tmp, { recursive: true, force: true });
for (const r of failed.slice(0, Number(opt("--show", 12)))) console.log(`  ✗ ${r.id}: ${r.fail.why}${r.fail.how ? ` (${r.fail.how})` : ""} — ${(r.fail.err ?? r.fail.said ?? r.fail.left?.join(" | ") ?? r.fail.msg ?? "").slice(0, 300)}`);
const summary = { trials: all.length, met: met.length, suggestions: steps, accepted: met.filter(r => r.result === "pass").length, atOnce: atOnce.length, failed: failed.length, ran: runs.length ? `${runs.filter(x => x.ran).length}/${runs.length}` : undefined, failures: Object.fromEntries(failed.map(r => [r.id, `${r.fail.why}${r.fail.how ? `/${r.fail.how}` : ""}`])) };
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
