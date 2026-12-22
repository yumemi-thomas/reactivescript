// Lowering of the abstract syntax (spec/02-core §1, 03, 05, 06) onto the real runtime:
// solid-js 2.0 flow components over @solidjs/universal with a string-tree renderer.
// This is the compiler's back half, run as an interpreter: every form maps to the primitive
// its rule names (ST-1, ST-4c, ST-6c, AC-3 …). Unsupported shapes throw `Unsupported`.
import { classMap } from "../src/style.ts";
import { valueOrder } from "../src/order.ts";
import { inferredAction } from "../src/infer.ts";
import { kept } from "../src/kept.ts";
import { keyedQuestion, projected } from "../compile/question.ts";
import { componentKey } from "../compile/key.ts";
import { keeper } from "../compile/keep.ts";
import { shown } from "../compile/shown.ts";
import { first, letNames } from "../src/locals.ts";
import { instantiates, factoryFields, viewValue, peeks, componentKeyOf, narrows, nothing, type Decl, type Expr, type Markup, type Program, type Stmt } from "../src/ast.ts";
import { createRenderer } from "@solidjs/universal";
import { Show, For, Loading, Errored } from "solid-js";
import { getObserver } from "@solidjs/signals";
import {
  createSignal, createMemo, mapArray, createEffect, createOptimistic, createOptimisticStore, createStore, createProjection, createDeferred,
  createRoot, createRenderEffect, createOwner, flush, untrack, latest, isPending, action, refresh, affects, until, onSettled, onFlush, NotReadyError, resetErrorHalt, createContext, getContext, setContext, getOwner, runWithOwner, snapshot, createErrorBoundary, omit, merge, reconcile, deep
} from "@solidjs/signals";

const noFlight = (v: unknown) => { if (v instanceof Flight || v instanceof Promise) throw new Unsupported("`await` not in tail position (the oracle lowers a tail `await` to the memo's result)"); };
import { makeErrorClass, isA, PANIC, wireCopy, wireFailure } from "../src/failure.ts";
import { runtimeOrder, singleModule, type ModuleSet } from "../src/modules.ts";
import { nonTailAwaits, PROMISE_ALL, viewReaders } from "../src/awaits.ts";
import { noteSettled, provenSettled } from "../src/pends.ts";
import { setupFirst } from "../compile/setup-first.ts";
import { scalars } from "../compile/scalars.ts";
import { calculation, localValue } from "../src/calculation.ts";
import { checkModules, unwrapServer } from "../src/check.ts";
import { primsSolid, isPrims } from "../src/prims.ts";
import type { Shape } from "../src/parse.ts";
/** 12 SF-1d: Solid's server-function wrappers (\`GET\`, \`live\`, …) where there is no network: the function as it is (SF-7b). */
const LOCAL_WRAPPERS: Record<string, unknown> = { GET: (f: unknown) => f, live: (f: unknown) => f, broadcast: (f: unknown) => f, withMeta: (f: unknown) => f };

const hoistedOf = new WeakMap<object, Map<Expr, () => unknown>>();
const NO_PROVISION = { k: "const", value: undefined } as const;
class Returned { value: unknown; constructor(v: unknown) { this.value = v; } }
/** 07 §5: a turn of a loop has a scope of its own for its variable and its `let`s, so a closure keeps the turn's. The rest is the scope around it. */
class Turn extends Map<string, unknown> {
  private around: Map<string, unknown>; private own: Set<string>;
  constructor(around: Map<string, unknown>, s: Extract<Stmt, { k: "for" }>, value: unknown) { super(); this.around = around; this.own = new Set([s.name]); letNames(s.body, this.own); super.set(s.name, value); }
  get(k: string) { return this.own.has(k) ? super.get(k) : this.around.get(k); }
  has(k: string) { return this.own.has(k) ? super.has(k) : this.around.has(k); }
  set(k: string, v: unknown) { if (this.own?.has(k) ?? true) super.set(k, v); else this.around.set(k, v); return this; }
  *keys() { for (const k of this.around.keys()) if (!this.own.has(k)) yield k; yield* super.keys(); }
  *entries(): MapIterator<[string, unknown]> { for (const k of this.keys()) yield [k, this.get(k)]; }
  [Symbol.iterator]() { return this.entries(); }
}
/** R-f-4: a typed `errored` boundary's fallback for a failure of another class — the wrapper throws it to the next boundary up. */
class Forward { err: unknown; constructor(e: unknown) { this.err = e; } }
/** R-f-4: `e catch (x: C) => alt` as Solid code. A read of an errored node reaches the nearest boundary even inside a JS `try`
 *  (the status flows through the graph), so the catch is an error boundary around the read whose fallback is the value. */
function boundaryRead(f: () => unknown, match: (err: unknown) => boolean, alt: (err: unknown) => unknown): () => unknown {
  const acc = untrack(() => createErrorBoundary(f, (err: () => unknown) => new Fallback(() => { const e0 = err(); return match(e0) ? alt(e0) : new Forward(e0); })));
  return () => unwrapFallback(acc());
}
/** A boundary's fallback that is decided when read, so a failure that changes class while the fallback shows is re-decided. */
class Fallback { get: () => unknown; constructor(g: () => unknown) { this.get = g; } }
function unwrapFallback(v0: unknown): unknown { let v = v0; if (v instanceof Fallback) v = v.get(); if (v instanceof Forward) throw v.err; return v; }
// ST-4a: Solid setters replace a returned list shallowly. Reconcile a
// replacement in the setter's own draft, for truth and guesses alike.
function replacement(draft: any, next: any, key?: string) {
  if (!key) return next;
  if (next !== undefined && next !== draft) reconcile(next, key)(draft);
}
const writeRoot = (set: (f: (draft: any) => unknown) => void, key?: string) =>
  (v: unknown) => set(draft => replacement(draft, typeof v === "function" ? v(draft) : v, key));

/** A keyed answer is returned from the derive, and Solid reconciles it by key at any depth (ST-4a): a row whose key is
 *  still there keeps its object and takes the new leaves, so an equal answer changes nothing (#51, #64). Any other
 *  answer is assigned to the draft. */
function landDraft(draft: any, v: unknown, key: string | undefined): unknown {
  if (key && v && typeof v === "object") return v;
  assignDraft(draft, v);
  return undefined;
}
/** A store draft becomes `v`: keys `v` lacks are removed, the rest assigned (an array's length follows). */
function assignDraft(draft: any, v: unknown) {
  if (!v || typeof v !== "object") return;
  if (Array.isArray(draft) && Array.isArray(v)) { draft.length = v.length; v.forEach((x, i) => { draft[i] = x; }); return; }
  for (const k of Object.keys(draft)) if (!(k in (v as object))) delete draft[k];
  Object.assign(draft, v);
}

/** EF-2: effect inputs compare as values: arrays and plain objects (a store's snapshot) by their contents. */
const sameInput = (a: unknown, b: unknown): boolean => {
  if (Object.is(a, b)) return true;
  if (a === null || b === null || typeof a !== "object" || typeof b !== "object") return false;
  const pa = Object.getPrototypeOf(a), plain = (p: unknown) => p === Object.prototype || p === null || p === Array.prototype;
  if (pa !== Object.getPrototypeOf(b) || !plain(pa)) return false;
  const ka = Object.keys(a), kb = Object.keys(b);
  return ka.length === kb.length && ka.every(k => Object.prototype.hasOwnProperty.call(b, k) && sameInput((a as any)[k], (b as any)[k]));
};
/** A store's whole value, read through the store so a guess in flight shows (Solid's `deep` serves the landed frame). */
const keep = keeper(snapshot as never);   // SC-2d
const readCopy = (v: unknown): unknown => v === null || typeof v !== "object" ? v : Array.isArray(v) ? v.map(readCopy) : Object.fromEntries(Object.keys(v).map(k => [k, readCopy((v as any)[k])]));

export class Unsupported extends Error { name = "Unsupported"; static last = ""; constructor(m: string) { super(m); Unsupported.last = m; } }

// ---------------------------------------------------------------- string-tree renderer
type N = { kind: "el"; tag: string; children: N[]; parent?: N; props: Record<string, unknown> } | { kind: "text"; text: string; parent?: N };
const R = createRenderer<N>({
  createElement: tag => ({ kind: "el", tag, children: [], props: {} }),
  createTextNode: text => ({ kind: "text", text }),
  replaceText: (n, v) => { (n as Extract<N, { kind: "text" }>).text = v; },
  isTextNode: n => n.kind === "text",
  setProperty: (n, k, v) => { if (n.kind === "el") n.props[k] = v; },
  insertNode: (p, n, anchor) => { if (p.kind !== "el") return; if (n.parent) { const q = n.parent as Extract<N, { kind: "el" }>; const j = q.children.indexOf(n); if (j >= 0) q.children.splice(j, 1); } const i = anchor ? p.children.indexOf(anchor) : -1; if (i < 0) p.children.push(n); else p.children.splice(i, 0, n); n.parent = p; },   // a DOM insert moves
  removeNode: (p, n) => { if (p.kind !== "el") return; const i = p.children.indexOf(n); if (i >= 0) p.children.splice(i, 1); n.parent = undefined; },
  getParentNode: n => n.parent,
  getFirstChild: n => (n.kind === "el" ? n.children[0] : undefined),
  getNextSibling: n => { const p = n.parent; if (!p || p.kind !== "el") return undefined; return p.children[p.children.indexOf(n) + 1]; },
});
/** RG-8: Solid's \`Portal\` over the test renderer — the same shape as \`@solidjs/web\`'s: its content a memo, placed at the end
 *  of the document (\`body\`) by a queued (\`schedule: true\`) render effect, so behind a fallback it waits for the reveal (D-19);
 *  owned where it is written (its context, its disposal). It renders nothing in place. */
function makePortal<N>(R: { createElement: (t: string) => N; insertNode: (p: N, n: N) => void; insert: (p: N, v: unknown) => void }, body: N) {
  return (props: { children: unknown }) => {
    const content = createMemo(() => props.children as unknown);
    createRenderEffect(() => [content(), getOwner()] as const, ([c, owner]) => {
      const box = R.createElement("portal"); R.insertNode(body, box);
      const dispose = runWithOwner(owner, () => createRoot(d => { R.insert(box, () => c); return d; }));
      return () => { dispose!(); const kids = (body as unknown as { children: N[] }).children; const i = kids.indexOf(box); if (i >= 0) kids.splice(i, 1); };
    }, { schedule: true } as never);
    return undefined;
  };
}
export const serialize = (n: N): string => n.kind === "text" ? n.text : n.children.map(serialize).join("");

