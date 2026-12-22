// 06 AC-1b…AC-1e: what the compiler reads off an imperative body. Which arrows are actions without the keyword (AC-1b), and
// the checks every imperative run gets: a plain write an action holds across an `await` (HELD_WRITE, AC-1c), a read of a
// source the same change already wrote (STALE_OWN_READ, AC-1d), and a write after an `await` computed from the same source
// as read before it (STALE_WRITE_BACK, AC-1e), and a write into an answer after an `await` of anything but the server's (STALE_CAPTURE, AC-1g). Solid sees none of them: a TypeScript body's promises and reads are not
// visible to it, which is why it asks for `action(function* …)` and lets a stale read or a lost update through.
import { first } from "./locals.ts";
import type { Expr, Stmt } from "./ast.ts";
import { subExprs } from "./check.ts";
import { freeNames } from "./names.ts";
import { covers, Env, givesItem, isParam, keepsItems, litKey, part, runs, Taker, uniqueReads } from "./taken.ts";
import { RUNS } from "./uses.ts";
import type { Grown, Known, Path, Read, Take } from "./taken.ts";

export type Trigger = "optimistic" | "affects" | "write+await";
type Fn = Extract<Expr, { k: "fn" }>;
type Closures = Map<string, Fn>;

/** AC-1: a run suspends only at a statement-level `await` (`await e`, `let v = await e`, either with a `catch`). */
export const stmtAwait = (s: Stmt): boolean => (s.k === "let" || s.k === "expr") && (s.e.k === "await" || (s.e.k === "catch" && s.e.e.k === "await"));

/** Whether a body waits: a statement of it, at any depth but a closure's. */
export const waits = (ss: Stmt[]): boolean => ss.some(s => stmtAwait(s) || s.k === "sif" && (waits(s.t) || waits(s.f)) || s.k === "for" && waits(s.body) || s.k === "try" && (waits(s.body) || waits(s.handler ?? []) || waits(s.fin ?? [])));
/** The local closures a body's own statements call by name: `let f = () => { … }`, statement-bodied, not an action of its own. */
const closureOf = (s: Stmt): Fn | null => s.k === "let" && s.e.k === "fn" && s.e.stmts && !inferredAction(s.e.stmts) ? s.e : null;
const calledClosure = (e: Expr, cl: Closures): Fn | null => e.k === "call" && e.f.k === "id" && cl.has(e.f.name) ? cl.get(e.f.name)! : null;

/** AC-1b: why an arrow's body is an action — it guesses, declares `affects`, or both writes a source and awaits — or null for
 *  a plain run. Its own statements only: not the bodies of closures in it (each is inferred on its own), not an inline
 *  `action { … }` (its own run), but through the local closures it calls (a call runs the closure's writes in this run). */
export function inferredAction(stmts: Stmt[]): Trigger | null {
  let guess: Trigger | null = null, write = false, wait = false;
  const seen = new Set<Fn>();
  const go = (ss: Stmt[], cl: Closures): void => {
    const local = new Map(cl);
    for (const s of ss) {
      const c = closureOf(s); if (c) local.set((s as { name: string }).name, c); else if (s.k === "let") local.delete(s.name);
      const called = (s.k === "expr" || s.k === "let") ? calledClosure(s.e, local) : null;
      if (called && !seen.has(called)) { seen.add(called); go(called.stmts!, local); }
      switch (s.k) {
        case "optimistic": guess ??= "optimistic"; break;
        case "affects": guess ??= "affects"; break;
        case "write": write = true; break;
        case "let": case "expr": if (stmtAwait(s)) wait = true; break;
        case "sif": go(s.t, local); go(s.f, local); break;
        case "for": go(s.body, local); break;
        case "try": go(s.body, local); if (s.handler) go(s.handler, local); if (s.fin) go(s.fin, local); break;
      }
    }
  };
  go(stmts, new Map());
  return guess ?? (write && wait ? "write+await" : null);
}
export const triggerText = (t: Trigger): string => t === "write+await" ? "it writes and awaits" : `it has \`${t === "optimistic" ? "guess" : t}\``;

