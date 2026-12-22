// The misuse benchmark's harness (bench/misuse/README.md): an isolated workspace, an app staged per declaration mode,
// the crate's diagnostics and TypeScript's errors measured as deltas from the app's valid control, and a Chromium
// driver for runtime evidence. Nothing here writes outside bench/misuse/.out (or $MISUSE_OUT).
import { cpSync, existsSync, mkdirSync, readFileSync, readdirSync, rmSync, symlinkSync, writeFileSync, copyFileSync, chmodSync, lstatSync } from "node:fs";
import { execFileSync, spawnSync } from "node:child_process";
import { createServer } from "node:http";
import { createRequire, registerHooks } from "node:module";
import { createHash } from "node:crypto";
import { fileURLToPath, pathToFileURL } from "node:url";
import path from "node:path";

export const here = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");
export const repo = path.resolve(here, "../..");
export const out = process.env.MISUSE_OUT || path.join(here, ".out");
export const ws = path.join(out, "ws");
const lsDir = path.join(repo, "tooling/rx-language-server");

// ---- the compiler snapshot: every check of a run uses one binary, recorded by hash ----
export const sha = f => createHash("sha256").update(readFileSync(f)).digest("hex");
/** A copy of the crate's CLI under .out, named by its hash ($RXC wins), so a rebuild in the shared tree mid-run does not
 *  change the checker between cases. */
export function rxcSnapshot() {
  if (process.env.RXC) return { path: process.env.RXC, sha256: sha(process.env.RXC), from: "$RXC" };
  const src = path.join(repo, "compiler/target/release/rxc");
  const h = sha(src); const dst = path.join(out, `rxc-${h.slice(0, 12)}`);
  if (!existsSync(dst)) { mkdirSync(out, { recursive: true }); copyFileSync(src, dst); chmodSync(dst, 0o755); }
  return { path: dst, sha256: h, from: src };
}
export let rxc = process.env.RXC || null;
export function useRxc(p) { rxc = p; process.env.RXC = p; }

// ---- the workspace: bench/misuse/package.json installed once, with this repository's packages as an app has them ----
export function workspace() {
  const pkg = readFileSync(path.join(here, "package.json"), "utf8");
  mkdirSync(ws, { recursive: true });
  const at = path.join(ws, "package.json");
  if (!existsSync(path.join(ws, "node_modules/solid-js")) || !existsSync(at) || readFileSync(at, "utf8") !== pkg) {
    writeFileSync(at, pkg);
    execFileSync("npm", ["install", "--no-audit", "--no-fund", "--silent", "--legacy-peer-deps"], { cwd: ws, stdio: "inherit" });
  }
  const nm = path.join(ws, "node_modules");
  const rx = path.join(nm, "@reactivescript"); rmSync(rx, { recursive: true, force: true }); mkdirSync(path.join(rx, "runtime"), { recursive: true });
  symlinkSync(path.join(repo, "compiler"), path.join(rx, "compiler"));
  symlinkSync(lsDir, path.join(rx, "language-server"));
  for (const f of ["package.json", "dist", "rx-lib.d.ts"]) cpSync(path.join(repo, "runtime", f), path.join(rx, "runtime", f), { recursive: true });
  rmSync(path.join(nm, ".rx-types"), { recursive: true, force: true });   // drafts live per staged app, never shared
}

/** A node_modules of the app's own: a link per installed package, so MO-8l drafts (`node_modules/.rx-types`) are this
 *  app's and this mode's alone, and resolution is the workspace's. */
export function ownModules(dir, from = path.join(ws, "node_modules")) {
  const nm = path.join(dir, "node_modules"); mkdirSync(nm, { recursive: true });
  for (const e of readdirSync(from)) { if (e === ".rx-types" || e === ".package-lock.json") continue; symlinkSync(path.join(from, e), path.join(nm, e)); }
  return nm;
}

