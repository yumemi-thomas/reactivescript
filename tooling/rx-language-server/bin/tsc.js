#!/usr/bin/env node
// `rx-tsc`: a project type-checked with its `.rx` modules in the program (spec/13 TY-1a), for CI and the command line, by
// tsrs (TypeScript 7, src/checker.js) over the projections the editor checks (src/program.js). It takes tsc's arguments
// (`rx-tsc --noEmit`, `-p`, `--watch`, `--declaration …`) and reads the tsconfig.json's `include`, which must name the
// `.rx` files. Type errors are placed on the `.rx`.
//
// The crate's own diagnostics (parse errors, else the checker's, with their rules) are reported after TypeScript's, for
// every `.rx` module in the program: a module that does not parse has no projection, so TypeScript alone would pass it.
const path = require("node:path");
// TY-1d: `--rx-inputs <file>` writes, on exit, every file the run read (its content's hash, as read), every path it
// looked for and did not find, and every directory it listed (its names): the Vite front end's production gate is stale
// exactly when one of them is different now, whatever the mtimes say. Not tsc's flag.
const inputs = (() => {
  const at = process.argv.indexOf("--rx-inputs"); if (at < 0) return null;
  const out = process.argv[at + 1]; process.argv.splice(at, 2);
  return require("../src/inputs.js").record(out);
})();
const fs = require("node:fs");
const { analysis, analyses, isModule, guideUrl } = require("../src/index.js");
require("../src/generate.js").aRun();   // one look at the disk: a draft's freshness is asked once a package, not once a module
const { checkBoundaries } = require("../src/boundary.js");
const { Checker, overlay, readConfig, diagnosticsOf, isFile } = require("../src/program.js");
const { plain, versionText } = require("../src/checker.js");
const { report } = require("../src/report.js");

// MO-8j: `--rx-strict` (or `"reactivescript": { "strict": true }` in the tsconfig): every row of a declaration the program
// imports must be verified by rx-verify, its record beside it (UNVERIFIED_ROW, TY-7). Not tsc's flag.
// 08 CN-3d: `--rx-spa` (or `"reactivescript": { "spa": true }` in the tsconfig): the project is built for the client
// alone (Solid's `hydratable: false`), so what that build refuses is reported here too. Not tsc's flag.
if (process.argv.includes("--rx-spa")) { process.env.RX_SPA = "1"; process.argv = process.argv.filter(a => a !== "--rx-spa"); }
const strictFlag = process.argv.includes("--rx-strict");
process.argv = process.argv.filter(a => a !== "--rx-strict");
// E-5a: `--rx-whole-program` checks the crate's rows as a `wholeProgram` build does — each program from its entry (an .rx
// module no other imports), the loaded modules as the whole program — with `--rx-hosts <file>`, a JSON list of the modules
// a JS host imports with ?rx-lib (what the Vite front end found). TypeScript's own check is the same either way.
const wholeFlag = process.argv.includes("--rx-whole-program");
// 99, the advisory rows (2026-11-29): the crate's advice is printed as warnings after its errors — it never changes the
// exit status unless `--rx-fail-on-advice` (or `"reactivescript": { "failOnAdvice": true }` in the tsconfig) is given, as
// a linter's warnings are made errors in a CI that wants them. Until then rx-tsc dropped it: a CI never saw an effect
// that derives state, a dropped disposer or a waterfall, which the editor and `rxc check` said (newcomer test 2, entry 4).
const adviceFlag = process.argv.includes("--rx-fail-on-advice");
// 09 MO-15b: --rx-words (or --words) lists each word the program rests on that nothing showed
const wordsFlag = process.argv.includes("--rx-words") || process.argv.includes("--words");
process.argv = process.argv.filter(a => a !== "--rx-words" && a !== "--words");
process.argv = process.argv.filter(a => a !== "--rx-fail-on-advice");
let hostList = [];
{ const at = process.argv.indexOf("--rx-hosts");
  if (at >= 0) { inputs?.ignore(process.argv[at + 1]); try { hostList = JSON.parse(require("node:fs").readFileSync(process.argv[at + 1], "utf8")); } catch (e) { process.stderr.write(`rx-tsc: --rx-hosts ${process.argv[at + 1]}: ${e.message}\n`); process.exit(2); } process.argv.splice(at, 2); } }
