// Structure check for compiler/src (spike, not wired anywhere).
//   node layers.mjs <compiler/src> [--graph] [--plant <file>:<line of rust>]
// Prints every crate-internal use edge with its count, the file sizes against LIMIT, and each edge that goes
// up or sideways in LAYERS. Exits 1 on a violation that EXPECTED does not list.
// A "use" is a path `crate::m`, `super::m` (every module is top level, so super is the crate root), or
// `reactivescript::m` (main.rs), in code: comment lines are dropped first.
import { readdirSync, readFileSync } from "node:fs";
import { join } from "node:path";

// The layering the spec implies (spec/11: parse → modules → check (+ model, CP-6) → emit / project; CP-8 spans).
// A module may use modules of a lower rank only. Same rank = siblings: no use either way.
export const LAYERS = [
  ["ast"],                              // 0  the syntax tree
  ["names", "content"],                 // 1  leaves: the language's names (reads ast::Decl), HTML nesting
  ["parse"],                            // 2  text → ast
  ["spans"],                            // 3  CP-8: what parse's spans promise (reads ast + parse)
  ["signature"],                        // 4  MO-3/MO-9: a module's signature and .d.rx text
  ["modules"],                          // 5  09: load, resolve, order
  ["model"],                            // 6  CP-6: the resolved model (data only)
  ["awaits", "infer"],                  // 7  analyses the checker runs
  ["check"],                            // 8  08: the checker (fills model)
  ["devkeys"],                          // 9  DEV-2 keys (a walk over ast)
  ["js"],                               // 10 the lowered module as a tree
  ["oxc"],                              // 11 js → oxc_ast::Program
  ["emit", "project"],                  // 12 the two back ends: lowering and the TSX projection
  ["app"],                              // 13 a program for a bundler
  ["serve"],                            // 14 the editor's requests
  ["node", "wasm", "main"],             // 15 entry points
];

// Violations accepted for now, each with its reason (the equivalent of limits.json's exceptions).
export const EXPECTED = {};

export const LIMIT = 2000;              // lines; rsvelte uses 600
export const SIZE_EXCEPTIONS = {};      // file -> { maxLines, reason }

const rank = new Map(LAYERS.flatMap((mods, r) => mods.map(m => [m, r])));

