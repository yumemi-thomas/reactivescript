// 06 ST-2, ST-2d, ST-4a (round H, re-check 18's F1; Simplify S1, 2026-12-11): SEQUENCES of operations on a keyed list
// (and an unkeyed one, and a keyed list of rows that hold a keyed list), generated, held to plain Solid.
//
// Why: kept keyed rows failed three re-checks in a row (r16 keyed undo, r17 a row held alone or in a record, r18 a restore
// then a path write). Each round generated the one shape the review had found (a keep, then one write), and the next
// review found the next shape — always a sequence: keep, write, restore, write again. Here the sequences are drawn at
// random, 3 to 8 operations long, from every way the language keeps a list or a row (a copy, `[...xs]`, the list itself,
// a row alone, in a record, in a list, in a record source's field, in `T | null` and `T | undefined` sources, through an
// action's argument, from a filtered equation, an undo history, a second keyed list), every way it writes one (whole:
// `map`, `filter`, new rows, the same rows, by an updater; by path: at a row, below it, through an action's argument,
// through a kept row; restores: `xs := snap`, `xs := bk ?? xs`, undo, redo, a row put back, a local kept across a write).
//
// A source's list or record is one store for its life, written in place, as in Solid (06 ST-2): the truth is plain Solid.
// Each sequence's program is checked first; where it keeps another source's whole list where a write would show it, the
// checker refuses it (ALIASED_STATE, ST-2d) and prints the same write with a copy — pasted here as printed (`pasted`),
// until the program is accepted: a program still refused is a FAIL. The interpreter's frames of the accepted program are
// then the frames every runner must show: the oracle (the program lowered to plain Solid by hand, ref/oracle) and every
// compiled runner — ref's emitter and the crate's, each in a production and a development build.
//
//   node --experimental-strip-types --no-warnings ref/sequences.ts                  CI: seed 1, a bounded budget
//   node --experimental-strip-types --no-warnings ref/sequences.ts --long           a longer local run (more sequences, a seed from the clock)
//   … --seed n --count n --shape keyed|plain|nested --only checker,oracle,ref-prod,ref-dev,crate-prod,crate-dev --shrink
// Each runner's FAILs are shrunk (--shrink, on by default in --long) to a minimal sequence and printed as a program.
import { mkdirSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { execFileSync } from "node:child_process";
import { fileURLToPath } from "node:url";
import { parseScenario, runScenario, moduleSet } from "./src/scenario.ts";
import { checkModules } from "./src/check.ts";
import type { Diagnostic } from "./src/errors.ts";
import { copyWholeKeeps } from "./src/runtime.ts";

// ---- the shapes ----------------------------------------------------------------------------------------------------
export type ShapeName = "keyed" | "plain" | "nested";
type Uses = "xs" | "snap" | "bk" | "hist" | "fut" | "sel" | "und" | "rec" | "ui" | "arch" | "nid";

// ---- the operations ------------------------------------------------------------------------------------------------
// Each is the body of an action of the program (so the emitter under test compiles it, the crate's as ref's) and the
// sources and helpers it needs.
type Op = { id: string; kind: "keep" | "whole" | "path" | "restore"; body: string; uses: (Uses | "shown" | "bump" | "keepArg" | "keepList")[]; shapes?: ShapeName[] };
const ops: Op[] = [];
const op = (o: Op) => ops.push(o);
for (const I of [0, 1]) {
  // keeps
  op({ id: `selRow${I}`, kind: "keep", body: `if (xs.length > ${I}) { sel := xs[${I}] }`, uses: ["sel"] });
  op({ id: `undRow${I}`, kind: "keep", body: `if (xs.length > ${I}) { und := xs[${I}] }`, uses: ["und"] });
  op({ id: `recRow${I}`, kind: "keep", body: `if (xs.length > ${I}) { rec := { row: xs[${I}] } }`, uses: ["rec"] });
  op({ id: `uiRow${I}`, kind: "keep", body: `if (xs.length > ${I}) { ui.sel := xs[${I}] }`, uses: ["ui"] });
  op({ id: `uiWhole${I}`, kind: "keep", body: `if (xs.length > ${I}) { ui := { sel: xs[${I}] } }`, uses: ["ui"] });
  op({ id: `argRow${I}`, kind: "keep", body: `if (xs.length > ${I}) { keepArg(xs[${I}]) }`, uses: ["sel", "keepArg"] });
  op({ id: `archRow${I}`, kind: "keep", body: `if (xs.length > ${I}) { let r = xs[${I}]; arch := [...arch.filter((a) => a.id != r.id), r] }`, uses: ["arch"] });
  // path writes
  op({ id: `pathN${I}`, kind: "path", body: `if (xs.length > ${I}) { xs[${I}].n := ${7 + I} }`, uses: [] });
  op({ id: `pathFn${I}`, kind: "path", body: `if (xs.length > ${I}) { xs[${I}].n := (v) => v + 1 }`, uses: [] });
  op({ id: `pathRow${I}`, kind: "path", body: `if (xs.length > ${I}) { xs[${I}] := { ...xs[${I}], n: ${30 + I} } }`, uses: [] });
  op({ id: `pathSub${I}`, kind: "path", shapes: ["nested"], body: `if (xs.length > ${I} && xs[${I}].subs.length > 0) { xs[${I}].subs[0].v := ${50 + I} }`, uses: [] });
  op({ id: `addSub${I}`, kind: "path", shapes: ["nested"], body: `if (xs.length > ${I}) { xs[${I}].subs := [...xs[${I}].subs, { id: xs[${I}].subs.length + 1, v: 0 }] }`, uses: [] });
}
for (const ID of [1, 2]) {
  op({ id: `edit${ID}`, kind: "whole", body: `xs := xs.map((r) => r.id == ${ID} ? { ...r, n: r.n + 1 } : r)`, uses: [] });
  op({ id: `updEdit${ID}`, kind: "whole", body: `xs := (v) => v.map((r) => r.id == ${ID} ? { ...r, n: r.n + 10 } : r)`, uses: [] });
  op({ id: `drop${ID}`, kind: "whole", body: `xs := xs.filter((r) => r.id != ${ID})`, uses: [] });
}
op({ id: "editAll", kind: "whole", body: `xs := xs.map((r) => ({ ...r, n: r.n * 2 }))`, uses: [] });
op({ id: "editSubs", kind: "whole", shapes: ["nested"], body: `xs := xs.map((r) => ({ ...r, subs: r.subs.map((u) => ({ ...u, v: u.v + 1 })) }))`, uses: [] });
op({ id: "add", kind: "whole", body: `xs := [...xs, NEWROW]; nid := nid + 1`, uses: ["nid"] });
op({ id: "same", kind: "whole", body: `xs := xs.map((r) => r)`, uses: [] });
op({ id: "reverse", kind: "whole", body: `xs := xs.toReversed()`, uses: [] });
op({ id: "fresh", kind: "whole", body: `xs := FRESH`, uses: [] });
// keeps of the whole list
op({ id: "snapCopy", kind: "keep", body: `snap := xs.map((r) => ({ ...r }))`, uses: ["snap"] });
op({ id: "snapSpread", kind: "keep", body: `snap := [...xs]`, uses: ["snap"] });
op({ id: "snapWhole", kind: "keep", body: `snap := xs`, uses: ["snap"] });
op({ id: "bkCopy", kind: "keep", body: `bk := xs.map((r) => ({ ...r }))`, uses: ["bk"] });
op({ id: "bkSpread", kind: "keep", body: `bk := [...xs]`, uses: ["bk"] });
op({ id: "bkWhole", kind: "keep", body: `bk := xs`, uses: ["bk"] });
op({ id: "argList", kind: "keep", body: `keepList(xs)`, uses: ["snap", "keepList"] });
op({ id: "push", kind: "keep", body: `hist := (h) => [...h, xs]; fut := []`, uses: ["hist", "fut"] });
op({ id: "pushCopy", kind: "keep", body: `hist := [...hist, xs.map((r) => ({ ...r }))]; fut := []`, uses: ["hist", "fut"] });
op({ id: "shownSel", kind: "keep", body: `if (shown.length > 0) { sel := shown[0] }`, uses: ["sel", "shown"] });
op({ id: "localKeep", kind: "keep", body: `let k = xs; xs := xs.map((r) => ({ ...r, n: r.n + 3 })); snap := k`, uses: ["snap"] });
// (round H: a row saved in a local before an edit, then kept — the undo of one row, "save the old row before editing it")
op({ id: "localRowPath", kind: "keep", body: `if (xs.length > 0) { let old = xs[0]; xs[0].n := 9; snap := [old] }`, uses: ["snap"] });
op({ id: "localRowWhole", kind: "keep", body: `if (xs.length > 0) { let old = xs[0]; xs := xs.map((r) => r.id == old.id ? { ...r, n: r.n + 5 } : r); snap := [old] }`, uses: ["snap"] });
// writes through what was kept, and of what keeps
op({ id: "selPath", kind: "path", body: `if (sel != null) { sel := { ...sel, n: 70 } }`, uses: ["sel"] });
op({ id: "uiPath", kind: "path", body: `if (ui.sel != null) { ui.sel.n := 71 }`, uses: ["ui"] });
op({ id: "snapPath", kind: "path", body: `if (snap.length > 0) { snap[0].n := 72 }`, uses: ["snap"] });
op({ id: "archPath", kind: "path", body: `if (arch.length > 0) { arch[0].n := 73 }`, uses: ["arch"] });
// restores
op({ id: "restoreSnap", kind: "restore", body: `xs := snap`, uses: ["snap"] });
op({ id: "restoreBk", kind: "restore", body: `if (bk != null) { xs := bk }`, uses: ["bk"] });
op({ id: "restoreBkQ", kind: "restore", body: `xs := bk ?? xs`, uses: ["bk"] });
op({ id: "putSel", kind: "restore", body: `if (sel != null) { let p = sel; xs := xs.map((r) => r.id == p.id ? p : r) }`, uses: ["sel"] });
op({ id: "putRec", kind: "restore", body: `if (rec != null) { let p = rec.row; xs := xs.map((r) => r.id == p.id ? p : r) }`, uses: ["rec"] });
op({ id: "putUi", kind: "restore", body: `if (ui.sel != null) { let p = ui.sel; xs := xs.map((r) => r.id == p.id ? p : r) }`, uses: ["ui"] });
op({ id: "putUnd", kind: "restore", body: `if (und != undefined) { let p = und; xs := xs.map((r) => r.id == p.id ? p : r) }`, uses: ["und"] });
op({ id: "unarch", kind: "restore", body: `if (arch.length > 0) { let a = arch[0]; xs := [...xs.filter((r) => r.id != a.id), a] }`, uses: ["arch"] });
op({ id: "undo", kind: "restore", body: `if (hist.length > 0) { let p = hist[hist.length - 1]; fut := (f) => [xs, ...f]; hist := (h) => h.slice(0, -1); xs := p }`, uses: ["hist", "fut"] });
op({ id: "redo", kind: "restore", body: `if (fut.length > 0) { let p = fut[0]; hist := (h) => [...h, xs]; fut := (f) => f.slice(1); xs := p }`, uses: ["hist", "fut"] });

// (each row has two fields more than it shows: Solid's development build counts a record replaced by a fresh one with
// most of its leaves the same — IMMUTABLE_UPDATE_IN_STORE, r18's F5 — only where a record has a few)
const NEWROW = (shape: ShapeName) => shape === "nested" ? `{ id: nid, n: 0, a: "r", b: true, subs: [{ id: 1, v: 0 }] }` : `{ id: nid, n: 0, a: "r", b: true }`;
const FRESH = (shape: ShapeName) => shape === "nested" ? `[{ id: 1, n: 40, a: "p", b: true, subs: [{ id: 1, v: 40 }] }, { id: 2, n: 41, a: "q", b: false, subs: [] }]` : `[{ id: 1, n: 40, a: "p", b: true }, { id: 2, n: 41, a: "q", b: false }]`;
export const opsFor = (shape: ShapeName) => ops.filter(o => !o.shapes || o.shapes.includes(shape));
const byId = new Map(ops.map(o => [o.id, o]));

const rowRx = (shape: ShapeName, x: string) => `str(${x}.id) + ":" + str(${x}.n)${shape === "nested" ? ` + "[" + ${x}.subs.map((u) => str(u.v)).join(".") + "]"` : ""}`;
const rowsRx = (shape: ShapeName, x: string) => `${x}.map((r) => ${rowRx(shape, "r")}).join(",")`;
// what the frame shows: a letter and the value of each source the program has
type Part = { name: Uses | "shown"; rx: (sh: ShapeName) => string };
const parts: Part[] = [
  { name: "xs", rx: sh => `x=${"{"}${rowsRx(sh, "xs")}}` },
  { name: "snap", rx: sh => `s=${"{"}${rowsRx(sh, "snap")}}` },
  { name: "bk", rx: sh => `b=${"{"}bk == null ? "-" : ${rowsRx(sh, "bk")}}` },
  { name: "hist", rx: sh => `h=${"{"}hist.map((l) => ${rowsRx(sh, "l")}).join("/")}` },
  { name: "fut", rx: sh => `f=${"{"}fut.map((l) => ${rowsRx(sh, "l")}).join("/")}` },
  { name: "sel", rx: sh => `e=${"{"}sel == null ? "-" : ${rowRx(sh, "sel")}}` },
  { name: "und", rx: sh => `u=${"{"}und == undefined ? "-" : ${rowRx(sh, "und")}}` },
  { name: "rec", rx: sh => `r=${"{"}rec == null ? "-" : ${rowRx(sh, "rec.row")}}` },
  { name: "ui", rx: sh => `i=${"{"}ui.sel == null ? "-" : ${rowRx(sh, "ui.sel")}}` },
  { name: "arch", rx: sh => `a=${"{"}${rowsRx(sh, "arch")}}` },
  { name: "shown", rx: sh => `w=${"{"}${rowsRx(sh, "shown")}}` },
];

// ---- the program ---------------------------------------------------------------------------------------------------
const uses = (seq: string[]) => { const u = new Set<string>(["xs"]); for (const id of seq) for (const x of byId.get(id)!.uses) u.add(x); if (u.has("keepArg")) u.add("sel"); if (u.has("keepList")) u.add("snap"); return u; };
/** The program a sequence runs: the sources, the helpers and an action per operation it uses (`o_<id>`), nothing else;
 *  `buttons`: each operation a button's handler instead (compiler/test/sequences.mjs: one program for every sequence). */
export function program(shape: ShapeName, seq: string[], opts: { buttons?: boolean } = {}): string {
  const u = uses(seq); const PARTS = new Set(parts.filter(p => u.has(p.name)).map(p => p.name));
  const R = shape === "nested" ? "{ id: number; n: number; a: string; b: boolean; subs: S[] }" : "{ id: number; n: number; a: string; b: boolean }";
  const key = shape === "plain" ? "" : " key id";
  const xsInit = shape === "nested" ? `[{ id: 1, n: 1, a: "p", b: true, subs: [{ id: 1, v: 1 }] }, { id: 2, n: 2, a: "q", b: false, subs: [{ id: 1, v: 2 }] }]` : `[{ id: 1, n: 1, a: "p", b: true }, { id: 2, n: 2, a: "q", b: false }]`;
  const L: string[] = [];
  if (shape === "nested") L.push("type S = { id: number; v: number }");
  L.push(`type R = ${R}`, "export default component App() {", `  source xs: R[]${key} := ${xsInit}`);
  if (u.has("snap")) L.push("  source snap: R[] := []");
  if (u.has("bk")) L.push("  source bk: R[] | null := null");
  if (u.has("hist")) L.push("  source hist: R[][] := []");
  if (u.has("fut")) L.push("  source fut: R[][] := []");
  if (u.has("sel")) L.push("  source sel: R | null := null");
  if (u.has("und")) L.push("  source und: R | undefined := undefined");
  if (u.has("rec")) L.push("  source rec: { row: R } | null := null");
  if (u.has("ui")) L.push("  source ui: { sel: R | null } := { sel: null }");
  if (u.has("arch")) L.push(`  source arch: R[]${key} := []`);
  if (u.has("nid")) L.push("  source nid: number := 3");
  if (u.has("shown")) L.push("  shown = xs.filter((r) => r.n > 0)");
  if (u.has("bump")) L.push("  action bump(r: R) { r.n := r.n + 100 }");
  if (u.has("keepArg")) L.push("  action keepArg(r: R) { sel := r }");
  if (u.has("keepList")) L.push("  action keepList(l: R[]) { snap := l }");
  const body = (o: Op) => o.body.replace("NEWROW", NEWROW(shape)).replace("FRESH", FRESH(shape));
  const used = [...new Set(seq)].sort();
  if (!opts.buttons) for (const id of used) L.push(`  action o_${id}() { ${body(byId.get(id)!)} }`);
  const view = `<p class="out">${parts.filter(p => PARTS.has(p.name)).map(p => p.rx(shape)).join(" ; ")}</p>`;
  if (opts.buttons) {
    L.push("  <div>");
    for (const id of used) L.push(`    <button class="o_${id}" onClick={() => { ${body(byId.get(id)!)} }}>${id}</button>`);
    L.push(`    ${view}`, "  </div>");
  } else L.push(`  ${view}`);
  L.push("}");
  return L.join("\n");
}

// ---- drawing sequences ---------------------------------------------------------------------------------------------
const rng = (seed: number) => () => { seed |= 0; seed = (seed + 0x6d2b79f5) | 0; let t = Math.imul(seed ^ (seed >>> 15), 1 | seed); t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t; return ((t ^ (t >>> 14)) >>> 0) / 4294967296; };
/** A sequence of 3–8: a keep first (most of the time), then writes and restores — so that what was kept meets them. */
export function draw(shape: ShapeName, r: () => number): string[] {
  const all = opsFor(shape), kinds = { keep: all.filter(o => o.kind === "keep"), whole: all.filter(o => o.kind === "whole"), path: all.filter(o => o.kind === "path"), restore: all.filter(o => o.kind === "restore") };
  const pick = <T>(xs: T[]) => xs[Math.floor(r() * xs.length)];
  const n = 3 + Math.floor(r() * 6), seq: string[] = [];
  for (let i = 0; i < n; i++) {
    const w = r(); const k = i === 0 && w < 0.8 ? "keep" : w < 0.3 ? "keep" : w < 0.5 ? "whole" : w < 0.75 ? "path" : "restore";
    seq.push(pick(kinds[k as keyof typeof kinds]).id);
  }
  return seq;
}

// ---- running ---------------------------------------------------------------------------------------------------------
const here = fileURLToPath(new URL(".", import.meta.url));
export const RUNNERS = [
  { id: "ref-prod", env: {}, conds: ["--conditions=browser"] },
  { id: "ref-dev", env: { RX_DEV: "1" }, conds: ["--conditions=browser", "--conditions=development"] },
  { id: "crate-prod", env: { RX_CRATE: "1", RX_BUILT: "1" }, conds: ["--conditions=browser"] },
  { id: "crate-dev", env: { RX_CRATE: "1", RX_BUILT: "1", RX_DEV: "1" }, conds: ["--conditions=browser", "--conditions=development"] },
  { id: "oracle", env: { RX_ORACLE_DV33: "1" }, conds: ["--conditions=browser", "--conditions=development"], script: "oracle/run.ts" },   // plain Solid, DV-33's and DV-35's writes made as the runtime makes them
  { id: "oracle-dv33", env: {}, conds: ["--conditions=browser", "--conditions=development"], script: "oracle/run.ts" },   // plain Solid as it is: where it alone differs, DV-33/DV-35 (counted, not failed)
] as const;
export type Case = { name: string; shape: ShapeName; seq: string[]; text?: string; pasted?: number; refused?: string | null };
/** Check `src` (ref's checker: the crate's is held to it by the crate runners, which compile what it accepts) and paste
 *  each ALIASED_STATE's printed copy as printed — "write `NEW` in place of `OLD` (line n)": OLD's first word-bounded
 *  occurrence from line n — until it is accepted. Answers the accepted text, the copies pasted, and what still refuses it. */
/** ALIASED_STATE's printed copy pasted as printed — "write `NEW` in place of `OLD` (line n)": OLD's first word-bounded
 *  occurrence from line n (compiler/test/paste-apply.mjs `copy`). */
function pasteOne(src: string, d: Diagnostic): string | { refused: string } | undefined {
  const m = /write `([^`]+)` in place of `([^`]+)` \(line (\d+)\)/.exec(d.msg); if (!m) return undefined;
  const [, by, was, ln] = m, from = src.split("\n").slice(0, Number(ln) - 1).join("\n").length + (Number(ln) > 1 ? 1 : 0);
  const word = (c: string | undefined) => c !== undefined && /[\w$.]/.test(c);
  let at = src.indexOf(was, from); while (at >= 0 && (word(src[at - 1]) || word(src[at + was.length]) && /[\w$]$/.test(was))) at = src.indexOf(was, at + 1);
  if (at < 0) return { refused: `ALIASED_STATE's copy does not paste: no \`${was}\` from line ${ln}` };
  return src.slice(0, at) + by + src.slice(at + was.length);
}
export function accept(src: string, diags: (src: string) => Diagnostic[] = refDiags): { text: string; pasted: string[]; refused: string | null } {
  const pasted: string[] = [];
  const seen = new Set<string>();
  for (let round = 0; round < 200; round++) {
    const d = diags(src);
    if (!d.length) return { text: src, pasted, refused: null };
    const a = d.find(x => x.code === "ALIASED_STATE"), next = a && pasteOne(src, a);
    if (!next) return { text: src, pasted, refused: d.map(x => `${x.code} line ${x.line}: ${x.msg}`).join("\n") };
    if (typeof next !== "string") return { text: src, pasted, refused: next.refused };
    if (seen.has(next)) return { text: src, pasted, refused: `ALIASED_STATE: its copy pasted gives a text already seen — ${a!.msg}` }; seen.add(next);
    pasted.push(/write `([^`]+)` in place of `([^`]+)`/.exec(a!.msg)!.slice(1).reverse().join(" → ")); src = next;
  }
  return { text: src, pasted, refused: "ALIASED_STATE: still refused after 200 copies" };
}
/** The crate's checker (compiler/target/release/rxc) on the same text: its diagnostics, read from what it prints. */
export const crateDiags = (src: string, dir: string): Diagnostic[] => {
  mkdirSync(dir, { recursive: true }); writeFileSync(`${dir}/main.rx`, src);
  let text = ""; try { text = execFileSync(fileURLToPath(new URL("../compiler/target/release/rxc", import.meta.url)), ["check", "main.rx"], { cwd: dir, stdio: ["ignore", "pipe", "pipe"] }).toString(); } catch (e) { text = String((e as { stdout?: Buffer }).stdout ?? "") + String((e as { stderr?: Buffer }).stderr ?? ""); }
  return text.split("\n").flatMap(l => { const m = /^(?:.*\/)?main\.rx:(\d+):\d+: error (\S+) \[([^\]]+)\] (.*)$/.exec(l); return m ? [{ code: m[2], rule: m[3], line: Number(m[1]), msg: m[4] }] : []; });
};
const refDiags = (src: string): Diagnostic[] => { const sc = parseScenario("check", `# check\n\n## Program\n\n\`\`\`rx\n${src}\n\`\`\`\n`, here); return checkModules(moduleSet(sc, sc.program)).diags; };
const prepare = (c: Case): Case => { if (c.text !== undefined) return c; const a = accept(program(c.shape, c.seq)); return { ...c, text: a.text, pasted: a.pasted.length, refused: a.refused }; };
/** The accepted program of a sequence's actions (`o_<id>()`), each made a button's handler instead (its body as it is,
 *  copies and all): compiler/test/sequences.mjs serves one per shape, with every operation, and replays each sequence. */
