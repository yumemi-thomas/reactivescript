// Abstract syntax for the reference interpreter (spec/02-core.md §1).
// Operators are spelled as in JS; this is a spelling, not surface syntax.

export type Expr =
  | { k: "lit"; v: unknown }                                    // a regex literal: `{ regex: "/…/g" }` (07 §3)
  | { k: "id"; name: string }
  | { k: "bin"; op: string; l: Expr; r: Expr }
  | { k: "un"; op: string; e: Expr }
  | { k: "pre"; name: string; init?: Expr }
  | { k: "peek"; e: Expr }
  | { k: "await"; e: Expr; init?: Expr; stream?: boolean }     // R-1, R-7; stream: `await*` (ST-6b)
  | { k: "latest"; e: Expr }                                   // R-9 probe
  | { k: "pending"; e: Expr }                                  // R-9 probe (`pending? e`)
  | { k: "if"; c: Expr; t: Expr; f: Expr }
  | { k: "tpl"; parts: (string | Expr)[] }                      // template literal
  | { k: "member"; o: Expr; p: string; opt?: boolean }          // opt: `?.`
  | { k: "index"; o: Expr; i: Expr; opt?: boolean }
  | { k: "call"; f: Expr; args: Expr[]; targs?: string; opt?: boolean }   // targs: TypeScript type arguments written at the call (`makeStore<Todos>(…)`, 07 §3), types only
  | { k: "arr"; items: Expr[] }
  | { k: "rec"; fields: ({ key: string; v: Expr; computed?: Expr } | { spread: Expr })[] }   // computed: `[K]: e` (02 E-13), keyed by the value of an imported name; `key` is its text, `[K]`
  | { k: "fn"; params: string[]; rest?: boolean; optionalFrom?: number; body: Expr; stmts?: Stmt[]; ptypes?: (string | undefined)[]; ret?: string }   // ret: `(x: T): U => e`, types only   // ptypes: a parameter's TypeScript type (07 §3), types only   // stmts: a statement-bodied arrow (imperative scope, 07 §5)
  | { k: "draft"; seed: Expr; body: Stmt[] }                  // ST-3: the only writes in reactive scope, to `d`
  | { k: "use"; name: string }                                 // RG-7b: the nearest provision above
  | { k: "spread"; e: Expr }                                   // array item or call argument
  | { k: "omit"; e: Expr; keys: string[] }                      // RG-4b: an object rest, `{ a, ...rest } = e` (the parser's own; Solid's `omit`)
  | { k: "throw"; e: Expr }                                    // R-f-3: a failure; an expression in reactive scope too
  | { k: "catch"; e: Expr; name?: string; classes?: string[]; alt: Expr }
  | { k: "stylemap"; css: string; line?: number }                // 07 CSS-5: `styles = <style>…</style>` — a class map, a constant
  | { k: "serverfn"; params: string[]; ptypes?: (string | undefined)[]; ret?: string; body: Stmt[] };   // 12 SF-1d: `server fn (a) { … }`, an expression — for a wrapper (`GET(server fn …)`)   // R-f-4: `e catch (x: A | B) => alt`; classes absent: every failure

export type Target = { name: string; path: (string | Expr)[]; ctx?: boolean };   // ctx: `use name` — a provided source (RG-7, O-4)

export type Stmt = (
  | { k: "write"; target: Target; e: Expr }
  | { k: "let"; name: string; e: Expr; type?: string }
  | { k: "expr"; e: Expr }
  | { k: "optimistic"; target: Target; e: Expr }                // AC-3
  | { k: "refresh"; name: string }                              // AC-4
  | { k: "affects"; name: string }                              // AC-5
  | { k: "action"; body: Stmt[] }                               // AC-1 inline
  | { k: "sif"; c: Expr; t: Stmt[]; f: Stmt[] }                 // imperative `if`
  | { k: "for"; name: string; e: Expr; body: Stmt[] }           // 07 §5: `for (const x of e) { … }`, a loop of imperative scope
  | { k: "return"; e?: Expr }
  | { k: "try"; body: Stmt[]; catchName?: string; catchClasses?: string[]; handler?: Stmt[]; fin?: Stmt[] }   // AC-7: traditional try/catch/finally in imperative scope
  | { k: "throw"; e: Expr }
) & { line?: number; to?: string };                                // the line the statement starts on, for diagnostics; to: 07 §5a, the local an `x = e` assigns (an `expr`)

