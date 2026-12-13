// 06 ST-2d (Simplify S1, 2026-12-11): ALIASED_STATE. A source's list or record is one store for life, written in place,
// as in Solid; a write that keeps another source's whole list or record (`past := p => [...p, todos]`, `todos := snap`,
// `todos := past[i]`) puts one object under two names, and where a later write would show through the other name the keep
// is refused and the same write is printed with a copy built from the type. What the checker reads for it: the places a
// written value keeps (`keeps`), the shape of a source (`Shape`: its declared type, its first value, its writes), where
// two paths may meet (`meets`), and the copy (`copyText`); the checker's `aliasedState` decides. compiler/src/aliased.rs.
import type { Expr, Stmt, Target } from "./ast.ts";
import { members, splitTop } from "./parse.ts";

/** A step of a path: an index (`[i]`, any) or a field. */
export type Step = { idx: true } | { field: string };
/** What a value is made of, as far as the program says: a scalar or an object Solid does not wrap (`leaf`), a list, a
 *  record (its fields, as far as known), one that may be null or undefined (`opt`), or nothing known (`unknown`). */
export type Shape = { k: "leaf" } | { k: "unknown" } | { k: "list"; item: Shape } | { k: "rec"; fields: [string, Shape][] } | { k: "opt"; inner: Shape };
const LEAF: Shape = { k: "leaf" }, UNKNOWN: Shape = { k: "unknown" };

export const stepsOf = (path: (string | Expr)[]): Step[] => path.map(p => typeof p === "string" ? { field: p } : { idx: true });

/** `a`, `a.b`, `a[i]`, `a.b[i].c`: the name it starts from and its steps. */
export function chain(e: Expr): [string, Step[]] | undefined {
  if (e.k === "id") return [e.name, []];
  if (e.k === "member") { const c = chain(e.o); return c && [c[0], [...c[1], { field: e.p }]]; }
  if (e.k === "index") { const c = chain(e.o); return c && [c[0], [...c[1], { idx: true }]]; }
  return undefined;
}

/** A place a written value keeps what an expression names as it is: the value itself (`top`), an item of a list literal,
 *  a field of a record literal, either arm of `?:`, an operand of `??` and `||`, the right of `&&`; the items of a list it
 *  spreads (`[...xs]`) or answers from `filter`, `slice`, `toReversed`, `toSorted` (`items`: a row is shared by design, a
 *  list among them is kept whole); the fields a record literal spreads from another (`{ ...r }`: `fields`, those it does
 *  not set after the spread); and what a `map`'s callback answers of each item (`xs.map((r) => ({ ...r }))`). `src`: the
 *  name in the write's own scope the keep starts at (a callback's parameter read as its list's item), `more` the steps
 *  after it; `x`: the text the copy is made of, and replaces; `paren`: a conditional copy is wrapped there; `depth`: the
 *  copy's own parameters are named from it on (`r`, `r2`, …), past the callbacks' names around it. The crate's `Keep`. */
export type KeepKind = { k: "value" } | { k: "items" } | { k: "fields"; set: string[] };
/** `row`: an index lies between the written value's top and the keep (an item of a list literal, a `map`'s answer): what
 *  it puts there is a row of the target. */