export function asButtons(text: string): string {
  const L = text.split("\n"), bodies: [string, string][] = [], out: string[] = [];
  for (const l of L) { const m = /^  action o_(\w+)\(\) \{ (.*) \}$/.exec(l); if (m) bodies.push([m[1], m[2]]); else out.push(l); }
  const v = out.findIndex(l => l.startsWith('  <p class="out">'));
  out.splice(v, 1, "  <div>", ...bodies.map(([id, b]) => `    <button class="o_${id}" onClick={() => { ${b} }}>${id}</button>`), `  ${out[v].trim()}`, "  </div>");
  return out.join("\n");
}
/** The interpreter's frames of `seq` run on an accepted program of actions (`text`). */
export function framesOf(text: string, shape: ShapeName, seq: string[], dir: string): string[] { return interpFrames({ name: "S-seq-frames", shape, seq, text }, dir); }
/** The frames of a case: the interpreter's, of the accepted program (every runner must show them: plain Solid's among them). */
function interpFrames(c: Case, dir: string): string[] {
  const text = md(c, []); const r = runScenario(parseScenario(c.name, text, dir)); const frames: string[] = [];
  for (const l of r.lines) { const m = /instant (\d+): (?:expected frame '.*?' effects \[.*?\], got '(.*)' effects \[.*\]|(.*))$/.exec(l); if (m) frames[Number(m[1])] = (m[2] ?? m[3]).trim(); }
  return frames;
}
const md = (c: Case, frames: string[]) => `# ${c.name} — ${c.shape}: ${c.seq.join(", ")}\n\n## Program\n\n\`\`\`rx\n${c.text}\n\`\`\`\n\n## Frames\n\n| instant | action | frame | effect |\n| ------- | ------ | ----- | ------ |\n${["mount", ...c.seq.map(id => `handler \`o_${id}()\``)].map((a, i) => `| ${i} | ${a} | \`${frames[i]}\` | — |`).join("\n")}\n`;
/** Write each case (checked, its copies pasted) as a scenario of the interpreter's frames into `dir`; answer the checker's
 *  verdict for each (null: accepted, after its copies). */
function stage(cases: Case[], dir: string): Map<string, string | null> {
  rmSync(dir, { recursive: true, force: true }); mkdirSync(dir, { recursive: true });
  const verdicts = new Map<string, string | null>();
  for (let k = 0; k < cases.length; k++) {
    const c = cases[k] = prepare(cases[k]);
    verdicts.set(c.name, c.refused ?? null);
    if (c.refused) continue;
    writeFileSync(`${dir}/${c.name}.md`, md(c, interpFrames(c, dir)));
  }
  return verdicts;
}
/** Both checkers alike: each case checked again by the crate's, its printed copies pasted as printed — the same copies,
 *  the same text accepted. Answers each case where they part. */
function parity(cases: Case[], dir: string): Map<string, string> {
  const out = new Map<string, string>(), key = (d: Diagnostic) => `${d.line} ${d.code} ${d.msg}`;
  for (const c of cases) {
    let src = program(c.shape, c.seq);
    for (let round = 0; round < 200; round++) {
      const a = refDiags(src).map(key).sort(), b = crateDiags(src, `${dir}/crate`).map(key).sort();
      if (a.join("\n") !== b.join("\n")) { out.set(c.name, `after ${round} cop${round === 1 ? "y" : "ies"}: ref ${a.filter(x => !b.includes(x)).join(" | ") || "—"}; the crate ${b.filter(x => !a.includes(x)).join(" | ") || "—"}`); break; }
      const d = refDiags(src).find(x => x.code === "ALIASED_STATE"), next = d && pasteOne(src, d);
      if (!next || typeof next !== "string") break;
      src = next;
    }
  }
  return out;
}
/** ALIASED_STATE's own check: each accepted case run again by the interpreter with every source's whole value deep-copied
 *  where it is kept (src/runtime.ts `copyWholeKeeps`) — what an author expects of a keep. Its frames must be the shared
 *  ones: where they are not, the checker accepted a keep whose sharing shows. Answers each such case's lines. */
export function sharing(cases: { name: string; refused?: string | null }[], dir: string): Map<string, string> {
  const out = new Map<string, string>();
  copyWholeKeeps(true);
  try {
    for (const c of cases) {
      if (c.refused) continue;
      let r: { ok: boolean; lines: string[] };
      try { r = runScenario(parseScenario(c.name, readFileSync(`${dir}/${c.name}.md`, "utf8"), dir)); } catch (e) { r = { ok: false, lines: [`  ✗ ${(e as Error).message}`] }; }
      if (!r.ok) out.set(c.name, r.lines.filter(l => l.includes("✗")).join("\n").replace(/expected frame/g, "shared").replace(/got/g, "with every whole kept copied"));
    }
  } finally { copyWholeKeeps(false); }
  return out;
}
/** Run a folder of scenarios through one compiled runner (ref/compile/run.ts); answer each FAIL's lines. */
export function compiled(runner: typeof RUNNERS[number], dir: string): Map<string, string> {
  let text = "";
  try { text = execFileSync(process.execPath, ["--max-old-space-size=2048", "--experimental-strip-types", "--no-warnings", ...runner.conds, "script" in runner ? runner.script : "compile/run.ts"], { cwd: here, env: { ...process.env, ...runner.env, RX_SCENARIOS: dir }, maxBuffer: 1 << 28, timeout: 900_000 }).toString(); }
  catch (e) { text = String((e as { stdout?: Buffer }).stdout ?? e); }
  const out = new Map<string, string>(); let cur: string | null = null; const seen = new Set<string>();
  for (const l of text.split("\n")) {
    const m = /^(PASS|FAIL|SKIP) (\S+)/.exec(l);
    if (m) { cur = m[1] === "FAIL" ? m[2] : null; seen.add(m[2]); if (m[1] === "SKIP") out.set(m[2], "skipped (refused, not compiled, or not lowered)"); continue; }
    if (cur && /✗|~/.test(l)) out.set(cur, (out.get(cur) ? out.get(cur) + "\n" : "") + l.trim());
  }
  if (!seen.size) out.set("(run)", text.split("\n").slice(-15).join("\n"));
  return out;
}
/** Shrink a failing sequence for one runner: drop one operation at a time while it still fails, the candidates of a step run at once. */
function shrink(c: Case, fails: (cases: Case[]) => Set<string>, work: string): Case {
  let best = c;
  for (let round = 0; round < 12; round++) {
    const cands: Case[] = best.seq.map((_, i) => ({ ...best, name: `${best.name}-s${round}-${i}`, seq: best.seq.filter((_, j) => j !== i), text: undefined, pasted: undefined, refused: undefined })).filter(x => x.seq.length > 0);
    if (!cands.length) break;
    const bad = fails(cands);
    const next = cands.find(x => bad.has(x.name));
    if (!next) break;
    best = { ...next, name: c.name };
  }
  void work;
  return best;
}

// ---- main -----------------------------------------------------------------------------------------------------------
const isMain = process.argv[1] && fileURLToPath(import.meta.url) === process.argv[1];
if (isMain) {
  const args = process.argv.slice(2), opt = (f: string, d: string) => { const i = args.indexOf(f); return i < 0 ? d : args[i + 1]; };
  const long = args.includes("--long");
  const seed = Number(opt("--seed", long ? String(Date.now() % 1e9) : "1"));
  const count = Number(opt("--count", long ? "400" : "60"));   // per shape
  const shapes = (opt("--shape", "keyed,plain,nested").split(",")) as ShapeName[];
  const only = new Set(opt("--only", "checker,parity,sharing,oracle,oracle-dv33,ref-prod,ref-dev,crate-prod,crate-dev").split(","));
  const doShrink = args.includes("--shrink") || long;
  const work = fileURLToPath(new URL(`./compile/.out/sequences${opt("--tag", "")}/`, import.meta.url));
  const t0 = Date.now();
  const r = rng(seed); let cases: Case[] = []; const dedup = new Set<string>();
  for (const shape of shapes) for (let i = 0; i < count; i++) { const seq = draw(shape, r), k = shape + seq.join(","); if (dedup.has(k)) continue; dedup.add(k); cases.push({ name: `S-seq-${shape}-${i + 1}`, shape, seq }); }
  // (--random n: n more per shape from a seed of the clock, printed — a bounded budget of new sequences in every run; a
  // failure among them is reproduced with --seed <it> --count n)
  const extra = Number(opt("--random", "0")), seed2 = Date.now() % 1e9;
  if (extra) { const r2 = rng(seed2); for (const shape of shapes) for (let i = 0; i < extra; i++) { const seq = draw(shape, r2), k = shape + seq.join(","); if (dedup.has(k)) continue; dedup.add(k); cases.push({ name: `S-seq-${shape}-r${i + 1}`, shape, seq }); } }
  console.log(`sequences: seed ${seed}, ${cases.length} cases (${shapes.join(", ")}), ${ops.length} operations${extra ? `; ${extra} per shape more from seed ${seed2} (--seed ${seed2} --count ${extra})` : ""}`);
  const verdicts = stage(cases, `${work}all`);
  const pastedCases = cases.filter(c => c.pasted), copies = cases.reduce((n, c) => n + (c.pasted ?? 0), 0);
  const perShape = (cs: Case[]) => shapes.map(sh => `${sh} ${cs.filter(c => c.shape === sh).length}`).join(", ");
  console.log(`checker: ${cases.length - pastedCases.length} accepted as drawn; ${pastedCases.length} refused (ALIASED_STATE) and accepted with ${copies} printed cop${copies === 1 ? "y" : "ies"} pasted (${perShape(pastedCases)})`);
  let failed = false; const report: string[] = [];
  const failText = (runner: string, cs: Case[], dir: string): Map<string, string> => {
    const v = stage(cs, dir); const refused = new Map([...v].filter(([, x]) => x !== null) as [string, string][]);
    if (runner === "checker") return refused;
    if (runner === "sharing") return new Map([...sharing(cs, dir), ...refused]);
    if (runner === "parity") return parity(cs, dir);
    const out = compiled(RUNNERS.find(x => x.id === runner)!, dir); for (const [n, w] of refused) out.set(n, `refused: ${w}`); return out;
  };
  const results: Record<string, Map<string, string>> = {};
  if (only.has("checker")) results.checker = new Map([...verdicts].filter(([, x]) => x !== null) as [string, string][]);
  if (only.has("parity")) results.parity = parity(cases, `${work}all`);
  if (only.has("sharing")) results.sharing = sharing(cases, `${work}all`);
  for (const runner of RUNNERS) if (only.has(runner.id)) results[runner.id] = compiled(runner, `${work}all`);
  // (DV-33 and DV-35, Solid bugs, open — ref/oracle/repros/dv33-root-write-another-store.mjs: a root write handed a store's
  // proxy takes that store's object as it was made; dv35-nested-proxy-path-write.mjs: a proxy inside a record written at a
  // path stays a proxy, and a keyed reconcile swaps it whole. Plain Solid's own frames where it alone differs are counted.)
  if (results["oracle-dv33"]) {
    const dv = results["oracle-dv33"], own = [...dv.keys()].filter(n => !results.oracle?.has(n));
    console.log(`DV-33 oracle-dv33: plain Solid as it is differs on ${own.length} of ${cases.filter(c => !c.refused).length} only where a write is handed a store's proxy, at the root (DV-33) or inside a written record (DV-35) (the runtime guards both; ref/oracle RX_ORACLE_DV33)`);
    for (const n of own) dv.delete(n);
  }
  for (const [runner, fails] of Object.entries(results)) {
    const per: Record<ShapeName, number> = { keyed: 0, plain: 0, nested: 0 };
    for (const n of fails.keys()) { const c = cases.find(x => x.name === n); if (c) per[c.shape]++; }
    const judged = runner === "checker" ? cases.length : cases.filter(c => !c.refused).length;
    console.log(`${fails.size ? "FAIL" : "PASS"} ${runner}: ${judged - fails.size} of ${judged} ${runner === "checker" ? "accepted (after the printed copies)" : runner === "parity" ? "checked alike by the crate's checker (the same copies printed, the same text accepted)" : runner === "sharing" ? "the same frames with every whole kept copied (no accepted keep shows a write)" : "the interpreter's frames"}${fails.size ? ` (failing: keyed ${per.keyed}, plain ${per.plain}, nested ${per.nested})` : ""}`);
    if (fails.size) failed = true;
    const shown = [...fails].slice(0, doShrink ? 6 : 3);
    for (let [n, why] of shown) {
      const c = cases.find(x => x.name === n);
      if (!c) { console.log(`  ${n}: ${why}`); continue; }
      const min = doShrink ? shrink({ ...c, text: undefined }, cs => new Set(failText(runner, cs, `${work}shrink-${runner}`).keys()), work) : c;
      const p = prepare({ ...min, text: undefined });
      if (doShrink) why = failText(runner, [p], `${work}shrink-${runner}`).get(min.name) ?? why;
      report.push(`### ${runner}: ${n} (${c.shape}), shrunk from ${c.seq.length} to ${min.seq.length}: ${min.seq.join(", ")}\n\n\`\`\`rx\n${p.text}\n\`\`\`\n\n${why.split("\n").slice(0, 6).join("\n")}\n`);
      console.log(`  ${n}: ${c.seq.join(", ")}${doShrink ? `\n    shrunk: ${min.seq.join(", ")}` : ""}\n    ${why.split("\n").slice(0, 3).join("\n    ")}`);
    }
  }
  if (report.length) writeFileSync(`${work}REPORT.md`, `# sequences: seed ${seed}\n\n${report.join("\n")}`);
  if (report.length) console.log(`shrunk programs: ${work}REPORT.md`);
  console.log(`${((Date.now() - t0) / 1000).toFixed(0)} s`);
  if (failed) process.exitCode = 1;
  void cases;
}