const isView = (v: unknown): boolean => typeof v === "function" || (Array.isArray(v) && v.every(x => isView(x))) || (typeof v === "object" && v !== null && "kind" in (v as object) && ("tag" in (v as object) || "text" in (v as object)));
export const ERR = { toString: () => "#error" }; export const PENDING_MARK = { toString: () => "#pending" };
export const fmt = (v: unknown): string => v === ERR ? "#error" : v === PENDING_MARK ? "#pending" : v === undefined ? "undefined" : typeof v === "string" ? v : JSON.stringify(v);

// ---------------------------------------------------------------- scopes
type Binding =
  | { k: "sig"; get: () => unknown; set: (v: unknown) => void; question: boolean; optimistic: boolean; setGuess?: (v: unknown) => void; truth?: () => unknown }
  | { k: "store"; key?: string; get: () => any; set: (v: unknown) => void; setPath: (f: (d: any) => any) => void; question: boolean; setGuess?: (f: (d: any) => any) => void; truth?: () => any }
  | { k: "memo"; get: () => unknown; view?: boolean }
  | { k: "const"; value: unknown; props?: boolean }
  | { k: "jfn"; f: (...a: unknown[]) => unknown; refs: boolean[]; shape: Shape }   // MO-10: a declared JS primitive
  | { k: "fn"; decl: Extract<Decl, { k: "fn" }>; home: Scope }        // home: the declaring scope — bodies are lexical (RG-7a, MO-6)
  | { k: "comp"; decl: Extract<Decl, { k: "component" }>; home: Scope }
  | { k: "action"; run: (...a: unknown[]) => unknown }
  | { k: "ctx"; ctx: ReturnType<typeof createContext<Binding | undefined>>; dflt: Expr | null; home: Scope; dv: Binding | null };   // RG-7: a declared context; its createContext is its identity
// E-4: `noteSettled` and `provenSettled` are ref/src/pends.ts's, shared with the reference emitter (emit.ts); a waiting setup
// call's arguments are read once by compile/setup-first.ts, as the runtimes read them.
const setup = setupFirst({ createMemo: createMemo as never, createOwner: createOwner as never, getObserver, getOwner, pending: e => e instanceof NotReadyError, runWithOwner: runWithOwner as never, untrack: untrack as never });
class Scope {
  static all: Scope[] = [];
  vars = new Map<string, Binding>();
  /** E-4 (2026-12-15, runtime-first): its names proven settled as it is set up, and every name it declares (emit.ts `noteSettled`) */
  settled = new Set<string>(); declared = new Set<string>();
  parent: Scope | null; owner: ReturnType<typeof getOwner>;
  constructor(parent: Scope | null) { this.parent = parent; this.owner = getOwner(); Scope.all.push(this); }   // the owner at declaration: provisions are read against it (RG-7)
  lookup(n: string): Binding | undefined { return this.vars.get(n) ?? this.parent?.lookup(n); }
}
/** Scenario handlers reach any live binding by name (ref/'s virtualScope). */
class VirtualScope extends Scope {
  lookup(n: string): Binding | undefined {
    let any: Binding | undefined;
    for (let i = Scope.all.length - 1; i >= 0; i--) { const b = Scope.all[i].vars.get(n); if (b && (b.k === "sig" || b.k === "store")) return b; any ??= b; }   // the source, not a narrowed copy of it
    return any;
  }
}

/** A controllable flight: an async iterable (a stream — ST-6, each `resolve` is one landing) that is also awaited by actions through `first`. */
class Flight {
  key: string; first: Promise<unknown>; private settleFirst!: (v: unknown) => void; private rejectFirst!: (e: unknown) => void;
  private queue: { v?: unknown; e?: unknown; done?: boolean }[] = []; private waiters: ((x: { v?: unknown; e?: unknown; done?: boolean }) => void)[] = []; private started = false;
  constructor(key: string) { this.key = key; this.first = new Promise((r, j) => { this.settleFirst = r; this.rejectFirst = j; }); this.first.catch(() => {}); }
  private push(x: { v?: unknown; e?: unknown; done?: boolean }) { const w = this.waiters.shift(); if (w) w(x); else this.queue.push(x); }
  resolve(v: unknown) { if (!this.started) { this.started = true; this.settleFirst(v); } this.push({ v }); }
  reject(e: unknown) { if (!this.started) { this.started = true; this.rejectFirst(e); } this.push({ e }); }
  [Symbol.asyncIterator]() {
    const next = (): Promise<IteratorResult<unknown>> => new Promise((res, rej) => { const take = (x: { v?: unknown; e?: unknown; done?: boolean }) => { if ("e" in x) rej(x.e); else res({ value: x.v, done: false }); }; const q = this.queue.shift(); if (q) take(q); else this.waiters.push(take); });
    return { next, return: async () => ({ value: undefined, done: true as const }) };
  }
}

export class Oracle {
  flights = new Map<string, Flight>();
  contexts = new Map<string, ReturnType<typeof createContext<Binding | undefined>>>();
  private ctxNamed(name: string, scope: Scope) { const c = scope.lookup(name); if (!c || c.k !== "ctx") throw new Error(`RG-7: ${name} is not a context`); return c; }
  /** RG-7b: the nearest provision of the context named `name` (lexically) above the scope's owner, else its default. */
  provision(name: string, scope: Scope): Binding {
    const c = this.ctxNamed(name, scope);
    const b = getContext(c.ctx, scope.owner ?? undefined); if (b && b !== NO_PROVISION) return b;
    if (c.dflt) { const de = c.dflt; return c.dv ??= { k: "memo", get: runWithOwner(c.home.owner ?? null, () => createMemo(() => this.ev(de, c.home)))! }; }
    throw new Error(`RG-7b: no provision for ${name}`);
  }
  lastKey = new Map<string, string>();                // equation name → the fetch key its last pass asked (for `resolve x v`)
  private currentEq: string | null = null;
  log: string[] = [];
  root!: N;
  dispose!: () => void;
  optimisticTargets = new Set<string>();
  plainTargets = new Set<string>();
  rootScope!: Scope;
  program: Program;
  scanHandlers: Stmt[][] | undefined;

  /** 09 MO-1: each imported module's scope, declared once, dependencies first. */
  moduleScopes = new Map<string, Scope>();
  declarations?: ModuleSet["declarations"];
  private calculations: Set<Expr>;
  private setups: Map<Expr, "native" | "host">;
  private later: ReadonlySet<Expr> = new Set();   // 07 §3: the calls that answer later (the checker's), lifted as awaits are
  private lifting: Expr | null = null;            // the lifted call a hoisted node is evaluating itself
  private instances = new WeakMap<Binding, { r: any; shape: Shape }>();   // MO-10: a primitive's raw result, under the binding of its instance
  constructor(input: Program | ModuleSet, handlers?: Stmt[][]) {
    const set = "programs" in input ? input : singleModule(input);
    { const c = checkModules(set); this.calculations = c.calculations; this.setups = c.setups; this.later = c.later; }
    this.declarations = set.declarations;
    const program = set.programs.get(set.entry)!;
    this.program = program; this.scanHandlers = handlers;
    // usage over every module, deep (the compiler's usage(), ref/compile/emit.ts): guessed targets, path-written or path-probed sources
    const seen = new WeakSet<object>();
    const walk = (x: unknown): void => {
      if (!x || typeof x !== "object" || seen.has(x as object)) return; seen.add(x as object);
      if (Array.isArray(x)) { x.forEach(walk); return; }
      const o = x as Record<string, any>;
      if (o.k === "optimistic") this.optimisticTargets.add(o.target.name);
      if (o.k === "write" && !o.target.ctx) this.plainTargets.add(o.target.name);
      if ((o.k === "write" || o.k === "optimistic") && o.target.path.length) this.pathTargets.add(o.target.name);
      if (o.k === "pending" && (o.e.k === "member" || o.e.k === "index")) { let y = o.e; while (y.k === "member" || y.k === "index") y = y.o; if (y.k === "id") this.pathTargets.add(y.name); }
      for (const v of Object.values(o)) walk(v);
    };
    for (const p of set.programs.values()) walk(p);
    this.scanHandlers?.forEach(walk);
    this.root = { kind: "el", tag: "root", children: [], props: {} };
    // The renderer's `render`: one scheduled insert for the whole tree, so uncaught async at the mount holds the
    // first commit as one frame (the same as @solidjs/web's `render`; H-2 on instant 0).
    this.rootScope = new VirtualScope(null);
    this.dispose = R.render(() => {
      for (const path of runtimeOrder(set)) { if (path === set.entry) continue; const ms = new Scope(null); this.moduleScopes.set(path, ms); this.declare(set.programs.get(path)!.decls, ms); }
      const scope = new Scope(null); return this.region(program.decls, program.view, scope) as any;
    }, this.root);
  }

  body: N = { kind: "el", tag: "body", children: [], props: {} };   // RG-8: where portals render
  private Portal = makePortal(R as never, this.body as never);
  /** The page's text, then what portals show at the end of the document (RG-8). */
  frame() { const b = serialize(this.body); return b.trim() ? `${serialize(this.root)} » ${b}` : serialize(this.root); }

