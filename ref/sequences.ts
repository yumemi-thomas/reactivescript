// 02 W-1a, 06 ST-2a, ST-4a (round H, re-check 18's F1): SEQUENCES of operations on a keyed list (and an unkeyed one, and a
// keyed list of rows that hold a keyed list), generated, against a model that is no runner's.
//
// Why: kept keyed rows failed three re-checks in a row (r16 keyed undo, r17 a row held alone or in a record, r18 a restore
// then a path write). Each round generated the one shape the review had found (ref/aliasing.ts: a keep, then one write),
// and the next review found the next shape — always a sequence: keep, write, restore, write again. Here the sequences are
// drawn at random, 3 to 8 operations long, from every way the language keeps a list or a row (a copy as ALIASED_STATE
// prints it, `[...xs]`, the list itself, a row alone, in a record, in a list, in a record source's field, in `T | null`
// and `T | undefined` sources, through an action's argument, from a filtered equation, an undo history, a second keyed
// list), every way it writes one (whole: `map`, `filter`, new rows, the same rows, by an updater; by path: at a row, below
// it, through an action's argument, through a kept row; restores: `xs := snap`, `xs := bk ?? xs`, undo, redo, a row put
// back, a local kept across a write).
//
// The model (`model`, below) is W-1a read plainly: a write is the only change of a value, and what a source is written is
// a value — so every write into a source places a deep copy of what it is given, and a source never shares a record or a
// list with another place. Reads in a handler see the state as the handler began (02 H-10), and its writes apply in order
// when it ends, a functional write to the slot as it stands then (W-6). The interpreter must show the model's frames, and
// every compiled runner — ref's emitter and the crate's, each in a production and a development build — must too.
//
//   node --experimental-strip-types --no-warnings ref/sequences.ts                  CI: seed 1, a bounded budget
//   node --experimental-strip-types --no-warnings ref/sequences.ts --long           a longer local run (more sequences, a seed from the clock)
//   … --seed n --count n --shape keyed|plain|nested --only interp,ref-prod,ref-dev,crate-prod,crate-dev --shrink --keep
// Each runner's FAILs are shrunk (--shrink, on by default in --long) to a minimal sequence and printed as a program.
import { mkdirSync, rmSync, writeFileSync, readFileSync, existsSync } from "node:fs";
import { execFileSync } from "node:child_process";
import { fileURLToPath } from "node:url";
import { parseScenario, runScenario } from "./src/scenario.ts";

// ---- the shapes ----------------------------------------------------------------------------------------------------
export type ShapeName = "keyed" | "plain" | "nested";
type Row = { id: number; n: number; a: string; b: boolean; subs?: { id: number; v: number }[] };
type State = { xs: Row[]; snap: Row[]; bk: Row[] | null; hist: Row[][]; fut: Row[][]; sel: Row | null; und: Row | undefined; rec: { row: Row } | null; ui: { sel: Row | null }; arch: Row[]; nid: number };
const init = (shape: ShapeName): State => ({
  xs: shape === "nested" ? [{ id: 1, n: 1, a: "p", b: true, subs: [{ id: 1, v: 1 }] }, { id: 2, n: 2, a: "q", b: false, subs: [{ id: 1, v: 2 }] }] : [{ id: 1, n: 1, a: "p", b: true }, { id: 2, n: 2, a: "q", b: false }],
  snap: [], bk: null, hist: [], fut: [], sel: null, und: undefined, rec: null, ui: { sel: null }, arch: [], nid: 3,
});