process.argv = process.argv.filter(a => a !== "--rx-whole-program");

/** A `"reactivescript"` setting of the tsconfig: its own, or the nearest one up its `extends` (TypeScript merges only what
 *  it knows, so a shared base that sets it would otherwise be passed over in silence). */
function settingOf(checker, file, key, seen = new Set()) {
  if (!file || seen.has(file)) return undefined; seen.add(file);
  let config; try { config = checker.api.readConfigFile(file).config; } catch { /* none */ } if (!config) return undefined;
  if (config.reactivescript?.[key] !== undefined) return !!config.reactivescript[key];
  for (const ext of [].concat(config.extends ?? []).reverse()) {   // a later entry overrides an earlier one, as tsc's
    let base;
    if (ext.startsWith(".") || path.isAbsolute(ext)) { base = path.resolve(path.dirname(file), ext); if (!isFile(base)) base += ".json"; }
    else { try { base = require.resolve(ext, { paths: [path.dirname(file)] }); } catch { try { base = require.resolve(ext + ".json", { paths: [path.dirname(file)] }); } catch {} } }
    const found = settingOf(checker, base, key, seen); if (found !== undefined) return found;
  }
  return undefined;
}

const cmp = (a, b) => a < b ? -1 : a > b ? 1 : 0;
/** Two diagnostics of one file, in the order they are printed: by line, column, code, message. */
const byPlace = (a, b) => (a.range?.start.line ?? a.line ?? 0) - (b.range?.start.line ?? b.line ?? 0) || (a.range?.start.column ?? 0) - (b.range?.start.column ?? 0) || cmp(a.code, b.code) || cmp(a.message, b.message);
/** The crate's rows, and what is held of the declarations (MO-8f, MO-8j, MO-14g, TY-6), after TypeScript's: how many. */
function crateReport(checker, cfg, parsed, options, entryImports = 0) {
  let errors = entryImports;
  const codes = new Set(entryImports ? ["ENTRY_NAMED_IMPORT"] : []);
  // per module, as the editor has them; or, whole-program, from each program's entry
  let crateDiags = analyses().map(({ file, result }) => ({ file, diagnostics: result.diagnostics ?? [] }));
  if (wholeFlag) {
    const { checkProgram } = require("../src/rxc.js");
    const all = analyses();
    const imported = new Set(all.flatMap(a => (a.result.modules ?? []).filter(m => path.resolve(m) !== path.resolve(a.file)).map(m => path.resolve(m))));
    const entries = all.filter(a => !imported.has(path.resolve(a.file))).map(a => a.file);
    const byFile = new Map(all.map(a => [path.resolve(a.file), []]));
    const seen = new Set(), covered = new Set();
    const program = e => {
      const r = checkProgram(e, { whole: true, hosts: hostList });
      covered.add(path.resolve(e)); for (const m of r.modules ?? []) covered.add(path.resolve(m));
      for (const d of r.diagnostics ?? []) {   // the loader's own (a parse error, MODULE_CYCLE) with the checker's
        const f = path.resolve(d.file ?? e), k = `${f}\0${d.code}\0${d.line}\0${d.message}`;
        if (seen.has(k)) continue; seen.add(k);
        if (!byFile.has(f)) byFile.set(f, []);
        byFile.get(f).push(d);
      }
    };
    for (const e of entries) program(e);
    // modules no entry reached — those that import each other with nothing importing them: each cycle from a root of
    // its own, the first such module in the program's order, until every module is checked
    for (const a of all) if (!covered.has(path.resolve(a.file))) program(a.file);
    crateDiags = [...byFile].map(([file, diagnostics]) => ({ file, diagnostics }));
  }
  // MO-14: what the host's view refuses — a page rendered under the layout with no boundary above it — is filed on the
  // host declaration (`host.d.rx`), which no module's own analysis reports: a per-module check keeps the module's own
  // diagnostics, and passed a program the build refuses (newcomer port, 2026-11-29). Each host declaration's view is
  // checked once here, as the build checks a page under it, from a module it is above.
  if (!wholeFlag) {
    const { checkProgram } = require("../src/rxc.js");
    const under = new Map();
    for (const a of analyses()) if (a.result.host && !under.has(path.resolve(a.result.host))) under.set(path.resolve(a.result.host), a.file);
    for (const [host, from] of under) {
      const seen = new Set(), own = [];
      for (const d of checkProgram(from).diagnostics ?? []) {
        if (!d.file || path.resolve(d.file) !== host) continue;
        const k = `${d.code}\0${d.line}\0${d.message}`; if (seen.has(k)) continue; seen.add(k); own.push(d);
      }
      if (own.length) crateDiags.push({ file: host, diagnostics: own });
    }
  }
  const where = d => d.range ? `${d.range.start.line}:${d.range.start.column + 1}` : d.line ? `${d.line}:1` : "1:1";
  // (2026-11-30, the fourth review's N4-8) in one order whatever order the modules were analysed in — the engines, and two
  // runs of one, filled the cache in different orders: by file, then position, code and message (`byPlace`)
  crateDiags = [...crateDiags].sort((a, b) => cmp(path.relative(process.cwd(), a.file), path.relative(process.cwd(), b.file))).map(x => ({ ...x, diagnostics: [...x.diagnostics].sort(byPlace) }));
  const saidOnce = new Set();
  for (const { file, diagnostics } of crateDiags) {
    for (const d of diagnostics) {
      // (a declaration two modules import, refused: said once, at it)
      const key = `${path.resolve(d.file ?? file)}\0${where(d)}\0${d.code}\0${d.message}`; if (d.file && saidOnce.has(key)) continue; saidOnce.add(key);
      errors++;
      codes.add(d.code);
      // (2026-12-01, the sixth review's N6-10, R3-8) a diagnostic of another file than the module — a declaration it
      // imports that does not parse — is printed at that file, not at the module's position of the same number
      process.stdout.write(`${path.relative(process.cwd(), d.file ?? file)}:${where(d)} - error ${d.code}: ${d.message} (${d.rule})\n`);
    }
  }
  const parsedBad = new Set(crateDiags.flatMap(({ file, diagnostics }) => diagnostics.filter(d => d.code === "PARSE").map(d => `${path.resolve(d.file ?? file)}\0${d.line}`)));
  // the advisory rows, per module as the editor has them (a whole-program run checks the same modules)
  const failOnAdvice = adviceFlag || !!settingOf(checker, cfg, "failOnAdvice");
  let advised = 0;
  const adviceCodes = new Set();
  for (const { file, result } of [...analyses()].sort((a, b) => cmp(path.relative(process.cwd(), a.file), path.relative(process.cwd(), b.file)))) for (const d of [...(result.advice ?? [])].sort(byPlace)) {
    advised++;
    adviceCodes.add(d.code);
    if (failOnAdvice) { errors++; codes.add(d.code); }
    process.stdout.write(`${path.relative(process.cwd(), file)}:${where(d)} - ${failOnAdvice ? "error" : "warning"} ${d.code}: ${d.message} (${d.rule})\n`);
  }
  if (advised && !failOnAdvice) {
    process.stdout.write(`\nFound ${advised} ReactiveScript warning${advised === 1 ? "" : "s"} (advice: the exit status is unchanged; --rx-fail-on-advice makes them errors).\n`);
    for (const c of adviceCodes) process.stdout.write(`${c}: why, and the fix — ${guideUrl(c)}\n`);
  }
  // TY-1d: what a folder's listing counts for the gate — the files this project's program can hold
  if (parsed) inputs?.takes([".ts", ".tsx", ".mts", ".cts", ".rx", ...(options.allowJs ? [".js", ".jsx", ".mjs", ".cjs"] : []), ...(options.resolveJsonModule ? [".json"] : [])]);
  // MO-8f, MO-8j, TY-6 cover the declarations the program consumed — as the crate's loader resolved each import, from
  // the module that wrote it (`declarations` in each analysis: the declaration, its importer, the import's text) — and
  // every .d.rx the tsconfig names itself (a package that ships only declarations, or a declaration audited on its
  // own). A .d.rx that only sits beside a module, imported by nothing, is not the program's.
  const uses = [];
  for (const a of analyses()) for (const u of a.result.declarations ?? []) if (!uses.some(x => x.file === u.file && x.importer === u.importer && x.spec === u.spec)) uses.push(u);
  // (MO-13a: a printed signature — `//@ signature` before its first row — declares no JS module: the compiler wrote its rows)
  const printed = f => { try { for (const l of require("node:fs").readFileSync(f, "utf8").split("\n")) { const t = l.trim(); if (!t) continue; if (/^\/\/@\s*signature(\s|$)/.test(t)) return true; if (!t.startsWith("//")) return false; } } catch { /* unreadable: not one */ } return false; };
  const namedDecls = [...new Set((parsed?.declarations ?? []).map(f => path.resolve(f)))].filter(f => !printed(f));
  const importers = new Map();
  for (const u of uses) importers.set(path.resolve(u.file), [...(importers.get(path.resolve(u.file)) ?? []), u.importer]);
  for (const f of namedDecls) if (!importers.has(f)) importers.set(f, []);
  // MO-8f: a declaration pinned to the version of the package it was written for, as each importer resolves it
  const { checkPins } = require("../src/versions.js");
  const pinned = new Set(importers.keys());
  for (const f of pinned) for (const p of checkPins(f, importers.get(f))) {
    errors++;
    codes.add("DECLARATION_VERSION");
    process.stdout.write(`${path.relative(process.cwd(), f)}:${p.line}:1 - error DECLARATION_VERSION: ${p.message} (MO-8f)\n`);
  }
  // MO-8j, TY-7: strict declarations
  // the setting is the tsconfig's own, or the nearest one up its `extends` (TypeScript merges only what it knows, so a
  // shared base that sets it would otherwise be passed over in silence)
  const strict = strictFlag || !!settingOf(checker, cfg, "strict");
  // MO-14e: the host declarations the program's modules are under (`host.d.rx`, found from each one's folder upward) are
  // declarations the program is checked by: their pages are credited what they say, so strict mode asks for their record too
  const hostDecls = new Set(analyses().flatMap(a => a.result.host ? [path.resolve(a.result.host)] : []));
  // MO-14g: a host declaration that names the router's tree it was derived from (`//@ routes`) is that tree's: one that
  // has fallen behind it — a route file added, moved or gone since — credits pages what the router no longer does
  for (const f of hostDecls) { const H = require("../src/host-routes.js"); let d = null; try { d = H.drift(f); } catch (e) { d = { stale: true, problems: [String(e.message ?? e)], line: 1 }; }
    if (!d?.stale) continue;
    errors++; codes.add("HOST_VIEW_STALE");
    process.stdout.write(`${path.relative(process.cwd(), f)}:${d.line}:1 - error HOST_VIEW_STALE: ${H.message(f, d)} (MO-14g)\n`);
  }
  if (strict) for (const f of new Set([...pinned, ...hostDecls])) for (const u of require("../src/strict.js").checkStrict(f)) {
    errors++;
    codes.add("UNVERIFIED_ROW");
    process.stdout.write(`${path.relative(process.cwd(), u.file)}:${u.line}:1 - error UNVERIFIED_ROW: ${u.message} (TY-7)\n`);
  }
  // F3 of the final review (2026-11-29), N7 of the second: a generated draft the program imports whose code reads a
  // context, or makes state that can wait or fail, and whose rows — with those of a project's declaration read over it
  // (MO-8y) — say neither, leaves the provider and boundary checks off for that library. Said once per package, as a
  // note (the exit status is unchanged), its importers in a fixed order; a draft with nothing of the kind says nothing
  { const G = require("../src/generate.js"); const byPkg = new Map();
    const over = u => uses.filter(o => o.spec === u.spec && o.importer === u.importer && path.resolve(o.file) !== path.resolve(u.file) && G.isProjects(o.file)).map(o => { try { return fs.readFileSync(o.file, "utf8"); } catch { return ""; } }).join("\n");
    for (const u of uses) { const f = path.resolve(u.file); let text; try { text = fs.readFileSync(f, "utf8"); } catch { continue; }
      // cold start's D5 (2026-12-02): a shared declaration (MO-15c) is a draft with words added, and says no more of what
      // waits than its draft did: what the package's code makes is read off its files, as rx-declare reads it
      if (!G.GENERATED_ANY.test(text) && /^\/\/@ drafted below$/m.test(text)) text = `${G.sharedWaits(u.spec, u.importer)}${text}`;
      else if (!G.GENERATED_ANY.test(text)) continue;
      const missing = G.unsaid(text, over(u)); if (!missing.context && !missing.async) continue;
      const pkg = G.pkgOf(u.spec), e = byPkg.get(pkg) ?? { drafts: new Map(), importers: [] };
      e.drafts.set(f, { spec: u.spec, file: path.relative(process.cwd(), f), missing, shared: !G.GENERATED_ANY.test(text.replace(/^\/\/@ unsaid waits: .*\n/, "")) }); e.importers.push(path.relative(process.cwd(), u.importer)); byPkg.set(pkg, e); }
    for (const pkg of [...byPkg.keys()].sort()) { const e = byPkg.get(pkg); process.stdout.write(`note: ${G.unsaidNote(pkg, [...e.drafts.values()].sort((a, b) => a.spec < b.spec ? -1 : a.spec > b.spec ? 1 : 0), e.importers)}\n`); } }
  // 09 MO-15b: the words the program rests on — claimed, or proven by rx-declare's reading or rx-verify's record. The
  // summary is said where something is claimed (a program that rests on nothing claimed says nothing, as the note
  // above), and always with --rx-words, which lists each claimed word with its file and line; the exit status is unchanged
  { const C = require("../src/claims.js"); const c = C.count(uses, analyses().map(a => a.file));
    if (wordsFlag || c.claimed.length) process.stdout.write(`${C.summary(c)}\n`);
    if (wordsFlag) for (const l of C.report(c, process.cwd())) process.stdout.write(`${l}\n`); }
  // TY-6: each .d.rx against the JS module it declares
  for (const b of checkBoundaries(checker, options, { uses, named: namedDecls })) {
    // (R3-8) the crate's PARSE of that line, said already: one diagnostic for one mistake
    if (parsedBad.has(`${path.resolve(b.file)}\0${b.line}`)) continue;
    errors++;
    codes.add("DECLARATION_MISMATCH");
    process.stdout.write(`${path.relative(process.cwd(), b.file)}:${b.line}:1 - error DECLARATION_MISMATCH: ${b.name ? `${b.name}: ` : ""}${b.message} (TY-6)\n`);
  }
  if (errors) {
    process.stdout.write(`\nFound ${errors} ReactiveScript error${errors === 1 ? "" : "s"}.\n`);
    for (const c of codes) process.stdout.write(`${c}: why, and the fix — ${guideUrl(c)}\n`);
  }
  return errors;
}

