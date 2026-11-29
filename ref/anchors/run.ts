// spec/99 *Where a diagnostic is*: one program for each diagnostic code the scenarios give, with where the diagnostic is
// placed — its line, and its anchor (column, end, and the text it covers), or none. Held here against ref/; the crate
// is held to the same file by compiler/tests/positions.rs (`every_code_is_placed_on_its_anchor`), so the two place
// every code alike, and a moved anchor fails both.
// Usage: node --experimental-strip-types ref/anchors/run.ts [--write]     (--write: record cases.json from the scenarios)
import { readdirSync, readFileSync, writeFileSync, existsSync, statSync } from "node:fs";
import { join } from "node:path";
import { fileURLToPath } from "node:url";
import { parseScenario } from "../src/scenario.ts";
import { loadModules, joinPath } from "../src/modules.ts";
import { checkModules } from "../src/check.ts";
import type { Diagnostic } from "../src/errors.ts";

const root = fileURLToPath(new URL("../..", import.meta.url));
const out = join(root, "ref/anchors/cases.json");
type Case = { code: string; from: string; entry: string; files: Record<string, string>; conformance: boolean; spa?: boolean; whole?: boolean; hosts?: string[]; advice?: boolean; file: string; line: number; col: number | null; end: [number, number] | null; text: string | null };

/** What a diagnostic covers of its file: the text from its column to its end (lines as a position counts them). */
function covered(src: string, d: Diagnostic): string | null {
  if (d.col === undefined || !d.end) return null;
  const lines = src.split(/\r\n|\r|\n/), bom = src.charCodeAt(0) === 0xfeff ? 1 : 0;
  const at = (l: number, c: number) => lines.slice(0, l - 1).reduce((n, x) => n + x.length + 1, 0) + c - 1 + (l === 1 ? bom : 0);
  return lines.join("\n").slice(at(d.line, d.col), at(d.end.line, d.end.col));
}
function run(c: Pick<Case, "entry" | "files" | "conformance" | "spa" | "whole" | "hosts">) {
  const set = loadModules(c.entry, p => c.files[p], c.conformance);
  return checkModules(set, !!c.spa, !!c.whole, (c.hosts ?? []).map(h => joinPath(c.entry, h)));
}

if (process.argv.includes("--write")) {
  const by = new Map<string, Case>();
  const disk = (p: string) => existsSync(p) && statSync(p).isFile() ? readFileSync(p, "utf8") : undefined;
  const sdir = join(root, "scenarios");
  const take = (from: string, entry: string, read0: (p: string) => string | undefined, conformance: boolean, spa = false, whole = false, hosts: string[] = []) => {
    const files: Record<string, string> = {};
    const read = (p: string) => { const s = read0(p); if (s !== undefined) files[p] = s; return s; };
    let r; try { const set = loadModules(entry, read, conformance); r = checkModules(set, spa, whole, hosts.map(h => joinPath(entry, h))); } catch { return; }
    for (const [d, advice] of [...r.diags.map(d => [d, false] as const), ...r.advice.map(d => [d, true] as const)]) {
      const was = by.get(d.code);
      if (was && (was.col !== null || d.col === undefined)) continue;   // an anchored one where the scenarios have one
      const rel = (p: string) => p.startsWith(root) ? p.slice(root.length) : p;   // the repository's own files, by their path in it
      const file = rel(d.file ?? entry);
      by.set(d.code, { code: d.code, from, entry: rel(entry), files: Object.fromEntries(Object.entries(files).map(([k, v]) => [rel(k), v])), conformance, ...(spa ? { spa } : {}), ...(whole ? { whole } : {}), ...(hosts.length ? { hosts } : {}), ...(advice ? { advice } : {}), file, line: d.line, col: d.col ?? null, end: d.end ? [d.end.line, d.end.col] : null, text: covered(files[d.file ?? entry] ?? "", d) });
    }
  };
  for (const f of readdirSync(sdir).filter(f => f.endsWith(".md") && f !== "TEMPLATE.md").sort()) {
    const sc = parseScenario(f.replace(/\.md$/, ""), readFileSync(join(sdir, f), "utf8"), sdir);
    const read = (src: string) => (p: string) => p === sc.entry ? src : sc.modules.get(p) ?? disk(p);
    sc.rejected.forEach((r, i) => take(`${sc.name} ${r.rule} #${i}`, sc.entry, read(r.program), !r.app, r.spa, r.whole, r.hosts));
    sc.accepted.forEach((a, i) => take(`${sc.name} accept #${i}`, sc.entry, read(a.program), true, false, a.whole));
  }
  // codes no scenario's program gives, on a program of their own (their checks' tests in compiler/src/check.rs)
  const own: [string, Record<string, string>][] = [
    ["FN_SHOWN", { "main.rx": "fn f() => 1\nexport default component App() {\n  <p>{f}</p>\n}\n" }],
    ["TOP_LEVEL_MARKUP", { "main.rx": "source n := 0\n<p>{n}</p>\n" }],
    ["GUESS_AFTER_AWAIT", { "main.rx": "import { save } from \"./api.js\"\nexport default component App() {\n  source n := \"\"\n  source shown = n\n  <button onClick={() => {\n    try { await save(\"a\"); guess shown := \"a\" } catch (e) { n := \"\" }\n  }}>{shown}</button>\n}\n", "api.d.rx": "export fn save(k: string): Promise<void>\n" }],
  ];
  for (const [code, files] of own) if (!by.has(code)) take(`written for ${code}`, "main.rx", p => files[p], false);
  const cases = [...by.values()].sort((a, b) => a.code < b.code ? -1 : 1);
  writeFileSync(out, JSON.stringify(cases, null, 1) + "\n");
  console.log(`${cases.length} codes recorded, ${cases.filter(c => c.col !== null).length} with an anchor: ${out}`);
  process.exit(0);
}

const cases: Case[] = JSON.parse(readFileSync(out, "utf8"));
let bad = 0;
for (const c of cases) {
  let r; try { r = run(c); } catch (e) { bad++; console.log(`FAIL ${c.code} (${c.from}): ${(e as Error).message}`); continue; }
  const d = (c.advice ? r.advice : r.diags).find(x => x.code === c.code && (x.file ?? c.entry) === c.file);
  const have = d && { line: d.line, col: d.col ?? null, end: d.end ? [d.end.line, d.end.col] : null, text: covered(c.files[c.file] ?? "", d) };
  const want = { line: c.line, col: c.col, end: c.end, text: c.text };
  if (JSON.stringify(have) !== JSON.stringify(want)) { bad++; console.log(`FAIL ${c.code} (${c.from}): ${c.file} want ${JSON.stringify(want)}, have ${JSON.stringify(have ?? "no such diagnostic")}`); }
  else if (process.env.VERBOSE) console.log(`ok   ${c.code}: ${c.file}:${c.line}${c.col === null ? " (its line)" : `:${c.col} ⟦${c.text}⟧`}`);
}
console.log(`${cases.length - bad}/${cases.length} codes placed where cases.json says (${cases.filter(c => c.col !== null).length} on an anchor, ${cases.filter(c => c.col === null).length} on their line)`);
process.exit(bad ? 1 : 0);
