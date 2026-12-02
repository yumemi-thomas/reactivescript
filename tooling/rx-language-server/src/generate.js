// MO-8l: generated declarations. A package an .rx program imports with no declaration in the project (`rx-types/`), the
// package or a shared `@rx-types` package (MO-8k) gets one drafted from its TypeScript types, written to
// `node_modules/.rx-types/<spec>.d.rx`, the last place the compiler looks. The Vite plugin, the language server and rx-tsc
// call `ensureDeclarations(entry)` before they read the program; `RX_GENERATE=0` (or the plugin's `generate: false`) turns
// it off. The draft is rx-declare's, from types alone (the package is not run). Its fns are io: a name is a convention, not
// a fact, so no draft guesses `pure` (an import nothing reviewed cannot make the checker accept more). What types cannot
// show is left out, and what the import says of it (`pure`, `fails …`, a side) stands. Where a component renders what it is given then takes the cautious reading
// (MO-11s); a hook's context (`uses`) and a field that waits or throws (`pending`, `fails`) go unchecked, failing at run
// time as they would in TypeScript, until a project declaration says them. Strict mode counts no generated row verified.
// A draft is redone when the installed version, the drafting rules or the types it was made from change; one that cannot be
// drafted (no types) is not written. A draft is written whole (renamed into place), and only under `.rx-types/`.
const fs = require("node:fs");
const crypto = require("node:crypto");
const path = require("node:path");
const { lookup, declaration } = require("./rxc");
const { declare } = require("./declare.js");
const { installed } = require("./versions.js");

