// 09 MO-8l (re-check 10's C, 2026-12-05): every export of a package the benchmark installs has a row in its draft, or a
// reason the draft says. Re-check 10 met two drafts that left out what an app imports first, and said nothing: solid-i18next's
// `useTranslation` (its row named a type, `i18n`, by its bare name, TypeScript refused the row, and the line that said so
// was a comment the message did not read) and dayjs's default import (an `export =` module: TypeScript lists the namespace's
// members as its exports, and the callable itself had no row). A draft is checked here against the module's own exports,
// read from its types by TypeScript (tsrs) apart from the drafter: each is a row (`export … name`, a method's
// `export fn name.m`) or is named by a comment of the draft that says why it is not one (`// left out, …: export fn name`,
// `// name is a class that is not constructed …`). The modules are the drafts the benchmark's run wrote for the packages
// bench/package.json installs (bench/.out/ws/node_modules/.rx-types); run after `node bench/run.mjs`.
// bench/drafts-complete.json records the count and each export with neither; `--check` (scripts/ci) fails on one that is
// not recorded and on a recorded one that has a row or a reason now (a ratchet toward none); `--record` writes it.
//   node bench/drafts-complete.mjs [--check | --record] [--only <spec part>]     DC_TOOLS=<checkout>: that checkout's drafts and tools
import { existsSync, readFileSync, readdirSync, writeFileSync } from "node:fs";
import { createRequire } from "node:module";
import { fileURLToPath } from "node:url";
import path from "node:path";

const here = path.dirname(fileURLToPath(import.meta.url));
// DC_TOOLS=<a checkout>: that checkout's drafts and its rx-declare (a before/after count); the record is this one's
const repo = process.env.DC_TOOLS ? path.resolve(process.env.DC_TOOLS) : path.resolve(here, "..");
// --install <dir>: another install (its package.json and node_modules, drafts made fresh): a review's packages
const install = (i => i >= 0 ? path.resolve(process.argv[i + 3]) : undefined)(process.argv.slice(2).indexOf("--install"));
const ws = install ?? path.join(repo, "bench/.out/ws");
const drafts = path.join(ws, "node_modules/.rx-types");
const RECORD = path.join(here, "drafts-complete.json");
const args = process.argv.slice(2), flag = n => args.includes(n), opt = n => { const i = args.indexOf(n); return i >= 0 ? args[i + 1] : undefined; };
const require_ = createRequire(import.meta.url);
const { open } = require_(path.join(repo, "tooling/rx-language-server/src/ts-api.js"));

if (!existsSync(drafts) && !install) { console.log(`✗ no drafts at ${path.relative(repo, drafts)}: run node bench/run.mjs first`); process.exit(1); }
const pkg = JSON.parse(readFileSync(install ? path.join(install, "package.json") : path.join(repo, "bench/package.json"), "utf8")), deps = new Set(Object.keys({ ...pkg.dependencies, ...pkg.devDependencies }));
const top = spec => spec.split("/").slice(0, spec[0] === "@" ? 2 : 1).join("/");
const walk = d => readdirSync(d, { withFileTypes: true }).flatMap(e => e.isDirectory() ? walk(path.join(d, e.name)) : e.name.endsWith(".d.rx") ? [path.join(d, e.name)] : []);
const t0 = Date.now();
const only = s => !opt("--only") || s.includes(opt("--only"));
const specs = (existsSync(drafts) && !install ? walk(drafts) : []).map(f => [path.relative(drafts, f).replace(/\.d\.rx$/, ""), f]).filter(([s]) => deps.has(top(s)) && only(s)).sort();
// A package the benchmark installs that no program of it imports has no draft there: it is drafted here, as `npx
// rx-declare <spec>` drafts it — but for these, set apart with the reason (counted as such): the language's own runtime,
// which an `.rx` module does not import as a library, and the tools that build and test (no app imports them)
const APART = {
  "the language's own runtime (an .rx module's Solid is the language's, not a library's)": ["solid-js", "@solidjs/web", "@solidjs/signals", "@solidjs/universal", "@solidjs/compiler"],
  "a tool that builds or tests an app, which no module of the app imports": ["vite", "@solidjs/vite-plugin", "rolldown", "playwright", "typescript", "@happy-dom/global-registrator", "filesystem-routing"],
};
const apart = new Map(Object.entries(APART).flatMap(([why, ps]) => ps.map(p => [p, why])));
const drafted = new Set(specs.map(([s]) => top(s)));
// (a package that exports its modules by subpath and has no root module, `@tiptap/pm`: each subpath is a module)
const subpaths = d => { try { const ex = JSON.parse(readFileSync(path.join(ws, "node_modules", d, "package.json"), "utf8")).exports; return ex && typeof ex === "object" && !Array.isArray(ex) && !("." in ex) ? Object.keys(ex).filter(k => k.startsWith("./") && !k.includes("*") && !/\.json$/.test(k)).map(k => `${d}/${k.slice(2)}`) : []; } catch { return []; } };
const undrafted = [...deps].filter(d => !drafted.has(d) && !apart.has(d) && only(d)).sort().flatMap(d => subpaths(d).length ? subpaths(d) : [d]);
const declareJs = path.join(repo, "tooling/rx-language-server/bin/declare.js");
const { spawn } = await import("node:child_process");
const fresh = new Map();   // spec → { text } | { said }: the draft the command writes, or what it says where it writes none
await Promise.all(Array.from({ length: Math.min(6, undrafted.length) }, async () => {
  for (let d; (d = undrafted.shift()) !== undefined;) await new Promise(res => {
    const c = spawn(process.execPath, [declareJs, d], { cwd: ws, stdio: ["ignore", "pipe", "pipe"] }); let o = "", e = "";
    c.stdout.on("data", x => { o += x; }); c.stderr.on("data", x => { e += x; });
    c.on("close", code => { fresh.set(d, code === 0 && o.trim() ? { text: o } : { said: (e || o).trim().split("\n").filter(l => /rx-declare/.test(l)).slice(0, 2).join(" | ") || `exit ${code}` }); res(); });
  });
}));

