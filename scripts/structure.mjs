// The crate's structure, as a ratchet (spec/11 CP-9): compiler/src's modules in layers, and each file's size.
//   node scripts/structure.mjs              check compiler/src against scripts/structure.json; exit 1 on any failure
//   node scripts/structure.mjs --graph      every use edge, test edge and file size too
//   node scripts/structure.mjs --tighten    write structure.json down to what the tree has: an allowed edge gone or used
//                                           less, a file shrunk, a file new or deleted. It never raises a record.
// A module uses only modules of a lower rank (LAYERS; one rank is siblings, no use either way). The upward edges the
// tree had when the check was made are listed in structure.json with their uses and what they are; that list can only
// shrink: a new upward or sideways edge fails, an allowed edge used more than recorded fails, and an allowed edge used
// less or no longer (or a file smaller than its record by more than the margin) fails until the record is lowered
// (--tighten), so the room it left is not used again. A file may not grow past its recorded lines plus MARGIN.
// A "use" is a path `crate::m`, `super::m` (every module of compiler/src is top level, so super is the crate root) or
// `reactivescript::m` (main.rs), in code: `//` comments dropped first. A `#[cfg(test)] mod` and everything after it is a
// file's tests; their edges are shown, not checked.
import { readdirSync, readFileSync, writeFileSync } from "node:fs";
import path from "node:path";

const repo = path.resolve(import.meta.dirname, "..");
export const SRC = path.join(repo, "compiler/src");
export const RECORD = path.join(import.meta.dirname, "structure.json");

// Lowest first (spec/11 CP-9, which says where each comes from).
export const LAYERS = [
  ["ast"],                              // 0  the syntax tree (02 §1)
  ["names", "content", "lex", "scope", "json", "keys", "arrows"], // 1  leaves: the language's names (CP-4), HTML nesting (SV-7d), the literals read as JavaScript reads them (07 §3b), the scoped visitor (ref/src/scope.ts), JSON written at the edge, a run's keys told apart (06 AC-1d)
  ["parse"],                            // 2  text → ast (07)
  ["spans"],                            // 3  what parse's spans promise (CP-8)
  ["signature", "overlay"],             // 4  a module's signature and .d.rx text (MO-3, MO-9); a project's declaration read over the one below it (MO-8y)
  ["modules"],                          // 5  load, resolve, order (09)
  ["model"],                            // 6  the resolved model, data only (CP-6)
  ["awaits", "infer", "hints", "wrap", "holds"],         // 7  analyses the checker runs (R-1, AC-1b…e); what its messages print from the program's text (round E)
  ["check", "origins", "nests", "late", "keptrow"],           // 8  (`late`, a child too: the callbacks a run hands out, 06 AC-1n, round F) the checker, which fills model (08) `origins`: a child of `check` (its own file: where a value may hold the program's state, 02 W-1a, C-3), which reads the checker's tables through `super`; `nests`, a child too (the row a factory's tree of records needs, MO-11i, round D2)
  ["devkeys"],                          // 9  development keys (DEV-2)
  ["js"],                               // 10 the lowered module as a tree (CP-1a)
  ["oxc", "tsx", "dts", "link"],        // 11 js → oxc_ast::Program (CP-1c); a module's helpers imported from the runtime by name (CP-4b, link.rs); the TSX projection's tree and printer, its positions recorded as written (CP-8c); a .d.rx as TypeScript (TY-4b, TY-6)
  ["emit", "project", "extends"],                  // 12 the two back ends: lowering and the TSX projection (CP-1, TY-1); the names an `extend` row uses, held against the row's types in the boundary check (TY-6g)
  ["app", "mapper"],                    // 13 a program for a bundler (CP-4b); the projection as a content mapper serves it (CP-8g)
  ["serve"],                            // 14 the editor's requests (CP-8e)
  ["node", "wasm", "main"],             // 15 entry points
];

// A file may grow this much past its recorded size: 3% of it, and at least 20 lines (CP-9).
export const MARGIN = { share: 0.03, least: 20 };
export const margin = lines => Math.max(MARGIN.least, Math.ceil(lines * MARGIN.share));

const rankOf = new Map(LAYERS.flatMap((mods, r) => mods.map(m => [m, r])));

