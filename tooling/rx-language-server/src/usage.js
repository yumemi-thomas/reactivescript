// What an .rx application imports from each package (MO-8l, rx-declare's scope). A draft for an application holds the
// rows for the names its `.rx` modules import or re-export from a specifier, and what those rows need; the rest of a
// package is left out. Usage the scanner cannot read (an import clause it does not know) is not guessed at: the
// specifier is marked `unknown` and its draft covers the whole module, as before.
//
// `.rx` has named imports (`import { a, b as c } from "x"`, with `type`, `server`/`client` and `pure` before the
// braces), a default import (`import X from "x"`) and named re-exports (`export { a } from "x"`); it has no namespace
// import and no `export *`, so a name is reached only by being written in one of these clauses.
const fs = require("node:fs");
const path = require("node:path");

const IMPORT = /^\s*(?:import\b|export\s+(?=(?:type\s*)?\{))([^"'`;]*?)\bfrom\s*["']([^"']+)["']/gm;

const isBare = spec => !spec.startsWith(".") && !spec.startsWith("/") && !/\.(rx|css|scss|sass|less|json|svg|png|jpe?g|gif|webp|woff2?)$/.test(spec) && !/^(node:|virtual:|\0)/.test(spec);
const pkgOf = spec => spec.startsWith("@") ? spec.split("/").slice(0, 2).join("/") : spec.split("/")[0];
const lineAt = (src, i) => src.slice(0, i).split("\n").length;

/** The names one import clause (the text between `import`/`export` and `from`) takes from its module:
 *  `{ names: [{ name, alias, type }] }`, or `{ unknown: reason }` for a clause this scanner does not read. */
function parseClause(clause) {
  let c = clause.replace(/\/\/[^\n]*|\/\*[\s\S]*?\*\//g, " ").trim();
  let type = false;
  for (;;) {
    const m = /^(type|server|client|pure)\b\s*/.exec(c);
    if (!m) break;
    if (m[1] === "type") type = true;
    c = c.slice(m[0].length);
  }
  if (c.startsWith("{")) {
    if (!c.endsWith("}")) return { unknown: `an import clause it cannot read: ${clause.trim().slice(0, 60)}` };
    const names = [];
    for (const part of c.slice(1, -1).split(",").map(s => s.trim()).filter(Boolean)) {
      const m = /^(?:(type)\s+)?([A-Za-z_$][\w$]*)(?:\s+as\s+([A-Za-z_$][\w$]*))?$/.exec(part);
      if (!m) return { unknown: `an import name it cannot read: ${part.slice(0, 40)}` };
      names.push({ name: m[2], alias: m[3] ?? m[2], type: type || !!m[1] });
    }
    return { names };
  }
  const d = /^([A-Za-z_$][\w$]*)$/.exec(c);
  if (d) return { names: [{ name: "default", alias: d[1], type }] };
  return { unknown: `an import clause it cannot read: ${clause.trim().slice(0, 60)}` };
}

/** A path as the file system knows it (2026-12-15): symlinks resolved (macOS's `/var` is `/private/var`, a workspace may be
 *  linked), so one module has one key however a root names it. A path that does not exist (a JS module named only by its
 *  declarations) keeps its last steps on its nearest existing folder's real path. */
function canonical(p) {
  p = path.resolve(p);
  try { return fs.realpathSync.native(p); } catch {}
  const dir = path.dirname(p);
  return dir === p ? p : path.join(canonical(dir), path.basename(p));
}

/** The `.rx` modules a relative specifier names from `file`, as the crate resolves it: `./x.rx`, or an extensionless
 *  `./x` (`x.rx`, else `x/index.rx`). Other relative imports (JS modules, styles) are not .rx. */
function rxTarget(file, spec) {
  if (spec.endsWith(".rx") && (spec.startsWith(".") || spec.startsWith("/"))) return path.resolve(path.dirname(file), spec.split("?")[0]);
  if (/^\.{1,2}(\/|$)/.test(spec) && !path.extname(spec)) {
    const base = path.resolve(path.dirname(file), spec);
    const own = base + ".rx";
    return !/(?:^|\/)\.{1,2}$|\/$/.test(spec) && fs.statSync(own, { throwIfNoEntry: false })?.isFile() ? own : path.join(base, "index.rx");
  }
  return null;
}

/** Each package import of the program whose modules start at `roots` (relative `.rx` imports followed): one entry per
 *  clause, `{ spec, file, line, names?, unknown? }`. `texts` maps a file to the text an editor has for it. */
function importClauses(roots, texts = new Map()) {
  const out = [];
  const seen = new Set();
  const todo = roots.map(r => canonical(r));
  // (2026-12-15) an editor's text is keyed as the module is, canonical: a root named through a link (an unsaved entry of a
  // linked workspace) read the disk's older text, and missed what the editor holds
  texts = new Map([...texts].map(([k, v]) => [canonical(k), v]));
  while (todo.length) {
    const f = todo.pop();
    if (seen.has(f)) continue;
    seen.add(f);
    let src;
    try { src = texts.has(f) ? texts.get(f) : fs.readFileSync(f, "utf8"); } catch { continue; }
    for (const m of src.matchAll(IMPORT)) {
      const spec = m[2];
      const rx = rxTarget(f, spec);
      if (rx) { todo.push(canonical(rx)); continue; }
      const line = lineAt(src, m.index + m[0].length - m[0].trimStart().length);
      // a local JS module (`./lib.js`) is keyed by the file it names, so `rx-declare ./lib.js` finds its importers
      if (!isBare(spec)) { if (/^\.{1,2}\//.test(spec) && path.extname(spec) && !/\.(rx|css|scss|sass|less|json|svg|png|jpe?g|gif|webp|woff2?)$/.test(spec)) out.push({ spec: canonical(path.resolve(path.dirname(f), spec)), local: true, file: f, line, ...parseClause(m[1]) }); continue; }
      out.push({ spec, file: f, line, ...parseClause(m[1]) });
    }
  }
  return out;
}

/** What the program at `roots` takes from each package specifier: `Map<spec, { names: Map<name, { type, sites }>,
 *  unknown: [reason], sites: [file] }>`. A name imported as a value anywhere is a value (`type` false). */
function usageBySpec(roots, texts) {
  const by = new Map();
  for (const c of importClauses(roots, texts)) {
    const u = by.get(c.spec) ?? { names: new Map(), unknown: [], sites: [] };
    by.set(c.spec, u);
    if (!u.sites.includes(c.file)) u.sites.push(c.file);
    if (c.unknown) { u.unknown.push(`${path.basename(c.file)}:${c.line}: ${c.unknown}`); continue; }
    for (const n of c.names) {
      const was = u.names.get(n.name);
      if (was) { was.type = was.type && n.type; was.sites.push(`${c.file}:${c.line}`); }
      else u.names.set(n.name, { type: n.type, sites: [`${c.file}:${c.line}`] });
    }
  }
  return by;
}

/** The `.rx` files of a project, for when no entry is named: every one under `dir` (not under node_modules, a dot
 *  folder or `rx-types`), each a root, so the scope is a superset of what any one entry reaches. Bounded. */
function projectRx(dir, limit = 5000) {
  const out = [];
  const walk = d => {
    let ents; try { ents = fs.readdirSync(d, { withFileTypes: true }); } catch { return; }
    for (const e of ents) {
      if (out.length >= limit) return;
      if (e.name.startsWith(".") || e.name === "node_modules" || e.name === "rx-types") continue;
      const p = path.join(d, e.name);
      if (e.isDirectory()) walk(p);
      else if (e.isFile() && e.name.endsWith(".rx")) out.push(p);
    }
  };
  walk(dir);
  return out;
}

/** A scope for `declare()` (its `only` option), from one specifier's usage: `{ names: Set, types: Set, sites, why }`,
 *  or null when the whole module must be drafted (usage it could not read). */
function scopeOf(usage) {
  if (!usage || usage.unknown.length) return null;
  const names = new Set(), types = new Set();
  for (const [n, u] of usage.names) (u.type ? types : names).add(n);
  return { names, types, sites: usage.sites };
}

module.exports = { canonical, parseClause, importClauses, usageBySpec, projectRx, scopeOf, isBare, pkgOf, rxTarget, IMPORT };
