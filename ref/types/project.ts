// TY: the type layer. A checked `.rx` program is projected to TSX that TypeScript checks — as TSRX's
// `projectTsrxForTypecheck` does for `.tsrx` — and TypeScript's diagnostics are reported on `.rx` lines. Types stay
// TypeScript's (07 §2); the projection only says what each form is, as a value, to TypeScript:
//   a source or an equation is a `const` of its value's type (reads are values, 02 V-1); a write is `__.set(target, v)`,
//   which checks `v` against the target; an equation's `await` is `__.await(e)`, its answer's type, and an equation is `__.eq(e)`, never a promise (R-1); a view is JSX over
//   Solid's JSX types, so a component's props and what a reader may insert are checked where they are written.
// The projection is for checking only: it is never run, and its order is the dependency order (E-7).
import { first, waited } from "../src/locals.ts";
import { appliedBy, instantiates, factoryFields, literal, nothing, type Decl, type Expr, type Markup, type Program, type Stmt, type Target } from "../src/ast.ts";
import { transform } from "@solidjs/compiler";
import { BUILTINS as PRELUDE_NAMES } from "../src/prelude.ts";
import type { ModuleSet } from "../src/modules.ts";
import { splitTop, withoutWords, plainType, property, CONTRACT_WORDS, shapeHasRef, type JsDecl, type Shape } from "../src/parse.ts";
import type { ModSig } from "../src/check.ts";

const ROW_WORDS = /^((?:io|pending|lane|fails\([^)]*\))\s+)+/;
const BUILTINS = new Set([...PRELUDE_NAMES, "log", "until", "onSettled", "onFlush"]);
const VOID_TAGS = new Set(["area", "base", "br", "col", "embed", "hr", "img", "input", "link", "meta", "source", "track", "wbr"]);
const isHandler = (a: string) => /^on[A-Z:]/.test(a) || a === "ref";
const J = (v: unknown) => v === undefined ? "undefined" : JSON.stringify(v);
/** A written type, without its row words (`pending T` → `T`, 04 CN-4a) or a context's `source` (RG-7c). */
const typeText = (t?: string) => t?.replace(ROW_WORDS, "").replace(/^source\s+/, "").trim() || undefined;
const ann = (t?: string) => { const x = typeText(t); return x ? `: ${x}` : ""; };
/** G2: `: T` for a native fn's parameter, its declaration words (`key`, `keyed`, `tracked`, `handler`) left out. */
const annWords = (t?: string) => { const x = typeText(t); return x ? `: ${withoutWords(x, CONTRACT_WORDS)}` : ""; };

/** The helpers every projection imports (`__`), and the prelude's names (`len`, `map`, …). */
export const PRELUDE = `// ReactiveScript's forms, as TypeScript sees them (types/project.ts)
import type { JSX } from "@solidjs/web/jsx-runtime";
export declare function await_<T>(v: T): Awaited<T>;
export declare function awaitS<T>(v: T): T extends AsyncIterable<infer U> ? U : Awaited<T>;
/** R-1: Solid's memo consumes a promise or a stream its function returns, so an equation's value is never one — \`await\` says
 *  where it enters (\`any\`: not known here; Solid still consumes it). */
type Async<T> = 0 extends (1 & T) ? false : true extends (T extends PromiseLike<any> | AsyncIterable<any> ? true : false) ? true : false;
/** Test overlap in the callback. An unresolved generic may still be synchronous.
 * A concrete promise or stream has no overlap with true, even in a union.
 * Check a defaulted copy of T so contextual typing of the callback does not fix T before inference finishes.
 * A literal stays exact as an equation and widens normally when used to initialize a mutable array or field. */
export declare function eq<T, Checked = T>(v: T, ok: (sync: Async<Checked> extends true ? { reason: "MISSING_AWAIT: an equation's value is a promise or a stream, which Solid consumes; write await e (or await* e for a stream)" } : true) => boolean): T;
/** MO-10b: convert only declared accessor fields. Preserve other callables. */
type ReadPart<T> = T extends () => infer V ? V : T;
export declare function parts<T, K extends PropertyKey>(v: T, ...keys: K[]): { readonly [P in keyof T]: P extends K ? ReadPart<T[P]> : T[P] };
export declare function first<T, I>(v: T, init: I): T | I;
export declare function pre<T>(init?: T): T;
export declare function pending(v: unknown): boolean;
/** RG-4b: an object rest, \`{ a, ...rest } = e\` (Solid's \`omit\`). */
export declare function omit<T, K extends string>(v: T, ...keys: K[]): Omit<T, K>;
export declare function caught<T, R>(v: T, alt: (e: any) => R): T | R;
export declare function raise(e: unknown): never;
/** W-1/W-6: a write checks its value (or its function of the slot) against the target — whose type alone decides it. */
export declare function set<T>(target: T): (v: T | ((p: T) => T)) => void;
/** A source's type when none is written: its initializer's, widened — a source is written later (\`""\` is a string,
 *  \`null\` and \`[]\` say nothing yet). With a written type, \`src<T>\` is that type, not what the initializer narrows it to. */
export type Widen<T> = 0 extends (1 & T) ? any : [T] extends [null | undefined] ? any : [T] extends [never[]] ? any[] : [T] extends [string] ? string : [T] extends [number] ? number : [T] extends [boolean] ? boolean : T;
export declare function src<T>(v: T): Widen<T>;
export declare function typed<T>(v: T): T;
export declare function instance<T>(v: T): Readonly<T>;
/** MO-10h: a signal parameter: the compiler makes a Solid signal of the value passed, Solid's own type. */
export declare function signal<T>(v: T): import("solid-js").Signal<T>;
type ElemOf<X> = 0 extends (1 & X) ? any : X extends Iterable<infer U> ? U : X extends ArrayLike<infer U> ? U : any;
export declare function each<X>(xs: X, f: (x: ElemOf<X>) => JSX.Element): JSX.Element;
/** 12 SF-6a: what crosses the wire — data. \`Bad<T>\` is true where a function or an instance of a class is in it (\`any\`: not
 *  known here; the run-time check stands). A server fn's parameters and result must not be. */
type Bad<T> = 0 extends (1 & T) ? false : T extends string | number | boolean | bigint | null | undefined | void ? false : T extends Function ? true
  : T extends readonly (infer U)[] ? Bad<U> : T extends object ? (Object extends T ? false : true extends { [K in keyof T]-?: Bad<T[K]> }[keyof T] ? true : false) : true;
export declare function wire<A extends unknown[], R>(f: (...a: A) => Promise<R>, ok: true extends Bad<R> ? "WIRE_VALUE: its result is not data (a function, a Date or another instance of a class does not cross: send a date as text)" : true extends Bad<A[number]> ? "WIRE_VALUE: a parameter is not data" : true): void;
/** 07 §6: a view (\`props.children: View\`); R-f-10: the class a panic is. */
export type View = JSX.Element;
export type Panic = Error;
/** RG-4e: a component, by the props it takes (\`icon: Component<{ size: number }>\`), and the one a value is, applied. */
export type Component<P = {}> = (props: P) => JSX.Element;
export declare function Dyn<P>(props: { $c: Component<P> | null | undefined } & NoInfer<P>): JSX.Element;
/** CP-4a: an entry's default export, a function of the app (\`createApp\`'s, either build) giving the view \`app.mount\` takes. */
export type Main = (app: object) => () => View;
export interface Ctx<T> { readonly __ctx: T }
export declare function ctx<T>(d?: T): Ctx<T>;
export declare function use<T>(c: Ctx<T>): T;
export declare function provide<T>(c: Ctx<T>, v: NoInfer<T>): void;
export declare function effect(f: () => void | (() => void)): void;
export declare function draft<T>(seed: T, f: (d: T) => void): T;
export declare function len(x: unknown): number;
export declare function until<T>(p: () => T): Promise<Exclude<T, false | 0 | "" | null | undefined>>;   // AC-6: Solid's until — the first truthy value
export declare function onSettled(f: () => void): void;                   // EF-7: imperative scope only, so no cleanup return
export declare function onFlush(f: () => void): void;                     // EF-8
export declare function str(x: unknown): string;
type Scalar = string | number | boolean | bigint | null | undefined;
export declare function String(value?: Scalar | symbol): string;
export declare const Number: ((value?: Scalar) => number) &
  Readonly<Pick<NumberConstructor, "isFinite" | "isNaN" | "isInteger" | "isSafeInteger">>;
export declare function Boolean(value?: unknown): boolean;
export declare const Infinity: number, NaN: number;
export declare const Math: Readonly<Pick<globalThis.Math, "E" | "PI" | "abs" | "ceil" | "floor" | "round" | "sign" | "trunc" | "min" | "max">>;
export declare const Array: { readonly isArray: ArrayConstructor["isArray"] };
export declare function map<X, U>(xs: X, f: (x: ElemOf<X>, i: number) => U): U[];
export declare function filter<X>(xs: X, f: (x: ElemOf<X>) => unknown): ElemOf<X>[];
export declare function indexOf<X>(xs: X, f: (x: ElemOf<X>) => unknown): number;
export declare function every<X>(xs: X, f: (x: ElemOf<X>) => unknown): boolean;
export declare function sum(xs: readonly number[]): number;
export declare function fail(msg: string): never;
export declare function fetch(key: string): Promise<any>;
export declare function log(...a: unknown[]): void;
`;