const HELP = `rx-tsc: a project type-checked with its .rx modules in the program (tsrs, TypeScript 7), and the
ReactiveScript checker's errors and advice for each .rx module. It takes tsc's own arguments (--noEmit, -p <dir>,
--watch, --declaration, --pretty, …); tsc's --help lists those. Its own:

  --rx-fail-on-advice   advice (printed as warnings: ASYNC_WATERFALL, SNAPSHOT_IN_EFFECT, EFFECT_RELAY_TEAR,
                        DISPOSER_DROPPED, …) fails the run as an error does; without it the exit status is unchanged.
                        In the tsconfig: "reactivescript": { "failOnAdvice": true }
  --rx-strict           every row of a declaration the program imports must be verified by rx-verify (TY-7).
                        In the tsconfig: "reactivescript": { "strict": true }
  --rx-spa              the project is built for the client alone (Solid's hydratable: false).
                        In the tsconfig: "reactivescript": { "spa": true }
  --rx-whole-program    each program checked from its entry, as a wholeProgram build does (--rx-hosts <file>: the
                        modules a JS host imports with ?rx-lib)
  --rx-words            list each word the program rests on that nothing showed (a .d.rx row's or an extend
                        row's \`pure\`, \`handler\`, \`instantiates\`, \`uses\`, …, and \`import pure\`): its file and line. The
                        summary line (claimed, and proven by rx-declare's reading or rx-verify's record) is printed
                        whenever a word is claimed; --words is the same
  --rx-inputs <file>    write every file the run read (the Vite front end's production gate)
  --version, -v         rx-tsc's version, and the checker's

Exit status: 0 clean (warnings allowed), 1 ReactiveScript errors, 2 TypeScript errors or a module not checked.
`;
const argv = process.argv.slice(2);
const usage = m => { process.stderr.write(`rx-tsc: ${m}\n`); process.exit(2); };
if (argv.includes("--version") || argv.includes("-v")) { process.stdout.write(`Version ${versionText()}\n`); process.exit(0); }
if (argv.includes("--help") || argv.includes("-h")) { process.stdout.write(HELP); process.exit(0); }
for (const f of ["-b", "--build", "--init", "--showConfig", "--lsp", "--all", "--locale"]) if (argv.includes(f)) usage(`${f} is not one of rx-tsc's: run the project's own tsc for it`);