export function code(text) {
  return text.split("\n").filter(l => !/^\s*\/\//.test(l)).map(l => l.replace(/\s\/\/.*$/, "")).join("\n");
}

export function uses(file, text, modules) {
  const body = code(text);
  const found = [];
  for (const [, m] of body.matchAll(/\b(?:crate|super|reactivescript)::([a-z_][a-z0-9_]*)/g)) if (modules.has(m)) found.push(m);
  // `use crate::{a::X, b}`: each top-level name in the braces
  for (const [, inner] of body.matchAll(/\b(?:crate|super|reactivescript)::\{([^;]*?)\};/gs)) {
    let depth = 0, cur = "", parts = [];
    for (const ch of inner) {
      if (ch === "{") depth++; else if (ch === "}") depth--;
      if (ch === "," && depth === 0) { parts.push(cur); cur = ""; } else cur += ch;
    }
    parts.push(cur);
    for (const p of parts) { const m = p.trim().split("::")[0]; if (modules.has(m)) found.push(m); }
  }
  return found;
}

export function analyse(files) {
  const modules = new Set([...files.keys()].map(f => f.replace(/\.rs$/, "")).filter(m => m !== "lib"));
  const edges = new Map();   // "a -> b" -> count, production code
  const testEdges = new Map(); // the same, inside the file's #[cfg(test)] modules (from the first to the end)
  const testLines = new Map();
  for (const [file, text] of files) {
    const own = file.replace(/\.rs$/, "");
    if (own === "lib") continue;
    const cut = text.search(/#\[cfg\(test\)\]\s*\n\s*mod /);
    const prod = cut < 0 ? text : text.slice(0, cut), test = cut < 0 ? "" : text.slice(cut);
    testLines.set(file, test ? test.split("\n").length : 0);
    for (const [part, map] of [[prod, edges], [test, testEdges]]) for (const m of uses(file, part, modules)) {
      if (m === own) continue;
      const k = `${own} -> ${m}`;
      map.set(k, (map.get(k) ?? 0) + 1);
    }
  }
  const failures = [];
  for (const m of modules) if (!rank.has(m)) failures.push(`${m}: in no layer`);
  for (const m of rank.keys()) if (!modules.has(m)) failures.push(`the layers name \`${m}\`, which is no module`);
  for (const [k, n] of edges) {
    const [a, b] = k.split(" -> ");
    if (!rank.has(a) || !rank.has(b)) continue;
    if (rank.get(b) >= rank.get(a)) {
      const kind = rank.get(b) === rank.get(a) ? "sideways" : "up";
      if (!EXPECTED[k]) failures.push(`${k} (${n} uses, ${kind}: rank ${rank.get(a)} uses rank ${rank.get(b)})`);
    }
  }
  const sizes = [...files].map(([f, t]) => [f, t.length === 0 ? 0 : t.split("\n").length - (t.endsWith("\n") ? 1 : 0)]);
  for (const [f, n] of sizes) {
    const lim = SIZE_EXCEPTIONS[f]?.maxLines ?? LIMIT;
    if (n > lim) failures.push(`${f}: ${n} lines exceeds ${lim}`);
  }
  if (files.size === 0) failures.push("UNMEASURED: no source files found");
  const testOnly = [];
  for (const [k, n] of testEdges) {
    const [a, b] = k.split(" -> ");
    if (rank.has(a) && rank.has(b) && rank.get(b) >= rank.get(a)) testOnly.push(`${k} (${n} uses in tests)`);
  }
  return { edges, testEdges, testOnly, testLines, failures, sizes, modules };
}

// Tarjan: strongly connected components of more than one module (each is a cycle of production uses).
export function sccs(edges) {
  const adj = new Map();
  for (const k of edges.keys()) { const [a, b] = k.split(" -> "); (adj.get(a) ?? adj.set(a, []).get(a)).push(b); if (!adj.has(b)) adj.set(b, []); }
  let i = 0; const idx = new Map(), low = new Map(), on = new Set(), st = [], out = [];
  const visit = v => {
    idx.set(v, i); low.set(v, i); i++; st.push(v); on.add(v);
    for (const w of adj.get(v)) {
      if (!idx.has(w)) { visit(w); low.set(v, Math.min(low.get(v), low.get(w))); }
      else if (on.has(w)) low.set(v, Math.min(low.get(v), idx.get(w)));
    }
    if (low.get(v) === idx.get(v)) { const c = []; let w; do { w = st.pop(); on.delete(w); c.push(w); } while (w !== v); if (c.length > 1) out.push(c); }
  };
  for (const v of adj.keys()) if (!idx.has(v)) visit(v);
  return out;
}

export function read(dir) {
  return new Map(readdirSync(dir).filter(f => f.endsWith(".rs")).sort().map(f => [f, readFileSync(join(dir, f), "utf8")]));
}

if (import.meta.url === `file://${process.argv[1]}`) {
  const dir = process.argv[2];
  const files = read(dir);
  const plant = process.argv.indexOf("--plant");
  if (plant > 0) {   // positive control: prepend a line of Rust to a file, in memory only
    const [f, ...rest] = process.argv[plant + 1].split(":");
    files.set(f, rest.join(":") + "\n" + files.get(f));
  }
  const { edges, testEdges, testOnly, testLines, failures, sizes, modules } = analyse(files);
  const sum = m => [...m.values()].reduce((a, b) => a + b, 0);
  console.log(`files ${files.size}, modules ${modules.size}, production edges ${edges.size} (${sum(edges)} uses), test edges ${testEdges.size} (${sum(testEdges)} uses)`);
  if (process.argv.includes("--graph")) {
    for (const [k, n] of [...edges].sort()) console.log(`edge ${k} ${n}`);
    for (const [k, n] of [...testEdges].sort()) console.log(`test-edge ${k} ${n}`);
    for (const [f, n] of sizes.sort((a, b) => b[1] - a[1])) console.log(`size ${f} ${n} (inline tests ${testLines.get(f) ?? 0})`);
  }
  for (const t of testOnly) console.log(`TEST-ONLY ${t}`);
  for (const c of sccs(edges)) console.log(`CYCLE ${c.length} modules: ${c.sort().join(" ")}`);
  for (const f of failures) console.log(`FAIL ${f}`);
  console.log(failures.length ? `${failures.length} failures` : "ok");
  process.exit(failures.length ? 1 : 0);
}
