// Fable's second review. Preserve the input corpus (including parser probes and
// exploratory cases) separately from generated, oracle-labelled controls.
import { runCompiler } from "../tooling/rx-language-server/src/rxc-process.js";
import { controls } from "./focused-controls.ts";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { fileURLToPath } from "node:url";
import { loadModules } from "./src/modules.ts";
import { checkModules } from "./src/check.ts";
import { codeOf, labels, restricted } from "./restrictions.ts";
type Probe = { id: string; files: Record<string, string>; want: string; entry?: string };
const bin = process.env.RXC ?? fileURLToPath(new URL("../compiler/target/release/rxc", import.meta.url));
const probes: Probe[] = [];
for (const name of ["p1", "p2", "p3", "p4"]) {
  const rows: Probe[] = (await import(`./soundness/focused/${name}.mjs`)).default;
  for (const c of rows) probes.push({ ...c, id: name + " " + c.id });
}
let parsed = 0, missed = 0, extra = 0, syntax = 0, parity = 0, exploratory = 0, wrong = 0;
const inputs = probes.map(({ files, entry }, i) => ({ id: String(i), entry: entry ?? "/app/main.rx", files, spa: true }));
const conform = (binary: string) => JSON.parse(runCompiler(binary, ["conform"], { input: JSON.stringify(inputs), maxBuffer: 1 << 29 }));
const results = conform(bin);
// Optional local comparisons take paths to snapshots, never machine-specific
// filenames. A refusal present before the review and lost in the baseline
// counts as a regression even if the two versions used different diagnostics.
const baseline = process.env.FOCUSED_BASELINE && conform(process.env.FOCUSED_BASELINE);
const before = process.env.FOCUSED_BEFORE && conform(process.env.FOCUSED_BEFORE);
let unsafe = 0, regressions = 0, repaired = 0, exact = 0;
const known = new Set<string>(JSON.parse(readFileSync(new URL("./soundness/focused/differences.json", import.meta.url), "utf8")).map((x: string[]) => JSON.stringify(x)));
const seen = new Set<string>(), unlisted: string[] = [];
const codes = (ds: { code: string; rule?: string }[]) => labels(ds).join(",");
const says = (verdict: string, want: string) => verdict.split(",").some(l => codeOf(l) === want);
for (const [i, c] of probes.entries()) {
  const k = results[i];
  if (k.id !== String(i) || k.panic !== undefined) throw Error(c.id + JSON.stringify(k));
  let ref;
  try { ref = checkModules(loadModules(inputs[i].entry, p => c.files[p]), true); }
  catch (e) { if (k.error && /line \d+:/.test(String(e))) continue; throw e; }
  if (k.error) throw Error(c.id + k.error);
  parsed++;
  const kv = codes(k.diags), rv = codes(ref.diags);
  const all = (ds: { code: string; line: number; msg?: string; message?: string }[]) => JSON.stringify(ds.map(d => [d.code, d.line, d.msg ?? d.message]));
  const issues: string[] = [];
  if (all(k.diags) !== all(ref.diags as any)) { parity++; issues.push("PARITY"); }
  if (baseline && c.want !== "?" && c.want !== "accepted" && baseline[i].diags?.length === 0) {
    unsafe++;
    if (before?.[i].diags?.length) regressions++;
    if (kv && rv) repaired++;
    if (says(kv, c.want) && says(rv, c.want)) exact++;
  }
  if (c.want === "?") exploratory++;
  else if (c.want === "accepted") {
    // a valid program: refused for how it is written (SYNTAX, spec/14-analysis.md §9), or wrongly (FP)
    if (restricted(k.diags)) { syntax++; issues.push("SYNTAX"); }
    else if (kv) { extra++; issues.push("FP"); }
  }
  else if (!kv || !rv) { missed++; issues.push("MISS"); }
  else if (!says(kv, c.want)) { wrong++; issues.push("OTHER"); }
  // Pin known differences by input and diagnostic. Neither a new false
  // positive nor an unrelated refusal can substitute for another case.
  if (issues.includes("FP") || issues.includes("SYNTAX") || issues.includes("OTHER")) {
    const key = JSON.stringify([issues.at(-1), c.id.slice(0, 120), kv]);
    seen.add(key);
    if (!known.has(key)) unlisted.push(key);
  }
  if (/^p4 (host:|latest:|await:)/.test(c.id)) {
    assert.ok(k.diags.some((d: {code: string}) => d.code === "REJECTION_DROPPED"), c.id);
  }
  if (issues.includes("MISS") || issues.includes("PARITY") || process.env.VERBOSE) console.log(issues.join("+") || "ok", c.id.slice(0, 160), kv || "-", rv || "-", issues.includes("PARITY") ? all(k.diags) + " != " + all(ref.diags as any) : "");
}
console.log({ probes: probes.length, parsed, exploratory, missed, extra, syntax, parity, wrong });
if (baseline) console.log({ unsafe, regressions: before ? regressions : undefined, repaired, exact });
for (const k of unlisted) console.log("not in differences.json: " + k);
for (const k of known) if (!seen.has(k)) console.log("in differences.json, and no longer so: " + k);
if (missed || parity || unlisted.length || seen.size !== known.size || parsed !== 610 || probes.length !== 617) process.exitCode = 1;
await controls(bin);