/** 11 CP-4d: a JavaScript module that imports an `.rx` module with no query gets the program's entry from the build — its
 *  one export the default, which mounts the program — while TypeScript reads the module's projection, every export of
 *  it: a name imported from it type-checked and was MISSING_EXPORT in the build (newcomer port, 2026-11-29). Each such
 *  name, where it is written. */
function namedEntryImports(files) {
  const out = [];
  for (const f of files) {
    if (!/\.[mc]?[jt]sx?$/.test(f) || /\.d\.[mc]?ts$/.test(f) || f.endsWith(".rx.tsx") || /[\\/]node_modules[\\/]/.test(f)) continue;
    let text; try { text = fs.readFileSync(f, "utf8"); } catch { continue; }
    // an import or a re-export clause holds no quote nor `;`: what is between `import`/`export` and `from "…"` is one
    // statement's
    for (const m of text.matchAll(/\b(import|export)\s+(type\s+)?([^;"'`]*?)\s*from\s*(["'])([^"'\n]+?)\4/g)) {
      const [, , typeOnly, clause, , spec] = m;
      if (typeOnly || !/\.rx$/.test(spec) || /\.d\.rx$/.test(spec)) continue;
      const braces = /\{([^}]*)\}/.exec(clause); if (!braces) continue;
      const at = m.index + m[0].indexOf(clause) + clause.indexOf("{") + 1;
      let off = 0;
      for (const part of braces[1].split(",")) {
        const name = /^\s*(?:type\s+)?([A-Za-z_$][\w$]*)/.exec(part), only = /^\s*type\s/.test(part);
        if (name && !only && name[1] !== "default") {
          const pos = at + off + part.indexOf(name[1]), before = text.slice(0, pos).split("\n");
          out.push({ file: f, line: before.length, column: before[before.length - 1].length + 1, message: `\`${name[1]}\` from ${JSON.stringify(spec)}: JavaScript that imports an .rx module with no query gets the program's entry, whose one export is its default (it mounts the program) — a component by its name is from ${JSON.stringify(spec + "?rx-lib")}, a route file's page from \`?rx-page\`; a fn or a server fn of an .rx module is .rx's own, and JavaScript does not call it: wrap a server fn where it is declared, \`export stories = query(server fn (kind: string) { … }, "stories")\` (12 SF-1d), and import what the wrapper answers from that .rx module` });
        }
        off += part.length + 1;
      }
    }
  }
  return out;
}

