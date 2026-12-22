// The soundness controls (2026-12-15, spec/14-analysis.md §9): programs whose verdict JavaScript decides, each run by the
// crate and by ref/. ref/soundness/*.mjs hold them: the reviews' probes (b3, b4, rf6, rf6b, w1a, xmod,
// cliff, cliff2 — 2026-12-15, rxc 44b70c13 accepted 36 that JavaScript refuses) and the soundness round's own controls
// (controls.mjs), one or more per mechanism fixed.
//
// A failure is: a refusal missed (JavaScript refuses, a checker accepts), the crate and ref/ disagreeing, a checker crashing,
// or a valid program refused that ref/soundness/known-refusals.json does not list. It lists them apart: `cases`, refused
// wrongly (the checker cannot see that the fault cannot happen), and `syntax`, refused for how they are written
// (restrictions.ts), each with its codes. A listed one that is accepted now is reported, to be taken off the list.
//
// Usage: node --experimental-strip-types soundness.ts [filter]   (NO_BUILD=1 skips cargo; RXC=<binary>; VERBOSE=1 lists each)
import { execFileSync } from "node:child_process";
import { readdirSync, readFileSync } from "node:fs";
import { join } from "node:path";
import { fileURLToPath, pathToFileURL } from "node:url";
import { loadModules } from "./src/modules.ts";
import { checkModules } from "./src/check.ts";
import { labels, restricted } from "./restrictions.ts";
import { conform } from "./conform.ts";

type Case = { id: string; want: string; files: Record<string, string>; entry?: string };
const here = fileURLToPath(new URL(".", import.meta.url));
const root = join(here, "..");
const dir = join(here, "soundness");
const filter = process.argv[2];
if (!process.env.NO_BUILD && !process.env.RXC) execFileSync("cargo", ["build", "--release", "--quiet", "--bin", "rxc"], { cwd: join(root, "compiler"), stdio: "inherit" });
const bin = process.env.RXC ?? join(root, "compiler/target/release/rxc");

const cases: (Case & { set: string })[] = [];
for (const f of readdirSync(dir).filter(f => f.endsWith(".mjs")).sort()) {
  const set = f.replace(/\.mjs$/, "");
  for (const c of (await import(pathToFileURL(join(dir, f)).href)).default as Case[]) {
    const id = `${set}: ${c.id}`;
    if (!filter || id.includes(filter)) cases.push({ ...c, id, set });
  }
}
const listed = JSON.parse(readFileSync(join(dir, "known-refusals.json"), "utf8"));
const known = new Set<string>(listed.cases), syntax = new Map<string, string>(Object.entries(listed.syntax));

// a verdict: the codes, sorted (a hand-off's told apart by its rule), or "accepted"; a program neither checker parses is
// "PARSE" for both
const form = new Set<string>();   // the programs refused for how they are written, only
const verdict = (ds: { code: string; rule?: string }[], id = "") => { if (restricted(ds)) form.add(id); return labels(ds).join(",") || "accepted"; };
const crate = new Map<string, string>();
for (let i = 0; i < cases.length; i += 40) {
  const chunk = cases.slice(i, i + 40);
  const out = await conform(bin, chunk.map(c => ({ id: c.id, entry: c.entry ?? "/app/main.rx", files: c.files, spa: true })), `soundness ${i}`);
  for (const r of out) crate.set(r.id, r.error ? "PARSE" : r.panic !== undefined ? `PANIC ${r.panic}` : verdict(r.diags ?? []));
}
const refOf = (c: Case): string => {
  try { return verdict(checkModules(loadModules(c.entry ?? "/app/main.rx", p => c.files[p]), true).diags, c.id); }
  catch (e) { return /line \d+:/.test(String((e as Error).message)) ? "PARSE" : `THREW ${(e as Error).message}`; }
};

const refuses = (want: string) => want !== "accepted" && !want.startsWith("JSERR");
let ok = 0, refused = 0, written = 0, skipped = 0, caught = 0, otherwise = 0;
const failures: string[] = [], fixed: string[] = [];
for (const c of cases) {
  const r = refOf(c), k = crate.get(c.id) ?? "MISSING";
  // a probe written in JavaScript's syntax that ReactiveScript does not have (a computed key, a comma): neither checks it
  if (r === "PARSE" && k === "PARSE") { skipped++; if (process.env.VERBOSE) console.log(`skip ${c.id}: not ReactiveScript`); continue; }
  const problems: string[] = [];
  if (r !== k) problems.push(`the crate (${k}) and ref/ (${r}) disagree`);
  for (const [who, got] of [["ref/", r], ["crate", k]] as const) {
    if (/^(PANIC|THREW|MISSING)/.test(got)) problems.push(`${who} crashed: ${got}`);
    else if (got === "PARSE") problems.push(`${who} does not parse it`);
    else if (refuses(c.want) && got === "accepted") problems.push(`${who} accepts it: a refusal missed (JavaScript: ${c.want})`);
  }
  const fp = !refuses(c.want) && r !== "accepted" && r === k && !/^(PANIC|THREW|PARSE)/.test(r);
  const syntactic = fp && form.has(c.id);
  if (syntactic ? syntax.get(c.id) !== r : fp && !known.has(c.id)) problems.push(`a valid program refused (${r}), not in known-refusals.json${syntactic ? " (`syntax`)" : ""}`);
  if (syntactic) written++; else if (fp) refused++;
  if (refuses(c.want) && r !== "accepted") { caught++; if (form.has(c.id)) otherwise++; }
  if ((!fp || syntactic) && known.has(c.id) && !problems.length || !syntactic && syntax.has(c.id)) fixed.push(c.id);
  if (problems.length) failures.push(`FAIL ${c.id}\n  ${problems.join("\n  ")}`);
  else ok++;
  if (process.env.VERBOSE) console.log(`${problems.length ? "FAIL" : "ok  "} ${c.id}: want ${c.want}, ref ${r}, crate ${k}`);
}
for (const f of failures) console.log(f);
for (const f of fixed) console.log(`no longer so, take it off known-refusals.json: ${f}`);
console.log(`\n${ok}/${cases.length - skipped} soundness controls: no refusal missed, the crate and ref/ alike (${caught} unsafe programs refused, ${otherwise} of them by a restriction alone; valid programs refused as known-refusals.json lists: ${written} for how they are written, ${refused} wrongly; ${skipped} not ReactiveScript)`);
process.exit(failures.length ? 1 : 0);
