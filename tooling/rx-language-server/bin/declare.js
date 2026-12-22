#!/usr/bin/env node
// `rx-declare <module> [--out file.d.rx] [--all] [--app file.rx|dir]… [--no-overlay] [--no-evidence] [--run] [--dom]
// [--context name] [--stats] [--legacy]`: a draft `.d.rx` for a JS module, from its TypeScript types (src/declare.js).
//   - scope: the names the project's `.rx` files import from the module (src/usage.js; `--app` names the entries or
//     folders to read instead of every `.rx` under the current directory), the types and contexts those rows need, and a
//     compound object's parts. `--all`, no importer, or an import clause the scanner cannot read: every export.
//   - rows keep TypeScript's own signatures (overlays, `...`); `--no-overlay` writes full signatures.
//   - evidence: what reading the package's installed code shows (src/evidence.js; nothing is run): a row takes only what
//     makes it stricter, the rest is written beside the decision it bears on. `--no-evidence` skips it.
//   - `--run` then runs the module (src/declare-run.js; it executes the package's code, so only when asked) and confirms
//     or contradicts the evidence where running can. Run it with `node --conditions=browser`, so Solid is its client build.
//   - `--legacy`: the format before drafts were scoped (the whole module, full signatures unless `--overlay`), byte for
//     byte, for tooling that compares drafts across versions.
// The module is resolved from the current directory, as an import there would be (`@tanstack/solid-query`, `./lib.js`).
const fs = require("node:fs");
const path = require("node:path");
const { declare, draftStats } = require("../src/declare.js");
const { runRows } = require("../src/declare-run.js");
const { usageBySpec, projectRx, scopeOf, canonical } = require("../src/usage.js");
const args = process.argv.slice(2);
const valued = new Set(["--out", "--context", "--app"]);
const spec = args.find((a, i) => !a.startsWith("--") && !valued.has(args[i - 1]));
const value = flag => { const i = args.indexOf(flag); return i >= 0 ? args[i + 1] : undefined; };
const values = flag => args.flatMap((a, i) => a === flag && args[i + 1] ? [args[i + 1]] : []);
const has = flag => args.includes(flag);
if (!spec) { process.stderr.write("usage: rx-declare <module> [--out file.d.rx] [--all] [--app file.rx|dir]… [--no-overlay] [--no-evidence] [--run] [--dom] [--context name] [--stats] [--legacy]\n"); process.exit(2); }
const note = n => process.stderr.write(`rx-declare: ${n}\n`);
(async () => {
  if (has("--dom")) {   // a browser's globals (happy-dom, from the project), so hooks that need a page run here
    let reg;
    try { reg = require(require.resolve("@happy-dom/global-registrator", { paths: [process.cwd(), __dirname] })); }
    catch { process.stderr.write("rx-declare --dom: install @happy-dom/global-registrator in the project\n"); process.exit(2); }
    reg.GlobalRegistrator.register({ url: "http://localhost/" });
  }
  const ts = require("../src/native.js").backend();
/** The bare specifiers a module file is exported as by the package that holds it (its `exports` subpaths, or `main`). */
function exportedAs(file) {
  const stem = f => f.replace(/\.(?:d\.)?[cm]?[jt]sx?$/, "");
  for (let dir = path.dirname(file); ; dir = path.dirname(dir)) {
    const pj = path.join(dir, "package.json");
    if (fs.existsSync(pj)) {
      let pkg; try { pkg = JSON.parse(fs.readFileSync(pj, "utf8")); } catch { return []; }
      if (!pkg.name) return [];
      const leaves = x => typeof x === "string" ? [x] : x && typeof x === "object" ? Object.values(x).flatMap(leaves) : [];
      const ex = pkg.exports;
      const map = typeof ex === "string" || Array.isArray(ex) ? { ".": ex } : ex && typeof ex === "object" && Object.keys(ex).some(k => k.startsWith(".")) ? ex : ex ? { ".": ex } : pkg.main ? { ".": pkg.main } : {};
      // the leaf itself, or (a package built from its sources: `./src/api.js` → `./dist/browser/api.js`) a leaf of the same
      // name: a wider scope only drafts more rows, each still undecided
      const exact = Object.entries(map).filter(([sub, t]) => !sub.includes("*") && leaves(t).some(l => stem(path.resolve(dir, l)) === stem(file)));
      const named = exact.length ? exact : Object.entries(map).filter(([sub, t]) => !sub.includes("*") && leaves(t).some(l => path.basename(stem(l)) === path.basename(stem(file))));
      return named.map(([sub]) => pkg.name + sub.slice(1));
    }
    if (path.basename(dir) === "node_modules" || path.dirname(dir) === dir) return [];
  }
}
/** Usage records of one module under several specifiers, as one. */
function merged(us) {
  if (!us.length) return undefined;
  const m = { names: new Map(), unknown: [], sites: [] };
  for (const u of us) {
    m.unknown.push(...u.unknown);
    for (const site of u.sites) if (!m.sites.includes(site)) m.sites.push(site);
    for (const [n, x] of u.names) { const was = m.names.get(n); if (was) { was.type = was.type && x.type; was.sites.push(...x.sites); } else m.names.set(n, { type: x.type, sites: [...x.sites] }); }
  }
  return m;
}
  const cwd = process.cwd();
  const legacy = has("--legacy");
  let text;
  if (legacy) text = declare(ts, spec, cwd, {}, { legacy: true, overlay: has("--overlay") });
  else {
    let only = null;
    if (!has("--all")) {
      const roots = values("--app").flatMap(p => { const a = canonical(path.resolve(cwd, p)); return fs.statSync(a, { throwIfNoEntry: false })?.isDirectory() ? projectRx(a) : [a]; });
      const scanned = roots.length ? roots : projectRx(cwd);
      // (2026-12-15) one module, one key: `--app` named through a link (macOS /var is /private/var) keys its imports as the
      // module named from the working folder does, or the scope loses the names those imports read
      const key = spec.startsWith(".") ? canonical(path.resolve(cwd, spec)) : spec;
      // (2026-12-14, after review) a module of a package that exports it (`"exports": { "./api": "./src/api.js" }`) is
      // imported by other packages as `@scope/pkg/api`: those imports are this module's too
      const by = usageBySpec(scanned);
      const usage = merged([key, ...(spec.startsWith(".") ? exportedAs(key) : [])].map(k => by.get(k)).filter(Boolean));
      if (!usage) note(`no .rx file ${roots.length ? "named by --app" : "under " + cwd} imports ${spec}: drafting every export (--app names the entries)`);
      else if (usage.unknown.length) note(`drafting every export: ${usage.unknown[0]}`);
      only = scopeOf(usage);
    }
    let evidence = null;
    if (!has("--no-evidence")) {
      try { evidence = require("../src/evidence.js").analyze(spec, cwd, ts); for (const n of evidence.notes ?? []) note(n); }
      catch (e) { note(`no evidence: ${String(e.message ?? e).split("\n")[0].slice(0, 120)}`); }
    }
    text = declare(ts, spec, cwd, {}, { overlay: !has("--no-overlay"), only, evidence });
  }
  // RFC 26: running the package is the user's choice: it executes third-party code
  let ran = null;
  if (has("--run")) {
    const arity = (() => { try { return require("../src/declare.js").arities(ts, spec, cwd); } catch { return undefined; } })();
    ran = await runRows(text, spec, cwd, { ...(value("--context") ? { context: value("--context") } : {}), arity });
    text = ran.draft;
    for (const n of ran.notes) note(n);
  }
  // MO-8l (2026-12-14, after review): a draft says it is one, as MO-8l's own do, so every tool reads it alike: its
  // undecided words are refused as a person's would be (naming the draft), strict declarations refuse its rows until a
  // person decides them and removes this line, and only a project that chose `drafts: "advice"` accepts them as advice.
  // The line grants nothing: it never loosens a check unless the project chose that, in writing.
  if (!legacy) text = `//@ generated ${spec} (rx-declare): drafted from ${spec}'s TypeScript types${has("--no-evidence") ? "" : " and code"}${ran ? ", run" : ""}. Not reviewed: decide each TODO, then remove this line (MO-8l)\n` + text;
  if (has("--stats")) process.stderr.write(JSON.stringify({ spec, ...draftStats(text), ...(ran?.checked ? { run: ran.checked } : {}) }) + "\n");
  const out = value("--out");
  if (out) { fs.mkdirSync(path.dirname(path.resolve(cwd, out)), { recursive: true }); fs.writeFileSync(out, text); } else process.stdout.write(text);
  process.exit(0);   // what running the module left behind (timers, listeners) is not the draft's
})();