// ---- the operations ------------------------------------------------------------------------------------------------
// Each is the body of an action of the program (so the emitter under test compiles it, the crate's as ref's), the sources
// and helpers it needs, and what it does in the model: the writes it makes, read from the state as the handler began.
type Write = { to: keyof State; path: (string | number)[]; v: unknown };   // v: a value, or a function of the slot (W-6)
type Op = { id: string; kind: "keep" | "whole" | "path" | "restore"; body: string; uses: (keyof State | "shown" | "bump" | "keepArg" | "keepList")[]; model: (s: State) => Write[]; shapes?: ShapeName[] };
const clone = <T>(v: T): T => v === undefined ? v : structuredClone(v);
const at = (l: Row[], i: number) => l.length > i ? l[i] : undefined;
const shownOf = (s: State) => s.xs.filter(r => r.n > 0);
const ops: Op[] = [];
const op = (o: Op) => ops.push(o);
for (const I of [0, 1]) {
  // keeps
  op({ id: `selRow${I}`, kind: "keep", body: `if (xs.length > ${I}) { sel := xs[${I}] }`, uses: ["sel"], model: s => at(s.xs, I) ? [{ to: "sel", path: [], v: s.xs[I] }] : [] });
  op({ id: `undRow${I}`, kind: "keep", body: `if (xs.length > ${I}) { und := xs[${I}] }`, uses: ["und"], model: s => at(s.xs, I) ? [{ to: "und", path: [], v: s.xs[I] }] : [] });
  op({ id: `recRow${I}`, kind: "keep", body: `if (xs.length > ${I}) { rec := { row: xs[${I}] } }`, uses: ["rec"], model: s => at(s.xs, I) ? [{ to: "rec", path: [], v: { row: s.xs[I] } }] : [] });
  op({ id: `uiRow${I}`, kind: "keep", body: `if (xs.length > ${I}) { ui.sel := xs[${I}] }`, uses: ["ui"], model: s => at(s.xs, I) ? [{ to: "ui", path: ["sel"], v: s.xs[I] }] : [] });
  op({ id: `uiWhole${I}`, kind: "keep", body: `if (xs.length > ${I}) { ui := { sel: xs[${I}] } }`, uses: ["ui"], model: s => at(s.xs, I) ? [{ to: "ui", path: [], v: { sel: s.xs[I] } }] : [] });
  op({ id: `argRow${I}`, kind: "keep", body: `if (xs.length > ${I}) { keepArg(xs[${I}]) }`, uses: ["sel", "keepArg"], model: s => at(s.xs, I) ? [{ to: "sel", path: [], v: s.xs[I] }] : [] });
  op({ id: `archRow${I}`, kind: "keep", body: `if (xs.length > ${I}) { let r = xs[${I}]; arch := [...arch.filter((a) => a.id != r.id), r] }`, uses: ["arch"], model: s => at(s.xs, I) ? [{ to: "arch", path: [], v: [...s.arch.filter(a => a.id !== s.xs[I].id), s.xs[I]] }] : [] });
  // path writes
  op({ id: `pathN${I}`, kind: "path", body: `if (xs.length > ${I}) { xs[${I}].n := ${7 + I} }`, uses: [], model: s => at(s.xs, I) ? [{ to: "xs", path: [I, "n"], v: 7 + I }] : [] });
  op({ id: `pathFn${I}`, kind: "path", body: `if (xs.length > ${I}) { xs[${I}].n := (v) => v + 1 }`, uses: [], model: s => at(s.xs, I) ? [{ to: "xs", path: [I, "n"], v: (v: number) => v + 1 }] : [] });
  op({ id: `pathRow${I}`, kind: "path", body: `if (xs.length > ${I}) { xs[${I}] := { ...xs[${I}], n: ${30 + I} } }`, uses: [], model: s => at(s.xs, I) ? [{ to: "xs", path: [I], v: { ...s.xs[I], n: 30 + I } }] : [] });
  op({ id: `pathSub${I}`, kind: "path", shapes: ["nested"], body: `if (xs.length > ${I} && xs[${I}].subs.length > 0) { xs[${I}].subs[0].v := ${50 + I} }`, uses: [], model: s => at(s.xs, I) && s.xs[I].subs!.length > 0 ? [{ to: "xs", path: [I, "subs", 0, "v"], v: 50 + I }] : [] });
  op({ id: `addSub${I}`, kind: "path", shapes: ["nested"], body: `if (xs.length > ${I}) { xs[${I}].subs := [...xs[${I}].subs, { id: xs[${I}].subs.length + 1, v: 0 }] }`, uses: [], model: s => at(s.xs, I) ? [{ to: "xs", path: [I, "subs"], v: [...s.xs[I].subs!, { id: s.xs[I].subs!.length + 1, v: 0 }] }] : [] });
}
for (const ID of [1, 2]) {
  op({ id: `edit${ID}`, kind: "whole", body: `xs := xs.map((r) => r.id == ${ID} ? { ...r, n: r.n + 1 } : r)`, uses: [], model: s => [{ to: "xs", path: [], v: s.xs.map(r => r.id === ID ? { ...r, n: r.n + 1 } : r) }] });
  op({ id: `updEdit${ID}`, kind: "whole", body: `xs := (v) => v.map((r) => r.id == ${ID} ? { ...r, n: r.n + 10 } : r)`, uses: [], model: () => [{ to: "xs", path: [], v: (v: Row[]) => v.map(r => r.id === ID ? { ...r, n: r.n + 10 } : r) }] });
  op({ id: `drop${ID}`, kind: "whole", body: `xs := xs.filter((r) => r.id != ${ID})`, uses: [], model: s => [{ to: "xs", path: [], v: s.xs.filter(r => r.id !== ID) }] });
}
op({ id: "editAll", kind: "whole", body: `xs := xs.map((r) => ({ ...r, n: r.n * 2 }))`, uses: [], model: s => [{ to: "xs", path: [], v: s.xs.map(r => ({ ...r, n: r.n * 2 })) }] });
op({ id: "editSubs", kind: "whole", shapes: ["nested"], body: `xs := xs.map((r) => ({ ...r, subs: r.subs.map((u) => ({ ...u, v: u.v + 1 })) }))`, uses: [], model: s => [{ to: "xs", path: [], v: s.xs.map(r => ({ ...r, subs: r.subs!.map(u => ({ ...u, v: u.v + 1 })) })) }] });
op({ id: "add", kind: "whole", body: `xs := [...xs, NEWROW]; nid := nid + 1`, uses: ["nid"], model: s => [{ to: "xs", path: [], v: [...s.xs, newRow(s)] }, { to: "nid", path: [], v: s.nid + 1 }] });
op({ id: "same", kind: "whole", body: `xs := xs.map((r) => r)`, uses: [], model: s => [{ to: "xs", path: [], v: s.xs }] });
op({ id: "reverse", kind: "whole", body: `xs := xs.toReversed()`, uses: [], model: s => [{ to: "xs", path: [], v: [...s.xs].reverse() }] });
op({ id: "fresh", kind: "whole", body: `xs := FRESH`, uses: [], model: s => [{ to: "xs", path: [], v: freshRows(s) }] });
// keeps of the whole list
op({ id: "snapCopy", kind: "keep", body: `snap := xs.map((r) => ({ ...r }))`, uses: ["snap"], model: s => [{ to: "snap", path: [], v: s.xs }] });
op({ id: "snapSpread", kind: "keep", body: `snap := [...xs]`, uses: ["snap"], model: s => [{ to: "snap", path: [], v: s.xs }] });
op({ id: "snapWhole", kind: "keep", body: `snap := xs`, uses: ["snap"], model: s => [{ to: "snap", path: [], v: s.xs }] });
op({ id: "bkCopy", kind: "keep", body: `bk := xs.map((r) => ({ ...r }))`, uses: ["bk"], model: s => [{ to: "bk", path: [], v: s.xs }] });
op({ id: "bkSpread", kind: "keep", body: `bk := [...xs]`, uses: ["bk"], model: s => [{ to: "bk", path: [], v: s.xs }] });
op({ id: "bkWhole", kind: "keep", body: `bk := xs`, uses: ["bk"], model: s => [{ to: "bk", path: [], v: s.xs }] });
op({ id: "argList", kind: "keep", body: `keepList(xs)`, uses: ["snap", "keepList"], model: s => [{ to: "snap", path: [], v: s.xs }] });
op({ id: "push", kind: "keep", body: `hist := (h) => [...h, xs]; fut := []`, uses: ["hist", "fut"], model: s => [{ to: "hist", path: [], v: (h: Row[][]) => [...h, s.xs] }, { to: "fut", path: [], v: [] }] });
op({ id: "pushCopy", kind: "keep", body: `hist := [...hist, xs.map((r) => ({ ...r }))]; fut := []`, uses: ["hist", "fut"], model: s => [{ to: "hist", path: [], v: [...s.hist, s.xs] }, { to: "fut", path: [], v: [] }] });
op({ id: "shownSel", kind: "keep", body: `if (shown.length > 0) { sel := shown[0] }`, uses: ["sel", "shown"], model: s => shownOf(s).length ? [{ to: "sel", path: [], v: shownOf(s)[0] }] : [] });
op({ id: "localKeep", kind: "keep", body: `let k = xs; xs := xs.map((r) => ({ ...r, n: r.n + 3 })); snap := k`, uses: ["snap"], model: s => [{ to: "xs", path: [], v: s.xs.map(r => ({ ...r, n: r.n + 3 })) }, { to: "snap", path: [], v: s.xs }] });
// (round H: a row saved in a local before an edit, then kept — the undo of one row, "save the old row before editing it")
op({ id: "localRowPath", kind: "keep", body: `if (xs.length > 0) { let old = xs[0]; xs[0].n := 9; snap := [old] }`, uses: ["snap"], model: s => s.xs.length ? [{ to: "xs", path: [0, "n"], v: 9 }, { to: "snap", path: [], v: [s.xs[0]] }] : [] });
op({ id: "localRowWhole", kind: "keep", body: `if (xs.length > 0) { let old = xs[0]; xs := xs.map((r) => r.id == old.id ? { ...r, n: r.n + 5 } : r); snap := [old] }`, uses: ["snap"], model: s => s.xs.length ? [{ to: "xs", path: [], v: s.xs.map(r => r.id === s.xs[0].id ? { ...r, n: r.n + 5 } : r) }, { to: "snap", path: [], v: [s.xs[0]] }] : [] });
// writes through what was kept, and of what keeps
op({ id: "selPath", kind: "path", body: `if (sel != null) { sel := { ...sel, n: 70 } }`, uses: ["sel"], model: s => s.sel ? [{ to: "sel", path: [], v: { ...s.sel, n: 70 } }] : [] });
op({ id: "uiPath", kind: "path", body: `if (ui.sel != null) { ui.sel.n := 71 }`, uses: ["ui"], model: s => s.ui.sel ? [{ to: "ui", path: ["sel", "n"], v: 71 }] : [] });
op({ id: "snapPath", kind: "path", body: `if (snap.length > 0) { snap[0].n := 72 }`, uses: ["snap"], model: s => s.snap.length ? [{ to: "snap", path: [0, "n"], v: 72 }] : [] });
op({ id: "archPath", kind: "path", body: `if (arch.length > 0) { arch[0].n := 73 }`, uses: ["arch"], model: s => s.arch.length ? [{ to: "arch", path: [0, "n"], v: 73 }] : [] });
// restores
op({ id: "restoreSnap", kind: "restore", body: `xs := snap`, uses: ["snap"], model: s => [{ to: "xs", path: [], v: s.snap }] });
op({ id: "restoreBk", kind: "restore", body: `if (bk != null) { xs := bk }`, uses: ["bk"], model: s => s.bk ? [{ to: "xs", path: [], v: s.bk }] : [] });
op({ id: "restoreBkQ", kind: "restore", body: `xs := bk ?? xs`, uses: ["bk"], model: s => [{ to: "xs", path: [], v: s.bk ?? s.xs }] });
op({ id: "putSel", kind: "restore", body: `if (sel != null) { let p = sel; xs := xs.map((r) => r.id == p.id ? p : r) }`, uses: ["sel"], model: s => s.sel ? [{ to: "xs", path: [], v: s.xs.map(r => r.id === s.sel!.id ? s.sel! : r) }] : [] });
op({ id: "putRec", kind: "restore", body: `if (rec != null) { let p = rec.row; xs := xs.map((r) => r.id == p.id ? p : r) }`, uses: ["rec"], model: s => s.rec ? [{ to: "xs", path: [], v: s.xs.map(r => r.id === s.rec!.row.id ? s.rec!.row : r) }] : [] });
op({ id: "putUi", kind: "restore", body: `if (ui.sel != null) { let p = ui.sel; xs := xs.map((r) => r.id == p.id ? p : r) }`, uses: ["ui"], model: s => s.ui.sel ? [{ to: "xs", path: [], v: s.xs.map(r => r.id === s.ui.sel!.id ? s.ui.sel! : r) }] : [] });
op({ id: "putUnd", kind: "restore", body: `if (und != undefined) { let p = und; xs := xs.map((r) => r.id == p.id ? p : r) }`, uses: ["und"], model: s => s.und ? [{ to: "xs", path: [], v: s.xs.map(r => r.id === s.und!.id ? s.und! : r) }] : [] });
op({ id: "unarch", kind: "restore", body: `if (arch.length > 0) { let a = arch[0]; xs := [...xs.filter((r) => r.id != a.id), a] }`, uses: ["arch"], model: s => s.arch.length ? [{ to: "xs", path: [], v: [...s.xs.filter(r => r.id !== s.arch[0].id), s.arch[0]] }] : [] });
op({ id: "undo", kind: "restore", body: `if (hist.length > 0) { let p = hist[hist.length - 1]; fut := (f) => [xs, ...f]; hist := (h) => h.slice(0, -1); xs := p }`, uses: ["hist", "fut"], model: s => s.hist.length ? [{ to: "fut", path: [], v: (f: Row[][]) => [s.xs, ...f] }, { to: "hist", path: [], v: (h: Row[][]) => h.slice(0, -1) }, { to: "xs", path: [], v: s.hist[s.hist.length - 1] }] : [] });
op({ id: "redo", kind: "restore", body: `if (fut.length > 0) { let p = fut[0]; hist := (h) => [...h, xs]; fut := (f) => f.slice(1); xs := p }`, uses: ["hist", "fut"], model: s => s.fut.length ? [{ to: "hist", path: [], v: (h: Row[][]) => [...h, s.xs] }, { to: "fut", path: [], v: (f: Row[][]) => f.slice(1) }, { to: "xs", path: [], v: s.fut[0] }] : [] });

