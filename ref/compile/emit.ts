// The code generator: a checked Program → an ES module per .rx module: the reactive lowering as __rt calls, the views as
// JSX, which Solid's own compiler then lowers for the target (compile/jsx.ts).
// Lexical scopes become JS scopes: every region is a JS function, every declaration a `const`. Names are mangled
// (`v$x` the value or accessor, `w$x` a source's writer, `p$x` a companion `pre` memo). The decisions are the
// oracle's (ref/oracle/lower.ts); this file only makes them at compile time.
import { BUILTINS, SCALAR_BUILTINS } from "../src/prelude.ts";
import { appliedBy, instantiates, factoryFields, viewValue, componentKeyOf, literal, narrows, nothing, type Decl, type Expr, type Markup, type Program, type Stmt } from "../src/ast.ts";
type ImportDecl = Extract<Decl, { k: "import" }>;
import { runtimeOrder, singleModule, type ModuleSet } from "../src/modules.ts";
import { heldAnswers, innerCatches, nonTailAwaits, PROMISE_ALL, viewReaders } from "../src/awaits.ts";
import { first } from "../src/locals.ts";
import { valueOrder } from "../src/order.ts";
import { inferredAction, scalarType } from "../src/infer.ts";
import { flat, kept } from "../src/kept.ts";
import { constant, firstRefused, freeNames, freeNamesDecls, freeNamesStmts } from "../src/names.ts";
import { abiCheck } from "./abi.ts";
import { transform } from "@solidjs/compiler";
import { checkModules, unwrapServer, litKey, argCalls, keyedPath, promisePayload } from "../src/check.ts";
import { isPrims } from "../src/prims.ts";
import { type Shape, type JsDecl } from "../src/parse.ts";
import { peeks } from "../src/ast.ts";
import { noteSettled, provenSettled } from "../src/pends.ts";

/** RG-6d: a member path from a name (`a.b?.c`), which reads and computes nothing else. */
const isPath = (e: Expr): boolean => e.k === "id" || (e.k === "member" && isPath(e.o));

export class CompileError extends Error { name = "CompileError"; }
type FnDecl = Extract<Decl, { k: "fn" }>;
type Kind = "acc" | "src" | "val" | "fn" | "ifn" | "jfn" | "act" | "comp";
/** AC-4: a JS function that only reads and answers later, by its declaration; without one, where its answer is awaited. */
const asksOf = (d: Extract<Decl, { k: "import" }>, x: JsDecl | undefined): Pick<Bind, "asks"> =>
  d.resolved || x && x.kind !== "fn" || !(x?.kind === "fn" ? x.pure : d.pure) ? {} : !x ? { asks: "asked" } : promisePayload(x.ret ?? "") !== undefined ? { asks: "always" } : {};
type Bind = { kind: Kind; asks?: "always" | "asked"; target?: { name: string; used: boolean }; cleanup?: boolean; props?: boolean; view?: boolean; js: string; w?: string; fn?: FnDecl; prev?: string; client?: boolean; refs?: boolean[]; sigs?: boolean[]; shape?: Shape; inst?: string; draft?: boolean; drafts?: [number, number[]][]; partDrafts?: Record<string, [number, number[]][]>; jsFn?: boolean; draftArgs?: number[] };   // MO-10i: draft, a library's draft (a callback's parameter, or a turn of a loop over a path of one): a place, read as a copy; drafts, partDrafts: a JS fn's draft callbacks, and its result's function parts that take them   // MO-10: jfn, a declared JS primitive (refs, shape); inst: an instance's raw result   // client: `client` JS (12 SF-5b)

/** RG-1c: whether anything in a narrowing region can read what it narrows after the region is gone — a closure, an
 *  `await`, a declaration other than an equation, a component or a render prop, or a call handed its accessor (an RX fn
 *  that takes one, a JS primitive that takes a signal). Without any, the region is Solid's `Show`: nothing is copied as it
 *  closes. The crate's `may_read_late`. */
function mayReadLate(decls: Decl[], body: Markup[], env: Env): boolean {
  const plain = (d: { k: string }) => d.k === "eq" || d.k === "typedecl";
  const late = (x: unknown): boolean => {
    if (Array.isArray(x)) return x.some(late);
    if (!x || typeof x !== "object") return false;
    const n = x as Record<string, unknown>;
    for (const key of ["decls", "tDecls", "fDecls"]) if (Array.isArray(n[key]) && !(n[key] as { k: string }[]).every(plain)) return true;
    if (n.k === "fn" || n.k === "serverfn" || n.k === "await" || n.k === "mview") return true;
    if (n.k === "el" && typeof n.tag === "string" && (/^[A-Z]/.test(n.tag) || n.tag.includes("."))) return true;
    if (n.k === "call" && (n.f as Expr).k === "id") {
      const b = env.lookup((n.f as Extract<Expr, { k: "id" }>).name);
      if (b && (b.kind === "ifn" || b.kind === "act" || b.kind === "comp" || (b.kind === "fn" || b.kind === "jfn") &&
        [...b.refs ?? [], ...b.sigs ?? [], ...(b.fn?.params ?? []).map(p => !!(p as { ref?: boolean }).ref)].some(Boolean))) return true;
    }
    return Object.values(n).some(late);
  };
  return !decls.every(plain) || late(decls) || late(body);
}

class Env {
  vars = new Map<string, Bind>(); parent: Env | null;
  /** E-4 (2026-12-15, runtime-first): the block's names proven settled as it is set up, and every name it declares (`noteSettled`) */
  settled = new Set<string>(); declared = new Set<string>();
  constructor(parent: Env | null) { this.parent = parent; }
  lookup(n: string): Bind | undefined { return this.vars.get(n) ?? this.parent?.lookup(n); }
  /** The declaring frame of `n` (for companion `pre` memos). */
  frame(n: string): Env | undefined { return this.vars.has(n) ? this : this.parent?.frame(n); }
}
type Ctx = { imp: boolean; untracked?: boolean; gen?: boolean; passThrough?: Expr; async?: boolean; tail?: boolean; self?: string; effect?: boolean; dyn?: boolean; held?: Set<Expr> };   // held: the answers its body holds (AC-1o), once the body is entered

const isHandler = (a: string) => /^on[A-Z:]/.test(a) || a === "ref";   // `ref`: called once with the element
const J = (v: unknown) => v === undefined ? "undefined" : JSON.stringify(v);
const mg = (n: string) => `v$${n}`;
const cm = (n: string) => `V$${n}`;   // a component: an uppercase JSX tag
const VOID_TAGS = new Set(["area", "base", "br", "col", "embed", "hr", "img", "input", "link", "meta", "source", "track", "wbr"]);

// ---------------------------------------------------------------- usage analysis (the oracle's walkers, at compile time)
type Usage = { optimistic: Set<string>; paths: Set<string>; prevOf: Set<string>; plain: Set<string> };
function usage(p: Program | Program[], extra: Stmt[][] = []): Usage {
  const u: Usage = { optimistic: new Set(), paths: new Set(), prevOf: new Set(), plain: new Set() };
  const seen = new WeakSet<object>();
  const walk = (x: unknown, selfName?: string): void => {
    if (!x || typeof x !== "object" || seen.has(x as object)) return; seen.add(x as object);
    if (Array.isArray(x)) { x.forEach(y => walk(y, selfName)); return; }
    const o = x as Record<string, any>;
    if (o.k === "optimistic") u.optimistic.add(o.target.name);
    if (o.k === "write" && !o.target.ctx) u.plain.add(o.target.name);
    if ((o.k === "write" || o.k === "optimistic") && o.target.path.length) u.paths.add(o.target.name);
    if (o.k === "pending" && (o.e.k === "member" || o.e.k === "index")) { let y = o.e; while (y.k === "member" || y.k === "index") y = y.o; if (y.k === "id") u.paths.add(y.name); }
    if (o.k === "pre" && o.name !== selfName) u.prevOf.add(o.name);
    const nextSelf = (o.k === "eq" || o.k === "source") ? o.name : selfName;
    for (const v of Object.values(o)) walk(v, nextSelf);
  };
  walk(p); walk(extra);
  return u;
}
// ---------------------------------------------------------------- the module
/** E-4 (2026-12-14): `x = f(…)` over a declared primitive, in a component or fn, with a value argument that peeks the
 *  component's props and a result with no `ref` part: made by its first reader once its arguments have answered (`__rt.instance`, f22). A result
 *  with `ref` parts is made in place, its parts bound as the component is set up. (emit.rs `waiting_instance`) */
function waitingInstance(e: Expr, env: Env): boolean {
  if (e.k !== "call" || e.f.k !== "id") return false;
  const f = env.lookup(e.f.name);
  // (2026-12-14, after review) an RX fn that instantiates (`ifn`) is a setup call too: its value parameters are read as it is made
  if (f?.kind === "ifn") {
    const ps = f.fn!.params; const fixed = ps.at(-1)?.rest ? ps.length - 1 : ps.length;
    return env.parent !== null && e.args.some((a, i) => !(i < fixed && ps[i].ref) && !provenSettled(a, env));
  }
  if (f?.kind !== "jfn") return false;
  const sh = f.shape;
  const plain = sh !== "comp";   // (2026-12-14, after review) a result with `ref` parts as one without: its parts are read through the instance
  // (2026-12-15, runtime-first) any value argument not proven settled (`provenSettled`): whatever it may read as the
  // component is set up — a prop, an alias of one, an instance made from one, an `await`, a closure some call reaches. A
  // `ref` argument is a memo the library reads, not a read here.
  const refs = (f as { refs?: boolean[] }).refs ?? [];
  return plain && env.parent !== null && e.args.some((a, i) => !refs[i] && !provenSettled(a, env));
}
// E-4: `noteSettled` and `provenSettled` are ref/src/pends.ts's, shared with the oracle (emit.rs `note_settled`).
/** SF-3a: the names from around it that a server body, or a function, names: a value's, a class's a `catch` tests, a computed key's. */
const bodyNames = (params: string[], body: Stmt[], out: Set<string>) => { freeNamesStmts(body, new Set(params), out); besides(body, out); };
const fnNames = (f: FnDecl, out: Set<string>) => { freeNamesDecls(f.decls, f.tail, new Set(f.params.map(p => p.name)), out); besides([f.decls, f.tail], out); };
const besides = (x: unknown, out: Set<string>): void => {
  if (!x || typeof x !== "object") return;
  if (!Array.isArray(x)) { const { k, classes, catchClasses } = x as { k?: string; classes?: string[]; catchClasses?: string[] }; for (const c of (k === "catch" ? classes : k === "try" ? catchClasses : undefined) ?? []) out.add(c); if (k === "rec") for (const f of (x as Extract<Expr, { k: "rec" }>).fields) if ("computed" in f && f.computed) freeNames(f.computed, new Set(), out); }
  Object.values(x).forEach(v => besides(v, out));
};
export function compile(p: Program, opts: { extraStmts?: Stmt[][] } = {}): string { return compileModules(singleModule(p), opts).files.get("main.mjs")!; }

/** 09 MO-1: one ES module per `.rx` module. A dependency's module is a factory over the app (`__rt.module` runs it once per app,
 *  the first time an importer instantiates — inside the mounted root, so its state is owned there); the entry's is `main`. */
export function compileModules(set: ModuleSet, opts: { extraStmts?: Stmt[][] } = {}): { files: Map<string, string>; entry: string; css: string } {
  // MO-9: a module known by its signature is compiled on its own; its module is beside it, `x.rx` → `x.mjs`
  const out = (path: string) => path === set.entry ? "main.mjs" : set.order.includes(path) ? `m${set.order.indexOf(path)}.mjs` : `${path.split("/").pop()!.replace(/\.rx$/, "")}.mjs`;
  const live = runtimeOrder(set);
  const g = new Gen(usage(live.map(path => set.programs.get(path)!), opts.extraStmts), { set, out });
  { const c = checkModules(set); g.calculations = c.calculations; g.cleanup = c.cleanup; g.setups = c.setups; g.later = c.later;
    // EF-7b/7c (2026-12-14): the checker's void callback positions (callbackPositions) — a declared fn, through an alias of it or
    // of the callback's type, a method of a JS result or an `.rx` hook's, a field of a record literal: an expression closure
    // gets a block body; a statement closure or a literal is as written; any other function goes as its void twin
    for (const a of c.voids) { if (a.k === "fn") { if (!a.stmts) g.voidClosures.add(a); } else if (a.k !== "lit" && a.k !== "spread") g.voidArgs.add(a); } }
  const files = new Map<string, string>();
  for (const path of live) {
    const p = set.programs.get(path)!; g.beginModule(path, p.decls);
    const deps = [...new Set(p.decls.flatMap(d => d.k === "import" && !d.typeOnly && d.resolved ? [d.resolved] : []))];
    const spec = (dep: string) => {
      const imp = p.decls.find(d => d.k === "import" && d.resolved === dep);
      return imp?.k === "import" && set.signatures?.has(dep) && !/^[./]/.test(imp.from) ? imp.from : "./" + out(dep);
    };
    const abi = abiCheck(g.file);
    g.specs = new Map(deps.map(d => [d, spec(d)]));
    const head = `// compiled by ReactiveScript ref/compile from ${path.split("/").pop()} — do not edit\n${deps.map(d => `import ${g.depVar(d)} from ${J(spec(d))};`).join("\n")}${deps.length ? "\n" : ""}`;
    if (path === set.entry) { const body = g.block(p.decls, p.view, new Env(null), 2, undefined, true); files.set(out(path), `${head}${g.top.join("\n")}${g.top.length ? "\n" : ""}export default function main(__rt) {\n  ${abi}\n  const __B = __rt.b;\n  return () => {\n${body}\n  };\n}\n`); }
    else {
      const exported = p.decls.filter(d => (d as { exported?: boolean }).exported && "name" in d && d.k !== "typedecl").map(d => (d as { name: string }).name);
      const isComp = (n: string) => p.decls.some(d => d.k === "component" && d.name === n) || madeComponent(p, n, set.declarations);   // MO-11j
      const fields = exported.map(n => `${J(n)}: ${isComp(n) ? cm(n) : mg(n)}`);
      for (const d of p.decls) if (d.k === "import" && d.reexport && !d.typeOnly && d.resolved) {
        for (const n of d.names) fields.push(`${J(n.alias)}: __i${g.modIndex(d.resolved)}[${J(n.name)}]`);
      }
      const body = g.block(p.decls, [], new Env(null), 1, `{ ${fields.join(", ")} }`);
      g.serverPart(p.decls);
      files.set(out(path), `${head}${g.top.join("\n")}${g.top.length ? "\n" : ""}export default function module(__rt) {\n  ${abi}\n  const __B = __rt.b;\n${body}\n}\n`);
    }
  }
  return { files, entry: out(set.entry), css: g.css.join("\n") };   // CSS-4: the modules' stylesheets, beside their JavaScript
}
/** Handler rows and resolve values in scenarios: statements over names looked up at run time (rt.lookup). */
export function compileDynamic(stmts: Stmt[]): string { const g = new Gen(usage({ decls: [], view: [] }, [stmts])); const env = new Env(null); g.keepIn(stmts, [], env); return inferredAction(stmts) ? g.stmts([{ k: "action", body: stmts }], env, { imp: true, dyn: true }, 0) : g.stmts(stmts, env, { imp: true, dyn: true }, 0); }   // AC-1b: a handler row is a handler's body
export function compileDynamicExpr(e: Expr): string { const g = new Gen(usage({ decls: [], view: [] })); return g.expr(e, new Env(null), { imp: true, dyn: true }); }

