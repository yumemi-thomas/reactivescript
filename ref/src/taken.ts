// 06 AC-1e (2026-12-21, third review; the crate's `taken.rs` is the same code): what a value takes of the sources it was
// computed from, read through the closures that run while it is computed: a list method's callback, a function applied where
// it is written, a local closure that is called, and the function of a functional write. What each part of the value stands
// in is said with it, so `{ ...r, name }` in the place of a row is told from an id used to find one.
//
// - The present value: a part computed together with the value as it is now (the parameter of `xs => …`, an item of a list
//   read now) does not overwrite it: `v + d`, `[...xs, r]`, `without(xs, id)` and `{ ...x, done }` take the old value as
//   something added or named on purpose. An old value alone, or spread in the place of the present one, puts it back.
// - What a callback is asked (a condition, what `filter` or `find` tests) is no part of the value.
// - A list changed in place (`keep.push(r)`) holds what it was given, from a callback too.
import { first } from "./locals.ts";
import type { Expr, Stmt } from "./ast.ts";

export type Path = string[];                                            // keys from the source; "*" a computed key
/** How long a path is followed: a loop that walks a list of parts (`cur = cur.next`) names no more places than these. */
const LONGEST = 8;
/** How many places of one source, as of one moment, a value is followed to: no bound on a local, which may hold as many of each. A
 *  loop that moves a local along one of several fields (`cur = c ? cur.a : cur.b`) names some power of them. Past it the longest
 *  paths are cut shorter, which says more, never less: a read of `a` stands for any place in `a`. So a value read from 33 places in
 *  `a` (33 fields named one by one will do) is taken to be computed from all of `a`, and writing another place in `a` may be
 *  refused though it is safe. The first key is kept: places apart from it on stay apart, however many the text names. */
const MANY = 32;
/** A read of a source: its key, the path read, and how many `await`s the run had passed when it read (AC-1e). `at`: the value
 *  is what stands there (`let r = rows[0]`), so a part of it is what stood at that part. */
export type Read = { k: string; path: Path; epoch: number; at: boolean };
/** A parameter of the run (`param r`, `scalar id`), not a source. */
export const isParam = (r: Read): boolean => r.k.startsWith("param ") || r.k.startsWith("scalar ");
export function part(r: Read, path: Path, at: boolean): Read {
  const to = r.at ? [...r.path, ...path] : r.path;
  return { k: r.k, path: to.slice(0, LONGEST), epoch: r.epoch, at: r.at && at && to.length <= LONGEST };
}
const starts = (a: Path, b: Path): boolean => a.length <= b.length && a.every((k, i) => k === b[i]);   // `b` is in the place `a`
const same = (a: Read, b: Read): boolean => a.k === b.k && a.epoch === b.epoch && a.at === b.at && a.path.length === b.path.length && starts(a.path, b.path);
/** Whether `a` says all that `b` does: it is the same read, or stands for any part of a place that `b` is in. */
export const covers = (a: Read, b: Read): boolean => a.k === b.k && a.epoch === b.epoch && (a.at === b.at && a.path.length === b.path.length || !a.at) && starts(a.path, b.path);
/** Adds what `to` does not say yet; whether there was any. `to` never says less afterwards. */
export function add(to: Read[], more: Iterable<Read>): boolean {
  let fresh = false;
  for (const r of more) if (!to.some(x => covers(x, r))) { to.push(r); fresh = true; }
  if (fresh) widen(to, MANY);
  return fresh;
}
export function widen(reads: Read[], many: number): void {
  if (reads.length <= many) return;
  for (const { k, epoch } of [...new Map(reads.map(r => [JSON.stringify([r.k, r.epoch]), r])).values()]) {
    const of = (r: Read) => r.epoch === epoch && r.k === k;
    for (;;) {
      const mine = reads.filter(of), longest = mine.reduce((l, r) => Math.max(l, r.path.length), 0);
      if (mine.length <= many || longest <= 1) break;
      let out: Read[] = [];
      for (let r of reads) {
        if (of(r) && r.path.length === longest) r = { ...r, path: r.path.slice(0, -1), at: false };
        if (!out.some(x => covers(x, r))) { out = out.filter(x => !covers(r, x)); out.push(r); }
      }
      reads.splice(0, reads.length, ...out);
    }
  }
}
export const uniqueReads = (rs: Read[]): Read[] => { const out: Read[] = []; add(out, rs); return out; };