export function code(text) {
  return text.split("\n").filter(l => !/^\s*\/\//.test(l)).map(l => l.replace(/\s\/\/.*$/, "")).join("\n");
}

export function uses(text, modules) {
  const body = code(text), found = [];
  for (const [, m] of body.matchAll(/\b(?:crate|super|reactivescript)::([a-z_][a-z0-9_]*)/g)) if (modules.has(m)) found.push(m);
  // `use crate::{a::X, b}`: each top-level name in the braces
  for (const [, inner] of body.matchAll(/\b(?:crate|super|reactivescript)::\{([^;]*?)\};/gs)) {
    let depth = 0, cur = "";
    const parts = [];
    for (const ch of inner) {
      if (ch === "{") depth++; else if (ch === "}") depth--;
      if (ch === "," && depth === 0) { parts.push(cur); cur = ""; } else cur += ch;
    }
    parts.push(cur);
    for (const p of parts) { const m = p.trim().split("::")[0]; if (modules.has(m)) found.push(m); }
  }
  return found;
}

export const lineCount = t => (t.length === 0 ? 0 : t.split("\n").length - (t.endsWith("\n") ? 1 : 0));

/** The use graph and the sizes of a map file → text (the .rs files of compiler/src). */
export function measure(files) {
  const modules = new Set([...files.keys()].map(f => f.replace(/\.rs$/, "")).filter(m => m !== "lib"));
  const edges = new Map(), testEdges = new Map();
  for (const [file, text] of files) {
    const own = file.replace(/\.rs$/, "");
    if (own === "lib") continue;
    const cut = text.search(/#\[cfg\(test\)\]\s*\n\s*mod /);
    const prod = cut < 0 ? text : text.slice(0, cut), test = cut < 0 ? "" : text.slice(cut);
    for (const [part, map] of [[prod, edges], [test, testEdges]]) for (const m of uses(part, modules)) {
      if (m === own) continue;
      const k = `${own} -> ${m}`;
      map.set(k, (map.get(k) ?? 0) + 1);
    }
  }
  const sizes = new Map([...files].map(([f, t]) => [f, lineCount(t)]));
  return { modules, edges, testEdges, sizes };
}

const against = (k, map) => { const [a, b] = k.split(" -> "); return rankOf.has(a) && rankOf.has(b) && rankOf.get(b) >= rankOf.get(a) ? (rankOf.get(b) === rankOf.get(a) ? "sideways" : "up") : null; };

/** Every failure of the measured tree against the record { allowed: {edge: {uses, what}}, sizes: {file: lines} }. */
export function judge({ modules, edges, sizes }, record) {
  const failures = [];
  if (sizes.size === 0) failures.push("UNMEASURED: no source file found");
  for (const m of [...modules].sort()) if (!rankOf.has(m)) failures.push(`${m}: in no layer (scripts/structure.mjs LAYERS)`);
  for (const m of rankOf.keys()) if (!modules.has(m)) failures.push(`the layers name \`${m}\`, which is no module of compiler/src`);
  for (const [k, n] of [...edges].sort()) {
    const kind = against(k);
    if (!kind) continue;
    const [a, b] = k.split(" -> "), allowed = record.allowed[k];
    if (!allowed) failures.push(`${k} (${n} uses): goes ${kind}, rank ${rankOf.get(a)} uses rank ${rankOf.get(b)}, and is not an allowed edge`);
    else if (n > allowed.uses) failures.push(`${k}: ${n} uses, more than the ${allowed.uses} allowed`);
    else if (n < allowed.uses) failures.push(`${k}: ${n} uses, fewer than the ${allowed.uses} recorded: lower the record (--tighten)`);
  }
  for (const k of Object.keys(record.allowed).sort()) if (!edges.has(k)) failures.push(`${k}: allowed, and no longer used: remove it from the record (--tighten)`);
  for (const k of Object.keys(record.allowed).sort()) if (edges.has(k) && !against(k)) failures.push(`${k}: allowed, and no longer upward or sideways in LAYERS: remove it from the record (--tighten)`);
  for (const [f, n] of [...sizes].sort()) {
    const was = record.sizes[f];
    if (was === undefined) failures.push(`${f}: ${n} lines, no recorded size (--tighten records it)`);
    else if (n > was + margin(was)) failures.push(`${f}: ${n} lines, past its record ${was} and the margin ${margin(was)} (${was + margin(was)})`);
    else if (n < was - margin(was)) failures.push(`${f}: ${n} lines, ${was - n} fewer than its record ${was}: lower the record (--tighten)`);
  }
  for (const f of Object.keys(record.sizes).sort()) if (!sizes.has(f)) failures.push(`${f}: recorded, and no such file: remove it from the record (--tighten)`);
  return failures;
}

/** The record lowered to the tree: never raised. */
export function tighten({ edges, sizes }, record) {
  const allowed = {};
  for (const [k, v] of Object.entries(record.allowed)) if (edges.has(k) && against(k)) allowed[k] = { ...v, uses: Math.min(v.uses, edges.get(k)) };
  const out = {};
  for (const [f, n] of [...sizes].sort()) out[f] = record.sizes[f] === undefined ? n : Math.min(record.sizes[f], n);
  return { ...record, allowed, sizes: out };
}

/** Strongly connected components of more than one module: each a cycle of production uses. */
export function cycles(edges) {
  const adj = new Map();
  for (const k of edges.keys()) { const [a, b] = k.split(" -> "); (adj.get(a) ?? adj.set(a, []).get(a)).push(b); if (!adj.has(b)) adj.set(b, []); }
  let i = 0;
  const idx = new Map(), low = new Map(), on = new Set(), st = [], out = [];
  const visit = v => {
    idx.set(v, i); low.set(v, i); i++; st.push(v); on.add(v);
    for (const w of adj.get(v)) {
      if (!idx.has(w)) { visit(w); low.set(v, Math.min(low.get(v), low.get(w))); }
      else if (on.has(w)) low.set(v, Math.min(low.get(v), idx.get(w)));
    }
    if (low.get(v) === idx.get(v)) { const c = []; let w; do { w = st.pop(); on.delete(w); c.push(w); } while (w !== v); if (c.length > 1) out.push(c.sort()); }
  };
  for (const v of adj.keys()) if (!idx.has(v)) visit(v);
  return out;
}

export const read = (dir = SRC) => new Map(readdirSync(dir).filter(f => f.endsWith(".rs")).sort().map(f => [f, readFileSync(path.join(dir, f), "utf8")]));
export const loadRecord = () => JSON.parse(readFileSync(RECORD, "utf8"));

if (import.meta.url === `file://${process.argv[1]}`) {
  const files = read(), record = loadRecord(), m = measure(files);
  const sum = map => [...map.values()].reduce((a, b) => a + b, 0);
  if (process.argv.includes("--tighten")) {
    const t = tighten(m, record);
    writeFileSync(RECORD, JSON.stringify(t, null, 2) + "\n");
    console.log(`structure.json: ${Object.keys(record.allowed).length} → ${Object.keys(t.allowed).length} allowed edges, sizes of ${Object.keys(t.sizes).length} files`);
  }
  const upward = [...m.edges].filter(([k]) => against(k));
  console.log(`compiler/src: ${files.size} files, ${m.modules.size} modules, ${m.edges.size} production edges (${sum(m.edges)} uses), ${m.testEdges.size} test edges (${sum(m.testEdges)} uses); upward or sideways: ${upward.length} edges (${upward.reduce((a, [, n]) => a + n, 0)} uses), ${Object.keys(record.allowed).length} allowed`);
  if (process.argv.includes("--graph")) {
    for (const [k, n] of [...m.edges].sort()) console.log(`edge ${k} ${n}${against(k) ? ` (${against(k)})` : ""}`);
    for (const [k, n] of [...m.testEdges].sort()) console.log(`test-edge ${k} ${n}${against(k) ? ` (${against(k)}, in tests)` : ""}`);
    for (const [f, n] of [...m.sizes].sort((a, b) => b[1] - a[1])) console.log(`size ${f} ${n} (record ${record.sizes[f] ?? "none"})`);
    for (const c of cycles(m.edges)) console.log(`cycle of ${c.length} modules: ${c.join(" ")}`);
  }
  const failures = judge(m, process.argv.includes("--tighten") ? loadRecord() : record);
  for (const f of failures) console.log(`FAIL ${f}`);
  console.log(failures.length ? `${failures.length} failures` : "ok");
  process.exit(failures.length ? 1 : 0);
}