/** One projected file: its TSX, and for each of its lines the `.rx` line it came from. */
export type Projected = { path: string; code: string; lines: number[]; rx: string };

class W {
  out: string[] = []; lines: number[] = []; private last = 1;
  /** A statement or a markup item carries no line of its own (0): it is on its declaration's. */
  emit(text: string, line: number) { if (line) this.last = line; for (const l of text.split("\n")) { this.out.push(l); this.lines.push(line || this.last); } }
}

/** The file a module projects to: `main.rx` → `main.rx.tsx`, so `import … from "./lib.rx"` resolves to the projection. */
export const projectedPath = (rx: string) => `${rx}.tsx`;

export function projectModules(set: ModuleSet): Projected[] {
  const out: Projected[] = [];
  const jsStubs = new Map<string, Set<string>>();          // a JS module with no declaration file: every name it is asked for is `any`
  for (const path of set.order) {
    const p = set.programs.get(path)!;
    const w = new W();
    new Proj(w, set, path, jsStubs).module(p);
    out.push({ path: projectedPath(path), code: w.out.join("\n"), lines: w.lines, rx: path });
  }
  for (const [rx, sig] of set.signatures ?? []) out.push({ path: `${rx}.d.ts`, code: signatureStub(sig), lines: [], rx: rx.replace(/\.rx$/, ".d.rx") });   // TY-4c
  for (const [dts, decls] of set.declarations ?? []) {
    if (!dts.endsWith(".d.rx")) continue;                  // a TypeScript file whose types were read is TypeScript's own
    if (decls.some(d => d.kind === "fn" ? d.overlay : d.kind === "type" && d.text?.trim().replace(/\s+/g, " ") === "type " + d.name)) continue;
    out.push({ path: typesPathOf(dts) ?? dts.replace(/\.d\.rx$/, ".d.ts"), code: declarationFile(decls), lines: [], rx: dts });
  }
  for (const [mod, names] of jsStubs) out.push({ path: mod, code: [...names].map(n => n === "default" ? "declare const __d: any; export default __d;" : n.startsWith("type ") ? `export ${n} = any;` : `export declare const ${n}: any;`).join("\n"), lines: [], rx: mod });
  return out;
}

/** MO-8k: a package's declaration that is not beside the package's file (the project's `rx-types/`, a shared `@rx-types`
 *  package, a generated `.rx-types/` draft) is projected where TypeScript looks for a package's types when it ships none:
 *  `node_modules/@types/<scope>__<name>/<subpath or index>.d.ts`. */
