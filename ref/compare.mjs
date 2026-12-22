// The old compiler against the new, output for output: what a change that is meant to change nothing must leave as it is.
// ref/crate.ts compares the crate with ref/, so a mistake both make alike, and a change both make alike, pass there.
//
// For each program: `conform` (AST, diagnostics and their order, advice, printed signatures, models, span faults), `project`
// (the TSX projection, its lines, mappings and ranges), `lower` (JavaScript for universal, dom and ssr, with source maps,
// and the stylesheet) and `serve` (the editor's analysis: recovery, symbols, fixes, ranges). For each declaration file a
// program reads: the rows, the boundary file and the .d.ts it stands for. Then each signature the old one printed is read
// back by both.
//
// usage: node ref/compare.mjs <old rxc> <new rxc> <requests.json | directory>... [options]
//   --old-sha / --new-sha <hex>   refuse to run unless the binaries are these (a build that did not happen is the old one)
//   --same                        allow the two to be one binary (a control: no difference may be found)
//   --modes conform,project,…     only these (conform, project, lower, serve, rows, signatures)
//   --show n  --json out.json     differences printed (5), and all of them written out
//   --jobs n                      processes at once (4)
//   --env NAME=value              set for the new one only (planted faults)
// `node ref/crate.ts --requests out.json` writes the requests of every scenario and example.
import { createHash } from "node:crypto";
import { readdirSync, readFileSync, statSync, writeFileSync } from "node:fs";
import { spawn } from "node:child_process";
import { join } from "node:path";

const argv = process.argv.slice(2), paths = [], opt = {};
for (let i = 0; i < argv.length; i++) { const a = argv[i]; if (a === "--same") opt.same = true; else if (a.startsWith("--")) opt[a.slice(2)] = argv[++i]; else paths.push(a); }
const [oldBin, newBin, ...inputs] = paths;
if (!oldBin || !newBin || !inputs.length) { console.error("usage: node ref/compare.mjs <old rxc> <new rxc> <requests.json | directory>..."); process.exit(2); }
const sha = f => createHash("sha256").update(readFileSync(f)).digest("hex");
const shas = [sha(oldBin), sha(newBin)];
for (const [i, name] of ["old-sha", "new-sha"].entries()) if (opt[name] && !shas[i].startsWith(opt[name])) { console.error(`${[oldBin, newBin][i]} is ${shas[i].slice(0, 16)}, not ${opt[name]}`); process.exit(2); }
if (shas[0] === shas[1] && !opt.same) { console.error(`both are ${shas[0].slice(0, 16)}: nothing is compared (--same for a control)`); process.exit(2); }
console.log(`old ${shas[0].slice(0, 16)}  ${oldBin}\nnew ${shas[1].slice(0, 16)}  ${newBin}`);

const modes = (opt.modes ?? "conform,project,lower,serve,rows,signatures").split(",");
const extraEnv = opt.env ? Object.fromEntries([opt.env.split("=")]) : {};
const files = inputs.flatMap(p => statSync(p).isDirectory() ? readdirSync(p).filter(f => f.endsWith(".json")).sort().map(f => join(p, f)) : [p]);

/** One process: its answer, or how it died. A crash is an answer too, never "no difference". */
const run = (bin, mode, input, env = {}) => new Promise((ok, no) => {
  const c = spawn(bin, [mode], { stdio: ["pipe", "pipe", "ignore"], env: { ...process.env, ...env } }), out = [];
  const late = setTimeout(() => c.kill("SIGKILL"), 600_000);
  c.stdout.on("data", d => out.push(d)); c.on("error", no); c.stdin.on("error", () => {});
  c.on("close", (code, signal) => { clearTimeout(late); ok(code === 0 ? Buffer.concat(out).toString() : `died ${code} ${signal}`); });
  c.stdin.end(input);
});
const answers = (mode, text) => {
  if (text.startsWith("died ")) return null;
  if (mode === "serve") return text.trim().split("\n").map(l => JSON.stringify(JSON.parse(l).result));
  const j = JSON.parse(text); return (Array.isArray(j) ? j : j.programs).map(p => JSON.stringify(p));
};
const where = (x, y, at = "") => {
  if (x === y || JSON.stringify(x) === JSON.stringify(y)) return null;
  if (typeof x === "string" && typeof y === "string") { let k = 0; while (x[k] === y[k]) k++; return `${at} at ${k}: ${JSON.stringify(x.slice(Math.max(0, k - 60), k + 120))} ≠ ${JSON.stringify(y.slice(Math.max(0, k - 60), k + 120))}`; }
  if (typeof x !== "object" || typeof y !== "object" || !x || !y) return `${at}: ${JSON.stringify(x)?.slice(0, 200)} ≠ ${JSON.stringify(y)?.slice(0, 200)}`;
  for (const k of new Set([...Object.keys(x), ...Object.keys(y)])) { const d = where(x[k], y[k], `${at}/${k}`); if (d) return d; }
  return `${at}: the same fields in another order`;
};