export type Finding = { code: "HELD_WRITE" | "STALE_OWN_READ" | "STALE_WRITE_BACK" | "STALE_CAPTURE" | "ANALYSIS_TOO_DEEP"; name: string; via?: string };
/** A parameter type that names a plain value (an id, a title, a position), not a row: `number`, `string`, `boolean`, literals, `null`. */
export const scalarType = (t?: string): boolean => !!t && t.split("|").every(m => /^\s*(number|string|boolean|null|undefined|"[^"]*"|'[^']*'|-?\d+(\.\d+)?)\s*$/.test(m));
/** AC-1h: what a run tells the module-wide lost-update check. `awaits`: it suspends; `inline`: it launches an inline action that
 *  suspends; `calls`: the calls its own statements make, in source order (an action it launches holds its writes, AC-1),
 *  each with the sources its arguments read as this change reads them and the run's parameters they name; `writes`: its
 *  plain writes; `held`: in an action, the plain writes a later `await` holds (AC-1); `rmw`: plain writes whose value reads
 *  the written source as this change reads it (not across an `await`, which is AC-1e), `kept`: what each write
 *  and each inline action was computed from, with its statement; `passes`: plain writes whose value names a parameter of the run (`action set(v) { x := v }`: a caller's `set(x + 1)` reads and writes `x`); `epochs`: the
 *  most `await`s a path passes (a call at a lower `epoch` comes before an `await` of the run). */
export type RunWrite = { name: string; path: string[]; line?: number; s: Stmt; value: Expr; epoch: number; keys: [of: number[], is: boolean][] };   // value, epoch: what is written, and how many `await`s came before it; keys: for each step of `path`, the run's parameters its key is computed from, and whether it is one of them as it is
/** from: what each argument was computed from (`Uses`); awaited: whether the statement awaits what the call answers;
 *  alone: the call is its whole statement, so what it answers is dropped; arms: the arms of the run's `if`s it stands in;
 *  turns: the arguments that name the item of a loop it stands in, or a local computed from it: another value on each turn. */
export type RunCall = { prior: number[]; before?: Map<string, Path[]>; f: Expr; args: Expr[]; reads: { k: string; path: Path }[][]; params: number[][]; epoch: number; line?: number; s: Stmt; from: Uses[]; awaited: boolean; alone: boolean; arms: Stmt[][]; turns: number[] };
/** AC-1h (2026-12-16): the plain reads a value was computed from, through locals, `peek` and the closures called for it: a name
 *  ("()" before one that is called), the path read, and how many `await`s came before. `latest x` is none. */
export type Uses = Dep[];
export type RunPass = { ix: number; name: string; path: string[]; line?: number };
/** AC-1e (2026-12-21): a write after an `await` that takes what another name held before it: each such name and the path read of
 *  it, and where in the source its value is put. The module knows whether that name is an equation or a `fn` over the source. */
export type RunBehind = { name: string; line?: number; s: Stmt; reads: { k: string; path: Path; to: Path }[] };
/** 2026-12-16: a plain write (with what its value was computed from) or a call, in the order the run meets them. `held`:
 *  an `await` of this action follows it, so the action's change still holds it there. `later`: of a call or an inline action, one
 *  other than its own; `at`: how many `await`s came before an inline action. */
export type RunEvent = { w?: RunWrite; from?: Uses; c?: RunCall; inline?: Extract<Stmt, { k: "action" }>; at?: number; held?: boolean; later?: boolean };
/** `together`: pairs of events (indices into `events`, in order) that one path runs with no `await` between them, so in one
 *  change: the two arms of an `if`, what follows a `return`, and a `try` body beside its `catch` are not together.
 *  `repeated`: the calls that each turn of a loop makes again with no `await` since its last turn, so in one change with
 *  themselves; one in an `if` of the loop is none, since it may run on one turn only.
 *  `waited`: those of them a later `await` of the same path holds (`pairOf`); `guessed`: the guesses the run makes (AC-3),
 *  which show at once. */
/** called: the read is of what a call calls, `rows.includes` of `rows.includes(x)`. */
export type RunFacts = { afterCalls: { name: string; path: Path; latest: boolean; s: Stmt; prior: number[]; before?: Map<string, Path[]>; called: boolean }[]; reads: { name: string; path: Path; latest: boolean; called: boolean }[]; awaits: boolean; epochs: number; inline: boolean; calls: RunCall[]; writes: RunWrite[]; held: RunWrite[]; rmw: RunWrite[]; kept: { s: Stmt; from: Uses }[]; passes: RunPass[]; behind: RunBehind[]; events: RunEvent[]; together: [number, number][]; repeated: Set<number>; waited: Set<number>; guessed: RunWrite[] };
const addW = (ws: RunWrite[], w: RunWrite) => { if (!ws.some(x => x.s === w.s)) ws.push(w); };
/** A list written with at most one item, or a copy made of one: what goes through it has one turn. */
const oneItem = (e: Expr): boolean => e.k === "arr" ? e.items.length < 2 && e.items.every(i => i.k !== "spread" || oneItem(i.e))
  : e.k === "call" && e.f.k === "member" && ["map", "filter", "slice", "toSorted", "toReversed"].includes(e.f.p) && oneItem(e.f.o);
export const runFacts = (): RunFacts => ({ afterCalls: [], reads: [], awaits: false, epochs: 0, inline: false, calls: [], writes: [], held: [], rmw: [], kept: [], passes: [], behind: [], events: [], together: [], repeated: new Set(), waited: new Set(), guessed: [] });
export type RunOpts = { source?: (name: string) => boolean; ptypes?: (string | undefined)[]; answered?: (name: string) => boolean; sure?: (name: string) => boolean; stateful?: (name: string) => boolean; facts?: RunFacts; most?: [walks: number, facts: number] };   // most: `WALKS` and `FACTS`; a test sets less
/** AC-1: whether a body's own statements suspend (not closures in it, which are their own runs). */
export const ownAwait = (ss: Stmt[]): boolean => firstAwait(ss) !== undefined;
/** The first statement-level `await` among a body's own statements, in source order. */
export function firstAwait(ss: Stmt[]): Stmt | undefined {
  for (const s of ss) {
    if (stmtAwait(s)) return s;
    const inner = s.k === "sif" ? [s.t, s.f] : s.k === "for" ? [s.body] : s.k === "try" ? [s.body, s.handler ?? [], s.fin ?? []] : [];
    for (const b of inner) { const w = firstAwait(b); if (w) return w; }
  }
  return undefined;
}
type Dep = { k: string; path: Path; epoch: number };                    // what a value was computed from: a source's key, the path read, and the awaits passed (`Uses`)
// taint: the source reads each local's value was computed from; epoch: the awaits passed on this path (the most, after a merge)
type State = { written: Map<string, Path[]>; held: Set<string>; dead: boolean; taint: Map<string, Read[]>; epoch: number; pend: RunWrite[]; from: Map<string, Uses>; calls: Map<string, Uses>; seen: number[]; prior: number[]; past: number[] };   // seen: the events since the last `await`   // AC-1h: pend, plain writes since the last `await`; from, what each local was computed from; calls, what calling each local closure reads
/** The reads of a taint, each once, in the order first met: a local that names the one before twice (`let a1 = on ? { ...a0 } :
 *  a0`) doubled the list at each step, 2^n for a chain of n (2026-12-15). The crate's `unique_deps`. */
function uniqueDeps(d: Dep[]): Dep[] {
  const seen = new Set<string>();
  return d.filter(x => { const k = JSON.stringify([x.k, x.path, x.epoch]); if (seen.has(k)) return false; seen.add(k); return true; });
}
/** A pair of events, as `RunFacts.waited` names it. */
export const pairOf = (a: number, b: number): number => a * 0x100000 + b;
/** Whether the first thing a body does that can fail is to wait: no `throw` and no call comes before its first `await`, in
 *  the awaited call's arguments neither (an async function rejects, it does not throw). */
function waitsFirst(ss: Stmt[]): boolean {
  const fails = (e: Expr): boolean => e.k === "throw" || (e.k === "call" && !(e.f.k === "id" && (e.f.name === "onFlush" || e.f.name === "onSettled"))) || (e.k !== "fn" && subExprs(e).some(fails));
  for (const s of ss) {
    if (stmtAwait(s)) { const e = (s as { e: Expr }).e, q = (e.k === "catch" ? e.e : e) as Extract<Expr, { k: "await" }>; return !(q.e.k === "call" ? [q.e.f, ...q.e.args] : [q.e]).some(fails); }
    if ((s.k !== "let" && s.k !== "expr" && s.k !== "write" && s.k !== "optimistic") || fails(s.e)) return false;
  }
  return false;
}
/** Each path once: every `if` joins two states, and doubled what was written before it (2026-12-21). */
const uniquePaths = (ps: Path[]): Path[] => [...new Map(ps.map(p => [JSON.stringify(p), p])).values()];
const newState = (o: Partial<State> = {}): State => ({ written: new Map(), held: new Set(), dead: false, taint: new Map(), epoch: 0, pend: [], from: new Map(), calls: new Map(), seen: [], prior: [], past: [], ...o });
const clone = (s: State): State => ({ written: new Map([...s.written].map(([k, v]) => [k, [...v]])), held: new Set(s.held), dead: s.dead, taint: new Map(s.taint), epoch: s.epoch, pend: [...s.pend], from: new Map(s.from), calls: new Map(s.calls), seen: [...s.seen], prior: [...s.prior], past: [...s.past] });
/** A read of now, on a path that passed `from` `await`s, is one of now where it joins a path that passed `to`. */
const atEpoch = (r: Read, from: number, to: number): Read => r.epoch === from && !isParam(r) ? { ...r, epoch: to } : r;
const merge = (...ss: State[]): State => {
  const live = ss.filter(s => !s.dead); if (!live.length) return { ...clone(ss[0]), dead: true };
  const out = newState({ epoch: Math.max(...live.map(s => s.epoch)) });
  for (const s of live) {
    for (const x of s.prior) if (!out.prior.includes(x)) out.prior.push(x);
    for (const x of s.seen) if (!out.seen.includes(x)) out.seen.push(x);
    for (const x of s.past) if (!out.past.includes(x)) out.past.push(x);
    for (const [to, ms] of [[out.from, s.from], [out.calls, s.calls]]) for (const [k, v] of ms) to.set(k, uniqueDeps([...(to.get(k) ?? []), ...v]));
    for (const w of s.pend) addW(out.pend, w);
    for (const [k, v] of s.written) { const had = out.written.get(k); if (had !== v) out.written.set(k, had ? uniquePaths([...had, ...v]) : v); } s.held.forEach(h => out.held.add(h));
    for (const [k, v] of s.taint) out.taint.set(k, uniqueReads([...(out.taint.get(k) ?? []), ...v.map(r => atEpoch(r, s.epoch, out.epoch))]));
  }
  return out;
};
/** What a name held where another took it over (a loop item, a `let` of a block, a `catch`'s failure): it stands again after. */
type Hidden = { name: string; taint: Read[]; from: Uses; calls?: Uses };
function hideIn(s: State, name: string): Hidden {
  const h = { name, taint: s.taint.get(name) ?? [], from: s.from.get(name) ?? [], calls: s.calls.get(name) };
  s.taint.delete(name); s.from.delete(name); s.calls.delete(name);
  return h;
}
function showIn(s: State, h: Hidden): void {
  s.taint.set(h.name, h.taint); s.from.set(h.name, h.from); s.calls.delete(h.name);
  if (h.calls) s.calls.set(h.name, h.calls);
}
/** What `b` says of the locals, where `s` goes on. What `b` read before an `await` stays older than now. */
function takeLocals(s: State, b: State): void {
  s.epoch = Math.max(s.epoch, b.epoch);
  s.taint = new Map([...b.taint].map(([k, v]) => [k, v.map(r => atEpoch(r, b.epoch, s.epoch))])); s.from = new Map(b.from); s.calls = new Map(b.calls);
}
/** Whether the locals hold in `a` all that they do in `b`, an old read apart from one of now. */
function holds(a: State, b: State): boolean {
  const aged = (r: Read, now: number): Read => ({ ...r, epoch: r.epoch === now && !isParam(r) ? 1 : 0 });
  for (const [n, rs] of b.taint) {
    const had = (a.taint.get(n) ?? []).map(r => aged(r, a.epoch));
    if (!rs.every(r => { const x = aged(r, b.epoch); return had.some(h => covers(h, x)); })) return false;
  }
  return true;
}
/** A read that comes round again in a loop, one more `await` old each turn, is the one it was, and so is one met on several ways out
 *  of a block. Only whether it is older than now is asked of a taint, so every old one stands at 0 here: that is no moment it was
 *  made at (`moments`). */
function age(s: State): void { for (const [k, rs] of s.taint) s.taint.set(k, uniqueReads(rs.map(r => r.epoch < s.epoch ? { ...r, epoch: 0 } : r))); }
/** The `await`s passed where a read of a taint was made: `from` keeps them, a taint only that it is old (`age`). All that a local was
 *  computed from at that place, or as the read says where none was. */
function moments(s: State, r: Read): number[] {
  if (r.epoch >= s.epoch) return [r.epoch];
  const out = [...new Set([...s.from.values()].flat().filter(d => d.k === r.k && d.epoch < s.epoch && overlaps(d.path, r.path)).map(d => d.epoch))];
  return !out.length || out.includes(r.epoch) ? [r.epoch] : out;
}
/** `age`, for what the module asks the exact `await` of too: of those that come round, the first is kept (what compares them looks
 *  at a write's first turn). The crate's `come_round`. */
function comeRound(s: State): State {
  age(s);
  for (const m of [s.from, s.calls]) for (const [k, ds] of m) {
    const seen = new Set<string>();
    m.set(k, ds.filter(x => { if (x.epoch === s.epoch || x.epoch === CALLED) return true; const id = JSON.stringify([x.k, x.path]); if (seen.has(id)) return false; seen.add(id); return true; }));
  }
  return s;
}
/** The states a block may be left from other than at its end: where it can fail, or where it returns. hidden: how many names were
 *  hidden where it starts; at: `version` when a state was last added. */
type Ways = { hidden: number; st?: State; at: number };
/** How often a loop's body is walked at most. Each turn past the second needs a local to hold something new: what another local
 *  held (a body assigns 24 times at most, 07 §5a), or a place one key deeper (`LONGEST` in taken.ts). Not a proof that 64 are enough:
 *  a loop that still finds something then is refused, as past `WALKS`. */
const TURNS = 64;
/** Which of a list method's closure's parameters are items of the list, and which is the list; the first and the third where it is not said. */
const ITEMS: Record<string, [number[], number]> = { reduce: [[1], 3], reduceRight: [[1], 3], sort: [[0, 1], -1], toSorted: [[0, 1], -1] };
/** How much a run may record of calls and writes it has recorded before (on another turn of a loop, or another call of a
 *  closure): each is told apart by the moment it is made at, and the module compares them. Past it, as past `WALKS`. */
const FACTS = 50_000;
/** How many blocks one run walks at most, each turn of a loop apart: a loop in a loop is walked again on each turn of the outer
 *  one, so the work grows about three times with each level. Past it nothing is known, and the module is refused (CP-9b). */
export const WALKS = 20_000;
export const overlapsPath = (a: Path, b: Path): boolean => overlaps(a, b);
const overlaps = (a: Path, b: Path): boolean => { for (let i = 0; i < Math.min(a.length, b.length); i++) if (a[i] !== b[i] && a[i] !== "*" && b[i] !== "*") return false; return true; };

/** In `State.calls`: a read that happens when the closure is called. */
const CALLED = Infinity;
/** `Uses` of calling a closure now, its parameters apart. */
function usesOfCall(c: Expr, st: State, sh: Set<string>, out: Uses): void {
  if (c.k !== "fn") return;
  st = clone(st); sh = new Set(sh);
  for (const p of c.params) { sh.add(p); st.from.delete(p); st.calls.delete(p); }
  if (c.stmts) usesInBody(c.stmts, st, sh, out); else usesIn(c.body, st, sh, out);
}
function usesInBody(ss: Stmt[], st: State, sh: Set<string>, out: Uses): void {
  st = clone(st); sh = new Set(sh);
  for (const s of ss) switch (s.k) {
    case "let": {
      let d: Uses = []; usesIn(s.e, st, sh, d);
      // what it does is done, whatever becomes of its answer
      if (stmtAwait(s)) { out.push(...d); d = []; }
      const calls: Uses = []; usesOfCall(s.e, { ...st, epoch: CALLED }, sh, calls);
      // each once, as in `walk`: `const b = a + a` doubled the list at each step
      st.from.set(s.name, uniqueDeps(d)); st.calls.set(s.name, uniqueDeps(calls)); sh.add(s.name);
      break;
    }
    case "expr": case "throw": usesIn(s.e, st, sh, out); break;
    case "return": if (s.e) usesIn(s.e, st, sh, out); break;
    case "write": case "optimistic": if (s.e.k === "fn") usesOfCall(s.e, st, sh, out); else usesIn(s.e, st, sh, out); break;
    case "sif": usesInBody(s.t, st, sh, out); usesInBody(s.f, st, sh, out); break;
    case "for": {
      const d: Uses = []; usesIn(s.e, st, sh, d);
      const inner = clone(st); inner.from.set(s.name, uniqueDeps(d)); inner.calls.delete(s.name);
      usesInBody(s.body, inner, new Set([...sh, s.name]), out);
      break;
    }
    case "try": for (const b of [s.body, s.handler, s.fin]) if (b) usesInBody(b, st, sh, out); break;
    case "action": usesInBody(s.body, st, sh, out); break;
    case "refresh": case "affects": break;
  }
}
/** What an expression's value is computed from (`Uses`): not what a closure in it reads when it runs, and not what an `await`
 *  answers. */
function usesIn(e: Expr, st: State, sh: Set<string>, out: Uses): void {
  const path: Path = []; let x = e;
  while (x.k === "member" || x.k === "index" || x.k === "peek") {
    if (x.k === "peek") { x = x.e; continue; }
    if (x.k === "member") path.unshift(x.p); else { path.unshift(litKey(x.i)); usesIn(x.i, st, sh, out); }
    x = x.o;
  }
  const all = (...es: Expr[]) => { for (const y of es) usesIn(y, st, sh, out); };
  switch (x.k) {
    case "id": if (sh.has(x.name)) out.push(...(st.from.get(x.name) ?? [])); else out.push({ k: x.name, path, epoch: st.epoch }); return;
    case "call": {
      const f = x.f;
      if (f.k === "id") { if (sh.has(f.name)) out.push(...(st.calls.get(f.name) ?? []).map(d => d.epoch === CALLED ? { ...d, epoch: st.epoch } : d)); else out.push({ k: "()" + f.name, path: [], epoch: st.epoch }); }
      else if (f.k === "fn") usesOfCall(f, st, sh, out);
      // `seq.toFixed()`: of what the method is read from
      else all(f.k === "member" || f.k === "index" ? f.o : f);
      all(...x.args); return;
    }
    case "bin": all(x.l, x.r); return;
    case "un": case "spread": case "omit": all(x.e); return;
    case "if": all(x.c, x.t, x.f); return;
    case "tpl": for (const p of x.parts) if (typeof p !== "string") all(p); return;
    case "arr": all(...x.items); return;
    case "rec": for (const f of x.fields) all("spread" in f ? f.spread : f.v); return;
    case "catch": all(x.e, x.alt); return;
  }
}
/** What a module's own equation or fn is computed from, as `Uses` of a run that reads it. */
export function plainUses(e: Expr): Uses {
  const out: Uses = [];
  usesIn(e, newState(), new Set(), out);
  return uniqueDeps(out);
}

/** AC-1c…AC-1e and AC-1g over one imperative run. `action`: the body is one change across its awaits (AC-1); a plain run's change
 *  ends at each `await` (07 §5). `inferred`: an action by AC-1b, the only kind HELD_WRITE applies to — a declared `action`
 *  holds an early write on purpose (a transition: `action go() { id := 2; await prefetch() }`, S-solid-20). `bound`: the
 *  run's parameters. In source order, per path: a plain write that reaches an `await` in an inferred action is HELD_WRITE;
 *  a read of a source this change wrote, at an overlapping key, is STALE_OWN_READ; a plain write after an `await` whose value comes from a read of the same source (at an overlapping key) taken before that `await`, directly or through a local, is STALE_WRITE_BACK.
 *  In a declared action (`opts`), a write after an `await` into a source with a question (an answer) whose value — closures
 *  included — names a source or equation, a local read from one, or a parameter typed as a row (not a plain value), is
 *  STALE_CAPTURE (AC-1g): it takes only the `await`'s value, plain arguments, and its own value at the write. A guess is not a held write (it shows now, H-11) but is a write a read does not see (H-10). A
 *  functional write (`x := v => …`, W-6) reads nothing now; a closure's body runs later, unless it is a local closure called
 *  here. `pending?` only probes the verdict. `latest` can see other changes' held writes but still misses this run's
 *  own writes. Each finding once per name. */
export function runFindings(stmts: Stmt[], action: boolean, bound: string[] = [], inferred = false, opts: RunOpts = {}): Finding[] {
  const out: Finding[] = []; const said = new Set<string>(); const facts = opts.facts;
  const report = (code: Finding["code"], name: string, via?: string) => { const k = code + name; if (!said.has(k)) { said.add(k); out.push({ code, name, ...(via !== undefined ? { via } : {}) }); } };
  const key = (name: string, ctx?: boolean) => (ctx ? "use " : "") + name;
  let cur: Stmt | undefined, awaiting = false;
  const arms: Stmt[][] = []; let turn = 0;          // the arms it is in, and how many there were where the loop it is in starts
  const sameArms = (a: Stmt[][], b: Stmt[][]) => a.length === b.length && a.every((x, i) => x === b[i]);
  let last: { at: Stmt; st?: State } | undefined;   // AC-1d: the statement whose start is the last state a `catch` may go on from, and that state
  // AC-1e: the names taken over in the blocks around, the innermost last, and the local closures in scope; where the `try`
  // around may fail (its `catch` or `finally` goes on from there), and where the body it is in returns
  const hidden: Hidden[] = [], fns: [string, Known | undefined][] = [];
  let fails: Ways | undefined, returns: Ways | undefined, version = 1;   // version: changes with every change of what a local holds, and with every way taken
  const hide = (n: string, st: State, sh: Set<string>) => { if (sh.has(n)) hidden.push(hideIn(st, n)); fns.push([n, undefined]); };
  const show = (mark: number, st: State) => { while (hidden.length > mark) showIn(st, hidden.pop()!); version++; };
  /** `st` as the block that starts at `mark` leaves it. */
  const left = (st: State, mark: number): State => { const s = { ...clone(st), dead: false }; for (const h of hidden.slice(mark).reverse()) showIn(s, h); return s; };
  const way = (w: Ways | undefined, st: State) => { if (!w || w.st && w.at === version) return; const here = left(st, w.hidden); w.st = w.st ? merge(w.st, here) : here; w.at = version;
    // each turn of a loop reads at a moment of its own: told apart, they would add up for as long as the loops are walked
    age(w.st);
  };
  const known = (n: string): Known | undefined => fns.findLast(([m]) => m === n)?.[1];
  const isKnown = (n: string) => known(n) !== undefined;
  /** AC-1e: what `e` takes through the closures that run while it is computed, and what those change (`taken.ts`). */
  const taken = (e: Expr, key: string | undefined, to: Path, updater: boolean, st: State, sh: Set<string>): { takes: Take[]; grown: Grown } => {
    const taker = new Taker(key, st.epoch, n => { const k = known(n); return k && { f: k.f, scope: new Env(st.taint, sh, k.names, hidden.slice(k.hidden).reverse().map(h => [h.name, h.taint])) }; }, Math.max(0, most - walks));
    const env = new Env(st.taint, sh); let takes: Take[] = [];
    if (updater) takes = taker.updater(e, to, env); else taker.value(e, to, true, env, takes);
    walks += taker.walks;
    return { takes, grown: [...env.grown, ...taker.grown] };
  };
  /** What evaluating `e` changes of the locals, a list one is given to included; the answer: what the value takes. */
  const settle = (e: Expr, st: State, sh: Set<string>): Read[] => {
    if (!runs(e, isKnown)) return [];
    const { takes, grown } = taken(e, undefined, [], false, st, sh);
    for (const [n, reads] of grown) {
      if (!sh.has(n)) continue;
      version++;
      st.from.set(n, uniqueDeps([...st.from.get(n) ?? [], ...reads.filter(r => !isParam(r)).flatMap(r => moments(st, r).map(epoch => ({ k: r.k, path: r.path, epoch })))]));
      st.taint.set(n, uniqueReads([...st.taint.get(n) ?? [], ...reads]));
    }
    return takes.map(t => t.read);
  };
  // the blocks walked so far (`WALKS`); what was recorded, and how much of it again (`FACTS`)
  const told = [new Set<object>(), new Set<object>(), new Set<object>()], reads = new Set<string>(); let walks = 0, again = 0;
  const [most, mostFacts] = opts.most ?? [WALKS, FACTS];
  /** Something is recorded of this node (`kind`: a call, a read after calls, a value kept), of this size. */
  const tell = (kind: 0 | 1 | 2, node: object, size: number) => { if (told[kind].has(node)) again += size; else told[kind].add(node); };
  const at = new Map<object, number>(), paired = new Set<number>();
  const meet = (node: object, ev: RunEvent, st: State) => {
    if (!facts) return;
    let ix = at.get(node);
    if (ix === undefined) { ix = facts.events.length; at.set(node, ix); facts.events.push(ev); }
    else if (ev.from) { const n = facts.events[ix].from!.length; facts.events[ix].from = uniqueDeps([...facts.events[ix].from!, ...ev.from]); again += facts.events[ix].from!.length - n; }   // a loop's second turn
    const apart = (a: RunEvent, b: RunEvent) => a.w && b.w && !a.from!.length && !b.from!.length;   // two writes of constants say nothing together
    for (const x of st.seen) { if (x === ix || apart(facts.events[x], facts.events[ix])) continue; const k = pairOf(x, ix); if (!paired.has(k)) { paired.add(k); facts.together.push([x, ix]); } }
    if (!st.seen.includes(ix)) st.seen.push(ix);
    else if (facts.events[ix].c && sameArms(facts.events[ix].c!.arms, arms) && arms.length <= turn) facts.repeated.add(ix);
  };
  const firstCall = new Map<Expr, number>();
  const items: string[] = [];                                             // the items of the loops being walked, and the locals computed from them
  const locals = new Map<string, number[]>();                              // the run's parameters each local's value names, a test in it included
  const named = (e: Expr): number[] => { const ns = new Set<string>(); freeNames(e, new Set(), ns); return [...new Set([...ns].flatMap(n => locals.get(n) ?? (bound.includes(n) ? [bound.indexOf(n)] : [])))].sort((a, b) => a - b); };
  const ofTurn = (e: Expr): boolean => { if (!items.length) return false; const ns = new Set<string>(); freeNames(e, new Set(), ns); return items.some(n => ns.has(n)); };
  /** `body` is walked turn after turn, each going on from all that the ones before may leave, until it leaves nothing they did
   *  not: then no later one does. What a local may hold is bounded (`MANY` in taken.ts), so there is an end; `TURNS` bounds it.
   *  A list of one item has one turn (`oneItem`). */
  const turns = (list: Expr, go: (st: State) => State, start: State): State => {
    let all = go(start); const once = all.dead;
    if (oneItem(list)) return all;
    age(all);
    const turned = facts?.repeated.size ?? 0, outer = turn; turn = arms.length;
    let settled = false;
    for (let i = 1; i < TURNS && !settled; i++) {
      const next = comeRound(go({ ...clone(all), dead: false })), more = comeRound(merge(all, next));
      settled = once || holds(all, more);
      all = more;
    }
    if (!settled) report("ANALYSIS_TOO_DEEP", "");
    turn = outer;
    if (once) for (const x of [...facts?.repeated ?? []].slice(turned)) facts!.repeated.delete(x);
    return all;
  };
  /** A block that runs here and whose `return` ends only it: a local closure's body where it is called, an inline action's. */
  const inPlace = (ss: Stmt[], start: State, st: State, inner: Set<string>, local: Closures, depth: Set<Fn>, mark: number, fnMark: number) => {
    const outer = returns, mine: Ways = returns = { hidden: mark, at: 0 };
    const after = walk(ss, start, inner, local, depth);
    show(mark, after); fns.length = fnMark; returns = outer;
    // what it changed on each way out of it (`keep.push(r)`)
    if (mine.st) takeLocals(after, after.dead ? mine.st : merge(after, mine.st));
    version++;
    const { dead: _, ...rest } = after; Object.assign(st, rest);
  };
  /** The statements `ss`, or the expression `whole` a closure answers. */
  const walk = (ss: Stmt[], st: State, shadow: Set<string>, cl: Closures, depth: Set<Fn>, whole?: Expr): State => {
    if (++walks > most || again > mostFacts) { report("ANALYSIS_TOO_DEEP", ""); return st; }
    const sh = new Set(shadow); const local = new Map(cl); const outer = cur;
    const mark = hidden.length, fnMark = fns.length; version++;
    const read = (e: Expr, called = false): void => {
      const path: Path = []; let x = e;
      while (x.k === "member" || x.k === "index") { if (x.k === "member") path.unshift(x.p); else { path.unshift(x.i.k === "lit" && typeof x.i.v === "string" ? x.i.v : "*"); read(x.i); } x = x.o; }
      // A latest probe avoids held-read taint but still misses this run's own writes.
      const latest = x.k === "latest";
      if (x.k === "latest") {
        x = x.e;
        while (x.k === "member" || x.k === "index") {
          if (x.k === "member") path.unshift(x.p);
          else { path.unshift(litKey(x.i)); read(x.i); }
          x = x.o;
        }
      }
      if ((x.k === "id" && !sh.has(x.name)) || x.k === "use") {
        const k = key(x.name, x.k === "use"); const ws = st.written.get(k);
        if (ws?.some(w => overlaps(w, path))) report("STALE_OWN_READ", k, latest ? "latest" : undefined);
        // what the module asks of a name read after a call or a write of this change: an equation keeps its value until the change ends too
        if (cur && (st.prior.length || st.written.size)) { tell(1, e, 1 + st.prior.length); facts?.afterCalls.push({ name: k, path, latest, called, s: cur, prior: [...st.prior], ...(st.written.size && { before: new Map(st.written) }) }); }
        { const id = JSON.stringify([k, path, latest, called]); if (!reads.has(id)) { reads.add(id); facts?.reads.push({ name: k, path, latest, called }); } }
        return;
      }
      if (latest) return;
      if (x !== e) { read(x); return; }
      switch (x.k) {
        case "fn": case "serverfn": case "draft": case "pending": case "latest": case "lit": case "pre": case "peek": case "stylemap": return;
        case "call": {
          const c = calledClosure(x, local);
          x.args.forEach(a => read(a));
          if (c) {
            if (!depth.has(c)) {
              const mark = hidden.length, fnMark = fns.length, start = { ...clone(st), dead: false }, inner = new Set(sh), args = x.args;
              const given = c.params.map((_, i) => args[i] ? uniqueReads(deps(args[i], true)) : []);
              c.params.forEach((p, i) => { hide(p, start, sh); inner.add(p); start.taint.set(p, given[i]); });
              inPlace(c.stmts!, start, st, inner, local, new Set([...depth, c]), mark, fnMark);
            }
            return;
          }
          // The write paths are immutable. Retain only the ones reaching this named call.
          const before = st.written.size ? new Map(st.written) : undefined;
          if (facts && cur) facts.calls.push({ prior: [...st.prior], before, f: x.f, args: x.args, reads: x.args.map(a => deps(a, false).filter(d => d.epoch === st.epoch && !isParam(d)).map(d => ({ k: d.k, path: d.path }))), params: x.args.map(parameters), epoch: st.epoch, line: cur.line, s: cur, from: x.args.map(a => { const d: Uses = []; usesIn(a, st, sh, d); return uniqueDeps(d); }), awaited: awaiting, alone: cur.k === "expr" && !cur.to && cur.e === x, arms: [...arms], turns: x.args.flatMap((a, i) => ofTurn(a) ? [i] : []) });
          if (facts && cur) { const c = facts.calls[facts.calls.length - 1]; tell(0, x, 1 + c.prior.length + [...before?.values() ?? [], ...c.reads, ...c.from].reduce((n, l) => n + l.length, 0)); }
          // One entry per call written in the body, however often a loop is walked: what it writes is the same.
          if (facts && cur) { const n = facts.calls.length - 1, first = firstCall.get(x) ?? n; firstCall.set(x, first); if (!st.prior.includes(first)) st.prior.push(first); }
          if (facts && cur) meet(x, { c: facts.calls[facts.calls.length - 1] }, st);
          way(fails, st);
          read(x.f, true); eachItem(x); return;
        }
        case "await": { const outer = awaiting; awaiting = true; read(x.e); awaiting = outer; if (x.init) read(x.init); return; }
        default:
          for (const v of Object.values(x as object)) {
            if (Array.isArray(v)) v.forEach(y => { if (y && typeof y === "object") { if ("k" in y) read(y as Expr); else if ("v" in y) read((y as { v: Expr }).v); else if ("spread" in y) read((y as { spread: Expr }).spread); } });
            else if (v && typeof v === "object" && "k" in (v as object)) read(v as Expr);
          }
          if (x.k === "arr" && x.items.some(i => i.k === "spread")) way(fails, st);   // `[...rows[0].tags]` of nothing
      }
    };
    /** 07 §5 (2026-12-22): a list method runs the closure it is given for one item after another before it answers, so that body
     *  is a loop's: it reads what this run wrote before it and on its last turn, and what follows reads what it wrote. */
    const eachItem = (x: Extract<Expr, { k: "call" }>) => {
      if (x.f.k !== "member" || !RUNS.has(x.f.p)) return;
      const a = x.args[0], c = a?.k === "fn" ? a : a?.k === "id" ? known(a.name)?.f as Fn | undefined : undefined;
      if (!c || depth.has(c) || c.stmts && inferredAction(c.stmts)) return;
      const list = deps(x.f.o, true), from: Uses = []; usesIn(x.f.o, st, sh, from);
      const mark = hidden.length, fnMark = fns.length, start = { ...clone(st), dead: false }, inner = new Set(sh), outerItems = items.length;
      const [itemAt, listAt] = ITEMS[x.f.p] ?? [[0], 2];
      c.params.forEach((p, i) => {
        hide(p, start, sh); inner.add(p);
        const item = itemAt.includes(i);
        start.taint.set(p, item ? uniqueReads(list.map(r => part(r, ["*"], true))) : i === listAt ? uniqueReads(list) : []);
        start.from.set(p, item || i === listAt ? uniqueDeps(from) : []);
        if (item) items.push(p);
      });
      const in1 = new Set([...depth, c]);
      const all = turns(x.f.o, st => {
        // a `return` ends the turn, not the loop
        const outer = returns, mine: Ways = returns = { hidden: mark, at: 0 };
        const after = c.stmts ? walk(c.stmts, st, inner, local, in1) : walk([], st, inner, local, in1, c.body);
        returns = outer;
        if (!mine.st) return after;
        version++;
        return after.dead ? mine.st : merge(after, mine.st);
      }, start);
      items.length = outerItems; show(mark, all); fns.length = fnMark;
      const dead = st.dead; Object.assign(st, merge(st, all), { dead });
    };
    // AC-1e: the source reads a value is computed from now — read directly (at this epoch) or through a local's taint. A
    // closure's body runs later; an awaited answer is the server's, not a snapshot of a source. `at`: the value is itself what
    // stands where it was read (`rows[0]`, `rows.find(…)`, `[...rows]`), so a part of it is a part of that.
    const deps = (e: Expr, at: boolean, out: Read[] = []): Read[] => {
      const path: Path = []; let x = e;
      while (x.k === "member" || x.k === "index") { if (x.k === "member") path.unshift(x.p); else { path.unshift(litKey(x.i)); deps(x.i, false, out); } x = x.o; }
      if (x.k === "id" && sh.has(x.name)) { for (const r of st.taint.get(x.name) ?? []) out.push(part(r, path, at)); return out; }
      if (x.k === "id" || x.k === "use") { out.push({ k: key(x.name, x.k === "use"), path, epoch: st.epoch, at }); return out; }
      let mine: Read[] = [];
      switch (x.k) {
        case "fn": case "serverfn": case "draft": case "pending": case "latest": case "lit": case "pre": case "peek": case "stylemap": case "await": return out;
        case "call":
          if (x.f.k === "member" && (keepsItems(x.f.p) || givesItem(x.f.p))) {
            deps(x.f.o, true, mine);
            if (givesItem(x.f.p)) mine = mine.map(r => part(r, ["*"], true));
            for (const a of x.args) deps(a, false, out);
          } else for (const a of [x.f, ...x.args]) deps(a, false, out);
          break;
        case "bin": if (x.op === "??" || x.op === "||") { deps(x.l, true, mine); deps(x.r, true, mine); } else { deps(x.l, false, out); deps(x.r, false, out); } break;
        case "if": deps(x.c, false, out); deps(x.t, true, mine); deps(x.f, true, mine); break;
        case "arr": if (x.items.length === 1 && x.items[0].k === "spread") deps(x.items[0].e, true, mine); else for (const i of x.items) deps(i, false, out); break;
        default:
          for (const v of Object.values(x as object)) {
            if (Array.isArray(v)) v.forEach(y => { if (y && typeof y === "object") { if ("k" in y) deps(y as Expr, false, out); else if ("v" in y) deps((y as { v: Expr }).v, false, out); else if ("spread" in y) deps((y as { spread: Expr }).spread, false, out); } });
            else if (v && typeof v === "object" && "k" in (v as object)) deps(v as Expr, false, out);
          }
      }
      for (const r of mine) out.push(part(r, path, at));
      return out;
    };
    // AC-1g: the locals and parameters a write's value names, closures included (a functional write's closure runs at the
    // write, but a local it names was fixed before it) — with each one's taint.
    const caps = (e: Expr): { via: string; d: Read }[] => { const ns = new Set<string>(); freeNames(e, new Set(), ns); return [...ns].filter(n => sh.has(n)).flatMap(n => (st.taint.get(n) ?? []).filter(d => !d.k.startsWith("scalar ")).map(d => ({ via: n, d }))); };
    // Keep direct captures and follow parameters passed through locals (AC-1h).
    const parameters = (e: Expr) => {
      const names = new Set<string>(); freeNames(e, new Set(), names);
      for (const { k } of deps(e, false)) if (k.startsWith("param ") || k.startsWith("scalar ")) names.add(k.slice(k.indexOf(" ") + 1));
      return bound.flatMap((b, i) => names.has(b) ? [i] : []);
    };
    const onAwait = () => {
      if (facts) { facts.awaits = true; facts.epochs = Math.max(facts.epochs, st.epoch); if (action) for (const w of st.pend) addW(facts.held, w); }
      if (facts && action) for (const x of st.seen) { facts.events[x].held = true; for (const y of st.seen) if (paired.has(pairOf(x, y))) facts.waited.add(pairOf(x, y)); }
      if (facts && action) {   // `past`: the calls whose own `await` this path has passed
        for (const x of st.past) facts.events[x].later = true;
        for (const x of st.seen) { const e = facts.events[x]; if (!e.c?.awaited) e.later = true; else if (!st.past.includes(x)) st.past.push(x); }
      }
      st.pend = []; st.seen = [];
      if (action) { st.held.forEach(h => report("HELD_WRITE", h)); st.held.clear(); } else { st.written.clear(); st.prior = []; }
    };
    const previousLocals: [string, number[] | undefined][] = [];
    if (whole) { read(whole); settle(whole, st, sh); }
    for (const s of ss) {
      if (st.dead) break;
      cur = s;
      if (last?.at === s) last.st = left(st, mark);
      switch (s.k) {
        case "let": case "expr": {
          // (2026-12-21) a local that changes: what it starts with, here; each later value where it is assigned
          const e = first(s.e);
          read(e);
          const through = settle(e, st, sh);
          const d = stmtAwait(s) ? [] : [...deps(e, true), ...through], from: Uses = [];
          if (!stmtAwait(s)) usesIn(e, st, sh, from);
          if (stmtAwait(s)) { st.epoch++; onAwait(); version++; way(fails, st); }
          // (2026-12-21) `x = e`: from here the local holds what `e` read, and nothing it held before. The ways through a
          // branch or a loop are joined where they meet (`merge`).
          if (s.k === "expr" && s.to !== undefined && sh.has(s.to)) { version++; st.taint.set(s.to, uniqueReads(d)); st.from.set(s.to, uniqueDeps(from)); }
          if (s.k === "let") {
            if (!items.includes(s.name) && ofTurn(e)) items.push(s.name);
            previousLocals.push([s.name, locals.get(s.name)]);
            locals.set(s.name, named(e));
            hide(s.name, st, sh);
            const c = closureOf(s); sh.add(s.name); st.taint.set(s.name, uniqueReads(d)); st.from.set(s.name, uniqueDeps(from)); st.calls.delete(s.name);
            // a source it reads is read when it is called
            if (s.e.k === "fn" && !(s.e.stmts && inferredAction(s.e.stmts))) { fns.push([s.name, { f: s.e, names: sh.size, hidden: hidden.length }]); const d: Uses = []; usesOfCall(s.e, { ...st, epoch: CALLED }, sh, d); st.calls.set(s.name, uniqueDeps(d)); }
            if (c) local.set(s.name, c); else local.delete(s.name); }
          break;
        }
        case "write": case "optimistic": {
          for (const p of s.target.path) if (typeof p !== "string") read(p);
          if (s.e.k !== "fn") { read(s.e); settle(s.e, st, sh); }
          if (s.e.k === "fn" || s.target.path.length > 1) way(fails, st);
          const k = key(s.target.name, s.target.ctx);
          const keys = s.target.path.map((p): [number[], boolean] => typeof p === "string" || p.k === "lit" ? [[], false] : [named(p), p.k === "id" && bound.includes(p.name) && !locals.has(p.name)]);
          const wpath = s.target.path.map(p => typeof p === "string" ? p : p.k === "lit" && typeof p.v === "string" ? p.v : "*");
          const other = (r: Read) => r.epoch < st.epoch && !isParam(r) && r.k !== k && !opts.source?.(r.k);
          let behind: RunBehind["reads"] = s.k === "write" && s.e.k !== "fn" ? deps(s.e, false).filter(other).map(r => ({ k: r.k, path: r.path, to: wpath })) : [];
          const back = s.k === "write" && s.e.k !== "fn" && deps(s.e, false).some(d => d.k === k && d.epoch < st.epoch && overlaps(d.path, wpath));
          // AC-1h: a value computed from the written source as this change reads it (the module decides whether a held write overlaps)
          if (!back && facts && s.k === "write" && s.e.k !== "fn" && !s.target.ctx && deps(s.e, false).some(d => d.k === k && d.epoch === st.epoch && overlaps(d.path, wpath))) addW(facts.rmw, { name: k, path: wpath, line: s.line, s, value: s.e, epoch: st.epoch, keys: [] });
          // what the write stores, a function applied to the value there included
          const from: Uses = [];
          if (facts) { if (s.e.k === "fn") usesOfCall(s.e, st, sh, from); else usesIn(s.e, st, sh, from); const f = uniqueDeps(from); tell(2, s, 1 + f.length); facts.kept.push({ s, from: f }); }
          let said = back;
          if (back) report("STALE_WRITE_BACK", k);
          else if (s.k === "write" && st.epoch > 0 && !s.target.ctx && opts.answered?.(s.target.name)) {
            // the answer takes the server's answer, plain arguments and its own value at the write (the closure's argument):
            // a row parameter, a local read from any source (before the `await` or after it), or another source read here is not the server's
            const c = caps(s.e)[0]?.via; const ns = new Set<string>(); freeNames(s.e, new Set(), ns);
            const o = c ?? [...ns].find(n => !sh.has(n) && !!opts.stateful?.(n));
            if (o) { report("STALE_CAPTURE", k, o); said = true; }
          }
          // (2026-12-21) the same through a closure that runs at the write: the one a functional write applies, a list method's
          // callback, a local closure called
          if (!said && st.epoch > 0 && s.k === "write") {
            const updater = s.e.k === "fn" || s.e.k === "id" && isKnown(s.e.name);
            const old = (r: Read) => r.k === k && r.epoch < st.epoch;
            if (updater || runs(s.e, isKnown)) {
              const { takes } = taken(s.e, k, wpath, updater, st, sh);
              behind = takes.filter(t => other(t.read)).map(t => ({ k: t.read.k, path: t.read.path, to: t.to }));
              if (takes.some(t => old(t.read) && overlaps(t.read.path, t.to))) {
                const ns = new Set<string>(); freeNames(s.e, new Set(), ns);
                report("STALE_WRITE_BACK", k, [...ns].find(n => sh.has(n) && (st.taint.get(n) ?? []).some(old)) ?? "");
                said = true;
              }
            }
          }
          if (facts && !said && behind.length && !s.target.ctx) {
            let b = facts.behind.find(b => b.s === s); if (!b) facts.behind.push(b = { name: k, line: s.line, s, reads: [] });
            const ids = new Set(b.reads.map(d => JSON.stringify([d.k, d.path, d.to])));
            for (const d of behind) { const id = JSON.stringify([d.k, d.path, d.to]); if (!ids.has(id)) { ids.add(id); b.reads.push(d); } }
          }
          st.written.set(k, uniquePaths([...(st.written.get(k) ?? []), wpath]));
          if (s.k === "write" && inferred) st.held.add(k);
          const w: RunWrite = { name: k, path: wpath, line: s.line, s, value: s.e, epoch: st.epoch, keys };
          if (facts && s.k === "optimistic") addW(facts.guessed, w);
          if (s.k === "write" && !s.target.ctx) { if (!st.pend.some(x => x.s === s)) st.pend.push(w); if (facts) addW(facts.writes, w); meet(s, { w, from: uniqueDeps(from) }, st); }
          // AC-1h: a plain write of what a parameter carries — the caller's argument is this write's value
          if (facts && s.k === "write" && s.e.k !== "fn" && !s.target.ctx) {
            for (const ix of parameters(s.e)) if (!facts.passes.some(p => p.ix === ix && p.name === k && p.line === s.line && JSON.stringify(p.path) === JSON.stringify(wpath))) facts.passes.push({ ix, name: k, path: wpath, line: s.line });
          }
          break;
        }
        case "return": if (s.e) { read(s.e); settle(s.e, st, sh); } way(returns, st); st.dead = true; break;
        case "throw": read(s.e); settle(s.e, st, sh); way(fails, st); st.dead = true; break;
        case "sif": { read(s.c); settle(s.c, st, sh); const arm = (ss: Stmt[]) => { arms.push(ss); const r = walk(ss, clone(st), sh, local, depth); arms.pop(); return r; }; const t = arm(s.t), f = arm(s.f); Object.assign(st, merge(t, f)); break; }
        // 07 §5: a loop's body may not run, run once, or run again over what its last turn wrote
        case "for": {
          read(s.e);
          // (2026-12-21) an item is read from the list, as `let r = list[0]` is
          const d = settle(s.e, st, sh); deps(s.e, true, d);
          const from: Uses = []; usesIn(s.e, st, sh, from);
          way(fails, st);
          const mark = hidden.length, fnMark = fns.length, start = clone(st);
          hide(s.name, start, sh);
          const bs = new Set([...sh, s.name]);
          start.taint.set(s.name, uniqueReads(d.map(r => part(r, ["*"], true)))); start.from.set(s.name, uniqueDeps(from));
          const outerItems = items.length; items.push(s.name);
          const all = turns(s.e, st => walk(s.body, st, bs, local, depth), start);
          items.length = outerItems;
          show(mark, all); fns.length = fnMark;
          Object.assign(st, merge(st, all)); break;
        }
        case "try": {
          const before = clone(st);
          // AC-1d (2026-12-21): a `try` that ends by writing constants and its own values is past failing there: its `catch`
          // never follows those writes. Nor (2026-12-23) a last call of an action that cannot fail, given what is there to read
          const calm = (e: Expr): boolean => e.k !== "call" && e.k !== "throw" && (e.k === "fn" || subExprs(e).every(calm));
          const settled = (x: Stmt) => x.k === "expr" && x.e.k === "call" && x.e.f.k === "id" && !sh.has(x.e.f.name) && !!opts.sure?.(x.e.f.name) && x.e.args.every(calm) || x.k === "write" && !x.target.path.length && !x.target.ctx
            && (x.e.k === "lit" || x.e.k === "id" && (sh.has(x.e.name) || bound.includes(x.e.name) || s.body.some(l => l.k === "let" && l.name === (x.e as { name: string }).name)));
          let end0 = s.body.length;
          while (end0 > 0 && settled(s.body[end0 - 1])) end0--;
          const outer = last;
          const mine: { at: Stmt; st?: State } | undefined = last = end0 < s.body.length ? { at: s.body[end0] } : undefined;
          // AC-1e (2026-12-21): what a local holds at each place that may fail is what a `catch` or a `finally` may find in it,
          // whatever the `try` puts there afterwards; a `finally` follows a `return` too
          const mark = hidden.length, outFails = fails, outReturns = returns;
          const failing: Ways = fails = { hidden: mark, at: 0 }, returning: Ways | undefined = s.fin ? returns = { hidden: mark, at: 0 } : undefined;
          const body = walk(s.body, clone(st), sh, local, depth);
          last = outer;
          const failed = mine?.st ?? body;
          let broke = failing.st;
          const again: Ways | undefined = s.fin ? { hidden: mark, at: 0 } : undefined;
          fails = again ?? outFails;
          // what failed is the first `await`, unless something before it can: what came before the `try` is then held, not
          // in the change the `catch` goes on with
          const same = waitsFirst(s.body) ? [] : before.seen;
          let caught: State | null = null;
          if (s.handler) {
            const start: State = { ...merge(before, { ...failed, dead: false }), seen: [...same] }, hs = new Set(sh), fnMark = fns.length;
            if (broke) takeLocals(start, broke);
            if (s.catchName) { hide(s.catchName, start, sh); hs.add(s.catchName); }
            caught = walk(s.handler, start, hs, local, depth);
            show(mark, caught); fns.length = fnMark;
            // a `catch` of some classes lets the other failures by
            const by = s.catchClasses ? broke : undefined;
            broke = undefined;
            if (s.fin) broke = by; else if (by) { version++; way(fails, by); }
          }
          const end = caught ? merge(body, caught) : body;
          if (s.fin) {
            fails = outFails; returns = outReturns;
            const odd = [broke, again?.st, returning?.st].filter(x => x !== undefined);
            let passed: State | undefined, start = merge({ ...before, seen: [...same] }, { ...end, dead: false });
            if (!end.dead) takeLocals(start, end);
            if (odd.length) {
              const all = clone(start); takeLocals(all, merge(...odd));
              // what follows the `finally` came to the end of the `try`: the other ways only pass through it
              if (end.dead) start = all; else if (!holds(start, all)) passed = walk(s.fin, all, sh, local, depth);
            }
            const fin = walk(s.fin, start, sh, local, depth);
            // and they leave with what they brought to it, not with what the end of the `try` did
            version++;
            if (odd.length) way(fails, passed ?? fin);
            if (returning?.st) way(returns, passed ?? fin);
            Object.assign(st, fin, { dead: fin.dead || end.dead });
          } else Object.assign(st, end);
          // What a typed `catch` or the `finally` let by was recorded as of now, and is not what goes on from here: the next
          // place that may fail adds its own.
          version++;
          break;
        }
        // an inline action that awaits is its own run, checked on its own; one that does not is part of this one's change
        case "action": if (!ownAwait(s.body)) { inPlace(s.body, { ...clone(st), dead: false }, st, new Set(sh), local, depth, hidden.length, fns.length); break; }
          if (facts) { facts.inline = true; meet(s, { inline: s, at: st.epoch }, st); const from: Uses = []; usesInBody(s.body, st, sh, from); const f = uniqueDeps(from); tell(2, s, 1 + f.length); facts.kept.push({ s, from: f }); } break;
        case "refresh": case "affects": break;
      }
    }
    for (const [name, prior] of previousLocals.reverse()) {
      if (prior === undefined) locals.delete(name); else locals.set(name, prior);
    }
    cur = outer; show(mark, st); fns.length = fnMark; return st;
  };
  const taint0 = new Map<string, Read[]>(); bound.forEach((p, i) => { const t = opts.ptypes?.[i]; taint0.set(p, [{ k: (t && !scalarType(t) ? "param " : "scalar ") + p, path: [], epoch: 0, at: false }]); });
  walk(stmts, newState({ taint: taint0 }), new Set(bound), new Map(), new Set());
  // what went past a limit in the last statement has no block after it that would say so
  if (walks > most || again > mostFacts) report("ANALYSIS_TOO_DEEP", "");
  return out;
}