const TSCONFIG = { compilerOptions: { jsx: "preserve", jsxImportSource: "@solidjs/web", strict: true, noImplicitAny: true, target: "ES2022", module: "ESNext", moduleResolution: "Bundler", allowImportingTsExtensions: true, noEmit: true, skipLibCheck: true, lib: ["ES2023", "DOM", "DOM.Iterable"], types: [] }, include: ["**/*.rx", "**/*.d.ts"], exclude: ["node_modules", "dist", ".build"] };

/** Every file under `dir` (no node_modules, no dot folders) whose name passes `keep`. */
export function files(dir, keep) {
  const res = [];
  const walk = d => { for (const e of readdirSync(d, { withFileTypes: true })) { if (e.name === "node_modules" || e.name.startsWith(".")) continue; const p = path.join(d, e.name); if (e.isDirectory()) walk(p); else if (keep(e.name, p)) res.push(p); } };
  walk(dir); return res.sort();
}
const JS_EXT = [".js", ".mjs", ".jsx", ".ts", ".tsx"];
/** The `.d.rx` files of a staged app that declare JavaScript: under `rx-types/` (a package, MO-8k) or beside a JS module
 *  (the app's own JS, MO-8a). A `.d.rx` of an RX package's build is a native signature and is not one of them. */
export function jsDeclarations(dir) {
  return files(dir, n => n.endsWith(".d.rx")).map(p => {
    const rel = path.relative(dir, p).split(path.sep); const at = rel.lastIndexOf("rx-types");
    if (at >= 0) return { file: p, kind: "package", spec: rel.slice(at + 1).join("/").replace(/\.d\.rx$/, "") };
    const stem = p.replace(/\.d\.rx$/, ""); const js = JS_EXT.find(x => existsSync(stem + x));
    return js ? { file: p, kind: "local", spec: "./" + path.basename(stem) + js, from: path.dirname(p) } : null;
  }).filter(Boolean);
}

/** Generated mode: every hand-written declaration of JavaScript is removed and replaced by what the tooling drafts with
 *  no person involved: MO-8l's generated draft (`ensureDeclarations`, types only, the package not run) for a package,
 *  and the same drafting function for the app's own JS module (beside it, as `rx-declare ./x.js` would write it). */
export function generate(dir, entries) {
  const removed = jsDeclarations(dir);
  for (const d of removed) rmSync(d.file);
  for (const d of removed) if (d.kind === "package") rmSync(path.join(dir, "rx-types"), { recursive: true, force: true });
  const r = spawnSync(process.execPath, [path.join(here, "lib/generate.cjs"), dir, JSON.stringify(entries), JSON.stringify(removed.filter(d => d.kind === "local"))], { encoding: "utf8", env: { ...process.env, RXC: rxc }, maxBuffer: 1 << 26 });
  let res; try { res = JSON.parse(r.stdout); } catch { res = { error: (r.stderr || r.stdout).slice(0, 2000) }; }
  return { removed: removed.map(d => ({ kind: d.kind, spec: d.spec, file: path.relative(dir, d.file) })), ...res };
}

/** Drafted modes, after a case's edits: the drafting tools run again over the edited program (lib/generate.cjs
 *  `redraft`), so a case that imports a name the control's drafts do not cover is judged against drafts that cover it, as
 *  a developer's build (packages) or the command NOT_EXPORTED names (`rx-declare`, the app's own JS) would give them.
 *  Until 2026-12-14 the drafts were made once, over the control, and such a case was "caught" by NOT_EXPORTED on its
 *  new import: a refusal any legitimate new import gets (q35, q37, q38, f15, p25). Returns what was redone and `undo()`,
 *  which puts the control's drafts back (and removes a draft the redraft added). */