const ROW = /^(?:export|extend)\s+(?:(?:pure|reads|server|client|declare)\s+)*(?:fn|class|const|component|type|context|error)\s+([\w$]+)/;
const out = { modules: 0, exports: 0, rows: 0, reasons: 0, missing: {} };
const out0 = { apart: [...apart].filter(([p]) => deps.has(p) && only(p)).length, said: {} };
for (const [spec, f] of fresh) if (f.said) out0.said[spec] = f.said;
for (const [spec, file] of [...specs, ...[...fresh].filter(([, f]) => f.text).map(([s, f]) => [s, f])]) {
  const text = typeof file === "string" ? readFileSync(file, "utf8") : file.text, lines = text.split("\n");
  const rows = new Set(lines.map(l => ROW.exec(l)?.[1]).filter(Boolean));
  // (what a comment says of a name: not a TODO beside its row, nor the draft's own header)
  const said = lines.filter(l => l.startsWith("//") && !/^\/\/ TODO /.test(l) && !/^\/\/@ (generated|for) /.test(l)).join("\n");
  let names;
  const T = open(spec, ws);
  try {
    if (!T.mod) { out.missing[spec] = ["(no types: TypeScript finds none from the workspace)"]; continue; }
    const { ts, checker } = T;
    names = checker.getExportsOfModule(T.mod).map(s => s.name).filter(n => n !== "__esModule");
    // `export =` of a value is the module's default to an import (`import d from "m"`)
    const sf = T.mod.declarations?.find(d => ts.isSourceFile(d)), eq = sf?.statements.find(x => ts.isExportAssignment(x) && x.isExportEquals);
    if (eq) { const s = checker.getSymbolAtLocation(eq.expression), t = s && (s.flags & ts.SymbolFlags.Alias ? checker.getAliasedSymbol(s) : s); if (t && t.flags & ts.SymbolFlags.Value && !names.includes("default")) names.push("default"); }
  } finally { T.dispose(); }
  out.modules++;
  const miss = [];
  for (const n of new Set(names)) {
    out.exports++;
    if (rows.has(n)) { out.rows++; continue; }
    // (a row the draft wrote and TypeScript refused is the draft's own failure, not a reason: solid-i18next's
    // `useTranslation` named `i18n` bare — counted with the missing, by its own mark)
    if (new RegExp(`^// left out, TypeScript does not hold it against the module \\(TY-6\\): export (?:(?:pure|reads|server|client) )*(?:fn|class|const|component) ${n.replace(/\$/g, "\\$")}\\b`, "m").test(text)) { miss.push(`${n} (left out: TypeScript refused the row the draft wrote)`); continue; }
    if (new RegExp(`(^|[^\\w$.])${n.replace(/\$/g, "\\$")}(?![\\w$])`).test(said)) { out.reasons++; continue; }
    miss.push(n);
  }
  if (miss.length) out.missing[spec] = miss;
}
const missing = Object.entries(out.missing).flatMap(([s, ns]) => ns.map(n => `${s}#${n}`));
for (const [spec, why] of Object.entries(out0.said)) missing.push(`${spec}#(no draft: ${why.slice(0, 160)})`);
console.log(`drafts-complete: ${specs.length} drafts the benchmark wrote and ${[...fresh.values()].filter(f => f.text).length} drafted here for packages it installs and imports nowhere (${out0.apart} set apart, with the reason: the language's runtime, build tools); ${out.modules} modules read, ${out.exports} exports: ${out.rows} with a row, ${out.reasons} with a reason the draft says, ${missing.length} with neither (${((Date.now() - t0) / 1000).toFixed(0)} s)`);
for (const [spec, why] of Object.entries(out0.said)) console.log(`  ${spec}: no draft — ${why.slice(0, 200)}`);
for (const [s, ns] of Object.entries(out.missing).slice(0, Number(opt("--show") ?? 40))) console.log(`  ${s}: ${ns.slice(0, 12).join(", ")}${ns.length > 12 ? ` (+${ns.length - 12})` : ""}`);
if (flag("--record")) { writeFileSync(RECORD, JSON.stringify({ modules: out.modules, exports: out.exports, rows: out.rows, reasons: out.reasons, missing: missing.length, list: missing, why: "bench/drafts-complete.mjs: each export listed has no row in its package's draft and no reason the draft says (a ratchet toward none)" }, null, 1) + "\n"); console.log(`recorded ${path.relative(repo, RECORD)}`); }
if (flag("--check")) {
  const rec = existsSync(RECORD) ? JSON.parse(readFileSync(RECORD, "utf8")) : { list: [] };
  const fresh = missing.filter(k => !rec.list.includes(k)), healed = rec.list.filter(k => !missing.includes(k) && specs.some(([s]) => k.startsWith(`${s}#`)));
  console.log(fresh.length ? `✗ ${fresh.length} export(s) with neither a row nor a reason, not recorded in bench/drafts-complete.json:\n${fresh.map(k => `    ${k}`).join("\n")}` : "✓ no export without a row or a reason that bench/drafts-complete.json does not record");
  if (healed.length) console.log(`✗ ${healed.length} recorded export(s) have a row or a reason now — take them off (--record):\n${healed.slice(0, 20).map(k => `    ${k}`).join("\n")}`);
  process.exit(fresh.length || healed.length ? 1 : 0);
}
process.exit(0);