  // ---- flights ----
  flight(key: string): Flight {
    let f = this.flights.get(key);
    if (!f) { f = new Flight(key); this.flights.set(key, f); }
    if (this.currentEq) this.lastKey.set(this.currentEq, key);
    return f;
  }
  /** 07 §3 / R-1: each `await` that is not the equation's result becomes its own async memo, asked only while the conditions
   *  that reach it hold (E-11); the equation reads it where the `await` was (ref/src/awaits.ts). */
  hoistedByName = new WeakMap<Scope, Map<string, (() => unknown)[]>>();
  private hoistAwaits(name: string | null, e: Expr, scope: Scope, tail = true) {
    for (const h of nonTailAwaits(e, tail, this.later)) {
      const n = h.node;
      const lv = n.k === "await" && n.init ? { loadingValue: untrack(() => this.ev(n.init!, scope)) } : undefined;
      const m = createMemo(() => {
        for (const g of h.guards) { const v = this.ev(g.e, scope); if (!(g.nullish ? v == null : g.neg ? !v : !!v)) return undefined; }
        const was = this.currentEq; this.currentEq = name;
        if (n.k === "call") { const was2 = this.lifting; this.lifting = n; try { const v = this.ev(n, scope); return v instanceof Flight ? v.first : v; } finally { this.lifting = was2; this.currentEq = was; } }   // a call that answers later: its promise, as \`u = load(id)\`'s memo returns it
        try { const v = this.ev(n.e, scope); return !n.stream && v instanceof Flight ? v.first : v; } finally { this.currentEq = was; }   // a plain await: one answer
      }, lv as any);
      let map = hoistedOf.get(scope); if (!map) hoistedOf.set(scope, (map = new Map())); map.set(h.node, m);
      if (name === null) continue;
      let byName = this.hoistedByName.get(scope); if (!byName) this.hoistedByName.set(scope, (byName = new Map())); let l = byName.get(name); if (!l) byName.set(name, (l = [])); l.push(m);   // per scope: a refresh never reaches a disposed mount's
    }
  }
  /** A region: its declarations, the awaits its own view reads (07 §3), then its view. */
  region(decls: Decl[], view: Markup[], scope: Scope): unknown[] {
    const render = () => {
      scope.owner = getOwner();
      this.declare(decls, scope);
      for (const e of viewReaders(view)) this.hoistAwaits(null, e, scope, false);
      return this.fragment(view, scope);
    };
    return decls.some(d => d.k === "provide") ? createRoot(render) : render();
  }
  /** R-f-4: error class names → their values; undefined: every failure. */
  classValues(names: string[] | undefined, scope: Scope): unknown[] | undefined {
    if (!names) return undefined;
    return names.map(n => { if (n === "Error") return Error; if (n === "Panic") return PANIC; const b = scope.lookup(n); if (!b || b.k !== "const") throw new Error(`${n} is not an error class`); return b.value; });
  }
  /** `refresh x` must re-ask: the key's old promise is forgotten so the next fetch makes a new one. */
  forget(key: string) { this.flights.delete(key); }