export function redraft(dir, entries, locals) {
  const home = path.join(dir, "node_modules/.rx-types");
  const saved = new Map();
  const keep = p => saved.set(p, readFileSync(p, "utf8"));
  if (existsSync(home)) for (const p of files(home, n => n.endsWith(".d.rx"))) keep(p);
  for (const l of locals) if (existsSync(l.file)) keep(l.file);
  const r = spawnSync(process.execPath, [path.join(here, "lib/generate.cjs"), dir, JSON.stringify(entries), JSON.stringify(locals), "redraft"], { encoding: "utf8", env: { ...process.env, RXC: rxc }, maxBuffer: 1 << 26 });
  let res; try { res = JSON.parse(r.stdout); } catch { res = { error: (r.stderr || r.stdout).slice(0, 2000), packages: [], locals: [] }; }
  const changed = [...(res.packages ?? []).filter(p => p.status === "written").map(p => ({ kind: "package", spec: p.spec, file: p.file, covers: p.covers })),
    ...(res.locals ?? []).filter(l => l.status === "redrafted").map(l => ({ kind: "local", spec: l.spec, file: l.file }))];
  const failed = [...(res.packages ?? []), ...(res.locals ?? [])].filter(x => x.status === "failed" && !/missing ReactiveScript export|no ReactiveScript export/.test(x.reason ?? ""));
  return {
    changed, error: res.error ?? (failed.length ? failed.map(x => `${x.spec}: ${x.reason}`).join("; ").slice(0, 600) : null),
    undo() {
      for (const [p, text] of saved) writeFileSync(p, text);
      if (existsSync(home)) for (const p of files(home, n => n.endsWith(".d.rx"))) if (!saved.has(p)) rmSync(p);
    },
  };
}

/** An app staged for one mode: `apps/<id>/src` copied to .out/stage/<mode>/<id>, a node_modules of its own, a tsconfig,
 *  and in generated mode the drafts in place of the reviewed declarations. */
export function stage(app, mode, { suffix = "" } = {}) {
  const dir = path.join(out, "stage", mode, app.id + suffix);
  rmSync(dir, { recursive: true, force: true }); mkdirSync(dir, { recursive: true });
  cpSync(path.join(here, "apps", app.id, "src"), dir, { recursive: true });
  if (app.stage) app.stage(dir, mode); else ownModules(dir);
  if (!existsSync(path.join(dir, "tsconfig.json"))) writeFileSync(path.join(dir, "tsconfig.json"), JSON.stringify(TSCONFIG, null, 2));
  let gen = null;
  // permissive: generated mode's drafts, with the project's explicit choice to accept refusals that rest only on a
  // draft's undecided default as advice (MO-8l, `"reactivescript": { "drafts": "advice" }`), written before anything is
  // drafted or built so the tracker's packages build under it too
  if (mode === "permissive") permissive(dir);
  if (DRAFTED.has(mode)) gen = app.generate ? app.generate(dir) : generate(dir, app.entries.map(e => path.join(dir, e)));
  return { dir, gen };
}
/** The declaration modes that replace the reviewed declarations of JavaScript by drafts. */
export const DRAFTED = new Set(["generated", "permissive"]);
/** The stage's own package.json says `"reactivescript": { "drafts": "advice" }` (merged into one the app has). */
export function permissive(dir) {
  const f = path.join(dir, "package.json");
  let pkg = {}; try { pkg = JSON.parse(readFileSync(f, "utf8")); } catch {}
  pkg.reactivescript = { ...(pkg.reactivescript ?? {}), drafts: "advice" };
  writeFileSync(f, JSON.stringify(pkg, null, 2) + "\n");
}

