#!/usr/bin/env node
// `pnpm run parse:all`: every `.rx` and `.d.rx` file under the repository, found on disk (not from git, so files not
// yet added are read too), parsed by this grammar and by the compiler's own parser (`rxc parse`), and compared.
//
//   - A file rxc reads as a module or a declaration file must parse here with no ERROR or MISSING node: that is a bug
//     in this grammar (parse.rs is the language), and the check fails.
//   - A file rxc refuses (a negative fixture, an old workspace) is listed by whether this grammar also reports an
//     error: diagnostics this grammar keeps, and inputs it reads more loosely than parse.rs (it does not check what
//     parse.rs refuses after reading, such as an overload's agreement or `effect changes ()`).
//   - A compiler-printed module signature (`rxc build --lib`'s dist/*.d.rx, MO-3/MO-9: JSON rows, `origin` lines,
//     escaped rows) is a format of its own that this grammar does not read; such files are counted apart, not failed.
//
// Files are classed by where they are: `output` under a folder the repository's .gitignore files name as generated
// or a cache (dist, .out, .cache, .work, .test, .scratch, .upstream) or a `*.noindex` scratch folder; `source`
// elsewhere. Both are checked; the class only groups the report. Skipped entirely: .git, node_modules, Cargo's target.
//
// Usage: node scripts/parse-all.mjs [--root dir] [--rxc path] [--json out.json] [--list]
// Needs the crate's rxc (`cargo build --release` in compiler/, or RXC=path) and this package's tree-sitter CLI.
import { spawnSync } from "node:child_process";
import { existsSync, mkdtempSync, readdirSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import path from "node:path";
import { fileURLToPath } from "node:url";

const here = path.dirname(path.dirname(fileURLToPath(import.meta.url)));
const args = process.argv.slice(2);
const opt = name => { const i = args.indexOf(name); return i >= 0 ? args[i + 1] : undefined; };
const root = path.resolve(opt("--root") ?? path.join(here, "../.."));
const rxc = path.resolve(opt("--rxc") ?? process.env.RXC ?? path.join(root, "compiler/target/release/rxc"));
if (!existsSync(rxc)) { console.error(`parse:all: no rxc at ${rxc} (cargo build --release in compiler/, or RXC=path)`); process.exit(2); }

const SKIP = new Set([".git", "node_modules", "target"]);
const OUTPUT = new Set(["dist", ".out", ".cache", ".work", ".test", ".scratch", ".upstream"]);
const files = [];
(function walk(dir) {
  let entries;
  try { entries = readdirSync(dir, { withFileTypes: true }); } catch { return; }
  for (const e of entries) {
    if (e.isDirectory()) { if (!SKIP.has(e.name)) walk(path.join(dir, e.name)); }
    else if (e.isFile() && e.name.endsWith(".rx")) files.push(path.relative(root, path.join(dir, e.name)));
  }
})(root);
files.sort();
const classOf = f => f.split(path.sep).slice(0, -1).some(s => OUTPUT.has(s) || s.endsWith(".noindex")) ? "output" : "source";

const scratch = mkdtempSync(path.join(tmpdir(), "rx-parse-all-"));
try {
  const list = path.join(scratch, "files.txt");
  writeFileSync(list, files.map(f => path.join(root, f)).join("\n") + "\n");
  // the compiler's verdict: `path \t ok \t module|declarations|signature`, or `path \t error \t [line, col] \t message`
  const r = spawnSync(rxc, ["parse", "--stdin"], { timeout: 120_000, killSignal: "SIGKILL", input: files.map(f => path.join(root, f)).join("\n"), encoding: "utf8", maxBuffer: 1 << 28 });
  if (r.error || r.status > 1) { console.error(`parse:all: rxc parse failed: ${r.error ?? r.stderr}`); process.exit(2); }
  const rx = new Map(r.stdout.split("\n").filter(Boolean).map(l => { const [f, v, ...rest] = l.split("\t"); return [path.relative(root, f), { ok: v === "ok", kind: v === "ok" ? rest[0] : "rejected", why: rest.join(" ") }]; }));
  // this grammar's: tree-sitter prints only the files with an ERROR or MISSING node under -q
  const t = spawnSync("npx", ["--no-install", "tree-sitter", "parse", "-q", "-s", "--paths", list], { cwd: here, encoding: "utf8", maxBuffer: 1 << 28 });
  const ts = new Map();
  for (const line of (t.stdout + t.stderr).split("\n")) {
    const m = /^(\S.*?)\s+\tParse:.*?(\((?:ERROR|MISSING)[^)]*\))\s*$/.exec(line);
    if (m) ts.set(path.relative(root, m[1].trim()), m[2]);
  }
  if (!/Total parses: (\d+)/.test(t.stdout + t.stderr)) { console.error(`parse:all: tree-sitter parse failed:\n${t.stderr}`); process.exit(2); }

  const count = {};
  const wrong = [], loose = [];
  for (const f of files) {
    const v = rx.get(f) ?? { ok: false, kind: "unread", why: "rxc printed nothing" };
    const key = `${classOf(f)} ${v.kind} ${ts.has(f) ? "error" : "ok"}`;
    count[key] = (count[key] ?? 0) + 1;
    if (v.ok && v.kind !== "signature" && ts.has(f)) wrong.push(`${f}  ${ts.get(f)}`);
    if (!v.ok && !ts.has(f)) loose.push(`${f}  (rxc: ${v.why})`);
  }
  const rows = Object.entries(count).sort(([a], [b]) => a.localeCompare(b));
  console.log(`parse:all: ${files.length} .rx/.d.rx files under ${root}`);
  console.log("  class   rxc reads as   tree-sitter   files");
  for (const [k, n] of rows) { const [c, kind, tsv] = k.split(" "); console.log(`  ${c.padEnd(7)} ${kind.padEnd(14)} ${tsv.padEnd(13)} ${n}`); }
  const sig = rows.filter(([k]) => k.includes(" signature ")).reduce((n, [, x]) => n + x, 0);
  if (sig) console.log(`  (${sig} compiler-printed signatures: a format this grammar does not read, counted apart)`);
  if (args.includes("--list") && loose.length) console.log(`\nrefused by rxc, read by tree-sitter (${loose.length}):\n${loose.map(l => `  ${l}`).join("\n")}`);
  if (opt("--json")) writeFileSync(opt("--json"), JSON.stringify({ root, files: files.length, count, wrong, loose }, null, 2) + "\n");
  if (wrong.length) {
    console.log(`\nread by rxc, not by tree-sitter (${wrong.length}): a grammar bug each\n${wrong.map(l => `  ${l}`).join("\n")}`);
    process.exit(1);
  }
  console.log("\nevery module and declaration file rxc reads parses here with no ERROR or MISSING node");
} finally {
  rmSync(scratch, { recursive: true, force: true });
}
