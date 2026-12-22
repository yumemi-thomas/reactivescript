// Generated mode's drafts, made by the tooling with no person involved (bench/misuse/README.md, "Declaration modes"):
//   node generate.cjs <stageDir> <entries.json> <locals.json>
// - a package: MO-8l's own path, `ensureDeclarations(entry)` (src/generate.js), which writes the types-only draft to the
//   stage's node_modules/.rx-types, exactly as rx-tsc, the language server and the Vite plugin do before a build;
// - the app's own JS module (MO-8l drafts packages only): the rx-declare CLI itself, run where the module is, as a
//   developer would run it (`rx-declare ./x.js --out x.d.rx`: the app's imports, evidence from the module's code, nothing
//   run). Its output is taken as written, with its own `//@ generated … (rx-declare)` line (2026-12-14, after review: this
//   script used to call the drafting function and prepend a header of its own, which the CLI did not write).
// Prints `{ packages: [...], locals: [...], drafts: { file: text } }`.
const fs = require("node:fs");
const path = require("node:path");
const ls = path.resolve(__dirname, "../../../tooling/rx-language-server");
const { ensureDeclarations } = require(path.join(ls, "src/generate.js"));
const { spawnSync } = require("node:child_process");
const [dir, entriesJson, localsJson, again] = process.argv.slice(2);
const entries = JSON.parse(entriesJson), locals = JSON.parse(localsJson);
const res = { packages: [], locals: [], drafts: {} };
for (const e of entries) for (const r of ensureDeclarations(e)) res.packages.push({ ...r, file: r.file && path.relative(dir, fs.realpathSync(r.file)) });
// `redraft` (after a case's edits): the drafting tools run again over the edited program, as they would for a developer.
// A package draft is redone by `ensureDeclarations` when the program imports a name its `//@ covers` line does not (what
// rx-tsc's language server and the Vite plugin do before a build); the app's own JS module's draft is redone by running
// rx-declare again, the command NOT_EXPORTED names for a generated draft. A local draft is written only when the new one
// differs (status "redrafted"; "current" otherwise).
if (again === "redraft") {
  for (const l of locals) {
    const r = spawnSync(process.execPath, [path.join(ls, "bin/declare.js"), l.spec, "--app", dir], { cwd: l.from, encoding: "utf8", maxBuffer: 1 << 26 });
    if (r.status !== 0) { res.locals.push({ spec: l.spec, file: path.relative(dir, l.file), status: "failed", reason: (r.stderr || `exit ${r.status}`).slice(0, 600) }); continue; }
    const was = fs.existsSync(l.file) ? fs.readFileSync(l.file, "utf8") : null;
    if (was === r.stdout) { res.locals.push({ spec: l.spec, file: path.relative(dir, l.file), status: "current" }); continue; }
    fs.writeFileSync(l.file, r.stdout);
    res.locals.push({ spec: l.spec, file: path.relative(dir, l.file), status: "redrafted", cli: "rx-declare" });
  }
  process.stdout.write(JSON.stringify(res)); process.exit(0);
}
for (const l of locals) {
  const r = spawnSync(process.execPath, [path.join(ls, "bin/declare.js"), l.spec, "--out", path.basename(l.file), "--app", dir], { cwd: l.from, encoding: "utf8", maxBuffer: 1 << 26 });
  if (r.status === 0 && fs.existsSync(l.file)) res.locals.push({ spec: l.spec, file: path.relative(dir, l.file), status: "written", cli: "rx-declare", notes: (r.stderr || "").trim().split("\n").filter(Boolean) });
  else res.locals.push({ spec: l.spec, file: path.relative(dir, l.file), status: "failed", reason: (r.stderr || r.stdout || `exit ${r.status}`).slice(0, 600) });
}
const walk = d => { if (!fs.existsSync(d)) return; for (const e of fs.readdirSync(d, { withFileTypes: true })) { const p = path.join(d, e.name); if (e.isDirectory()) walk(p); else if (p.endsWith(".d.rx")) res.drafts[path.relative(dir, p)] = fs.readFileSync(p, "utf8"); } };
walk(path.join(dir, "node_modules/.rx-types"));
for (const l of res.locals) if (fs.existsSync(path.join(dir, l.file))) res.drafts[l.file] = fs.readFileSync(path.join(dir, l.file), "utf8");
process.stdout.write(JSON.stringify(res));