// ---- the crate's diagnostics ----
const norm = s => String(s ?? "").replace(/\d+/g, "#").replace(/\s+/g, " ").trim();
/** `rxc check --json` over an entry: `[{ code, file, line, msg }]` (file relative to the stage). */
export function check(dir, entry, { spa = false } = {}) {
  const t0 = Date.now();
  const r = spawnSync(rxc, ["check", "--json", ...(spa ? ["--spa"] : []), path.join(dir, entry)], { encoding: "utf8", maxBuffer: 1 << 27, cwd: dir });
  let ds, advice = [];
  try { const o = JSON.parse(r.stdout); ds = o.diagnostics ?? []; advice = o.advice ?? []; }
  catch { ds = [{ code: "CRASH", line: 0, file: entry, msg: (r.stderr || r.stdout || `exit ${r.status}`).slice(0, 600) }]; }
  const map = d => ({ code: d.code, rule: d.rule, file: d.file ? path.relative(dir, d.file) : entry, line: d.line ?? 0, msg: String(d.msg ?? d.message ?? "") });
  return { diags: ds.map(map), advice: advice.map(map), ms: Date.now() - t0 };
}

// ---- TypeScript, through rx-tsc (the .rx projection with the libraries' own types) ----
/** rx-tsc over the stage: TypeScript's own errors only (`file(line,col): error TSnnnn: msg`), the crate's rows dropped
 *  (they are measured by `check`). */
