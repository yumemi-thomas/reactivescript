// bench/seam.mjs [--out file.json] [task …]: the library seam, measured (the second review's method, 2026-11-29, with a
// third arm). For each task that declares a package by hand (src/rx-types/) and needs no build first:
//   hand       — the task as it is: its package declarations as written;
//   generated  — src/rx-types/ taken away: every package read through what rx-declare drafts (node_modules/.rx-types);
//   overlay    — each package declaration reduced to its words (09 MO-8y): an `extend` row for each row whose words the
//                draft's row of the same export lacks, the `export context` rows, and a row kept whole only where an
//                `extend` row cannot say what it adds (a word of a tuple's item, a type the draft does not have).
// In each arm: the good program under rx-tsc (clean, or its errors by code), and each of the task's `bad` variants that
// expects a checker code — is the code said, on a line the good program does not have it on (`rxc check`)? A variant
// that edits a hand-written declaration is not a program's mistake, and is left out. Tasks with a `prepare` or a `host`
// are skipped, and named. Nothing of the repository is written: the copies are under bench/.out/ws/seam.
import { cpSync, existsSync, mkdirSync, readFileSync, readdirSync, rmSync, statSync, writeFileSync } from "node:fs";
import { spawnSync } from "node:child_process";
import { createRequire } from "node:module";
import { fileURLToPath, pathToFileURL } from "node:url";
import path from "node:path";

const here = path.dirname(fileURLToPath(import.meta.url)), root = path.dirname(here);
const require_ = createRequire(import.meta.url);
const { rowsOf } = require_("../tooling/rx-language-server/src/rows.js");
const { lookup } = require_("../tooling/rx-language-server/src/rxc.js");
const { ensureDeclarations } = require_("../tooling/rx-language-server/src/generate.js");
const args = process.argv.slice(2); const outAt = args.indexOf("--out"); const outFile = outAt >= 0 ? args.splice(outAt, 2)[1] : null;
const ws = path.join(here, ".out/ws"), rxc = process.env.RXC ?? path.join(root, "compiler/target/release/rxc");
const tsc = path.join(root, "tooling/rx-language-server/bin/tsc.js");
if (!existsSync(path.join(ws, "node_modules"))) { console.error("seam: bench/.out/ws is not installed — run `node bench/run.mjs <a task>` once"); process.exit(2); }
const TS = { compilerOptions: { jsx: "preserve", jsxImportSource: "@solidjs/web", strict: true, noImplicitAny: true, target: "ES2022", module: "ESNext", moduleResolution: "Bundler", allowImportingTsExtensions: true, noEmit: true, skipLibCheck: true, lib: ["ES2023", "DOM", "DOM.Iterable"], types: [] }, include: ["**/*.rx", "**/*.d.ts"], exclude: ["node_modules", "dist", ".build"] };
const sig = d => `${d.code}@${path.basename(d.file ?? "")}:${d.line}`;
const check = entry => { const r = spawnSync(rxc, ["check", "--json", entry], { encoding: "utf8", maxBuffer: 1 << 26 }); try { return JSON.parse(r.stdout).diagnostics; } catch { return [{ code: "CRASH", file: entry, line: 0, message: (r.stderr || r.stdout).slice(0, 300) }]; } };
const rxTsc = dir => { const r = spawnSync("node", [tsc, "--noEmit", "-p", "tsconfig.json"], { cwd: dir, encoding: "utf8", env: { ...process.env, RXC: rxc }, maxBuffer: 1 << 26 }); return { status: r.status, text: String(r.stdout) + String(r.stderr) }; };
const tally = xs => { const o = {}; for (const x of xs) o[x] = (o[x] ?? 0) + 1; return o; };
const walk = (d, keep, out = []) => { for (const e of readdirSync(d, { withFileTypes: true })) { const p = path.join(d, e.name); if (e.isDirectory()) walk(p, keep, out); else if (keep(e.name)) out.push(p); } return out.sort(); };

/** A package declaration reduced to its words over the draft below it: its text, and what it could not say in an
 *  `extend` row (`whole`: rows kept as written, each with why). */