export type Param = { name: string; ref: boolean; rest?: boolean; optional?: boolean; type?: string };   // E-9; types are TS's, kept as text (07 §2)
export type Decl =
  | { k: "source"; name: string; init: Expr; line: number; question?: boolean; type?: string; exported?: boolean; key?: string }   // question: `source x = e` (ST-5)
  | { k: "eq"; name: string; e: Expr; line: number; deferred?: boolean; key?: string; type?: string; exported?: boolean; perRow?: { elem: string; xs: Expr } }   // perRow: RG-2d, `e` (a call of the row fn on `elem`) once per element of xs   // deferred: declared lag (V-16, D-40); key: ST-4
  | { k: "import"; reexport?: boolean; typeOnly?: boolean; names: { name: string; alias: string }[]; from: string; pure: boolean; side?: "server" | "client"; line: number; fails?: string[]; resolved?: string; declared?: string; declaredKey?: string; declaredErrors?: string[]; declaredErrorFields?: Record<string, string[]>; declaredPure?: string[]; declaredSide?: Record<string, "server" | "client"> }   // R-io-4: io unless `pure`; R-f-8: `fails A | B` narrows its rejections; resolved: an `.rx` import's module key (MO-1, set by the loader); declared: a JS import's declaration file (MO-8)
  | { k: "error"; name: string; params: string[]; ptypes?: (string | undefined)[]; msg?: Expr; line: number; exported?: boolean }             // R-f-1: `error NotFound(id) => message`
  | { k: "typedecl"; name: string; line: number; text?: string; exported?: boolean }                                                           // `type T = …`: text only
  | { k: "effect"; changes?: boolean; inputs: Expr[]; body: Stmt[]; line: number }
  | { k: "fn"; name: string; tparams?: string; params: Param[]; overloads?: [number, string, [number, number][]][]; decls: Decl[]; tail: Expr; line: number; ret?: string; exported?: boolean; row?: true }   // row: RG-2d, a row list's row (always a region)       // body: decls then a value
  | { k: "component"; name: string; tparams?: string; props: string; decls: Decl[]; view: Markup[]; line: number; propsType?: string; noProps?: boolean; exported?: boolean; isDefault?: boolean }  // body: decls then a view; noProps: `component C()` (RG-4b); isDefault: `export default component App` — the app's entry (MO-1c)
  | { k: "action"; name: string; params: string[]; optionalFrom?: number; ptypes?: (string | undefined)[]; rejects?: string[]; body: Stmt[]; line: number; exported?: boolean }                   // AC-1
  | { k: "server"; name: string; params: string[]; ptypes?: (string | undefined)[]; ret?: string; body: Stmt[]; line: number; exported?: boolean }   // 12 SF-1: `server fn f(a) { … }` — the body runs on the server; it is io when its body is
  | { k: "provide"; name: string; e: Expr; line: number }                                        // RG-7a: `name` resolves to a context declaration
  | { k: "context"; name: string; type?: string; source: boolean; dflt?: Expr; line: number; exported?: boolean };   // RG-7: `context theme: Theme = e`; source: `context f: source T` (RG-7c)

export type Markup = (
  | { k: "el"; tag: string; attrs: { name: string; e: Expr }[]; children: Markup[] }
  | { k: "read"; e: Expr }
  | { k: "text"; s: string }
  | { k: "style"; css: string }                                                   // 07 §6b CSS-1: a scoped stylesheet, raw text
  | { k: "mif"; c: Expr; t: Markup[]; tDecls: Decl[]; f: Markup[]; fDecls: Decl[] }
  | { k: "mfor"; name: string; xs: Expr; decls: Decl[]; body: Markup[] }
  | { k: "mview"; prop?: string; params: string[]; decls: Decl[]; body: Markup[] }   // MO-11k: `view (a, b) { … }` (children) or `view renderItem (a) { … }`, a component's render prop
  | { k: "loading"; on?: Expr; fallback: Markup[]; decls: Decl[]; body: Markup[] }    // H-5/H-6
  | { k: "errored"; fallback: Markup[]; decls: Decl[]; body: Markup[]; errName?: string; classes?: string[] }   // H-12; errName: `fallback(e)`; classes: `fallback(e: A | B)` (R-f-4), absent: every failure
  | { k: "portal"; to?: Expr; decls: Decl[]; body: Markup[] }                     // RG-8: rendered at the end of the document (or `to(e)`), owned here
) & { line?: number };                                                                   // the source line, for diagnostics

export type Program = { decls: Decl[]; view: Markup[]; legacyView?: boolean };   // a reactive block: declarations, then its view. A module's view is `<App />` for its default component (MO-1c); legacyView: markup written at the top level (refused, TOP_LEVEL_MARKUP)

