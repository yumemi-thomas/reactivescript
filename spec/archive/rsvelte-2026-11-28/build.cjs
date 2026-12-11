// Spike: the projections store for native TypeScript 7.1's content mapper, from what rx-tsc itself asks of the crate.
//   node build.cjs <unit dir> <store.json> [--mode split|drop]
// For each .rx module of the unit: the language server's `analysis` (the same call rx-tsc makes: projection, mappings
// [g, s, n] and ranges [g, gn, s, n], UTF-16) turned into the mapper's tuples [virtualStart, virtualLength,
// originalStart, originalLength, kind] in UTF-8 bytes. Mappings are kind 0 (verbatim); ranges kind 1 (atom). Virtual
// segments may not nest, so the crate's nesting is flattened (mode split: an atom keeps only the gaps no finer segment
// covers, each gap mapped to the atom's whole original range; mode drop: an atom that overlaps a finer one is dropped).
// Then the files rx-tsc serves from its overlay that are not on disk (a .d.ts a .d.rx stands for, a package declared in
// rx-types/ as node_modules/@types/…) are written into the unit, so that a plain tsc can read them.
const fs = require("node:fs");
const path = require("node:path");
const LS = path.resolve(__dirname, "../rs/tooling/rx-language-server/src");
const { analysis, isModule } = require(path.join(LS, "index.js"));
const { Checker, overlay, readConfig } = require(path.join(LS, "program.js"));

const [dir, storePath] = process.argv.slice(2).filter(a => !a.startsWith("--"));
const mode = process.argv.includes("--mode") ? process.argv[process.argv.indexOf("--mode") + 1] : "split";

/** UTF-16 index → UTF-8 byte offset, for every index 0..length. */
function utf8At(s) {
  const out = new Uint32Array(s.length + 1);
  let b = 0;
  for (let i = 0; i < s.length; i++) {
    out[i] = b;
    const c = s.charCodeAt(i);
    if (c < 0x80) b += 1; else if (c < 0x800) b += 2;
    else if (c >= 0xd800 && c < 0xdc00 && i + 1 < s.length) { out[i + 1] = b; b += 4; i++; continue; }
    else b += 3;
  }
  out[s.length] = b;
  return out;
}

function walk(d, out = []) {
  for (const e of fs.readdirSync(d, { withFileTypes: true })) {
    if (e.name === "node_modules" || e.name.startsWith(".")) continue;
    const p = path.join(d, e.name);
    if (e.isDirectory()) walk(p, out); else out.push(p);
  }
  return out;
}

const stats = { modules: 0, verbatim: 0, verbatimBadText: 0, verbatimNested: 0, atoms: 0, atomsNested: 0, atomPieces: 0, atomsDropped: 0, atomsEmpty: 0, segments: 0, materialized: [], notMaterialized: [] };
const files = {};
for (const f of walk(dir).filter(isModule)) {
  const text = fs.readFileSync(f, "utf8");
  const a = analysis(f, text);
  if (typeof a.code !== "string") { stats.notMaterialized.push(`${f}: no projection (${a.error ?? "parse"})`); continue; }
  stats.modules++;
  const code = a.code, g8 = utf8At(code), s8 = utf8At(text);
  const verb = [];
  for (const [g, s, n] of a.mappings ?? []) {
    stats.verbatim++;
    if (code.slice(g, g + n) !== text.slice(s, s + n)) { stats.verbatimBadText++; continue; }
    verb.push([g8[g], g8[g + n] - g8[g], s8[s], s8[s + n] - s8[s], 0]);
  }
  verb.sort((x, y) => x[0] - y[0] || y[1] - x[1]);
  const kept = [];
  for (const v of verb) {
    const last = kept[kept.length - 1];
    if (last && v[0] < last[0] + last[1]) { stats.verbatimNested++; continue; }   // inside a longer copy of the same text
    kept.push(v);
  }
  const atoms = (a.ranges ?? []).map(([g, gn, s, n]) => [g8[g], g8[g + gn] - g8[g], s8[s], s8[s + n] - s8[s], 1]);
  stats.atoms += atoms.length;
  atoms.sort((x, y) => x[1] - y[1] || x[0] - y[0]);   // innermost first
  const covered = kept.map(k => [k[0], k[0] + k[1]]);
  for (const at of atoms) {
    const [g, gn] = at, end = g + gn;
    const inside = covered.filter(([a0, a1]) => a0 < end && a1 > g).sort((x, y) => x[0] - y[0]);
    if (inside.length) stats.atomsNested++;
    if (at[3] === 0 || gn === 0) { stats.atomsEmpty++; continue; }
    if (mode === "drop") { if (inside.length) { stats.atomsDropped++; continue; } kept.push(at); covered.push([g, end]); continue; }
    let p = g;
    const pieces = [];
    for (const [a0, a1] of inside) { if (a0 > p) pieces.push([p, a0]); p = Math.max(p, a1); }
    if (p < end) pieces.push([p, end]);
    for (const [p0, p1] of pieces) { kept.push([p0, p1 - p0, at[2], at[3], 1]); covered.push([p0, p1]); stats.atomPieces++; }
  }
  kept.sort((x, y) => x[0] - y[0]);
  for (let i = 1; i < kept.length; i++) if (kept[i][0] < kept[i - 1][0] + kept[i - 1][1]) throw new Error(`overlap left in ${f} at ${kept[i][0]}`);
  stats.segments += kept.length;
  files[f] = { source: text, text: code, extension: ".tsx", mappings: kept };
}

// the overlay's files that are not on disk, as rx-tsc's own program reads them
if (!process.argv.includes("--no-materialize")) {
const checker = new Checker({ overlay: overlay() });
try {
  const parsed = readConfig(checker, path.join(dir, "tsconfig.json"));
  const { program, dispose } = checker.program({ roots: parsed.roots, options: { ...parsed.options, allowArbitraryExtensions: true }, references: parsed.references });
  const ov = overlay();
  try {
    for (const p of program.getSourceFileNames()) {
      if (p.endsWith(".rx.tsx") || fs.existsSync(p)) continue;
      const t = ov.read(p);
      if (typeof t !== "string") { stats.notMaterialized.push(p); continue; }
      let to = p;
      const at = p.indexOf("/node_modules/@types/");
      if (at >= 0) to = path.join(dir, "node_modules/@types", p.slice(at + "/node_modules/@types/".length));
      else if (!path.resolve(p).startsWith(path.resolve(dir) + path.sep)) { stats.notMaterialized.push(p); continue; }
      fs.mkdirSync(path.dirname(to), { recursive: true });
      fs.writeFileSync(to, t);
      stats.materialized.push(path.relative(dir, to));
    }
  } finally { dispose(); }
} finally { checker.close(); }
}

fs.writeFileSync(storePath, JSON.stringify({ files }));
console.log(JSON.stringify(stats));