function wordsOnly(file, dir) {
  const rel = path.relative(dir, file).split(path.sep), at = rel.lastIndexOf("rx-types"), spec = rel.slice(at + 1).join("/").slice(0, -".d.rx".length);
  const from = path.join(dir, rel.slice(0, at).join("/"), "x.rx");
  writeFileSync(from, `import { a } from ${JSON.stringify(spec)}\n`);
  let below; try { ensureDeclarations(from); below = lookup(from, spec, true); } finally { rmSync(from, { force: true }); }
  const text = readFileSync(file, "utf8");
  if (/^extend\s/m.test(text)) return { text, whole: [], extended: text.split("\n").filter(l => /^extend\s/.test(l)).length };   // words already
  if (!below) return { text, whole: [`(no declaration below ${spec}: the file stands as written)`], extended: 0 };
  // (the file's rows as written: with no draft below it in a folder of its own — an `extend` row is not read there)
  const alone = path.join(ws, "seam", ".alone", `${process.pid}.d.rx`); mkdirSync(path.dirname(alone), { recursive: true });
  const mine = rowsOf(alone, text), theirs = new Map(rowsOf(below).map(r => [r.name, r]));
  const lines = text.split("\n"); const out = lines.filter(l => /^\/\/@ for /.test(l)); const whole = []; let extended = 0;
  const keep = (row, why) => { whole.push(`${row.name}: ${why}`); out.push(...lines.slice(row.line - 1, row.end).filter(l => l.trim() && !/^\s*\/\//.test(l))); };
  const more = (a = [], b = []) => a.filter(x => !b.includes(x));
  for (const row of mine) {
    const was = theirs.get(row.name), f = row.facts;
    if (row.kind === "context") { out.push(lines[row.line - 1]); continue; }
    if (row.kind === "type") continue;   // (kept below only where a row written whole names it)
    if (row.kind !== "fn" && row.kind !== "component") { if (!was) keep(row, `a ${row.kind} the draft has no row for`); continue; }
    if (!was || was.kind !== row.kind) { keep(row, was ? `the draft's row is a ${was.kind}` : "the draft has no row for it"); continue; }
    const g = was.facts; const words = []; let no = null;
    if (row.kind === "fn") {
      const ps = [], names = g.params.map(p => p.name);
      for (const p of f.params) {
        const q = g.params.find(x => x.name === p.name);
        if ((p.ref || p.draft) && !q) { no = `parameter ${p.name} is not the draft's (${names.join(", ")})`; break; }
        if (p.ref && !q.ref) ps.push(`ref ${p.name}`);
        if (p.draft && !q.draft) ps.push(`draft ${p.name}`);
      }
      const byParam = new Map();
      for (const c of f.callbacks.filter(c => c.handler)) {
        const d = g.callbacks.find(x => x.index === c.index && x.field === c.field); if (d?.handler) continue;
        const pn = f.params[c.index]?.name; if (!names.includes(pn)) { no = `parameter ${pn} is not the draft's (${names.join(", ")})`; break; }
        if (c.field === null) ps.push(`${pn}: handler`); else byParam.set(pn, [...(byParam.get(pn) ?? []), c.field]);
      }
      for (const [pn, fs] of byParam) ps.push(`${pn}: { ${fs.map(x => `${x}: handler`).join("; ")} }`);
      const fields = [];
      for (const part of f.parts ?? []) {
        const d = (g.parts ?? []).find(x => x.path.join(".") === part.path.join("."));
        const rowsDiffer = (part.pending && !d?.pending) || more(part.fails, d?.fails).length > 0;
        if (part.ref && !d?.ref) { no = `\`ref\` at ${part.path.join(".") || "the result"}, which the draft's row does not have`; break; }
        if (part.draft && !d?.draft) { no = `a draft handed out at ${part.path.join(".")}`; break; }
        if (rowsDiffer && (part.path.length !== 1 || /^\d+$/.test(part.path[0]) || part.ref)) { no = `\`pending\`/\`fails\` at ${part.path.join(".") || "the result"}, no field of a record`; break; }
        if (rowsDiffer) fields.push(`${part.path[0]}: ${part.pending ? "pending" : ""}${part.pending && part.fails.length ? " " : ""}${part.fails.length ? `fails(${part.fails.join(" | ")})` : ""}`);
        else if (part.fn && !d?.fn && part.path.length === 1 && !/^\d+$/.test(part.path[0])) fields.push(`${part.path[0]}: io`);
        else if (part.fn && !d?.fn) { no = `a function that does something at ${part.path.join(".") || "the result"}, no field of a record`; break; }
      }
      if (!no && f.side !== g.side) no = `a side (${f.side})`;
      if (!no && f.shape === "comp" && g.shape !== "comp") no = "the result is a Component, which the draft's row does not say";
      if (no) { keep(row, no); continue; }
      const tail = [];
      if (f.rejects && JSON.stringify(f.rejects) !== JSON.stringify(g.rejects)) tail.push(`rejects(${f.rejects.join(" | ")})`);
      for (const c of more(f.uses, g.uses)) tail.push(`uses(${c})`);
      for (const c of more(f.provides, g.provides)) tail.push(`provides(${c})`);
      if (f.nests && !g.nests) tail.push(`nests(${f.nests.kids} in ${f.nests.inside})`);
      if (f.renders && f.renders !== g.renders) tail.push(`renders(${f.renders})`);
      const implied = ps.some(p => p.startsWith("ref ")) || fields.length > 0 || more(f.uses, g.uses).length > 0;
      // (a draft's `ref` or `Component` alone is a type's, and refuses no call in a handler, MO-8l: the word is what a
      // person's row adds — written here where the row has it, or claims the instantiation with nothing else to say it)
      if (f.instantiates && !/\b(instantiates\b|uses\()/.test(was.text) && !implied && !tail.some(t => t.startsWith("renders("))) tail.push("instantiates");
      const pure = f.pure && !g.pure;
      // (what undoes a call, EF-5a, is read off a row's type where a person vouches for it, and not off a draft's, MO-8l:
      // such a row is the claim, and has no word to say it with)
      if (!pure && !ps.length && !fields.length && !tail.length && /^\(\s*\)\s*=>\s*(void|undefined)$/.test((f.result ?? "").trim())) { keep(row, "it answers what undoes the call (EF-5a), which is asked of a person's row and not of a draft's"); continue; }
      if (!pure && !ps.length && !fields.length && !tail.length) continue;   // the draft's row says it all
      words.push(`extend ${pure ? "pure " : ""}fn ${row.name}${ps.length ? `(${ps.join(", ")})` : ""}${fields.length ? `: { ${fields.join("; ")} }` : ""}${tail.length ? ` ${tail.join(" ")}` : ""}`);
    } else {
      const hs = f.props.filter(p => p.handler && !g.props.find(x => x.name === p.name)?.handler).map(p => `${p.name}: handler`);
      const tail = [...more(f.uses, g.uses).map(c => `uses(${c})`), ...more(f.provides, g.provides).map(c => `provides(${c})`), ...(more(f.fails, g.fails).length ? [`fails(${more(f.fails, g.fails).join(" | ")})`] : [])];
      // what the checker reads of a prop besides a word: that it takes a component, a view, a render function
      const kind = p => `${!!p?.component}${!!p?.components}${!!p?.render}${!!p?.view}`;
      const typed = f.props.find(p => kind(p) !== kind(g.props.find(x => x.name === p.name)) && kind(p) !== "falsefalsefalsefalse");
      if (typed) { keep(row, `prop ${typed.name} takes a component or a view, which the draft's row does not say`); continue; }
      if (/\bcatches\(/.test(row.text) && !/\bcatches\(/.test(was.text)) { keep(row, "`catches(…)` on a prop (kept whole: the row's facts do not list it)"); continue; }
      if (/\bpure\s*\(/.test(row.text)) { keep(row, "`pure` on a prop (kept whole: the row's facts do not list it)"); continue; }
      if (!hs.length && !tail.length) continue;
      words.push(`extend component ${row.name}${hs.length ? `(props: { ${hs.join("; ")} })` : ""}${tail.length ? ` ${tail.join(" ")}` : ""}`);
    }
    out.push(...words); extended += words.length;
  }
  // the types a row kept whole names are the file's own (MO-8x): kept with it
  if (whole.length) for (let grew = true; grew;) { grew = false; for (const row of mine) { if (row.kind !== "type") continue; const text = lines.slice(row.line - 1, row.end).join("\n"); if (out.includes(text)) continue; if (out.some(l => l !== text && new RegExp(`(^|[^\\w$.])${row.name.replace(/\$/g, "\\$")}([^\\w$]|$)`).test(l.replace(/^export type [\w$]+/, "")))) { out.push(text); grew = true; } } }
  return { text: out.join("\n") + "\n", whole, extended };
}

// --convert <folder with rx-types/ in it> …: each package declaration there rewritten as its words over the draft (staged
// under bench/.out/ws/seam/convert, where its packages resolve, and written back); what it kept whole is said
if (args[0] === "--convert") {
  for (const src of args.slice(1)) {
    const dir = path.join(ws, "seam", "convert", path.relative(here, path.resolve(src)).split(path.sep).join("__"));
    rmSync(dir, { recursive: true, force: true }); mkdirSync(dir, { recursive: true }); cpSync(src, dir, { recursive: true });
    for (const f of walk(dir, n => n.endsWith(".d.rx")).filter(f => f.split(path.sep).includes("rx-types"))) {
      const was = readFileSync(f, "utf8"); const r = wordsOnly(f, dir); const to = path.join(src, path.relative(dir, f));
      if (/^extend\s/m.test(was) || r.whole.some(w => w.startsWith("(no declaration below"))) { console.log(`${path.relative(root, to)}: left as it is`); continue; }
      const rel = path.relative(dir, f).split(path.sep), spec = rel.slice(rel.lastIndexOf("rx-types") + 1).join("/").slice(0, -".d.rx".length);
      const body = r.text.split("\n").filter(l => !/^\/\/@ for /.test(l)).join("\n"), pin = r.text.split("\n").filter(l => /^\/\/@ for /.test(l));
      const head = `// ${spec}: the words its types cannot show, over the declaration drafted from them (09 MO-8y). Every type is the package's own,\n// and every export this file does not name is as the draft has it.`;
      writeFileSync(to, [...pin, head, body.trimEnd(), ""].join("\n"));
      console.log(`${path.relative(root, to)}: ${was.length} → ${readFileSync(to, "utf8").length} bytes, ${r.extended} extend rows${r.whole.length ? `, kept whole: ${r.whole.join("; ")}` : ""}`);
    }
  }
  process.exit(0);
}
const out = {};
for (const id of readdirSync(path.join(here, "tasks")).sort()) {
  if (args.length && !args.includes(id)) continue;
  const task = (await import(pathToFileURL(path.join(here, "tasks", id, "task.mjs")).href)).default;
  const src = path.join(here, "tasks", id, "src");
  if (!existsSync(path.join(src, "rx-types"))) continue;   // no package declaration by hand: nothing to take away
  if (task.prepare || task.host) { out[id] = { skipped: "prepare or host" }; continue; }
  const entry = (task.entries ?? [task.entry ?? "main.rx"])[0];
  const row = (out[id] = {});
  for (const mode of ["hand", "generated", "overlay"]) {
    const dir = path.join(ws, "seam", mode, id);
    rmSync(dir, { recursive: true, force: true }); mkdirSync(dir, { recursive: true }); cpSync(src, dir, { recursive: true });
    const files = walk(path.join(dir, "rx-types"), n => n.endsWith(".d.rx"));
    const bytes = { before: files.reduce((n, f) => n + statSync(f).size, 0) };
    let whole = [], extended = 0;
    if (mode === "generated") rmSync(path.join(dir, "rx-types"), { recursive: true, force: true });
    if (mode === "overlay") for (const f of files) { const r = wordsOnly(f, dir); writeFileSync(f, r.text); whole.push(...r.whole.map(w => `${path.relative(dir, f)}: ${w}`)); extended += r.extended; }
    bytes.after = mode === "generated" ? 0 : files.reduce((n, f) => n + statSync(f).size, 0);
    if (!existsSync(path.join(dir, "tsconfig.json"))) writeFileSync(path.join(dir, "tsconfig.json"), JSON.stringify(TS));
    const t = rxTsc(dir);
    const errs = [...t.text.matchAll(/ error ([A-Z][A-Z_0-9]+)/g)].map(m => m[1]);
    const notes = (t.text.match(/^note\b.*$/gm) ?? []).length;
    const good = check(path.join(dir, entry)); const goodSigs = new Set(good.map(sig));
    const bad = { total: 0, caught: 0, missed: [] };
    for (const b of task.bad ?? []) {
      if (typeof b.expect !== "string" || !b.edit || b.spa !== undefined || b.entry) continue;
      const edits = [[b.file ?? entry, b.edit], ...(b.edit2 ? [[b.file2 ?? b.file ?? entry, b.edit2]] : [])];
      if (edits.some(([f]) => f.includes("rx-types"))) { (bad.na ??= []).push(b.name); continue; }   // a variant that edits the hand-written declaration itself: not a program's mistake
      const undo = []; let applied = true;
      for (const [f, [from, to]] of edits) { const p = path.join(dir, f); if (!existsSync(p)) { applied = false; break; } const text = readFileSync(p, "utf8"); if (!text.includes(from)) { applied = false; break; } writeFileSync(p, text.replace(from, () => to)); undo.push(() => writeFileSync(p, text)); }
      if (applied) { bad.total++; const ds = check(path.join(dir, entry)); if (ds.some(d => d.code === b.expect && !goodSigs.has(sig(d)))) bad.caught++; else bad.missed.push(`${b.expect}: ${b.name}`); } else bad.missed.push(`EDIT DOES NOT APPLY: ${b.name}`);
      for (const u of undo.reverse()) u();
    }
    row[mode] = { tsc_exit: t.status, tsc_errors: tally(errs), notes, rxc_good: tally(good.map(d => d.code)), bad, bytes, whole, extended };
    writeFileSync(path.join(dir, "rx-tsc.txt"), t.text + `\nexit ${t.status}\n`);
  }
}
if (outFile) writeFileSync(outFile, JSON.stringify(out, null, 1));
const g = { tasks: 0 }; const arms = ["hand", "generated", "overlay"]; for (const a of arms) g[a] = { ok: 0, caught: 0, total: 0, bytes: 0 };
for (const [id, r] of Object.entries(out)) {
  if (r.skipped) { console.log(`${id}: skipped (${r.skipped})`); continue; }
  g.tasks++;
  for (const a of arms) { if (r[a].tsc_exit === 0) g[a].ok++; g[a].caught += r[a].bad.caught; g[a].total += r[a].bad.total; g[a].bytes += r[a].bytes.after; }
  console.log(`${id}: ${arms.map(a => `${a} rx-tsc exit ${r[a].tsc_exit}${r[a].tsc_exit ? ` ${JSON.stringify(r[a].tsc_errors)}` : ""}, bad ${r[a].bad.caught}/${r[a].bad.total}${a === "generated" ? "" : `, ${r[a].bytes.after} bytes`}${a === "overlay" ? `, ${r[a].extended} extend rows, ${r[a].whole.length} kept whole` : ""}`).join(" | ")}`);
  for (const a of arms) for (const m of r[a].bad.missed) console.log(`    missed (${a}): ${m}`);
  for (const w of r.overlay.whole) console.log(`    kept whole: ${w}`);
}
console.log(`\n${g.tasks} tasks — good program clean under rx-tsc: ${arms.map(a => `${a} ${g[a].ok}/${g.tasks}`).join(", ")}; one-line mistakes caught: ${arms.map(a => `${a} ${g[a].caught}/${g[a].total}`).join(", ")}; bytes of package declarations by hand: hand ${g.hand.bytes}, overlay ${g.overlay.bytes}`);