let SHAPE: ShapeName = "keyed";
// (each row has two fields more than it shows: Solid's development build counts a record replaced by a fresh one with
// most of its leaves the same — IMMUTABLE_UPDATE_IN_STORE, r18's F5 — only where a record has a few)
const newRow = (s: State): Row => SHAPE === "nested" ? { id: s.nid, n: 0, a: "r", b: true, subs: [{ id: 1, v: 0 }] } : { id: s.nid, n: 0, a: "r", b: true };
const freshRows = (_s: State): Row[] => SHAPE === "nested" ? [{ id: 1, n: 40, a: "p", b: true, subs: [{ id: 1, v: 40 }] }, { id: 2, n: 41, a: "q", b: false, subs: [] }] : [{ id: 1, n: 40, a: "p", b: true }, { id: 2, n: 41, a: "q", b: false }];
const NEWROW = (shape: ShapeName) => shape === "nested" ? `{ id: nid, n: 0, a: "r", b: true, subs: [{ id: 1, v: 0 }] }` : `{ id: nid, n: 0, a: "r", b: true }`;
const FRESH = (shape: ShapeName) => shape === "nested" ? `[{ id: 1, n: 40, a: "p", b: true, subs: [{ id: 1, v: 40 }] }, { id: 2, n: 41, a: "q", b: false, subs: [] }]` : `[{ id: 1, n: 40, a: "p", b: true }, { id: 2, n: 41, a: "q", b: false }]`;
export const opsFor = (shape: ShapeName) => ops.filter(o => !o.shapes || o.shapes.includes(shape));
const byId = new Map(ops.map(o => [o.id, o]));