  // ---- declarations ----
  declare(decls: Decl[], scope: Scope) {
    noteSettled(decls, scope);
    for (const d of decls) {
      if (d.k === "import" && d.typeOnly) continue;
      if (d.k === "import" && d.resolved) { const ms = this.moduleScopes.get(d.resolved); if (!ms) throw new Error(`MO-9: ${d.from} is known by its signature only: there is no body to run`); for (const { name, alias } of d.names) { const b = ms.vars.get("#" + name) ?? ms.vars.get(name); if (b) scope.vars.set(d.reexport ? "#" + alias : alias, b); } continue; }   // MO-1: the module's own bindings
      if (d.k === "eq") { const sf = unwrapServer(d.e); if (sf) this.serverNames.set(sf, d.name); }   // SF-1d
      if (d.k === "import" && isPrims(d.from)) { const prims = primsSolid({ createSignal: createSignal as any, createMemo: createMemo as any }); for (const { name, alias } of d.names) { const x = this.declarations?.get(d.declared ?? "")?.find(y => y.name === name); if (!x || x.kind !== "fn" || !x.instantiates || !prims[name]) throw new Error(`${name} from "${d.from}" is not a declared primitive of the prelude`); scope.vars.set(alias, { k: "jfn", f: prims[name], refs: x.refs ?? [], shape: x.shape ?? "value" }); } continue; }   // MO-10: Solid primitives, as a library writes them
      if (d.k === "import") for (const { name, alias } of d.names) { const v = d.from === "@solidjs/web/server-functions" ? LOCAL_WRAPPERS[name] : d.from === "./prelude" && name === "log" ? (...a: unknown[]) => { this.log.push(`log(${a.map(fmt).join(", ")})`); } : d.declaredErrors?.includes(name) ? makeErrorClass(name, ["message"], a => String(a[0] ?? name)) : d.from === "./prelude" ? BUILTINS[name] : (d.from.endsWith("/api") ? (...a: unknown[]) => { const fl = this.flight(`${name}:${a.map(fmt).join(",")}`); return process.env.ORACLE_PROMISES ? fl.first : fl; } : undefined); if (v === undefined) throw new Error(`${name} from "${d.from}" is not in the scenario prelude`); scope.vars.set(alias, { k: "const", value: v }); }
      if (d.k === "server") scope.vars.set(d.name, { k: "const", value: this.serverFn(d, scope) });
      if (d.k === "error") { const msg = d.msg; scope.vars.set(d.name, { k: "const", value: makeErrorClass(d.name, d.params, args => msg ? String(untrack(() => this.ev(msg, scope, new Map(d.params.map((p, i) => [p, args[i]] as const))))) : d.name) }); }   // R-f-1
      if (d.k === "context") scope.vars.set(d.name, { k: "ctx", ctx: createContext<Binding | undefined>(NO_PROVISION as any, d.name), dflt: d.dflt ?? null, home: scope, dv: null });   // a sentinel default: absence is ours to decide (the default, or RG-7b)
      if (d.k === "fn") scope.vars.set(d.name, { k: "fn", decl: d, home: scope });
      if (d.k === "component") scope.vars.set(d.name, { k: "comp", decl: d, home: scope });
      if (d.k === "action") scope.vars.set(d.name, { k: "action", run: this.lowerAction(d.params, d.body, scope) });
    }
    const ordered = [...valueOrder(decls), ...decls.filter(d => d.k === "effect")];
    for (const d of ordered) {
      switch (d.k) {
        case "provide": {                                               // RG-7a: setContext on the current owner; a provided source is the source
          const ctx = this.ctxNamed(d.name, scope).ctx;
          const b = d.e.k === "id" ? scope.lookup(d.e.name) : undefined;
          if (b && (b.k === "sig" || b.k === "store")) setContext(ctx, b);
          else { this.hoistAwaits(null, d.e, scope, false); const get = createMemo(() => this.ev(d.e, scope)); setContext(ctx, { k: "memo", get } as Binding); }
          break;
        }
        case "source": {
          if (d.question) {                                             // ST-5: createSignal(fn) / createOptimistic(fn) / createStore(fn, seed)
            this.hoistAwaits(d.name, d.init, scope);
            const compute = this.computeOf(d.name, d.init, scope);
            if (d.key && !this.pathTargets.has(d.name)) {
              const optimistic = this.optimisticTargets.has(d.name);
              const { get, truth, set, guess } = keyedQuestion(compute, this.loadingValue(d.init, scope) as any, optimistic, d.key, d.init.k === "rec", () => {});
              scope.vars.set(d.name, { k: "sig", get, set, setGuess: guess, truth, question: true, optimistic });
            }
            else if (this.optimisticTargets.has(d.name) && this.pathTargets.has(d.name) && this.plainTargets.has(d.name)) {   // AC-3 with plain writes too: createOptimisticStore(() => truth) over createStore(fn) — writes go to the truth, guesses to the layer
              const derive = async (draft: any) => { const r = compute(draft); const v = r instanceof Flight ? await r.first : await r; return landDraft(draft, v, d.key); };
              const seed = () => d.key && d.init.k !== "rec" ? [] : {};
              const [truth, setTruth] = (createStore as any)(derive, seed(), d.key ? { key: d.key } : undefined);
              const [view, setView] = (createOptimisticStore as any)(() => d.key ? deep(truth) : truth, seed(), d.key ? { key: d.key } : undefined);
              scope.vars.set(d.name, { k: "store", key: d.key, get: () => view, set: writeRoot(setTruth, d.key), setPath: setTruth, question: true, setGuess: setView, truth: () => truth });   // AC-4: `refresh` re-asks the truth
            }
            else if (this.optimisticTargets.has(d.name) && this.pathTargets.has(d.name)) {   // AC-3 path targets over ST-5 structured: createOptimisticStore(fn, seed) — the derive writes its draft; the setter guesses per key
              const derive = async (draft: any) => { const r = compute(draft); const v = r instanceof Flight ? await r.first : await r; return landDraft(draft, v, d.key); };
              const [store, setStore] = (createOptimisticStore as any)(derive, d.key && d.init.k !== "rec" ? [] : {}, d.key ? { key: d.key } : undefined);
              const plain = () => { throw new Unsupported("a plain write to an optimistic store"); };
              scope.vars.set(d.name, { k: "store", key: d.key, get: () => store, set: plain, setPath: plain, question: true, setGuess: setStore });
            }
            else if (this.optimisticTargets.has(d.name)) {                   // AC-3 over ST-5: the truth is a signal with a question, written plainly; the guess layer is createOptimistic over it
              const [truth, setTruth] = createSignal(compute as any, this.loadingValue(d.init, scope) as any);
              const [get, setGuess] = createOptimistic(() => truth());
              scope.vars.set(d.name, { k: "sig", get, set: setTruth as any, setGuess: setGuess as any, question: true, optimistic: true, truth });   // AC-4: `refresh` re-asks `truth`, not the guess layer
            }
            else if (d.key) {
              const derive = (draft: any) => {
                const r = compute(draft);
                if (r instanceof Flight || r instanceof Promise) return (r instanceof Flight ? r.first : r).then(v => landDraft(draft, v, d.key));
                return landDraft(draft, r, d.key);
              };
              const [store, setStore] = (createStore as any)(derive, d.init.k === "rec" ? {} : [], { key: d.key });
              scope.vars.set(d.name, { k: "store", key: d.key, get: () => store, set: writeRoot(setStore, d.key), setPath: setStore, question: true });
            }
            else if (this.isStructuredAwait(d.init, d.name)) { const [store, setStore] = (createStore as any)(async (draft: Record<string, unknown>) => { const r = compute(draft); const v = r instanceof Flight ? await r.first : await r; if (v && typeof v === "object") { for (const k of Object.keys(draft)) if (!(k in (v as object))) delete draft[k]; Object.assign(draft, v); } }, {}); /* ST-5 structured: the derive writes its draft (Solid's createStore(fn, seed) idiom) */ scope.vars.set(d.name, { k: "store", key: d.key, get: () => store, set: () => { throw new Unsupported("root write to a derived store"); }, setPath: setStore, question: true }); }
            else { const [get, set] = createSignal(compute as any, this.loadingValue(d.init, scope) as any); scope.vars.set(d.name, { k: "sig", get, set: set as any, question: true, optimistic: false }); }
          } else {
            // E-4 (2026-12-14), as the compiler's `__rt.seed`: a seed that peeks is read in a memo of its own, under the
            // component, so a value with none yet (a parent's first load) holds that memo, not the component's setup; the
            // source is made from its first answer by its first reader (or a write before it)
            const plain = (init: unknown): Binding => { let made: Binding | undefined; const bind = (b: Binding) => { made = b; };
              if (typeof init === "object" && init !== null) {                // ST-1: structured → createStore; the root slot is a signal so the whole value can be replaced
                const [store, setStore] = createStore(init as any); const [get, set] = createSignal<unknown>(store);
                const write = writeRoot(setStore, d.key);
                const w = { set: (v: unknown) => {
                  if (typeof v === "function" || (typeof v === "object" && v !== null)) { write(v); set(store); }
                  else set(v);
                }, setPath: setStore };
                if (this.optimisticTargets.has(d.name)) {                     // AC-3 over a := store: createOptimisticStore(() => truth) over createStore(v); writes go to the truth, guesses to the layer
                  const [view, setView] = (createOptimisticStore as any)(() => d.key ? deep(get()) : get(), Array.isArray(init) ? [] : {}, d.key ? { key: d.key } : undefined);
                  bind({ k: "store", key: d.key, get: () => view, ...w, question: false, setGuess: setView });
                } else bind({ k: "store", get, ...w, question: false });
              }
              else if (this.optimisticTargets.has(d.name)) {                  // AC-3 over a := signal: createOptimistic(() => truth()) over createSignal(v)
                const [truth, set] = signalOf(init); const [get, setGuess] = createOptimistic(() => truth());
                bind({ k: "sig", get, set: set as any, setGuess: setGuess as any, question: false, optimistic: true });
              }
              else { const [get, set] = signalOf(init); bind({ k: "sig", get, set: set as any, question: false, optimistic: false }); }

              return made!; };
            if (peeks(d.init)) {
              const owner = getOwner();
              const first = createMemo(() => (untrack as (f: () => unknown, label?: unknown) => unknown)(() => this.ev(d.init, scope), false));
              let real: any = null;
              const make = (v: unknown) => (real ??= runWithOwner(owner, () => plain(v)));
              const ready = () => real ?? make(first());
              scope.vars.set(d.name, { key: d.key, k: d.key || this.pathTargets.has(d.name) ? "store" : "sig", get: (() => ready().get()) as any, set: ((v: unknown) => { if (!real && typeof v !== "function") make(v); else ready().set(v); }) as any, setPath: ((...a: unknown[]) => ready().setPath(...a)) as any, setGuess: ((...a: unknown[]) => (ready().setGuess ?? ready().set)(...a)) as any, question: false, ...(this.optimisticTargets.has(d.name) ? { optimistic: true } : {}) } as any);
            } else scope.vars.set(d.name, plain(untrack(() => this.ev(d.init, scope))));
          }
          break;
        }
        case "eq": {
          if (this.foreign(d, scope)) break;
          if (d.e.k !== "draft") this.hoistAwaits(d.name, d.e, scope);
          if (d.e.k === "draft") {                                      // ST-3: createProjection((draft) => …, seed)
            const seedE = d.e.seed; if (seedE.k !== "pre" || seedE.name !== d.name || !seedE.init) throw new Unsupported("draft seed must be `pre self -> seed`");
            const seed = untrack(() => this.ev(seedE.init!, scope));
            const body = d.e.body;
            const proj = createProjection((draft: any) => { const s2 = new Scope(scope); s2.vars.set("d", { k: "const", value: draft }); this.runDraft(body, s2); }, seed as any);
            scope.vars.set(d.name, { k: "memo", get: () => proj });
            break;
          }
          if (this.optimisticTargets.has(d.name) && !d.deferred) {     // AC-3 over an equation: Solid's createOptimistic(fn) / createOptimisticStore(fn, seed) — derived, its setter only guesses
            const compute = this.computeOf(d.name, d.e, scope);
            const plain = () => { throw new Unsupported("a plain write to an equation"); };
            if (this.pathTargets.has(d.name) || d.key) {
              const derive = async (draft: any) => { const r = compute(draft); const v = r instanceof Flight ? await r.first : await r; return landDraft(draft, v, d.key); };
              const [store, setStore] = (createOptimisticStore as any)(derive, d.key && d.e.k !== "rec" ? [] : {}, d.key ? { key: d.key } : undefined);
              scope.vars.set(d.name, { k: "store", key: d.key, get: () => store, set: plain, setPath: plain, question: true, setGuess: setStore });
            } else {
              const [get, setGuess] = createOptimistic(compute as any, this.loadingValue(d.e, scope) as any);
              scope.vars.set(d.name, { k: "sig", get, set: plain as any, setGuess: setGuess as any, question: true, optimistic: true });
            }
            break;
          }
          if (d.key) {                                                  // ST-4: a keyed projection
            const compute = this.computeOf(d.name, d.e, scope);
            const src = createMemo(() => compute(undefined) as any, this.loadingValue(d.e, scope) as any);   // the answer (sync, or the tail await's) is a memo; the projection reconciles it by key (found by S-ai2-search)
            const proj = createProjection(() => src() as any, (d.e.k === "rec" ? {} : []) as any, { key: d.key } as any);
            scope.vars.set(d.name, { k: "memo", get: () => proj, truth: src } as any);   // AC-4: `refresh` re-asks the memo under the projection (S-keyed-refresh)
            break;
          }
          if (this.setups.get(d.e) === "native") {
            const get = (untrack(() => this.ev(d.e, scope)) ?? (() => undefined)) as () => unknown;
            scope.vars.set(d.name, { k: "memo", get });
            break;
          }
          if (d.perRow) {                                               // RG-2d: mapArray — a row owner per element, by identity, as <For>
            const pr = d.perRow, call = d.e as Extract<Expr, { k: "call" }>, f = this.fnOf(call, scope)!;
            const m = mapArray(() => this.ev(pr.xs, scope) as unknown[], (elem: unknown) => { const s2 = new Scope(scope); s2.vars.set(pr.elem, { k: "const", value: elem }); return this.instantiateFn(call, f, s2); });
            scope.vars.set(d.name, { k: "memo", get: createMemo(() => (m() as (() => unknown)[]).map(a => a())) });
            break;
          }
          const fnDecl = this.fnOf(d.e, scope);
          if (fnDecl && instantiates(fnDecl, this.calculations)) {   // RG-6
            const call = d.e as Extract<Expr, { k: "call" }>;
            // E-4 (2026-12-14, after review): given a value that may be pending as the component is set up, made once it
            // answers, as a JS setup call is (the compiler's `__rt.instance`)
            const fixed = fnDecl.params.at(-1)?.rest ? fnDecl.params.length - 1 : fnDecl.params.length;
            const values = call.args.filter((_, i) => !(i < fixed && fnDecl.params[i].ref));
            if (scope.parent !== null && values.some(a => !provenSettled(a, scope))) {
              const ready = this.waiting(call.args, scope, given => this.instantiateFn(call, fnDecl, scope, given), fnDecl.params.map(p => p.ref));
              scope.vars.set(d.name, { k: "memo", get: () => (ready() as () => unknown)() }); break;
            }
            scope.vars.set(d.name, { k: "memo", get: this.instantiateFn(call, fnDecl, scope) }); break;
          }
          if (d.e.k === "catch" && d.e.e.k === "await" && !d.deferred) {   // R-f-4 over a tail await: a matching rejection is the answer, where it is awaited (as the compiled `settle`)
            const c = d.e; const classes = this.classValues(c.classes, scope); const compute = this.computeOf(d.name, c.e, scope) as (p: unknown) => unknown;
            const alt = (err: unknown) => { const en = new Map<string, unknown>(); if (c.name) en.set(c.name, err); return untrack(() => this.ev(c.alt, scope, en)); };
            const get = createMemo(((prev: unknown) => { const r0 = compute(prev); const r = r0 instanceof Flight ? r0.first : r0; return r instanceof Promise ? r.then(v => v, err => { if (isA(err, classes)) return alt(err); throw err; }) : r; }) as any, this.loadingValue(c.e, scope) as any);
            scope.vars.set(d.name, { k: "memo", get });
            break;
          }
          if (d.e.k === "catch" && !d.deferred) {                      // R-f-4 over a tail await: the equation's flight is an inner memo, read through a boundary
            const c = d.e; const classes = this.classValues(c.classes, scope);
            const inner = createMemo(this.computeOf(d.name, c.e, scope) as any, this.loadingValue(c.e, scope) as any);
            const get = boundaryRead(() => inner(), err => isA(err, classes), err => { const en = new Map<string, unknown>(); if (c.name) en.set(c.name, err); return this.ev(c.alt, scope, en); });
            scope.vars.set(d.name, { k: "memo", get });
            break;
          }
          const compute = this.computeOf(d.name, d.e, scope);
          const opts = this.loadingValue(d.e, scope);
          const get = d.deferred ? createDeferred(compute as any, opts as any) : createMemo(compute as any, opts as any);
          scope.vars.set(d.name, { k: "memo", get, view: viewValue(d.e, scope) });
          break;
        }
        case "effect": {                                                // EF: createEffect(compute, apply)
          let baseline = d.changes, disposed = false;
          const inputs = d.inputs; for (const e of inputs) this.hoistAwaits(null, e, scope, false);
          const apply = (vals: unknown[]) => { const env = new Map<string, unknown>(); vals.forEach((v, i) => env.set(`$${i}`, v)); const r = this.runStmts(d.body, scope, env); return typeof r === "function" ? (r as () => void) : undefined; };
          // Solid disposes a returned cleanup on every recomputation. EF-2
          // compares the last applied inputs across lanes, so the registration
          // belongs to the region until a different value actually reaches apply.
          let last: unknown[] | null = null;
          let cleanup: (() => void) | undefined;
          function release() {
            const previous = cleanup;
            cleanup = undefined;
            // The disposing computation can still be current. Cleanup is an imperative scope.
            if (previous) runWithOwner(null, previous);
          }
          // The registration belongs to the owner, but teardown can invoke actions.
          onSettled(() => () => { disposed = true; release(); });
          createEffect(() => {
            const values = inputs.map(e => {
              const v = this.ev(e, scope);
              const read = projected.get(v as object); return read ? read() : snapshot(v) !== v ? readCopy(v) : v;
            });
            if (baseline) { last = values; baseline = false; }
            return values;
          }, {
            effect: (vals: unknown[]) => {
              if (last && untrack(() => sameInput(vals, last))) return;
              last = vals;
              release();
              if (disposed) return;
              const next = apply(vals);
              if (typeof next === "function") cleanup = next as () => void;
              if (disposed) release();
            },
            error() { last = null; },   // EF-2a: run on recovery, even for the same value
          } as any);
          break;
        }
      }
    }
  }
  /** ST-1 by usage: a question source written or probed by path is structured → createStore(fn, seed). */
  private isStructuredAwait(e: Expr, name?: string) { return name !== undefined && this.pathTargets.has(name); }
  pathTargets = new Set<string>();
  asyncError: unknown = null;
  private imperative = 0;
  /** A memo compute over an equation: `pre x` of itself is the previous value; `await e` as the whole body returns the promise. */
  private computeOf(name: string, e: Expr, scope: Scope) {
    return (prev: unknown) => {
      const s2 = new Scope(scope); s2.vars.set(`pre:${name}`, { k: "const", value: prev });
      const was = this.currentEq; this.currentEq = name;
      try {
        const body = e.k === "await" ? e.e : e;
        const v = this.ev(body, s2);
        return v;
      } finally { this.currentEq = was; }
    };
  }
  /** C-2: `pre y` of another node lowers to a companion memo `createMemo(st => ({ cur: y, prev: st?.cur }))` read at `.prev`. One per (scope, name). */
  private prevOf(name: string, scope: Scope): () => unknown {
    const key = `prev:${name}`;
    let b = scope.lookup(key);
    if (!b) {
      let def: Scope | null = scope; while (def && !def.vars.has(name)) def = def.parent;   // cache on the scope that declares `name`, not a per-compute scope
      const home = def ?? scope;
      const get = runWithOwner(home.owner ?? null, () => createMemo((st: any) => { const cur = this.ev({ k: "id", name }, home); return { cur, prev: st ? st.cur : undefined }; }))!;   // owned by the declaring scope, not by whichever computation first read it
      b = { k: "memo", get: () => (get() as { prev: unknown }).prev }; home.vars.set(key, b);
    }
    return (b as { get: () => unknown }).get;
  }
  private loadingValue(e: Expr, scope: Scope) {                     // R-7: only an unlifted await paints this memo
    let init: Expr | undefined;
    const walk = (x: Expr): void => { if (init || x.k === "fn" || hoistedOf.get(scope)?.has(x)) return; if (x.k === "await" && x.init) { init = x.init; return; } for (const v of Object.values(x as object)) { if (Array.isArray(v)) v.forEach(y => y && typeof y === "object" && "k" in y && walk(y as Expr)); else if (v && typeof v === "object" && "k" in (v as object)) walk(v as Expr); } };
    walk(e);
    return init ? { loadingValue: untrack(() => this.ev(init!, scope)) } : undefined;
  }
  /** MO-10: `x = f(…)` over a declared primitive — called once, a ref argument as an accessor, a value one untracked; and
   *  `y = x[i]` / `x.k` over its result. A `ref` part is the accessor itself; any other part is the value it is. */
  private foreign(d: Extract<Decl, { k: "eq" }>, scope: Scope): boolean {
    const e = d.e;
    const bindPart = (r: any, part: Shape): Binding => part === "ref" ? { k: "memo", get: r } : { k: "const", value: r };
    if (e.k === "call" && e.f.k === "id") {
      const b = scope.lookup(e.f.name); if (!b || b.k !== "jfn") return false;
      // E-4 (2026-12-14), as the compiler's `__rt.instance`: a value argument not proven settled as the component is set
      // up (2026-12-15, runtime-first: `provenSettled`) — the arguments are read by a memo of their own and the instance
      // made from its answer; a result with `ref` parts as one without, its parts read through the instance
      if (b.shape !== "comp" && scope.parent !== null && e.args.some((a, i) => !b.refs[i] && !provenSettled(a, scope))) {
        const ready = this.waiting(e.args, scope, given => b.f(...given), b.refs);
        const shape = b.shape;
        const parts = typeof shape === "string" ? null : "items" in shape ? shape.items.map((p, i) => [i, p] as const) : shape.fields;
        if (shape === "ref") scope.vars.set(d.name, { k: "memo", get: () => (ready() as () => unknown)() });
        else if (!parts || !parts.some(([, p]) => p === "ref")) scope.vars.set(d.name, { k: "memo", get: ready as any });
        else { const o: any = "items" in (shape as object) ? [] : {}; for (const [k, p] of parts) Object.defineProperty(o, k, { get: () => p === "ref" ? (ready() as any)[k]() : (ready() as any)[k], enumerable: true }); scope.vars.set(d.name, { k: "memo", get: () => o }); }
        return true;
      }
      const args = e.args.map((a, i) => {
        if (!b.refs[i]) return untrack(() => this.ev(a, scope));
        const ab = a.k === "id" ? scope.lookup(a.name) : undefined;
        return ab && (ab.k === "sig" || ab.k === "memo" || ab.k === "store") ? ab.get : createMemo(() => this.ev(a, scope));
      });
      const r = b.f(...args) as any; const shape = b.shape;
      const bind = typeof shape === "string" ? bindPart(r, shape) : { k: "memo" as const, get: (() => { const o: any = "items" in shape ? [] : {}; for (const [k, p] of "items" in shape ? shape.items.map((p, i) => [i, p] as const) : shape.fields) Object.defineProperty(o, k, { get: () => p === "ref" ? r[k]() : r[k], enumerable: true }); return () => o; })() };   // R-f-5, MO-10f: each part read where it is read (compile/rt.ts `lazy`)
      this.instances.set(bind, { r, shape }); scope.vars.set(d.name, bind); return true;
    }
    if ((e.k === "index" && e.i.k === "lit") || e.k === "member") {
      const ob = e.o.k === "id" ? scope.lookup(e.o.name) : undefined; const inst = ob && this.instances.get(ob); if (!inst || typeof inst.shape !== "object") return false;
      const key = e.k === "index" ? (e.i as { v: any }).v : e.p;
      const part = "items" in inst.shape ? inst.shape.items[key] : inst.shape.fields.find(f => f[0] === key)?.[1]; if (!part) return false;
      scope.vars.set(d.name, bindPart(inst.r[key], part)); return true;
    }
    return false;
  }
  private fnOf(e: Expr, scope: Scope) { if (e.k !== "call" || e.f.k !== "id") return null; const b = scope.lookup(e.f.name); return b && b.k === "fn" ? b.decl : null; }
  private fnHome(e: Expr, scope: Scope): Scope { const b = e.k === "call" && e.f.k === "id" ? scope.lookup(e.f.name) : undefined; return b && b.k === "fn" ? b.home : scope; }
  /** E-4 (the compiler's `__rt.instance`): a setup call whose value arguments may be pending as the component is set up.
   *  Its own owner, made here; its arguments evaluated once, as written, by a memo that tracks what they read until it
   *  answers (compile/setup-first.ts) — and the instance made from their answer, as the component is set up if they are
   *  there, else by its first reader. */
  private waiting(args: Expr[], scope: Scope, make: (given: unknown[]) => unknown, refs: boolean[]): () => unknown {
    const owner = createOwner();
    const first = setup.first(() => args.map((a, i) => {
      if (!refs[i]) return this.ev(a, scope);
      const b = a.k === "id" ? scope.lookup(a.name) : undefined;
      return b && (b.k === "sig" || b.k === "memo" || b.k === "store") ? b.get : createMemo(() => this.ev(a, scope));
    }));
    let made = false, real: unknown;
    const ready = () => { if (!made) { const a = first() as unknown[]; real = runWithOwner(owner, () => untrack(() => make(a))); made = true; } return real; };
    createRenderEffect(() => { ready(); }, () => {});
    return ready;
  }
  private instantiateFn(call: Extract<Expr, { k: "call" }>, f: Extract<Decl, { k: "fn" }>, scope: Scope, given?: unknown[]) {
    const s2 = new Scope(this.fnHome(call, scope));                   // names from the declaration; arguments from the call
    f.params.forEach((p, i) => {
      const arg = call.args[i];
      if (p.rest) s2.vars.set(p.name, { k: "const", value: untrack(() => this.ev({ k: "arr", items: call.args.slice(i) }, scope)) });
      else if (p.ref && given?.[i]) s2.vars.set(p.name, { k: "memo", get: given[i] as () => unknown });
      else if (p.ref) { const b = arg?.k === "id" ? scope.lookup(arg.name) : undefined; if (b && (b.k === "sig" || b.k === "memo" || b.k === "store")) s2.vars.set(p.name, b); else s2.vars.set(p.name, { k: "memo", get: createMemo(() => arg ? this.ev(arg, scope) : undefined) }); }
      else s2.vars.set(p.name, { k: "const", value: given ? given[i] : arg ? untrack(() => this.ev(arg, scope)) : undefined });
    });
    this.declare(f.decls, s2);
    const fields = factoryFields(f.tail);
    if (fields) {
      const record = {};
      const computed = new Map(f.tail.k === "rec" ? f.tail.fields.flatMap(x => "computed" in x && x.computed ? [[x.key, x.computed] as const] : []) : []);
      for (const [key, expr] of fields) {
        const b = expr.k === "id" ? s2.lookup(expr.name) : undefined;
        const get = b && (b.k === "memo" || b.k === "sig" || b.k === "store") ? b.get : createMemo(() => this.ev(expr, s2));
        Object.defineProperty(record, computed.has(key) ? untrack(() => this.ev(computed.get(key)!, s2)) as PropertyKey : key, { enumerable: true, get });   // E-13: a computed key, read once
      }
      return () => record;
    }
    const tb = f.tail.k === "id" ? s2.lookup(f.tail.name) : undefined;
    if (tb && (tb.k === "memo" || tb.k === "sig")) return tb.get;
    return createMemo(() => this.ev(f.tail, s2));
  }

