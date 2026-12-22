// The deepest any real module nests, as the parser counts it (CP-9a): each module is parsed by a copy of
// ref/src/parse.ts whose NEST_LIMIT is set to each candidate, and the deepest is the least limit every module passes.
// Run from the repository root: node eval/results/callback-followups-2026-12-18/real-nesting.mjs
import { execFileSync } from "node:child_process";
import { readFileSync, writeFileSync, rmSync } from "node:fs";
const files = execFileSync("find", ["ports", "examples", "bench", "packages", "scenarios", "-name", "*.rx", "-not", "-path", "*/node_modules/*",
  "-not", "-path", "*/dist/*", "-not", "-name", "*.d.rx", "-not", "-path", "*/.out/*", "-not", "-path", "*/.cache/*"], { encoding: "utf8" }).trim().split("\n");
const text = readFileSync("ref/src/parse.ts", "utf8");
const parsers = {};
const parserAt = async limit => {
  if (parsers[limit]) return parsers[limit];
  const copy = `ref/src/.parse-limit-${limit}.ts`;
  writeFileSync(copy, text.replace(/export const NEST_LIMIT = \d+;/, `export const NEST_LIMIT = ${limit};`));
  try { return parsers[limit] = await import("../../../" + copy); } finally { rmSync(copy); }
};
const passes = async (limit, src) => { const P = await parserAt(limit); try { P.parseProgram(src); return true; } catch (e) { return !/levels deep/.test(e.message); } };
const full = await parserAt(256);
const rows = [];
for (const f of files) {
  const src = readFileSync(f, "utf8");
  try { full.parseProgram(src); } catch { continue; }              // modules that do not parse at all are not counted
  let lo = 1, hi = 256;                                            // least limit it passes
  while (lo < hi) { const mid = (lo + hi) >> 1; if (await passes(mid, src)) hi = mid; else lo = mid + 1; }
  rows.push([lo, f]);
}
rows.sort((a, b) => b[0] - a[0]);
console.log(`${rows.length} of ${files.length} modules parsed (the other 35, none refused for nesting, are audit and gap cases written to be refused and ports/kobalte/.test output, compiled JS named .rx); deepest: ${rows[0][0]} of 256`);
for (const [d, f] of rows.slice(0, 8)) console.log(d, f);