/** RG-4e: the first attribute of an element that applies a component held in a value: the value (parse.ts `appliedValues`). */
export const TAG = "<tag>";
/** The value an element applies (RG-4e). */
export const appliedBy = (m: { attrs: { name: string; e: Expr }[] }): Expr | undefined => m.attrs[0]?.name === TAG ? m.attrs[0].e : undefined;
/** A literal as JavaScript writes it. */
export const literal = (v: unknown): string => v !== null && typeof v === "object" ? (v as { regex: string }).regex : JSON.stringify(v) ?? "undefined";
/** `null` or `undefined`, written out (02 E-6a: a loose test against one is JavaScript's own). */
export const nothing = (e: Expr): boolean => e.k === "lit" && (e.v === null || e.v === undefined);
/** RG-1c: what the condition of a view's `if` narrows: a bare name, or one tested against a written `null` or `undefined`.
 *  `nothing`: the test the name passes in that branch (`!= null`); none for a truthy one. `then`: whether that branch is the
 *  first one (`x == null` narrows its `else`). The crate's `narrows`. */
export function narrows(c: Expr): { name: string; nothing?: [op: "!=" | "!==", v: null | undefined]; then: boolean } | undefined {
  if (c.k === "id") return { name: c.name, then: true };
  if (c.k !== "bin" || !["!=", "!==", "==", "==="].includes(c.op)) return;
  const [id, lit] = c.l.k === "id" ? [c.l, c.r] : [c.r, c.l];
  if (id.k === "id" && lit.k === "lit" && (lit.v === null || lit.v === undefined))
    return { name: id.name, nothing: [c.op.length === 3 ? "!==" : "!=", lit.v], then: c.op[0] === "!" };
}

// RG-6d: a factory record has a fixed set of public fields. Spreads
// and duplicate keys keep ordinary object evaluation semantics. A computed
// field (`[K]: e`, E-13) is one of them, keyed by its text (`[K]`).
export function factoryFields(tail: Expr): Map<string, Expr> | undefined {
  if (tail.k !== "rec") return;
  const fields = new Map<string, Expr>();
  for (const field of tail.fields) {
    if ("spread" in field || field.key === "__proto__" || fields.has(field.key)) return;
    fields.set(field.key, field.v);
  }
  return fields;
}

/** RG-4c: distinguish a JSX child read from data, including when an optional
 * child is absent. The marker belongs to the binding, not its spelling. */
export function viewValue(e: Expr, scope: { lookup(name: string): object | undefined }): boolean {
  if (e.k === "id") {
    const b = scope.lookup(e.name);
    return !!b && "view" in b && b.view === true;
  }
  if (e.k !== "member" || e.p !== "children" || e.o.k !== "id") return false;
  const b = scope.lookup(e.o.name);
  return !!b && "props" in b && b.props === true;
}

/** A context lookup captures the owner at the binding, even for a one-line fn. */
export function readsContext(e: Expr): boolean {
  const visit = (v: unknown): boolean => !!v && typeof v === "object" &&
    (("k" in v && v.k === "use") || Object.values(v).some(visit));
  return visit(e);
}

export function instantiates(f: Extract<Decl, { k: "fn" }>, calculations?: Set<Expr>): boolean {
  return !!f.row || f.decls.length > 0 && !calculations?.has(f.tail) || f.params.some(p => p.ref) || readsContext(f.tail);
}
/** E-4 (f22): a seed with a `peek` in it (outside a closure), which the runtime reads in a memo of its own (`__rt.seed`). */
export const peeks = (e: unknown): boolean => {
  if (!e || typeof e !== "object") return false;
  if (Array.isArray(e)) return e.some(peeks);
  const k = (e as { k?: unknown }).k;
  if (k === "peek") return true;
  if (k === "fn" || k === "serverfn") return false;
  return Object.values(e).some(peeks);
};
/** RG-2e: the row variable of `<C key={e} />`, the one-row list its `key` stands for: no name a program can write. */
export const KEY_ROW = "key\u00b7";
/** The key and the component of `<C key={e} />`, or undefined for a `for` the program wrote. */
export const componentKeyOf = (m: Extract<Markup, { k: "mfor" }>): { e: Expr; tag: string } | undefined => m.name === KEY_ROW && m.xs.k === "arr" && m.body[0].k === "el" ? { e: m.xs.items[0], tag: m.body[0].tag } : undefined;