  // ---- expressions (reactive scope: tracked by whatever computation is running) ----
  ev(e: Expr, scope: Scope, env?: Map<string, unknown>): unknown {
    switch (e.k) {
      case "lit": { if (e.v === null || typeof e.v !== "object") return e.v; const s = (e.v as { regex: string }).regex, end = s.lastIndexOf("/"); return new RegExp(s.slice(1, end), s.slice(end + 1)); }
      case "id": {
        if (env?.has(e.name)) return localValue(env.get(e.name));
        const b = scope.lookup(e.name);
        if (!b) { if (e.name in BUILTINS) return BUILTINS[e.name]; throw new Error(`unbound ${e.name}`); }
        switch (b.k) {
          case "const": return b.value;
          case "sig": case "memo": case "store": {
            if (!this.imperative) return b.get();
            try { return b.get(); } catch (e) { if (e instanceof NotReadyError) return PENDING_MARK; throw e; }   // H-10: an apply block or handler reads σ; R-f-7: a snapshot of an error throws it
          }
          case "fn": { const f = b.decl, home = b.home; return calculation(f, (e, en) => this.ev(e, home, en)); }
          case "action": return b.run;
          case "comp": throw new Error("component applied outside a view");
        }
      }
      case "member": { const o = this.ev(e.o, scope, env) as any; noFlight(o); return o == null ? undefined : o[e.p]; }
      case "index": { const o = this.ev(e.o, scope, env) as any; const i = this.ev(e.i, scope, env) as any; return o == null ? undefined : o[i]; }
      case "tpl": return e.parts.map(p => typeof p === "string" ? p : fmt(this.ev(p, scope, env))).join("");
      case "pre": {
        const own = scope.lookup(`pre:${e.name}`);
        if (own && own.k === "const") { if (own.value === undefined && e.init) return this.ev(e.init, scope, env); return own.value; }   // the equation's own previous value: the memo's `prev`
        const v = this.prevOf(e.name, scope)();                        // C-2 for another node: a companion memo carrying (current, previous)
        if (v === undefined && e.init) return this.ev(e.init, scope, env);
        return v;
      }
      case "peek": return setup.peek(() => this.ev(e.e, scope, env));   // E-4: untracked, except as a waiting setup call's arguments memo reads (setup-first.ts)
      case "await": {
        for (let s: Scope | null = scope; s; s = s.parent) { const h = hoistedOf.get(s)?.get(e); if (h) return h(); }   // a hoisted `await`: its own node, read here
        const v = this.ev(e.e, scope, env); return !e.stream && v instanceof Flight ? v.first : v;   // in tail position the memo returns the flight (R-1): a stream for `await*`, else its one answer
      }   // in tail position the memo returns the flight (R-1); elsewhere the operand checks below refuse it
      case "latest": { const was = this.imperative; this.imperative = 0; try { return latest(() => { const v = this.ev(e.e, scope, env); const read = projected.get(v as object); return read ? read() : snapshot(v) !== v ? readCopy(v) : v; }); } finally { this.imperative = was; } }   // R-12: `latest` of a value that never had one throws, in a handler as anywhere (Solid S-28)
      case "pending": return isPending(() => { const v = this.ev(e.e, scope, env); if (v !== null && typeof v === "object") Reflect.ownKeys(v); return v; });   // Solid D-23: the probe judges reads, so a structured value is read whole
      case "if": return this.ev(e.c, scope, env) ? this.ev(e.t, scope, env) : this.ev(e.f, scope, env);
      case "throw": throw this.ev(e.e, scope, env);                    // R-f-3
      case "serverfn": { let f = this.serverFns.get(e); if (!f) this.serverFns.set(e, (f = this.serverFn({ name: this.serverNames.get(e) ?? "server fn", params: e.params, body: e.body }, scope))); return f; }   // SF-1d
      case "catch": {                                                  // R-f-4: a matching failure becomes a value
        const classes = this.classValues(e.classes, scope);
        const match = (err: unknown) => isA(err, classes);
        const alt = (err: unknown) => { const en = new Map(env); if (e.name) en.set(e.name, err); return this.ev(e.alt, scope, en); };
        if (this.imperative) { try {
          const v = this.ev(e.e, scope, env);
          return v instanceof Promise ? v.then(x => x, err => { if (!match(err)) throw err; return alt(err); }) : v;   // a `fn` an action calls answers later
        } catch (err) { if (err instanceof NotReadyError || !match(err)) throw err; return alt(err); } }
        if (e.e.k === "await") {
          const aw = e.e; let hoisted = false; for (let s: Scope | null = scope; s && !hoisted; s = s.parent) hoisted = !!hoistedOf.get(s)?.get(aw);
          if (hoisted && setup.reading()) return boundaryRead(() => this.ev(aw, scope, env), match, alt)();   // 07 §3: a hoisted `await` (a view read's) is its own memo; its failure is read through a boundary, as the compiled `catchRead` — a try around the read would leave the failed memo to halt the owner (S-infer-13 "current failure")
          const recover = (err: unknown) => {
            if (err instanceof NotReadyError || !match(err)) throw err;
            return untrack(() => alt(err));
          };
          try {
            const value = this.ev(e.e, scope, env);
            return value instanceof Promise ? value.then(v => v, recover) : value;
          } catch (err) { return recover(err); }
        }
        return boundaryRead(() => { const v = this.ev(e.e, scope, env); noFlight(v); return v; }, match, alt)();   // Solid: an error read inside try still reaches the boundary — a catch is a boundary around the read
      }
      case "un": { const v = this.ev(e.e, scope, env) as any; noFlight(v); return e.op === "typeof" ? typeof v : e.op === "!" ? !v : -v; }
      case "bin": {
        const l = this.ev(e.l, scope, env) as any; noFlight(l);
        if (e.op === "&&") return l ? this.ev(e.r, scope, env) : l;
        if (e.op === "||") return l ? l : this.ev(e.r, scope, env);
        if (e.op === "??") return l != null ? l : this.ev(e.r, scope, env);
        const r = this.ev(e.r, scope, env); noFlight(r);
        if ((e.op === "==" || e.op === "!=") && (nothing(e.l) || nothing(e.r))) return (l == r) === (e.op === "==");   // 02 E-6a
        return BIN[e.op](l, r);
      }
      case "arr": { const out: unknown[] = []; for (const i of e.items) { if (i.k === "spread") out.push(...(this.ev(i.e, scope, env) as unknown[])); else out.push(this.ev(i, scope, env)); } return out; }
      case "rec": { const o: Record<PropertyKey, unknown> = {}; for (const f of e.fields) { if ("spread" in f) Object.assign(o, this.ev(f.spread, scope, env)); else o[f.computed ? this.ev(f.computed, scope, env) as PropertyKey : f.key] = this.ev(f.v, scope, env); } return o; }   // E-13: a computed key
      case "fn":
        if (!e.stmts && e.body.k === "call") {
          const body = e.body, fn = this.fnOf(body, scope);
          if (fn && instantiates(fn, this.calculations)) return (...args: unknown[]) => {
            const inner = new Scope(scope);
            for (const [name, value] of env ?? []) inner.vars.set(name, { k: "const", value });
            e.params.forEach((name, i) => inner.vars.set(name, { k: "const", value: e.rest && i === e.params.length - 1 ? args.slice(i) : args[i] }));
            return this.instantiateFn(body, fn, inner);
          };
        }
        if (e.stmts && inferredAction(e.stmts)) return this.lowerAction(e.params, e.stmts, scope, env);   // AC-1b
        return (...args: unknown[]) => { const en = new Map(env); e.params.forEach((p, i) => en.set(p, e.rest && i === e.params.length - 1 ? args.slice(i) : args[i])); for (const p of this.fnKeeps.get(e) ?? []) en.set(p, untrack(() => keep(en.get(p)))); return e.stmts ? this.runStmts(e.stmts, scope, en) : this.ev(e.body, scope, en); };
      case "stylemap": return classMap(e.css);                      // 07 CSS-5
      case "call": {
        if (this.later.has(e)) { if (this.lifting === e) this.lifting = null; else for (let s: Scope | null = scope; s; s = s.parent) { const h = hoistedOf.get(s)?.get(e); if (h) return h(); } }   // 07 §3: a lifted call that answers later, read here
        let f: any, self: any;
        if (e.f.k === "id" && e.f.name === "until" && !env?.has("until") && !scope.lookup("until")) { const p = e.args[0]; if (p?.k !== "fn") throw new Error("UNTIL_PREDICATE"); return until(() => this.ev(p.body, scope, env)); }   // AC-6: Solid's until
        if (e.f.k === "id" && (e.f.name === "onSettled" || e.f.name === "onFlush") && !env?.has(e.f.name) && !scope.lookup(e.f.name)) { const cb = this.ev(e.args[0], scope, env) as () => unknown; return e.f.name === "onSettled" ? onSettled(() => { const r = cb(); return typeof r === "function" ? r as () => void : undefined; }) : onFlush(cb as () => void); }   // EF-7, EF-8: Solid's own; EF-7's value is ignored, a function is still a cleanup
        if (e.f.k === "member" || e.f.k === "index") {
          self = this.ev(e.f.o, scope, env);
          if (self == null && e.f.opt) return undefined;
          f = self == null ? undefined : self[e.f.k === "member" ? e.f.p : this.ev(e.f.i, scope, env) as PropertyKey];
        } else f = this.ev(e.f, scope, env);
        if (e.opt && f == null) return undefined;
        const args = this.ev({ k: "arr", items: e.args }, scope, env) as unknown[];
        if (f === BUILTINS.fetch) { const fl = this.flight(String(args[0])); return process.env.ORACLE_PROMISES ? fl.first : fl; }
        if (typeof f !== "function") throw new Error("call of non-function");
        return f.apply(self, args);
      }
      case "draft": throw new Unsupported("draft outside an equation");
      case "use": { const b = this.provision(e.name, scope); return b.k === "const" ? b.value : (b as { get: () => unknown }).get(); }
      case "spread": throw new Error("spread outside an array or argument list");
      case "omit": return omit(this.ev(e.e, scope, env) as Record<string, unknown>, ...e.keys);
    }
  }