export type Keep = { x: Expr; src: Expr; more: Step[]; top: boolean; paren: boolean; kind: KeepKind; depth: number; row: boolean };
type Binds = [string, Expr, Step[]][];
const paramName = (d: number) => d === 0 ? "r" : `r${d + 1}`;
/** A chain read where it starts: a callback's parameter is its list's item. */
function resolve(e: Expr, binds: Binds): [Expr, Step[]] | undefined {
  const c = chain(e); if (!c) return undefined;
  for (let i = binds.length - 1; i >= 0; i--) if (binds[i][0] === c[0]) return [binds[i][1], [...binds[i][2], ...c[1]]];
  return [e, []];
}
const ITEMS = new Set(["filter", "slice", "toReversed", "toSorted"]);
/** The list whose items a value holds as they are: the list itself, or what `filter`, `slice`, `toReversed`, `toSorted` answer of it. */
function itemsOf(e: Expr, binds: Binds): [Expr, Step[]] | undefined {
  if (e.k === "call") return e.f.k === "member" && ITEMS.has(e.f.p) ? itemsOf(e.f.o, binds) : undefined;
  return resolve(e, binds);
}
/** Which arms of `c ? t : f` are the null `c` tested: `x == null ? x : …`, `x != null ? … : x` (`===`, `!==`, `undefined` too). */
function nullArms(c: Expr, t: Expr, f: Expr): [boolean, boolean] {
  if (c.k !== "bin") return [false, false];
  const nil = (e: Expr) => e.k === "lit" && (e.v === null || e.v === undefined);
  const x = nil(c.r) ? c.l : nil(c.l) ? c.r : undefined; const cx = x && chain(x); if (!cx || cx[1].some(s => "idx" in s)) return [false, false];
  const same = (e: Expr) => { const ce = chain(e); return !!ce && JSON.stringify(ce) === JSON.stringify(cx); };
  return c.op === "==" || c.op === "===" ? [same(t), false] : c.op === "!=" || c.op === "!==" ? [false, same(f)] : [false, false];
}
export function keeps(e: Expr, top: boolean, paren: boolean, out: Keep[]): void { keepsIn(e, top, paren, false, [], out); }
function keepsIn(e: Expr, top: boolean, paren: boolean, row: boolean, binds: Binds, out: Keep[]): void {
  let depth = binds.length; while (binds.some(b => b[0] === paramName(depth))) depth++;
  switch (e.k) {
    case "id": case "member": case "index": { const r = resolve(e, binds); if (r) out.push({ x: e, src: r[0], more: r[1], top, paren, kind: { k: "value" }, depth, row }); break; }
    case "arr":
      for (const x of e.items) {
        if (x.k === "spread") { const r = itemsOf(x.e, binds); if (r) out.push({ x: x.e, src: r[0], more: [...r[1], { idx: true }], top: false, paren: false, kind: { k: "items" }, depth, row: true }); }
        else keepsIn(x, false, false, true, binds, out);
      }
      break;
    case "rec":
      e.fields.forEach((f, i) => {
        if ("key" in f) { keepsIn(f.v, false, false, row, binds, out); return; }
        const r = resolve(f.spread, binds); if (!r) return;
        const set = e.fields.slice(i + 1).flatMap(g => "key" in g ? [g.key] : []);
        out.push({ x: f.spread, src: r[0], more: r[1], top: false, paren: false, kind: { k: "fields", set }, depth, row });
      });
      break;
    // (the arm a null test leaves to the null it tested holds no list or record: `x == null ? x : copy`, the copy printed
    // for a nullable source, keeps only the copy)
    case "if": { const [nt, nf] = nullArms(e.c, e.t, e.f); if (!nt) keepsIn(e.t, top, false, row, binds, out); if (!nf) keepsIn(e.f, top, false, row, binds, out); break; }
    case "bin": if (e.op === "??" || e.op === "||") { keepsIn(e.l, top, true, row, binds, out); keepsIn(e.r, top, true, row, binds, out); } else if (e.op === "&&") keepsIn(e.r, top, true, row, binds, out); break;
    case "peek": case "latest": keepsIn(e.e, top, false, row, binds, out); break;
    case "call": {
      if (e.f.k !== "member") break;
      if (ITEMS.has(e.f.p)) { const r = itemsOf(e.f.o, binds); if (r) out.push({ x: e, src: r[0], more: [...r[1], { idx: true }], top: false, paren: false, kind: { k: "items" }, depth, row: true }); }
      else if (e.f.p === "map") {
        const r = itemsOf(e.f.o, binds), cb = e.args[0];
        if (r && cb && cb.k === "fn" && !cb.stmts && cb.params.length) keepsIn(cb.body, false, false, true, [...binds, [cb.params[0], r[0], [...r[1], { idx: true }]]], out);
      }
      break;
    }
  }
}

/** What a write puts: an updater's answer (`p => …`, its parameter), or the value. */
export const written = (e: Expr): [Expr, string[]] => e.k === "fn" && !e.stmts && e.params.length === 1 ? [e.body, e.params] : [e, []];

