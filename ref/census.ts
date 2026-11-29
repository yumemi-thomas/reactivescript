// What the reference checker says of every program the repository holds, as a record that two trees can be compared by:
// the measure a rule that refuses more is held to (02 C-3, W-1a: "measured against every program of the scenarios and
// examples before it was taken"). The programs are ref/crate.ts's — each scenario's program, tables, rejected and accepted
// variants, and every module of examples/ — and, with --bench <workspace>, every .rx module of the benchmark's installed
// workspace (bench/.out/ws after a run: a task's packages are there for its declarations to be found).
//   node --experimental-strip-types ref/census.ts --write out.json [--bench bench/.out/ws]
//   node --experimental-strip-types ref/census.ts --diff before.json after.json     exit 1 where a program that had no
//       error has one (newly refused); a program newly accepted, and one whose codes changed, are listed and counted
// A program is "correct" when it had no error before: a scenario's `reject` variant is wrong on purpose, and stays out of
// the count of false refusals whatever it says.
import { existsSync, readdirSync, readFileSync, statSync, writeFileSync } from "node:fs";
import { join, relative } from "node:path";
import { fileURLToPath } from "node:url";
import { parseScenario } from "./src/scenario.ts";
import { loadModules, joinPath } from "./src/modules.ts";
import { checkModules } from "./src/check.ts";
import { readDisk } from "./disk.ts";

const root = fileURLToPath(new URL("..", import.meta.url));
const args = process.argv.slice(2);
const opt = (n: string) => { const i = args.indexOf(n); return i >= 0 ? args[i + 1] : undefined; };
type Row = { errors: string[]; advice: string[]; lines?: string[] };

if (args.includes("--diff")) {
  const i = args.indexOf("--diff"), a = JSON.parse(readFileSync(args[i + 1], "utf8")) as Record<string, Row>, b = JSON.parse(readFileSync(args[i + 2], "utf8")) as Record<string, Row>;
  const ids = [...new Set([...Object.keys(a), ...Object.keys(b)])].sort();
  let refused = 0, accepted = 0, changed = 0, gone = 0, added = 0, correct = 0;
  for (const id of ids) {
    const x = a[id], y = b[id];
    if (!x) { added++; console.log(`ADDED    ${id}: ${y.errors.join(",") || "ok"}`); continue; }
    if (!y) { gone++; console.log(`GONE     ${id}`); continue; }
    if (!x.errors.length) correct++;
    const same = x.errors.join() === y.errors.join() && x.advice.join() === y.advice.join();
    if (same) continue;
    if (!x.errors.length && y.errors.length) { refused++; console.log(`REFUSED  ${id}: ${y.errors.join(",")}\n${(y.lines ?? []).map(l => `           ${l}`).join("\n")}`); }
    else if (x.errors.length && !y.errors.length) { accepted++; console.log(`ACCEPTED ${id}: was ${x.errors.join(",")}`); }
    else { changed++; console.log(`CHANGED  ${id}: ${x.errors.join(",") || "ok"}${x.advice.length ? ` (advice ${x.advice.join(",")})` : ""} → ${y.errors.join(",") || "ok"}${y.advice.length ? ` (advice ${y.advice.join(",")})` : ""}`); }
  }
  console.log(`census: ${ids.length} programs, ${correct} with no error before; newly refused ${refused}, newly accepted ${accepted}, other changes ${changed}, added ${added}, gone ${gone}`);
  process.exit(refused ? 1 : 0);
}

const out: Record<string, Row> = {};
const disk = (p: string) => existsSync(p) && statSync(p).isFile() ? readFileSync(p, "utf8") : undefined;
function add(id: string, entry: string, read: (p: string) => string | undefined, conformance: boolean, spa = false, whole = false, hosts: string[] = []) {
  let row: Row;
  try {
    const checked = checkModules(loadModules(entry, read, conformance), spa, whole, hosts.map(h => joinPath(entry, h))) as { diags: { line: number; code: string; msg: string; file?: string }[]; advice?: { code: string }[] };
    row = { errors: checked.diags.map(d => d.code), advice: (checked.advice ?? []).map(d => d.code), lines: checked.diags.map(d => `${d.file ? relative(root, d.file) : ""}:${d.line} ${d.code} ${d.msg.slice(0, 160)}`) };
  } catch (e) { row = { errors: [`${(e as { code?: string }).code ?? "PARSE"}`], advice: [], lines: [(e as Error).message.slice(0, 200)] }; }
  out[id] = row;
}
const sdir = join(root, "scenarios");
for (const f of readdirSync(sdir).filter(f => f.endsWith(".md") && f !== "TEMPLATE.md").sort()) {
  const sc = parseScenario(f.replace(/\.md$/, ""), readFileSync(join(sdir, f), "utf8"), sdir);
  const read = (src: string) => (p: string) => p === sc.entry ? src : sc.modules.get(p) ?? disk(p);
  if (sc.program) add(`${sc.name} Program`, sc.entry, read(sc.program), true);
  for (const t of sc.tables) if (t.program) add(`${sc.name} ${t.title}`, sc.entry, read(t.program), true);
  sc.rejected.forEach((r, i) => add(`${sc.name} ${r.types ? "types" : r.warn ? "warn" : "reject"}(${r.rule}) #${i}`, sc.entry, read(r.program), !r.app, r.spa, r.whole, r.hosts));
  sc.accepted.forEach((a, i) => add(`${sc.name} accept${a.whole ? "(whole-program)" : ""} #${i}`, sc.entry, read(a.program), true, false, a.whole));
}
const skip = (n: string) => n === "node_modules" || n.startsWith(".") || n === "dist" || n === "build";
const walk = (d: string): string[] => readdirSync(d, { withFileTypes: true }).flatMap(e => e.isDirectory() ? (skip(e.name) ? [] : walk(join(d, e.name))) : e.name.endsWith(".rx") && !e.name.endsWith(".d.rx") ? [join(d, e.name)] : []);
for (const f of walk(join(root, "examples")).sort()) add(`examples/${relative(join(root, "examples"), f)}`, f, disk, false);
const bench = opt("--bench");
if (bench) for (const f of walk(bench).sort()) add(`bench/${relative(bench, f)}`, f, readDisk, false);
const file = opt("--write");
if (file) writeFileSync(file, JSON.stringify(out, null, 1));
const n = Object.keys(out).length, ok = Object.values(out).filter(r => !r.errors.length).length;
console.log(`census: ${n} programs, ${ok} with no error, ${n - ok} with one${bench ? "" : " (scenarios and examples; --bench <workspace> adds the benchmark's)"}`);