const IMPORT = /^\s*import\b([^"'`;]*?)\bfrom\s*["']([^"']+)["']/gm;
const GENERATED = /^\/\/@ generated (\S+)@(\S+) \(MO-8l, draft (\d+)(?:, types ([0-9a-f]+))?\)/;
const GENERATED_ANY = /^\/\/@ generated /;   // a draft this tooling wrote, under any rule
// The drafting rules a generated file was written under. A draft is kept only while the package's version and this both
// stand, so a change of rule (2: no fn is guessed `pure`; 3: a result is typed a step at a time, a disposer as `() => void`; 4: the library's types are named where a draft wrote `any`, MO-8m; 5: types are written as the library's declaration writes them, props by their type, a row for each signature, MO-8o to MO-8q; 6: no `any` is the draft's — a place at the row's type parameters, the last reading, MO-8q over whole drafts; 7: an export has one row, of several signatures the shortest, and no row says `signal` or `tracked` — the vocabulary pruned, MO-8i; 8: the words the package's code proves are written, and a property that may be absent is no method's row, MO-8v) redrafts what an earlier rule wrote. Bump it with any change to
// what a draft says. (9: the words read from JSX and from contexts — `handler` on a prop, `uses(c)`, `provides(c)` with their
// `export context` rows, MO-8w. 10: a component's props of many fields with no name are their place, MO-8o. 11: no `ref` in
// a record that may be absent, MO-10b. 12: no word off a name or a shape — `ref` and `instantiates` are the types' `Accessor` or
// proven by the code, MO-8v. 13: `instantiates` where the code makes what its owner keeps on every path. 14: that word beside a `ref`, MO-8l.
// 15: a field typed `Accessor` is `ref` whatever its name; no question, which is for the draft a person keeps. 16: what
// ECMAScript's own constructors run, by one table: a proxy made and handed back is `pure`. 17: no `draft` and no `rejects(E)`; the functions a `pure` fn answers; a row TypeScript does not hold is left out.
// 18: `instantiates` through a context read that answers nothing where there is no owner, `optional(C) || required()`)
// 19: of signatures that differ only where one takes an accessor of the other's value, the accessor's row (MO-8v); no
// question of a component's function prop (MO-10g, 2026-11-29). 20: what a callback answers is said where it is nothing,
// as TypeScript resolves it, and the callback fields of a named options type are written after it (MO-10g, 2026-11-29).
// 21: no `handler` where a callback is delivered in a microtask — a promise's reaction, queueMicrotask, a MutationObserver,
// what follows an `await` (02 C-3 reads the word as "after this run", which that is not; the fifth review's N5-3)
// 22: `listener(target)` / `listener(target, type)` where the only proof of `handler` is a listener added to what a
// parameter is — later only where the caller gives one of the platform's EventTargets (02 C-3; the sixth review's N6-1)
// 23: a class's row, `export class C(…)` (10 SV-7a, 09 MO-8z: it was a comment), by its place where its constructor's
// parameters range over its type parameters or its row would hold an `any`; a string-keyed callback written after a named
// type (MO-10g); a package whose `exports` hides its `types` drafted from them (MO-8k) (re-check 8, 2026-12-03)
// 24: the value a module is `export =` of is its `default` row, its members that row's methods; a type named with a small
// letter (`i18n`) is named by its module, as any other is (re-check 10's R10-5, 2026-12-05)
// 25: `pure` read a second way where the reading of the call stops: summaries of who owns what is written
// (compiler/words/src/own.rs, 09 MO-15e, 2026-12-01)
// 26: `reads` where the call writes only what it makes and is not `pure` — what it reads may change — with why on the line
// above (`//@ reads: …`, 09 MO-15f, 2026-12-01)
// 27: `export context c` for each context the package makes with no default (or `null`) that an export is or reads on
// every path, whether or not a provider is shown — a name, no word of any row (09 MO-8w, round D2, 2026-12-02: the
// library shared declarations, which declared the router's and the query client's, are gone)
const FORMAT = 27;

const isBare = spec => !spec.startsWith(".") && !spec.startsWith("/") && !/\.(rx|css|scss|sass|less|json|svg|png|jpe?g|gif|webp|woff2?)$/.test(spec) && !/^(node:|virtual:|\0)/.test(spec);
const pkgOf = spec => spec.startsWith("@") ? spec.split("/").slice(0, 2).join("/") : spec.split("/")[0];

/** Every package import of the program at `entry`, across its `.rx` modules (relative `.rx` imports followed): `[spec,
 *  importer]` for each module that imports it, since two modules of a workspace may resolve one specifier to two
 *  installed copies. */
function packageImportSites(entry, text) {
  const out = [];
  const seen = new Set(); const todo = [path.resolve(entry)];
  // 09 MO-14: a module under a host declaration is read with the components that declaration names (the router's
  // pages, which no module of the app imports), so what they import is drafted too — a page's package declared by
  // words (`rx-types/`, MO-8y) had nothing below it in a build from a fresh install, and its `extend` rows were refused
  try {
    const host = require("./host-routes.js").hostFor(entry);
    if (host) for (const m of fs.readFileSync(host, "utf8").matchAll(IMPORT)) if (m[2].endsWith(".rx") && m[2].startsWith(".")) todo.push(path.resolve(path.dirname(host), m[2].split("?")[0]));
  } catch { /* no host declaration to read */ }
  while (todo.length) {
    const f = todo.pop(); if (seen.has(f)) continue; seen.add(f);
    let src; try { src = text !== undefined && f === path.resolve(entry) ? text : fs.readFileSync(f, "utf8"); } catch { continue; }
    const mine = new Set();
    for (const m of src.matchAll(IMPORT)) {
      const spec = m[2];
      if (spec.endsWith(".rx") && (spec.startsWith(".") || spec.startsWith("/"))) todo.push(path.resolve(path.dirname(f), spec.split("?")[0]));
      else if (isBare(spec) && !mine.has(spec)) { mine.add(spec); out.push([spec, f]); }
    }
  }
  return out;
}
/** What the draft of `spec` was made from: a hash of the declaration file TypeScript resolves the import to, of every
 *  declaration file that one reaches by relative imports, re-exports and references (an `index.d.ts` is often only
 *  `export * from "./parts"`), of the entry file of each package it names, and of its package.json. A package that
 *  changes at the same version (a linked workspace package, a local patch) is redrafted. */
function typesStamp(spec, from) {
  try {
    const { checker } = require("./checker.js"), ck = checker(path.dirname(from));
    // (a name is resolved once from a folder: a library's files import the same few names from the same few folders)
    const asked = new Map();
    const resolve = (name, file) => { const k = `${path.dirname(file)}\0${name}`; if (!asked.has(k)) asked.set(k, ck.resolve(name, path.dirname(file), { module: 99, moduleResolution: 100, allowJs: false })?.resolvedFileName); return asked.get(k); };
    const entry = resolve(spec, from);
    if (!entry) return "";
    const h = crypto.createHash("sha256");
    const seen = new Set(); const todo = [[entry, true]];
    while (todo.length) {
      const [f, follow] = todo.shift(); if (seen.has(f)) continue; seen.add(f);
      let text; try { text = fs.readFileSync(f, "utf8"); } catch { continue; }
      h.update(text).update("\0");
      if (!follow || seen.size > 2000) continue;   // another package's entry stands for it; a bound on what one draft reads
      for (const m of text.matchAll(/^\s*\/\/\/\s*<reference\s+path\s*=\s*["']([^"']+)["']/gm)) todo.push([path.resolve(path.dirname(f), m[1]), true]);
      for (const m of text.matchAll(/(?:\bfrom|\bimport|\brequire)\s*\(?\s*["']([^"'\n]+)["']/g)) { const to = resolve(m[1], f); if (to) todo.push([to, m[1].startsWith(".")]); }
    }
    for (let d = path.dirname(entry); ; d = path.dirname(d)) {
      if (fs.existsSync(path.join(d, "package.json"))) { h.update(fs.readFileSync(path.join(d, "package.json"), "utf8")); break; }
      if (path.dirname(d) === d) break;
    }
    return h.digest("hex").slice(0, 12);
  } catch { return ""; }
}

/** One run of a tool that reads the disk once and ends (rx-tsc; not the editor's server, which outlives an install and
 *  an edit of a linked package): what a package's types hash to is asked once for an installed copy and a subpath, not
 *  once for each module that imports it — every module of a program asked again, with a second checker's process for
 *  each folder its modules are in (an app of 8 modules: 57–66 ms of its type check). `aRun()` says the process is one;
 *  `forget()`, that the disk may have changed (rx-tsc --watch, between two checks). */
let stamps = null;
const aRun = (on = true) => { stamps = on ? stamps ?? new Map() : null; };
const forget = () => { stamps?.clear(); };

/** Whether `spec` names a file of its own under `.rx-types/`: a package name and plain path segments. One with `.` or
 *  `..` segments (`kit/../../src/x`), an empty one or a backslash would put the draft elsewhere: beside a source file,
 *  where it would be read as that module's declaration (MO-8a), or outside the project. */
const plainSpec = spec => !spec.includes("\\") && spec.split("/").every(seg => seg !== "" && seg !== "." && seg !== "..");

/** Write `text` to `file` whole or not at all: to a file of this process's beside it, then renamed over it, so another
 *  reader (the editor's server beside a build) never reads half a draft. */
function writeWhole(file, text) {
  const tmp = `${file}.${process.pid}.tmp`;
  try { fs.writeFileSync(tmp, text); fs.renameSync(tmp, file); }
  finally { fs.rmSync(tmp, { force: true }); }
}

/** The directory whose node_modules holds `pkg`, resolved from `dir` as Node would. */
function rootOf(pkg, dir) {
  for (let d = dir; ; d = path.dirname(d)) {
    if (fs.existsSync(path.join(d, "node_modules", pkg, "package.json"))) return d;
    if (path.dirname(d) === d) return undefined;
  }
}

/** The draft with each row the .d.rx parser refuses left out as a comment, so one row types put beyond the notation does
 *  not cost the package its declaration. */
function parsing(text, file) {
  // tried in a file of its own beside the draft, so a reader of the draft never sees a trial (one row, or none)
  const trial = file.replace(/\.d\.rx$/, "") + `.${process.pid}.trial.d.rx`;
  const ok = t => { fs.writeFileSync(trial, t); const r = declaration(trial); return !(r && r.error); };
  try {
    if (ok(text)) return text;
    const lines = text.split("\n");
    const out = lines.map(l => /^export\b/.test(l) && !ok(l + "\n") ? `// left out, the .d.rx notation cannot say it: ${l}` : l);
    return out.join("\n");
  } finally { fs.rmSync(trial, { force: true }); }
}

/** MO-8k's first place: a declaration under a project's `rx-types/` (not a package's own folder of that name). */
const isProjects = file => { const segs = path.resolve(file).split(path.sep), at = segs.lastIndexOf("rx-types"); return at >= 0 && !segs.slice(0, at).includes("node_modules"); };

/** Draft what `entry`'s program imports and nothing declares. Returns what it did, one entry per package specifier:
 *  `{ spec, file, status: "written" | "current" | "declared" | "failed", reason? }`. */
function ensureDeclarations(entry, options = {}) {   // options.text: the entry's text as an editor has it
  if (process.env.RX_GENERATE === "0" || options.generate === false) return [];
  const out = [];
  // one draft per installed copy and subpath, as each importer resolves the specifier: deduplicated after resolving
  const done = new Set();
  for (const [spec, from] of packageImportSites(entry, options.text)) {
    let found = lookup(from, spec);
    const pkg = pkgOf(spec);
    // MO-8y: a project's declaration (`rx-types/`) is read over the declaration below it — the package's own, a shared
    // one, a draft — so what is below is looked for, and drafted, all the same: the rows the project's file does not name
    // are the draft's, and its `extend` rows add their words to the draft's rows
    if (found && isProjects(found)) { const k = `declared\0${path.resolve(found)}`; if (!done.has(k)) { done.add(k); out.push({ spec, file: found, status: "declared" }); } found = lookup(from, spec, true); }
    if (found && !/[\\/]node_modules[\\/]\.rx-types[\\/]/.test(found)) { const k = `declared\0${path.resolve(found)}`; if (!done.has(k)) { done.add(k); out.push({ spec, file: found, status: "declared" }); } continue; }
    const dir = path.dirname(from);
    const root = rootOf(pkg, dir); if (!root) continue;   // not installed: the bundler reports it
    const key = `${path.resolve(root, "node_modules", pkg)}\0${spec}`;
    if (done.has(key)) continue;
    done.add(key);
    const version = installed(pkg, dir) ?? "0.0.0";
    const home = path.join(root, "node_modules", ".rx-types");
    const file = path.join(home, ...spec.split("/")) + ".d.rx";
    // a draft is written under .rx-types/ and nowhere else
    if (!plainSpec(spec) || !file.startsWith(home + path.sep)) { out.push({ spec, file: null, status: "failed", reason: `${spec} is not a package path a draft can be written for (MO-8l)` }); continue; }
    let stamp;
    if (stamps?.has(key)) stamp = stamps.get(key); else { stamp = typesStamp(spec, from); stamps?.set(key, stamp); }
    if (found && path.resolve(found) === file) {
      const head = GENERATED.exec(fs.readFileSync(file, "utf8"));
      if (head && head[1] === pkg && head[2] === version && Number(head[3]) === FORMAT && (head[4] ?? "") === stamp) { out.push({ spec, file, status: "current" }); continue; }
    }
    let text;
    // MO-8v: with the words the package's code proves (`pure`, `handler`, `instantiates`, `uses(c)`, `provides(c)`): they are
    // read, not guessed, so an import nothing reviewed still makes the checker accept nothing the code does not show
    try { text = declare(spec, dir, {}, { infer: process.env.RX_DECLARE_INFER !== "0", written: true }); }
    catch (e) {
      // a draft written for another version or under other rules is not kept when it cannot be redone: its rows (an
      // earlier rule's guessed `pure`) would still be read, so the import falls back to undeclared, the cautious reading
      let removed = false;
      if (found && path.resolve(found) === file && GENERATED_ANY.test(fs.readFileSync(file, "utf8"))) { fs.rmSync(file); removed = true; }
      out.push({ spec, file, status: "failed", reason: e.message, ...(removed ? { removed } : {}) });
      continue;
    }
    fs.mkdirSync(path.dirname(file), { recursive: true });
    text = parsing(text, file);
    writeWhole(file, [
      `//@ generated ${pkg}@${version} (MO-8l, draft ${FORMAT}${stamp ? `, types ${stamp}` : ""}): drafted from ${spec}'s TypeScript types, the package not run. Its fns are io`,
      `// (no draft guesses \`pure\`: a word is written only where the package's code proves it, MO-8v; \`import pure\` says it);`,
      `// a component it is given is checked under a root of its own (MO-11s); a hook's context and`,
      `// a field that waits or throws are not checked. To say them, write the words in rx-types/${spec}.d.rx, which is read`,
      `// over this draft (MO-8y): \`extend fn useThing uses(c)\`, \`extend fn useThing: { data: pending fails(Error) }\`.`,
      text.trimEnd(),
      "",
    ].join("\n"));
    out.push({ spec, file, status: "written" });
  }
  if (out.some(x => x.status === "written" || x.status === "failed")) require("./checker.js").closeAll();   // the process that asked may live through the next install
  return out;
}

/** What a draft leaves unsaid that the checker's boundary and provider checks read (the final review's F3, 2026-11-29;
 *  made selective by the second review's N7): a draft writes `uses(c)`, `provides(c)`, `pending`, `fails(…)` only where
 *  the code proves them (MO-8v), so a program that reads a library's data with no `errored`, no `loading` and no provider
 *  is accepted with nothing said. What is said, as a note, is what the drafting itself saw and could not write
 *  (declare-infer.js: `//@ unsaid uses: <exports that read a context>`, `//@ unsaid waits: <Solid's async state the
 *  module makes>`), and only while no row says it — the draft's own, or the rows of a project's declaration read over it
 *  (`over`, MO-8y). A draft that read no context and makes no async state says nothing: there is nothing to say of it.
 *  Comment lines are not rows. @returns {{ context?: string[], async?: string[] }} */
function unsaid(text, over = "") {
  const rows = (text + "\n" + over).split("\n").filter(l => !/^\s*\/\//.test(l)).join("\n");
  const marked = k => { const m = new RegExp(`^//@ unsaid ${k}: (.*)$`, "m").exec(text); return m ? m[1].split(",").map(x => x.trim()).filter(Boolean) : []; };
  const out = {};
  const reads = marked("uses"), made = marked("waits"), unread = marked("unread");
  if (reads.length && !/\buses\(|\bprovides\(/m.test(rows)) { out.context = reads; if (unread.length) out.unread = unread; const cs = [...text.matchAll(/^export\s+context\s+([\w$]+)\s*$/gm)].map(m => m[1]); if (cs.length) out.contexts = cs; }
  if (made.length && !/:\s*pending\b|:\s*fails\(/.test(rows)) out.async = made;   // (the word, before a field's type: `status: "pending"` and a field named `pending` are the library's)
  return out;
}
/** Cold start's D5: the `//@ unsaid waits:` line of a shared declaration's package — Solid's async state its code makes
 *  (declare-infer.js reads the files the drafting loaded; here, the package's own .js files, up to a bound). */
function sharedWaits(spec, importer) {
  const fs = require("node:fs"), path = require("node:path"); const made = new Set();
  let dir = null; for (let d = path.dirname(path.resolve(importer)); ; d = path.dirname(d)) { const c = path.join(d, "node_modules", pkgOf(spec)); if (fs.existsSync(path.join(c, "package.json"))) { dir = fs.realpathSync(c); break; } if (path.dirname(d) === d) return ""; }   // (as Node finds it: a package's `exports` may not list its package.json)
  const walk = (d, depth) => { if (depth > 4 || made.size > 3) return; let es = []; try { es = fs.readdirSync(d, { withFileTypes: true }); } catch { return; }
    for (const e of es) { if (e.name === "node_modules") continue; const p = path.join(d, e.name);
      if (e.isDirectory()) walk(p, depth + 1); else if (/\.(m?js|cjs)$/.test(e.name)) { let t = ""; try { t = fs.readFileSync(p, "utf8"); } catch { continue; } for (const m of t.matchAll(/\b(createProjection|createAsync|createResource|createOptimisticStore)\b/g)) made.add(m[1]); } } };
  walk(dir, 0);
  return made.size ? `//@ unsaid waits: ${[...made].sort().join(", ")}\n` : "";
}
const some = (names, n = 4) => names.length <= n ? names.join(", ") : `${names.slice(0, n).join(", ")} and ${names.length - n} more`;
/** The note for a package whose drafts leave them unsaid — one a package, whatever its subpaths and however many modules
 *  import it (rx-tsc; rx-declare, as it writes one draft). `drafts`: `[{ spec, file?, missing }]`; `importers`: in a
 *  fixed order (sorted), so two runs print the same line. */
function unsaidNote(pkg, drafts, importers = []) {
  const specs = [...new Set(drafts.map(d => d.spec))].sort();
  // (round D2: the contexts the drafts declare, by the names a row says them with)
  const ctxs = [...new Set(drafts.flatMap(d => d.missing.contexts ?? []))].sort();
  const reads = [...new Set(drafts.flatMap(d => d.missing.context ?? []))].sort(), made = [...new Set(drafts.flatMap(d => d.missing.async ?? []))].sort();
  const parts = [];
  // (the hooks first: of what was not read, they are what a program calls where a context is read)
  const unread = [...new Set(drafts.flatMap(d => d.missing.unread ?? []))].sort((a, b) => (/^use[A-Z]/.test(b) ? 1 : 0) - (/^use[A-Z]/.test(a) ? 1 : 0) || (a < b ? -1 : a > b ? 1 : 0));
  if (reads.length) parts.push(`${some(reads)} read${reads.length === 1 ? "s" : ""} a context no row names (uses, provides)${unread.length ? `, and the code of ${some(unread)} was not read (what ${unread.length === 1 ? "it reads" : "they read"} is not known)` : ""}: a hook or a part used outside its provider is not checked`);
  if (made.length) parts.push(`its code makes state whose reads can wait or fail (Solid's ${made.join(", ")}) and no row says which field does (pending, fails): data read with no errored or loading boundary above it is not checked`);
  const by = importers.length ? ` Imported by ${[...new Set(importers)].sort().join(", ")}.` : "";
  const files = drafts.map(d => d.file).filter(Boolean);
  const at = specs.length === 1 ? `rx-types/${specs[0]}.d.rx` : `rx-types/<module>.d.rx (${some(specs)})`;
  const shared = files.length && drafts.every(d => d.shared);   // (cold start's D5: a shared declaration, MO-15c)
  return `${pkg} is declared by ${shared ? `its shared declaration (${some([...new Set(files)].sort(), 2)}), a draft with the words running showed` : files.length ? `${files.length === 1 ? "a draft" : `${files.length} drafts`} generated from its types (${some([...new Set(files)].sort(), 2)})` : "this draft"}: ${parts.join("; and ")}.${by} Say it where the library does, in ${at}, which is read over the draft (09 MO-8y) — only the words: ${ctxs.length ? `(the draft declares ${ctxs.map(c => `\`export context ${c}\``).join(", ")}) \`extend component Provider provides(${ctxs[0]})\`, \`extend fn useThing uses(${ctxs[0]})\`` : "\`export context c\`, \`extend component Provider provides(c)\`, \`extend fn useThing uses(c)\`"}, \`extend fn useThing: { data: pending fails(Error) }\` (MO-12, MO-10m)`;
}

module.exports = { ensureDeclarations, parsing, packageImportSites, rootOf, unsaid, unsaidNote, sharedWaits, pkgOf, isProjects, GENERATED_ANY, aRun, forget };