/** The list methods that answer the list's own items, and one of them. */
export const keepsItems = (m: string): boolean => ["filter", "slice", "toSorted", "toReversed", "sort", "reverse", "flat"].includes(m);
export const givesItem = (m: string): boolean => ["find", "findLast", "at", "pop", "shift"].includes(m);
/** Of a method that changes its list, where the arguments the list then holds start and end. */
const put = (m: string, n: number): [number, number] | undefined =>
  m === "push" || m === "unshift" ? [0, n] : m === "splice" ? [Math.min(2, n), n] : m === "fill" ? [0, Math.min(1, n)] : undefined;
/** Not computed here: a closure, or a read that is none of now. */
const later = (e: Expr): boolean => ["fn", "serverfn", "draft", "pending", "latest", "pre", "peek"].includes(e.k);
/** The key an index names, as written; "*" a computed one. */
export const litKey = (e: Expr): string => e.k === "lit" && typeof e.v === "string" ? e.v : "*";
const rootId = (e: Expr): string | undefined => e.k === "id" ? e.name : e.k === "member" || e.k === "index" ? rootId(e.o) : undefined;
/** The expressions directly in `e`, as the crate's `Expr::exprs` gives them. */
function inner(e: Expr): Expr[] {
  switch (e.k) {
    case "bin": return [e.l, e.r];
    case "un": case "peek": case "latest": case "pending": case "spread": case "omit": case "throw": return [e.e];
    case "pre": return e.init ? [e.init] : [];
    case "await": return e.init ? [e.e, e.init] : [e.e];
    case "if": return [e.c, e.t, e.f];
    case "tpl": return e.parts.filter((p): p is Expr => typeof p !== "string");
    case "member": return [e.o];
    case "index": return [e.o, e.i];
    case "call": return [e.f, ...e.args];
    case "arr": return e.items;
    case "rec": return e.fields.map(f => "spread" in f ? f.spread : f.v);
    case "catch": return [e.e, e.alt];
    default: return [];
  }
}
/** Whether computing `e` runs a closure or changes a list: all that a reading of its own names misses. */
export function runs(e: Expr, known: (n: string) => boolean): boolean {
  if (e.k !== "call") return !later(e) && inner(e).some(x => runs(x, known));
  const f = e.f;
  return f.k === "fn" || f.k === "id" && known(f.name)
    || f.k === "member" && (put(f.p, e.args.length) !== undefined || e.args.some(a => a.k === "fn" || a.k === "id" && known(a.name)))
    || runs(f, known) || e.args.some(a => runs(a, known));
}

type Fn = Extract<Expr, { k: "fn" }>;
/** A local closure of the run: what it was written as, how many names stood in scope there, and how many were hidden. */
export type Known = { f: Fn; names: number; hidden: number };
export type Grown = [string, Read[]][];
/** The locals a closure sees: those of the run, and what it binds or changes itself. */
export class Env {
  over = new Map<string, Read[]>();
  inner = new Set<string>();                                            // bound by a closure around, and by this one
  own = new Set<string>();
  now = new Set<string>();                                              // the present value, or a part of it
  grown: Grown = [];
  held: Map<string, Read[]>; names: Set<string>; count: number;         // count: of `names`, those in scope where the closure was written
  constructor(held: Map<string, Read[]>, names: Set<string>, count = names.size, again: Grown = []) {
    this.held = held; this.names = names; this.count = count;
    for (const [n, rs] of again) this.over.set(n, rs);
  }
  child(): Env {
    const e = new Env(this.held, this.names, this.count);
    e.over = new Map(this.over); e.inner = new Set(this.inner); e.now = new Set(this.now);
    return e;
  }
  bind(n: string, reads: Read[], now: boolean): void {
    this.over.set(n, reads); this.inner.add(n); this.own.add(n);
    if (now) this.now.add(n); else this.now.delete(n);
  }
  /** What a local holds; undefined: no local. */
  local(n: string): Read[] | undefined {
    const r = this.over.get(n); if (r) return r;
    if (!this.names.has(n)) return undefined;
    if (this.count < this.names.size) { let i = 0; for (const m of this.names) { if (i++ >= this.count) return undefined; if (m === n) break; } }
    return this.held.get(n) ?? [];
  }
  grow(n: string, reads: Read[]): boolean {
    const had = this.local(n); if (!had) return false;
    const all = [...had], more = add(all, reads);
    if (more) { this.over.set(n, all); this.grown.push([n, reads]); }
    return more;
  }
  /** What a closure or a block inside changed, but its own names. */
  close(inside: Env): void { for (const [n, reads] of inside.grown) if (!inside.own.has(n)) this.grow(n, reads); }
}