  // ---- imperative scope ----
  runStmts(stmts: Stmt[], scope: Scope, env: Map<string, unknown>): unknown {
    env.set("log", (...a: unknown[]) => { this.log.push(`log(${a.map(fmt).join(", ")})`); });
    this.keepFor(stmts, env, scope);
    this.imperative++; try { let r: unknown; for (const s of stmts) { r = this.stmt(s, scope, env); if (r instanceof Returned) return r.value; } return r; } finally { this.imperative--; }
  }
  /** SC-2d: what each run keeps (src/kept.ts), copied where it is taken (compile/keep.ts). */
  private fnKeeps = new WeakMap<Expr, Set<string>>(); private keeps = new Set<Stmt>(); private bodies = new WeakMap<Stmt[], Map<string, Set<string>>>();
  private keepFor(stmts: Stmt[], env: Map<string, unknown>, scope: Scope) {
    const names = [...env.keys()], key = names.join(","), of = this.bodies.get(stmts) ?? new Map<string, Set<string>>(); this.bodies.set(stmts, of);
    let ps = of.get(key); if (!ps) { const k = kept(stmts, names, n => !!scope.lookup(n)); k.sites.forEach(s => this.keeps.add(s)); k.fns.forEach((ps, f) => this.fnKeeps.set(f, ps)); of.set(key, ps = k.params); }
    for (const p of ps) env.set(p, untrack(() => keep(env.get(p))));
  }
  private held(s: Stmt, v: unknown) { return this.keeps.has(s) ? keep(v) : v; }
  private stmt(s: Stmt, scope: Scope, env: Map<string, unknown>): unknown {
    switch (s.k) {
      case "let": env.set(s.name, untrack(() => this.held(s, this.ev(first(s.e), scope, env)))); return;
      case "expr": if (s.to !== undefined) { env.set(s.to, untrack(() => this.held(s, this.ev(s.e, scope, env)))); return; }   // 07 §5a
        return untrack(() => this.ev(s.e, scope, env));
      case "return": return new Returned(s.e ? untrack(() => this.ev(s.e!, scope, env)) : undefined);
      case "sif": { for (const st of untrack(() => this.ev(s.c, scope, env)) ? s.t : s.f) { const r = this.stmt(st, scope, env); if (r instanceof Returned) return r; } return undefined; }
      case "for": { for (const x of [...(untrack(() => this.held(s, this.ev(s.e, scope, env))) as Iterable<unknown>)]) { const own = new Turn(env, s, x); for (const st of s.body) { const r = this.stmt(st, scope, own); if (r instanceof Returned) return r; } } return undefined; }   // 07 §5
      case "try": {
        const runBlock = (ss: Stmt[]) => { for (const st of ss) { const r = this.stmt(st, scope, env); if (r instanceof Returned) return r; } return undefined; };
        try { const r = runBlock(s.body); if (r) return r; } catch (e) { if (!s.handler || !isA(e, this.classValues(s.catchClasses, scope))) throw e; if (s.catchName) env.set(s.catchName, e); const r = runBlock(s.handler); if (r) return r; } finally { if (s.fin) { const r = runBlock(s.fin); if (r) return r; } }
        return undefined;
      }
      case "throw": throw untrack(() => this.ev(s.e, scope, env));
      case "action": this.lowerAction([], s.body, scope, env)(); return;
      case "refresh": { const b = scope.lookup(s.name); if (!b || !("get" in b)) throw new Error("INVALID_REFRESH_TARGET"); const key = this.lastKey.get(s.name); if (key) this.forget(key); const d = Scope.all.find(x => x.vars.get(s.name) === b); for (const h of (d && this.hoistedByName.get(d)?.get(s.name)) ?? []) refresh(h as any); refresh((b.k === "store" ? (b.truth ?? b.get)() : ((b.k === "sig" || b.k === "memo") && (b as any).truth) || b.get) as any); return; }
      case "affects": { const b = scope.lookup(s.name); if (!b || !("get" in b)) throw new Error("INVALID_AFFECTS_TARGET"); affects((b.k === "store" ? b.get() : projected.get(b.get) ?? b.get) as any); return; }   // a store binding's get wraps the store: Solid takes the store (#50)
      case "optimistic": case "write": {
        const b = s.target.ctx ? this.provision(s.target.name, scope) : scope.lookup(s.target.name);
        const v = untrack(() => this.ev(s.e, scope, env));          // W-6: a function value is Solid's updater form — the setters take it as is
        if (!b) throw new Error(`unbound ${s.target.name}`);
        if (b.k === "sig") { if (s.target.path.length) throw new Unsupported("path write to a signal"); (s.k === "optimistic" ? (b.setGuess ?? b.set) : b.set)(v); return; }
        if (b.k === "store") {
          const path = s.target.path.map(p => typeof p === "string" ? p : String(untrack(() => this.ev(p, scope, env))));
          // W-6 applies the updater to the previous field for both writes and guesses.
          const update = (previous: unknown) => typeof v === "function" ? v(previous) : v;
          const write = (draft: any) => {
            if (!path.length) return replacement(draft, update(draft), b.key);
            let parent = draft;
            for (const key of path.slice(0, -1)) parent = parent[key];
            const last = path[path.length - 1];
            parent[last] = update(parent[last]);
          };
          if (s.k === "optimistic") {
            if (!b.setGuess) throw new Error(`a guess on ${s.target.name}, which the oracle did not mark as guessed`);
            b.setGuess(write);
          } else if (path.length) b.setPath(write);
          else b.set(v);
          return;
        }
        throw new Error(`W-1: write to non-source ${s.target.name}`);
      }
    }
  }
  private runDraft(stmts: Stmt[], scope: Scope) {
    const env = new Map<string, unknown>();
    for (const s of stmts) {
      if (s.k === "let") env.set(s.name, this.ev(first(s.e), scope, env));
      else if (s.k === "expr") { const v = this.ev(s.e, scope, env); if (s.to !== undefined) env.set(s.to, v); }
      else if (s.k === "write") {
        const d = (scope.lookup("d") as Extract<Binding, { k: "const" }>).value as any;
        const path = s.target.path.map(p => typeof p === "string" ? p : String(this.ev(p, scope, env)));
        let o = d; for (const k of path.slice(0, -1)) { if (o[k] == null) o[k] = {}; o = o[k]; } o[path[path.length - 1]] = this.ev(s.e, scope, env);
      } else throw new Unsupported(`${s.k} in draft`);
    }
  }
  /** AC-1: an action body is a generator; a statement-level `await` is a hold-safe `yield` of the flight. */
  private lowerAction(params: string[], body: Stmt[], scope: Scope, outer?: Map<string, unknown>) {
    const self = this;
    const run = action(function* (...args: unknown[]) {
      const env = new Map(outer); params.forEach((p, i) => env.set(p, args[i])); self.keepFor(body, env, scope);
      env.set("log", (...a: unknown[]) => { self.log.push(`log(${a.map(fmt).join(", ")})`); });
      const r = yield* self.block(body, scope, env); return r ? r.value : undefined;
    });
    return (...args: unknown[]) => { const p = run(...args); p.catch(e => { self.asyncError = e; }); return p; };
  }
  /** 12 SF-7b: a server function as the client sees it — a call is a flight. The body runs in place (its generator driven by
   *  promises, not by an action: it is no change of the client's), behind a wire that copies arguments and result (SF-6a) and
   *  lets only declared failures through (SF-6b). Asked in reactive scope, one flight per arguments; in imperative scope, a new request each call. */
  private serverSeq = 0;
  private serverFns = new WeakMap<Expr, unknown>(); private serverNames = new WeakMap<Expr, string>();
  private serverFn(d: { name: string; params: string[]; body: Stmt[] }, scope: Scope) {
    return (...args: unknown[]) => {
      const key = `${d.name}:${args.map(fmt).join(",")}`; const out = (fl: Flight) => process.env.ORACLE_PROMISES ? fl.first : fl;
      const question = setup.reading();                                       // SF-2: asked in reactive scope — a question, one flight per arguments
      if (question && this.flights.has(key)) return out(this.flights.get(key)!);
      const fl = question ? this.flight(key) : new Flight(`${key}#${this.serverSeq++}`);
      const fail = (msg: string): never => { throw new Error(`WIRE_VALUE: ${d.name}: ${msg}`); };
      const env = new Map<string, unknown>(d.params.map((p, i) => [p, wireCopy(args[i], `argument ${p}`, fail)]));
      env.set("log", (...a: unknown[]) => { this.log.push(`log(${a.map(fmt).join(", ")})`); });
      const g = this.block(d.body, scope, env);
      const step = (input: unknown, thrown: boolean) => {
        const was = this.currentEq; this.currentEq = null;                    // the body's own flights are not the asking equation's
        let r: IteratorResult<unknown, Returned | undefined>;
        try { r = untrack(() => thrown ? g.throw(input) : g.next(input)); } catch (e) { fl.reject(wireFailure(e)); return; } finally { this.currentEq = was; }
        if (r.done) { try { fl.resolve(wireCopy(r.value?.value, "its result", fail)); } catch (e) { fl.reject(e); } return; }
        Promise.resolve(r.value).then(v => step(v, false), e => step(e, true));
      };
      step(undefined, false);
      return out(fl);
    };
  }
  /** AC-1/AC-7: a statement-level `await` is a hold-safe `yield`; `try`/`catch`/`finally`/`throw` are JavaScript's, around the yields. */
  private *block(stmts: Stmt[], scope: Scope, env: Map<string, unknown>): Generator<unknown, Returned | undefined, unknown> {
      const self = this; const block = (ss: Stmt[], en: Map<string, unknown>) => self.block(ss, scope, en);
      for (const s of stmts) {
        const top = s.k === "let" || s.k === "expr" ? s.e : null;
        const caught = top?.k === "catch" && top.e.k === "await" ? top : null;
        const awaited = top?.k === "await" ? top : caught ? caught.e as Extract<Expr, { k: "await" }> : null;
        if (awaited) {                                                  // AC-1 / R-f-4: with its catch, a try around the yield
          let r: unknown;
          try { const v = untrack(() => self.ev(awaited.e, scope, env)); r = v instanceof Flight ? yield v.first : v instanceof Promise ? yield v : v; }
          catch (e) { if (!caught || e instanceof NotReadyError || !isA(e, self.classValues(caught.classes, scope))) throw e; const en = new Map(env); if (caught.name) en.set(caught.name, e); self.imperative++; try { r = untrack(() => self.ev(caught.alt, scope, en)); } finally { self.imperative--; } }
          const to = s.k === "let" ? s.name : s.k === "expr" ? s.to : undefined;
          if (to !== undefined) env.set(to, untrack(() => self.held(s, r)));
          continue;
        }
        if (s.k === "sif") { const r = yield* block(untrack(() => self.ev(s.c, scope, env)) ? s.t : s.f, env); if (r) return r; continue; }
        if (s.k === "for") { let out: unknown; for (const x of [...(untrack(() => self.held(s, self.ev(s.e, scope, env))) as Iterable<unknown>)]) { out = yield* block(s.body, new Turn(env, s, x)); if (out) break; } if (out) return out; continue; }   // 07 §5
        if (s.k === "try") {
          try { const r = yield* block(s.body, env); if (r) return r; }
          catch (e) { if (!s.handler || !isA(e, self.classValues(s.catchClasses, scope))) throw e; if (s.catchName) env.set(s.catchName, e); const r = yield* block(s.handler, env); if (r) return r; }   // R-f-6: a typed catch rethrows other classes
          finally { if (s.fin) { const r = yield* block(s.fin, env); if (r) return r; } }
          continue;
        }
        if (s.k === "throw") throw untrack(() => self.ev(s.e, scope, env));
        let r: unknown; self.imperative++; try { r = self.stmt(s, scope, env); } finally { self.imperative--; }
        if (r instanceof Returned) return r;
      }
      return undefined;
  }