export function typescript(dir, { strict = false } = {}) {
  const t0 = Date.now();
  const r = spawnSync(process.execPath, [path.join(lsDir, "bin/tsc.js"), "--noEmit", "--pretty", "false", "-p", "tsconfig.json", ...(strict ? ["--rx-strict"] : [])], { cwd: dir, encoding: "utf8", env: { ...process.env, RXC: rxc }, maxBuffer: 1 << 27, timeout: 300000 });
  const text = String(r.stdout ?? "") + String(r.stderr ?? "");
  const errs = [], rx = [];
  let last = null;
  for (const l of text.split("\n")) {
    const m = /^(.+?)\((\d+),(\d+)\): error (TS\d+): (.*)$/.exec(l);
    const x = /^(.+?):(\d+):(\d+) - error ([A-Z_]+): (.*)$/.exec(l);
    if (m) { last = { code: m[4], file: path.relative(dir, path.resolve(dir, m[1])), line: +m[2], msg: m[5] }; errs.push(last); }
    else if (x) { last = { code: x[4], file: path.relative(dir, path.resolve(dir, x[1])), line: +x[2], msg: x[5] }; rx.push(last); }
    else if (last && /^\s+\S/.test(l)) last.msg += " " + l.trim();
    else last = null;
  }
  // an error whose message carries an RX code (`reason: "MISSING_AWAIT: …"`) is a rule of RX's encoded in the projection's
  // types, not TypeScript checking the libraries' types: counted apart
  const projected = errs.filter(e => /reason: "[A-Z][A-Z_]+:/.test(e.msg));
  return { errors: errs.filter(e => !projected.includes(e)), projected, rx, status: r.status, ms: Date.now() - t0, raw: errs.length || rx.length || r.status === 0 ? undefined : text.slice(0, 1500) };
}

// ---- edits ----
/** Applies a case's edits (`[[file, from, to], …]`, each `from` exactly once in its file) and answers the undo and the
 *  line ranges the edits wrote, in the mutated files. */
export function applyEdits(dir, edits) {
  const undo = [], ranges = [], changes = [];
  try {
    for (const [file, from, to] of edits) {
      const f = path.join(dir, file); const was = readFileSync(f, "utf8");
      const at = was.indexOf(from);
      if (at < 0) throw new Error(`edit does not apply: ${JSON.stringify(from.slice(0, 120))} is not in ${file}`);
      if (was.indexOf(from, at + 1) >= 0) throw new Error(`edit is ambiguous: ${JSON.stringify(from.slice(0, 120))} occurs more than once in ${file}`);
      writeFileSync(f, was.slice(0, at) + to + was.slice(at + from.length));
      undo.unshift(() => writeFileSync(f, was));
      const first = was.slice(0, at).split("\n").length;
      const end = first + from.split("\n").length - 1;
      const shift = to.split("\n").length - from.split("\n").length;
      // A whole-line insertion leaves the line following it intact. Carry
      // earlier ranges through later edits, including edits above them.
      const after = end + (from.endsWith("\n") && (to === "" || to.endsWith("\n")) ? 0 : 1);
      changes.push({ file, first, after, shift });
      for (const r of ranges) if (r.file === file) {
        if (r.first >= after) r.first += shift;
        if (r.last >= after) r.last += shift;
      }
      ranges.push({ file, first, last: first + to.split("\n").length - 1 });
    }
  } catch (e) { for (const u of undo) u(); throw e; }
  const mapLine = ({ file, line }) => {
    for (const c of changes) if (file === c.file && line >= c.first) {
      if (line < c.after) return undefined;
      line += c.shift;
    }
    return line;
  };
  return { undo: () => { for (const u of undo) u(); }, ranges, mapLine };
}

/** What is new in `now` compared with `was` (a multiset by code, file and message with numbers masked: line shifts from
 *  an edit do not make an old diagnostic new). */
export function delta(was, now, mapLine = d => d.line) {
  const key = d => `${d.code}|${d.file}|${norm(d.msg)}`;
  // Reserve unchanged occurrences first. A duplicate inserted earlier in
  // the file must not consume the baseline occurrence on a later line.
  const remaining = new Map(), locations = new Map();
  for (const d of was) {
    const k = key(d), line = mapLine(d);
    remaining.set(k, (remaining.get(k) ?? 0) + 1);
    if (line !== undefined) {
      const loc = `${k}|${line}`;
      locations.set(loc, (locations.get(loc) ?? 0) + 1);
    }
  }
  const consume = (counts, k) => {
    const n = counts.get(k) ?? 0;
    if (n) counts.set(k, n - 1);
    return n > 0;
  };
  const unmatched = now.filter(d => !consume(locations, `${key(d)}|${d.line}`) || !consume(remaining, key(d)));
  const fresh = unmatched.filter(d => !consume(remaining, key(d)));
  const gone = [...remaining].filter(([, n]) => n).map(([k]) => k);
  return { fresh, gone };
}
/** Whether a diagnostic is on a line the edit wrote (one line of slack either side, for a statement the checker places
 *  at its start). */
export const onEdit = (d, ranges) => ranges.some(r => r.file === d.file && d.line >= r.first - 1 && d.line <= r.last + 1);

// ---- compiling and running (adapted from bench/harness.mjs) ----
let seq = 0;
// the server render's packages are loaded fresh for each compile: Node caches an ES module by URL for the life of the
// process, so a case that rebuilds one of the tracker's packages would be rendered on the server with the build the first
// render loaded while the browser gets the fresh one (a hydration mismatch the mistake did not cause). Every module under
// a stage's `packages/<name>/` (outside node_modules) is resolved with the last server compile's number as a query;
// modules elsewhere (solid-js, the runtime, the ports) keep one instance.
let ssrVersion = 0, ssrHooked = false;
const stagePackage = /\/stage\/.+\/packages\/[^/]+\//;
function freshPackages(n) {
  ssrVersion = n;
  if (ssrHooked) return;
  ssrHooked = true;
  registerHooks({ resolve(specifier, context, next) {
    const r = next(specifier, context);
    if (r.url.startsWith("file:") && stagePackage.test(r.url) && !r.url.includes("/node_modules/")) return { ...r, url: `${r.url.split("?")[0]}?v=${ssrVersion}` };
    return r;
  } });
}
export function compile(entry, target, spa) {
  const r = spawnSync(rxc, ["app", entry, "--target", target, ...(spa ? ["--spa"] : [])], { encoding: "utf8", maxBuffer: 1 << 27 });
  let o; try { o = JSON.parse(r.stdout); } catch { return { error: (r.stderr || r.stdout || "").slice(0, 600) }; }
  if (!o.modules) return o;
  const n = ++seq; const name = p => `${p}.${n}.${target}.mjs`;
  if (target === "ssr") freshPackages(n);
  // the program's own JS is imported with the compile's number for the server render: Node caches a module by URL, and
  // a case that edits app JS (history.js) must not be served the copy an earlier case's render loaded
  const own = code => target === "ssr" ? code.replace(/from "(\.{1,2}\/[^"?]+\.m?js)"/g, (_, s) => `from "${s}?v=${n}"`) : code;
  for (const [p, m] of Object.entries(o.modules)) writeFileSync(name(p), own(m.code.replace(/from "(\.{1,2}\/[^"]+\.rx)"/g, (_, s) => `from "${s}.${n}.${target}.mjs"`)));
  return { file: name(o.entry ?? entry), css: o.css };
}
const esbuild = () => createRequire(path.join(ws, "package.json"))("esbuild");
const pw = () => createRequire(path.join(ws, "package.json"))("playwright");
let sharedBrowser = null;
/** The browser engine the runs use: RX_BROWSER=chromium (the default), firefox or webkit — Playwright's builds of each
 *  (WebKit is Playwright's WebKit, not Safari). Their binaries come from Playwright's cache, or PLAYWRIGHT_BROWSERS_PATH. */
export const engine = process.env.RX_BROWSER ?? "chromium";
if (!["chromium", "firefox", "webkit"].includes(engine)) throw Error(`RX_BROWSER=${engine}: chromium, firefox or webkit`);
export async function browser() { return (sharedBrowser ??= await pw()[engine].launch()); }
export async function closeBrowser() { await sharedBrowser?.close(); sharedBrowser = null; }

/** What an app's `drive` runs the compiled program with: `check(name, ok, got)` records a behaviour check; `problems`
 *  collects console errors and warnings, page errors and server errors. */
export class Runner {
  constructor(dir, entry, spa, mode = "development") { this.mode = mode; this.dir = dir; this.entry = path.join(dir, entry); this.spa = spa; this.checks = []; this.servers = []; this.problems = []; this.pages = []; this.notes = []; this.routes = {}; }
  check(name, ok, got) { this.misses = ok ? 0 : (this.misses ?? 0) + 1; this.checks.push({ name, ok: !!ok, got: ok ? undefined : typeof got === "string" ? got.slice(0, 400) : JSON.stringify(got)?.slice(0, 400) }); return !!ok; }
  async ssr(url = "/", { wait = 3000 } = {}) {
    const built = this.server ??= compile(this.entry, "ssr", this.spa);
    if (!built.file) return { html: "", text: "", error: new Error("not compiled: " + JSON.stringify(built).slice(0, 400)) };
    const rt = await import(pathToFileURL(path.join(this.dir, "node_modules/@reactivescript/runtime/dist/server.js")).href);
    let html = "", error = null;
    const caught = e => { error ??= e; };
    process.on("uncaughtException", caught); process.on("unhandledRejection", caught);
    try {
      const main = (await import(pathToFileURL(built.file).href)).default;
      const app = rt.createApp({ request: new Request("http://localhost" + url) });
      await new Promise((res, rej) => { try { app.stream(main(app), { write: c => { html += c; }, end: res }); } catch (e) { rej(e); } setTimeout(res, wait); });
      await new Promise(r => setTimeout(r, 20));
    } catch (e) { error ??= e; }
    process.off("uncaughtException", caught); process.off("unhandledRejection", caught);
    return { html, text: html.replace(/<script[\s\S]*?<\/script>/g, "").replace(/<!--.*?-->/g, "").replace(/<[^>]*>/g, " ").replace(/\s+/g, " ").trim(), error };
  }
  client(hydrate, exposeDispose = false) {
    const built = compile(this.entry, "dom", this.spa);
    if (!built.file) throw new Error("not compiled: " + JSON.stringify(built).slice(0, 400));
    const entry = built.file + ".entry.mjs";
    writeFileSync(entry, `import main from ${JSON.stringify("./" + path.basename(built.file))};\nimport { createApp } from "@reactivescript/runtime";\nconst app = createApp({ root: document.getElementById("app") });\ntry { ${exposeDispose ? "window.__dispose = " : ""}app.mount(main(app)${hydrate ? ", true" : ""}); } catch (e) { console.error("mount threw: " + (e && e.message)); }\nwindow.__mounted = true;\n`);
    const r = esbuild().buildSync({ entryPoints: [entry], bundle: true, write: false, format: "esm", platform: "browser", conditions: ["browser", this.mode], logLevel: "silent", tsconfigRaw: "{}", absWorkingDir: this.dir, loader: { ".css": "empty" }, define: { "process.env.NODE_ENV": JSON.stringify(this.mode) } });
    return r.outputFiles[0].text;
  }
  /** Serves the program; `ssr` renders each URL on the server and hydrates it. `api(req, res)` answers /api/… */
  async serve({ ssr = false, api, exposeDispose = false } = {}) {
    const client = this.client(ssr, exposeDispose);
    let render = null;
    if (ssr) {
      const built = this.server ??= compile(this.entry, "ssr", this.spa);
      if (!built.file) throw new Error("not compiled: " + JSON.stringify(built).slice(0, 400));
      const rt = await import(pathToFileURL(path.join(this.dir, "node_modules/@reactivescript/runtime/dist/server.js")).href);
      const main = (await import(pathToFileURL(built.file).href)).default;
      render = (url, res) => {
        res.write(`<!doctype html><html><head><meta charset="utf-8">${rt.generateHydrationScript()}</head><body><div id="app">`);
        const app = rt.createApp({ request: new Request("http://localhost" + url) });
        let first = true;
        app.stream(main(app), { write: s => { res.write(s); if (first) { first = false; res.write(`</div><script type="module" src="/client.js"></script>`); } }, end: () => res.end("</body></html>") });
      };
    }
    const server = createServer((rq, res) => {
      if (rq.url === "/client.js") { res.writeHead(200, { "content-type": "text/javascript" }); return res.end(client); }
      if (rq.url === "/favicon.ico") { res.writeHead(404); return res.end(); }
      if (api && rq.url.startsWith("/api/")) return api(rq, res);
      res.writeHead(200, { "content-type": "text/html" });
      if (render) { try { render(rq.url, res); } catch (e) { this.problems.push({ type: "server", text: "server: " + e.message }); res.end(); } return; }
      res.end(`<!doctype html><html><head><meta charset="utf-8"></head><body><div id="app"></div><script type="module" src="/client.js"></script></body></html>`);
    });
    await new Promise(r => server.listen(0, "127.0.0.1", r));
    this.servers.push(server);
    return `http://127.0.0.1:${server.address().port}`;
  }
  async page() {
    const b = await browser();
    const ctx = await b.newContext();
    const page = await ctx.newPage();
    this.pages.push(ctx);
    page.setDefaultTimeout(4000);
    page.on("console", m => { if (["error", "warning"].includes(m.type())) this.problems.push({ type: m.type(), text: m.text().slice(0, 300) }); });
    page.on("pageerror", e => this.problems.push({ type: "pageerror", text: String(e).slice(0, 300) }));
    return page;
  }
  async open(base, url = "/") {
    const page = await this.page();
    await page.goto(base + url);
    await page.waitForFunction(() => window.__mounted, null, { timeout: 10000 }).catch(() => this.problems.push({ type: "error", text: "the client never mounted" }));
    return page;
  }
  async text(page, sel = "#app") { return ((await page.textContent(sel, { timeout: 2000 }).catch(() => "")) ?? "").replace(/\s+/g, " ").trim(); }
  // after three failed checks in a row the page is broken: later waits look once (the run's outcome is already known)
  async until(ok, tries = 60) { if ((this.misses ?? 0) >= 3) tries = 2; for (let i = 0; i < tries; i++) { try { if (await ok()) return true; } catch { /* not yet */ } await new Promise(r => setTimeout(r, 50)); } return false; }
  async close() { for (const c of this.pages) await c.close().catch(() => {}); for (const s of this.servers) s.close(); }
}
