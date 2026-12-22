#!/usr/bin/env node
// rx-tsc checks the project with the tsrs content mapper and a separate host program.
//
// Report RX first. Recovering a broken declaration can cause additional
// TypeScript diagnostics in every module that uses it. Keep both reports.
const path = require("node:path");
process.argv = process.argv.filter(a => a !== "--rx-tsrs");
// TY-1d: `--rx-inputs <file>` writes, on exit, every file the run read (its content's hash, as read), every path it
// looked for and did not find, and every directory it listed (its names): the Vite front end's production gate is stale
// exactly when one of them is different now, whatever the mtimes say. Not tsc's flag.
const inputs = (() => {
  const at = process.argv.indexOf("--rx-inputs"); if (at < 0) return null;
  const out = process.argv[at + 1]; process.argv.splice(at, 2);
  return require("../src/inputs.js").record(out);
})();
const { guideUrl } = require("../src/index.js");
const { isSignature } = require("../src/boundary.js");

// MO-8j: `--rx-strict` (or `"reactivescript": { "strict": true }` in the tsconfig): every row of a declaration the program
// imports must be verified by rx-verify (its record beside it) or say `trusted` (UNVERIFIED_ROW, TY-7). Not tsc's flag.
const staticFlag = process.argv.includes("--rx-static");
const strictFlag = staticFlag || process.argv.includes("--rx-strict");
process.argv = process.argv.filter(a => a !== "--rx-strict" && a !== "--rx-static");
// E-5a: `--rx-whole-program` checks the crate's rows as a `wholeProgram` build does — each program from its entry (an .rx
// module no other imports), the loaded modules as the whole program — with `--rx-hosts <file>`, a JSON list of the modules
// a JS host imports with ?rx-lib (what the Vite front end found). TypeScript's own check is the same either way.
const wholeFlag = process.argv.includes("--rx-whole-program");
let hostList = [];
{ const at = process.argv.indexOf("--rx-hosts");
  if (at >= 0) { inputs?.ignore(process.argv[at + 1]); try { hostList = JSON.parse(require("node:fs").readFileSync(process.argv[at + 1], "utf8")); } catch (e) { process.stderr.write(`rx-tsc: --rx-hosts ${process.argv[at + 1]}: ${e.message}\n`); process.exit(2); } process.argv.splice(at, 2); } }
process.argv = process.argv.filter(a => a !== "--rx-whole-program");
const watching = process.argv.some((arg, i) => ["--watch", "-w"].includes(arg) && process.argv[i + 1] !== "false");
if (process.argv.some(arg => ["--version", "-v", "--help", "-h", "--all"].includes(arg))) {
  const binary = require("../src/native.js").backend().binary;
  const result = require("node:child_process").spawnSync(binary, process.argv.slice(2), { stdio: "inherit" });
  process.exit(result.status ?? 70);
}
function printReport({ lines, errors, codes }, code) {
  for (const l of lines) process.stdout.write(l);
  if (errors) {
    process.stdout.write(summary(errors, codes));
    if (!code) process.exitCode = 1;
  }
}
const summary = (errors, codes) => `\nFound ${errors} ReactiveScript error${errors === 1 ? "" : "s"}.\n` + [...codes].map(c => `${c}: why, and the fix — ${guideUrl(c)}\n`).join("");

/** The checks TypeScript does not make, over `all` (each `.rx` module of the program with its analysis): the crate's
 *  diagnostics, MO-8f pins, MO-8j strict rows, TY-6 boundaries, the G9 split host view. Its lines, as `file:line:col -
 *  error CODE: message`; Reads the tsconfig
 *  and the declarations as they are now, so a watch rebuild calls it again. */