  // ---- views ----
  /** A view's items, as Solid's compiled JSX shapes them: in a fragment a reader is a memo; an element's children are its
   *  holes, each inserted at its own marker (`inEl`), so each reader is its own render effect. */
  fragment(m: Markup[], scope: Scope, inEl = false): unknown[] { const items = m.map(x => this.node(x, scope, inEl)); return inEl ? items : items.map(x => (x as { $read?: boolean })?.$read ? R.memo(x as () => unknown) : x); }
  private node(m: Markup, scope: Scope, inEl = false): unknown {
    const self = this;
    switch (m.k) {
      case "text": return R.createTextNode(m.s);
      case "style": return "";                                                            // CSS-4: removed from the view
      case "read": { const view = viewValue(m.e, scope); const g = () => { const v = this.ev(m.e, scope); return view || isView(v) ? v : fmt(v); }; (g as { $read?: boolean }).$read = true; return g; }   // a view value (children) is inserted as structure
      case "el": {
        if (m.tag === "") return this.fragment(m.children, scope, inEl);     // `<>…</>`
        if (/^[A-Z]/.test(m.tag)) {
          const b = scope.lookup(m.tag); if (!b || b.k !== "comp") throw new Error(`unknown component ${m.tag}`);
          const comp = b.decl, home = b.home;
          const parts: unknown[] = []; let run: Record<string, unknown> | null = null;    // 07 §4: a spread is a function source of Solid's merge, between runs of named props
          for (const a of m.attrs) {
            if (a.name === "...") { run = null; parts.push(() => this.ev(a.e, scope)); continue; }
            if (!run) { run = {}; parts.push(run); }
            Object.defineProperty(run, a.name, { enumerable: true, get: () => this.ev(a.e, scope) });
          }
          for (const view of m.children) if (view.k === "mview") {
            parts.push({ [view.prop ?? "children"]: (...args: unknown[]) => {
              const inner = new Scope(scope);
              view.params.forEach((p, i) => inner.vars.set(p, { k: "const", value: args[i] }));
              return this.region(view.decls, view.body, inner);
            } });
          }
          const children = m.children.filter(c => c.k !== "mview");
          if (children.length) {
            const kids = {}; Object.defineProperty(kids, "children", { enumerable: true, get: () => this.fragment(children, scope) }); parts.push(kids);
          }
          const props = !parts.length ? {} : parts.length === 1 && typeof parts[0] !== "function" ? parts[0] : (merge as (...xs: unknown[]) => Record<string, unknown>)(...parts);
          return R.createComponent((p: any) => { const s2 = new Scope(home); s2.vars.set(comp.props, { k: "const", value: p, props: true }); return this.region(comp.decls, comp.view, s2); }, props);
        }
        const el = R.createElement(m.tag);
        for (const a of m.attrs) { if (a.name === "...") { R.effect(() => this.ev(a.e, scope), (v: any) => { for (const k of v && typeof v === "object" ? Object.keys(v) : []) R.setProp(el, k, v[k]); }); continue; } if (/^on[A-Z:]/.test(a.name)) { const h = untrack(() => { this.imperative++; try { return this.ev(a.e, scope); } finally { this.imperative--; } }); R.setProp(el, a.name, h); } else R.effect(() => this.ev(a.e, scope), v => { R.setProp(el, a.name, v); }); }   // 07 §5: a handler is an imperative closure
        for (const item of (untrack(() => this.fragment(m.children, scope, true)) as unknown[]).flat(Infinity)) { const marker = R.createTextNode(""); R.insertNode(el, marker); R.insert(el, item as never, marker); }
        return el;
      }
      case "mif": {
        const narrowed = m.c.k === "id" ? m.c.name : null, test = narrows(m.c);
        if (test?.nothing) {                                                                  // RG-1c: a test against nothing narrows the branch where the name is something
          const [some, someDecls, none, noneDecls] = test.then ? [m.t, m.tDecls, m.f, m.fDecls] : [m.f, m.fDecls, m.t, m.tDecls];
          const x: Expr = { k: "id", name: test.name }, v = test.nothing[1], strict = test.nothing[0] === "!==";
          return R.createComponent(shown(keep) as any, {
            get when() { return self.ev(x, scope); },
            is: (y: unknown) => strict ? y !== v : y != v,
            get fallback() { return self.region(noneDecls, none, new Scope(scope)); },
            children: (item: () => unknown) => { const s2 = new Scope(scope); s2.vars.set(test.name, { k: "memo", get: item }); return self.region(someDecls, some, s2); },
          });
        }
        return R.createComponent(Show as any, {
          get when() { return self.ev(m.c, scope); },
          get fallback() { const s2 = new Scope(scope); return self.region(m.fDecls, m.f, s2); },
          children: (item: () => unknown) => { const s2 = new Scope(scope); if (narrowed) s2.vars.set(narrowed, { k: "memo", get: item }); return self.region(m.tDecls, m.t, s2); },
        });
      }
      case "mfor": {
        const key = componentKeyOf(m);                                                          // RG-2e
        return R.createComponent(For as any, {
          get each() { return key ? [componentKey(self.ev(key.e, scope), key.tag)] : self.ev(m.xs, scope); },
          children: (item: unknown) => { const s2 = new Scope(scope); s2.vars.set(m.name, { k: "const", value: item }); return self.region(m.decls, m.body, s2); },
        });
      }
      case "portal": {
        const self2 = this; if (m.to) void untrack(() => this.ev(m.to!, scope));
        return R.createComponent(this.Portal as any, { get children() { const s2 = new Scope(scope); return self2.region(m.decls, m.body, s2); } });
      }
      case "loading": {
        const props: Record<string, unknown> = {
          get fallback() { return self.fragment(m.fallback, scope); },
          get children() { const s2 = new Scope(scope); return self.region(m.decls, m.body, s2); },
        };
        if (m.on) Object.defineProperty(props, "on", { enumerable: true, get: () => this.ev(m.on!, scope) });
        return R.createComponent(Loading as any, props);
      }
      case "errored": {
        const classes = this.classValues(m.classes, scope);
        const view = (err: () => unknown) => { const s2 = new Scope(scope); if (m.errName) s2.vars.set(m.errName, { k: "memo", get: err }); return self.fragment(m.fallback, s2); };
        const out = R.createComponent(Errored as any, {
          fallback: (err: () => unknown) => {
            if (!classes) return view(err);
            const owner = getOwner(); const ok = createMemo(() => isA(err(), classes)); let shown: unknown = null;
            return new Fallback(() => ok() ? (shown ??= runWithOwner(owner, () => view(err))) : new Forward(err()));
          },
          get children() { const s2 = new Scope(scope); return self.region(m.decls, m.body, s2); },
        });
        if (!classes) return out;
        return createMemo(() => unwrapFallback(typeof out === "function" ? (out as () => unknown)() : out));   // R-f-4: another class passes to the boundary above (a rethrow from the fallback itself did not recover until solidjs/solid#4277 — ref/oracle/repros/dv7-rethrow.mjs)
      }
    }
  }
}