/** One check of the project: what it found, and the files it read that are the project's. */
function run() {
  const checker = new Checker({ overlay: overlay(), record: !!inputs });
  try {
    const cmd = checker.api.parseCommandLine(argv);
    const named = cmd.fileNames.length > 0;
    const project = cmd.options.project;
    const { project: _p, watch, ...given } = cmd.options;
    let errors = [...cmd.errors], cfg;
    if (project) { cfg = !named && fs.existsSync(project) ? (fs.statSync(project).isDirectory() ? path.join(project, "tsconfig.json") : project) : undefined; if (named || !cfg || !isFile(cfg)) usage(named ? "a project and files cannot both be given (TS5042)" : `there is no tsconfig.json at ${project} (TS5058)`); }
    else if (!named) { for (let d = process.cwd(); ; d = path.dirname(d)) { if (isFile(path.join(d, "tsconfig.json"))) { cfg = path.join(d, "tsconfig.json"); break; } if (path.dirname(d) === d) break; } if (!cfg) usage("there is no tsconfig.json here or above"); }
    const parsed = cfg ? readConfig(checker, cfg) : null;
    const options = { ...(parsed?.options ?? {}), ...given, allowArbitraryExtensions: true };
    if (parsed) errors.push(...parsed.errors);
    const roots = parsed ? parsed.roots : cmd.fileNames.map(f => isModule(f) ? f + ".tsx" : f);
    const pretty = options.pretty ?? !!process.stdout.isTTY;
    const { program, dispose } = checker.program({ roots, options, references: parsed?.references });
    let found, emitted, files, entryImports = [];
    try {
      files = program.getSourceFileNames();
      if (options.listFiles || options.listFilesOnly) process.stdout.write(files.map(f => f.endsWith(".rx.tsx") ? f.slice(0, -4) : f).join("\n") + "\n");
      found = options.listFilesOnly ? [] : diagnosticsOf(program, options, errors);
      if (!options.listFilesOnly) entryImports = namedEntryImports(files);
      if (!options.noEmit && !options.listFilesOnly) { const e = program.emit(); emitted = !e.emitSkipped;
        // a projection's JavaScript is `x.rx.js`, whatever `jsx` makes of a .tsx's name
        for (const f of e.emittedFiles) { const m = /\.rx\.jsx(\.map)?$/.exec(f); if (m && fs.existsSync(f)) fs.renameSync(f, f.slice(0, -m[0].length) + `.rx.js${m[1] ?? ""}`); }
         const more = e.diagnostics.map(plain); found.push(...more.filter(d => !found.some(x => x.code === d.code && x.file === d.file && x.start === d.start))); }
    } finally { dispose(); }
    process.stdout.write(report(found, { pretty }));
    const bad = found.filter(d => d.category === 1).length;
    for (const e of entryImports) process.stdout.write(`${path.relative(process.cwd(), e.file)}:${e.line}:${e.column} - error ENTRY_NAMED_IMPORT: ${e.message} (CP-4d)\n`);
    const rx = crateReport(checker, cfg, parsed, options, entryImports.length);
    // a module whose analysis failed was checked by nothing: said, and a failure of the run, never a clean one (ref/mutants:
    // a program with no node_modules above it printed the stack and exited 0)
    const broke = analyses().filter(a => a.result.error);
    for (const a of broke) process.stderr.write(`rx-tsc: ${path.relative(process.cwd(), a.file)}: not checked — its analysis failed: ${a.result.error}\n`);
    return { status: broke.length ? 2 : bad ? (options.noEmit || emitted ? 2 : 1) : rx ? 1 : 0, watch, files, cfg };
  } finally { checker.close(); }
}