export function typesPathOf(dts: string): string | undefined {
  let root: string, spec: string;
  let m = /^(.*?)node_modules\/\.rx-types\/(.+)\.d\.rx$/.exec(dts);
  if (m) { root = m[1]; spec = m[2]; }
  else if ((m = /^(.*?)node_modules\/@rx-types\/([^/]+)\/(.+)\.d\.rx$/.exec(dts))) return `${m[1]}node_modules/@types/${m[2]}/${m[3]}.d.ts`;
  else if ((m = /^(.*?\/|)rx-types\/(.+)\.d\.rx$/.exec(dts))) { root = m[1]; spec = m[2]; }
  else return undefined;
  const seg = spec.split("/"); const n = spec.startsWith("@") ? 2 : 1;
  return `${root}node_modules/@types/${seg.slice(0, n).join("/").replace(/^@/, "").replace("/", "__")}/${seg.slice(n).join("/") || "index"}.d.ts`;
}
/** TY-4c: an `.rx` module read by its signature (MO-9) is typed by the \`.d.ts\` TypeScript emits from its projection (TY-1c);
 *  ref/ ships none, so its exports are \`any\` here. */
function signatureStub(sig: ModSig): string {
  return [...sig.exports].map(([n, x]) => x.kind === "type" ? `export type ${n} = any;` : x.kind === "comp" ? `export declare function ${n}(props: any): any;` : `export declare const ${n}: any;`).join("\n");
}
/** MO-8: a `.d.rx` as TypeScript's `.d.ts` for the same JS module. */
/** MO-10b: a declared result's type as JS has it: a `ref` result, or a `ref` part of a tuple or record, is an accessor. */
export function accessorResult(ret: string | undefined, shape: Shape | undefined): string {
  if (!ret) return "any";
  const acc = (t: string) => `(() => ${t})`;
  if (shape === "ref") return acc(ret);
  if (/^readonly\s+\[/.test(ret)) return `readonly ${accessorResult(ret.replace(/^readonly\s+/, ""), shape)}`;   // MO-10b: an `as const` tuple
  if (shape && typeof shape === "object" && "items" in shape && shape.items.includes("ref") && ret.startsWith("[") && ret.endsWith("]"))
    return `[${splitTop(ret.slice(1, -1), ",").map((x, i) => shape.items[i] === "ref" ? acc(x.trim()) : x.trim()).join(", ")}]`;
  if (shape && typeof shape === "object" && "fields" in shape && shape.fields.some(f => f[1] === "ref") && ret.startsWith("{") && ret.endsWith("}"))
    return `{ ${splitTop(ret.slice(1, -1), ",;").map(x => { const p = property(x); if (!p) return `${x};`; return `${p.head}: ${shape.fields.some(f => f[0] === p.name && f[1] === "ref") ? acc(p.type) : p.type};`; }).join(" ")} }`;
  return ret;
}
function declarationFile(decls: JsDecl[]): string {
  const own = new Set(decls.filter(d => d.kind === "type").map(d => d.name));
  const head = decls.some(d => d.kind === "comp" || (d.kind === "fn" && d.shape === "comp")) ? [...own.has("View") ? [] : ["type View = import(\"@solidjs/web/jsx-runtime\").JSX.Element;"], ...own.has("Component") ? [] : ["type Component<P = any> = (props: P) => View;"]] : [];   // MO-11a: a field's types
  const fnOf = (d: Extract<JsDecl, { kind: "comp" }>) => `(props: { ${d.props.map(p => `${p.name}${p.optional ? "?" : ""}: ${p.type ?? "any"};`).join(" ")} }) => View`;
  // MO-11q: `Dialog.Root` and its siblings are members of one exported object (itself a component when it is declared one)
  const members = new Map<string, Extract<JsDecl, { kind: "comp" }>[]>();
  for (const d of decls) if (d.kind === "comp" && d.name.includes(".")) { const h = d.name.slice(0, d.name.indexOf(".")); members.set(h, [...members.get(h) ?? [], d]); }
  const objectOf = (h: string) => `{ ${members.get(h)!.map(m => `${m.name.slice(h.length + 1)}: ${fnOf(m)};`).join(" ")} }`;
  const objects = [...members.keys()].filter(h => !decls.some(d => d.kind === "comp" && d.name === h)).map(h => `export declare const ${h}: ${objectOf(h)};`);
  return [...head, ...objects, ...decls.filter(d => d.kind !== "context" && !(d.kind === "comp" && d.name.includes("."))).map(d => {   // MO-12a: a JS context has no TypeScript of its own
    if (d.kind === "type") return `export ${d.text ? plainType(d.text) : `type ${d.name} = any`}`;   // R-g: the words are the checker's
    if (d.kind === "comp") return members.has(d.name) ? `export declare const ${d.name}: (${fnOf(d)}) & ${objectOf(d.name)};` : `export declare function ${d.name}(props: { ${d.props.map(p => `${p.name}${p.optional ? "?" : ""}: ${p.type ?? "any"};`).join(" ")} }): View;`;
    if (d.kind === "value") return `export declare const ${d.name}: ${d.type !== undefined ? plainType(d.type) : "any"};`;   // MO-8g
    if (d.kind === "error") return `export declare class ${d.name}$ extends Error {${(d.fields ?? []).filter(f => !/^(name|message|stack|cause)\??$/.test(f)).map(f => ` ${f}: ${plainType(d.ftypes?.[d.fields!.indexOf(f)] ?? "any")};`).join("")}${d.fields?.some(f => !/^(name|message|stack|cause)\??$/.test(f)) ? " " : ""}}\nexport declare const ${d.name}: (message?: string) => ${d.name}$;\nexport type ${d.name} = ${d.name}$;`;
    const ps = d.params.map((n, i) => { const o = d.opts?.[i] ? "?" : ""; return d.sigs?.[i] ? `${n}${o}: import("solid-js").Signal<${d.ptypes?.[i] ?? "any"}>` : d.refs?.[i] ? `${n}${o}: (() => ${d.ptypes?.[i] ?? "any"})` : d.ptypes?.[i] ? `${n}${o}: ${d.ptypes[i]}` : o ? `${n}?: any` : n; }).join(", ");   // MO-8e: an optional parameter   // MO-10a: a `ref` parameter is an accessor in JS
    return `export declare function ${d.name}${d.tparams ?? ""}(${ps}): ${accessorResult(d.ret !== undefined ? plainType(d.ret) : undefined, d.shape)};`;
  })].join("\n") + "\n";
}

class Proj {
  w: W; set: ModuleSet; path: string; jsStubs: Map<string, Set<string>>;
  private used = new Set<string>();                         // prelude names the module reads
  private declared = new Set<string>();                     // names the module declares (they shadow the prelude)
  private refFns = new Map<string, Extract<JsDecl, { kind: "fn" }>>();   // MO-10: declared JS fns with a `ref` parameter or result, by local name
  private nestFns = new Map<string, { kids: string; inside: string; joins: string }>();   // MO-11i: declared factories that nest, by local name
  constructor(w: W, set: ModuleSet, path: string, jsStubs: Map<string, Set<string>>) { this.w = w; this.set = set; this.path = path; this.jsStubs = jsStubs; }

  module(p: Program) {
    const body = new W(); const saved = this.w; this.w = body;
    this.decls(p.decls, "", true);
    if (p.view.length) { this.w.emit(`export const __view = (`, p.view[0].line ?? 1); this.markup(p.view, "  "); this.w.emit(`);`, p.view[p.view.length - 1].line ?? 1); }
    const main = p.decls.find(d => d.k === "component" && d.isDefault);
    if (main) this.w.emit(`declare const __main: __.Main; export default __main;`, main.line);   // CP-4a: what JS imports from an entry
    this.w = saved;
    const prelude = [...this.used].filter(n => !this.declared.has(n));
    const types = ["View", "Panic", "Component"].filter(n => !this.declared.has(n));
    this.w.emit(`import * as __ from "${this.rel("__prelude.ts")}"; import type { ${types.join(", ")} } from "${this.rel("__prelude.ts")}";${prelude.length ? ` const { ${prelude.join(", ")} } = __;` : ""}`, 0);
    this.w.out.push(...body.out); this.w.lines.push(...body.lines);
  }
  /** A path relative to this module's directory, for the prelude (at the root of the program). */
  private rel(f: string) { const depth = this.path.split("/").length - 1 - (this.set.entry.split("/").length - 1); return depth > 0 ? "../".repeat(depth) + f : "./" + f; }

  // ---- declarations, in dependency order (functions are hoisted; values are not) ----
  decls(ds: Decl[], ind: string, top = false) {
    const ex = (d: Decl) => top && (d as { exported?: boolean }).exported ? "export " : "";
    if (top) for (const d of ds) if ("name" in d && (d.k !== "typedecl" || !BUILTINS.has(d.name))) this.declared.add(d.name);
    for (const d of ds) {
      if (d.k === "import") this.importDecl(d, ind);
      if (d.k === "typedecl") this.w.emit(`${ind}${ex(d)}${d.text ? withoutWords(d.text, CONTRACT_WORDS) : `type ${d.name} = any;`}`, d.line);   // R-g: its words are the checker's
      if (d.k === "error") {
        const fields = d.params.map((n, i) => `declare ${n}: ${d.ptypes?.[i] ?? "any"};`).join(" ");
        const ps = d.params.map((n, i) => `${n}${d.ptypes?.[i] ? `: ${d.ptypes[i]}` : ""}`).join(", ");
        this.w.emit(`${ind}${ex(d)}class ${d.name}$ extends Error { ${fields} }\n${ind}${ex(d)}const ${d.name} = (${ps}): ${d.name}$ => ${d.msg ? `{ void (${this.expr(d.msg, false)}); return new ${d.name}$(); }` : `new ${d.name}$()`};\n${ind}${ex(d)}type ${d.name} = ${d.name}$;`, d.line);
      }
      if (d.k === "context") this.w.emit(`${ind}${ex(d)}const ${d.name} = __.ctx<${typeText(d.type) ?? "any"}>(${d.dflt ? this.expr(d.dflt, false) : ""});`, d.line);
    }
    for (const d of ds) {
      if (d.k === "fn" && d.row) continue;                                                   // RG-2d: projected inline, as the map of its row list
      if (d.k === "fn") {
        for (const [line, header, refs] of d.overloads ?? []) {   // OV-1: as written, its `ref` words left out
          let text = "", last = 0;
          for (const [a, b] of refs) { text += header.slice(last, a); last = b; }
          this.w.emit(`${ind}${ex(d)}function ${text + header.slice(last)};`, line);
        }
        const ps = d.params.map(p => `${p.rest ? "..." : ""}${p.name}${p.optional ? "?" : ""}${annWords(p.type)}`).join(", ");   // G2: the declaration words are the checker's
        const result = () => {
          const tail = this.expr(d.tail, false);
          return instantiates(d) && factoryFields(d.tail) ? `__.instance(${tail})` : tail;
        };
        if (!d.decls.length) { this.w.emit(`${ind}${ex(d)}function ${d.name}${d.tparams ?? ""}(${ps})${ann(d.ret)} { return ${result()}; }`, d.line); continue; }
        this.w.emit(`${ind}${ex(d)}function ${d.name}${d.tparams ?? ""}(${ps})${ann(d.ret)} {`, d.line); this.decls(d.decls, ind + "  "); this.w.emit(`${ind}  return ${result()};\n${ind}}`, d.line);
      }
      if (d.k === "component") {
        this.w.emit(`${ind}${ex(d)}function ${d.name}${d.tparams ?? ""}(${d.props}${d.propsType ? `: ${withoutWords(d.propsType, ["pending", "fails"])}` : ": any"}) {`, d.line);   // MO-10f: a field's row words are .rx's, not TypeScript's
        this.decls(d.decls, ind + "  ");
        this.w.emit(`${ind}  return (`, d.line); this.markup(d.view.length ? d.view : [], ind + "    "); this.w.emit(`${ind}  );\n${ind}}`, d.line);
      }
      if (d.k === "action" || d.k === "server") {
        const ps = d.params.map((n, i) => `${n}${d.k === "action" && d.optionalFrom !== undefined && i >= d.optionalFrom ? "?" : ""}${d.ptypes?.[i] ? `: ${d.ptypes[i]}` : ""}`).join(", ");
        this.w.emit(`${ind}${ex(d)}async function ${d.name}(${ps})${d.k === "server" && d.ret ? `: Promise<${d.ret}>` : ""} {`, d.line); this.stmts(d.body, ind + "  "); this.w.emit(`${ind}}`, d.line);
        if (d.k === "server") this.w.emit(`${ind}__.wire(${d.name}, true);`, d.line);   // SF-6a, statically where the types are known
      }
    }
    for (const d of this.order(ds)) {
      if (d.k === "source") this.w.emit(`${ind}${ex(d)}const ${d.name}${ann(d.type)} = ${typeText(d.type) ? `__.typed<${typeText(d.type)}>(${this.expr(d.init, false)})` : `__.src(${this.expr(d.init, false)})`}; type __rx$slot$${d.name} = typeof ${d.name};`, d.line);
      if (d.k === "eq" && d.perRow) {                                                       // RG-2d: each row is the map's callback, its element typed by the list
        const f = ds.find((x): x is Extract<Decl, { k: "fn" }> => x.k === "fn" && !!x.row && d.e.k === "call" && d.e.f.k === "id" && x.name === d.e.f.name)!;
        this.w.emit(`${ind}${ex(d)}const ${d.name}${ann(d.type)} = __.eq((${this.expr(d.perRow.xs, false)}).map((${f.params[0].name}) => {`, d.line);
        this.decls(f.decls, ind + "  ");
        const tail = this.expr(f.tail, false);
        this.w.emit(`${ind}  return ${factoryFields(f.tail) ? `__.instance(${tail})` : tail};\n${ind}}), ok => ok === true); type __rx$slot$${d.name} = typeof ${d.name};`, d.line);
        continue;
      }
      if (d.k === "eq") {
        const x = d.e.k === "call" && d.e.f.k === "id" ? this.refFns.get(d.e.f.name) : undefined;   // MO-10b: a `ref` result is read as its value
        const shape = x?.shape;
        const keys = typeof shape !== "object" ? [] : "items" in shape
          ? shape.items.flatMap((p, i) => p === "ref" ? [String(i)] : [])
          : shape.fields.flatMap(([k, p]) => p === "ref" ? [k] : []);
        // An annotated equation gives its own pre a non-circular type.
        const expr = this.expr(d.e, false, d.type ? undefined : d.name);
        const value = keys.length ? `__.parts(${expr}, ${keys.map(k => J(k)).join(", ")})` : expr + (shape === "ref" ? "()" : "");
        const test = !d.type && (d.e.k === "bin" || d.e.k === "un");
        const checked = test ? `${value}; __.eq(${d.name}, ok => ok === true)` : `__.eq(${value}, ok => ok === true)`;
        this.w.emit(`${ind}${ex(d)}const ${d.name}${ann(d.type)} = ${checked}; type __rx$slot$${d.name} = typeof ${d.name};`, d.line);
      }
      if (d.k === "provide") this.w.emit(`${ind}__.provide(${d.name}, ${this.expr(d.e, false)});`, d.line);
    }
    for (const d of ds) if (d.k === "effect") {
      this.w.emit(`${ind}__.effect(() => {`, d.line);
      d.inputs.forEach((e, i) => this.w.emit(`${ind}  const $${i} = ${this.expr(e, false)};`, d.line));
      this.stmts(d.body, ind + "  "); this.w.emit(`${ind}});`, d.line);
    }
  }
  private importDecl(d: Extract<Decl, { k: "import" }>, ind: string) {
    if (!d.reexport) for (const n of d.names) if (!d.typeOnly || !BUILTINS.has(n.alias)) this.declared.add(n.alias);
    const rest = d.names; if (!rest.length) return;
    if (d.declared) for (const n of rest) { const x = this.set.declarations?.get(d.declared)?.find(y => y.kind === "fn" && y.name === n.name); if (x?.kind === "fn" && (x.refs?.some(Boolean) || x.sigs?.some(Boolean) || shapeHasRef(x.shape))) this.refFns.set(n.alias, x); if (x?.kind === "fn" && x.nests && x.joins) this.nestFns.set(n.alias, { ...x.nests, joins: x.joins }); }   /* MO-11i (revised 2026-11-21): paths are joined only under a factory that says which field holds them */
    let from = d.from;
    if (!d.resolved && from === "./prelude") from = this.rel("__prelude.ts");
    else if (!d.resolved && !d.declared) {                                                        // a JS module with no declaration: `any`
      const key = this.modPath(d.from) + ".ts"; let s = this.jsStubs.get(key); if (!s) this.jsStubs.set(key, (s = new Set())); for (const n of rest) s.add(d.typeOnly ? "type " + n.name : n.name); from = d.from;
    }
    const parts = rest.filter(n => n.name !== "default").map(n => n.name === n.alias ? n.name : `${n.name} as ${n.alias}`);
    const def = rest.find(n => n.name === "default")?.alias;
    this.w.emit(`${ind}${d.reexport ? "export" : "import"}${d.typeOnly ? " type" : ""} ${def ? def + (parts.length ? ", " : "") : ""}${parts.length ? `{ ${parts.join(", ")} }` : ""} from "${from}";`, d.line);
  }
  /** A JS import's module, from the program's root (where the stubs are written). */
  private modPath(from: string) { const base = this.path.split("/").slice(0, -1); const parts = [...base]; for (const seg of from.split("/")) { if (seg === "." || !seg) continue; if (seg === "..") parts.pop(); else parts.push(seg); } return parts.join("/"); }
  /** E-7: values in dependency order (C-1 makes it a DAG; a `pre` reads the previous instant, so it is no edge). */
  private order(ds: Decl[]): Decl[] {
    const vals = ds.filter(d => d.k === "source" || d.k === "eq" || d.k === "provide");
    const byName = new Map(vals.filter(d => d.k !== "provide").map(d => [(d as { name: string }).name, d]));
    const done = new Set<Decl>(); const busy = new Set<Decl>(); const out: Decl[] = [];
    const visit = (d: Decl) => {
      if (done.has(d) || busy.has(d)) return; busy.add(d);
      const e = d.k === "eq" ? (d.perRow ? { k: "arr" as const, items: [d.perRow.xs, ...this.rowReads(d, ds)] } : d.e) : d.k === "source" ? d.init : (d as { e: Expr }).e;
      for (const n of freeIds(e)) { const t = byName.get(n); if (t && t !== d) visit(t); }
      busy.delete(d); done.add(d); out.push(d);
    };
    vals.forEach(visit); return out;
  }

  /** RG-2d: what a row list's rows read from its block (its row fn's tail; a row's own names are inside it). */
  private rowReads(d: Extract<Decl, { k: "eq" }>, ds: Decl[]): Expr[] {
    const f = ds.find(x => x.k === "fn" && x.row && d.e.k === "call" && d.e.f.k === "id" && x.name === d.e.f.name) as Extract<Decl, { k: "fn" }> | undefined;
    return f ? [f.tail, ...f.decls.flatMap(x => x.k === "eq" ? [x.e] : x.k === "source" ? [x.init] : [])] : [];
  }
  // ---- imperative scope ----
  stmts(ss: Stmt[], ind: string) {
    let skip = false;
    for (const [i, s] of ss.entries()) {
      if (skip) { skip = false; continue; }
      const e = (x: Expr) => this.expr(x, true);
      switch (s.k) {
        // 07 §5a: a local that changes is declared with the value it starts with
        case "let": { const w = waited(ss, i); skip = !!w; this.w.emit(`${ind}let ${s.name}${ann(s.type)} = ${e(w ? w.e : first(s.e))};`, 0); break; }
        case "expr": this.w.emit(`${ind}${s.to !== undefined ? `${s.to} = ` : ""}${e(s.e)};`, 0); break;
        case "return": this.w.emit(`${ind}return${s.e ? " " + e(s.e) : ""};`, 0); break;
        case "throw": this.w.emit(`${ind}throw ${e(s.e)};`, 0); break;
        case "write": case "optimistic": {
          // a guess, like a write, takes what the declaration holds, not what a guard above it narrowed
          const root = !s.target.ctx && !s.target.path.length;
          const type = root ? `<__rx$slot$${s.target.name}>` : "";
          this.w.emit(`${ind}__.set${type}(${this.target(s.target)})(${e(s.e)});`, 0); break;
        }
        case "refresh": case "affects": this.w.emit(`${ind}void ${s.name};`, 0); break;
        case "action": this.w.emit(`${ind}void (async () => {`, 0); this.stmts(s.body, ind + "  "); this.w.emit(`${ind}})();`, 0); break;
        case "for": this.w.emit(`${ind}for (const ${s.name} of ${e(s.e)}) {`, 0); this.stmts(s.body, ind + "  "); this.w.emit(`${ind}}`, 0); break;
        case "sif": this.w.emit(`${ind}if (${e(s.c)}) {`, 0); this.stmts(s.t, ind + "  "); this.w.emit(`${ind}} else {`, 0); this.stmts(s.f, ind + "  "); this.w.emit(`${ind}}`, 0); break;
        case "try": {
          this.w.emit(`${ind}try {`, 0); this.stmts(s.body, ind + "  ");
          if (s.handler) { this.w.emit(`${ind}} catch (__e) {${s.catchName ? ` const ${s.catchName} = __e as ${s.catchClasses ? s.catchClasses.join(" | ") : "Error"};` : ""}`, 0); this.stmts(s.handler, ind + "  "); }
          if (s.fin) { this.w.emit(`${ind}} finally {`, 0); this.stmts(s.fin, ind + "  "); }
          this.w.emit(`${ind}}`, 0); break;
        }
      }
    }
  }
  private target(t: Target): string {
    let s = t.ctx ? `__.use(${t.name})` : t.name;
    for (const [i, p] of t.path.entries()) {
      // Preserve parent narrowing, but a guard on the leaf only narrows reads.
      if (i === t.path.length - 1) s = `__.typed(${s})`;
      s += typeof p === "string" ? `.${p}` : `[${this.expr(p, true)}]`;
    }
    return s;
  }

  /** MO-11i, types only: under a factory that nests and `joins(field)`, a record's literal `field` is written joined with its parents' (the
   *  projection is never run; a record with no path, such as the config around the table, is looked through), so a child route's types see its parents' params. `prefix` null: a parent path the
   *  projection cannot read, so nothing below is rewritten. */
  private nestArg(e: Expr, prefix: string[] | null, n: { kids: string; inside: string; joins: string }, imp: boolean, self?: string): string {
    const go = (x: Expr) => this.expr(x, imp, self);
    if (prefix === null) return go(e);
    if (e.k === "arr") return `[${e.items.map(x => x.k === "spread" ? go(x) : this.nestArg(x, prefix, n, imp, self)).join(", ")}]`;
    if (e.k === "call") return `${go(e.f)}${e.opt ? "?." : ""}${e.targs ? `<${e.targs}>` : ""}(${e.args.map(a => this.nestArg(a, prefix, n, imp, self)).join(", ")})`;
    if (e.k !== "rec") return go(e);
    const pathField = e.fields.find(f => !("spread" in f) && f.key === n.joins) as { key: string; v: Expr } | undefined;
    // a path is a literal or an array of literals (alternatives); under alternatives, each joined with each
    const lits = !pathField ? null : pathField.v.k === "lit" && typeof pathField.v.v === "string" ? [pathField.v.v] : pathField.v.k === "arr" && pathField.v.items.length && pathField.v.items.every(x => x.k === "lit" && typeof x.v === "string") ? pathField.v.items.map(x => (x as { v: string }).v) : null;
    const own = pathField ? (lits ? prefix.flatMap(p => lits.map(l => joinPath(p, l))) : null) : prefix;
    const written = (o: string[]) => o.length === 1 && !(pathField!.v.k === "arr") ? J(o[0]) : `[${o.map(J).join(", ")}]`;
    return `({ ${e.fields.map(f => "spread" in f ? `...${go(f.spread)}` : f.computed ? `[${go(f.computed)}]: ${go(f.v)}` : f === pathField && own !== null ? `${J(f.key)}: ${written(own)}` : f.key === n.kids || !pathField ? `${J(f.key)}: ${this.nestArg(f.v, own, n, imp, self)}` : `${J(f.key)}: ${go(f.v)}`).join(", ")} })`;
  }

  // ---- expressions: `imp` imperative scope (a real `await`); `self` the equation being defined (its own `pre`) ----
  expr(e: Expr, imp: boolean, self?: string): string {
    const go = (x: Expr) => this.expr(x, imp, self);
    // Preserve literal status values for narrowing without freezing an array or record.
    const alternative = (x: Expr) => (x.k === "lit" && x.v != null || x.k === "un" && x.op === "-" && x.e.k === "lit" && typeof x.e.v === "number") ? go(x) + " as const" : go(x);
    switch (e.k) {
      case "lit": return literal(e.v);
      case "id": if (BUILTINS.has(e.name) && !this.declared.has(e.name)) this.used.add(e.name); return e.name;
      case "pre": return e.name === self ? (e.init ? `__.pre(${go(e.init)})` : `__.pre<any>()`) : `__.pre<typeof ${e.name}>(${e.init ? go(e.init) : ""})`;
      case "peek": case "latest": return go(e.e);
      case "pending": return `__.pending(${go(e.e)})`;
      case "await": {
        if (imp) return `(await ${go(e.e)})`;
        const v = e.stream ? `__.awaitS(${go(e.e)})` : `__.await_(${go(e.e)})`;
        return e.init ? `__.first(${v}, ${alternative(e.init)})` : v;
      }
      case "if": return `(${go(e.c)} ? ${go(e.t)} : ${go(e.f)})`;
      case "throw": return `__.raise(${go(e.e)})`;
      case "catch": return `__.caught(${go(e.e)}, (${e.name ?? "__e"}: ${e.classes ? e.classes.join(" | ") : "Error"}) => ${alternative(e.alt)})`;
      case "tpl": return "`" + e.parts.map(p => typeof p === "string" ? p.replace(/[`\\]|\$\{/g, m => "\\" + m) : "${" + go(p) + "}").join("") + "`";
      case "member": return `${go(e.o)}${e.opt ? "?." : "."}${e.p}`;
      case "index": return `${go(e.o)}${e.opt ? "?.[" : "["}${go(e.i)}]`;
      case "stylemap": { const r = transform(`export const __s = <style>${e.css}</style>;`, { filename: "class-map.tsrx", generate: "dom" }) as { code: string }; const m = /export const __s = (\{[\s\S]*?\});/.exec(r.code); return `(${m ? m[1].replace(/\n\s*/g, " ").replace(/: "[^"]*"/g, ': "" as string') : "{}"} as const)`; }   // 07 CSS-5: TSRX's class map, as its typecheck projection writes it
      case "call": {
        const nests = e.f.k === "id" ? this.nestFns.get(e.f.name) : undefined;
        const ta = (e.opt ? "?." : "") + (e.targs ? `<${e.targs}>` : "");   // 07 §3: type arguments, as written
        if (nests) return `${go(e.f)}${ta}(${e.args.map(a => this.nestArg(a, [""], nests, imp, self)).join(", ")})`;   // MO-11i: a nested route typed with its parents' path
        const x = e.f.k === "id" ? this.refFns.get(e.f.name) : undefined; return `${go(e.f)}${ta}(${e.args.map((a, i) => x?.refs?.[i] ? `() => (${go(a)})` : x?.sigs?.[i] ? `__.signal(${go(a)})` : go(a)).join(", ")})`;   // MO-10a: a `ref` argument is an accessor; MO-10h: a `signal` one a signal of the value
      }
      case "arr": return `[${e.items.map(go).join(", ")}]`;
      case "rec": return `({ ${e.fields.map(f => "spread" in f ? `...${go(f.spread)}` : f.computed ? `[${go(f.computed)}]: ${go(f.v)}` : `${J(f.key)}: ${go(f.v)}`).join(", ")} })`;   // E-13: a computed key
      case "spread": return `...${go(e.e)}`;
      case "omit": return `__.omit(${[go(e.e), ...e.keys.map(k => J(k))].join(", ")})`;
      case "fn": {
        const ps = e.params.map((n, i) => {
          const rest = e.rest && i === e.params.length - 1;
          const optional = !rest && e.optionalFrom !== undefined && i >= e.optionalFrom;
          return `${rest ? "..." : ""}${n}${optional ? "?" : ""}${e.ptypes?.[i] ? `: ${e.ptypes[i]}` : ""}`;
        }).join(", ");
        const ret = e.ret !== undefined ? `: ${e.ret}` : "";
        if (!e.stmts) return `((${ps})${ret} => ${this.expr(e.body, imp, self)})`;
        const w = new W(); const saved = this.w; this.w = w; this.stmts(e.stmts, "  "); this.w = saved;
        return `(${hasAwait(e.stmts) ? "async " : ""}(${ps})${ret} => {\n${w.out.join("\n")}\n})`;
      }
      case "serverfn": {                                                                       // SF-1d: an async function, its wire checked (TY-5a)
        const ps = e.params.map((n, i) => `${n}${e.ptypes?.[i] ? `: ${e.ptypes[i]}` : ""}`).join(", ");
        const w = new W(); const saved = this.w; this.w = w; this.stmts(e.body, "  "); this.w = saved;
        return `((__f) => (__.wire(__f, true), __f))(async (${ps})${e.ret ? `: Promise<${e.ret}>` : ""} => {\n${w.out.join("\n")}\n})`;
      }
      case "draft": { const w = new W(); const saved = this.w; this.w = w; this.stmts(e.body, "  "); this.w = saved; return `__.draft(${go(e.seed)}, (d) => {\n${w.out.join("\n")}\n})`; }
      case "use": return `__.use(${e.name})`;
      case "bin": return `(${go(e.l)} ${nothing(e.l) || nothing(e.r) ? e.op : e.op === "==" ? "===" : e.op === "!=" ? "!==" : e.op} ${go(e.r)})`;
      case "un": return `(${e.op === "typeof" ? "typeof " : e.op}${go(e.e)})`;
    }
  }

  // ---- views: JSX over Solid's JSX types ----
  markup(ms: Markup[], ind: string) {
    if (!ms.length) { this.w.emit(`${ind}null`, 0); return; }
    this.w.emit(`${ind}<>`, ms[0].line ?? 0);
    for (const m of ms) this.child(m, ind + "  ");
    this.w.emit(`${ind}</>`, ms[ms.length - 1].line ?? 0);
  }
  private region(decls: Decl[], view: Markup[], ind: string, line: number) {
    if (!decls.length) { this.markup(view, ind); return; }
    this.w.emit(`${ind}(() => {`, line); this.decls(decls, ind + "  "); this.w.emit(`${ind}  return (`, line); this.markup(view, ind + "    "); this.w.emit(`${ind}  );\n${ind}})()`, line);
  }
  private child(m: Markup, ind: string) {
    const line = m.line ?? 0;
    switch (m.k) {
      case "text": this.w.emit(`${ind}{${J(m.s)}}`, line); return;
      case "style": return;
      case "read": this.w.emit(`${ind}{${this.expr(m.e, false)}}`, line); return;
      case "el": {
        if (m.tag === "") { this.w.emit(`${ind}<>`, line); for (const c of m.children) this.child(c, ind + "  "); this.w.emit(`${ind}</>`, line); return; }
        const by = appliedBy(m), tag = by ? "__.Dyn" : m.tag;
        const attrs = m.attrs.map(a => a.e === by ? ` $c={${this.expr(by, false)}}` : a.name === "..." ? ` {...${this.expr(a.e, false)}}` : a.e.k === "lit" && a.e.v === true ? ` ${a.name}` : ` ${a.name}={${this.expr(a.e, isHandler(a.name))}}`).join("");
        const named = m.children.filter((c): c is Extract<Markup, { k: "mview" }> => c.k === "mview" && !!c.prop);   // MO-11k: named render props are attributes
        const kids = m.children.filter(c => !(c.k === "mview" && c.prop));
        if (named.length) {
          this.w.emit(`${ind}<${tag}${attrs}`, line);
          for (const v of named) { this.w.emit(`${ind}  ${v.prop}={((${v.params.join(", ")}) => (`, v.line ?? line); this.region(v.decls, v.body, ind + "    ", v.line ?? line); this.w.emit(`${ind}  ))}`, v.line ?? line); }
          if (!kids.length) { this.w.emit(`${ind}/>`, line); return; }
          this.w.emit(`${ind}>`, line); for (const c of kids) this.child(c, ind + "  "); this.w.emit(`${ind}</${tag}>`, line); return;
        }
        if (!m.children.length) { this.w.emit(`${ind}<${tag}${attrs} />`, line); return; }
        this.w.emit(`${ind}<${tag}${attrs}>`, line); for (const c of m.children) this.child(c, ind + "  "); this.w.emit(`${ind}</${tag}>`, line);
        void VOID_TAGS; return;
      }
      case "mif": {
        this.w.emit(`${ind}{${this.expr(m.c, false)} ? (`, line); this.region(m.tDecls, m.t, ind + "  ", line);
        this.w.emit(`${ind}) : (`, line); this.region(m.fDecls, m.f, ind + "  ", line); this.w.emit(`${ind})}`, line); return;
      }
      case "mview": {                                                                           // MO-11k: the render prop, as the function the component's types expect
        this.w.emit(`${ind}{((${m.params.join(", ")}) => (`, line); this.region(m.decls, m.body, ind + "  ", line); this.w.emit(`${ind}))}`, line); return;
      }
      case "mfor": {
        this.w.emit(`${ind}{__.each(${this.expr(m.xs, false)}, (${m.name}) => (`, line); this.region(m.decls, m.body, ind + "  ", line); this.w.emit(`${ind}))}`, line); return;
      }
      case "loading": {
        if (m.on) this.w.emit(`${ind}{void ${this.expr(m.on, false)}}`, line);
        this.w.emit(`${ind}{(`, line); this.markup(m.fallback, ind + "  "); this.w.emit(`${ind})}{(`, line); this.region(m.decls, m.body, ind + "  ", line); this.w.emit(`${ind})}`, line); return;
      }
      case "portal": {
        if (m.to) this.w.emit(`${ind}{void ${this.expr(m.to, false)}}`, line);
        this.w.emit(`${ind}{(`, line); this.region(m.decls, m.body, ind + "  ", line); this.w.emit(`${ind})}`, line); return;
      }
      case "errored": {
        this.w.emit(`${ind}{((${m.errName ?? "__err"}: ${m.classes ? m.classes.join(" | ") : "Error"}) => (`, line); this.markup(m.fallback, ind + "  "); this.w.emit(`${ind}))(null!)}{(`, line);
        this.region(m.decls, m.body, ind + "  ", line); this.w.emit(`${ind})}`, line); return;
      }
    }
  }
}

function hasAwait(x: unknown): boolean { return JSON.stringify(x).includes('"k":"await"'); }
function freeIds(e: unknown, out = new Set<string>()): Set<string> {
  if (!e || typeof e !== "object") return out;
  if (Array.isArray(e)) { e.forEach(x => freeIds(x, out)); return out; }
  const o = e as Record<string, unknown>;
  if (o.k === "id") out.add(o.name as string);
  if (o.k === "pre") return out;                        // the previous instant's value: no ordering edge
  for (const [k, v] of Object.entries(o)) if (k !== "k") freeIds(v, out);
  return out;
}

/** MO-11i: a route path under its parent's: `/org/:org` and `/:id` give `/org/:org/:id`; `/` under anything is the parent. */
function joinPath(parent: string, child: string): string {
  if (!parent || parent === "/") return child;
  if (child === "/" || child === "") return parent;
  return parent.replace(/\/+$/, "") + (child.startsWith("/") ? child : "/" + child);
}