const BIN: Record<string, (a: any, b: any) => unknown> = {
  "+": (a, b) => a + b, "-": (a, b) => a - b, "*": (a, b) => a * b, "/": (a, b) => a / b, "%": (a, b) => a % b,
  "===": (a, b) => a === b || snapshot(a) === snapshot(b), "!==": (a, b) => a !== b && snapshot(a) !== snapshot(b),
  "==": (a, b) => a === b || snapshot(a) === snapshot(b), "!=": (a, b) => a !== b && snapshot(a) !== snapshot(b),   // A changed row can produce a fresh snapshot on each read.
  "<": (a, b) => a < b, ">": (a, b) => a > b, "<=": (a, b) => a <= b, ">=": (a, b) => a >= b,
};
const BUILTINS: Record<string, unknown> = {
  ...scalars,
  len: (x: unknown) => (Array.isArray(x) || typeof x === "string") ? x.length : (typeof x === "object" && x) ? Object.keys(x).length : 0,
  str: (x: unknown) => fmt(x),
  map: (xs: unknown[], f: (x: unknown, i: number) => unknown) => xs.map(f),
  filter: (xs: unknown[], f: (x: unknown) => unknown) => xs.filter(f),
  sum: (xs: number[]) => xs.reduce((a, b) => a + b, 0),
  fail: (msg: string) => { throw Object.assign(new Error(msg), { panic: true }); },   // R-f-3: a JS throw — a panic, not in the failure row
  every: (xs: unknown[], f: (x: unknown) => unknown) => xs.every(f),
  fetch: (key: string) => key,
  [PROMISE_ALL]: (xs: unknown[]) => Promise.all(xs.map(x => x instanceof Flight ? x.first : x)),
};
export { flush, NotReadyError, resetErrorHalt };
export function resetScopes() { Scope.all = []; }

/** ST-1: a function is a value here too — Solid's createSignal(f) is a signal computed by f, so it is given one. */
function signalOf(init: unknown) { return typeof init === "function" ? createSignal(() => init) : createSignal(init); }