const seen = new Map(), bad = [], sigs = new Set(), rowFiles = new Map();
let programs = 0, errors = 0, accepted = 0, refused = 0, lowered = 0, missing = 0;
const count = {};
async function compare(source, mode, ids, input) {
  const command = mode === "rows" ? "serve" : mode === "signatures" ? "conform" : mode;
  const [a, b] = await Promise.all([run(oldBin, command, input), run(newBin, command, input, extraEnv)]);
  const [x, y] = [answers(command, a), answers(command, b)];
  count[mode] = (count[mode] ?? 0) + ids.length;
  if (!x || !y || x.length !== ids.length || y.length !== ids.length) { bad.push({ source, mode, id: "*", at: `old ${x ? x.length : a}, new ${y ? y.length : b}, asked ${ids.length}` }); return x; }
  ids.forEach((id, i) => { if (x[i] !== y[i]) bad.push({ source, mode, id, at: where(JSON.parse(x[i]), JSON.parse(y[i])) }); });
  return x;
}
const tasks = [];
for (const f of files) {
  // one program asked for twice (two suites, two runs of one) is asked once
  const reqs = JSON.parse(readFileSync(f, "utf8")).filter(r => { const { id, ...rest } = r; const k = createHash("sha1").update(JSON.stringify(rest)).digest("hex"); return !seen.has(k) && seen.set(k, 1); });
  for (const r of reqs) {
    programs++;
    if (!(r.entry in r.files) && !Object.keys(r.files).some(k => k.endsWith(r.entry))) missing++;
    for (const [p, text] of Object.entries(r.files)) if (p.endsWith(".d.rx")) rowFiles.set(text, p);
  }
  const ids = reqs.map(r => r.id);
  for (let i = 0; i < reqs.length; i += 200) {
    const part = reqs.slice(i, i + 200), names = ids.slice(i, i + 200);
    if (modes.includes("conform") || modes.includes("signatures")) tasks.push(async () => {
      const x = await compare(f, "conform", names, JSON.stringify(part));
      for (const t of x ?? []) { const p = JSON.parse(t); if (p.error) errors++; else if (p.diags?.length) refused++; else accepted++; for (const s of Object.values(p.sigs ?? {})) sigs.add(s); }
    });
    if (modes.includes("project")) tasks.push(() => compare(f, "project", names, JSON.stringify(part)));
    if (modes.includes("lower")) tasks.push(async () => { const x = await compare(f, "lower", names, JSON.stringify(part.map(r => ({ renderer: "@solidjs/web", ...r, maps: true })))); lowered += (x ?? []).filter(t => JSON.parse(t).files).length; });
    if (modes.includes("serve")) tasks.push(() => compare(f, "serve", names, part.map((r, k) => JSON.stringify({ id: k, method: "analyze", params: { file: r.entry, overlays: r.files, spa: r.spa, whole: r.whole, editor: true } })).join("\n")));
  }
}
async function pool(ts) { let at = 0; await Promise.all(Array.from({ length: +(opt.jobs ?? 4) }, async () => { while (at < ts.length) await ts[at++](); })); }
await pool(tasks);
const more = [];
if (modes.includes("rows")) {
  const all = [...rowFiles];
  for (let i = 0; i < all.length; i += 200) {
    const part = all.slice(i, i + 200).flatMap(([text, file]) => ["rows", "boundary", "declaration"].map(method => ({ id: `${file} ${method}`, method, params: { file, text, module: "./m.js" } })));
    more.push(() => compare("declarations", "rows", part.map(r => r.id), part.map(r => JSON.stringify(r)).join("\n")));
  }
}
if (modes.includes("signatures")) {
  const rs = [];
  // a module that exports all of it again: what is printed for that module says all that was read
  for (const s of sigs) {
    const names = new Set([...s.matchAll(/^export "?(?:(?:pure fn|fn|action|component|context|source|server (?:pure )?fn|error) (?=[\w$]))?([\w$]+)/gm)].map(m => m[1]).filter(n => n !== "type"));
    if (names.size) rs.push({ id: `${s.slice(0, 80)}…`, entry: "b.rx", files: { "m.d.rx": s, "b.rx": `export { ${[...names].join(", ")} } from "./m.rx"\n` } });
  }
  for (let i = 0; i < rs.length; i += 200) { const part = rs.slice(i, i + 200); more.push(() => compare("signatures read back", "signatures", part.map(r => r.id), JSON.stringify(part))); }
}
await pool(more);
for (const d of bad.slice(0, +(opt.show ?? 5))) console.log(`DIFF ${d.mode} ${d.id}\n  ${String(d.at).slice(0, 700)}`);
if (opt.json) writeFileSync(opt.json, JSON.stringify({ old: shas[0], new: shas[1], count, programs, accepted, refused, errors, lowered, bad }, null, 1));
const total = Object.values(count).reduce((a, b) => a + b, 0);
console.log(`${bad.length} differences in ${total} outputs (${Object.entries(count).map(([k, n]) => `${k} ${n}`).join(", ")})`);
console.log(`${programs} distinct programs: ${accepted} accepted, ${refused} refused, ${errors} do not load, ${lowered} lowered${missing ? `; ${missing} HAVE NO ENTRY FILE` : ""}`);
process.exit(bad.length || missing ? 1 : 0);