/** A read a value takes, and where in the value it stands. */
export type Take = { read: Read; to: Path };
/** Each take once. Past `MANY` places the longer ones are cut, as `widen` does: a take that stands in a part of `a` then stands for
 *  all of `a`. */
export function once(takes: Take[], many = MANY): Take[] {
  type Places = Map<string, { to: Path; reads: Read[] }>;
  let places: Places = new Map();
  const put = (in_: Places, to: Path, reads: Read[]) => { const k = JSON.stringify(to), had = in_.get(k); if (had) add(had.reads, reads); else in_.set(k, { to, reads: uniqueReads(reads) }); };
  for (const t of takes) put(places, t.to, [t.read]);
  for (;;) {
    const longest = Math.max(0, ...[...places.values()].map(p => p.to.length));
    if (places.size <= many || longest <= 1) break;
    const cut: Places = new Map();
    for (const p of places.values()) put(cut, p.to.slice(0, longest - 1), p.reads);
    places = cut;
  }
  return [...places.values()].flatMap(({ to, reads }) => reads.map(read => ({ read, to })));
}
const under = (to: Path, k: string): Path => to.length < LONGEST ? [...to, k] : to;
type Given = { reads: Read[]; now: boolean };
type Part = { takes: Take[]; now: boolean };
const sameGiven = (a: Given[], b: Given[]): boolean => a.length === b.length && a.every((x, i) => x.now === b[i].now && x.reads.length === b[i].reads.length && x.reads.every((r, j) => same(r, b[i].reads[j])));