// ---- the model -----------------------------------------------------------------------------------------------------
/** W-1a read plainly: every write into a source places a deep copy; reads see the state as the handler began. */
export function model(shape: ShapeName, seq: string[], shownOps: string[] = seq): string[] {
  SHAPE = shape; const u = uses(shownOps); const shown = new Set(parts.filter(p => u.has(p.name)).map(p => p.name));
  const frame = (sh: ShapeName, st: State) => parts.filter(p => shown.has(p.name)).map(p => p.js(sh, st)).join(" ; ");
  const s = init(shape); const frames = [frame(shape, s)];
  for (const id of seq) {
    const start = clone(s);
    for (const w of byId.get(id)!.model(start)) {
      if (w.path.length === 0) { (s as Record<string, unknown>)[w.to] = clone(typeof w.v === "function" ? (w.v as (x: unknown) => unknown)(clone(s[w.to])) : w.v); continue; }
      let o: any = s[w.to]; for (const k of w.path.slice(0, -1)) o = o[k];
      const last = w.path[w.path.length - 1];
      o[last] = clone(typeof w.v === "function" ? (w.v as (x: unknown) => unknown)(clone(o[last])) : w.v);
    }
    frames.push(frame(shape, s));
  }
  return frames;
}
const rowJs = (shape: ShapeName) => (r: Row) => `${r.id}:${r.n}${shape === "nested" ? `[${r.subs!.map(u => u.v).join(".")}]` : ""}`;
const rowRx = (shape: ShapeName, x: string) => `str(${x}.id) + ":" + str(${x}.n)${shape === "nested" ? ` + "[" + ${x}.subs.map((u) => str(u.v)).join(".") + "]"` : ""}`;
const rowsRx = (shape: ShapeName, x: string) => `${x}.map((r) => ${rowRx(shape, "r")}).join(",")`;
// what the frame shows: a letter and the value of each source the program has (all of them: the model's frame is the same text)
type Part = { name: keyof State | "shown"; rx: (sh: ShapeName) => string; js: (sh: ShapeName, s: State) => string };
const parts: Part[] = [
  { name: "xs", rx: sh => `x=${"{"}${rowsRx(sh, "xs")}}`, js: (sh, s) => `x=${s.xs.map(rowJs(sh)).join(",")}` },
  { name: "snap", rx: sh => `s=${"{"}${rowsRx(sh, "snap")}}`, js: (sh, s) => `s=${s.snap.map(rowJs(sh)).join(",")}` },
  { name: "bk", rx: sh => `b=${"{"}bk == null ? "-" : ${rowsRx(sh, "bk")}}`, js: (sh, s) => `b=${s.bk == null ? "-" : s.bk.map(rowJs(sh)).join(",")}` },
  { name: "hist", rx: sh => `h=${"{"}hist.map((l) => ${rowsRx(sh, "l")}).join("/")}`, js: (sh, s) => `h=${s.hist.map(l => l.map(rowJs(sh)).join(",")).join("/")}` },
  { name: "fut", rx: sh => `f=${"{"}fut.map((l) => ${rowsRx(sh, "l")}).join("/")}`, js: (sh, s) => `f=${s.fut.map(l => l.map(rowJs(sh)).join(",")).join("/")}` },
  { name: "sel", rx: sh => `e=${"{"}sel == null ? "-" : ${rowRx(sh, "sel")}}`, js: (sh, s) => `e=${s.sel == null ? "-" : rowJs(sh)(s.sel)}` },
  { name: "und", rx: sh => `u=${"{"}und == undefined ? "-" : ${rowRx(sh, "und")}}`, js: (sh, s) => `u=${s.und == null ? "-" : rowJs(sh)(s.und)}` },
  { name: "rec", rx: sh => `r=${"{"}rec == null ? "-" : ${rowRx(sh, "rec.row")}}`, js: (sh, s) => `r=${s.rec == null ? "-" : rowJs(sh)(s.rec.row)}` },
  { name: "ui", rx: sh => `i=${"{"}ui.sel == null ? "-" : ${rowRx(sh, "ui.sel")}}`, js: (sh, s) => `i=${s.ui.sel == null ? "-" : rowJs(sh)(s.ui.sel)}` },
  { name: "arch", rx: sh => `a=${"{"}${rowsRx(sh, "arch")}}`, js: (sh, s) => `a=${s.arch.map(rowJs(sh)).join(",")}` },
  { name: "shown", rx: sh => `w=${"{"}${rowsRx(sh, "shown")}}`, js: (sh, s) => `w=${shownOf(s).map(rowJs(sh)).join(",")}` },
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
] as const;
type Case = { name: string; shape: ShapeName; seq: string[] };
/** `--truth interp`: the interpreter's frames as the expected ones (what the reviews compared): the runners' disagreement alone. */
let TRUTH: "model" | "interp" = "model";
function interpFrames(c: Case, dir: string): string[] {
  const text = md0(c, []); const r = runScenario(parseScenario(c.name, text, dir)); const frames: string[] = [];
  for (const l of r.lines) { const m = /instant (\d+): (?:expected frame '.*?' effects \[.*?\], got '(.*)' effects \[.*\]|(.*))$/.exec(l); if (m) frames[Number(m[1])] = (m[2] ?? m[3]).trim(); }
  return frames;
}
const md = (c: Case, frames: string[]) => md0(c, frames);
const md0 = (c: Case, frames: string[]) => `# ${c.name} — ${c.shape}: ${c.seq.join(", ")}\n\n## Program\n\n\`\`\`rx\n${program(c.shape, c.seq)}\n\`\`\`\n\n## Frames\n\n| instant | action | frame | effect |\n| ------- | ------ | ----- | ------ |\n${["mount", ...c.seq.map(id => `handler \`o_${id}()\``)].map((a, i) => `| ${i} | ${a} | \`${frames[i]}\` | — |`).join("\n")}\n`;
/** Write each case as a scenario (the model's frames) into `dir`; answer the interpreter's verdict for each. */
function stage(cases: Case[], dir: string): Map<string, string | null> {
  rmSync(dir, { recursive: true, force: true }); mkdirSync(dir, { recursive: true });
  const verdicts = new Map<string, string | null>();
  for (const c of cases) {
    const text = md(c, TRUTH === "interp" ? interpFrames(c, dir) : model(c.shape, c.seq)); writeFileSync(`${dir}/${c.name}.md`, text);
    let r: { ok: boolean; lines: string[] };
    try { r = runScenario(parseScenario(c.name, text, dir)); } catch (e) { r = { ok: false, lines: [`  ✗ ${(e as Error).message}`] }; }
    verdicts.set(c.name, r.ok ? null : r.lines.filter(l => l.includes("✗")).join("\n") || r.lines.join("\n"));
  }
  return verdicts;
}
/** Run a folder of scenarios through one compiled runner (ref/compile/run.ts); answer each FAIL's lines. */
function compiled(runner: typeof RUNNERS[number], dir: string): Map<string, string> {
  let text = "";
  try { text = execFileSync(process.execPath, ["--max-old-space-size=2048", "--experimental-strip-types", "--no-warnings", ...runner.conds, "compile/run.ts"], { cwd: here, env: { ...process.env, ...runner.env, RX_SCENARIOS: dir }, maxBuffer: 1 << 28, timeout: 900_000 }).toString(); }
  catch (e) { text = String((e as { stdout?: Buffer }).stdout ?? e); }
  const out = new Map<string, string>(); let cur: string | null = null; const seen = new Set<string>();
  for (const l of text.split("\n")) {
    const m = /^(PASS|FAIL|SKIP) (\S+)/.exec(l);
    if (m) { cur = m[1] === "FAIL" ? m[2] : null; seen.add(m[2]); if (m[1] === "SKIP") out.set(m[2], "skipped (refused or not compiled)"); continue; }
    if (cur && /✗|~/.test(l)) out.set(cur, (out.get(cur) ? out.get(cur) + "\n" : "") + l.trim());
  }
  if (!seen.size) out.set("(run)", text.split("\n").slice(-15).join("\n"));
  return out;
}
/** Shrink a failing sequence for one runner: drop one operation at a time while it still fails, the candidates of a step run at once. */
function shrink(c: Case, fails: (cases: Case[]) => Set<string>, work: string): Case {
  let best = c;
  for (let round = 0; round < 12; round++) {
    const cands: Case[] = best.seq.map((_, i) => ({ ...best, name: `${best.name}-s${round}-${i}`, seq: best.seq.filter((_, j) => j !== i) })).filter(x => x.seq.length > 0);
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
  const only = new Set(opt("--only", "interp,ref-prod,ref-dev,crate-prod,crate-dev").split(","));
  const doShrink = args.includes("--shrink") || long;
  if (opt("--truth", "model") === "interp") TRUTH = "interp";
  const work = fileURLToPath(new URL(`./compile/.out/sequences${opt("--tag", "")}/`, import.meta.url));
  const t0 = Date.now();
  const r = rng(seed); const cases: Case[] = []; const dedup = new Set<string>();
  for (const shape of shapes) for (let i = 0; i < count; i++) { const seq = draw(shape, r), k = shape + seq.join(","); if (dedup.has(k)) continue; dedup.add(k); cases.push({ name: `S-seq-${shape}-${i + 1}`, shape, seq }); }
  // (--random n: n more per shape from a seed of the clock, printed — a bounded budget of new sequences in every run; a
  // failure among them is reproduced with --seed <it> --count n)
  const extra = Number(opt("--random", "0")), seed2 = Date.now() % 1e9;
  if (extra) { const r2 = rng(seed2); for (const shape of shapes) for (let i = 0; i < extra; i++) { const seq = draw(shape, r2), k = shape + seq.join(","); if (dedup.has(k)) continue; dedup.add(k); cases.push({ name: `S-seq-${shape}-r${i + 1}`, shape, seq }); } }
  console.log(`sequences: seed ${seed}, ${cases.length} cases (${shapes.join(", ")}), ${ops.length} operations${extra ? `; ${extra} per shape more from seed ${seed2} (--seed ${seed2} --count ${extra})` : ""}`);
  const verdicts = stage(cases, `${work}all`);
  let failed = false; const report: string[] = [];
  const failsOf = (runner: string, cs: Case[], dir: string): Set<string> => {
    return new Set(failText(runner, cs, dir).keys());
  };
  const failText = (runner: string, cs: Case[], dir: string): Map<string, string> => {
    if (runner === "interp") { const v = stage(cs, dir); return new Map([...v].filter(([, x]) => x !== null) as [string, string][]); }
    stage(cs, dir); return compiled(RUNNERS.find(x => x.id === runner)!, dir);
  };
  const results: Record<string, Map<string, string>> = {};
  if (only.has("interp")) results.interp = new Map([...verdicts].filter(([, x]) => x !== null) as [string, string][]);
  for (const runner of RUNNERS) if (only.has(runner.id)) results[runner.id] = compiled(runner, `${work}all`);
  for (const [runner, fails] of Object.entries(results)) {
    const per: Record<ShapeName, number> = { keyed: 0, plain: 0, nested: 0 };
    for (const n of fails.keys()) { const c = cases.find(x => x.name === n); if (c) per[c.shape]++; }
    console.log(`${fails.size ? "FAIL" : "PASS"} ${runner}: ${cases.length - fails.size} of ${cases.length} the model's frames${fails.size ? ` (failing: keyed ${per.keyed}, plain ${per.plain}, nested ${per.nested})` : ""}`);
    if (fails.size) failed = true;
    const shown = [...fails].slice(0, doShrink ? 6 : 3);
    for (let [n, why] of shown) {
      const c = cases.find(x => x.name === n);
      if (!c) { console.log(`  ${n}: ${why}`); continue; }
      const min = doShrink ? shrink(c, cs => failsOf(runner, cs, `${work}shrink-${runner}`), work) : c;
      const frames = model(min.shape, min.seq);
      if (doShrink) why = failText(runner, [min], `${work}shrink-${runner}`).get(min.name) ?? why;
      report.push(`### ${runner}: ${n} (${c.shape}), shrunk from ${c.seq.length} to ${min.seq.length}: ${min.seq.join(", ")}\n\n\`\`\`rx\n${program(min.shape, min.seq)}\n\`\`\`\n\nmodel: ${frames.map(f => `\`${f}\``).join(" → ")}\n\n${why.split("\n").slice(0, 4).join("\n")}\n`);
      console.log(`  ${n}: ${c.seq.join(", ")}${doShrink ? `\n    shrunk: ${min.seq.join(", ")}` : ""}\n    ${why.split("\n").slice(0, 3).join("\n    ")}`);
    }
  }
  if (report.length) writeFileSync(`${work}REPORT.md`, `# sequences: seed ${seed}\n\n${report.join("\n")}`);
  if (report.length) console.log(`shrunk programs: ${work}REPORT.md`);
  console.log(`${((Date.now() - t0) / 1000).toFixed(0)} s`);
  if (failed) process.exitCode = 1;
  void readFileSync; void existsSync;
}