class Gen {
  calculations = new Set<Expr>();
  setups = new Map<Expr, "native" | "host">();
  later: ReadonlySet<Expr> = new Set();   // 07 §3: the calls that answer later (the checker's), lifted as awaits are
  u: Usage;
  file = "main.rx"; css: string[] = [];
  top: string[] = [];                                   // module-level code: hoisted server functions and the module's error classes
  serverNames = new Map<string, string>();              // a module-level server fn → its hoisted function
  private modDecls: Decl[] = [];
  private sfSeq = 0;
  /** Begin a module: what a hoisted server function may name at module level (SF-3: imports, error classes, server fns). */
  beginModule(path: string, decls: Decl[]) {
    this.targetId = 0;
    this.file = path; this.top = []; this.modDecls = decls; this.serverNames = new Map();
    this.sfSeq = this.hoistSeq = 0;
    this.argCalls = new Map(); argCalls(decls, this.argCalls);
    for (const d of decls) if (d.k === "server" || (d.k === "eq" && unwrapServer(d.e))) this.serverNames.set(d.name, `sf$${d.name}`);
    // a package's JS (\`@solidjs/web/server-functions\`): a real import at module level, where a hoisted server fn's wrappers are
    const seen = new Set<string>();
    // SF-5d: what the module's server functions reach. The pass that splits them takes away the imports they leave unused, and
    // no other
    const need = new Set<string>();
    const ids = (x: unknown): void => { if (!x || typeof x !== "object") return; if (Array.isArray(x)) { x.forEach(ids); return; } const e = x as Expr; if (e.k === "id") need.add(e.name); Object.values(x).forEach(ids); };
    for (const d of decls) if (d.k === "server") bodyNames(d.params, d.body, need); else if (d.k === "eq" && unwrapServer(d.e)) ids(d.e);
    this.serverReach(need);
    for (const d of decls) if (d.k === "import" && !d.typeOnly && !d.resolved && !d.from.startsWith(".")) {
      if (this.serverModule(d) && !this.serverNames.size) continue;
      if (!d.names.length) { this.top.push(`import ${J(d.from)};`); continue; }   // 07 §1a: for its effect
      const isType = (n: string) => !!d.declared && !!this.mods?.set.declarations?.get(d.declared)?.some(y => y.kind === "type" && y.name === n);   // a type its declaration file declares binds nothing: the JS module exports no such name
      const names = d.names.filter(n => !isType(n.name) && (need.has(n.alias) || !this.serverOnly(d, n.name)));
      if (names.length) this.top.push(`import { ${names.map(n => `${n.name} as w$${n.alias}`).join(", ")} } from ${J(d.from)};`);
      // SV-5a: the error classes its declaration declares that the program does not name, by the module's namespace (a
      // class the module does not export is no class there, not a link error)
      if (unnamedErrors(d).length && !seen.has(d.from)) { seen.add(d.from); this.top.push(`import * as ${errorsNs(d.from)} from ${J(d.from)};`); }
    }
  }
  /** 12 SF-7a: a server fn as Solid's \`"use server"\` function at module level — it may name only its parameters, its locals
   *  and module-level bindings, which SF-3 makes always possible: every name a body may use is a module-level import, error
   *  class or server fn, bound here from the calling app. Solid's \`transformDirectives\` then extracts it (server build) or
   *  replaces it with a reference (browser build). */
  /** SF-1d: a wrapped server fn — the wrapper calls kept around it at module level, where Solid's directive pass finds it. */
  private serverWrapped(name: string, e: Expr): string {
    const f = this.serverNames.get(name)!;
    const chain = (x: Expr): string => {
      if (x.k === "serverfn") return this.serverHoist({ name, params: x.params, body: x.body }, true);
      if (x.k === "call" && x.f.k === "id") {
        const imp = this.modDecls.find(d => d.k === "import" && !d.typeOnly && !d.resolved && !d.from.startsWith(".") && d.names.some(n => n.alias === (x.f as { name: string }).name));
        if (!imp) throw new CompileError(`${name}: a server fn's wrapper is a package's function (here, ${x.f.name})`);
        return `w$${x.f.name}(${x.args.map(a => unwrapServer(a) ? chain(a) : a.k === "lit" ? J(a.v) : (() => { throw new CompileError(`${name}: a wrapper's other arguments are literals`); })()).join(", ")})`;
      }
      throw new CompileError(`${name}: not a wrapped server fn`);
    };
    this.top.push(`const ${f} = ${chain(e)};`);
    return f;
  }
  /** SF-5a: a JS function that runs only on the server, by its import or by its declaration. */
  private serverOnly(d: ImportDecl, name: string): boolean {
    return !d.declaredErrors?.includes(name) && (d.side === "server" || !!this.declaredIn(d)?.some(y => y.kind === "fn" && y.name === name && y.side === "server"));
  }
  /** SF-5d: a JS module only the server has: a module of the program imports it so, or every function it declares is so. */
  private serverModule(d: ImportDecl): boolean {
    if (d.side === "server") return true;
    if (!d.declared) return false;
    const fns = this.declaredIn(d)?.filter(y => y.kind === "fn") ?? [];
    return fns.length > 0 && fns.every(y => y.kind === "fn" && y.side === "server")
      || [...this.mods?.set.programs.values() ?? []].some(p => p.decls.some(x => x.k === "import" && x.side === "server" && x.declared === d.declared));
  }
  private declaredIn(d: ImportDecl) { return d.declared ? this.mods?.set.declarations?.get(d.declared) : undefined; }
  /** SF-3a (2026-12-23): the module's names a server body reaches: those it names, and those the functions it calls do. */
  private serverReach(need: Set<string>): Set<string> {
if (!need.size) return need;
    const own = this.declared(this.file);
    for (const n of need) { const d = own.get(n); if (d?.k === "fn") fnNames(d, need); else if (d?.k === "eq") freeNames(d.e, new Set(), need); }
    return need;
  }
  private readonly serverKnown = new Map<string, string | null>();
  private readonly declaredNames = new Map<string, Map<string, Decl>>();
  /** The declaration of the module `path` that binds each name. */
  private declared(path: string): Map<string, Decl> {
    let at = this.declaredNames.get(path); if (at) return at;
    at = new Map();
    for (const d of this.mods!.set.programs.get(path)!.decls) {
      if (d.k === "import") { if (!d.typeOnly && d.resolved) for (const n of d.names) if (!at.has(n.alias)) at.set(n.alias, d); }
      else if (d.k !== "typedecl" && "name" in d && !at.has(d.name)) at.set(d.name, d);
    }
    this.declaredNames.set(path, at);
    return at;
  }
  /** SF-3a: whether a server body may name what the module `path` calls `name`: an error class, a server function, a constant
   *  (SF-3b), or a function that reaches nothing else. `only`: whether it is a constant. */
  private serverNamed(path: string, name: string, only = false): boolean {
    const node = (path: string, name: string, only: boolean) => JSON.stringify([path, name, only]);
    return !firstRefused(node(path, name, only), this.serverKnown, at => {
      const [path, name, only] = JSON.parse(at) as [string, string, boolean];
      if (!this.mods!.set.programs.has(path)) {
        const sig = this.mods!.set.signatures?.get(path)?.exports.get(name);
        return (sig?.kind === "eq" ? sig.fixed && !sig.page?.length : sig?.kind === "fn" ? !only && !sig.instantiating && !sig.page?.length && !sig.state?.sees?.length && !sig.params.some(p => p.ref) : !only && (sig?.kind === "errclass" || sig?.kind === "server")) ? [] : name;
      }
      const own = this.declared(path), d = own.get(name);
      if (d?.k === "import") return d.names.filter(n => n.alias === name).map(n => node(d.resolved!, n.name, only));
      if (d?.k === "eq") {
        if (unwrapServer(d.e)) return only ? name : [];
        const names: string[] = [];
        return constant(d.e, n => { names.push(node(path, n, true)); return true; }) ? names : name;
      }
      if (only || !d) return name;
      if (d.k === "error" || d.k === "server") return [];
      if (d.k !== "fn" || instantiates(d, this.calculations)) return name;
      const names = new Set<string>(); fnNames(d, names);
      return [...names].map(n => n.replace(/^pre:/, "")).filter(n => own.has(n)).map(n => node(path, n, false));
    });
  }
  specs = new Map<string, string>();                    // what each `.rx` dependency of the module is imported from
  /** `name` of the part of the module `path` that needs no page, which is imported with it. */
  private serverOf(path: string, name: string): string {
    const local = `__s${this.modIndex(path)}`, line = `import { s$server as ${local} } from ${J(this.specs.get(path)!)};`;
    if (!this.top.includes(line)) this.top.push(line);
    return `${local}(__rt)[${J(name)}]`;
  }
  /** SF-3a: what the module exports for the server functions of others: `s$server(__rt)`, none if there is nothing. */
  serverPart(decls: Decl[]) {
    const own = decls.flatMap(d => (d as { exported?: boolean }).exported && d.k !== "typedecl" && "name" in d && this.serverNamed(this.file, d.name) ? [d.name] : []);
    const again = decls.flatMap(d => d.k === "import" && d.reexport && !d.typeOnly && d.resolved ? d.names.filter(n => this.serverNamed(d.resolved!, n.name)).map(n => `${J(n.alias)}: ${this.serverOf(d.resolved!, n.name)}`) : []);
    if (!own.length && !again.length) return;
    const { env, pre } = this.serverEnv(new Set(own), false);
    this.top.push(`export function s$server(__rt) {\n  const __B = __rt.b;\n  ${pre.join("\n  ")}\n  return { ${[...own.map(n => `${J(n)}: ${env.lookup(n)!.js}`), ...again].join(", ")} };\n}`);
  }
  private serverHoist(d: { name: string; params: string[]; body: Stmt[] }, expression = false): string {
    const f = this.serverNames.get(d.name) && !expression && !this.top.some(t => t.includes(`function ${this.serverNames.get(d.name)}(`)) ? this.serverNames.get(d.name)! : `sf$${d.name}$${this.sfSeq++}`;
    const names = new Set<string>(); bodyNames(d.params, d.body, names);
    const { env, pre } = this.serverEnv(names, true);
    const body = this.keepIn(d.body, d.params, env, "    ") + this.stmts(d.body, this.params(env, d.params), { imp: true, gen: true }, 2);
    const fn = `async function ${f}(...__a) {\n  "use server";\n  const __rt = globalThis.__rx_app ?? (await import("@reactivescript/runtime/server")).serverApp();\n  ${abiCheck(this.file)}\n  const __B = __rt.b;\n  ${pre.join("\n  ")}\n  return __rt.serverCall(${J(d.name)}, function* (${d.params.map(mg).join(", ")}) {\n${body}\n  }, __a);\n}`;
    if (expression) return fn;
    this.top.push(fn);
    return f;
  }
  /** What a server body may name of its module, bound from the request's app. `failures`: with the error classes its server
   *  modules declare. */
  private serverEnv(names: Set<string>, failures: boolean) {
    const env = new Env(null); const pre: string[] = [], need = this.serverReach(names);
    for (const x of this.modDecls) {
      // SV-5a: the error classes a server module's declaration declares, known to the request's app: no page's setup runs there
      if (failures && x.k === "import" && !x.typeOnly && !x.resolved && !x.from.startsWith(".") && this.serverModule(x)) for (const name of x.declaredErrors ?? []) {
        const named = x.names.find(n => n.name === name);
        pre.push(`__rt.jsClass(${named ? `w$${named.alias}` : `${errorsNs(x.from)}.${name}`}, ${J(`${x.from}#${name}`)}${x.declaredErrorFields?.[name] ? `, ${J(x.declaredErrorFields[name])}` : ""});`);
      }
      if (x.k === "import" && !x.typeOnly && !x.resolved) for (const { name, alias } of x.names) {
        if (!need.has(alias) && !(failures && x.declaredErrors?.includes(name))) continue;
        if (!x.from.startsWith(".")) { env.vars.set(alias, { kind: "val", js: `w$${alias}` }); continue; }   // a package's: module level
        env.vars.set(alias, { kind: "val", js: mg(alias) });
        if (x.from === "./prelude" && (name === "log" || BUILTINS.has(name))) { pre.push(`const ${mg(alias)} = __B.${name};`); continue; }
        pre.push(`const ${mg(alias)} = ${x.declaredErrors?.includes(name) ? `__rt.jsError(${J(name)})` : `__rt.api(${J(name)})`};`);
      }
      // SF-3a: what another module declares, from the part of it that needs no page
      if (x.k === "import" && !x.typeOnly && !x.reexport && x.resolved) for (const { name, alias } of x.names) if (need.has(alias) && this.serverNamed(x.resolved, name)) {
        const b = this.importBind(x.resolved, name, alias); env.vars.set(alias, b); pre.push(`const ${b.js} = ${this.serverOf(x.resolved, name)};`);
      }
      if (x.k === "error" && (failures || need.has(x.name))) { env.vars.set(x.name, { kind: "val", js: mg(x.name) }); pre.push(`const ${mg(x.name)} = g$${x.name}(__rt);`); }
      if (x.k === "server" || (x.k === "eq" && unwrapServer(x.e))) env.vars.set(x.name, { kind: "val", js: this.serverNames.get(x.name)! });
      if (x.k === "eq" && need.has(x.name) && !unwrapServer(x.e) && this.serverNamed(this.file, x.name, true)) env.vars.set(x.name, { kind: "acc", js: mg(x.name) });   // SF-3b
      if (x.k === "fn" && need.has(x.name) && !instantiates(x, this.calculations)) env.vars.set(x.name, { kind: "fn", js: mg(x.name), fn: x });   // a value fn (SF-3: it reads nothing reactive)
    }
    for (const x of this.modDecls) if (x.k === "eq" && env.vars.get(x.name)?.kind === "acc") pre.push(`const ${mg(x.name)} = () => (${this.expr(x.e, env, { imp: false })});`);
      else if (x.k === "fn" && env.vars.get(x.name)?.fn === x) pre.push(this.fn(x, env, 0));   // declared again inside: the body is extracted with it (found by S-app-notes)
    return { env, pre };
  }
  private styleHash: string | null = null;   // CSS-2: the scope class of the view being emitted
  mods?: { set: ModuleSet; out: (path: string) => string };
  constructor(u: Usage, mods?: { set: ModuleSet; out: (path: string) => string }) { this.u = u; this.mods = mods; }
  modIndex(path: string) { return this.modDecls.findIndex(d => d.k === "import" && !d.typeOnly && d.resolved === path); }
  depVar(path: string) { return `__m${this.modIndex(path)}`; }
  /** An imported name's binding, from the exporting module's declaration (MO-3: a source is read-only here, so an accessor). */
  private importBind(path: string, name: string, alias: string): Bind {
    for (const d of this.mods!.set.programs.get(path)?.decls ?? []) if (d.k === "import" && d.reexport && !d.typeOnly && d.resolved) {
      const n = d.names.find(n => n.alias === name);
      if (n) return this.importBind(d.resolved, n.name, alias);
    }
    const sig = this.mods!.set.programs.has(path) ? undefined : this.mods!.set.signatures?.get(path)?.exports.get(name);
    if (sig) switch (sig.kind) {                                                             // MO-9: the kind is the signature's
      case "fn": return { kind: sig.instantiating || sig.params.some(p => p.ref) ? "ifn" : "fn", js: mg(alias), fn: { k: "fn", name, params: sig.params, decls: [], tail: { k: "lit", v: undefined } } as unknown as FnDecl };
      case "comp": return sig.sig.made ? { kind: "comp", js: cm(alias), shape: "comp" } : { kind: "comp", js: cm(alias) };   // MO-11j: a made component is a JS component
      case "action": return { kind: "act", js: mg(alias) };
      case "source": case "eq": return { kind: "acc", js: mg(alias) };
      case "server": return { kind: "val", js: mg(alias), asks: "always" };
      default: return { kind: "val", js: mg(alias) };
    }
    const d = this.mods!.set.programs.get(path)?.decls.find(x => "name" in x && (x as { name: string }).name === name) as Decl | undefined;
    const js = mg(alias);
    if (!d) return { kind: "val", js };
    switch (d.k) {
      case "fn": return { kind: instantiates(d, this.calculations) ? "ifn" : "fn", js, fn: d };
      case "component": return { kind: "comp", js: cm(alias) };
      case "action": return { kind: "act", js };
      case "eq": if (madeComponent(this.mods!.set.programs.get(path)!, name, this.mods!.set.declarations)) return { kind: "comp", js: cm(alias), shape: "comp" }; return { kind: "acc", js };   // MO-11j: a JS component, applied as JSX's <X />
      case "source": return { kind: "acc", js };
      case "server": return { kind: "val", js, asks: "always" };
      default: return { kind: "val", js };
    }
  }

  // ---- blocks: a region's declarations, then its view ----
  block(decls: Decl[], view: Markup[], env: Env, ind: number, exportsTail?: string, styleRoot = false): string {
    const pad = " ".repeat(ind * 2);
    const prevHash = this.styleHash;
    if (styleRoot) this.styleHash = this.style(view);   // a component's view (or the program's) has its own scope; a branch keeps its view's
    try {
      if (!exportsTail && decls.some(d => d.k === "provide")) return `${pad}return __rt.providerScope(() => {\n${this.block0(decls, view, env, ind + 1, exportsTail)}\n${pad}});`;
      return this.block0(decls, view, env, ind, exportsTail);
    } finally { this.styleHash = prevHash; }
  }
  /** 07 §6b: a view's <style> through TSRX's engine (Solid's compiler): the view's elements as a TSRX fragment — HTML
   *  elements with their static attributes, components with the children passed to them, and every region (a branch, a
   *  loop body, a boundary) as an expression TSRX matches conservatively, as it does its own control flow. Its scoped
   *  stylesheet joins the module's; its hash is the view's scope class. */
  /** 07 CSS-5: a style expression through TSRX's engine — its class map literal; its stylesheet joins the module's. */
  private classMap(css: string, line?: number): string {
    let r: { code: string; css?: string };
    try { r = transform(`export const __s = <style>${css}</style>;`, { filename: this.file.replace(/\.rx$/, "") + `.${line ?? 0}.tsrx`, generate: "dom" }) as typeof r; }
    catch (e) { throw new CompileError(`<style> (line ${line ?? "?"}): ${(e as Error).message}`); }
    const m = /export const __s = (\{[\s\S]*?\});/.exec(r.code); if (!m) throw new CompileError(`<style> (line ${line ?? "?"}): no class map`);
    if (r.css) this.css.push(r.css);
    return `Object.freeze(${m[1]})`;
  }
  private style(view: Markup[]): string | null {
    const st = view.find(m => m.k === "style") as Extract<Markup, { k: "style" }> | undefined; if (!st) return null;
    const esc = (v: string) => v.replace(/&/g, "&amp;").replace(/"/g, "&quot;");
    const tree = (ms: Markup[]): string => ms.map(m => {
      switch (m.k) {
        case "text": case "style": return "";
        case "read": return "{0}";
        case "el": {
          if (m.tag === "") return `<>${tree(m.children)}</>`;
          const by = appliedBy(m);
          const attrs = m.attrs.filter(a => a.e !== by && !isHandler(a.name) && a.name !== "...").map(a => a.e.k === "lit" && typeof a.e.v === "string" ? ` ${a.name}="${esc(a.e.v)}"` : a.e.k === "lit" && a.e.v === true ? ` ${a.name}` : ` ${a.name}={0}`).join("") + (m.attrs.some(a => a.name === "...") ? " {...0}" : "");
          // CSS-1a: a `<style>` element is an element here, not a second stylesheet (TSRX takes each <style> as one); the
          // crate gives the engine the element itself, so only a selector naming `style` could tell the two apart
          const tag = by ? "RxDyn" : m.tag === "style" ? "rx-style" : m.tag;
          return VOID_TAGS.has(tag) ? `<${tag}${attrs} />` : `<${tag}${attrs}>${tree(m.children)}</${tag}>`;
        }
        case "mif": return `{(<>${tree(m.t)}</>)}{(<>${tree(m.f)}</>)}`;
        case "mfor": case "mview": return `{(<>${tree(m.body)}</>)}`;
        case "loading": case "errored": return `{(<>${tree(m.fallback)}</>)}{(<>${tree(m.body)}</>)}`;
      }
    }).join("");
    const src = `export const __view = () => <><style>${st.css}</style>${tree(view)}</>;`;
    let r: { css?: string; cssHash?: string | null };
    try { r = transform(src, { filename: this.file.replace(/\.rx$/, "") + ".tsrx", generate: "dom" }) as typeof r; }
    catch (e) { throw new CompileError(`<style> (line ${st.line ?? "?"}): ${(e as Error).message}`); }
    if (!r.cssHash) return null;
    this.css.push(r.css ?? ""); return r.cssHash;
  }
  private block0(decls: Decl[], view: Markup[], env: Env, ind: number, exportsTail?: string): string {
    noteSettled(decls, env);
    const pad = " ".repeat(ind * 2);
    const out: string[] = [`${pad}const __o = __rt.owner();`];
    // MO-1: each .rx dependency instantiated (once per app), its exports bound by name
    for (const d of decls) if (d.k === "import" && !d.typeOnly && d.resolved) {
      const iv = `__i${this.modIndex(d.resolved)}`;
      const key = this.mods!.set.signatures?.has(d.resolved) && !/^[./]/.test(d.from) ? this.depVar(d.resolved) : J(this.mods!.out(d.resolved));
      if (!out.some(l => l.includes(`const ${iv} =`))) out.push(`${pad}const ${iv} = __rt.module(${key}, ${this.depVar(d.resolved)});`);
      if (d.reexport) continue;
      for (const { name, alias } of d.names) {
        const isType = this.mods!.set.programs.get(d.resolved)?.decls.some(x =>
          x.k === "typedecl" ? x.exported && x.name === name :
          x.k === "import" && x.reexport && x.typeOnly && x.names.some(n => n.alias === name));
        if (isType || this.mods!.set.signatures?.get(d.resolved)?.exports.get(name)?.kind === "type") continue;   // a type binds nothing
        const ib = this.importBind(d.resolved, name, alias); env.vars.set(alias, ib); out.push(`${pad}const ${ib.js} = ${iv}[${J(name)}];`);
        // Scenario handlers refer to the application’s local name, even through a barrel.
        if (ib.kind === "act" && this.file === this.mods!.set.entry) out.push(`${pad}__rt.reg(${J(alias)}, { value: ${ib.js} });`);
      }
    }
    // names first: hoisted functions and components; every other declaration is a const
    for (const d of decls) {
      if (d.k === "import" && (d.typeOnly || d.resolved)) continue;
      if (d.k === "import") for (const { name, alias } of d.names) { const x = d.declared ? this.mods?.set.declarations?.get(d.declared)?.find(y => y.name === name) : undefined; const dr = { ...(x?.kind === "fn" ? { ...(x.drafts ? { drafts: x.drafts } : {}), ...(x.partDrafts ? { partDrafts: x.partDrafts } : {}), ...(x.draftArgs ? { draftArgs: x.draftArgs } : {}) } : {}), ...(d.resolved ? {} : { jsFn: true }) };   /* MO-10i; jsFn: a JS module's name — a draft it is called with is lent, not given */ env.vars.set(alias, x?.kind === "fn" && x.instantiates ? { kind: "jfn", cleanup: x.cleanup, js: mg(alias), refs: x.refs ?? [], sigs: x.sigs ?? [], shape: x.shape ?? "value", ...dr } : x?.kind === "comp" ? { kind: "comp", js: cm(alias), shape: "comp" } : { kind: "val", js: mg(alias), client: d.side === "client" || d.declaredSide?.[name] === "client", ...dr, ...asksOf(d, x) }); }   // MO-10a; MO-11a: a JS component is a JSX tag
      if (d.k === "fn") env.vars.set(d.name, { kind: instantiates(d, this.calculations) ? "ifn" : "fn", js: mg(d.name), fn: d });
      if (d.k === "component") env.vars.set(d.name, { kind: "comp", js: cm(d.name) });
      if (d.k === "action") env.vars.set(d.name, { kind: "act", js: mg(d.name) });
      if (d.k === "server") env.vars.set(d.name, { kind: "val", js: mg(d.name), asks: "always" });
      if (d.k === "error" || d.k === "context") env.vars.set(d.name, { kind: "val", js: mg(d.name) });
      if (d.k === "source") env.vars.set(d.name, { kind: "src", js: mg(d.name), w: `w$${d.name}`, prev: this.u.prevOf.has(d.name) ? `p$${d.name}` : undefined });
      if (d.k === "eq" && unwrapServer(d.e)) { env.vars.set(d.name, { kind: "val", js: mg(d.name), asks: "always" }); continue; }   // SF-1d: a server fn, not an accessor
      if (d.k === "eq" && stableView(d, env)) { env.vars.set(d.name, { kind: "val", js: mg(d.name) }); continue; }   // RG-4b: the rest of a plain value is a plain value — Solid's `omit` view, spread as is
      if (d.k === "eq") { const jf = d.e.k === "call" && d.e.f.k === "id" ? env.lookup(d.e.f.name) : undefined; if (jf?.kind === "jfn" && jf.shape === "comp") { env.vars.set(d.name, { kind: "comp", js: cm(d.name), inst: cm(d.name), shape: "comp" }); continue; } env.vars.set(d.name, { kind: "acc", view: viewValue(d.e, env), js: mg(d.name), w: this.guessedEq(d) ? `w$${d.name}` : undefined, prev: this.u.prevOf.has(d.name) ? `p$${d.name}` : undefined, ...(jf?.kind === "jfn" ? { inst: waitingInstance(d.e, env) ? undefined : `r$${d.name}`, shape: jf.shape } : {}), ...this.draftsOfBinding(d.e, env) }); }
    }
    for (const d of decls) if (d.k === "import" && !d.typeOnly && !d.resolved) for (const { name, alias } of d.names) {
      if (d.declared && this.mods?.set.declarations?.get(d.declared)?.some(y => y.kind === "type" && y.name === name)) continue;   // a type its declaration file declares binds nothing
      if (this.serverOnly(d, name)) continue;   // SF-5d: a page's setup that named it would keep its module in the client bundle
      const v = !d.from.startsWith(".") ? (d.declaredErrors?.includes(name) && this.serverModule(d) ? `__rt.sentClass(${J(`${d.from}#${name}`)})` : d.declaredErrors?.includes(name) ? `__rt.jsClass(w$${alias}, ${J(`${d.from}#${name}`)}${d.declaredErrorFields?.[name] ? `, ${J(d.declaredErrorFields[name])}` : ""})` : `w$${alias}`) /* SV-5a: a declared JS error class, by its declaration's identity */ : d.from === "./prelude" && (name === "log" || BUILTINS.has(name)) ? `__B.${name}` : d.declaredErrors?.includes(name) ? `__rt.jsError(${J(name)})` : d.from.endsWith("/api") ? `__rt.api(${J(name)})` : isPrims(d.from) ? `__rt.prim(${J(name)})` : null;   // MO-10: the prelude's Solid primitives
      if (!v) throw new CompileError(`${name} from "${d.from}" is not in the scenario prelude`);
      const js = env.lookup(alias)?.kind === "comp" ? cm(alias) : mg(alias);
      out.push(`${pad}const ${js} = ${v};\n${pad}__rt.reg(${J(alias)}, { value: ${js} });`);
    }
    // SV-5a: a class its declaration declares is sent as itself whether or not the program names it: a question the program
    // awaits rejects with it all the same (the program's own boundary is untyped, or another module's)
    for (const d of decls) if (d.k === "import" && !d.typeOnly && !d.resolved && !d.from.startsWith(".") && !this.serverModule(d)) for (const name of unnamedErrors(d)) {
      out.push(`${pad}__rt.jsClass(${errorsNs(d.from)}.${name}, ${J(`${d.from}#${name}`)}${d.declaredErrorFields?.[name] ? `, ${J(d.declaredErrorFields[name])}` : ""});`);
    }
    for (const d of decls) if (d.k === "error") {
      const inner = this.params(env, d.params); const make = `__rt.errorClass(${J(d.name)}, ${J(d.params)}, (${d.params.map(mg).join(", ")}) => ${d.msg ? this.expr(d.msg, inner, { imp: false }) : J(d.name)})`;
      if (env.parent) { out.push(`${pad}const ${mg(d.name)} = ${make};   // R-f-1`); continue; }
      // a module's error class is the module's, created once (by whichever app asks first): a server function's body,
      // hoisted to module level (SF-7a), throws the class an action's catch tests
      this.top.push(`let c$${d.name};\nfunction g$${d.name}(__rt) { const __B = __rt.b; return c$${d.name} ??= ${make}; }`);
      out.push(`${pad}const ${mg(d.name)} = g$${d.name}(__rt);   // R-f-1`);
    }
    for (const d of decls) if (d.k === "context") out.push(`${pad}const ${mg(d.name)} = __rt.context(${J(d.name)}, ${d.dflt ? `() => ${this.expr(d.dflt, env, { imp: false })}` : "null"});   // RG-7: the declaration is the context's identity\n${pad}__rt.reg(${J(d.name)}, { value: ${mg(d.name)} });`);
    for (const d of decls) if (d.k === "fn") out.push(this.fn(d, env, ind));
    for (const d of decls) if (d.k === "component") out.push(this.component(d, env, ind));
    // G7: an action that declares `rejects(…)` hands its failure to its caller's promise, not to the app
    for (const d of decls) if (d.k === "action") out.push(`${pad}const ${mg(d.name)} = __rt.action(function* (${d.params.map(mg).join(", ")}) {\n${this.handler(d.body, this.params(env, d.params), d.params, { imp: true, gen: true }, ind + 1, this.keepIn(d.body, d.params, env, pad + "  ", d.ptypes))}\n${pad}}${d.rejects ? ", true" : ""});\n${pad}__rt.reg(${J(d.name)}, { value: ${mg(d.name)} });`);
    for (const d of decls) if (d.k === "eq" && unwrapServer(d.e)) { const f = this.serverWrapped(d.name, d.e); out.push(`${pad}const ${mg(d.name)} = __rt.serverRef(${J(d.name)}, ${f});   // 12 SF-1d: a wrapped server fn, at module level`); }
    for (const d of decls) if (d.k === "server") { const f = this.serverHoist(d); out.push(`${pad}const ${mg(d.name)} = __rt.serverRef(${J(d.name)}, ${f});   // 12 SF-7a: the call site's (question or request); the function is module-level`); }
    for (const d of valueOrder(decls)) {
      if (d.k !== "eq" || !unwrapServer(d.e)) out.push(this.value(d, env, ind));
    }
    for (const d of decls) if (d.k === "effect") {
      const inner = new Env(env);
      out.push(...this.hoistAll(d.inputs, env, pad));
      out.push(`${pad}__rt.${d.changes ? "effectChanges" : "effect"}(${d.inputs.length}, () => [${d.inputs.map(i => this.expr(i, env, { imp: false })).join(", ")}], ($p) => __rt.untrack(() => {\n${this.keepIn(d.body, [], env)}${this.stmts(d.body, inner, { imp: true, effect: true }, ind + 1, true)}\n${pad}}));   // SC-2: the apply reads σ, untracked`);
    }
    if (!exportsTail) out.push(...this.hoistAll(viewReaders(view), env, pad));
    // E-4 (2026-12-14): a view below a setup call that waits for a peeked prop waits for it too, in a computation of its
    // own: a component in it (a JS one: Formisch's `<Form of={form}>`) reads the instance as it is set up, where a pending
    // read would hold its creator for good (f22; emit.rs)
    // …when the view reads it as it is set up (`viewReaders`: a component's props among them); a setup call made for its
    // effects leaves the view as it is
    const reads = (name: string) => { const walk = (x: unknown): boolean => { if (!x || typeof x !== "object") return false; if (Array.isArray(x)) return x.some(walk); const k = (x as { k?: unknown }).k; if (k === "fn" || k === "serverfn") return false; if (k === "id" && (x as { name: string }).name === name) return true; return Object.values(x).some(walk); }; return viewReaders(view).some(walk); };
    const waits = exportsTail ? [] : decls.flatMap(d => d.k === "eq" && !d.perRow && waitingInstance(d.e, env) && reads(d.name) ? [`__inst$${env.lookup(d.name)!.js}`] : []);
    out.push(exportsTail ? `${pad}return ${exportsTail};` : waits.length ? `${pad}return __rt.after([${waits.join(", ")}], () => ${this.markup(view, env, ind)});` : `${pad}return ${this.markup(view, env, ind)};`);
    return out.join("\n");
  }
  private params(env: Env, ps: string[]) { const e = new Env(env); for (const p of ps) e.vars.set(p, { kind: "val", js: mg(p) }); return e; }

  private value(d: Decl, env: Env, ind: number): string {
    const pad = " ".repeat(ind * 2);
    if (d.k === "provide") {
      const b = d.e.k === "id" ? env.lookup(d.e.name) : undefined;
      const hoisted = b?.kind === "src" ? "" : this.hoistAll([d.e], env, pad).map(x => x + "\n").join("");
      const entry = b?.kind === "src" ? `{ get: ${b.js}, w: ${b.w} }` : `{ get: __rt.memo(null, () => ${this.expr(d.e, env, { imp: false })}) }`;
      return `${hoisted}${pad}__rt.provide(${this.ref(d.name, env, { imp: false })}, ${entry});`;
    }
    const b = env.vars.get((d as { name: string }).name)!;
    if (d.k === "eq" && d.e.k !== "draft") this.updaterClosure(d.name, d.e, env);
    const hoist = d.k === "source" && d.question ? this.hoist(d.name, d.init, env, pad) : d.k === "eq" && d.e.k !== "draft" ? [this.hoist(d.name, d.e, env, pad), this.hoistCatches(d.name, d.e, env, pad)].filter(Boolean).join("\n") : "";
    if (hoist) return hoist + "\n" + this.value1(d, env, ind, b);
    return this.value1(d, env, ind, b);
  }
  /** 07 §3 / R-1: each `await` that is not the equation's result is its own async memo, asked only while the conditions that
   *  reach it hold (E-11, ref/src/awaits.ts); the equation reads it where the `await` was. */
  private hoisted = new Map<Expr, string>(); private hoistSeq = 0;
  /** AC-4, `refresh f`: the calls whose answer is awaited, or is what a `fn` answers, and whether one says what it asks as it
   *  is called. A function declared to answer a promise says it wherever it is read. */
  private asked = new Set<Expr>();
  private asks(e: Extract<Expr, { k: "call" }>, env: Env): boolean {
    if (e.f.k === "member") return this.asked.has(e) && e.f.o.k === "id" && !!env.lookup(e.f.o.name)?.props;
    const b = e.f.k === "id" ? env.lookup(e.f.name) : undefined;
    return b?.asks === "always" || this.asked.has(e) && (!!b?.asks || b?.kind === "fn");
  }
  private hoist(name: string | null, e: Expr, env: Env, pad: string, tail = true): string {
    return nonTailAwaits(e, tail, this.later).map(h => {
      const v = `a$${name ?? ""}$${this.hoistSeq++}`;
      const guards = h.guards.map(g => { const x = this.expr(g.e, env, { imp: false }); return g.nullish ? `(${x}) == null` : g.neg ? `!(${x})` : `(${x})`; });
      // a call that answers later (07 §3): the memo returns its promise, as `u = load(id)`'s does
      const n = h.node; const operand = n.k === "await" ? n.e : n;
      if (n.k === "await") this.asked.add(operand);
      const body0 = this.expr(operand, env, { imp: false, tail: true }); const body = n.k === "call" || n.stream ? body0 : `__rt.awaited(${body0})`;
      this.hoisted.set(n, v);
      const lv = n.k === "await" && n.init ? `__rt.firstPaint(() => ${this.expr(n.init, env, { imp: false })})` : "undefined";
      return `${pad}const ${v} = __rt.memo(${J(name)}, () => ${guards.length ? `(${guards.join(" && ")}) ? ${body} : undefined` : body}, ${this.clientCall(operand, env) ? `__rt.clientQuestion(${lv})` : lv});${name ? `\n${pad}__rt.hoisted(${J(name)}, ${v});` : ""}`;
    }).join("\n");
  }
  /** R-f-4: each catch inside an equation gets one boundary, made once beside it (awaits.ts `innerCatches`). */
  private hoistedCatch = new Map<Expr, string>();
  private hoistCatches(name: string, e: Expr, env: Env, pad: string): string {
    return innerCatches(e, this.later).map(h => {
      const v = `c$${name}$${this.hoistSeq++}`;
      const guards = h.guards.map(g => { const x = this.expr(g.e, env, { imp: false }); return g.nullish ? `(${x}) == null` : g.neg ? `!(${x})` : `(${x})`; });
      const c = h.node; const inner = new Env(env); if (c.name) inner.vars.set(c.name, { kind: "val", js: mg(c.name) });
      const body = this.expr(c.e, env, { imp: false });
      const out = `${pad}const ${v} = __rt.catchMemo(() => ${guards.length ? `(${guards.join(" && ")}) ? ${body} : undefined` : body}, (__e) => __rt.isA(__e, ${this.classes(c.classes, env)}), (${c.name ? mg(c.name) : "__e"}) => ${this.expr(c.alt, inner, { imp: false })});`;
      this.hoistedCatch.set(c, v);
      return out;
    }).join("\n");
  }
  private hoistAll(es: Expr[], env: Env, pad: string): string[] { return es.map(x => this.hoist(null, x, env, pad, false)).filter(Boolean); }
  /** An equation a guess sits over (AC-3): not deferred, not a draft, not a wrapped server fn. */
  private guessedEq(d: Extract<Decl, { k: "eq" }>): boolean { return this.u.optimistic.has(d.name) && !d.deferred && d.e.k !== "draft" && !unwrapServer(d.e); }
  private value1(d: Decl, env: Env, ind: number, b: Bind): string {
    const pad = " ".repeat(ind * 2);
    const prev = b.prev ? `\n${pad}const ${b.prev} = __rt.pre(${b.js});` : "";
    if (d.k === "source") {
      if (!d.question) return `${pad}const [${b.js}, ${b.w}] = __rt.source(${J(d.name)}, __rt.${peeks(d.init) ? "seed" : "untrack"}(() => ${this.expr(d.init, env, { imp: false })})${this.u.optimistic.has(d.name) ? ", true" : d.key !== undefined ? ", false" : ""}${d.key !== undefined ? `, ${J(d.key)}` : ""});\n${pad}__rt.reg(${J(d.name)}, { get: ${b.js}, w: ${b.w} });${prev}`;
      const lv = this.loadingValue(d.init, env);
      const mode = `{ optimistic: ${this.u.optimistic.has(d.name)}, structured: ${this.u.paths.has(d.name)}, record: ${d.init.k === "rec"}, plain: ${this.u.plain.has(d.name)} }`;
      return `${pad}const [${b.js}, ${b.w}] = __rt.question(${J(d.name)}, (__prev) => ${this.expr(d.init, env, { imp: false, tail: true, self: d.name })}, ${lv}, ${mode}${d.key ? `, ${J(d.key)}` : ""});\n${pad}__rt.reg(${J(d.name)}, { get: ${b.js}, w: ${b.w} });${prev}`;
    }
    if (d.k !== "eq") throw new CompileError("unreachable");
    if (b.kind === "val" && d.e.k === "omit") return `${pad}const ${b.js} = ${this.expr(d.e, env, { imp: false })};\n${pad}__rt.reg(${J(d.name)}, { get: () => ${b.js} });`;   // RG-4b: a stable rest view, bound once; a conformance read sees it through an accessor
    if (d.perRow) {                                                                            // RG-2d: the row fn instantiated once per element
      const inner = new Env(env); inner.vars.set(d.perRow.elem, { kind: "val", js: mg(d.perRow.elem) });
      if (d.e.k !== "call") throw new CompileError("unreachable");
      return `${pad}const ${b.js} = __rt.rows(${J(d.name)}, () => ${this.expr(d.perRow.xs, env, { imp: false })}, (${mg(d.perRow.elem)}) => ${this.instantiate(d.e, inner)});\n${pad}__rt.reg(${J(d.name)}, { get: ${b.js} });${prev}`;
    }
    if (this.guessedEq(d)) {                                                                   // AC-3 over an equation: createOptimistic(fn) / createOptimisticStore(fn, seed) — derived, its setter only guesses
      const lv = this.loadingValue(d.e, env);
      const mode = `{ optimistic: true, structured: ${this.u.paths.has(d.name) || !!d.key}, derived: true, record: ${d.e.k === "rec"} }`;
      return `${pad}const [${b.js}, ${b.w}] = __rt.question(${J(d.name)}, (__prev) => ${this.expr(d.e, env, { imp: false, tail: true, self: d.name })}, ${lv}, ${mode}${d.key ? `, ${J(d.key)}` : ""});\n${pad}__rt.reg(${J(d.name)}, { get: ${b.js}, w: ${b.w} });${prev}`;
    }
    const reg = `\n${pad}__rt.reg(${J(d.name)}, { get: ${b.js} });${prev}`;
    if (d.e.k === "draft") {                                                                   // ST-3
      const seed = d.e.seed; if (seed.k !== "pre" || seed.name !== d.name || !seed.init) throw new CompileError("a draft's seed must be `pre self -> seed`");
      const inner = new Env(env); inner.vars.set("d", { kind: "val", js: "v$d" });
      return `${pad}const ${b.js} = __rt.draft(__rt.untrack(() => ${this.expr(seed.init, env, { imp: false })}), (v$d) => {\n${this.draftBody(d.e.body, inner, ind + 1)}\n${pad}});${reg}`;
    }
    const setup = this.setups.get(d.e);
    if (setup) {
      const value = `__rt.untrack(() => ${this.expr(d.e, env, { imp: false })})`;
      if (setup === "native") return `${pad}const ${b.js} = ${value} ?? (() => undefined);${reg}`;
      return `${pad}const __setup$${b.js} = ${value};\n${pad}const ${b.js} = () => __setup$${b.js};${reg}`;
    }
    if (d.e.k === "call" && d.e.f.k === "id" && env.lookup(d.e.f.name)?.kind === "ifn") {
      // E-4 (2026-12-14, after review): given a value that may be pending as the component is set up, made by
      // `__rt.instance` once it answers (as a JS setup call is); its result is the fn's accessor, read through it
      if (waitingInstance(d.e, env)) {
        const [callee, args] = this.instantiateParts(d.e, env);
        return `${pad}const __inst$${b.js} = __rt.instance(() => [${args.join(", ")}], (__a) => ${callee}(...__a));\n${pad}const ${b.js} = __rt.made(__inst$${b.js});${reg}`;
      }
      return `${pad}const ${b.js} = ${this.instantiate(d.e, env)};${reg}`;   // RG-6
    }
    const fx = this.foreign(d, env, b, pad); if (fx !== null) return b.kind === "comp" ? `${fx}\n${pad}__rt.reg(${J(d.name)}, { value: ${b.js} });` : `${fx}${reg}`;
    if (d.key) return `${pad}const ${b.js} = __rt.keyed(${J(d.name)}, ${J(d.key)}, () => ${this.expr(d.e, env, { imp: false, tail: true })}, ${d.e.k === "rec"});${reg}`;
    if (d.e.k === "catch" && !d.deferred) {                                                    // R-f-4 over a tail await: the flight is an inner memo, read through a boundary
      const c = d.e; const inner = new Env(env); if (c.name) inner.vars.set(c.name, { kind: "val", js: mg(c.name) });
      const x = this.expr(c.e, env, { imp: false, tail: true, self: d.name }); const m = `(__e) => __rt.isA(__e, ${this.classes(c.classes, env)})`, a = `(${c.name ? mg(c.name) : "__e"}) => ${this.expr(c.alt, inner, { imp: false })}`;
      const body = c.e.k === "await" ? `__rt.settle(${x}, ${m}, ${a})` : x;                       // a matching rejection is an answer (R-f-4): caught where it is awaited, not by the boundary
      return `${pad}const i$${d.name} = __rt.memo(${J(d.name)}, (__prev) => ${body}, ${this.loadingValue(c.e, env)});\n${pad}const ${b.js} = __rt.catchMemo(() => i$${d.name}(), (__e) => __rt.isA(__e, ${this.classes(c.classes, env)}), (${c.name ? mg(c.name) : "__e"}) => ${this.expr(c.alt, inner, { imp: false })}, i$${d.name});${reg}`;   // its memo: what `refresh` re-asks (AC-4)
    }
    // H-9: a named probe of a path and its inline spelling observe the same verdict.
    if (!d.deferred && d.e.k === "pending") {
      const path = d.e.e.k === "latest" ? d.e.e.e : d.e.e;
      if (path.k === "id" || keyedPath(path)) return `${pad}const ${b.js} = () => ${this.expr(d.e, env, { imp: false })};${reg}`;
    }
    const fn = d.deferred ? "deferred" : "memo";
    return `${pad}const ${b.js} = __rt.${fn}(${J(d.name)}, (__prev) => ${this.expr(d.e, env, { imp: false, tail: true, self: d.name })}, ${this.loadingValue(d.e, env)});${reg}`;
  }
  /** SV-7b: a call into `client` JS — awaited, a client question: Solid's `ssrSource: "client"`, never asked on the server. */
  private clientCall(e: Expr, env: Env): boolean { const f = e.k === "catch" ? e.e : e; return f.k === "call" && f.f.k === "id" && !!env.lookup(f.f.name)?.client; }
  private tailClient(e: Expr, env: Env): boolean {
    let hit = false;
    const walk = (x: unknown): void => { if (hit || !x || typeof x !== "object") return; if (Array.isArray(x)) { x.forEach(walk); return; } const o = x as Record<string, any>; if (o.k === "fn") return; if (o.k === "await" && !this.hoisted.has(o as Expr) && this.clientCall(o.e, env)) { hit = true; return; } Object.values(o).forEach(walk); };
    walk(e); return hit;
  }
  private loadingValue(e: Expr, env: Env): string {                                            // R-7: the first paint of an `await … -> v`; SV-7b: a client question's ssrSource
    const lv = this.loadingValue0(e, env); return this.tailClient(e, env) ? `__rt.clientQuestion(${lv})` : lv;
  }
  private loadingValue0(e: Expr, env: Env): string {
    // A lifted flight owns its first paint, even when its consumer is another memo.
    let init: Expr | undefined;
    const walk = (x: unknown): void => { if (init || !x || typeof x !== "object") return; if (Array.isArray(x)) { x.forEach(walk); return; } const o = x as Record<string, any>; if (o.k === "fn" || this.hoisted.has(o as Expr)) return; if (o.k === "await" && o.init) { init = o.init; return; } Object.values(o).forEach(walk); };
    walk(e);
    return init ? `__rt.firstPaint(() => ${this.expr(init, env, { imp: false })})` : "undefined";
  }
  private draftBody(ss: Stmt[], env: Env, ind: number): string {
    const pad = " ".repeat(ind * 2);
    return ss.map(s => {
      if (s.k === "let") { env.vars.set(s.name, { kind: "val", js: mg(s.name) }); return `${pad}${first(s.e) === s.e ? "const" : "let"} ${mg(s.name)} = ${this.expr(first(s.e), env, { imp: false })};`; }
      if (s.k === "expr") return `${pad}${s.to !== undefined ? `${mg(s.to)} = ` : ""}${this.expr(s.e, env, { imp: false })};`;
      if (s.k === "write") { const path = s.target.path.map(p => typeof p === "string" ? J(p) : this.expr(p, env, { imp: false })); const last = path.pop()!; return `${pad}{ let __t = v$d; ${path.map(k => `__t = (__t[${k}] ??= {});`).join(" ")} __t[${last}] = ${this.expr(s.e, env, { imp: false })}; }`; }
      throw new CompileError(`${s.k} in a draft block`);
    }).join("\n");
  }
  private fn(d: FnDecl, env: Env, ind: number): string {
    if (d.tail.k === "call") this.asked.add(d.tail);
    const pad = " ".repeat(ind * 2);
    const inner = new Env(env);
    for (const p of d.params) inner.vars.set(p.name, { kind: p.ref ? "acc" : "val", js: mg(p.name) });
    const parameters = d.params.map(p => (p.rest ? "..." : "") + mg(p.name)).join(", ");
    // E-9b (2026-12-13): a `ref` parameter takes a getter or a value — a JS caller of the module may pass either (as
    // Solid libraries' `MaybeGetter`) or leave an optional one out; the body reads it through `__rt.refArg`
    const refs = d.params.filter(p => p.ref && !p.rest).map(p => `${mg(p.name)} = __rt.refArg(${mg(p.name)}); `);
    const instance = instantiates(d, this.calculations);
    const fields = factoryFields(d.tail);
    let body: string;
    if (!instance) {
      for (const eq of d.decls) if (eq.k === "eq") inner.vars.set(eq.name, { kind: "acc", js: mg(eq.name) });
      const locals = d.decls.map(eq => eq.k === "eq" ? `const ${mg(eq.name)} = __rt.local(() => ${this.expr(eq.e, inner, { imp: false })}); ` : "").join("");
      if (!d.decls.length || !fields) return `${pad}function ${mg(d.name)}(${parameters}) { ${locals}return ${this.expr(d.tail, inner, { imp: false, tail: true })}; }`;
      body = locals;
    } else {
      body = refs.map(r => `${pad}  ${r.trimEnd()}\n`).join("") + this.block0(d.decls, [], inner, ind + 1).split("\n").filter(l => !/^\s*return null;$/.test(l)).join("\n");
    }
    if (fields) {
      // E-13: a computed key is its import's value, read once here, where the instance is made
      const computed = new Map(d.tail.k === "rec" ? d.tail.fields.flatMap(f => "computed" in f && f.computed ? [[f.key, f.computed] as const] : []) : []);
      const keyOf = (key: string) => computed.has(key) ? this.expr(computed.get(key)!, inner, { imp: false }) : J(key);
      const keys = `[${[...fields.keys()].map(keyOf).join(", ")}]`;
      const getters = [...fields].map(([key, expr]) => {
        const b = expr.k === "id" ? inner.lookup(expr.name) : undefined;
        // RG-6d: a field that only reads a path (`store.errors.value`) is read where it is read, as fresh as what it
        // reads: a memo would add nothing but a value held until Solid's next flush (G-f1, Formisch's `items`)
        const get = b && (b.kind === "acc" || b.kind === "src") ? b.js
          : !instance || isPath(expr) ? `() => ${this.expr(expr, inner, { imp: false })}` : `__rt.memo(null, () => ${this.expr(expr, inner, { imp: false })})`;
        return `${computed.has(key) ? `[${keyOf(key)}]` : J(key)}: ${get}`;
      });
      const record = `{ ${getters.join(", ")} }`;
      const result = instance ? `__rt.lazy(${record}, ${keys}, ${keys})` : `__rt.localRecord(${record})`;
      return `${pad}function ${mg(d.name)}(${parameters}) {\n${body}\n${pad}  return ${result};\n${pad}}`;
    }
    const tb = d.tail.k === "id" ? inner.lookup(d.tail.name) : undefined;
    // RG-6a: a function result is made once: making a closure reads nothing, so a memo of it could never change and would
    // only make a JS caller's one read in a component body a strict read (useNavigate's)
    if (!tb && d.tail.k === "fn") return `${pad}function ${mg(d.name)}(${parameters}) {\n${body}\n${pad}  const __result = ${this.expr(d.tail, inner, { imp: false })};\n${pad}  return () => __result;\n${pad}}`;
    const tail = tb && (tb.kind === "acc" || tb.kind === "src") ? tb.js : `__rt.memo(null, () => ${this.expr(d.tail, inner, { imp: false })})`;
    return `${pad}function ${mg(d.name)}(${parameters}) {\n${body}\n${pad}  return ${tail};\n${pad}}`;
  }
  /** MO-10: `x = f(…)` over a declared primitive — called once (RG-6), a ref argument as an accessor, a value one untracked;
   *  and `y = x[i]` / `x.k` over its result. A `ref` part is bound to the accessor itself, any other part to its value. */
  private foreign(d: Extract<Decl, { k: "eq" }>, env: Env, b: Bind, pad: string): string | null {
    const e = d.e;
    const part = (r: string, p: Shape) => p === "ref" ? r : `() => ${r}`;
    if (e.k === "call" && e.f.k === "id") {
      const f = env.lookup(e.f.name); if (f?.kind !== "jfn") return null;
      const args = e.args.map((a, i) => {
        if (f.sigs?.[i]) return `__rt.signal(__rt.untrack(() => ${this.expr(a, env, { imp: false })}))`;   // MO-10h: a signal of the value, read once
        if (!f.refs![i]) return `__rt.untrack(() => ${this.expr(a, env, { imp: false })})`;
        if (a.k === "id") { const ab = env.lookup(a.name); if (ab && (ab.kind === "acc" || ab.kind === "src")) return ab.js; }
        return `__rt.memo(null, () => ${this.expr(a, env, { imp: false })})`;
      });
      const r = b.inst!; const sh = f.shape!;
      // R-f (2026-12-14): at module setup the call runs as at a JS module's top level, outside hydration's snapshot capture
      const own = (call: string) => f.cleanup ? `__rt.acquire(() => ${call}, "setup")` : call;
      const made = own(env.parent === null ? `__rt.moduleHost(${f.js}, [${args.join(", ")}])` : `${f.js}(${args.join(", ")})`);
      if (sh === "comp") return `${pad}const ${b.js} = ${made};`;                 // MO-11f: the component the factory hands back
      // E-4 (2026-12-14): a value argument that peeks may peek a value still pending in an ancestor's `await`; the
      // arguments are then read by a memo of their own and the instance made by its first reader, under its component,
      // as a peeking seed is (`__rt.instance`, f22)
      // …and (2026-12-14, after review) a result with `ref` parts too: each part read through the instance once it is made
      // (`__inst$x`, which the view waits on)
      if (waitingInstance(e, env)) {
        const inst = `__inst$${b.js}`;
        const through = (k: string | number, p: Shape) => `() => ${inst}()[${J(k)}]${p === "ref" ? "()" : ""}`;
        const parts = typeof sh === "string" ? null : "items" in sh ? sh.items.map((p, i) => [i, p] as const) : sh.fields.map(([k, p]) => [k, p] as const);
        const whole = sh === "ref" ? `__rt.made(${inst})` : !parts || !parts.some(([, p]) => p === "ref") ? inst
          : `__rt.lazy({ ${parts.map(([k, p]) => `${J(String(k))}: ${through(k, p)}`).join(", ")} }, [${parts.map(([k]) => J(k)).join(", ")}], [${parts.map(([k]) => J(k)).join(", ")}])`;
        // (2026-12-15, third review) the arguments as written, evaluated once by the instance's memo, which tracks what they
        // read (compile/setup-first.ts): no second, syntactic list of pending reads
        return `${pad}const ${inst} = __rt.instance(() => [${args.join(", ")}], (__a) => ${own(f.js + "(...__a)")});\n${pad}const ${b.js} = ${whole};`;
      }
      // R-f-5, MO-10f (revised 2026-11-21 after review): the result as a value whose parts are read where they are read
      // …and a result none of whose parts is an accessor is the library's own object, read as it is (2026-11-22): a field
      // read is that field's read on it, its methods are called on it, and a field its declaration leaves out is still there
      const noRef = typeof sh !== "string" && !("items" in sh ? sh.items : sh.fields.map(f => f[1])).includes("ref");
      const whole = typeof sh === "string" ? part(r, sh) : noRef ? part(r, "value") : "items" in sh ? `__rt.lazy(${r}, [${sh.items.map((_, i) => i).join(", ")}], [${sh.items.flatMap((p, i) => p === "ref" ? [i] : []).join(", ")}])` : `__rt.lazy(${r}, [${sh.fields.map(([k]) => J(k)).join(", ")}], [${sh.fields.flatMap(([k, p]) => p === "ref" ? [J(k)] : []).join(", ")}])`;
      return `${pad}const ${r} = ${made};\n${pad}const ${b.js} = ${whole};`;
    }
    if ((e.k === "index" && e.i.k === "lit") || e.k === "member") {
      const ob = e.o.k === "id" ? env.lookup(e.o.name) : undefined; const sh = ob?.shape; if (!ob?.inst || !sh || typeof sh !== "object") return null;
      const key = e.k === "index" ? (e.i as { v: any }).v : e.p;
      const p = "items" in sh ? sh.items[key] : sh.fields.find(f => f[0] === key)?.[1]; if (!p) return null;
      return `${pad}const ${b.js} = ${part(`${ob.inst}[${J(key)}]`, p)};`;
    }
    return null;
  }
  private instantiate(call: Extract<Expr, { k: "call" }>, env: Env): string { const [callee, args] = this.instantiateParts(call, env); return `${callee}(${args.join(", ")})`; }
  private instantiateParts(call: Extract<Expr, { k: "call" }>, env: Env): [string, string[]] {
    const b = env.lookup((call.f as { name: string }).name)!; const f = b.fn!;
    const fixed = f.params.at(-1)?.rest ? f.params.slice(0, -1) : f.params;
    const args = fixed.map((p, i) => {
      const a = call.args[i]; if (!a) return p.ref ? "() => undefined" : "undefined";
      if (p.ref) { if (a.k === "id") { const b = env.lookup(a.name); if (b && (b.kind === "acc" || b.kind === "src")) return b.js; } return `__rt.memo(null, () => ${this.expr(a, env, { imp: false })})`; }
      return `__rt.untrack(() => ${this.expr(a, env, { imp: false })})`;
    });
    if (fixed !== f.params) for (const a of call.args.slice(fixed.length)) {
      const value = a.k === "spread" ? a.e : a;
      args.push(`${a.k === "spread" ? "..." : ""}__rt.untrack(() => ${this.expr(value, env, { imp: false })})`);
    }
    return [b.js, args];
  }
  private component(d: Extract<Decl, { k: "component" }>, env: Env, ind: number): string {
    const pad = " ".repeat(ind * 2);
    const inner = new Env(env); inner.vars.set(d.props, { kind: "val", props: true, js: mg(d.props) });
    return `${pad}function ${cm(d.name)}(${mg(d.props)}) {\n${this.block(d.decls, d.view, inner, ind + 1, undefined, true)}\n${pad}}`;
  }

  // ---- expressions ----
  /** MO-10i: expressions written where a read of a draft needs no copy: handed straight back to the library (a value
   *  written to a draft's path, the callback's result, an argument of a draft's own method), or consumed by an operator
   *  that makes a primitive of them. */
  private raw = new Set<Expr>();
  /** MO-10i: the arguments of a JS fn's call, with the fn's name: a draft read there is lent (`__rt.lend`). */
  private lent = new Map<Expr, string>();
  /** MO-10i: closures written where a JS fn hands their parameters a draft, with those positions. */
  private draftClosures = new Map<Expr, number[]>();
  cleanup = new Map<Expr, boolean>();
  voidArgs = new Set<Expr>();       // EF-7c: other arguments to such a parameter, handed as their void twin
  voidClosures = new Set<Expr>();   // EF-7b: closures passed to a declared `() => void` callback parameter
  /** MO-10i (2026-11-22): where a name is written as a call's whole argument, in the module being emitted: name → (callee's
   *  name, argument index) — how a closure bound to a name is known to be a draft's callback. */
  private argCalls = new Map<string, [string, number][]>();
  /** MO-10i (2026-11-22): a closure bound to `name` that the module gives, by that name, to a call that hands the position
   *  a draft (`setTodos(up)`) is that callback: its parameters there are the draft's (the checker holds the name to that
   *  use alone, `Checker.updaterPositions`). */
  private updaterClosure(name: string, e: Expr, env: Env) {
    if (e.k !== "fn" || !e.params.length) return;
    let found: number[] | undefined;
    for (const [callee, i] of this.argCalls.get(name) ?? []) {
      const ps = env.lookup(callee)?.drafts?.find(([j]) => j === i)?.[1]; if (!ps) continue;
      if (!found) found = ps; else if (JSON.stringify(found) !== JSON.stringify(ps)) return;
    }
    if (found) this.draftClosures.set(e, found);
  }
  /** MO-10i: what an equation's binding keeps of a result's draft parts: a call's result's, an alias's, or the callbacks
   *  of a function part bound to a name. */
  private draftsOfBinding(e: Expr, env: Env): Pick<Bind, "drafts" | "partDrafts"> {
    if (e.k === "call" && e.f.k === "id") { const pd = env.lookup(e.f.name)?.partDrafts; return pd ? { partDrafts: pd } : {}; }
    if (e.k === "id") { const pd = env.lookup(e.name)?.partDrafts; return pd ? { partDrafts: pd } : {}; }
    if (e.k === "member" || e.k === "index") { const d = this.partDraftsOf(e, env); return d ? { drafts: d } : {}; }
    return {};
  }
  /** MO-10i: the draft a read goes through: the draft's name, a path below it, or what a method called on one gives. */
  private draftChain(e: Expr, env: Env): boolean {
    if (e.k === "id") return !!env.lookup(e.name)?.draft;
    if (e.k === "member" || e.k === "index") return this.draftChain(e.o, env);
    if (e.k === "call") return (e.f.k === "member" || e.f.k === "index") && this.draftChain(e.f.o, env);
    return false;
  }
  /** MO-10i: a place of a draft: its name, or a path below it (no call). */
  private draftPlace(e: Expr, env: Env): boolean {
    if (e.k === "id") return !!env.lookup(e.name)?.draft;
    return (e.k === "member" || e.k === "index") && this.draftPlace(e.o, env);
  }
  /** MO-10i: the draft callbacks of a function part read off a result, `st[1]` or `st.set`. */
  private partDraftsOf(f: Expr, env: Env): [number, number[]][] | undefined {
    if (f.k !== "member" && f.k !== "index") return undefined;
    const key = f.k === "member" ? f.p : litKey(f.i);
    if (f.o.k !== "id" || key === undefined) return undefined;
    const pd = env.lookup(f.o.name)?.partDrafts;
    return pd && Object.prototype.hasOwnProperty.call(pd, key) ? pd[key] : undefined;
  }
  /** An expression's value. MO-10i (ruled 2026-11-22): a library's draft is a place, not a value, so a read of one — its
   *  name, a path below it, what a method called on it gives — is a copy (`__rt.copy`), wherever its value could be kept:
   *  what `.rx` holds of a draft is never the library's own object. Not where it is handed straight back to the library,
   *  or consumed by an operator that makes a primitive of it (`raw`). */
  expr(e: Expr, env: Env, ctx: Ctx): string {
    if (!ctx.imp && e.k === "call" && this.hoisted.has(e)) return `${this.hoisted.get(e)}()`;   // 07 §3: a lifted call that answers later
    if (this.voidArgs.has(e)) { this.voidArgs.delete(e); try { return `__rt.voided(${this.expr(e, env, ctx)})`; } finally { this.voidArgs.add(e); } }   // EF-7c
    if ((e.k === "member" || e.k === "index") && e.o.k === "id" && (e.k === "member" ? e.p : litKey(e.i)) === "currentTarget") {
      const t = env.lookup(e.o.name)?.target;
      if (t) { t.used = true; return `__rt.untrack(${t.name})`; }
    }
    // SC-2: an imperative read includes the getter. Keep methods attached
    // to their receiver and never lift a yield/await into a sync closure.
    if (ctx.imp && !ctx.untracked && (e.k === "member" || e.k === "index" || e.k === "use" ||
      e.k === "call" && (e.f.k === "member" || e.f.k === "index")) && !this.hasAwait(e)) {
      return `__rt.untrack(() => ${this.expr(e, env, { ...ctx, untracked: true })})`;
    }
    const x = this.expr0(e, env, ctx);
    if (this.raw.has(e) || !this.draftChain(e, env)) return x;
    // a JS fn called with a read of a draft is lent a copy (in a development build one that refuses to be changed: a
    // change to it would be lost, MO-10i); its `draft` parameters are given the draft itself (`raw`)
    const to = this.lent.get(e);
    return to !== undefined ? `__rt.lend(${x}, ${JSON.stringify(to)})` : `__rt.copy(${x})`;
  }
  private expr0(e: Expr, env: Env, ctx: Ctx): string {
    const sub: Ctx = { ...ctx, tail: false };
    const go = (x: Expr) => this.expr(x, env, sub);
    const rawGo = (x: Expr) => { this.raw.add(x); return go(x); };
    switch (e.k) {
      case "lit": return literal(e.v);
      case "id": return this.ref(e.name, env, ctx);
      case "pre": {
        const init = e.init ? this.expr(e.init, env, sub) : "undefined";
        if (ctx.self === e.name) return `__rt.preOr(__prev, () => ${init})`;            // the equation's own: the memo's previous value
        const b = env.lookup(e.name); if (!b?.prev) throw new CompileError(`pre ${e.name}: no companion memo`);
        return `__rt.preOr(${b.prev}(), () => ${init})`;
      }
      case "peek": return `__rt.untrack(() => ${go(e.e)})`;
      case "await": {
        if (this.hoisted.has(e)) return `${this.hoisted.get(e)}()`;
        if (ctx.imp) return ctx.passThrough === e ? "__rt.awaited(" + go(e.e) + ")" : ctx.gen ? `(yield __rt.awaited(${ctx.held?.has(e.e) ? `__h.take(${go(e.e)})` : go(e.e)}))` : ctx.async ? `(await __rt.awaited(${go(e.e)}))` : go(e.e);
        if (!ctx.tail) throw new CompileError("`await` outside an equation's result position is not lowered yet");
        this.asked.add(e.e);
        return e.stream ? go(e.e) : `__rt.awaited(${go(e.e)})`;                                      // the memo returns the flight (R-1): a stream for `await*`, else its one answer
      }
      case "latest": return `__rt.latest(() => ${this.expr(e.e, env, { ...ctx, imp: false })})`;   // R-12: Solid's latest — of a value that never had one it throws, in a handler too (S-solid-28)
      case "pending": return `__rt.isPending(() => ${go(e.e)})`;
      case "if": return `(${rawGo(e.c)} ? ${this.expr(e.t, env, ctx)} : ${this.expr(e.f, env, ctx)})`;
      case "throw": return `__rt.throw(${go(e.e)})`;                                          // R-f-3
      case "catch": {                                                                           // R-f-4: over a sync value, or the tail await's promise/stream
        if (!ctx.imp && this.hoistedCatch.has(e)) return `${this.hoistedCatch.get(e)}()`;
        if (ctx.imp && this.hasAwait(e.e)) throw new CompileError("`await … catch` inside an expression of imperative scope (AWAIT_IN_EXPRESSION, AC-1)");
        const inner = new Env(env); if (e.name) inner.vars.set(e.name, { kind: "val", js: mg(e.name) });
        if (!ctx.imp && ctx.tail && e.e.k === "await") {
          const match = `(__e) => __rt.isA(__e, ${this.classes(e.classes, env)})`;
          const alt = `(${e.name ? mg(e.name) : "__e"}) => ${this.expr(e.alt, inner, sub)}`;
          return `__rt.tryCatch(() => __rt.settle(${this.expr(e.e, env, ctx)}, ${match}, ${alt}), ${match}, ${alt})`;
        }
        return `__rt.${ctx.imp ? "tryCatch" : "catchRead"}(() => ${this.expr(e.e, env, sub)}, (__e) => __rt.isA(__e, ${this.classes(e.classes, env)}), (${e.name ? mg(e.name) : "__e"}) => ${this.expr(e.alt, inner, sub)})`;
      }
      case "tpl": return `(${e.parts.map(p => typeof p === "string" ? J(p) : `__rt.fmt(${rawGo(p)})`).join(" + ") || '""'})`;
      case "member": return `${rawGo(e.o)}?.${e.p}`;
      case "index": return `${rawGo(e.o)}?.[${rawGo(e.i)}]`;                                 // a key is a primitive
      case "stylemap": return this.classMap(e.css, e.line);                                  // 07 CSS-5
      case "call": {
        if (e.f.k === "id" && e.f.name === "until" && !env.lookup("until") && e.args[0]?.k === "fn") { const p = e.args[0]; return `__rt.until(() => ${this.expr(p.body, env, { imp: false, dyn: ctx.dyn })})`; }   // AC-6: Solid's until; the predicate is reactive scope
        if (e.f.k === "id" && (e.f.name === "onSettled" || e.f.name === "onFlush") && !env.lookup(e.f.name)) return `__rt.${e.f.name}(${e.args.map(go).join(", ")})`;   // EF-7, EF-8: Solid's own
        // MO-10i: the closures this call hands a library's draft
        for (const [i, ps] of e.f.k === "id" ? env.lookup(e.f.name)?.drafts ?? [] : this.partDraftsOf(e.f, env) ?? []) { const a = e.args[i]; if (a?.k === "fn") this.draftClosures.set(a, ps); }
        // a method of a draft is the library's own: what it is given goes straight back to it; a builtin that answers a
        // primitive keeps nothing
        if (((e.f.k === "member" || e.f.k === "index") && this.draftChain(e.f.o, env)) || (e.f.k === "id" && SCALAR_BUILTINS.has(e.f.name) && !env.lookup(e.f.name))) for (const a of e.args) this.raw.add(a);
        // a closure written for one of a draft's own methods (`d.items.forEach((row) => { … })`) is called by it with
        // places of the draft: its parameters are read as copies, as the draft is (closed 2026-11-22)
        if ((e.f.k === "member" || e.f.k === "index") && this.draftChain(e.f.o, env)) for (const a of e.args) if (a.k === "fn" && !this.draftClosures.has(a)) this.draftClosures.set(a, a.params.map((_, i) => i));
        // MO-10i (2026-11-22): a JS fn's `draft` parameter is given the draft itself; its other arguments are lent
        if (e.f.k === "id") { const f = env.lookup(e.f.name); if (f?.jsFn) e.args.forEach((a, i) => { if (f.draftArgs?.includes(i)) this.raw.add(a); else this.lent.set(a, (e.f as { name: string }).name); }); }
        this.raw.add(e.f);
        const callee = e.f.k === "member" ? `${rawGo(e.f.o)}?.${e.f.p}` : this.expr(e.f, env, { ...sub, untracked: true });
        // (2026-12-15) a closure called where it stands is that closure, called: `(() => x)()`, not `() => x()`
        const called = `${e.f.k === "fn" ? `(${callee})` : !ctx.imp && this.asks(e, env) ? `__rt.asks(${callee})` : callee}${e.opt ? "?." : ""}(${e.args.map(go).join(", ")})`;
        const result = ctx.imp && e.f.k === "id" && env.lookup(e.f.name)?.kind === "ifn" ? `__rt.detached(() => ${called}())` : called;
        return this.cleanup.has(e) ? `__rt.acquire(() => ${result}${this.cleanup.get(e) ? "" : `, "manual"`})` : result;
      }
      case "arr": return `[${e.items.map(i => i.k === "spread" ? `...${go(i.e)}` : go(i)).join(", ")}]`;
      case "rec": return `({ ${e.fields.map(f => "spread" in f ? `...${go(f.spread)}` : f.computed ? `[${go(f.computed)}]: ${go(f.v)}` : `${J(f.key)}: ${go(f.v)}`).join(", ")} })`;   // E-13: a computed key
      case "fn": {
        const inner = this.params(env, e.params); const ps = e.params.map((p, i) => (e.rest && i === e.params.length - 1 ? "..." : "") + mg(p)).join(", ");
        { const ds = this.draftClosures.get(e); if (ds) { for (const j of ds) { const p = e.params[j]; if (p !== undefined) inner.vars.set(p, { kind: "val", js: mg(p), draft: true }); } this.raw.add(e.body); } }   // MO-10i: the parameters a library hands its draft; what the callback gives back is the library's
        if (!e.stmts && e.body.k === "call" && e.body.f.k === "id" && inner.lookup(e.body.f.name)?.kind === "ifn")
          return `(${ps}) => ${this.instantiate(e.body, inner)}`;
        if (e.stmts) {
          const action = !!inferredAction(e.stmts), gen = action || this.hasAwait(e.stmts);
          const keep = this.keepIn(e.stmts, e.params, env, "", e.ptypes);
          const binding = e.stmts.at(-2), ret = e.stmts.at(-1);
          const passThrough = !action && binding?.k === "let" && !this.keeps.has(binding) && ret?.k === "return" &&
            ret.e?.k === "id" && ret.e.name === binding.name ? binding.e : undefined;
          const body = this.handler(e.stmts, inner, e.params, { imp: true, gen, passThrough, dyn: ctx.dyn, effect: ctx.effect }, 0, keep);
          return gen ? `__rt.${action ? "action" : "task"}(function* (${ps}) {\n${body}\n})` : `(${ps}) => {\n${body}\n}`;
        }
        const captures = this.targetParams(inner, e.params);
        const body = this.expr(e.body, inner, { imp: ctx.imp, dyn: ctx.dyn, effect: ctx.effect });
        const held = captures() + e.params.filter((p, i) => this.fnKeeps.get(e)?.has(p) && !scalarType(e.ptypes?.[i])).map(p => `${mg(p)} = __rt.keep(${mg(p)});\n`).join("");
        if (this.voidClosures.has(e)) return `(${ps}) => {\n${held}${body};\n}`;   // EF-7b: the declared callback answers void
        if (held) return `(${ps}) => {\n${held}return ${body};\n}`;   // SC-2d
        return `(${ps}) => ${body}`;
      }
      case "use": return `__rt.useGet(${this.ref(e.name, env, { imp: false, dyn: ctx.dyn })}, __o)`;
      case "bin": {
        if (e.op !== "??" && e.op !== "||" && e.op !== "&&") { this.raw.add(e.l); this.raw.add(e.r); }   // MO-10i: an operator that makes a primitive keeps nothing of what it reads
        // 02 E-6a: against a written `null` or `undefined`, a loose test is JavaScript's own
        if ((e.op === "==" || e.op === "!=") && (nothing(e.l) || nothing(e.r))) return `(${go(e.l)} ${e.op} ${go(e.r)})`;
        if (e.op === "==" || e.op === "===") return `__rt.eq(${go(e.l)}, ${go(e.r)})`;
        if (e.op === "!=" || e.op === "!==") return `!__rt.eq(${go(e.l)}, ${go(e.r)})`;
        return `(${go(e.l)} ${e.op} ${go(e.r)})`;
      }
      case "un": return `(${e.op === "typeof" ? "typeof " : e.op}${rawGo(e.e)})`;
      case "draft": throw new CompileError("a draft is an equation's whole expression");
      case "spread": return `...${go(e.e)}`;
      case "omit": return `__rt.omit(${[go(e.e), ...e.keys.map(k => J(k))].join(", ")})`;   // RG-4b: Solid's live view
    }
  }
  private ref(name: string, env: Env, ctx: Ctx): string {
    if (ctx.effect && /^\$\d+$/.test(name)) return `$p[${name.slice(1)}]`;
    const b = env.lookup(name);
    if (!b) {
      if (name === PROMISE_ALL) return "Promise.all";
      if (BUILTINS.has(name)) return `__B.${name}`;
      if (ctx.dyn) return name === "log" ? "__B.log" : ctx.imp ? `__rt.dget(${J(name)})` : `__rt.dget(${J(name)}, true)`;
      if (name === "log" && ctx.imp) return "__B.log";
      throw new CompileError(`unbound ${name}`);
    }
    if (b.kind === "acc" || b.kind === "src") return ctx.imp ? `__rt.snapshot(${b.js})` : `${b.js}()`;
    return b.js;                                                                                // a component value is the compiled component (MO-11c)
  }
  /** R-f-4: error class names → a JS array of their values; `undefined`: every failure. */
  private classes(names: string[] | undefined, env: Env): string { return names ? `[${names.map(n => n === "Error" ? "Error" : n === "Panic" ? "__rt.PANIC" : this.ref(n, env, { imp: false })).join(", ")}]` : "undefined"; }
  private hasAwait(ss: unknown): boolean { const s = JSON.stringify(ss); return s.includes('"k":"await"'); }

  // ---- imperative scope ----
  /** SC-2d: the values this body keeps past an `await` or in a closure that runs later (src/kept.ts). Its parameters are
   *  copied as it starts; `stmts` copies each `let` and each loop's list. */
  private keeps = new Set<Stmt>();
  private fnKeeps = new Map<Expr, Set<string>>();
  keepIn(ss: Stmt[], params: string[], env: Env, pad = "", types?: (string | undefined)[]): string {
    const k = kept(ss, params, n => !!env.lookup(n));
    for (const s of k.sites) if (s.k !== "let" && s.k !== "expr" || !flat(s.e)) this.keeps.add(s);
    for (const [f, ps] of k.fns) this.fnKeeps.set(f, ps);
    return params.filter((p, i) => k.params.has(p) && !scalarType(types?.[i])).map(p => `${pad}${mg(p)} = __rt.keep(${mg(p)});\n`).join("");
  }
  private targetId = 0;
  private targetParams(inner: Env, params: string[]) {
    const captures = params.map(p => {
      const target = { name: "__target" + this.targetId++, used: false };
      inner.vars.get(p)!.target = target;
      return { p, target };
    });
    return () => captures.filter(c => c.target.used).map(({ p, target }) =>
      `const ${target.name} = __rt.eventTarget(${mg(p)});\n`).join("");
  }
  private handler(ss: Stmt[], inner: Env, params: string[], ctx: Ctx, ind: number, keep: string) {
    const captures = this.targetParams(inner, params);
    const body = this.stmts(ss, inner, ctx, ind);
    return captures() + keep + body;
  }
  stmts(ss: Stmt[], env0: Env, ctx: Ctx, ind: number, returnLast = false): string {
    if (ctx.gen && !ctx.held) {                                                                  // AC-1o: a body that awaits owns the answers it holds
      const held = heldAnswers(ss), pad = " ".repeat(ind * 2);
      if (!held.size) return this.stmts(ss, env0, { ...ctx, held }, ind, returnLast);
      return `${pad}const __h = __rt.holds();\n${pad}try {\n${this.stmts(ss, env0, { ...ctx, held }, ind + 1, returnLast)}\n${pad}} finally {\n${pad}  __h.end();\n${pad}}`;
    }
    const own = (x: Expr, js: string) => ctx.held?.has(x) ? `__h.own(${js})` : js;
    const env = new Env(env0); const pad = " ".repeat(ind * 2);
    const out: string[] = [];
    ss.forEach((s, i) => {
      const e = (x: Expr) => this.expr(x, env, { ...ctx, tail: false });
      const c = (s.k === "let" || s.k === "expr") && s.e.k === "catch" && s.e.e.k === "await" ? s.e : null;
      if (c && (s.k === "let" || s.k === "expr")) {                                             // AC-1 / R-f-4: a statement-level `await … catch` is a try around the await
        const v = s.k === "let" ? mg(s.name) : s.to !== undefined ? mg(s.to) : null; const set = (x: string) => `${pad}  ${v ? `${v} = ` : ""}${x};`;
        const h = new Env(env); if (c.name) h.vars.set(c.name, { kind: "val", js: mg(c.name) });
        const ev = c.name ? mg(c.name) : "__e";
        out.push(`${s.k === "let" ? `${pad}let ${v};\n` : ""}${pad}try {\n${set(e(c.e))}\n${pad}} catch (${ev}) {\n${pad}  if (!__rt.isA(${ev}, ${this.classes(c.classes, env)})) throw ${ev};\n${set(this.expr(c.alt, h, { ...ctx, tail: false }))}\n${pad}}`);
        if (v && this.keeps.has(s)) out.push(`${pad}${v} = __rt.keep(${v});`);
        if (s.k === "let") env.vars.set(s.name, { kind: "val", js: v! });
        return;
      }
      switch (s.k) {
        // 07 §5a: a local that changes is declared with the value it starts with
        case "let": this.updaterClosure(s.name, first(s.e), env); { const v = e(first(s.e)); out.push(`${pad}let ${mg(s.name)} = ${own(s.e, this.keeps.has(s) ? `__rt.keep(${v})` : v)};`); } env.vars.set(s.name, { kind: "val", js: mg(s.name), target: s.e.k === "id" ? env.lookup(s.e.name)?.target : undefined }); break;
        case "expr":
          if (s.to !== undefined) { const v = e(s.e); out.push(`${pad}${mg(s.to)} = ${own(s.e, this.keeps.has(s) ? `__rt.keep(${v})` : v)};`); break; }
          this.raw.add(s.e); out.push(`${pad}${returnLast && i === ss.length - 1 ? "return " : ""}${e(s.e)};`); break;   // MO-10i: its value is dropped, or is the callback's result
        case "return": if (s.e) this.raw.add(s.e); out.push(`${pad}return${s.e ? " " + e(s.e) : ""};`); break;   // MO-10i: a draft is named only in its own callback, whose result is the library's
        case "throw": out.push(`${pad}throw ${e(s.e)};`); break;
        case "write": case "optimistic": {
          for (const p of s.target.path) if (typeof p !== "string") this.raw.add(p);          // a key is a primitive
          const keys = `[${s.target.path.map(p => typeof p === "string" ? J(p) : e(p)).join(", ")}]`;
          if (s.k === "write" && s.target.path.length && !s.target.ctx && env.lookup(s.target.name)?.draft) this.raw.add(s.e);   // MO-10i: a value written to a path of a draft goes straight back to the library
          const v = e(s.e);
          if (ctx.dyn && !s.target.ctx && !env.lookup(s.target.name)) { out.push(`${pad}__rt.dset(${J(s.target.name)}, ${keys}, ${v}, ${s.k === "optimistic"});`); break; }
          { const b = s.target.ctx || s.k !== "write" || !s.target.path.length ? undefined : env.lookup(s.target.name);   // MO-10i: a library's draft, written along its path
            if (b && b.kind === "val" && !b.w) {
              const segs = s.target.path.map(p => `[${typeof p === "string" ? J(p) : e(p)}]`);
              // W-6: \`d.n := v => v + 1\` applies it, the place evaluated once (the object up to the last key, then the key)
              if (s.e.k === "fn" && !s.e.stmts && s.e.params.length === 1) { const last = s.target.path[s.target.path.length - 1]; out.push(`${pad}{\n${pad}  const __o$d = ${b.js}${segs.slice(0, -1).join("")};\n${pad}  const __k$d = ${typeof last === "string" ? J(last) : e(last)};\n${pad}  __o$d[__k$d] = (${v})(__o$d[__k$d]);\n${pad}}`); break; }
              out.push(`${pad}${b.js}${segs.join("")} = ${v};`); break; } }
          let w: string;
          if (s.target.ctx) w = `__rt.use(${this.ref(s.target.name, env, { imp: false, dyn: ctx.dyn })}, __o).w`;
          else { const b = env.lookup(s.target.name); if (!b?.w) throw new CompileError(`W-1: ${s.target.name} is not a source`); w = b.w; }
          out.push(`${pad}${s.k === "optimistic" ? `${w}.guess(${v}${s.target.path.length ? `, ${keys}` : ""})` : s.target.path.length ? `${w}.path(${keys}, ${v})` : `${w}.set(${v})`};`);
          break;
        }
        case "refresh": { const b = env.lookup(s.name); if (b?.kind === "val" || b?.kind === "fn") { out.push(`${pad}__rt.reask(${b.js});`); break; } out.push(`${pad}__rt.refresh(${J(s.name)}, ${b ? b.js : `__rt.lookup(${J(s.name)}).get`});`); break; }
        case "affects": { const b = env.lookup(s.name); out.push(`${pad}__rt.affects(${b ? b.js : `__rt.lookup(${J(s.name)}).get`});`); break; }
        case "action": out.push(`${pad}__rt.action(function* () {\n${this.stmts(s.body, env, { imp: true, gen: true, dyn: ctx.dyn }, ind + 1)}\n${pad}})();`); break;
        case "for": {                                                                        // 07 §5: a loop of imperative scope; its variable is a constant of each turn
          const place = this.draftPlace(s.e, env); if (place) this.raw.add(s.e);              // MO-10i: a turn of a loop over a path of a draft is a place of that draft
          const x = e(s.e); const inner = new Env(env); inner.vars.set(s.name, { kind: "val", js: mg(s.name), ...(place ? { draft: true } : {}) });
          out.push(`${pad}for (const ${mg(s.name)} of [...${this.keeps.has(s) ? `__rt.keep(${x})` : x}]) {\n${this.stmts(s.body, inner, ctx, ind + 1)}\n${pad}}`); break;   // the loop visits what `e` holds when it starts (07 §5)
        }
        case "sif": this.raw.add(s.c); out.push(`${pad}if (${e(s.c)}) {\n${this.stmts(s.t, env, ctx, ind + 1)}\n${pad}} else {\n${this.stmts(s.f, env, ctx, ind + 1)}\n${pad}}`); break;
        case "try": {
          let t = `${pad}try {\n${this.stmts(s.body, env, ctx, ind + 1)}\n${pad}}`;
          if (s.handler) { const h = new Env(env); if (s.catchName) h.vars.set(s.catchName, { kind: "val", js: mg(s.catchName) }); const v = s.catchName ? mg(s.catchName) : "__e"; t += ` catch (${v}) {\n${s.catchClasses ? `${pad}  if (!__rt.isA(${v}, ${this.classes(s.catchClasses, env)})) throw ${v};   // R-f-6: a typed catch rethrows other classes\n` : ""}${this.stmts(s.handler, h, ctx, ind + 1)}\n${pad}}`; }
          if (s.fin) t += ` finally {\n${this.stmts(s.fin, env, ctx, ind + 1)}\n${pad}}`;
          out.push(t); break;
        }
      }
    });
    return out.join("\n");
  }

  // ---- views: JSX, which Solid's compiler (@solidjs/compiler) lowers for the DOM, the server and the test renderer ----
  /** A view: a fragment of children. Text is a string child; `{e}` is `{__rt.show(e)}` (a value is formatted, a view is
   *  inserted); control flow is Solid's components. What is a hole, a scope or a memo is the compiler's to decide. */
  markup(ms: Markup[], env: Env, ind: number): string { return ms.length ? `<>${ms.map(m => this.child(m, env, ind)).join("")}</>` : "null"; }   // an empty view is null, not `<></>` (an empty array loses its slot in the universal renderer: DV-13)
  /** A region's body as a child: its declarations, then its view (a function body, so it is owned where it is called). */
  private regionFn(decls: Decl[], view: Markup[], env: Env, ind: number, param = "", bind?: (e: Env) => string): string {
    const pad = " ".repeat(ind * 2);
    const inner = new Env(env); const pre = bind ? bind(inner) : "";
    return `(${param}) => {\n${pre}${this.block(decls, view, inner, ind + 1)}\n${pad}}`;
  }
  private region(decls: Decl[], view: Markup[], env: Env, ind: number): string { return `{(${this.regionFn(decls, view, env, ind)})()}`; }
  private attr(name: string, e: Expr, env: Env): string {
    if (name === "...") return `{...${this.expr(e, env, { imp: false })}}`;
    let value = this.expr(e, env, { imp: isHandler(name), untracked: name === "ref" });
    // Component refs must be values, even for optional member accesses.
    if (name === "ref" && e.k !== "fn") value = `__rt.untrack(() => ${value})`;
    return `${name}={${value}}`;
  }
  private child(m: Markup, env: Env, ind: number): string {
    const re: Ctx = { imp: false };
    const pad = " ".repeat((ind + 1) * 2);
    switch (m.k) {
      case "text": return `{${J(m.s)}}`;
      case "style": return "";                                                                 // CSS-4: removed; the stylesheet is the module's
      case "read": return viewValue(m.e, env) ? `{${this.expr(m.e, env, re)}}` : `{__rt.show(${this.expr(m.e, env, re)})}`;
      case "el": {
        if (m.tag === "") return this.markup(m.children, env, ind);
        const by = appliedBy(m);   // RG-4e: `Dyn` applies the component the value is at the time
        if (by || /^[A-Z]/.test(m.tag)) {
          const dot = m.tag.indexOf("."); const head = dot > 0 && !env.lookup(m.tag) ? env.lookup(m.tag.slice(0, dot)) : undefined;   // MO-11q: `<Dialog.Root>`, a member of a declared JS object
          const b = by ? { kind: "comp" as const, js: "__rt.Dyn" } : head ? { kind: "comp" as const, js: `${head.js}${m.tag.slice(dot)}`, shape: "comp" as const } : env.lookup(m.tag); if (b?.kind !== "comp") throw new CompileError(`unknown component ${m.tag}`);
          const attrs = m.attrs.map(a => " " + (a.e === by ? `$c={() => ${this.expr(by, env, re)}}` : this.attr(a.name, a.e, env))).join("");
          const named = m.children.filter((c): c is Extract<Markup, { k: "mview" }> => c.k === "mview" && !!c.prop);   // MO-11k: named render props are attributes
          const kids = m.children.filter(c => !(c.k === "mview" && c.prop));
          const props = attrs + named.map(v => ` ${v.prop}={${this.regionFn(v.decls, v.body, env, ind + 1, v.params.map(mg).join(", "), e => { for (const p of v.params) e.vars.set(p, { kind: "val", js: mg(p) }); return ""; })}}`).join("");
          return kids.length ? `<${b.js}${props}>${kids.map(c => this.child(c, env, ind + 1)).join("")}</${b.js}>` : `<${b.js}${props} />`;
        }
        let attrs = m.attrs.map(a => " " + (a.name === "class" && this.styleHash ? `class={${a.e.k === "lit" && typeof a.e.v === "string" ? J(`${a.e.v} ${this.styleHash}`) : `__rt.scopedClass(${this.expr(a.e, env, { imp: false })}, ${J(this.styleHash)})`}}` : this.attr(a.name, a.e, env))).join("");
        if (this.styleHash && !m.attrs.some(a => a.name === "class")) attrs += ` class=${J(this.styleHash)}`;   // CSS-2: every HTML element of the view
        return VOID_TAGS.has(m.tag) ? `<${m.tag}${attrs} />` : `<${m.tag}${attrs}>${m.children.map(c => this.child(c, env, ind + 1)).join("")}</${m.tag}>`;
      }
      case "mif": {
        const test = narrows(m.c), name = test?.name ?? "", of = name ? env.lookup(name) : undefined, source = of?.kind === "acc" || of?.kind === "src" ? of : undefined;
        // RG-1c: a test against nothing: the branch where the name is something is the one the region opens
        if (source && test?.nothing) {
          const [some, someDecls, none, noneDecls] = test.then ? [m.t, m.tDecls, m.f, m.fDecls] : [m.f, m.fDecls, m.t, m.tDecls];
          if (mayReadLate(someDecls, some, env)) {
            const on = this.regionFn(someDecls, some, env, ind + 1, "__item", e => { e.vars.set(name, { kind: "acc", js: `n$${name}`, w: source.w }); return `${pad}  const n$${name} = __item;\n`; });
            return `<__rt.Shown when={${this.ref(name, env, re)}} is={(v) => v ${test.nothing[0]} ${literal(test.nothing[1])}} fallback={(${this.regionFn(noneDecls, none, env, ind + 1)})()}>{${on}}</__rt.Shown>`;
          }
        }
        const narrowed = m.c.k === "id" ? source : undefined;
        const t = this.regionFn(m.tDecls, m.t, env, ind + 1, "__item", e => { if (!narrowed) return ""; e.vars.set(name, { kind: "acc", js: `n$${name}`, w: narrowed.w }); return `${pad}  const n$${name} = __item;\n`; });
        const show = narrowed && mayReadLate(m.tDecls, m.t, env) ? "__rt.Shown" : "Show";      // RG-1c: what it narrows is read as it last was once the region is gone
        return `<${show} when={${this.expr(m.c, env, re)}} fallback={(${this.regionFn(m.fDecls, m.f, env, ind + 1)})()}>{${t}}</${show}>`;
      }
      case "mview": {                                                                         // MO-11k: the render prop, an arrow over the view
        const body = this.regionFn(m.decls, m.body, env, ind + 1, m.params.map(mg).join(", "), e => { for (const p of m.params) e.vars.set(p, { kind: "val", js: mg(p) }); return ""; });
        return `{${body}}`;
      }
      case "mfor": {
        const body = this.regionFn(m.decls, m.body, env, ind + 1, mg(m.name), e => { e.vars.set(m.name, { kind: "val", js: mg(m.name) }); return ""; });
        const key = componentKeyOf(m);                                                          // RG-2e
        return `<For each={${key ? `[__rt.key(${this.expr(key.e, env, re)}, ${JSON.stringify(key.tag)})]` : this.expr(m.xs, env, re)}}>{${body}}</For>`;
      }
      case "loading": {
        const on = m.on ? ` on={${this.expr(m.on, env, re)}}` : "";
        return `<Loading${on} fallback={${this.markup(m.fallback, env, ind + 1)}}>${this.region(m.decls, m.body, env, ind + 1)}</Loading>`;
      }
      case "portal": {                                                                          // RG-8: Solid's Portal (the web's, or the test renderer's)
        const to = m.to ? ` mount={${this.expr(m.to, env, re)}}` : "";
        return `<__rt.Portal${to}>${this.region(m.decls, m.body, env, ind + 1)}</__rt.Portal>`;
      }
      case "errored": {
        const fbEnv = new Env(env); if (m.errName) fbEnv.vars.set(m.errName, { kind: "acc", js: mg(m.errName) });
        // 10 SV-7c: `__rt.fallback` marks the fallback's owner, so a development build's hydration check leaves its texts
        // alone (a failure crosses redacted, SV-5b: its message may differ by design)
        const fallback = `fallback={__rt.fallback((${m.errName ? mg(m.errName) : "__err"}) => ${this.markup(m.fallback, fbEnv, ind + 1)})}`;
        const body = this.region(m.decls, m.body, env, ind + 1);
        return m.classes ? `<__rt.TypedErrored classes={${this.classes(m.classes, env)}} ${fallback}>${body}</__rt.TypedErrored>` : `<Errored ${fallback}>${body}</Errored>`;   // R-f-4: a typed boundary passes other classes up
      }
    }
  }
}

/** MO-11f, MO-11j: an equation bound from a declared factory's call is a component (`Router = createRouter(…)`). */
export function madeComponent(p: Program, name: string, declarations?: Map<string, JsDecl[]>): boolean {
  const d = p.decls.find(x => x.k === "eq" && x.name === name); if (!d || d.k !== "eq" || d.e.k !== "call" || d.e.f.k !== "id") return false;
  const g = d.e.f.name;
  for (const i of p.decls) if (i.k === "import" && i.declared) { const n = i.names.find(x => x.alias === g); if (n) return declarations?.get(i.declared)?.some(x => x.kind === "fn" && x.name === n.name && x.shape === "comp") ?? false; }
  return false;
}

/** RG-4b: `{a, ...rest} = p` over a plain (non-accessor) local value: the rest is Solid's live `omit` view of it, as stable as
 *  `p` itself. An exported equation keeps the accessor ABI. */
function stableView(d: Extract<Decl, { k: "eq" }>, env: Env): boolean {
  if (d.exported || d.deferred || d.key !== undefined || d.perRow || d.e.k !== "omit" || d.e.e.k !== "id") return false;
  return env.lookup(d.e.e.name)?.kind === "val";
}

/** SV-5a: the error classes an import's declaration declares that the import does not name. */
function unnamedErrors(d: { names: { name: string }[]; declaredErrors?: string[] }): string[] {
  return (d.declaredErrors ?? []).filter(e => !d.names.some(n => n.name === e));
}
/** SV-5a: the namespace a declared JS module's unnamed error classes are read from, one per module specifier. */
function errorsNs(from: string): string {
  return "w$$errors$" + [...from].map(c => /[A-Za-z0-9]/.test(c) ? c : `$${c.codePointAt(0)!.toString(16)}$`).join("");
}