/** `key`: the source being written (undefined: a local, of any); `epoch`: the `await`s passed. */
export class Taker {
  grown: Grown = [];                                                    // what the local closures called here changed
  stack: Fn[] = [];
  memo: { f: Fn; args: Given[]; at: boolean; takes: Take[]; now: boolean }[] = [];
  walks = 0; most: number;                                              // how many closures and blocks were read, and how many may be: past it nothing more is, and the run is refused (CP-9b)
  key: string | undefined; epoch: number; known: (n: string) => { f: Fn; scope: Env } | undefined;
  constructor(key: string | undefined, epoch: number, known: (n: string) => { f: Fn; scope: Env } | undefined, most: number) { this.key = key; this.epoch = epoch; this.known = known; this.most = most; }
  private stale(r: Read): boolean { return !isParam(r) && r.epoch < this.epoch; }
  /** Whether these are a read of the value as it is now. */
  private present(reads: Read[]): boolean { return reads.length > 0 && !reads.some(r => this.stale(r)) && reads.some(r => !isParam(r) && (this.key === undefined || this.key === r.k)); }
  /** Parts computed into one value: beside the present value, an old one is something added to it. */
  private combine(parts: Part[], out: Take[]): boolean {
    const any = parts.some(p => p.now);
    for (const p of parts) for (const t of p.takes) if (!any || p.now || !this.stale(t.read)) out.push(t);
    return any;
  }
  private one(e: Expr, to: Path, at: boolean, env: Env): Part { const takes: Take[] = []; const now = this.value(e, to, at, env, takes); return { takes, now }; }
  private given(e: Expr, env: Env): Given { const { takes, now } = this.one(e, [], true, env); return { reads: uniqueReads(takes.map(t => t.read)), now }; }
  /** What a callback, or a local's name, runs: the function and the scope it was written in. */
  private callee(e: Expr | undefined, env: Env): { f: Fn; scope?: Env } | undefined {
    return e?.k === "fn" ? { f: e } : e?.k === "id" && !env.inner.has(e.name) ? this.known(e.name) : undefined;
  }
  /** A function runs here, with these arguments: its answer stands at `to`. */
  private call({ f, scope }: { f: Fn; scope?: Env }, args: Given[], to: Path, at: boolean, env: Env, out: Take[]): boolean {
    if (++this.walks > this.most) return false;
    const placed = (ts: Take[]) => { for (const t of ts) out.push({ read: t.read, to: [...to, ...t.to].slice(0, LONGEST) }); };
    if (scope) {
      if (this.stack.includes(f)) return false;
      const met = this.memo.find(m => m.f === f && m.at === at && sameGiven(m.args, args));
      if (met) { placed(met.takes); return met.now; }
    }
    const inside = scope ?? env.child();
    f.params.forEach((p, i) => inside.bind(p, args[i]?.reads ?? [], args[i]?.now ?? false));
    if (!scope) { const now = this.body(f, to, at, inside, out); env.close(inside); return now; }
    this.stack.push(f);
    let takes: Take[] = [];
    const now = this.body(f, [], at, inside, takes);
    this.stack.pop();
    takes = once(takes);                                                // a closure that names another twice (`() => [f(), f()]`) doubled them at each step
    for (const [n, reads] of inside.grown) if (!inside.own.has(n)) this.grown.push([n, reads]);
    placed(takes);
    this.memo.push({ f, args, at, takes, now });
    return now;
  }
  private body(f: Fn, to: Path, at: boolean, env: Env, out: Take[]): boolean { return f.stmts ? this.run(f.stmts, to, at, env, out) === true : this.value(f.body, to, at, env, out); }
  /** The value a function applied to the present one answers (`xs => …`). */
  updater(e: Expr, to: Path, env: Env): Take[] {
    const out: Take[] = [], f = this.callee(e, env);
    if (f) this.call(f, [{ reads: [], now: true }], to, false, env, out);
    return out;
  }
  /** What `e` takes, each read with where it stands in the value; the answer: whether it is computed from the present value.
   *  `at`: the value is itself what stands where it was read. */
  value(e: Expr, to: Path, at: boolean, env: Env, out: Take[]): boolean {
    const path: Path = []; let x = e;
    while (x.k === "member" || x.k === "index") {
      if (x.k === "member") path.unshift(x.p); else { path.unshift(litKey(x.i)); this.one(x.i, [], false, env); }
      x = x.o;
    }
    if (path.length && x.k !== "id" && x.k !== "use") {
      const { takes, now } = this.one(x, to, true, env);
      for (const t of takes) out.push({ read: part(t.read, path, at), to: t.to });
      return now;
    }
    switch (x.k) {
      case "id": {
        const reads = env.local(x.name);
        if (!reads) return this.source(x.name, path, to, at, out);
        const now = env.now.has(x.name) || this.present(reads);
        for (const r of reads) out.push({ read: part(r, path, at), to });
        return now;
      }
      case "use": return this.source("use " + x.name, path, to, at, out);
      case "await": this.one(x.e, [], false, env); if (x.init) this.one(x.init, [], false, env); return false;
      case "lit": case "stylemap": case "fn": case "serverfn": case "draft": case "pending": case "latest": case "pre": case "peek": return false;
      case "throw": this.one(x.e, [], false, env); return false;
      case "if": {
        this.one(x.c, [], false, env);
        const swap = this.swaps(x, env);
        if (swap) {
          for (const t of this.one(swap.put, to, at, env).takes) if (!this.stale(t.read) || this.key !== undefined && this.key !== t.read.k) out.push(t);
          return this.value(swap.kept, to, at, env, out);
        }
        const a = this.value(x.t, to, at, env, out), b = this.value(x.f, to, at, env, out);
        return a && b || a && x.f.k === "lit" || b && x.t.k === "lit";
      }
      // one of the two, as `if` says it; what stands before `&&` is a test
      case "bin": {
        if (x.op === "&&") { this.one(x.l, [], false, env); return this.value(x.r, to, at, env, out); }
        if (x.op !== "??" && x.op !== "||") return this.combine(inner(x).map(y => this.one(y, to, false, env)), out);
        const a = this.value(x.l, to, at, env, out), b = this.value(x.r, to, at, env, out);
        return a && b || a && x.r.k === "lit" || b && x.l.k === "lit";
      }
      case "catch": { const a = this.value(x.e, to, at, env, out), b = this.value(x.alt, to, at, env, out); return a && b; }
      case "spread": case "omit": return this.value(x.e, to, at, env, out);
      case "arr": {
        if (x.items.length === 1 && x.items[0].k === "spread") return this.value(x.items[0].e, to, at, env, out);
        return this.combine(x.items.map(i => i.k === "spread" ? this.one(i.e, to, false, env) : this.one(i, under(to, "*"), false, env)), out);
      }
      case "rec": {
        const parts = x.fields.map(f => "spread" in f ? { ...this.one(f.spread, to, false, env), spread: true } : { ...this.one(f.v, under(to, f.key), false, env), spread: false });
        const any = parts.some(p => p.now), over = parts.findLastIndex(p => p.spread && p.now);   // what the present value is spread over stands no more
        parts.forEach((p, i) => { const kept = p.now || (p.spread ? i >= over : !any); for (const t of p.takes) if (kept || !this.stale(t.read)) out.push(t); });
        return any;
      }
      case "call": return this.applied(x.f, x.args, to, at, env, out);
      default: return this.combine(inner(x).map(y => this.one(y, to, false, env)), out);
    }
  }
  /** `v === k ? old : v` (2026-12-22): the present value, changed only where it is one the program names, so what is written
   *  over is known. The answer: what is put there, and the present value kept elsewhere. `k` is a literal or a name that is
   *  none of the present value: `v === v.trim() ? old : v` names nothing. */
  private swaps(x: Extract<Expr, { k: "if" }>, env: Env): { put: Expr; kept: Expr } | undefined {
    const c = x.c; if (c.k !== "bin") return;
    const same = c.op === "===" || c.op === "=="; if (!same && c.op !== "!==" && c.op !== "!=") return;
    const [put, kept] = same ? [x.t, x.f] : [x.f, x.t]; if (kept.k !== "id") return;
    const is = (e: Expr) => e.k === "id" && e.name === kept.name, named = is(c.l) ? c.r : is(c.r) ? c.l : undefined; if (!named) return;
    let at = named; while (at.k === "member") at = at.o;
    if (named.k !== "lit" && (at.k !== "id" || this.one(named, [], false, env).now)) return;
    return this.one(kept, [], false, env).now ? { put, kept } : undefined;
  }
  private source(k: string, path: Path, to: Path, at: boolean, out: Take[]): boolean {
    const read = { k, path, epoch: this.epoch, at };
    out.push({ read, to });
    return this.present([read]);
  }
  private applied(f: Expr, args: Expr[], to: Path, at: boolean, env: Env, out: Take[]): boolean {
    const callee = this.callee(f, env);
    if (callee) return this.call(callee, args.map(a => this.given(a, env)), to, at, env, out);
    if (f.k !== "member") {
      const parts = [this.one(f, to, false, env)]; if (f.k === "id") parts.length = 0;
      return this.combine([...parts, ...args.map(a => this.one(a, to, false, env))], out);
    }
    const m = f.p, item = under(to, "*"), list = this.given(f.o, env), now = list.now;
    const each: Given = { reads: list.reads.map(r => part(r, ["*"], true)), now }, none: Given = { reads: [], now: false };
    const whole = (into: Take[], reads: Read[], at: boolean) => { for (const r of reads) into.push({ read: part(r, [], at), to }); };
    const cb = this.callee(args[0], env);
    if (cb && (m === "map" || m === "flatMap")) { this.call(cb, [each, none, list], m === "map" ? item : to, false, env, out); return now; }
    if (cb && (m === "reduce" || m === "reduceRight")) {
      const begin = args.length > 1 ? this.given(args[1], env) : each;
      whole(out, begin.reads, false);
      const said = this.call(cb, [begin, each, none, list], to, false, env, out);
      return said || now;
    }
    // what it asks of each item, or does with it, is no part of the answer
    if (cb) this.call(cb, m === "sort" || m === "toSorted" ? [each, each] : [each, none, list], [], false, env, []);
    const rest = args.map(a => this.one(a, item, false, env)), held = put(m, args.length), n = rootId(f.o);
    if (held && n !== undefined && held[1] > held[0]) env.grow(n, uniqueReads(rest.slice(...held).flatMap(p => p.takes.map(t => ({ ...t.read, at: false })))));
    if (keepsItems(m)) { whole(out, list.reads, at); return now; }
    if (givesItem(m)) { whole(out, each.reads, at); return now; }
    // an item in the place of another; inserted, it is added
    if (m === "with" || m === "toSpliced" && !(args[1]?.k === "lit" && args[1].v === 0)) {
      whole(out, list.reads, at);
      for (const p of rest.slice(m === "with" ? 1 : 2)) out.push(...p.takes);
      return now;
    }
    const own: Take[] = []; whole(own, list.reads, false);
    return this.combine([{ takes: own, now }, ...rest], out);
  }
  /** The statements of a function that runs here: what its `return`s give, and whether each is computed from the present value
   *  (undefined: it returns nothing). */
  private run(ss: Stmt[], to: Path, at: boolean, env: Env, out: Take[]): boolean | undefined {
    let answer: boolean | undefined;
    const join = (now: boolean | undefined) => { if (now !== undefined) answer = (answer ?? true) && now; };
    const block = (b: Stmt[], bound?: [string, Given]): boolean | undefined => {
      if (++this.walks > this.most) return undefined;
      const inside = env.child(); if (bound) inside.bind(bound[0], bound[1].reads, bound[1].now);
      const said = this.run(b, to, at, inside, out); env.close(inside); return said;
    };
    const waits = (s: Stmt) => (s.k === "let" || s.k === "expr") && (s.e.k === "await" || s.e.k === "catch" && s.e.e.k === "await");
    for (const s of ss) switch (s.k) {
      case "let": { const g = this.given(first(s.e), env); if (waits(s)) env.bind(s.name, [], false); else env.bind(s.name, g.reads, g.now); break; }
      case "expr": { const g = this.given(s.e, env); if (s.to !== undefined && !waits(s)) env.grow(s.to, g.reads); break; }
      case "return": if (s.e) join(this.value(s.e, to, at, env, out)); break;
      case "throw": case "write": case "optimistic": this.one(s.e, [], false, env); break;
      case "sif": this.one(s.c, [], false, env); join(block(s.t)); join(block(s.f)); break;
      case "for": {
        const list = this.given(s.e, env), each = { reads: list.reads.map(r => part(r, ["*"], true)), now: list.now }, mark = out.length;
        for (;;) {                                                      // what a local may hold is bounded (`MANY`), so there is a turn that adds nothing
          out.length = mark;
          const grown = env.grown.length, said = block(s.body, [s.name, each]);
          if (env.grown.length === grown) { join(said); break; }
        }
        break;
      }
      case "try": join(block(s.body)); if (s.handler) join(block(s.handler, s.catchName ? [s.catchName, { reads: [], now: false }] : undefined)); if (s.fin) join(block(s.fin)); break;
      case "action": case "refresh": case "affects": break;
    }
    return answer;
  }
}