/** A type's shape, as written: aliases the module declares (`types`) are followed. */
export function shapeOfType(t: string, types: Map<string, string>, depth: number, clean: (t: string) => string, scalar: (t: string) => boolean): Shape {
  if (depth > 12) return UNKNOWN;
  const all = splitTop(clean(t), "|").map(clean), nullish = all.some(m => m === "null" || m === "undefined"), rest = all.filter(m => m !== "null" && m !== "undefined");
  const inner = rest.length === 0 ? LEAF : rest.length === 1 ? oneType(rest[0], types, depth, clean, scalar) : rest.every(scalar) ? LEAF : UNKNOWN;
  return nullish && structured(inner) ? { k: "opt", inner } : inner;
}
const UNWRAPPED = ["Date", "Map", "Set", "WeakMap", "WeakSet", "RegExp", "Promise", "Error", "File", "Blob", "URL", "Function"];
function oneType(m: string, types: Map<string, string>, depth: number, clean: (t: string) => string, scalar: (t: string) => boolean): Shape {
  const down = (t: string) => shapeOfType(t, types, depth + 1, clean, scalar);
  if (scalar(m)) return LEAF;
  if (m.endsWith("[]")) return { k: "list", item: down(m.slice(0, -2)) };
  for (const w of ["Array<", "ReadonlyArray<"]) if (m.startsWith(w) && m.endsWith(">")) return { k: "list", item: down(m.slice(w.length, -1)) };
  if (m.startsWith("{") && m.endsWith("}") && m.length >= 2) {
    const fields: [string, Shape][] = [];
    for (const f of members(m.slice(1, -1))) {
      const i = f.indexOf(":"); if (i < 0) return UNKNOWN;
      let k = f.slice(0, i).trim(); if (k.startsWith("readonly ")) k = k.slice(9).trim();
      if (k.startsWith("[")) return UNKNOWN;            // an index signature: no fields known
      if (k.includes("(") || k.includes("<")) continue;  // a method
      const opt = k.endsWith("?"); if (opt) k = k.slice(0, -1).trim();
      k = k.replace(/^["']+|["']+$/g, "");
      const s = down(f.slice(i + 1));
      fields.push([k, opt && structured(s) && s.k !== "opt" ? { k: "opt", inner: s } : s]);
    }
    return { k: "rec", fields };
  }
  if (m.startsWith("(") || m.includes("=>")) return LEAF;   // a function
  if (m.startsWith("[")) return { k: "list", item: UNKNOWN };   // a tuple
  if (/^[\w$]+$/.test(m)) { const t = types.get(m); if (t !== undefined) return down(t); if (UNWRAPPED.includes(m)) return LEAF; }
  return UNKNOWN;
}

/** A value's shape, as a literal says it (a source's first value, what a write puts). */
export function shapeOfValue(e: Expr): Shape {
  switch (e.k) {
    case "arr": { const x = e.items.find(x => x.k !== "spread"); return { k: "list", item: x ? shapeOfValue(x) : UNKNOWN }; }
    case "rec": return { k: "rec", fields: e.fields.flatMap(f => "key" in f ? [[f.key, shapeOfValue(f.v)] as [string, Shape]] : []) };
    case "lit": return e.v === null || e.v === undefined ? UNKNOWN : LEAF;
    case "tpl": case "un": return LEAF;
    case "bin": return e.op === "??" || e.op === "||" || e.op === "&&" ? UNKNOWN : LEAF;
    case "call": return e.make ? LEAF : UNKNOWN;
    default: return UNKNOWN;
  }
}

export const structured = (s: Shape): boolean => s.k === "list" || s.k === "rec" || (s.k === "opt" && structured(s.inner));

/** What both say, the first where they differ. */
export function merge(a: Shape, b: Shape): Shape {
  if (a.k === "unknown") return b;
  if (b.k === "unknown") return a;
  if (a.k === "opt" && b.k === "opt") return { k: "opt", inner: merge(a.inner, b.inner) };
  if (a.k === "opt") return { k: "opt", inner: merge(a.inner, b) };
  if (b.k === "opt") return { k: "opt", inner: merge(b.inner, a) };
  if (a.k === "list" && b.k === "list") return { k: "list", item: merge(a.item, b.item) };
  if (a.k === "rec" && b.k === "rec") {
    const fields: [string, Shape][] = a.fields.map(([k, s]) => [k, s]);
    for (const [k, s] of b.fields) { const x = fields.find(f => f[0] === k); if (x) x[1] = merge(x[1], s); else fields.push([k, s]); }
    return { k: "rec", fields };
  }
  return a;
}

/** What a write along `steps` says of the shape: the containers it goes through, and what it puts at its end. */
export function addWrite(s: Shape, steps: Step[], value: Shape): Shape {
  if (!steps.length) return merge(s, value);
  if (s.k === "opt") return { k: "opt", inner: addWrite(s.inner, steps, value) };
  const [first, ...rest] = steps;
  if ("idx" in first) {
    if (s.k === "unknown") s = { k: "list", item: UNKNOWN };
    return s.k === "list" ? { k: "list", item: addWrite(s.item, rest, value) } : s;
  }
  if (s.k === "unknown") s = { k: "rec", fields: [] };
  if (s.k !== "rec") return s;
  const fields: [string, Shape][] = s.fields.map(([k, x]) => [k, x]);
  let x = fields.find(f => f[0] === first.field); if (!x) fields.push(x = [first.field, UNKNOWN]);
  x[1] = addWrite(x[1], rest, value);
  return { k: "rec", fields };
}

/** The shape one path below. */
export function step(s: Shape, steps: Step[]): Shape {
  if (!steps.length) return s;
  const [first, ...rest] = steps;
  if (s.k === "opt") return step(s.inner, steps);
  if (s.k === "list" && "idx" in first) return step(s.item, rest);
  if (s.k === "rec" && "field" in first) { const f = s.fields.find(x => x[0] === first.field); return f ? step(f[1], rest) : UNKNOWN; }
  return UNKNOWN;
}

/** Whether two paths may name the same place, as far as one goes: an index may be any. */
export const meets = (a: Step[], b: Step[]): boolean => a.every((p, i) => i >= b.length || !("field" in p) || !("field" in b[i]) || p.field === (b[i] as { field: string }).field);

export const pathText = (name: string, steps: Step[]): string => name + steps.map(p => "idx" in p ? "[…]" : `.${p.field}`).join("");

export const ident = (f: string) => /^[A-Za-z_$][\w$]*$/.test(f);
type Form = "same" | "obj" | "cond" | "other";
function copyOf(x: string, s: Shape, depth: number): [string, Form] {
  switch (s.k) {
    case "leaf": case "unknown": return [x, "same"];
    case "list": {
      const p = depth === 0 ? "r" : `r${depth + 1}`, [c, f] = copyOf(p, s.item, depth + 1);
      return f === "same" ? [`[...${x}]`, "other"] : f === "obj" ? [`${x}.map((${p}) => (${c}))`, "other"] : [`${x}.map((${p}) => ${c})`, "other"];
    }
    case "rec": {
      const parts = [`...${x}`];
      for (const [f, fs] of s.fields) { const [c, form] = copyOf(ident(f) ? `${x}.${f}` : `${x}["${f}"]`, fs, depth); if (form !== "same") parts.push(`${ident(f) ? f : `"${f}"`}: ${c}`); }
      return [`{ ${parts.join(", ")} }`, "obj"];
    }
    case "opt": {
      const [c, f] = copyOf(x, s.inner, depth);
      return f === "same" ? [x, "same"] : f === "cond" ? [`${x} == null ? ${x} : (${c})`, "cond"] : [`${x} == null ? ${x} : ${c}`, "cond"];
    }
  }
}
/** The copy of `x` (its text) a write keeps in its place: as deep as the shape goes, each list mapped, each record spread.
 *  Undefined: nothing to copy (a scalar, a shape not known). */
export function copyText(x: string, s: Shape, paren: boolean, depth = 0): string | undefined {
  const [c, f] = copyOf(x, s, depth);
  return f === "same" ? undefined : f === "cond" && paren ? `(${c})` : c;
}

/** A `let` local read after a statement of the same body writes `src` where `hits` says the write shows: that write's
 *  target and statement (the first). A statement other than a plain write that both writes it and reads the local counts
 *  (a loop). */
export function readAfterWrite(ss: Stmt[], local: string, src: string, hits: (p: (string | Expr)[]) => boolean): [Target, Stmt] | undefined {
  const any = (v: unknown, f: (n: { k?: string; [k: string]: unknown }) => boolean): boolean => {
    if (v === null || typeof v !== "object") return false;
    if (Array.isArray(v)) return v.some(x => any(x, f));
    return f(v as { k?: string }) || Object.values(v).some(x => any(x, f));
  };
  const mentions = (s: Stmt) => any(s, n => (n.k === "id" || n.k === "pre") && n.name === local);
  const writes = (s: Stmt): [Target, Stmt] | undefined => {
    const walk = (ss: Stmt[]): [Target, Stmt] | undefined => {
      for (const s of ss) {
        let r: [Target, Stmt] | undefined;
        switch (s.k) {
          case "write": case "optimistic": if (!s.target.ctx && s.target.name === src && hits(s.target.path)) r = [s.target, s]; break;
          case "action": r = walk(s.body); break;
          case "sif": r = walk(s.t) ?? walk(s.f); break;
          case "for": r = walk(s.body); break;
          case "try": r = walk(s.body) ?? walk(s.handler ?? []) ?? walk(s.fin ?? []); break;
        }
        if (r) return r;
      }
      return undefined;
    };
    return walk([s]);
  };
  // (an `if`'s test is read before either branch runs, and each branch after what came before it: the read in
  // `let was = active; if (was …) { active := … }` is no read after the write)
  type Found = [Target, Stmt] | undefined;
  const scan = (ss: Stmt[], at: { after: Found }): Found => {
    for (const s of ss) {
      if (s.k === "sif") {
        if (at.after && any(s.c, n => (n.k === "id" || n.k === "pre") && n.name === local)) return at.after;
        const a1 = { after: at.after }, a2 = { after: at.after };
        const r = scan(s.t, a1) ?? scan(s.f, a2);
        if (r) return r;
        at.after = at.after ?? a1.after ?? a2.after;
        continue;
      }
      const reads = mentions(s);
      if (reads && at.after) return at.after;
      const w = writes(s);
      if (w) { if (reads && s.k !== "write" && s.k !== "optimistic") return w; at.after ??= w; }
    }
    return undefined;
  };
  return scan(ss, { after: undefined });
}

/** The text `whole` (of the node starting at `wholeAt`) with the part at `[a, b)` replaced. */
/** The fix printed as "write `NEW` in place of `OLD` (line n)" is pasted at OLD's first occurrence from line n, as a word
 *  (compiler/test/paste-apply.mjs `copy`): where `src[a..b]` is not that first occurrence (`if (bk != null) { xs := bk }`),
 *  OLD takes in the words before it until it is (`xs := bk`). Answers [NEW, OLD]. The crate's `unambiguous`. */
export function unambiguous(src: string, line: number, a: number, b: number, nw: string): [string, string] {
  const word = (c: string | undefined) => c !== undefined && /[A-Za-z0-9_$.]/.test(c);
  const ws = (c: string | undefined) => c === " " || c === "\t" || c === "\n" || c === "\r" || c === "\f";
  let from = 0; for (let n = 1; n < line; n++) { const k = src.indexOf("\n", from); if (k < 0) { from = 0; break; } from = k + 1; }
  const first = (a: number): number | undefined => {
    const old = src.slice(a, b), endsWord = /[A-Za-z0-9_$]$/.test(old);
    for (let at = src.indexOf(old, from); at >= 0; at = src.indexOf(old, at + 1)) if (!(at > 0 && word(src[at - 1])) && !(endsWord && word(src[at + old.length]))) return at;
    return undefined;
  };
  const orig = a;
  while (a > from && first(a) !== a || a > from && ":=?|&+-*/<>!".includes(src[a])) {
    let j = a; while (j > from && ws(src[j - 1])) j--; while (j > from && !ws(src[j - 1])) j--;
    if (j === a) break; a = j;
  }
  if (first(a) !== a) a = orig;
  return [src.slice(a, orig) + nw, src.slice(a, b)];
}
/** The text a written value spans, whole: without the blanks after it, and with the parentheses around its first or last
 *  operand that its span leaves out (`(bk) ?? xs` spans `bk) ?? xs `). The crate's `whole_span`. */
export function wholeSpan(src: string, a: number, b: number): [number, number] {
  const ws = (c: string | undefined) => c === " " || c === "\t" || c === "\n" || c === "\r" || c === "\f";
  b = Math.min(b, src.length);
  while (b > a && ws(src[b - 1])) b--;
  let depth = 0, low = 0;
  for (let i = a; i < b; i++) {
    const c = src[i];
    if (c === '"' || c === "'" || c === "`") { i++; while (i < b && src[i] !== c) i += src[i] === "\\" ? 2 : 1; }
    else if (c === "(") depth++;
    else if (c === ")") { depth--; low = Math.min(low, depth); }
  }
  for (let n = 0; n < -low; n++) { let j = a; while (j > 0 && ws(src[j - 1])) j--; if (j === 0 || src[j - 1] !== "(") break; a = j - 1; }
  for (let n = 0; n < depth - low; n++) { let j = b; while (j < src.length && ws(src[j])) j++; if (j >= src.length || src[j] !== ")") break; b = j + 1; }
  return [a, b];
}
export function replaced(whole: string, wholeAt: number, part: [number, number], by: string): string | undefined {
  const a = part[0] - wholeAt, b = part[1] - wholeAt;
  if (a < 0 || b < a || b > whole.length) return undefined;
  return whole.slice(0, a) + by + whole.slice(b);
}