function rxReport(all, native) {
  let errors = 0;
  const codes = new Set(), lines = [];
  const out = text => lines.push(text);
  // per module, as the editor has them; or, whole-program, from each program's entry
  let crateDiags = all.map(({ file, result }) => ({ file, diagnostics: result.diagnostics ?? [] }));
  if (wholeFlag) {
    const { checkProgram } = require("../src/rxc.js");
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
  for (const { file, diagnostics } of crateDiags) {
    for (const d of diagnostics) {
      errors++;
      codes.add(d.code);
      const where = d.range ? `${d.range.start.line}:${d.range.start.column + 1}` : "1:1";
      out(`${path.relative(process.cwd(), file)}:${where} - error ${d.code}: ${d.message} (${d.rule})\n`);
    }
  }
  // MO-8l (2026-12-14, after review): a refusal a project accepted as advice (`"reactivescript": { "drafts": "advice" }`)
  // is printed, every one, and counted; under strict declarations it is an error (`drafts` cannot loosen MO-8j)
  const draftAdvice = [], draftBy = new Set(), advised = new Set();
  for (const { file, result } of all) {
    if (result.drafts) draftBy.add(result.drafts);
    for (const d of result.advice ?? []) {
      if (d.code === "DRAFT_UNDECIDED") draftAdvice.push({ file: d.file ?? file, d });
      // Advice passes the types and leaves an old answer, a lost edit or a page that looks idle, so every one is printed,
      // once. It fails no check, whatever the declarations' strictness.
      else {
        const where = d.range ? `${d.range.start.line}:${d.range.start.column + 1}` : "1:1";
        advised.add(`${path.relative(process.cwd(), d.file ?? file)}:${where} - warning ${d.code}: ${d.message} (${d.rule})\n`);
      }
    }
  }
  for (const line of advised) out(line);
  const draftLines = draftAdvice.map(({ file, d }) => `${path.relative(process.cwd(), file)}:${d.range ? `${d.range.start.line}:${d.range.start.column + 1}` : "1:1"} - LEVEL DRAFT_UNDECIDED: ${d.message} (${d.rule})\n`);
  // TY-6: each .d.rx against the JS module it declares
  const { cfg, parsed } = native;
  const options = parsed.options;
  // TY-1d: what a folder's listing counts for the gate — the files this project's program can hold
  if (parsed && !watching) inputs?.takes([".ts", ".tsx", ".mts", ".cts", ".rx", ...(options.allowJs ? [".js", ".jsx", ".mjs", ".cjs"] : []), ...(options.resolveJsonModule ? [".json"] : [])]);
  // MO-8f, MO-8j, TY-6 cover the declarations the program consumed — as the crate's loader resolved each import, from
  // the module that wrote it (`declarations` in each analysis: the declaration, its importer, the import's text) — and
  // every .d.rx the tsconfig names itself (a package that ships only declarations, or a declaration audited on its
  // own). A .d.rx that only sits beside a module, imported by nothing, is not the program's.
  const uses = [];
  for (const a of all) for (const u of a.result.declarations ?? []) if (!uses.some(x => x.file === u.file && x.importer === u.importer && x.spec === u.spec)) uses.push(u);
  // a .d.rx the tsconfig names that is a module signature the compiler printed (MO-3: an RX package's dist/*.d.rx, by
  // the loader's provenance or its grammar, as TY-6 tells it) is not a declaration of JavaScript: it has no pins, rows
  // to verify or boundary to check. One the loader consumed as a JS declaration (`uses`) is checked whatever it is
  // (2026-12-14: strict mode read the tracker's packages' signatures as JS declarations, failed to parse `fixed`, threw)
  const signatures = new Set(all.flatMap(a => (a.result.signatures ?? []).map(f => path.resolve(f))));   // TY-6: the loader's provenance
  const consumed = new Set(uses.map(u => path.resolve(u.file)));
  const namedDecls = [...new Set((parsed?.fileNames ?? []).filter(f => f.endsWith(".d.rx")).map(f => path.resolve(f)))].filter(f => consumed.has(f) || !isSignature(f, signatures));
  const importers = new Map();
  for (const u of uses) importers.set(path.resolve(u.file), [...(importers.get(path.resolve(u.file)) ?? []), u.importer]);
  for (const f of namedDecls) if (!importers.has(f)) importers.set(f, []);
  // MO-8f: a declaration pinned to the version of the package it was written for, as each importer resolves it
  const { checkPins } = require("../src/versions.js");
  const pinned = new Set(importers.keys());
  for (const f of pinned) for (const p of checkPins(f, importers.get(f))) {
    errors++;
    codes.add("DECLARATION_VERSION");
    out(`${path.relative(process.cwd(), f)}:${p.line}:1 - error DECLARATION_VERSION: ${p.message} (MO-8f)\n`);
  }
  // MO-8j, TY-7: strict declarations
  // the setting is the tsconfig's own, or the nearest one up its `extends` (TypeScript merges only what it knows, so a
  // shared base that sets it would otherwise be passed over in silence)
  const strictOf = (file, seen = new Set()) => {
    if (!file || seen.has(file)) return undefined; seen.add(file);
    const config = native.readConfig(file); if (!config) return undefined;
    if (config.reactivescript?.strict !== undefined) return !!config.reactivescript.strict;
    for (const ext of [].concat(config.extends ?? []).reverse()) {   // a later entry overrides an earlier one, as tsc's
      let base;
      if (ext.startsWith(".") || path.isAbsolute(ext)) { base = path.resolve(path.dirname(file), ext); if (!require("node:fs").existsSync(base)) base += ".json"; }
      else { try { base = require.resolve(ext, { paths: [path.dirname(file)] }); } catch { try { base = require.resolve(ext + ".json", { paths: [path.dirname(file)] }); } catch {} } }
      const found = strictOf(base, seen); if (found !== undefined) return found;
    }
    return undefined;
  };
  const strict = strictFlag || !!strictOf(cfg);
  for (const l of draftLines) {
    if (strict) { errors++; codes.add("DRAFT_UNDECIDED"); out(l.replace("LEVEL", "error").replace(/ \(MO-8l\)\n$/, "; strict declarations refuse it (MO-8j)\n")); }
    else out(l.replace("LEVEL", "warning"));
  }
  if (draftLines.length && !strict) out(`rx-tsc: ${draftLines.length} refusal${draftLines.length === 1 ? "" : "s"} resting on generated drafts accepted as DRAFT_UNDECIDED advice, because ${[...draftBy].map(f => path.relative(process.cwd(), f) || f).join(", ")} chooses \`drafts: "advice"\` (MO-8l); each is printed above\n`);
  if (strict) {
    const seen = new Set();
    for (const { file, result } of all) for (const row of require("../src/strict.js").hostTrust(file, result)) {
      const key = JSON.stringify(row);
      if (!row.reason || seen.has(key)) continue;
      seen.add(key);
      errors++;
      codes.add(row.code);
      out(`${path.relative(process.cwd(), row.file)}:${row.line}:1 - error ${row.code}: ${row.name}: ${row.reason} (TY-7)\n`);
    }
  }
  if (strict) for (const f of pinned) for (const u of require("../src/strict.js").checkStrict(f, importers.get(f), staticFlag)) {
    errors++;
    const code = u.code ?? "UNVERIFIED_ROW";
    codes.add(code);
    out(`${path.relative(process.cwd(), u.file)}:${u.line}:1 - error ${code}: ${u.message} (TY-7)\n`);
  }
  const scope = { uses, named: namedDecls, signatures };
  const boundaries = native.boundaries(scope);
  for (const b of boundaries) {
    errors++;
    codes.add("DECLARATION_MISMATCH");
    out(`${path.relative(process.cwd(), b.file)}:${b.line}:1 - error DECLARATION_MISMATCH: ${b.name ? `${b.name}: ` : ""}${b.message} (TY-6)\n`);
  }
  // G9 split: a JS/TS host file sees JavaScript's view of a split package (the program itself reads projections), checked
  // with the program tsc built (its roots, and its options: the tsconfig's with the command line's), else the tsconfig's
  const hosts = native.hostViews();
  for (const h of hosts) {
    errors++;
    out(`${path.relative(process.cwd(), h.file)}:${h.line}:${h.column} - error ${h.code ? `TS${h.code}` : "rx-tsc"}: ${h.message}\n`);
  }
  // the declarations read: the program's (as above) and every `.d.rx` the crate read for a module (its cache inputs: an
  // installed package's `dist/index.d.rx` found by its `reactivescript` condition is one)
  const read = all.flatMap(a => (a.result.inputs ?? []).map(x => String(x).replace(/^\0[^:]*:/, "")).filter(f => f.endsWith(".d.rx")));
  return { lines, errors, codes, declarations: [...new Set([...importers.keys(), ...read.map(f => path.resolve(f))])] };
}

// The local files a declaration's verification records (`lib.verified.json`, `lib.browser.verified.json`) were made
// against (their `dependency <path>` inputs, relative to the declaration's real folder): an edit to one stales the record.
function verifiedDependencies(declarations) {
  const fs = require("node:fs"), out = new Set();
  for (const d of declarations) for (const rec of [".verified.json", ".browser.verified.json"]) {
    try {
      const at = d.replace(/\.d\.rx$/, rec), dir = fs.realpathSync(path.dirname(d));
      const inputs = JSON.parse(fs.readFileSync(at, "utf8")).inputs ?? {};
      for (const k of Object.keys(inputs)) if (k.startsWith("dependency ")) out.add(path.resolve(dir, k.slice("dependency ".length)));
    } catch {}
  }
  return [...out];
}

function run(track) {
  let count;
  try {
    const checked = require("../src/tsrs.js").check(process.argv.slice(2), rxReport, track);
    process.exitCode = checked.count ? 2 : 0;
    printReport(checked.report, process.exitCode);
    process.stdout.write(checked.output);
    count = checked.count + checked.report.errors;
    if (track) {
      for (const f of checked.report.declarations) track.declaration(f);
      for (const f of verifiedDependencies(checked.report.declarations)) track.file(f);
    }
  } catch (e) {
    process.stdout.write("rx-tsc: the ReactiveScript checks threw: " + String(e?.stack ?? e).split("\n").slice(0, 3).join(" | ") + "\n");
    process.exitCode = 70;
    count = 1;
  } finally { inputs?.write(); }
  if (watching) process.stdout.write(`Found ${count} error${count === 1 ? "" : "s"}. Watching for file changes.\n`);
}
if (watching) require("../src/watch.js").watch(run);
else run();