if (inputs) process.on("exit", () => inputs.write());
let last;
try { last = run(); } catch (e) { if (e.code !== "RX_NO_CHECKER") throw e; process.stderr.write(`rx-tsc: ${e.message}\n`); process.exit(2); }
if (!last.watch) process.exitCode = last.status;
else {
  // --watch: the project's own files (and its tsconfig's folder, for one added) are looked at again twice a second
  const stamp = () => { const own = new Set([last.cfg, ...last.files.filter(f => !/[\\/]node_modules[\\/]/.test(f)).map(f => f.endsWith(".rx.tsx") ? f.slice(0, -4) : f), ...analyses().flatMap(a => (a.result.declarations ?? []).map(u => u.file))].filter(Boolean)); const dirs = new Set([...own].map(f => path.dirname(f))); const at = f => { try { return `${f}:${fs.statSync(f).mtimeMs}`; } catch { return `${f}:-`; } }; return [...own, ...dirs].map(at).join("\n"); };
  let seen = stamp();
  const say = () => process.stdout.write(`[${new Date().toLocaleTimeString()}] Watching for file changes.\n`);
  say();
  setInterval(() => { const now = stamp(); if (now === seen) return; analysis.forget(); require("../src/declarations.js").forget(); require("../src/generate.js").forget(); try { last = run(); } catch (e) { process.stderr.write(`rx-tsc: ${e.stack ?? e}\n`); } seen = stamp(); say(); }, 500);
}
